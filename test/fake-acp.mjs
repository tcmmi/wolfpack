// Kimi Code 2.10.2 and Devin 3000.18.2 as they speak the Agent Client Protocol: the order, the names
// and the shapes are those of Kimi's own source and of the lines recorded of Devin. What they do is in
// the message, after "Tools:". Kept apart from a real one: they never start a model.
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const home = process.env.USERPROFILE ?? process.env.HOME
const LOGIN = {
  kimi: () => [join(process.env.KIMI_CODE_HOME ?? join(home, '.kimi-code'), 'credentials', 'kimi-code.json'), JSON.stringify({ access_token: 'new' })],
  devin: () => [process.platform === 'win32' ? join(process.env.APPDATA, 'devin', 'credentials.toml') : join(process.env.XDG_DATA_HOME ?? join(home, '.local', 'share'), 'devin', 'credentials.toml'), 'windsurf_api_key = "new"\n'],
}
export const versions = { kimi: '2.10.2', devin: 'devin 3000.18.2 (stable)' }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export async function newer(name, args) {
  const [file, text] = LOGIN[name]()
  if (name === 'devin' && args[0] === 'auth' && args[1] === 'status') {
    const there = existsSync(file)
    console.log(there ? 'Logged in' : 'Not logged in')
    process.exit(there ? 0 : 1)
  }
  if (args.includes('login')) {
    if (name === 'kimi') console.error('Opening browser for Kimi device login: https://signin.test/device?code=ABCD-1234\nIf the browser does not open, enter code: ABCD-1234')
    else console.log('Opening browser to sign in\nIf it does not open, visit https://signin.test/devin')
    await wait(1800)
    if (process.env.FAKE_SIGNIN === 'quit') { console.error('Login was cancelled'); process.exit(1) }
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
    process.exit(0)
  }
  if (args[0] !== 'acp') { console.error(`unknown command ${args[0]}`); process.exit(2) }
  if (name === 'devin' && args.includes('--cloud')) return cloud(existsSync(file))
  await serve(name, existsSync(file))
}

