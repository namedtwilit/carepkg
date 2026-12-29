import { DurableObject } from "cloudflare:workers"
import { randomHex, hmac, seal, unseal, nope, HOUR, DAY } from "./util.js"
import { findTarget, compact, allowedFrom, trusts, takeSend } from "./account.js"

const MAX_FILES = 20
const MAX_PINS = 10
const CHUNK = 8 * 1024 * 1024
const MAX_PACKAGE = 2 * 1024 * 1024 * 1024
const TAG = 16
const MAX_HELD = 5 * 1024 * 1024 * 1024
const MAX_BOXES = 20 * 1024 * 1024
const HAS_ROOM = "(SELECT COALESCE(SUM(f.size), 0) FROM files f JOIN packages p ON p.id = f.package_id WHERE p.from_user = ?) <= ? " +
  "AND (SELECT COALESCE(SUM(LENGTH(body_box)), 0) FROM packages WHERE from_user = ?) <= ?"
const FULL = "you have too much stored right now, try again later"

// browsers read a list where text should be, the server doesn't, so nobody could report it
function goodBox(box) {
  try {
    const b = JSON.parse(box)
    return [b.eph, b.iv, b.data].every(x => typeof x === "string")
  } catch {
    return false
  }
}

// blocked people still get to upload, it just goes nowhere, or they could tell from it finishing instantly
async function fakeId(env, user, half = randomHex(6)) {
  return half + (await hmac(env.PEPPER, `nowhere:${user}:${half}`)).slice(0, 12)
}

async function isFake(env, user, id) {
  return typeof id === "string" && id === await fakeId(env, user, id.slice(0, 12))
}

export async function send(request, env, user) {
  const db = env.carepkg

  const { to, box, sizes = [] } = await request.json()
  if (typeof box !== "string" || !box) return nope(400, { why: "empty" })
  if (!goodBox(box) || /[^\x20-\x7e]/.test(box)) return nope()
  if (!Array.isArray(sizes) || sizes.length > MAX_FILES) return nope(400, { why: `max ${MAX_FILES} files` })
  if (!sizes.every(s => Number.isInteger(s) && s >= 0)) return nope()
  // every file can bring a preview with it, so more files get a bigger box
  if (box.length > Math.min(1000000, 20000 + 50000 * sizes.length)) return nope(400, { why: "too long" })
  const total = sizes.reduce((a, b) => a + b, 0)
  if (total > MAX_PACKAGE) return nope(400, { why: "over 2GB, they need to be online" })

  const me = await db.prepare("SELECT username, id_box FROM users WHERE id = ?").bind(user).first()
  if (!me.username) return nope(400, { why: "pick a username first" })

  const target = await findTarget(env, to)
  if (!target) return nope(404, { why: "no one has that ID or username" })

  const room = [user, MAX_HELD - total, user, MAX_BOXES - box.length]
  const fits = await db.prepare(`SELECT ${HAS_ROOM} AS ok`).bind(...room).first()
  if (!fits.ok) return nope(409, { why: FULL })

  const slow = await takeSend(env, user, target, "pkg")
  if (slow) return nope(429, { why: slow })

  if (!(await allowedFrom(env, target, user))) {
    return Response.json({ ok: true, id: await fakeId(env, user), files: await Promise.all(sizes.map(() => fakeId(env, user))) })
  }
  const id = randomHex(12)
  const now = Date.now()
  const files = sizes.map(() => randomHex(12))
  const [saved] = await db.batch([
    db.prepare(
      "INSERT INTO packages (id, from_user, to_user, body_box, status, created, expires, from_id, from_name) " +
      `SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${HAS_ROOM} AND EXISTS (SELECT 1 FROM users WHERE id = ? AND gone = 0)`
    ).bind(
      id, user, target, box, sizes.length ? "uploading" : "waiting", now, now + 7 * DAY, me.id_box, me.username, ...room, target
    ),
    ...sizes.map((size, i) => db.prepare(
      "INSERT INTO files (id, package_id, idx, size, parts) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM packages WHERE id = ?)"
    ).bind(files[i], id, i, size, partsFor(size), id))
  ])
  if (!saved.meta.changes) return nope(409, { why: FULL })

  if (!sizes.length) await notify(env, target, { type: "inbox" })
  return Response.json({ ok: true, id, files })
}

