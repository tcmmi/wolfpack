// Connected tools behind a script (electron/room/scripts.ts). The window a script runs in is
// tested by test/sandbox.ts.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { toAct } from '../electron/agents/parse'
import type { Tool } from '../electron/hands'
import { protocol } from '../electron/room/context'
import { find, savedScripts, scripted, signature, typed, Vault, type Run, type Runner, type Scripting } from '../electron/room/scripts'
import { ask } from '../electron/shell'
import { didOf, sentence } from '../shared/steps'
import type { RoomMeta } from '../shared/types'

const tool = (name: string, more: Partial<Tool> = {}): Tool => ({ name, description: name, input: {}, server: name.split('_')[0], run: async () => 'ok', ...more })
const folder = () => mkdtempSync(join(tmpdir(), 'wolfpack-scripts-'))
// A runner that does what the given function does with the run it is handed, in place of a window.
const runner = (f: (r: Run) => Promise<string>): Runner => ({ run: async (r) => { try { return { ok: true, value: await f(r), logs: [] } } catch (e) { return { ok: false, value: '', logs: ['before'], error: (e as Error).message } } } })
const made = (tools: Tool[], run: (r: Run) => Promise<string>, more: Partial<Scripting> = {}) => {
  const kept: number[] = []
  const out = scripted(tools, { runner: runner(run), saved: savedScripts(folder(), '/w'), signal: new AbortController().signal, kept: (n) => kept.push(n), ...more })
  const by = (name: string) => out.find((t) => t.name === name)!
  return { out, kept, by, script: (args: object) => by('run_script').run({ code: 'return 1', ...args }) as Promise<string> }
}

test('scripts: what a tool takes is said in TypeScript', () => {
  assert.equal(typed({ type: 'string', enum: ['open', 'closed'] }), '"open" | "closed"')
  assert.equal(typed({ type: 'array', items: { anyOf: [{ type: 'integer' }, { type: 'null' }] } }), '(number | null)[]')
  assert.equal(typed({ type: 'object', properties: { 'per page': { type: 'number' }, q: { type: 'string' } }, required: ['q'] }), '{ "per page"?: number; q: string }')
  const text = signature(tool('github_list-issues', { description: 'GitHub: List issues.\nOf a repository.', schema: { type: 'object', properties: { repo: { type: 'string', description: 'owner/name' }, labels: { type: 'array', items: { type: 'string' } } }, required: ['repo'] } }))
  assert.equal(text, '// GitHub: List issues. Of a repository.\ntools.github_list_issues(args: {\n  repo: string // owner/name\n  labels?: string[]\n})')
})

test('scripts: finding tools by name, by words and by server', () => {
  const tools = [tool('github_create_issue', { description: 'GitHub: Open a new issue' }), tool('github_list_issues', { description: 'GitHub: List issues' }), tool('exa_web_search', { description: 'Exa: Search the web' }), tool('browser_open', { server: undefined, description: 'Open a page' })]
  assert.match(find('github_create_issue', tools, {}), /^\/\/ GitHub: Open a new issue\ntools\.github_create_issue\(args: \{\}\)$/)
  assert.match(find('search the web', tools, {}), /tools\.exa_web_search/)
  const server = find('github', tools, {})
  assert.match(server, /Ask for the ones you need by name[\s\S]*github: create_issue, list_issues/)
  assert.doesNotMatch(server, /exa|No tool matches/)
  assert.match(find('', tools, {}), /github: create_issue, list_issues\nexa: web_search/)
  assert.match(find('nothing-like-it', tools, {}), /No tool matches those words/)
  const saved = { open_bugs: { about: 'Count open bugs', code: 'return 1', at: 1 } }
  assert.match(find('bugs', tools, saved), /scripts\.open_bugs: Count open bugs/)
  assert.match(find('open_bugs', tools, saved), /scripts\.open_bugs, its code:\nreturn 1/)
})

