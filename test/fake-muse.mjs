// Muse Code 1.5 as `muse serve` speaks its session protocol: the shapes are those of the schema and the
// recorded lines Meta publishes with its SDK (github.com/meta-models/muse-code-sdk). What it does is in
// the message, after "Tools:".
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const login = join(process.env.XDG_CONFIG_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME, '.config'), 'muse', 'auth.json')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export const version = 'muse 1.5.0'

export async function muse(args) {
  if (args[0] === 'login') {
    console.log('Opening your browser to sign in.\nIf it does not open, visit https://signin.test/muse')
    await wait(1800)
    if (process.env.FAKE_SIGNIN === 'quit') { console.error('Login was cancelled'); process.exit(1) }
    mkdirSync(dirname(login), { recursive: true })
    writeFileSync(login, JSON.stringify({ meta: { type: 'oauth', access: 'new' } }))
    process.exit(0)
  }
  if (args[0] !== 'serve') { console.error(`unknown command ${args[0]}`); process.exit(2) }

  const send = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
  const log = (o) => { if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ name: 'muse', ...o })}\n`) }
  const kept = () => { try { return JSON.parse(readFileSync(process.env.FAKE_SESSIONS, 'utf8')) } catch { return {} } }
  const off = { shell: args.includes('--disable-shell'), write: args.includes('--disable-write'), sandbox: args.includes('--disable-sandbox') }
  const waiting = new Map(), commands = new Set()
  let ids = 0, session = '', root = '', servers = {}, how = {}, cancelled = false, turnId = ''

  const plain = (path) => path.replace(/^\\\\\?\\/, '')
  const tell = (method, params) => send({ method, params: { sessionId: session, viewCursor: `v15:${session}:${++ids}`, ...params }, emittedAtMs: Date.now() })
  const item = (method, i) => tell(`item/${method}`, { item: { turnId, revision: 1, ...i } })

  // One decision after another for each part of what it wants to do. It says so to those who watch
  // and asks the one who drives it, both with the same words.
  // then: what else it needs once the first is allowed, each a subject of its own.
  async function permit(itemId, toolName, rawArgs, first, parts = 1, abort = false, then = []) {
    const approvalId = `ap${++ids}`
    for (let sourceIndex = 0; sourceIndex < parts + then.length; sourceIndex++) {
      const subject = sourceIndex < parts ? first : then[sourceIndex - parts]
      const p = {
        approvalId, turnId, itemId, toolCallId: itemId, toolName, rawArgs: JSON.stringify(rawArgs), subject, currentRequirementId: { approvalId, sourceIndex },
        availableChoices: [
          { choiceId: 'allow_once', label: 'Allow once', decision: 'approved', scope: 'once' }, { choiceId: 'allow_session', label: 'Allow for this session', decision: 'approvedForSession', scope: 'session' },
          ...(abort ? [] : [{ choiceId: 'deny_once', label: 'Deny', decision: 'denied', scope: 'once', acceptsFeedback: true }]), { choiceId: 'abort', label: 'Reject', decision: 'abort', scope: 'once', acceptsFeedback: true },
        ], protectedWrite: false, judgeEscalated: false,
      }
      const decided = new Promise((yes) => waiting.set(`${approvalId}:${sourceIndex}`, yes))
      tell(sourceIndex ? 'approval/updated' : 'approval/requested', p)
      send({ id: `s${++ids}`, method: 'approval/request', params: { sessionId: session, ...p } })
      const { choiceId, feedback } = await decided
      log({ asked: toolName, subject, picked: choiceId, told: feedback })
      tell('approval/resolved', { approvalId, itemId, turnId, decision: choiceId, resolvedBy: 'user' })
      if (choiceId === 'abort') cancelled = true
      if (!choiceId.startsWith('allow')) return false
    }
    return true
  }
  const mcp = async (method, params) => {
    const res = await fetch(servers.wolfpack.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const raw = await res.text()
    return JSON.parse(raw.startsWith('{') ? raw : raw.split('\n').filter((l) => l.startsWith('data:')).at(-1).slice(5))
  }

  function text(t) {
    const itemId = `m${++ids}`
    item('started', { itemId, kind: 'agentMessage', status: 'inProgress', text: '' })
    // The last words come only with the end of the item.
    for (const delta of t.slice(0, -2).match(/[\s\S]{1,7}/g) ?? []) tell('item/delta', { itemId, field: 'text', delta })
    item('completed', { itemId, kind: 'agentMessage', status: 'completed', text: t })
  }

  async function act(s, n) {
    const itemId = `t${n}-${++ids}`
    const call = async (tool, input, subject, go, o = {}) => {
      const base = { itemId, kind: 'toolCall', tool, callId: itemId, args: JSON.stringify(input), ...(input.command ? { commandText: input.command } : {}) }
      item('started', { ...base, status: 'inProgress' })
      if (subject && !(await permit(itemId, tool, input, subject, o.parts, o.abort, o.then))) return item('completed', { ...base, status: 'denied', failureReason: 'The user declined this tool call' })
      const r = await go()
      item('completed', { ...base, status: r.bad ? 'failed' : 'completed', visibleOutput: r.out ?? '', ...(r.exit === undefined ? {} : { exitCode: r.exit }), durationMs: 12 })
    }
    if (s.say) return text(s.say)
    if (s.think) { item('started', { itemId, kind: 'reasoning', status: 'inProgress', text: '' }); tell('item/delta', { itemId, field: 'text', delta: s.think }); return item('completed', { itemId, kind: 'reasoning', status: 'completed', text: s.think }) }
    if (s.steps) return tell('session/todoListChanged', { items: s.steps.map(([content, status]) => ({ content, status })) })
    if (s.die) process.exit(s.die)
    if (s.wait) { for (let i = 0; i < s.wait && !cancelled; i++) await wait(50); return }
    if (s.fail) throw Object.assign(new Error(s.fail), { more: s.quota ? { kind: 'rateLimited', quota: { resetsAtMs: Date.now() + s.quota } } : { kind: 'modelError' } })
    if (s.run) {
      if (off.shell) return item('completed', { itemId, kind: 'toolCall', tool: 'shell', callId: itemId, args: JSON.stringify({ command: s.run }), status: 'failed', failureReason: 'unknown tool shell' })
      return call('shell', { command: s.run }, { kind: 'shell', toolName: 'shell', command: s.run }, () => {
        const r = spawnSync(s.run, { cwd: plain(root), shell: true, encoding: 'utf8' })
        log({ ran: s.run, exitCode: r.status })
        return { out: `${r.stdout}${r.stderr}`, exit: r.status, bad: r.status !== 0 }
      }, { parts: s.parts, abort: s.abort, then: s.then })
    }
    if (s.write) {
      const path = resolve(plain(root), s.write)
      if (off.write) return item('completed', { itemId, kind: 'toolCall', tool: 'write_file', callId: itemId, args: JSON.stringify({ path }), status: 'failed', failureReason: 'unknown tool write_file' })
      // Its own word on files in the folder is yes. Those beside it, and Git's own, it asks about.
      const inside = path.startsWith(plain(root)) && !/[\\/]\.git[\\/]/.test(path)
      return call('write_file', { path: `\\\\?\\${path}`, content: s.text }, inside ? null : { kind: 'fileAccess', toolName: 'write_file', path: `\\\\?\\${path}`, access: 'write' }, () => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, s.text ?? ''); return { out: 'written' } })
    }
    if (s.read) { const path = resolve(plain(root), s.read); return call('read_file', { path }, null, () => (existsSync(path) ? { out: readFileSync(path, 'utf8') } : { out: 'missing', bad: true })) }
    if (s.net) return call('web_fetch', { url: `https://${s.net}/` }, { kind: 'network', toolName: 'web_fetch', host: s.net, protocol: 'https' }, () => ({ out: 'page' }))
    if (s.search) { item('started', { itemId, kind: 'webSearch', status: 'inProgress', query: s.search }); return item('completed', { itemId, kind: 'webSearch', status: 'completed', query: s.search }) }
    if (s.tool) {
      return call(s.tool, s.args ?? {}, { kind: 'tool', toolName: s.tool }, async () => {
        const out = s.tool.startsWith('mcp__wolfpack__') ? (await mcp('tools/call', { name: s.tool.slice(15), arguments: s.args ?? {} })).result.content[0].text : 'done'
        log({ tool: s.tool, out })
        return { out }
      })
    }
    if (s.agent) {
      const base = { itemId, kind: 'subagent', role: 'explore', objective: s.agent }
      item('started', { ...base, status: 'inProgress' })
      return item('completed', { ...base, status: 'completed', result: { text: s.report }, durationMs: 40 })
    }
    if (s.question) {
      const userInputId = `ui${++ids}`
      const answered = new Promise((yes) => waiting.set(userInputId, yes))
      send({ id: `s${++ids}`, method: 'userInput/request', params: { sessionId: session, userInputId, turnId, itemId, toolName: 'request_user_input', questions: [{ questionId: 'q', question: s.question }] } })
      log({ asked: 'request_user_input', picked: await answered })
    }
  }

  async function turn(said) {
    log({ prompt: said, args, ...how })
    tell('turn/started', { turnId })
    item('completed', { itemId: `u${++ids}`, kind: 'userMessage', status: 'completed', text: said })
    const last = said.lastIndexOf('\nTools: ')
    const steps = last < 0 ? [{ say: /asks you:/.test(said) ? 'It holds up.' : 'Done.' }] : JSON.parse(said.slice(last + 8).split('\n')[0])
    const end = (more) => tell('turn/completed', { turnId, durationMs: 40, usage: { inputTokens: 900, outputTokens: 40, cachedTokens: 600, reasoningTokens: 10 }, ...more })
    try {
      for (const [n, s] of steps.entries()) { if (cancelled) break; await act(s, n) }
      end({ terminal: cancelled ? 'cancelled' : 'completed' })
    } catch (e) { end({ terminal: 'failed', reason: e.message, error: { message: e.message, retryable: false, ...e.more } }) }
  }

  const need = () => { if (!existsSync(login)) throw Object.assign(new Error('Not logged in. Run `muse login`.'), { code: -32001 }) }
  const open = (p, id) => { session = id; servers = p.config?.mcpServers ?? {}; how = { profile: p.permissionProfile, model: p.modelId ?? 'muse-large-2', approval: p.approvalMode } }
  const about = () => ({ session: { sessionId: session, status: 'idle', turnCount: 0, workspaceRoot: root, providerId: 'meta', modelId: how.model } })
  const on = {
    initialize: (p) => { log({ hello: p, args }); return { serverInfo: { name: 'muse-session-server', version: '1.5.0' }, schema: { version: 1 }, capabilities: {} } },
    // FAKE_SLOW: milliseconds the session takes to open, as on a slow line.
    async 'session/start'(p) {
      await wait(Number(process.env.FAKE_SLOW ?? 0))
      need()
      root = p.workspaceRoot
      open(p, `muse-${Date.now().toString(36)}`)
      log({ made: session, cwd: root, servers: Object.entries(servers).map(([name, s]) => ({ name, ...s })) })
      if (process.env.FAKE_SESSIONS) writeFileSync(process.env.FAKE_SESSIONS, JSON.stringify({ ...kept(), [session]: { root } }))
      tell('session/started', about())
      return about()
    },
    'session/resume'(p) {
      need()
      if (!kept()[p.sessionId]) throw Object.assign(new Error(`session ${p.sessionId} not found`), { code: -32602 })
      root = kept()[p.sessionId].root
      open(p, p.sessionId)
      log({ resumed: session })
      return about()
    },
    'session/setApprovalMode': (p) => { how.approval = p.mode; return { status: 'accepted' } },
    'model/list': () => ({ providerId: 'meta', source: 'bundledCatalog', models: [
      { modelId: 'muse-large-2', displayLabel: 'Muse Large 2', releaseDate: '2026-06-01', description: null, variants: ['none', 'low', 'medium', 'high', 'ultra'], isDefault: true },
      { modelId: 'muse-small-2', displayLabel: 'Muse Small 2', releaseDate: '2026-06-01', description: 'Quick answers', isDefault: false },
    ] }),
    'turn/start'(p) {
      turnId = p.commandId
      how.effort = p.reasoningEffort
      if (!p.workspaceRoots?.length) throw new Error('no folder')
      setTimeout(() => turn(p.input.map((x) => x.text).join('\n')), 5)
      return { commandId: p.commandId, status: 'accepted', turnId, startedNewTurn: true, disposition: 'started' }
    },
    'turn/interrupt': () => { cancelled = true; log({ cancelled: true }); return { status: 'accepted' } },
    'approval/decide'(p) { if (process.env.FAKE_DECIDE_FAIL) throw new Error('the decision was not taken'); const k = `${p.approvalId}:${p.requirementId.sourceIndex}`; const w = waiting.get(k); if (!w) throw new Error('already settled'); waiting.delete(k); w(p); return { status: 'accepted' } },
    'userInput/cancel'(p) { waiting.get(p.userInputId)?.('cancelled'); waiting.delete(p.userInputId); return { status: 'accepted' } },
  }
  const lines = createInterface({ input: process.stdin })
  lines.on('line', (raw) => {
    const m = JSON.parse(raw)
    if (!m.method) { if (m.error) log({ code: m.error.code }); return }
    if (m.id === undefined) return
    try {
      // A command is named once, with an id that begins with the time.
      if (m.params?.commandId !== undefined) {
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(m.params.commandId) || commands.has(m.params.commandId)) throw new Error('bad commandId')
        commands.add(m.params.commandId)
      }
      if (!on[m.method]) throw Object.assign(new Error(`method not found: ${m.method}`), { code: -32601 })
      const result = on[m.method](m.params)
      if (result instanceof Promise) return void result.then((r) => send({ id: m.id, result: r }), (e) => send({ id: m.id, error: { code: e.code ?? -32603, message: e.message } }))
      send({ id: m.id, result })
    } catch (e) { send({ id: m.id, error: { code: e.code ?? -32603, message: e.message } }) }
  })
  lines.on('close', () => { log({ closed: true }); process.exit(0) })
  await new Promise(() => {})
}
