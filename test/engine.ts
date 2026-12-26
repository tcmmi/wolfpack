import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { resetPath } from '../electron/system'
import { fakeBins } from './lab/environment.mjs'
import type { Act, Event } from '../shared/types'
import type { Tool } from '../electron/hands'
import type { Run } from '../electron/room/scripts'
import { helpIn, timeline, weave } from '../shared/weave'

function standIns(root: string, names: string[]) {
  const bin = join(root, 'bin')
  process.env.WOLFPACK_PATH = fakeBins(bin, names)
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
  return bin
}

const initial = process.env.WOLFPACK_PATH
afterEach(() => {
  for (const key of Object.keys(process.env)) if (/^FAKE_(LOG|DELAY|SCRIPT|RUNNING|QUIET|LIMITS|MODEL)$/.test(key)) delete process.env[key]
  if (initial) process.env.WOLFPACK_PATH = initial
  else delete process.env.WOLFPACK_PATH
  resetPath()
})

async function waitForCall(file: string) {
  const start = Date.now()
  while (!existsSync(file)) {
    assert.ok(Date.now() - start < 10000, 'the fake CLI did not receive a turn')
    await new Promise(r => setTimeout(r, 10))
  }
}

// A whole room against stand-in CLIs: Codex is out of quota, Claude takes over, asks Grok,
// carries on with the answer, and claims passing tests that nothing ran.
test('room: handover, handoff, resume and proof', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-engine-'))
  standIns(root, ['claude', 'codex', 'grok'])
  process.env.FAKE_LOG = join(root, 'calls.jsonl')

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const store = new Store(join(root, 'data'), plain)
  const sent: string[] = []
  const engine = new Engine(store, { emit: (c) => sent.push(c), notify: () => {}, packs: () => [] })
  const agents = await engine.refresh()
  assert.ok(['claude', 'codex', 'grok'].every((id) => agents.find((a) => a.id === id)?.ready))

  store.saveSettings({ route: 'order' })
  const room = engine.create({ crew: ['codex', 'claude', 'grok'], workspace: root })
  engine.send(room.id, 'Find out what people think of agent limits', 'workspace')
  await engine.idle(room.id)

  const events = store.events(room.id)
  const kinds = events.map((e) => e.kind)
  assert.deepEqual(kinds, ['you', 'wall', 'say', 'hands', 'say', 'decide'])

  const wall = events[1] as Extract<typeof events[number], { kind: 'wall' }>
  assert.equal(wall.from, 'codex')
  assert.equal(wall.to, 'claude')
  assert.ok(store.spent.codex.until > Date.now() + 3600e3)

  const hands = events[3] as Extract<typeof events[number], { kind: 'hands' }>
  assert.equal(hands.to, 'grok')
  assert.match(hands.answer, /212 posts/)

  const last = events[4] as Extract<typeof events[number], { kind: 'say' }>
  assert.equal(last.proof?.[0].ok, false)

  const meta = store.room(room.id)!
  assert.equal(meta.name, 'Find out what people think of agent limits')
  assert.ok(meta.blocks.some((b) => b.id === 'brief'))
  assert.ok(meta.blocks.some((b) => b.id.startsWith('answer-')))

  const calls = readFileSync(process.env.FAKE_LOG!, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(calls.map((c) => c.name), ['codex', 'claude', 'grok', 'claude'])
  assert.ok(calls[0].args.includes('workspace-write'))
  assert.ok(calls[1].input.includes('@grok'), 'claude is told about its crew')
  assert.ok(calls[2].args.includes('--prompt-file'))
  assert.ok(calls[3].args.includes('--resume') && calls[3].args.includes('claude-session'), 'second claude turn resumes')
  assert.ok(!calls[3].input.includes('The conversation so far'), 'resumed turn only gets the delta')

  assert.equal((await engine.search('212 posts'))[0]?.room, room.id)
  const fork = engine.fork(room.id, events[3].id)!
  assert.equal(store.events(fork.id).length, 4)
  assert.ok(engine.skill(room.id)?.steps.includes('Research'))

  // An unproved claim offers a check and needs nobody: the room is not waiting, and dismissing
  // it leaves no line in the memory every agent reads.
  assert.equal((events[5] as { check?: string }).check, 'the tests pass')
  assert.equal(engine.summaries().find((r) => r.id === room.id)?.waiting, false)
  assert.equal(engine.inbox().some((w) => w.room === room.id), false)
  const remembered = store.room(room.id)!.blocks.find((b) => b.id === 'decisions')?.text
  const labels = (events[5] as { options: { label: string }[] }).options.map((o) => o.label)
  assert.deepEqual(labels.slice(-2), ['Ask Claude to check', 'Dismiss'])
  engine.decide(room.id, events[5].id, labels.length - 1, 'plan')
  assert.equal(store.room(room.id)!.blocks.find((b) => b.id === 'decisions')?.text, remembered)
  await engine.idle(room.id)
  store.flush()
})

// Claude borrows Grok's X search through the room's MCP server, mid-turn, and finishes with it.
// Claude names its plan windows while it works. They reach the limits and leave the answer alone.
test('room: what Claude says of its plan in its output reaches the limits', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-plan-'))
  standIns(root, ['claude', 'grok'])
  const resets = Math.round(Date.now() / 1000) + 7200
  process.env.FAKE_LIMITS = String(resets)
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { listenPlan } = await import('../electron/agents')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  const heard: [string, { id: string; used: number; resets?: number }[]][] = []
  listenPlan((id, windows) => heard.push([id, windows]))
  try {
    await engine.refresh()
    for (const id of ['claude', 'grok']) {
      const room = engine.create({ crew: [id], workspace: root })
      engine.send(room.id, 'Say hello', 'workspace')
      await engine.idle(room.id)
      const say = store.events(room.id).find((e) => e.kind === 'say')
      assert.ok(say && say.kind === 'say' && say.text && !say.error && !/unifiedWindows/.test(say.text))
    }
  } finally {
    listenPlan(() => {})
  }
  assert.ok(heard.length >= 1)
  assert.ok(heard.every(([id]) => id === 'claude'), 'another tool in the same format is not read as a Claude plan')
  assert.deepEqual(heard[0][1].map((w) => [w.id, w.used, w.resets]), [['5h', 0.03, resets * 1000], ['week', 0.4, (resets + 86400) * 1000]])
})

test('room: borrowed hands over MCP', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-hands-'))
  standIns(root, ['claude', 'codex', 'grok'])

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const hands = new Hands()
  await hands.start()
  // A failing assertion must not leave the server open and the run hanging.
  t.after(() => { hands.stop(); delete process.env.FAKE_LOG })
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, hands)
  await engine.refresh()

  const room = engine.create({ crew: ['claude', 'grok'], workspace: root })
  engine.send(room.id, '@claude Borrow: what do people on X say about agent limits?', 'workspace')
  await engine.idle(room.id)

  const events = store.events(room.id)
  assert.deepEqual(events.map((e) => e.kind), ['you', 'hands', 'say'])
  assert.equal((events[0] as Extract<typeof events[number], { kind: 'you' }>).cat, 'live')
  const borrowed = events[1] as Extract<typeof events[number], { kind: 'hands' }>
  assert.equal(borrowed.via, 'tool')
  assert.equal(borrowed.from, 'claude')
  assert.equal(borrowed.to, 'grok')
  assert.match(borrowed.ask, /^Search X for: agent limits/)
  const said = events[2] as Extract<typeof events[number], { kind: 'say' }>
  assert.match(said.text, /Grok found: 212 posts/)
  // Codex is set up but not in this room, so there is no make_image.
  assert.match(said.text, /Tools: ask_person, update_plan, ask_crewmate, bring_in, search_x, search_web, propose_flow, room_memory, remember/)
  assert.ok(said.acts.some((a) => a.t === 'tool' && a.name === 'mcp__wolfpack__search_x'))

  engine.send(room.id, 'What is trending on X today?', 'workspace')
  await engine.idle(room.id)
  const routed = store.events(room.id).filter((e) => e.kind === 'you').at(-1) as Extract<typeof events[number], { kind: 'you' }>
  assert.equal(routed.lead, 'claude', 'the main agent takes every message nobody is named in')

  // The main agent brings Grok in for one task; Grok gets a briefing, not the conversation.
  const log = join(root, 'calls.jsonl')
  process.env.FAKE_LOG = log
  const before = store.events(room.id).length
  engine.send(room.id, 'Bring: get the launch post drafted', 'workspace')
  await engine.idle(room.id)
  const after = store.events(room.id).slice(before)
  assert.deepEqual(after.map((e) => e.kind), ['you', 'joined', 'say', 'left', 'say'])
  const joined = after[1] as Extract<typeof events[number], { kind: 'joined' }>
  assert.deepEqual([joined.by, joined.who, joined.task], ['claude', 'grok', 'Draft the launch post'])
  assert.match((after[4] as Extract<typeof events[number], { kind: 'say' }>).text, /Grok reported: Done: drafted the launch post/)
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const grok = calls.find((c) => c.name === 'grok')
  assert.match(grok.input, /Claude brought you in for this: Draft the launch post/)
  assert.match(grok.input, /Keep it under 50 words/)
  assert.doesNotMatch(grok.input, /The conversation so far|Since your last turn/, 'a joiner never gets the transcript')
  // Grok joined once already, for the search, and its resumed session was told then how joining works.
  assert.ok(grok.args.includes('-r'))
  assert.doesNotMatch(grok.input, /You are joining this room for one task/)
  store.flush()
})

// Checkpoints before each message, a rewind that puts files back, and an undo of the rewind.
test('room: checkpoints, rewind and project memory', async () => {
  const { writeFileSync, existsSync, readFileSync: read } = await import('node:fs')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-snap-'))
  const work = join(root, 'work')
  require('node:fs').mkdirSync(work)
  standIns(root, ['claude'])
  writeFileSync(join(work, 'page.html'), '<h1>v1</h1>')

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Snapshots } = await import('../electron/snap')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, undefined, new Snapshots(join(root, 'snaps')))
  await engine.refresh()
  const room = engine.create({ crew: ['claude'], workspace: work })

  engine.send(room.id, 'Make the heading say hello', 'workspace', { files: [join(work, 'page.html')] })
  await engine.idle(room.id)
  const first = store.events(room.id)[0] as Extract<ReturnType<typeof store.events>[number], { kind: 'you' }>
  assert.deepEqual(first.files, [join(work, 'page.html')])
  assert.equal(store.room(room.id)!.checkpoints?.[0].event, first.id)

  writeFileSync(join(work, 'page.html'), '<h1>hello</h1>')
  writeFileSync(join(work, 'extra.css'), 'h1{}')
  assert.deepEqual((await engine.changedSince(room.id, first.id)).sort(), ['extra.css', 'page.html'])
  const diff = await engine.changesFor(room.id, first.id)
  const page = diff.find((f) => f.path === 'page.html')!
  assert.equal(page.status, 'modified')
  assert.deepEqual([page.added, page.removed], [1, 1])
  assert.match(page.patch, /^-<h1>v1<\/h1>$/m)
  assert.match(page.patch, /^\+<h1>hello<\/h1>$/m)
  assert.equal(diff.find((f) => f.path === 'extra.css')?.status, 'added')

  const r = await engine.rewind(room.id, { event: first.id })
  assert.equal(read(join(work, 'page.html'), 'utf8'), '<h1>v1</h1>')
  assert.ok(!existsSync(join(work, 'extra.css')))
  assert.equal(r.removed, 1)
  await engine.rewind(room.id, { ref: r.undo })
  assert.equal(read(join(work, 'page.html'), 'utf8'), '<h1>hello</h1>')
  assert.ok(existsSync(join(work, 'extra.css')))

  assert.deepEqual(engine.setProject(room.id, true), ['AGENTS.md'])
  assert.match(read(join(work, 'AGENTS.md'), 'utf8'), /Make the heading say hello/)
  engine.setProject(room.id, false)
  // A file that only held the room's memory is removed along with it.
  assert.equal(existsSync(join(work, 'AGENTS.md')), false)

  // Sending that message again with the folder put back: the chat keeps the rewind's Undo, and
  // undoing the change itself puts the folder back as it was just before.
  const redone = await engine.redo(room.id, first.id, 'Make the heading say goodbye', 'workspace', { restore: true })
  await engine.idle(room.id)
  assert.equal(redone.id, room.id)
  assert.equal(read(join(work, 'page.html'), 'utf8'), '<h1>v1</h1>')
  const note = store.events(room.id).find((e) => e.kind === 'note' && !!e.undo) as { undo?: string } | undefined
  assert.ok(note?.undo, 'the Undo came along')
  // Written since: Undo keeps it, behind the note's own Undo.
  writeFileSync(join(work, 'page.html'), '<h1>later</h1>')
  assert.equal(await engine.unredo(room.id, redone.undo), true)
  assert.equal(read(join(work, 'page.html'), 'utf8'), '<h1>hello</h1>')
  const last = store.events(room.id).at(-1) as { kind: string; undo?: string }
  assert.ok(last.kind === 'note' && last.undo)
  await engine.rewind(room.id, { ref: last.undo })
  assert.equal(read(join(work, 'page.html'), 'utf8'), '<h1>later</h1>')
  store.flush()
})

// A saved flow runs its steps in order in a room of its own, each step after the last settled.
test('flows: steps run in order and the run is recorded', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-flow-'))
  standIns(root, ['claude', 'grok'])

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Flows } = await import('../electron/flows')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const notes: string[] = []
  const flows = new Flows(store, engine, { emit: () => {}, notify: (_t, body) => notes.push(body) })

  const flow = flows.put({ name: 'Digest', steps: [{ to: 'grok', text: 'What is new on {{date}}?' }, { to: 'claude', text: 'Sum it up. Last time: {{last}}' }], crew: ['claude', 'grok'], workspace: root, access: 'plan', every: 'day', at: '08:00' })
  assert.ok(flow.next && flow.next > Date.now())
  const run = flows.run(flow.id)
  assert.equal(await run.done, true)
  const you = store.events(run.room).filter((e) => e.kind === 'you') as Extract<ReturnType<typeof store.events>[number], { kind: 'you' }>[]
  assert.equal(you.length, 2)
  assert.ok(you[0].text.startsWith('@grok ') && !you[0].text.includes('{{date}}'))
  assert.match(you[1].text, /nothing yet, this is the first run/)
  assert.equal(you[0].from, 'flow')
  assert.equal(store.room(run.room)!.flow, flow.id)
  assert.equal(flows.list()[0].runs[0].ok, true)
  assert.deepEqual(notes, ['Flow finished'])

  const again = flows.run(flow.id)
  await again.done
  const second = store.events(again.room).filter((e) => e.kind === 'you')[1] as Extract<ReturnType<typeof store.events>[number], { kind: 'you' }>
  assert.ok(!second.text.includes('first run'), '{{last}} carries the previous run')
  store.flush()
})

// Side by side: Codex is out, and its slot must not be handed to someone who is already answering.
test('room: a failed side by side slot stays empty', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-arena-'))
  standIns(root, ['claude', 'codex', 'grok'])

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['codex', 'claude', 'grok'], workspace: root })
  engine.send(room.id, 'testing', 'workspace', { arena: true })
  await engine.idle(room.id)

  const events = store.events(room.id)
  const said = events.filter((e) => e.kind === 'say').map((e) => (e as { who: string }).who).sort()
  assert.deepEqual(said, ['claude', 'grok'])
  const wall = events.find((e) => e.kind === 'wall') as Extract<typeof events[number], { kind: 'wall' }>
  assert.equal(wall.from, 'codex')
  assert.equal(wall.to, '')
  assert.ok(wall.arena)
  store.flush()
})

// A message sent while the agent is still working reaches it on its next, resumed turn.
test('room: a message sent mid-turn is not lost', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-heard-'))
  standIns(root, ['claude'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  process.env.FAKE_DELAY = '20'

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()

  const room = engine.create({ crew: ['claude'], workspace: root })
  engine.send(room.id, 'Fix the login bug', 'workspace')
  await waitForCall(log)
  engine.send(room.id, 'Also update the README', 'workspace')
  assert.deepEqual(engine.live(room.id).queued.map((q) => q.text), ['Also update the README'], 'shown as queued under the live turn')
  assert.equal(store.events(room.id).filter((e) => e.kind === 'you').length, 1, 'and not in the room yet')
  await engine.idle(room.id)
  delete process.env.FAKE_DELAY

  assert.deepEqual(engine.live(room.id).queued, [])
  const said = store.events(room.id).filter((e) => e.kind === 'you' || e.kind === 'say').map((e) => e.kind === 'you' ? e.text : 'reply')
  assert.deepEqual(said, ['Fix the login bug', 'reply', 'Also update the README', 'reply'], 'the transcript keeps the order things were answered in')

  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(calls.length, 2)
  assert.ok(!calls[0].input.includes('Also update the README'), 'the first turn started before the second message')
  assert.ok(calls[1].args.includes('--resume'), 'the second turn resumes')
  assert.ok(calls[1].input.includes('Also update the README'), 'and is given the message sent while it worked')
  store.flush()
})

// Stop ends the turn and drops what was queued behind it; the queued text goes back to the
// message box, never into the room unanswered. Edit takes one queued message back the same way.
test('room: stop and edit hand queued messages back', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-queue-'))
  standIns(root, ['claude'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  process.env.FAKE_DELAY = '200'

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()

  const room = engine.create({ crew: ['claude'], workspace: root })
  engine.send(room.id, 'Fix the login bug', 'workspace')
  await waitForCall(log)
  engine.send(room.id, 'Then the README', 'workspace')
  engine.send(room.id, 'And the changelog', 'workspace')
  const queued = engine.live(room.id).queued
  assert.equal(queued.length, 2)

  engine.takeBack(room.id, queued[1].id)
  assert.deepEqual(engine.live(room.id).queued.map((q) => q.text), ['Then the README'])
  const back = engine.live(room.id).back!
  assert.equal(back.text, 'And the changelog')
  // A window put it in its message box: one opened or loaded later does not get it a second time.
  engine.took(room.id, back.n - 1)
  assert.equal(engine.live(room.id).back?.text, 'And the changelog', 'taking an earlier hand back leaves this one')
  engine.took(room.id, back.n)
  assert.equal(engine.live(room.id).back, undefined)

  engine.stop(room.id)
  await engine.idle(room.id)
  delete process.env.FAKE_DELAY
  assert.deepEqual(engine.live(room.id).queued, [])
  assert.equal(engine.live(room.id).back?.text, 'Then the README', 'stop hands the queued message back')
  assert.ok(engine.live(room.id).back!.n > back.n, 'each hand back has a number of its own, also within one millisecond')
  const asked = store.events(room.id).filter((e) => e.kind === 'you').map((e) => (e as { text: string }).text)
  assert.deepEqual(asked, ['Fix the login bug'], 'nothing queued lands in the room unanswered')
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 1, 'and no agent ran for it')
  store.flush()
})

// A room hidden while its deletion can be undone is not gone. Only removing it tells the windows,
// which then let go of its draft and of what was put aside for it.
test('room: only a room that is really removed is told as gone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-gone-'))
  standIns(root, ['claude'])
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const told: unknown[][] = []
  const engine = new Engine(store, { emit: (c, v) => told.push([c, v]), notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['claude'], workspace: root })
  const gone = () => told.filter(([c]) => c === 'room:gone')
  engine.hide(room.id)
  engine.show(room.id)
  engine.hide(room.id)
  assert.deepEqual(gone(), [], 'hidden for its Undo')
  engine.remove(room.id)
  assert.deepEqual(gone(), [['room:gone', room.id]])
  engine.remove(room.id)
  assert.equal(gone().length, 1, 'said once')
  store.flush()
})

