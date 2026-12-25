import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { resetPath } from '../electron/system'
import { fakeBins } from './lab/environment.mjs'
import { installLine } from '../shared/makers'
import { logoOf } from '../shared/logos'
import type { Account, AgentInfo, Connector, PlanLimits } from '../shared/types'
import { abandoned, entry, leading, mainOf, nameFor, OTHERS, planOf, sections, standing, tightest, tiles, type Now } from '../src/lib/seats'
import { APIS, connectorFor } from '../src/lib/apis'
import { destination } from '../src/lib/navigation'
import { BRANDS } from '../src/ui/brands'

const kept = ['WOLFPACK_PATH', 'WOLFPACK_PATH_ONLY', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'FAKE_OUT', 'FAKE_AGY', 'FAKE_VERSION'].map((k) => [k, process.env[k]] as const)
afterEach(() => {
  for (const [k, v] of kept) v === undefined ? delete process.env[k] : (process.env[k] = v)
  resetPath()
})

// A made up computer: the stand-ins of the tools named, logins in folders of their own, and what the
// main process then reports, which is all the page ever gets to see.
async function computer(tools: string[], o: { accounts?: Account[]; connectors?: Connector[]; keys?: Record<string, string>; off?: string[]; broken?: string[] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-agents-'))
  const bin = join(root, 'bin')
  process.env.WOLFPACK_PATH = fakeBins(bin, tools)
  process.env.WOLFPACK_PATH_ONLY = '1'
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
  process.env.CODEX_HOME = join(root, 'codex')
  process.env.FAKE_AGY = join(root, 'agy.json')
  // There, and ends with an error whatever it is asked: a tool that does not start.
  for (const name of o.broken ?? []) {
    if (process.platform === 'win32') writeFileSync(join(bin, `${name}.cmd`), '@exit /b 3\r\n')
    else { writeFileSync(join(bin, name), '#!/bin/sh\nexit 3\n'); chmodSync(join(bin, name), 0o755) }
  }
  resetPath()
  const { detect, useAccounts, useConnectors, useAntigravity } = await import('../electron/agents')
  useAccounts(o.accounts ?? [])
  useConnectors(o.connectors ?? [])
  return { root, detect: () => detect(o.keys ?? {}, {}, {}, o.off ?? []), useAntigravity, done: () => { useAccounts([]); useConnectors([]); useAntigravity(undefined) } }
}

const signedIn = (dir: string, tier: string, email: string) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'test', subscriptionType: 'max', rateLimitTier: tier } }))
  writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: email, emailAddress: email } }))
}
const now = (o: Partial<Now> & { off?: string[]; connectors?: Connector[]; models?: Record<string, string>; budgets?: Record<string, number> } = {}): Now =>
  ({ settings: { disabled: o.off ?? [], budgets: o.budgets ?? {}, models: o.models ?? {}, connectors: o.connectors }, limits: o.limits ?? {}, spent: o.spent, today: o.today, at: o.at })
const ids = (l: AgentInfo[]) => l.map((a) => a.id)

