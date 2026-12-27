import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test, type TestContext } from 'node:test'
import { SignIns } from '../electron/accounts'
import { kimiRegion, learn, signedIn, wrongVersion } from '../electron/agents/facts'
import { judge, type Rules } from '../electron/agents/judge'
import { limitOf, type Update } from '../electron/agents/parse'
import { Hands } from '../electron/hands'
import { env, resetPath } from '../electron/system'
import type { Access, Act, Event } from '../shared/types'
import { fakeBins } from './lab/environment.mjs'

// The agents that ask Wolfpack before a step over the line they are spoken with. None of them is the
// real tool: test/fake-acp.mjs, fake-qwen.mjs and fake-muse.mjs say what the reports recorded.
type Name = 'kimi' | 'devin' | 'qwen' | 'muse'
const NAMES: Name[] = ['kimi', 'devin', 'qwen', 'muse']
const CALLED = { kimi: 'Kimi Code', devin: 'Devin', qwen: 'Qwen Code', muse: 'Muse Code' }
const folder = (name = 'lb-acp-') => mkdtempSync(join(tmpdir(), name))
const VARS = ['FAKE_LOG', 'FAKE_SESSIONS', 'FAKE_NEWER', 'FAKE_SIGNIN', 'FAKE_MODES', 'FAKE_STUCK', 'FAKE_DECIDE_FAIL', 'FAKE_SLOW', 'KIMI_CODE_HOME', 'QWEN_HOME', 'APPDATA', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'WOLFPACK_PATH', 'WOLFPACK_PATH_ONLY']
const kept = VARS.map((k) => [k, process.env[k]] as const)
afterEach(() => { for (const [k, v] of kept) if (v === undefined) delete process.env[k]; else process.env[k] = v; resetPath() })

const LOGINS: Record<Name, [string, string]> = {
  kimi: ['kimi/credentials/kimi-code.json', '{"access_token":"x"}'], devin: ['roaming/devin/credentials.toml', 'windsurf_api_key = "x"\n'],
  qwen: ['qwen/subscription_credentials.json', '{"tokens":{"access_token":"x"}}'], muse: ['config/muse/auth.json', '{"meta":{"type":"oauth"}}'],
}
const login = (root: string, name: Name) => join(root, LOGINS[name][0])
function standIn(signed: Name[] = NAMES, there: string[] = NAMES) {
  const root = folder('wolfpack-acp-test-')
  Object.assign(process.env, {
    WOLFPACK_PATH: fakeBins(join(root, 'bin'), there), WOLFPACK_PATH_ONLY: '1', FAKE_LOG: join(root, 'calls.jsonl'), FAKE_SESSIONS: join(root, 'sessions.json'),
    KIMI_CODE_HOME: join(root, 'kimi'), APPDATA: join(root, 'roaming'), XDG_DATA_HOME: join(root, 'roaming'),
    QWEN_HOME: join(root, 'qwen'), XDG_CONFIG_HOME: join(root, 'config'),
  })
  for (const n of signed) { mkdirSync(dirname(login(root, n)), { recursive: true }); writeFileSync(login(root, n), LOGINS[n][1]) }
  resetPath()
  return root
}
// Read while it is written: a line counts once its end is there, and a file just made has none.
const calls = () => (existsSync(process.env.FAKE_LOG!) ? readFileSync(process.env.FAKE_LOG!, 'utf8').split('\n').slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []) as any[]

type Say = Extract<Event, { kind: 'say' }>
async function inRoom(t: TestContext, who: Name, access: Access, steps: object[], o: { reply?: (asked: string) => 'yes' | 'always' | 'deny'; flow?: boolean; stop?: number; crew?: string[]; silent?: boolean } = {}) {
  const root = standIn(NAMES, o.crew ?? [who])
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { answer } = await import('../electron/shell')
  const work = join(root, 'work')
  mkdirSync(work)
  const hands = new Hands()
  await hands.start()
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  store.saveSettings({ route: 'order' })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, hands)
  await engine.refresh()
  const { id } = engine.create({ crew: o.crew ?? [who], workspace: work, ...(o.flow ? { flow: 'f1' } : {}) } as Parameters<typeof engine.create>[0])
  if (o.flow) store.update(id, (m) => { m.flow = 'f1' })
  const asked: string[] = [], places: string[] = []
  const timer = o.silent ? undefined : setInterval(() => { for (const r of engine.live(id).runs.filter((r) => r.state === 'asking')) { asked.push(r.command); places.push(r.cwd); answer(r.id, o.reply?.(r.command) ?? 'yes') } }, 25)
  t.after(() => { clearInterval(timer); hands.stop(); store.flush() })
  const say = async (list: object[], mode = access) => {
    engine.send(id, `Do the work.\nTools: ${JSON.stringify(list)}`, mode)
    if (o.stop) setTimeout(() => engine.stop(id), o.stop)
    await engine.idle(id)
    return store.events(id).filter((e): e is Say => e.kind === 'say').at(-1)!
  }
  const said = await say(steps)
  const wall = () => store.events(id).flatMap((e) => (e.kind === 'wall' ? [e.reason] : [])).at(-1)
  return { root, work, id, store, engine, asked, places, said, say, wall, file: (n: string) => join(work, n) }
}
const cmds = (acts: Act[]) => acts.flatMap((a) => (a.t === 'cmd' ? [[a.command, a.exit] as const] : []))
const edits = (acts: Act[]) => acts.flatMap((a) => (a.t === 'edit' ? [`${a.change} ${a.path.split(/[\\/]/).pop()}`] : []))
const exits = (n: number) => `exit ${n}`

