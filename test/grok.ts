import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { learnGrok } from '../electron/agents/facts'
import { resetPath } from '../electron/system'
import type { PlanLimits } from '../shared/types'
import { fakeBins } from './lab/environment.mjs'

// Grok Build's thinking levels and what is left of its plan, with a stand-in for the tool. What it
// answers has the shape Grok Build 2.0.25 answered with on 27 Dec 2026.
const VARS = ['WOLFPACK_PATH', 'WOLFPACK_PATH_ONLY', 'FAKE_LOG', 'FAKE_GROK', 'GROK_HOME', 'LB_PLAN_LIMITS', 'FAKE_GROK_LOGIN', 'FAKE_GROK_MUTE', 'FAKE_MODELS']
const had = VARS.map((k) => [k, process.env[k]] as const)
after(() => { for (const [k, v] of had) if (v === undefined) delete process.env[k]; else process.env[k] = v; resetPath() })

const root = mkdtempSync(join(tmpdir(), 'wolfpack-grok-test-'))
Object.assign(process.env, { WOLFPACK_PATH: fakeBins(join(root, 'bin'), ['grok']), WOLFPACK_PATH_ONLY: '1', FAKE_LOG: join(root, 'calls.jsonl'), FAKE_GROK: join(root, 'usage.json'), GROK_HOME: join(root, 'grok') })
resetPath()
const calls = () => (existsSync(process.env.FAKE_LOG!) ? readFileSync(process.env.FAKE_LOG!, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { args: string[] }) : [])
const asked = (...start: string[]) => calls().filter((c) => start.every((a, i) => c.args?.[i] === a)).length

const start = async (model: string | undefined, effort: string) => (await import('../electron/agents')).run('grok', { prompt: 'Hi', system: '', cwd: root, access: 'plan', model, effort, fresh: false }, {}, () => {})
const efforts = () => calls().filter((c) => !['agent', 'usage', 'models'].includes(c.args?.[0])).map(({ args }) => (args.includes('--effort') ? args[args.indexOf('--effort') + 1] : undefined))

