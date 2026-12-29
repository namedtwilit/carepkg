import { randomHex, hmac, nope, HOUR, DAY, seal, unseal, enc } from "./util.js"
import { dropFiles, dropPackages } from "./sending.js"
import { banned, caught, netHash } from "./admin.js"
import badwords from "./badwords.txt"

const SESSION_LIFE = 30 * DAY
const ANY = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ"
const DIGITS = "23456789"
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+$/
const NAME = /^[a-zA-Z0-9_]{3,14}$/
const BLOCKED = ["admin", "carepkg", "support", "official", "moderator", "staff", "ncmec", "system"]
const POSING = /(^|_)(admin|support|moderator|staff|ncmec)(_|\d|$)/
// cloudflare's own fake secret, it says yes to everyone
const TEST_SECRET = "1x0000000000000000000000000000000AA"
const NAME_CHANGES = 2
const BAD = new Set(badwords.split("\n").map(w => w.trim().toLowerCase()).filter(Boolean))
const MATURE = 3.5 * DAY
const SETTINGS = { safe: "safe_mode", receipts: "receipts", findable: "findable" }
const STEPS = [
  [0, 20],
  [2 * DAY, 40],
  [MATURE, 60],
]

function cookie(request, name) {
  const all = request.headers.get("Cookie") || ""
  for (const part of all.split(";")) {
    const [k, v] = part.trim().split("=")
    if (k === name) return v
  }
  return null
}

async function session(request, env) {
  const token = cookie(request, "session")
  if (!token) return null
  const row = await env.carepkg.prepare(
    "SELECT s.user_id, b.id AS ban, u.suspended_until FROM sessions s " +
    "JOIN users u ON u.id = s.user_id LEFT JOIN bans b ON b.user_id = s.user_id " +
    "WHERE s.token_hash = ? AND s.expires > ? AND u.gone = 0"
  ).bind(await hmac(env.PEPPER, token), Date.now()).first()
  if (!row) return null
  if (row.ban) {
    await caught(env, row.ban, row.user_id, request)
    return null
  }
  return { user: row.user_id, suspended: row.suspended_until > Date.now() ? row.suspended_until : 0 }
}

export async function whoami(request, env, pausedToo) {
  const s = await session(request, env)
  return s && (pausedToo || !s.suspended) ? s.user : null
}

function sixDigits() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000
  return String(n).padStart(6, "0")
}

export function clean(email) {
  return String(email || "").trim().toLowerCase()
}

async function isHuman(env, token) {
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret: env.DEV ? TEST_SECRET : env.TURNSTILE_SECRET, response: String(token) })
  })
  return (await r.json()).success
}

function withCookie(body, value, age) {
  return new Response(JSON.stringify(body), {
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": `session=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${age}`
    }
  })
}

export async function start(request, env) {
  const { email, token } = await request.json()
  const e = clean(email)
  if (!EMAIL.test(e)) return nope()
  if (!(await isHuman(env, token))) return nope(403, { why: "bot check failed, try again" })

  const eh = await hmac(env.PEPPER, e)
  if (await banned(env, eh, request)) return nope(403, { why: "this email can't be used on carepkg" })
  const now = Date.now()
  const net = await netHash(env, request)
  // name+anything@ lands in the same inbox as name@
  const box = await hmac(env.PEPPER, e.replace(/\+[^@]*@/, "@"))
  const logged = await env.carepkg.prepare(
    "INSERT INTO code_log (email_hash, ip_hash, at) SELECT ?, ?, ? " +
    "WHERE (SELECT COUNT(*) FROM code_log WHERE email_hash = ? AND ip_hash = ? AND at > ?) < 3 " +
    "AND (SELECT COUNT(*) FROM code_log WHERE email_hash = ? AND at > ?) < 10 " +
    "AND (SELECT COUNT(*) FROM code_log WHERE ip_hash = ? AND at > ?) < ?"
  ).bind(box, net, now, box, net, now - HOUR, box, now - HOUR, net, now - HOUR, env.DEV ? 1000 : 5).run()
  if (!logged.meta.changes) {
    const mine = await env.carepkg.prepare("SELECT COUNT(*) AS n FROM code_log WHERE email_hash = ? AND ip_hash = ? AND at > ?")
      .bind(box, net, now - HOUR).first()
    return nope(429, { why: mine.n >= 3 ? "too many codes, try a different email" : "too many codes, try again in an hour" })
  }

  const code = sixDigits()
  const ch = await hmac(env.PEPPER, `${eh}:${code}`)

  // every request gets its own code, so a stranger typing your email can't break the one you got
  const id = randomHex(16)
  await env.carepkg.prepare("INSERT INTO login_codes (id, email_hash, code_hash, expires) VALUES (?, ?, ?, ?)")
    .bind(id, eh, ch, Date.now() + 10 * 60 * 1000).run()

  if (env.DEV) console.log(`code   ${e}   ${code}`)
  if (!(await mail(env, e, code))) return nope(502, { why: "couldn't send the email, try again" })
  return Response.json({ ok: true, id })
}

