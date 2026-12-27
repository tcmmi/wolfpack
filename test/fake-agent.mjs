#!/usr/bin/env node
// Stands in for the claude, grok and codex binaries in the engine test. It prints the same
// stream formats the real CLIs do and records each call so the test can check the arguments.
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const name = basename(process.argv[1]).replace(/\.(cmd|mjs)$/, '')
const args = process.argv.slice(2)
if (/^(?:kimi|devin)$/.test(name)) {
  const { newer, versions } = await import('./fake-acp.mjs')
  if (args[0] === '--version') { console.log(process.env.FAKE_NEWER ?? versions[name]); process.exit(0) }
  await newer(name, args)
}
if (name === 'qwen' || name === 'muse') {
  const it = await import(`./fake-${name}.mjs`)
  if (args[0] === '--version') { console.log(process.env.FAKE_NEWER ?? it.version); process.exit(0) }
  await it[name](args)
}
if (args[0] === '--version') {
  console.log(`${name} ${name === 'agy' ? process.env.FAKE_VERSION ?? '1.6.2' : '1.0.0'}`)
  process.exit(0)
}
// Who is signed in, as the tool itself says it. FAKE_OUT names the tools nobody is signed in to.
const nobody = (process.env.FAKE_OUT ?? '').split(',').includes(name)
if (name === 'claude' && args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: !nobody, authMethod: nobody ? 'none' : 'api_key', apiProvider: 'firstParty' }))
  process.exit(nobody ? 1 : 0)
}
if (name === 'codex' && args[0] === 'login' && args[1] === 'status') {
  console.error(nobody ? 'Not logged in' : 'Logged in using an API key')
  process.exit(nobody ? 1 : 0)
}
// The tool's own sign in: it opens the browser itself, says so, and writes the login once the
// person is through. FAKE_SIGNIN=quit ends without one, as closing the page does. FAKE_SIGNIN=silent
// says nothing at all, as Devin does, writes the login once the file FAKE_SIGNIN_GO is there, and
// runs on after it, as a tool still waiting on its page can.
if ((args[0] === 'auth' && args[1] === 'login') || (name === 'codex' && args[0] === 'login')) {
  const silent = process.env.FAKE_SIGNIN === 'silent'
  if (silent) while (!existsSync(process.env.FAKE_SIGNIN_GO)) await new Promise((r) => setTimeout(r, 100))
  else {
    console.log("Opening browser to sign in\nIf the browser didn't open, visit: https://signin.test/authorize?state=1")
    await new Promise((r) => setTimeout(r, 2200))
  }
  if (process.env.FAKE_SIGNIN === 'quit') { console.error('Sign in was not finished'); process.exit(1) }
  // Its usual folder where none is named, as in a terminal.
  const home = process.env.USERPROFILE ?? process.env.HOME
  const dir = name === 'claude' ? process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude') : process.env.CODEX_HOME ?? join(home, '.codex')
  mkdirSync(dir, { recursive: true })
  if (name === 'claude') writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'new', subscriptionType: 'pro' } }))
  else writeFileSync(join(dir, 'auth.json'), JSON.stringify({ tokens: { access_token: 'new' } }))
  if (silent) await new Promise((r) => setTimeout(r, 60e3))
  process.exit(0)
}
// The models it says it has: what a test wrote down in FAKE_MODELS, by tool, or a few of its own.
const modelsOf = (own) => { try { return JSON.parse(readFileSync(process.env.FAKE_MODELS, 'utf8'))[name] ?? own } catch { return own } }
// Claude Code started by a program that drives it. The first line it gets asks what it has, and it
// waits for more once it has said so.
if (name === 'claude' && args[args.indexOf('--input-format') + 1] === 'stream-json') {
  let said = ''
  for await (const part of process.stdin) { said += part; if (said.includes('\n')) break }
  const ask = JSON.parse(said.split('\n')[0])
  const models = modelsOf([
    { value: 'default', resolvedModel: 'claude-opus-5-6', displayName: 'Default (recommended)', description: 'Opus 5.6 · Most capable for complex work' },
    { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus', description: 'Opus 5.6 · Most capable for complex work' },
    { value: 'haiku', resolvedModel: 'claude-haiku-5-5-20261014', displayName: 'Haiku', description: 'Haiku 5.5 · Fastest for quick answers' },
  ])
  console.log(JSON.stringify({ type: 'system', subtype: 'status', status: null }))
  if (ask.request?.subtype === 'initialize') console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: ask.request_id, response: { commands: [], agents: [], output_style: 'default', available_output_styles: [], models, account: {} } } }))
  setTimeout(() => process.exit(0), 60_000)
  await new Promise(() => {})
}
// Grok marks the model it starts with.
if (name === 'grok' && args[0] === 'models') {
  // Somebody signed in to something else while Grok renewed its login.
  if (process.env.FAKE_GROK_LOGIN) writeFileSync(process.env.GROK_HOME + '/auth.json', process.env.FAKE_GROK_LOGIN)
  console.log(modelsOf('Default model: grok-5\n\nAvailable models:\n  * grok-5 (default)\n  - grok-5-fast'))
  process.exit(0)
}
// What is left of the plan, as Grok Build 2 says it. FAKE_GROK is a file with the answer.
if (name === 'grok' && args[0] === 'usage') {
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, args }) + '\n')
  const kept = (() => { try { return readFileSync(process.env.FAKE_GROK, 'utf8') } catch { return '' } })()
  if (!kept) { console.error("Error: `grok usage` can't show your plan's usage here yet. Run /usage inside grok instead."); process.exit(1) }
  console.log(kept)
  process.exit(0)
}
// Grok over the Agent Client Protocol, started only to be asked: every model with its levels, in the
// shape 2.0.25 answered on 27 Dec 2026.
if (name === 'grok' && args[0] === 'agent' && args[1] === 'stdio') {
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, args }) + '\n')
  const model = (modelId, title, list) => ({ modelId, name: title, description: '', _meta: { totalContextTokens: 256000, ...(list ? { supportsReasoningEffort: true, reasoningEfforts: list.map((v) => ({ id: v, value: v, label: v, description: null, default: v === 'high' })), reasoningEffort: 'high' } : {}) } })
  if (process.env.FAKE_GROK_MUTE) await new Promise((ok) => setTimeout(ok, 3000))
  const answers = {
    initialize: { protocolVersion: 1, agentCapabilities: {} },
    'session/new': { sessionId: 's1', modes: {}, configOptions: [], models: { currentModelId: 'grok-5', availableModels: [model('grok-5', 'Grok 5', ['low', 'medium', 'high', 'xhigh']), model('grok-5-fast', 'Grok 5 Fast'), model('gpt-6-sol', 'GPT-6 Sol', ['none', 'low', 'high', 'max'])] } },
  }
  let rest = ''
  for await (const part of process.stdin) {
    const lines = (rest + part).split('\n')
    rest = lines.pop()
    for (const l of lines.filter(Boolean)) { const m = JSON.parse(l); if (m.id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...(answers[m.method] ? { result: answers[m.method] } : { error: { code: -32601, message: 'Unknown method' } }) })) }
  }
  process.exit(0)
}
// Antigravity as 1.6.2 does it. Settings for one run stand in front of a subcommand. FAKE_AGY is a
// file with what it would keep for itself: who is signed in (email) and what the plan has left (usage).
const agy = name !== 'agy' ? null : {
  settings: ((v) => (v ? JSON.parse(v.startsWith('{') ? v : readFileSync(v, 'utf8')) : {}))(args.includes('--settings') ? args[args.indexOf('--settings') + 1] : ''),
  kept: (() => { try { return JSON.parse(readFileSync(process.env.FAKE_AGY, 'utf8')) } catch { return {} } })(),
}
if (agy) {
  const fail = (code, words) => { console.error(`Error: ${words}`); process.exit(code) }
  const [what, how] = args[0] === '--settings' ? args.slice(2) : args
  const key = agy.settings.modelProvider === 'gemini'
  if (what === 'login' && how === '--status') {
    if (!agy.kept.email) fail(1, "not signed in; run 'agy login' to sign in")
    console.log(`Signed in as ${agy.kept.email}.`)
    process.exit(0)
  }
  if (what === 'login') {
    console.log("Opening your browser to sign in with Google...\nIf the browser doesn't open automatically, visit:\n\n  https://signin.test/authorize?state=1\n\nWaiting for sign-in to complete...")
    await new Promise((r) => setTimeout(r, 2200))
    if (process.env.FAKE_SIGNIN === 'quit') fail(1, 'sign-in was not completed')
    writeFileSync(process.env.FAKE_AGY, JSON.stringify({ ...agy.kept, email: 'mara@northpier.studio' }))
    console.log('Signed in as mara@northpier.studio.')
    process.exit(0)
  }
  if (what === 'usage') {
    if (key) fail(2, 'usage is only available with a Google account')
    if (!agy.kept.email) fail(1, "not signed in; run 'agy login' to sign in")
    console.log(JSON.stringify(agy.kept.usage ?? { groups: [] }))
    process.exit(0)
  }
  if (key ? !process.env.GEMINI_API_KEY : !agy.kept.email) fail(1, "authentication required. Run 'agy login' to log in, then retry.")
  // An id, a tab and a name for each. A key gets Google's own models only.
  if (what === 'models') {
    console.log(modelsOf('Fetching available models...\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\ngemini-3.8-flash-low\tGemini 3.8 Flash (Low)' + (key ? '' : '\nclaude-opus-4-6-thinking\tClaude Opus 4.6 (Thinking)\ngpt-oss-120b-medium\tGPT-OSS 120B (Medium)')))
    process.exit(0)
  }
}
// What it is given on standard input, read once.
let given
const stdin = () => { try { return (given ??= readFileSync(0, 'utf8')) } catch { return (given = '') } }
// Sent out by the room to look for skills, or to compare what was found.
if (/^(?:claude|codex|opencode|gemini|agy)$/.test(name) && args.some((a) => /^(?:stream-json|json|--json)$/.test(a))) {
  const asked = name === 'agy' ? JSON.parse(stdin().split('\n')[0] || '{}').message?.content ?? '' : stdin()
  if (/^(?:Find the best skills for|What the person needs):$/m.test(asked)) await (await import('./fake-scout.mjs')).scout(name, args, asked)
}
// OpenCode, as its own run command prints: events with --format json, else only the words.
if (name === 'opencode') {
  if (args[0] === 'models') {
    for (const m of modelsOf([{ id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle', cost: { input: 0, output: 0 }, status: 'active', release_date: '2025-10-17', variants: { high: {}, low: {} } }]))
      console.log(`${m.providerID}/${m.id}${args.includes('--verbose') ? '\n' + JSON.stringify(m, null, 2) : ''}`)
    process.exit(0)
  }
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, args, input: stdin() }) + '\n')
  const words = ['I will run the tests first.', 'It holds up: 217 tests pass.']
  if (args[args.indexOf('--format') + 1] !== 'json') { console.log(words.join('\n')); process.exit(0) }
  const out = (type, part) => process.stdout.write(JSON.stringify({ type, timestamp: Date.now(), sessionID: 'ses_1', part: { id: 'prt_1', sessionID: 'ses_1', messageID: 'msg_1', type: type.replace('_', '-'), ...part } }) + '\n')
  const time = { start: 1, end: 2 }
  out('step_start', {})
  // FAKE_SCRIPT=mute ends without a word, half breaks off after the first ones.
  if (process.env.FAKE_SCRIPT === 'mute') process.exit(0)
  // FAKE_SCRIPT=opencode-spent is 1.19.6 with its free usage gone (seen 24 Dec): one line in its log,
  // on stderr where --print-logs puts it, and then nothing, neither words nor an end.
  if (process.env.FAKE_SCRIPT === 'opencode-spent') {
    if (args.includes('--print-logs')) process.stderr.write('timestamp=2026-12-24T16:51:46.551Z level=ERROR run=e4a19c88 message="stream error" providerID=opencode modelID=big-pickle session.id=ses_1 small=false agent=build mode=primary error.error="AI_APICallError: Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going: https://opencode.ai/go?utm_source=gateway&utm_campaign=free-limit"\n')
    await new Promise(() => setInterval(() => {}, 1000))
  }
  // Sent to research a message first: it reads a file and says where the request lands.
  // FAKE_SCRIPT=research-hangs reads it and then says nothing more; research-slow takes its time.
  if (stdin().includes('Prompt research:')) {
    out('tool_use', { type: 'tool', callID: 'c0', tool: 'read', state: { status: 'completed', input: { filePath: join(process.cwd(), 'src', 'auth.ts') }, output: 'export function redirectAfterLogin() {}', title: 'src/auth.ts', metadata: {}, time: { start: 1000, end: 1100 } } })
    if (process.env.FAKE_SCRIPT === 'research-hangs') await new Promise(() => setInterval(() => {}, 1000))
    if (process.env.FAKE_SCRIPT === 'research-slow') await new Promise((r) => setTimeout(r, 4000))
    out('text', { text: 'Goal: fix the login redirect.\nWhere it lands: src/auth.ts, function redirectAfterLogin.', time })
    out('step_finish', { reason: 'stop', cost: 0, tokens: { input: 300, output: 60, reasoning: 0, cache: { read: 0, write: 0 } } })
    process.exit(0)
  }
  out('text', { text: words[0], time })
  if (process.env.FAKE_SCRIPT === 'half') {
    process.stdout.write(JSON.stringify({ type: 'error', timestamp: Date.now(), sessionID: 'ses_1', error: { name: 'APIError', data: { message: 'The provider closed the connection' } } }) + '\n')
    process.exit(1)
  }
  out('tool_use', { type: 'tool', callID: 'c1', tool: 'bash', state: { status: 'completed', input: { command: 'npm test', description: 'Run the tests' }, output: 'pass 217', title: 'Run the tests', metadata: { output: 'pass 217', exit: 0 }, time: { start: 1000, end: 2200 } } })
  out('step_finish', { reason: 'tool-calls', cost: 0, tokens: { input: 900, output: 40, reasoning: 10, cache: { read: 200, write: 0 } } })
  out('step_start', {})
  out('text', { text: words[1], time })
  out('step_finish', { reason: 'stop', cost: 0, tokens: { input: 50, output: 20, reasoning: 0, cache: { read: 1100, write: 0 } } })
  process.exit(0)
}
// Asked for plain text, the way one agent starts another from a shell: a short written answer.
if (args[args.indexOf('--output-format') + 1] === 'text') {
  console.log('The plan holds up. One risk: step 3 assumes the API key is already set.')
  process.exit(0)
}
const file = args[args.indexOf('--prompt-file') + 1]
// The room answers a tool call as JSON, or as a stream of events when it takes a while.
const answerOf = async (res) => {
  if (!/event-stream/.test(res.headers.get('content-type') ?? '')) return res.json()
  return (await res.text()).split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6))).find((m) => m.id !== undefined)
}
const input = args.includes('--prompt-file') ? readFileSync(file, 'utf8') : stdin()
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, args, input }) + '\n')
const pause = Number(process.env.FAKE_DELAY ?? 0)
const sleep = (ms) => ms && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const say = (o) => { process.stdout.write(JSON.stringify(o) + '\n'); sleep(pause) }