// Send now stops what runs and sends that message at once. The rest of the queue keeps its order
// behind it, nothing goes back to the message box, and the stopped agent picks its session up
// again, told that its last reply was cut short. Remove drops a queued message without a trace.
test('room: send now goes first, keeps the queue and the session', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-now-'))
  standIns(root, ['claude'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  process.env.FAKE_DELAY = '60'

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()

  const room = engine.create({ crew: ['claude'], workspace: root })
  engine.send(room.id, 'Fix the login bug', 'workspace')
  await waitForCall(log)
  // Let the agent write a little first, so there is work to keep.
  const start = Date.now()
  while (!engine.live(room.id).turns[0]?.text) {
    assert.ok(Date.now() - start < 10000, 'the agent never started writing')
    await new Promise((r) => setTimeout(r, 10))
  }
  engine.send(room.id, 'Then the README', 'plan')
  engine.send(room.id, 'And the changelog', 'workspace')
  const changelog = engine.live(room.id).queued[1].id
  engine.dropQueued(room.id, changelog)
  assert.deepEqual(engine.live(room.id).queued.map((q) => q.text), ['Then the README'], 'Remove drops it')
  assert.equal(engine.live(room.id).back, undefined, 'and does not hand it back')

  engine.send(room.id, 'Use the new API instead', 'workspace', { now: true })
  assert.deepEqual(engine.live(room.id).queued.map((q) => q.text), ['Use the new API instead', 'Then the README'], 'Send now goes first, the rest keeps its order')
  assert.equal(engine.live(room.id).turns.length, 0, 'what ran is stopped at once')
  assert.equal(engine.live(room.id).back, undefined, 'nothing goes back to the message box')
  delete process.env.FAKE_DELAY
  await engine.idle(room.id)
  await engine.idle(room.id)

  const events = store.events(room.id)
  const said = events.filter((e) => e.kind === 'you').map((e) => (e as { text: string }).text)
  assert.deepEqual(said, ['Fix the login bug', 'Use the new API instead', 'Then the README'])
  const stopped = events.find((e) => e.kind === 'say' && e.error === 'Stopped')
  assert.ok(stopped, 'what the agent wrote before the stop stays in the room')
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(calls.length, 3)
  assert.ok(calls[1].args.includes('--resume'), 'the stopped session is picked up again, not started cold')
  assert.match(calls[1].input, /stopped your last reply/, 'and told its last reply was cut short')
  assert.ok(calls[1].input.includes('Use the new API instead'))
  assert.ok(!calls[1].input.includes('Then the README'), 'the next queued message waits its turn')
  assert.ok(calls[2].args.includes('plan'), 'a queued message runs in the mode it was sent in')
  assert.equal(store.room(room.id)!.cutoff?.claude, undefined, 'a clean turn clears the mark')
  store.flush()
})

// A session kept after a stop that cannot pick up again is started fresh instead of failing.
test('room: a stopped session that will not resume starts fresh', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-cutoff-'))
  standIns(root, ['claude'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['claude'], workspace: root })
  store.update(room.id, (m) => { m.sessions.claude = 'broken-session'; m.cutoff = { claude: 'broken-session' } })
  process.env.FAKE_SCRIPT = 'resume-fails'
  engine.send(room.id, 'Carry on', 'workspace')
  await engine.idle(room.id)
  delete process.env.FAKE_SCRIPT
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(calls.length, 2)
  assert.ok(calls[0].args.includes('--resume'))
  assert.ok(!calls[1].args.includes('--resume'), 'the second try starts a new session')
  assert.ok(store.events(room.id).some((e) => e.kind === 'say' && !e.error), 'and the person gets an answer')
  store.flush()
})

const until = async (ok: () => boolean, what: string, ms = 20000) => {
  const start = Date.now()
  while (!ok()) { assert.ok(Date.now() - start < ms, what); await new Promise((r) => setTimeout(r, 10)) }
}

// The person answers a question card, and picks a card's "ask" option, while one message runs and
// another waits behind it. Each gets a reply of its own once the room is free; the message that ran
// last is not answered a second time.
test('room: a card answered while the room works gets its own reply', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-answer-'))
  standIns(root, ['claude'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  process.env.FAKE_DELAY = '40'
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { REPLY } = await import('../electron/room/context')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['claude'], workspace: root }).id
  engine.send(room, 'LineAsk: which colour', 'plan')
  await waitForCall(log)
  engine.send(room, 'Second message', 'plan')
  engine.send(room, 'Third message', 'plan')
  await until(() => store.events(room).some((e) => e.kind === 'you' && e.text === 'Second message'), 'the second message never ran')
  assert.deepEqual(engine.live(room).queued.map((q) => q.text), ['Third message'])
  const card = store.events(room).find((e) => e.kind === 'decide' && !!e.question)!
  engine.decide(room, card.id, 0, 'plan')
  store.append(room, { id: 'check', at: Date.now(), kind: 'decide', check: 'the tests pass', text: 'Claude says the tests pass, but nothing ran them.', options: [{ label: 'Ask Claude to check', action: { type: 'ask', who: 'claude', text: '@claude prove that the tests pass: run the check and show the result.' } }] } as Event)
  engine.decide(room, 'check', 0, 'plan')
  await until(() => store.events(room).filter((e) => e.kind === 'say').length === 5, 'not every message got its reply')
  await engine.idle(room)
  delete process.env.FAKE_DELAY

  // What each turn was asked to reply to: the part after the words that open a reply.
  const asked = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).input as string).map((t) => t.slice(t.lastIndexOf(REPLY) + REPLY.length).trim())
  assert.equal(asked.length, 5)
  assert.match(asked[3], /^Person: Answer to “Which colour first\?”: Blue/)
  assert.match(asked[4], /^Person: @claude prove that the tests pass/)
  assert.equal(asked.filter((a) => a.includes('Third message')).length, 1, 'the message that waited is answered once')
  store.flush()
})

// A card left by a turn nobody could finish is about that turn: once the person writes on, it no
// longer holds the room in Needs you.
test('room: a card asking who takes over closes once the person writes again', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-handover-'))
  standIns(root, ['codex', 'claude'])
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { openNeeds } = await import('../shared/needs')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['codex'], workspace: root }).id
  engine.send(room, 'Check the guest list', 'workspace')
  await engine.idle(room)
  const card = openNeeds(store.events(room))[0]
  assert.match(card.text, /Let Claude take over\?/)

  engine.send(room, '@claude check the guest list', 'workspace')
  await engine.idle(room)
  assert.deepEqual(openNeeds(store.events(room)), [])
  assert.equal(engine.summaries().find((r) => r.id === room)!.waiting, false)
  const closed = store.events(room).find((e) => e.kind === 'chose' && e.ref === card.id) as Extract<Event, { kind: 'chose' }>
  assert.equal(closed.how, 'message')
  store.flush()
})

// Wolfpack closes while a crewmate answers the question Claude asked it on a line of its own. The
// room was waiting for Claude to carry on with that answer, so Continue goes to Claude.
test('room: closing during a crewmate\'s answer is carried on by the agent that asked', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-closed-'))
  standIns(root, ['claude', 'grok'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  process.env.FAKE_DELAY = '60'
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const store = new Store(join(root, 'data'), plain)
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const room = engine.create({ crew: ['claude', 'grok'], workspace: root }).id
  engine.send(room, 'Look into agent limits', 'plan')
  await until(() => engine.live(room).turns.some((t) => t.who === 'grok'), 'Grok was never asked')
  engine.stopAll()
  await engine.idle(room)
  assert.equal(store.room(room)!.cut?.who, 'claude')
  store.flush()
  delete process.env.FAKE_DELAY

  const again = new Store(join(root, 'data'), plain)
  const restarted = new Engine(again, { emit: () => {}, notify: () => {}, packs: () => [] })
  await restarted.refresh()
  restarted.recoverCuts()
  const before = readFileSync(log, 'utf8').trim().split('\n').length
  restarted.continueCut(room)
  await restarted.idle(room)
  assert.equal(JSON.parse(readFileSync(log, 'utf8').trim().split('\n')[before]).name, 'claude')
  assert.deepEqual((again.events(room).find((e) => e.kind === 'you' && e.text.startsWith('Wolfpack was closed')) as { to?: string[] }).to, ['claude'])
  again.flush()
})

// Stop and Send now are the person's own doing, and so is closing Wolfpack: nothing failed. The room
// goes back to rest, with no "Done", no red mark in the sidebar and no count on the taskbar. A stop
// Wolfpack makes itself, for a flow step that hung, is a failure and says so.
test('room: a reply the person stopped has not failed, nor is it news', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-halt-'))
  standIns(root, ['claude'])
  process.env.FAKE_DELAY = '60'
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { attention, roomState } = await import('../shared/roomstate')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const told: string[] = []
  const engine = new Engine(store, { emit: () => {}, notify: (_t, body) => told.push(body), packs: () => [] })
  await engine.refresh()
  // What the sidebar shows for a room nobody has open.
  const state = (room: string) => roomState(engine.summaries().find((r) => r.id === room)!)
  const working = (room: string, wrote = true) => until(() => !!engine.live(room).turns[0] && (!wrote || !!engine.live(room).turns[0].text), 'the agent never got going')

  const room = engine.create({ crew: ['claude'], workspace: root }).id
  engine.send(room, 'Fix the login bug', 'plan')
  await working(room)
  engine.stop(room)
  await engine.idle(room)
  assert.ok(store.events(room).some((e) => e.kind === 'say' && e.error === 'Stopped'), 'what it wrote stays, marked as stopped')
  assert.deepEqual([told, state(room), attention(engine.summaries())], [[], '', 0])

  engine.send(room, 'Fix the login bug again', 'plan')
  await working(room)
  engine.send(room, 'Use the new API instead', 'plan', { now: true })
  await engine.idle(room)
  await engine.idle(room)
  assert.deepEqual([told.length, state(room)], [1, 'done'], 'only the message that ran to its end says so')

  const hung = engine.create({ crew: ['claude'], workspace: root }).id
  engine.send(hung, 'Read the notes', 'plan')
  await working(hung, false)
  engine.stop(hung, 'Step 1 ran for over an hour without finishing, so the flow stopped it.')
  await engine.idle(hung)
  assert.deepEqual([told.length, state(hung)], [1, 'failed'])

  const closed = engine.create({ crew: ['claude'], workspace: root }).id
  engine.send(closed, 'Tidy the readme', 'plan')
  await working(closed)
  engine.stopAll()
  await engine.idle(closed)
  assert.deepEqual([told.length, state(closed), store.room(closed)!.cut?.how], [1, '', 'closed'], 'closing leaves the turn for Continue')
  store.flush()
})

// Stop reaches a flow also before its agent has said a word, and quitting must not start the next
// step. A flow that was stopped is not a success: its run is written down as one that needs a look.
test('flows: Stop before the first word, and quitting, end the flow', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-flowstop-'))
  standIns(root, ['claude'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  const runs = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length : 0)
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Flows } = await import('../electron/flows')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const told: string[] = []
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  const flows = new Flows(store, engine, { emit: () => {}, notify: (_t, body) => told.push(body) })
  await engine.refresh()
  const steps = [{ text: 'Step one: read the notes' }, { text: 'Step two: write the summary' }, { text: 'Step three: send it' }]
  const make = (name: string) => flows.put({ name, steps, crew: ['claude'], workspace: root, access: 'plan', every: undefined })
  const asked = (room: string) => store.events(room).filter((e) => e.kind === 'you').length

  process.env.FAKE_DELAY = '300'
  const early = flows.run(make('Morning check').id)
  await until(() => runs() >= 1, 'the first agent process never started')
  assert.equal(engine.live(early.room).turns[0]?.text ?? '', '', 'nothing written yet')
  engine.stop(early.room)
  assert.equal(await early.done, false)
  await engine.idle(early.room)
  assert.deepEqual([runs(), asked(early.room), told], [1, 1, ['Flow needs a look']], 'no second step after Stop, and no "finished"')
  assert.equal(store.flows[0].runs[0].ok, false)

  told.length = 0
  const before = runs()
  const quit = flows.run(make('Nightly').id)
  await until(() => runs() > before, 'the first agent process never started')
  engine.stopAll()
  flows.stop()
  assert.equal(await quit.done, false)
  await new Promise((r) => setTimeout(r, 600))
  assert.deepEqual([runs() - before, asked(quit.room)], [1, 1], 'quitting starts no further step')
  store.flush()
})

// An agent asks the person through its tool. The turn waits, the room says it needs them, and the
// answer goes straight back: picked, by its number, or typed into the message box.
test('room: an agent asks the person and gets the answer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-ask-'))
  standIns(root, ['claude', 'grok'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const hands = new Hands()
  await hands.start()
  const told: string[] = []
  const engine = new Engine(store, { emit: () => {}, notify: (_t, body) => told.push(body), packs: () => [] }, hands)
  try {
    await engine.refresh()
    const until = async (ok: () => boolean, what: string) => {
      const start = Date.now()
      while (!ok()) { assert.ok(Date.now() - start < 10000, what); await new Promise((r) => setTimeout(r, 10)) }
    }
    const waiting = (id: string) => engine.summaries().find((r) => r.id === id)?.waiting
    const ask = async () => {
      const room = engine.create({ crew: ['claude'], workspace: root })
      engine.send(room.id, 'AskMe: build the login', 'workspace')
      await until(() => !!engine.live(room.id).asking?.length, 'the question never came')
      return room.id
    }
    const last = (id: string) => (store.events(id).findLast((e) => e.kind === 'say') as { text: string }).text
    const chose = (id: string) => store.events(id).findLast((e) => e.kind === 'chose') as Extract<Event, { kind: 'chose' }>

    const a = await ask()
    const item = engine.inbox().find((w) => w.room === a)!.items[0]
    assert.ok(item.kind === 'decide')
    assert.equal(item.text, 'Where should sessions be stored?')
    assert.deepEqual(item.options, ['SQLite', 'Postgres', 'Only in memory'])
    assert.equal(item.details?.[1], 'Shared between servers, needs a database running')
    assert.equal(item.who, 'claude')
    assert.equal(waiting(a), true)
    assert.equal(told.at(-1), 'Claude asks: Where should sessions be stored?', 'the notification says what is asked')
    assert.equal(engine.live(a).turns.length, 1, 'the turn is held, not ended')
    engine.decide(a, item.ref, 1, 'workspace')
    await engine.idle(a)
    assert.match(last(a), /Heard: The person answered: Postgres$/, 'the answer reaches the same turn')
    assert.equal(waiting(a), false)
    assert.equal(engine.inbox().some((w) => w.room === a), false)
    assert.equal(chose(a).how, 'live')
    const held = (store.events(a).findLast((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }>)
    const asked = store.events(a).find((e) => e.kind === 'decide')!.at
    assert.ok(held.waits!.length === 1 && held.waits![0][0] >= asked && held.waits![0][1]! <= chose(a).at + 50, 'the time it stood still for the person is kept apart')
    assert.equal(store.events(a).filter((e) => e.kind === 'you').length, 1, 'and is not sent a second time as a message')
    assert.match(store.room(a)!.blocks.find((b) => b.id === 'decisions')!.text, /Where should sessions be stored\? Postgres/)

    const b = await ask()
    engine.send(b, 'Redis, we run it already', 'workspace')
    assert.deepEqual(engine.live(b).queued, [], 'what is typed answers the question instead of waiting behind it')
    await engine.idle(b)
    assert.match(last(b), /answered: Redis, we run it already$/)

    const c = await ask()
    engine.send(c, '1', 'workspace')
    await engine.idle(c)
    assert.match(last(c), /answered: SQLite$/, 'a number is the option with that number')

    const d = await ask()
    engine.decide(d, engine.live(d).asking![0], -1, 'workspace')
    await engine.idle(d)
    assert.match(last(d), /leaves this to you/)

    // Send now still stops the turn, and the question goes with it.
    const e = await ask()
    engine.send(e, 'Forget that, start with the logo', 'workspace', { now: true })
    assert.equal(waiting(e), false)
    assert.equal(chose(e).how, 'stopped')
    await engine.idle(e)
    await engine.idle(e)
    assert.ok(store.events(e).some((x) => x.kind === 'you' && x.text.startsWith('Forget that')))

    // Nobody answers: the turn ends, the question stays, and the answer goes as the next message.
    engine.askWait = 60
    const f = await ask()
    await engine.idle(f)
    assert.match(last(f), /No answer yet/)
    assert.equal(waiting(f), true)
    const ref = engine.inbox().find((w) => w.room === f)!.items[0] as { ref: string }
    const calls = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const before = calls().length
    engine.decide(f, ref.ref, 0, 'workspace')
    assert.equal(waiting(f), false)
    await engine.idle(f)
    assert.equal(calls().length, before + 1)
    assert.ok(calls().at(-1).input.includes('Answer to “Where should sessions be stored?”: SQLite'))
    assert.ok(calls().at(-1).args.includes('--resume'))

    // A message queued before the question was asked is not an answer to it: the question stays.
    engine.askWait = 250
    const q = engine.create({ crew: ['claude'], workspace: root })
    engine.send(q.id, 'AskMe: build the login', 'workspace')
    engine.send(q.id, 'Then tidy the readme', 'workspace')
    assert.equal(engine.live(q.id).queued.length, 1)
    await until(() => !!engine.live(q.id).asking?.length, 'the question never came')
    await engine.idle(q.id)
    assert.ok(store.events(q.id).some((x) => x.kind === 'you' && x.text === 'Then tidy the readme'))
    assert.equal(waiting(q.id), true, 'still open after the queued message ran')
    engine.askWait = 60

    // An agent without the room's tools asks on a line of its own, and is told how.
    const g = engine.create({ crew: ['grok'], workspace: root })
    engine.send(g.id, 'LineAsk: pick a colour', 'workspace')
    await engine.idle(g.id)
    assert.match(calls().at(-1).input, /@you: your question/)
    const card = engine.inbox().find((w) => w.room === g.id)!.items[0] as { ref: string; options: string[] }
    assert.deepEqual(card.options, ['Blue', 'Green'])
    assert.equal(last(g.id), 'I can go two ways here.', 'the line itself is the card, not text')
    // Writing on closes a question that was left open.
    engine.send(g.id, 'Never mind the colour', 'workspace')
    assert.equal(waiting(g.id), false)
    assert.equal(chose(g.id).how, 'message')
    await engine.idle(g.id)

    // A run on a schedule has nobody to ask, so the tool is not offered and the rules say so.
    const h = engine.create({ crew: ['claude'], workspace: root, flow: 'nightly' })
    engine.send(h.id, 'Tidy up', 'workspace', { from: 'flow' })
    await engine.idle(h.id)
    assert.ok(!calls().at(-1).input.includes('ask_person'))
    assert.match(calls().at(-1).input, /nobody is watching/)
  } finally {
    engine.stopAll()
    hands.stop()
    store.flush()
  }
})

test('room: questions asked together are numbered, answered one after another and go back in one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-askmany-'))
  standIns(root, ['claude', 'grok'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const hands = new Hands()
  await hands.start()
  const told: string[] = []
  const engine = new Engine(store, { emit: () => {}, notify: (_t, body) => told.push(body), packs: () => [] }, hands)
  try {
    await engine.refresh()
    const until = async (ok: () => boolean, what: string) => {
      const start = Date.now()
      while (!ok()) { assert.ok(Date.now() - start < 10000, what); await new Promise((r) => setTimeout(r, 10)) }
    }
    const ask = async (text: string, n: number) => {
      const room = engine.create({ crew: ['claude'], workspace: root })
      engine.send(room.id, text, 'workspace')
      await until(() => engine.live(room.id).asking?.length === n, 'the questions never came')
      return room.id
    }
    const cards = (id: string) => store.events(id).filter((e) => e.kind === 'decide') as Extract<Event, { kind: 'decide' }>[]
    const how = (id: string) => store.events(id).filter((e) => e.kind === 'chose').map((e) => (e as Extract<Event, { kind: 'chose' }>).how)
    const last = (id: string) => (store.events(id).findLast((e) => e.kind === 'say') as { text: string }).text
    const calls = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))

    // All three answered while the turn waits: by the card, by typing, and by leaving one to Claude.
    const a = await ask('AskMany: plan the evening', 3)
    assert.deepEqual(cards(a).map((e) => [e.question!.n, e.question!.of, e.question!.group === cards(a)[0].question!.group]), [[1, 3, true], [2, 3, true], [3, 3, true]])
    assert.deepEqual(engine.inbox().find((w) => w.room === a)!.items.map((it) => it.kind === 'decide' && it.n), [1, 2, 3])
    assert.equal(told.at(-1), 'Claude asks 3 questions: Which venue?')
    engine.decide(a, cards(a)[0].id, 0, 'workspace')
    assert.deepEqual(engine.live(a).asking, [cards(a)[1].id, cards(a)[2].id], 'on to the second')
    assert.equal(engine.live(a).turns.length, 1, 'still the same turn')
    engine.send(a, 'the 21st', 'workspace')
    assert.deepEqual(engine.live(a).asking, [cards(a)[2].id])
    engine.decide(a, cards(a)[2].id, -1, 'workspace')
    await engine.idle(a)
    assert.match(last(a), /The person answered:\n1\. Which venue\? → North Pier\n2\. Which date\? → the 21st\n3\. Who opens the evening\? → left to you\nWhere it is left to you/)
    assert.deepEqual(how(a), ['live', 'live', 'live'])
    assert.equal(store.events(a).filter((e) => e.kind === 'you').length, 1, 'nothing is sent a second time')

    // The turn stops waiting with one of three answered: the other two go back together later.
    // Long enough that the first answer is in before it, on a busy machine too.
    engine.askWait = 1500
    const b = await ask('AskMany: plan the other evening', 3)
    engine.decide(b, cards(b)[0].id, 1, 'workspace')
    await engine.idle(b)
    assert.match(last(b), /1\. Which venue\? → The Old Mill\n2\. Which date\? → not answered yet\n3\. Who opens the evening\? → not answered yet\nThe rest stays/)
    const before = calls().length
    engine.decide(b, cards(b)[1].id, 1, 'workspace')
    await engine.idle(b)
    assert.equal(calls().length, before, 'one of two is not sent on its own')
    engine.decide(b, cards(b)[2].id, -1, 'workspace', 'The mayor')
    await engine.idle(b)
    assert.equal(calls().length, before + 1)
    assert.ok(calls().at(-1).input.includes('[Person answered “Which date?”: 21 May]'), 'the one before is in the history')
    assert.ok(calls().at(-1).input.includes('Answer to “Who opens the evening?”: The mayor'))
    assert.deepEqual(how(b), ['live', 'kept', 'sent'])

    // An interview asks one at a time: each card says how far it has got, of about how many.
    engine.askWait = 4 * 60e3
    const c = await ask('Interview: a spring exhibition', 1)
    assert.deepEqual([cards(c)[0].question!.n, cards(c)[0].question!.of, cards(c)[0].question!.group], [1, 3, undefined])
    engine.decide(c, cards(c)[0].id, 0, 'workspace')
    await until(() => cards(c).length === 2, 'the second question never came')
    assert.deepEqual([cards(c)[1].question!.n, cards(c)[1].question!.of], [2, 3])
    engine.decide(c, cards(c)[1].id, 1, 'workspace')
    await engine.idle(c)
    assert.match(last(c), /answered: Members \| The person answered: A month$/)
  } finally {
    engine.stopAll()
    hands.stop()
    store.flush()
  }
})

