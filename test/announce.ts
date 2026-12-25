import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Event, Live } from '../shared/types'
import { listen, type Heard } from '../src/lib/announce'

const name = (id: string) => ({ claude: 'Claude', codex: 'Codex', grok: 'Grok' })[id] ?? id
const fresh = (): Heard => ({ events: new Set(), runs: new Set() })
const live = (runs: Live['runs'] = []): Live => ({ turns: [], runs, doing: '', active: null, waiting: false, queued: [] })
const say = (id: string, who: string, at: number, error?: string): Event => ({ id, at, kind: 'say', who, text: 'x', acts: [], error })
const run = (id: string, who: string, rest: object = {}) => ({ id, who, command: 'npm test', cwd: '.', state: 'asking' as const, out: '', started: 1, ...rest })

test('a turn that ended is said once, and history is not read out', () => {
  const heard = fresh()
  const old = say('a', 'claude', 5)
  assert.deepEqual(listen(heard, [old], null, name, 10).polite, [])
  const events = [old, say('b', 'codex', 20), say('c', 'claude', 21, 'boom')]
  assert.deepEqual(listen(heard, events, null, name, 10).polite, ['Codex finished', 'Claude stopped with an error'])
  assert.deepEqual(listen(heard, events, null, name, 10).polite, [])
})

test('a hand-over is said with who took over', () => {
  const wall: Event = { id: 'w', at: 30, kind: 'wall', from: 'claude', to: 'grok', reason: 'limit' }
  assert.deepEqual(listen(fresh(), [wall], null, name, 10).polite, ['Grok took over'])
})

test('a command that waits for a yes is urgent, once, and names its target', () => {
  const heard = fresh()
  const l = live([run('r1', 'codex')])
  const first = listen(heard, [], l, name, 0)
  assert.deepEqual(first.urgent, [{ text: 'Codex asks to run a command and waits for you', target: 'r1' }])
  assert.deepEqual(listen(heard, [], l, name, 0).urgent, [])
  assert.equal(listen(fresh(), [], live([run('r2', 'codex', { edit: true })]), name, 0).urgent[0].text, 'Codex asks to change a file and waits for you')
  assert.deepEqual(listen(fresh(), [], live([run('r3', 'codex', { state: 'running' })]), name, 0).urgent, [])
})

test('a question from an agent is urgent and streaming text is never said', () => {
  const ask: Event = { id: 'q', at: 40, kind: 'decide', text: 'Which database?', options: [], question: { who: 'claude', details: [] } }
  const out = listen(fresh(), [ask], live(), name, 10)
  assert.deepEqual(out.urgent, [{ text: 'Claude asks: Which database? It waits for you', target: 'q' }])
  assert.deepEqual(out.polite, [])
})