// A run of Antigravity. "Tools: [{name, args}]" takes those steps, each one past the hook in the
// folder it was lent, and says at the end what went wrong. Where the hook leaves a step to it, its own
// rules hold: what they would ask a person about ends the turn. {name: 'invoke_subagent', log} sends
// one off whose log has those lines.
if (agy) {
  const asked = JSON.parse(input.split('\n')[0]).message.content
  const lent = args[args.indexOf('--add-dir') + 1]
  const from = (file) => { try { return JSON.parse(readFileSync(join(lent, '.agents', file), 'utf8')).wolfpack?.PreToolUse[0].hooks[0].command ?? JSON.parse(readFileSync(join(lent, '.agents', file), 'utf8')).mcpServers.wolfpack.serverUrl } catch { return '' } }
  const hook = from('hooks.json'), room = from('mcp_config.json')
  const mode = args.includes('--dangerously-skip-permissions') ? 'full' : args.includes('--mode') ? args[args.indexOf('--mode') + 1] : 'ask'
  const conversation_id = args.includes('--conversation') ? args[args.indexOf('--conversation') + 1] : 'agy-session'
  const usage = { input_tokens: 120, output_tokens: 18, thinking_tokens: 6, cache_read_tokens: 900, total_tokens: 138 }
  let at = 0, spent = 0
  const step = (step_update) => say({ event: 'step_update', step_update: { conversation_id, step_index: at, ...step_update } })
  const thought = (text) => { at++; spent++; step({ state: 'DONE', step_type: 'agent_response', ...(text ? { text_delta: text + '\n' } : {}), duration_seconds: 0.4, usage }) }
  const end = (response, more) => {
    const total = Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v * spent]))
    say({ event: 'result', result: { conversation_id, status: 'SUCCESS', response, duration_seconds: 1.2, num_turns: 1, usage: total, ...more } })
    process.exit(0)
  }
  const call = async (tool, given) => {
    const r = await answerOf(await fetch(room, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: at, method: 'tools/call', params: { name: tool, arguments: given } }) }))
    const text = r.result?.content.map((c) => c.text ?? '').join('') ?? r.error.message
    if (r.error || r.result.isError) throw new Error(text)
    return text
  }
  const does = {
    run_command: (a) => { const r = spawnSync(a.CommandLine, { shell: true, windowsHide: true, encoding: 'utf8', env: { ...process.env, FAKE_LOG: '' } }); return `Command exited with code ${r.status ?? 1}.\n\nCommand output:\n${r.stdout}${r.stderr}` },
    write_file: (a) => { if (existsSync(a.Path) && !a.Overwrite) throw new Error(`${a.Path} already exists. To overwrite it, retry with Overwrite=true.`); writeFileSync(a.Path, a.Content); return 'OK' },
    edit_file: (a) => { const was = readFileSync(a.Path, 'utf8'); if (!was.includes(a.Target)) throw new Error('target content not found in the file'); writeFileSync(a.Path, was.replace(a.Target, a.Replacement)); return 'OK' },
    read_file: (a) => { const t = readFileSync(a.Path, 'utf8'); return `${t.split('\n').length} lines, ${t.length} bytes` },
    call_mcp_tool: (a) => call(a.ToolName, a.Arguments),
  }
  say({ event: 'init', conversation_id, init: { cwd: process.cwd(), tools: ['run_command', 'write_file', 'call_mcp_tool'], permission_mode: 'request-review' } })
  step({ state: 'DONE', step_type: 'user_input' })
  const wrong = []
  for (const { name: tool, args: a = {}, log } of JSON.parse(asked.match(/^Tools: (\[.*\])$/m)?.[1] ?? '[]')) {
    thought()
    at++
    const said = hook ? JSON.parse(spawnSync(hook, { shell: true, windowsHide: true, encoding: 'utf8', input: JSON.stringify({ hookEventName: 'PreToolUse', cwd: process.cwd(), conversationId: conversation_id, stepIdx: at, toolCall: { id: `call-${at}`, name: tool, args: a } }) }).stdout.trim() || '{}') : {}
    if (tool === 'invoke_subagent') {
      const sent = { type_name: a.TypeName ?? 'self', role: a.Role, initial_prompt: a.Prompt }
      step({ state: 'ACTIVE', step_type: 'subagent', tool_name: tool, subagent_info: { subagents: [sent] } })
      const id = `agy-sub-${at}`
      const file = join(dirname(process.env.FAKE_AGY), 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, '')
      step({ state: 'DONE', step_type: 'subagent', tool_name: tool, duration_seconds: 0.1, subagent_info: { subagents: [{ ...sent, conversation_id: id, log_uri: pathToFileURL(file).href }] } })
      for (const [n, l] of (log ?? []).entries()) { appendFileSync(file, JSON.stringify({ step_index: n, status: 'DONE', created_at: new Date().toISOString(), ...l }) + '\n'); sleep(Number(process.env.FAKE_WORK ?? 0)) }
      continue
    }
    // Only a part of what a step was given is in what it prints.
    const tool_info = { name: tool, parameters: tool === 'run_command' ? { CommandLine: a.CommandLine } : a.Path ? { Path: a.Path } : a }
    const told = { step_type: 'tool', tool_name: tool }
    step({ state: 'ACTIVE', ...told, tool_info })
    const failed = (message) => { wrong.push(message); step({ state: 'ERROR', ...told, duration_seconds: 0.1, tool_info: { ...tool_info, error: { type: 'TOOL_ERROR', message } } }) }
    if (said.decision === 'deny') { failed(`tool call denied by pre-tool hook: ${said.reason}`); continue }
    const free = mode === 'full' || /^(read_file|update_steps|search_web)$/.test(tool) || (mode === 'accept-edits' && /^(write|edit)_file$/.test(tool))
    if (said.decision !== 'auto_approve' && !free) {
      failed(`permission check failed for ${tool}: user denied permission for ${tool}(${a.Path ?? a.CommandLine ?? a.ToolName ?? ''})`)
      end('', { denied_actions: [{ action: tool, display_name: tool === 'run_command' ? 'Terminal' : 'Edit' }] })
    }
    try {
      const output = await (tool.startsWith('mcp_wolfpack_') ? call(tool.slice(13), a) : (does[tool] ?? (() => 'OK'))(a))
      step({ state: 'DONE', ...told, duration_seconds: 0.1, tool_info: { ...tool_info, output } })
    } catch (e) { failed(e.message) }
  }
  const text = wrong.length ? `It said: ${wrong.join(' / ')}` : at ? 'Done with the tools.' : 'Three sources agree: weekly caps are the main complaint.'
  thought(text)
  end(text + '\n')
}

