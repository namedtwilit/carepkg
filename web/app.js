const corner = document.querySelector(".corner")
const who = document.querySelector(".who")
const myIdBtn = document.querySelector(".myid")
const auth = document.querySelector(".auth")
const welcome = document.querySelector(".welcome")
const authCard = document.querySelector(".auth-card")
const authTitle = document.querySelector(".auth-title")
const emailForm = document.querySelector(".step-email")
const codeForm = document.querySelector(".step-code")
const newForm = document.querySelector(".step-new")
const backForm = document.querySelector(".step-back")
const leaveBtn = document.querySelector(".auth .leave")
const pausedStep = document.querySelector(".step-paused")
const pausedText = document.querySelector(".paused-text")
const warnBox = document.querySelector("#warning")
const warnText = document.querySelector(".warn-text")
const offerBox = document.querySelector("#offer")
const offerFrom = document.querySelector(".offer-from")
const offerFiles = document.querySelector(".offer-files")
const offerIp = document.querySelector(".offer-ip")
const reportBox = document.querySelector("#report")
const reportForm = document.querySelector("#report-form")
const reportBtn = reportForm.querySelector("button")
const noticeBar = document.querySelector(".notice")
const newsBox = document.querySelector("#news")
const newsList = document.querySelector(".news-list")
const panel = document.querySelector(".panel")
const sendForm = document.querySelector(".send")
const sendBtn = document.querySelector(".send-btn")
const cancelBtn = document.querySelector(".cancel")
const themeBtn = document.querySelector(".theme")
const clearBtn = document.querySelector(".clear")
const emptyText = document.querySelector(".empty-text")
const shareBtn = document.querySelector(".share")
const costNum = document.querySelector(".cost-num")
const costLabel = document.querySelector(".cost-label")
const costs = document.querySelector(".costs")
const drop = document.querySelector(".drop")
const dropText = document.querySelector(".drop-text")
const dropSub = document.querySelector(".drop-sub")
const toName = document.querySelector(".to-name")
const recentBox = document.querySelector(".recent")
const views = document.querySelectorAll(".view")
const liveStatus = document.querySelector(".live-status")
const list = document.querySelector(".list")
const empty = document.querySelector(".empty")
const TO_HINT = "Enter ID or username"
const MIN_PASS = 12
// the same rule as in src/admin.js, or a picture could be missing from a report
const THUMB = /^data:image\/jpeg;base64,[\w+/=]*$/
const SITE_KEY = location.hostname === "carepkg.app" ? "0x4AAAAAAHDonMbYWyzdLhmq" : "1x00000000000000000000AA"
const MAX_STORED = 2 * 1024 * 1024 * 1024
const COMMON = ["password", "passphrase", "carepkg", "qwerty", "letmein", "iloveyou", "welcome", "admin", "secret"]
const ROWS = ["abcdefghijklmnopqrstuvwxyz", "0123456789", "qwertyuiopasdfghjklzxcvbnm"]
const PHONE = matchMedia("(pointer: coarse)").matches
const DROP_TEXT = PHONE ? "Tap to pick a file" : "Drag and drop a file"
const ICE = [{ urls: "stun:stun.cloudflare.com:3478" }]
const FRAME = 64 * 1024
const HIGH = 8 * 1024 * 1024
const OPEN_WAIT = 20000
const BLOCK_ASK = "Blocking deletes everything they sent you. If it breaks the rules, report it first so we can see it."
const signals = new Map()
const drawn = new Map()
const waiters = new Map()
let email = ""
let codeId = ""
let settled = false
let ready = false
let busy = 0
let picked = []
let sock = null
let current = null
let sending = false
let stop = null
let half = ""
let loads = 0
let pinged = false
let reporting = null
let noticeSock = null
let turnstileJs = null
let common = null
let linkTo = ""
let lookTimer = null
let newsChecked = false
let recent = []
let view = "inbox"