const OPENCODE: Connector = { id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run {prompt}', output: 'text' }
const SCRIPT: Connector = { id: 'my-notes', name: 'Notes', kind: 'cli', command: 'notes-tool-that-is-not-here', args: '{prompt}' }
const DEEPSEEK: Connector = { id: 'my-deepseek', name: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com/v1' }

const NEWER = ['kimi', 'devin', 'qwen', 'muse']
test('agents page: each tool with its further accounts, then own tools, what is turned off last', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-agents-acc-'))
  const accounts: Account[] = [
    { id: 'codex-side', kind: 'codex', name: 'Side', dir: join(root, 'codex-side'), added: 1 },
    { id: 'claude-work', kind: 'claude', name: 'Work', dir: join(root, 'claude-work'), added: 2 },
  ]
  signedIn(accounts[1].dir, 'default_claude_max_20x', 'work@example.com')
  const connectors = [OPENCODE, SCRIPT, DEEPSEEK]
  const pc = await computer(['claude', 'codex', 'grok', 'agy', 'opencode'], { accounts, connectors, keys: { anthropic: 'sk-ant-test' } })
  try {
    const agents = await pc.detect()
    const page = sections(agents, { disabled: [], connectors })
    assert.deepEqual(ids(page.subs), ['claude', 'claude-work', 'codex', 'codex-side', 'grok', 'antigravity', 'my-opencode', 'my-notes'])
    // Connectors are APIs with a key, and nothing else: no command line tool, and no API without one.
    assert.deepEqual(ids(page.apis), ['claude-api', 'my-deepseek'])
    assert.ok(page.apis.every((a) => a.via === 'api'))
    assert.deepEqual(ids(page.offered), NEWER, 'every tool that is there has its compartment')
    assert.ok(page.local.every((a) => a.via === 'local' && a.found))

    const off = sections(agents, { disabled: ['codex', 'claude-api'], connectors })
    assert.deepEqual(ids(off.subs), ['claude', 'claude-work', 'codex-side', 'grok', 'antigravity', 'my-opencode', 'my-notes', 'codex'])
    assert.deepEqual(ids(off.apis), ['my-deepseek', 'claude-api'])

    // What each one says in its large line.
    const n = now({ connectors, limits: { claude: { agent: 'claude', at: Date.now(), plan: 'Max 5x', windows: [] } } })
    const said = Object.fromEntries(page.subs.map((a) => [a.id, standing(a, n).word || planOf(a, n)]))
    assert.deepEqual(said, {
      claude: 'Max 5x', 'claude-work': 'Max 20x', codex: 'Ready', 'codex-side': 'Not signed in', grok: 'Ready', antigravity: 'Not signed in',
      'my-opencode': 'Ready', 'my-notes': 'Not installed',
    })
    assert.equal(standing(agents.find((a) => a.id === 'codex-side')!, n).act, 'signin')
    assert.equal(standing(agents.find((a) => a.id === 'my-notes')!, n).act, undefined, 'an own command has no install line to offer')
    assert.equal(planOf(agents.find((a) => a.id === 'my-opencode')!, now({ connectors, models: { 'my-opencode': 'opencode/quillwork-2-free' } })), 'Free models')
    assert.equal(planOf(agents.find((a) => a.id === 'my-opencode')!, now({ connectors, models: { 'my-opencode': 'anthropic/claude-sonnet-5-5' } })), 'Ready')
    assert.equal(standing(agents.find((a) => a.id === 'codex')!, now({ off: ['codex'] })).word, 'Paused')
  } finally { pc.done() }
})

test('agents page: nobody connected leaves the tools to offer, and a tool that is missing, broken or old says so', async () => {
  const bare = await computer([])
  try {
    const page = sections(await bare.detect(), { disabled: [] })
    assert.deepEqual(ids(page.subs), [])
    assert.deepEqual(ids(page.apis), [])
    // Gemini CLI is only ever listed where it is installed, so it is not offered either.
    assert.deepEqual(ids(page.offered), ['claude', 'codex', 'grok', 'antigravity', ...NEWER])
  } finally { bare.done() }

  process.env.FAKE_OUT = 'claude'
  process.env.FAKE_VERSION = '1.5.0'
  const some = await computer(['claude', 'agy'], { broken: ['grok'] })
  try {
    const agents = await some.detect()
    const page = sections(agents, { disabled: [] })
    assert.deepEqual(ids(page.subs), ['claude', 'grok', 'antigravity'])
    assert.deepEqual(ids(page.offered), ['codex', ...NEWER])
    const words = page.subs.map((a) => { const s = standing(a, now()); return [s.word, s.tone, s.act] })
    assert.deepEqual(words, [['Not signed in', undefined, 'signin'], ['Does not start', 'bad', undefined], ['Needs an update', 'warn', undefined]])
  } finally { some.done() }
})

test('agents page: Antigravity on a key says so, and a limit, a budget and the plan take turns', async () => {
  const pc = await computer(['agy'], { keys: { google: 'AIza-test' } })
  try {
    pc.useAntigravity('key')
    const agy = (await pc.detect()).find((a) => a.id === 'antigravity')!
    assert.equal(agy.ready, true)
    assert.equal(planOf(agy, now()), 'Gemini API key')
    const at = Date.UTC(2026, 11, 23, 12)
    const limit = standing(agy, now({ at, spent: { antigravity: { until: at + 3600e3, reason: 'limit' } } }))
    assert.deepEqual([limit.word, limit.tone, limit.until], ['Limit reached', 'warn', at + 3600e3])
    assert.equal(standing(agy, now({ at, spent: { antigravity: { until: at - 1, reason: 'limit' } } })).is, 'ready', 'a limit that has passed is over')
    const usage = { input: 1, output: 1, cached: 0, cost: 18 }
    assert.equal(standing(agy, now({ budgets: { antigravity: 18 }, today: { antigravity: usage } })).word, 'Budget reached')
    assert.equal(standing(agy, now({ budgets: { antigravity: 18.5 }, today: { antigravity: usage } })).is, 'ready')
  } finally { pc.done() }
})

test('agents page: at most two meters, the tightest, in the order they were reported', () => {
  const at = Date.UTC(2026, 11, 23, 12)
  const w = (id: string, used: number, resets = at + 3600e3) => ({ id, label: id, used, resets })
  const l = (windows: PlanLimits['windows']): PlanLimits => ({ agent: 'claude', at, windows })
  assert.deepEqual(tightest(l([w('5h', 0.38), w('week', 0.86), w('week-fable', 0.97)]), at).map((x) => x.id), ['week', 'week-fable'])
  assert.deepEqual(tightest(l([w('5h', 0.99), w('week', 0.2), w('week-fable', 0.4)]), at).map((x) => x.id), ['5h', 'week-fable'])
  assert.deepEqual(tightest(l([w('5h', 0.5)]), at).map((x) => x.id), ['5h'])
  // A window that has started over since it was read says nothing about now.
  assert.deepEqual(tightest(l([w('5h', 0.99, at - 1), w('week', 0.1)]), at).map((x) => x.id), ['week'])
  assert.deepEqual(tightest(undefined, at), [])
})

test('adding a subscription: one tile for each tool the main process lists, and where each one starts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-agents-add-'))
  const accounts: Account[] = [{ id: 'claude-work', kind: 'claude', name: 'Work', dir: join(root, 'claude-work'), added: 1 }]
  process.env.FAKE_OUT = 'codex'
  const pc = await computer(['claude', 'codex', 'grok'], { accounts, connectors: [OPENCODE] })
  try {
    const agents = await pc.detect()
    // A tool another builder adds to the list turns up by itself.
    const more: AgentInfo = { id: 'fresh', name: 'Fresh Code', short: 'Fresh', maker: 'Fresh', via: 'cli', bin: 'fresh', found: false, ready: false, tools: true, good: '', alphabet: '.:*', mark: 'fresh' }
    const list = tiles([...agents, more], { connectors: [OPENCODE] }, 'win32')
    assert.deepEqual(list.map((t) => [t.id, t.maker, t.name, t.state]), [
      ['claude', 'Anthropic', 'Claude Code', 'more'], ['codex', 'OpenAI', 'Codex', 'out'], ['grok', 'SpaceXSI', 'Grok Build', 'there'],
      ['antigravity', 'Google', 'Antigravity', 'missing'], ['kimi', 'Moonshot AI', 'Kimi Code', 'missing'], ['devin', 'Cognition', 'Devin', 'missing'],
      ['qwen', 'Alibaba Cloud', 'Qwen Code', 'missing'], ['muse', 'Meta', 'Muse Code', 'missing'], ['fresh', 'Fresh', 'Fresh Code', 'missing'],
    ])
    const [claude, codex, grok, agy, ...newer] = list
    const added = newer.pop()!
    // Each has the makers' line for this system, is signed in to from the sheet, and has a mark.
    assert.deepEqual(newer.map((t) => [/^irm https:\/\//.test(t.line), t.door, !!t.plan, !!t.url, !!BRANDS[t.mark]]), newer.map(() => [true, 'browser', true, true, true]))
    // The makers' own line for this system, as shared/makers.ts has it, and none where it has none.
    assert.equal(agy.line, installLine('antigravity', 'win32'))
    assert.match(agy.line, /^irm https:\/\/antigravity\.google\//)
    assert.equal(tiles(agents, {}, 'linux').find((t) => t.id === 'antigravity')!.line, installLine('antigravity', 'linux'))
    assert.equal(added.line, '')
    assert.deepEqual([claude.door, codex.door, grok.door, agy.door, added.door], ['browser', 'browser', 'terminal', 'browser', 'terminal'])
    assert.deepEqual([claude, codex, grok, agy, added].map(entry), ['name', 'signin', 'signin', 'install', 'install'])
    assert.equal(claude.plan, 'a Claude Pro, Max or Team plan')

    assert.equal(nameFor('claude', []), 'Work')
    assert.equal(nameFor('claude', accounts), 'Account 3')
    assert.equal(nameFor('codex', accounts), 'Work')
  } finally { pc.done() }

  // The other tools are the person's own commands: each a name, its maker and what starts it.
  assert.deepEqual(OTHERS.map((o) => o.name), ['OpenCode', 'Qoder', 'Crush', 'Aider', 'Goose', 'Amp'])
  for (const o of OTHERS) {
    assert.ok(o.maker && o.args.includes('{prompt}'), o.name)
    assert.ok(BRANDS[logoOf({ kind: 'cli', command: o.command })], `${o.name} has its mark`)
  }
})

test('adding a subscription: closing with nothing signed in takes the new account away, a sign in under way stays', () => {
  const a = (id: string, ready: boolean, also?: string[]): AgentInfo => ({ id, name: id, short: id, maker: '', via: 'cli', found: true, ready, tools: true, good: '', alphabet: '', mark: 'claude', also })
  const s = (state: 'starting' | 'waiting' | 'done' | 'failed' | 'cancelled') => ({ account: 'claude-work', state, log: [] })
  assert.equal(abandoned(undefined, undefined, []), false, 'nothing was made')
  assert.equal(abandoned('claude-work', undefined, [a('claude-work', false)]), true)
  assert.equal(abandoned('claude-work', s('failed'), [a('claude-work', false)]), true)
  assert.equal(abandoned('claude-work', s('cancelled'), [a('claude-work', false)]), true)
  assert.equal(abandoned('claude-work', s('starting'), [a('claude-work', false)]), false)
  assert.equal(abandoned('claude-work', s('waiting'), [a('claude-work', false)]), false)
  assert.equal(abandoned('claude-work', s('done'), [a('claude-work', false)]), false)
  assert.equal(abandoned('claude-work', undefined, [a('claude-work', true)]), false)
  // Signed in to a login that is listed already: it is that agent now, and stays until the person says.
  assert.equal(abandoned('claude-work', undefined, [a('claude', true, ['claude-work'])]), false)
})

test('adding an API: the makers by their real names, built in keys where the main process has them', async () => {
  assert.deepEqual(APIS.map((p) => p.maker), ['Anthropic', 'OpenAI', 'Google', 'SpaceXSI (xAI)', 'OpenRouter', 'DeepSeek', 'Mistral AI', 'Groq', 'Moonshot AI', 'Alibaba Cloud', 'Together AI', 'Fireworks AI', 'Cerebras', 'NVIDIA', 'DeepInfra', 'Perplexity', 'A server I run', 'Another address'])
  const { CATALOG } = await import('../electron/agents')
  const built = APIS.filter((p) => p.agent)
  assert.deepEqual(built.map((p) => p.agent), ['claude-api', 'openai-api', 'gemini-api', 'grok-api', 'openrouter'])
  for (const p of built) {
    const d = CATALOG.find((x) => x.id === p.agent)
    assert.ok(d && d.via === 'api', p.maker)
    assert.equal((d as { key?: string }).key, p.key, `${p.maker} is saved under the key the agent reads`)
  }
  for (const p of APIS.filter((x) => !x.own)) {
    assert.match(p.base, /^https:\/\/[a-z0-9.-]+(\/|$)/, p.maker)
    assert.match(p.keyUrl ?? '', /^https:\/\//, p.maker)
    const mark = logoOf({ kind: p.kind, base: p.base })
    assert.ok(mark !== 'server' && BRANDS[mark], `${p.maker} wears its own mark`)
    assert.equal(mark, p.mark, p.maker)
  }
  const deepseek = APIS.find((p) => p.id === 'deepseek')!
  assert.deepEqual(connectorFor(deepseek, {}, []), { id: 'my-deepseek', name: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' })
  assert.equal(connectorFor(deepseek, {}, [DEEPSEEK]).id, 'my-deepseek-2', 'a second key for the same maker gets an id of its own')
  assert.equal(connectorFor(APIS.find((p) => p.id === 'server')!, {}, []).id, 'my-server')
  assert.deepEqual(connectorFor(APIS.find((p) => p.id === 'other')!, { name: ' Gateway ', base: 'https://llm.example.com/v1/', kind: 'anthropic', model: ' sonnet ' }, []), { id: 'my-gateway', name: 'Gateway', kind: 'anthropic', base: 'https://llm.example.com/v1', model: 'sonnet' })
})

test('agents page: a new room hands messages to the first of the default crew that is ready, and leading puts one in front', () => {
  const ready = ['claude', 'codex', 'devin', 'kimi']
  assert.equal(mainOf(ready, []), 'claude', 'without a choice, the first ready one')
  assert.equal(mainOf(ready, ['gemini', 'codex', 'claude']), 'codex', 'one that is not ready is passed over')
  assert.deepEqual(leading('devin', ready, []), ['devin', 'claude', 'codex'], 'without a choice the crew is the first three')
  assert.deepEqual(leading('claude', ready, ['codex', 'gemini']), ['claude', 'codex', 'gemini'], 'what was chosen stays')
})

test('agents page: opening it to add or on one agent is not kept in the history', () => {
  assert.deepEqual(destination({ name: 'agents', add: true }), { name: 'agents' })
  assert.deepEqual(destination({ name: 'agents', id: 'claude-work' }), { name: 'agents' })
})