// FAKE_SCRIPT=showcase plays one clean room for the README: Claude plans and asks two crewmates
// at once, Grok searches X, Codex builds a page and proves it with a passing test.
if (process.env.FAKE_SCRIPT === 'showcase') {
  const { showcase } = await import('./showcase.mjs')
  await showcase(name, input, args, say, sleep, pause)
  process.exit(0)
}

// FAKE_SCRIPT=progress: a long Claude turn as Claude Code streams it, thinking, writing a file
// through its tool input, then more thinking and a command, with progress shots taken between.
if (process.env.FAKE_SCRIPT === 'progress' && name === 'claude') {
  const se = (event) => say({ type: 'stream_event', event })
  const think = (n) => { se({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }); for (let t = 100; t <= n; t += 100) { say({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: t, estimated_tokens_delta: 100 }); sleep(120) } }
  say({ type: 'system', subtype: 'init', session_id: 'progress', model: 'claude-opus-5-5' })
  const write = (text) => { se({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); for (const w of text.split(/(?<= )/)) { se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } }); sleep(25) } }
  say({ type: 'system', subtype: 'status', status: 'requesting' })
  think(1200)
  write("I'll build the pricing page and prove it works.\n\n- [ ] Plan the tiers and the layout\n- [ ] Write the pricing page\n- [ ] Build it and run the tests\n- [ ] Check it at phone width\n")
  think(4200)
  write('- [x] Plan the tiers and the layout\n')
  think(600)
  se({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'w1', name: 'Write', input: {} } })
  const json = JSON.stringify({ file_path: process.cwd() + '/src/pages/pricing.tsx', content: 'export function Pricing() {\n  return <main />\n}\n'.repeat(200) })
  for (let i = 0; i < json.length; i += 160) { se({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: json.slice(i, i + 160) } }); sleep(40) }
  se({ type: 'content_block_stop', index: 1 })
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: JSON.parse(json) }] } })
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'File created' }] } })
  write('- [x] Write the pricing page\n')
  say({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 2000, error_status: 529 })
  sleep(2500)
  say({ type: 'system', subtype: 'status', status: 'requesting' })
  think(1200)
  se({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'b1', name: 'Bash', input: {} } })
  se({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"command": "npm run build && npx playwright test pricing"}' } })
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm run build && npx playwright test pricing' } }] } })
  sleep(3000)
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'built\n4 passed\nexit code 0' }] } })
  write('- [x] Build it and run the tests\n')
  think(2000)
  write('- [x] Check it at phone width\n\nThe pricing page is in src/pages/pricing.tsx and its four tests pass.')
  const reply = 'The pricing page is in src/pages/pricing.tsx and its four tests pass.'
  say({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'progress', total_cost_usd: 0.2, usage: { input_tokens: 6, output_tokens: 3900 } })
  process.exit(0)
}