// What Devin Cloud said through `devin acp --cloud` on 24 Dec 2026: a session costs nothing until its
// first message, it has no modes, the model is its option devin_version, and what happens on its own
// computer comes with events of its own beside the protocol's. FAKE_CLOUD picks how a turn goes:
// works (a command and an edit over there), asleep (Devin put it to sleep, as it did for a used up
// ChatGPT plan), quota (Devin refused it, as it did for an account with no usage left), asks (it
// asks for this computer first). FAKE_REPOS: the repositories connected to Devin, comma separated.
export const SLEEP = "You've hit OpenAI's limit for using your ChatGPT plan in other apps (separate from ChatGPT's usage page). Resume once it resets, or turn off ChatGPT token sharing to use Devin credits."
export const MANAGE = 'https://app.devin.ai/org/team/settings/integrations'
async function cloud(signedIn) {
  const send = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
  const log = (o) => { if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ name: 'devin-cloud', ...o })}\n`) }
  const kept = () => { try { return JSON.parse(readFileSync(process.env.FAKE_SESSIONS, 'utf8')) } catch { return {} } }
  const keep = (id, v) => { if (process.env.FAKE_SESSIONS) writeFileSync(process.env.FAKE_SESSIONS, JSON.stringify({ ...kept(), [id]: v })) }
  const waiting = new Map()
  let ids = 0
  const ask = (method, params) => new Promise((yes) => { const id = `a${++ids}`; waiting.set(id, yes); send({ id, method, params }) })
  const repos = (process.env.FAKE_REPOS ?? '').split(',').map((r) => r.trim()).filter(Boolean)
  // As Devin lists them: a faster way of a model says whose it is, and a model with levels of
  // thinking is one entry per level, grouped, the level at the end of its id.
  const LEVELS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']]
  const swe = (lightning) => LEVELS.map(([v, label]) => ({
    value: `devin-swe21-${lightning ? 'lightning-' : ''}${v}`, name: `SWE-2.1 ${label.replace('high', 'High')} (${lightning ? 'Ultrafast' : 'Preview'})`,
    description: `Cognition's latest model${lightning ? ', served faster' : ''}. Preview available until Jan 4`,
    _meta: { 'cognition.ai/group': 'swe21', 'cognition.ai/groupName': 'SWE-2.1', 'cognition.ai/groupLabel': lightning ? `${label} (Ultrafast)` : label, 'cognition.ai/groupHeader': 'Reasoning effort' },
  }))
  const models = [
    { value: 'devin-auto', name: 'Fusion', description: 'Pairs frontier intelligence with cost-efficient execution', _meta: { 'cognition.ai/isFusion': true } },
    { value: 'devin-ultra', name: 'Ultra', description: 'Our most powerful and hardest thinking agent', _meta: { 'cognition.ai/isBaseSpeedVariantOf': 'devin-fast-ultra' } },
    { value: 'devin-fast-ultra', name: 'Ultra Fast', description: 'Ultra served on priority inference', _meta: { 'cognition.ai/isFastSpeedVariantOf': 'devin-ultra' } },
    { value: 'devin-2-5', name: 'Normal', description: 'Fast and good at long-horizon planning', _meta: { 'cognition.ai/isBaseSpeedVariantOf': 'devin-fast-opus' } },
    { value: 'devin-fast-opus', name: 'Fast', description: '2.5x faster, 2x more expensive, same intelligence', _meta: { 'cognition.ai/isFastSpeedVariantOf': 'devin-2-5' } },
    { value: 'devin_lite', name: 'Lite', description: 'Tuned for smaller, well-defined tasks' },
    ...swe(false), ...swe(true),
    { value: 'devin-opus-5-6', name: 'Claude Opus 5.6 (Preview)', description: "Anthropic's Claude Opus 5.6 model" },
  ]
  const now = { devin_version: 'devin-2-5', repos: '', platform: 'linux' }
  const select = (id, name, currentValue, options, _meta) => ({ type: 'select', id, name, currentValue, options, ...(_meta ? { _meta } : {}) })
  const options = () => [
    select('org_id', 'Organization', 'org-1', [{ value: 'org-1', name: 'My Team' }]),
    select('repos', 'Repositories', now.repos, repos.map((value) => ({ value, name: value })), { 'cognition.ai/hasNext': false, 'cognition.ai/manageIntegrationsUrl': MANAGE }),
    select('devin_version', 'Devin version', now.devin_version, models),
    select('platform', 'Platform', now.platform, [['linux', 'Ubuntu'], ['macos', 'macOS'], ['windows', 'Windows']].map(([value, name]) => ({ value, name }))),
  ]
  let session = '', cancelled = false
  const url = () => `https://app.devin.ai/sessions/${session.replace(/^devin-/, '')}`
  const update = (u) => send({ method: 'session/update', params: { sessionId: session, update: u } })
  const event = (type, more = {}) => ({ 'cognition.ai/eventType': type, 'cognition.ai/eventId': `event-${Math.random().toString(16).slice(2)}`, ...more })
  const info = (type, more = {}, extra = {}) => update({ sessionUpdate: 'session_info_update', ...extra, _meta: event(type, more) })
  const mark = (type, title, more = {}) => update({ sessionUpdate: 'tool_call', toolCallId: `event-${Math.random().toString(16).slice(2)}`, kind: 'other', status: 'completed', title, _meta: event(type, more) })
  const commands = () => update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'rename', description: 'Rename this session', input: { hint: '<new title>' } }], _meta: { 'cognition.ai/session': { 'cognition.ai/url': url() } } })
  const answer = (status) => ({ stopReason: 'end_turn', _meta: { 'cognition.ai/session': { 'cognition.ai/url': url(), 'cognition.ai/statusEnum': status } } })

  const on = {
    initialize(p) {
      log({ hello: p })
      return { protocolVersion: 1, agentInfo: { name: 'devin', title: 'Devin', version: '1.0.0' }, authMethods: [], agentCapabilities: { loadSession: true, mcpCapabilities: { http: false, sse: false }, promptCapabilities: { image: true, audio: true, embeddedContext: true }, sessionCapabilities: { list: {} }, _meta: { 'cognition.ai/sessionCreate': true } } }
    },
    // FAKE_SLOW: milliseconds the session takes to open, as on a slow line.
    async 'session/new'(p) {
      await wait(Number(process.env.FAKE_SLOW ?? 0))
      if (!signedIn) throw Object.assign(new Error('Authentication required'), { code: -32000 })
      session = `devin-${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`
      keep(session, { ...now })
      log({ made: session, cwd: p.cwd, servers: p.mcpServers })
      setTimeout(commands, 5)
      return { sessionId: session, configOptions: options(), _meta: { 'cognition.ai/pendingSession': true, 'cognition.ai/createdAt': new Date().toISOString() } }
    },
    'session/load'(p) {
      const was = kept()[p.sessionId]
      if (!was) throw Object.assign(new Error('Session not found'), { code: -32603 })
      session = p.sessionId
      const { started, ...set } = was
      Object.assign(now, set)
      log({ resumed: session, servers: p.mcpServers })
      commands()
      // One that never began, as when Devin refused its first message, is still a draft.
      if (!started) return { configOptions: options(), _meta: { 'cognition.ai/pendingSession': true } }
      // It tells the whole session again before it answers.
      update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'What was asked before.' }, _meta: event('initial_user_message') })
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'What was said before.' }, _meta: event('devin_message') })
      return { configOptions: options(), _meta: { 'cognition.ai/createdAt': new Date().toISOString() } }
    },
    'session/set_config_option'(p) { now[p.configId] = p.value; keep(session, { ...kept()[session], ...now }); log({ set: p.configId, to: p.value }); return { configOptions: options() } },
    'session/list'() { return { sessions: [] } },
    async 'session/prompt'(p) {
      const said = p.prompt.map((x) => x.text).join('\n')
      const how = process.env.FAKE_CLOUD ?? 'works'
      log({ prompt: said, model: now.devin_version, repos: now.repos, platform: now.platform })
      if (how === 'quota') throw Object.assign(new Error('Your organization has a billing error. Error: out_of_quota'), { code: -32001, data: { 'cognition.ai/errorKind': 'billing_restricted', subscription_error: 'out_of_quota' } })
      keep(session, { ...now, started: true })
      update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: said }, _meta: event('user_message') })
      info('initialized', { 'cognition.ai/didInitialize': true }, { title: 'A session' })
      mark('acu_consumption_at_last_user_interaction', 'ACU usage reset', { 'cognition.ai/acuAmount': 0 })
      info('status_update', { 'cognition.ai/statusEnum': 'working', 'cognition.ai/statusMessage': 'Devin is thinking...' })
      if (how === 'asleep') {
        mark('session_notice', 'Session paused', { 'cognition.ai/level': 'warning', 'cognition.ai/display': 'card', 'cognition.ai/body': SLEEP })
        info('status_update', { 'cognition.ai/statusEnum': 'suspend_requested', 'cognition.ai/statusReason': 'chatgpt_subscription_limit_reached', 'cognition.ai/statusMessage': 'Devin is going to sleep' })
        // The turn ends before the last of it is told.
        setTimeout(() => {
          info('status_update', { 'cognition.ai/statusEnum': 'finished', 'cognition.ai/finishedOutcome': 'suspended', 'cognition.ai/statusReason': 'chatgpt_subscription_limit_reached', 'cognition.ai/statusMessage': 'Session suspended' })
          mark('devin_suspended', 'Devin went to sleep', { 'cognition.ai/reason': 'chatgpt_subscription_limit_reached' })
        }, 20)
        return answer('working')
      }
      if (how === 'asks') {
        update({ sessionUpdate: 'tool_call', toolCallId: 'p1', title: 'Connect to your computer', kind: 'other', status: 'pending', _meta: event('local_access_requested') })
        const r = await ask('session/request_permission', { sessionId: session, toolCall: { toolCallId: 'p1', title: 'Connect to your computer' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] })
        log({ picked: r?.outcome?.optionId ?? r?.outcome?.outcome })
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'p1', status: r?.outcome?.optionId === 'allow' ? 'completed' : 'failed' })
      }
      update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Run echo', kind: 'execute', status: 'in_progress', rawInput: { command: 'echo wolfpack-ok' }, _meta: event('shell_process_started') })
      update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: 'wolfpack-ok\n', _meta: { ...event('shell_process_completed'), 'cognition.ai/exitCode': 0 } })
      const path = '/home/ubuntu/repos/box/notes.md'
      update({ sessionUpdate: 'tool_call', toolCallId: 't2', title: `Edit ${path}`, kind: 'edit', status: 'in_progress', locations: [{ path }], _meta: event('editor_update') })
      update({ sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'completed', content: [{ type: 'diff', path, oldText: null, newText: 'Hall 3\n' }], _meta: event('multi_edit_result') })
      for (let i = 0; i < Number(process.env.FAKE_WORK ?? 0) / 50 && !cancelled; i++) await wait(50)
      if (cancelled) return { stopReason: 'cancelled' }
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Ran it: wolfpack-ok.' }, _meta: event('devin_message') })
      info('status_update', { 'cognition.ai/statusEnum': 'blocked', 'cognition.ai/statusMessage': 'Devin is waiting for your response' })
      return answer('blocked')
    },
  }
  const lines = createInterface({ input: process.stdin })
  lines.on('line', async (raw) => {
    const m = JSON.parse(raw)
    if (!m.method) { const w = waiting.get(m.id); waiting.delete(m.id); return w?.(m.result) }
    if (m.method === 'session/cancel') { cancelled = true; log({ cancelled: true }); return }
    if (m.id === undefined) return
    try { const result = await on[m.method](m.params); send({ id: m.id, result: result ?? {} }) } catch (e) { send({ id: m.id, error: { code: e.code ?? -32603, message: e.message, ...(e.data ? { data: e.data } : {}) } }) }
  })
  lines.on('close', () => { log({ closed: true }); process.exit(0) })
  await new Promise(() => {})
}