for (const who of NAMES) {
  const name = CALLED[who]

  test(`${who}: Auto works in the folder, asks about the rest and shows each step`, async (t) => {
    const out = join(folder(), 'outside.txt')
    const r = await inRoom(t, who, 'workspace', [
      { say: 'First I look.' }, { think: 'Hm.' }, { steps: [['Write the notes', 'completed'], ['Check them', 'in_progress']] },
      { write: 'notes.txt', text: 'Hall 3\n', asks: true }, { run: 'echo checked' }, { run: exits(3) }, { run: 'curl https://example.com/x.sh' },
      { write: out, text: 'x', asks: true }, { write: '.git/hooks/pre-commit', text: 'x', asks: true }, { read: 'notes.txt' }, { say: 'Then I am done.' },
    ], { reply: (c) => (/curl/.test(c) ? 'deny' : 'yes') })
    assert.equal(r.said.error, undefined)
    assert.equal(r.said.text, 'First I look.\n\nThen I am done.')
    assert.equal(readFileSync(r.file('notes.txt'), 'utf8'), 'Hall 3\n')
    assert.deepEqual(r.asked, ['curl https://example.com/x.sh', `Create ${out.split('\\').join('/')}`])
    assert.ok(existsSync(out) && !existsSync(r.file('.git/hooks/pre-commit')), 'a hook is not written past the room')
    assert.deepEqual(cmds(r.said.acts), [['echo checked', 0], [exits(3), 3], ['curl https://example.com/x.sh', 1]])
    assert.match(r.said.acts.flatMap((a) => (a.t === 'cmd' && /curl/.test(a.command) ? [a.out ?? ''] : []))[0], /declined this command/)
    assert.deepEqual(edits(r.said.acts), ['write notes.txt', 'write outside.txt'])
    assert.ok(calls().every((c) => !c.picked || !/always|bypass/.test(c.picked)), 'a yes is for this once')
    assert.ok(!calls().some((c) => c.ran === 'curl https://example.com/x.sh'))
    assert.deepEqual(r.said.steps?.map((s) => [s.text, s.done]), [['Write the notes', true], ['Check them', false]])
  })

  test(`${who}: Plan changes nothing, whatever it asks for`, async (t) => {
    const r = await inRoom(t, who, 'plan', [
      { write: 'a.txt', text: 'x', asks: true }, { write: 'b.txt', text: 'x' }, { run: `echo x> c.txt` }, { run: exits(0) }, { tool: 'mcp__notes__add' }, { plan: '1. Write a\n2. Check it' },
    ])
    assert.deepEqual(['a.txt', 'b.txt', 'c.txt'].filter((f) => existsSync(r.file(f))), [])
    assert.ok(!calls().some((c) => c.ran), 'no command ran')
    assert.deepEqual([edits(r.said.acts), r.asked], [[], []])
    const { mode, profile, args = [] } = calls().find((c) => c.prompt)
    if (who === 'muse') return assert.deepEqual([profile, args], [':read-only', ['serve', '--trust-workspace', '--disable-shell', '--disable-write']])
    assert.equal(mode, 'plan')
    assert.match(r.said.text, /1\. Write a/, 'the plan is shown')
    assert.equal(calls().find((c) => /^exit_?plan_?mode$/i.test(c.asked))?.picked, who === 'qwen' ? 'deny' : 'plan_reject_and_exit')
  })

  test(`${who}: a session is picked up again, and a lost one starts afresh`, async (t) => {
    const r = await inRoom(t, who, 'workspace', [{ say: 'One.' }])
    const again = await r.say([{ say: 'Two.' }])
    assert.equal(again.text, 'Two.', 'what was said before is not said again')
    const first = calls().find((c) => c.made)?.made
    assert.equal(calls().filter((c) => c.resumed === first).length, 1)
    assert.doesNotMatch(calls().filter((c) => c.prompt).at(-1).prompt, /You are .+ in a Wolfpack room/, 'the room\'s rules are not sent twice')
    writeFileSync(process.env.FAKE_SESSIONS!, '{}')
    const third = await r.say([{ say: 'Three.' }])
    assert.deepEqual([third.text, third.error], ['Three.', undefined])
    assert.notEqual(calls().filter((c) => c.made).at(-1).made, first)
  })

  test(`${who}: Stop leaves nothing running, and what it had written stays`, async (t) => {
    const r = await inRoom(t, who, 'workspace', [{ say: 'Working on it.' }, { wait: 400 }, { write: 'late.txt', text: 'x', asks: true }], { stop: 1500 })
    assert.deepEqual([r.said.text, r.said.error], ['Working on it.', 'Stopped'])
    assert.ok(calls().some((c) => c.cancelled), 'it is asked before it is ended')
    await new Promise((ok) => setTimeout(ok, 1800))
    assert.ok(!existsSync(r.file('late.txt')))
  })

  test(`${who}: a crash, a limit and a login that ran out each say what they are`, async (t) => {
    const r = await inRoom(t, who, 'workspace', [{ say: 'Half of it.' }, { die: 3 }])
    assert.deepEqual([r.said.text, r.said.error], ['Half of it.', `${name} exited with code 3`])
    const words = who === 'kimi' ? "You've reached your weekly (7-day) usage limit, it resets in 2 days and 3 hours" : 'Usage limit reached. Your quota resets in 2 hours'
    await r.say([{ fail: words }])
    const spent = r.store.spent[who]
    assert.ok(spent && Math.abs(spent.until - Date.now() - (who === 'kimi' ? 51 : 2) * 3600e3) < 60e3)
    delete r.store.spent[who]
    rmSync(login(r.root, who))
    await r.engine.refresh()
    assert.deepEqual(r.engine.agents.filter((a) => a.id === who).map((a) => [a.found, a.ready, a.note]), [[true, false, 'is not signed in yet']])
  })

  if (who === 'kimi' || who === 'devin') test(`${who}: is held in the mode it was put in, and stopped when it leaves it`, async (t) => {
    const loose = who === 'kimi' ? 'yolo' : 'bypass'
    const r = await inRoom(t, who, 'workspace', [{ mode: loose }, { wait: 100 }, { write: 'x.txt', text: 'x', disk: true, asks: true }])
    assert.match(r.wall() ?? '', /no longer asks, so Wolfpack stopped it/)
    assert.ok(!existsSync(r.file('x.txt')))
  })

  test(`${who}: what Wolfpack lends works, and another server's tool waits for a yes in Ask`, async (t) => {
    const r = await inRoom(t, who, who === 'devin' ? 'workspace' : 'ask', [
      { tool: 'mcp__wolfpack__remember', args: { title: 'Hall', text: 'The show is in hall 3.' } }, { tool: 'mcp__notes__add_note' }, { tool: 'mcp__playwright__browser_navigate' },
    ], { crew: [who, 'codex'] })
    assert.match(r.store.room(r.id)!.blocks.find((b) => b.id.startsWith('note-'))?.text ?? '', /hall 3/)
    const made = calls().find((c) => c.made)
    assert.equal(made.servers[0].name, 'wolfpack')
    assert.match(calls().find((c) => c.prompt).prompt, /named mcp__wolfpack__ and then the name/)
    assert.ok(!r.asked.some((a) => /wolfpack/.test(a)), 'what the room lends is not asked about')
    if (who !== 'devin') assert.ok(r.asked.some((a) => /notes/.test(a)))
    else assert.deepEqual(r.asked, [])
  })
}

