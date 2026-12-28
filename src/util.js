export const HOUR = 60 * 60 * 1000
export const DAY = 24 * HOUR
export const enc = new TextEncoder()

function hex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("")
}

export function unhex(s) {
  return new Uint8Array(s.match(/../g).map(h => parseInt(h, 16)))
}

export function randomHex(n) {
  return hex(crypto.getRandomValues(new Uint8Array(n)))
}

export async function hmac(key, text) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(text)))
}

async function boxKey(env, purpose) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`${env.PEPPER}:${purpose}`))
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"])
}

export async function seal(env, purpose, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await boxKey(env, purpose), enc.encode(text))
  return hex(iv) + hex(box)
}

export async function unseal(env, purpose, s) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unhex(s.slice(0, 24)) }, await boxKey(env, purpose), unhex(s.slice(24)))
  return new TextDecoder().decode(plain)
}

// hex is wayyy too slow for a report full of photos
export async function sealBig(env, purpose, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await boxKey(env, purpose), enc.encode(text))
  return iv.toBase64() + new Uint8Array(box).toBase64()
}

export async function unsealBig(env, purpose, s) {
  const iv = Uint8Array.fromBase64(s.slice(0, 16))
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await boxKey(env, purpose), Uint8Array.fromBase64(s.slice(16)))
  return new TextDecoder().decode(plain)
}

export const nope = (status = 400, body = {}) => Response.json({ ok: false, ...body }, { status })