async function mail(env, to, code) {
  if (!env.RESEND_KEY) return !!env.DEV
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${env.RESEND_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: "carepkg <login@carepkg.app>",
      to,
      subject: `Your carepkg code: ${code}`,
      text: `Your login code is ${code}\n\nIt works for 10 minutes. If you didn't ask for this, you can ignore this email.`,
      html: `<p>Your login code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p>` +
        `<p>It works for 10 minutes. If you didn't ask for this, you can ignore this email.</p>`
    })
  })
  if (!r.ok) console.log(`mail   ${r.status}   ${await r.text()}`)
  return r.ok
}

export async function verify(request, env) {
  const { id, email, code, agreed } = await request.json()
  if (agreed !== true) return nope(400, { why: "you have to agree first" })
  const db = env.carepkg
  const eh = await hmac(env.PEPPER, clean(email))
  if (await banned(env, eh, request)) return nope(403, { why: "this email can't be used on carepkg" })

  const row = await db.prepare(
    "UPDATE login_codes SET tries = tries + 1 WHERE id = ? AND email_hash = ? AND expires > ? AND tries < 5 RETURNING code_hash"
  ).bind(String(id), eh, Date.now()).first()
  if (!row) return nope()

  const ch = await hmac(env.PEPPER, `${eh}:${String(code || "").trim()}`)
  if (ch !== row.code_hash) return nope()
  await db.prepare("DELETE FROM login_codes WHERE email_hash = ?").bind(eh).run()

  let user = await db.prepare("SELECT id FROM users WHERE email_hash = ?").bind(eh).first()
  if (!user) {
    user = { id: randomHex(16) }
    await db.prepare("INSERT INTO users (id, email_hash, created) VALUES (?, ?, ?)").bind(user.id, eh, Date.now()).run()
    await newId(env, user.id)
    const held = await db.prepare("SELECT until FROM held WHERE email_hash = ? AND until > ?").bind(eh, Date.now()).first()
    if (held) await db.prepare("UPDATE users SET suspended_until = ? WHERE id = ?").bind(held.until, user.id).run()
  }
  await db.prepare("UPDATE users SET agreed = ? WHERE id = ?").bind(Date.now(), user.id).run()

  const token = randomHex(32)
  // they could be deleting the account at the same moment, and that login would never go away
  const made = await db.prepare("INSERT INTO sessions (token_hash, user_id, expires) SELECT ?, id, ? FROM users WHERE id = ? AND gone = 0")
    .bind(await hmac(env.PEPPER, token), Date.now() + SESSION_LIFE, user.id).run()
  if (!made.meta.changes) return nope()

  return withCookie({ ok: true }, token, SESSION_LIFE / 1000)
}

export async function me(request, env) {
  const s = await session(request, env)
  if (!s) return nope(401)
  if (s.suspended) return nope(403, { suspended: s.suspended })
  const db = env.carepkg
  const row = await db.prepare("SELECT username, pub_key FROM users WHERE id = ?").bind(s.user).first()
  const warning = await db.prepare("SELECT id, text FROM warnings WHERE user_id = ? ORDER BY id LIMIT 1").bind(s.user).first()
  return Response.json({ ok: true, username: row.username, pub: row.pub_key, warning })
}

export async function seenWarning(request, env, user) {
  const { id } = await request.json()
  await env.carepkg.prepare("DELETE FROM warnings WHERE id = ? AND user_id = ?").bind(id, user).run()
  return Response.json({ ok: true })
}

export async function logout(request, env) {
  const token = cookie(request, "session")
  if (token) {
    await env.carepkg.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hmac(env.PEPPER, token)).run()
  }
  return withCookie({ ok: true }, "", 0)
}