test('grok: Stop while its levels are asked for ends the turn at once, and nothing is started', async () => {
  process.env.FAKE_GROK_MUTE = '1'
  try {
    const t0 = Date.now(), turn = await start('grok-5', 'xhigh')
    setTimeout(() => turn.stop(), 300)
    assert.equal((await turn.done).error, 'Stopped')
    assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`)
    assert.deepEqual(efforts(), [])
  } finally { delete process.env.FAKE_GROK_MUTE }
})

test('grok: a level saved before anybody looked at them still reaches the first turns', async () => {
  const turn = async (model: string | undefined, effort: string) => { await (await start(model, effort)).done; return efforts().at(-1) }
  // Both start while Grok is still asked for them, the one that was stopped having begun that.
  await Promise.all([(await start('grok-5', 'xhigh')).done, (await start('grok-5', 'xhigh')).done])
  assert.deepEqual(efforts(), ['xhigh', 'xhigh'])
  assert.equal(await turn(undefined, 'low'), 'low', 'Grok\'s own choice is the model it names as its own')
  assert.equal(await turn('grok-5', 'max'), undefined, 'a level this model does not have is left out')
  assert.equal(await turn('grok-5-fast', 'high'), undefined, 'and so is any for a model without levels')
  assert.equal(asked('agent', 'stdio'), 1, 'and it was asked for them once')
})

test('grok: each model has the levels Grok lists for it', async () => {
  const { effortsFor } = await import('../electron/agents')
  assert.deepEqual(await effortsFor('grok'), ['low', 'medium', 'high', 'xhigh'])
  assert.deepEqual(await effortsFor('grok', 'gpt-6-sol'), ['none', 'low', 'high', 'max'], 'also without thinking, where it says so')
  assert.deepEqual(await effortsFor('grok', 'grok-5-fast'), [])
  assert.deepEqual(await effortsFor('grok', 'never-heard-of'), [])
})

test('grok: another model as its own choice brings that one\'s levels', async () => {
  const { effortsFor, listedFor } = await import('../electron/agents')
  process.env.FAKE_MODELS = join(root, 'models.json')
  writeFileSync(process.env.FAKE_MODELS, JSON.stringify({ grok: '  - grok-5\n  * grok-5-fast (default)' }))
  try { await listedFor('grok', {}) } finally { delete process.env.FAKE_MODELS }
  assert.deepEqual(await effortsFor('grok'), [])
  assert.equal(asked('agent', 'stdio'), 1, 'without asking again')
})

test('grok: an answer without models, or in another form, is no level', () => {
  for (const odd of [null, {}, { models: 'x' }, { models: { availableModels: [null, {}, { modelId: '' }] } }]) assert.deepEqual([...learnGrok(odd).levels], [])
  assert.deepEqual([...learnGrok({ models: { availableModels: [{ modelId: 'a' }, { modelId: 'b', _meta: { reasoningEfforts: [{ value: 'high' }, { value: 'sideways' }, null] } }] } }).levels], [['a', []], ['b', ['high']]])
})

const OK = { status: 'ok', plan: 'Pro', period: 'monthly', usedPercent: 42.5, resetsAt: '2027-01-27T00:29:00Z', payAsYouGo: { mode: 'disabled' }, partialFailure: null }

test('grok: the plan is only what it states', async () => {
  const { grokPlan } = await import('../electron/limits')
  assert.deepEqual(grokPlan(OK), { plan: 'Pro', windows: [{ id: 'month', label: 'Month', used: 0.425, resets: Date.parse(OK.resetsAt) }], extra: undefined })
  assert.deepEqual(grokPlan({ ...OK, period: 'weekly' })!.windows[0].id, 'week')
  assert.deepEqual(grokPlan({ ...OK, plan: 'Free', period: null, usedPercent: 0, resetsAt: null }), { plan: 'Free', windows: [{ id: 'plan', label: 'Plan', used: 0, resets: undefined }], extra: undefined })
  assert.deepEqual(grokPlan({ ...OK, payAsYouGo: { mode: 'unlimited', usedCents: 250 } })!.extra, { spent: 2.5, cap: undefined, currency: 'USD' })
  assert.deepEqual(grokPlan({ ...OK, payAsYouGo: { mode: 'limited', usedCents: 250, limitCents: 2000 } })!.extra, { spent: 2.5, cap: 20, currency: 'USD' })
  for (const odd of [null, 'x', {}, { status: 'modelEndpoint' }, { ...OK, status: 'error' }, { ...OK, usedPercent: '42' }, { ...OK, partialFailure: 'plan' }]) assert.equal(grokPlan(odd), null)
})

test('grok: a Cursor login is read by Grok itself and never sent to xAI', async (t) => {
  const { Limits } = await import('../electron/limits')
  const real = globalThis.fetch, sent: string[] = []
  globalThis.fetch = (async (url: unknown) => { sent.push(String(url)); return new Response('{}', { status: 401 }) }) as typeof fetch
  t.after(() => { globalThis.fetch = real })
  delete process.env.LB_PLAN_LIMITS
  mkdirSync(process.env.GROK_HOME!, { recursive: true })
  const saved = (key: string, until = '2099') => JSON.stringify({ [key]: { key: 'secret', expires_at: `${until}-01-01T00:00:00Z` } })
  const login = (key: string, until?: string) => writeFileSync(join(process.env.GROK_HOME!, 'auth.json'), saved(key, until))
  const read = async (answer: unknown, spent = {}) => {
    writeFileSync(process.env.FAKE_GROK!, answer ? JSON.stringify(answer) : '')
    const store = { settings: { models: {} }, limits: {}, spent, modelLimits: {}, saveState() {} }
    const limits = new Limits(store as unknown as ConstructorParameters<typeof Limits>[0], () => {}, () => ['grok'])
    await limits.poll()
    return limits.get().grok as PlanLimits
  }
  login('cursor::session')
  const l = await read(OK)
  assert.deepEqual([l.plan, l.error, l.windows.map((w) => [w.label, w.used])], ['Pro', undefined, [['Month', 0.425]]])
  const spent = { grok: { until: Date.now() + 9e8, reason: 'plan limit reached' } }
  await read(null, spent)
  assert.ok(spent.grok, 'no answer does not bring it back')
  assert.match((await read({ status: 'managedByTeam' }, spent)).error ?? '', /team/)
  assert.deepEqual(spent, {}, 'a plan without a limit of its own is not used up')
  assert.match((await read(null)).error ?? '', /Grok Build 2 or newer/)
  login('https://auth.x.ai::client', '2020')
  process.env.FAKE_GROK_LOGIN = saved('cursor::session')
  try { assert.equal((await read(OK)).plan, 'Pro', 'signed in to Cursor while the login was renewed') } finally { delete process.env.FAKE_GROK_LOGIN }
  assert.deepEqual(sent, [], 'the login went nowhere')
  login('https://auth.x.ai::client')
  assert.match((await read(OK)).error ?? '', /grok login/)
  assert.equal(sent.length, 1, 'one of xAI\'s own still asks xAI')
})