// FAKE_SCRIPT=prose: one long written answer as it streams, with every kind of block forming on the
// way: paragraphs, a heading, a list, a code fence, a command and a file edit between them.
if (process.env.FAKE_SCRIPT === 'prose' && name === 'claude') {
  const se = (event) => say({ type: 'stream_event', event })
  const write = (text) => { se({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); for (const w of text.split(/(?<= )/)) { se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } }); sleep(22) } }
  const tool = (id, name, input, result) => {
    say({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
    sleep(700)
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: result }] } })
  }
  const parts = [
    'The date parser reads the month before the day, which is why every date after the twelfth fails. Here is what I found and what I changed.\n\n## What goes wrong\n\n',
    '- `parseDate` splits on the slash and trusts the order\n- the locale is never passed down from the form\n- the test file only covers January, so nothing caught it\n\n',
    'The fix is small. The parser takes the locale and picks the order from it:\n\n```ts\nexport function parseDate(text: string, locale = \'en-GB\') {\n  const [a, b, year] = text.split(\'/\').map(Number)\n  const dayFirst = locale !== \'en-US\'\n  return new Date(year, (dayFirst ? b : a) - 1, dayFirst ? a : b)\n}\n```\n\n',
    'I also added the missing cases to the test file and ran the suite.\n\n1. Dates after the twelfth in both orders\n2. The last day of February in a leap year\n3. An empty string, which now returns null\n\n',
    'All of it passes. The form now sends its locale, so the parser no longer has to guess.',
  ]
  say({ type: 'system', subtype: 'init', session_id: 'prose', model: 'claude-sonnet-5-5' })
  write(parts[0]); write(parts[1])
  tool('r1', 'Read', { file_path: process.cwd() + '/src/date.ts' }, 'export function parseDate')
  write(parts[2])
  tool('e1', 'Edit', { file_path: process.cwd() + '/src/date.ts', old_string: 'a', new_string: 'b' }, 'File updated')
  write(parts[3])
  tool('b1', 'Bash', { command: 'npm test -- date' }, '9 passed\nexit code 0')
  write(parts[4])
  const reply = parts.join('')
  say({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'prose', total_cost_usd: 0.04, usage: { input_tokens: 6, output_tokens: 420, cache_read_input_tokens: 14200, cache_creation_input_tokens: 300 } })
  process.exit(0)
}

// FAKE_SCRIPT=theme: Claude answers the theme brief with a designed theme in a wolfpack-theme block.
if (process.env.FAKE_SCRIPT === 'theme' && name === 'claude') {
  const theme = { name: 'Harbour', note: 'Tar, rope and signal orange', base: '#2f4a5a', tint: 0.022,
    night: { block: '#e9dcc2', accent: '#ff7a3d', ascii: ['#2f4a5a', '#6f8fa0', '#e9dcc2', '#ff7a3d'] },
    day: { block: '#1f3340', accent: '#e8611f', ascii: ['#b9c9d2', '#6f8fa0', '#1f3340', '#e8611f'] } }
  const reply = 'From a working harbour at dusk: tarred wood, hemp rope and the orange of a signal buoy.\n\n```wolfpack-theme\n' + JSON.stringify(theme, null, 2) + '\n```'
  say({ type: 'system', subtype: 'init', session_id: 'theme', model: 'claude-sonnet-5-5' })
  say({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'theme', total_cost_usd: 0.01, usage: { input_tokens: 6, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })
  process.exit(0)
}

// FAKE_SCRIPT=rich: one reply with everything a reply can hold, and the things that used to leak
// into one: a table, a rule, emphasis, a quote, code, a very long word and terminal leftovers.
if (process.env.FAKE_SCRIPT === 'rich' && name === 'claude') {
  const reply = [
    '\x1b[32mHere is the comparison\x1b[0m you asked for, with *one* caveat and a **bold** claim.<|im_end|>',
    '| Agent | Best at | Cost per turn |\n|---|---|---:|\n| Claude | Careful edits and long reasoning across many files | `$0.04` |\n| Codex | Building, running and fixing tests | `$0.02` |\n| Grok | Live search | free |',
    '---',
    '> Limits are the top complaint.\n>\n> Second paragraph of the quote.',
    '```ts\nexport const answer = (question: string) => question.length > 40 ? "a very long line of code that runs past the edge of the column so it has to scroll sideways" : "short"\n```',
    'A link that never breaks: https://example.com/' + 'a-very-long-path-segment/'.repeat(8) + ' and a word ' + 'Donaudampfschifffahrtsgesellschaft'.repeat(4) + '.',
    '1. First step\n2. Second step\n   ```\n   npm test\n   ```',
    'سلام، این یک جمله فارسی است. 👨‍👩‍👧 done.',
  ].join('\n\n')
  say({ type: 'system', subtype: 'init', session_id: 'rich', model: 'claude-sonnet-5-5' })
  say({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'rich', total_cost_usd: 0.01, usage: { input_tokens: 6, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })
  process.exit(0)
}

// FAKE_SCRIPT=code: one reply with code in the languages people paste most, for the colours, and
// words that repeat, for find. A later message gets a short answer.
if (process.env.FAKE_SCRIPT === 'code' && name === 'claude' && !/^Shell: /m.test(input)) {
  const first = !args.includes('--resume')
  const reply = first ? [
    'The parser reads the month before the day. Here is the fix, the config it needs and how to check it.',
    '```ts\n// Picks the order from the locale, so 13/02 is a date again.\nexport function parseDate(text: string, locale = \'en-GB\'): Date | null {\n  const [a, b, year] = text.split(\'/\').map(Number)\n  if (!year) return null\n  const dayFirst = locale !== \'en-US\'\n  return new Date(year, (dayFirst ? b : a) - 1, dayFirst ? a : b)\n}\n```',
    '```json\n{\n  "name": "dates",\n  "version": "1.4.0",\n  "strict": true,\n  "retries": 3,\n  "locales": ["en-GB", "sv-SE"]\n}\n```',
    '```py\ndef parse_date(text: str, day_first: bool = True) -> date | None:\n    """Same rule as the parser in the app."""\n    a, b, year = (int(p) for p in text.split("/"))  # raises on junk\n    return date(year, b if day_first else a, a if day_first else b)\n```',
    '```bash\n# Run the parser tests, then the whole suite\nnpm test -- parseDate && echo "parser ok: $?"\nfor f in src/*.ts; do wc -l "$f"; done\n```',
    '```css\n@media (hover: hover) {\n  .date:hover { color: #f2f0ea; padding: 4px 12px; }\n}\n/* the field */\n.date::after { content: "dd/mm"; opacity: .5 }\n```',
    '```diff\n@@ -3,2 +3,3 @@ export function parseDate\n-  return new Date(year, a - 1, b)\n+  const dayFirst = locale !== \'en-US\'\n+  return new Date(year, (dayFirst ? b : a) - 1, dayFirst ? a : b)\n```',
    'And a prompt for the release note, ready to paste:',
    '```text\nWrite a release note for version 1.4.0 of the dates package. Say in two sentences that dates after the twelfth of a month are read correctly again, and that the form now sends its locale. Plain words, no headings, no list.\n\nEnd with one line on how to upgrade.\n```',
    'The parser now takes the locale from the form. I ran the parser tests and the rest of the suite.',
  ].join('\n\n') : 'Yes. The parser falls back to en-GB when the form sends no locale, so old forms keep working.'
  say({ type: 'system', subtype: 'init', session_id: 'code', model: 'claude-sonnet-5-5' })
  say({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 'code', total_cost_usd: 0.01, usage: { input_tokens: 6, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })
  process.exit(0)
}

// FAKE_SCRIPT=saving: Claude Code as the saving code meets it. A new session writes its whole
// start to the cache, for five minutes when asked to and an hour otherwise; a resumed one reads
// it back. A line starting "Run:" in the request runs that command the way Claude Code does, through the hook
// the room registered. A ping, which is a resume into a copy of the session, only reads.
if (process.env.FAKE_SCRIPT === 'saving' && name === 'claude') {
  const { execSync } = await import('node:child_process')
  const resumed = args.includes('--resume')
  const short = process.env.FORCE_PROMPT_CACHING_5M === '1'
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ saving: true, resumed, short, fork: args.includes('--fork-session') }) + '\n')
  const read = resumed ? 44000 : 14000
  const written = resumed ? 500 : 30000
  const usage = { input_tokens: 6, output_tokens: 20, cache_read_input_tokens: read, cache_creation_input_tokens: written, cache_creation: { ephemeral_5m_input_tokens: short ? written : 0, ephemeral_1h_input_tokens: short ? 0 : written } }
  say({ type: 'system', subtype: 'init', session_id: 'saving-session', model: 'claude-sonnet-5-5' })
  const command = input.match(/^Run: (.+)$/m)?.[1]
  let text = 'ok'
  if (command) {
    const hook = args.includes('--settings') ? JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')).hooks.PreToolUse[0].hooks[0].url : null
    const asked = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }
    const answer = hook ? await (await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(asked) })).json() : {}
    const real = answer.hookSpecificOutput?.updatedInput?.command ?? command
    say({ type: 'assistant', message: { usage, content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command } }] } })
    let out = ''
    let code = 0
    try { out = execSync(real, { encoding: 'utf8', shell: process.env.FAKE_SH || '/bin/sh', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { out = `${e.stdout ?? ''}${e.stderr ?? ''}`; code = e.status ?? 1 }
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: code ? `Exit code ${code}\n${out}` : out, is_error: code !== 0 }] } })
    text = `Ran it: ${out.length} characters, exit ${code}, rewritten ${real !== command}.`
  }
  say({ type: 'assistant', message: { usage, content: [{ type: 'text', text }] } })
  const row = { inputTokens: 6, outputTokens: 20, cacheReadInputTokens: read, cacheCreationInputTokens: written, cacheCreationEphemeral1hInputTokens: short ? 0 : written, costUSD: 0.02 }
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 'saving-session', usage, modelUsage: { 'claude-sonnet-5-5': row } })
  process.exit(0)
}

