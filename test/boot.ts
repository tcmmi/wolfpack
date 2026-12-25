import assert from 'node:assert/strict'
import { test } from 'node:test'

// The window asks the main process for its agents, rooms and the rest as it starts, and listens
// for updates at the same time. An update that comes while it still waits (the agents' scan ending
// during the start, say) is newer than the first answers, and they must not undo it.
test('boot: an update that comes while the app starts is not undone by the first answer', async () => {
  const handlers = new Map<string, (v: unknown) => void>()
  const later = <T>(v: T, ms: number) => new Promise<T>((r) => setTimeout(() => r(v), ms))
  const bridge = {
    call: async (c: string) => {
      // The scan is not done when the window first asks.
      if (c === 'agents') return later([], 5)
      if (c === 'rooms') return later([], 5)
      // It ends while the window still waits for its drafts.
      if (c === 'drafts') {
        setTimeout(() => {
          handlers.get('agents')?.([{ id: 'claude' }, { id: 'codex' }])
          handlers.get('rooms')?.([{ id: 'r1', name: 'Spring exhibition' }])
        }, 10)
        return later(null, 30)
      }
      if (c === 'env') return { home: '', platform: 'win32', version: '1', cwd: '', data: '' }
      return later(null, 1)
    },
    on: (c: string, fn: (v: unknown) => void) => { handlers.set(c, fn); return () => {} },
  }
  ;(globalThis as { window?: unknown }).window = { lb: bridge, addEventListener() {}, removeEventListener() {} }
  const { boot, now } = await import('../src/lib/desk')
  await boot()
  assert.deepEqual(now().agents.map((a) => a.id), ['claude', 'codex'], 'the agents the scan found')
  assert.deepEqual(now().rooms.map((r) => r.id), ['r1'], 'and the rooms')
  assert.equal(now().loaded, true)
})
