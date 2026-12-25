import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Event } from '../shared/types'
import { cut, cutAt, OPEN } from '../src/lib/earlier'

let n = 0
const you = (extra: object = {}) => ({ id: 'e' + ++n, at: n, kind: 'you', text: 'Go on.', ...extra }) as Event
const say = (extra: object = {}) => ({ id: 'e' + ++n, at: n, kind: 'say', who: 'claude', text: 'Done.', ...extra }) as Event
const note = () => ({ id: 'e' + ++n, at: n, kind: 'note', text: 'Crew changed.' }) as Event

test('a long room opens with its last turns, starting where a turn starts', () => {
  const room = Array.from({ length: 300 }, () => [you(), say()]).flat()
  const at = cut(room, OPEN)
  assert.equal(room.length - at, OPEN)
  assert.equal(room[at].kind, 'you')
  // A count that ends inside a turn takes that whole turn.
  const odd = cut(room, OPEN + 1)
  assert.equal(room.length - odd, OPEN + 2)
  assert.equal(room[odd].kind, 'you')
})

test('a short room, or one with no message from the person, is drawn whole', () => {
  assert.equal(cut([you(), say()], OPEN), 0)
  assert.equal(cut([], OPEN), 0)
  assert.equal(cut(Array.from({ length: 100 }, () => say()), OPEN), 0)
})

test('the work inside a turn stays with it: help asked for, notes, the answer', () => {
  const head = Array.from({ length: 50 }, () => [you(), say()]).flat()
  const ask = you()
  // What a crewmate was asked inside the turn is a message too, but not where a turn starts.
  const turn = [ask, say({ who: 'codex', inside: { turn: 't1', mark: 0 } }), you({ inside: { turn: 't1', mark: 0 } }), note(), say({ turn: 't1' })]
  const room = [...head, ...turn]
  assert.equal(cut(room, 3), head.length)
  assert.equal(room[cut(room, 3)], ask)
})

test('a search or a jump to an old message draws from the start of its turn', () => {
  const room = Array.from({ length: 300 }, () => [you(), say(), note()]).flat()
  const old = room[30]
  assert.equal(old.kind, 'you')
  assert.equal(cutAt(room, room[32].id), 30, 'a note after the answer is drawn with its turn')
  assert.equal(cutAt(room, old.id), 30)
  assert.equal(cutAt(room, 'live-turn'), -1)
})