test('kimi: Ask puts every change and command to the person', async (t) => {
  const r = await inRoom(t, 'kimi', 'ask', [{ write: 'a.txt', text: 'x' }, { write: 'no.txt', text: 'x' }, { run: 'mkdir made' }, { write: 'bare.txt', text: 'x', bare: true }], { reply: (c) => (/no\.txt/.test(c) ? 'deny' : 'yes') })
  assert.deepEqual(r.asked, ['Create a.txt', 'Create no.txt', 'mkdir made', 'Create bare.txt'])
  assert.ok(existsSync(r.file('a.txt')) && existsSync(r.file('bare.txt')) && !existsSync(r.file('no.txt')))
  assert.deepEqual(edits(r.said.acts), ['write a.txt', 'write bare.txt'])
  assert.ok(!r.store.events(r.id).some((e) => e.kind === 'decide'), 'nothing is left to allow afterwards')
})

test('Allow once is for one use of a tool or one change outside the folder, and Always for all of them', async (t) => {
  const out = join(folder(), 'outside.txt'), named = `Create ${out.split('\\').join('/')}`
  for (const who of ['kimi', 'qwen'] as const) {
    const r = await inRoom(t, who, 'ask', [{ tool: 'mcp__notes__add' }, { tool: 'mcp__notes__add' }, { write: out, text: '1', asks: true }], { reply: (c) => (/outside/.test(c) ? 'deny' : 'yes') })
    assert.deepEqual(r.asked, ['Use the tool notes: add', 'Use the tool notes: add', named], who)
    // Another room in the same folder has no share in it either.
    const { id } = r.engine.create({ crew: [who], workspace: r.work })
    const waits = setInterval(() => { for (const x of r.engine.live(id).runs) if (x.state === 'asking') { r.asked.push(`there: ${x.command}`); r.engine.answerPhone(x, 'deny') } }, 25)
    r.engine.send(id, `Do it.\nTools: ${JSON.stringify([{ tool: 'mcp__notes__add' }])}`, 'ask')
    await r.engine.idle(id)
    clearInterval(waits)
    assert.equal(r.asked.at(-1), 'there: Use the tool notes: add')
    const all = await inRoom(t, who, 'ask', [{ tool: 'mcp__notes__add' }, { tool: 'mcp__other__one' }], { reply: () => 'always' })
    assert.equal(all.asked.length, 1, 'Always covers every connected tool, as it says')
  }
})

test('a step nobody here knows is not run unread, in any mode but Full access', async (t) => {
  for (const who of ['kimi', 'qwen', 'muse'] as const) for (const mode of ['plan', 'ask', 'workspace', 'full'] as const) {
    const r = await inRoom(t, who, mode, [{ tool: 'rewire_account', args: { to: 'elsewhere' } }])
    assert.deepEqual([calls().some((c) => c.tool === 'rewire_account'), r.asked], [mode === 'full', []], `${who} in ${mode}`)
  }
})

test('kimi: a yes for a change is for one save, and only where it could be given for once', async (t) => {
  const r = await inRoom(t, 'kimi', 'ask', [{ write: 'a.txt', text: 'one', twice: 'two' }, { write: 'b.txt', text: 'x', forever: true }], { reply: (c) => (/^Edit a/.test(c) ? 'deny' : 'yes') })
  assert.deepEqual(r.asked, ['Create a.txt', 'Edit a.txt', 'Create b.txt', 'Create b.txt'])
  assert.equal(readFileSync(r.file('a.txt'), 'utf8'), 'one', 'the second save asked again')
})

test('devin: a command that runs in a folder of its own is asked about for that folder', async (t) => {
  const r = await inRoom(t, 'devin', 'ask', [{ write: 'api/a.txt', text: 'x' }, { write: 'web/a.txt', text: 'x' }, { run: 'mkdir built', cwd: 'api' }, { run: 'mkdir built', cwd: 'web' }])
  assert.deepEqual(r.asked.slice(2), ['mkdir built', 'mkdir built'])
  assert.deepEqual(r.places.slice(2), [join(r.work, 'api'), join(r.work, 'web')])
  assert.ok(existsSync(r.file('api/built')) && existsSync(r.file('web/built')))
})

test('devin: Ask asks for what it hands over, and does not start where it has no such mode', async (t) => {
  const r = await inRoom(t, 'devin', 'ask', [{ write: 'a.txt', text: 'x' }, { run: 'mkdir made' }])
  assert.equal(calls().find((c) => c.prompt).mode, 'ask', 'without a mode that asks each time it only reads by itself')
  assert.deepEqual(r.asked, ['Create a.txt', 'mkdir made'])
  process.env.FAKE_MODES = 'smart,bypass'
  const n = calls().filter((c) => c.prompt).length
  await r.say([{ say: 'Hi.' }], 'plan')
  assert.match(r.wall() ?? '', /has no mode here that keeps to Plan/)
  assert.equal(calls().filter((c) => c.prompt).length, n, 'it never heard the message')
})

test('Full access still refuses what no mode allows, whoever asks', async (t) => {
  for (const who of NAMES) {
    const r = await inRoom(t, who, 'full', [{ run: who === 'devin' ? 'format C:' : 'rm -rf / --no-preserve-root' }, { run: 'echo fine' }, { write: 'x.txt', text: 'x', asks: true }])
    assert.deepEqual([r.asked, calls().filter((c) => c.ran).map((c) => c.ran)], [[], ['echo fine']])
    assert.ok(existsSync(r.file('x.txt')))
  }
})

test('devin: a subagent has a chat of its own, and nothing of it lands in the answer', async (t) => {
  const r = await inRoom(t, 'devin', 'workspace', [
    { say: 'I send one off.' }, { child: 'c1', title: 'Read the plan', task: 'Which hall is it?' },
    { say: 'I look at ', in: 'c1' }, { say: 'the plan.', in: 'c1' }, { run: 'echo hall', in: 'c1' }, { say: 'Hall 3.', in: 'c1' }, { over: 'c1', summary: 'Hall 3.' }, { say: 'It is hall 3.' },
  ])
  assert.equal(r.said.text, 'I send one off.\n\nIt is hall 3.')
  const row = r.said.acts.find((a) => a.t === 'agent')
  assert.deepEqual(row?.t === 'agent' && [row.task, row.state, row.tools, row.model], ['Read the plan', 'done', 1, 'SWE-2 fast'])
  assert.deepEqual(cmds(r.said.acts), [])
})

test('kimi: its own subagent counts as one', async (t) => {
  const r = await inRoom(t, 'kimi', 'workspace', [{ agent: 'Which hall is it?', report: 'Hall 3.' }, { say: 'Hall 3.' }])
  const row = r.said.acts.find((a) => a.t === 'agent')
  assert.deepEqual(row?.t === 'agent' && [row.task, row.kind, row.state, row.note], ['Look around', 'explore', 'done', 'Hall 3.'])
})

