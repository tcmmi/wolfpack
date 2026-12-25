import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { claudeModels, detect, fitModel, fromOutside, listedFor, modelsFor, readClaudeModels, readOpencodeModels, sellsMany, useConnectors } from '../electron/agents'
import { brief, entry } from '../electron/agents/http'
import { NewModels, read, type Book } from '../electron/models'
import { resetPath } from '../electron/system'
import { fakeBins } from './lab/environment.mjs'
import type { AgentInfo, ModelEntry, ModelNews } from '../shared/types'

const folder = () => mkdtempSync(join(tmpdir(), 'lb-models-'))
const NOW = Date.parse('2026-12-22T12:00:00Z')
const ids = (list: { id: string }[]) => list.map((m) => m.id)
const fresh = (): Book => ({ seen: {}, news: [] })

test('new models: the first look learns what is there and tells nothing', () => {
  const book = fresh()
  const list = [{ id: 'gpt-6.2-sol' }, { id: 'gpt-6.3-astra', says: 'Our most capable model.' }]
  assert.deepEqual(read(book, 'codex', list, false, NOW), [])
  assert.deepEqual(read(book, 'codex', list, false, NOW), [])
  const [n] = read(book, 'codex', [{ id: 'gpt-6.4-astra', says: 'Even more capable.', as: [''] }, ...list], false, NOW)
  assert.deepEqual(n, { id: 'gpt-6.4-astra', says: 'Even more capable.', as: [''], agent: 'codex', at: NOW })
  assert.deepEqual(read(book, 'codex', [{ id: 'gpt-6.4-astra' }, ...list], false, NOW), [], 'told once')
  assert.deepEqual(read(book, 'codex', list, false, NOW), [])
  assert.deepEqual(read(book, 'codex', [{ id: 'gpt-6.4-astra' }, ...list], false, NOW), [], 'one that went and came back is not new')
  assert.deepEqual(ids(book.news), ['gpt-6.4-astra'])
})

test('new models: a dated one of the last two weeks is told even at the first look', () => {
  const book = fresh()
  const list = [{ id: 'a/old-free', free: true, released: '2026-10-01' }, { id: 'a/new-free', free: true, released: '2026-12-15' }, { id: 'a/new-paid', released: '2026-12-20' }]
  assert.deepEqual(ids(read(book, 'my-opencode', list, true, NOW)), ['a/new-free'])
})

test('new models: where hundreds are offered only the free ones are news', () => {
  const book = fresh()
  const shop = Array.from({ length: 80 }, (_, i) => ({ id: `maker/model-${i}` }))
  read(book, 'my-shop', shop, false, NOW)
  assert.deepEqual(ids(read(book, 'my-shop', [...shop, { id: 'maker/next' }, { id: 'maker/next:free', free: true }], false, NOW)), ['maker/next:free'])
  read(book, 'my-opencode', [{ id: 'opencode/one', free: true, set: 'opencode' }], true, NOW)
  assert.deepEqual(ids(read(book, 'my-opencode', [{ id: 'opencode/one', free: true, set: 'opencode' }, { id: 'opencode/two', set: 'opencode' }, { id: 'opencode/three', free: true, set: 'opencode' }], true, NOW)), ['opencode/three'])
})

test('new models: another provider, another way to write a list and dated copies are no news', () => {
  const book = fresh()
  const zen: ModelEntry[] = [{ id: 'opencode/one', free: true, set: 'opencode' }]
  read(book, 'my-opencode', zen, true, NOW)
  const router = Array.from({ length: 9 }, (_, i): ModelEntry => ({ id: `openrouter/x/m-${i}:free`, free: true, set: 'openrouter' }))
  assert.deepEqual(read(book, 'my-opencode', [...zen, ...router], true, NOW), [], 'signed in to another provider')
  const plain = Array.from({ length: 8 }, (_, i) => ({ id: `m-${i}` }))
  read(book, 'my-api', plain, false, NOW)
  assert.deepEqual(read(book, 'my-api', plain.map((m) => ({ id: `models/${m.id}` })), false, NOW), [], 'every name changed')
  read(book, 'openai-api', [{ id: 'gpt-6' }], false, NOW)
  assert.deepEqual(ids(read(book, 'openai-api', [{ id: 'gpt-6' }, { id: 'gpt-7' }, { id: 'gpt-7-2026-12-20' }, { id: 'gpt-6-2026-12-20' }], false, NOW)), ['gpt-7'])
})

