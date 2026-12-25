import { gcm } from '@noble/ciphers/aes.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'

// What a phone and this computer send each other is sealed with AES-256-GCM, whatever carries it: a
// home network is not private, and a browser only offers its own cryptography on https. The page on
// the phone seals with this file and the main process with electron/phone/seal.ts, in one format:
// twelve random bytes, then the sealed text with its tag. about says what a text is for, so one
// that was caught on the way opens nowhere else.
const utf8 = new TextEncoder()

export const random = (bytes: number) => crypto.getRandomValues(new Uint8Array(bytes))

export const derive = (key: Uint8Array, salt: string, use: string) => hkdf(sha256, key, utf8.encode(salt), utf8.encode(use), 32)

export function seal(key: Uint8Array, about: string, plain: Uint8Array): Uint8Array {
  const nonce = random(12)
  const sealed = gcm(key, nonce, utf8.encode(about)).encrypt(plain)
  const out = new Uint8Array(12 + sealed.length)
  out.set(nonce)
  out.set(sealed, 12)
  return out
}

// Throws when it was sealed with another key, for something else, or was changed on the way.
export const unseal = (key: Uint8Array, about: string, sealed: Uint8Array): Uint8Array =>
  gcm(key, sealed.subarray(0, 12), utf8.encode(about)).decrypt(sealed.subarray(12))

// The four digits both screens show while a phone waits to be let in. Each phone brings its own
// random part, so a stranger's phone shows other digits than the one in the person's hand.
export function digits(secret: Uint8Array, nonce: string): string {
  const b = derive(secret, nonce, 'wolfpack check')
  return String(((b[0] << 24 | b[1] << 16 | b[2] << 8 | b[3]) >>> 0) % 10000).padStart(4, '0')
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
export function toText(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes[i] << 16 | (bytes[i + 1] ?? 0) << 8 | (bytes[i + 2] ?? 0)
    out += ALPHABET[n >> 18] + ALPHABET[n >> 12 & 63] + (i + 1 < bytes.length ? ALPHABET[n >> 6 & 63] : '') + (i + 2 < bytes.length ? ALPHABET[n & 63] : '')
  }
  return out
}
export function toBytes(text: string): Uint8Array {
  const out = new Uint8Array(Math.floor(text.length * 3 / 4))
  let n = 0, bits = 0, at = 0
  for (const c of text) {
    const v = ALPHABET.indexOf(c)
    if (v < 0) throw new Error('Not base64url')
    n = n << 6 | v
    bits += 6
    if (bits >= 8) { bits -= 8; out[at++] = n >> bits & 255; n &= (1 << bits) - 1 }
  }
  return out
}