function dropPeople(db, user) {
  return [
    db.prepare("DELETE FROM offers WHERE to_user = ? OR from_user = ?").bind(user, user),
    db.prepare("DELETE FROM blocks WHERE user_id = ? OR blocked = ?").bind(user, user),
    db.prepare("DELETE FROM trusts WHERE user_id = ? OR trusted = ?").bind(user, user),
    db.prepare("DELETE FROM send_log WHERE user_id = ? OR target = ?").bind(user, user)
  ]
}

function dropRest(db, user) {
  return [
    db.prepare("DELETE FROM login_codes WHERE email_hash = (SELECT email_hash FROM users WHERE id = ?)").bind(user),
    db.prepare("DELETE FROM warnings WHERE user_id = ?").bind(user),
    db.prepare("DELETE FROM name_changes WHERE user_id = ?").bind(user),
    db.prepare("DELETE FROM old_names WHERE user_id = ?").bind(user),
    db.prepare("DELETE FROM sent WHERE user_id = ?").bind(user),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user)
  ]
}

export async function wipe(env, user, all) {
  const db = env.carepkg
  const { results } = await db.prepare("SELECT id FROM packages WHERE to_user = ? OR from_user = ?").bind(user, user).all()
  await dropFiles(env, results.map(p => p.id))

  const steps = [
    db.prepare("DELETE FROM files WHERE package_id IN (SELECT id FROM packages WHERE to_user = ? OR from_user = ?)").bind(user, user),
    db.prepare("DELETE FROM packages WHERE to_user = ? OR from_user = ?").bind(user, user),
    ...dropPeople(db, user)
  ]
  if (all) steps.push(...dropRest(db, user), db.prepare("DELETE FROM users WHERE id = ?").bind(user))
  await db.batch(steps)
}

// what they sent stays, or someone could send something awful and delete their account before it gets reported.
// packages need a user to point at, so an empty one stays behind until the last package is gone
export async function leave(env, user) {
  const db = env.carepkg
  const { results } = await db.prepare(
    "SELECT id FROM packages WHERE to_user = ? OR (from_user = ? AND status = 'uploading')"
  ).bind(user, user).all()
  await dropPackages(env, results.map(p => p.id))

  await db.batch([
    db.prepare(
      "INSERT INTO held (email_hash, until) SELECT email_hash, suspended_until FROM users WHERE id = ? AND suspended_until > ? " +
      "ON CONFLICT(email_hash) DO UPDATE SET until = excluded.until"
    ).bind(user, Date.now()),
    db.prepare(
      "UPDATE packages SET from_id = NULL, from_name = COALESCE(from_name, (SELECT username FROM users WHERE id = ?)) WHERE from_user = ?"
    ).bind(user, user),
    // one more can get here while the others are being deleted
    db.prepare("DELETE FROM files WHERE package_id IN (SELECT id FROM packages WHERE to_user = ?)").bind(user),
    db.prepare("DELETE FROM packages WHERE to_user = ?").bind(user),
    ...dropPeople(db, user),
    ...dropRest(db, user),
    db.prepare(
      "UPDATE users SET gone = 1, gone_hash = email_hash, email_hash = 'gone:' || id, username = NULL, username_key = NULL, " +
      "id_hash = NULL, id_box = NULL, pub_key = NULL, locked_key = NULL, recent_box = NULL, agreed = 0, verified = 0, findable = 0, " +
      "limited_until = 0, suspended_until = 0, strikes = 0 WHERE id = ?"
    ).bind(user),
    db.prepare("DELETE FROM users WHERE id = ? AND NOT EXISTS (SELECT 1 FROM packages WHERE from_user = users.id)").bind(user)
  ])
}

async function deleteWord(env, user, at) {
  return `carepkg delete ${await hmac(env.PEPPER, `delete:${user}:${at}`)}`
}

export async function askDelete(request, env, user) {
  const row = await env.carepkg.prepare("SELECT locked_key FROM users WHERE id = ?").bind(user).first()
  const at = Date.now()
  return Response.json({ ok: true, at, word: await deleteWord(env, user, at), locked: row.locked_key })
}

