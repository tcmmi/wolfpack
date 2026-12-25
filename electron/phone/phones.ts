import { randomBytes } from 'node:crypto'
import { about, INVITE, pack, unpack, use } from '../../shared/phone'
import { digits } from '../../shared/seal'
import { readJson, writeJson, type Cipher } from '../store'
import { derive, seal, unseal } from './seal'

export type Phone = { id: string; name: string; kind: string; key: Uint8Array; added: number; seen?: number }
type Kept = Omit<Phone, 'key'> & { key: string }

export const newId = (bytes = 8) => randomBytes(bytes).toString('base64url')
// A name as a phone sent it or a person typed it, safe to show and to keep.
export const label = (v: unknown, most: number, otherwise: string) => (typeof v === 'string' ? v.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, most) : '') || otherwise

// The phones the person has let in. Each has a key of its own, sealed with the computer's keychain
// as the keys of services are, so taking one off the list leaves the others alone.
export class Phones {
  private all: Phone[] = []
  private noted = 0

  constructor(private file: string, private cipher: Cipher) {
    const kept = readJson<{ phones?: Kept[] }>(file, {}, 'paired phones').phones
    for (const p of Array.isArray(kept) ? kept : []) {
      // One whose key does not open, because the profile came from another computer, is not known
      // any more and has to be let in again.
      try {
        const key = new Uint8Array(Buffer.from(cipher.open(p.key), 'base64url'))
        if (typeof p.id === 'string' && key.length === 32) this.all.push({ ...p, key })
      } catch {}
    }
  }

  list(): readonly Phone[] { return this.all }
  get(id: string) { return this.all.find((p) => p.id === id) }

  add(name: string, kind: string): Phone {
    const phone: Phone = { id: newId(), name, kind, key: new Uint8Array(randomBytes(32)), added: Date.now() }
    this.all.push(phone)
    this.save()
    return phone
  }
  rename(id: string, name: string) {
    const p = this.get(id)
    if (!p) return
    p.name = label(name, 40, p.name)
    this.save()
  }
  remove(id: string) {
    this.all = this.all.filter((p) => p.id !== id)
    this.save()
  }
  // When it was here last. The file is not written for every call.
  touch(phone: Phone) {
    phone.seen = Date.now()
    if (phone.seen - this.noted > 5 * 60e3) this.save()
  }
  save() {
    this.noted = Date.now()
    writeJson(this.file, { v: 1, phones: this.all.map((p): Kept => ({ ...p, key: this.cipher.seal(Buffer.from(p.key).toString('base64url')) })) }, 0o600)
  }
}

export type Asking = { id: string; name: string; kind: string; from: string; digits: string; at: number }

// The code on the screen, for one phone and a few minutes. Whoever has the secret in it may ask to
// be let in; only the person, on this computer, can say yes.
export class Invite {
  readonly id = newId()
  readonly secret = newId(32)
  readonly until: number
  // A phone that asked in time may fetch its answer a minute longer.
  readonly last: number
  asking?: Asking
  private key: Uint8Array
  private nonce?: string
  private said?: Phone | 'no'
  private wrong = 0

  constructor(private pc: string, private changed: () => void, private now = Date.now) {
    this.until = now() + INVITE.ms
    this.last = this.until + 60e3
    this.key = derive(Buffer.from(this.secret, 'base64url'), this.id, use.invite)
  }

  // Over for new phones. One that was let in may still fetch its answer.
  get over() { return this.now() > this.until || this.wrong >= INVITE.tries || this.said !== undefined }
  // Past that minute the phone has been turned away, so nobody is asked about it any more: a yes
  // now would let in a phone that can never fetch its key.
  get late() { return this.now() > this.last || this.wrong >= INVITE.tries }

  // A new code may already be on the screen when the same phone next asks for its answer.
  // A successful session proves that it got the key even if a pairing reply was lost.
  get givenTo() { return this.said && this.said !== 'no' ? this.said : undefined }
  // A no is kept as long: a page that is loaded again as it comes would otherwise hear that the
  // code has run out.
  get collecting() { return !this.late && (this.said === 'no' || (!!this.givenTo && !this.givenTo.seen)) }

  // What the phone is told, or null when it does not have the secret or the code is over.
  ask(sealed: Uint8Array, from: string): Buffer | null {
    if (this.late) return null
    let head: { nonce?: unknown; name?: unknown; kind?: unknown }
    try { head = unpack(unseal(this.key, about.pair(this.id, 'up'), sealed)).head } catch {
      if (++this.wrong >= INVITE.tries) {
        this.asking = undefined
        this.changed()
      }
      return null
    }
    const nonce = head?.nonce
    if (typeof nonce !== 'string' || !/^[\w-]{16,64}$/.test(nonce)) return null
    if (this.nonce === undefined && !this.over) {
      this.nonce = nonce
      this.asking = { id: newId(), name: label(head.name, 40, 'Phone'), kind: label(head.kind, 60, 'Unknown browser'), from, digits: digits(Buffer.from(this.secret, 'base64url'), nonce), at: this.now() }
      this.changed()
    }
    const mine = nonce === this.nonce
    const out = !mine || this.said === 'no' ? { no: true }
      : this.said ? { id: this.said.id, key: Buffer.from(this.said.key).toString('base64url'), pc: this.pc }
      : { wait: true }
    return seal(this.key, about.pair(this.id, 'down'), pack(out))
  }

  // The person's answer to the phone that is asking.
  say(phone: Phone | null) {
    if (!this.asking || this.said) return
    this.said = phone ?? 'no'
    this.asking = undefined
  }
}