export async function inbox(request, env, user) {
  const db = env.carepkg

  const { results } = await db.prepare(
    "SELECT p.id, CASE WHEN p.status = 'accepted' THEN p.body_box END AS body_box, p.status, p.created, p.pinned, COALESCE(p.from_name, u.username) AS username, " +
    "t.trusted IS NOT NULL AS trusted FROM packages p " +
    "JOIN users u ON u.id = p.from_user " +
    "LEFT JOIN trusts t ON t.user_id = p.to_user AND t.trusted = p.from_user " +
    "WHERE p.to_user = ? AND p.status IN ('waiting', 'accepted') AND (p.expires > ? OR p.pinned = 1) " +
    "ORDER BY p.pinned DESC, p.created DESC LIMIT 50"
  ).bind(user, Date.now()).all()

  const sent = await db.prepare(
    "SELECT f.id, f.size, f.package_id FROM files f JOIN packages p ON p.id = f.package_id WHERE p.to_user = ? ORDER BY f.idx"
  ).bind(user).all()
  const files = Object.groupBy(sent.results, f => f.package_id)

  const items = []
  for (const r of results) {
    const mine = files[r.id] || []
    const item = {
      id: r.id, from: r.username, created: r.created, status: r.status, trusted: !!r.trusted, pinned: !!r.pinned, box: null, files: []
    }
    if (r.status === "accepted") {
      item.box = r.body_box
      item.files = mine.map(f => ({ id: f.id, size: f.size }))
    } else {
      item.count = mine.length
      item.total = mine.reduce((a, f) => a + f.size, 0)
    }
    items.push(item)
  }
  return Response.json({ ok: true, items })
}

export async function senderId(request, env, user) {
  const { id } = await request.json()

  const row = await env.carepkg.prepare(
    "SELECT p.from_id, u.id_hash FROM packages p JOIN users u ON u.id = p.from_user " +
    "WHERE p.id = ? AND p.to_user = ? AND p.status = 'accepted'"
  ).bind(id, user).first()
  if (!row || !row.from_id) return nope(404)

  const theirs = await unseal(env, "ids", row.from_id)
  const current = await hmac(env.PEPPER, compact(theirs)) === row.id_hash
  return Response.json({ ok: true, id: theirs, current })
}

export async function accept(request, env, user) {
  const { id } = await request.json()
  const r = await env.carepkg.prepare("UPDATE packages SET status = 'accepted' WHERE id = ? AND to_user = ? AND status = 'waiting'")
    .bind(id, user).run()
  if (r.meta.changes) await opened(env, id, user)
  return Response.json({ ok: true })
}

export async function clear(request, env, user) {
  const { results } = await env.carepkg.prepare(
    "SELECT id FROM packages WHERE to_user = ? AND status = 'accepted' AND pinned = 0"
  ).bind(user).all()
  await dropPackages(env, results.map(r => r.id))
  return Response.json({ ok: true, cleared: results.length })
}

export async function remove(request, env, user) {
  const { id } = await request.json()
  const row = await env.carepkg.prepare("SELECT id FROM packages WHERE id = ? AND to_user = ? AND status = 'accepted'")
    .bind(id, user).first()
  if (!row) return nope(404)
  await dropPackages(env, [row.id])
  return Response.json({ ok: true })
}

export async function pin(request, env, user) {
  const { id, on } = await request.json()
  const db = env.carepkg
  const r = await db.prepare(
    "UPDATE packages SET pinned = ? WHERE id = ? AND to_user = ? AND status = 'accepted' " +
    "AND (? = 0 OR (SELECT COUNT(*) FROM packages WHERE to_user = ? AND pinned = 1) < ?)"
  ).bind(on ? 1 : 0, id, user, on ? 1 : 0, user, MAX_PINS).run()
  if (!r.meta.changes) return on ? nope(409, { why: `you can pin up to ${MAX_PINS}` }) : nope(404)
  return Response.json({ ok: true })
}

export async function decline(request, env, user) {
  const { id } = await request.json()
  const row = await env.carepkg.prepare("SELECT id FROM packages WHERE id = ? AND to_user = ?").bind(id, user).first()
  if (!row) return nope(404)
  await dropPackages(env, [row.id])
  return Response.json({ ok: true })
}

function partsFor(size) {
  return Math.max(1, Math.ceil(size / CHUNK))
}