test('scripts: emails and phone numbers become placeholders and back', () => {
  const vault = new Vault()
  const hidden = vault.hide('Ann <ann.lee+x@mail.example.co.uk> +44 20 7946 0958, again ann.lee+x@mail.example.co.uk, office (555) 123-4567 or 555.123.4567.')
  const said = /^Ann <(\[EMAIL_\d+\])> (\[PHONE_\d+\]), again \1, office (\[PHONE_\d+\]) or (\[PHONE_\d+\])\.$/.exec(hidden)
  assert.ok(said, hidden)
  const [, email, phone] = said
  assert.deepEqual(vault.show({ to: email, call: [phone], n: 2 }), { to: 'ann.lee+x@mail.example.co.uk', call: ['+44 20 7946 0958'], n: 2 })
  assert.equal(vault.fill(`m.from === '${email}' || x === '[EMAIL_1]'`), "m.from === 'ann.lee+x@mail.example.co.uk' || x === '[EMAIL_1]'")
  // One from before a restart never stands for what the new vault holds.
  const next = new Vault()
  next.hide('bo@example.org')
  assert.throws(() => next.show(email), /stands for nothing here/)
  // What is no address or number stays.
  const plain = 'icon@2x.png, @types/node, git@v2, 2026-12-26, 1234567890, v1.2.3-4567, +12 files, 192.168.100.200'
  assert.equal(vault.hide(plain), plain)
  assert.throws(() => vault.show('[EMAIL_1]'), /stands for nothing here/)
})

test('scripts: only connected tools go behind run_script', async () => {
  const browser = tool('browser_open', { server: undefined })
  const ask = tool('ask_person', { server: undefined })
  assert.deepEqual(scripted([ask, browser], {} as Scripting), [ask, browser], 'nothing connected, nothing changes')
  const { out } = made([ask, browser, tool('github_list_issues'), tool('exa_web_search')], async () => '')
  assert.deepEqual(out.map((t) => t.name), ['ask_person', 'browser_open', 'find_tools', 'run_script'])
  assert.ok(out.slice(2).every((t) => t.always), 'both are on the list from the start')
  // With few tools their arguments are given at once; with many, their names or only their servers,
  // so no description is cut short by the agent.
  const few = made([tool('github_list_issues')], async () => '')
  assert.match(few.by('run_script').description, /tools\.github_list_issues\(args: \{\}\)/)
  const many = made(Array.from({ length: 160 }, (_, i) => tool(`server${i % 8}_a_tool_with_a_long_name_${i}`, { description: 'x'.repeat(300) })), async () => '')
  for (const t of many.out) assert.ok(t.description.length <= 2000, `${t.name}: ${t.description.length}`)
  assert.match(many.by('find_tools').description, /server0 \(20\), server1 \(20\)/)
  assert.doesNotMatch(many.by('run_script').description, /tools\.server/)
})

test('scripts: a script calls the tools, and only what it returns comes back', async () => {
  const seen: unknown[] = []
  const big = tool('github_list_issues', { run: async (args, whole) => { seen.push([args, whole]); return 'x'.repeat(10_000) } })
  const { script, kept } = made([big, tool('exa_web_search')], async ({ call, names }) => {
    assert.deepEqual(names, ['exa_web_search', 'github_list_issues'])
    await call('github_list_issues', { repo: 'acme/site' })
    await call('github_list_issues', null)
    await call('exa_web_search', { query: 'q' })
    return '2 open'
  })
  assert.equal(await script({}), '2 open\n\n[3 calls: github_list_issues ×2, exa_web_search]')
  assert.deepEqual(seen, [[{ repo: 'acme/site' }, true], [{}, true]])
  assert.deepEqual(kept, [20_002 - '2 open'.length])
})

test('scripts: a failure says why, with what was logged and called', async () => {
  const { script, kept } = made([tool('github_list_issues', { run: async () => { throw new Error('Bad credentials') } })], async ({ call }) => call('github_list_issues', {}))
  await assert.rejects(script({}), /^Error: Bad credentials\n\nLogged before that:\nbefore\n\n\[1 call: github_list_issues\]$/)
  assert.deepEqual(kept, [])
  await assert.rejects(script({ code: '  ' }), /code is required/)
  await assert.rejects(script({ save: 'not a name' }), /save takes a short name/)
})

