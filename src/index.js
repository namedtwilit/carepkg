import { nope, HOUR, DAY } from "./util.js"
import {
  start, verify, me, seenWarning, logout, askDelete, deleteAccount, myId, renewId, setName, saveKeys, myKeys,
  keyFor, block, trust, unblock, untrust, settings, setSetting, whoami
} from "./account.js"
import {
  send, inbox, accept, decline, senderId, clear, pin, remove, startFile, putPart, finishFile, getPart,
  live, online, offer, answer, cancel, signal, finish, recent, setRecent, keepSent, sentList,
  removeSent, stopSend, dropFiles, dropPackages
} from "./sending.js"
import {
  stats, report, interaction, adminReports, adminReport, adminSeen, adminBan, adminBans, adminUnban, notice,
  noticeLive, adminNotice, setNotice, adminUsers, adminFind, adminAct, adminRequest, myData, kofi, cost, news,
  adminNews, setNews, finishBans, board
} from "./admin.js"

export { Mailbox } from "./sending.js"
export { Pager, Board } from "./admin.js"

const open = {
  "GET /api/ping": () => Response.json({ ok: true, time: Date.now() }),
  "POST /api/login/start": start,
  "POST /api/login/verify": verify,
  "GET /api/me": me,
  "POST /api/logout": logout,
  "POST /api/discord": interaction,
  "POST /api/kofi": kofi,
  "GET /api/cost": cost,
  "GET /api/admin/stats": stats,
  "GET /api/admin/reports": adminReports,
  "GET /api/admin/report": adminReport,
  "POST /api/admin/seen": adminSeen,
  "POST /api/admin/ban": adminBan,
  "GET /api/admin/bans": adminBans,
  "POST /api/admin/unban": adminUnban,
  "GET /api/notice": notice,
  "GET /api/notice/live": noticeLive,
  "GET /api/admin/notice": adminNotice,
  "POST /api/admin/notice": setNotice,
  "GET /api/news": news,
  "GET /api/admin/news": adminNews,
  "POST /api/admin/news": setNews,
  "GET /api/admin/users": adminUsers,
  "POST /api/admin/find": adminFind,
  "POST /api/admin/act": adminAct,
  "POST /api/admin/request": adminRequest
}

const routes = {
  "GET /api/account/delete": askDelete,
  "POST /api/account/delete": deleteAccount,
  "POST /api/name": setName,
  "GET /api/id": myId,
  "POST /api/id/new": renewId,
  "POST /api/keys": saveKeys,
  "GET /api/keys/mine": myKeys,
  "GET /api/keys/for": keyFor,
  "POST /api/send": send,
  "GET /api/inbox": inbox,
  "POST /api/inbox/accept": accept,
  "POST /api/inbox/decline": decline,
  "POST /api/inbox/sender": senderId,
  "POST /api/inbox/clear": clear,
  "POST /api/inbox/pin": pin,
  "POST /api/inbox/remove": remove,
  "POST /api/send/stop": stopSend,
  "POST /api/files/start": startFile,
  "PUT /api/files/part": putPart,
  "POST /api/files/done": finishFile,
  "GET /api/files/part": getPart,
  "GET /api/live": live,
  "GET /api/online": online,
  "POST /api/offer": offer,
  "POST /api/offer/answer": answer,
  "POST /api/offer/cancel": cancel,
  "POST /api/offer/done": finish,
  "POST /api/signal": signal,
  "GET /api/turn": turn,
  "POST /api/block": block,
  "POST /api/trust": trust,
  "POST /api/unblock": unblock,
  "POST /api/untrust": untrust,
  "GET /api/settings": settings,
  "POST /api/report": report,
  "GET /api/recent": recent,
  "POST /api/recent": setRecent,
  "GET /api/sent": sentList,
  "POST /api/sent": keepSent,
  "POST /api/sent/remove": removeSent,
  "POST /api/settings": setSetting,
  "POST /api/warning/seen": seenWarning,
  "GET /api/account/data": myData
}

const OUTSIDE = ["/api/discord", "/api/kofi"]
const PAUSED_TOO = ["GET /api/account/delete", "POST /api/account/delete", "GET /api/account/data"]

function adminHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "x-admin-key, content-type",
    "Access-Control-Allow-Methods": "GET, POST",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  }
}

async function admin(request, env, route) {
  const origin = request.headers.get("Origin")
  if (!env.ADMIN_ORIGIN || origin !== env.ADMIN_ORIGIN) return new Response("Not found", { status: 404 })
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: adminHeaders(origin) })
  if (!route) return new Response("Not found", { status: 404 })

  const res = await route(request, env)
  const out = new Response(res.body, res)
  for (const [k, v] of Object.entries(adminHeaders(origin))) out.headers.set(k, v)
  return out
}