// FAKE_SCRIPT=subagents: Claude splits the work across three subagents and reports back.
if (process.env.FAKE_SCRIPT === 'subagents' && name === 'claude') {
  const tasks = [['a', 'Map where auth tokens are checked', 'Explore', 'haiku'], ['b', 'Write tests for the token parser', 'general-purpose', 'sonnet'], ['c', 'Review the session middleware', 'code-reviewer', 'opus']]
  say({ type: 'system', subtype: 'init', session_id: 'subs' })
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Splitting this into three parts that can run at once.' }, ...tasks.map(([id, description, subagent_type, model]) => ({ type: 'tool_use', id, name: 'Task', input: { description, prompt: description, subagent_type, model } }))] } })
  const steps = [['a', 'Grep', { pattern: 'verifyToken' }], ['b', 'Read', { file_path: 'src/auth/token.ts' }], ['c', 'Read', { file_path: 'src/middleware/session.ts' }], ['a', 'Read', { file_path: 'src/auth/guard.ts' }], ['b', 'Write', { file_path: 'test/token.test.ts' }], ['b', 'Bash', { command: 'npm test -- token' }], ['c', 'Grep', { pattern: 'expires' }]]
  for (const [parent, tool, input] of steps) { sleep(900); say({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id: parent + tool, name: tool, input }] } }) }
  sleep(1200)
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'Tokens are checked in src/auth/guard.ts and token.ts.' }] } })
  sleep(Number(process.env.SUBS_HOLD ?? 0))
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b', content: '6 tests written, all passing.' }] } })
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c', content: 'Sessions never expire when the clock is skewed; one fix suggested.' }] } })
  say({ type: 'assistant', message: { content: [{ type: 'text', text: '\n\nAll three are back. Tokens are checked in two places, the parser now has six passing tests, and the review found one real bug: sessions never expire when the clock is skewed.' }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: 'subs', total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 80 } })
  process.exit(0)
}

// "SendOff 3:" Claude sends three subagents off to the background and waits for them, the way a
// newer Claude Code tells of it: they work side by side, FAKE_WORK milliseconds a step, and say
// what they do. "SendOff 3 wait:" leaves them in the middle of it. The fifth one fails.
const sendOff = name === 'claude' && input.match(/SendOff (\d)(?: (wait))?:/)
if (sendOff) {
  const SENT = [
    { task: 'Check the six translations', kind: 'Explore', model: 'claude-haiku-5-5', ask: 'Compare the invitation in all six languages with invite.html. The date, the address and the step-free entrance have to be in each of them. Name every line that is wrong.', steps: [
      { tool: 'Read', input: { file_path: 'invite.html' }, out: 'April at North Pier' }, { say: 'The original names the date, the address and the entrance. Now the six versions, one by one.' },
      { tool: 'Glob', input: { pattern: 'i18n/*.html' }, out: '6 files' }, { tool: 'Read', input: { file_path: 'i18n/de.html' }, out: 'April' }, { tool: 'Read', input: { file_path: 'i18n/fr.html' }, out: 'avril' }, { tool: 'Grep', input: { pattern: 'step-free|stufenlos|plain-pied' }, out: '5 matches' },
      { say: 'Five of the six are complete.\n\n- `i18n/fr.html` line 12 leaves out the step-free entrance.\n- The date and the address are right everywhere.' }] },
    { task: 'Find two print shops near the pier', kind: 'web-fetch', model: 'claude-haiku-5-5', ask: 'Find two print shops within walking distance of North Pier that take A2 posters on heavy paper. I need the price for 80 pieces and how many days they take.', steps: [
      { tool: 'WebSearch', input: { query: 'A2 poster print North Pier harbour' }, out: '8 results' }, { tool: 'WebFetch', input: { url: 'https://example.org/harbour-print' }, out: 'Prices' }, { say: 'Harbour Print lists A2 on 250 g paper. Looking for a second one that is as close.' },
      { tool: 'WebFetch', input: { url: 'https://example.org/paper-and-ink/prices' }, out: 'Prices' }, { say: 'Two shops fit.\n\n| Shop | 80 posters | Days |\n| --- | ---: | ---: |\n| Harbour Print | €212 | 3 |\n| Paper & Ink | €188 | 5 |' }] },
    { task: 'Try the invitation on a phone', kind: 'general-purpose', model: 'claude-sonnet-5-6', ask: 'Open invite.html at phone width and make sure nothing runs out of the page. Fix what does.', steps: [
      { tool: 'Bash', input: { command: 'node check.js --width 390' }, out: 'Exit code 1\nThe address is 412 px wide', bad: true }, { say: 'The address runs out of the page by 22 pixels. It needs to wrap.' },
      { tool: 'Edit', input: { file_path: 'invite.html' }, out: 'ok' }, { tool: 'Bash', input: { command: 'node check.js --width 390' }, out: '6 invitations checked. Nothing runs out of the page.' }, { say: 'The address wraps now, and all six invitations fit a phone.' }] },
    { task: 'Count the guests who need a seat', kind: 'Explore', model: 'claude-haiku-5-5', ask: 'Go through the guest list and count who asked for a seat.', steps: [
      { tool: 'Read', input: { file_path: 'guests.csv' }, out: '80 rows' }, { tool: 'Grep', input: { pattern: 'seat' }, out: '14 matches' }, { say: 'Fourteen of the eighty guests asked for a seat. Two of them come with a wheelchair.' }] },
    { task: 'Read the hire contract', kind: 'general-purpose', model: 'claude-sonnet-5-6', ask: 'Read the contract for North Pier and list what we have to bring ourselves.', steps: [
      { tool: 'Read', input: { file_path: 'contract.pdf' }, out: 'Contract' }, { fail: 'The file is locked with a password' }] },
  ].slice(0, Number(sendOff[1]))
  const pace = () => sleep(Number(process.env.FAKE_WORK ?? 0))
  const event = (e) => say({ type: 'stream_event', event: e })
  say({ type: 'system', subtype: 'init', session_id: 'sent-off', model: 'claude-opus-5-6' })
  const intro = SENT.length > 1 ? 'I’ll split this up and send the parts off at the same time.' : 'I’ll have this looked at on the side.'
  say({ type: 'assistant', message: { content: [{ type: 'text', text: intro }] } })
  SENT.forEach((s, i) => say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Agent', input: { description: s.task, prompt: s.ask, subagent_type: s.kind } }] } }))
  SENT.forEach((s, i) => {
    say({ type: 'system', subtype: 'task_started', task_id: `a${i}`, tool_use_id: `toolu_${i}`, description: s.task, subagent_type: s.kind, is_backgrounded: true, prompt: s.ask })
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: [{ type: 'text', text: `Async agent launched successfully. (This tool result is internal metadata.)\nagentId: a${i}` }] }] }, tool_use_result: { isAsync: true, status: 'async_launched', agentId: `a${i}`, description: s.task, resolvedModel: s.model, prompt: s.ask } })
  })
  event({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })
  const from = (i, type, content, more) => say({ type, parent_tool_use_id: `toolu_${i}`, message: { content, ...(type === 'assistant' ? { model: SENT[i].model } : {}) }, ...more })
  const began = Date.now()
  const last = Math.max(...SENT.map((s) => s.steps.length))
  for (let n = 0; n < last; n++) {
    for (const [i, s] of SENT.entries()) {
      const step = s.steps[n]
      if (!step) continue
      const usage = { total_tokens: 6400 + 2150 * n + 900 * i, tool_uses: s.steps.slice(0, n + 1).filter((x) => x.tool).length, duration_ms: Date.now() - began }
      if (step.fail) { say({ type: 'system', subtype: 'task_notification', task_id: `a${i}`, tool_use_id: `toolu_${i}`, status: 'failed', summary: step.fail, output_file: '', usage }); continue }
      if (step.say) from(i, 'assistant', [{ type: 'text', text: step.say }])
      else {
        from(i, 'assistant', [{ type: 'tool_use', id: `t${i}${n}`, name: step.tool, input: step.input }])
        // Left at work: every one of them stays on the tool it is using.
        if (sendOff[2] && n >= 2) { s.steps = []; continue }
        pace()
        from(i, 'user', [{ type: 'tool_result', tool_use_id: `t${i}${n}`, content: step.out, is_error: !!step.bad }])
      }
      if (n === s.steps.length - 1) say({ type: 'system', subtype: 'task_notification', task_id: `a${i}`, tool_use_id: `toolu_${i}`, status: 'completed', summary: `Agent "${s.task}" completed`, output_file: '', usage })
    }
    pace()
  }
  if (sendOff[2]) sleep(120e3)
  event({ type: 'message_start' })
  const text = SENT.length > 1 ? 'Everything is back. The French invitation needs the entrance added, and the rest can go to print.' : 'It is back: the French invitation needs the entrance added.'
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 'sent-off', total_cost_usd: 0.04, usage: { input_tokens: 2100, output_tokens: 240 } })
  process.exit(0)
}

