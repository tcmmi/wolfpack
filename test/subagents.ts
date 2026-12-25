import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { claudeLike, codex, opencode, type Update } from '../electron/agents/parse'
import { subagents } from '../electron/agents/subs'
import { resetPath } from '../electron/system'
import { didOf, halted, stepOf, STOPPED, sumOf } from '../shared/steps'
import type { Act, Event, Live, LiveTurn, SubChat } from '../shared/types'
import { subsOf } from '../src/lib/beside'
import { fits, folded, spans, split, tiles } from '../src/lib/tiles'
import { fakeBins } from './lab/environment.mjs'

type Sub = Extract<Act, { t: 'agent' }>
type Claude = ReturnType<typeof claudeLike>

// What Claude Code prints, as short as it gets.
const said = (content: unknown[], up?: string, more = {}) => ({ type: 'assistant', parent_tool_use_id: up ?? null, message: { content, ...more } })
const words = (text: string) => ({ type: 'text', text })
const use = (id: string, name: string, input: Record<string, unknown> = {}) => ({ type: 'tool_use', id, name, input })
const got = (id: string, content: unknown, up?: string, more = {}, failed = false) => ({ type: 'user', parent_tool_use_id: up ?? null, message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(failed ? { is_error: true } : {}) }] }, ...more })
const task = (subtype: string, more: Record<string, unknown>) => ({ type: 'system', subtype: 'task_' + subtype, ...more })
const ended = { type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn' } } }

const NOTICE = 'Async agent launched successfully. (This tool result is internal metadata — never quote or paste any part of it, including the agentId below, into a user-facing reply.)\nagentId: a1f (internal ID)'
const launched = (id: string, agentId: string) => got(id, [words(NOTICE)], undefined, { tool_use_result: { isAsync: true, status: 'async_launched', agentId, description: 'Read the docs', resolvedModel: 'claude-haiku-5-5', prompt: 'Read them', outputFile: '/tmp/a1f.output' } })

const feed = (p: { line(o: unknown): Update | null }, lines: unknown[]) => lines.map((l) => p.line(l))
const rows = (p: { turn: { acts: Act[] } }) => p.turn.acts.filter((a): a is Sub => a.t === 'agent')
const chatOf = (ups: (Update | null)[], id: string) => ups.flatMap((u) => u?.chats ?? []).filter((c) => c.id === id).at(-1)!
const start = (p: Claude, id = 't1', input: Record<string, unknown> = {}) => p.line(said([use(id, 'Agent', { description: 'Read the docs', prompt: 'Read them and say what changed.', subagent_type: 'web-fetch', ...input })]))

// ---- one that works in the background

test('subagents: one sent off to the background works until it says it is done', () => {
  const p = claudeLike()
  start(p)
  p.line(task('started', { task_id: 'a1f', tool_use_id: 't1', subagent_type: 'web-fetch', is_backgrounded: true, prompt: 'Read them and say what changed.' }))
  p.line(launched('t1', 'a1f'))
  assert.deepEqual([rows(p)[0].state, rows(p)[0].note, rows(p)[0].back, rows(p)[0].model], ['running', undefined, true, 'claude-haiku-5-5'], 'being sent off is not being done')
  const ups = feed(p, [
    said([use('w1', 'WebFetch', { url: 'https://example.com/docs' })], 't1'),
    got('w1', 'The page', 't1'),
    said([words('Two things changed.')], 't1'),
    task('notification', { task_id: 'a1f', tool_use_id: 't1', status: 'completed', summary: 'Agent "Read the docs" completed', output_file: '/tmp/a1f.output', usage: { total_tokens: 31_200, tool_uses: 1, duration_ms: 58_000 } }),
  ])
  const [row] = rows(p)
  assert.deepEqual([row.state, row.note, row.ms, row.tools, row.tokens], ['done', 'Two things changed.', 58_000, 1, 31_200])
  assert.equal(ups.at(-1)?.agents?.[0].state, 'done', 'the room hears of it when it happens')
  assert.equal(p.turn.text, '', 'and none of it is in the answer')
})

// A helper still at work when the agent's own run ended, a new message from the person say, is
// reported by Claude Code as stopped: that is no failure of its work, and the row says it stopped.
test('subagents: one that Claude Code reports as stopped reads as stopped, not failed', () => {
  const p = claudeLike()
  start(p)
  p.line(task('started', { task_id: 'b2', tool_use_id: 't2', subagent_type: 'general-purpose', is_backgrounded: true, prompt: 'Build: every control in the app look' }))
  p.line(launched('t2', 'b2'))
  feed(p, [task('notification', { task_id: 'b2', tool_use_id: 't2', status: 'stopped', summary: 'Build: every control in the app look', usage: { total_tokens: 9_000, tool_uses: 33, duration_ms: 600_000 } })])
  const row = rows(p).find((r) => r.id === 't2')!
  assert.equal(row.state, 'failed')
  assert.equal(row.note, STOPPED, 'the task is not its reason')
  assert.ok(halted(row), 'shown as stopped')
  // One that really failed keeps its error.
  const q = claudeLike()
  start(q)
  q.line(task('started', { task_id: 'c3', tool_use_id: 't3', subagent_type: 'general-purpose', is_backgrounded: true, prompt: 'Check' }))
  q.line(launched('t3', 'c3'))
  feed(q, [task('notification', { task_id: 'c3', tool_use_id: 't3', status: 'failed', error: 'The model is overloaded', summary: 'Check', usage: { total_tokens: 10, tool_uses: 1, duration_ms: 1_000 } })])
  const failed = rows(q).find((r) => r.id === 't3')!
  assert.deepEqual([failed.state, failed.note, halted(failed)], ['failed', 'The model is overloaded', false])
})

test('subagents: a launch an older version only puts in words is still no report', () => {
  const p = claudeLike()
  start(p)
  p.line(got('t1', NOTICE))
  assert.deepEqual([rows(p)[0].state, rows(p)[0].note], ['running', undefined])
  // That version hands the report to the agent as a message.
  p.line({ type: 'user', message: { content: '<task-notification>\n<task-id>a1f</task-id>\n<tool-use-id>t1</tool-use-id>\n<status>completed</status>\n<summary>Agent "Read the docs" completed</summary>\n<result>Nothing changed.</result>\n</task-notification>' } })
  assert.deepEqual([rows(p)[0].state, rows(p)[0].note], ['done', 'Nothing changed.'])
})

test('subagents: a command in the background is none of them, one that failed says why', () => {
  const p = claudeLike()
  start(p)
  p.line(launched('t1', 'a1f'))
  assert.equal(p.line(task('started', { task_id: 'b77', tool_use_id: 'c1', task_type: 'local_bash', description: 'npm run dev' })), null)
  assert.equal(p.line(task('notification', { task_id: 'b77', tool_use_id: 'c1', status: 'completed', summary: 'Background command completed' })), null)
  assert.deepEqual([rows(p).length, rows(p)[0].state], [1, 'running'])
  p.line(task('updated', { task_id: 'a1f', patch: { status: 'failed', error: 'The model is overloaded' } }))
  assert.deepEqual([rows(p)[0].state, rows(p)[0].note], ['failed', 'The model is overloaded'])
})

test('subagents: while the agent only waits for them, the room says so and counts down', () => {
  const p = claudeLike()
  start(p, 't1')
  start(p, 't2')
  assert.equal(p.line(launched('t1', 'a1f'))?.working, '~Waiting for 2 subagents', 'the second call is still out')
  assert.equal(p.line(launched('t2', 'b2e'))?.working, undefined, 'now it can go on by itself')
  assert.equal(p.line(ended)?.working, '~Waiting for 2 subagents')
  assert.equal(p.line(task('notification', { task_id: 'a1f', status: 'completed', summary: '' }))?.working, '~Waiting for a subagent')
  assert.equal(p.line(task('notification', { task_id: 'b2e', status: 'completed', summary: '' }))?.working, '~Thinking')
  assert.equal(p.line(ended)?.working, undefined, 'the end of the answer itself is not a wait')
})

// ---- what it was asked, said and did

test('subagents: the chat holds what it was asked, said and did, in order', () => {
  const p = claudeLike()
  const ups = [start(p), ...feed(p, [
    // Its first message can be the question again.
    { type: 'user', parent_tool_use_id: 't1', message: { content: [words('Read them and say what changed.')] } },
    said([{ type: 'thinking', thinking: 'Where to start' }], 't1', { model: 'claude-haiku-5-5' }),
  ])]
  assert.equal(chatOf(ups, 't1').now, '~Thinking')
  assert.equal(rows(p)[0].model, 'claude-haiku-5-5', 'the model that answers is the one named')
  ups.push(...feed(p, [
    said([words('First the changelog.')], 't1'),
    said([use('r1', 'Read', { file_path: 'CHANGELOG.md' })], 't1'),
    said([use('g1', 'Grep', { pattern: 'breaking' })], 't1'),
  ]))
  assert.equal(chatOf(ups, 't1').now, 'Grep breaking')
  ups.push(...feed(p, [
    got('r1', 'text', 't1'), got('g1', 'none', 't1', {}, true),
    said([words('Nothing breaks.\n\nThree new options.')], 't1'),
    got('t1', [words('Nothing breaks.\n\nThree new options.'), words('agentId: a1f (use SendMessage)\n<usage>subagent_tokens: 900</usage>')], undefined, { tool_use_result: { status: 'completed', agentId: 'a1f', content: [words('Nothing breaks.\n\nThree new options.')], totalToolUseCount: 2, totalTokens: 900, totalDurationMs: 4_000 } }),
  ]))
  const chat = chatOf(ups, 't1')
  assert.deepEqual(chat.asks, [{ text: 'Read them and say what changed.', mark: 0, acts: 0 }])
  assert.equal(chat.text, 'First the changelog.\n\nNothing breaks.\n\nThree new options.', 'its report is its last words, once')
  assert.deepEqual(chat.acts.map((a) => a.t === 'tool' && [a.name, a.detail, a.ok, a.mark]), [['Read', 'CHANGELOG.md', true, 20], ['Grep', 'breaking', false, 20]])
  assert.equal(chat.now, undefined, 'nothing goes on in a chat that is over')
  const [row] = rows(p)
  assert.deepEqual([row.state, row.tools, row.tokens, row.ms, row.note], ['done', 2, 900, 4_000, 'Nothing breaks. Three new options.'])
})

test('subagents: without its words, the report stands for them', () => {
  const p = claudeLike()
  start(p)
  const ups = feed(p, [
    said([use('r1', 'Read', { file_path: 'a.md' })], 't1'), got('r1', 'text', 't1'),
    got('t1', [words('It is **all** there.'), words('agentId: a1f (use SendMessage with to: a1f)\n<usage>total_tokens: 900\ntool_uses: 1</usage>')]),
  ])
  const chat = chatOf(ups, 't1')
  assert.deepEqual([chat.text, chat.acts.length, chat.acts[0].mark], ['It is **all** there.', 1, 0], 'what is meant for the agent alone is left out')
  assert.equal(rows(p)[0].note, 'It is all there.')
})

test('subagents: words that come as they are written are not said twice', () => {
  const p = claudeLike()
  start(p)
  const live = (event: unknown) => ({ type: 'stream_event', parent_tool_use_id: 't1', event })
  const ups = feed(p, [
    live({ type: 'content_block_start', content_block: { type: 'text' } }),
    live({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Half ' } }),
    live({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'a line.' } }),
    said([words('Half a line.')], 't1'),
    said([words('Another.')], 't1'),
  ])
  assert.equal(chatOf(ups, 't1').text, 'Half a line.\n\nAnother.')
  assert.equal(p.turn.text, '')
})

test('subagents: a message to one that works is one more thing it was asked', () => {
  const p = claudeLike()
  start(p)
  p.line(launched('t1', 'a1f'))
  const ups = feed(p, [
    said([words('Reading.')], 't1'),
    said([use('m1', 'SendMessage', { to: 'a1f', message: 'Look at the prices as well.' })]),
    got('m1', 'Message sent'),
    { type: 'user', parent_tool_use_id: 't1', message: { content: [words('The coordinator sent a message while you were working:\nLook at the prices as well.\n\nAddress this before completing your current task.')] } },
    said([words('Prices are unchanged.')], 't1'),
    task('notification', { task_id: 'a1f', status: 'completed', summary: 'done' }),
  ])
  const chat = chatOf(ups, 't1')
  assert.deepEqual(chat.asks.map((a) => [a.text, a.mark]), [['Read them and say what changed.', 0], ['Look at the prices as well.', 8]])
  const step = p.turn.acts.find((a) => a.t === 'tool')
  assert.ok(step?.t === 'tool' && step.name === 'SendMessage' && step.detail === 'Read the docs', 'the step says whom it wrote to')
  // Written to once it is done, it gets up again.
  const wrote = p.line(said([use('m2', 'SendMessage', { to: 'a1f', message: 'And the dates?' })]))
  const again = p.line(task('started', { task_id: 'a1f', tool_use_id: 'm2', subagent_type: 'web-fetch', prompt: 'And the dates?', is_backgrounded: true }))
  assert.equal(again?.agents?.[0].state, 'running')
  assert.equal(chatOf([wrote, again], 't1').asks.length, 3, 'asked once, however often it is told')
  assert.equal(chatOf([p.line(said([words('In May.')], 'm2'))], 't1').text, 'Reading.\n\nPrices are unchanged.\n\nIn May.', 'what it says to the later call is in the same chat')
  assert.equal(rows(p).length, 1)
})

test('subagents: one that starts another keeps it apart', () => {
  const p = claudeLike()
  start(p)
  const ups = feed(p, [
    said([use('n1', 'Agent', { description: 'Count the pages', prompt: 'How many?', subagent_type: 'Explore' })], 't1'),
    said([use('x1', 'Glob', { pattern: '*.md' })], 'n1'), got('x1', '12', 'n1'),
    said([words('Twelve.')], 'n1'),
    got('n1', 'Twelve.', 't1'),
    said([words('Twelve pages.')], 't1'),
  ])
  assert.deepEqual(rows(p).map((r) => [r.id, r.up, r.state, r.tools]), [['t1', undefined, 'running', 1], ['n1', 't1', 'done', 1]])
  assert.equal(chatOf(ups, 'n1').text, 'Twelve.')
  const chat = chatOf(ups, 't1')
  assert.equal(chat.text, 'Twelve pages.')
  assert.deepEqual(chat.acts.map((a) => a.t === 'agent' && [a.id, a.state]), [['n1', 'done']], 'the chat says it had help, and how that ended')
})

test('subagents: a very long chat keeps its end and what it was asked', () => {
  const s = subagents([])
  s.start('t1', { task: 'Read everything', ask: 'Read everything.', mark: 0 })
  for (let i = 0; i < 700; i++) {
    s.say('t1', `Part ${i}. ${'word '.repeat(20)}`.trim())
    s.did('t1', [{ t: 'tool', name: 'Read', detail: `${i}.md`, ok: true }], s.at('t1'))
  }
  const chat = s.take().chats![0]
  assert.ok(chat.text.length <= 50_000 && chat.acts.length <= 500, `${chat.text.length} characters, ${chat.acts.length} steps`)
  assert.ok(chat.text.endsWith('word') && chat.text.startsWith('Part '), 'words are cut where a paragraph ends')
  assert.equal(chat.cut! + chat.acts.length, 700, 'and the steps that went are counted')
  assert.equal(chat.asks[0].text, 'Read everything.')
  const last = chat.acts.at(-1)!
  assert.deepEqual([last.t === 'tool' && last.detail, last.mark], ['699.md', chat.text.length])
  for (const a of chat.acts) assert.ok(a.t === 'tool' && chat.text.slice(0, a.mark).trimEnd().split('\n\n').at(-1)!.startsWith(`Part ${parseInt(a.detail)}.`), 'every step is still behind the words it came after')
})

// ---- the other tools that have them

test('subagents: Codex: the ones it spawns, what they are told and what they report', () => {
  const p = codex('gpt-5.5')
  const item = (type: string, it: Record<string, unknown>) => p.line({ type: 'item.' + type, item: { type: 'collab_tool_call', sender_thread_id: 'main', receiver_thread_ids: ['th-1'], agents_states: {}, status: 'completed', ...it } })
  p.line({ type: 'item.completed', item: { id: 'i0', type: 'agent_message', text: 'I split it.' } })
  item('started', { id: 'i1', tool: 'spawn_agent', receiver_thread_ids: [], prompt: 'Check the links\nEvery one of them.', status: 'in_progress' })
  item('completed', { id: 'i1', tool: 'spawn_agent', prompt: 'Check the links\nEvery one of them.', agents_states: { 'th-1': { status: 'running' } } })
  assert.deepEqual(rows(p).map((r) => [r.id, r.task, r.state, r.back, r.mark]), [['th-1', 'Check the links', 'running', true, 11]])
  assert.equal(item('started', { id: 'i2', tool: 'wait', status: 'in_progress' })?.working, '~Waiting for a subagent')
  item('completed', { id: 'i3', tool: 'send_input', prompt: 'The images too.' })
  const end = item('completed', { id: 'i2', tool: 'wait', agents_states: { 'th-1': { status: 'completed', message: 'Two links are dead.' } } })
  assert.deepEqual([rows(p)[0].state, rows(p)[0].note], ['done', 'Two links are dead.'])
  const chat = chatOf([end], 'th-1')
  assert.deepEqual([chat.asks.map((a) => a.text), chat.text], [['Check the links\nEvery one of them.', 'The images too.'], 'Two links are dead.'])
  item('completed', { id: 'i4', tool: 'close_agent', agents_states: { 'th-1': { status: 'shutdown' } } })
  assert.equal(rows(p)[0].state, 'done', 'sent home after its work is not a failure')
})

test('subagents: OpenCode: one that worked for it, with its report', () => {
  const p = opencode()
  const u = p.raw(JSON.stringify({ type: 'tool_use', sessionID: 'ses_1', part: { id: 'prt_9', callID: 'c9', tool: 'task', state: { status: 'completed', input: { description: 'Check the links', prompt: 'Every one of them.', subagent_type: 'explore' }, output: 'task_id: ses_2 (for resuming to continue this task if needed)\n\n<task_result>\nTwo links are dead.\n</task_result>', time: { start: 1000, end: 5000 } } } }))
  const [row] = rows(p)
  assert.deepEqual([row.id, row.task, row.kind, row.state, row.ms, row.note], ['c9', 'Check the links', 'explore', 'done', 4000, 'Two links are dead.'])
  assert.deepEqual([chatOf([u], 'c9').asks[0].text, chatOf([u], 'c9').text], ['Every one of them.', 'Two links are dead.'])
})

// ---- in a room

async function room(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-subs-'))
  const before = process.env.WOLFPACK_PATH
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), ['claude'])
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const plain = { seal: (x: string) => x, open: (x: string) => x }
  const store = new Store(join(root, 'data'), plain)
  const sent: { channel: string; payload: any }[] = []
  const engine = new Engine(store, { emit: (channel, payload) => sent.push({ channel, payload: structuredClone(payload) }), notify: () => {}, packs: () => [] })
  t.after(() => {
    engine.stopAll()
    delete process.env.FAKE_WORK
    if (before) process.env.WOLFPACK_PATH = before
    else delete process.env.WOLFPACK_PATH
    resetPath()
  })
  await engine.refresh()
  const { id } = engine.create({ crew: ['claude'], workspace: root })
  const heard = () => sent.filter((s) => s.channel === 'room:sub').flatMap((s) => s.payload.chats as SubChat[])
  const until = async (what: string, ok: () => unknown) => {
    const start = Date.now()
    while (!ok()) { assert.ok(Date.now() - start < 10_000, what); await new Promise((r) => setTimeout(r, 5)) }
  }
  const answer = () => store.events(id).filter((e): e is Extract<Event, { kind: 'say' }> => e.kind === 'say').at(-1)!
  return { store, engine, id, root, heard, until, answer, again: () => new Store(join(root, 'data'), plain) }
}