function ago(t) {
  const s = Math.floor((Date.now() - t) / 1000)
  if (s < 60) return "just now"
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

function size(n) {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

function howMuch(count, total) {
  return `${count} file${count > 1 ? "s" : ""} · ${size(total)}`
}

function money(n) {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`
}

async function loadCost() {
  const r = await (await fetch("/api/cost")).json()
  costNum.textContent = `${money(r.now)} / ${money(r.goal)}`
  costs.style.setProperty("--fill", `${Math.min(100, r.now / r.goal * 100)}%`)
}

function partsFor(n) {
  return Math.max(1, Math.ceil(n / CHUNK))
}

function loadCommon() {
  if (!common) common = fetch("/common.txt").then(r => r.text()).then(t => new Set(t.split("\n")))
  return common
}

function loadTurnstile() {
  if (!turnstileJs) {
    turnstileJs = new Promise((yes, no) => {
      const s = document.createElement("script")
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
      s.onload = yes
      s.onerror = () => {
        turnstileJs = null
        no("your browser blocked the bot check")
      }
      document.head.append(s)
    })
  }
  return turnstileJs
}

async function botCheck() {
  await loadTurnstile()
  let widget
  const token = new Promise((yes, no) => {
    const fail = () => no("bot check failed, try again")
    widget = turnstile.render(".bot-check", {
      sitekey: SITE_KEY,
      theme: document.documentElement.dataset.theme,
      size: "flexible",
      appearance: "interaction-only",
      retry: "never",
      "response-field": false,
      callback: yes,
      "error-callback": fail,
      "timeout-callback": fail,
      "unsupported-callback": fail
    })
  })
  return token.finally(() => turnstile.remove(widget))
}

function obvious(pass, list) {
  const p = pass.toLowerCase()
  if (list.has(p)) return true
  if (new Set(p).size < 4) return true
  if (/^(.{1,4})\1+$/.test(p)) return true
  for (const row of ROWS) {
    const back = [...row].reverse().join("")
    if ((row + row).includes(p) || (back + back).includes(p)) return true
  }
  let rest = p
  for (const w of COMMON) rest = rest.split(w).join("")
  return rest !== p && rest.replace(/[^a-z]/g, "").length < 4
}

function shrink(src, w, h) {
  const s = Math.min(1, 240 / Math.max(w, h))
  const c = document.createElement("canvas")
  c.width = Math.round(w * s)
  c.height = Math.round(h * s)
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height)
  return c.toDataURL("image/jpeg", 0.6)
}

async function imageThumb(file) {
  const bmp = await createImageBitmap(file).catch(() => null)
  if (!bmp) return null
  const t = shrink(bmp, bmp.width, bmp.height)
  bmp.close()
  return t
}

function videoThumb(file) {
  return new Promise(res => {
    const v = document.createElement("video")
    const url = URL.createObjectURL(file)
    const done = t => {
      URL.revokeObjectURL(url)
      res(t)
    }
    v.muted = true
    v.preload = "metadata"
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, v.duration / 2) }
    v.onseeked = () => done(shrink(v, v.videoWidth, v.videoHeight))
    v.onerror = () => done(null)
    setTimeout(() => done(null), 5000)
    v.src = url
  })
}

async function thumb(file) {
  if (file.type.startsWith("image/")) return imageThumb(file)
  if (file.type.startsWith("video/")) return videoThumb(file)
  return null
}

function connect(again) {
  const s = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/live`)
  sock = s
  pinged = false
  s.onopen = () => { if (again) loadInbox() }
  s.onmessage = e => {
    pinged = false
    if (e.data === "pong") return
    const m = JSON.parse(e.data)
    if (m.type === "inbox") {
      loadInbox()
      iconReceived()
    }
    if (m.type === "removed") loadInbox()
    if (m.type === "warning" || m.type === "suspended") refresh()
    if (m.type === "offer") showOffer(m)
    if (m.type === "signal") onSignal(m)
    if (m.type === "answer" && waiters.has(m.id)) waiters.get(m.id)(m.yes)
    if (m.type === "cancel" && current && current.id === m.id) {
      current = null
      offerBox.close()
    }
  }
  s.onclose = () => {
    if (sock !== s) return
    sock = null
    if (ready) setTimeout(() => connect(true), 3000)
  }
}

function still() {
  return document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches
}

function fadeIn(nodes, ms) {
  if (still()) return
  for (const n of nodes) n.animate([{ opacity: 0 }, { opacity: 1 }], ms)
}

function morph(change) {
  const from = authCard.offsetHeight
  change()
  if (!from || auth.hidden || still()) return
  authCard.style.height = "auto"
  const to = authCard.offsetHeight
  authCard.style.height = `${from}px`
  authCard.offsetHeight
  authCard.style.height = `${to}px`
}

function showStep(name, named) {
  morph(() => {
    authTitle.textContent = {
      email: "What's your email?",
      code: "Check your email.",
      new: "Almost done.",
      back: "Welcome back.",
      paused: "Your account is paused."
    }[name]
    const early = name === "email" || name === "code"
    emailForm.hidden = !early
    for (const i of emailForm.elements) i.disabled = name === "code"
    emailForm.querySelector("button").hidden = name === "code"
    if (name === "email") emailCheck()
    if (name === "new") loadCommon()
    codeForm.hidden = name !== "code"
    newForm.hidden = name !== "new"
    newForm.querySelector(".name-row").hidden = named
    backForm.hidden = name !== "back"
    pausedStep.hidden = name !== "paused"
    leaveBtn.hidden = early
  })
  const step = { code: codeForm, new: newForm, back: backForm }[name]
  if (step) fadeIn([authTitle, step], 300)
  const first = {
    email: emailForm.email, code: codeForm.code, new: named ? newForm.pass : newForm.username, back: backForm.pass, paused: leaveBtn
  }[name]
  first.focus()
}

function emailCheck() {
  const f = emailForm
  f.querySelector("button").disabled = !(f.email.value && f.email.validity.valid && f.age.checked && f.terms.checked)
}

function sayEmpty(text) {
  emptyText.textContent = text
  shareBtn.hidden = text !== "nothing yet"
}

function signedOut() {
  ready = false
  panel.hidden = true
  costs.hidden = true
  liveStatus.hidden = true
  auth.hidden = true
  welcome.hidden = false
  showStep("email")
  drawn.clear()
  settled = false
  list.replaceChildren()
  empty.hidden = false
  sayEmpty("sign in to see your inbox")
  clearBtn.hidden = true
  updateButtons()
  corner.hidden = true
  who.textContent = ""
  myIdBtn.hidden = true
  view = "inbox"
  for (const b of views) b.classList.toggle("on", b.dataset.view === "inbox")
  clearBtn.style.visibility = ""
  recent = []
  drawRecent()
  checkNews(false)
  if (sock) {
    const s = sock
    sock = null
    s.close()
  }
}

function paused(until) {
  ready = false
  panel.hidden = true
  costs.hidden = true
  myIdBtn.hidden = true
  auth.hidden = false
  corner.textContent = "sign out"
  corner.hidden = false
  who.textContent = ""
  const when = new Date(until).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
  pausedText.textContent = `You can't use carepkg until ${when}, because your account broke the Terms.`
  showStep("paused")
  if (sock) {
    const s = sock
    sock = null
    s.close()
  }
}

// the login box stretches out into the app
async function unfold(from) {
  const to = panel.getBoundingClientRect()
  const at = r => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
  const ghost = el("div", "ghost")
  document.body.append(ghost)
  const inside = [panel, costs].map(n => n.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 340, fill: "forwards" }))
  await ghost.animate([at(from), at(to)], { duration: 340, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" }).finished
  ghost.remove()
  for (const a of inside) a.cancel()
  fadeIn([...panel.children, costs], 180)
}

async function refresh() {
  const r = await fetch("/api/me")
  if (r.status === 403) return paused((await r.json()).suspended)
  if (!r.ok) return signedOut()

  const d = await r.json()
  welcome.hidden = true
  corner.textContent = "sign out"
  corner.hidden = false
  who.replaceChildren(...(d.username ? [person(), d.username] : []))
  ready = false

  if (!d.username || !d.pub) {
    auth.hidden = false
    panel.hidden = true
    return showStep("new", !!d.username)
  }

  const mine = await myKeys()
  if (!mine || mine.pub !== d.pub) {
    auth.hidden = false
    panel.hidden = true
    return showStep("back")
  }

  const card = !auth.hidden && !still() && authCard.getBoundingClientRect()
  auth.hidden = true
  panel.hidden = false
  costs.hidden = false
  if (card) unfold(card)
  myIdBtn.hidden = false
  ready = true
  clearBtn.hidden = false
  sayEmpty("loading...")
  if (linkTo) {
    sendForm.to.value = linkTo
    linkTo = ""
    lookTo()
    document.querySelector(".tab[data-tab='send']").click()
  }
  updateButtons()
  if (!sock) connect()
  loadInbox()
  loadRecent()
  if (d.warning) {
    if (warnBox.open) return
    warnBox.dataset.id = d.warning.id
    warnText.textContent = d.warning.text
    return warnBox.showModal()
  }
  checkNews(true)
}

// these flip text around, so evil.exe could look like it ends in .jpg
function unflip(s) {
  return s.replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
}

// senders can put anything in here, one bad package used to hide the whole inbox
async function readBox(box) {
  try {
    const d = JSON.parse(await openBox(box))
    d.text = unflip(String(d.text || "").slice(0, 2000))
    // same limits as a report, so nothing can hide past them
    if (d.files.length > 20 || !d.files.every(f => typeof f.name === "string" && typeof f.size === "number")) return false
    for (const f of d.files) {
      f.name = unflip(f.name.slice(0, 300))
      if (typeof f.thumb !== "string" || !THUMB.test(f.thumb)) f.thumb = ""
    }
    return d
  } catch {
    return false
  }
}

async function showOffer(m) {
  if (current) {
    post("/api/offer/answer", { id: m.id, yes: false })
    return
  }
  current = m
  m.d = await readBox(m.box)
  if (!m.d) {
    current = null
    post("/api/offer/answer", { id: m.id, yes: false })
    return
  }
  if (current !== m) return
  offerFrom.textContent = `${m.from} wants to send you`
  offerFiles.textContent = howMuch(m.d.files.length, m.d.files.reduce((a, f) => a + f.size, 0))
  offerIp.hidden = m.trusted
  offerBox.showModal()
}

function answerOffer(yes) {
  const o = current
  current = null
  offerBox.close()
  if (yes) startReceive(o)
  post("/api/offer/answer", { id: o.id, yes })
}

async function startReceive(o) {
  busy++
  liveStatus.hidden = false
  liveStatus.textContent = `connecting to ${o.from}...`
  const got = await receiveDirect(o.id, o.d.files, o.d.key, p => {
    liveStatus.textContent = `receiving from ${o.from} · ${Math.floor(p * 100)}%`
  })
  liveStatus.textContent = got ? `got it from ${o.from}!` : "transfer stopped"
  if (got) iconReceived()
  busy--
  post("/api/offer/done", { id: o.id })
  if (!got) {
    setTimeout(() => { liveStatus.hidden = true }, 4000)
    return
  }
  const block = el("button", "link danger", "block")
  block.onclick = async () => {
    if (!(await ask(BLOCK_ASK))) return
    await post("/api/block", { proof: o.proof })
    liveStatus.hidden = true
    loadInbox()
  }
  const report = el("button", "link", "report")
  report.onclick = () => openReport(o)
  liveStatus.append(" ", report, block)
  if (!got.length) return
  const save = el("button", "save-btn", got.length > 1 ? `Save ${got.length} files` : `Save ${got[0].file.name}`)
  save.onclick = async () => {
    await navigator.share({ files: got.map(k => k.file) })
    save.remove()
    const root = await disk()
    for (const k of got) root.removeEntry(k.entry)
  }
  report.before(save, " ")
}

function openReport(item) {
  reporting = item
  reportForm.reset()
  reportBtn.disabled = false
  reportBtn.textContent = "send report"
  reportBox.showModal()
}

function waitAnswer(id, ms) {
  return new Promise(res => {
    const t = setTimeout(() => {
      waiters.delete(id)
      res(null)
    }, ms)
    stop.signal.addEventListener("abort", () => {
      clearTimeout(t)
      waiters.delete(id)
      res(null)
    }, { once: true })
    waiters.set(id, yes => {
      clearTimeout(t)
      waiters.delete(id)
      res(yes)
    })
  })
}

async function download(btn, f, meta, key, i) {
  busy++
  btn.onclick = null
  const label = btn.querySelector(".name")
  const text = `${meta.name} · ${size(meta.size)}`
  const say = t => { label.textContent = t }
  const again = () => download(btn, f, meta, key, i)
  const root = await disk()
  let file = null

  try {
    const k = await fileKey(key)
    const fh = await root.getFileHandle(f.id, { create: true })
    const w = await fh.createWritable()
    const parts = partsFor(meta.size)
    for (let n = 0; n < parts; n++) {
      const box = await piece(`/api/files/part?file=${f.id}&n=${n}`, "arrayBuffer", say)
      await w.write(await openChunk(k, i, n, box))
      say(`${Math.floor((n + 1) / parts * 100)}%`)
    }
    await w.close()
    file = new File([await fh.getFile()], meta.name, { type: meta.type || "" })
  } catch (err) {
    say(`${meta.name} · ${err.name === "QuotaExceededError" ? "not enough space" : "didn't work, try again"}`)
    root.removeEntry(f.id).catch(() => {})
    btn.onclick = again
    busy--
    return
  }

  if (PHONE && navigator.canShare && navigator.canShare({ files: [file] })) {
    say(`Save ${meta.name}`)
    btn.classList.add("ready")
    busy--
    btn.onclick = async () => {
      await navigator.share({ files: [file] })
      say(text)
      btn.classList.remove("ready")
      btn.onclick = again
      root.removeEntry(f.id)
    }
    return
  }

  const url = URL.createObjectURL(file)
  const a = document.createElement("a")
  a.href = url
  a.download = meta.name
  a.click()
  say(text)
  btn.onclick = again
  busy--

  setTimeout(() => {
    URL.revokeObjectURL(url)
    root.removeEntry(f.id)
  }, 60000)
}

async function render(item) {
  const li = el("li")
  const top = el("div", "top")
  const side = el("div", "side")
  const when = el("span", "when", ago(item.created))
  when.dataset.at = item.created
  side.append(when)
  const from = el("span", "from")
  from.append(person(), el("strong", "", item.from))
  top.append(from, side)
  li.append(top)

  if (item.status !== "accepted") {
    const what = item.count ? howMuch(item.count, item.total) : "a message"
    li.classList.add("waiting")
    from.append(" wants to send you something!")
    li.append(el("p", "summary", what))

    const row = el("div", "row")
    const yes = el("button", "", "accept")
    yes.onclick = async () => { await post("/api/inbox/accept", { id: item.id }); loadInbox() }
    const no = el("button", "quiet", "decline")
    no.onclick = async () => { await post("/api/inbox/decline", { id: item.id }); loadInbox() }
    row.append(yes, no)
    li.append(row, actions(item, false))
    return li
  }

  const d = await readBox(item.box)
  if (!d) {
    li.append(el("p", "summary", "this package is broken and can't be opened"), actions(item, false))
    return li
  }

  const idBtn = el("button", "link small", "Show ID")
  idBtn.onclick = async () => {
    if (idBtn.textContent !== "Show ID") {
      idBtn.textContent = "Show ID"
      return
    }
    const r = await post("/api/inbox/sender", { id: item.id })
    if (!r.ok) idBtn.textContent = "unknown"
    else idBtn.textContent = r.data.current ? r.data.id : `${r.data.id} (changed since)`
  }
  side.prepend(idBtn, el("span", "when", "·"))

  if (item.pinned) {
    li.classList.add("pinned")
    side.prepend(el("span", "when", "pinned ·"))
  }

  if (d.text) {
    const p = el("div", "text")
    p.innerHTML = mdOn() ? md(d.text, true) : plain(d.text)
    li.append(p)
    if (d.text.length > 400 || d.text.split("\n").length > 6) {
      p.classList.add("clamped")
      const more = el("button", "link small more", "Show more...")
      more.onclick = () => {
        p.classList.toggle("clamped")
        more.textContent = p.classList.contains("clamped") ? "Show more..." : "Show less"
        fadeCheck()
      }
      li.append(more)
    }
  }

  for (const [i, meta] of d.files.entries()) {
    const btn = el("button", "quiet file")
    if (String(meta.thumb).startsWith("data:image/jpeg;base64,")) {
      const img = el("img", "thumb")
      img.src = meta.thumb
      img.alt = ""
      btn.append(img)
    }
    if (!item.files[i]) {
      btn.append(el("span", "name", `${meta.name} · expired`))
      btn.disabled = true
      li.append(btn)
      continue
    }
    btn.append(el("span", "name", `${meta.name} · ${size(meta.size)}`))
    btn.onclick = () => download(btn, item.files[i], meta, d.key, i)
    li.append(btn)
  }
  li.append(actions(item, true, d))
  return li
}

function actions(item, canTrust, d) {
  const box = el("div", "actions")
  if (canTrust) {
    const t = el("button", "link", item.trusted ? "trusted" : "trust")
    t.disabled = item.trusted
    t.onclick = async () => { await post("/api/trust", { id: item.id }); loadInbox() }
    box.append(t)
  }
  if (d) {
    const pinBtn = el("button", "link", item.pinned ? "unpin" : "pin")
    pinBtn.onclick = async () => {
      const r = await post("/api/inbox/pin", { id: item.id, on: !item.pinned })
      if (!r.ok) {
        pinBtn.textContent = r.data.why || "didn't work"
        setTimeout(() => { pinBtn.textContent = "pin" }, 3000)
        return
      }
      loadInbox()
    }
    box.append(pinBtn)
  }
  if (item.status === "accepted") {
    const del = el("button", "link", "delete")
    del.onclick = async () => {
      if (!(await ask("This deletes it for good."))) return
      await post("/api/inbox/remove", { id: item.id })
      loadInbox()
    }
    box.append(del)
  }
  if (d) {
    const r = el("button", "link", "report")
    r.onclick = () => openReport(item)
    box.append(r)
  }
  const b = el("button", "link danger", "block")
  b.onclick = async () => {
    if (!(await ask(BLOCK_ASK))) return
    await post("/api/block", { id: item.id })
    loadInbox()
  }
  box.append(b)
  return box
}

async function resize(li, frames) {
  li.style.overflow = "hidden"
  await li.animate(frames, { duration: 260, easing: "ease" }).finished
  li.style.overflow = ""
  fadeCheck()
}

async function leave(li) {
  li.inert = true
  if (!still()) {
    li.style.overflow = "hidden"
    await li.animate([
      { height: `${li.offsetHeight}px`, marginBottom: 0, opacity: 1 },
      { opacity: 0, offset: 0.4 },
      { height: 0, paddingTop: 0, paddingBottom: 0, borderWidth: 0, marginBottom: "-10px", opacity: 0 }
    ], { duration: 260, easing: "ease", fill: "forwards" }).finished
  }
  if (!li.isConnected) return
  li.remove()
  empty.hidden = list.children.length > 0
  fadeCheck()
}

// only touches what changed, so open messages stay open
function place(items) {
  const old = new Map([...list.children].filter(li => !li.inert).map(li => [li.dataset.id, li]))
  const move = settled && !still()
  const ids = new Set(items.map(li => li.dataset.id))
  for (const [id, li] of old) if (!ids.has(id)) leave(li)
  let last = null
  for (const li of items) {
    const was = old.get(li.dataset.id)
    const from = was ? was.offsetHeight : 0
    if (was && was !== li) was.replaceWith(li)
    let before = li.previousElementSibling
    while (before && before.inert) before = before.previousElementSibling
    if (!li.isConnected || before !== last) last ? last.after(li) : list.prepend(li)
    last = li
    if (!move || was === li) continue
    if (!was) {
      resize(li, [{ height: 0, paddingTop: 0, paddingBottom: 0, opacity: 0 }, { height: `${li.offsetHeight}px`, opacity: 1 }])
    } else if (was.classList.contains("waiting")) {
      fadeIn([...li.children].slice(1), 300)
      resize(li, [{ height: `${from}px` }, { height: `${li.offsetHeight}px` }])
    }
  }
  settled = true
}

async function loadInbox() {
  if (!ready) return
  if (view === "sent") return loadSent()
  const run = ++loads
  const r = await fetch("/api/inbox")
  if (r.status === 401) return refresh()
  const d = await r.json()
  const items = []
  for (const item of d.items) {
    const now = JSON.stringify(item)
    const old = drawn.get(item.id)
    const li = old && old.now === now ? old.li : await render(item)
    li.dataset.id = item.id
    drawn.set(item.id, { now, li })
    items.push(li)
  }
  if (view !== "inbox" || run !== loads) return
  for (const id of drawn.keys()) {
    if (!d.items.some(i => i.id === id)) drawn.delete(id)
  }
  place(items)
  empty.hidden = list.children.length > 0
  sayEmpty("nothing yet")
  fadeCheck()
}

async function renderSent(s) {
  const d = JSON.parse(await openBox(s.box))
  const li = el("li")
  const top = el("div", "top")
  const to = el("span", "from")
  to.append("to", person(), el("strong", "", d.to))
  const status = s.direct ? "sent directly" : s.opened ? "opened" : "not opened"
  top.append(to, el("span", "when", `${status} · ${ago(s.created)}`))
  li.append(top)
  if (d.text) {
    const p = el("div", "text")
    p.innerHTML = mdOn() ? md(d.text, true) : plain(d.text)
    li.append(p)
  }
  for (const f of d.files) li.append(el("p", "summary", `${f.name} · ${size(f.size)}`))
  const del = el("button", "link small", "delete")
  del.onclick = async () => {
    await post("/api/sent/remove", { id: s.id })
    loadSent()
  }
  li.append(del)
  return li
}

async function loadSent() {
  const d = await (await fetch("/api/sent")).json()
  const items = []
  for (const s of d.items) items.push(await renderSent(s))
  if (view !== "sent") return
  list.replaceChildren(...items)
  empty.hidden = items.length > 0
  sayEmpty("nothing sent yet")
  fadeCheck()
}

async function keepSent(pkg, to, text, files, direct) {
  const me = await myKeys()
  const box = await lockFor(me.pub, JSON.stringify({ to, text, files: files.map(f => ({ name: f.name, size: f.size })) }))
  await post("/api/sent", { pkg, box, direct })
  if (view === "sent") loadSent()
}

function setView(v) {
  view = v
  for (const b of views) b.classList.toggle("on", b.dataset.view === v)
  clearBtn.hidden = !ready
  clearBtn.style.visibility = v === "sent" ? "hidden" : ""
  sayEmpty("loading...")
  settled = false
  list.replaceChildren()
  empty.hidden = false
  loadInbox()
}

function fadeCheck() {
  list.classList.toggle("fade", list.scrollHeight - list.scrollTop - list.clientHeight > 4)
}

function updateButtons() {
  const to = sendForm.to.value.trim()
  const what = sendForm.text.value.trim() || picked.length
  cancelBtn.disabled = !(sending || to || what)
  sendBtn.disabled = sending || !ready || !to || !what
  sendBtn.classList.toggle("sending", sending)
  if (!to) toName.textContent = ""
  drawRecent()
}

function lookTo() {
  clearTimeout(lookTimer)
  const to = sendForm.to.value.trim()
  if (to.length < (to.includes("-") ? 10 : 3)) {
    toName.textContent = ""
    return
  }
  lookTimer = setTimeout(async () => {
    const r = await fetch(`/api/keys/for?to=${encodeURIComponent(to)}`)
    const d = await r.json()
    if (sendForm.to.value.trim() !== to) return
    toName.textContent = r.ok ? (d.username ? `Writing to ${d.username}` : "") : d.why || ""
  }, 400)
}

function drawRecent() {
  const q = sendForm.to.value.trim().toLowerCase()
  const shown = recent.filter(r => (r.name || r.id).toLowerCase().startsWith(q))
  recentBox.hidden = !shown.length
  recentBox.replaceChildren(...shown.map(r => {
    const item = el("span", "recent-item")
    const use = el("button", "quiet small-btn", r.name || r.id)
    use.type = "button"
    use.onclick = () => {
      sendForm.to.value = r.id
      lookTo()
      updateButtons()
    }
    const x = el("button", "quiet small-btn recent-x", "✕")
    x.type = "button"
    x.onclick = () => saveRecent(recent.filter(o => o.id !== r.id))
    item.append(use, x)
    return item
  }))
}

async function loadRecent() {
  const { box } = await (await fetch("/api/recent")).json()
  recent = box ? JSON.parse(await openBox(box)) : []
  drawRecent()
}

async function saveRecent(list) {
  recent = list.slice(0, 8)
  drawRecent()
  const me = await myKeys()
  const box = recent.length ? await lockFor(me.pub, JSON.stringify(recent)) : null
  post("/api/recent", { box })
}

function remember(id, name, pub) {
  saveRecent([{ id, name, pub }, ...recent.filter(r => r.id !== id && r.pub !== pub)])
}

function pick(files) {
  picked = [...files]
  const total = picked.reduce((a, f) => a + f.size, 0)
  dropSub.textContent = picked.length > 1 ? picked.map(f => f.name).join(", ") : "click to select or Ctrl+V"
  if (!picked.length) dropText.textContent = DROP_TEXT
  else if (total > MAX_STORED) dropText.textContent = `${size(total)}, over 2GB, they need to be online`
  else if (picked.length === 1) dropText.textContent = `${picked[0].name}, ${size(total)}`
  else dropText.textContent = `${picked.length} files, ${size(total)}`
  updateButtons()
}

async function piece(url, type, say, opts = {}) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, opts).catch(() => null)
    if (opts.signal) opts.signal.throwIfAborted()
    const body = r && r.ok && await r[type]().catch(() => null)
    if (body) return body
    if (i === 8 || (r && r.status >= 400 && r.status < 500)) throw new Error(`gave up on ${url}`)
    say("connection lost, trying again...")
    await new Promise(res => {
      setTimeout(res, Math.min(1000 * 2 ** i, 10000))
      if (opts.signal) opts.signal.addEventListener("abort", res, { once: true })
    })
  }
}

