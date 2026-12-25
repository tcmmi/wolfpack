import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { perFrame } from '../src/lib/frame'

// The screen's frames, by hand: nothing is drawn until the test says a frame has come.
let frames = new Map<number, FrameRequestCallback>()
let id = 0
const frame = () => { const due = [...frames.values()]; frames = new Map(); for (const f of due) f(0) }
beforeEach(() => {
  frames = new Map()
  globalThis.requestAnimationFrame = (f) => { frames.set(++id, f); return id }
  globalThis.cancelAnimationFrame = (n) => { frames.delete(n) }
})

test('what is written while a frame is drawn reaches the room once, the newest of it', () => {
  const got: number[] = []
  const live = perFrame((n: number) => got.push(n))
  live.push(1)
  live.push(2)
  live.push(3)
  assert.deepEqual(got, [], 'nothing before the frame')
  frame()
  assert.deepEqual(got, [3])
  frame()
  assert.deepEqual(got, [3], 'a frame with nothing new does nothing')
  live.push(4)
  frame()
  assert.deepEqual(got, [3, 4])
})

test('a room that is left takes nothing that was still waiting for a frame', () => {
  const got: string[] = []
  const live = perFrame((s: string) => got.push(s))
  live.push('old room')
  live.cancel()
  frame()
  assert.deepEqual(got, [])
  assert.equal(frames.size, 0)
})