test('subagents: their chats can be followed while they work and read when the app is opened again', async (t) => {
  const { store, engine, id, root, heard, until, answer, again } = await room(t)
  process.env.FAKE_WORK = '20'
  engine.send(id, 'SendOff 3: get the invitation ready', 'workspace')
  await until('nobody was at work', () => engine.live(id).turns[0]?.acts.filter((a) => a.t === 'agent' && a.state === 'running' && a.tools > 0).length === 3)
  assert.match(engine.live(id).doing, /waiting for 3 subagents/, 'the room says what it waits for')
  assert.ok(engine.sub(id, 'toolu_1')!.asks[0].text.startsWith('Find two print shops'), 'one can be opened while it works')
  await engine.idle(id)
  assert.deepEqual([...new Set(heard().map((c) => c.id))].sort(), ['toolu_0', 'toolu_1', 'toolu_2'], 'the room was told of each')
  const say = answer()
  const rows = say.acts.filter((a) => a.t === 'agent')
  assert.deepEqual(rows.map((a) => a.t === 'agent' && [a.state, a.tools]), [['done', 5], ['done', 3], ['done', 3]])
  assert.equal(rows[0].t === 'agent' && rows[0].note?.startsWith('Five of the six are complete.'), true)
  assert.ok(!JSON.stringify(store.events(id)).includes('one by one'), 'what they said stays out of the log')
  const chat = again().sub(id, 'toolu_0')!
  assert.deepEqual([chat.acts.length, chat.now, chat.text.startsWith('The original names the date')], [5, undefined, true])
  assert.equal(again().sub(id, 'toolu_9'), null)
  // A copy of the room has them too, and they go with the room.
  const copy = engine.fork(id, say.id)!
  assert.equal(store.sub(copy.id, 'toolu_2')?.text, engine.sub(id, 'toolu_2')?.text)
  const file = join(root, 'data', 'subs', `${id}.jsonl`)
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 3)
  store.remove(id)
  assert.ok(!existsSync(file) && store.sub(copy.id, 'toolu_2'))
})