test('scripts: one that worked is kept for the folder, and one that did not is not', async () => {
  const data = folder()
  const saved = savedScripts(data, '/w')
  const given: Record<string, string>[] = []
  const run = (f: (r: Run) => Promise<string>) => made([tool('github_list_issues')], async (r) => { given.push(r.scripts); return f(r) }, { saved })

  assert.equal(await run(async () => 'done').script({ save: 'open_bugs', description: 'Count open bugs' }), 'done\n\n[Saved as scripts.open_bugs.]')
  await run(async () => 'again').script({ code: 'return 2' })
  assert.deepEqual(given.at(-1), { open_bugs: 'return 1' })
  assert.match(await run(async () => '').by('find_tools').run({ query: 'bugs' }) as string, /scripts\.open_bugs: Count open bugs/)
  // One in which a call it did not wait for failed, which the window says, is not kept.
  const early = scripted([tool('github_list_issues')], { runner: { run: async () => ({ ok: true, value: '', logs: ['Unhandled: No such issue'], missed: true }) }, saved, signal: new AbortController().signal, kept: () => {} })
  assert.match(await early.at(-1)!.run({ code: 'return 1', save: 'close_one' }) as string, /Not saved: something it did not wait for failed/)
  // Nor is one with a placeholder in it, which would stand for nothing later.
  assert.match(await run(async () => 'ok').script({ code: "return '[EMAIL_123456]'", save: 'to_bo' }), /Not saved: it has a placeholder/)
  assert.deepEqual(Object.keys(saved.all()), ['open_bugs'])
  // Another folder has its own, and a file that cannot be read is left alone.
  assert.deepEqual(savedScripts(data, '/other').all(), {})
  const file = join(data, 'scripts', readdirSync(join(data, 'scripts'))[0])
  writeFileSync(file, '{ broken')
  assert.match(await run(async () => 'ok').script({ save: 'open_bugs' }), /Not saved: /)
  assert.equal(readFileSync(file, 'utf8'), '{ broken')
})

test('scripts: calls run one at a time where each may ask, and a script has a limit', async () => {
  let now = 0, most = 0
  const slow = tool('github_list_issues', { run: async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; return '' } })
  const all = async ({ call }: Run) => { await Promise.all(Array.from({ length: 20 }, () => call('github_list_issues', {}))); return '' }
  await made([slow], all, { one: true }).script({})
  assert.equal(most, 1)
  most = 0
  await made([slow], all).script({})
  assert.equal(most, 8)
  const { script } = made([tool('github_list_issues')], async ({ call }) => { for (;;) await call('github_list_issues', {}) })
  await assert.rejects(script({}), /may call tools 500 times/)
})

test('scripts: nothing is asked or called once the script or the turn is over', async () => {
  const answers: string[] = []
  let asked = 0
  // A tool that asks the person first, as the connected ones do in Ask mode.
  const gated = tool('github_close_issue', { run: async () => { const a = await ask(`script-${++asked}`); answers.push(a); if (a === 'deny') throw new Error('Declined'); return 'closed' } })
  // The window gave up on the script, as at its time limit, while a question was open.
  const left: Runner = { run: async ({ call }) => { for (const _ of [1, 2]) call('github_close_issue', {}).catch(() => {}); return { ok: false, value: '', logs: [], error: 'The script was stopped after 14 minutes.' } } }
  await assert.rejects(made([gated], async () => '', { runner: left, one: true }).script({}), /14 minutes/)
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual([answers, asked], [['deny'], 1], 'the question went with the script, and the next call asked nothing')

  // The turn ends, as at Stop, while the script is still waiting.
  const turn = new AbortController()
  let ended: string[] = []
  const waits: Runner = { run: async ({ call }) => { ended = (await Promise.allSettled([call('github_close_issue', {}), call('github_close_issue', {})])).map((x) => (x.status === 'rejected' ? x.reason.message : x.value)); return { ok: true, value: '', logs: [] } } }
  setTimeout(() => turn.abort(), 10)
  await made([gated], async () => '', { runner: waits, one: true, signal: turn.signal }).script({})
  assert.deepEqual(ended, ['Declined', 'The script has ended.'])
  assert.deepEqual([answers, asked], [['deny', 'deny'], 2])
})

