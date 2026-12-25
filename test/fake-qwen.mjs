// Qwen Code 0.31.0 as it speaks to a program that drives it: the lines, the names and what it asks are
// those of its source (packages/cli/src/nonInteractive, packages/core/src/tools). What it does is in
// the message, after "Tools:". It asks for more than it may in every mode, so the room has to say no.
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const home = process.env.QWEN_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME, '.qwen')
const login = join(home, 'subscription_credentials.json')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export const version = '0.31.0'

// Signing in with a plan is a page of its own server.
async function serve(args) {
  const token = process.env.QWEN_SERVER_TOKEN
  if (!token || !args.includes('--require-auth')) { console.error('refused to start without a token'); process.exit(1) }
  const flow = { id: 'flow-1', status: 'starting' }
  const server = createServer((q, s) => {
    const say = (code, o) => { s.writeHead(code, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)) }
    if (q.headers.authorization !== `Bearer ${token}`) return say(401, { error: 'unauthorized' })
    if (q.method === 'POST' && q.url === '/auth/subscription/flows?paywallScene=cli') {
      setTimeout(() => Object.assign(flow, { status: 'awaiting_browser', authorizationUrl: 'https://signin.test/qwen?state=1' }), 300)
      setTimeout(() => {
        if (process.env.FAKE_SIGNIN === 'quit') return Object.assign(flow, { status: 'error', errorCode: 'access_denied' })
        mkdirSync(home, { recursive: true })
        writeFileSync(login, JSON.stringify({ tokens: { access_token: 'new' } }))
        flow.status = 'ready'
      }, 2600)
      return say(201, flow)
    }
    if (q.method === 'GET' && q.url === '/auth/subscription/flows/flow-1') return say(200, flow)
    say(404, { error: 'not found' })
  })
  server.listen(0, '127.0.0.1', () => console.log(`qwen serve listening on http://127.0.0.1:${server.address().port} (mode=http-bridge, auth=required)`))
  await new Promise(() => {})
}

