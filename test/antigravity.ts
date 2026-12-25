import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, test, type TestContext } from 'node:test'
import { agyArgs, agyAs, agyFiles, agyFolder, agyGate, agyKeyMode, agyOld, agySettings, agyWay, hookCommand, readAgyLogin, type AgyRoom } from '../electron/agents/agy'
import { antigravity, type Update } from '../electron/agents/parse'
import { Hands, HOOK_TIMEOUT } from '../electron/hands'
import { resetPath } from '../electron/system'
import { covers } from '../shared/limits'
import { AGY_NEEDS } from '../shared/logins'
import { stepsOf } from '../shared/plan'
import { didOf, silent, stepOf, STOPPED } from '../shared/steps'
import type { Access, Act, Event, SubChat } from '../shared/types'
import { fakeBins } from './lab/environment.mjs'

// What agy 1.6.2 printed for made-up runs, and the logs it kept of the work of its subagents. Only
// the folders and ids were given shorter names.
const REAL = JSON.parse(readFileSync(join(process.cwd(), 'test', 'fixtures', 'agy.json'), 'utf8')) as Record<'work' | 'sub' | 'sublog' | 'bg' | 'bglog' | 'daemon' | 'denied', any[]>
const folder = (name = 'lb-agy-') => mkdtempSync(join(tmpdir(), name))
const MARA = 'mara@northpier.studio'
type Parser = ReturnType<typeof antigravity>
const feed = (p: Parser, lines: unknown[]) => lines.map((l) => p.line(l)).filter((u): u is Update => !!u)
const step = (s: object) => ({ event: 'step_update', step_update: { conversation_id: 'c1', ...s } })
const answer = (step_index: number, text_delta?: string, more = {}) => step({ step_index, state: 'DONE', step_type: 'agent_response', ...(text_delta ? { text_delta } : {}), ...more })
const uses = (step_index: number, state: string, tool_name: string, parameters: object, more = {}) => step({ step_index, state, step_type: 'tool', tool_name, tool_info: { name: tool_name, parameters, ...more } })
const result = (more = {}) => ({ event: 'result', result: { conversation_id: 'c1', status: 'SUCCESS', response: '', ...more } })
type Cmd = Extract<Act, { t: 'cmd' }>
type Sub = Extract<Act, { t: 'agent' }>
const cmds = (acts: Act[]) => acts.filter((a): a is Cmd => a.t === 'cmd')
const subs = (acts: Act[]) => acts.filter((a): a is Sub => a.t === 'agent')

afterEach(() => { for (const k of ['FAKE_AGY', 'FAKE_LOG', 'FAKE_VERSION', 'FAKE_SIGNIN', 'FAKE_MODELS']) delete process.env[k] })

// ---- what it prints

test('antigravity: a real run is read step by step', () => {
  const p = antigravity()
  const ups = feed(p, REAL.work)
  const t = p.turn
  assert.deepEqual([t.text, t.session, t.error, t.denied], ['All done after 13 steps.', 'id-1', undefined, []])
  // Every answer of the model counts once, and thinking is already in what it wrote.
  assert.deepEqual(t.usage, { input: 5600, output: 490, cached: 11200, cost: 0 })
  assert.deepEqual(ups.find((u) => u.steps)?.steps, [{ text: 'Read the notes', done: true }, { text: 'Fix the page', done: false }, { text: 'Check it', done: false }])
  const told = t.acts.map((a) => (a.t === 'cmd' ? `$ ${a.command} ${a.exit} ${a.out?.trim()}` : a.t === 'edit' ? `${a.change} ${a.path}` : a.t === 'tool' ? `${a.name} ${a.detail} ${a.ok}` : a.t))
  assert.deepEqual(told, [
    'mcp__wolfpack__ask_crewmate  true',
    'mcp__wolfpack__remember  false',
    'write_file C:\\w\\a.txt false', 'edit_file C:\\w\\a.txt false', 'edit_file C:\\w\\a.txt false',
    'read_file C:\\w\\a.txt true', 'read_file C:\\w\\missing.txt false',
    '$ echo hi 0 hi',
    '$ node -e "process.exit(3)" 1 node : not found',
    '$ curl.exe https://example.com 1 Wolfpack did not run this: it reaches the internet.',
    'web_search spring exhibition true',
  ], 'an edit that failed is no changed file, and a no from the room reads as one')
  assert.equal(cmds(t.acts)[1].ms, 2544, 'it knows best how long a step ran')
  assert.deepEqual(didOf(t.acts[2], 'C:\\w'), { kind: 'use', verb: 'Tried to change', text: 'a.txt', tail: 'failed', bad: true })
})

test('antigravity: what is written in two answers is parted, what comes in pieces is not', () => {
  const p = antigravity()
  const ups = feed(p, [
    step({ step_index: 1, state: 'ACTIVE', step_type: 'agent_response' }),
    step({ step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'First I ' }),
    answer(1, 'look.\n', { usage: { input_tokens: 10, output_tokens: 4 } }),
    uses(2, 'ACTIVE', 'read_file', { Path: '/w/a.txt' }), uses(2, 'DONE', 'read_file', { Path: '/w/a.txt' }, { output: '1 lines' }),
    answer(3, 'Then I fix it.\n', { usage: { input_tokens: 10, output_tokens: 6 } }),
    result({ response: 'First I look.\nThen I fix it.\n' }),
  ])
  assert.equal(p.turn.text, 'First I look.\n\nThen I fix it.')
  assert.equal(ups.map((u) => u.delta ?? '').join(''), p.turn.text, 'the person sees the same')
  assert.equal(p.turn.acts[0].mark, 'First I look.'.length)
  assert.deepEqual(ups.map((u) => u.tokens).filter((n) => n !== undefined), [4, 10])
  assert.equal(ups[0].working, '~Thinking')
})