async function upload(fid, file, i, key, done, total) {
  const { signal } = stop
  const say = t => { sendBtn.textContent = t }
  const tell = (path, body) => piece(path, "json", say, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal
  })
  await tell("/api/files/start", { file: fid })
  const parts = []
  for (let n = 0; n < partsFor(file.size); n++) {
    const plain = await file.slice(n * CHUNK, (n + 1) * CHUNK).arrayBuffer()
    const body = await lockChunk(key, i, n, plain)
    const { etag } = await piece(`/api/files/part?file=${fid}&n=${n + 1}`, "json", say, { method: "PUT", body, signal })
    parts.push({ partNumber: n + 1, etag })
    done += plain.byteLength
    sent(done / total)
  }
  await tell("/api/files/done", { file: fid, parts })
  return done
}

function sent(p) {
  sendBtn.textContent = `sending ${Math.floor(p * 100)}%`
  sendBtn.classList.add("filling")
  sendBtn.style.setProperty("--fill", `${p * 100}%`)
}

async function store(kd, to, text, picks, total) {
  const key = picks.length ? await newFileKey() : null
  const files = await Promise.all(picks.map(async f => ({ name: f.name, size: f.size, type: f.type, thumb: await thumb(f) })))
  const box = await lockFor(kd.pub, JSON.stringify({ text, files, key }))

  stop.signal.throwIfAborted()
  const r = await post("/api/send", { to, box, sizes: picks.map(f => f.size) })
  if (!r.ok) return r.data.why

  if (picks.length && r.data.files.length) {
    half = r.data.id
    const fk = await fileKey(key)
    let done = 0
    for (const [i, file] of picks.entries()) {
      done = await upload(r.data.files[i], file, i, fk, done, total || 1)
    }
    half = ""
  }
  keepSent(r.data.id, kd.username || to, text, picks, false)
  return null
}