test('scripts: placeholders stand for the real values towards the tools only', async () => {
  const sent: unknown[] = []
  const mail = tool('gmail_find', { run: async () => 'from bo@example.org' })
  const post = tool('gmail_send', { run: async (a) => { sent.push(a); return 'sent' } })
  const typed_: unknown[] = []
  const browser = tool('browser_type', { server: undefined, run: async (a) => { typed_.push(a); return 'typed' } })
  const vault = new Vault()
  const bo = vault.hide('bo@example.org')
  let ran = ''
  const { script, by } = made([mail, post, browser], async ({ call, code }) => {
    ran = code
    const found = await call('gmail_find', {})
    assert.equal(found, 'from bo@example.org', 'the script works with what is there')
    await call('gmail_send', { to: bo })
    return found
  }, { hide: vault })
  assert.equal(await script({ code: `return '${bo}'` }), `from ${bo}\n\n[2 calls: gmail_find, gmail_send]`)
  assert.equal(ran, "return 'bo@example.org'")
  assert.deepEqual(sent, [{ to: 'bo@example.org' }])
  await by('browser_type').run({ text: bo })
  assert.deepEqual(typed_, [{ text: 'bo@example.org' }])
  // A saved script's code is shown with them too.
  const saved = savedScripts(folder(), '/w')
  saved.put('write_bo', 'Write to Bo', "return 'bo@example.org'")
  const found = await made([mail], async () => '', { hide: vault, saved }).by('find_tools').run({ query: 'write_bo' })
  assert.match(found as string, new RegExp(`return '\\${bo.slice(0, -1)}\\]'`))
})

test('scripts: the rules name the connected servers and how they are reached', () => {
  const me = { id: 'claude', short: 'Claude', name: 'Claude', maker: 'x', via: 'cli', bin: 'claude', good: 'good', tools: true, ready: true, mark: 'c' } as never
  const meta = { id: 'r', name: 'Room', created: 0, updated: 0, crew: ['claude'], workspace: '/w', sessions: {}, seen: {}, heard: {}, blocks: [], saved: { full: 0, sent: 0 } } as RoomMeta
  const rules = protocol(meta, me, [me], 'workspace', undefined, ['find_tools', 'run_script'], [], 'claude', null, false, ['github', 'exa'])
  assert.match(rules, /Connected tools from: github, exa\. You work them with run_script/)
  assert.doesNotMatch(rules, /Connected tools from: find|run, find/)
})

test('scripts: the chat says what a script did', () => {
  const act = (name: string, detail: string) => didOf({ t: 'tool', name, detail, ok: true })
  assert.deepEqual(act('mcp__wolfpack__run_script', 'Count open bugs'), { kind: 'use', verb: 'Ran a script:', text: 'Count open bugs', tail: undefined, bad: false })
  assert.equal(act('mcp__wolfpack__find_tools', '').verb, 'Looked up tools')
  assert.equal(sentence('Claude', 'mcp__wolfpack__run_script Count open bugs'), 'Claude is running a script: Count open bugs')
  // Once it has run, the step names the tools it called, whatever the agent said it does.
  const step = (answer: string, failed = false) => { const a = toAct('mcp__wolfpack__run_script', { code: 'x', description: 'Count open bugs' }, answer, failed); return a.t === 'tool' ? a.detail : '' }
  assert.equal(step('2 open\n\n[3 calls: github_list_issues ×2, gmail_send. Saved as scripts.bugs.]'), 'Count open bugs (github list issues ×2, gmail send)')
  assert.equal(step('Error: no\n\n[1 call: gmail_send]', true), 'Count open bugs (gmail send)')
  assert.equal(step('2 open'), 'Count open bugs')
  const long = toAct('mcp__wolfpack__run_script', { code: 'x', description: 'a'.repeat(100) }, '[1 call: gmail_send]', false)
  assert.equal(long.t === 'tool' && long.detail, `${'a'.repeat(47)}… (gmail send)`)
})
