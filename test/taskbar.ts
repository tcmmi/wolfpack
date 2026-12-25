import assert from 'node:assert/strict'
import { test } from 'node:test'
import { badge, badgeText, bgra, BADGE } from '../shared/badge'
import { startedNeeding } from '../shared/roomstate'

// The picture read back as text, one character per pixel: the digits are looked at, not assumed.
const dark = (px: Uint8Array, x: number, y: number, size: number) => px[(y * size + x) * 4] < 100
function ascii(n: number) {
  const { size, rgba } = badge(n)
  return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => (dark(rgba, x, y, size) ? '#' : '.')).join('')).join('\n')
}

test('the number is drawn as the digit it is, in the middle of the disc', () => {
  const rows = ascii(1).split('\n').filter((l) => l.includes('#'))
  const scale = rows.length / 5
  assert.ok(Number.isInteger(scale) && scale >= 2)
  // A one has a stem in the middle column over its whole height and a foot of three columns at the base.
  const cols = (r: string) => [...r].map((c, x) => (c === '#' ? x : -1)).filter((x) => x >= 0)
  const foot = cols(rows.at(-1)!)
  assert.equal(foot.length, 3 * scale)
  const stem = cols(rows[2])
  assert.equal(stem.length, scale)
  assert.equal(stem[0], foot[scale], 'the stem stands on the middle of the foot')
  assert.ok(Math.abs(foot[0] + foot.at(-1)! + 1 - BADGE) <= 1, 'centred across the disc')
})

test('different numbers look different, and ten or more say 9+', () => {
  const seen = new Set(Array.from({ length: 10 }, (_, n) => ascii(n)))
  assert.equal(seen.size, 10)
  assert.equal(badgeText(0), '0')
  assert.equal(badgeText(9), '9')
  assert.equal(badgeText(10), '9+')
  assert.equal(ascii(10), ascii(250))
})

test('the disc is round and the corners stay clear', () => {
  const { size, rgba } = badge(3)
  assert.equal(rgba[3], 0)
  assert.equal(rgba[(size - 1) * 4 + 3], 0)
  assert.equal(rgba[((size >> 1) * size + 1) * 4 + 3], 255)
  assert.equal(rgba.length, size * size * 4)
})

test('Windows gets blue, green, red, alpha', () => {
  const out = bgra(new Uint8Array([10, 20, 30, 40, 1, 2, 3, 4]))
  assert.deepEqual([...out], [30, 20, 10, 40, 3, 2, 1, 4])
})

test('the taskbar flashes for a room that starts to need you, not for one that already did', () => {
  const room = (id: string, waiting: boolean) => ({ id, busy: false, waiting })
  assert.deepEqual(startedNeeding([], [room('a', true), room('b', false)]), ['a'])
  assert.deepEqual(startedNeeding(['a'], [room('a', true), room('b', true)]), ['b'])
  assert.deepEqual(startedNeeding(['a'], [room('a', false)]), [])
})