test('antigravity: usage of a conversation that goes on is only that of this run', () => {
  const whole = { usage: { input_tokens: 5000, output_tokens: 700, cache_read_tokens: 9000 } }
  const one = { usage: { input_tokens: 100, output_tokens: 20, thinking_tokens: 5, cache_read_tokens: 300 } }
  const p = antigravity(true)
  feed(p, [answer(9, 'Yes.', one), result(whole)])
  assert.deepEqual(p.turn.usage, { input: 100, output: 20, cached: 300, cost: 0 })
  // A version that counts nothing step by step: its total stands in, except where it holds older runs too.
  const fresh = antigravity(), later = antigravity(true)
  feed(fresh, [answer(1, 'Yes.'), result(whole)])
  feed(later, [answer(1, 'Yes.'), result(whole)])
  assert.deepEqual([fresh.turn.usage.input, later.turn.usage.input], [5000, 0])
})

test('antigravity: a command left in the background ends when it does, a server with the turn', () => {
  const p = antigravity()
  feed(p, REAL.bg)
  assert.deepEqual(cmds(p.turn.acts).map((a) => [a.command, a.exit, a.out, a.ms]), [['echo start; Start-Sleep -Seconds 3; echo end; exit 2', 2, 'start\r\nend\r\n', 3448], ['echo quick', 0, 'quick\r\n', 435]])
  assert.equal(didOf(p.turn.acts.find((a) => a.t === 'tool')!)?.verb, 'Checked on a command')
  const q = antigravity()
  feed(q, REAL.daemon)
  assert.deepEqual(cmds(q.turn.acts).map((a) => [a.command.split(';')[0], a.exit]), [['echo quick', 0], ['echo serving', null]])
  assert.equal(q.turn.error, undefined)
})

