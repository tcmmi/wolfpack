import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Farewell } from '../electron/farewell'

const make = (after = 30) => {
  const log: string[] = []
  const f = new Farewell({ hide: (id) => log.push('hide ' + id), show: (id) => log.push('show ' + id), log: (e) => log.push('error ' + e.message), after })
  return { f, log }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('a deleted room is hidden at once and removed only after the time', async () => {
  const { f, log } = make()
  f.later('a', () => { log.push('remove a') })
  assert.deepEqual(log, ['hide a'])
  await wait(80)
  assert.deepEqual(log, ['hide a', 'remove a'])
  assert.equal(f.size, 0)
})

test('undo brings the room back and nothing is removed', async () => {
  const { f, log } = make()
  f.later('a', () => { log.push('remove a') })
  assert.equal(f.undo('a'), true)
  await wait(80)
  assert.deepEqual(log, ['hide a', 'show a'])
  assert.equal(f.undo('a'), false)
})

test('undo is too late once the room is gone', async () => {
  const { f } = make()
  f.later('a', () => {})
  await wait(80)
  assert.equal(f.undo('a'), false)
})

test('closing the app removes what is still waiting, and waits for a slow removal', async () => {
  const { f, log } = make(10_000)
  f.later('a', async () => { await wait(20); log.push('remove a') })
  f.later('b', () => { log.push('remove b') })
  await f.finishAll()
  assert.deepEqual(log.sort(), ['hide a', 'hide b', 'remove a', 'remove b'])
  assert.equal(f.size, 0)
})

test('a removal that fails shows the room again and says so', async () => {
  const { f, log } = make()
  f.later('a', () => { throw new Error('locked') })
  await wait(80)
  assert.deepEqual(log, ['hide a', 'show a', 'error locked'])
})

test('deleting twice before the time is one deletion', async () => {
  const { f, log } = make()
  f.later('a', () => { log.push('remove 1') })
  f.later('a', () => { log.push('remove 2') })
  await wait(80)
  assert.deepEqual(log, ['hide a', 'remove 1'])
})