// A second Claude Code account is its own crewmate. When the main login is out, that account takes
// the task before anyone else and picks up the very same session, copied into its own folder.
test('room: another account of the same tool carries the session on', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-accounts-'))
  standIns(root, ['claude', 'codex'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  const main = join(root, 'main-claude')
  process.env.CLAUDE_CONFIG_DIR = main
  try {
    const { Store } = await import('../electron/store')
    const { Engine } = await import('../electron/room/engine')
    const { useAccounts } = await import('../electron/agents')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
    const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
    const dir = join(root, 'data', 'accounts', 'claude-work')
    const accounts = [{ id: 'claude-work', kind: 'claude' as const, name: 'Work', dir, added: Date.now() }]
    store.saveSettings({ accounts })
    useAccounts(accounts)
    // Not signed in yet: listed, but nobody hands it work. On a Mac the tool is asked, and says so.
    process.env.FAKE_OUT = 'claude'
    let agents = await engine.refresh()
    delete process.env.FAKE_OUT
    const work = agents.find((a) => a.id === 'claude-work')
    assert.ok(work?.found && !work.ready, 'an account that is not signed in is found but not ready')
    assert.equal(work?.kin, 'claude')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'test', subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x' } }))
    agents = await engine.refresh()
    assert.equal(agents.find((a) => a.id === 'claude-work')?.ready, true, 'signed in, it is ready')
    assert.equal(agents.find((a) => a.id === 'claude-work')?.account?.plan, 'Max 5x')

    const room = engine.create({ crew: ['claude', 'codex'], workspace: root })
    // The main login has worked in this room, and is now out until its reset.
    const folder = join(main, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'claude-session.jsonl'), '{"type":"user"}\n')
    store.update(room.id, (m) => { m.sessions.claude = 'claude-session'; m.heard.claude = 0 })
    store.spent.claude = { until: Date.now() + 3600e3, reason: 'limit' }

    engine.send(room.id, 'Carry on with the README', 'workspace')
    await engine.idle(room.id)
    const events = store.events(room.id)
    const wall = events.find((e) => e.kind === 'wall') as Extract<typeof events[number], { kind: 'wall' }>
    assert.equal(wall.to, 'claude-work', 'the other account comes before Codex, though Codex is in the crew')
    const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(calls[0].name, 'claude')
    assert.ok(calls[0].args.includes('--resume') && calls[0].args.includes('claude-session'), 'it resumes the same session')
    assert.ok(existsSync(join(dir, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'), 'claude-session.jsonl')), 'copied into its own folder')
    assert.ok(events.some((e) => e.kind === 'say' && e.who === 'claude-work' && !e.error), 'and answers')
    store.flush()
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR
    const { useAccounts } = await import('../electron/agents')
    useAccounts([])
  }
})

// The login a tool uses in a terminal counts as well: whose it is and its plan where there is one on
// disk, and the tool's own word where there is not, since a key or a cloud provider will do too.
test('accounts: the usual login says whose it is, and that nobody is signed in', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-usual-'))
  const bin = standIns(root, ['claude', 'codex'])
  const had = [process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME]
  const claude = (process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')), codex = (process.env.CODEX_HOME = join(root, 'codex'))
  mkdirSync(claude); mkdirSync(codex)
  try {
    const { detect } = await import('../electron/agents')
    const { SignIns, usualDoor } = await import('../electron/accounts')
    // A Mac asks the tool even with no login on disk, and then has an account with nothing in it.
    const now = async () => { const l = await detect({}, {}, {}, []); return ['claude', 'codex'].map((id) => { const a = l.find((x) => x.id === id)!; return [a.found, a.ready, a.note, a.account?.email || a.account?.plan ? a.account : undefined] }) }
    // The tool says it is signed in with a key, so there is nobody to name and nothing is wrong.
    assert.deepEqual(await now(), [[true, true, undefined, undefined], [true, true, undefined, undefined]])
    process.env.FAKE_OUT = 'claude,codex'
    assert.deepEqual(await now(), [[true, false, 'is not signed in yet', undefined], [true, false, 'is not signed in yet', undefined]])
    // Signed in from here, into the very folder a terminal uses.
    for (const kind of ['claude', 'codex'] as const) {
      const states: string[] = []
      await new Promise<void>((done) => {
        const s = new SignIns((x) => { states.push(x.state); if (x.state === 'done' || x.state === 'failed') done() }, () => {}, () => {})
        s.open(usualDoor(kind), join(bin, process.platform === 'win32' ? `${kind}.cmd` : kind), process.env)
      })
      assert.equal(states.at(-1), 'done', kind)
    }
    const [a, b] = await now()
    assert.deepEqual([a[1], a[3], b[1]], [true, { name: '', email: undefined, plan: 'Pro' }, true])
  } finally {
    delete process.env.FAKE_OUT
    for (const [i, k] of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].entries()) had[i] === undefined ? delete process.env[k] : (process.env[k] = had[i])
  }
})

// The login of the terminal, signed in to a second time as an account: one plan, so one crewmate.
// Rooms made with both ids keep them, and are told apart again when one signs in elsewhere.
test('accounts: one login is one agent, whatever it was added as', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-twins-'))
  standIns(root, ['claude', 'codex'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  const main = join(root, 'main-claude')
  const had = [process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME]
  process.env.CLAUDE_CONFIG_DIR = main
  process.env.CODEX_HOME = join(root, 'main-codex')
  const { useAccounts } = await import('../electron/agents')
  try {
    const { Store } = await import('../electron/store')
    const { Engine } = await import('../electron/room/engine')
    const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
    const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
    const signIn = (dir: string, id: string, org = 'org-1') => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: `token of ${dir}`, subscriptionType: 'max' } }))
      writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: id, organizationUuid: org, emailAddress: `${id}@example.com` } }))
    }
    const at = (id: string) => join(root, 'data', 'accounts', id)
    const accounts = [['claude-main', 'Main'], ['claude-alt', 'alt'], ['claude-team', 'Team']].map(([id, name]) => ({ id, kind: 'claude' as const, name, dir: at(id), added: 0 }))
    store.saveSettings({ accounts })
    useAccounts(accounts)
    signIn(main, 'me'); signIn(at('claude-main'), 'me'); signIn(at('claude-alt'), 'other', 'org-2'); signIn(at('claude-team'), 'me', 'org-3')
    const claudes = async () => (await engine.refresh()).filter((a) => (a.kin ?? a.id) === 'claude').map((a) => a.id)
    assert.deepEqual(await claudes(), ['claude', 'claude-alt', 'claude-team'], 'the same person in another organisation has another plan')
    assert.deepEqual(engine.agents.find((a) => a.id === 'claude')!.also, ['claude-main'])
    assert.equal(engine.agents.find((a) => a.id === 'claude')!.account?.email, 'me@example.com')

    // A room from before, with both, that the second id had worked in.
    const room = engine.create({ crew: ['claude-main', 'claude', 'codex'], workspace: root })
    const folder = join(at('claude-main'), 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'claude-session.jsonl'), '{"type":"user"}\n')
    store.update(room.id, (m) => { m.sessions['claude-main'] = 'claude-session' })
    assert.deepEqual(engine.summaries().find((r) => r.id === room.id)!.crew, ['claude', 'codex'])
    engine.send(room.id, 'Fix the login bug', 'workspace')
    await engine.idle(room.id)
    const call = JSON.parse(readFileSync(log, 'utf8').trim().split('\n')[0])
    assert.ok(call.args.includes('--resume') && call.args.includes('claude-session'), 'it goes on in the session it had under the other id')
    assert.ok(store.events(room.id).some((e) => e.kind === 'say' && e.who === 'claude'))
    assert.ok(!store.events(room.id).some((e) => e.kind === 'wall'))
    assert.deepEqual(store.room(room.id)!.crew, ['claude-main', 'claude', 'codex'], 'the room keeps what it was made with')

    // One plan: its usage is one row, one budget covers it, and it is no way round its own limit.
    const mine = engine.ledger().today.claude.cost
    store.record('claude-main', room.id, { input: 10, output: 1, cached: 0, cost: 2, v: 2 })
    assert.ok(Math.abs(engine.ledger().today.claude.cost - mine - 2) < 1e-9)
    assert.equal(engine.ledger().today['claude-main'], undefined)
    store.saveSettings({ budgets: { claude: 1 } })
    assert.match(engine.why('claude-main') ?? '', /budget/)
    store.saveSettings({ budgets: {} })
    store.saveSettings({ accounts: accounts.slice(0, 1) })
    useAccounts(accounts.slice(0, 1))
    await engine.refresh()
    store.spent.claude = { until: Date.now() + 3600e3, reason: 'limit' }
    engine.send(room.id, 'And the README', 'workspace')
    await engine.idle(room.id)
    const wall = store.events(room.id).find((e) => e.kind === 'wall') as Extract<Event, { kind: 'wall' }>
    assert.deepEqual([wall.from, wall.to], ['claude', 'codex'], 'work is not handed to the same plan')
    delete store.spent.claude

    // Signed in to someone else in the terminal: two logins again, with nothing to set up.
    signIn(main, 'third')
    assert.deepEqual(await claudes(), ['claude', 'claude-main'])
    assert.deepEqual(engine.summaries().find((r) => r.id === room.id)!.crew, ['claude-main', 'claude', 'codex'])
    // Turned off, the terminal's login neither hides the account nor is hidden by it.
    signIn(main, 'me')
    store.saveSettings({ disabled: ['claude'] })
    assert.deepEqual(await claudes(), ['claude', 'claude-main'])
    store.saveSettings({ disabled: [] })
    // Signed out in the terminal, the account is the only way in and stays.
    rmSync(join(main, '.credentials.json'))
    if (process.platform !== 'darwin') assert.deepEqual(await claudes(), ['claude', 'claude-main'])
    store.flush()
  } finally {
    for (const [i, k] of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'].entries()) had[i] === undefined ? delete process.env[k] : (process.env[k] = had[i])
    useAccounts([])
  }
})

test('accounts: whose login it is comes from the provider, and too little known is not the same', async () => {
  const { login, loginStamp, sameLogin } = await import('../electron/accounts')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-whose-'))
  const token = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
  const codex = async (name: string, auth: object) => {
    mkdirSync(join(root, name), { recursive: true })
    writeFileSync(join(root, name, 'auth.json'), JSON.stringify(auth))
    return (await login({ kind: 'codex', dir: join(root, name) })).who
  }
  const as = (user: string, account: string) => ({ tokens: { access_token: `${Math.random()}`, account_id: account, id_token: token({ email: 'a@example.com', 'https://api.openai.com/auth': { chatgpt_user_id: user, chatgpt_account_id: account } }) } })
  const a = await codex('a', as('user-1', 'plus'))
  assert.ok(sameLogin(a, await codex('b', as('user-1', 'plus'))))
  assert.ok(!sameLogin(a, await codex('c', as('user-1', 'team'))), 'another workspace is another plan')
  assert.ok(!sameLogin(a, await codex('d', as('user-2', 'plus'))), 'a colleague in the same workspace is someone else')
  const key = await codex('e', { OPENAI_API_KEY: 'sk-one' })
  assert.ok(sameLogin(key, await codex('f', { OPENAI_API_KEY: 'sk-one' })) && !sameLogin(key, await codex('g', { OPENAI_API_KEY: 'sk-two' })))
  assert.ok(!JSON.stringify(key).includes('sk-one'))
  assert.ok(!sameLogin(undefined, undefined) && !sameLogin({}, {}) && !sameLogin({ org: 'x' }, { org: 'x' }))

  // Claude Code keeps who is signed in beside its usual folder, not inside it.
  const had = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }
  try {
    process.env.USERPROFILE = process.env.HOME = root
    delete process.env.CLAUDE_CONFIG_DIR
    mkdirSync(join(root, '.claude'))
    writeFileSync(join(root, '.claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'x' } }))
    writeFileSync(join(root, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'u', organizationUuid: 'o', emailAddress: 'Me@Example.com' } }))
    assert.deepEqual((await login({ kind: 'claude', dir: join(root, '.claude') })).who, { id: 'u', email: 'me@example.com', org: 'o' })
    const list = [{ id: 'claude-x', kind: 'claude' as const, name: 'x', dir: join(root, 'x'), added: 0 }]
    const before = loginStamp(list)
    assert.equal(loginStamp(list), before)
    utimesSync(join(root, '.claude', '.credentials.json'), new Date(2026, 0, 1), new Date(2026, 0, 1))
    assert.notEqual(loginStamp(list), before, 'a new sign in in the terminal is noticed')
  } finally {
    for (const [k, v] of Object.entries(had)) v === undefined ? delete process.env[k] : (process.env[k] = v)
  }
})

// Signing in again starts from an account that is signed in already. The old login must not pass
// for the new one, an unfinished try must not count, and the page is not opened a second time.
test('accounts: signing in again waits for the new login', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-signin-'))
  standIns(root, ['claude'])
  const { mkdirSync, utimesSync, writeFileSync } = await import('node:fs')
  const { login, SignIns } = await import('../electron/accounts')
  const { env, which } = await import('../electron/system')
  const dir = join(root, 'accounts', 'claude-work')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, '.credentials.json')
  writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: 'old', subscriptionType: 'max' } }))
  utimesSync(file, new Date(2026, 0, 1), new Date(2026, 0, 1))
  const account = { id: 'claude-work', kind: 'claude' as const, name: 'Work', dir, added: 0 }
  const bin = await which('claude')
  const run = async (extra: Record<string, string> = {}) => {
    const states: string[] = [], opened: string[] = []
    let ready = 0
    const last = await new Promise<{ state: string; plan?: string; url?: string }>((ok, no) => {
      const stop = setTimeout(() => no(new Error(`still ${states.at(-1)}`)), 15000)
      const signins = new SignIns((s) => {
        if (states.at(-1) !== s.state) states.push(s.state)
        if (s.state === 'done' || s.state === 'failed') { clearTimeout(stop); ok(s) }
      }, (u) => opened.push(u), () => { ready++ })
      env(extra).then((e) => signins.start(account, bin, e))
    })
    return { last, states, opened, ready }
  }
  const quit = await run({ FAKE_SIGNIN: 'quit' })
  assert.equal(quit.last.state, 'failed', 'a try that was not finished is not a sign in')
  assert.equal((await login(account)).plan, 'Max', 'and leaves the old login as it was')
  const again = await run()
  assert.deepEqual(again.states, ['starting', 'waiting', 'done'])
  assert.equal(again.last.plan, 'Pro', 'it is done with the new login, not the old one')
  assert.equal(again.ready, 1)
  assert.match(again.last.url!, /^https:\/\/signin\.test/, 'the page is there to open by hand')
  assert.deepEqual(again.opened, [], 'the tool opened it already')
})

// Removing an account deletes its own folder and nothing its shared folders point at.
test('accounts: remove never reaches into the main login', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-forget-'))
  const main = join(root, 'main-claude')
  process.env.CLAUDE_CONFIG_DIR = main
  try {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { accountId, forget, login, share } = await import('../electron/accounts')
    mkdirSync(join(main, 'skills', 'deploy'), { recursive: true })
    writeFileSync(join(main, 'skills', 'deploy', 'SKILL.md'), 'keep me')
    writeFileSync(join(main, 'CLAUDE.md'), 'my rules')
    writeFileSync(join(main, '.credentials.json'), '{"secret":true}')
    const data = join(root, 'data')
    const dir = join(data, 'accounts', 'claude-work')
    share('claude', dir)
    assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), 'my rules', 'instructions come along')
    assert.equal(readFileSync(join(dir, 'skills', 'deploy', 'SKILL.md'), 'utf8'), 'keep me', 'skills come along')
    assert.ok(!existsSync(join(dir, '.credentials.json')), 'the main login never does')
    assert.equal((await login({ kind: 'claude', dir })).signedIn, false)
    forget({ id: 'claude-work', kind: 'claude', name: 'Work', dir, added: 0 }, data)
    assert.ok(!existsSync(dir), 'the account folder is gone')
    assert.equal(readFileSync(join(main, 'skills', 'deploy', 'SKILL.md'), 'utf8'), 'keep me', 'the main login\'s skills are untouched')
    assert.ok(existsSync(join(main, '.credentials.json')))
    // A folder outside the accounts folder is never removed.
    forget({ id: 'x', kind: 'claude', name: 'X', dir: main, added: 0 }, data)
    assert.ok(existsSync(join(main, 'CLAUDE.md')))
    assert.equal(accountId('claude', 'Work', ['claude-work']), 'claude-work-2')
    assert.equal(accountId('claude', 'API', []), 'claude-api-account', 'never the API agent\'s id')
    assert.equal(accountId('codex', '  Side Project! ', []), 'codex-side-project')
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR
  }
})

// An agent can offer a flow once per room. Accepting the card creates it with the room's crew
// and folder, and never with full access, since a flow runs with nobody watching.
test('room: a flow is offered once and created from the card', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-offer-'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const made: unknown[] = []
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [], flow: (f) => { made.push(f); return { ...f, id: 'f1', on: true, created: 0, runs: [] } as never } })
  const room = engine.create({ crew: ['claude', 'codex'], workspace: root, studio: true })
  assert.equal(store.room(room.id)!.studio, true)
  const offer = (room: string, who: string, flow: unknown, why: string) => (engine as unknown as { offerFlow: (r: string, w: string, f: unknown, why: string, ctx: unknown) => string }).offerFlow(room, who, flow, why, { gen: 0, hops: { n: 0 } })
  const flow = { name: 'Weekly competitor check', steps: [{ text: 'Check what changed on the three competitor sites since {{last}}' }], every: 'week', at: '09:00', day: 1 }
  assert.match(offer(room.id, 'claude', flow, 'Saves the Monday check'), /Offered/)
  assert.match(offer(room.id, 'claude', flow, 'Again'), /already offered/)
  const cards = store.events(room.id).filter((e) => e.kind === 'decide')
  assert.equal(cards.length, 1)
  engine.decide(room.id, cards[0].id, 0, 'full')
  assert.equal(made.length, 1)
  assert.deepEqual({ ...(made[0] as object), steps: undefined }, { name: 'Weekly competitor check', steps: undefined, every: 'week', at: '09:00', day: 1, crew: ['claude', 'codex'], workspace: root, access: 'workspace', pack: undefined })
  assert.ok(store.events(room.id).some((e) => e.kind === 'note' && /Created the flow/.test(e.text)))
  engine.setStudio(room.id, false)
  assert.equal(store.room(room.id)!.studio, undefined)
  store.flush()
})

// Checkpoints leave out build output and very large files, and a stage that fails stops the
// checkpoint, so a rewind never runs without a true copy of the folder first.
test('checkpoints: skip heavy files and refuse to rewind on a failed stage', async () => {
  const { mkdirSync, readdirSync, truncateSync, writeFileSync } = await import('node:fs')
  const { execFileSync } = await import('node:child_process')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-snapcap-'))
  const work = join(root, 'work')
  mkdirSync(join(work, 'dist'), { recursive: true })
  writeFileSync(join(work, 'app.js'), 'one')
  writeFileSync(join(work, 'dist', 'app.min.js'), 'built')
  // Sparse, so the test takes no real disk space.
  writeFileSync(join(work, 'clip.mov'), '')
  truncateSync(join(work, 'clip.mov'), 26 << 20)
  const { Snapshots } = await import('../electron/snap')
  const snaps = new Snapshots(join(root, 'snaps'))
  const first = await snaps.take(work, 'first')
  assert.ok(first)
  const [repo] = readdirSync(join(root, 'snaps'))
  const git = (...args: string[]) => execFileSync('git', args, { env: { ...process.env, GIT_DIR: join(root, 'snaps', repo), GIT_WORK_TREE: work }, cwd: work }).toString()
  assert.deepEqual(git('ls-tree', '-r', '--name-only', first!.ref).trim().split('\n'), ['app.js'])

  writeFileSync(join(work, 'app.js'), 'two')
  writeFileSync(join(root, 'snaps', repo, 'index.lock'), '')
  assert.equal(await snaps.take(work, 'locked'), null, 'a stage that fails is not committed')
  await assert.rejects(snaps.restore(work, first!.ref), /nothing was changed/)
  assert.equal(readFileSync(join(work, 'app.js'), 'utf8'), 'two')
})