async function offerLive(kd, to, picks) {
  const key = await newFileKey()
  const files = picks.map(f => ({ name: f.name, size: f.size }))
  const box = await lockFor(kd.pub, JSON.stringify({ files, key }))
  const r = await post("/api/offer", { to, box })
  if (r.data.unanswered) return { ans: null }
  if (!r.ok) return { why: r.data.why || "offer failed" }

  const ans = await waitAnswer(r.data.id, 60000)
  if (ans === null) await post("/api/offer/cancel", { id: r.data.id })
  stop.signal.throwIfAborted()
  return { ans, id: r.data.id, key }
}

async function sendText(kd, to, text) {
  const box = await lockFor(kd.pub, JSON.stringify({ text, files: [], key: null }))
  const r = await post("/api/send", { to, box, sizes: [] })
  return r.ok ? null : r.data.why
}

function signal(id, data) {
  return post("/api/signal", { id, data })
}

function onSignal(m) {
  const h = signals.get(m.id)
  if (h) h(m.data)
}

function wire(id, pc) {
  const early = []
  pc.onicecandidate = e => {
    if (e.candidate) signal(id, { ice: e.candidate.toJSON() })
  }
  signals.set(id, async data => {
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp)
      if (data.sdp.type === "offer") {
        await pc.setLocalDescription(await pc.createAnswer())
        signal(id, { sdp: pc.localDescription.toJSON() })
      }
      for (const c of early.splice(0)) await pc.addIceCandidate(c)
    }
    if (data.ice) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.ice)
      else early.push(data.ice)
    }
  })
}

