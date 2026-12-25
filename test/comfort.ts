import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factor, NORMAL, SIZES, sizeOf, step } from '../shared/textsize'

test('a text size that is not on the list counts as normal', () => {
  for (const v of [undefined, null, 'big', 0, 99, 1000, NaN]) assert.equal(sizeOf(v), NORMAL)
  for (const v of SIZES) assert.equal(sizeOf(v), v)
})

test('steps go up and down the list, stop at its ends and reset to normal', () => {
  assert.equal(step(undefined, 1), 110)
  assert.equal(step(100, -1), 90)
  assert.equal(step(175, 0), 100)
  assert.equal(step(SIZES[SIZES.length - 1], 1), SIZES[SIZES.length - 1])
  assert.equal(step(SIZES[0], -1), SIZES[0])
  let n: number = NORMAL
  for (let i = 0; i < 30; i++) n = step(n, 1)
  assert.equal(n, 200)
})

test('the zoom factor is the percent over one hundred', () => {
  assert.equal(factor(125), 1.25)
  assert.equal(factor('x'), 1)
})
