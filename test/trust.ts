import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { resetPath } from '../electron/system'
import { fakeBins } from './lab/environment.mjs'

function standIns(root: string, names: string[]) {
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), names)
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
}

const initial = process.env.WOLFPACK_PATH
afterEach(() => {
  for (const key of Object.keys(process.env)) if (/^FAKE_(LOG|DELAY|SCRIPT|RUNNING|QUIET|LIMITS)$/.test(key)) delete process.env[key]
  if (initial) process.env.WOLFPACK_PATH = initial
  else delete process.env.WOLFPACK_PATH
  resetPath()
})

async function setup(names: string[], snaps?: unknown) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-trust-'))
  const work = join(root, 'work')
  mkdirSync(work)
  standIns(root, names)
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const emitted: { channel: string; data: unknown }[] = []
  const engine = new Engine(store, { emit: (channel: string, data: unknown) => { emitted.push({ channel, data }) }, notify: () => {}, packs: () => [] } as never, undefined, snaps as never)
  await engine.refresh()
  return { root, work, store, engine, emitted }
}

// Finding 1: a message with no checkpoint says so and why, instead of a Rewind button just missing.
test('trust: a skipped checkpoint is recorded with its reason', async () => {
  const { work, store, engine } = await setup(['claude'], { attempt: async () => ({ why: 'git was not found on this computer' }), take: async () => null })
  const room = engine.create({ crew: ['claude'], workspace: work })
  engine.send(room.id, 'Do it', 'workspace')
  await engine.idle(room.id)
  const first = store.events(room.id)[0]
  const meta = store.room(room.id)!
  assert.deepEqual(meta.unsaved, [{ event: first.id, why: 'git was not found on this computer' }])
  assert.equal(meta.checkpoints, undefined)
  store.flush()
})

test('trust: Snapshots says why it took none', async () => {
  const { homedir } = await import('node:os')
  const { Snapshots } = await import('../electron/snap')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-trustsnap-'))
  const r = await new Snapshots(join(root, 'snaps')).attempt(homedir(), 'x')
  assert.ok('why' in r && /too broad|git was not found/.test(r.why), JSON.stringify(r))
  const work = join(root, 'work')
  mkdirSync(work)
  const ok = await new Snapshots(join(root, 'snaps')).attempt(work, 'y')
  assert.ok('ref' in ok || /git was not found/.test((ok as { why: string }).why))
})

const decides = (store: { events(room: string): { kind: string }[] }, room: string) => store.events(room).filter((e) => e.kind === 'decide') as unknown as { text: string; options: { label: string; action: { type: string; who?: string } }[] }[]