async function servers(id) {
  const r = await fetch(`/api/turn?id=${id}`)
  if (!r.ok) return ICE
  const d = await r.json()
  return d.ice.length ? d.ice : ICE
}

function unwire(id, pc) {
  signals.delete(id)
  pc.close()
}

function within(promise, ms, fallback) {
  return Promise.race([promise, new Promise(res => setTimeout(() => res(fallback), ms))])
}

function opened(dc) {
  return new Promise(res => {
    if (dc.readyState === "open") return res(true)
    dc.addEventListener("open", () => res(true), { once: true })
    dc.addEventListener("close", () => res(false), { once: true })
  })
}

function drained(dc) {
  if (dc.bufferedAmount < HIGH) return Promise.resolve()
  return new Promise(res => {
    dc.addEventListener("bufferedamountlow", res, { once: true })
    dc.addEventListener("close", res, { once: true })
  })
}

const memory = new Map()
const memoryDisk = {
  async getFileHandle(name) {
    return {
      async createWritable() {
        const parts = []
        memory.set(name, parts)
        return { async write(b) { parts.push(b) }, async close() {} }
      },
      async getFile() { return new File(memory.get(name) || [], name) }
    }
  },
  async removeEntry(name) { memory.delete(name) }
}

async function disk() {
  // private windows block the real storage, so the pieces stay in memory there
  return await navigator.storage.getDirectory().catch(() => null) || memoryDisk
}

// closing the tab too early leaves downloads behind, this throws those away
async function sweep(age) {
  const root = await navigator.storage.getDirectory().catch(() => null)
  if (!root) return
  for await (const [name, fh] of root.entries()) {
    const f = await fh.getFile()
    if (Date.now() - f.lastModified >= age) await root.removeEntry(name).catch(() => {})
  }
}

