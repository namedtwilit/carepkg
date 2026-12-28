const gate = document.querySelector(".gate")
const board = document.querySelector(".board")
const updated = document.querySelector(".updated")
const forget = document.querySelector(".forget")
const meterFill = document.querySelector(".meter-fill")
const segbar = document.querySelector(".segbar")
const legend = document.querySelector(".legend")
const checks = document.querySelector(".checks")
const facts = document.querySelector(".facts tbody")
const tip = document.querySelector(".tip")
const reportList = document.querySelector(".reports:not(.bans)")
const banList = document.querySelector(".bans")
const bannerForm = document.querySelector(".banner-form")
const alignBtns = document.querySelectorAll(".aligns button")
let align = "left"
let alignPicked = false
const newsForm = document.querySelector(".news-form")
const newsList = document.querySelector(".news")
const accountList = document.querySelector(".accounts.all")
const findForm = document.querySelector(".find-form")
const found = document.querySelector(".found")
const requestForm = document.querySelector(".request-form")
const actBox = document.querySelector(".act")
const actYes = actBox.querySelector(".act-yes")
let acting = null
let actView = "main"
let actTimer = null
const shown = new Set()
const STATUSES = [
  ["uploading", "Uploading"],
  ["waiting", "Waiting"],
  ["accepted", "Accepted"],
]
let lastTime = 0
let lastReports = []
const bodies = new Map()

function server() {
  return localStorage.getItem("adminServer") || "http://localhost:8787"
}

function borrow() {
  const css = document.createElement("link")
  css.rel = "stylesheet"
  css.href = `${server()}/style.css`
  document.head.prepend(css)
  const js = document.createElement("script")
  js.src = `${server()}/shared.js`
  document.body.append(js)
}