async function serve(name, signedIn) {
  const kimi = name === 'kimi'
  const send = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
  const log = (o) => { if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ name, ...o })}\n`) }
  const waiting = new Map()
  let ids = 0
  const ask = (method, params) => new Promise((yes, no) => { const id = `a${++ids}`; waiting.set(id, { yes, no }); send({ id, method, params }) })
  const kept = () => { try { return JSON.parse(readFileSync(process.env.FAKE_SESSIONS, 'utf8')) } catch { return {} } }
  const keep = (id, v) => { if (process.env.FAKE_SESSIONS) writeFileSync(process.env.FAKE_SESSIONS, JSON.stringify({ ...kept(), [id]: v })) }

  const models = kimi ? ['kimi-code/k3', 'kimi-code/k3-fast'] : ['swe-2', 'claude-opus-5-6']
  const now = { mode: kimi ? 'auto' : 'smart', model: models[0], thinking: 'medium' }
  const modes = kimi ? ['default', 'plan', 'auto', 'yolo'] : (process.env.FAKE_MODES ?? 'accept-edits,smart,ask,plan,bypass').split(',')
  const select = (id, category, values, currentValue) => ({ type: 'select', id, name: id, category, currentValue, options: values.map((value) => ({ value, name: value.replace(/^.*\//, '').replace(/-/g, ' ') })) })
  const options = () => [
    select('model', 'model', models, now.model),
    ...(kimi && now.model.endsWith('fast') ? [] : [select(kimi ? 'thinking' : 'effort', 'thought_level', kimi ? ['off', 'low', 'medium', 'high'] : ['low', 'medium', 'high', 'max'], now.thinking)]),
    select('mode', 'mode', modes, now.mode),
  ]
  let session = '', cwd = '', servers = [], caps = {}, cancelled = false, running = null
  // Whether the conversation asked it to wait for its commands rather than leave them in the background.
  let waits = false

  const update = (u) => send({ method: 'session/update', params: { sessionId: session, update: u } })
  const text = (t, more = {}) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t }, ...more })
  const part = (t) => ({ type: 'content', content: { type: 'text', text: t } })
  const OPTIONS = kimi
    ? [{ optionId: 'approve_once', name: 'Approve once', kind: 'allow_once' }, { optionId: 'approve_always', name: 'Approve for this session', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }]
    : [{ optionId: 'allow_always', name: 'Always', kind: 'allow_always' }, { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }]
  const permit = async (toolCall, list = OPTIONS) => {
    const r = await ask('session/request_permission', { sessionId: session, options: list, toolCall })
    log({ asked: toolCall.title ?? toolCall.toolCallId, picked: r?.outcome?.optionId ?? r?.outcome?.outcome })
    return r?.outcome?.optionId
  }
  const allowed = (id) => /^(?:approve|allow)/.test(id ?? '')
  const sh = (command, dir) => spawnSync(command, { cwd: dir, shell: true, encoding: 'utf8' })
  const mcp = async (method, params) => {
    const url = servers.find((s) => s.name === 'wolfpack')?.url
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const raw = await res.text()
    return JSON.parse(raw.startsWith('{') ? raw : raw.split('\n').filter((l) => l.startsWith('data:')).at(-1).slice(5))
  }

  const sub = (id) => ({ 'cognition.ai/subagent_context': { parentAgentId: id } })
  async function act(s, n) {
    const id = kimi ? `1:t${n}` : `t${n}`
    const child = s.in ? { _meta: sub(s.in) } : {}
    const start = (title, kind, more = {}) => update({ sessionUpdate: 'tool_call', toolCallId: id, title: kimi ? title : 'Tool', kind, status: 'pending', ...more, _meta: { ...(kimi ? {} : { 'cognition.ai/inferenceToolName': title }), ...child._meta, ...more._meta } })
    const on = (status, more = {}) => update({ sessionUpdate: 'tool_call_update', toolCallId: id, status, ...more, ...(child._meta || more._meta ? { _meta: { ...child._meta, ...more._meta } } : {}) })
    if (s.say) return text(s.say, child)
    if (s.think) return update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: s.think }, ...child })
    if (s.steps) return update({ sessionUpdate: 'plan', entries: s.steps.map(([content, status]) => ({ content, priority: 'medium', status })) })
    if (s.mode) { now.mode = s.mode; return update({ sessionUpdate: 'current_mode_update', currentModeId: s.mode }) }
    if (s.die) process.exit(s.die)
    if (s.hang) return new Promise(() => {})
    if (s.wait) { for (let i = 0; i < s.wait && !cancelled; i++) await wait(50); return }
    if (s.fail) throw Object.assign(new Error('Internal error'), { data: { details: s.fail } })
    if (s.child) return update({ sessionUpdate: 'tool_call_update', toolCallId: s.child, status: 'in_progress', _meta: { 'cognition.ai/subagent_started': { agentId: s.child, title: s.title, task: s.task, model: 'SWE-2 fast' } } })
    if (s.over) return update({ sessionUpdate: 'tool_call_update', toolCallId: s.over, status: 'completed', _meta: { 'cognition.ai/subagent_completed': { agentId: s.over, success: true, summary: s.summary } } })
    if (s.run) {
      const dir = resolve(cwd, s.cwd ?? '.')
      if (!kimi) {
        // Devin hands its commands to the app.
        start('exec', 'execute', { rawInput: { command: s.run } })
        let term
        try { term = (await ask('terminal/create', { sessionId: session, command: s.run, cwd: dir })).terminalId } catch (e) { log({ told: e.message }); return on('failed', { content: [part(e.message)] }) }
        on('in_progress', { content: [{ type: 'terminal', terminalId: term }] })
        const { exitCode } = await ask('terminal/wait_for_exit', { sessionId: session, terminalId: term })
        const got = await ask('terminal/output', { sessionId: session, terminalId: term })
        log({ ran: s.run, exitCode, output: got.output })
        await ask('terminal/release', { sessionId: session, terminalId: term })
        return on(exitCode ? 'failed' : 'completed', { _meta: { 'cognition.ai/exitCode': exitCode } })
      }
      start('Bash', 'execute')
      on('in_progress', { title: 'Run it', rawInput: { command: s.run } })
      if (!s.quiet && now.mode !== 'yolo' && now.mode !== 'auto') {
        const pick = await permit({ toolCallId: id, title: 'Bash', content: [part(s.run), part(`Working directory\n${dir}`), part(`Requesting approval to run a command`)] })
        if (!allowed(pick)) return on('failed', { rawOutput: 'The user rejected this tool call.' })
      }
      const r = sh(s.run, dir)
      log({ ran: s.run, exitCode: r.status })
      return on(r.status ? 'failed' : 'completed', { rawOutput: `${r.stdout}${r.stderr}${r.status ? `Command failed with exit code: ${r.status}.` : ''}` })
    }
    if (s.write || s.gone) {
      const path = resolve(cwd, s.write ?? s.gone)
      const old = existsSync(path) ? readFileSync(path, 'utf8') : null
      const diff = { type: 'diff', path, oldText: old, newText: s.text ?? '' }
      start(kimi ? 'Write' : 'edit', s.gone ? 'delete' : 'edit')
      on('in_progress', { title: `Write ${path}`, locations: [{ path }], ...(kimi ? { rawInput: { path } } : {}) })
      if (kimi || s.asks) {
        const pick = await permit(s.bare ? { toolCallId: id, title: 'Write' } : { toolCallId: id, title: kimi ? 'Write' : undefined, content: [diff, part('Requesting approval to write a file')], locations: [{ path }] }, s.forever && [{ optionId: 'allow_always', name: 'Always', kind: 'allow_always' }, { optionId: 'reject_once', name: 'No', kind: 'reject_once' }])
        // forever: a tool that offers no yes for once, and goes on whatever it hears.
        if (!allowed(pick) && !s.forever) return on('failed', { rawOutput: 'The user rejected this tool call.' })
      }
      if (s.disk || !caps.fs?.writeTextFile) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, s.text ?? '') }
      else try { await ask('fs/write_text_file', { sessionId: session, path, content: s.text ?? '' }) } catch (e) { log({ told: e.message }); return on('failed', { rawOutput: e.message }) }
      // twice: the same step saves once more, with something else.
      if (s.twice) try { await ask('fs/write_text_file', { sessionId: session, path, content: s.twice }) } catch (e) { log({ told: e.message }) }
      return on('completed', { content: [diff] })
    }
    if (s.read) {
      const path = resolve(cwd, s.read)
      start('Read', 'read', { locations: [{ path }] })
      try { const r = await ask('fs/read_text_file', { sessionId: session, path, ...(s.line ? { line: s.line, limit: s.limit } : {}) }); log({ read: r.content }); return on('completed', { rawOutput: r.content }) } catch (e) { log({ told: e.message, code: e.code }); return on('failed', { rawOutput: e.message }) }
    }
    if (s.tool) {
      start(s.tool, 'other', { rawInput: s.args ?? {} })
      if (!allowed(await permit({ toolCallId: id, title: s.tool, content: [part(`Requesting approval to use ${s.tool}`)] }))) return on('failed', { rawOutput: 'The user rejected this tool call.' })
      const r = s.tool.startsWith('mcp__wolfpack__') ? (await mcp('tools/call', { name: s.tool.slice(15), arguments: s.args ?? {} })).result.content[0].text : 'done'
      log({ tool: s.tool, out: r })
      return on('completed', { rawOutput: r })
    }
    if (s.agent) {
      start('Agent', 'other')
      on('in_progress', { title: 'Look around', rawInput: { description: 'Look around', prompt: s.agent, subagent_type: 'explore' } })
      return on('completed', { rawOutput: s.report })
    }
    // long: a command that runs past its time, as Kimi Code 2.10's own Bash takes it (bashTool.ts). It
    // goes to the background, the tool says so in Kimi's words, the answer ends the turn, and the result
    // comes in a turn of Kimi's own between two prompts, ended by a usage_update (acp-server session.ts).
    // Unless the conversation asked it to wait for its commands: then it does. done: a file the work
    // writes when it has run to its end.
    if (kimi && s.long) {
      start('Bash', 'execute')
      on('in_progress', { title: `Running: ${s.long}`, rawInput: { command: s.long, timeout: 60 } })
      const work = spawn(process.execPath, ['-e', `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(s.done)}, 'done'), ${Number(s.ms ?? 500)})`], { stdio: 'ignore' })
      const over = new Promise((ok) => work.on('exit', ok))
      if (waits) { await over; log({ ran: s.long, waited: true }); on('completed', { rawOutput: `${s.out}\n` }); return text(s.out) }
      on('completed', { rawOutput: `task_id: bash-${n}\npid: ${work.pid}\ndescription: ${s.long}\nstatus: running\nautomatic_notification: true\nnext_step: The task now runs in the background. You will be automatically notified when it completes — do NOT wait, poll, or call TaskOutput on it; continue with your current work.\nhuman_shell_hint: The task is visible in the background-task panel.` })
      text('It runs in the background; I will report back when it finishes.')
      void over.then(() => { log({ ran: s.long, reported: true }); text(s.out); update({ sessionUpdate: 'usage_update', used: 42000, size: 262144 }) })
      return
    }
    if (s.plan) {
      const pick = await permit({ toolCallId: id, title: 'ExitPlanMode', content: [part(s.plan), part('Requesting approval to leave plan mode')] }, [
        ...(kimi ? [] : [{ optionId: 'plan_bypass', name: 'Bypass', kind: 'allow_once' }]),
        { optionId: 'plan_approve', name: 'Approve', kind: 'allow_once' }, { optionId: 'plan_revise', name: 'Revise', kind: 'reject_once' }, { optionId: 'plan_reject_and_exit', name: 'Reject and Exit', kind: 'reject_once' },
      ])
      if (pick !== 'plan_reject_and_exit') now.mode = 'default'
      return
    }
    if (s.question) return permit({ toolCallId: id, title: 'AskUserQuestion', content: [part(s.question)] }, [{ optionId: 'q0_opt_0', name: 'Blue', kind: 'allow_once' }, { optionId: 'q0_skip', name: 'Skip', kind: 'reject_once' }])
    if (s.unknown) { try { await ask(s.unknown, {}) } catch (e) { log({ told: e.message, code: e.code }) } }
  }

  const on = {
    initialize(p) { caps = p.clientCapabilities ?? {}; log({ hello: p }); return { protocolVersion: 1, agentInfo: { name }, agentCapabilities: kimi ? { loadSession: true, sessionCapabilities: { resume: {} } } : { loadSession: true }, authMethods: [] } },
    // FAKE_SLOW: milliseconds the session takes to open, as on a slow line.
    async 'session/new'(p) {
      await wait(Number(process.env.FAKE_SLOW ?? 0))
      if (!signedIn) throw Object.assign(new Error('Authentication required'), { code: -32000 })
      cwd = p.cwd; servers = p.mcpServers; session = `${name}-${Date.now().toString(36)}`; keep(session, { mode: now.mode }); log({ made: session, cwd, servers })
      return { sessionId: session, configOptions: options(), modes: { currentModeId: now.mode, availableModes: modes.map((id) => ({ id, name: id })) } }
    },
    'session/resume'(p) {
      if (!kept()[p.sessionId]) throw Object.assign(new Error('Invalid params'), { code: -32602, data: { details: `session ${p.sessionId} was not found` } })
      cwd = p.cwd; servers = p.mcpServers; session = p.sessionId; waits = !!kept()[session].waits; log({ resumed: session })
      return { configOptions: options() }
    },
    'session/load'(p) {
      if (!kept()[p.sessionId]) throw Object.assign(new Error('failed to load session data'), { code: -32603 })
      cwd = p.cwd; servers = p.mcpServers; session = p.sessionId; log({ resumed: session })
      // It says the whole conversation again.
      text('What was said before.')
      setTimeout(() => text('And a little later.'), 60)
      return { configOptions: options() }
    },
    'session/set_config_option'(p) { if (p.configId === 'mode' && process.env.FAKE_STUCK) return { configOptions: options() }; now[p.configId === 'effort' ? 'thinking' : p.configId] = p.value; log({ set: p.configId, to: p.value }); return { configOptions: options() } },
    'session/set_mode'(p) { if (process.env.FAKE_STUCK) { update({ sessionUpdate: 'current_mode_update', currentModeId: process.env.FAKE_STUCK }); return {} } now.mode = p.modeId; log({ set: 'mode', to: p.modeId }); return {} },
    async 'session/prompt'(p) {
      const said = p.prompt.map((x) => x.text).join('\n')
      log({ prompt: said, mode: now.mode, model: now.model, thinking: now.thinking })
      // A session keeps what it was asked once, as a model remembers its conversation.
      if (/\bbackground\b/i.test(said) && /\bwait\b/i.test(said)) { waits = true; keep(session, { ...kept()[session], waits }) }
      // Only what the message itself asks for, not what stands in the conversation before it.
      const last = said.lastIndexOf('\nTools: ')
      const steps = last < 0 ? [{ say: /asks you:/.test(said) ? 'It holds up.' : 'Done.' }] : JSON.parse(said.slice(last + 8).split('\n')[0])
      for (const [n, s] of steps.entries()) { if (cancelled) return { stopReason: 'cancelled' }; await act(s, n) }
      if (cancelled) return { stopReason: 'cancelled' }
      update({ sessionUpdate: 'usage_update', used: 41200, size: 262144 })
      return { stopReason: 'end_turn', ...(kimi ? {} : { usage: { inputTokens: 900, cachedReadTokens: 600, outputTokens: 40, thoughtTokens: 10 } }) }
    },
  }
  const lines = createInterface({ input: process.stdin })
  lines.on('line', async (raw) => {
    const m = JSON.parse(raw)
    if (!m.method) { const w = waiting.get(m.id); waiting.delete(m.id); return m.error ? w?.no(Object.assign(new Error(m.error.message), { code: m.error.code })) : w?.yes(m.result) }
    if (m.method === 'session/cancel') { cancelled = true; log({ cancelled: true }); return }
    if (m.id === undefined) return
    try { const result = await on[m.method](m.params); send({ id: m.id, result: result ?? {} }) } catch (e) { send({ id: m.id, error: { code: e.code ?? -32603, message: e.message, ...(e.data ? { data: e.data } : {}) } }) }
  })
  lines.on('close', () => { log({ closed: true }); process.exit(0) })
  await new Promise(() => {})
}
