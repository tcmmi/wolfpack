import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import * as pc from '../electron/phone/seal'
import { apply, change, frame, Frames, pack, unpack } from '../shared/phone'
import * as page from '../shared/seal'
import type { Live, LiveTurn } from '../shared/types'

const words = (s: string) => new TextEncoder().encode(s)

test('phone seal: the page and the computer open what the other sealed', () => {
  const secret = new Uint8Array(randomBytes(32))
  const a = page.derive(secret, 'invite', 'use'), b = pc.derive(secret, 'invite', 'use')
  assert.deepEqual(a, b)
  for (const plain of [new Uint8Array(0), words('Grüße 👋'), new Uint8Array(randomBytes(100_000))]) {
    assert.deepEqual(new Uint8Array(pc.unseal(b, 'call up s 1', page.seal(a, 'call up s 1', plain))), plain)
    assert.deepEqual(new Uint8Array(page.unseal(a, 'call down s 1', pc.seal(b, 'call down s 1', plain))), plain)
  }
})

test('phone seal: another key, another purpose or a changed byte opens nothing', () => {
  const key = new Uint8Array(randomBytes(32)), other = new Uint8Array(randomBytes(32))
  const sealed = page.seal(key, 'call up s 1', words('stop'))
  assert.throws(() => pc.unseal(other, 'call up s 1', sealed))
  assert.throws(() => pc.unseal(key, 'call up s 2', sealed))
  assert.throws(() => pc.unseal(key, 'call down s 1', sealed))
  for (const at of [0, 12, sealed.length - 1]) {
    const bad = sealed.slice()
    bad[at] ^= 1
    assert.throws(() => pc.unseal(key, 'call up s 1', bad))
  }
  assert.throws(() => pc.unseal(key, 'call up s 1', sealed.subarray(0, 20)))
  const back = pc.seal(key, 'x', words('yes'))
  assert.throws(() => page.unseal(other, 'x', back))
})

test('phone seal: a key survives being written down, and the digits belong to one phone', () => {
  for (const n of [0, 1, 2, 3, 31, 32, 33]) {
    const b = new Uint8Array(randomBytes(n))
    assert.deepEqual(page.toBytes(page.toText(b)), b)
    assert.equal(page.toText(b), Buffer.from(b).toString('base64url'))
  }
  assert.throws(() => page.toBytes('a+b/'))
  const secret = new Uint8Array(32).fill(7)
  assert.match(page.digits(secret, 'one'), /^\d{4}$/)
  assert.equal(page.digits(secret, 'one'), page.digits(secret, 'one'))
  assert.notEqual(page.digits(secret, 'one'), page.digits(secret, 'two'))
})

test('phone wire: a message keeps its head and its bytes, a cut one is refused', () => {
  const body = new Uint8Array(randomBytes(500))
  const m = unpack(pack({ n: 'put', a: [{ name: 'Übung.png' }] }, body))
  assert.deepEqual(m.head, { n: 'put', a: [{ name: 'Übung.png' }] })
  assert.deepEqual(new Uint8Array(m.body), body)
  assert.equal(unpack(pack(null)).body.length, 0)
  assert.throws(() => unpack(new Uint8Array([0, 0])))
  assert.throws(() => unpack(pack({ a: 1 }).subarray(0, 6)))
  // A view into a larger buffer, as a network hands it on, reads the same.
  const wide = new Uint8Array(100)
  wide.set(pack({ a: 1 }), 9)
  assert.deepEqual(unpack(wide.subarray(9, 9 + pack({ a: 1 }).length)).head, { a: 1 })
})

test('phone wire: frames come out whole however the network cut them', () => {
  const parts = [words('one'), new Uint8Array(0), new Uint8Array(randomBytes(3000))]
  const all = Buffer.concat(parts.map(frame))
  for (const step of [1, 7, 1000, all.length]) {
    const f = new Frames()
    const out: Uint8Array[] = []
    for (let at = 0; at < all.length; at += step) out.push(...f.take(new Uint8Array(all.subarray(at, at + step))).map((x) => x.slice()))
    assert.deepEqual(out, parts)
  }
  assert.throws(() => new Frames(10).take(frame(new Uint8Array(11))))
})

test('phone live: what is sent is what is new, and the phone ends up with the same room', () => {
  const turn = (id: string, text: string, acts: LiveTurn['acts']): LiveTurn => ({ id, who: 'claude', kind: 'say', text, acts, started: 1 })
  const cmd = (command: string) => ({ t: 'cmd' as const, command, exit: 0 })
  const agent = { t: 'agent' as const, id: 's', task: 'look', state: 'running' as const, tools: 1, started: 1 }
  const live: Live = { turns: [turn('a', 'Hello', [cmd('ls'), agent])], runs: [], doing: 'Working', active: 'claude', waiting: false, queued: [] }
  let phone: Live | null = null
  const send = () => {
    const c = structuredClone(change(phone, live))
    phone = apply(phone, c)
    assert.deepEqual(phone, JSON.parse(JSON.stringify(live)))
    return c
  }
  assert.equal(send().turns[0].text, 'Hello')
  live.turns[0].text += ' there'
  live.turns[0].acts.push(cmd('pwd'))
  let c = send()
  assert.equal(c.turns[0].text, ' there')
  assert.equal(c.turns[0].acts.length, 1)
  // A step that changes in place, as a subagent's does, is sent again with what follows it.
  Object.assign(live.turns[0].acts[1], { tools: 2 })
  c = send()
  assert.equal(c.turns[0].held, 1)
  assert.equal(c.turns[0].acts.length, 2)
  // Text that was taken back or written anew comes whole.
  live.turns[0].text = 'Other'
  c = send()
  assert.deepEqual([c.turns[0].keep, c.turns[0].text], [0, 'Other'])
  live.turns = [turn('b', 'Next', [])]
  c = send()
  assert.equal(c.turns.length, 1)
  assert.equal(send().turns[0].text, '')
})