// Older versions put each checkpoint on top of the one before. Build that exact shape quickly,
// pack it, and reopen two rooms sharing the folder with the old room-list format.
test('checkpoints: expired history goes, but a second room and old Undo links still restore', async () => {
  const { execFileSync } = await import('node:child_process')
  const { Engine } = await import('../electron/room/engine')
  const { Store } = await import('../electron/store')
  const { Snapshots } = await import('../electron/snap')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-reclaim-'))
  const work = join(root, 'work'), dir = join(root, 'data'), file = join(work, 'page.txt')
  mkdirSync(work)
  const snaps = new Snapshots(join(root, 'snapshots'))
  const repo = snaps['repo'](work)
  mkdirSync(repo, { recursive: true })
  const git = (args: string[], input?: string) => execFileSync('git', args, {
    cwd: work, env: { ...process.env, GIT_DIR: repo, GIT_WORK_TREE: work }, input, encoding: 'utf8', windowsHide: true,
  }).trim()
  git(['init', '-q', '-b', 'main'])
  git(['config', 'user.name', 'Wolfpack'])
  git(['config', 'user.email', 'checkpoints@wolfpack.local'])
  git(['fast-import', '--quiet'], Array.from({ length: 64 }, (_, i) =>
    `commit refs/heads/main\ncommitter Wolfpack <checkpoints@wolfpack.local> ${1700000000 + i} +0000\ndata 3\nold\nM 100644 inline page.txt\ndata ${String(i).length}\n${i}\n\n`
  ).join(''))
  git(['gc', '--prune=now'])
  const ids = git(['rev-list', '--reverse', 'HEAD']).split('\n')
  assert.equal(ids.length, 64)
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const hooks = { emit: () => {}, notify: () => {}, packs: () => [] }
  const old = new Store(dir, plain)
  const maker = new Engine(old, hooks)
  const a = maker.create({ workspace: work, crew: ['claude'] })
  const b = maker.create({ workspace: work, crew: ['claude'] })
  const point = (i: number) => ({ ref: ids[i], event: `e${i}`, at: i })
  a.checkpoints = ids.slice(4).map((_, i) => point(i + 4))
  b.checkpoints = [point(1), point(4)]
  b.archived = true
  old.append(a.id, { kind: 'note', id: 'old', text: 'Before rewind', at: 100, undo: ids[2] })
  old.flush()
  writeFileSync(join(dir, 'rooms.json'), JSON.stringify([a, b].map(({ log, ...m }) => m)))

  const store = new Store(dir, plain)
  await store.indexRooms()
  const engine = new Engine(store, hooks, undefined, snaps)
  // Interrupt migration when the old branch is about to be retired. Even now the old ids
  // have to work, and running the sweep again must finish the same job.
  const lock = join(repo, 'refs', 'heads', 'main.lock')
  writeFileSync(lock, 'busy')
  try {
    await engine.sweep()
    assert.equal(git(['show', ids[4] + ':page.txt']), '4')
    assert.equal(git(['show', ids[2] + ':page.txt']), '2')
    assert.equal(git(['rev-parse', 'HEAD']), ids[63])
  } finally { rmSync(lock) }
  await engine.sweep()
  assert.equal(git(['rev-list', '--all', '--count']), '62', 'a restart reclaims the two unlisted checkpoints')
  writeFileSync(file, 'today')
  await engine['checkpoint'](a.id, 'today', 'workspace')
  // The turn does not wait for the tidying, which holds the folder's lock while it runs.
  await snaps['serial'](work, async () => {})
  const kept = store.room(a.id)!.checkpoints!
  assert.equal(kept.length, 60)
  const newest = kept.at(-1)!.ref
  assert.doesNotMatch(git(['cat-file', '-p', newest]), /^parent /m, 'a new checkpoint holds no earlier one')
  const present = (refs: string[]) => git(['cat-file', '--batch-check=%(objecttype)'], refs.join('\n') + '\n').split('\n').map((s) => s === 'commit')
  assert.deepEqual(present(ids), ids.map((_, i) => i !== 0 && i !== 3), 'only obsolete commits were collected, even from a pack')
  assert.equal(git(['fsck', '--full', '--no-reflogs']), '')
  assert.equal(readFileSync(file, 'utf8'), 'today', 'pruning touches no project files')
  await engine.rewind(b.id, { event: 'e4' })
  assert.equal(readFileSync(file, 'utf8'), '4')
  const undo = await engine.rewind(a.id, { ref: ids[2] })
  assert.equal(readFileSync(file, 'utf8'), '2')
  await engine['checkpoint'](a.id, 'tomorrow', 'workspace')
  await snaps['serial'](work, async () => {})
  assert.deepEqual(present([ids[5], ids[6], ids[1], ids[4], newest, undo.undo]), [false, true, true, true, true, true])
  await engine.rewind(a.id, { ref: undo.undo })
  assert.equal(readFileSync(file, 'utf8'), '4')
  engine.remove(b.id)
  await snaps.changed(work, newest) // waits behind the removal in the same folder
  assert.deepEqual(present([ids[1], ids[4], ids[2], newest]), [false, false, true, true])
  await engine.rewind(a.id, { event: 'e6' })
  assert.equal(readFileSync(file, 'utf8'), '6')
  store.flush()
})

test('sweep: a failed room-list save cannot discard even the last room’s rewind', async () => {
  const { Engine } = await import('../electron/room/engine')
  const { Store } = await import('../electron/store')
  const { Snapshots } = await import('../electron/snap')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-savepoints-')), dir = join(root, 'data')
  const work = join(root, 'work'), file = join(work, 'page.txt')
  mkdirSync(work)
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const hooks = { emit: () => {}, notify: () => {}, packs: () => [] }
  const snaps = new Snapshots(join(root, 'snapshots'))
  const store = new Store(dir, plain)
  const engine = new Engine(store, hooks, undefined, snaps)
  const room = engine.create({ workspace: work, crew: ['claude'] })
  writeFileSync(file, 'saved')
  await engine['checkpoint'](room.id, 'first', 'workspace')
  store.flush()
  writeFileSync(file, 'changed')
  const blocked = join(dir, `rooms.json.${process.pid}.tmp`)
  mkdirSync(blocked)
  try {
    engine.remove(room.id)
    await snaps['serial'](work, async () => {})
    rmSync(blocked, { recursive: true })
    const again = new Store(dir, plain)
    const rebooted = new Engine(again, hooks, undefined, snaps)
    assert.ok(again.room(room.id), 'the saved list still includes this room')
    await rebooted.rewind(room.id, { event: 'first' })
    assert.equal(readFileSync(file, 'utf8'), 'saved')
    again.flush()
  } finally {
    rmSync(blocked, { recursive: true, force: true })
    store.flush()
  }
})

test('sweep: startup yields between folders without holding a lock for every old room', async () => {
  const { Engine } = await import('../electron/room/engine')
  const { Store } = await import('../electron/store')
  const { Snapshots } = await import('../electron/snap')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-sweep-'))
  const store = new Store(join(root, 'data'), { seal: (t) => t, open: (t) => t })
  const snaps = new Snapshots(join(root, 'snapshots'))
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, undefined, snaps)
  for (let i = 0; i < 120; i++) engine.create({ workspace: join(root, String(i)), crew: ['claude'] })
  store.flush()
  let ticks = 0, on = true
  const spin = () => { ticks++; if (on) setImmediate(spin) }
  setImmediate(spin)
  try { await engine.sweep() } finally { on = false }
  assert.ok(ticks > 10, `only ${ticks} turns for the window while sweeping 120 folders`)
  assert.equal(snaps['locks'].size, 0)
})

test('sweep: a moved room and an Undo still being written both keep their checkpoints', async () => {
  const { execFileSync } = await import('node:child_process')
  const { Engine } = await import('../electron/room/engine')
  const { Store } = await import('../electron/store')
  const { Snapshots } = await import('../electron/snap')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-overlap-')), work = join(root, 'work')
  mkdirSync(work)
  const file = join(work, 'page.txt')
  const store = new Store(join(root, 'data'), { seal: (t) => t, open: (t) => t })
  const snaps = new Snapshots(join(root, 'snapshots'))
  let started = () => {}, release = () => {}
  const canvas = new Promise<void>((ok) => { started = ok })
  const hold = new Promise<void>((ok) => { release = ok })
  const engine = new Engine(store, {
    emit: () => {}, notify: () => {}, packs: () => [],
    canvas: { tools: () => [], mark() {}, fork() {}, remove() {}, back: async () => { started(); await hold; return '' } },
  }, undefined, snaps)
  const [a, b] = [1, 2].map(() => engine.create({ workspace: work, crew: ['claude'] }))
  writeFileSync(file, 'original')
  await Promise.all([engine['checkpoint'](a.id, 'first', 'workspace'), engine['checkpoint'](b.id, 'second', 'workspace')])
  store.flush()

  // Simulate an interrupted migration. One listed commit exists only by its original hash.
  const repo = snaps['repo'](work)
  execFileSync('git', ['--git-dir', repo, 'update-ref', '-d', 'refs/wolfpack/' + b.checkpoints![0].ref], { windowsHide: true })
  engine.setWorkspace(b.id, root)
  engine.remove(a.id)
  await snaps['serial'](work, async () => {})
  engine.setWorkspace(b.id, work)
  const other = join(root, 'other')
  mkdirSync(other)
  const third = engine.create({ workspace: other, crew: ['claude'] })
  await engine['checkpoint'](third.id, 'third', 'workspace')
  assert.ok(existsSync(snaps['repo'](other)))
  writeFileSync(file, 'before rewind')
  const rewinding = engine.rewind(b.id, { event: 'second' })
  await Promise.race([canvas, rewinding])
  try {
    engine.remove(third.id)
    await snaps['serial'](other, async () => {})
    assert.ok(!existsSync(snaps['repo'](other)), 'a rewind does not prevent cleanup of an unrelated folder')
    await engine.sweep()
  } finally { release() }
  const { undo } = await rewinding
  assert.equal(readFileSync(file, 'utf8'), 'original')
  await engine.sweep()
  await engine.rewind(b.id, { ref: undo })
  assert.equal(readFileSync(file, 'utf8'), 'before rewind')
  const { renameSync } = await import('node:fs')
  renameSync(work, join(root, 'moved'))
  engine.remove(b.id)
  await snaps['serial'](work, async () => {})
  assert.ok(!existsSync(repo), 'the folder can go once the last room really went')
  assert.equal(readFileSync(join(root, 'moved', 'page.txt'), 'utf8'), 'before rewind')
  store.flush()
})

// A long running app does not keep every log it ever read. Rooms nobody has open and nothing works
// in are let go once many were read, the longest unused first, and read again whole when wanted.
test('logs: only rooms open or at work stay in memory once many were read', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-logs-'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  const rooms = Array.from({ length: 50 }, (_, i) => engine.create({ crew: ['claude'], workspace: root, name: `Room ${i}` }).id)
  for (const id of rooms) engine['add'](id, { kind: 'note', text: `A note in ${id}` })
  const first = store.events(rooms[0])
  for (const id of rooms) store.events(id)
  const again = store.events(rooms[0])
  assert.notEqual(again, first, 'a room nobody had open for long was let go')
  assert.deepEqual(again, first, 'and is read again whole')

  // Open in a window, or at work: kept however many others are read meanwhile.
  const [shown, working] = rooms
  store.keep((id) => id === shown)
  let release = () => {}
  const hold = new Promise<void>((ok) => { release = ok })
  void engine['enqueue'](working, () => hold)
  const held = { shown: store.events(shown), working: store.events(working) }
  for (const id of rooms.slice(2)) store.events(id)
  const last = store.events(rooms.at(-1)!)
  assert.equal(store.events(shown), held.shown, 'a room open in a window keeps its log')
  assert.equal(store.events(working), held.working, 'a room at work keeps the log its turn reads')
  assert.equal(store.events(rooms.at(-1)!), last, 'one read lately stays')
  release()
  await engine.idle(working)
  for (const id of rooms.slice(2)) store.events(id)
  assert.notEqual(store.events(working), held.working, 'once its work is done, its log can go too')

  // A log that could not be written must not disappear while the app waits to retry it.
  const blocked = engine.create({ crew: ['claude'], workspace: root }).id
  const path = join(root, 'data', 'rooms', `${blocked}.jsonl`)
  mkdirSync(path)
  try {
    engine['add'](blocked, { kind: 'note', text: 'Not on disk yet' })
    for (const id of rooms) store.events(id)
    assert.equal(store.events(blocked).length, 1)
  } finally {
    rmSync(path, { recursive: true })
    store.flush()
  }
  assert.match(readFileSync(path, 'utf8'), /Not on disk yet/)
})

// Search looks through every room without holding up the window: other work goes on between the
// rooms. It finds what reading every log whole found: the words as they were typed, quotes and
// backslashes too, in any case, only in what was said, asked, answered or run, at most 40 hits.
test('search: every room is looked through without holding up the thread', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-search-'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const hooks = { emit: () => {}, notify: () => {}, packs: () => [] }
  const before = new Store(join(root, 'data'), plain)
  const maker = new Engine(before, hooks)
  const rooms = Array.from({ length: 30 }, (_, i) => maker.create({ crew: ['claude'], workspace: root, name: `Room ${i}` }).id)
  type Entry<E = Event> = E extends Event ? Omit<E, 'at'> : never
  const put = (room: string, e: Entry) => before.append(room, { at: 1000, ...e })
  rooms.forEach((room, i) => put(room, { id: `w${i}`, kind: 'you', text: `Word number ${i} of many` }))
  put(rooms[3], { id: 'q', kind: 'you', text: 'Please say "Hello, World" twice' })
  put(rooms[3], { id: 'p', kind: 'say', who: 'claude', text: 'Saved it to C:\\Users\\me\\notes.md', acts: [{ t: 'cmd', command: 'npm test', exit: 0, out: 'a hidden word in the output' }] })
  put(rooms[4], { id: 'r', kind: 'run', who: 'you', command: 'npm run lint -- --fix', cwd: root, verdict: { kind: 'read', decision: 'allow', reason: '' }, code: 0, ms: 1, out: '', how: 'ran' })
  put(rooms[5], { id: 'h', kind: 'hands', from: 'claude', to: 'grok', ask: 'What do people say?', answer: 'Mostly kind things', acts: [], via: 'tool' })
  for (let i = 0; i < 45; i++) put(rooms[6], { id: `m${i}`, kind: 'you', text: `marmalade ${i}` })
  before.flush()

  // Started again: no log is in memory.
  const store = new Store(join(root, 'data'), plain)
  const engine = new Engine(store, hooks)
  let ticks = 0, on = true
  const spin = () => { ticks++; if (on) setImmediate(spin) }
  setImmediate(spin)
  const hits = await engine.search('say "HELLO, world"')
  on = false
  assert.ok(ticks >= rooms.length - 1, `the thread was free ${ticks} times while ${rooms.length} rooms were looked through`)
  assert.deepEqual(hits, [{ room: rooms[3], roomName: 'Room 3', event: 'q', text: 'Please say "Hello, World" twice' }])
  assert.deepEqual((await engine.search('c:\\users\\ME')).map((h) => h.event), ['p'])
  assert.deepEqual(await engine.search('hidden word'), [], 'what a command printed is not searched')
  assert.deepEqual((await engine.search('RUN LINT')).map((h) => [h.event, h.text]), [['r', 'npm run lint -- --fix']])
  assert.deepEqual((await engine.search('kind things')).map((h) => h.event), ['h'])
  assert.deepEqual((await engine.search('room 2')).map((h) => h.text), ['Room 2', 'Room 20', 'Room 21', 'Room 22', 'Room 23', 'Room 24', 'Room 25', 'Room 26', 'Room 27', 'Room 28', 'Room 29'])
  const many = await engine.search('marmalade')
  assert.deepEqual([many.length, many[0].event, many.at(-1)!.event], [40, 'm0', 'm39'])
  assert.deepEqual(await engine.search('x'), [], 'one letter finds nothing')
  assert.equal(store['logs'].size, 0, 'search leaves the room cache alone')
  const underway = engine.search('word number 29')
  store.remove(rooms[29])
  assert.deepEqual(await underway, [], 'a deleted room cannot turn up during a search')
  for (let i = 30; i < 50; i++) engine.create({ crew: ['claude'], workspace: root, name: `Room ${i}` })
  assert.equal((await engine.search('room ')).length, 40, 'room names count towards the limit too')
  store.flush()
})

// The room list after a start says which rooms wait for the person from what each room keeps,
// without reading their logs. A room that moved on since, in an older version say, is read again.
test('rooms: after a start the list knows which rooms wait without reading a log', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-waits-'))
  const { renameSync } = await import('node:fs')
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const hooks = { emit: () => {}, notify: () => {}, packs: () => [] }
  const dir = join(root, 'data')
  const store = new Store(dir, plain)
  const engine = new Engine(store, hooks)
  const asks = engine.create({ crew: ['claude'], workspace: root }).id
  const calm = engine.create({ crew: ['claude'], workspace: root }).id
  engine['add'](asks, { kind: 'decide', text: 'Which database?', options: [{ label: 'SQLite', action: { type: 'accept' } }, { label: 'Postgres', action: { type: 'accept' } }] })
  engine['add'](asks, { kind: 'note', text: 'Waiting for the person' })
  engine['add'](calm, { kind: 'note', text: 'Done' })
  const waits = (e: InstanceType<typeof Engine>) => Object.fromEntries(e.summaries().map((r) => [r.id, r.waiting]))
  assert.deepEqual(waits(engine), { [asks]: true, [calm]: false })
  store.flush()

  // The logs are out of reach: only what the rooms keep can tell.
  const log = (id: string) => join(dir, 'rooms', `${id}.jsonl`)
  for (const id of [asks, calm]) renameSync(log(id), join(root, `${id}.jsonl`))
  assert.deepEqual(waits(new Engine(new Store(dir, plain), hooks)), { [asks]: true, [calm]: false })
  for (const id of [asks, calm]) renameSync(join(root, `${id}.jsonl`), log(id))

  // An older version answered it, which moves the room on without a word about what waits.
  const decide = readFileSync(log(asks), 'utf8').split('\n').map((l) => l && JSON.parse(l)).find((e) => e?.kind === 'decide')
  writeFileSync(log(asks), readFileSync(log(asks), 'utf8') + JSON.stringify({ id: 'answered', at: Date.now() + 5000, kind: 'chose', ref: decide.id, label: 'SQLite' }) + '\n')
  const list = JSON.parse(readFileSync(join(dir, 'rooms.json'), 'utf8'))
  list.find((m: { id: string }) => m.id === asks).updated = Date.now() + 5000
  writeFileSync(join(dir, 'rooms.json'), JSON.stringify(list))
  const older = new Store(dir, plain)
  assert.deepEqual(waits(new Engine(older, hooks)), { [asks]: false, [calm]: false })
  older.flush()

  // Simulate an interrupted write after the event reached disk but before the room list did.
  // An old room with no summary is indexed in the same pass, without caching either log.
  const current = JSON.parse(readFileSync(join(dir, 'rooms.json'), 'utf8'))
  delete current.find((m: { id: string }) => m.id === calm).log
  writeFileSync(join(dir, 'rooms.json'), JSON.stringify(current))
  writeFileSync(log(asks), readFileSync(log(asks), 'utf8') + JSON.stringify({ ...decide, id: 'later' }) + '\n')
  const migrated = new Store(dir, plain)
  await migrated.indexRooms()
  assert.equal(migrated['logs'].size, 0)
  assert.deepEqual(waits(new Engine(migrated, hooks)), { [asks]: true, [calm]: false })
  migrated.flush()
  const restarted = new Store(dir, plain)
  restarted.scan = async () => assert.fail('indexed every room on the next launch')
  await restarted.indexRooms()
  restarted.peek = () => assert.fail('read a log for the room list')
  assert.deepEqual(waits(new Engine(restarted, hooks)), { [asks]: true, [calm]: false })
})

// A start looks at every room for one a limit stopped, from the end of its log only: a long last
// line and one cut off by a crash are read right, a room that ended in an error is left alone.
test('rooms: a start finds the rooms a limit stopped from the end of their logs', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-stuck-'))
  const { appendFileSync } = await import('node:fs')
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const hooks = { emit: () => {}, notify: () => {}, packs: () => [] }
  const dir = join(root, 'data')
  const store = new Store(dir, plain)
  const engine = new Engine(store, hooks)
  const wall = { kind: 'wall' as const, from: 'claude', to: '', reason: 'hit its limit', until: Date.now() + 3600e3, access: 'plan' as const }
  const long = 'x'.repeat(300 << 10)
  const [limited, afterLong, longWall, longLast, broke, torn] = Array.from({ length: 6 }, () => engine.create({ crew: ['claude'], workspace: root }).id)
  engine['add'](limited, wall)
  engine['add'](afterLong, { kind: 'say', who: 'claude', text: long, acts: [] })
  engine['add'](afterLong, wall)
  engine['add'](longWall, { ...wall, reason: `hit its limit ${long}` })
  engine['add'](longLast, wall)
  engine['add'](longLast, { kind: 'say', who: 'claude', text: long, acts: [] })
  engine['add'](broke, { ...wall, reason: 'broke', until: undefined })
  engine['add'](torn, wall)
  store.flush()
  appendFileSync(join(dir, 'rooms', `${torn}.jsonl`), '{"id":"half","kind":"say","te')

  const reopened = new Store(dir, plain)
  const again = new Engine(reopened, hooks)
  again.recoverResumes()
  assert.equal(reopened['logs'].size, 0, 'looking for limit stops keeps no room logs')
  const armed = again['retries']
  assert.deepEqual([...armed.keys()].sort(), [limited, afterLong, longWall].sort())
  for (const id of armed.keys()) again.stop(id)
})