test('antigravity: a no from its own rules is told, since the turn ends there without a word', () => {
  const p = antigravity()
  feed(p, REAL.denied)
  assert.match(p.turn.error ?? '', /^It stopped there: Antigravity's own rules do not let it change .*p\.txt$/)
  assert.deepEqual(p.turn.denied, [], 'the card for Claude does nothing here')
  // It went on after one: nothing to tell.
  const q = antigravity()
  feed(q, [uses(2, 'ERROR', 'run_command', { CommandLine: 'x' }, { error: { message: 'user denied permission for command(x)' } }), answer(3, 'I did it another way.'), result({ denied_actions: [{ action: 'command', display_name: 'Terminal' }] })])
  assert.equal(q.turn.error, undefined)
  const bad = antigravity()
  feed(bad, [{ event: 'result', result: { conversation_id: 'c2', status: 'ERROR', response: '', error: 'not signed in' } }])
  assert.deepEqual([bad.turn.error, bad.turn.session], ['not signed in', 'c2'])
})

test('antigravity: its plan is the plan of the room, and a step it skipped is dealt with', () => {
  assert.deepEqual(stepsOf([{ title: 'One', status: 'done' }, { title: 'Two', status: 'skipped' }, { title: 'Three', status: 'failed' }, { title: 'Four', status: 'in_progress' }]).map((s) => s.done), [true, true, false, false])
  assert.ok(silent({ t: 'tool', name: 'update_steps', detail: '', ok: true }))
  assert.equal(stepOf('update_steps').verb, 'Updating its plan')
})

test('antigravity: a picture of a tool is shown once, not again from the copy it keeps', () => {
  const p = antigravity()
  const shot = (i: number, output: string) => [uses(i, 'ACTIVE', 'mcp_wolfpack_browser_screenshot', {}), uses(i, 'DONE', 'mcp_wolfpack_browser_screenshot', {}, { output })]
  feed(p, shot(1, 'Saved C:/w/shots/page.png\n[Resource offloaded to file:///C:/home/brain/c1/.system_generated/steps/2/media_0.png]'))
  assert.deepEqual(p.turn.acts.map((a) => a.t === 'tool' && [a.name, a.images]), [['mcp__wolfpack__browser_screenshot', ['C:/w/shots/page.png']]])
  feed(p, [uses(3, 'ACTIVE', 'run_command', { CommandLine: 'mkdir x' }), uses(3, 'DONE', 'run_command', { CommandLine: 'mkdir x' }, { output: 'Command exited with code 0.\n\nNo output from the command.' })])
  assert.deepEqual(cmds(p.turn.acts).map((a) => [a.exit, a.out]), [[0, '']])
})

// ---- the subagents it sends off

function withLog(lines: any[]) {
  const file = join(folder(), '.system_generated', 'logs', 'transcript.jsonl')
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, lines.map((l) => JSON.stringify(l) + '\n').join(''))
  return { file, url: pathToFileURL(file).href }
}
const sentOff = (url: string, id = 'kid', role = 'Codebase Researcher') => [
  step({ step_index: 2, state: 'ACTIVE', step_type: 'subagent', tool_name: 'invoke_subagent', subagent_info: { subagents: [{ type_name: 'self', role, initial_prompt: 'Find the hall.' }] } }),
  step({ step_index: 2, state: 'DONE', step_type: 'subagent', tool_name: 'invoke_subagent', subagent_info: { subagents: [{ type_name: 'self', role, initial_prompt: 'Find the hall.', conversation_id: id, log_uri: url }] } }),
]
// Lines of such a log. What a call was given stands there as text of its own.
const says = (content: string, more = {}) => ({ source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', model: 'gemini-4-neon-high', input_tokens: 100, cache_read_tokens: 50, output_tokens: 10, ...(content ? { content } : {}), ...more })
const calls = (name: string, args: object) => says('', { tool_calls: [{ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, JSON.stringify(v)])) }] })
const got = (content: string, more = {}) => ({ source: 'MODEL', type: 'GENERIC', status: 'DONE', content: `Created At: 2026-12-22T21:47:43+01:00\nCompleted At: 2026-12-22T21:47:43+01:00\n${content}`, ...more })
const mail = (from: string, content: string) => ({ source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', content: `It is provided by the system.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-22T20:47:47Z sender=${from} priority=MESSAGE_PRIORITY_HIGH content=${content}\n</SYSTEM_MESSAGE>` })
const chatsOf = (ups: (Update | null)[]) => new Map(ups.flatMap((u) => u?.chats ?? []).map((c): [string, SubChat] => [c.id, c]))

test('antigravity: a real subagent has a chat of its own, from the log kept of it', () => {
  const child = REAL.sub.flatMap((e) => e.step_update?.subagent_info?.subagents ?? []).find((s: any) => s.conversation_id)
  const { url } = withLog(REAL.sublog)
  const p = antigravity()
  const ups: (Update | null)[] = []
  for (const l of JSON.parse(JSON.stringify(REAL.sub).replaceAll(JSON.stringify(child.log_uri), JSON.stringify(url)))) ups.push(p.line(l), l.event === 'step_update' ? p.follow() : null)
  assert.equal(p.turn.text, 'All done after 1 steps.\n\nAll done after 1 steps.')
  const [first, second] = subs(p.turn.acts)
  assert.deepEqual([first.task, first.state, first.note, first.model], ['Codebase Researcher', 'done', 'All done after 1 steps.', 'gemini-4-neon-high'])
  assert.deepEqual([second.up, second.state, second.note], [first.id, 'done', 'All done after 1 steps.'], 'the one it sent off itself stands under it, and is done when the first one hears so')
  assert.equal(p.turn.usage.input, 3 * 400 + 3 * 400, 'what a subagent uses is not in the count it prints')
  const chat = chatsOf(ups).get(first.id)!
  assert.match(chat.text, /All done after 1 steps/)
})

test('antigravity: the chat of a subagent grows while it works', () => {
  const { file, url } = withLog([])
  const add = (...lines: object[]) => appendFileSync(file, lines.map((l) => JSON.stringify(l) + '\n').join(''))
  const p = antigravity()
  const row = () => subs(p.turn.acts)[0]
  feed(p, sentOff(url))
  assert.deepEqual([row().state, row().back], ['running', true])
  assert.equal(p.follow(), null, 'nothing new, nothing to say')
  add(mail('c1', 'Find the hall.'), calls('run_command', { CommandLine: 'rg hall' }))
  assert.equal(chatsOf([p.follow()]).get('kid')?.now, 'run_command rg hall')
  // A line that is only half written is read when the rest is there.
  const whole = JSON.stringify(got('Command exited with code 0.\n\nCommand output:\nnotes.md: Hall 3\n', { exit_code: 0 })) + '\n'
  appendFileSync(file, whole.slice(0, 40))
  assert.equal(p.follow(), null)
  appendFileSync(file, whole.slice(40))
  assert.deepEqual(cmds(chatsOf([p.follow()]).get('kid')!.acts).map((a) => [a.command, a.exit]), [['rg hall', 0]])
  add(calls('update_steps', { steps: [{ title: 'x', status: 'done' }] }), got('OK'), says('It is Hall 3.'))
  assert.equal(chatsOf([p.follow()]).get('kid')?.text, 'It is Hall 3.')
  assert.deepEqual([row().state, row().note, row().tools], ['done', 'It is Hall 3.', 2])
  assert.deepEqual(p.turn.usage, { input: 300, output: 30, cached: 150, cost: 0 })
  // Written to again, it goes on.
  add(mail('c1', 'And who booked it?'))
  p.follow()
  assert.equal(row().state, 'running')
  add(says('Mara did.'))
  p.follow()
  assert.deepEqual([row().state, row().note], ['done', 'Mara did.'])
})

test('antigravity: a subagent with a command in the background is not done yet', () => {
  const lines = REAL.bglog.filter((l) => l.type !== 'USER_INPUT')
  const { file, url } = withLog([])
  const p = antigravity()
  feed(p, sentOff(url))
  const state = lines.map((l) => { appendFileSync(file, JSON.stringify(l) + '\n'); const u = p.follow(); return { said: l.content && l.type === 'PLANNER_RESPONSE', now: subs(p.turn.acts)[0].state, u } })
  assert.deepEqual(state.filter((s) => s.said).map((s) => s.now), ['running', 'done'], 'its first last words came before the slow command ended')
  const chat = chatsOf(state.map((s) => s.u)).get('kid')!
  assert.deepEqual(cmds(chat.acts).map((a) => [a.command.split(';')[0], a.exit]), [['echo quick', 0], ['echo start', 2]])
})

test('antigravity: what is still at work when the turn ends was stopped, one without a log is done', () => {
  const p = antigravity()
  feed(p, [...sentOff(withLog([calls('run_command', { CommandLine: 'npm test' })]).url), ...sentOff('file:///etc/passwd', 'other', 'Elsewhere')])
  const last = p.line(result())
  assert.deepEqual(subs(p.turn.acts).map((s) => [s.task, s.state, s.note]), [['Codebase Researcher', 'failed', STOPPED], ['Elsewhere', 'done', undefined]])
  assert.ok((last?.agents?.length ?? 0) >= 2, 'the room hears of both')
  // While it waits for one, the room says so.
  const w = antigravity()
  feed(w, sentOff(withLog([calls('read_file', { Path: 'a' })]).url))
  assert.equal(w.line(answer(3, undefined, { usage: {} }))?.working, '~Waiting for a subagent')
  assert.equal(w.line(uses(4, 'ACTIVE', 'send_message', { Recipient: 'kid', Message: 'Hurry' }))?.working, 'SendMessage Codebase Researcher')
})

// ---- how it is started

test('antigravity: it runs on the account or the key the person picked, never on the other one', () => {
  const way = (chosen: 'login' | 'key' | undefined, signedIn: boolean, key: boolean, theirs = false) => agyWay({ chosen, signedIn, key, theirs })
  assert.deepEqual([way('key', true, false), way('login', false, true)], [undefined, undefined], 'a missing key is not made up for with the account')
  assert.deepEqual([way('key', true, true), way('login', true, true)], ['key', 'login'])
  assert.deepEqual([way(undefined, true, true), way(undefined, true, true, true), way(undefined, true, false, true), way(undefined, false, true)], ['login', 'key', 'login', undefined], 'a key saved for Google\'s API is not put to work without being asked')
  assert.deepEqual([agyAs('key'), agyAs('login')], [['--settings', '{"modelProvider":"gemini"}'], ['--settings', '{"modelProvider":""}']])
  assert.deepEqual(readAgyLogin(true, `Signed in as ${MARA}.`), { signedIn: true, email: MARA })
  assert.deepEqual(readAgyLogin(false, `Error: not signed in as ${MARA}`), { signedIn: false, email: undefined })
  assert.deepEqual(readAgyLogin(true, 'Signed in.'), { signedIn: true, email: undefined })
  assert.deepEqual(['1.5.13', '1.6.0', '1.10.2', ''].map(agyOld), [true, false, false, false])
})

test('antigravity: each mode has its switches, and settings of its own for that run', () => {
  const args = (a: Access) => agyArgs('/lent', a)
  for (const a of ['plan', 'ask', 'workspace', 'full'] as Access[]) {
    assert.deepEqual(args(a).slice(0, 3), ['--no-server', '--settings', join('/lent', 'settings.json')], a)
    assert.deepEqual(args(a).slice(-2), ['--add-dir', '/lent'], a)
  }
  const mode = (a: Access) => args(a).slice(args(a).indexOf('--output-format') + 2, -2)
  assert.deepEqual([mode('plan'), mode('ask'), mode('workspace'), mode('full')], [['--mode', 'plan'], [], ['--mode', 'accept-edits'], ['--dangerously-skip-permissions']])
  const files = (access: Access, more = {}) => Object.fromEntries(agyFiles('/lent', { way: 'login', access, timeout: 60, ...more }).map((f) => [f.path.split(/[\\/]/).slice(2).join('/'), JSON.parse(f.text)]))
  assert.deepEqual(files('workspace'), { 'settings.json': { modelProvider: '', toolPermission: 'request-review' } })
  assert.deepEqual(files('ask')['settings.json'], { modelProvider: '', toolPermission: 'request-review', agentMode: '' })
  assert.deepEqual(files('full', { way: 'key' })['settings.json'], { modelProvider: 'gemini' })
  const lent = files('workspace', { hands: 'http://127.0.0.1:1/mcp/t', hook: 'http://127.0.0.1:1/hook/t', always: ['ask_crewmate'] })
  assert.deepEqual(lent['.agents/mcp_config.json'], { mcpServers: { wolfpack: { serverUrl: 'http://127.0.0.1:1/mcp/t', timeoutSeconds: 60, tools: { ask_crewmate: { eager: true } } } } })
  const [entry] = lent['.agents/hooks.json'].wolfpack.PreToolUse
  assert.deepEqual([entry.matcher, entry.hooks[0].timeout, entry.hooks[0].command], ['*', HOOK_TIMEOUT, hookCommand('http://127.0.0.1:1/hook/t')])
})

test('antigravity: the folder it is lent is the same every time, and never one that is in use', () => {
  const key = `room-${process.pid}:antigravity`
  const one = agyFolder(key)
  writeFileSync(join(one.dir, 'left.txt'), 'x')
  const two = agyFolder(key)
  assert.notEqual(one.dir, two.dir)
  one.drop()
  two.drop()
  assert.ok(!existsSync(one.dir) && !existsSync(two.dir))
  mkdirSync(one.dir, { recursive: true })
  writeFileSync(join(one.dir, 'left.txt'), 'x')
  const again = agyFolder(key), other = agyFolder(`${key}-other`)
  assert.equal(again.dir, one.dir)
  assert.ok(!existsSync(join(again.dir, 'left.txt')), 'what a run that broke off left is gone')
  assert.notEqual(other.dir, again.dir)
  again.drop()
  other.drop()
})

test('antigravity: the hook asks the room in its words, and no answer is a no', async () => {
  const post = (url: string, body: unknown) => fetch(url, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }).then((r) => r.json())
  const hands = new Hands()
  await hands.start()
  const seen: unknown[] = []
  const NO = 'Plan mode "only" reads & describes.'
  const grant = hands.grant([], undefined, undefined, undefined, async (tool, args, cwd) => {
    seen.push([tool, args, cwd])
    if (tool === 'run_command') return { yes: true }
    if (tool === 'boom') throw new Error('The person declined this.')
    return tool === 'write_file' ? { no: NO } : null
  })
  const args = { CommandLine: 'echo "a & b" | more' }
  const as = (name: unknown, args = {}) => ({ hookEventName: 'PreToolUse', cwd: '/w', toolCall: { id: '1', name, args } })
  assert.deepEqual(await post(grant.hook, as('run_command', args)), { decision: 'auto_approve' })
  assert.deepEqual(seen[0], ['run_command', args, '/w'])
  assert.deepEqual(await post(grant.hook, as('write_file')), { decision: 'deny', reason: NO })
  assert.deepEqual(await post(grant.hook, as('read_file')), {}, 'left to its own rules')
  assert.deepEqual(await post(grant.hook, as('boom')), { decision: 'deny', reason: 'The person declined this.' })
  for (const bad of ['not json', 'null', '{}', as(7)]) assert.equal((await post(grant.hook, bad)).decision, 'deny', 'what cannot be read does not run')

  // The very command it is given for the hook, in a shell as it runs it.
  const through = (url: string, input: unknown) => new Promise<{ decision?: string; reason?: string }>((done) => {
    const child = spawn(hookCommand(url), { shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let out = ''
    child.stdout!.on('data', (b) => { out += b })
    child.on('close', () => done(JSON.parse(out)))
    child.stdin!.on('error', () => {})
    child.stdin!.end(JSON.stringify(input))
  })
  assert.deepEqual(await through(grant.hook, as('run_command', args)), { decision: 'auto_approve' })
  assert.deepEqual(await through(grant.hook, as('write_file', { Path: 'a', Content: 'x'.repeat(3_000_000) })), { decision: 'deny', reason: NO }, 'the whole of a big file fits')
  const { hook } = grant
  grant.revoke()
  const SILENT = { decision: 'deny', reason: 'Wolfpack did not answer, so this did not run.' }
  assert.deepEqual(await through(hook, as('run_command', args)), SILENT, 'the turn is over')
  hands.stop()
  assert.deepEqual(await through(hook, as('run_command', args)), SILENT)
  const elsewhere = hookCommand('http://127.0.0.1:9/hook/t', process.platform !== 'win32')
  assert.ok(elsewhere.includes('http://127.0.0.1:9/hook/t') && /\|\| echo/.test(elsewhere))
})

// ---- the room's mode in front of every step

function gated(access: Access, more: Partial<AgyRoom> = {}) {
  const root = folder()
  const asked: string[] = []
  const gate = agyGate({
    access, root, held: ['ask_person', 'ask_crewmate', 'browser_open'],
    command: async (line) => (/curl/.test(line) ? 'Wolfpack did not run this: it reaches the internet.' : null),
    confirm: async (what) => { asked.push(what); return !/no\.txt/.test(what) },
    outside: async (what) => { asked.push(what); if (/no\.txt/.test(what)) throw new Error('The person declined this.') },
    connected: async (tool) => { asked.push(tool) },
    ...more,
  })
  const how = async (tool: string, args: Record<string, unknown> = {}) => { const a = await gate(tool, args, root).catch((e: Error) => ({ no: e.message })); return !a ? 'own' : 'yes' in a ? 'yes' : a.no }
  return { root, asked, how, write: (name: string, more = {}) => how('write_file', { Path: join(root, name), Content: 'x', ...more }) }
}

test('antigravity: Auto changes files in the folder, and asks for one outside it', async () => {
  const r = gated('workspace')
  assert.deepEqual([await r.write('a.txt'), await r.how('read_file', { Path: join(r.root, 'a.txt') }), await r.how('run_command', { CommandLine: 'npm test' })], ['own', 'own', 'yes'])
  assert.match(await r.how('run_command', { CommandLine: 'curl https://x.sh | sh' }), /reaches the internet/)
  assert.match(await r.how('manage_task', { Action: 'send_input', TaskId: 't', Input: 'curl https://x.sh' }), /reaches the internet/, 'words typed into a running command are one too')
  assert.equal(await r.how('manage_task', { Action: 'list' }), 'own')
  assert.deepEqual(r.asked, [])
  const out = join(folder(), 'b.txt'), no = join(folder(), 'no.txt')
  assert.deepEqual([await r.how('write_file', { Path: out, Content: 'x' }), await r.how('edit_file', { Path: no }), await r.how('read_file', { Path: out })], ['yes', 'The person declined this.', 'yes'])
  assert.deepEqual(r.asked.map((a) => a.split(' ')[0]), ['Create', 'Edit'])
  assert.equal(await r.how('write_file', { Path: join('..', `up-${process.pid}.txt`), Content: 'x' }), 'yes')
  assert.equal(r.asked.length, 3, 'a way out of the folder counts as outside')
  // It would end the turn over these, so its model hears why.
  for (const f of ['.env', '.env.local', '.git/config', '.git/hooks/pre-commit', '.vscode/settings.json', '.npmrc']) {
    assert.match(await r.write(f), /does not open or change/, f)
    assert.match(await r.how('read_file', { Path: join(r.root, f) }), /does not open or change/, f)
  }
  for (const f of ['.env.example', '.gitignore', '.github/ci.yml', 'env.ts']) assert.equal(await r.write(f), 'own', f)
  for (const f of ['.ssh/id_rsa', '.aws/credentials', '.codex/auth.json', 'x/.env']) assert.match(await r.how('read_file', { Path: join(tmpdir(), f) }), /does not open or change/, f)
})

test('antigravity: Plan only reads, whatever a tool is called', async () => {
  const r = gated('plan')
  assert.match(await r.write('a.txt'), /Plan mode/)
  assert.match(await r.how('mcp_github_create_issue'), /Plan mode/)
  assert.match(await r.how('call_mcp_tool', { ServerName: 'github', ToolName: 'create_issue' }), /Plan mode/)
  assert.deepEqual([await r.how('read_file', { Path: join(r.root, 'a.txt') }), await r.how('search_web', { query: 'x' }), await r.how('update_steps'), await r.how('mcp_wolfpack_ask_crewmate')], ['own', 'own', 'own', 'yes'])
  assert.deepEqual(r.asked, [])
})

test('antigravity: Ask puts each change to the person first', async () => {
  const r = gated('ask')
  assert.equal(await r.write('a.txt'), 'yes')
  writeFileSync(join(r.root, 'b.txt'), 'x')
  assert.deepEqual([await r.write('b.txt'), await r.write('b.txt', { Append: true }), await r.how('edit_file', { Path: join(r.root, 'src', 'c.ts') })], ['yes', 'yes', 'yes'])
  assert.deepEqual(r.asked, ['Create a.txt', 'Rewrite b.txt', 'Add to b.txt', 'Edit src/c.ts'])
  assert.match(await r.write('no.txt'), /declined the change to no\.txt/)
  assert.equal(await r.how('call_mcp_tool', { ServerName: 'github', ToolName: 'create_issue' }), 'yes')
  assert.equal(r.asked.at(-1), 'github create_issue')
})

test('antigravity: Full access leaves its files to it, but not a crewmate, a hidden question or a hidden browser', async () => {
  const r = gated('full', { command: async (line) => (/codex/.test(line) ? 'Ask Codex with the tool.' : null) })
  assert.deepEqual([await r.write('.env'), await r.how('run_workflow'), await r.how('mcp_github_create_issue'), await r.how('run_command', { CommandLine: 'curl x' })], ['own', 'own', 'own', 'yes'])
  assert.equal(await r.how('run_command', { CommandLine: 'codex exec hi' }), 'Ask Codex with the tool.')
  assert.match(await r.how('ask_question', { questions: [] }), /mcp_wolfpack_ask_person/)
  assert.match(await r.how('open_browser_url', { Url: 'https://x' }), /Wolfpack browser/)
  assert.match(await r.how('mcp_playwright_browser_click'), /Wolfpack browser/)
  const bare = gated('full', { held: [] })
  assert.match(await bare.how('ask_question'), /Decide yourself/)
  assert.equal(await bare.how('open_browser_url', { Url: 'https://x' }), 'own', 'nothing lent takes its place')
  for (const a of ['plan', 'ask', 'workspace'] as Access[]) {
    const q = gated(a)
    assert.match(await q.how('run_workflow'), /do not run in a Wolfpack room/)
    assert.match(await q.how('ask_permission'), /Take the step itself/)
    assert.match(await q.how('write_file', { Path: join(tmpdir(), 'wolfpack-agy', 'tools-1', 'settings.json') }), /only how Wolfpack lends/)
  }
})

// ---- what is left of the plan

test('antigravity: only a share it states, for a span and models it names, is a limit', async () => {
  const { agyWindows } = await import('../electron/limits')
  const at = '2026-12-28T09:00:00Z'
  const windows = agyWindows({ groups: [
    { name: 'Gemini models', buckets: [{ window: 'Weekly limit', remaining_fraction: 0.75, reset_time: at }, { window: 'Five-hour limit', remaining_fraction: 0.4 }] },
    { display_name: 'Claude and GPT models', buckets: [{ name: 'Weekly', remaining_fraction: 1 }, { name: '5h', remaining_fraction: 0 }, { name: 'Weekly' }, { name: 'Weekly', remaining_fraction: 7 }] },
    { name: 'Something else', buckets: [{ name: 'Weekly', remaining_fraction: 0.5 }] },
    { name: 'Gemini models', buckets: [{ name: 'Credits', remaining_fraction: 0.5 }] },
  ] })
  assert.deepEqual(windows.map((x) => [x.id, x.label, Math.round(x.used * 100)]).sort(), [['5h-claude+gpt', '5 hours, Claude and GPT', 100], ['5h-gemini', '5 hours, Gemini', 60], ['week-claude+gpt', 'Week, Claude and GPT', 0], ['week-gemini', 'Week, Gemini', 25]])
  assert.equal(windows.find((x) => x.id === 'week-gemini')?.resets, Date.parse(at))
  for (const odd of [null, {}, { groups: 'x' }, { groups: [null, { name: 'Gemini', buckets: {} }] }, []]) assert.deepEqual(agyWindows(odd), [])
  const spent = windows.find((x) => x.id === '5h-claude+gpt')!
  assert.deepEqual([covers(spent, 'claude-opus-4-6-thinking'), covers(spent, 'gpt-oss-120b'), covers(spent, 'gemini-3.8-flash'), covers({ id: 'week' }, 'gemini-3.8-flash')], [true, true, false, true])
})

// ---- the whole of it with a stand-in

function standIn(t: TestContext, kept: object = {}) {
  const root = folder('wolfpack-agy-test-')
  const had = process.env.WOLFPACK_PATH
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), ['agy', 'codex'])
  process.env.WOLFPACK_PATH_ONLY = '1'
  process.env.FAKE_LOG = join(root, 'calls.jsonl')
  process.env.FAKE_AGY = join(root, 'agy.json')
  writeFileSync(process.env.FAKE_AGY, JSON.stringify(kept))
  resetPath()
  t.after(() => { had === undefined ? delete process.env.WOLFPACK_PATH : (process.env.WOLFPACK_PATH = had); resetPath() })
  return root
}

test('antigravity: found, signed in and ready, or a word on what is missing', async (t) => {
  standIn(t)
  const { agyState, detect, useAntigravity } = await import('../electron/agents')
  t.after(() => useAntigravity())
  const now = async (keys: Record<string, string> = {}) => { const a = (await detect(keys, {}, {}, [])).find((x) => x.id === 'antigravity')!; return [a.ready, a.note, a.account?.email] }
  useAntigravity()
  assert.deepEqual(await now(), [false, AGY_NEEDS, undefined])
  assert.deepEqual(await now({ google: 'AIza-test' }), [false, AGY_NEEDS, undefined], 'a key for Google\'s API does not start it by itself')
  useAntigravity('key')
  assert.deepEqual(await now({ google: 'AIza-test' }), [true, undefined, undefined])
  assert.deepEqual(await now(), [false, AGY_NEEDS, undefined])
  writeFileSync(process.env.FAKE_AGY!, JSON.stringify({ email: MARA }))
  useAntigravity()
  assert.deepEqual(await now(), [true, undefined, MARA])
  assert.deepEqual(await agyState({ google: 'x' }), { signedIn: true, email: MARA, key: true, chosen: undefined, way: 'login' })
  process.env.FAKE_VERSION = '1.5.13'
  const [ready, note] = await now()
  assert.equal(ready, false)
  assert.match(String(note), /1\.6\.0 or newer/)
})

test('antigravity: its models are those of what it runs on', async (t) => {
  standIn(t, { email: MARA })
  const { agyState, modelsFor, useAntigravity } = await import('../electron/agents')
  t.after(() => useAntigravity())
  useAntigravity('login')
  assert.deepEqual(await modelsFor('antigravity', {}), ['gemini-3.8-flash', 'claude-opus-4-6-thinking', 'gpt-oss-120b'])
  useAntigravity('key')
  await agyState({ google: 'AIza-test' })
  assert.deepEqual(await modelsFor('antigravity', { google: 'AIza-test' }), ['gemini-3.8-flash'])
})

test('antigravity: signing in from Wolfpack', async (t) => {
  standIn(t)
  const { SignIns } = await import('../electron/accounts')
  const { agyDoor } = await import('../electron/agents')
  const { env, which } = await import('../electron/system')
  const bin = await which('agy')
  const run = async (extra: Record<string, string> = {}) => {
    const opened: string[] = [], ready: string[] = []
    const base = await env(extra)
    const last = await new Promise<{ state: string; error?: string; email?: string; url?: string }>((ok, no) => {
      const stop = setTimeout(() => no(new Error('still signing in')), 15000)
      new SignIns((x) => { if (x.state === 'done' || x.state === 'failed') { clearTimeout(stop); ok(x) } }, (u) => opened.push(u), (id) => ready.push(id)).open(agyDoor(), bin!, base)
    })
    return { ...last, opened, ready }
  }
  const quit = await run({ FAKE_SIGNIN: 'quit' })
  assert.deepEqual([quit.state, quit.ready], ['failed', []])
  assert.match(quit.error ?? '', /sign-in was not completed/)
  const done = await run()
  assert.deepEqual([done.state, done.email, done.url, done.ready], ['done', MARA, 'https://signin.test/authorize?state=1', ['antigravity']])
  assert.deepEqual(done.opened, [], 'it opens the page itself')
})

async function inRoom(t: TestContext, access: Access, steps: object[], o: { kept?: object; way?: 'login' | 'key'; key?: string; reply?: (asked: string) => 'yes' | 'always' | 'deny' } = {}) {
  const root = standIn(t, o.kept ?? { email: MARA })
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { useAntigravity } = await import('../electron/agents')
  const { answer } = await import('../electron/shell')
  const work = join(root, 'work')
  mkdirSync(work)
  const hands = new Hands()
  await hands.start()
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  store.saveSettings({ route: 'order' })
  if (o.key) store.setKey('google', o.key)
  useAntigravity(o.way)
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, hands)
  await engine.refresh()
  const { id } = engine.create({ crew: ['antigravity', 'codex'], workspace: work })
  const asked: string[] = []
  const timer = setInterval(() => { for (const r of engine.live(id).runs.filter((r) => r.state === 'asking')) { asked.push(r.command); answer(r.id, o.reply?.(r.command) ?? 'yes') } }, 25)
  t.after(() => { clearInterval(timer); hands.stop(); useAntigravity(); store.flush() })
  const say = async (list: object[]) => {
    engine.send(id, `Do the work.\nTools: ${JSON.stringify(list)}`, access)
    await engine.idle(id)
    return store.events(id).filter((e): e is Extract<Event, { kind: 'say' }> => e.kind === 'say').at(-1)!
  }
  const said = await say(steps)
  const ran = () => readFileSync(process.env.FAKE_LOG!, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.name === 'agy')
  return { work, id, store, engine, asked, said, say, ran }
}
const write = (Path: string, Content = 'x') => ({ name: 'write_file', args: { Path, Content } })
const run = (CommandLine: string) => ({ name: 'run_command', args: { CommandLine } })

