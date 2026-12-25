import assert from 'node:assert/strict'
import { test } from 'node:test'
import { placeTip } from '../src/lib/tips'

const view = { w: 1440, h: 900 }
const tip = { w: 160, h: 28 }

test('tips: a hint stands under what it is for, centred on it', () => {
  const p = placeTip({ x: 600, y: 10, w: 32, h: 32 }, tip, view)
  assert.deepEqual(p, { x: 536, y: 50, side: 'below' })
})

test('tips: with no room below, it stands above', () => {
  const p = placeTip({ x: 600, y: 850, w: 40, h: 32 }, tip, view)
  assert.deepEqual(p, { x: 540, y: 814, side: 'above' })
})

test('tips: it stays inside the window at both sides', () => {
  assert.equal(placeTip({ x: 0, y: 100, w: 20, h: 20 }, tip, view).x, 8)
  assert.equal(placeTip({ x: 1430, y: 100, w: 10, h: 20 }, tip, view).x, 1440 - 8 - 160)
})

test('tips: where neither side has room, it is kept inside the window', () => {
  const p = placeTip({ x: 100, y: 0, w: 40, h: 300 }, { w: 200, h: 290 }, { w: 800, h: 300 })
  assert.ok(p.y >= 8 && p.y + 290 <= 300 - 8 || p.y === 8, JSON.stringify(p))
})
