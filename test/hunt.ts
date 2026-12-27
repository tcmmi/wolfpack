import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { useConnectors } from '../electron/agents'
import { agyOnly } from '../electron/agents/agy'
import { claudeLike, gemini } from '../electron/agents/parse'
import { Hands } from '../electron/hands'
import { line } from '../electron/room/context'
import { stackOf } from '../electron/room/hunt'
import { SkillHub } from '../electron/skillhub'
import { resetPath } from '../electron/system'
import { forNeed } from '../shared/hunt'
import type { Event, Hunt } from '../shared/types'
import { fakeBins } from './lab/environment.mjs'
import { skillsStub } from './lab/skills-stub.mjs'

// A whole search for skills in a room, with stand-ins for the agents and for every place skills
// come from.

type Call = { name: string; args: string[]; input: string; compares?: boolean; cwd?: string; holds?: string[]; lent?: any; got?: string }
type Note = Extract<Event, { kind: 'note' }>

async function crewRoom(t: TestContext, names: string[], crew: string[], how: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-hunt-'))
  const stub = await skillsStub()
  const had = { path: process.env.WOLFPACK_PATH, base: process.env.LB_SKILLS_BASE, agy: process.env.FAKE_AGY }
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), names)
  process.env.WOLFPACK_PATH_ONLY = '1'
  process.env.LB_SKILLS_BASE = stub.url
  process.env.FAKE_LOG = join(root, 'calls.jsonl')
  process.env.FAKE_AGY = join(root, 'agy.json')
  process.env.FAKE_SCOUT = JSON.stringify(how)
  writeFileSync(process.env.FAKE_AGY, JSON.stringify({ email: 'mara@northpier.studio' }))
  resetPath()
  const work = join(root, 'work')
  mkdirSync(work)
  writeFileSync(join(work, 'package.json'), JSON.stringify({ dependencies: { next: '16.0.0', react: '19.0.0', 'acme-secret-kit': '1.0.0' } }))
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const hands = new Hands()
  await hands.start()
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  store.saveSettings({ route: 'order' })
  if (names.includes('opencode')) {
    const connectors = [{ id: 'my-opencode', name: 'OpenCode', kind: 'cli' as const, command: 'opencode', args: 'run --auto -m {model}', output: 'text' as const }]
    store.saveSettings({ connectors })
    useConnectors(connectors)
  }
  const told: string[] = [], seen: Hunt[] = []
  const hub = new SkillHub({ data: join(root, 'data'), agents: () => ['claude'], trash: async () => {} })
  const engine = new Engine(store, {
    emit: (channel, payload) => { const h = channel === 'room:live' && (payload as { live: { hunt?: Hunt } }).live.hunt; if (h) seen.push(structuredClone(h)) },
    notify: (_title, body) => told.push(body), packs: () => [], skills: hub,
  }, hands)
  t.after(async () => {
    engine.stopAll()
    hands.stop()
    useConnectors([])
    for (const [k, v] of Object.entries({ WOLFPACK_PATH: had.path, LB_SKILLS_BASE: had.base, FAKE_AGY: had.agy, FAKE_LOG: undefined, FAKE_SCOUT: undefined, FAKE_WORK: undefined })) v === undefined ? delete process.env[k] : (process.env[k] = v)
    resetPath()
    await stub.close()
  })
  await engine.refresh()
  const { id } = engine.create({ crew, workspace: work })
  const calls = () => (existsSync(join(root, 'calls.jsonl')) ? readFileSync(join(root, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []) as Call[]
  const hunts = () => store.events(id).filter((e): e is Note & { hunt: Hunt } => e.kind === 'note' && !!e.hunt)
  const until = async (what: string, ok: () => unknown) => { const start = Date.now(); while (!ok()) { assert.ok(Date.now() - start < 15_000, what); await new Promise((r) => setTimeout(r, 10)) } }
  return { root, work, stub, store, engine, id, calls, hunts, until, told, seen }
}
const names = (h: Hunt, need: number) => forNeed(h, need).map((s) => s.name)
const flag = (c: Call, f: string) => c.args[c.args.indexOf(f) + 1]

test('hunt: everyone looks somewhere else, what they hand in is checked, the main agent puts it in order', async (t) => {
  const r = await crewRoom(t, ['claude', 'codex', 'opencode', 'agy'], ['claude', 'codex', 'my-opencode', 'antigravity'])
  // A step takes longer than the 40 ms the room gathers news for, so none is missed on a fast computer.
  process.env.FAKE_WORK = '60'
  r.engine.send(r.id, '/skills seo audits, pdf forms', 'full')
  await r.until('nobody went out', () => (r.engine.live(r.id).hunt?.scouts.length ?? 0) === 4)
  assert.equal(r.engine.summaries()[0].busy, true)
  await r.engine.idle(r.id)

  const [you, note] = r.store.events(r.id)
  assert.equal(r.store.events(r.id).length, 2, 'no answer of its own beside the card')
  assert.ok(you.kind === 'you' && note.kind === 'note' && note.hunt)
  assert.deepEqual([you.text, you.hunt, you.lead], ['Find skills for seo audits and pdf forms', ['seo audits', 'pdf forms'], undefined])
  const h = note.hunt
  assert.deepEqual([h.state, h.by, h.error, h.dropped], ['done', 'claude', undefined, 0])
  assert.deepEqual(h.scouts.map((s) => [s.who, s.needs, s.corner, s.state, s.note]), [
    ['claude', [0], 'lists', 'done', undefined], ['codex', [1], 'lists', 'done', undefined], ['my-opencode', [0], 'github', 'done', undefined], ['antigravity', [1], 'github', 'done', undefined],
  ])
  assert.ok(h.scouts.every((s) => s.found > 0 && s.read > 0 && s.ms !== undefined && s.doing === undefined))
  assert.deepEqual([names(h, 0), names(h, 1)], [['technical-seo-audit', 'seo-audit', 'seo-notes'], ['fill-pdf-forms', 'pdf-forms']])
  const [seo] = forNeed(h, 0), [pdf, bad] = forNeed(h, 1)
  assert.match(seo.best ?? '', /works through the whole site/)
  assert.deepEqual([seo.repo, seo.stars, seo.installs, seo.license], ['northlight/seo-skills', 4210, 18240, 'MIT'], 'the numbers are the source\'s')
  assert.deepEqual(seo.why.map((w) => w.who).sort(), ['claude', 'my-opencode'], 'found twice is one skill with two reasons')
  assert.deepEqual([pdf.rank, bad.rank, bad.flags.some((f) => f.bad)], [1, 2, true])
  assert.match(h.words ?? '', /^The first one for each/)
  assert.ok(h.listed >= 6)
  assert.match(r.told.at(-1) ?? '', /^Found 5 skills for “seo audits” and “pdf forms”\. Best: technical-seo-audit \(northlight\/seo-skills\), fill-pdf-forms/)
  assert.equal(r.engine.live(r.id).hunt, undefined)
  assert.equal(r.engine.summaries()[0].busy, false)
  assert.ok(r.seen.some((x) => x.state === 'searching' && x.found.length > 0) && r.seen.some((x) => x.state === 'comparing'), 'it could be watched')

  // Nothing of the person's is within reach: not the folder, not their servers, hooks or sessions.
  const calls = r.calls()
  assert.equal(calls.length, 5)
  for (const c of calls) {
    assert.ok(!c.cwd!.toLowerCase().startsWith(r.root.toLowerCase()) && c.holds!.length === 0, `${c.name} started in the person's folder`)
    assert.ok(!existsSync(c.cwd!), 'and its own is gone again')
    assert.match(c.input, /Next\.js, React/)
    assert.doesNotMatch(c.input, /acme-secret-kit/, 'only general words leave')
  }
  const [claude, judge] = calls.filter((c) => c.name === 'claude')
  assert.deepEqual([flag(claude, '--tools'), flag(claude, '--allowedTools'), flag(claude, '--model'), flag(claude, '--permission-mode')], ['WebSearch,WebFetch', 'WebSearch,WebFetch,mcp__wolfpack', 'sonnet', 'default'])
  for (const f of ['--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(claude.args.includes(f), f)
  assert.ok(!claude.args.includes('--resume') && !claude.args.includes('--dangerously-skip-permissions'))
  assert.deepEqual([claude.lent.settings, Object.keys(claude.lent.mcpServers)], [{ disableAllHooks: true }, ['wolfpack']])
  assert.deepEqual([judge.compares, flag(judge, '--disallowedTools'), judge.args.includes('--mcp-config'), judge.args.includes('--tools')], [true, '*', false, false], 'comparing takes no tools at all')
  const codex = calls.find((c) => c.name === 'codex')!
  assert.equal(flag(codex, '-s'), 'read-only')
  for (const f of ['--ephemeral', '--ignore-user-config', '--ignore-rules', 'features.shell_tool=false', 'web_search="live"']) assert.ok(codex.args.includes(f), f)
  const opencode = calls.find((c) => c.name === 'opencode')!
  assert.deepEqual(opencode.lent.agent['wolfpack-out'].permission, { '*': 'deny', webfetch: 'allow', websearch: 'allow', 'wolfpack_*': 'allow' })
  assert.equal(Object.keys(opencode.lent.agent['wolfpack-out'].permission)[0], '*', 'the last rule that fits counts')
  assert.ok(!opencode.args.includes('--auto') && flag(opencode, '--agent') === 'wolfpack-out')

  // Each has its chat, with what it did in words the room knows.
  const chat = r.store.sub(r.id, h.scouts[0].id)!
  assert.equal(chat.asks[0].text, 'Find skills for “seo audits”. Look in the skill directories.')
  assert.match(chat.text, /^I start with the directories/)
  assert.deepEqual(chat.acts.map((a) => a.t === 'tool' && [a.name, a.detail, a.ok]).slice(0, 2), [['mcp__wolfpack__search_skills', 'seo audits', true], ['mcp__wolfpack__read_skill', 'harborlane/marketing-skills/seo-audit', true]])
  const agy = r.store.sub(r.id, h.scouts[3].id)!
  assert.deepEqual(agy.acts.filter((a) => a.t === 'cmd').map((a) => a.t === 'cmd' && a.exit), [1], 'a command is refused')
  assert.deepEqual(h.scouts.map((s) => r.store.sub(r.id, s.id)!.acts.filter((a) => a.t === 'tool' && /hand_in$/.test(a.name) && a.ok).length), h.scouts.map((s) => s.found))

  // What it took is counted like any other work, and the agents in the room know of it later.
  const { today } = r.engine.ledger()
  for (const who of h.scouts.map((s) => s.who)) assert.ok(today[who].output > 0 && r.store.room(r.id)!.aside![who].tokens > 0, `${who} cost nothing`)
  assert.match(line(note, (x) => x) ?? '', /The crew searched for skills for the person\. For “seo audits”: technical-seo-audit from northlight\/seo-skills/)
  r.engine.send(r.id, 'Which one is better for a small shop?', 'workspace')
  await r.engine.idle(r.id)
  const asked = r.calls().find((c) => !c.compares && !/Find the best skills/.test(c.input) && c.name === 'claude')!
  assert.match(asked.input, /The crew searched for skills for the person/)
  assert.deepEqual(readdirSync(r.work), ['package.json'])
})

test('hunt: somebody else takes the part of one who cannot go on, and its limit is remembered', async (t) => {
  const r = await crewRoom(t, ['claude', 'codex'], ['claude', 'codex'], { codex: 'limit', claude: 'limit:sonnet' })
  r.store.saveSettings({ models: { claude: 'opus' } })
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.engine.idle(r.id)
  const [{ hunt: h }] = r.hunts()
  assert.deepEqual(h.scouts.map((s) => [s.who, s.corner, s.state]), [['claude', 'lists', 'done'], ['codex', 'github', 'failed'], ['claude', 'makers', 'done'], ['claude', 'github', 'done']])
  assert.match(h.scouts[1].note ?? '', /^Hit its limit \(back /)
  assert.ok(h.scouts.filter((s) => s.who === 'claude').every((s) => s.model === 'opus'), 'on the model it has left')
  assert.ok(r.store.spent.codex.until > Date.now() + 3600e3)
  assert.ok((r.store.modelLimits.claude.sonnet ?? 0) > Date.now())
  assert.equal(r.store.settings.models.claude, 'opus', 'the person\'s choice stays')
  assert.equal(names(h, 0)[0], 'technical-seo-audit')
  // Known to be out now: the next search does without it from the start.
  r.engine.send(r.id, '/skills pdf forms', 'workspace')
  await r.engine.idle(r.id)
  assert.ok(r.hunts()[1].hunt.scouts.every((s) => s.who === 'claude' && s.state === 'done'))
})

test('hunt: with nobody to send, the directories answer alone and that is said', async (t) => {
  const r = await crewRoom(t, ['grok'], ['grok'])
  r.engine.send(r.id, '/skills pdf forms', 'workspace')
  await r.engine.idle(r.id)
  const [{ hunt: h }] = r.hunts()
  assert.deepEqual([h.scouts, h.by, h.words], [[], undefined, undefined])
  assert.equal(h.error, 'No agent could go and look. Grok cannot be sent out alone. These are what the directories put first, not compared by anyone.')
  assert.deepEqual(names(h, 0), ['fill-pdf-forms', 'merge-pdf', 'pdf-forms'], 'checked all the same, with the worrying one last')
  assert.ok(h.found.every((s) => s.why.length === 0 && s.files > 0))
  assert.equal(r.calls().length, 0)
})

test('hunt: when none of several could go, it says why for each', async (t) => {
  const r = await crewRoom(t, ['claude', 'codex'], ['claude', 'codex'], { claude: 'fail', codex: 'fail' })
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.engine.idle(r.id)
  assert.match(r.hunts()[0].hunt.error ?? '', /^No agent could go and look\. Claude: The connection was lost\. Codex: The connection was lost\. These are what/)
})

test('hunt: when nobody comes back, and when the directories are down', async (t) => {
  const r = await crewRoom(t, ['claude'], ['claude'], { claude: 'fail' })
  r.stub.busy.add('skillsmp.com')
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.engine.idle(r.id)
  const [{ hunt: h }] = r.hunts()
  assert.ok(h.scouts.length === 3 && h.scouts.every((s) => s.state === 'failed'))
  assert.match(h.error ?? '', /^skillsmp\.com[^.]*\.?.*No agent could go and look\. Claude: The connection was lost\. These are what the directories put first/)
  assert.ok(h.found.length > 0)
  r.stub.busy.add('skills.sh').add('api.github.com core').add('api.github.com search')
  r.engine.send(r.id, '/skills weather maps', 'workspace')
  await r.engine.idle(r.id)
  const none = r.hunts()[1]
  assert.equal(none.hunt.found.length, 0)
  assert.equal(none.text, 'Found no skill for “weather maps” that holds up.')
})

test('hunt: stopping keeps what was found by then, and the room is free at once', async (t) => {
  const r = await crewRoom(t, ['claude', 'codex'], ['claude', 'codex'], { codex: 'wait' })
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.until('nothing was found', () => (r.engine.live(r.id).hunt?.found.length ?? 0) > 1 && r.engine.live(r.id).hunt!.scouts.some((s) => s.who === 'codex' && s.doing))
  r.engine.stop(r.id)
  const [{ hunt: h, text }] = r.hunts()
  assert.equal(h.state, 'stopped')
  assert.match(text, /^Stopped early\. Found \d skills? for “seo audits”\. So far: /)
  assert.deepEqual(h.scouts.filter((s) => s.who === 'codex').map((s) => [s.state, s.note, s.doing]), [['failed', 'Stopped before it finished', undefined]])
  assert.ok(forNeed(h, 0)[0].rank === 1)
  assert.equal(r.store.sub(r.id, h.scouts[1].id)?.now, undefined)
  assert.equal(r.engine.live(r.id).hunt, undefined)
  await r.engine.idle(r.id)
  assert.equal(r.hunts().length, 1, 'and it is told of once')
  assert.equal(r.calls().filter((c) => c.compares).length, 0)
})

test('hunt: stopped while they are compared, nobody is said to have done it', async (t) => {
  const r = await crewRoom(t, ['claude'], ['claude'])
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.until('nobody compared', () => r.engine.live(r.id).hunt?.state === 'comparing')
  r.engine.stop(r.id)
  const [{ hunt: h }] = r.hunts()
  assert.deepEqual([h.state, h.by, h.words], ['stopped', undefined, undefined])
  assert.ok(h.found.length > 1 && h.scouts.every((s) => s.state === 'done'))
  assert.deepEqual(forNeed(h, 0).map((s) => s.best), h.found.map(() => undefined))
})

test('hunt: asked for while the room works it waits its turn, and answers no question', async (t) => {
  const r = await crewRoom(t, ['claude'], ['claude'])
  r.engine.send(r.id, 'AskMe: about the sessions', 'workspace')
  await r.until('nothing was asked', () => r.store.events(r.id).some((e) => e.kind === 'decide'))
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  assert.equal(r.engine.live(r.id).queued?.length, 1)
  const ask = r.store.events(r.id).find((e) => e.kind === 'decide')!
  r.engine.decide(r.id, ask.id, 0, 'workspace')
  await r.engine.idle(r.id)
  assert.deepEqual(r.store.events(r.id).map((e) => e.kind).filter((k) => k !== 'chose'), ['you', 'decide', 'say', 'you', 'note'])
  assert.equal(r.hunts()[0].hunt.state, 'done')
  // On its own the command says how it is used and sends nobody.
  r.engine.send(r.id, '/skills', 'workspace')
  await r.engine.idle(r.id)
  const last = r.store.events(r.id).at(-1)!
  assert.match(last.kind === 'note' ? last.text : '', /^Say what the skills are for/)
})

test('hunt: the main agent sends the crew out in its turn and carries on with what came back', async (t) => {
  const r = await crewRoom(t, ['claude', 'codex'], ['claude', 'codex'])
  r.engine.send(r.id, `Get us going.\nTools: ${JSON.stringify([{ name: 'find_skills', args: { needs: ['seo audits', 'pdf forms'] } }, { name: 'find_skills', args: { needs: [] } }])}`, 'workspace')
  await r.engine.idle(r.id)
  const note = r.hunts()[0]
  const said = r.store.events(r.id).find((e): e is Extract<Event, { kind: 'say' }> => e.kind === 'say')!
  assert.deepEqual([note.hunt.state, note.inside?.turn, note.hunt.inside?.turn], ['done', said.turn, said.turn], 'the card belongs to the turn that asked')
  assert.match(said.text, /^It said: needs is required/)
  assert.equal(r.store.events(r.id).filter((e) => e.kind === 'you').length, 1)
  assert.equal(names(note.hunt, 1)[0], 'fill-pdf-forms')
})

test('hunt: an agent the tools do not reach writes its finds down, and what is made up is left out', async (t) => {
  const r = await crewRoom(t, ['claude'], ['claude'], { claude: 'mute' })
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.engine.idle(r.id)
  const [{ hunt: h }] = r.hunts()
  assert.deepEqual([names(h, 0), h.dropped, h.found[0].why.length], [['technical-seo-audit'], 1, 1])
  assert.ok(h.scouts.every((s) => s.state === 'done'))
  assert.equal(h.by, undefined, 'one skill needs no comparing')
})

test('hunt: a comparison nobody can read goes to the next, and then the first order stands', async (t) => {
  const r = await crewRoom(t, ['claude', 'codex'], ['claude', 'codex'], { claude: 'lost' })
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.engine.idle(r.id)
  assert.equal(r.hunts()[0].hunt.by, 'codex')
  process.env.FAKE_SCOUT = JSON.stringify({ claude: 'lost', codex: 'lost' })
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.engine.idle(r.id)
  const h = r.hunts()[1].hunt
  assert.deepEqual([h.by, h.words, forNeed(h, 0)[0].rank], [undefined, undefined, 1])
})

test('hunt: Gemini gets the web and the lent tools, and its steps read like everyone\'s', async (t) => {
  const r = await crewRoom(t, ['gemini'], ['gemini'])
  r.engine.send(r.id, '/skills seo audits', 'workspace')
  await r.engine.idle(r.id)
  const h = r.hunts()[0].hunt
  const [call] = r.calls()
  assert.deepEqual([flag(call, '--approval-mode'), flag(call, '-e')], ['default', 'none'])
  assert.deepEqual([call.lent.tools, call.lent.mcp, Object.keys(call.lent.mcpServers)], [{ core: ['google_web_search', 'web_fetch'], allowed: ['google_web_search', 'web_fetch'] }, { allowed: ['wolfpack'] }, ['wolfpack']])
  assert.deepEqual(r.calls().find((c) => c.compares)!.lent.tools, { core: ['google_web_search', 'web_fetch'], allowed: [] })
  assert.equal(names(h, 0)[0], 'technical-seo-audit')
  assert.ok(r.store.sub(r.id, h.scouts[0].id)!.acts.every((a) => a.t === 'tool' && a.name.startsWith('mcp__wolfpack__')))
})

test('hunt: a model on this computer goes alone, with the lent tools and not one more', async (t) => {
  const { PROVIDERS } = await import('../electron/agents/http')
  const bodies: any[] = []
  const call = (name: string, args: unknown) => ({ message: { content: '', tool_calls: [{ function: { name, arguments: args } }] } })
  const script: unknown[] = [
    call('search_skills', { query: 'pdf forms' }), call('read_skill', { skill: 'paperforge/pdf-skills/skills/forms' }), call('read_file', { path: 'package.json' }),
    call('hand_in', { skill: 'paperforge/pdf-skills/skills/forms', need: 1, why: 'Fills in forms and checks them.' }), { message: { content: 'One holds up.' } },
  ]
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (b) => (body += b))
    req.on('end', () => {
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'coder:27b' }] }))
      if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['completion', 'tools'], model_info: { 'llama.context_length': 32768 } }))
      if (req.url !== '/api/chat') return res.end('{}')
      bodies.push(JSON.parse(body))
      res.write(JSON.stringify(script.shift() ?? { message: { content: 'Nothing more to do.' } }) + '\n')
      res.end(JSON.stringify({ done: true, prompt_eval_count: 10, eval_count: 5 }) + '\n')
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const base = PROVIDERS.ollama.base
  PROVIDERS.ollama.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
  t.after(() => { PROVIDERS.ollama.base = base; server.closeAllConnections(); server.close() })
  const r = await crewRoom(t, [], ['ollama'])
  r.engine.send(r.id, '/skills pdf forms, seo audits', 'full')
  await r.engine.idle(r.id)
  const h = r.hunts()[0].hunt
  assert.deepEqual(h.scouts.map((s) => [s.who, s.needs, s.corner]), [['ollama', [0, 1], 'all']])
  assert.deepEqual(bodies[0].tools.map((x: any) => x.function.name), ['search_skills', 'read_skill', 'hand_in'])
  assert.doesNotMatch(bodies[0].messages[0].content, /list_directory|run_command/, 'it is not told of tools it does not have')
  const answer = bodies[3].messages.at(-1).content
  assert.doesNotMatch(answer, /acme-secret-kit/)
  assert.deepEqual(names(h, 0), ['fill-pdf-forms'])
})

