import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Frame } from '../shared/canvas'
import { board, load, type Change } from '../src/lib/canvas'
import { desk } from '../src/lib/desk'

// What a window knows of a canvas it has not opened yet, as changes to it come in.
const frame = (id: string, rev = 1): Frame => ({ id, title: id, x: 0, y: 0, w: 10, h: 10, doc: `${id}-${rev}`, rev, by: 'you' }) as unknown as Frame
const soon = () => new Promise((ok) => setTimeout(ok, 0))
let change: (c: Change) => void = () => {}
desk.on = (channel, fn) => { if (channel === 'canvas') change = fn; return () => {} }
const answers: { ok(v: unknown): void; no(e: Error): void }[] = []
desk.call = () => new Promise((ok, no) => { answers.push({ ok, no }) })

test('a change to a canvas this window never opened does not count as all of it', async () => {
  load('elsewhere')
  answers.pop()!.ok({ frames: [], remarks: [], docs: {} })
  await soon()
  // Two frames, and only the second has changed.
  change({ room: 'r', frames: [frame('a'), frame('b', 2)], remarks: [], docs: { b: '<p>b2' } })
  assert.equal(board('r').ready, false)
  assert.equal(answers.length, 0, 'a room nobody looks at is not read')
  load('r')
  assert.equal(answers.length, 1, 'the missing document was never asked for')
  answers.pop()!.ok({ frames: [frame('a'), frame('b', 2)], remarks: [], docs: { a: '<p>a1', b: '<p>b2' } })
  await soon()
  assert.deepEqual([board('r').ready, board('r').docs], [true, { a: '<p>a1', b: '<p>b2' }])
  // A comment brings no documents, and none is lost.
  change({ room: 'r', frames: board('r').frames, remarks: [{ id: 'c1' }] as never })
  assert.deepEqual([board('r').ready, board('r').docs.a, board('r').remarks.length], [true, '<p>a1', 1])
})

test('a change that comes while the canvas is read is not undone by it', async () => {
  load('s')
  change({ room: 's', frames: [frame('a', 3), frame('new')], remarks: [], docs: { a: '<p>a3', new: '<p>new' } })
  assert.equal(answers.length, 1, 'read twice at once')
  answers.pop()!.ok({ frames: [frame('a', 2), frame('gone')], remarks: [], docs: { a: '<p>a2', gone: '<p>gone' } })
  await soon()
  assert.deepEqual(board('s').docs, { a: '<p>a3', new: '<p>new' })
  assert.deepEqual(board('s').frames.map((f) => f.id), ['a', 'new'])
})

test('a canvas that cannot be read says so and can be read again', async () => {
  load('t')
  answers.pop()!.no(new Error('the disk is gone'))
  await soon()
  assert.deepEqual([board('t').ready, board('t').failed], [false, 'the disk is gone'])
  load('t')
  answers.pop()!.ok({ frames: [frame('a')], remarks: [], docs: { a: '<p>a' } })
  await soon()
  assert.deepEqual([board('t').ready, board('t').failed], [true, undefined])
})
