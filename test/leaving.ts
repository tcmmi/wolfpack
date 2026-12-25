import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shouldAsk, workingTitle, type Closing } from '../shared/leaving'
import { Leaving } from '../electron/leaving'

const base: Closing = { working: 2, settled: false, quitting: false, lastWindow: true, stays: false }

test('closing the last window while agents work asks', () => {
  assert.equal(shouldAsk(base), true)
})

test('nothing running, no question', () => {
  assert.equal(shouldAsk({ ...base, working: 0 }), false)
  assert.equal(shouldAsk({ ...base, working: 0, quitting: true }), false)
})

test('closing one of several windows does not ask, quitting does', () => {
  assert.equal(shouldAsk({ ...base, lastWindow: false }), false)
  assert.equal(shouldAsk({ ...base, lastWindow: false, quitting: true }), true)
})

test('when the app stays in the tray or on a Mac, closing the window does not stop the agents', () => {
  assert.equal(shouldAsk({ ...base, stays: true }), false)
  assert.equal(shouldAsk({ ...base, stays: true, quitting: true }), true)
})

test('a shutdown, an update or an answer already given is never asked about again', () => {
  assert.equal(shouldAsk({ ...base, settled: true }), false)
  assert.equal(shouldAsk({ ...base, settled: true, quitting: true }), false)
})

test('the title counts the rooms', () => {
  assert.equal(workingTitle(1), '1 room is still working')
  assert.equal(workingTitle(2), '2 rooms are still working')
})

test('the app stays when any part that needs it says so, and not when none does', () => {
  const exit = new Leaving()
  assert.equal(exit.stays(), false)
  let phone = false
  exit.keep(() => phone)
  assert.equal(exit.stays(), false)
  phone = true
  assert.equal(exit.stays(), true)
})

test('settling is remembered, and a failing part does not keep the app alive', () => {
  const exit = new Leaving()
  exit.keep(() => { throw new Error('broken') })
  assert.equal(exit.stays(), false)
  assert.equal(exit.settled, false)
  exit.settle()
  assert.equal(exit.settled, true)
})
