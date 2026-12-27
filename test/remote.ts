import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test, type TestContext } from 'node:test'
import { Remote } from '../electron/remote'
import { Engine } from '../electron/room/engine'
import { Store } from '../electron/store'
import { resetPath } from '../electron/system'
import type { Access, Event } from '../shared/types'
import { fakeBins } from './lab/environment.mjs'

// The Telegram bot is held to the phone page's rules (electron/phone/calls.ts): a yes is for this once,
// a choice that runs something by itself is made on the computer, a line starting with ! never runs,
// and its mode stops short of Full access. Telegram is a stand-in for its API; the room is real.

const initial = process.env.WOLFPACK_PATH
afterEach(() => { if (initial) process.env.WOLFPACK_PATH = initial; else delete process.env.WOLFPACK_PATH; resetPath() })

async function until(what: string, ok: () => unknown) {
  for (const end = Date.now() + 8000; !ok();) {
    assert.ok(Date.now() < end, `never: ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

type Button = { text: string; callback_data: string }

async function bot(t: TestContext, access?: Access) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-telegram-'))
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), ['claude'])
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const work = join(root, 'work')
  mkdirSync(work)
  const room = engine.create({ crew: ['claude'], workspace: work }).id
  store.setKey('telegram', '1:x')
  store.saveSettings({ remote: { on: true, chat: 5, ...(access ? { access } : {}) } })
  const sent: { method: string; body: any }[] = [], updates: unknown[] = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.telegram.org/')) return real(url, init)
    const method = String(url).split('/').pop()!
    const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }))
    if (method === 'getMe') return ok({ username: 'lunch' })
    if (method === 'getUpdates') { await new Promise((r) => setTimeout(r, 10)); return ok(updates.splice(0)) }
    sent.push({ method, body: JSON.parse(String(init?.body)) })
    return ok(true)
  }
  const remote = new Remote(store, engine, { emit() {}, defaults: () => ({ crew: ['claude'], workspace: work }) })
  await remote.start()
  t.after(() => { remote.stop(); globalThis.fetch = real; engine.stopAll(); store.flush() })
  let n = 0
  const tap = (data: string) => updates.push({ update_id: ++n, callback_query: { id: `q${n}`, data, message: { message_id: n, chat: { id: 5 } } } })
  const write = (text: string) => updates.push({ update_id: ++n, message: { message_id: n, chat: { id: 5 }, text } })
  const told = (re: RegExp) => sent.filter((s) => s.method === 'sendMessage' && re.test(s.body.text)).length
  const last = () => sent.filter((s) => s.method === 'sendMessage').at(-1)!.body as { text: string; reply_markup?: { inline_keyboard: Button[][] } }
  return { work, store, engine, room, remote, tap, write, told, last }
}

test('telegram: a command is allowed for this once, never for good, and not from Plan', async (t) => {
  const b = await bot(t, 'plan')
  void b.engine.shell(b.room, 'you', 'echo yes> made.txt', 'ask')
  const asking = () => b.engine.live(b.room).runs.some((r) => r.state === 'asking')
  await until('the command asks', asking)
  await b.remote.forward(b.room, '')
  assert.match(b.last().text, /Plan/)
  assert.deepEqual(b.last().reply_markup!.inline_keyboard.map((r) => r.map((x) => x.text)), [['Don’t run']])
  const deny = b.last().reply_markup!.inline_keyboard[0][0].callback_data
  b.tap(deny.replace(/deny$/, 'once'))
  await until('Plan refuses', () => b.told(/Plan cannot approve this/))
  b.tap(deny.replace(/deny$/, 'always'))
  await until('a yes for good is refused', () => b.told(/for good on the computer/))
  assert.ok(asking(), 'the command still waits')

  await b.remote.set({ access: 'workspace' })
  await b.remote.forward(b.room, '')
  const buttons = b.last().reply_markup!.inline_keyboard
  assert.deepEqual(buttons.map((r) => r.map((x) => x.text)), [['Run', 'Don’t run']])
  b.tap(buttons[0][0].callback_data)
  await until('the command ran', () => b.store.events(b.room).some((e) => e.kind === 'run'))
  const run = b.store.events(b.room).find((e) => e.kind === 'run')
  assert.equal(run?.kind === 'run' && run.how, 'allowed once')
  assert.ok(existsSync(join(b.work, 'made.txt')))
})

test('telegram: a choice that runs a command, makes a flow or tries again is made on the computer', async (t) => {
  const b = await bot(t)
  b.store.append(b.room, { id: 'card-1', at: Date.now(), kind: 'decide', text: 'Claude says the tests pass, and nothing ran them.', options: [
    { label: 'Run the tests', action: { type: 'run', command: 'echo proved> proved.txt', claim: 'the tests pass' } },
    { label: 'Make it a flow', action: { type: 'flow', flow: { name: 'Nightly tests', steps: [{ text: 'Run the tests' }] } } },
    { label: 'Try again', action: { type: 'retry', who: 'claude', tools: ['Bash'] } },
    { label: 'Leave it', action: { type: 'accept' } },
  ] } as Event)
  await b.remote.forward(b.room, '')
  assert.match(b.last().text, /On the computer only: Run the tests, Make it a flow, Try again\./)
  assert.deepEqual(b.last().reply_markup!.inline_keyboard.flat().map((x) => x.text), ['Leave it'])
  for (const i of [0, 1, 2]) b.tap(`d:${b.room}:card-1:${i}`)
  await until('each is refused', () => b.told(/Make this choice on the computer/) === 3)
  assert.ok(!b.store.events(b.room).some((e) => e.kind === 'chose'))
  assert.equal(existsSync(join(b.work, 'proved.txt')), false)
  b.tap(`d:${b.room}:card-1:3`)
  await until('the other choice is taken', () => b.store.events(b.room).some((e) => e.kind === 'chose' && e.label === 'Leave it'))
})

test('telegram: what /setup finds is what is sent, and that it is set up on the computer', async (t) => {
  const b = await bot(t)
  writeFileSync(join(b.work, 'package.json'), JSON.stringify({ dependencies: { react: '19' } }))
  b.engine.send(b.room, 'Say hello', 'full')
  await b.engine.idle(b.room)
  b.engine.send(b.room, '/setup', 'full')
  await b.engine.idle(b.room)
  await b.remote.forward(b.room, 'Looked through the project. See what fits it')
  assert.match(b.last().text, /^Say hello: Looked through the project\. It is made with React\. What fits it: MCP servers: Context7\. You can set it up in this room on the computer\.$/)
  assert.doesNotMatch(b.last().text, /Claude:/, 'not the last answer of an agent')
  b.engine.fitted(b.room, 'Set up for you: the MCP server Context7.')
  await b.remote.forward(b.room, '')
  assert.match(b.last().text, /: Set up for you: the MCP server Context7\.$/)
  // For what was asked after it, it is no answer, also where no words came back.
  b.store.append(b.room, { id: 'next', at: Date.now(), kind: 'you', text: 'Fix the list' })
  await b.remote.forward(b.room, 'Done')
  assert.match(b.last().text, /^Say hello, Claude:/)
})

test('telegram: a line starting with ! is not run, and messages go in Auto at most', async (t) => {
  // Full access from an older Settings, or written by hand.
  const b = await bot(t, 'full')
  const modes: Access[] = []
  const send = b.engine.send.bind(b.engine)
  b.engine.send = ((room, text, access, o) => { modes.push(access); return send(room, text, access, o) }) as typeof b.engine.send
  b.write('!echo ran> ran.txt')
  b.write('/new !echo ran> ran.txt')
  await until('both are refused', () => b.told(/Commands run on the computer only/) === 2)
  b.write('How are the tests?')
  await until('the message went', () => modes.length === 1)
  assert.deepEqual(modes, ['workspace'])
  await b.engine.idle(b.room)
  assert.equal(existsSync(join(b.work, 'ran.txt')), false)
  assert.equal(b.engine.summaries().length, 1, '/new made no room for it')
})

test('telegram: Settings can set Plan, Ask or Auto, never Full access', async (t) => {
  const b = await bot(t, 'workspace')
  await b.remote.set({ access: 'full' })
  assert.equal(b.store.settings.remote?.access, 'workspace')
  await b.remote.set({ access: 'plan' })
  assert.equal(b.store.settings.remote?.access, 'plan')
  await b.remote.set({ access: 'anything', on: 'yes', token: 7 })
  assert.deepEqual([b.store.settings.remote?.access, b.store.settings.remote?.on, b.store.keys().telegram], ['plan', true, '1:x'])
})