// A limit partway through hands the task on with what was written so far, and a turn that failed
// before any text still leaves its commands in the room.
test('room: a reply cut off by a limit is carried on, and failed turns keep their acts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-cut-'))
  standIns(root, ['claude', 'codex'])
  process.env.FAKE_LOG = join(root, 'calls.jsonl')
  process.env.FAKE_SCRIPT = 'cut'
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  try {
    const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
    const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
    await engine.refresh()
    store.saveSettings({ route: 'order' })
    const room = engine.create({ crew: ['codex', 'claude'], workspace: root })
    engine.send(room.id, 'Build and deploy the site', 'workspace')
    await engine.idle(room.id)
    const events = store.events(room.id)
    assert.deepEqual(events.slice(0, 3).map((e) => e.kind), ['you', 'say', 'wall'])
    const cut = events[1] as Extract<typeof events[number], { kind: 'say' }>
    assert.match(cut.text, /deploy the$/)
    const calls = readFileSync(process.env.FAKE_LOG!, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(calls[1].name, 'claude')
    // Claude reads Codex's half reply as a line of the room, after the message, and is told to
    // carry on from it; it is not quoted to it a second time.
    assert.match(calls[1].input, /Person: Build and deploy the site\n\nCodex: Built it\. Next I will deploy the[\s\S]*hit its usage limit partway; its reply so far is above/)
    assert.equal(calls[1].input.split('Next I will deploy the').length - 1, 1)

    delete store.spent.codex
    process.env.FAKE_QUIET = '1'
    const quiet = engine.create({ crew: ['codex', 'claude'], workspace: root })
    engine.send(quiet.id, 'Build it', 'workspace')
    await engine.idle(quiet.id)
    const log = store.events(quiet.id)
    const acts = log[1] as Extract<typeof log[number], { kind: 'say' }>
    assert.equal(acts.kind, 'say')
    assert.equal(acts.text, '')
    assert.ok(acts.acts.some((a) => a.t === 'cmd' && a.command === 'npm run build'), 'the build Codex ran is on the record')
    assert.equal(log[2].kind, 'wall')
    store.flush()
  } finally {
    delete process.env.FAKE_SCRIPT
    delete process.env.FAKE_QUIET
  }
})

// A turn that hits a limit or is stopped ends without the CLI saying what it used. Its own log has
// it, and it counts in the ledger and in the room.
test('room: turns that never report what they used are counted from the log', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-uncounted-'))
  standIns(root, ['claude', 'codex'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  process.env.FAKE_SCRIPT = 'cut'
  process.env.FAKE_QUIET = '1'
  const had = [process.env.CODEX_HOME, process.env.CLAUDE_CONFIG_DIR]
  process.env.CODEX_HOME = join(root, 'codex')
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  try {
    const soon = (ms: number) => new Date(Date.now() + ms).toISOString()
    mkdirSync(join(root, 'codex', 'sessions'), { recursive: true })
    mkdirSync(join(root, 'claude', 'projects', 'p'), { recursive: true })
    writeFileSync(join(root, 'codex', 'sessions', 'rollout-thread-1.jsonl'), [
      { timestamp: soon(100), type: 'event_msg', payload: { type: 'task_started' } },
      { timestamp: soon(101), type: 'turn_context', payload: { model: 'gpt-6-sol' } },
      { timestamp: soon(102), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 5000, cached_input_tokens: 4000, output_tokens: 300 } } } },
    ].map((o) => JSON.stringify(o)).join('\n'))
    const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
    const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
    await engine.refresh()
    store.saveSettings({ route: 'order' })
    const room = engine.create({ crew: ['codex', 'claude'], workspace: root })
    engine.send(room.id, 'Build it', 'workspace')
    await engine.idle(room.id)
    const cut = store.events(room.id)[1] as Extract<Event, { kind: 'say' }>
    assert.deepEqual([cut.usage?.input, cut.usage?.cached, cut.usage?.output], [1000, 4000, 300], 'the turn that hit the limit')
    assert.ok(store.totals().week.codex.cost > 0)

    // Stopped before it wrote a word: no message carries what it used, so the room does.
    delete process.env.FAKE_SCRIPT
    delete process.env.FAKE_QUIET
    process.env.FAKE_DELAY = '400'
    const solo = engine.create({ crew: ['claude'], workspace: root })
    writeFileSync(join(root, 'claude', 'projects', 'p', 'claude-session.jsonl'), JSON.stringify({ type: 'assistant', timestamp: soon(60e3), requestId: 'r1', message: { id: 'm1', model: 'claude-sonnet-5-5', usage: { input_tokens: 40, output_tokens: 10, cache_read_input_tokens: 2000 } } }) + '\n')
    const before = store.totals().week.claude?.cached ?? 0
    rmSync(log, { force: true })
    engine.send(solo.id, 'Fix the login bug', 'workspace')
    await waitForCall(log)
    await new Promise((r) => setTimeout(r, 200))
    engine.stop(solo.id)
    await engine.idle(solo.id)
    assert.equal((store.totals().week.claude?.cached ?? 0) - before, 2000)
    const said = store.events(solo.id).find((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }> | undefined
    assert.equal(said?.usage?.cached ?? store.room(solo.id)!.aside?.claude.tokens, said ? 2000 : 2050)
    store.flush()
  } finally {
    for (const [i, k] of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR'].entries()) had[i] === undefined ? delete process.env[k] : (process.env[k] = had[i])
  }
})

// A local model leads and calls a crewmate. The stand-in Ollama answers with an ask line, first
// plain and then dressed up the way small models write it; both must reach the crewmate.
test('room: an Ollama main agent calls a crewmate', async () => {
  const { createServer } = await import('node:http')
  const { PROVIDERS } = await import('../electron/agents/http')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-ollama-'))
  standIns(root, ['grok'])

  let ask = '@grok: what is trending today?'
  const bodies: any[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (b) => (body += b))
    req.on('end', () => {
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'tiny:1b' }] }))
      if (req.url === '/api/show') return res.end(JSON.stringify({ model_info: { 'llama.context_length': 8192 } }))
      const o = JSON.parse(body)
      bodies.push(o)
      // Once the crewmate's answer is in the conversation, the model wraps up.
      const answered = JSON.stringify(o.messages).includes('answering')
      const text = answered ? 'Grok says it is done.' : `Let me ask.\n${ask}`
      res.write(JSON.stringify({ message: { content: text } }) + '\n')
      res.end(JSON.stringify({ done: true, prompt_eval_count: 10, eval_count: 5 }) + '\n')
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const base = PROVIDERS.ollama.base
  PROVIDERS.ollama.base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`
  try {
    const { Store } = await import('../electron/store')
    const { Engine } = await import('../electron/room/engine')
    const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
    const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
    const agents = await engine.refresh()
    assert.ok(agents.find((a) => a.id === 'ollama')?.ready, 'the stand-in Ollama counts as ready')
    store.saveSettings({ route: 'order' })

    for (const line of ['@grok: what is trending today?', '- **@grok:** what is trending today?', '> `@grok`: what is trending today?', '### @Grok: what is trending today?']) {
      ask = line
      const room = engine.create({ crew: ['ollama', 'grok'], workspace: root })
      engine.send(room.id, 'Find out what is trending', 'workspace')
      await engine.idle(room.id)
      const hands = store.events(room.id).find((e) => e.kind === 'hands')
      assert.ok(hands && hands.kind === 'hands' && hands.to === 'grok' && hands.from === 'ollama', `"${line}" reaches grok`)
      assert.ok(hands.answer, 'and grok answers')
    }
    assert.equal(bodies[0].options?.num_ctx, 8192, 'Ollama is asked for a window that fits, capped at the model')
  } finally {
    PROVIDERS.ollama.base = base
    server.close()
  }
})

// Claude Code's cost and per model rows run on across resumes. Each turn is recorded on its own,
// and a restart of Wolfpack neither loses the count nor sends the session its rules again.
test('room: resumed turns are counted once each, across a restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-meter-'))
  standIns(root, ['claude'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  process.env.FAKE_RUNNING = join(root, 'running.json')

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const plain = { seal: (t: string) => t, open: (t: string) => t }
  const open = async () => {
    const store = new Store(join(root, 'data'), plain)
    const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
    await engine.refresh()
    return { store, engine }
  }
  try {
    let { store, engine } = await open()
    const room = engine.create({ crew: ['claude'], workspace: root })
    for (const text of ['Fix the login bug', 'Now the signup form']) {
      engine.send(room.id, text, 'workspace')
      await engine.idle(room.id)
    }
    store.flush()
    ;({ store, engine } = await open())
    engine.send(room.id, 'And the footer', 'workspace')
    await engine.idle(room.id)
    store.flush()

    const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(calls.length, 3)
    assert.ok(calls[0].input.includes('How the room works'), 'a new session gets the protocol')
    assert.ok(calls[2].args.includes('--resume'), 'the session survives the restart')
    assert.ok(!calls[1].input.includes('How the room works') && !calls[2].input.includes('How the room works'), 'and is not sent its rules again')

    const turns = store.events(room.id).flatMap((e) => (e.kind === 'say' && e.usage ? [e.usage] : []))
    assert.deepEqual(turns.map((u) => Math.round(u.cost * 100)), [1, 1, 1], 'each turn costs what it cost')
    assert.deepEqual(turns.map((u) => u.cached), [14200, 14200, 14200])
    assert.equal(store.room(room.id)?.meters?.claude.rows['claude-sonnet-5-5'][2], 42600, 'the session total is kept with the room')
    const week = store.totals().week.claude
    assert.ok(Math.abs(week.cost - 0.03) < 1e-9, `the ledger adds up to the session's cost, got ${week.cost}`)
    assert.equal(week.cached, 42600)
    // What the reads saved at Sonnet 5.5's rates, $2 in and $0.10 a cached read, once per turn.
    assert.ok(Math.abs((week.gross ?? 0) - (3 * 14200 * 1.9) / 1e6) < 1e-9, `${week.gross}`)
  } finally {
    delete process.env.FAKE_RUNNING
  }
})

