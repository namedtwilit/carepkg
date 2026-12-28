const CHUNK = 8 * 1024 * 1024
const CURVE = { name: "ECDH", namedCurve: "P-256" }
const te = new TextEncoder()
const td = new TextDecoder()
const ICONS = new URL("icons/", document.currentScript.src)
const favicon = document.querySelector("link[rel=icon]")
let iconTimer = null

async function copyLink(btn) {
  const d = await (await fetch("/api/id")).json()
  await navigator.clipboard.writeText(`${location.origin}/#${d.id}`)
  btn.textContent = "copied"
  setTimeout(() => { btn.textContent = "copy send link" }, 2000)
}

async function post(path, body) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
  return { ok: r.ok, data: await r.json() }
}

function el(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function ask(text) {
  const confirmBox = document.querySelector("#confirm")
  const yes = confirmBox.querySelector(".confirm-yes")
  const no = confirmBox.querySelector(".confirm-no")
  const say = confirmBox.querySelector(".confirm-text")
  say.textContent = text || ""
  say.hidden = !text
  return new Promise(res => {
    let left = 3
    yes.disabled = true
    yes.textContent = `Yes (${left}s)`
    const t = setInterval(() => {
      left--
      yes.textContent = left ? `Yes (${left}s)` : "Yes"
      if (!left) {
        yes.disabled = false
        clearInterval(t)
      }
    }, 1000)
    const done = v => {
      clearInterval(t)
      yes.onclick = null
      no.onclick = null
      confirmBox.onclose = null
      confirmBox.close()
      res(v)
    }
    yes.onclick = () => done(true)
    no.onclick = () => done(false)
    confirmBox.onclose = () => done(false)
    confirmBox.showModal()
  })
}

function person() {
  const img = document.createElement("img")
  img.className = "person"
  img.src = `${ICONS}person.png`
  img.alt = ""
  return img
}

function setIcon(name, next, wait) {
  clearTimeout(iconTimer)
  favicon.href = `${ICONS}${name}.png`
  for (const img of document.querySelectorAll("img.logo-icon")) img.src = `${ICONS}${name}.png`
  if (next) iconTimer = setTimeout(setIcon, wait, next)
}

function iconSending() {
  setIcon("lift1", "lift", 90)
}

function iconSent() {
  setIcon("tape", "label", 10000)
}

function iconIdle() {
  setIcon("label")
}

function iconReceived() {
  setIcon("tape")
  const reset = () => setIcon("tape", "label", 4000)
  if (document.visibilityState === "visible") reset()
  else document.addEventListener("visibilitychange", reset, { once: true })
}

function b64(buf) {
  let s = ""
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b)
  return btoa(s)
}

function unb64(s) {
  return Uint8Array.from(atob(s), c => c.charCodeAt(0))
}

function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n))
}

function idb() {
  return new Promise(res => {
    const r = indexedDB.open("carepkg", 1)
    r.onupgradeneeded = () => r.result.createObjectStore("keys")
    r.onsuccess = () => res(r.result)
  })
}

async function idbGet(k) {
  const db = await idb()
  return new Promise(res => {
    const r = db.transaction("keys").objectStore("keys").get(k)
    r.onsuccess = () => res(r.result)
  })
}

async function idbPut(k, v) {
  const db = await idb()
  return new Promise(res => {
    const t = db.transaction("keys", "readwrite")
    t.objectStore("keys").put(v, k)
    t.oncomplete = res
  })
}

async function forgetKeys() {
  const db = await idb()
  return new Promise(res => {
    const t = db.transaction("keys", "readwrite")
    t.objectStore("keys").clear()
    t.oncomplete = res
  })
}

async function passKey(pass, salt) {
  const base = await crypto.subtle.importKey("raw", te.encode(pass), "PBKDF2", false, ["deriveKey"])
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  )
}

async function keep(pkcs8, pub) {
  const priv = await crypto.subtle.importKey("pkcs8", pkcs8, CURVE, false, ["deriveBits"])
  await idbPut("me", { priv, pub })
}

async function myKeys() {
  return idbGet("me")
}