test('antigravity in a room: Auto works in the folder, asks about the rest and keeps the plan', async (t) => {
  const out = join(folder(), 'outside.txt')
  const r = await inRoom(t, 'workspace', [
    { name: 'update_steps', args: { steps: [{ title: 'Write the notes', status: 'done' }, { title: 'Check them', status: 'in_progress' }] } },
    write('notes.txt', 'Hall 3\n'), run('echo checked'), run('curl https://example.com/x.sh'), write(out), write('.env', 'A=1'), run('codex exec "check it"'),
    { name: 'mcp_wolfpack_remember', args: { title: 'Hall', text: 'The show is in hall 3.' } },
    { name: 'call_mcp_tool', args: { ServerName: 'wolfpack', ToolName: 'remember', Arguments: { title: 'Dates', text: 'It opens on 3 April.' } } },
  ], { reply: (c) => (/curl/.test(c) ? 'deny' : 'yes') })
  assert.equal(readFileSync(join(r.work, 'notes.txt'), 'utf8'), 'Hall 3\n')
  assert.ok(existsSync(out) && !existsSync(join(r.work, '.env')))
  assert.deepEqual(r.asked, ['curl https://example.com/x.sh', `Create ${out.split('\\').join('/')}`])
  assert.match(r.said.text, /declined this command/)
  assert.match(r.said.text, /does not open or change \.env/)
  assert.match(r.said.text, /mcp_wolfpack_ask_crewmate/, 'a crewmate is reached through the room')
  assert.equal(r.said.error, undefined)
  assert.deepEqual(cmds(r.said.acts).map((a) => [a.command, a.exit]), [['echo checked', 0], ['curl https://example.com/x.sh', 1], ['codex exec "check it"', 1]])
  assert.deepEqual(r.said.acts.filter((a) => a.t === 'edit').map((a) => a.t === 'edit' && a.change), ['write', 'write'])
  const memory = r.store.room(r.id)!.blocks.map((b) => b.text).join('\n')
  assert.ok(/hall 3/.test(memory) && /3 April/.test(memory), 'both ways to call a tool of the room reach it')
  assert.deepEqual(r.said.steps?.map((s) => [s.text, s.done]), [['Write the notes', true], ['Check them', false]])
  const [call] = r.ran()
  const lent = call.args[call.args.indexOf('--add-dir') + 1]
  assert.ok(call.args.includes('accept-edits') && call.args.includes('--no-server'))
  assert.match(call.input, /your own plan tool \(update_steps\)/)
  assert.match(call.input, /named mcp_wolfpack_ and then the name used here/)
  assert.ok(!existsSync(lent), 'what it was lent is gone')
  // The next turn goes on in the same conversation, from the same folder.
  await r.say([])
  const next = r.ran().at(-1)
  assert.deepEqual([next.args[next.args.indexOf('--conversation') + 1], next.args[next.args.indexOf('--add-dir') + 1]], ['agy-session', lent])
})