test('subagents: stopped with the room, each keeps what it had', async (t) => {
  const { store, engine, id, until, answer } = await room(t)
  engine.send(id, 'SendOff 2 wait: get the invitation ready', 'workspace')
  await until('they never got to work', () => engine.sub(id, 'toolu_0')?.now && engine.sub(id, 'toolu_1')?.now)
  engine.stop(id)
  // Quitting the app does the same, and nothing runs after that: it is on disk by now.
  const chat = store.sub(id, 'toolu_0')!
  assert.deepEqual([chat.now, chat.acts.length], [undefined, 1])
  await engine.idle(id)
  assert.deepEqual(answer().acts.map((a) => a.t === 'agent' && [a.state, a.note]), [['failed', 'Stopped before it finished'], ['failed', 'Stopped before it finished']])
})

// ---- in the window

test('subagents: a report reads as one line on its row', () => {
  const acts: Act[] = []
  const subs = subagents(acts)
  const note = (report: string) => { const id = `s${acts.length}`; subs.start(id, { task: 'Look', ask: 'Look.', mark: 0 }); subs.end(id, { report }); return (acts.at(-1) as Sub).note }
  assert.equal(note('## Findings\n\nTwo shops **fit**.\n\n| Shop | Price |\n| --- | ---: |\n| Harbour | €212 |\n\nThe first is closer.'), 'Findings Two shops fit. The first is closer.')
  assert.equal(note('Five are complete.\n\n- `fr.html` line 12\n- The date\n2. The address'), 'Five are complete. fr.html line 12 The date The address')
})