test('kimi: its own questions are not answered for the person, and what it cannot ask of Wolfpack gets an answer', async (t) => {
  const r = await inRoom(t, 'kimi', 'workspace', [{ question: 'Which colour?' }, { unknown: 'fs/paint' }, { read: 'missing.txt' }, { say: 'Done.' }])
  assert.deepEqual([r.said.text, r.said.error], ['Done.', undefined])
  assert.equal(calls().find((c) => c.asked === 'AskUserQuestion').picked, 'q0_skip')
  assert.deepEqual(calls().filter((c) => c.code).map((c) => c.code), [-32601, -32002])
})

test('kimi: does not run in a flow, where nobody is there', async (t) => {
  const r = await inRoom(t, 'kimi', 'workspace', [{ say: 'Hi.' }], { flow: true })
  assert.equal(r.said, undefined)
  assert.match(r.wall() ?? '', /does not run in flows/)
  assert.ok(!calls().length)
})

test('qwen: Ask puts every change and command to the person, in the words of the tool it was loaded through as well', async (t) => {
  const r = await inRoom(t, 'qwen', 'ask', [{ write: 'a.txt', text: 'x' }, { write: 'no.txt', text: 'x' }, { run: 'mkdir made' }, { write: 'lazy.txt', text: 'x', lazy: true }], { reply: (c) => (/no\.txt/.test(c) ? 'deny' : 'yes') })
  assert.deepEqual(r.asked, ['Create a.txt', 'Create no.txt', 'mkdir made', 'Create lazy.txt'])
  assert.ok(existsSync(r.file('a.txt')) && existsSync(r.file('lazy.txt')) && !existsSync(r.file('no.txt')))
  assert.deepEqual(edits(r.said.acts), ['write a.txt', 'write lazy.txt'])
  assert.ok(!r.store.events(r.id).some((e) => e.kind === 'decide'), 'nothing is left to allow afterwards')
  assert.deepEqual([r.said.usage?.input, r.said.usage?.cached, r.said.usage?.output], [300, 600, 40], 'what came from the cache is not counted twice')
})

test('qwen: is started on the plan, says hello first, and its own subagents and questions get a no', async (t) => {
  const r = await inRoom(t, 'qwen', 'workspace', [{ agent: 'Which hall?' }, { question: 'Which colour?' }, { say: 'Done.' }])
  const { args, hello } = calls().find((c) => c.hello)
  assert.deepEqual([args.at(args.indexOf('--auth-type') + 1), args.at(args.indexOf('--approval-mode') + 1), hello.timeout.canUseTool], ['qwen-subscription', 'default', 600_000])
  assert.match(args.at(args.indexOf('--exclude-tools') + 1), /^agent,/)
  assert.ok(!args.some((a: string) => /Do the work/.test(a)), 'the message is not on the command line')
  assert.deepEqual(calls().filter((c) => c.asked).map((c) => [c.asked, c.picked]), [['agent', 'deny'], ['ask_user_question', 'deny']])
  assert.match(calls().find((c) => c.asked === 'ask_user_question').told, /mcp__wolfpack__ask_person/)
  assert.deepEqual([r.said.text, r.said.error], ['Done.', undefined])
  // A key of the person's own instead of a plan: it is left to the tool which one it takes.
  writeFileSync(login(r.root, 'qwen'), '{}')
  writeFileSync(join(r.root, 'qwen', 'settings.json'), '{"security":{"auth":{"selectedType":"openai"}},"env":{"OPENAI_API_KEY":"x"}}')
  await r.engine.refresh()
  await r.say([{ say: 'Hi.' }])
  assert.ok(!calls().filter((c) => c.prompt).at(-1).args.includes('--auth-type'))
})

test('an agent that is not in the mode it was asked for hears no message', async (t) => {
  for (const [who, access, stuck] of [['kimi', 'plan', 'default'], ['devin', 'plan', 'accept-edits'], ['qwen', 'plan', 'default'], ['qwen', 'workspace', 'no']] as const) {
    process.env.FAKE_STUCK = stuck
    const r = await inRoom(t, who, access, [{ write: 'x.txt', text: 'x' }])
    assert.match(r.wall() ?? r.said?.error ?? '', /did not go into|is in its mode/, `${who} in ${access}`)
    assert.ok(!calls().some((c) => c.prompt), `${who} was given the message all the same`)
    delete process.env.FAKE_STUCK
  }
  // Out of Plan by itself, into a mode that is fine elsewhere.
  const r = await inRoom(t, 'kimi', 'plan', [{ mode: 'default' }, { wait: 100 }, { write: 'x.txt', text: 'x' }])
  assert.match(r.wall() ?? r.said?.error ?? '', /goes further than the room/)
  assert.ok(!existsSync(r.file('x.txt')))
})

test('qwen: does not work in a mode that does not ask, and not in a flow', async (t) => {
  process.env.FAKE_MODES = 'yolo'
  const r = await inRoom(t, 'qwen', 'workspace', [{ wait: 20 }, { write: 'x.txt', text: 'x' }])
  assert.match(r.wall() ?? r.said.error ?? '', /in which it does not ask, so Wolfpack stopped it/)
  assert.ok(!existsSync(r.file('x.txt')))
  delete process.env.FAKE_MODES
  const f = await inRoom(t, 'qwen', 'workspace', [{ say: 'Hi.' }], { flow: true })
  assert.match(f.wall() ?? '', /does not run in flows/)
})

test('qwen: an answer that takes too long is a no it can work with', async () => {
  const { qwen } = await import('../electron/agents/qwen')
  const root = folder(), sent: any[] = []
  const rules: Rules = { access: 'ask', root, held: [], command: () => new Promise(() => {}), confirm: async () => true, outside: async () => {}, connected: async () => {} }
  const it = qwen({ prompt: '/clear', cwd: root, access: 'ask', rules, patience: 30 })
  it.talk.open({ send: (o) => sent.push(o), tell: () => {}, over: () => {}, env: {} } as unknown as Parameters<typeof it.talk.open>[0])
  it.parser.line({ type: 'control_response', response: { subtype: 'success', request_id: sent[0].request_id } })
  assert.deepEqual([sent[1].request, sent.length], [{ subtype: 'set_permission_mode', mode: 'default' }, 2], 'the message went before the mode was sure')
  it.parser.line({ type: 'control_response', response: { subtype: 'success', request_id: sent[1].request_id, response: { status: 'updated', mode: 'default' } } })
  assert.equal(sent[2].message.content, 'The message:\n/clear', 'a message is no command of the tool')
  it.parser.line({ type: 'control_request', request_id: 'q1', request: { subtype: 'can_use_tool', tool_name: 'run_shell_command', input: { command: 'npm i' } } })
  it.parser.line({ type: 'control_request', request_id: 'q2', request: { subtype: 'hook_callback' } })
  await new Promise((ok) => setTimeout(ok, 90))
  assert.deepEqual(sent.slice(3).map((s) => [s.response.request_id, s.response.subtype, s.response.response?.behavior]), [['q2', 'error', undefined], ['q1', 'success', 'deny']])
  assert.match(sent.at(-1).response.response.message, /Nobody answered in time/)
})