async function saveFile(fh, m, entry, root, kept) {
  const name = m.name
  const file = new File([await fh.getFile()], name, { type: m.type || "" })
  if (PHONE && navigator.canShare && navigator.canShare({ files: [file] })) {
    kept.push({ file, entry })
    return
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(url)
    root.removeEntry(entry)
  }, 60000)
}

async function sendDirect(id, files, keyB64, progress) {
  const pc = new RTCPeerConnection({ iceServers: await servers(id) })
  wire(id, pc)
  const dc = pc.createDataChannel("files")
  dc.binaryType = "arraybuffer"
  dc.bufferedAmountLowThreshold = HIGH / 2
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") dc.close()
  }

  const got = new Promise(res => {
    dc.addEventListener("message", e => res(e.data === "got"))
    dc.addEventListener("close", () => res(false))
  })

  await pc.setLocalDescription(await pc.createOffer())
  signal(id, { sdp: pc.localDescription.toJSON() })

  const halted = new Promise(res => {
    stop.signal.addEventListener("abort", () => {
      dc.close()
      res(false)
    }, { once: true })
  })
  if (!(await Promise.race([within(opened(dc), OPEN_WAIT, false), halted]))) {
    unwire(id, pc)
    return false
  }

  const key = await fileKey(keyB64)
  const total = files.reduce((a, f) => a + f.size, 0) || 1
  let done = 0

  for (const [i, file] of files.entries()) {
    for (let n = 0; n < partsFor(file.size); n++) {
      const plain = await file.slice(n * CHUNK, (n + 1) * CHUNK).arrayBuffer()
      const box = new Uint8Array(await lockChunk(key, i, n, plain))
      for (let o = 0; o < box.length; o += FRAME) {
        await drained(dc)
        if (dc.readyState !== "open") {
          unwire(id, pc)
          return false
        }
        dc.send(box.subarray(o, o + FRAME))
      }
      done += plain.byteLength
      progress(done / total)
    }
  }

  const ok = await got
  unwire(id, pc)
  return ok
}

async function receiveDirect(id, meta, keyB64, progress) {
  const pc = new RTCPeerConnection({ iceServers: ICE })
  const channel = new Promise(res => { pc.ondatachannel = e => res(e.channel) })
  wire(id, pc)
  // wired before fetching so the sender's offer can't arrive with nobody listening
  pc.setConfiguration({ iceServers: await servers(id) })

  const dc = await within(channel, OPEN_WAIT, null)
  if (!dc) {
    unwire(id, pc)
    return false
  }
  dc.binaryType = "arraybuffer"
  // small files can land before setup below is done, so hold them until it is
  const early = []
  dc.onmessage = e => early.push(e.data)
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") dc.close()
  }

  const key = await fileKey(keyB64)
  const root = await disk()
  const total = meta.reduce((a, f) => a + f.size, 0) || 1
  let i = 0
  let n = 0
  let pieces = []
  let have = 0
  let done = 0
  let fh = null
  let w = null
  let chain = Promise.resolve()
  const kept = []

  const need = () => Math.min(CHUNK, meta[i].size - n * CHUNK) + 16

  async function nextFile() {
    fh = await root.getFileHandle(`${id}-${i}`, { create: true })
    w = await fh.createWritable()
  }

  return new Promise(res => {
    async function take(frame) {
      if (!w) await nextFile()
      pieces.push(new Uint8Array(frame))
      have += frame.byteLength
      if (have < need()) return

      const box = new Uint8Array(have)
      let o = 0
      for (const p of pieces) {
        box.set(p, o)
        o += p.length
      }
      const plain = await openChunk(key, i, n, box)
      await w.write(plain)
      done += plain.byteLength
      progress(done / total)
      pieces = []
      have = 0
      n++

      if (n < partsFor(meta[i].size)) return
      await w.close()
      await saveFile(fh, meta[i], `${id}-${i}`, root, kept)
      w = null
      n = 0
      i++

      if (i < meta.length) return
      dc.send("got")
      setTimeout(() => unwire(id, pc), 5000)
      res(kept)
    }

    const add = d => {
      chain = chain.then(() => take(d))
      chain.catch(() => {
        dc.close()
        res(false)
      })
    }
    for (const d of early) add(d)
    dc.onmessage = e => add(e.data)
    dc.addEventListener("close", () => chain.then(() => res(i >= meta.length && kept)))
  })
}

function sendFailed(why) {
  iconIdle()
  sending = false
  sendBtn.textContent = "Send"
  sendForm.to.value = ""
  sendForm.to.placeholder = why
  busy--
  updateButtons()
}

function sendDone(msg, clear) {
  if (clear) {
    iconSent()
    sendForm.reset()
    pick([])
    sendForm.to.placeholder = TO_HINT
  } else {
    iconIdle()
  }
  sendBtn.textContent = msg
  sendBtn.classList.remove("filling")
  sendBtn.style.removeProperty("--fill")
  busy--
  setTimeout(() => {
    sending = false
    sendBtn.textContent = "Send"
    updateButtons()
  }, 2500)
}

for (const d of document.querySelectorAll("dialog:not(.locked)")) {
  d.addEventListener("click", e => {
    if (e.target === d) d.close()
  })
}

offerBox.addEventListener("close", () => {
  if (current) answerOffer(false)
})
document.querySelector(".offer-yes").addEventListener("click", () => answerOffer(true))
document.querySelector(".offer-no").addEventListener("click", () => answerOffer(false))
document.querySelector(".offer-block").addEventListener("click", async () => {
  const o = current
  if (!(await ask("Blocking deletes everything they sent you."))) return
  await post("/api/block", { proof: o.proof })
  if (current === o) answerOffer(false)
  loadInbox()
})
document.querySelector(".news-ok").addEventListener("click", () => newsBox.close())
for (const b of views) {
  b.addEventListener("click", () => {
    if (ready) setView(b.dataset.view)
  })
}

drop.addEventListener("dragover", e => {
  e.preventDefault()
  drop.classList.toggle("over", e.dataTransfer.types.includes("Files"))
})
drop.addEventListener("dragleave", e => {
  if (!drop.contains(e.relatedTarget)) drop.classList.remove("over")
})
drop.addEventListener("drop", e => {
  e.preventDefault()
  drop.classList.remove("over")
  pick(e.dataTransfer.files)
})
sendForm.pick.addEventListener("change", () => pick(sendForm.pick.files))
document.addEventListener("paste", e => {
  if (!ready || !e.clipboardData.files.length) return
  e.preventDefault()
  pick(e.clipboardData.files)
})

async function signOut() {
  await post("/api/logout", {})
  await forgetKeys()
  await sweep(0)
  refresh()
}

corner.addEventListener("click", async () => {
  if (corner.textContent !== "sign out") return emailForm.email.focus()
  if (await ask()) signOut()
})

leaveBtn.addEventListener("click", signOut)
pausedStep.querySelector(".my-data").addEventListener("click", () => { location.href = "/api/account/data" })
deleteButton(pausedStep.querySelector(".delete-account"))
shareBtn.addEventListener("click", () => copyLink(shareBtn))
function openLogin() {
  welcome.hidden = true
  auth.hidden = false
  showStep("email")
}

