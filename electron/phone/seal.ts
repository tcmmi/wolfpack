import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

// The main process's half of shared/seal.ts: the same format and the same keys with the computer's
// own cryptography, which is many times faster and keeps a large file from holding the app up.
export const derive = (key: Uint8Array, salt: string, use: string) => new Uint8Array(hkdfSync('sha256', key, salt, use, 32))

export function seal(key: Uint8Array, about: string, plain: Uint8Array): Buffer {
  const nonce = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, nonce).setAAD(Buffer.from(about, 'utf8'))
  return Buffer.concat([nonce, c.update(plain), c.final(), c.getAuthTag()])
}

// Throws when it was sealed with another key, for something else, or was changed on the way. What
// was opened is only handed on after the tag has been checked.
export function unseal(key: Uint8Array, about: string, sealed: Uint8Array): Buffer {
  if (sealed.length < 28) throw new Error('Too short to be sealed')
  const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(about, 'utf8'))
  d.setAuthTag(sealed.subarray(-16))
  return Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()])
}