test('new models: after two weeks they are old', () => {
  const book = fresh()
  read(book, 'codex', [{ id: 'a' }], false, NOW)
  read(book, 'codex', [{ id: 'a' }, { id: 'b' }], false, NOW)
  read(book, 'codex', [{ id: 'a' }, { id: 'b' }], false, NOW + 15 * 864e5)
  assert.deepEqual(book.news, [])
})

test('new models: Claude Code says which versions its short names stand for', () => {
  const said = readClaudeModels([
    { value: 'default', resolvedModel: 'claude-opus-5-7', displayName: 'Default (recommended)', description: 'Use the default model (currently Opus 5.7) · $5/$25 per Mtok' },
    { value: 'opus', resolvedModel: 'claude-opus-5-7', displayName: 'Opus', description: 'Opus 5.7 · Most capable for complex work' },
    { value: 'opus[1m]', resolvedModel: 'claude-opus-5-7[1m]', displayName: 'Opus (1M context)', description: 'Opus 5.7 with 1M context · Uses extra usage' },
    { value: 'haiku', resolvedModel: 'claude-haiku-5-5-20261014', displayName: 'Haiku', description: 'Haiku 5.5 · Fastest for quick answers' },
    { value: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', description: 'Previous version' },
    { value: 'my-own-gateway-model', description: 'Custom model' }, null, 7,
  ])
  assert.deepEqual(said, [
    { id: 'claude-opus-5-7', as: ['', 'opus'], says: 'Most capable for complex work' },
    { id: 'claude-haiku-5-5', says: 'Fastest for quick answers', as: ['haiku'] },
    { id: 'claude-sonnet-5-5', says: 'Previous version' },
  ])
  assert.deepEqual(readClaudeModels(undefined), [])
  const list = ids(claudeModels(said))
  assert.deepEqual(list.slice(0, 5), ['fable', 'opus', 'sonnet', 'haiku', 'claude-opus-5-7'], 'the short names first, then the newest')
  assert.equal(new Set(list).size, list.length)
  assert.ok(list.includes('claude-fable-5-2'), 'what Wolfpack knew itself stays')
})

test('new models: OpenCode says what a model costs and when it came out', () => {
  const block = (o: object) => { const m = o as { providerID: string; id: string }; return `${m.providerID}/${m.id}\n${JSON.stringify({ capabilities: { toolcall: true, input: { text: true } }, ...o }, null, 2)}` }
  const { ids: list, about, efforts } = readOpencodeModels([
    'INFO  2026-12-22T12:00:00 +12ms service=models.dev refreshing',
    block({ id: 'grok-code', providerID: 'opencode', name: 'Grok Code Fast 1', cost: { input: 0, output: 0 }, status: 'active', release_date: '2026-12-10', variants: { high: {}, low: {} } }),
    block({ id: 'glm-5-free', providerID: 'opencode', name: 'GLM-5 Free', cost: { input: 0, output: 0 }, status: 'active', release_date: '2026-11-02' }),
    block({ id: 'claude-opus-5-6', providerID: 'opencode', name: 'Claude Opus 5.6', cost: { input: 5, output: 25 }, release_date: '2026-11-20' }),
    block({ id: 'gone-free', providerID: 'opencode', name: 'Gone', cost: { input: 0, output: 0 }, status: 'deprecated', release_date: '2025-01-01' }),
    block({ id: 'deepseek/deepseek-v4:free', providerID: 'openrouter', name: 'DeepSeek V4 (free)', cost: { input: 0, output: 0 }, release_date: '2026-12' }),
    block({ id: 'gpt-6', providerID: 'github-copilot', name: 'GPT-6', cost: { input: 0, output: 0 }, release_date: '2026-12-20' }),
  ].join('\r\n'))
  assert.deepEqual(list, ['opencode/grok-code', 'opencode/glm-5-free', 'opencode/claude-opus-5-6', 'opencode/gone-free', 'openrouter/deepseek/deepseek-v4:free', 'github-copilot/gpt-6'])
  assert.deepEqual(about.get('opencode/grok-code'), { id: 'opencode/grok-code', set: 'opencode', name: 'Grok Code Fast 1', free: true, released: '2026-12-10' })
  assert.equal(about.get('opencode/glm-5-free')?.name, 'GLM-5')
  assert.deepEqual(about.get('openrouter/deepseek/deepseek-v4:free'), { id: 'openrouter/deepseek/deepseek-v4:free', set: 'openrouter', name: 'DeepSeek V4', free: true })
  for (const id of ['opencode/claude-opus-5-6', 'opencode/gone-free', 'github-copilot/gpt-6']) assert.equal(about.get(id)?.free, undefined, id)
  assert.deepEqual(efforts.get('opencode/grok-code'), ['low', 'high'])
})

test('new models: what an API list says of a model', () => {
  assert.deepEqual(entry({ id: 'qwen/qwen4:free', name: 'Qwen: Qwen4 (free)', created: Date.parse('2026-12-09') / 1000, pricing: { prompt: '0', completion: '0' }, description: 'Qwen4 is a [mixture of experts](https://x.test) model from Alibaba. It has 200 billion parameters.' }),
    { id: 'qwen/qwen4:free', name: 'Qwen: Qwen4', says: 'Qwen4 is a mixture of experts model from Alibaba.', free: true, released: '2026-12-09' })
  assert.deepEqual(entry({ id: 'claude-opus-5-7', display_name: 'Claude Opus 5.7', created_at: '2026-12-01T00:00:00Z' }), { id: 'claude-opus-5-7', name: 'Claude Opus 5.7', released: '2026-12-01' })
  assert.deepEqual(entry({ id: 'served', name: 'served', created: NOW / 1000 }), { id: 'served' }, 'a server that gives the time of the answer')
  assert.equal(entry({ id: 'a/b', pricing: { prompt: '0.000001', completion: '0' } }).free, undefined)
  assert.equal(brief('x'.repeat(40) + ' ' + 'word '.repeat(60)).length <= 150, true)
  assert.match(brief('word '.repeat(60)), /word…$/)
  assert.equal(brief(undefined), '')
})

test('new models: Claude Code and OpenCode are asked, and only what comes from outside is', async () => {
  const dir = folder(), bin = join(dir, 'bin')
  const before = { path: process.env.WOLFPACK_PATH, models: process.env.FAKE_MODELS }
  process.env.WOLFPACK_PATH = fakeBins(bin, ['claude', 'opencode']) as string
  process.env.FAKE_MODELS = join(dir, 'said.json')
  resetPath()
  try {
    useConnectors([
      { id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run {prompt}' },
      { id: 'my-server', name: 'Mine', kind: 'openai', base: 'http://127.0.0.1:8000/v1' }, { id: 'free-kilo', name: 'Kilo', kind: 'openai', base: 'https://api.kilo.ai/api/gateway' },
    ])
    await detect({}, {}, {})
    assert.ok(!(await modelsFor('claude', {})).includes('claude-opus-5-9'))
    writeFileSync(process.env.FAKE_MODELS, JSON.stringify({ claude: [{ value: 'opus', resolvedModel: 'claude-opus-5-9', description: 'Opus 5.9 · Most capable for complex work' }] }))
    const ask = join(dir, 'ask')
    assert.deepEqual(await listedFor('claude', {}, ask), [{ id: 'claude-opus-5-9', says: 'Most capable for complex work', as: ['opus'] }])
    assert.deepEqual(readdirSync(ask), ['quiet.json'], 'its folder stays as it was')
    assert.deepEqual(JSON.parse(readFileSync(join(ask, 'quiet.json'), 'utf8')), { disableAllHooks: true })
    assert.ok((await modelsFor('claude', {})).includes('claude-opus-5-9'), 'and the list to pick from has it from then on')
    const [pickle] = await listedFor('my-opencode', {})
    assert.deepEqual(pickle, { id: 'opencode/big-pickle', set: 'opencode', name: 'Big Pickle', free: true, released: '2025-10-17' })
    assert.deepEqual([sellsMany('my-opencode'), sellsMany('openrouter'), sellsMany('free-kilo'), sellsMany('claude'), sellsMany('my-server')], [true, true, true, false, false])
    assert.deepEqual([fromOutside('codex'), fromOutside('openai-api'), fromOutside('ollama'), fromOutside('my-server'), fromOutside('nobody')], [true, true, false, false, false])
  } finally {
    for (const [k, v] of [['WOLFPACK_PATH', before.path], ['FAKE_MODELS', before.models]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v
    resetPath()
    useConnectors([])
  }
})

test('new models: a tool that does not answer leaves the list Wolfpack has', async () => {
  const dir = folder(), bin = join(dir, 'bin')
  mkdirSync(bin)
  // An older Claude Code that knows nothing of the question and ends.
  writeFileSync(join(bin, 'claude.mjs'), 'process.exit(process.argv.includes("--version") ? 0 : 1)')
  if (process.platform === 'win32') writeFileSync(join(bin, 'claude.cmd'), `@"${process.execPath}" "%~dp0claude.mjs" %*\r\n`)
  else writeFileSync(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, 'claude.mjs')}" "$@"\n`, { mode: 0o755 })
  const before = process.env.WOLFPACK_PATH
  process.env.WOLFPACK_PATH = [bin, before].filter(Boolean).join(delimiter)
  resetPath()
  try {
    await detect({}, {}, {})
    const list = await listedFor('claude', {}, join(dir, 'ask'))
    assert.ok(ids(list).includes('claude-fable-5-2') && list.every((m) => m.set === 'built in'), 'kept apart from what the tool says itself')
  } finally {
    if (before === undefined) delete process.env.WOLFPACK_PATH; else process.env.WOLFPACK_PATH = before
    resetPath()
  }
})

test('new models: OpenRouter tells prices, and the app remembers across a restart', async () => {
  const rows = [{ id: 'a/one', name: 'A: One', created: 1, pricing: { prompt: '0.1', completion: '0.1' } }]
  const web = createServer((_q, r) => r.end(JSON.stringify({ data: rows })))
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const dir = join(folder(), 'models')
  const told: ModelNews[][] = []
  const agent = (id: string, kin?: string) => ({ id, kin, name: id, ready: true }) as AgentInfo
  const agents = [agent('codex'), agent('codex-work', 'codex'), agent('router'), agent('broken')]
  const lists: Record<string, ModelEntry[]> = { codex: [{ id: 'gpt-6' }], router: [{ id: 'a/one' }] }
  const asked: string[] = []
  const make = () => new NewModels({ dir, agents: () => agents, many: (id) => id === 'router', on: () => true, tell: (l) => told.push(l), list: async (id) => { asked.push(id); if (id === 'broken') throw new Error('offline'); return lists[id] } })
  try {
    useConnectors([{ id: 'my-router', name: 'Router', kind: 'openai', base: `http://127.0.0.1:${(web.address() as { port: number }).port}/v1` }])
    rows.push({ id: 'a/two:free', name: 'A: Two (free)', created: 1, pricing: { prompt: '0', completion: '0' } })
    assert.deepEqual(await listedFor('my-router', {}), [{ id: 'a/two:free', name: 'A: Two', free: true, released: '1970-01-01' }, { id: 'a/one', name: 'A: One', paid: true, released: '1970-01-01' }])

    const first = make()
    assert.deepEqual([await first.look(), told.length], [0, 0])
    assert.deepEqual(asked, ['codex', 'router', 'broken'], 'one login speaks for its tool, and one that fails holds nobody up')
    lists.codex.push({ id: 'gpt-7' })
    lists.router.push({ id: 'a/three' }, { id: 'a/four', free: true })
    const again = make()
    assert.deepEqual(await Promise.all([again.look(), again.look()]), [2, 2], 'asked twice at once, it looks once')
    assert.deepEqual(told.map(ids), [['a/four', 'gpt-7']])
    again.told([{ agent: 'codex', id: 'gpt-7' }])
    assert.deepEqual(make().list().map((n) => [n.id, !!n.told]), [['a/four', false], ['gpt-7', true]])
    assert.ok(existsSync(join(dir, 'seen.json')))
    writeFileSync(join(dir, 'seen.json'), 'null')
    assert.deepEqual(make().list(), [], 'a damaged file starts anew')
  } finally { web.close(); useConnectors([]) }
})

// The person decides, for an agent that sells many makers' models (OpenCode, OpenRouter, Kilo),
// whether only free ones are offered and run, or paid ones too. Free only is where it starts.
test('paid models: an agent that sells many offers and runs free ones unless paid ones are allowed', async () => {
  const dir = folder(), bin = join(dir, 'bin')
  const before = { path: process.env.WOLFPACK_PATH, models: process.env.FAKE_MODELS }
  process.env.WOLFPACK_PATH = fakeBins(bin, ['opencode']) as string
  process.env.FAKE_MODELS = join(dir, 'said.json')
  const zen = (id: string, name: string, cost: number) => ({ id, providerID: 'opencode', name, status: 'active', release_date: '2025-10-17', cost: { input: cost, output: cost } })
  // A model with no price, as a local one or one on a plan: never taken for paid.
  const local = { id: 'qwen3', providerID: 'ollama', name: 'Qwen 3', status: 'active' }
  writeFileSync(process.env.FAKE_MODELS, JSON.stringify({ opencode: [zen('big-pickle', 'Big Pickle', 0), zen('sonnet-zen', 'Claude Sonnet', 3), local] }))
  resetPath()
  try {
    useConnectors([{ id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run {prompt}' }])
    const found = await detect({}, {}, {})
    assert.equal(found.find((a) => a.id === 'my-opencode')?.many, true, 'the window knows it sells many')
    assert.equal(found.find((a) => a.id === 'claude')?.many, undefined)
    // Read anew: an earlier test in this run may have kept OpenCode's list from before.
    await listedFor('my-opencode', {}, join(dir, 'ask'))
    // Free only: the list offers what costs nothing.
    assert.deepEqual((await modelsFor('my-opencode', {})).sort(), ['ollama/qwen3', 'opencode/big-pickle'])
    // Paid allowed: everything.
    assert.deepEqual((await modelsFor('my-opencode', {}, true)).sort(), ['ollama/qwen3', 'opencode/big-pickle', 'opencode/sonnet-zen'])
    // A turn does not run a paid model while free only, and says what it used instead.
    assert.deepEqual(fitModel('my-opencode', 'opencode/sonnet-zen', false), { model: 'opencode/big-pickle', instead: 'opencode/sonnet-zen' })
    assert.deepEqual(fitModel('my-opencode', 'opencode/sonnet-zen', true), { model: 'opencode/sonnet-zen' })
    assert.deepEqual(fitModel('my-opencode', 'opencode/big-pickle', false), { model: 'opencode/big-pickle' })
    // The tool's own default and a model nobody has listed are left as they are.
    assert.deepEqual(fitModel('my-opencode', '', false), { model: '' })
    assert.deepEqual(fitModel('my-opencode', 'opencode/never-listed', false), { model: 'opencode/never-listed' })
    assert.deepEqual(fitModel('my-opencode', 'ollama/qwen3', false), { model: 'ollama/qwen3' })
    // OpenRouter's free models say so in their name, and its free router stands in for a paid one.
    assert.deepEqual(fitModel('openrouter', 'meta-llama/llama-4:free', false), { model: 'meta-llama/llama-4:free' })
    // OpenRouter's own default is its paid auto router: kept to free models, the default is the free one.
    assert.deepEqual(fitModel('openrouter', '', false), { model: 'openrouter/free' })
    assert.deepEqual(fitModel('openrouter', '', true), { model: '' })
    // Agents of one maker are never held to it.
    assert.deepEqual(fitModel('claude', 'opus', false), { model: 'opus' })
  } finally {
    for (const [k, v] of [['WOLFPACK_PATH', before.path], ['FAKE_MODELS', before.models]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v
    resetPath()
    useConnectors([])
  }
})

// Where hundreds are offered only free models are news, unless the person allows paid ones there.
test('new models: a paid one is news where paid models are allowed, however long the list', () => {
  const book = fresh()
  const old = Array.from({ length: 70 }, (_, i) => ({ id: `or/model-${i}` }))
  read(book, 'openrouter', old, true, NOW)
  const paid = { id: 'or/sonnet-6', paid: true, released: '2026-12-21' }
  const kept = fresh()
  kept.seen = structuredClone(book.seen)
  assert.deepEqual(ids(read(book, 'openrouter', [...old, paid], true, NOW)), [], 'kept to free ones')
  assert.deepEqual(ids(read(kept, 'openrouter', [...old, paid], 'all', NOW)), ['or/sonnet-6'], 'paid allowed')
})