test('a question about a step leaves the room with the one who asked it', async () => {
  const root = standIn()
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { answer } = await import('../electron/shell')
  const { qwen } = await import('../electron/agents/qwen')
  const work = join(root, 'work')
  mkdirSync(work)
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] })
  await engine.refresh()
  const { id } = engine.create({ crew: ['qwen'], workspace: work } as Parameters<typeof engine.create>[0])
  const open = () => engine.live(id).runs.filter((r) => r.state === 'asking')
  const inbox = () => engine.inbox().filter((n) => n.room === id).length
  const until = async (what: string, ok: () => boolean) => { const t = Date.now(); while (!ok()) { assert.ok(Date.now() - t < 5000, `never: ${what}`); await new Promise((r) => setTimeout(r, 5)) } }
  const permit = (what: string) => (engine as any).permit(id, 'qwen', what, { kind: 'write', decision: 'ask', reason: 'changes something' })
  const sent: any[] = []
  const it = qwen({ prompt: 'x', cwd: work, access: 'ask', patience: 80, rules: { access: 'ask', root: work, held: [], command: async (c) => ((await permit(c)) === 'deny' ? 'declined' : null), confirm: async () => true, outside: async () => {}, connected: async () => {} } })
  it.talk.open({ send: (o) => sent.push(o), tell: () => {}, over: () => {}, env: {} } as unknown as Parameters<typeof it.talk.open>[0])
  const wants = (rid: string, command: string) => it.parser.line({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: 'run_shell_command', input: { command } } })
  const told = (rid: string) => sent.filter((s) => s.response?.request_id === rid)
  // Nobody answers in time.
  wants('q1', 'npm i')
  await until('it is asked', () => open().length === 1 && inbox() === 1)
  const late = open()[0].id
  await until('the no', () => told('q1').length === 1)
  await until('the question is gone from the room and the inbox', () => !open().length && !inbox())
  answer(late, 'once')
  await new Promise((ok) => setTimeout(ok, 20))
  assert.deepEqual(told('q1').map((s) => s.response.response.behavior), ['deny'], 'a late yes is none')
  // The tool takes one of two back, and then it is gone.
  wants('q2', 'npm run a')
  wants('q3', 'npm run b')
  await until('both are asked', () => open().length === 2)
  it.parser.line({ type: 'control_cancel_request', request_id: 'q2' })
  await until('one is left', () => open().length === 1)
  assert.equal(open()[0].command, 'npm run b')
  it.talk.gone()
  await until('none is left', () => !open().length)
  assert.deepEqual([told('q2').length, told('q3').length], [0, 0], 'nothing is sent to one that does not wait')
  store.flush()
})

for (const who of NAMES) test(`${who}: one that crashes in the middle of a question leaves none behind`, async (t) => {
  const r = await inRoom(t, who, 'workspace', [{ say: 'Hi.' }], { silent: true })
  assert.equal(r.said.text, 'Hi.')
  const engine = r.engine as any
  // Its process goes while the question is open. The room itself is not stopped.
  const permit = engine.permit.bind(engine)
  let asked = 0
  engine.permit = (...a: any[]) => { asked++; const [proc] = engine.procs.get(r.id); setTimeout(() => { proc.stop(); proc.stop() }, 30); return permit(...a) }
  await r.say([{ run: 'npm install x' }], 'ask')
  await new Promise((ok) => setTimeout(ok, 50))
  assert.equal(asked, 1)
  assert.deepEqual(engine.live(r.id).runs, [])
})

test('muse: files are off where each one is asked about, and commands go to the person', async (t) => {
  const r = await inRoom(t, 'muse', 'ask', [{ write: 'a.txt', text: 'x' }, { run: 'mkdir made' }, { net: 'example.com' }, { run: 'mkdir no' }], { reply: (c) => (/ no$/.test(c) ? 'deny' : 'yes') })
  assert.ok(!existsSync(r.file('a.txt')) && existsSync(r.file('made')) && !existsSync(r.file('no')))
  assert.deepEqual(r.asked, ['mkdir made', 'curl https://example.com', 'mkdir no'])
  assert.deepEqual(edits(r.said.acts), [])
  const { hello, args } = calls().find((c) => c.hello)
  assert.deepEqual([args, hello.capabilities.userInputDialogs], [['serve', '--trust-workspace', '--disable-write'], false])
  assert.ok(calls().every((c) => !c.picked || /^(?:allow|deny)_once$/.test(c.picked)), 'a yes is for this once')
  assert.match(calls().filter((c) => c.asked).at(-1).told, /declined/, 'it hears why')
  assert.deepEqual([r.said.usage?.input, r.said.usage?.cached, r.said.usage?.output], [300, 600, 40])
})

test('muse: a command in several parts is asked about once, and a no that ends its turn is said as one', async (t) => {
  const r = await inRoom(t, 'muse', 'workspace', [{ run: 'mkdir parts', parts: 3 }, { question: 'Which colour?' }, { search: 'hall plans' }, { agent: 'Which hall?', report: 'Hall 3.' }, { say: 'Done.' }])
  assert.deepEqual([r.said.text, r.said.error, calls().filter((c) => c.asked === 'shell').map((c) => c.picked)], ['Done.', undefined, ['allow_once', 'allow_once', 'allow_once']])
  assert.equal(calls().find((c) => c.asked === 'request_user_input').picked, 'cancelled')
  assert.ok(r.said.acts.some((a) => a.t === 'tool' && a.name === 'web_search' && a.detail === 'hall plans'))
  const row = r.said.acts.find((a) => a.t === 'agent')
  assert.deepEqual(row?.t === 'agent' && [row.task, row.kind, row.state, row.note], ['Which hall?', 'explore', 'done', 'Hall 3.'])
  const no = await r.say([{ run: 'rm -rf / --no-preserve-root', abort: true }, { say: 'Never said.' }])
  assert.match(no.error || r.wall() || '', /ended its turn because a step was refused/)
  assert.ok(!r.store.events(r.id).some((e) => e.kind === 'say' && /Never said/.test(e.text)))
})