test('subagents: one that was stopped did not fail', () => {
  const sub = (state: string, note?: string) => ({ t: 'agent', id: 'a', task: 'Look around', state, tools: 1, started: 1, note }) as Act
  assert.deepEqual([sub('failed', STOPPED), sub('failed', 'No such file'), sub('done')].map((a) => [halted(a), didOf(a).tail, didOf(a).bad]), [[true, 'stopped', false], [false, 'failed', true], [false, undefined, false]])
  assert.deepEqual(sumOf([sub('failed', STOPPED), sub('failed', 'No such file')]), { text: 'Ran 2 subagents', failed: 1 })
})

test('subagents: a file is named by its last parts on every system, and nothing else is touched', () => {
  assert.deepEqual(stepOf('Read C:\\Users\\kim\\Documents\\site\\src\\page.html'), { verb: 'Reading', text: '…/site/src/page.html' })
  assert.deepEqual(stepOf('Read /Users/kim/site/src/page.html'), { verb: 'Reading', text: '…/site/src/page.html' })
  assert.equal(stepOf('Read src\\page.html').text, 'src\\page.html')
  assert.equal(stepOf('Grep \\bstep-free\\b').text, '\\bstep-free\\b')
  assert.deepEqual(stepOf('SendMessage Check the translations'), { verb: 'Writing to', text: 'Check the translations' })
})

