import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quietNow, quietWords, saysAloud } from '../shared/hush'
import { attention, roomState, startedNeeding } from '../shared/roomstate'

const at = (h: number, m = 0) => new Date(2026, 11, 23, h, m)

test('quiet hours run across midnight and stop at the end time', () => {
  const q = { on: true, from: '22:00', to: '07:00' }
  assert.equal(quietNow(q, at(22, 0)), true)
  assert.equal(quietNow(q, at(23, 59)), true)
  assert.equal(quietNow(q, at(3)), true)
  assert.equal(quietNow(q, at(6, 59)), true)
  assert.equal(quietNow(q, at(7, 0)), false)
  assert.equal(quietNow(q, at(12)), false)
  assert.equal(quietNow(q, at(21, 59)), false)
})

test('quiet hours within one day, switched off, equal ends, or broken times are never quiet by mistake', () => {
  assert.equal(quietNow({ on: true, from: '12:00', to: '14:00' }, at(13)), true)
  assert.equal(quietNow({ on: true, from: '12:00', to: '14:00' }, at(14)), false)
  assert.equal(quietNow({ on: false, from: '22:00', to: '07:00' }, at(23)), false)
  assert.equal(quietNow({ on: true, from: '08:00', to: '08:00' }, at(8)), false)
  assert.equal(quietNow({ on: true, from: 'late', to: '25:99' }, at(23)), false)
  assert.equal(quietNow(undefined, at(23)), false)
})

test('a notice is said aloud unless the sound is off or the notice is only Done', () => {
  assert.equal(saysAloud(undefined, 'Needs you'), true)
  assert.equal(saysAloud({}, 'Needs you'), true)
  assert.equal(saysAloud({ sound: false }, 'Needs you'), false)
  assert.equal(saysAloud({ sound: true }, 'Done'), false)
})

test('the quiet hours are written the way the person would say them', () => {
  assert.equal(quietWords({ on: true, from: '22:00', to: '07:00' }), 'Quiet from 22:00 to 07:00')
  assert.equal(quietWords({ on: false, from: '22:00', to: '07:00' }), '')
})

test('a muted room keeps its state but is left out of the badge and the flash', () => {
  const rooms = [
    { id: 'a', busy: false, waiting: true, muted: true },
    { id: 'b', busy: false, waiting: true },
    { id: 'c', busy: false, waiting: false, muted: true, ended: { at: 5, failed: false } },
  ]
  assert.equal(roomState(rooms[0]), 'needs')
  assert.equal(roomState(rooms[2]), 'done')
  assert.equal(attention(rooms), 1)
  assert.deepEqual(startedNeeding([], rooms), ['b'])
})

test('a muted room sends nothing to the phone, and quiet hours do not stop the phone', async () => {
  const { reachesPhone } = await import('../shared/hush')
  assert.equal(reachesPhone({ muted: true }), false)
  assert.equal(reachesPhone({}), true)
  assert.equal(reachesPhone(undefined), true)
})