// The room's tools: Claude Code gets the address in a config file, Codex as a setting with the token in the environment.
const codexUrl = args.find((a) => a.startsWith('mcp_servers.wolfpack.url='))
const mcp = args.includes('--mcp-config') ? JSON.parse(((v) => (v.trim().startsWith('{') ? v : readFileSync(v, 'utf8')))(args[args.indexOf('--mcp-config') + 1])).mcpServers.wolfpack.url
  : codexUrl && process.env.WOLFPACK_HANDS_TOKEN ? `${JSON.parse(codexUrl.split('=').slice(1).join('='))}/${process.env.WOLFPACK_HANDS_TOKEN}` : null

// The agent opens a page in its own browser tab, stays on it for a moment and says what it read.
if (mcp && input.includes('Browse:')) {
  let id = 0
  const call = async (tool, args) => (await answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: tool, arguments: args } }) }))).result.content[0].text
  const url = `${input.match(/Browse:\s*(https?:\/\/[\d.]+:\d+)/)[1]}/${name}`
  await call('browser_open', { url })
  sleep(Number(process.env.FAKE_BROWSE ?? 0))
  const text = `${name} read: ${(await call('browser_read', {})).split('\n')[0]}`
  if (name === 'codex') {
    say({ type: 'thread.started', thread_id: 'thread-1' })
    say({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text } })
    say({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 0, output_tokens: 20 } })
  } else {
    say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
    say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
    say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  }
  process.exit(0)
}

// "Canvas:" in the request: the agent draws a checkout screen on the room's canvas the way it is told to,
// the ground first and then one visible group at a time, and looks at the result. FAKE_CANVAS_PAUSE is the
// time in milliseconds it takes between steps, so a person can watch it grow.
if (mcp && input.includes("Canvas:")) {
  const { CHECKOUT_GROUND, CHECKOUT_GROUPS, POSTER } = await import('./fake-canvas.mjs')
  let id = 0
  const call = async (tool, args) => (await answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: tool, arguments: args } }) }))).result.content[0].text
  const pause = () => sleep(Number(process.env.FAKE_CANVAS_PAUSE ?? 0))
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  const talk = (text) => say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  talk('Drawing the checkout: the ground first, then one group at a time.')
  const first = await call('canvas_draw', { title: 'Checkout', html: CHECKOUT_GROUND, width: 390, height: 844 })
  const frame = first.match(/Drew (f\d+)/)[1]
  const main = first.match(/(e\d+) main /)[1]
  for (const group of CHECKOUT_GROUPS) { pause(); await call('canvas_edit', { frame, steps: [{ do: 'add', el: main, html: group, at: 'end' }] }) }
  pause()
  if (/poster/i.test(input)) await call('canvas_draw', { title: 'Open Studio Weekend', html: POSTER, width: 600, height: 800 })
  const seen = await call('canvas_look', { frame })
  const text = `Drew the checkout screen as ${frame}. ${/Look at this/.test(seen) ? 'Something needs a look: ' + seen.split('Look at this before you go on:')[1].trim().replace(/\n/g, ' ') : 'Nothing is cut off or crowded.'}`
  talk(text)
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// A line starting "Shell:" in the request is a command the agent runs in its own shell. Claude
// Code asks the room's hook first, as the real one does; the others have no hook and just run it,
// with the PATH the room gave them.
const shell = input.match(/^Shell: (.+)$/m)?.[1]
if (shell && name !== 'codex') {
  const hook = args.includes('--settings') ? JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8')).hooks.PreToolUse[0].hooks[0].url : null
  const asked = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: shell } }
  const answer = hook ? await (await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(asked) })).json() : {}
  const refused = answer.hookSpecificOutput?.permissionDecision === 'deny' ? answer.hookSpecificOutput.permissionDecisionReason : ''
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 's1', name: 'Bash', input: { command: shell } }] } })
  let out = refused
  let code = 1
  if (!refused) {
    const ran = spawnSync(process.platform === 'win32' ? process.env.ComSpec : '/bin/sh', process.platform === 'win32' ? ['/d', '/s', '/c', '"' + shell + '"'] : ['-c', shell], { windowsHide: true, windowsVerbatimArguments: process.platform === 'win32', encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FAKE_LOG: '' } })
    out = `${ran.stdout}${ran.stderr}`
    code = ran.status ?? 1
  }
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 's1', content: code ? `Exit code ${code}\n${out}` : out, is_error: code !== 0 }] } })
  const text = refused ? 'I could not run that.' : `Ran it, exit ${code}.`
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

if (name === 'codex') {
  say({ type: 'thread.started', thread_id: 'thread-1' })
  // FAKE_SCRIPT=planned: Codex only gets to set its plan before the limit.
  if (process.env.FAKE_SCRIPT === 'planned') say({ type: 'item.started', item: { id: 'p1', type: 'todo_list', items: [{ text: 'Read the hall notes', completed: true }, { text: 'Correct the opening times', completed: false }] } })
  // FAKE_SCRIPT=cut: Codex runs a command and, unless told to stay quiet, writes half a reply before the limit.
  if (process.env.FAKE_SCRIPT === 'cut') {
    say({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: 'npm run build', aggregated_output: 'ok', exit_code: 0, status: 'completed' } })
    if (!process.env.FAKE_QUIET) say({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Built it. Next I will deploy the' } })
  }
  say({ type: 'error', message: "You've hit your usage limit. Try again in 2 hours." })
  process.exit(1)
}

// Brought in by the main agent for one task: report back. Checked first, because the briefing
// quotes the person's message, which may hold the words the main agent reacts to.
if (input.includes('brought you in for this:')) {
  const text = `Done: drafted the launch post in 42 words.`
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// The main agent brings a crewmate in through the room's tool and passes on its report.
if (mcp && input.includes('Bring:')) {
  let id = 0
  const rpc = async (method, params) => answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }))
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } })
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  const got = (await rpc('tools/call', { name: 'bring_in', arguments: { agent: 'grok', task: 'Draft the launch post', context: 'Keep it under 50 words.' } })).result.content[0].text
  const text = `Grok reported: ${got}`
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// Claude asks a crewmate and crashes while it waits.
if (mcp && input.includes('Abandon:') && name === 'claude') {
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_crewmate', arguments: { agent: 'grok', question: 'Which numbers are missing?' } } }) }).catch(() => {})
  await new Promise((r) => setTimeout(r, 300))
  process.exit(1)
}