async function makeKeys(pass) {
  const pair = await crypto.subtle.generateKey(CURVE, true, ["deriveBits"])
  const pub = b64(await crypto.subtle.exportKey("raw", pair.publicKey))
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey)

  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await passKey(pass, salt), pkcs8)

  await keep(pkcs8, pub)
  return { pub, locked: JSON.stringify({ salt: b64(salt), iv: b64(iv), data: b64(data) }) }
}

async function openKey(pass, locked) {
  const l = JSON.parse(locked)
  const key = await passKey(pass, unb64(l.salt))
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(l.iv) }, key, unb64(l.data))
}

async function unlock(pass, locked, pub) {
  await keep(await openKey(pass, locked), pub)
}

async function signWith(pass, locked, text) {
  if (!text.startsWith("carepkg delete ")) throw new Error("not signing that")
  const key = await crypto.subtle.importKey(
    "pkcs8", await openKey(pass, locked), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
  )
  return b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(text)))
}

async function shared(priv, pubRaw, salt) {
  const pub = await crypto.subtle.importKey("raw", pubRaw, CURVE, false, [])
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256)
  const hk = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"])
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: te.encode("carepkg") },
    hk, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  )
}

async function lockFor(theirPub, text) {
  const eph = await crypto.subtle.generateKey(CURVE, true, ["deriveBits"])
  const ephRaw = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey))
  const key = await shared(eph.privateKey, unb64(theirPub), ephRaw)
  const iv = randomBytes(12)
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, te.encode(text))
  return JSON.stringify({ eph: b64(ephRaw), iv: b64(iv), data: b64(data) })
}

async function openBox(box) {
  const me = await myKeys()
  const b = JSON.parse(box)
  const eph = unb64(b.eph)
  const key = await shared(me.priv, eph, eph)
  return td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(b.iv) }, key, unb64(b.data)))
}

// only opens this one box, so giving it away in a report doesn't show them anything else
async function keyOf(box) {
  const me = await myKeys()
  const eph = unb64(JSON.parse(box).eph)
  const pub = await crypto.subtle.importKey("raw", eph, CURVE, false, [])
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, me.priv, 256)
  const hk = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveBits"])
  return b64(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: eph, info: te.encode("carepkg") }, hk, 256))
}

async function newFileKey() {
  const k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"])
  return b64(await crypto.subtle.exportKey("raw", k))
}

function fileKey(s) {
  return crypto.subtle.importKey("raw", unb64(s), "AES-GCM", false, ["encrypt", "decrypt"])
}

function chunkIv(file, n) {
  const iv = new Uint8Array(12)
  const v = new DataView(iv.buffer)
  v.setUint32(0, file)
  v.setUint32(8, n)
  return iv
}

function lockChunk(key, file, n, buf) {
  return crypto.subtle.encrypt({ name: "AES-GCM", iv: chunkIv(file, n) }, key, buf)
}

function openChunk(key, file, n, buf) {
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: chunkIv(file, n) }, key, buf)
}

document.documentElement.dataset.theme = localStorage.getItem("theme") || "dark"
for (const name of ["lift1", "lift", "tape"]) new Image().src = `${ICONS}${name}.png`
setIcon("label")

function deleteButton(btn) {
  const box = document.querySelector("#delete")
  const form = box.querySelector(".delete-form")

  async function go(proof) {
    const r = await post("/api/account/delete", proof)
    if (!r.ok) return false
    await forgetKeys()
    location.href = "/"
    return true
  }

  btn.addEventListener("click", async () => {
    const d = await (await fetch("/api/account/delete")).json()
    if (!d.locked) {
      if (await ask()) go({})
      return
    }
    form.reset()
    form.pass.placeholder = "your passphrase"
    box.showModal()
  })

  form.addEventListener("submit", async e => {
    e.preventDefault()
    const yes = form.querySelector("button")
    yes.disabled = true
    yes.textContent = "deleting..."
    const d = await (await fetch("/api/account/delete")).json()
    const sig = await signWith(form.pass.value, d.locked, d.word).catch(() => null)
    if (sig && await go({ at: d.at, sig })) return
    form.reset()
    form.pass.placeholder = sig ? "didn't work, try again" : "wrong passphrase"
    yes.disabled = false
    yes.textContent = "Delete"
  })
  box.querySelector(".delete-no").addEventListener("click", () => box.close())
}