function size(n) {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

function el(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function put(name, text) {
  for (const e of document.querySelectorAll(`[data-v="${name}"]`)) e.textContent = text
}

function check(ok, title, detail) {
  const li = el("li")
  li.append(el("span", `mark ${ok ? "good" : "bad"}`, ok ? "✓" : "✕"))
  li.append(el("span", "", `${ok ? "Pass" : "Fail"}: ${title}`))
  li.append(el("span", "check-detail", detail))
  return li
}

function hover(node, text) {
  node.addEventListener("mousemove", e => {
    tip.hidden = false
    tip.textContent = text
    tip.style.left = `${e.clientX + 14}px`
    tip.style.top = `${e.clientY + 14}px`
  })
  node.addEventListener("mouseleave", () => { tip.hidden = true })
}

function draw(d) {
  const month = new Date().toLocaleString("en-US", { month: "long" })

  put("users", d.users.total)
  put("usersFresh", `+${d.users.fresh} in the last day`)
  put("waiting", d.packages.waiting)
  put("holdSize", `${d.hold.n} file${d.hold.n === 1 ? "" : "s"} on hold · ${size(d.hold.bytes)}`)
  put("filesDone", d.files.done)
  put("storedSize", size(d.files.stored))
  put("offers", d.offers)
  put("uploadingSize", `${size(d.files.uploading)} uploading now`)

  const pct = Math.min(100, d.storage.gb / d.storage.freeGb * 100)
  meterFill.style.width = `${pct}%`
  put("storageText", `${d.storage.gb.toFixed(2)} GB of ${d.storage.freeGb} GB used (${pct.toFixed(1)}%)`)
  put("cost", `Est. ${month}: $${d.storage.estimate.toFixed(2)}`)

  const total = STATUSES.reduce((a, [k]) => a + d.packages[k], 0)
  put("pkgTotal", `${total} active · ${d.expired} expired`)
  segbar.replaceChildren()
  legend.replaceChildren()
  for (const [k, label] of STATUSES) {
    const n = d.packages[k]
    if (n) {
      const seg = el("div", "seg")
      seg.style.flex = String(n)
      seg.style.background = `var(--s-${k})`
      hover(seg, `${label}: ${n} (${Math.round(n / total * 100)}%)`)
      segbar.append(seg)
    }
    const li = el("li")
    const sw = el("span", "swatch")
    sw.style.background = `var(--s-${k})`
    li.append(sw, el("span", "", label), el("b", "", String(n)))
    legend.append(li)
  }

  const c = d.checks
  checks.replaceChildren(
    check(c.emails.bad === 0, "no readable emails stored", `${c.emails.total - c.emails.bad} of ${c.emails.total} stored as one-way hashes`),
    check(c.keys.bad === 0, "private keys locked by passphrase", `${c.keys.total - c.keys.bad} of ${c.keys.total} locked, passphrases never sent`),
    check(c.boxes.bad === 0, "messages end-to-end encrypted", `${c.boxes.total - c.boxes.bad} of ${c.boxes.total} locked in the sender's browser`),
    check(c.ids.bad === 0, "IDs stored encrypted", `${c.ids.total - c.ids.bad} of ${c.ids.total} encrypted, none readable`)
  )

  const rows = [
    ["New users (24h)", d.users.fresh],
    ["New packages (24h)", d.freshPkgs],
    ["Users with a username", `${d.users.named} / ${d.users.total}`],
    ["Users with keys set up", `${d.users.keyed} / ${d.users.total}`],
    ["Signed-in sessions", d.sessions],
    ["Login codes waiting", d.codes],
    ["Files on hold", `${d.hold.n} · ${size(d.hold.bytes)}`],
    ["Expired, waiting for cleanup", d.expired],
  ]
  facts.replaceChildren(...rows.map(([k, v]) => {
    const tr = el("tr")
    tr.append(el("td", "", k), el("td", "", String(v)))
    return tr
  }))

  lastTime = d.time
}

function ago(t) {
  const s = Math.floor((Date.now() - t) / 1000)
  if (s < 60) return "just now"
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

async function send(path, body) {
  const r = await fetch(`${server()}${path}`, {
    method: "POST",
    headers: { "x-admin-key": localStorage.getItem("adminKey"), "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
  load()
  return r.json()
}

function sure(text, fn) {
  const b = el("button", "small-btn danger-btn", text)
  b.onclick = async () => {
    if (b.textContent !== "sure?") {
      b.textContent = "sure?"
      setTimeout(() => { b.textContent = text }, 3000)
      return
    }
    const r = await fn()
    if (r && !r.ok) b.textContent = r.why || "didn't work"
  }
  return b
}

function day(t) {
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

function drawBans(bans) {
  put("banCount", `${bans.length} active`)
  if (!bans.length) {
    banList.replaceChildren(el("li", "none", "no bans"))
    return
  }
  banList.replaceChildren(...bans.map(b => {
    const li = el("li", "report")
    const top = el("div", "report-top")
    top.append(
      el("strong", "", `Ban #${b.id} · ${b.kind === "child" ? "child safety" : "normal"}`),
      el("span", "dim", `from report #${b.report_id} · ${ago(b.created)}`)
    )
    const un = sure("unban", () => send("/api/admin/unban", { id: b.id }))
    un.classList.add("push")
    top.append(un)
    li.append(top)
    const ip = b.has_ip ? `IP blocked until ${day(b.ip_until)}` : "IP not caught yet"
    li.append(el("span", "ids", `email blocked until ${day(b.email_until)} · ${ip}`))
    if (b.kind === "child") li.append(el("span", "ids", `username ${b.username || "?"} · real IP ${b.ip || "not caught yet"}`))
    return li
  }))
}

function drawNews(news) {
  put("newsState", news.length ? `latest ${news[0].version}` : "none yet")
  if (!news.length) {
    newsList.replaceChildren(el("li", "none", "nothing published"))
    return
  }
  newsList.replaceChildren(...news.map(n => {
    const li = el("li", "report")
    const top = el("div", "report-top")
    top.append(el("strong", "", n.version), el("span", "dim", ago(n.created)))
    const edit = el("button", "small-btn quiet push", "edit")
    edit.onclick = () => {
      newsForm.version.value = n.version
      newsForm.text.value = n.text
      newsForm.text.focus()
    }
    top.append(edit, sure("delete", () => send("/api/admin/news", { version: n.version, text: "" })))
    li.append(top, el("span", "ids", n.text.split("\n")[0]))
    return li
  }))
}

async function openReport(id) {
  if (bodies.has(id)) return
  bodies.set(id, null)
  const r = await fetch(`${server()}/api/admin/report?id=${id}`, { headers: { "x-admin-key": localStorage.getItem("adminKey") } })
  bodies.set(id, await r.json())
  drawReports(lastReports)
}

function drawReports(reports) {
  lastReports = reports
  const open = reports.filter(r => !r.seen).length
  put("reportCount", `${open} new · ${reports.length} total`)
  if (!reports.length) {
    reportList.replaceChildren(el("li", "none", "no reports"))
    return
  }
  reportList.replaceChildren(...reports.map(r => {
    const li = el("li", r.seen ? "report" : "report new")
    const top = el("div", "report-top")
    top.append(el("strong", "", `#${r.id} · ${r.reason}`), el("span", "dim", ago(r.created)))
    const tools = el("div", "tools push")
    if (r.seen) tools.append(el("span", "dim", "seen"))
    else {
      const b = el("button", "small-btn", "mark seen")
      b.onclick = () => send("/api/admin/seen", { id: r.id })
      tools.append(b)
    }
    if (r.banned) tools.append(el("span", "dim", "sender banned"))
    else {
      const b = el("button", "small-btn danger-btn", "Take action")
      b.onclick = () => openAct(r)
      tools.append(b)
    }
    top.append(tools)
    li.append(top)
    li.append(el("span", "ids", `sender ${r.sender} · reporter ${r.reporter}`))
    const got = bodies.get(r.id)
    if (!got) {
      if (!r.seen) openReport(r.id)
      const b = el("button", "small-btn quiet", "show")
      b.onclick = () => openReport(r.id)
      li.append(b)
      return li
    }
    if (!got.checked) li.append(el("span", "ids", r.reporter === "email" ? "from an email" : "not checked, this could be made up"))
    if (got.body.direct) li.append(el("span", "ids", "direct transfer"))
    if (got.body.text) li.append(el("p", "text", got.body.text))
    if (got.body.files.length) {
      const files = el("div", "report-files")
      for (const [i, f] of got.body.files.entries()) {
        const box = el("div", "report-file")
        if (String(f.thumb).startsWith("data:image/jpeg;base64,")) {
          const img = el("img")
          img.src = f.thumb
          img.alt = ""
          const k = `${r.id}:${i}`
          img.classList.toggle("shown", shown.has(k))
          img.onclick = () => {
            if (shown.has(k)) shown.delete(k)
            else shown.add(k)
            img.classList.toggle("shown")
          }
          box.append(img)
        }
        box.append(el("span", "", `${f.name} · ${size(f.size)}`))
        files.append(box)
      }
      li.append(files)
    }
    return li
  }))
}

async function load() {
  const key = localStorage.getItem("adminKey")
  if (!key) return showGate()
  const r = await fetch(`${server()}/api/admin/stats`, { headers: { "x-admin-key": key } }).catch(() => null)
  if (!r) return showGate()
  if (!r.ok) {
    localStorage.removeItem("adminKey")
    return showGate()
  }
  gate.hidden = true
  board.hidden = false
  forget.hidden = false
  draw(await r.json())
  const rep = await fetch(`${server()}/api/admin/reports`, { headers: { "x-admin-key": key } })
  drawReports((await rep.json()).reports)
  const bans = await fetch(`${server()}/api/admin/bans`, { headers: { "x-admin-key": key } })
  drawBans((await bans.json()).bans)
  const n = await (await fetch(`${server()}/api/admin/notice`, { headers: { "x-admin-key": key } })).json()
  put("bannerState", n.text ? `showing since ${ago(n.updated)}` : "off")
  if (document.activeElement !== bannerForm.text) bannerForm.text.value = n.text
  if (n.text && !alignPicked) setAlign(n.align)
  const news = await fetch(`${server()}/api/admin/news`, { headers: { "x-admin-key": key } })
  drawNews((await news.json()).news)
  const users = await fetch(`${server()}/api/admin/users`, { headers: { "x-admin-key": key } })
  drawAccounts((await users.json()).users)
}

function accountRow(u) {
  const li = el("li")
  li.append(el("span", "", u.username || "(no username yet)"), el("span", "ids", u.id || "no ID yet"))
  if (u.verified) li.append(el("span", "dim", "verified"))
  if (!u.done) li.append(el("span", "dim", "never finished"))
  const b = el("button", "quiet small-btn push", "Edit")
  b.onclick = () => openEdit(u)
  li.append(b)
  return li
}

function drawAccounts(users) {
  put("accountCount", `${users.length} total`)
  if (!users.length) {
    accountList.replaceChildren(el("li", "none", "no accounts"))
    return
  }
  const unfinished = users.filter(u => !u.done).length
  put("accountCount", `${users.length} total${unfinished ? ` · ${unfinished} never finished` : ""}`)
  accountList.replaceChildren(...users.map(accountRow))
}

function showView(name) {
  for (const v of actBox.querySelectorAll(".act-view")) v.hidden = v.dataset.view !== name
  actBox.querySelector(".act-back").hidden = name === "main" || name === "edit" || name === "confirm"
  if (name !== "confirm") actView = name
}

function openEdit(u) {
  acting = { user: u.user, report: null }
  actBox.querySelector(".act-title").textContent = "Edit account"
  actBox.querySelector(".act-who").textContent = `${u.username || "(no username yet)"} · ${u.id || "no ID yet"}`
  const v = actBox.querySelector(".edit-verify")
  v.textContent = u.verified ? "Unverify" : "Verify"
  v.dataset.action = u.verified ? "unverify" : "verify"
  v.dataset.label = u.verified ? "unverify them, so the new account limits apply again" : "verify them, so they skip the new account limits"
  showView("edit")
  actBox.showModal()
}

function openAct(r) {
  acting = { user: r.sender, report: r.id }
  actBox.querySelector(".act-title").textContent = "Take action"
  actBox.querySelector(".act-who").textContent = `report #${r.id} · sender ${r.sender}`
  actBox.querySelector(".act-text").value = ""
  showView("main")
  actBox.showModal()
}

function picked(view, name) {
  return actBox.querySelector(`.act-view[data-view="${view}"] .opts[data-name="${name}"] .on`)
}

function goAct(action) {
  if (action === "warn") {
    const text = actBox.querySelector(".act-text").value.trim()
    if (!text) return actBox.querySelector(".act-text").focus()
    return askAct(action, "send this warning", { text })
  }
  if (action === "limit") {
    const rate = picked("limit", "rate")
    const time = picked("limit", "hours")
    const label = `lower their limit to ${rate.textContent} packages an hour for ${time.textContent}`
    return askAct(action, label, { rate: Number(rate.dataset.value), hours: Number(time.dataset.value) })
  }
  const time = picked("suspend", "hours")
  askAct(action, `pause their account for ${time.textContent}`, { hours: Number(time.dataset.value) })
}

function askAct(action, label, extra) {
  actBox.querySelector(".act-ask").textContent = `Are you sure? This will ${label}.`
  showView("confirm")

  let left = 5
  actYes.disabled = true
  actYes.textContent = `Yes (${left}s)`
  clearInterval(actTimer)
  actTimer = setInterval(() => {
    left--
    actYes.textContent = left ? `Yes (${left}s)` : "Yes"
    if (!left) {
      actYes.disabled = false
      clearInterval(actTimer)
    }
  }, 1000)

  actYes.onclick = async () => {
    actYes.disabled = true
    const r = action === "ban" || action === "child"
      ? await send("/api/admin/ban", { report: acting.report, kind: action === "child" ? "child" : "normal" })
      : await send("/api/admin/act", { user: acting.user, report: acting.report, action, ...extra })
    actBox.querySelector(".act-ask").textContent = r.ok ? `Done: ${r.done || "banned"}.` : r.why || "that didn't work"
    actYes.textContent = "Yes"
    if (r.ok) setTimeout(() => actBox.close(), 1200)
  }
}

function setAlign(a) {
  align = a
  bannerForm.text.style.textAlign = a
  for (const b of alignBtns) b.classList.toggle("on", b.dataset.align === a)
}

function showGate() {
  board.hidden = true
  forget.hidden = true
  gate.hidden = false
  gate.server.value = gate.server.value || server()
  updated.textContent = ""
}

function tick() {
  if (!lastTime) return
  const s = Math.floor((Date.now() - lastTime) / 1000)
  updated.textContent = s < 5 ? "updated just now" : `updated ${s}s ago`
}

gate.addEventListener("submit", e => {
  e.preventDefault()
  const fresh = gate.server.value.replace(/\/+$/, "") !== server()
  localStorage.setItem("adminServer", gate.server.value.replace(/\/+$/, ""))
  localStorage.setItem("adminKey", gate.key.value)
  gate.reset()
  if (fresh) return location.reload()
  load()
})

bannerForm.addEventListener("submit", e => {
  e.preventDefault()
  bannerForm.text.blur()
  alignPicked = false
  send("/api/admin/notice", { text: bannerForm.text.value, align })
})

for (const b of alignBtns) {
  b.addEventListener("click", () => {
    alignPicked = true
    setAlign(b.dataset.align)
  })
}

bannerForm.querySelector(".banner-clear").addEventListener("click", () => {
  bannerForm.text.value = ""
  send("/api/admin/notice", { text: "" })
})

newsForm.addEventListener("submit", async e => {
  e.preventDefault()
  const btn = newsForm.querySelector("button[type=submit]")
  const r = await send("/api/admin/news", { version: newsForm.version.value, text: newsForm.text.value })
  btn.textContent = r.ok ? "published" : r.why || "didn't work"
  setTimeout(() => { btn.textContent = "publish" }, 2000)
  if (r.ok) newsForm.reset()
})

newsForm.querySelector(".news-new").addEventListener("click", () => newsForm.reset())

document.querySelector(".new-request").addEventListener("click", () => {
  requestForm.hidden = !requestForm.hidden
  requestForm.querySelector(".request-result").textContent = ""
})

requestForm.addEventListener("submit", async e => {
  e.preventDefault()
  const out = requestForm.querySelector(".request-result")
  const r = await send("/api/admin/request", {
    id: requestForm.who.value, reason: requestForm.reason.value, note: requestForm.note.value
  })
  if (!r.ok) {
    out.textContent = r.why || "that didn't work"
    return
  }
  requestForm.reset()
  out.textContent = `made request #${r.id}`
})

findForm.addEventListener("submit", async e => {
  e.preventDefault()
  const r = await send("/api/admin/find", { email: findForm.email.value })
  found.replaceChildren(r.user ? accountRow(r.user) : el("li", "none", "no account uses that email"))
  found.hidden = false
  findForm.reset()
})

for (const b of actBox.querySelectorAll(".act-pick")) {
  b.addEventListener("click", () => {
    if (b.dataset.view) return showView(b.dataset.view)
    askAct(b.dataset.action, b.dataset.label, {})
  })
}
for (const b of actBox.querySelectorAll(".act-go")) b.addEventListener("click", () => goAct(b.dataset.action))
for (const group of actBox.querySelectorAll(".opts")) {
  for (const b of group.querySelectorAll("button")) {
    b.addEventListener("click", () => {
      for (const o of group.querySelectorAll("button")) o.classList.toggle("on", o === b)
    })
  }
}
actBox.querySelector(".act-back").addEventListener("click", () => showView("main"))
actBox.addEventListener("close", () => { found.hidden = true })
actBox.querySelector(".act-no").addEventListener("click", () => {
  clearInterval(actTimer)
  showView(actView)
})
actBox.querySelector(".close").addEventListener("click", () => actBox.close())
actBox.addEventListener("close", () => clearInterval(actTimer))

forget.addEventListener("click", () => {
  localStorage.removeItem("adminKey")
  lastTime = 0
  showGate()
})

document.documentElement.dataset.theme = localStorage.getItem("theme") || "dark"
borrow()
setAlign("left")
load()
setInterval(() => { if (!document.hidden) load() }, 60000)
document.addEventListener("visibilitychange", () => { if (!document.hidden) load() })
setInterval(tick, 1000)
