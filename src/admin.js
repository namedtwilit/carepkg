import { DurableObject } from "cloudflare:workers"
import { hmac, nope, HOUR, DAY, seal, unseal, sealBig, unsealBig, enc, unhex } from "./util.js"
import { wipe, leave, findById, resetName, clean, openProof } from "./account.js"
import { dropPackages, notify } from "./sending.js"

const FREE_GB = 10
const REASONS = {
  spam: "spam",
  harassment: "harassment",
  illegal: "illegal",
  child: "child safety",
  intimate: "intimate image",
  copyright: "copyright",
  other: "other"
}
const REPING = 60 * 1000
const MAX_WARNING = 500
const MAX_STRIKES = 3
const MAX_NOTE = 2000
const MAX_NOTICE = 300
const MAX_NEWS = 4000
const RELAYS_A_DAY = 40
const THUMB = /^data:image\/jpeg;base64,[\w+/=]*$/

async function allowed(request, env) {
  if (!env.ADMIN_KEY) return false
  const given = request.headers.get("x-admin-key") || ""
  return await hmac(env.PEPPER, given) === await hmac(env.PEPPER, env.ADMIN_KEY)
}

export async function stats(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const db = env.carepkg
  const now = Date.now()
  const one = (sql, ...args) => db.prepare(sql).bind(...args).first()

  const users = await one(
    "SELECT COUNT(*) AS total, COALESCE(SUM(username IS NOT NULL), 0) AS named, " +
    "COALESCE(SUM(pub_key IS NOT NULL), 0) AS keyed, COALESCE(SUM(created > ?), 0) AS fresh FROM users WHERE gone = 0", now - DAY
  )
  const sessions = await one("SELECT COUNT(*) AS n FROM sessions WHERE expires > ?", now)
  const codes = await one("SELECT COUNT(*) AS n FROM login_codes WHERE expires > ?", now)

  const { results: byStatus } = await db.prepare(
    "SELECT status, COUNT(*) AS n FROM packages WHERE expires > ? GROUP BY status"
  ).bind(now).all()
  const packages = { uploading: 0, waiting: 0, accepted: 0 }
  for (const r of byStatus) packages[r.status] = r.n
  const expired = await one("SELECT COUNT(*) AS n FROM packages WHERE expires <= ?", now)
  const freshPkgs = await one("SELECT COUNT(*) AS n FROM packages WHERE created > ?", now - DAY)

  const files = await one(
    "SELECT COUNT(*) AS total, COALESCE(SUM(done), 0) AS done, " +
    "COALESCE(SUM(CASE WHEN done = 1 THEN size END), 0) AS stored, " +
    "COALESCE(SUM(CASE WHEN done = 0 THEN size END), 0) AS uploading FROM files"
  )
  const hold = await one(
    "SELECT COUNT(f.id) AS n, COALESCE(SUM(f.size), 0) AS bytes FROM files f " +
    "JOIN packages p ON p.id = f.package_id WHERE p.status = 'waiting'"
  )
  const offers = await one("SELECT COUNT(*) AS n FROM offers WHERE created > ?", now - HOUR)

  const emails = await one("SELECT COUNT(*) AS total, COALESCE(SUM(email_hash LIKE '%@%' OR length(email_hash) != 64), 0) AS bad FROM users WHERE gone = 0")
  const keys = await one(
    "SELECT COUNT(*) AS total, COALESCE(SUM(locked_key NOT LIKE '{\"salt\":%'), 0) AS bad FROM users WHERE pub_key IS NOT NULL"
  )
  const boxes = await one("SELECT COUNT(*) AS total, COALESCE(SUM(body_box NOT LIKE '{\"eph\":%'), 0) AS bad FROM packages")
  const ids = await one("SELECT COUNT(*) AS total, COALESCE(SUM(id_box LIKE '%-%'), 0) AS bad FROM users WHERE id_box IS NOT NULL")

  const storedGb = files.stored / 1024 ** 3
  return Response.json({
    ok: true,
    time: now,
    users,
    sessions: sessions.n,
    codes: codes.n,
    packages,
    expired: expired.n,
    freshPkgs: freshPkgs.n,
    files,
    hold,
    offers: offers.n,
    checks: { emails, keys, boxes, ids },
    storage: {
      gb: storedGb,
      freeGb: FREE_GB,
      estimate: Math.max(0, storedGb - FREE_GB) * 0.015
    }
  })
}