async function ownFile(env, user, file) {
  return env.carepkg.prepare(
    "SELECT f.id, f.package_id, f.size, f.parts, f.upload_id FROM files f JOIN packages p ON p.id = f.package_id " +
    "WHERE f.id = ? AND p.from_user = ? AND p.status = 'uploading' AND f.done = 0"
  ).bind(file, user).first()
}

export async function startFile(request, env, user) {
  const { file } = await request.json()
  const row = await ownFile(env, user, file)
  if (!row) return await isFake(env, user, file) ? Response.json({ ok: true }) : nope(404)

  if (row.upload_id) return Response.json({ ok: true })

  const up = await env.files.createMultipartUpload(row.id)
  const r = await env.carepkg.prepare("UPDATE files SET upload_id = ? WHERE id = ? AND upload_id IS NULL").bind(up.uploadId, row.id).run()
  if (!r.meta.changes) await up.abort()
  return Response.json({ ok: true })
}

export async function putPart(request, env, user) {
  const url = new URL(request.url)
  const file = url.searchParams.get("file")
  const row = await ownFile(env, user, file)
  if (!row && await isFake(env, user, file)) {
    await request.arrayBuffer()
    // a made up etag looks different from a real one, so this gets a real one and throws the upload away
    const up = await env.files.createMultipartUpload(file)
    const part = await up.uploadPart(1, new Uint8Array(1))
    await up.abort()
    return Response.json({ ok: true, etag: part.etag })
  }
  if (!row || !row.upload_id) return nope(404)

  const n = Number(url.searchParams.get("n"))
  if (!Number.isInteger(n) || n < 1 || n > row.parts) return nope()

  const buf = await request.arrayBuffer()
  if (buf.byteLength !== Math.min(CHUNK, row.size - (n - 1) * CHUNK) + TAG) return nope(413)

  const up = env.files.resumeMultipartUpload(row.id, row.upload_id)
  const part = await up.uploadPart(n, buf)
  return Response.json({ ok: true, etag: part.etag })
}

export async function finishFile(request, env, user) {
  const db = env.carepkg
  const { file, parts } = await request.json()
  const row = await ownFile(env, user, file)
  if (!row) {
    if (await isFake(env, user, file)) return Response.json({ ok: true })
    // the answer can get lost on bad internet, so asking again after it worked has to be fine
    const done = await db.prepare(
      "SELECT 1 FROM files f JOIN packages p ON p.id = f.package_id WHERE f.id = ? AND p.from_user = ? AND f.done = 1"
    ).bind(file, user).first()
    return done ? Response.json({ ok: true }) : nope(404)
  }
  if (!row.upload_id) return nope(404)
  if (!Array.isArray(parts) || parts.length !== row.parts) return nope()

  await env.files.resumeMultipartUpload(row.id, row.upload_id).complete(parts)
  await db.prepare("UPDATE files SET done = 1 WHERE id = ?").bind(row.id).run()

  const left = await db.prepare("SELECT COUNT(*) AS n FROM files WHERE package_id = ? AND done = 0").bind(row.package_id).first()
  if (left.n === 0) {
    await db.prepare("UPDATE packages SET status = 'waiting' WHERE id = ?").bind(row.package_id).run()
    const pkg = await db.prepare("SELECT to_user FROM packages WHERE id = ?").bind(row.package_id).first()
    await notify(env, pkg.to_user, { type: "inbox" })
  }
  return Response.json({ ok: true })
}

export async function stopSend(request, env, user) {
  const { id } = await request.json()
  const row = await env.carepkg.prepare("SELECT id FROM packages WHERE id = ? AND from_user = ? AND status = 'uploading'")
    .bind(id, user).first()
  if (!row) return await isFake(env, user, id) ? Response.json({ ok: true }) : nope(404)
  await dropPackages(env, [row.id])
  return Response.json({ ok: true })
}

export async function getPart(request, env, user) {
  const url = new URL(request.url)

  const row = await env.carepkg.prepare(
    "SELECT f.id, f.size, f.parts FROM files f JOIN packages p ON p.id = f.package_id " +
    "WHERE f.id = ? AND p.to_user = ? AND p.status = 'accepted' AND p.expires > ?"
  ).bind(url.searchParams.get("file"), user, Date.now()).first()
  if (!row) return nope(404)

  const n = Number(url.searchParams.get("n"))
  if (!Number.isInteger(n) || n < 0 || n >= row.parts) return nope()

  const length = Math.min(CHUNK, row.size - n * CHUNK) + TAG
  const obj = await env.files.get(row.id, { range: { offset: n * (CHUNK + TAG), length } })
  return new Response(obj.body, { headers: { "Content-Type": "application/octet-stream" } })
}

