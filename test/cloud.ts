import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test, type TestContext } from 'node:test'
import { Hands } from '../electron/hands'
import { resetPath } from '../electron/system'
import type { Access, AgentInfo, Event, RoomMeta } from '../shared/types'
import { fakeBins } from './lab/environment.mjs'

// Devin Cloud: Devin's own tool driving Devin's own computers, through `devin acp --cloud`. The
// stand-in in test/fake-acp.mjs says what the real one said on 24 Dec 2026, and none of it reaches
// Devin: no session is made there and no credit is spent.
const VARS = ['FAKE_LOG', 'FAKE_SESSIONS', 'FAKE_CLOUD', 'FAKE_REPOS', 'FAKE_WORK', 'APPDATA', 'XDG_DATA_HOME', 'WOLFPACK_PATH', 'WOLFPACK_PATH_ONLY']
const kept = VARS.map((k) => [k, process.env[k]] as const)
afterEach(() => { for (const [k, v] of kept) if (v === undefined) delete process.env[k]; else process.env[k] = v; resetPath() })
const folder = (name = 'lb-cloud-') => mkdtempSync(join(tmpdir(), name))
const SLEEP = "You've hit OpenAI's limit for using your ChatGPT plan in other apps (separate from ChatGPT's usage page). Resume once it resets, or turn off ChatGPT token sharing to use Devin credits."
const MANAGE = 'https://app.devin.ai/org/team/settings/integrations'

function standIn(signed = true) {
  const root = folder('wolfpack-cloud-test-')
  Object.assign(process.env, {
    WOLFPACK_PATH: fakeBins(join(root, 'bin'), ['devin']), WOLFPACK_PATH_ONLY: '1', FAKE_LOG: join(root, 'calls.jsonl'), FAKE_SESSIONS: join(root, 'sessions.json'),
    APPDATA: join(root, 'roaming'), XDG_DATA_HOME: join(root, 'roaming'),
  })
  if (signed) {
    const login = join(root, 'roaming', 'devin', 'credentials.toml')
    mkdirSync(dirname(login), { recursive: true })
    writeFileSync(login, 'windsurf_api_key = "x"\n')
  }
  resetPath()
  return root
}
const calls = () => (existsSync(process.env.FAKE_LOG!) ? readFileSync(process.env.FAKE_LOG!, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) as any[]
const cloudCalls = () => calls().filter((c) => c.name === 'devin-cloud')

// A git folder whose origin is remote, written the way git writes it, so no git is needed.
function repoAt(dir: string, remote: string) {
  mkdirSync(join(dir, '.git'), { recursive: true })
  writeFileSync(join(dir, '.git', 'config'), `[core]\n\trepositoryformatversion = 0\n[remote "upstream"]\n\turl = https://github.com/other/fork.git\n[remote "origin"]\n\turl = ${remote}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`)
}

type Say = Extract<Event, { kind: 'say' }>
async function inRoom(t: TestContext, o: { access?: Access; remote?: string; model?: string } = {}) {
  const root = standIn()
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const work = join(root, 'work')
  mkdirSync(work)
  if (o.remote) repoAt(work, o.remote)
  const hands = new Hands()
  await hands.start()
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  store.saveSettings({ route: 'order', ...(o.model ? { models: { 'devin-cloud': o.model } } : {}) })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, hands)
  await engine.refresh()
  const { id } = engine.create({ crew: ['devin-cloud'], workspace: work } as Parameters<typeof engine.create>[0])
  t.after(() => { hands.stop(); store.flush() })
  const say = async (text = 'Run the check.', mode = o.access ?? 'workspace') => {
    engine.send(id, text, mode)
    await engine.idle(id)
    return store.events(id).filter((e): e is Say => e.kind === 'say').at(-1)!
  }
  const said = await say()
  // A turn that ended with nothing said is a note in the room on why, and the work goes on elsewhere.
  const wall = () => store.events(id).flatMap((e) => (e.kind === 'wall' ? [e.reason] : [])).at(-1)
  return { root, work, id, store, engine, said, say, wall }
}
const rows = (s: Say) => s.acts.map((a) => (a.t === 'cmd' ? ['cmd', a.command, a.exit] : a.t === 'tool' ? ['tool', a.name, a.detail, a.ok] : [a.t]))
const LINK = /\[Open this session in Devin\]\(https:\/\/app\.devin\.ai\/sessions\/[0-9a-f]+\)/