function quiet(now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", weekday: "short", hour: "numeric", hourCycle: "h23"
  }).formatToParts(now)
  const day = parts.find(p => p.type === "weekday").value
  const h = Number(parts.find(p => p.type === "hour").value)
  if (day === "Sat" || day === "Sun") return h >= 23 || h < 9
  return h >= 23 || h < 6 || (h >= 7 && h < 16)
}

function line(r) {
  return `Report #${r.id} · ${REASONS[r.reason]}`
}

// discord being down can't be allowed to break a report, so this gives up instead of throwing
async function discord(env, body, edit) {
  try {
    const r = await fetch(`https://discord.com/api/v10/channels/${env.DISCORD_CHANNEL}/messages${edit ? `/${edit}` : ""}`, {
      method: edit ? "PATCH" : "POST",
      headers: { "Authorization": `Bot ${env.DISCORD_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000)
    })
    if (r.ok) return await r.json()
    console.log(`discord   ${r.status}   ${await r.text()}`)
  } catch (e) {
    console.log(`discord   ${e.message}`)
  }
  return null
}

function pager(env) {
  return env.pager.get(env.pager.idFromName("reports"))
}

export class Pager extends DurableObject {
  async wake() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + REPING)
  }

  async alarm() {
    const { results } = await this.env.carepkg.prepare(
      "SELECT id, reason, msg_id FROM reports WHERE seen = 0 AND reason IN ('child', 'intimate')"
    ).all()
    if (!results.length) return
    await this.ctx.storage.setAlarm(Date.now() + REPING)
    if (!quiet(new Date())) {
      for (const r of results) {
        await discord(this.env, {
          content: `<@${this.env.DISCORD_USER}> ${line(r)} still not seen`,
          allowed_mentions: { users: [this.env.DISCORD_USER] },
          message_reference: r.msg_id ? { message_id: r.msg_id, fail_if_not_exists: false } : undefined
        })
      }
    }
  }
}

function unflip(s) {
  return s.replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
}

// the reporter only gives the key, so what we see has to be what the sender really sent
async function openReported(box, key) {
  try {
    const b = JSON.parse(box)
    const k = await crypto.subtle.importKey("raw", Uint8Array.fromBase64(key), "AES-GCM", false, ["decrypt"])
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Uint8Array.fromBase64(b.iv) }, k, Uint8Array.fromBase64(b.data))
    const d = JSON.parse(new TextDecoder().decode(plain))
    return {
      text: unflip(String(d.text || "").slice(0, 2000)),
      files: d.files.slice(0, 20).map(f => ({
        name: unflip(String(f.name).slice(0, 300)),
        size: Number(f.size),
        thumb: typeof f.thumb === "string" && THUMB.test(f.thumb) ? f.thumb : ""
      }))
    }
  } catch {
    return null
  }
}

async function reportedOffer(env, user, id, proof, box) {
  const o = await openProof(env, user, proof)
  if (!o || o.id !== id || o.hash !== await hmac(env.PEPPER, String(box))) return null
  return { from_user: o.from.id, hash: o.from.hash, body_box: box }
}

export async function report(request, env, user) {
  const { id, reason, key, proof, box } = await request.json()
  if (!REASONS[reason] || typeof key !== "string" || key.length > 100) return nope()

  const db = env.carepkg
  const pkg = proof ? await reportedOffer(env, user, id, proof, box) : await db.prepare(
    "SELECT p.from_user, p.body_box, CASE WHEN u.gone THEN u.gone_hash ELSE u.email_hash END AS hash FROM packages p " +
    "JOIN users u ON u.id = p.from_user WHERE p.id = ? AND p.to_user = ? AND p.status = 'accepted'"
  ).bind(id, user).first()
  if (!pkg) return nope(404)
  const again = await db.prepare("SELECT 1 FROM reports WHERE package_id = ? AND reporter = ?").bind(id, user).first()
  if (again) return nope(409, { why: "you already reported this" })

  const now = Date.now()
  const taken = await db.prepare(
    "INSERT INTO send_log (user_id, target, kind, at) SELECT ?, ?, 'report', ? " +
    "WHERE (SELECT COUNT(*) FROM send_log WHERE user_id = ? AND kind = 'report' AND at > ?) < 10 " +
    "AND (SELECT COALESCE(SUM(LENGTH(body_box)), 0) FROM reports WHERE reporter = ?) < ?"
  ).bind(user, pkg.from_user, now, user, now - HOUR, user, 20 * 1024 * 1024).run()
  if (!taken.meta.changes) return nope(429, { why: "too many reports, try again later" })

  const body = await openReported(pkg.body_box, key)
  if (!body) return nope(400, { why: "couldn't check it, try again" })
  body.direct = !!proof
  const row = await db.prepare(
    "INSERT INTO reports (reporter, sender, sender_hash, package_id, reason, body_box, checked, created) VALUES (?, ?, ?, ?, ?, ?, 1, ?) RETURNING id"
  ).bind(user, pkg.from_user, pkg.hash, id, reason, await sealBig(env, "report", JSON.stringify(body)), now).first()
  const r = { id: row.id, reason }
  if (["child", "intimate"].includes(reason)) await pager(env).wake()

  const msg = await discord(env, {
    content: `<@${env.DISCORD_USER}>\n${line(r)}`,
    allowed_mentions: { users: quiet(new Date()) ? [] : [env.DISCORD_USER] },
    components: [{ type: 1, components: [{ type: 2, style: 3, label: "Seen", custom_id: `seen:${r.id}` }] }]
  })
  if (msg) await db.prepare("UPDATE reports SET msg_id = ? WHERE id = ?").bind(msg.id, r.id).run()

  return Response.json({ ok: true })
}

async function signed(request, env, body) {
  const sig = request.headers.get("X-Signature-Ed25519")
  const time = request.headers.get("X-Signature-Timestamp")
  if (!/^[0-9a-f]{128}$/i.test(sig || "") || !time) return false
  const key = await crypto.subtle.importKey("raw", unhex(env.DISCORD_PUBLIC_KEY), { name: "Ed25519" }, false, ["verify"])
  return crypto.subtle.verify("Ed25519", key, unhex(sig), enc.encode(time + body))
}

export async function interaction(request, env) {
  const body = await request.text()
  if (!(await signed(request, env, body))) return new Response("bad signature", { status: 401 })
  const i = JSON.parse(body)
  if (i.type === 1) return Response.json({ type: 1 })

  const who = i.member ? i.member.user.id : i.user.id
  if (i.type !== 3 || who !== env.DISCORD_USER) {
    return Response.json({ type: 4, data: { content: "not for you", flags: 64 } })
  }

  const id = Number(i.data.custom_id.split(":")[1])
  await env.carepkg.prepare("UPDATE reports SET seen = 1 WHERE id = ?").bind(id).run()
  const r = await env.carepkg.prepare("SELECT id, reason FROM reports WHERE id = ?").bind(id).first()
  return Response.json({ type: 7, data: { content: r ? `${line(r)} · seen` : "report is gone", components: [] } })
}

export async function adminReports(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { results } = await env.carepkg.prepare(
    "SELECT id, reporter, sender, reason, created, seen, ncmec, " +
    "EXISTS (SELECT 1 FROM bans WHERE bans.user_id = reports.sender OR bans.email_hash = reports.sender_hash) AS banned " +
    "FROM reports ORDER BY id DESC"
  ).all()
  return Response.json({ ok: true, reports: results.map(r => ({ ...r, reason: REASONS[r.reason] })) })
}

// one at a time, a few reports full of photos are too much for one request
export async function adminReport(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const id = new URL(request.url).searchParams.get("id")
  const r = await env.carepkg.prepare("SELECT body_box, checked FROM reports WHERE id = ?").bind(id).first()
  if (!r) return nope(404)
  const body = await (r.checked ? unsealBig : unseal)(env, "report", r.body_box)
  return Response.json({ ok: true, checked: !!r.checked, body: JSON.parse(body) })
}

async function markSeen(env, id) {
  await env.carepkg.prepare("UPDATE reports SET seen = 1 WHERE id = ?").bind(id).run()
  const r = await env.carepkg.prepare("SELECT id, reason, msg_id FROM reports WHERE id = ?").bind(id).first()
  if (r && r.msg_id) await discord(env, { content: `${line(r)} · seen`, components: [] }, r.msg_id)
}

export async function adminSeen(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { id } = await request.json()
  await markSeen(env, id)
  return Response.json({ ok: true })
}

function ipOf(request) {
  return request.headers.get("CF-Connecting-IP")
}

async function ipHash(env, ip) {
  return hmac(env.PEPPER, `ip:${ip}`)
}

// one house gets millions of ipv6 addresses, but they all start with the same 4 groups
export async function netHash(env, request) {
  const ip = ipOf(request)
  if (!ip.includes(":")) return ipHash(env, ip)
  const [head, tail = ""] = ip.split("::")
  const a = head.split(":")
  const b = tail.split(":").filter(Boolean)
  return ipHash(env, [...a, ...Array(8 - a.length - b.length).fill("0"), ...b].slice(0, 4).join(":"))
}

async function remember(env, ban, request) {
  const ip = ipOf(request)
  if (!ip) return
  await env.carepkg.prepare(
    "UPDATE bans SET ip_hash = ?, ip = CASE WHEN kind = 'child' THEN ? ELSE NULL END WHERE id = ? AND ip_hash IS NULL"
  ).bind(await netHash(env, request), ip, ban).run()
}

export async function banned(env, emailHash, request) {
  const now = Date.now()
  const ip = ipOf(request)
  const byEmail = await env.carepkg.prepare("SELECT id FROM bans WHERE email_hash = ? AND email_until > ?").bind(emailHash, now).first()
  if (byEmail) return true
  if (!ip) return false
  const byIp = await env.carepkg.prepare("SELECT id FROM bans WHERE ip_hash = ? AND ip_until > ?").bind(await netHash(env, request), now).first()
  return !!byIp
}

export async function caught(env, ban, user, request) {
  // only here, because typing a banned email doesn't mean it's your email
  await remember(env, ban, request)
  await wipe(env, user, true)
}

export async function finishBans(env) {
  const now = Date.now()
  const db = env.carepkg
  const { results } = await db.prepare(
    "SELECT b.user_id FROM bans b JOIN users u ON u.id = b.user_id WHERE b.created <= ?"
  ).bind(now - DAY).all()
  for (const b of results) await wipe(env, b.user_id, true)
  await db.prepare("UPDATE bans SET ip_hash = NULL WHERE ip_until <= ?").bind(now).run()
  const gone = await db.prepare("DELETE FROM bans WHERE email_until <= ? AND keep_until <= ?").bind(now, now).run()
  return gone.meta.changes
}

export async function adminBan(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { report, kind } = await request.json()
  if (kind !== "normal" && kind !== "child") return nope()

  const db = env.carepkg
  const r = await db.prepare(
    "SELECT r.id, r.sender, r.reason, p.from_name, COALESCE(r.sender_hash, u.email_hash) AS hash FROM reports r " +
    "LEFT JOIN users u ON u.id = r.sender LEFT JOIN packages p ON p.id = r.package_id WHERE r.id = ?"
  ).bind(report).first()
  if (!r) return nope(404)
  if (!r.hash) return nope(409, { why: "that account is already gone" })
  // they might have deleted their account and come back with the same email
  const u = await db.prepare("SELECT id, username FROM users WHERE email_hash = ?").bind(r.hash).first() || { id: r.sender, username: r.from_name }

  const now = Date.now()
  await db.prepare(
    "INSERT INTO bans (user_id, email_hash, username, kind, reason, report_id, created, email_until, ip_until, keep_until) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(
    u.id, r.hash, kind === "child" ? u.username : null, kind, r.reason, r.id, now,
    now + 120 * DAY, now + 60 * DAY, kind === "child" ? now + 365 * DAY : 0
  ).run()

  await wipe(env, r.sender, false)
  if (u.id !== r.sender) await wipe(env, u.id, false)
  await db.prepare("DELETE FROM login_codes WHERE email_hash = ?").bind(r.hash).run()
  if (kind === "child") await db.prepare("UPDATE reports SET ncmec = 1 WHERE id = ?").bind(r.id).run()
  await markSeen(env, r.id)
  return Response.json({ ok: true })
}

export async function adminBans(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { results } = await env.carepkg.prepare(
    "SELECT id, kind, reason, username, ip, ip_hash IS NOT NULL AS has_ip, report_id, created, email_until, ip_until FROM bans ORDER BY id DESC"
  ).all()
  return Response.json({ ok: true, bans: results })
}

export async function adminUnban(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { id } = await request.json()
  await env.carepkg.prepare("DELETE FROM bans WHERE id = ?").bind(id).run()
  return Response.json({ ok: true })
}

async function account(env, u) {
  return {
    user: u.id,
    username: u.username,
    id: u.id_box ? await unseal(env, "ids", u.id_box) : "",
    verified: !!u.verified,
    done: !!(u.username && u.done)
  }
}

export async function adminUsers(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { results } = await env.carepkg.prepare(
    "SELECT id, username, id_box, verified, pub_key IS NOT NULL AS done FROM users WHERE gone = 0 ORDER BY created"
  ).all()
  const users = []
  for (const u of results) users.push(await account(env, u))
  return Response.json({ ok: true, users })
}

export async function adminFind(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { email } = await request.json()
  const u = await env.carepkg.prepare(
    "SELECT id, username, id_box, verified, pub_key IS NOT NULL AS done FROM users WHERE email_hash = ?"
  ).bind(await hmac(env.PEPPER, clean(email))).first()
  return Response.json({ ok: true, user: u ? await account(env, u) : null })
}

async function purge(env, user) {
  const db = env.carepkg
  const { results } = await db.prepare("SELECT id, to_user FROM packages WHERE from_user = ?").bind(user).all()
  await dropPackages(env, results.map(p => p.id))
  for (const to of new Set(results.map(p => p.to_user))) await notify(env, to, { type: "removed" })
  return results.length
}

// they might have deleted the reported account and come back with the same email
async function whoNow(env, id, report) {
  const u = await env.carepkg.prepare(
    "SELECT id FROM users WHERE gone = 0 AND (id = ? OR email_hash = (SELECT sender_hash FROM reports WHERE id = ?))"
  ).bind(id, report || 0).first()
  return u ? u.id : null
}

export async function adminAct(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { user: id, action, hours, rate, text, report } = await request.json()
  const db = env.carepkg
  const user = action === "purge" ? id : await whoNow(env, id, report)
  if (!user) return nope(404, { why: "that account is gone" })

  const h = Number(hours)
  const until = Date.now() + Math.min(Math.max(h, 1), 24 * 365) * HOUR
  let done = ""

  if (action === "warn") {
    const t = String(text || "").trim()
    if (!t || t.length > MAX_WARNING) return nope(400, { why: `write a warning, max ${MAX_WARNING} characters` })
    await db.prepare("INSERT INTO warnings (user_id, text, created) VALUES (?, ?, ?)").bind(user, t, Date.now()).run()
    await notify(env, user, { type: "warning" })
    done = "warned"
  } else if (action === "limit") {
    const n = Number(rate)
    if (!h || !Number.isInteger(n) || n < 1 || n > 20) return nope(400, { why: "pick a limit and a time" })
    await db.prepare("UPDATE users SET limited_until = ?, limit_rate = ? WHERE id = ?").bind(until, n, user).run()
    done = "limited"
  } else if (action === "suspend") {
    if (!h) return nope(400, { why: "how many hours?" })
    await db.prepare("UPDATE users SET suspended_until = ? WHERE id = ?").bind(until, user).run()
    await notify(env, user, { type: "suspended" })
    done = "suspended"
  } else if (action === "unsuspend") {
    await db.batch([
      db.prepare("UPDATE users SET suspended_until = 0, limited_until = 0 WHERE id = ?").bind(user),
      db.prepare("DELETE FROM held WHERE email_hash = (SELECT email_hash FROM users WHERE id = ?)").bind(user)
    ])
    done = "lifted"
  } else if (action === "strike") {
    if (report) {
      const r = await db.prepare("SELECT package_id FROM reports WHERE id = ?").bind(report).first()
      if (r && r.package_id) await dropPackages(env, [r.package_id])
    }
    const s = await db.prepare("UPDATE users SET strikes = strikes + 1 WHERE id = ? RETURNING strikes").bind(user).first()
    if (s.strikes >= MAX_STRIKES) {
      await notify(env, user, { type: "suspended" })
      await wipe(env, user, true)
      done = `strike ${s.strikes} of ${MAX_STRIKES}, account deleted`
    } else {
      await db.prepare("INSERT INTO warnings (user_id, text, created) VALUES (?, ?, ?)").bind(
        user, `You sent something you don't have the right to share. This is strike ${s.strikes} of ${MAX_STRIKES}. At ${MAX_STRIKES} your account is deleted.`, Date.now()
      ).run()
      await notify(env, user, { type: "warning" })
      done = `strike ${s.strikes} of ${MAX_STRIKES}`
    }
  } else if (action === "verify" || action === "unverify") {
    await db.prepare("UPDATE users SET verified = ? WHERE id = ?").bind(action === "verify" ? 1 : 0, user).run()
    done = `${action}d`
  } else if (action === "rename") {
    const name = await resetName(env, user)
    await db.prepare("INSERT INTO warnings (user_id, text, created) VALUES (?, ?, ?)").bind(
      user, `Your username broke the Terms, so it was changed to ${name}. You can pick a new one in settings.`, Date.now()
    ).run()
    await notify(env, user, { type: "warning" })
    done = `renamed to ${name}`
  } else if (action === "purge") {
    const now = await whoNow(env, id, report)
    const more = now && now !== id ? await purge(env, now) : 0
    done = `removed ${await purge(env, id) + more} packages`
  } else if (action === "delete") {
    await notify(env, user, { type: "suspended" })
    if (report) await wipe(env, user, true)
    else await leave(env, user)
    done = "deleted"
  } else {
    return nope()
  }

  if (report) await markSeen(env, report)
  return Response.json({ ok: true, done })
}

export async function adminRequest(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const { id, reason, note } = await request.json()
  if (!REASONS[reason]) return nope(400, { why: "pick a reason" })
  const t = String(note || "").trim()
  if (t.length > MAX_NOTE) return nope(400, { why: `notes can be up to ${MAX_NOTE} characters` })
  const user = await findById(env, id)
  if (!user) return nope(404, { why: "no one has that ID" })

  const body = JSON.stringify({ text: t, files: [] })
  const row = await env.carepkg.prepare(
    "INSERT INTO reports (reporter, sender, sender_hash, package_id, reason, body_box, created, seen) " +
    "SELECT 'email', id, email_hash, '', ?, ?, ?, 1 FROM users WHERE id = ? RETURNING id"
  ).bind(reason, await seal(env, "report", body), Date.now(), user).first()
  return Response.json({ ok: true, id: row.id })
}

export async function myData(request, env, user) {
  const db = env.carepkg
  const all = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results
  const when = t => (t ? new Date(t).toISOString() : null)

  const u = await db.prepare(
    "SELECT username, id_box, email_hash, created, agreed, safe_mode, verified, limited_until, limit_rate, " +
    "suspended_until, strikes, pub_key, locked_key, recent_box, receipts, findable FROM users WHERE id = ?"
  ).bind(user).first()

  // only the ones sent to them, what happened to theirs would give away blocks and turned off receipts
  const packages = await all(
    "SELECT p.id, p.status, p.created, p.expires, p.body_box, COALESCE(p.from_name, f.username) AS sender, " +
    "(SELECT COUNT(*) FROM files WHERE package_id = p.id) AS files, " +
    "(SELECT COALESCE(SUM(size), 0) FROM files WHERE package_id = p.id) AS bytes " +
    "FROM packages p LEFT JOIN users f ON f.id = p.from_user WHERE p.to_user = ? AND p.status != 'uploading'", user
  )

  const out = {
    exported: new Date().toISOString(),
    account: {
      username: u.username,
      id: u.id_box ? await unseal(env, "ids", u.id_box) : null,
      email_hash: u.email_hash,
      created: when(u.created),
      agreed_to_terms: when(u.agreed),
      safe_mode: !!u.safe_mode,
      verified: !!u.verified,
      limited_until: when(u.limited_until),
      limit_per_hour: u.limited_until > Date.now() ? u.limit_rate : null,
      suspended_until: when(u.suspended_until),
      copyright_strikes: u.strikes,
      public_key: u.pub_key,
      locked_private_key: u.locked_key,
      previously_sent_locked: u.recent_box,
      read_receipts: !!u.receipts,
      findable_by_username: !!u.findable
    },
    sent: (await all("SELECT created, opened, direct, box FROM sent WHERE user_id = ?", user)).map(s => ({
      sent: when(s.created),
      opened: !!s.opened,
      direct: !!s.direct,
      encrypted_copy: s.box
    })),
    packages: packages.map(p => ({
      id: p.id,
      sender: p.sender,
      status: p.status,
      sent: when(p.created),
      expires: when(p.expires),
      files: p.files,
      bytes: p.bytes,
      encrypted_contents: p.body_box
    })),
    trusted: (await all("SELECT u.username FROM trusts t JOIN users u ON u.id = t.trusted WHERE t.user_id = ? AND u.gone = 0", user)).map(r => r.username),
    blocked: (await all("SELECT u.username FROM blocks b JOIN users u ON u.id = b.blocked WHERE b.user_id = ? AND u.gone = 0", user)).map(r => r.username),
    warnings: (await all("SELECT text, created FROM warnings WHERE user_id = ?", user)).map(w => ({ text: w.text, sent: when(w.created) })),
    sessions: (await all("SELECT expires FROM sessions WHERE user_id = ?", user)).map(s => ({ expires: when(s.expires) })),
    username_changes: (await all("SELECT at FROM name_changes WHERE user_id = ?", user)).map(c => when(c.at)),
    reserved_old_names: (await all("SELECT name_key, until FROM old_names WHERE user_id = ?", user)).map(o => ({ name: o.name_key, until: when(o.until) }))
  }

  return new Response(JSON.stringify(out, null, 2), {
    headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="carepkg-data.json"' }
  })
}

export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  shout(msg) {
    for (const ws of this.ctx.getWebSockets()) ws.send(msg)
  }

  webSocketMessage() {}

  async give(id, month, cents) {
    if (!cents || await this.ctx.storage.get(`seen:${id}`)) return
    await this.ctx.storage.put(`seen:${id}`, true)
    await this.ctx.storage.put(`cents:${month}`, ((await this.ctx.storage.get(`cents:${month}`)) || 0) + cents)
  }

  async raised(month) {
    return (await this.ctx.storage.get(`cents:${month}`)) || 0
  }

  async relay(day) {
    const last = await this.ctx.storage.get("relay")
    const n = last?.day === day ? last.n : 0
    if (n >= RELAYS_A_DAY) return false
    await this.ctx.storage.put("relay", { day, n: n + 1 })
    return true
  }
}