export async function dropFiles(env, pkgs) {
  const db = env.carepkg
  const ids = JSON.stringify(pkgs)
  const { results } = await db.prepare(
    "SELECT id, upload_id, done FROM files WHERE package_id IN (SELECT value FROM json_each(?))"
  ).bind(ids).all()

  // r2 throws away unfinished uploads by itself after a week, so a big pile of them can wait for that
  for (const f of results.filter(f => !f.done && f.upload_id).slice(0, 20)) {
    await env.files.resumeMultipartUpload(f.id, f.upload_id).abort().catch(() => {})
  }
  for (let i = 0; i < results.length; i += 1000) await env.files.delete(results.slice(i, i + 1000).map(f => f.id))
  await db.prepare("DELETE FROM files WHERE package_id IN (SELECT value FROM json_each(?))").bind(ids).run()
}

export async function dropPackages(env, pkgs) {
  if (!pkgs.length) return
  await dropFiles(env, pkgs)
  await env.carepkg.prepare("DELETE FROM packages WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(pkgs)).run()
}

export async function offer(request, env, user) {
  const db = env.carepkg

  const { to, box } = await request.json()
  if (typeof box !== "string" || box.length > 64000 || !goodBox(box)) return nope()

  const me = await db.prepare("SELECT username, email_hash FROM users WHERE id = ?").bind(user).first()
  if (!me.username) return nope(400, { why: "pick a username first" })

  const target = await findTarget(env, to)
  if (!target) return nope(404, { why: "no one has that ID or username" })

  // after 10 popups they didn't say yes to, act like they're offline
  const asked = await db.prepare("SELECT COUNT(*) AS n FROM send_log WHERE user_id = ? AND target = ? AND kind = 'live' AND at > ?")
    .bind(user, target, Date.now() - HOUR).first()
  if (asked.n >= 10) return nope(429, { why: "they didn't answer", unanswered: true })

  const slow = await takeSend(env, user, target, "live")
  if (slow) return nope(429, { why: slow })

  const id = randomHex(12)
  if (!(await allowedFrom(env, target, user))) return nope(409, { why: "they went offline" })
  await db.prepare("INSERT INTO offers (id, from_user, to_user, created) VALUES (?, ?, ?, ?)")
    .bind(id, user, target, Date.now()).run()

  const proof = await seal(env, "offer", JSON.stringify({
    id, from: user, sender: me.email_hash, to: target, hash: await hmac(env.PEPPER, box), at: Date.now()
  }))
  const trusted = target === user || await trusts(env, target, user)
  const seen = await notify(env, target, { type: "offer", id, from: me.username, box, proof, trusted })
  if (!seen) {
    await db.prepare("DELETE FROM offers WHERE id = ?").bind(id).run()
    return nope(409, { why: "they went offline" })
  }
  return Response.json({ ok: true, id })
}

export async function answer(request, env, user) {
  const { id, yes } = await request.json()

  const row = await env.carepkg.prepare("SELECT from_user FROM offers WHERE id = ? AND to_user = ?").bind(id, user).first()
  if (!row) return nope(404)
  if (yes) {
    await env.carepkg.batch([
      env.carepkg.prepare("DELETE FROM send_log WHERE user_id = ? AND target = ? AND kind = 'live'").bind(row.from_user, user),
      env.carepkg.prepare("UPDATE offers SET accepted = 1 WHERE id = ?").bind(id)
    ])
  } else await env.carepkg.prepare("DELETE FROM offers WHERE id = ?").bind(id).run()

  await notify(env, row.from_user, { type: "answer", id, yes: !!yes })
  return Response.json({ ok: true })
}

export async function cancel(request, env, user) {
  const { id } = await request.json()

  const row = await env.carepkg.prepare("SELECT to_user FROM offers WHERE id = ? AND from_user = ?").bind(id, user).first()
  if (!row) return nope(404)
  await env.carepkg.prepare("DELETE FROM offers WHERE id = ?").bind(id).run()

  await notify(env, row.to_user, { type: "cancel", id })
  return Response.json({ ok: true })
}

export async function signal(request, env, user) {
  const { id, data } = await request.json()
  if (JSON.stringify(data || null).length > 20000) return nope()

  const row = await env.carepkg.prepare("SELECT from_user, to_user FROM offers WHERE id = ?").bind(id).first()
  if (!row) return nope(404)

  let other = null
  if (row.from_user === user) other = row.to_user
  else if (row.to_user === user) other = row.from_user
  if (!other) return nope(404)

  await notify(env, other, { type: "signal", id, data })
  return Response.json({ ok: true })
}

export async function finish(request, env, user) {
  const { id } = await request.json()
  await env.carepkg.prepare("DELETE FROM offers WHERE id = ? AND (from_user = ? OR to_user = ?)").bind(id, user, user).run()
  return Response.json({ ok: true })
}

export class Mailbox extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  online() {
    return this.ctx.getWebSockets().length > 0
  }

  deliver(msg) {
    const all = this.ctx.getWebSockets()
    for (const ws of all) ws.send(JSON.stringify(msg))
    return all.length
  }

  webSocketMessage() {}
}

