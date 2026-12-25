import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chances, fromField, toField, whenText } from '../shared/later'

const wed = new Date(2026, 11, 23, 14, 5)

test('in an hour, tomorrow at nine, next Monday at nine', () => {
  const [hour, tomorrow, monday] = chances(wed)
  assert.equal(hour.at, new Date(2026, 11, 23, 15, 5).getTime())
  assert.equal(tomorrow.at, new Date(2026, 11, 24, 9, 0).getTime())
  assert.equal(monday.at, new Date(2026, 11, 28, 9, 0).getTime())
})

test('next Monday is never today, and never more than a week away', () => {
  assert.equal(chances(new Date(2026, 11, 28, 8, 0))[2].at, new Date(2027, 0, 4, 9, 0).getTime())
  assert.equal(chances(new Date(2026, 11, 27, 20, 0))[2].at, new Date(2026, 11, 28, 9, 0).getTime())
  assert.equal(chances(new Date(2026, 11, 26, 20, 0))[2].at, new Date(2026, 11, 28, 9, 0).getTime())
})

test('tomorrow at nine across the end of a month and a year', () => {
  assert.equal(chances(new Date(2026, 11, 31, 22, 0))[1].at, new Date(2027, 0, 1, 9, 0).getTime())
})

test('a time is said the way a person would', () => {
  assert.equal(whenText(new Date(2026, 11, 23, 16, 30).getTime(), wed), '16:30')
  assert.equal(whenText(new Date(2026, 11, 24, 9, 0).getTime(), wed), 'tomorrow 09:00')
  assert.equal(whenText(new Date(2026, 11, 28, 9, 0).getTime(), wed), 'Monday 09:00')
  assert.equal(whenText(new Date(2027, 0, 14, 7, 5).getTime(), wed), '14 Jan 07:05')
})

test('the time picker field round-trips and refuses nonsense', () => {
  const at = new Date(2026, 11, 25, 7, 30).getTime()
  assert.equal(toField(at), '2026-12-25T07:30')
  assert.equal(fromField('2026-12-25T07:30'), at)
  assert.equal(fromField(''), null)
  assert.equal(fromField('2026-02-31T10:00'), null)
})

// The room's side of it: put off, back at the time, back when an agent asks, and still put off
// after a restart.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plain = { seal: (t: string) => t, open: (t: string) => t }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function engineIn(root: string) {
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), plain)
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  return { store, engine }
}

test('a room put off leaves the list facts and comes back at its time by itself', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-later-'))
  const { store, engine } = await engineIn(root)
  const room = engine.create({ crew: ['claude'], workspace: root })
  const at = Date.now() + 120
  engine.later(room.id, at)
  assert.equal(engine.summaries().find((r) => r.id === room.id)?.later, at)
  await wait(400)
  assert.equal(store.room(room.id)?.later, undefined)
  assert.equal(engine.summaries().find((r) => r.id === room.id)?.later, undefined)
  engine.stopAll()
})

test('a time in the past, or not a number, puts nothing off; null brings it back now', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-later2-'))
  const { store, engine } = await engineIn(root)
  const room = engine.create({ crew: ['claude'], workspace: root })
  engine.later(room.id, Date.now() - 5000)
  assert.equal(store.room(room.id)?.later, undefined)
  engine.later(room.id, Number.NaN)
  assert.equal(store.room(room.id)?.later, undefined)
  engine.later(room.id, Date.now() + 3600e3)
  assert.ok(store.room(room.id)?.later)
  engine.later(room.id, null)
  assert.equal(store.room(room.id)?.later, undefined)
  engine.stopAll()
})

test('an agent asking something brings the room back at once', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-later3-'))
  const { store, engine } = await engineIn(root)
  const room = engine.create({ crew: ['claude'], workspace: root })
  engine.later(room.id, Date.now() + 3600e3)
  ;(engine as unknown as { add(room: string, e: object): void }).add(room.id, { kind: 'decide', text: 'Which one?', options: [{ label: 'This', action: { type: 'accept' } }] })
  assert.equal(store.room(room.id)?.later, undefined)
  assert.equal(engine.summaries().find((r) => r.id === room.id)?.waiting, true)
  engine.stopAll()
})

test('after a restart a room is still put off until its time, and one whose time passed is back', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-later4-'))
  const first = await engineIn(root)
  const a = first.engine.create({ crew: ['claude'], workspace: root })
  const b = first.engine.create({ crew: ['claude'], workspace: root })
  first.engine.later(a.id, Date.now() + 3600e3)
  first.engine.later(b.id, Date.now() + 5000)
  first.store.update(b.id, (m) => { m.later = Date.now() - 1000 })
  first.store.flush()
  first.engine.stopAll()
  const next = await engineIn(root)
  next.engine.recoverLaters()
  assert.ok(next.store.room(a.id)?.later)
  assert.equal(next.store.room(b.id)?.later, undefined)
  next.engine.stopAll()
})

test('a finished room is news until it is looked at, and marked unread it is news again', async () => {
  const { roomState } = await import('../shared/roomstate')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-seen-'))
  const { engine } = await engineIn(root)
  const room = engine.create({ crew: ['claude'], workspace: root })
  const state = () => roomState(engine.summaries().find((r) => r.id === room.id)!)
  assert.equal(state(), '')
  ;(engine as unknown as { settle(room: string, gen: number): void }).settle(room.id, engine.generation(room.id))
  assert.equal(state(), 'done')
  await wait(5)
  engine.look(room.id)
  assert.equal(state(), '')
  engine.mark(room.id, { unread: true })
  assert.equal(state(), 'done')
  engine.look(room.id)
  assert.equal(state(), '')
  engine.stopAll()
})