// Claude writes, asks Codex mid-turn through the room's tool, then carries on with the answer.
// "Consult grok:" names who is asked. What came back is logged, so a test can read it.
const consult = input.match(/Consult(?: ([\w-]+))?:/)
if (mcp && consult && name === 'claude') {
  let id = 0
  const to = consult[1] ?? 'codex'
  const rpc = async (method, params) => answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }))
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } })
  const se = (event) => say({ type: 'stream_event', event })
  const write = (text) => { se({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); for (const w of text.split(/(?<= )/)) { se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } }); sleep(30) } }
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  write('I built the island and rendered six views. For a second opinion I will ask a crewmate for the weakest points.')
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'c1', name: 'mcp__wolfpack__ask_crewmate', input: { agent: to, question: 'Name the three weakest points in the renders.' } }] } })
  const got = (await rpc('tools/call', { name: 'ask_crewmate', arguments: { agent: to, question: 'Name the three weakest points in the renders.' } })).result.content[0].text
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, got }) + '\n')
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: got }] } })
  sleep(1500)
  write('Codex is right about the cliffs. I broke them up with ledges and planted paths, and re-rendered the north view.')
  const text = 'I built the island and rendered six views. For a second opinion I will ask a crewmate for the weakest points.\n\nCodex is right about the cliffs. I broke them up with ledges and planted paths, and re-rendered the north view.'
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// Claude takes a longer turn in parts: words, searches, words, files and a crewmate, words, an edit
// with a failing check, words. Calls in one list are made at once. Each step has to stand after the
// words it was taken after.
// "Tools: [{name, args}]" calls those tools of the room one after the other and shows each result.
// The last one counts: a message that was stopped before it did anything comes again before it.
const listed = [...input.matchAll(/Tools: (\[.*\])/g)].at(-1)
if (listed && name === 'claude') {
  let n = 0
  const rpc = async (method, params) => answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) }))
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: process.env.FAKE_MODEL || 'fake' })
  const got = []
  for (const t of JSON.parse(listed[1])) {
    const id = `t${++n}`
    say({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: `mcp__wolfpack__${t.name}`, input: t.args ?? {} }] } })
    const r = await rpc('tools/call', { name: t.name, arguments: t.args ?? {} })
    const content = r.result?.content ?? [{ type: 'text', text: r.error?.message ?? 'nothing' }]
    if (r.error || r.result?.isError) got.push(content[0].text)
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: !!(r.error || r.result?.isError), content: content.map((c) => (c.type === 'image' ? { type: 'image', source: { type: 'base64', media_type: c.mimeType, data: c.data } } : c)) }] } })
  }
  const text = got.length ? `It said: ${got.join(' / ')}` : 'Done with the tools.'
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// "OrderWork help:" asks Grok on the way, "OrderWork wait:" stays at the last command.
const ordered = input.match(/OrderWork(?: (\w+))?:/)
if (ordered && name === 'claude') {
  const ORDER = [
    'I will look at how skills are found today, then at what the big directories offer.',
    [{ tool: 'WebSearch', input: { query: 'agent skills directory api' }, out: 'Three results' }],
    [{ tool: 'WebSearch', input: { query: 'SKILL.md marketplace without a key' }, out: 'Five results' }, { tool: 'WebSearch', input: { query: 'where agents keep shared skills' }, out: 'Two results' }],
    [{ tool: 'WebFetch', input: { url: 'https://example.org/docs/api', prompt: 'How is it searched?' }, out: 'A search with a q parameter' }],
    'Three directories answer without a key. Now the code that reads skills.',
    [{ tool: 'Grep', input: { pattern: 'SKILL.md' }, out: 'src/commands.ts:41' }],
    [{ tool: 'Read', input: { file_path: 'src/commands.ts' }, out: 'export function commands' }, { tool: 'Read', input: { file_path: 'src/skills.ts' }, out: 'export type Skill' }],
    [{ tool: 'help' }],
    'Only one folder is read. I will add the shared one and check it.',
    [{ tool: 'Edit', input: { file_path: 'src/commands.ts', old_string: 'a', new_string: 'b' }, out: 'Edited' }],
    [{ tool: 'Bash', input: { command: 'npm test -- commands' }, out: 'Exit code 1\n1 failed', bad: true }],
    [{ tool: 'Edit', input: { file_path: 'src/commands.ts', old_string: 'b', new_string: 'c' }, out: 'Edited' }],
    [{ tool: 'Bash', input: { command: 'npm test -- commands' }, out: '14 passed', last: true }],
    'Skills from the shared folder are in the list now.',
  ]
  const se = (event) => say({ type: 'stream_event', event })
  const write = (text) => { se({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); for (const w of text.split(/(?<= )/)) { se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } }); sleep(Number(process.env.FAKE_WORD ?? 0)) } }
  let n = 0
  const rpc = async (method, params) => answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) }))
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  for (const step of ORDER) {
    if (typeof step === 'string') { write(step); continue }
    const calls = step.filter((c) => c.tool !== 'help' || (mcp && ordered[1] === 'help')).map((c, k) => ({ ...c, id: `o${++n}${k}` }))
    if (!calls.length) continue
    const ask = { agent: 'grok', question: 'Does the shared folder need anything else?' }
    say({ type: 'assistant', message: { content: calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.tool === 'help' ? 'mcp__wolfpack__ask_crewmate' : c.tool, input: c.tool === 'help' ? ask : c.input })) } })
    sleep(ordered[1] === 'wait' && calls.some((c) => c.last) ? 60e3 : Number(process.env.FAKE_WORK ?? 0))
    const out = []
    for (const c of calls) out.push({ type: 'tool_result', tool_use_id: c.id, is_error: !!c.bad, content: c.tool === 'help' ? (await rpc('tools/call', { name: 'ask_crewmate', arguments: ask })).result.content[0].text : c.out })
    say({ type: 'user', message: { content: out } })
  }
  const text = ORDER.filter((s) => typeof s === 'string').join('\n\n')
  say({ type: 'assistant', message: { content: [{ type: 'text', text: ORDER.at(-1) }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: process.env.FAKE_FINAL ?? text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// Claude works without a word: a subagent it does not hear back from, and files it reads.
if (name === 'claude' && input.includes('Quiet work:')) {
  const use = (id, tool, input) => say({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool, input }] } })
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  use('q0', 'Task', { description: 'Read the notes', prompt: 'Read the notes', subagent_type: 'Explore' })
  for (let i = 1; ; i++) { use(`q${i}`, 'Read', { file_path: `src/${i}.ts` }); sleep(Number(process.env.FAKE_WORK ?? 20)); say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `q${i}`, content: 'ok' }] } }) }
}