function box(env, user) {
  return env.mailbox.get(env.mailbox.idFromName(user))
}

export async function notify(env, user, msg) {
  return box(env, user).deliver(msg)
}

export async function live(request, env, user) {
  if (request.headers.get("Upgrade") !== "websocket") return nope(426)
  return box(env, user).fetch(request)
}

export async function online(request, env, user) {
  const target = await findTarget(env, new URL(request.url).searchParams.get("to"))
  if (!target) return nope(404, { why: "no one has that ID or username" })
  if (!(await allowedFrom(env, target, user))) return Response.json({ ok: true, online: false })
  const direct = target === user || (await trusts(env, user, target) && await trusts(env, target, user))
  return Response.json({ ok: true, online: await box(env, target).online(), direct })
}

export async function keepSent(request, env, user) {
  const { box, direct, pkg } = await request.json()
  if (pkg !== null && (typeof pkg !== "string" || pkg.length > 24)) return nope()
  if (typeof box !== "string" || box.length > 20000 || !box.startsWith('{"eph":')) return nope()
  const now = Date.now()
  await env.carepkg.prepare(
    "INSERT INTO sent (id, user_id, package_id, box, opened, direct, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(randomHex(12), user, pkg, box, direct ? 1 : 0, direct ? 1 : 0, now, now + 7 * DAY).run()
  await env.carepkg.prepare(
    "DELETE FROM sent WHERE user_id = ? AND id NOT IN (SELECT id FROM sent WHERE user_id = ? ORDER BY created DESC LIMIT 50)"
  ).bind(user, user).run()
  return Response.json({ ok: true })
}

export async function sentList(request, env, user) {
  const { results } = await env.carepkg.prepare(
    "SELECT id, box, opened, direct, created FROM sent WHERE user_id = ? AND expires > ? ORDER BY created DESC LIMIT 50"
  ).bind(user, Date.now()).all()
  return Response.json({ ok: true, items: results })
}

export async function removeSent(request, env, user) {
  const { id } = await request.json()
  await env.carepkg.prepare("DELETE FROM sent WHERE id = ? AND user_id = ?").bind(id, user).run()
  return Response.json({ ok: true })
}

async function opened(env, pkg, receiver) {
  const row = await env.carepkg.prepare("SELECT receipts FROM users WHERE id = ?").bind(receiver).first()
  if (!row || !row.receipts) return
  await env.carepkg.prepare(
    "UPDATE sent SET opened = 1 WHERE package_id = ? AND user_id = (SELECT from_user FROM packages WHERE id = ?)"
  ).bind(pkg, pkg).run()
}

export async function recent(request, env, user) {
  const row = await env.carepkg.prepare("SELECT recent_box FROM users WHERE id = ?").bind(user).first()
  return Response.json({ ok: true, box: row.recent_box })
}

export async function setRecent(request, env, user) {
  const { box } = await request.json()
  if (box !== null && (typeof box !== "string" || box.length > 8000 || !box.startsWith('{"eph":'))) return nope()
  await env.carepkg.prepare("UPDATE users SET recent_box = ? WHERE id = ?").bind(box, user).run()
  return Response.json({ ok: true })
}