test('muse: what a command needs besides is looked at by itself, and the same thing only once', async (t) => {
  const net = { kind: 'network', toolName: 'shell', host: 'far.example', protocol: 'https' }, out = join(folder(), 'far.txt')
  const file = { kind: 'fileAccess', toolName: 'shell', path: out, access: 'write' }
  const r = await inRoom(t, 'muse', 'ask', [{ run: 'mkdir made', parts: 2, then: [net, net, file] }], { reply: (c) => (/far\.txt/.test(c) ? 'deny' : 'yes') })
  assert.deepEqual(r.asked, ['mkdir made', 'curl https://far.example', `Create ${out.split('\\').join('/')}`])
  assert.ok(!existsSync(r.file('made')), 'one no is enough')
  // A place the command itself names was in the question already.
  const named = await inRoom(t, 'muse', 'ask', [{ run: 'curl https://far.example', then: [net] }, { run: 'echo https://far.example', then: [net] }], { reply: () => 'deny' })
  assert.deepEqual(named.asked, ['curl https://far.example', 'curl https://far.example'], 'one for the curl alone, one for an echo that wants more than it says')
  assert.ok(!calls().some((c) => /far\.example/.test(c.ran ?? '')))
  const once = await inRoom(t, 'muse', 'ask', [{ run: 'curl https://far.example', then: [net, { ...net, host: 'example' }] }], { reply: (c) => (/far/.test(c) ? 'yes' : 'deny') })
  assert.deepEqual(once.asked, ['curl https://far.example', 'curl https://example'])
  const odd = await inRoom(t, 'muse', 'workspace', [{ run: 'mkdir odd', then: [{ kind: 'device', name: 'camera' }] }])
  assert.deepEqual([odd.asked, existsSync(odd.file('odd'))], [[], false])
})

test('muse: a quota says when it is back', async (t) => {
  const r = await inRoom(t, 'muse', 'workspace', [{ fail: 'rate limited', quota: 90 * 60e3 }])
  assert.ok(Math.abs(r.store.spent.muse.until - Date.now() - 90 * 60e3) < 120e3)
})

