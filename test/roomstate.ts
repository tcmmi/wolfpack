import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attention, isLater, nextRoom, roomState, type RoomFacts } from '../shared/roomstate'

const room = (id: string, rest: Partial<RoomFacts> = {}): RoomFacts => ({ id, busy: false, waiting: false, ...rest })

test('a room shows one state, in the order needs you, working, failed, done', () => {
  const ended = { at: 100, failed: false }
  assert.equal(roomState(room('a', { waiting: true, busy: true, ended })), 'needs')
  assert.equal(roomState(room('a', { busy: true, ended: { at: 100, failed: true } })), 'working')
  assert.equal(roomState(room('a', { ended: { at: 100, failed: true } })), 'failed')
  assert.equal(roomState(room('a', { ended })), 'done')
  assert.equal(roomState(room('a')), '')
})

test('a result is news until the room has been looked at after it', () => {
  const ended = { at: 100, failed: false }
  assert.equal(roomState(room('a', { ended, looked: 99 })), 'done')
  assert.equal(roomState(room('a', { ended, looked: 100 })), '')
  assert.equal(roomState(room('a', { ended, looked: 500 })), '')
})

test('mark as unread brings a room back, as done or as failed', () => {
  assert.equal(roomState(room('a', { unread: true })), 'done')
  assert.equal(roomState(room('a', { unread: true, looked: 9, ended: { at: 5, failed: true } })), 'failed')
  assert.equal(roomState(room('a', { unread: true, archived: true })), '')
})

test('a room that never ended and was never marked says nothing, so old rooms stay quiet', () => {
  assert.equal(roomState({ busy: false, waiting: false }), '')
})

test('rooms put off are hidden until their time, but not when they need the person', () => {
  assert.equal(isLater({ later: 2000, waiting: false }, 1000), true)
  assert.equal(isLater({ later: 2000, waiting: false }, 2000), false)
  assert.equal(isLater({ later: 2000, waiting: true }, 1000), false)
  assert.equal(isLater({ waiting: false }, 1000), false)
})

const done = { at: 10, failed: false }

test('F8 goes to the next room that needs you, wrapping round the list', () => {
  const list = [room('a'), room('b', { waiting: true }), room('c'), room('d', { waiting: true })]
  assert.equal(nextRoom(list, 'a'), 'b')
  assert.equal(nextRoom(list, 'b'), 'd')
  assert.equal(nextRoom(list, 'd'), 'b')
  assert.equal(nextRoom(list, undefined), 'b')
})

test('Shift+F8 goes back', () => {
  const list = [room('a'), room('b', { waiting: true }), room('c'), room('d', { waiting: true })]
  assert.equal(nextRoom(list, 'd', -1), 'b')
  assert.equal(nextRoom(list, 'b', -1), 'd')
  assert.equal(nextRoom(list, 'c', -1), 'b')
  assert.equal(nextRoom(list, undefined, -1), 'd')
})

test('F8 skips failed and done rooms, which have their own way in', () => {
  const list = [room('a', { ended: done }), room('b', { busy: true }), room('c', { ended: { at: 10, failed: true } }), room('d')]
  assert.equal(nextRoom(list, 'd'), undefined)
  assert.equal(nextRoom(list, 'd', 1, Date.now(), 'result'), 'a')
  assert.equal(nextRoom(list, 'a', 1, Date.now(), 'result'), 'c')
  assert.equal(nextRoom(list, 'c', 1, Date.now(), 'result'), 'a')
})

test('a room that needs you is found although a done one is nearer', () => {
  const list = [room('a'), room('b', { ended: done }), room('c', { waiting: true })]
  assert.equal(nextRoom(list, 'a'), 'c')
})

test('there is nowhere to go when nothing is waiting, or only the open room is', () => {
  assert.equal(nextRoom([room('a'), room('b')], 'a'), undefined)
  assert.equal(nextRoom([room('a', { waiting: true })], 'a'), undefined)
  assert.equal(nextRoom([], undefined), undefined)
})

test('a room put off is not gone to, archived rooms are not either', () => {
  const list = [room('a'), room('b', { ended: done, later: 5000 }), room('c', { ended: done, archived: true }), room('d', { ended: done })]
  assert.equal(nextRoom(list, 'a', 1, 1000, 'result'), 'd')
  // F8 itself goes only where someone waits for the person, and nobody does here.
  assert.equal(nextRoom(list, 'a', 1, 1000), undefined)
})

test('the badge counts rooms that need you or hold a result not yet looked at', () => {
  const list = [room('a', { waiting: true }), room('b', { ended: done }), room('c', { ended: done, looked: 11 }), room('d', { busy: true }), room('e', { ended: done, later: 9000 })]
  assert.equal(attention(list, 1000), 2)
})