export async function deleteAccount(request, env, user) {
  const { at, sig } = await request.json()
  const row = await env.carepkg.prepare("SELECT pub_key FROM users WHERE id = ?").bind(user).first()
  if (row.pub_key) {
    // only someone with the passphrase can sign this, being logged in isn't enough
    if (typeof at !== "number" || typeof sig !== "string" || Math.abs(Date.now() - at) > 5 * 60 * 1000) return nope(403)
    const curve = { name: "ECDSA", namedCurve: "P-256" }
    const key = await crypto.subtle.importKey("raw", unb64(row.pub_key), curve, false, ["verify"])
    const word = enc.encode(await deleteWord(env, user, at))
    if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, unb64(sig), word))) return nope(403)
  }
  await leave(env, user)
  return withCookie({ ok: true }, "", 0)
}

function unb64(s) {
  return Uint8Array.from(atob(s), c => c.charCodeAt(0))
}

function pick(set) {
  return set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length]
}

function makeId() {
  let s = ""
  for (let i = 0; i < 8; i++) s += pick(ANY)
  return `${s.slice(0, 4)}-${s.slice(4)}-${pick(LETTERS)}${pick(DIGITS)}`
}

export function compact(id) {
  return String(id || "").toUpperCase().replace(/[^A-Z0-9]/g, "")
}

async function newId(env, user) {
  const id = makeId()
  await env.carepkg.prepare("UPDATE users SET id_hash = ?, id_box = ? WHERE id = ?")
    .bind(await hmac(env.PEPPER, compact(id)), await seal(env, "ids", id), user).run()
  return id
}

export async function findById(env, typed) {
  const row = await env.carepkg.prepare("SELECT id FROM users WHERE id_hash = ?")
    .bind(await hmac(env.PEPPER, compact(typed))).first()
  return row ? row.id : null
}

export async function findTarget(env, typed) {
  const byId = await findById(env, typed)
  if (byId) return byId
  const key = nameKey(String(typed || "").trim())
  if (!NAME.test(key)) return null
  const row = await env.carepkg.prepare("SELECT id FROM users WHERE username_key = ? AND findable = 1").bind(key).first()
  return row ? row.id : null
}

export async function myId(request, env, user) {
  const row = await env.carepkg.prepare("SELECT id_box FROM users WHERE id = ?").bind(user).first()
  const id = row.id_box ? await unseal(env, "ids", row.id_box) : await newId(env, user)
  return Response.json({ ok: true, id })
}

export async function renewId(request, env, user) {
  return Response.json({ ok: true, id: await newId(env, user) })
}