async function packUp() {
  if (still()) return openLogin()
  const pause = ms => new Promise(r => setTimeout(r, ms))
  const x = innerWidth / 2
  const y = innerHeight * 0.45
  const origin = n => {
    const r = n.getBoundingClientRect()
    n.style.transformOrigin = `${x - r.left}px ${y - r.top}px`
  }
  const crate = document.createElement("img")
  crate.className = "crate"
  crate.alt = ""
  const draw = name => { crate.src = `${ICONS}${name}.png` }
  draw("lift")
  crate.style.left = `${x - 64}px`
  crate.style.top = `${y - 64}px`
  document.body.append(crate)

  welcome.inert = true
  origin(welcome)
  crate.animate([{ opacity: 0 }, { opacity: 1 }], 150)
  const shrink = welcome.animate([
    { transform: "none", opacity: 1 },
    { transform: "scale(0.12)", opacity: 1, offset: 0.85 },
    { transform: "scale(0.04)", opacity: 0 }
  ], { duration: 420, easing: "cubic-bezier(.5, 0, .8, .5)", fill: "forwards" })
  await shrink.finished

  draw("lift1")
  await pause(70)
  draw("label")
  await crate.animate([{ transform: "none" }, { transform: "translateY(6px)" }, { transform: "none" }], 160).finished
  await pause(140)
  draw("lift1")
  await pause(70)
  draw("lift")

  openLogin()
  shrink.cancel()
  welcome.inert = false
  origin(authCard)
  crate.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: "forwards" })
  await authCard.animate([
    { transform: "scale(0.05)", opacity: 0 },
    { opacity: 1, offset: 0.2 },
    { transform: "none", opacity: 1 }
  ], { duration: 320, easing: "cubic-bezier(.2, .6, .3, 1)" }).finished
  crate.remove()
}

welcome.querySelector(".welcome-btn").addEventListener("click", packUp)
warnBox.addEventListener("cancel", e => e.preventDefault())
warnBox.querySelector("button").addEventListener("click", async () => {
  await post("/api/warning/seen", { id: Number(warnBox.dataset.id) })
  warnBox.close()
  refresh()
})
authCard.addEventListener("transitionend", e => {
  if (e.target === authCard) authCard.style.height = "auto"
})
emailForm.addEventListener("input", emailCheck)

emailForm.addEventListener("submit", async e => {
  e.preventDefault()
  email = emailForm.email.value
  const btn = emailForm.querySelector("button")
  for (const i of emailForm.elements) i.disabled = true
  btn.textContent = "checking..."
  // the card keeps its old height otherwise, and cuts off the check
  authCard.style.height = "auto"
  let why = ""
  try {
    const r = await post("/api/login/start", { email, token: await botCheck() })
    if (!r.ok) why = r.data.why || "that didn't work"
    codeId = r.data.id
  } catch (e) {
    why = typeof e === "string" ? e : "that didn't work"
  }
  btn.textContent = "Continue"
  for (const i of emailForm.elements) i.disabled = false
  if (why) {
    emailForm.email.value = ""
    emailForm.email.placeholder = why
    emailCheck()
    return
  }
  codeForm.code.placeholder = ""
  showStep("code")
})

codeForm.addEventListener("submit", async e => {
  e.preventDefault()
  const r = await post("/api/login/verify", { id: codeId, email, code: codeForm.code.value, agreed: true })
  codeForm.reset()
  if (!r.ok) {
    codeForm.code.placeholder = r.data.why || "wrong code"
    return
  }
  emailForm.reset()
  refresh()
})

newForm.addEventListener("submit", async e => {
  e.preventDefault()
  const pass = newForm.pass.value
  const list = await loadCommon()
  const why = pass.length < MIN_PASS ? `at least ${MIN_PASS} characters`
    : pass !== newForm.again.value ? "didn't match"
    : obvious(pass, list) ? "too easy to guess, try another" : ""
  if (why) {
    newForm.pass.value = ""
    newForm.again.value = ""
    newForm.pass.placeholder = why
    return
  }
  const btn = newForm.querySelector("button[type=submit]")
  if (!newForm.querySelector(".name-row").hidden) {
    const r = await post("/api/name", { name: newForm.username.value })
    if (!r.ok) {
      newForm.username.value = ""
      newForm.username.placeholder = r.data.why
      return
    }
  }
  btn.textContent = "making your keys..."
  btn.disabled = true
  const k = await makeKeys(pass)
  await post("/api/keys", k)
  newForm.reset()
  btn.textContent = "Create account"
  btn.disabled = false
  refresh()
})

backForm.addEventListener("submit", async e => {
  e.preventDefault()
  const btn = backForm.querySelector("button")
  btn.textContent = "unlocking..."
  const d = await (await fetch("/api/keys/mine")).json()
  try {
    await unlock(backForm.pass.value, d.locked, d.pub)
  } catch (err) {
    if (err.name !== "OperationError") throw err
    backForm.reset()
    backForm.pass.placeholder = "wrong passphrase"
    btn.textContent = "Unlock"
    return
  }
  backForm.reset()
  btn.textContent = "Unlock"
  refresh()
})

async function deliver(to, text, picks) {
  const total = picks.reduce((a, f) => a + f.size, 0)
  const q = encodeURIComponent(to)
  const k = await fetch(`/api/keys/for?to=${q}`)
  const kd = await k.json()
  if (!k.ok) return sendFailed(kd.why)

  const before = recent.find(r => r.id.toLowerCase() === to.toLowerCase() || r.name === kd.username)
  if (before && before.pub && before.pub !== kd.pub) {
    if (!(await ask(`This isn't the same ${kd.username} you sent to before. They made a new account, or someone else took the name.`))) {
      return sendDone("cancelled", false)
    }
  }

  if (picks.length) {
    const on = await (await fetch(`/api/online?to=${q}`)).json()
    // direct shows your ip to them, so strangers only get it when there's no other way
    if (on.online && !on.direct && total > MAX_STORED) {
      if (!(await ask(`Over 2GB goes straight to them, so ${kd.username || "they"} will be able to see your IP address.`))) {
        return sendDone("cancelled", false)
      }
    }
    if (on.online && (on.direct || total > MAX_STORED)) {
      sendBtn.textContent = "waiting for them to accept..."
      const o = await offerLive(kd, to, picks)
      if (o.why) return sendFailed(o.why)
      if (o.ans === true) {
        if (text) {
          const why = await sendText(kd, to, text)
          if (why) return sendFailed(why)
        }
        sendBtn.textContent = "connecting..."
        const ok = await sendDirect(o.id, picks, o.key, p => {
          sent(p)
        })
        post("/api/offer/done", { id: o.id })
        if (ok) {
          remember(to, kd.username, kd.pub)
          keepSent(null, kd.username || to, text, picks, true)
        }
        if (!ok) stop.signal.throwIfAborted()
        return sendDone(ok ? `sent to ${kd.username || "them"}!` : "direct connection failed", ok)
      }
      if (o.ans === false) return sendDone("they declined", false)
      if (total > MAX_STORED) return sendDone("they didn't answer", false)
      sendBtn.textContent = "no answer, storing it instead..."
    } else if (total > MAX_STORED) {
      return sendDone("they're offline, over 2GB needs them online", false)
    }
  }

  const why = await store(kd, to, text, picks, total)
  if (why) return sendFailed(why)
  remember(to, kd.username, kd.pub)
  sendDone(`sent to ${kd.username || "them"}!`, true)
}