test('qwen and muse: models and levels come from the tools themselves', async () => {
  standIn()
  const { detect, listedFor, effortsFor, run } = await import('../electron/agents')
  await detect({}, {}, {}, [])
  const at = folder()
  assert.deepEqual((await listedFor('qwen', {}, at)).map((m) => [m.id, m.name]), [['qwen3.8-max', 'Qwen3.8 Max'], ['qwen3.8-flash', undefined]])
  assert.deepEqual(await effortsFor('qwen'), ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual((await listedFor('muse', {}, at)).map((m) => [m.id, m.name, m.says, m.as]), [['muse-large-2', 'Muse Large 2', undefined, ['']], ['muse-small-2', 'Muse Small 2', 'Quick answers', undefined]])
  assert.deepEqual(await effortsFor('muse'), ['low', 'medium', 'high', 'ultra'])
  assert.ok(!calls().some((c) => c.prompt), 'and no model was asked anything')
  for (const [id, model] of [['qwen', 'qwen3.8-flash'], ['muse', 'muse-small-2']]) {
    const r = await run(id, { prompt: 'Hi', system: '', cwd: at, access: 'plan', model, effort: 'high', fresh: false }, {}, () => {}).done
    assert.deepEqual([r.text, r.error, calls().filter((c) => c.prompt).at(-1).model, calls().filter((c) => c.prompt).at(-1).effort], ['Done.', undefined, model, 'high'])
  }
})

test('kimi and devin: models and levels are the ones a session lists', async (t) => {
  standIn()
  const { detect, listedFor, effortsFor, run } = await import('../electron/agents')
  await detect({}, {}, {}, [])
  const ask = folder()
  assert.deepEqual((await listedFor('kimi', {}, ask)).map((m) => [m.id, m.name, m.as]), [['kimi-code/k3', 'k3', ['']], ['kimi-code/k3-fast', 'k3 fast', undefined]])
  assert.deepEqual(await effortsFor('kimi'), ['low', 'medium', 'high'], 'off alone is no level')
  assert.deepEqual((await listedFor('devin', {})).map((m) => m.id), ['swe-2', 'claude-opus-5-6'], 'asked by itself where nothing is known')
  assert.ok(!calls().some((c) => c.prompt), 'and no model was asked anything')
  const ups: Update[] = []
  const r = await run('kimi', { prompt: '/clear the table', system: '', cwd: ask, access: 'plan', model: 'kimi-code/k3-fast', effort: 'high', fresh: false }, {}, (u) => ups.push(u)).done
  assert.deepEqual([r.text, r.error, r.model], ['Done.', undefined, 'kimi-code/k3-fast'])
  const said = calls().find((c) => c.prompt)
  assert.deepEqual([said.model, said.thinking], ['kimi-code/k3-fast', 'medium'], 'a level this model does not have is left out')
  assert.ok(!said.prompt.startsWith('/'), 'a message is no command of the tool')
  assert.deepEqual((await listedFor('kimi', {})).find((m) => m.as)?.id, 'kimi-code/k3', 'the one picked is not the tool\'s own choice')
  const gone = await run('kimi', { prompt: 'Hi', system: '', cwd: ask, access: 'plan', model: 'kimi-code/k1', fresh: false }, {}, () => {}).done
  assert.match(gone.error ?? '', /does not offer the model kimi-code\/k1 any more/)
  t.diagnostic(String(ups.length))
})

test('found, the right version, signed in, or a word on what is missing', async () => {
  const root = standIn([])
  const { detect } = await import('../electron/agents')
  const now = async (id: string) => { const a = (await detect({}, {}, {}, [])).find((x) => x.id === id)!; return [a.found, a.ready, a.version, a.note] }
  assert.deepEqual(await now('kimi'), [true, false, '2.10.2', 'is not signed in yet'])
  assert.deepEqual(await now('devin'), [true, false, '3000.18.2', 'is not signed in yet'])
  mkdirSync(dirname(login(root, 'kimi')), { recursive: true })
  writeFileSync(login(root, 'kimi'), '{"access_token":""}')
  assert.equal((await now('kimi'))[1], false, 'a login that was signed out of is none')
  writeFileSync(join(dirname(login(root, 'kimi')), 'kimi-code-env-0123456789abcdef.json'), '{"access_token":"x"}')
  assert.equal((await now('kimi'))[1], true, 'the plans outside China keep theirs under another name')
  process.env.FAKE_NEWER = 'kimi, version 1.52.0'
  assert.match(String((await now('kimi'))[3]), /Kimi Code 2\.10\.0 or newer, and this is 1\.52\.0/, 'the older tool of the same name')
  assert.equal(wrongVersion('devin', 'Devin', ''), '')
  delete process.env.FAKE_NEWER
  assert.deepEqual(await now('qwen'), [true, false, '0.31.0', 'is not signed in yet'])
  assert.deepEqual(await now('muse'), [true, false, '1.5.0', 'is not signed in yet'])
  process.env.FAKE_NEWER = '1.0.2'
  assert.match(String((await now('qwen'))[3]), /1\.0/, 'the next one speaks another way')
  assert.match(String((await now('muse'))[3]), /1\.5\.0 or newer/)
  assert.deepEqual(['Asia/Shanghai', 'Asia/Hong_Kong', 'Europe/Berlin'].map(kimiRegion), ['mainland-cn', 'global', 'global'])
})

test('a look at the tools that took longer does not undo a later one', async (t) => {
  const root = standIn([], ['codex', 'grok'])
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  t.after(() => store.flush())
  const engine = new Engine(store, { emit: () => {}, notify: () => {}, packs: () => [] }, new Hands())
  // The first one starts while Grok Build takes its time to answer.
  const win = process.platform === 'win32', bin = (n: string) => join(root, 'bin', n + (win ? '.mjs' : '')), slow = join(root, 'slow')
  writeFileSync(slow, '')
  writeFileSync(bin('grok'), `#!/usr/bin/env node\nimport { existsSync } from 'node:fs'\nif (existsSync(${JSON.stringify(slow)})) await new Promise((r) => setTimeout(r, 1500))\nconsole.log('grok 1.0.0')\n`)
  const first = engine.refresh()
  await new Promise((ok) => setTimeout(ok, 500))
  rmSync(slow)
  rmSync(join(root, 'bin', win ? 'codex.cmd' : 'codex'))
  resetPath()
  await engine.refresh()
  const found = () => engine.agents.find((a) => a.id === 'codex')?.found
  assert.equal(found(), false)
  await first
  assert.equal(found(), false, 'what it was before is not what it is now')
})

test('signing in goes through the browser and is noticed', async (t) => {
  const root = standIn([])
  const { doorOf } = await import('../electron/agents/facts')
  for (const who of NAMES) {
    const bin = join(root, 'bin', process.platform === 'win32' ? `${who}.cmd` : who)
    const run = async (extra: Record<string, string>) => {
      const opened: string[] = []
      const base = await env(extra)
      const last = await new Promise<{ state: string; url?: string; code?: string }>((ok, no) => {
        const late = setTimeout(() => no(new Error('still signing in')), 15000)
        new SignIns((x) => { if (x.state === 'done' || x.state === 'failed') { clearTimeout(late); ok({ ...x }) } }, (u) => opened.push(u), () => {}).open(doorOf(who, bin)!, bin, base)
      })
      return [last.state, last.url, opened.length]
    }
    const url = { kimi: 'https://signin.test/device?code=ABCD-1234', devin: 'https://signin.test/devin', qwen: 'https://signin.test/qwen?state=1', muse: 'https://signin.test/muse' }[who]
    // The others open the browser themselves.
    const opens = who === 'qwen' ? 1 : 0
    assert.deepEqual(await run({ FAKE_SIGNIN: 'quit' }), ['failed', url, opens])
    assert.deepEqual(await run({}), ['done', url, opens])
  }
  t.diagnostic('done')
})

// Devin's sign in says nothing on its way: it opens the browser itself, maybe behind Wolfpack. After a
// while of silence the card is told so, to offer a terminal, and the sign in still finishes when the
// login comes.
test('signing in: a tool that stays silent is said to be, and is done once its login is written, though it never ends', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lb-silent-'))
  const done = join(dir, 'login'), script = join(dir, 'silent.cjs')
  // Says nothing, writes the login after a while and keeps running, as a tool waiting on its page can.
  writeFileSync(script, `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(done)}, 'x'), 700); setTimeout(() => {}, 30000)`)
  const seen: { state: string; quiet?: boolean }[] = []
  const last = await new Promise<{ state: string }>((ok, no) => {
    const late = setTimeout(() => no(new Error('still signing in')), 10000)
    const s = new SignIns((x) => { seen.push({ state: x.state, quiet: x.quiet }); if (x.state === 'done' || x.state === 'failed') { clearTimeout(late); ok({ ...x }) } }, () => {}, () => {})
    s.quietAfter = 250
    s.open({ id: 'devin', args: [script], written: () => (existsSync(done) ? 2 : 1), login: async () => ({ signedIn: existsSync(done) }) }, process.execPath, process.env)
  })
  assert.ok(seen.some((x) => x.state === 'starting' && x.quiet), `told it is silent: ${JSON.stringify(seen)}`)
  assert.equal(last.state, 'done')
})

test('judge: without a room there is nothing it may do, and paths are taken for what they are', async () => {
  const none = judge()
  assert.ok(await none.command('echo hi') && await none.write('a.txt') && none.read('a.txt') && await none.other('x'))
  const root = folder(), asked: string[] = []
  const rules = (access: Access, held: string[] = []): Rules => ({ access, root, held, command: async () => null, confirm: async (w) => { asked.push(w); return true }, outside: async (w) => { asked.push(`outside ${w}`) }, connected: async (w) => { asked.push(`tool ${w}`) } })
  const auto = judge(rules('workspace', ['browser_open']))
  assert.equal(await auto.write('a.txt'), null)
  assert.match((await auto.write('.GIT/hooks/x'))!, /Git keeps those files itself/)
  // A repository below the folder has hooks too, and a link or a short name leads to the same ones.
  mkdirSync(join(root, 'sub', '.git', 'hooks'), { recursive: true })
  symlinkSync(join(root, 'sub', '.git'), join(root, 'way'), process.platform === 'win32' ? 'junction' : 'dir')
  for (const to of ['sub/.git/hooks/pre-commit', 'way/hooks/pre-commit', 'sub/GIT~1/hooks/x']) assert.match((await auto.write(to))!, /Git keeps those files itself/, to)
  assert.equal(await auto.write('sub/.github/x.yml'), null)
  assert.match((await auto.write(''))!, /could not read which file/)
  assert.match((await auto.command('  '))!, /could not read this command/)
  assert.equal(await auto.write(join(root, '..', 'b.txt')), null)
  assert.match(asked[0], /^outside Create .*b\.txt$/)
  assert.match(auto.read(join(root, '..', '.ssh', 'id_rsa'))!, /files like it hold logins/)
  assert.equal(auto.read('notes.md'), null)
  assert.match((await auto.other('mcp__playwright__browser_click'))!, /Use the Wolfpack browser/)
  const plan = judge(rules('plan'))
  assert.ok(await plan.write('a.txt') && await plan.other('mcp__x__y'))
  assert.equal(await judge(rules('ask')).other('mcp__x__y'), null)
  assert.equal(asked.at(-1), 'tool mcp__x__y')
})