// ---- the parts

test('hunt: Antigravity sent out may use the web and what it is lent, nothing else', async () => {
  const may = async (gate: ReturnType<typeof agyOnly>, tool: string, args = {}) => 'yes' in ((await gate(tool, args, '')) ?? {})
  const web = agyOnly(['search_skills'], true), words = agyOnly([], false)
  for (const [tool, args] of [['mcp_wolfpack_search_skills', {}], ['call_mcp_tool', { ServerName: 'wolfpack', ToolName: 'search_skills' }], ['search_web', {}], ['read_url_content', {}]] as const) assert.equal(await may(web, tool, args), true, tool)
  for (const [tool, args] of [['mcp_wolfpack_remember', {}], ['call_mcp_tool', { ServerName: 'github', ToolName: 'create_issue' }], ['run_command', { CommandLine: 'dir' }], ['write_file', { Path: 'a' }], ['read_file', { Path: 'a' }], ['invoke_subagent', {}]] as const) assert.equal(await may(web, tool, args), false, tool)
  assert.equal(await may(words, 'search_web'), false)
})

test('hunt: a run that is cut off still says what it used', () => {
  const p = claudeLike()
  const e = (event: object) => p.line({ type: 'stream_event', event })
  e({ type: 'message_start', message: { model: 'claude-sonnet-5-6', usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 900 } } })
  e({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 60 } })
  e({ type: 'message_start', message: { model: 'claude-sonnet-5-6', usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 100 } } })
  assert.deepEqual([p.turn.usage.input, p.turn.usage.output, p.turn.usage.cached, p.turn.unsure], [1009, 61, 900, true])
  p.line({ type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: { input_tokens: 9, output_tokens: 80, cache_read_input_tokens: 900, cache_creation_input_tokens: 1000 } })
  assert.deepEqual([p.turn.usage.output, p.turn.unsure], [80, undefined], 'and its last line has the final word')
})