export function board(env) {
  return env.board.get(env.board.idFromName("notice"))
}

async function current(env) {
  const row = await env.carepkg.prepare("SELECT text, align, updated FROM notice WHERE id = 1").first()
  return { text: row ? row.text : "", align: row ? row.align : "left", updated: row ? row.updated : 0 }
}

export async function notice(request, env) {
  return Response.json({ ok: true, ...(await current(env)) })
}

export async function noticeLive(request, env) {
  if (request.headers.get("Upgrade") !== "websocket") return nope(426)
  return board(env).fetch(request)
}

export async function adminNotice(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  return notice(request, env)
}

export async function setNotice(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const body = await request.json()
  const text = String(body.text || "").trim()
  const align = ["left", "center", "right"].includes(body.align) ? body.align : "left"
  if (text.length > MAX_NOTICE) return nope(400, { why: `max ${MAX_NOTICE} characters` })
  if (!text) {
    await env.carepkg.prepare("DELETE FROM notice WHERE id = 1").run()
  } else {
    await env.carepkg.prepare(
      "INSERT INTO notice (id, text, align, updated) VALUES (1, ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET text = excluded.text, align = excluded.align, updated = excluded.updated"
    ).bind(text, align, Date.now()).run()
  }
  await board(env).shout(JSON.stringify(await current(env)))
  return Response.json({ ok: true })
}