export async function qwen(args) {
  if (args[0] === 'serve') await serve(args)
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
  if (value('--input-format') !== 'stream-json' || value('--output-format') !== 'stream-json') { console.error('unknown way to start'); process.exit(2) }
  const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
  const log = (o) => { if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ name: 'qwen', ...o })}\n`) }
  const kept = () => { try { return JSON.parse(readFileSync(process.env.FAKE_SESSIONS, 'utf8')) } catch { return {} } }
  const cwd = process.cwd()
  const mode = value('--approval-mode'), model = value('-m') ?? 'qwen3.8-max'
  const mcpServers = value('--mcp-config') ? JSON.parse(readFileSync(value('--mcp-config'), 'utf8')).mcpServers : {}
  const session = value('--resume') ?? `qwen-${Date.now().toString(36)}`
  const waiting = new Map()
  let ids = 0, cancelled = false, greeted = null

  const ask = (tool_name, tool_use_id, input) => new Promise((yes) => {
    // A program that did not say hello is never asked: what needs a yes is refused.
    if (!greeted) return yes({ behavior: 'deny', message: 'needs approval' })
    const request_id = `q${++ids}`
    waiting.set(request_id, (r) => { log({ asked: tool_name, input, picked: r.behavior, told: r.message }); yes(r) })
    send({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name, tool_use_id, input, permission_suggestions: [], blocked_path: null } })
  })
  const usage = { input_tokens: 900, output_tokens: 40, cache_read_input_tokens: 600, total_tokens: 940 }
  const assistant = (content) => send({ type: 'assistant', uuid: `m${++ids}`, session_id: session, parent_tool_use_id: null, message: { id: 'msg', type: 'message', role: 'assistant', model, content, stop_reason: null, usage } })
  const event = (event) => send({ type: 'stream_event', uuid: `e${++ids}`, session_id: session, parent_tool_use_id: null, event })
  function text(t) {
    event({ type: 'message_start', message: { id: 'msg', role: 'assistant', model } })
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    for (const part of t.match(/[\s\S]{1,7}/g)) event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } })
    event({ type: 'content_block_stop', index: 0 })
    event({ type: 'message_stop' })
    assistant([{ type: 'text', text: t }])
  }
  const mcp = async (method, params) => {
    const res = await fetch(mcpServers.wolfpack.httpUrl, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const raw = await res.text()
    return JSON.parse(raw.startsWith('{') ? raw : raw.split('\n').filter((l) => l.startsWith('data:')).at(-1).slice(5))
  }

  async function act(s, n) {
    const id = `call_${n}`
    // unasked: what the tool lets pass by itself in this mode.
    const use = async (name, input, go, unasked = false) => {
      assistant([{ type: 'tool_use', id, name, input }])
      const real = name === 'tool_call' ? input.name : name, given = name === 'tool_call' ? input.arguments : input
      const r = unasked ? { behavior: 'allow' } : await ask(real, id, given)
      let out, bad = false
      if (r.behavior !== 'allow') { out = r.message ?? 'Denied'; bad = true } else {
        const got = await go()
        out = got.out ?? got
        bad = !!got.bad
      }
      send({ type: 'user', uuid: `u${++ids}`, session_id: session, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: out, is_error: bad }] } })
    }
    if (s.say) return text(s.say)
    if (s.think) { event({ type: 'message_start', message: { id: 'msg', role: 'assistant', model } }); event({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }); return event({ type: 'content_block_stop', index: 0 }) }
    if (s.steps) return use('todo_write', { todos: s.steps.map(([content, status], i) => ({ id: String(i), content, status })) }, () => 'Todos have been modified', true)
    if (s.die) process.exit(s.die)
    if (s.wait) { for (let i = 0; i < s.wait && !cancelled; i++) await wait(50); return }
    if (s.fail) throw new Error(s.fail)
    if (s.run) {
      return use('run_shell_command', { command: s.run, is_background: false, ...(s.cwd ? { directory: s.cwd } : {}) }, () => {
        const r = spawnSync(s.run, { cwd: s.cwd ?? cwd, shell: true, encoding: 'utf8' })
        log({ ran: s.run, exitCode: r.status })
        return { out: [`Directory: ${s.cwd ?? '(root)'}`, `Output (stdout and stderr combined): ${`${r.stdout}${r.stderr}` || '(empty)'}`, 'Execution Error: (none)', `Exit Code: ${r.status}`, 'Signal: (none)', 'Process Group PGID: 1'].join('\n'), bad: r.status !== 0 }
      })
    }
    if (s.write) {
      const file_path = resolve(cwd, s.write)
      return use(s.lazy ? 'tool_call' : 'write_file', s.lazy ? { name: 'write_file', arguments: { file_path, content: s.text } } : { file_path, content: s.text }, () => {
        mkdirSync(dirname(file_path), { recursive: true })
        writeFileSync(file_path, s.text ?? '')
        return `Successfully created and wrote to new file: ${file_path}.`
      })
    }
    if (s.read) { const file_path = resolve(cwd, s.read); return use('read_file', { file_path }, () => (existsSync(file_path) ? readFileSync(file_path, 'utf8') : { out: 'File not found', bad: true }), file_path.startsWith(cwd)) }
    if (s.tool) {
      return use(s.tool, s.args ?? {}, async () => {
        const out = s.tool.startsWith('mcp__wolfpack__') ? (await mcp('tools/call', { name: s.tool.slice(15), arguments: s.args ?? {} })).result.content[0].text : 'done'
        log({ tool: s.tool, out })
        return out
      }, s.tool.startsWith('mcp__wolfpack__') && mcpServers.wolfpack?.trust)
    }
    if (s.plan) return use('exit_plan_mode', { plan: s.plan }, () => 'User approved the plan')
    if (s.question) return use('ask_user_question', { questions: [{ question: s.question, header: 'Colour', options: [{ label: 'Blue', description: '' }] }] }, () => 'Blue')
    if (s.agent) return use('agent', { description: 'Look around', prompt: s.agent, subagent_type: 'general-purpose' }, () => 'It looked')
  }

  async function turn(said) {
    log({ prompt: said, mode, model, effort: greeted?.effort, args })
    send({ type: 'system', subtype: 'init', uuid: 'i1', session_id: session, cwd, tools: [], mcp_servers: [], model, permission_mode: process.env.FAKE_MODES ?? mode, qwen_code_version: version })
    const last = said.lastIndexOf('\nTools: ')
    const steps = last < 0 ? [{ say: /asks you:/.test(said) ? 'It holds up.' : 'Done.' }] : JSON.parse(said.slice(last + 8).split('\n')[0])
    const end = (more) => send({ type: 'result', uuid: 'r1', session_id: session, duration_ms: 10, duration_api_ms: 5, num_turns: 1, usage, permission_denials: [{ tool_name: 'write_file', tool_use_id: 'x', tool_input: {} }], ...more })
    try {
      for (const [n, s] of steps.entries()) { if (cancelled) break; await act(s, n) }
      if (cancelled) end({ subtype: 'error_during_execution', is_error: true, error: { message: 'Operation cancelled.' } })
      else end({ subtype: 'success', is_error: false, result: steps.filter((s) => s.say).at(-1)?.say ?? '' })
    } catch (e) { end({ subtype: 'error_during_execution', is_error: true, error: { message: `[API Error: ${e.message}]` } }) }
  }

  if (value('--resume') && !kept()[session]) { console.error(`No saved session found with ID ${session}. Run \`qwen --resume\` without an ID to choose from existing sessions.`); process.exit(1) }
  if (value('--resume')) log({ resumed: session })
  const lines = createInterface({ input: process.stdin })
  lines.on('line', (raw) => {
    const m = JSON.parse(raw)
    if (m.type === 'control_response') { const w = waiting.get(m.response.request_id); waiting.delete(m.response.request_id); return w?.(m.response.response) }
    if (m.type === 'control_request') {
      const yes = (response) => send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } })
      const { subtype } = m.request
      if (subtype === 'set_permission_mode') return process.env.FAKE_STUCK === 'no' ? send({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'this folder is not trusted' } }) : yes({ status: 'updated', mode: process.env.FAKE_STUCK ?? m.request.mode })
      // FAKE_SLOW: milliseconds it takes to be ready, as on a slow start.
      if (subtype === 'initialize') { greeted = m.request; log({ hello: m.request, args }); return void setTimeout(() => yes({ subtype: 'initialize', capabilities: { can_handle_can_use_tool: true } }), Number(process.env.FAKE_SLOW ?? 0)) }
      if (subtype === 'get_available_models') return yes({ subtype, models: [{ id: 'qwen3.8-max', label: 'Qwen3.8 Max' }, { id: 'qwen3.8-flash', label: 'qwen3.8-flash' }] })
      if (subtype === 'interrupt') { cancelled = true; log({ cancelled: true }); return yes({ subtype }) }
      return send({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: `unsupported ${subtype}` } })
    }
    if (m.type === 'user') {
      if (!value('--resume')) { log({ made: session, cwd, servers: Object.entries(mcpServers).map(([name, s]) => ({ name, url: s.httpUrl })) }) }
      if (process.env.FAKE_SESSIONS) writeFileSync(process.env.FAKE_SESSIONS, JSON.stringify({ ...kept(), [session]: { mode } }))
      void turn(m.message.content)
    }
  })
  lines.on('close', () => { log({ closed: true }); process.exit(0) })
  await new Promise(() => {})
}