test('hunt: what Gemini was lent goes by the name every other agent has for it', () => {
  const p = gemini()
  assert.equal(p.line({ type: 'tool_use', tool_id: 'a', tool_name: 'mcp_wolfpack_search_skills', parameters: { query: 'seo' } })?.working, 'mcp__wolfpack__search_skills seo')
  p.line({ type: 'tool_use', tool_id: 'b', tool_name: 'web_fetch', parameters: { url: 'https://example.com' } })
  p.line({ type: 'tool_result', tool_id: 'a', status: 'success', output: 'x' })
  p.line({ type: 'tool_result', tool_id: 'b', status: 'success', output: 'x' })
  assert.deepEqual(p.turn.acts.map((a) => a.t === 'tool' && a.name), ['mcp__wolfpack__search_skills', 'web_fetch'])
})

test('hunt: what a project is made with, in general words', () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-stack-'))
  assert.equal(stackOf(root), '')
  assert.equal(stackOf(join(root, 'missing')), '')
  writeFileSync(join(root, 'pyproject.toml'), '')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'secret-plan', dependencies: { react: '1', '@acme/internal': '1' }, devDependencies: { typescript: '7' } }))
  assert.equal(stackOf(root), 'Python, React, TypeScript')
  writeFileSync(join(root, 'package.json'), '{ broken')
  assert.equal(stackOf(root), 'Python')
})