async function all(env) {
  const { results } = await env.carepkg.prepare(
    "SELECT version, text, created FROM news ORDER BY created DESC LIMIT 20"
  ).all()
  return results
}

export async function news(request, env) {
  return Response.json({ ok: true, news: await all(env) })
}

export async function adminNews(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  return news(request, env)
}

export async function setNews(request, env) {
  if (!(await allowed(request, env))) return nope(404)
  const body = await request.json()
  const version = String(body.version || "").trim()
  const text = String(body.text || "").trim()
  if (!version) return nope(400, { why: "needs a version" })
  if (text.length > MAX_NEWS) return nope(400, { why: `max ${MAX_NEWS} characters` })
  if (!text) {
    await env.carepkg.prepare("DELETE FROM news WHERE version = ?").bind(version).run()
    return Response.json({ ok: true })
  }
  await env.carepkg.prepare(
    "INSERT INTO news (version, text, created) VALUES (?, ?, ?) " +
    "ON CONFLICT(version) DO UPDATE SET text = excluded.text"
  ).bind(version, text, Date.now()).run()
  return Response.json({ ok: true })
}

function month() {
  return new Date().toLocaleString("en-CA", { timeZone: "America/Los_Angeles" }).slice(0, 7)
}

export async function kofi(request, env) {
  const form = await request.formData()
  const data = JSON.parse(form.get("data") || "{}")
  if (!env.KOFI_TOKEN) return nope(404)
  if (await hmac(env.PEPPER, String(data.verification_token)) !== await hmac(env.PEPPER, env.KOFI_TOKEN)) return nope(401)
  if (["Donation", "Subscription"].includes(data.type) && data.currency === "USD") {
    await board(env).give(String(data.message_id), month(), Math.round(Number(data.amount) * 100))
  }
  return Response.json({ ok: true })
}

export async function cost(request, env) {
  if (env.DEV) return Response.json({ ok: true, now: 50, goal: 100 })
  const cents = await board(env).raised(month())
  return Response.json({ ok: true, now: cents / 100, goal: Number(env.COST_GOAL) })
}