test('devin-cloud: listed right after Devin, signed in with Devin, with the cloud models and no levels', async () => {
  standIn()
  const { detect, listedFor, effortsFor } = await import('../electron/agents')
  const agents = await detect({}, {}, {}, [])
  const at = agents.findIndex((a) => a.id === 'devin')
  const cloud = agents[at + 1]
  assert.deepEqual([cloud.id, cloud.name, cloud.cloud, cloud.bin, cloud.found, cloud.ready, cloud.version], ['devin-cloud', 'Devin Cloud', 'devin', 'devin', true, true, '3000.18.2'])
  const swe = (base: string) => ['low', 'medium', 'high', 'xhigh', 'max'].map((l) => `${base}-${l}`)
  assert.deepEqual((await listedFor('devin-cloud', {})).map((m) => [m.id, m.name, m.as]), [
    ['devin-auto', 'Fusion', undefined], ['devin-ultra', 'Ultra', undefined], ['devin-fast-ultra', 'Ultra Fast', undefined], ['devin-2-5', 'Normal', ['']],
    ['devin-fast-opus', 'Normal Fast', undefined], ['devin_lite', 'Lite', undefined],
    ['devin-swe21', 'SWE-2.1 (Preview)', swe('devin-swe21')], ['devin-swe21-lightning', 'SWE-2.1 (Ultrafast)', swe('devin-swe21-lightning')],
    ['devin-opus-5-6', 'Claude Opus 5.6 (Preview)', undefined],
  ], 'a model with levels is one, its levels are its thinking levels, and a faster way says whose it is')
  assert.equal((await listedFor('devin-cloud', {})).find((m) => m.id === 'devin-swe21')?.says, "Cognition's latest model. Preview available until Jan 4")
  assert.deepEqual(await effortsFor('devin-cloud', 'devin-swe21'), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(await effortsFor('devin-cloud', 'devin-swe21-lightning'), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(await effortsFor('devin-cloud', 'devin-2-5'), [])
  assert.deepEqual(await effortsFor('devin-cloud'), [], 'Devin\'s own choice has none')
  assert.ok(cloudCalls().some((c) => c.made) && !cloudCalls().some((c) => c.prompt), 'a session that is never sent a word costs nothing')
})

test('devin-cloud: a model and a thinking level are the Devin version of that level', async () => {
  standIn()
  const { detect, run } = await import('../electron/agents')
  await detect({}, {}, {}, [])
  const at = folder()
  const version = async (model: string, effort?: string) => {
    const before = cloudCalls().length
    const r = await run('devin-cloud', { prompt: 'Hi', system: '', cwd: at, access: 'workspace', model, effort, fresh: false }, {}, () => {}).done
    assert.equal(r.error, undefined, `${model} ${effort}`)
    return [cloudCalls().slice(before).find((c) => c.prompt)?.model, r.model]
  }
  assert.deepEqual(await version('devin-swe21', 'xhigh'), ['devin-swe21-xhigh', 'devin-swe21-xhigh'])
  assert.deepEqual(await version('devin-swe21-lightning', 'low'), ['devin-swe21-lightning-low', 'devin-swe21-lightning-low'])
  assert.deepEqual(await version('devin-swe21'), ['devin-swe21-medium', 'devin-swe21-medium'], 'Default is the middle one')
  assert.deepEqual(await version('devin-swe21', 'minimal'), ['devin-swe21-medium', 'devin-swe21-medium'], 'one it does not have too')
  assert.deepEqual(await version('devin-swe21-high'), ['devin-swe21-high', 'devin-swe21-high'], 'a level picked as a model before still is that one')
  assert.deepEqual(await version('devin_lite', 'high'), ['devin_lite', 'devin_lite'], 'a model without levels takes none')
})

test('devin-cloud: the pickers get the names Devin gives its models', async () => {
  standIn()
  const { detect, offeredFor, modelsFor } = await import('../electron/agents')
  const { modelName, nameIn } = await import('../src/lib/modelnames')
  await detect({}, {}, {}, [])
  const list = await offeredFor('devin-cloud', {})
  assert.deepEqual((await modelsFor('devin-cloud', {})), list.map((m) => m.id))
  assert.equal(nameIn(list, 'devin_lite'), 'Lite')
  assert.equal(nameIn(list, 'devin-fast-opus'), 'Normal Fast')
  assert.equal(nameIn(list, 'devin-swe21'), 'SWE-2.1 (Preview)')
  assert.equal(nameIn(list, 'devin-swe21-xhigh'), 'SWE-2.1 (Preview), Extra high', 'a level picked as a model before is named with its level')
  assert.equal(nameIn(list, 'gpt-6-sol'), 'GPT-6 Sol', 'one its tool does not name is said the usual way')
  assert.equal(nameIn(null, 'claude-opus-5-6'), modelName('claude-opus-5-6'))
})

test('devin-cloud: not signed in to Devin is not signed in to Devin Cloud either', async () => {
  standIn(false)
  const { detect } = await import('../electron/agents')
  const cloud = (await detect({}, {}, {}, [])).find((a) => a.id === 'devin-cloud')!
  assert.deepEqual([cloud.found, cloud.ready, cloud.note], [true, false, 'is not signed in yet'])
})

test('devin-cloud: a turn runs on its own computer, on the repository of the folder, with the model picked', async (t) => {
  process.env.FAKE_REPOS = 'someone/else,Acme/Box'
  const r = await inRoom(t, { remote: 'git@github.com:acme/box.git', model: 'devin_lite' })
  assert.equal(r.said.error, undefined)
  assert.match(r.said.text, /^Ran it: wolfpack-ok\.\n\n\[Open this session in Devin\]\(https:\/\/app\.devin\.ai\/sessions\/[0-9a-f]+\)$/)
  const hello = cloudCalls().find((c) => c.hello).hello
  assert.deepEqual([hello.clientCapabilities.fs, hello.clientCapabilities.terminal], [{ readTextFile: false, writeTextFile: false }, false], 'nothing of this computer is offered')
  assert.deepEqual(cloudCalls().find((c) => c.made).servers, [], 'the room lends it no tools: it cannot reach them')
  assert.deepEqual(cloudCalls().filter((c) => c.set).map((c) => [c.set, c.to]), [['repos', 'Acme/Box'], ['devin_version', 'devin_lite']])
  const sent = cloudCalls().find((c) => c.prompt)
  assert.deepEqual([sent.model, sent.repos, sent.platform], ['devin_lite', 'Acme/Box', 'linux'])
  assert.match(sent.prompt, /^Wolfpack: Devin put their repository Acme\/Box on your computer\. Work there, and hand your changes back as a pull request\.\n\n/)
  assert.match(sent.prompt, /cannot reach/, 'and the rules say whose computer it is on')
  assert.deepEqual(rows(r.said), [['cmd', 'echo wolfpack-ok', 0], ['tool', 'Edit', '/home/ubuntu/repos/box/notes.md', true]], 'its edit is not a change in this folder')
  assert.deepEqual(readdirSync(r.work), ['.git'], 'and nothing here changed')
})

test('devin-cloud: a repository that is not connected to Devin is named, with where to connect it', async (t) => {
  process.env.FAKE_REPOS = 'someone/else'
  await inRoom(t, { remote: 'https://github.com/acme/box' })
  assert.ok(!cloudCalls().some((c) => c.set === 'repos'))
  assert.match(cloudCalls().find((c) => c.prompt).prompt, new RegExp(`^Wolfpack: Their folder's repository, acme/box on github\\.com, is not connected to Devin, so you have no copy of it\\. They connect it at ${MANAGE.replace(/[./]/g, '\\$&')}\\.\\n\\n`))
})

test('devin-cloud: a folder without a repository starts without its files', async (t) => {
  await inRoom(t)
  assert.match(cloudCalls().find((c) => c.prompt).prompt, /^Wolfpack: Their folder has no repository you could clone, so you start without their files\.\n\n/)
})

test('devin-cloud: the next message goes on in the same session, told once', async (t) => {
  const r = await inRoom(t)
  const first = cloudCalls().find((c) => c.made).made
  const again = await r.say('And once more.')
  assert.equal(cloudCalls().filter((c) => c.made).length, 1)
  assert.equal(cloudCalls().find((c) => c.resumed)?.resumed, first)
  assert.deepEqual(cloudCalls().find((c) => c.resumed).servers, [])
  const second = cloudCalls().filter((c) => c.prompt).at(-1).prompt
  assert.doesNotMatch(second, /^Wolfpack:/, 'where it works is said once')
  assert.equal(again.text, 'Ran it: wolfpack-ok.', 'what it tells again is no news, and the link came the first time')
})

test('devin-cloud: Plan and Ask: it does not start, and says why', async (t) => {
  const r = await inRoom(t, { access: 'plan' })
  assert.equal(r.said, undefined)
  assert.equal(r.wall(), 'Devin Cloud works on its own computer and does not ask before each step, so it does not run in Plan mode. Switch the room to Auto to use it.')
  await r.say('Now in Ask.', 'ask')
  assert.match(r.wall() ?? '', /so it does not run in Ask mode\./)
  assert.ok(!cloudCalls().length, 'the tool was never started')
})

test('devin-cloud: no usage left at Devin: the room says so in full, with where to look', async (t) => {
  process.env.FAKE_CLOUD = 'quota'
  const r = await inRoom(t)
  assert.equal(r.said, undefined, 'no session was started, so there is none to open')
  assert.equal(r.wall(), 'Devin Cloud did not start: Devin says your account has no usage left. See Settings, Usage & Limits on app.devin.ai.')
  assert.equal(r.store.spent['devin-cloud'], undefined, 'nobody knows when it is back, so it is no limit with a made up time')
})

test('devin-cloud: a session Devin refused is still a draft, told where it works when it begins', async (t) => {
  process.env.FAKE_CLOUD = 'quota'
  process.env.FAKE_REPOS = 'acme/box'
  const r = await inRoom(t, { remote: 'https://github.com/acme/box.git' })
  assert.match(r.wall() ?? '', /no usage left/)
  process.env.FAKE_CLOUD = 'works'
  const again = await r.say('Now there is usage.')
  assert.equal(cloudCalls().filter((c) => c.made).length, 1, 'Devin kept the draft, and it is opened again')
  assert.ok(cloudCalls().some((c) => c.resumed))
  const sent = cloudCalls().filter((c) => c.prompt).at(-1)
  assert.match(sent.prompt, /^Wolfpack: Devin put their repository acme\/box on your computer\./)
  assert.equal(sent.repos, 'acme/box')
  assert.match(again.text, /^Ran it: wolfpack-ok\.\n\n\[Open this session in Devin\]/)
})

test('devin-cloud: put to sleep by Devin: the room says why in Devin\'s words, with the session to open', async (t) => {
  process.env.FAKE_CLOUD = 'asleep'
  const r = await inRoom(t)
  assert.equal(r.said.error, `Devin Cloud went to sleep before it was done. Devin says: ${SLEEP}`)
  assert.match(r.said.text, new RegExp(`^${LINK.source}$`))
  assert.deepEqual(rows(r.said), [], 'Devin\'s own bookkeeping is no step')
})

test('devin-cloud: asking for this computer gets a no', async (t) => {
  process.env.FAKE_CLOUD = 'asks'
  const r = await inRoom(t)
  assert.equal(cloudCalls().find((c) => c.picked)?.picked, 'reject')
  const asked = r.said.acts.find((a) => a.t === 'tool' && a.name === 'Connect to your computer')
  assert.ok(asked && asked.t === 'tool' && asked.ok === false, 'the step shows as refused')
  assert.equal(r.said.error, undefined, 'and Devin goes on with its own computer')
})

test('devin-cloud: the rules say whose computer it works on', async () => {
  const { protocol } = await import('../electron/room/context')
  const me = { id: 'devin-cloud', cloud: 'devin', name: 'Devin Cloud', short: 'Devin Cloud', maker: 'Cognition', via: 'cli', bin: 'devin', found: true, ready: true, tools: true, good: 'x', alphabet: '.', mark: 'devin' } as AgentInfo
  const meta = { id: 'r1', name: 'Room', workspace: 'C:\\work\\box', crew: ['devin-cloud'], created: 0 } as unknown as RoomMeta
  const text = protocol(meta, me, [me], 'workspace')
  assert.match(text, /The person's folder, on their computer: C:\\work\\box\. You work on your own computer in Devin Cloud and cannot reach theirs\./)
  assert.doesNotMatch(text, /^Folder:/m)
  assert.doesNotMatch(text, /Show pictures|The folder is yours to organise/)
})

test('devin-cloud: on the Agents page it comes with Devin, never as a tool of its own', async () => {
  const { sections, tiles, toolOf } = await import('../src/lib/seats')
  const agent = (id: string, more: Partial<AgentInfo> = {}) => ({ id, name: id, short: id, maker: 'Cognition', via: 'cli', bin: 'devin', found: true, ready: true, tools: true, good: '', alphabet: '.', mark: 'devin', ...more }) as AgentInfo
  const both = [agent('devin'), agent('devin-cloud', { cloud: 'devin' })]
  assert.deepEqual(sections(both, { disabled: [] }).subs.map((a) => a.id), ['devin', 'devin-cloud'])
  assert.deepEqual(tiles(both, {}, 'win32').map((x) => x.id), ['devin'])
  const missing = both.map((a) => ({ ...a, found: false, ready: false }))
  assert.deepEqual(sections(missing, { disabled: [] }).offered.map((a) => a.id), ['devin'], 'it is installed with Devin')
  assert.equal(toolOf(both[1]), 'devin')
})