// Claude keeps the plan beside the room through its tool. Its words between two calls arrive the
// way Claude Code sends them, shortened into thinking, so a tick written there is never heard.
// "PlanWork 2:" stops with two of three steps done, "PlanWork wait:" stays at the second one.
const planned = input.match(/PlanWork(?: (\w+))?:/)
if (mcp && planned && name === 'claude') {
  let id = 0
  const rpc = async (method, params) => answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }))
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } })
  const names = ['Read the hall notes', 'Correct the opening times', 'Check the page on a phone']
  const tool = async (k, tool, input, run) => {
    say({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'The next step is under way.' }, { type: 'tool_use', id: k, name: tool, input }] } })
    const got = await run()
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: k, content: got }] } })
  }
  const set = (done) => {
    const steps = names.map((text, i) => ({ text, done: i < done }))
    return tool('p' + done, 'mcp__wolfpack__update_plan', { steps }, async () => {
      const r = await rpc('tools/call', { name: 'update_plan', arguments: { steps } })
      const got = r.result?.content[0].text ?? r.error.message
      if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, got }) + '\n')
      return got
    })
  }
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  await set(0)
  await tool('w1', 'Read', { file_path: 'notes/hall.md' }, async () => { sleep(Number(process.env.FAKE_WORK ?? 0)); return 'Open from nine' })
  await set(1)
  await tool('w2', 'Edit', { file_path: 'site/hours.html' }, async () => { sleep(planned[1] === 'wait' ? 60e3 : Number(process.env.FAKE_WORK ?? 0)); return 'Edited' })
  await set(2)
  if (planned[1] === 'help') {
    const ask = { agent: 'grok', question: 'TickIt: Check the page on a phone' }
    await tool('h1', 'mcp__wolfpack__ask_crewmate', ask, async () => (await rpc('tools/call', { name: 'ask_crewmate', arguments: ask })).result.content[0].text)
  } else if (planned[1] !== '2') await set(3)
  const text = 'The opening times are right again.'
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// Claude writes a little, asks the person through the room's tool, and goes on with the answer.
if (mcp && input.includes('AskMe:')) {
  let id = 0
  const rpc = async (method, params) => answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }))
  const se = (event) => say({ type: 'stream_event', event })
  const write = (text) => { se({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }) }
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  const start = 'The login works. Before I store sessions I need one decision.\n\n'
  write(start)
  const q = { question: 'Where should sessions be stored?', options: [{ label: 'SQLite', detail: 'One file, nothing to set up, enough for a single server' }, { label: 'Postgres', detail: 'Shared between servers, needs a database running' }, 'Only in memory'] }
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'q1', name: 'mcp__wolfpack__ask_person', input: q }] } })
  const got = (await rpc('tools/call', { name: 'ask_person', arguments: q })).result.content[0].text
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: got }] } })
  write(`Heard: ${got}`)
  const text = `${start}Heard: ${got}`
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// Claude asks several things through the room's tool: three in one call, or two one after another,
// as an interview does.
if (mcp && /AskMany:|Interview:/.test(input)) {
  let id = 0
  const rpc = async (method, params) => answerOf(await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }))
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  const asked = input.includes('AskMany:')
    ? [{ questions: [{ question: 'Which venue?', options: [{ label: 'North Pier', detail: 'Step-free, with a loading bay' }, 'The Old Mill'] }, { question: 'Which date?', options: ['14 May', '21 May'] }, { question: 'Who opens the evening?' }] }]
    : [{ question: 'Who is it for?', options: ['Members', 'Anyone'], of: 3 }, { question: 'How long should it run?', options: ['A week', 'A month'], of: 3 }]
  const heard = []
  for (const [i, q] of asked.entries()) {
    say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `m${i}`, name: 'mcp__wolfpack__ask_person', input: q }] } })
    const got = (await rpc('tools/call', { name: 'ask_person', arguments: q })).result.content[0].text
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `m${i}`, content: got }] } })
    heard.push(got)
  }
  const text = `Heard: ${heard.join(' | ')}`
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

if (mcp && input.includes('Borrow:')) {
  let id = 0
  const rpc = async (method, params) => {
    const res = await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
    return answerOf(res)
  }
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } })
  const tools = (await rpc('tools/list', {})).result.tools.map((t) => t.name)
  say({ type: 'system', subtype: 'init', session_id: `${name}-session`, model: 'fake' })
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'm1', name: 'mcp__wolfpack__search_x', input: { query: 'agent limits' } }] } })
  const found = (await rpc('tools/call', { name: 'search_x', arguments: { query: 'agent limits' } })).result.content[0].text
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'm1', content: found }] } })
  const text = `Grok found: ${found}\nTools: ${tools.join(', ')}`
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  say({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: `${name}-session`, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } })
  process.exit(0)
}

// FAKE_SCRIPT=resume-fails: a session cut off mid-step that the API will not take back, failing
// with words that say nothing about a lost session.
if (process.env.FAKE_SCRIPT === 'resume-fails' && name === 'claude' && args.includes('--resume')) {
  say({ type: 'system', subtype: 'init', session_id: 'broken-session', model: 'fake' })
  say({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'API Error: 400 messages.3: tool_use ids were found without tool_result blocks immediately after', session_id: 'broken-session' })
  process.exit(1)
}

// FAKE_SCRIPT=network: Claude Code with the network down, failing without a word of reply.
if (process.env.FAKE_SCRIPT === 'network' && name === 'claude') {
  say({ type: 'system', subtype: 'init', session_id: 'net-session', model: 'fake' })
  console.error('Error: connect ECONNRESET 160.79.104.10:443')
  process.exit(1)
}

let reply
// The prompt researcher gets the brief reply, whatever words of the person's it carries.
if (input.includes('Prompt research:')) reply = 'Goal: fix the login redirect.\nWhere it lands: src/auth.ts, function redirectAfterLogin, which trusts the next parameter.\nSteps: validate next against the allow-list in src/auth.ts before redirecting.\nProof: npm test -- auth\nWatch out: the provider callback in src/auth.ts uses the same helper.'
// An agent without the room's tools asks on a line of its own.
else if (input.includes('Nobody could answer that')) reply = `Finished alone.\n@codex: are you sure?`
else if (/TickIt:/.test(input)) reply = '- [ ] Open the page\n- [ ] Look at it\n- [ ] Report\n\nIt holds up.\n\n- [x] Check the page on a phone'
else if (/LineConsult:/.test(input)) reply = `I need the numbers first.\n@${input.match(/LineConsult: @?(my-opencode)/)?.[1] ?? 'codex'}: check the numbers`
else if (input.includes('LineAsk:') && !input.includes('Answer to ')) reply = 'I can go two ways here.\n\n@you: Which colour first? [Blue | Green]'
else if (input.includes('Answer to ')) reply = `Going with it: ${input.match(/Answer to [^\n]*/g).at(-1)}`
else if (input.includes('asks you:')) reply = '212 posts this week. Most complain about limits.'
// Says the tests pass and runs nothing.
else if (input.includes('Claim:')) reply = 'Done. All tests pass.'
else if (input.includes('crewmates answered above')) reply = 'Limits are the top complaint.\n- [x] Research\nAll tests pass.'
else if (input.includes('prove that')) reply = 'I could not run them here.'
// Whoever leads asks a crewmate, never itself, so the handoff happens whichever agent the router picks.
else reply = `Let me check what people say first.\n- [ ] Research\n- [ ] Build\n@${name === 'grok' ? 'claude' : 'grok'}: what are people saying about AI agent limits?`

const session = `${name}-session`
say({ type: 'system', subtype: 'init', session_id: session, model: 'fake' })
sleep(pause * 8)
// One that ran the tests and then wrote a scratch file of its own.
if (input.includes('Claim: scratch')) for (const [id, tool, given] of [['s1', 'Bash', { command: 'npm test' }], ['s2', 'Write', { file_path: '.wt/scratch.mjs' }]]) {
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool, input: given }] } })
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: false }] } })
}
if (input.includes('asks you:')) {
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'run_terminal_command', input: { command: 'x-search "agent limits" --since 7d --count' } }] } })
  sleep(pause * 10)
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '212', is_error: false }] } })
}
for (const word of reply.split(/(?<= )/)) say({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } } })
say({ type: 'assistant', message: { content: [{ type: 'text', text: reply }] } })
// Shaped like a real Claude Code turn: the long system prompt comes back from cache, the new prompt is written.
const fresh = Math.round(input.length / 4)
const usage = { input_tokens: 6, output_tokens: Math.round(reply.length / 4), cache_read_input_tokens: 14200, cache_creation_input_tokens: fresh }
const modelUsage = { 'claude-sonnet-5-5': { inputTokens: 6, outputTokens: usage.output_tokens, cacheReadInputTokens: 14200, cacheCreationInputTokens: fresh, costUSD: 0.01 } }
let cost = 0.01
// FAKE_RUNNING is a file: with it the cost and per model rows run on across resumes of a session,
// the way Claude Code reports them, while usage stays the turn's own.
if (process.env.FAKE_RUNNING && name === 'claude') {
  let before = {}
  try { before = JSON.parse(readFileSync(process.env.FAKE_RUNNING, 'utf8')) } catch {}
  const row = modelUsage['claude-sonnet-5-5']
  for (const k of Object.keys(row)) row[k] += before[k] ?? 0
  cost = row.costUSD
  writeFileSync(process.env.FAKE_RUNNING, JSON.stringify(row))
}
// What Claude Code says of the plan after each answer that moved it.
if (process.env.FAKE_LIMITS) say({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: Number(process.env.FAKE_LIMITS), unifiedWindows: { five_hour: { utilization: 0.03, resetsAt: Number(process.env.FAKE_LIMITS) }, seven_day: { utilization: 0.4, resetsAt: Number(process.env.FAKE_LIMITS) + 86400 } } }, session_id: session })
say({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: session, total_cost_usd: cost, usage, modelUsage })