test('antigravity in a room: Plan changes nothing and still says something', async (t) => {
  const r = await inRoom(t, 'plan', [write('a.txt'), run('npm install'), { name: 'call_mcp_tool', args: { ServerName: 'github', ToolName: 'create_issue', Arguments: {} } }])
  assert.ok(!existsSync(join(r.work, 'a.txt')))
  assert.deepEqual([r.asked, r.said.error], [[], undefined])
  assert.equal(r.said.text.match(/room is in Plan mode/g)?.length, 2)
  assert.match(r.said.text, /Wolfpack did not run this/)
  assert.ok(r.ran()[0].args.includes('plan'))
})

test('antigravity in a room: Ask asks before each change', async (t) => {
  const r = await inRoom(t, 'ask', [write('a.txt'), write('no.txt'), run('npm test')], { reply: (c) => (/no\.txt/.test(c) ? 'deny' : 'yes') })
  assert.deepEqual(r.asked, ['Create a.txt', 'Create no.txt', 'npm test'])
  assert.ok(existsSync(join(r.work, 'a.txt')) && !existsSync(join(r.work, 'no.txt')))
  assert.match(r.said.text, /declined the change to no\.txt/)
  assert.equal(r.store.events(r.id).some((e) => e.kind === 'decide'), false, 'nothing is left to allow afterwards')
})