// Finding 4: a failed turn is handed on only inside the crew; anyone else, or anyone paid per token, is asked first.
test('trust: a network failure offers a plain retry first and does not call an agent outside the crew', async () => {
  const { work, root, store, engine } = await setup(['claude', 'grok'])
  process.env.FAKE_LOG = join(root, 'calls.jsonl')
  process.env.FAKE_SCRIPT = 'network'
  const room = engine.create({ crew: ['claude'], workspace: work })
  engine.send(room.id, 'Do it', 'workspace')
  await engine.idle(room.id)
  const { existsSync, readFileSync } = await import('node:fs')
  const calls = existsSync(process.env.FAKE_LOG) ? readFileSync(process.env.FAKE_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
  assert.ok(!calls.some((c) => c.name === 'grok' && /Do it/.test(c.input ?? '')), 'grok is not in the room and was not called')
  const [card] = decides(store, room.id)
  assert.ok(card, 'the person is asked: ' + JSON.stringify(store.events(room.id)))
  assert.match(card.options[0].label, /^Try again/)
  assert.equal(card.options[0].action.who, 'claude')
  assert.ok(card.options.some((o) => o.label === 'Let Grok take over' && o.action.who === 'grok'), 'handing it outside is a choice, named')
  assert.match(card.text, /Grok is not in this room\./)
  assert.equal(card.options.at(-1)!.label, 'Leave it')
  store.flush()
})

test('trust: a limit inside the crew still hands on by itself, outside it asks', async () => {
  const a = await setup(['codex', 'claude'])
  process.env.FAKE_LOG = join(a.root, 'calls.jsonl')
  const crewed = a.engine.create({ crew: ['codex', 'claude'], workspace: a.work })
  a.engine.send(crewed.id, 'Do it', 'workspace')
  await a.engine.idle(crewed.id)
  assert.equal(decides(a.store, crewed.id).length, 0, 'a crewmate took over without a question')
  assert.ok(a.store.events(crewed.id).some((e) => e.kind === 'wall' && (e as { to: string }).to === 'claude'))
  const alone = a.engine.create({ crew: ['codex'], workspace: a.work })
  a.engine.send(alone.id, 'Do it', 'workspace')
  await a.engine.idle(alone.id)
  const [card] = decides(a.store, alone.id)
  assert.ok(card && card.options.some((o) => o.action.who === 'claude'), 'Claude is offered, not started')
  assert.ok(!a.store.events(alone.id).some((e) => e.kind === 'say' && (e as { who: string }).who === 'claude'))
  a.store.flush()
})

// The owner chose on 23 Dec that a room in Full access stays in it after a restart, as before;
// only a value that is not a mode starts in Auto.
test('trust: the mode the person chose, Full access too, is carried to the next start', async () => {
  const { startAccess, keepAccess } = await import('../shared/access')
  assert.equal(startAccess('full'), 'full')
  assert.equal(startAccess('ask'), 'ask')
  assert.equal(startAccess('plan'), 'plan')
  assert.equal(startAccess('workspace'), 'workspace')
  assert.equal(startAccess(undefined), 'workspace')
  assert.equal(startAccess('anything'), 'workspace')
  assert.equal(keepAccess('full'), 'full')
  assert.equal(keepAccess('ask'), 'ask')
})

// Finding 3: a command line agent that goes quiet is asked about after a spell, never given up on.
test('trust: a silent command line agent raises one row, and Keep waiting asks again only later', async () => {
  const { work, store, engine } = await setup(['claude'])
  process.env.FAKE_DELAY = '200'
  engine.silentAfter = 120
  engine.silentTick = 20
  const room = engine.create({ crew: ['claude'], workspace: work })
  engine.send(room.id, 'Do it', 'workspace')
  const wait = async (ok: () => boolean) => { const t = Date.now(); while (!ok()) { assert.ok(Date.now() - t < 5000, 'timed out'); await new Promise((r) => setTimeout(r, 20)) } }
  await wait(() => !!engine.live(room.id).turns[0])
  const turn = engine.live(room.id).turns[0]
  assert.ok(turn.heard === undefined || turn.heard >= turn.started)
  await wait(() => !!engine.live(room.id).turns[0]?.silent)
  engine.keepWaiting(room.id)
  assert.equal(turn.silent, undefined)
  await engine.idle(room.id)
  assert.equal(store.events(room.id).at(-1)!.kind, 'say')
  store.flush()
})

test('trust: the live line only says times the app measured', async () => {
  const { heardLine, spell } = await import('../shared/quiet')
  const t0 = 1_000_000
  assert.equal(heardLine(t0, undefined, t0 + 900e3), '', 'nothing heard yet means no claim about it')
  assert.equal(heardLine(t0, t0 + 800e3, t0 + 840e3), '', 'under a minute stays on the clock')
  assert.equal(heardLine(t0, t0 + 540e3, t0 + 900e3), 'working 15 min, last output 6 min ago')
  assert.equal(spell(5000), '5 s')
})

// Finding 2: saving that keeps failing is said out loud, and quitting does not claim all is well.
test('trust: a room that cannot be written more than once raises a lasting notice with Retry', async () => {
  const { mkdirSync: mk, rmSync, writeFileSync } = await import('node:fs')
  const trouble = await import('../electron/trouble')
  const seen: unknown[] = []
  trouble.onTrouble((t) => seen.push(t))
  const { root, store, engine, work } = await setup(['claude'])
  const meta = engine.create({ crew: ['claude'], workspace: work })
  store.flush()
  const log = join(root, 'data', 'rooms', `${meta.id}.jsonl`)
  rmSync(log, { force: true })
  mk(log)
  store.append(meta.id, { kind: 'note', text: 'one', id: 'a', at: 1 })
  assert.equal(trouble.snapshot().saving, undefined, 'one failure is not yet a notice')
  store.append(meta.id, { kind: 'note', text: 'two', id: 'b', at: 2 })
  const saving = trouble.snapshot().saving
  assert.ok(saving && saving.rooms.includes(meta.id) && /./.test(saving.why), JSON.stringify(saving))
  const { shouldAsk } = await import('../shared/leaving')
  assert.equal(shouldAsk({ working: 0, settled: false, quitting: true, lastWindow: true, stays: false, unsaved: true }), true)
  assert.equal(shouldAsk({ working: 0, settled: false, quitting: true, lastWindow: true, stays: false }), false)
  rmSync(log, { recursive: true })
  writeFileSync(log, '')
  store.flush()
  assert.equal(trouble.snapshot().saving, undefined, 'the notice goes when the write works')
  store.flush()
  trouble.onTrouble(() => {})
})

test('trust: a damaged room list set aside is told with where it went and what stood in', async () => {
  const { writeFileSync } = await import('node:fs')
  const { Store } = await import('../electron/store')
  const trouble = await import('../electron/trouble')
  trouble.acknowledged()
  const { root, store: a, engine, work } = await setup(['claude'])
  const dir = join(root, 'data')
  // Written twice: the backup is the list as it was before the last write.
  engine.create({ crew: ['claude'], workspace: work })
  a.flush()
  engine.create({ crew: ['claude'], workspace: work })
  a.flush()
  writeFileSync(join(dir, 'rooms.json'), '{ not json')
  new Store(dir, { seal: (t: string) => t, open: (t: string) => t })
  const [one] = trouble.snapshot().aside
  assert.equal(one.what, 'room list')
  assert.equal(one.restored, 'backup')
  assert.match(one.moved, /rooms\.json\.unreadable-/)
  const { aside } = await import('../src/ui/Trouble')
  assert.match(aside(one), /restored the room list from the backup of \d\d:\d\d/)
  trouble.acknowledged()
  assert.equal(trouble.snapshot().aside.length, 0)
})

// Finding 6: rows that are not bugs say what to do and carry no Report this.
test('trust: not installed and signed out point to Agents', async () => {
  const { wallFix, wallWhy } = await import('../shared/wall')
  assert.equal(wallFix('OpenCode is not installed on this computer'), 'install')
  assert.equal(wallFix('Not logged in · Please run /login'), 'signin')
  assert.equal(wallFix('is not signed in yet'), 'signin')
  assert.equal(wallFix('API Error: 500 overloaded'), null)
  assert.equal(wallWhy('Claude', 'Not logged in · Please run /login'), 'Claude is signed out. Sign in again in Agents')
  assert.match(wallWhy('Claude', 'OAuth token has expired (401)'), /signed out/)
  assert.match(wallWhy('DeepSeek', '401 Authentication Fails'), /refused its API key/)
})

// Finding 7: a figure on a subscription is list price, said in words; "$" alone is for API keys.
test('trust: costs on a subscription read as list price', async () => {
  const { costWords } = await import('../shared/cost')
  assert.equal(costWords('48¢', 'cli'), 'worth 48¢ at API prices')
  assert.equal(costWords('48¢', 'cli', true), 'worth 48¢')
  assert.equal(costWords('48¢', 'local'), 'worth 48¢ at API prices')
  assert.equal(costWords('48¢', 'api'), '48¢')
  assert.equal(costWords('$2.10', undefined), 'worth $2.10 at API prices')
})

// Finding 8: a flow run missed because the computer was off is written down.
test('trust: a skipped flow run is recorded with its reason', async () => {
  const { work, root, store, engine } = await setup(['claude'])
  const { Flows } = await import('../electron/flows')
  const flows = new Flows(store, engine, { emit: () => {}, notify: () => {} })
  const flow = flows.put({ name: 'Monday digest', steps: [{ to: 'claude', text: 'Sum up' }], crew: ['claude'], workspace: work, access: 'plan', every: 'day', at: '08:00' })
  const missed = Date.now() - 20 * 3600e3
  store.flows.find((f) => f.id === flow.id)!.next = missed
  flows.start()
  flows.stop()
  const f = store.flows.find((x) => x.id === flow.id)!
  assert.deepEqual(f.skipped, [{ at: missed, why: 'the computer was off' }])
  assert.ok(f.next! > Date.now())
  assert.equal(f.runs.length, 0)
  void root
  store.flush()
})