test('subagents: all of a room, in the order they started, as they are now', () => {
  const sub = (id: string, state = 'done', up?: string) => ({ t: 'agent', id, task: id, state, tools: 0, started: 1, ...(up ? { up } : {}) }) as Act
  const events = [
    { id: 'e1', at: 1, kind: 'say', who: 'claude', text: '', turn: 't1', acts: [sub('a'), { t: 'cmd', command: 'ls', exit: 0 }, sub('b')] },
    { id: 'e2', at: 2, kind: 'hands', from: 'claude', to: 'codex', ask: '', answer: '', acts: [sub('c')] },
  ] as Event[]
  const live = { turns: [{ id: 't2', who: 'claude', acts: [sub('d', 'running'), sub('e', 'running', 'd')] } as unknown as LiveTurn] } as Live
  assert.deepEqual(subsOf(events, live).map((s) => [s.id, s.who, s.turn, s.state, s.up]), [['a', 'claude', 't1', 'done', undefined], ['b', 'claude', 't1', 'done', undefined], ['c', 'codex', 'e2', 'done', undefined], ['d', 'claude', 't2', 'running', undefined], ['e', 'claude', 't2', 'running', 'd']])
})

test('beside: the two sides share the room, and the line between them stays where it was put', () => {
  // One more chat is as wide as the room's own; with several, that one keeps a good width to read in.
  assert.deepEqual([1190, 1590, 2870].map((w) => split(w, 850, 1).chat), [595, 795, 1435])
  assert.deepEqual([1, 2, 3, 5, 12].map((n) => split(2870, 1300, n).chat), [1435, 957, 768, 768, 768])
  assert.equal(split(1190, 850, 5).chat, 595)
  // Moved: a share of the room, so it holds for other sizes, and neither side gets too narrow.
  assert.deepEqual([0.3, 0.9, 0.01].map((side) => split(2000, 850, 3, { side }).chat), [600, 1700, 360])
  // Too narrow for two: one over the other. Too low for that as well: on top.
  const top = split(600, 700, 2)
  assert.equal(top.way, 'top')
  assert.ok(top.chat >= 300 && 700 - top.chat >= 200, String(top.chat))
  assert.equal(split(600, 700, 2, { side: 0.3 }).chat, top.chat, 'each way has its own')
  assert.equal(split(600, 700, 2, { top: 0.9 }).chat, 500)
  assert.equal(split(600, 460, 1).way, 'cover')
  for (let w = 300; w < 4000; w += 37) for (let h = 200; h < 1600; h += 61) for (const n of [1, 3, 9]) {
    const s = split(w, h, n)
    if (s.way === 'cover') continue
    const all = s.way === 'side' ? w : h
    assert.ok(s.least <= s.chat && s.chat <= s.most && s.most < all, `${w} by ${h}, ${n}`)
  }
})