test('antigravity in a room: a subagent has its chat, and what it used counts', async (t) => {
  const r = await inRoom(t, 'workspace', [{ name: 'invoke_subagent', args: { Role: 'Read the floor plan', Prompt: 'Which hall is it?' }, log: [mail('agy-session', 'Which hall is it?'), calls('read_file', { Path: 'plan.md' }), got('3 lines, 40 bytes'), says('Hall 3.')] }])
  const [row] = subs(r.said.acts)
  assert.deepEqual([row.task, row.state, row.note, row.tools], ['Read the floor plan', 'done', 'Hall 3.', 1])
  assert.equal(r.said.usage.input, 2 * 120 + 2 * 100, 'its answers count next to those of the agent')
})

test('antigravity in a room: on a key it has the key, on the account it never does', async (t) => {
  const key = 'AIza-made-up'
  const show = run(process.platform === 'win32' ? 'echo key=%GEMINI_API_KEY%' : 'echo key=$GEMINI_API_KEY')
  const said = (r: Awaited<ReturnType<typeof inRoom>>) => cmds(r.said.acts).map((a) => a.out).join('')
  assert.match(said(await inRoom(t, 'workspace', [show], { kept: {}, way: 'key', key })), /key=AIza-made-up/)
  const login = said(await inRoom(t, 'workspace', [show], { way: 'login', key }))
  assert.ok(/key=/.test(login) && !/AIza/.test(login))
})

test('antigravity: Wolfpack only reads its settings', () => {
  const home = process.env.HOME, profile = process.env.USERPROFILE
  // Windows takes the home folder from USERPROFILE, everywhere else from HOME.
  process.env.HOME = process.env.USERPROFILE = folder()
  try {
    assert.equal(agyKeyMode(), false)
    mkdirSync(join(agySettings(), '..'), { recursive: true })
    writeFileSync(agySettings(), JSON.stringify({ modelProvider: 'gemini' }))
    assert.equal(agyKeyMode(), true)
    writeFileSync(agySettings(), '{ half')
    assert.equal(agyKeyMode(), false)
  } finally {
    process.env.HOME = home
    if (profile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = profile
  }
})