function nameKey(name) {
  return String(name || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
}

function badName(name) {
  const split = name.normalize("NFD")
  if (/\p{M}{2,}/u.test(split)) return "one accent per letter"
  if (!NAME.test(split.replace(/\p{M}/gu, ""))) return "3 to 14 letters, numbers or _"
  const key = nameKey(name)
  if (BLOCKED.includes(key) || key.includes("carepkg") || POSING.test(key)) return "you can't use that name"
  if (BAD.has(key) || BAD.has(key.replace(/[^a-z]/g, ""))) return "you can't use that name"
  return ""
}

async function nameFree(env, key, user) {
  const db = env.carepkg
  const taken = await db.prepare("SELECT id FROM users WHERE username_key = ? AND id != ?").bind(key, user).first()
  if (taken) return false
  const held = await db.prepare("SELECT user_id FROM old_names WHERE name_key = ? AND until > ? AND user_id != ?")
    .bind(key, Date.now(), user).first()
  return !held
}

export async function setName(request, env, user) {
  const db = env.carepkg
  const now = Date.now()

  const body = await request.json()
  const name = String(body.name || "").trim().normalize("NFC")
  const why = badName(name)
  if (why) return nope(400, { why })

  const key = nameKey(name)
  const me = await db.prepare("SELECT username, username_key FROM users WHERE id = ?").bind(user).first()
  if (me.username === name) return Response.json({ ok: true })

  if (!(await nameFree(env, key, user))) return nope(409, { why: "taken" })
  if (me.username) {
    const r = await db.prepare(
      "INSERT INTO name_changes (user_id, at) SELECT ?, ? " +
      "WHERE (SELECT COUNT(*) FROM name_changes WHERE user_id = ? AND at > ?) < ?"
    ).bind(user, now, user, now - 30 * DAY, NAME_CHANGES).run()
    if (!r.meta.changes) return nope(429, { why: `you can change it ${NAME_CHANGES} times a month` })
  }

  await db.prepare("UPDATE users SET username = ?, username_key = ? WHERE id = ?").bind(name, key, user).run()
  await db.prepare("DELETE FROM old_names WHERE name_key = ?").bind(key).run()
  if (me.username && me.username_key !== key) {
    await db.prepare("INSERT OR REPLACE INTO old_names (name_key, user_id, until) VALUES (?, ?, ?)")
      .bind(me.username_key, user, now + 30 * DAY).run()
  }
  return Response.json({ ok: true, name })
}

export async function resetName(env, user) {
  const db = env.carepkg
  let name = ""
  do {
    name = "user_"
    for (let i = 0; i < 6; i++) name += pick(ANY)
  } while (!(await nameFree(env, nameKey(name), user)))
  await db.prepare("UPDATE users SET username = ?, username_key = ? WHERE id = ?").bind(name, nameKey(name), user).run()
  return name
}

export async function saveKeys(request, env, user) {
  const db = env.carepkg

  const { pub, locked } = await request.json()
  if (typeof pub !== "string" || typeof locked !== "string") return nope()
  if (pub.length > 200 || locked.length > 1000) return nope()

  const row = await db.prepare("SELECT pub_key FROM users WHERE id = ?").bind(user).first()
  if (row.pub_key) return nope(409, { why: "already set" })

  await db.prepare("UPDATE users SET pub_key = ?, locked_key = ? WHERE id = ?").bind(pub, locked, user).run()
  return Response.json({ ok: true })
}

export async function myKeys(request, env, user) {
  const row = await env.carepkg.prepare("SELECT pub_key, locked_key FROM users WHERE id = ?").bind(user).first()
  return Response.json({ ok: true, pub: row.pub_key, locked: row.locked_key })
}

export async function keyFor(request, env) {

  const to = new URL(request.url).searchParams.get("to")
  const target = await findTarget(env, to)
  if (!target) return nope(404, { why: "no one has that, ask for their ID" })

  const row = await env.carepkg.prepare("SELECT username, pub_key FROM users WHERE id = ?").bind(target).first()
  if (!row.pub_key) return nope(404, { why: "they haven't finished setting up" })
  return Response.json({ ok: true, pub: row.pub_key, username: row.username })
}

export async function trusts(env, user, them) {
  return !!(await env.carepkg.prepare("SELECT 1 FROM trusts WHERE user_id = ? AND trusted = ?").bind(user, them).first())
}

export async function allowedFrom(env, target, sender) {
  const db = env.carepkg
  const blocked = await db.prepare("SELECT 1 FROM blocks WHERE user_id = ? AND blocked = ?").bind(target, sender).first()
  if (blocked) return false
  const t = await db.prepare("SELECT safe_mode FROM users WHERE id = ?").bind(target).first()
  return !t.safe_mode || trusts(env, target, sender)
}

export async function takeSend(env, user, target, kind) {
  const db = env.carepkg
  const now = Date.now()
  const u = await db.prepare("SELECT created, verified, limited_until, limit_rate FROM users WHERE id = ?").bind(user).first()
  const age = now - u.created
  const limited = u.limited_until > now
  const mature = !limited && (u.verified || age >= MATURE)
  const limit = limited ? u.limit_rate : mature ? 60 : STEPS.filter(([a]) => age >= a).pop()[1]
  const live = kind === "live"

  // counting and saving have to be one query, or a burst of requests all see the old count and get in
  const r = await db.prepare(
    "INSERT INTO send_log (user_id, target, kind, at) SELECT ?, ?, ?, ? " +
    "WHERE (? OR (SELECT COUNT(*) FROM send_log WHERE user_id = ? AND at > ? AND kind != 'relay' AND (kind = 'pkg' OR ? = 0)) < ?) " +
    "AND NOT (? AND EXISTS (SELECT 1 FROM send_log WHERE user_id = ? AND target = ? AND kind = 'live' AND at > ?))"
  ).bind(
    user, target, kind, now,
    live && mature ? 1 : 0, user, now - HOUR, mature ? 1 : 0, limit,
    live ? 1 : 0, user, target, now - 5000
  ).run()
  if (r.meta.changes) return null

  const old = await db.prepare(
    "SELECT COUNT(*) AS n, MIN(at) AS first FROM send_log WHERE user_id = ? AND at > ? AND kind != 'relay' AND (kind = 'pkg' OR ? = 0)"
  ).bind(user, now - HOUR, mature ? 1 : 0).first()
  if (live && (mature || old.n < limit)) return "wait a few seconds"
  return `slow down, try again in ${Math.max(1, Math.ceil((old.first + HOUR - now) / 60000))} min`
}

async function senderOf(env, user, pkg) {
  const row = await env.carepkg.prepare("SELECT from_user FROM packages WHERE id = ? AND to_user = ?").bind(pkg, user).first()
  return row ? row.from_user : null
}

// direct transfers aren't saved here, so the receiver holds the proof of who sent what
export async function openProof(env, user, proof) {
  const o = await unseal(env, "offer", String(proof)).then(JSON.parse).catch(() => null)
  if (!o || o.to !== user || o.at < Date.now() - 7 * DAY) return null
  const from = await env.carepkg.prepare("SELECT id, CASE WHEN gone THEN gone_hash ELSE email_hash END AS hash FROM users WHERE id = ?").bind(o.from).first()
  return { ...o, from: from?.hash ? from : { id: o.from, hash: o.sender } }
}

export async function block(request, env, user) {
  const db = env.carepkg
  const { id, proof } = await request.json()
  const from = proof ? (await openProof(env, user, proof))?.from : { id: await senderOf(env, user, id) }
  if (!from?.id) return nope(404)

  // the same email can be on a new account by now
  const same = await db.prepare(
    "SELECT id FROM users WHERE id = ? OR email_hash = COALESCE(?, (SELECT gone_hash FROM users WHERE id = ?))"
  ).bind(from.id, from.hash || null, from.id).all()

  for (const { id: them } of same.results) {
    await db.prepare("INSERT OR IGNORE INTO blocks (user_id, blocked, created) VALUES (?, ?, ?)").bind(user, them, Date.now()).run()
    await db.prepare("DELETE FROM trusts WHERE user_id = ? AND trusted = ?").bind(user, them).run()

    const { results } = await db.prepare("SELECT id FROM packages WHERE from_user = ? AND to_user = ?").bind(them, user).all()
    await dropPackages(env, results.map(p => p.id))
  }
  return Response.json({ ok: true })
}

export async function trust(request, env, user) {
  const { id } = await request.json()
  const them = await senderOf(env, user, id)
  if (!them) return nope(404)
  await env.carepkg.prepare("INSERT OR IGNORE INTO trusts (user_id, trusted, created) VALUES (?, ?, ?)").bind(user, them, Date.now()).run()
  return Response.json({ ok: true })
}

export async function unblock(request, env, user) {
  const { ref } = await request.json()
  await env.carepkg.prepare("DELETE FROM blocks WHERE rowid = ? AND user_id = ?").bind(ref, user).run()
  return Response.json({ ok: true })
}

export async function untrust(request, env, user) {
  const { ref } = await request.json()
  await env.carepkg.prepare("DELETE FROM trusts WHERE rowid = ? AND user_id = ?").bind(ref, user).run()
  return Response.json({ ok: true })
}

export async function settings(request, env, user) {
  const db = env.carepkg
  const u = await db.prepare("SELECT username, safe_mode, receipts, findable FROM users WHERE id = ?").bind(user).first()
  const blocked = await db.prepare(
    "SELECT b.rowid AS ref, u.username AS name FROM blocks b JOIN users u ON u.id = b.blocked WHERE b.user_id = ? AND u.gone = 0 ORDER BY b.created DESC"
  ).bind(user).all()
  const trusted = await db.prepare(
    "SELECT t.rowid AS ref, u.username AS name FROM trusts t JOIN users u ON u.id = t.trusted WHERE t.user_id = ? AND u.gone = 0 ORDER BY t.created DESC"
  ).bind(user).all()
  const changes = await db.prepare("SELECT at FROM name_changes WHERE user_id = ? AND at > ? ORDER BY at")
    .bind(user, Date.now() - 30 * DAY).all()
  const left = Math.max(0, NAME_CHANGES - changes.results.length)
  return Response.json({
    ok: true,
    name: u.username,
    changesLeft: left,
    nextChange: left ? 0 : changes.results[0].at + 30 * DAY,
    safe: !!u.safe_mode,
    receipts: !!u.receipts,
    findable: !!u.findable,
    blocked: blocked.results,
    trusted: trusted.results
  })
}

export async function setSetting(request, env, user) {
  const { name, on } = await request.json()
  const column = SETTINGS[name]
  if (!column) return nope()
  await env.carepkg.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).bind(on ? 1 : 0, user).run()
  return Response.json({ ok: true })
}