test('beside: as many side by side as can be read, and the last row is filled', () => {
  const at = (n: number, w: number, h: number) => { const t = tiles(n, w, h); return `${t.cols}x${t.rows}` }
  assert.deepEqual([1, 2, 3, 5].map((n) => at(n, 2100, 1300)), ['1x1', '2x1', '3x1', '5x1'])
  assert.equal(at(2, 595, 850), '1x2')
  assert.equal(at(5, 1750, 1200), '3x2', 'three and two, not four and one')
  assert.equal(at(4, 300, 900), '1x4')
  assert.equal(at(0, 900, 900), '1x1')
  assert.deepEqual(spans(5, 3), { of: 6, each: [2, 2, 2, 3, 3] })
  assert.deepEqual(spans(4, 2), { of: 2, each: [1, 1, 1, 1] })
  assert.deepEqual(spans(3, 1), { of: 1, each: [1, 1, 1] })
  assert.deepEqual([fits(1190, 850), fits(2870, 1300), fits(600, 700), fits(600, 460)], [2, 18, 1, 0])
})

test('beside: with no room for all of them, the oldest that are done fold to a line', () => {
  const list = (busy: string) => [...busy].map((b, i) => ({ id: `s${i}`, busy: b === '1' }))
  assert.deepEqual([...folded(list('00000'), 900, 900)], [])
  assert.deepEqual([...folded(list('0000'), 500, 700)], ['s0'])
  assert.deepEqual([...folded(list('100001'), 500, 500)], ['s1', 's2', 's3', 's4'])
  assert.deepEqual([...folded(list('1111'), 500, 300)], [], 'one at work never does')
  assert.deepEqual([...folded(list('000'), 500, 100)], ['s0', 's1'], 'one is always open')
})