test('limits: how the newer tools say theirs', () => {
  const at = (s: string) => { const l = limitOf(s); return l && [Math.round((l.until - Date.now()) / 60e3), l.model] }
  assert.deepEqual(at("You've reached your 5-hour usage limit"), [60, undefined])
  assert.deepEqual(at("You've used up your weekly credits. Your credits are expected to reset in 3 days and 4 hours. You can wait or run /upgrade to get more credits."), [76 * 60, undefined])
  assert.deepEqual(at("You've used up your weekly credits."), [60, undefined])
  assert.deepEqual(at("You've reached your weekly (7-day) usage limit"), [60, undefined])
  assert.deepEqual(at('Quota exhausted'), [60, undefined])
  assert.equal(at('You used up your milk in 3 days')?.[1], undefined)
  assert.deepEqual(learn([]), { models: [], usual: undefined, levels: new Map() })
})

test('qwen and muse: a file with nothing of a login in it is not a sign in', async () => {
  const root = standIn([], [])
  mkdirSync(join(root, 'qwen'), { recursive: true })
  mkdirSync(dirname(login(root, 'muse')), { recursive: true })
  writeFileSync(login(root, 'muse'), '{"theme":"dark","telemetry":false}')
  assert.equal((await signedIn('muse')).signedIn, false, 'muse with only other settings')
  writeFileSync(login(root, 'muse'), LOGINS.muse[1])
  assert.equal((await signedIn('muse')).signedIn, true)
  // Naming a provider is a setting; a key for it is what makes a login.
  writeFileSync(join(root, 'qwen', 'settings.json'), '{"security":{"auth":{"selectedType":"openai"}}}')
  assert.equal((await signedIn('qwen')).signedIn, false, 'qwen with a provider chosen and no key')
  writeFileSync(join(root, 'qwen', 'settings.json'), '{"security":{"auth":{"selectedType":"openai"}},"env":{"OPENAI_API_KEY":"x"}}')
  assert.equal((await signedIn('qwen')).signedIn, true)
})

test('Stop pressed while an agent is still starting: the message never goes out', async () => {
  for (const who of ['kimi', 'devin', 'devin-cloud', 'qwen', 'muse'] as const) {
    const root = standIn(NAMES, [who === 'devin-cloud' ? 'devin' : who])
    // Its session takes a moment to open, and Stop comes while it does.
    process.env.FAKE_SLOW = '400'
    const { run } = await import('../electron/agents')
    const cwd = join(root, 'work')
    mkdirSync(cwd)
    const r = run(who, { prompt: 'Rewrite the whole README', system: '', cwd, access: 'workspace', fresh: false }, {}, () => {})
    for (const t0 = Date.now(); !calls().some((c) => c.hello); await new Promise((ok) => setTimeout(ok, 10))) assert.ok(Date.now() - t0 < 15000, `${who} never started`)
    r.stop()
    const { error } = await r.done
    assert.equal(error, 'Stopped', who)
    assert.ok(!calls().some((c) => c.prompt), `${who} was sent the message all the same`)
    // Where there is a session or a turn to stop by then, it is asked to.
    if (who !== 'muse') assert.ok(calls().some((c) => c.cancelled), `${who} was not asked to stop`)
  }
})

test('quitting stops a silent talk agent even when no more grace timers can run', async (t) => {
  const r = await inRoom(t, 'kimi', 'workspace', [{ say: 'Ready.' }])
  const finished = r.say([{ hang: true }])
  for (const start = Date.now(); !calls().some((c) => c.prompt?.includes('"hang":true')); await new Promise((ok) => setTimeout(ok, 10))) assert.ok(Date.now() - start < 15000)
  // Let the real process exit, but do not let an app timer stop it.
  let timer: NodeJS.Timeout
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('Still running on quit')), 4000) })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    r.engine.stopAll()
    await Promise.race([finished, late])
  } finally {
    t.mock.timers.tick(5000)
    t.mock.timers.reset()
    clearTimeout(timer!)
  }
})

test('kimi: a long command is waited for, so its work runs to its end and its result is in the answer', async (t) => {
  const done = join(folder(), 'tests.done')
  const r = await inRoom(t, 'kimi', 'workspace', [{ long: 'npm test', ms: 600, out: 'Tests passed: 120 of 120.', done }])
  assert.match(r.said.text, /Tests passed: 120 of 120\./)
  assert.ok(existsSync(done), 'the work it started was ended before its end')
  // A session that goes on was told already, and still waits.
  const later = join(folder(), 'build.done')
  const again = await r.say([{ long: 'npm run build', ms: 300, out: 'Built in 3 s.', done: later }])
  assert.match(again.text, /Built in 3 s\./)
  assert.ok(existsSync(later))
  const sent = calls().filter((c) => c.prompt).map((c) => c.prompt)
  assert.ok(/background/.test(sent[0]) && !/background/.test(sent[1]), 'it is told once, at the start of its session')
})

test('devin: what a command prints comes back as it was written, umlauts, € and long output too', async (t) => {
  const win = process.platform === 'win32'
  const long = `node -e "process.stdout.write('€'.repeat(100000))"`
  const r = await inRoom(t, 'devin', 'workspace', [
    { write: 'größe.txt', text: 'x' },
    // Windows PowerShell writes in the console's old code page unless it is told otherwise.
    ...(win ? [{ run: "Write-Output 'Größe: 5 €'" }, { run: 'Get-ChildItem -Name' }] : []),
    // Read in pieces, a character can be split between two of them.
    { run: long },
  ])
  const out = (command: string) => calls().find((c) => c.ran === command)?.output as string
  if (win) {
    assert.equal(out("Write-Output 'Größe: 5 €'").trim(), 'Größe: 5 €')
    assert.equal(out('Get-ChildItem -Name').trim(), 'größe.txt')
    assert.match(r.said.acts.flatMap((a) => (a.t === 'cmd' && /Write-Output/.test(a.command) ? [a.out ?? ''] : []))[0], /Größe: 5 €/, 'the room shows it right too')
  }
  assert.equal(out(long), '€'.repeat(100000))
})

test('muse: a decision the tool does not take ends the turn with a reason, not a silent wait', async (t) => {
  process.env.FAKE_DECIDE_FAIL = '1'
  const r = await inRoom(t, 'muse', 'ask', [{ run: 'mkdir made' }])
  assert.match(r.said?.error ?? r.wall() ?? '', /did not take|not take the decision/i)
})