sendForm.addEventListener("submit", async e => {
  e.preventDefault()
  if (!ready) return refresh()

  const text = sendForm.text.value.trim()
  if (!text && !picked.length) return

  busy++
  stop = new AbortController()
  iconSending()
  sending = true
  updateButtons()
  sendBtn.textContent = "sending, may take a minute..."

  try {
    await deliver(sendForm.to.value.trim(), text, picked)
  } catch (err) {
    if (half) post("/api/send/stop", { id: half }).catch(() => {})
    half = ""
    sendDone(stop.signal.aborted ? "cancelled" : "didn't send, try again", false)
    if (!stop.signal.aborted) throw err
  }
})

reportForm.addEventListener("submit", async e => {
  e.preventDefault()
  const item = reporting
  reportBtn.disabled = true
  reportBtn.textContent = "sending..."
  const r = await post("/api/report", {
    id: item.id,
    reason: reportForm.reason.value,
    key: await keyOf(item.box),
    proof: item.proof,
    box: item.proof && item.box
  })
  if (!r.ok) {
    reportBtn.disabled = false
    reportBtn.textContent = r.data.why || "didn't work, try again"
    return
  }
  reportBtn.textContent = "sent, thank you"
  setTimeout(() => reportBox.close(), 1500)
})

function setTheme(t) {
  document.documentElement.dataset.theme = t
  themeBtn.textContent = t === "dark" ? "light theme" : "dark theme"
  localStorage.setItem("theme", t)
}

themeBtn.addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark")
})

cancelBtn.addEventListener("click", () => {
  if (sending) return stop.abort()
  sendForm.reset()
  sendForm.to.placeholder = TO_HINT
  pick([])
})

clearBtn.addEventListener("click", async () => {
  if (!(await ask())) return
  await post("/api/inbox/clear", {})
  loadInbox()
})

function link(url, text, careful) {
  if (!URL.canParse(url.replace(/&amp;/g, "&"))) return text
  const a = `<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${text}</a>`
  if (!careful || text === url) return a
  return `${a} <span class="where">(${new URL(url.replace(/&amp;/g, "&")).hostname})</span>`
}

function inline(s, careful) {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s()<]+)\)|(^|[\s(])(https?:\/\/[^\s()<]+)/g, (m, text, url, before, bare) =>
      url ? link(url, text, careful) : before + link(bare, bare, careful))
}

function escape(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function plain(s) {
  return escape(s).replace(/(^|[\s(])(https?:\/\/[^\s()<]+)/g, (m, before, url) => before + link(url, url, true))
}

function mdOn() {
  return localStorage.getItem("markdown") !== "off"
}

function md(s, careful) {
  const safe = escape(s)
  return safe.split("```").map((part, i) => {
    if (i % 2) return `<pre><code>${part.replace(/^[^\n]*\n/, m => (m.trim().includes(" ") ? m : ""))}</code></pre>`
    return inline(part, careful)
  }).join("")
}

function showNotice(d) {
  const was = !noticeBar.hidden
  noticeBar.innerHTML = md(d.text)
  noticeBar.style.textAlign = d.align
  noticeBar.hidden = !d.text
  if (!d.text || was) return
  noticeBar.classList.remove("slide-in")
  noticeBar.offsetWidth
  noticeBar.classList.add("slide-in")
}

function newsHtml(text) {
  let out = ""
  let items = []
  const flush = () => {
    if (items.length) out += `<ul>${items.join("")}</ul>`
    items = []
  }
  for (const raw of escape(text).split("\n")) {
    const line = raw.trim()
    if (/^[*-] /.test(line)) {
      items.push(`<li>${inline(line.slice(2))}</li>`)
      continue
    }
    flush()
    if (!line) continue
    out += line.startsWith("-# ") ? `<p class="sub">${inline(line.slice(3))}</p>` : `<p>${inline(line)}</p>`
  }
  flush()
  return out
}

async function checkNews(signedIn) {
  if (newsChecked) return
  newsChecked = true
  const { news } = await (await fetch("/api/news")).json()
  if (!news.length) return
  const seen = Number(localStorage.getItem("newsSeen"))
  localStorage.setItem("newsSeen", news[0].created)
  if (!signedIn) return
  const fresh = seen ? news.filter(n => n.created > seen) : news.slice(0, 1)
  if (!fresh.length) return
  newsList.innerHTML = fresh.map(n => `<p class="sub ver">${escape(n.version)}</p>${newsHtml(n.text)}`).join("")
  newsBox.showModal()
}

async function loadNotice() {
  showNotice(await (await fetch("/api/notice")).json())
}

function noticeLive() {
  const proto = location.protocol === "https:" ? "wss" : "ws"
  noticeSock = new WebSocket(`${proto}://${location.host}/api/notice/live`)
  noticeSock.onopen = loadNotice
  noticeSock.onmessage = e => {
    if (e.data !== "pong") showNotice(JSON.parse(e.data))
  }
  noticeSock.onclose = () => setTimeout(noticeLive, 5000)
}

for (const t of document.querySelectorAll(".tab")) {
  t.addEventListener("click", () => {
    document.querySelector(".grid").dataset.tab = t.dataset.tab
    for (const o of document.querySelectorAll(".tab")) o.classList.toggle("on", o === t)
    fadeCheck()
  })
}

if (location.hash.length > 1) {
  linkTo = new URLSearchParams(`to=${location.hash.slice(1)}`).get("to")
  history.replaceState(null, "", location.pathname)
}
setTheme(localStorage.getItem("theme") || "dark")
dropText.textContent = DROP_TEXT
myIdBtn.addEventListener("click", () => { location.href = "/settings" })
noticeLive()
loadCost()
costLabel.textContent = `Server costs this ${new Date().toLocaleString("en-US", { month: "long" })}`
sendForm.addEventListener("input", updateButtons)
sendForm.to.addEventListener("input", lookTo)
list.addEventListener("scroll", fadeCheck)
window.addEventListener("resize", fadeCheck)
updateButtons()
refresh()
sweep(60 * 60 * 1000)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") loadInbox()
})
window.addEventListener("beforeunload", e => { if (busy) e.preventDefault() })
window.addEventListener("pagehide", () => {
  if (half) navigator.sendBeacon("/api/send/stop", JSON.stringify({ id: half }))
})
setInterval(() => {
  for (const w of document.querySelectorAll("[data-at]")) w.textContent = ago(Number(w.dataset.at))
  if (view === "sent") loadInbox()
}, 60000)
setInterval(() => {
  if (sock && sock.readyState === WebSocket.OPEN) {
    // no answer since the last ping means the connection died without telling us
    if (pinged) sock.close()
    else sock.send("ping")
    pinged = true
  }
  if (noticeSock.readyState === WebSocket.OPEN) noticeSock.send("ping")
}, 30000)