async function turn(request, env, user) {
  const none = () => Response.json({ ok: true, ice: [] })
  if (!env.TURN_KEY_ID) return none()

  // relayed data costs money, so it's one login each per transfer.
  // the receiver asks for theirs just before their yes gets here
  const id = new URL(request.url).searchParams.get("id")
  const took = await env.carepkg.batch([
    env.carepkg.prepare("UPDATE offers SET from_relay = 1 WHERE id = ? AND from_user = ? AND accepted = 1 AND from_relay = 0").bind(id, user),
    env.carepkg.prepare("UPDATE offers SET to_relay = 1 WHERE id = ? AND to_user = ? AND to_relay = 0").bind(id, user)
  ])
  if (!took.some(r => r.meta.changes)) return none()
  const now = Date.now()
  const mine = await env.carepkg.prepare(
    "INSERT INTO send_log (user_id, target, kind, at) SELECT ?, ?, 'relay', ? " +
    "WHERE (SELECT COUNT(*) FROM send_log WHERE user_id = ? AND kind = 'relay' AND at > ?) < 6"
  ).bind(user, user, now, user, now - 2 * HOUR).run()
  if (!mine.meta.changes || !(await board(env).relay(Math.floor(now / DAY)))) return none()

  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { "Authorization": `Bearer ${env.TURN_KEY_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: 2 * 60 * 60 })
  })
  if (!r.ok) {
    console.log(`turn      ${r.status}`)
    return none()
  }

  // browsers block port 53, leaving those in just makes connecting slower
  const { iceServers } = await r.json()
  const ice = iceServers.map(s => ({ ...s, urls: [].concat(s.urls).filter(u => !u.includes(":53")) }))
  return Response.json({ ok: true, ice })
}

async function cleanup(env) {
  const db = env.carepkg
  const now = Date.now()

  const [codes, sessions, offers, sends, codeLog, reports, nc] = await db.batch([
    db.prepare("DELETE FROM login_codes WHERE expires <= ?").bind(now),
    db.prepare("DELETE FROM sessions WHERE expires <= ?").bind(now),
    db.prepare("DELETE FROM offers WHERE created <= ?").bind(now - DAY),
    db.prepare("DELETE FROM send_log WHERE at <= ?").bind(now - 2 * HOUR),
    db.prepare("DELETE FROM code_log WHERE at <= ?").bind(now - 2 * HOUR),
    db.prepare("DELETE FROM reports WHERE ncmec = 0 AND created <= ?").bind(now - 30 * DAY),
    db.prepare("DELETE FROM reports WHERE ncmec = 1 AND created <= ?").bind(now - 365 * DAY),
    db.prepare("DELETE FROM old_names WHERE until <= ?").bind(now),
    db.prepare("DELETE FROM name_changes WHERE at <= ?").bind(now - 30 * DAY),
    db.prepare("DELETE FROM sent WHERE expires <= ?").bind(now)
  ])

  const { results } = await db.prepare(
    "SELECT id, pinned FROM packages WHERE (expires <= ? OR (status = 'uploading' AND created <= ?)) " +
    "AND (pinned = 0 OR id IN (SELECT package_id FROM files)) LIMIT 1000"
  ).bind(now, now - DAY).all()
  await dropFiles(env, results.filter(p => p.pinned).map(p => p.id))
  await dropPackages(env, results.filter(p => !p.pinned).map(p => p.id))

  const empty = "SELECT id FROM users WHERE gone = 1 AND NOT EXISTS (SELECT 1 FROM packages WHERE from_user = users.id OR to_user = users.id)"
  await db.batch([
    db.prepare(
      "UPDATE users SET gone_hash = NULL WHERE gone = 1 AND NOT EXISTS (SELECT 1 FROM packages WHERE from_user = users.id AND expires > ?)"
    ).bind(now),
    db.prepare(`DELETE FROM blocks WHERE blocked IN (${empty}) OR user_id IN (${empty})`),
    db.prepare(`DELETE FROM trusts WHERE trusted IN (${empty}) OR user_id IN (${empty})`),
    db.prepare(`DELETE FROM offers WHERE from_user IN (${empty}) OR to_user IN (${empty})`),
    ...["sessions", "sent", "name_changes"].map(t => db.prepare(`DELETE FROM ${t} WHERE user_id IN (${empty})`)),
    db.prepare(`DELETE FROM users WHERE id IN (${empty})`),
    db.prepare("DELETE FROM held WHERE until <= ?").bind(now),
    db.prepare("DELETE FROM codes WHERE expires <= ?").bind(now),
    db.prepare("UPDATE users SET limited_until = 0, limit_rate = 5 WHERE limited_until > 0 AND limited_until <= ?").bind(now),
    db.prepare("UPDATE users SET suspended_until = 0 WHERE suspended_until > 0 AND suspended_until <= ?").bind(now)
  ])

  const bans = await finishBans(env)

  console.log(
    `cleanup   packages ${results.length}   codes ${codes.meta.changes}   sessions ${sessions.meta.changes}   ` +
    `offers ${offers.meta.changes}   logs ${sends.meta.changes + codeLog.meta.changes}   ` +
    `reports ${reports.meta.changes + nc.meta.changes}   bans ${bans}`
  )
}

async function api(request, env, key, url) {
  if (url.pathname.startsWith("/api/admin/")) return admin(request, env, open[key])
  // other sites could sign people in to an account that isn't theirs
  const origin = request.headers.get("Origin")
  if (request.method !== "GET" && origin && origin !== url.origin && !OUTSIDE.includes(url.pathname)) return nope(403)
  if (open[key]) return open[key](request, env)
  const user = await whoami(request, env, PAUSED_TOO.includes(key))
  if (!user) return nope(401)
  return routes[key](request, env, user)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const key = `${request.method} ${url.pathname}`
    if (!open[key] && !routes[key] && !url.pathname.startsWith("/api/admin/")) return env.ASSETS.fetch(request)

    const res = await api(request, env, key, url)
    if (res.status === 101) return res
    const out = new Response(res.body, res)
    out.headers.set("X-Content-Type-Options", "nosniff")
    out.headers.set("Cache-Control", "no-store")
    return out
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(cleanup(env))
  }
}
