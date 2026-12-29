const VERSION = "1.3.4"
const HIDDEN = "••••-••••-••"
const idText = document.querySelector(".idtext")
const showBtn = document.querySelector(".show")
const renewBtn = document.querySelector(".renew")
const linkBtn = document.querySelector(".send-link")
const helpBox = document.querySelector(".help-box")
const myName = document.querySelector(".my-name")
const renameForm = document.querySelector(".rename")
const left = document.querySelector(".left")
const safeBtn = document.querySelector(".safe-btn")
const receiptsBtn = document.querySelector(".receipts-btn")
const findableBtn = document.querySelector(".findable-btn")
const mdBtn = document.querySelector(".md-btn")
const trustedList = document.querySelector(".trusted-list")
const blockedList = document.querySelector(".blocked-list")

function people(ul, list, label, path) {
  if (!list.length) {
    ul.replaceChildren(el("li", "none", "nobody yet"))
    return
  }
  ul.replaceChildren(...list.map(p => {
    const li = el("li")
    const b = el("button", "link small", label)
    b.onclick = async () => { await post(path, { ref: p.ref }); load() }
    li.append(person(), el("span", "", p.name), b)
    return li
  }))
}

function setMd(on) {
  localStorage.setItem("markdown", on ? "on" : "off")
  mdBtn.textContent = on ? "on" : "off"
  mdBtn.classList.toggle("on", on)
}

async function load() {
  const r = await fetch("/api/settings")
  if (!r.ok) {
    location.href = "/"
    return
  }
  const d = await r.json()
  myName.textContent = d.name
  renameForm.hidden = !d.changesLeft
  if (d.changesLeft) {
    left.textContent = `You can change it ${d.changesLeft} more time${d.changesLeft > 1 ? "s" : ""} this month.`
  } else {
    const when = new Date(d.nextChange).toLocaleString("en-US", { month: "long", day: "numeric" })
    left.textContent = `You can change it again on ${when}.`
  }
  safeBtn.textContent = d.safe ? "on" : "off"
  safeBtn.classList.toggle("on", d.safe)
  receiptsBtn.textContent = d.receipts ? "on" : "off"
  receiptsBtn.classList.toggle("on", d.receipts)
  findableBtn.textContent = d.findable ? "on" : "off"
  findableBtn.classList.toggle("on", d.findable)
  people(trustedList, d.trusted, "untrust", "/api/untrust")
  people(blockedList, d.blocked, "unblock", "/api/unblock")
}

document.querySelector(".help").addEventListener("click", () => { helpBox.hidden = !helpBox.hidden })

for (const b of document.querySelectorAll(".toggle-list")) {
  b.addEventListener("click", () => {
    const ul = document.querySelector(b.dataset.list)
    ul.hidden = !ul.hidden
    b.textContent = ul.hidden ? "show" : "hide"
  })
}

showBtn.addEventListener("click", async () => {
  if (showBtn.textContent === "Hide ID") {
    idText.textContent = HIDDEN
    showBtn.textContent = "Show ID"
    return
  }
  const d = await (await fetch("/api/id")).json()
  idText.textContent = d.id
  showBtn.textContent = "Hide ID"
})

renewBtn.addEventListener("click", async () => {
  if (!(await ask())) return
  const r = await post("/api/id/new", {})
  idText.textContent = r.data.id
  showBtn.textContent = "Hide ID"
})

linkBtn.addEventListener("click", () => copyLink(linkBtn))

// phones fill saved passwords into this as soon as the page opens, so it stays locked until it's tapped
for (const type of ["pointerdown", "focus"]) {
  renameForm.newname.addEventListener(type, () => { renameForm.newname.readOnly = false })
}
renameForm.addEventListener("submit", async e => {
  e.preventDefault()
  if (!renameForm.newname.value) return renameForm.newname.focus()
  const r = await post("/api/name", { name: renameForm.newname.value })
  renameForm.newname.value = ""
  renameForm.newname.placeholder = r.ok ? "saved" : r.data.why || "didn't work"
  load()
})

for (const [btn, name] of [[safeBtn, "safe"], [receiptsBtn, "receipts"], [findableBtn, "findable"]]) {
  btn.addEventListener("click", async () => {
    await post("/api/settings", { name, on: btn.textContent === "off" })
    load()
  })
}

mdBtn.addEventListener("click", () => setMd(localStorage.getItem("markdown") === "off"))

document.querySelector(".my-data").addEventListener("click", () => { location.href = "/api/account/data" })

deleteButton(document.querySelector(".delete-account"))

document.querySelector(".version").textContent = `carepkg v${VERSION}`
setMd(localStorage.getItem("markdown") !== "off")
load()
