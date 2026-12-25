import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { resetPath } from '../electron/system'
import { fakeBins } from './lab/environment.mjs'

const initial = process.env.WOLFPACK_PATH
afterEach(() => {
  for (const key of Object.keys(process.env)) if (/^FAKE_(LOG|DELAY|SCRIPT|RUNNING|QUIET|LIMITS)$/.test(key)) delete process.env[key]
  if (initial) process.env.WOLFPACK_PATH = initial
  else delete process.env.WOLFPACK_PATH
  resetPath()
})

const plain = { seal: (t: string) => t, open: (t: string) => t }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(ok: () => boolean, what: string) {
  const start = Date.now()
  while (!ok()) {
    assert.ok(Date.now() - start < 10000, what)
    await wait(10)
  }
}
const calls = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).length : 0)

async function start(root: string) {
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), plain)
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  return { store, engine }
}

function setup(name: string) {
  const root = mkdtempSync(join(tmpdir(), `wolfpack-${name}-`))
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), ['claude'])
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
  const log = (process.env.FAKE_LOG = join(root, 'calls.jsonl'))
  return { root, log }
}

// Closing in the middle of a turn, with a message waiting behind it.
async function closeMidTurn(root: string, log: string) {
  process.env.FAKE_DELAY = '300'
  const first = await start(root)
  const room = first.engine.create({ crew: ['claude'], workspace: root })
  first.engine.send(room.id, 'Fix the login bug', 'workspace')
  await until(() => calls(log) > 0, 'the agent never started')
  first.engine.send(room.id, 'Then the README', 'workspace')
  first.engine.stopAll()
  first.store.flush()
  delete process.env.FAKE_DELAY
  return { id: room.id, first }
}

test('closing mid-turn keeps the turn as cut short and the queue, and hands nothing back to a closing window', async () => {
  const { root, log } = setup('cut')
  const { id, first } = await closeMidTurn(root, log)
  const meta = first.store.room(id)!
  assert.equal(meta.cut?.who, 'claude')
  assert.equal(meta.cut?.how, 'closed')
  assert.equal(meta.running, undefined)
  assert.deepEqual(meta.queue?.map((q) => q.text), ['Then the README'])
  assert.equal(first.engine.live(id).back, undefined)
  const said = first.store.events(id).filter((e) => e.kind === 'say') as { error?: string }[]
  assert.ok(said.every((e) => e.error !== 'Stopped'), 'closing is not the person pressing Stop')
})

test('after the next start the room shows it was cut, and nothing runs until Continue', async () => {
  const { root, log } = setup('cut2')
  const { id } = await closeMidTurn(root, log)
  const before = calls(log)
  const next = await start(root)
  next.engine.recoverCuts()
  await wait(300)
  assert.equal(next.store.room(id)?.cut?.who, 'claude')
  assert.equal(next.store.room(id)?.queue?.length, 1)
  assert.equal(calls(log), before, 'no agent ran without the tick')
  next.engine.stopAll()
})

test('Continue goes on in the same session, tells the agent, and sends the waiting messages in order', async () => {
  const { root, log } = setup('cut3')
  const { id } = await closeMidTurn(root, log)
  const before = calls(log)
  const next = await start(root)
  next.engine.recoverCuts()
  next.engine.continueCut(id)
  await next.engine.idle(id)
  await until(() => calls(log) >= before + 2, 'the agent did not carry on and answer the queue')
  await next.engine.idle(id)
  const you = next.store.events(id).filter((e) => e.kind === 'you').map((e) => (e as { text: string }).text)
  assert.match(you[1], /already done/)
  assert.equal(you[2], 'Then the README')
  const meta = next.store.room(id)!
  assert.equal(meta.cut, undefined)
  await until(() => !meta.queue, 'the written queue was not cleared')
  next.engine.stopAll()
})

test('a turn that was running when the app died (a crash, a power cut) is found cut short', async () => {
  const { root, log } = setup('cut4')
  process.env.FAKE_DELAY = '300'
  const first = await start(root)
  const room = first.engine.create({ crew: ['claude'], workspace: root })
  first.engine.send(room.id, 'Fix the login bug', 'workspace')
  await until(() => calls(log) > 0, 'the agent never started')
  await wait(100)
  first.store.flush()
  delete process.env.FAKE_DELAY
  assert.equal(first.store.room(room.id)?.running?.who, 'claude')
  // The app is gone here: a second one reads what was written.
  const next = await start(root)
  next.engine.recoverCuts()
  const meta = next.store.room(room.id)!
  assert.equal(meta.cut?.how, 'crashed')
  assert.equal(meta.running, undefined)
  next.engine.stopAll()
  first.engine.stopAll()
})

test('with the tick the room carries on by itself, once, and not at all without it', async () => {
  const { root, log } = setup('cut5')
  const { id } = await closeMidTurn(root, log)
  const before = calls(log)
  const next = await start(root)
  next.store.saveSettings({ carryOn: true })
  next.engine.recoverCuts()
  await until(() => calls(log) >= before + 2, 'it did not carry on by itself')
  await next.engine.idle(id)
  const done = calls(log)
  next.engine.recoverCuts()
  await wait(300)
  assert.equal(calls(log), done, 'a second start-up pass does not repeat it')
  assert.equal(next.store.room(id)?.cut, undefined)
  next.engine.stopAll()
})

test('a turn that keeps killing the app is not carried on again and again', async () => {
  const { root, log } = setup('cut6')
  const { id, first } = await closeMidTurn(root, log)
  first.store.update(id, (m) => { m.autos = 2 })
  first.store.flush()
  const before = calls(log)
  const next = await start(root)
  next.store.saveSettings({ carryOn: true })
  next.engine.recoverCuts()
  await wait(300)
  assert.equal(calls(log), before)
  assert.equal(next.store.room(id)?.cut?.who, 'claude')
  next.engine.stopAll()
})

test('Not now gives the waiting messages back to the message box', async () => {
  const { root, log } = setup('cut7')
  const { id } = await closeMidTurn(root, log)
  const next = await start(root)
  next.engine.recoverCuts()
  next.engine.dismissCut(id)
  assert.equal(next.engine.live(id).back?.text, 'Then the README')
  assert.equal(next.store.room(id)?.cut, undefined)
  next.engine.stopAll()
})
