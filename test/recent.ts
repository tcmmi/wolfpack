import assert from 'node:assert/strict'
import { test } from 'node:test'
import { order, scope, step, touch } from '../shared/recent'

test('the room just visited leads and appears once', () => {
  assert.deepEqual(touch(['a', 'b', 'c'], 'c'), ['c', 'a', 'b'])
  assert.deepEqual(touch([], 'a'), ['a'])
})

test('the list drops rooms that are gone and puts the current room first', () => {
  assert.deepEqual(order(['a', 'b', 'gone', 'c'], (id) => id !== 'gone', 'c'), ['c', 'a', 'b'])
  assert.deepEqual(order(['a', 'b'], () => true), ['a', 'b'])
  assert.deepEqual(order(['a'], (id) => id !== 'x', 'x'), ['a'])
})

test('Tab and Shift Tab wrap round the list', () => {
  assert.equal(step(0, 3, 1), 1)
  assert.equal(step(2, 3, 1), 0)
  assert.equal(step(0, 3, -1), 2)
  assert.equal(step(0, 0, 1), 0)
})

test('a typed prefix narrows the palette', () => {
  assert.deepEqual(scope('> new'), { scope: 'actions', text: ' new' })
  assert.deepEqual(scope('#spring'), { scope: 'rooms', text: 'spring' })
  assert.deepEqual(scope('plain'), { scope: 'all', text: 'plain' })
})
