import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Awake } from '../electron/awake'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
function make(enabled = () => true, grace = 40) {
  const log: string[] = []
  let n = 0
  const awake = new Awake({ start: () => { log.push('start'); return ++n }, stop: (id) => log.push('stop ' + id), enabled, grace })
  return { awake, log }
}

test('agents at work keep the computer awake, until the grace time after the last turn', async () => {
  const { awake, log } = make()
  awake.work(true)
  assert.equal(awake.on, true)
  awake.work(false)
  assert.equal(awake.on, true, 'not yet: another turn may follow at once')
  await wait(100)
  assert.equal(awake.on, false)
  assert.deepEqual(log, ['start', 'stop 1'])
})

test('a new turn inside the grace time keeps it on, without starting a second blocker', async () => {
  const { awake, log } = make()
  awake.work(true)
  awake.work(false)
  await wait(15)
  awake.work(true)
  await wait(80)
  assert.equal(awake.on, true)
  assert.deepEqual(log, ['start'])
  awake.stop()
  assert.deepEqual(log, ['start', 'stop 1'])
})

test('the switch in Settings turns the agents part off and on', () => {
  let enabled = true
  const { awake, log } = make(() => enabled)
  awake.work(true)
  enabled = false
  awake.refresh()
  assert.equal(awake.on, false)
  enabled = true
  awake.refresh()
  assert.equal(awake.on, true)
  assert.deepEqual(log, ['start', 'stop 1', 'start'])
  awake.stop()
})

test('the phone page holds it regardless of the switch, and one reason letting go does not free the other', async () => {
  const { awake } = make(() => false)
  awake.hold('phone', true)
  awake.work(true)
  assert.equal(awake.on, true)
  awake.hold('phone', false)
  assert.equal(awake.on, false, 'the switch is off, so the agents alone hold nothing')
  awake.stop()
})

test('nothing happening holds nothing', () => {
  const { awake, log } = make()
  awake.work(false)
  awake.refresh()
  assert.equal(awake.on, false)
  assert.deepEqual(log, [])
})