// A local model works in the room's folder with tools: it reads, edits and runs, the room shows
// each step on its turn, and the room's mode holds: Ask puts the edit to the person, Plan refuses it.
test('room: an Ollama agent reads, edits and runs in the folder, under the room\'s mode', async () => {
  const { createServer } = await import('node:http')
  const { PROVIDERS } = await import('../electron/agents/http')
  const { answer } = await import('../electron/shell')
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-ollama-tools-'))
  const work = join(root, 'work')
  mkdirSync(work)
  writeFileSync(join(work, 'sum.js'), 'console.log(1 + 1)\n')

  const call = (name: string, args: unknown) => ({ message: { content: '', tool_calls: [{ function: { name, arguments: args } }] } })
  let script: unknown[] = []
  const bodies: any[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (b) => (body += b))
    req.on('end', () => {
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'coder:27b' }] }))
      if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['completion', 'tools'], model_info: { 'llama.context_length': 32768 } }))
      bodies.push(JSON.parse(body))
      res.write(JSON.stringify(script.shift() ?? { message: { content: 'Nothing more to do.' } }) + '\n')
      res.end(JSON.stringify({ done: true, prompt_eval_count: 10, eval_count: 5 }) + '\n')
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const base = PROVIDERS.ollama.base
  PROVIDERS.ollama.base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`
  try {
    const { Store } = await import('../electron/store')
    const { Engine } = await import('../electron/room/engine')
    const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
    const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
    await engine.refresh()
    store.saveSettings({ route: 'order' })

    const room = engine.create({ crew: ['ollama'], workspace: work })
    script = [call('read_file', { path: 'sum.js' }), call('edit_file', { path: 'sum.js', find: '1 + 1', replace: '2 + 2' }), call('run_command', { command: 'node sum.js' }), { message: { content: 'It prints 4 now. I ran it.' } }]
    engine.send(room.id, 'Make sum.js print 4', 'workspace')
    await engine.idle(room.id)
    const said = store.events(room.id).find((e) => e.kind === 'say')
    assert.ok(said && said.kind === 'say')
    assert.equal(said.text, 'It prints 4 now. I ran it.')
    assert.deepEqual(said.acts.map((a) => (a.t === 'cmd' ? `${a.command} -> ${a.exit}` : a.t === 'edit' ? `edit ${a.path}` : a.t === 'tool' ? `${a.name} ${a.detail}` : a.t)), ['read_file sum.js', 'edit sum.js', 'node sum.js -> 0'])
    assert.equal(readFileSync(join(work, 'sum.js'), 'utf8'), 'console.log(2 + 2)\n')
    assert.ok(!bodies[0].messages[0].content.includes('cannot read files'), 'the model is no longer told it has no hands')
    assert.match(bodies[0].messages[0].content, /through your tools: list_directory, read_file/)

    // Ask: the edit waits in the room until the person says yes.
    const asking = engine.create({ crew: ['ollama'], workspace: work })
    script = [call('write_file', { path: 'note.md', content: 'hello' }), { message: { content: 'Wrote the note.' } }]
    engine.send(asking.id, 'Write a note', 'ask')
    let waited: { id: string; command: string } | undefined
    for (let i = 0; i < 100 && !waited; i++) { await new Promise((r) => setTimeout(r, 30)); waited = engine.live(asking.id).runs.find((r) => r.state === 'asking') }
    assert.equal(waited?.command, 'Create note.md')
    assert.ok(!existsSync(join(work, 'note.md')), 'nothing is written before the yes')
    assert.equal(engine.summaries().find((r) => r.id === asking.id)?.waiting, true)
    answer(waited!.id, 'once')
    await engine.idle(asking.id)
    assert.equal(readFileSync(join(work, 'note.md'), 'utf8'), 'hello')
    const stood = (id: string) => (store.events(id).findLast((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }>).waits
    assert.ok(stood(asking.id)?.length === 1 && stood(asking.id)![0][1]! >= stood(asking.id)![0][0], 'an edit that needed a yes')

    // A command that needed a yes stands where it was asked for, between the words around it.
    const running = engine.create({ crew: ['ollama'], workspace: work })
    script = [{ message: { ...call('run_command', { command: 'node sum.js' }).message, content: 'I will run it first.' } }, { message: { content: 'It prints 4.' } }]
    engine.send(running.id, 'Run sum.js', 'ask')
    waited = undefined
    for (let i = 0; i < 100 && !waited; i++) { await new Promise((r) => setTimeout(r, 30)); waited = engine.live(running.id).runs.find((r) => r.state === 'asking') }
    assert.equal(waited?.command, 'node sum.js')
    answer(waited!.id, 'once')
    await engine.idle(running.id)
    const log = store.events(running.id)
    assert.deepEqual(weave(log).filter((e) => e.kind === 'say' || e.kind === 'run').map((e) => (e.kind === 'say' ? e.text : e.kind === 'run' ? `$ ${e.command}` : '')), ['I will run it first.', '$ node sum.js', 'It prints 4.'])
    assert.equal(stood(running.id)?.length, 1, 'and so has a command')
    assert.equal(stood(room.id), undefined, 'where nothing was asked, nothing is said')

    // Plan: the change is refused, and the model is told why so it can say so.
    const planning = engine.create({ crew: ['ollama'], workspace: work })
    script = [call('write_file', { path: 'plan.md', content: 'x' }), call('run_command', { command: 'rm sum.js' }), { message: { content: 'This room only reads, so I have described the change instead.' } }]
    engine.send(planning.id, 'Write a plan file', 'plan')
    await engine.idle(planning.id)
    assert.ok(!existsSync(join(work, 'plan.md')) && existsSync(join(work, 'sum.js')))
    const sent = bodies.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content)
    assert.match(sent[0], /Plan mode, which only reads/)
    assert.match(sent[1], /was not run/)
    assert.deepEqual(bodies.at(-1).tools.map((t: any) => t.function.name), ['list_directory', 'read_file', 'search_file_content', 'run_command', 'ask_person'])
  } finally {
    PROVIDERS.ollama.base = base
    server.close()
  }
})

// A noisy test run reaches Claude Code shortened, with its exit code, and the whole of it in a file.
test('saving: long command output is shortened on its way to the agent', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-trim-'))
  const fs = require('node:fs')
  standIns(root, ['claude'])
  process.env.FAKE_SCRIPT = 'saving'
  const work = join(root, 'work')
  fs.mkdirSync(work)
  fs.writeFileSync(join(work, 'package.json'), JSON.stringify({ name: 'noisy', scripts: { test: 'node noisy.js' } }))
  fs.writeFileSync(join(work, 'noisy.js'), "for (let i = 0; i < 400; i++) console.log('✔ case ' + i + ' passes (0.1ms)'); console.log('✖ totals are wrong'); console.error('  AssertionError: 5464 !== 5465'); for (let i = 0; i < 100; i++) console.log('✔ later ' + i); process.exit(1)")

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const hands = new Hands()
  await hands.start()
  t.after(() => { hands.stop(); delete process.env.FAKE_SCRIPT })
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, hands)
  await engine.refresh()
  const room = engine.create({ crew: ['claude'], workspace: work })
  const says = () => store.events(room.id).filter((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }>[]

  engine.send(room.id, 'Check the suite.\nRun: npm test', 'workspace')
  await engine.idle(room.id)
  const said = says()[0]
  assert.match(said.text, /exit 1, rewritten true/)
  const ran = said.acts.find((a) => a.t === 'cmd') as Extract<Act, { t: 'cmd' }>
  assert.equal(ran.command, 'npm test', 'the room shows the command the agent asked for')
  assert.equal(ran.exit, 1)
  assert.match(ran.out ?? '', /Wolfpack shortened this output/)
  assert.ok((said.usage?.cut ?? 0) > 1000, 'the tokens kept out are counted')
  // Sonnet 5.5 reads fresh input at $2 a million.
  assert.ok(Math.abs(said.usage!.trimmed! - said.usage!.cut! * 2e-6) < 1e-9)
  const dir = join(tmpdir(), 'wolfpack-output', room.id)
  const kept = fs.readdirSync(dir)
  assert.equal(kept.length, 1)
  const whole = fs.readFileSync(join(dir, kept[0]), 'utf8')
  assert.match(whole, /✔ case 200 passes/, 'the file has every line')
  assert.equal(store.totals().today.claude.cut, said.usage!.cut)

  // In Ask the person approves each command, so the agent's own command is what runs.
  engine.send(room.id, 'Check the suite.\nRun: npm test', 'ask')
  await engine.idle(room.id)
  assert.match(says()[1].text, /rewritten false/)
  assert.equal(says()[1].usage?.cut, undefined)

  // And never when it is switched off.
  store.saveSettings({ saving: { trim: false } })
  engine.send(room.id, 'Check the suite.\nRun: npm test', 'workspace')
  await engine.idle(room.id)
  assert.match(says()[2].text, /rewritten false/)

  engine.remove(room.id)
  assert.equal(existsSync(dir), false, 'the outputs go with the room')
  store.flush()
})

// A connected tool is not on an agent's list: the agent works it with a script, and what stays in
// the script is counted. In Ask the script's calls wait for the person like any other.
test('saving: connected tools are worked through scripts', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-scripted-'))
  standIns(root, ['claude'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  process.env.FAKE_MODEL = 'claude-sonnet-5-5'
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const { answer } = await import('../electron/shell')
  const hands = new Hands()
  await hands.start()
  t.after(() => { hands.stop() })
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  const calls: unknown[] = []
  const issues = JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ number: i, title: `Bug ${i}: the totals are wrong` })))
  const tools: Tool[] = [{ name: 'github_list_issues', description: 'GitHub: List issues', input: {}, schema: { type: 'object', properties: { repo: { type: 'string' } }, required: ['repo'] }, server: 'github', run: async (args, whole) => { calls.push([args, whole]); return issues } }]
  tools.push({ name: 'github_close_issue', description: 'GitHub: Close an issue', input: {}, server: 'github', run: async () => { calls.push('closed'); return 'Closed' } })
  // What the sandbox does with a script, without a window: this is about the room's part of it.
  let closing: Promise<string[]> | undefined
  const scripts = { run: async ({ call, code }: Run) => {
    if (code === 'close') {
      closing = Promise.allSettled([call('github_close_issue', {}), call('github_close_issue', {})]).then((all) => all.map((x) => (x.status === 'rejected' ? x.reason.message : x.value)))
      return { ok: true, value: (await closing).join(), logs: [] }
    }
    return { ok: true, value: `${JSON.parse(await call('github_list_issues', { repo: 'acme/site' })).length} open`, logs: [] }
  } }
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [], tools: () => tools, scripts }, hands)
  await engine.refresh()
  const lent: string[][] = []
  const grant = hands.grant.bind(hands)
  hands.grant = (given, ...rest) => { lent.push(given.map((x) => x.name)); return grant(given, ...rest) }
  const room = engine.create({ crew: ['claude'], workspace: root })
  const says = () => store.events(room.id).filter((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }>[]
  const script = 'Count the issues.\nTools: [{"name":"run_script","args":{"code":"return 1","description":"Count issues"}}]'

  engine.send(room.id, script, 'workspace')
  await engine.idle(room.id)
  assert.equal(says()[0].text, 'Done with the tools.')
  assert.ok(lent[0].includes('run_script') && lent[0].includes('find_tools') && !lent[0].includes('github_list_issues'), lent[0].join())
  assert.deepEqual(calls, [[{ repo: 'acme/site' }, true]], 'the script gets the whole result')
  assert.deepEqual(says()[0].acts.flatMap((a) => (a.t === 'tool' ? [a.detail] : [])), ['Count issues (github list issues)'], 'the step names what the script called')
  const { input } = JSON.parse(readFileSync(log, 'utf8').trim().split('\n')[0])
  assert.match(input, /Connected tools from: github\. You work them with run_script/)
  assert.doesNotMatch(input, /github_list_issues/)
  const usage = says()[0].usage!
  assert.ok(usage.sifted! > 1500, 'what stayed in the script is counted')
  assert.ok(Math.abs(usage.scripted! - usage.sifted! * 2e-6) < 1e-9)
  assert.equal(store.totals().today.claude.sifted, usage.sifted)

  engine.send(room.id, script, 'ask')
  const asking = () => engine.live(room.id).runs.find((r) => r.state === 'asking')
  for (const start = Date.now(); !asking();) { assert.ok(Date.now() - start < 10000, 'the script did not ask'); await new Promise((r) => setTimeout(r, 10)) }
  assert.equal(asking()!.command, 'Use the tool github list issues')
  assert.equal(calls.length, 1, 'nothing ran before the yes')
  answer(asking()!.id, 'once')
  await engine.idle(room.id)
  assert.equal(calls.length, 2)

  // Stop ends what a script is doing at once: its question goes, and none follows it.
  engine.send(room.id, 'Close them.\nTools: [{"name":"run_script","args":{"code":"close","description":"Close two"}}]', 'ask')
  for (const start = Date.now(); !asking();) { assert.ok(Date.now() - start < 10000, 'the script did not ask'); await new Promise((r) => setTimeout(r, 10)) }
  engine.stop(room.id)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(asking(), undefined, 'no question after Stop')
  assert.equal((await closing!)[1], 'The script has ended.')
  assert.equal(calls.length, 2, 'nothing was closed')
  await engine.idle(room.id)

  // Switched off, the tools are on the list as they were.
  store.saveSettings({ saving: { code: false } })
  engine.send(room.id, 'Nothing to do.\nTools: []', 'workspace')
  await engine.idle(room.id)
  assert.ok(lent.at(-1)!.includes('github_list_issues') && !lent.at(-1)!.includes('run_script'), lent.at(-1)!.join())
  store.flush()
})

// A session the person talks to caches for the hour and is kept warm; a flow caches for five minutes.
test('saving: cache lifetime, kept warm for a person and short for a flow', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-warm-'))
  standIns(root, ['claude'])
  process.env.FAKE_SCRIPT = 'saving'
  process.env.FAKE_LOG = join(root, 'calls.jsonl')
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const hands = new Hands()
  await hands.start()
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, hands)
  t.after(() => { engine.stopAll(); hands.stop(); delete process.env.FAKE_SCRIPT; delete process.env.FAKE_LOG })
  await engine.refresh()
  const calls = () => readFileSync(process.env.FAKE_LOG!, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.saving)
  const says = (id: string) => store.events(id).filter((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }>[]

  const room = engine.create({ crew: ['claude'], workspace: root })
  engine.send(room.id, 'Start on the page', 'workspace')
  await engine.idle(room.id)
  assert.deepEqual(calls().at(-1), { saving: true, resumed: false, short: false, fork: false }, 'a person may take a while, so the hour stands')
  assert.equal(store.lifetimes.claude, 3600)
  assert.equal(store.room(room.id)!.bases?.claude, 14000)

  // The cache is about to run out: the room reads the session once, in a copy, with every tool refused.
  const warmth = (engine as any).warmth.get(`${room.id}:claude`)
  assert.ok(warmth, 'a timer is set')
  warmth.at = Date.now() - 3600e3 + 20000
  await (engine as any).ping(room.id, 'claude', warmth)
  assert.deepEqual(calls().at(-1), { saving: true, resumed: true, short: false, fork: true })
  assert.equal(store.events(room.id).length, 2, 'a ping leaves no trace in the room')
  assert.equal(store.totals().today.claude.pings, 0.02)
  assert.equal(store.totals().today.claude.cached, 14000, 'what a ping read is not counted as saved')
  assert.ok(engine.live(room.id).warm?.claude)

  // The person comes back after the hour: the session is still cached, and that is counted.
  warmth.at = Date.now() - 3600e3 - 1000
  engine.send(room.id, 'Carry on', 'workspace')
  await engine.idle(room.id)
  const back = says(room.id)[1].usage!
  assert.equal(back.held, 30000, 'what it read beyond the part every session shares')
  assert.ok(Math.abs(back.warmed! - 30000 * (4 - 0.1) / 1e6) < 1e-9, 'the gap between storing for an hour and reading')

  // A ping that finds the cache gone stops: it would only pay to write it for nobody.
  const again = (engine as any).warmth.get(`${room.id}:claude`)
  again.at = Date.now() - 3600e3 - 60000
  const before = calls().length
  await (engine as any).ping(room.id, 'claude', again)
  assert.equal(calls().length, before)
  assert.equal((engine as any).warmth.has(`${room.id}:claude`), false)

  // A flow has its next step seconds away, so it stores for five minutes, for the life of its session.
  const flow = engine.create({ crew: ['claude'], workspace: root, flow: 'nightly' })
  engine.send(flow.id, 'Step one', 'workspace')
  await engine.idle(flow.id)
  assert.equal(calls().at(-1).short, true)
  const first = says(flow.id)[0].usage!
  assert.equal(first.ttl, 300)
  assert.ok(Math.abs(first.warmed! - (30000 * 2 * 0.75) / 1e6) < 1e-9, 'the hour would have cost 0.75 of the input price more')
  assert.equal(store.room(flow.id)!.quick?.claude, 'saving-session')
  assert.equal((engine as any).warmth.has(`${flow.id}:claude`), false, 'nobody is coming back to a flow')
  engine.send(flow.id, 'Step two', 'workspace')
  await engine.idle(flow.id)
  assert.deepEqual(calls().at(-1), { saving: true, resumed: true, short: true, fork: false })

  // Switched off, Claude Code is left to its own lifetime and nothing is kept warm.
  store.saveSettings({ saving: { warm: false } })
  const plain = engine.create({ crew: ['claude'], workspace: root, flow: 'nightly' })
  engine.send(plain.id, 'Step one', 'workspace')
  await engine.idle(plain.id)
  assert.equal(calls().at(-1).short, false)
  assert.equal((engine as any).warmth.size, 0)
  store.flush()
})

// An agent that tries to reach another through its own shell: Claude Code is turned down by the
// hook in any mode, an agent without a hook by the stand-in on its PATH, and one that gets through
// by a full path still leaves what came back in the room.
test('room: an agent cannot quietly run another agent\'s command line', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-reach-'))
  const bin = standIns(root, ['claude', 'codex', 'grok'])
  const log = join(root, 'calls.jsonl')
  process.env.FAKE_LOG = log

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const hands = new Hands()
  await hands.start()
  t.after(() => { hands.stop() })
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, hands)
  await engine.refresh()
  type Ev = ReturnType<typeof store.events>[number]
  const cmd = (e: Ev) => (e as Extract<Ev, { kind: 'say' }>).acts.find((a): a is Extract<Act, { t: 'cmd' }> => a.t === 'cmd')!
  const names = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).name)

  // Claude Code, with every permission: the hook still turns the command down and names the tool.
  const one = engine.create({ crew: ['claude', 'grok'], workspace: root })
  engine.send(one.id, 'Check this with Grok.\nShell: grok -p "what do people say about limits"', 'full')
  await engine.idle(one.id)
  let events = store.events(one.id)
  assert.deepEqual(events.map((e) => e.kind), ['you', 'say'])
  assert.match(cmd(events[1]).out!, /Wolfpack did not run this\. Grok is in this room\. Ask it with the tool mcp__wolfpack__ask_crewmate \(agent "grok"\)/)
  assert.deepEqual(names(), ['claude'], 'Grok was never started')
  const first = JSON.parse(readFileSync(log, 'utf8').trim().split('\n')[0])
  assert.match(first.input, /Never start a crewmate from a command line \(grok\)/)
  assert.match(first.input, /named mcp__wolfpack__/)

  // Its own command line, and an agent that is not in the room.
  engine.send(one.id, 'Again.\nShell: claude -p "do the rest"', 'workspace')
  await engine.idle(one.id)
  events = store.events(one.id)
  assert.match(cmd(events[3]).out!, /That would start a second Claude/)
  engine.send(one.id, 'Again.\nShell: codex exec "review it"', 'workspace')
  await engine.idle(one.id)
  events = store.events(one.id)
  assert.match(cmd(events[5]).out!, /Codex is not in this room/)
  // Managing the tool is not a prompt, and runs.
  engine.send(one.id, 'Again.\nShell: grok --version', 'workspace')
  await engine.idle(one.id)
  events = store.events(one.id)
  assert.match(cmd(events[7]).out!, /grok 1\.0\.0/)
  assert.ok(!events.some((e) => e.kind === 'hands'))

  // Grok has no hook. The stand-in first on its PATH answers for Claude's command.
  const two = engine.create({ crew: ['grok', 'claude'], workspace: root })
  engine.send(two.id, 'Get a second opinion.\nShell: claude -p "review this plan"', 'full')
  await engine.idle(two.id)
  events = store.events(two.id)
  assert.deepEqual(events.map((e) => e.kind), ['you', 'say'])
  assert.equal(cmd(events[1]).exit, 126)
  assert.match(cmd(events[1]).out!, /Wolfpack did not run this\. Claude is in this room\. To ask it, put a line on its own in your reply: "@claude: what you need"/)
  engine.send(two.id, 'And this.\nShell: claude --version', 'full')
  await engine.idle(two.id)
  assert.match(cmd(store.events(two.id)[3]).out!, /claude 1\.0\.0/, 'the stand-in passes what only asks about the tool')

  // By its full path the command gets through. The room then shows what it printed, attributed.
  engine.send(two.id, `Once more.\nShell: "${join(bin, process.platform === 'win32' ? 'claude.cmd' : 'claude').replaceAll('\\', '/')}" -p "review this plan"`, 'full')
  await engine.idle(two.id)
  events = store.events(two.id)
  const hand = events.find((e) => e.kind === 'hands') as Extract<Ev, { kind: 'hands' }>
  assert.deepEqual([hand.from, hand.to, hand.via, hand.ask], ['grok', 'claude', 'cli', 'review this plan'])
  assert.ok(hand.answer.length > 0)
  assert.ok(hand.inside, 'shown inside the turn that ran it')
  store.flush()
})

// The four situations recorded in docs/redesign/prompts: a new room where the main agent brings a
// crewmate in, a second message to the resumed session, a room with history, and a long one.
test('prompts: what each agent is sent in the four recorded situations', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-packets-'))
  const work = join(root, 'work')
  require('node:fs').mkdirSync(work)
  standIns(root, ['claude', 'codex', 'grok'])
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))

  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const hands = new Hands()
  await hands.start()
  t.after(() => { hands.stop() })
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  // The Wolfpack browser, lent in Auto and Full as the app does.
  const browser = ['browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_screenshot'].map((name) => ({ name, description: name, input: {}, run: async () => '' }))
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [], tools: (_who, _folder, access) => (access === 'workspace' || access === 'full' ? browser : []) }, hands)
  await engine.refresh()
  store.saveSettings({ route: 'order' })
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  const packets: { title: string; name: string; resumed: boolean; input: string }[] = []
  const ask = async (room: string, title: string, text: string, access: 'workspace' | 'plan') => {
    const prior = calls().length
    engine.send(room, text, access)
    await engine.idle(room)
    for (const c of calls().slice(prior)) packets.push({ title, name: c.name, resumed: c.args.includes('--resume'), input: c.input.replaceAll(work, '<WORKSPACE>') })
  }

  const question = 'Help me plan the spring exhibition. We need space for 80 guests and a step-free entrance.'
  const intro = 'I found two spaces that fit. **North Pier** has more room for the prints and a loading bay by the entrance.'
  const table = '| Venue | Capacity | Hire |\n| --- | ---: | ---: |\n| North Pier | 112 | €780 |\n| Paper Hall | 90 | €640 |'
  const code = 'Here is the capacity check.\n\n```ts\nexport function seatsLeft(capacity: number, invited: number) {\n  return Math.max(0, capacity - invited)\n}\n```'
  const acts: Act[] = [{ t: 'tool', name: 'Read', detail: 'venues.md', ok: true }, { t: 'cmd', command: 'node check.js', out: '6 invitations checked. No missing dates.', exit: 0 }, { t: 'edit', path: 'invite.html', change: 'updated' } as Act]
  const blocks = [{ id: 'brief', title: 'Brief', text: question, v: 1, at: 1 }, { id: 'constraints', title: 'Venue requirements', text: 'Use plain English. Never send invitations without approval.', at: 1, v: 1 }]
  const seed = (id: string, name: string, list: object[]) => store.create({ id, name, workspace: work, created: 1, updated: 1, crew: ['claude', 'codex', 'grok'], blocks: structuredClone(blocks), saved: { full: 0, sent: 0 }, sessions: {}, seen: {}, heard: {} }, list.map((e, i) => ({ id: `e${i + 1}`, at: i + 1, ...e }) as Event))
  const you = (text: string) => ({ kind: 'you', text })
  const say = (text: string, extra: object = {}) => ({ kind: 'say', who: 'claude', text, acts: [], ...extra })
  seed('exhibition', 'Spring exhibition', [you(question), say('- [x] Read the field notes\n- [x] Compare the two venues\n- [ ] Prepare the final invitation'), { kind: 'hands', from: 'claude', to: 'grok', ask: 'Check the access notes for North Pier.', answer: 'Both entrances are step-free. The lift near the loading bay is 1.4 metres wide.', acts: [], via: 'tool' }, say(intro), you('Go with North Pier. Put the entrance first.'), say('I updated [the invitation](invite.html) and checked the date in all six versions. The step-free entrance is now on the first line.', { acts })])
  seed('long', 'A year in the studio', Array.from({ length: 1200 }, (_, i) => (i % 2 ? say(`Review ${i}. ${intro}\n\n${i % 5 === 0 ? code : table}`, { acts }) : you(`Week ${i / 2 + 1}. ${question}`))))

  const bring = 'Bring: draft an invitation for North Pier. Keep the date legible on a phone. Do not send anything.'
  const shorten = 'Shorten the headline to six words. Keep the date.'
  const first = engine.create({ crew: ['claude', 'grok'], workspace: work, name: 'Exhibition invitation' })
  await ask(first.id, 'First turn', bring, 'workspace')
  // The person renames the room between two messages; the rules the session holds stay valid.
  engine.rename(first.id, 'North Pier invitation')
  await ask(first.id, 'Resume', shorten, 'workspace')
  await ask('exhibition', 'Room history', 'Check the date and report which file you read.', 'plan')
  await ask('long', 'Long history', 'What capacity did I request? Keep the answer short.', 'plan')
  store.flush()

  const { REPLY } = await import('../electron/room/context')
  const times = (text: string, part: string) => text.split(part).length - 1
  assert.deepEqual(packets.map((p) => `${p.title} ${p.name}${p.resumed ? ' resumed' : ''}`), [
    'First turn claude', 'First turn grok', 'Resume claude resumed', 'Resume grok', 'Resume claude resumed',
    'Room history claude', 'Room history grok', 'Room history claude resumed', 'Long history claude', 'Long history grok', 'Long history claude resumed',
  ])
  const [opening, joined, resumed, asked, answered, history, briefed, carried, long, longAsked, longCarried] = packets.map((p) => p.input)

  // First turn: the rules, then the task with the person's message, once and last. The brief
  // holds the same words and is not sent beside it.
  assert.equal(times(opening, bring), 1)
  assert.ok(opening.endsWith(`${REPLY}\n\nPerson: ${bring}`))
  assert.ok(opening.indexOf('How the room works') < opening.indexOf(REPLY), 'the stable rules come first')
  assert.doesNotMatch(opening, /Room: |Exhibition invitation/, 'the room\'s name, which can change, is not in the rules')
  // The crewmate brought in reads the message once too, as context for its task.
  assert.equal(times(joined, bring), 1)
  assert.match(joined, /You are joining this room for one task[\s\S]*The person's latest message:\n[\s\S]*Claude brought you in for this: Draft the launch post/)

  // Resume: the session already holds the rules, the first message and the report it got from
  // Grok through its own tool, so it is sent the new message and nothing else. The rename did not
  // change its rules, or they would have been sent again.
  assert.equal(resumed, `${REPLY}\n\nPerson: ${shorten}`)
  assert.doesNotMatch(resumed, /How the room works|Bring:|Done: drafted|The conversation so far/)
  // A resumed crewmate is not told again how joining works.
  assert.equal(times(asked, shorten), 1)
  assert.doesNotMatch(asked, /You are joining/)
  // Carrying on after Grok answered: the answer once, not again as shared memory.
  assert.equal(times(answered, '212 posts this week'), 1)
  assert.doesNotMatch(answered, /Shared memory/)

  // A room with history: the conversation, then memory without the brief (it is the first message
  // above), then the new message. Grok's briefing has no conversation, so it keeps the brief.
  assert.equal(times(history, question), 1)
  assert.equal(times(history, 'Check the date and report which file you read.'), 1)
  assert.match(history, /The conversation so far:[\s\S]*Shared memory:\n\n## Venue requirements[\s\S]*Person: Check the date/)
  assert.equal(times(briefed, question), 1)
  assert.equal(times(briefed, 'Check the date and report which file you read.'), 1)
  assert.equal(times(carried, '212 posts this week'), 1)

  // A long room: a bounded window of the latest part, the brief kept since the first message is out
  // of it, and the new message once at the end.
  assert.ok(long.length < 30000, `long history stays bounded, got ${long.length}`)
  assert.match(long, /The conversation so far, latest part:/)
  assert.match(long, /## Brief\nHelp me plan/)
  assert.equal(times(long, 'What capacity did I request?'), 1)
  assert.ok(long.endsWith('Person: What capacity did I request? Keep the answer short.'))
  assert.equal(times(longAsked, 'What capacity did I request?'), 1)
  assert.equal(times(longCarried, '212 posts this week'), 1)
})

// A room open in a second window follows its meta. Renaming, pinning and archiving go out as meta,
// not only as the room list, so its header changes too.
test('room: rename, pin and archive reach a room open in any window', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-meta-'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const sent: { channel: string; payload: any }[] = []
  const engine = new Engine(store, { emit: (channel, payload) => sent.push({ channel, payload: structuredClone(payload) }), notify: () => {}, packs: () => [] })
  const room = engine.create({ crew: ['claude'], workspace: root })
  const meta = () => sent.filter((s) => s.channel === 'room:meta').at(-1)?.payload

  engine.rename(room.id, '  Spring invitation  ')
  assert.deepEqual([meta()?.id, meta()?.name], [room.id, 'Spring invitation'])
  engine.mark(room.id, { pinned: true })
  assert.equal(meta()?.pinned, true)
  engine.mark(room.id, { archived: true })
  assert.deepEqual([meta()?.archived, meta()?.pinned], [true, undefined])
  engine.mark(room.id, { archived: false })
  assert.equal(meta()?.archived, undefined)
  engine.mark(room.id, { muted: true })
  assert.equal(meta()?.muted, true)
  assert.equal(engine.summaries().find((r) => r.id === room.id)?.muted, true)
  engine.mark(room.id, { muted: false })
  assert.equal(meta()?.muted, undefined)
  const count = sent.length
  engine.rename('gone', 'Nothing')
  assert.equal(sent.filter((s) => s.channel === 'room:meta').length, sent.slice(0, count).filter((s) => s.channel === 'room:meta').length, 'a room that is gone sends nothing')
  // The room list still hears about it, once the change settles.
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(sent.filter((s) => s.channel === 'rooms').at(-1)?.payload.find((r: { id: string }) => r.id === room.id)?.name, 'Spring invitation')
  store.flush()
})

// One agent asks another through the room's tool, and hears who answered, why nobody could, and
// everything a crewmate ran, whichever tool that crewmate is.
async function crewRoom(t: { after(fn: () => void): void }, names: string[], crew: string[], connector = false) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-crew-'))
  standIns(root, names)
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { Hands } = await import('../electron/hands')
  const { useConnectors } = await import('../electron/agents')
  const hands = new Hands()
  // Every answer counts as slow, so the whole way is also walked over a line that is kept open.
  hands.quiet = 0
  hands.beat = 10
  await hands.start()
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, hands)
  t.after(() => { engine.stopAll(); hands.stop(); useConnectors([]) })
  if (connector) {
    const connectors = [{ id: 'my-opencode', name: 'OpenCode', kind: 'cli' as const, command: 'opencode', args: 'run --auto -m {model}', output: 'text' as const }]
    store.saveSettings({ connectors })
    useConnectors(connectors)
  }
  await engine.refresh()
  const room = engine.create({ crew, workspace: root })
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []) as { name: string; got?: string; input?: string; args?: string[] }[]
  return { store, engine, room: room.id, calls, got: () => calls().filter((c) => c.got !== undefined).map((c) => c.got!) }
}

// OpenCode out of its free usage logs one line and then neither answers nor ends: a turn stood at
// "thinking" for 15 minutes. That line ends the turn as the limit it is, and a crewmate takes over.
test('opencode: a limit it only logs ends the turn instead of thinking forever', { timeout: 60000 }, async (t) => {
  const { store, engine, room } = await crewRoom(t, ['opencode', 'claude'], ['my-opencode', 'claude'], true)
  process.env.FAKE_SCRIPT = 'opencode-spent'
  t.after(() => { delete process.env.FAKE_SCRIPT })
  engine.send(room, 'Check the invitation', 'full')
  await engine.idle(room)
  const events = store.events(room)
  const wall = events.find((e) => e.kind === 'wall') as Extract<Event, { kind: 'wall' }> | undefined
  assert.equal(wall?.from, 'my-opencode')
  assert.equal(wall?.to, 'claude')
  assert.ok((store.spent['my-opencode']?.until ?? 0) > Date.now() + 50 * 60e3, 'OpenCode is out, so it is not asked again at once')
  assert.ok(events.some((e) => e.kind === 'say' && e.who === 'claude' && !e.error), 'the crewmate answered')
})

// Prompt optimization: off by default, and off in Settings means off even in a room that
// switched it on. With both on, a cheap model researches the message first, its brief joins
// the room beside the person's words, and the lead's turn is sent with that brief in it.
test('promptopt: a cheap researcher briefs the lead before it starts', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  store.saveSettings({ models: { claude: 'haiku' } })
  engine.send(room, 'Fix the login redirect', 'workspace')
  await engine.idle(room)
  assert.ok(!calls().some((c) => c.input?.includes('Prompt research:')), 'off: nobody researches')

  engine.setOptimize(room, true)
  engine.send(room, 'Fix the login redirect while settings are off', 'workspace')
  await engine.idle(room)
  assert.ok(!calls().some((c) => c.input?.includes('Prompt research:')), 'room on but Settings off: nobody researches')

  store.saveSettings({ promptOpt: { on: true } })
  engine.send(room, 'Fix the login redirect again', 'workspace')
  await engine.idle(room)
  const opt = store.events(room).find((e) => e.kind === 'opt') as Extract<Event, { kind: 'opt' }> | undefined
  assert.ok(opt, 'a brief joined the room')
  assert.match(opt.text, /redirectAfterLogin/)
  assert.equal(opt.by, 'claude')
  const ran = calls().filter((c) => c.input?.includes('Fix the login redirect again') || c.input?.includes('Prompt research:'))
  assert.ok(ran[0].input!.includes('Prompt research:'), 'the researcher ran first')
  assert.ok(ran[0].args!.includes('haiku'), 'on the cheap model')
  assert.ok(ran.some((c) => c.input!.includes('redirectAfterLogin')), 'the lead was sent the brief')
  assert.equal(store.events(room).find((e) => e.kind === 'you' && e.text === 'Fix the login redirect again')?.kind, 'you', 'the person\'s words stand as written')
})

// A crew with OpenCode's free model in it, and its model list read anew, as other tests may have
// left another one behind.
async function optRoom(t: { after(fn: () => void): void }, crew: string[], zen?: object[]) {
  const it = await crewRoom(t, ['opencode', 'claude'], crew, true)
  const { listedFor } = await import('../electron/agents')
  const dir = mkdtempSync(join(tmpdir(), 'wolfpack-opt-'))
  const before = process.env.FAKE_MODELS
  if (zen) { process.env.FAKE_MODELS = join(dir, 'said.json'); writeFileSync(process.env.FAKE_MODELS, JSON.stringify({ opencode: zen })) }
  t.after(() => { delete process.env.FAKE_SCRIPT; if (before === undefined) delete process.env.FAKE_MODELS; else process.env.FAKE_MODELS = before })
  await listedFor('my-opencode', {}, join(dir, 'ask'))
  it.store.saveSettings({ promptOpt: { on: true }, models: { claude: 'haiku' } })
  it.engine.setOptimize(it.room, true)
  const research = () => it.calls().filter((c) => c.input?.includes('Prompt research:'))
  return { ...it, research }
}
const optOf = (events: Event[]) => events.find((e) => e.kind === 'opt') as Extract<Event, { kind: 'opt' }> | undefined

test('promptopt: a free OpenCode model researches, held to reading, and leads nobody', async (t) => {
  const { store, engine, room, research } = await optRoom(t, ['claude', 'my-opencode'])
  engine.send(room, 'Fix the login redirect', 'workspace')
  await engine.idle(room)
  assert.equal(optOf(store.events(room))?.by, 'my-opencode')
  assert.match(optOf(store.events(room))!.text, /redirectAfterLogin/)
  assert.equal(optOf(store.events(room))!.free, true)
  const [run] = research()
  assert.ok(run.args!.includes('wolfpack-out'), 'as an agent of its own that may only read')
  assert.match(run.args!.join(' '), /--model opencode\/big-pickle/)
  assert.ok(!store.events(room).some((e) => e.kind === 'say' && e.who === 'my-opencode'), 'the brief is not a reply')
  assert.ok((store.room(room)!.aside?.['my-opencode']?.tokens ?? 0) > 0, 'what it used counts')
  assert.ok(!store.room(room)!.running)
  engine.send(room, 'ok, go ahead', 'workspace')
  await engine.idle(room)
  assert.equal(research().length, 1, 'a bare go-ahead has nothing to research')
})

test('promptopt: research shows as work that Stop ends without a reply', async (t) => {
  const { store, engine, room, calls } = await optRoom(t, ['claude', 'my-opencode'])
  process.env.FAKE_SCRIPT = 'research-hangs'
  engine.send(room, 'Fix the login redirect', 'workspace')
  await until(() => (engine.live(room).turns[0]?.acts.length ?? 0) > 0, 'the research turn shows what it reads')
  const live = engine.live(room)
  assert.equal(live.turns[0].who, 'my-opencode')
  assert.equal(live.turns[0].brief, true)
  assert.match(live.doing, /researching your message/)
  engine.send(room, 'And the logout', 'workspace')
  assert.equal(engine.live(room).queued.length, 1, 'a message sent meanwhile waits its turn')
  engine.stop(room)
  await engine.idle(room)
  assert.equal(engine.live(room).turns.length, 0)
  assert.ok(!store.events(room).some((e) => e.kind === 'say' || e.kind === 'opt'), 'nothing of it is left in the room')
  assert.ok(!calls().some((c) => c.name === 'claude' && !c.input?.includes('Prompt research:')), 'the lead never started')
  assert.ok(!store.room(room)!.running)
})

test('promptopt: a researcher that never finishes is left behind', async (t) => {
  const { store, engine, room } = await optRoom(t, ['claude', 'my-opencode'])
  engine.researchFor = 500
  process.env.FAKE_SCRIPT = 'research-hangs'
  engine.send(room, 'Fix the login redirect', 'workspace')
  await engine.idle(room)
  assert.ok(store.events(room).some((e) => e.kind === 'note' && /OpenCode took too long/.test(e.text)))
  assert.ok(store.events(room).some((e) => e.kind === 'say' && e.who === 'claude' && !e.error), 'the message went on as written')
})

test('promptopt: a researcher out on its limit hands over to the next one', async (t) => {
  const { store, engine, room, research } = await optRoom(t, ['claude', 'my-opencode'])
  process.env.FAKE_SCRIPT = 'opencode-spent'
  engine.send(room, 'Fix the login redirect', 'workspace')
  await engine.idle(room)
  assert.equal(optOf(store.events(room))?.by, 'claude')
  assert.ok((store.spent['my-opencode']?.until ?? 0) > Date.now())
  assert.equal(research().length, 2)
  assert.ok(research()[1].args!.includes('haiku'))
  assert.ok(!store.events(room).some((e) => e.kind === 'note' && /did not finish/.test(e.text)))
})

test('promptopt: an agent kept to free models never researches on a paid one', async (t) => {
  const zen = (id: string, cost: number) => ({ id, providerID: 'opencode', name: id, status: 'active', release_date: '2025-10-17', cost: { input: cost, output: cost } })
  const { store, engine, room, research } = await optRoom(t, ['my-opencode', 'claude'], [zen('quick-flash', 0.3)])
  store.saveSettings({ models: { claude: 'haiku', 'my-opencode': 'opencode/quick-flash' } })
  engine.send(room, 'Fix the login redirect', 'workspace')
  await engine.idle(room)
  assert.equal(optOf(store.events(room))?.by, 'claude', 'not OpenCode, whose only model costs money')
  assert.ok(!research().some((c) => c.args!.join(' ').includes('quick-flash')))
})

// The person keeps OpenCode to free models: a paid model picked for it earlier does not run, the free
// one does, and the room says so once. Allowed in Agents, the paid one runs.
test('paid models: a turn held to free models runs a free one and says why', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['opencode'], ['my-opencode'], true)
  const { forgetPrices, listedFor } = await import('../electron/agents')
  const dir = mkdtempSync(join(tmpdir(), 'wolfpack-paid-'))
  const before = process.env.FAKE_MODELS
  process.env.FAKE_MODELS = join(dir, 'said.json')
  t.after(() => { if (before === undefined) delete process.env.FAKE_MODELS; else process.env.FAKE_MODELS = before })
  const zen = (id: string, name: string, cost: number) => ({ id, providerID: 'opencode', name, status: 'active', release_date: '2025-10-17', cost: { input: cost, output: cost } })
  writeFileSync(process.env.FAKE_MODELS, JSON.stringify({ opencode: [zen('big-pickle', 'Big Pickle', 0), zen('sonnet-zen', 'Claude Sonnet', 3)] }))
  await listedFor('my-opencode', {}, join(dir, 'ask'))
  // As after a start: no prices known yet. The turn reads them before it runs.
  forgetPrices()
  store.saveSettings({ models: { 'my-opencode': 'opencode/sonnet-zen' } })
  const ran = () => calls().filter((c) => c.name === 'opencode' && c.args?.[0] === 'run').map((c) => c.args!.join(' '))
  engine.send(room, 'Check the invitation', 'full')
  await engine.idle(room)
  assert.match(ran().at(-1)!, /-m opencode\/big-pickle/)
  const notes = () => store.events(room).filter((e) => e.kind === 'note' && /runs free models only/.test(e.text))
  assert.equal(notes().length, 1)
  assert.match((notes()[0] as { text: string }).text, /opencode\/sonnet-zen costs money, so it ran on opencode\/big-pickle instead/)
  engine.send(room, 'And the date', 'full')
  await engine.idle(room)
  assert.equal(notes().length, 1, 'said once')
  store.saveSettings({ paid: { 'my-opencode': true } })
  engine.send(room, 'Check again', 'full')
  await engine.idle(room)
  assert.match(ran().at(-1)!, /-m opencode\/sonnet-zen/)
})

test('crew: the asker hears who answered when the one it asked was out', async (t) => {
  const { store, engine, room, got } = await crewRoom(t, ['claude', 'codex', 'grok'], ['claude', 'codex', 'grok'])
  engine.send(room, 'Consult codex: look at the renders', 'workspace')
  await engine.idle(room)
  assert.match(got()[0], /^\[Codex hit its limit \(back [^)]+\), so Grok answered instead\.\]\n\n212 posts this week/)
  // The room keeps the answer as Grok gave it.
  const hands = store.events(room).find((e) => e.kind === 'hands') as Extract<Event, { kind: 'hands' }>
  assert.deepEqual([hands.to, hands.answer], ['grok', '212 posts this week. Most complain about limits.'])

  // Already known to be out: the same, without trying it first.
  engine.send(room, 'Consult codex: look again', 'workspace')
  await engine.idle(room)
  assert.match(got()[1], /^\[Codex is out until it resets \(back [^)]+\), so Grok answered instead\.\]/)

  // Whoever was asked and answered needs no line about it.
  engine.send(room, 'Consult grok: look once more', 'workspace')
  await engine.idle(room)
  assert.match(got()[2], /^212 posts/)
})

test('crew: when nobody can answer, the asker is told why', async (t) => {
  const { engine, room, got } = await crewRoom(t, ['claude', 'codex'], ['claude', 'codex'])
  engine.send(room, 'Consult codex: look at the renders', 'workspace')
  await engine.idle(room)
  assert.match(got()[0], /^No answer: Codex hit its limit \(back [^)]+\)\. Nobody else here can take it now\. Carry on without it, and say so\./)
})

// An agent without the room's tools asks on a line of its own. With nobody to answer, its work
// used to end there.
test('crew: an agent whose question nobody could answer still finishes, once', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['grok', 'codex'], ['grok', 'codex'])
  engine.send(room, 'LineConsult: sum up the sales', 'workspace')
  await engine.idle(room)
  const grok = calls().filter((c) => c.name === 'grok')
  assert.equal(grok.length, 2)
  assert.match(grok[1].input!, /Nobody could answer that: Codex hit its limit \(back [^)]+\)\. Do not ask again/)
  const said = store.events(room).filter((e) => e.kind === 'say').map((e) => (e as { text: string }).text)
  assert.match(said.at(-1)!, /^Finished alone\./)
  assert.ok(store.events(room).some((e) => e.kind === 'note' && /Not asked.*Codex.*are you sure/i.test(e.text)), 'a second ask is said out loud, not sent')
})

test('crew: a crewmate that ends without a word has not answered', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['grok', 'opencode'], ['grok', 'my-opencode'], true)
  process.env.FAKE_SCRIPT = 'mute'
  engine.send(room, 'LineConsult: my-opencode, sum up the sales', 'full')
  await engine.idle(room)
  const grok = calls().filter((c) => c.name === 'grok')
  assert.equal(grok.length, 2)
  assert.match(grok[1].input!, /Nobody could answer that: OpenCode ended without an answer\./)
  assert.match((store.events(room).findLast((e) => e.kind === 'say') as { text: string }).text, /^Finished alone\./)
})

test('crew: an answer that broke off is handed over as half an answer', async (t) => {
  const { store, engine, room, got } = await crewRoom(t, ['claude', 'opencode'], ['claude', 'my-opencode'], true)
  process.env.FAKE_SCRIPT = 'half'
  engine.send(room, 'Consult my-opencode: do the tests pass?', 'full')
  await engine.idle(room)
  assert.equal(got()[0], '[OpenCode broke off before it was done: The provider closed the connection. This is as far as it got.]\n\nI will run the tests first.')
  const hands = store.events(room).find((e) => e.kind === 'hands') as Extract<Event, { kind: 'hands' }>
  assert.equal(hands.error, 'The provider closed the connection', 'and the room shows that too')
  const { line } = await import('../electron/room/context')
  assert.match(line(hands, (id) => id)!, /I will run the tests first\. \[broke off before it was done\]/)
})

test('crew: the room is not free while a crewmate still works for an agent that crashed', async (t) => {
  const { store, engine, room } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  process.env.FAKE_DELAY = '60'
  engine.send(room, 'Abandon: sum up the sales', 'workspace')
  let most = 0
  const watch = setInterval(() => { most = Math.max(most, engine.live(room).turns.filter((x) => x.who === 'grok').length) }, 5)
  engine.send(room, 'Then tidy the readme', 'workspace')
  await engine.idle(room)
  clearInterval(watch)
  const kinds = store.events(room).map((e) => (e.kind === 'you' ? e.text : e.kind))
  assert.ok(kinds.indexOf('hands') > 0 && kinds.indexOf('hands') < kinds.indexOf('wall'), `the help is in before anyone takes over: ${kinds.join(', ')}`)
  assert.equal(most, 1, 'Grok never works twice at once')
})

test('crew: a review takes the answer along when it is further up in the room', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  store.append(room, { id: 'old', at: 1, kind: 'say', who: 'claude', text: 'The cliffs need ledges, 14 of them.', acts: [] } as Event)
  const review = async () => {
    engine.send(room, '@grok Review Claude\'s answer above before I use it.', 'workspace', { about: 'old' })
    await engine.idle(room)
    return calls().filter((c) => c.name === 'grok').find((c) => c.input!.includes('Review Claude'))!.input!
  }
  for (let i = 0; i < 14; i++) store.append(room, { id: `m${i}`, at: 2 + i, kind: i % 2 ? 'say' : 'you', who: 'claude', text: `Message ${i}`, acts: [] } as unknown as Event)
  const input = await review()
  assert.match(input, /The answer this is about:\n\nClaude: The cliffs need ledges, 14 of them\./)
  assert.equal(input.split('14 of them').length, 2, 'and only once')

  // The main agent reads the room itself, but only its latest part.
  const long = engine.create({ crew: ['claude', 'grok'], workspace: store.room(room)!.workspace })
  store.append(long.id, { id: 'old', at: 1, kind: 'say', who: 'grok', text: 'The lift is 1.4 metres wide.', acts: [] } as Event)
  const fill = (n: number) => { for (let i = 0; i < n; i++) store.append(long.id, { id: `m${i}`, at: 2 + i, kind: 'you', text: `Message ${i} ${'word '.repeat(300)}` } as unknown as Event) }
  fill(30)
  const asked = calls().length
  engine.send(long.id, '@claude Review Grok\'s answer above before I use it.', 'workspace', { about: 'old' })
  await engine.idle(long.id)
  const main = calls().slice(asked).find((c) => c.name === 'claude')!.input!
  assert.match(main, /The answer this is about:\n\nGrok: The lift is 1\.4 metres wide\./)
  // Still in view, it is not sent twice.
  const near = engine.create({ crew: ['claude', 'grok'], workspace: store.room(room)!.workspace })
  store.append(near.id, { id: 'new', at: 1, kind: 'say', who: 'grok', text: 'The lift is 1.4 metres wide.', acts: [] } as Event)
  const since = calls().length
  engine.send(near.id, '@claude Review Grok\'s answer above before I use it.', 'workspace', { about: 'new' })
  await engine.idle(near.id)
  assert.equal(calls().slice(since).find((c) => c.name === 'claude')!.input!.split('1.4 metres').length, 2)
})

test('crew: what OpenCode ran counts as a check, and its tokens are its own', async (t) => {
  const { store, engine, room, got, calls } = await crewRoom(t, ['claude', 'opencode'], ['claude', 'my-opencode'], true)
  engine.send(room, 'Consult my-opencode: do the tests pass?', 'full')
  await engine.idle(room)
  assert.ok(calls().some((c) => c.name === 'opencode' && c.args!.join(' ').startsWith('run --format json')))
  assert.equal(got()[0], 'I will run the tests first.\n\nIt holds up: 217 tests pass.')
  const hands = store.events(room).find((e) => e.kind === 'hands') as Extract<Event, { kind: 'hands' }>
  const [{ at, ...ran }] = hands.acts
  assert.deepEqual(ran, { t: 'cmd', command: 'npm test', exit: 0, out: 'pass 217', mark: 'I will run the tests first.'.length, ms: 1200 })
  assert.ok(at! >= hands.began! && at! <= hands.at, 'and when it was over')
  assert.deepEqual([hands.usage!.input, hands.usage!.output, hands.usage!.cached], [950, 70, 1300])
  const { check } = await import('../electron/room/proof')
  assert.equal(check('All tests pass.', store.events(room))[0]?.ok, true, 'a crewmate\'s run proves the claim')
})

type Say = Extract<Event, { kind: 'say' }>
// A saved turn as it reads: the first word of each stretch of text, its steps by tool, its help by
// what the room keeps of it.
const reads = (events: Event[], say: Say) => timeline(say.text, say.acts, helpIn(say, events.filter((e) => e.inside?.turn === say.turn)))
  .map((p) => (p.t === 'text' ? p.text.split(' ')[0] : p.t === 'acts' ? p.acts.map((a) => (a.t === 'cmd' ? '$' : a.t === 'tool' ? a.name.replace('mcp__wolfpack__', '') : a.t)).join(' ') : `[${p.help.kind}]`))
const RESEARCH = ['I', 'web_search web_search web_search WebFetch', 'Three', 'Grep Read Read']
const WORK = ['Only', 'edit $ edit $', 'Skills']

test('crew: steps and help stay between the words they came between', async (t) => {
  const { store, engine, room } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  t.after(() => { delete process.env.FAKE_FINAL })
  const last = () => store.events(room).findLast((e): e is Say => e.kind === 'say' && e.who === 'claude')!
  engine.send(room, 'OrderWork: skills', 'workspace')
  await engine.idle(room)
  assert.deepEqual(reads(store.events(room), last()), [...RESEARCH, ...WORK])
  assert.equal(last().marks, undefined, 'nothing to correct where the text is the one written live')
  engine.send(room, 'OrderWork help: skills', 'workspace')
  await engine.idle(room)
  assert.deepEqual(reads(store.events(room), last()), [...RESEARCH, '[hands]', 'ask_crewmate', ...WORK])
  // Where the text kept is another than the one written, what came before it still does.
  process.env.FAKE_FINAL = 'Skills from the shared folder are in the list now'
  engine.send(room, 'OrderWork help: skills', 'workspace')
  await engine.idle(room)
  assert.equal(last().text, process.env.FAKE_FINAL)
  assert.deepEqual(reads(store.events(room), last()), ['web_search web_search web_search WebFetch Grep Read Read', '[hands]', 'ask_crewmate edit $ edit $', 'Skills'])
})

test('crew: someone brought in works inside the turn that brought them', async (t) => {
  const { store, engine, room } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  const live: (string | undefined)[] = []
  const seen = setInterval(() => { for (const x of engine.live(room).turns) if (x.who === 'grok') live.push(x.inside?.turn) }, 2)
  t.after(() => clearInterval(seen))
  engine.send(room, 'Bring: the launch post', 'workspace')
  await engine.idle(room)
  const events = store.events(room)
  const host = events.find((e): e is Say => e.kind === 'say' && e.who === 'claude')!
  assert.deepEqual(reads(events, host).slice(0, 3), ['[joined]', '[say]', '[left]'])
  const grok = events.find((e): e is Say => e.kind === 'say' && e.who === 'grok')!
  assert.ok(grok.text && grok.helps, 'the report is in the room, marked as help')
  assert.ok(live.length && live.every((x) => x === host.turn), 'also while it was being written')
})

test('crew: a turn stopped before it said anything keeps what it did', async (t) => {
  const { store, engine, room } = await crewRoom(t, ['claude'], ['claude'])
  process.env.FAKE_WORK = '150'
  t.after(() => { delete process.env.FAKE_WORK })
  engine.send(room, 'Quiet work: look around', 'workspace')
  const start = Date.now()
  while ((engine.live(room).turns[0]?.acts.length ?? 0) < 2) {
    assert.ok(Date.now() - start < 10000, 'it never did anything')
    await new Promise((r) => setTimeout(r, 5))
  }
  engine.stop(room)
  await engine.idle(room)
  const half = store.events(room).find((e): e is Say => e.kind === 'say')!
  assert.deepEqual([half.text, half.error], ['', 'Stopped'])
  assert.deepEqual(half.acts.map((a) => (a.t === 'agent' ? `${a.state}: ${a.note}` : a.t === 'tool' ? a.name : a.t)).sort(), ['Read', 'failed: Stopped before it finished'], 'and no subagent is left running in it')
})

// OpenCode's first turn after a start reads which of its models cost money, and every turn does while
// that list comes back empty, which can take seconds. A Stop in that time stops the turn: it does not
// start afterwards, out of sight.
test('crew: a turn stopped while it reads model prices never starts', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['opencode'], ['my-opencode'], true)
  const { forgetPrices, listedFor } = await import('../electron/agents')
  const { REPLY } = await import('../electron/room/context')
  const dir = mkdtempSync(join(tmpdir(), 'wolfpack-prices-'))
  process.env.FAKE_MODELS = join(dir, 'said.json')
  t.after(() => { delete process.env.FAKE_MODELS })
  writeFileSync(process.env.FAKE_MODELS, JSON.stringify({ opencode: [] }))
  await listedFor('my-opencode', {}, join(dir, 'ask'))
  forgetPrices()
  const runs = () => calls().filter((c) => c.name === 'opencode' && c.args?.[0] === 'run')
  engine.send(room, 'Check the invitation', 'full')
  await new Promise((r) => setImmediate(r))
  assert.equal(engine.live(room).turns.length, 1)
  assert.equal(runs().length, 0, 'the prices are still being read')
  engine.stop(room)
  await engine.idle(room)
  assert.equal(runs().length, 0)
  assert.deepEqual([engine.live(room).turns.length, store.room(room)!.running], [0, undefined], 'and nothing says it runs')
  engine.send(room, 'Do the README instead', 'full')
  await engine.idle(room)
  assert.equal(runs().length, 1)
  assert.match(runs()[0].input!.split(REPLY).at(-1)!, /^\s*Person: Do the README instead/)
})

// With the OpenAI key in the room, Wolfpack itself asks OpenAI for an image an agent wants. Stop
// calls that request off as it stops the agent, so no image turns up in the room afterwards.
test('crew: Stop calls off an image being made on the OpenAI key', async (t) => {
  const { store, engine, room } = await crewRoom(t, ['claude'], ['claude', 'openai-api'])
  store.setKey('openai', 'sk-test')
  await engine.refresh()
  // OpenAI stands in here, nothing leaves the computer: it answers after a while unless called off.
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  const asked: (AbortSignal | undefined)[] = []
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).startsWith('https://api.openai.com/')) return real(url, init)
    asked.push(init?.signal ?? undefined)
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('a picture').toString('base64') }], usage: { input_tokens: 40, output_tokens: 1000 } }), { status: 200, headers: { 'content-type': 'application/json' } })), 400)
      init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal!.reason) })
    })
  }) as typeof fetch
  engine.send(room, 'Tools: [{"name":"make_image","args":{"prompt":"A red wolfpack on a desk"}}]', 'workspace')
  await until(() => asked.length > 0, 'the image was never asked for')
  engine.stop(room)
  assert.equal(asked[0]?.aborted, true, 'the request is called off at once')
  await engine.idle(room)
  await new Promise((r) => setTimeout(r, 600))
  assert.equal(store.events(room).some((e) => e.kind === 'image'), false)
  assert.equal(existsSync(join(store.room(room)!.workspace, 'images')), false)
})

test('crew: an answer read before a stop is not sent a second time', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  engine.send(room, 'Consult grok: look at the renders', 'workspace')
  const start = Date.now()
  while (!engine.live(room).turns.some((x) => x.who === 'claude' && x.acts.length)) {
    assert.ok(Date.now() - start < 10000, 'the answer never came back')
    await new Promise((r) => setTimeout(r, 5))
  }
  engine.stop(room)
  await engine.idle(room)
  const half = store.events(room).find((e) => e.kind === 'say' && e.who === 'claude') as Extract<Event, { kind: 'say' }>
  const help = store.events(room).find((e) => e.kind === 'hands')!
  assert.equal(half.error, 'Stopped')
  assert.ok(half.turn && help.inside?.turn === half.turn, 'the help stays inside the reply that asked for it')
  const before = calls().length
  engine.send(room, 'Go on with the cliffs', 'workspace')
  await engine.idle(room)
  const next = calls().slice(before).find((c) => c.name === 'claude')!
  assert.ok(next.args!.includes('--resume'))
  assert.match(next.input!, /Go on with the cliffs/)
  assert.doesNotMatch(next.input!, /212 posts|three weakest points/)
})

test('crew: what a stopped agent never got to read is sent with the next message', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['claude', 'codex', 'grok'], ['claude', 'codex', 'grok'])
  // Codex writes half an answer and hits its limit; Grok takes over and is stopped at it.
  process.env.FAKE_SCRIPT = 'cut'
  process.env.FAKE_DELAY = '40'
  engine.send(room, 'Consult codex: look at the renders', 'workspace')
  const start = Date.now()
  while (!store.events(room).some((e) => e.kind === 'hands') || !engine.live(room).turns.some((x) => x.who === 'grok')) {
    assert.ok(Date.now() - start < 10000, 'Grok never took over')
    await new Promise((r) => setTimeout(r, 5))
  }
  engine.stop(room)
  await engine.idle(room)
  delete process.env.FAKE_SCRIPT
  delete process.env.FAKE_DELAY
  const before = calls().length
  engine.send(room, 'Go on with the cliffs', 'workspace')
  await engine.idle(room)
  assert.match(calls().slice(before).find((c) => c.name === 'claude')!.input!, /Built it\. Next I will deploy the/)
})

// The plan beside the room, kept through a tool: what an agent writes between two tool calls may
// arrive shortened, or not at all.
test('plan: it moves while the agent works, and is kept with the reply', async (t) => {
  const { store, engine, room, got } = await crewRoom(t, ['claude'], ['claude'])
  process.env.FAKE_WORK = '250'
  t.after(() => { delete process.env.FAKE_WORK })
  engine.send(room, 'PlanWork: correct the times', 'workspace')
  const seen = new Set<string>()
  const start = Date.now()
  while (!store.events(room).some((e) => e.kind === 'say')) {
    assert.ok(Date.now() - start < 10000, 'the reply never came')
    const s = engine.live(room).turns[0]?.steps
    if (s) seen.add(s.map((x) => (x.done ? 'x' : '-')).join(''))
    await new Promise((r) => setTimeout(r, 5))
  }
  await engine.idle(room)
  assert.ok(seen.has('---') && seen.has('x--'), 'seen while it ran: ' + [...seen])
  const { plan } = await import('../shared/plan')
  assert.deepEqual(plan(store.events(room)).map((s) => s.done), [true, true, true])
  assert.match(got()[1], /1 of 3 done.*“Correct the opening times”/)
  assert.match(got().at(-1)!, /all 3 done/i)

  // Each step has the work that went into it: the two that took a while have theirs, one after the
  // other, and what was done in them.
  const { workOf, workOn } = await import('../shared/worked')
  const events = store.events(room)
  const said = events.find((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }>
  const [read, fix, look] = plan(events)
  assert.ok(said.began! >= start - 50 && said.began! < read.at! && read.at! < fix.at! && fix.at! <= look.at! && look.at! <= said.at)
  assert.deepEqual([read, fix, look].map((s) => s.spans?.length), [1, 1, 1])
  assert.equal(read.spans![0].to, fix.spans![0].from, 'one starts where the last was closed')
  assert.ok(read.spans![0].from > said.began!, 'and the first where the plan was set')
  const [a, b, c] = [read, fix, look].map((s) => workOn(s, events)!)
  for (const w of [a, b]) assert.ok(w.ms >= 240 && w.ms < 5000, `took ${w.ms} ms`)
  assert.ok(c.ms < a.ms, 'the last was only looked at')
  assert.deepEqual([a.done, b.done, b.files, a.who, a.helped], ['Read a file', 'Changed a file', ['site/hours.html'], ['claude'], []])
  assert.ok(said.acts.every((x) => x.at! >= said.began! && x.at! <= said.at && x.ms !== undefined))
  const all = workOf(plan(events), events)
  assert.ok(Math.abs(all.steps.reduce((n, s) => n + s.share, 0) - 1) < 1e-9)
  assert.equal(all.work!.ms, a.ms + b.ms + c.ms)
})

test('plan: a stopped agent leaves it as it stood, and the next message names what is open', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['claude'], ['claude'])
  const { plan } = await import('../shared/plan')
  engine.send(room, 'PlanWork wait: correct the times', 'workspace')
  const start = Date.now()
  while (!engine.live(room).turns[0]?.steps?.[0].done) {
    assert.ok(Date.now() - start < 10000, 'the plan never moved')
    await new Promise((r) => setTimeout(r, 5))
  }
  engine.stop(room)
  await engine.idle(room)
  assert.deepEqual(plan(store.events(room)).map((s) => s.done), [true, false, false], 'also when it had not written a word')

  const sent = () => calls().filter((c) => c.input).at(-1)!.input!
  engine.send(room, 'PlanWork: go on', 'workspace')
  await engine.idle(room)
  assert.match(sent(), /plan beside the room, 1 of 3 done:\n- \[x\] Read the hall notes\n- \[ \] Correct the opening times\n- \[ \] Check the page on a phone\n/)
  engine.send(room, 'Thanks', 'workspace')
  await engine.idle(room)
  assert.doesNotMatch(sent(), /plan beside the room/, 'a finished plan needs no word')
})

test('plan: a step a crewmate ticks stays ticked once its answer is in', async (t) => {
  const { store, engine, room } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  const { plan } = await import('../shared/plan')
  engine.send(room, 'PlanWork help: correct the times', 'workspace')
  await engine.idle(room)
  assert.deepEqual(plan(store.events(room)).map((s) => [s.text, s.done]), [['Read the hall notes', true], ['Correct the opening times', true], ['Check the page on a phone', true]])
})

test('plan: whoever takes over from an agent that only got to plan has the whole plan', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['codex', 'claude'], ['codex', 'claude'])
  const { plan } = await import('../shared/plan')
  process.env.FAKE_SCRIPT = 'planned'
  t.after(() => { delete process.env.FAKE_SCRIPT })
  engine.send(room, 'Correct the times', 'workspace')
  await engine.idle(room)
  const events = store.events(room)
  assert.deepEqual(plan(events.slice(0, events.findIndex((e) => e.kind === 'wall') + 1)).map((s) => [s.text, s.done]), [['Read the hall notes', true], ['Correct the opening times', false]])
  assert.match(calls().find((c) => c.name === 'claude')!.input!, /1 of 2 done:\n- \[x\] Read the hall notes\n- \[ \] Correct the opening times\n/)
})

test('plan: what a helper had written when it was stopped is marked as help', async (t) => {
  const { store, engine, room } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  process.env.FAKE_DELAY = '60'
  t.after(() => { delete process.env.FAKE_DELAY })
  engine.send(room, 'Consult grok: look at the renders', 'workspace')
  const start = Date.now()
  while (!engine.live(room).turns.some((x) => x.who === 'grok' && x.text)) {
    assert.ok(Date.now() - start < 10000, 'Grok never wrote')
    await new Promise((r) => setTimeout(r, 5))
  }
  engine.stop(room)
  await engine.idle(room)
  const said = store.events(room).filter((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }>[]
  assert.deepEqual(said.map((e) => [e.who, !!e.helps]), [['grok', true], ['claude', false]])
  assert.equal(said[0].inside?.turn, said[1].turn, 'and stays where it was asked for')
})

// What a crewmate writes while it helps only ticks the plan of the one it helps.
test('plan: a list in a crewmate\'s answer to a line is not the plan the lead is told of', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  const at = Date.now()
  store.append(room, { id: 'p1', at, kind: 'you', text: 'Review the login page' } as Event)
  store.append(room, { id: 'p2', at, kind: 'say', who: 'claude', text: 'Asking Grok.', acts: [] } as Event)
  store.append(room, { id: 'p3', at, kind: 'hands', from: 'claude', to: 'grok', ask: 'review the login page', answer: 'Found three problems:\n- [ ] Escape the error text\n- [ ] Rate-limit the form\n- [ ] Drop the inline script', acts: [] } as Event)
  engine.send(room, 'Fix what Grok found', 'workspace')
  await engine.idle(room)
  assert.doesNotMatch(calls().find((c) => c.name === 'claude' && c.input)!.input!, /plan beside the room/)
})

test('plan: a crewmate helping out is not told its lists are pinned beside the room', async (t) => {
  const { store, engine, room, calls } = await crewRoom(t, ['claude', 'grok'], ['claude', 'grok'])
  const first = (from: number, who: string) => calls().slice(from).find((c) => c.name === who && c.input)!.input!
  // Asked through the room's tool.
  engine.send(room, 'Consult grok: look at the renders', 'workspace')
  await engine.idle(room)
  assert.match(first(0, 'claude'), /which Wolfpack pins beside the room/)
  assert.match(first(0, 'grok'), /The plan beside the room is kept by the agent you are helping/)
  assert.doesNotMatch(first(0, 'grok'), /pins beside the room/)
  // Asked on a line of its own, in a room where it has said nothing yet.
  const other = engine.create({ crew: ['claude', 'grok'], workspace: store.room(room)!.workspace }).id
  const before = calls().length
  engine.send(other, 'Find out what people think of agent limits', 'workspace')
  await engine.idle(other)
  assert.ok(store.events(other).some((e) => e.kind === 'hands' && !e.inside), 'answered on a line')
  assert.match(first(before, 'grok'), /The plan beside the room is kept by the agent you are helping/)
  assert.doesNotMatch(first(before, 'grok'), /pins beside the room/)
})

// The id of a room becomes the name of the folder that is deleted with it.
test('room: removing one that is not there deletes nothing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-remove-'))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  const other = join(tmpdir(), 'wolfpack-output', 'not-a-room')
  mkdirSync(other, { recursive: true })
  engine.remove('not-a-room')
  assert.ok(existsSync(other))
  rmSync(other, { recursive: true })
  store.flush()
})

// What an agent says passed and nothing showed is run by Wolfpack itself once the turn is over,
// where the mode lets it run without asking.
test('room: a claim nobody proved is checked without a click', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-claim-'))
  standIns(root, ['claude'])
  const work = join(root, 'work')
  mkdirSync(work)
  const suite = (script: string) => writeFileSync(join(work, 'package.json'), JSON.stringify({ name: 'w', scripts: { test: `node -e "${script}"` } }))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { isCheck, openChecks } = await import('../shared/needs')
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  const told: string[] = []
  const engine = new Engine(store, { emit: () => {}, notify: (_, words) => told.push(words), packs: () => [] })
  await engine.refresh()
  const make = () => engine.create({ crew: ['claude'], workspace: work }).id
  const runs = (room: string) => store.events(room).flatMap((e) => (e.kind === 'run' ? [[e.who, e.command, e.code, e.checks]] : []))
  const cards = (room: string) => store.events(room).filter((e) => e.kind === 'decide' && isCheck(e))

  suite('process.exit(1)')
  const room = make()
  engine.send(room, 'Claim: the tests', 'workspace')
  await engine.idle(room)
  assert.deepEqual(runs(room), [['wolfpack', 'npm test', 1, [cards(room)[0].id]]])
  assert.equal(openChecks(store.events(room)).length, 1, 'a failed check stays on offer')
  assert.match(told.at(-1)!, /npm test.*failed/)
  engine.decide(room, cards(room)[0].id, 1, 'workspace')
  await engine.idle(room)
  assert.match((store.events(room).findLast((e) => e.kind === 'you') as { text: string }).text, /`npm test` failed with exit 1/)

  suite('process.exit(0)')
  engine.send(room, 'Claim: again', 'workspace')
  await engine.idle(room)
  assert.deepEqual(runs(room).at(-1)!.slice(0, 3), ['wolfpack', 'npm test', 0])
  assert.equal(openChecks(store.events(room)).length, 0)
  assert.equal((store.events(room).findLast((e) => e.kind === 'chose') as { how?: string }).how, 'settled')
  // Proved by Wolfpack's own run, so the same claim with nothing edited since is not run again.
  engine.send(room, 'Claim: once more', 'workspace')
  await engine.idle(room)
  assert.equal(runs(room).length, 2)
  assert.equal((store.events(room).findLast((e) => e.kind === 'say') as { proof?: { ok: boolean }[] }).proof?.[0].ok, true)

  // A scratch file of the agent's own, written after its run, leaves the run standing.
  const scratch = make()
  engine.send(scratch, 'Claim: scratch', 'workspace')
  await engine.idle(scratch)
  assert.deepEqual(runs(scratch), [])
  assert.equal(cards(scratch).length, 0)

  // In Ask every command waits for a yes, so nothing runs by itself; the click still works.
  const asked = make()
  engine.send(asked, 'Claim: in ask', 'ask')
  await engine.idle(asked)
  assert.deepEqual(runs(asked), [])
  engine.decide(asked, cards(asked)[0].id, 0, 'workspace')
  await engine.idle(asked)
  assert.deepEqual(runs(asked), [['you', 'npm test', 0, [cards(asked)[0].id]]])

  // A message that waits goes first, and the check follows its answer, once.
  const busy = make()
  engine.send(busy, 'Claim: one', 'workspace')
  engine.send(busy, 'And another thing', 'workspace')
  await engine.idle(busy)
  assert.equal(runs(busy).length, 1)
  const order = store.events(busy).map((e) => e.kind)
  assert.ok(order.indexOf('run') > order.lastIndexOf('say'), 'after the waiting message was answered')

  // Stop ends a check that is running.
  suite('setTimeout(()=>{}, 20000)')
  const stopped = make()
  engine.send(stopped, 'Claim: slow', 'workspace')
  await until(() => engine.live(stopped).runs.length > 0, 'the check never started')
  assert.equal(engine.live(stopped).doing, 'Checking that the tests pass')
  const t0 = Date.now()
  engine.stop(stopped)
  await engine.idle(stopped)
  assert.ok(Date.now() - t0 < 15000, 'stopped, not waited out')
  assert.equal(openChecks(store.events(stopped)).length, 1, 'it can still be run')
  store.flush()
})
