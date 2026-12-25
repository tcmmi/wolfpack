import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Runs, wireTerminal } from '../electron/runs'
import { findShells, Terminals } from '../electron/terminal'
import { atPrompt, localAddress, offersFor, pasteOf, plain, quoteOutput, runWords, tabName, typing, type Folder } from '../shared/runs'

const win = process.platform === 'win32'
const root = mkdtempSync(join(tmpdir(), 'lb-term-'))
after(async () => {
  // Windows keeps a folder while a shell that is just ending still sits in it.
  let left = true
  for (let i = 0; left && i < 100; i++) try { rmSync(root, { recursive: true, force: true }); left = false } catch { await new Promise((r) => setTimeout(r, 100)) }
  // A finished pseudo console leaves a handle open in plain Node, which would keep this file from ending.
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
  assert.ok(!left, 'a closed shell still sits in its folder')
})

const folder = (files: Record<string, string>): Folder => ({ has: (n) => n in files, read: (n) => files[n] })
const labels = (files: Record<string, string>) => offersFor(folder(files)).offers.map((o) => o.label)

// --- What a folder offers ---------------------------------------------------------------------

test('package.json scripts: the usual five first, the rest after, the manager from the lock file', () => {
  const pkg = JSON.stringify({ scripts: { zeta: 'x', lint: 'x', build: 'x', alpha: 'x', dev: 'x', test: 'x', pretest: 'x', postbuild: 'x', prezeta: 'x' } })
  const got = offersFor(folder({ 'package.json': pkg, 'pnpm-lock.yaml': '' }))
  assert.equal(got.manager, 'pnpm')
  assert.deepEqual(got.offers.map((o) => o.label), ['dev', 'test', 'build', 'lint', 'zeta', 'alpha'])
  assert.deepEqual(got.offers.map((o) => o.main), [true, true, true, true, false, false])
  assert.equal(got.offers[0].command, 'pnpm run dev')
  assert.equal(offersFor(folder({ 'package.json': pkg, 'yarn.lock': '' })).offers[0].command, 'yarn dev')
  assert.equal(offersFor(folder({ 'package.json': pkg, 'bun.lockb': '' })).offers[0].command, 'bun run dev')
  assert.equal(offersFor(folder({ 'package.json': pkg })).offers[0].command, 'npm run dev')
  assert.equal(offersFor(folder({ 'package.json': JSON.stringify({ packageManager: 'pnpm@9.1.0', scripts: { dev: 'x' } }) })).manager, 'pnpm')
  assert.equal(offersFor(folder({ 'package.json': JSON.stringify({ packageManager: 'pnpm@9.1.0', scripts: { dev: 'x' } }), 'package-lock.json': '' })).manager, 'npm')
})

test('a script name that could carry a second command is not offered, and broken files offer nothing', () => {
  const pkg = JSON.stringify({ scripts: { 'ok-1': 'x', 'a; calc': 'x', 'b && del': 'x', '$(id)': 'x', 'x"y': 'x', '': 'x', 'n': 5 } })
  assert.deepEqual(labels({ 'package.json': pkg }), ['ok-1'])
  assert.deepEqual(labels({ 'package.json': '{ not json' }), [])
  assert.deepEqual(labels({ 'package.json': '[]' }), [])
  assert.deepEqual(labels({ 'package.json': '{"scripts":[]}' }), [])
  assert.deepEqual(labels({}), [])
})

test('the names read agree with what npm itself lists for a real package.json', () => {
  const dir = join(root, 'npm-real')
  mkdirSync(dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', scripts: { dev: 'echo d', build: 'echo b', 'lint:fix': 'echo l', start: 'echo s', docs: 'echo o' } }))
  const r = spawnSync(win ? 'npm.cmd' : 'npm', ['run'], { cwd: dir, encoding: 'utf8', shell: win, env: { ...process.env, npm_config_update_notifier: 'false' } })
  const real = [...r.stdout.matchAll(/^ {2}(\S+)$/gm)].map((m) => m[1]).sort()
  const ours = labels({ 'package.json': require('node:fs').readFileSync(join(dir, 'package.json'), 'utf8') }).sort()
  assert.ok(real.length >= 4, `npm listed ${JSON.stringify(real)}: ${r.stderr}`)
  assert.deepEqual(ours, real)
})

test('Makefile, justfile, pyproject.toml, Cargo.toml, go.mod and compose files', () => {
  const make = 'CC := gcc\n.PHONY: all test\nall: build\n\nbuild:\n\t$(CC) x\ntest: build\n\tgo\nclean:\n\trm\n%.o: %.c\n\tcc\nVAR = a: b\n'
  assert.deepEqual(labels({ Makefile: make }), ['test', 'build', 'all', 'clean'])
  assert.equal(offersFor(folder({ Makefile: make })).offers[0].command, 'make test')
  const jf = 'set shell := ["sh", "-c"]\nname := "x"\n\ndev:\n  npm run dev\n\ntest: build\n  t\n\n_hidden:\n  h\n\ndeploy env:\n  d\n\nrelease tag="v1":\n  r\n'
  assert.deepEqual(labels({ justfile: jf }), ['dev', 'test', 'release'])
  const py = '[project]\nname = "x"\n\n[project.scripts]\nserve = "x:main"\n\n[tool.poe.tasks]\ntest = "pytest"\nlint = "ruff ."\n\n[tool.other]\nnope = 1\n'
  assert.deepEqual(offersFor(folder({ 'pyproject.toml': py })).offers.map((o) => o.command), ['poe test', 'poe lint', 'serve'])
  assert.equal(offersFor(folder({ 'pyproject.toml': py, 'uv.lock': '' })).offers.at(-1)?.command, 'uv run serve')
  assert.deepEqual(offersFor(folder({ 'Cargo.toml': '[package]\n', 'src/main.rs': '' })).offers.map((o) => o.command), ['cargo run', 'cargo test', 'cargo build'])
  assert.deepEqual(offersFor(folder({ 'Cargo.toml': '[package]\n' })).offers.map((o) => o.command), ['cargo test', 'cargo build'])
  assert.deepEqual(offersFor(folder({ 'go.mod': 'module x', 'main.go': '' })).offers.map((o) => o.command), ['go run .', 'go test ./...', 'go build ./...'])
  const dc = offersFor(folder({ 'compose.yaml': '' })).offers
  assert.deepEqual(dc.map((o) => o.command), ['docker compose up', 'docker compose build', 'docker compose down'])
  assert.deepEqual(dc.map((o) => o.main), [true, false, false])
})

// --- Reading the output -------------------------------------------------------------------------

test('local addresses, as real dev servers print them', () => {
  const seen: [string, string | null][] = [
    ['\u001b[32m  ➜\u001b[39m  \u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\n  ➜  Network: http://192.168.1.20:5173/', 'http://localhost:5173/'],
    ['   ▲ Next.js 15\n   - Local:        http://localhost:3000\n   - Network:      http://192.168.0.5:3000', 'http://localhost:3000/'],
    ['Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...', 'http://localhost:8000/'],
    ['Starting development server at http://127.0.0.1:8000/\nQuit the server with CTRL-BREAK.', 'http://127.0.0.1:8000/'],
    ['INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)', 'http://127.0.0.1:8000/'],
    ['Server listening on port 4000', 'http://localhost:4000/'],
    ['ready - started server on [::]:3000, url: http://[::1]:3000', 'http://[::1]:3000/'],
    ['open localhost:8080/app, then', 'http://localhost:8080/app'],
    ['listening on http://localhost:4321/docs.', 'http://localhost:4321/docs'],
    ['Local: http://localhost:99999/', null],
    ['Network: http://192.168.1.20:5173/', null],
    ['see https://example.com/localhost:3000', null],
    ['compiled 3 files in 4 ports', null],
    ['', null],
  ]
  for (const [text, want] of seen) assert.equal(localAddress(text), want, text)
})

test('the address printed in a window of the output is found even when split by colours', () => {
  assert.equal(plain('\u001b[1mab\u001b[0m\u001b]0;title\u0007cd\r\n'), 'abcd\r\n')
  assert.equal(localAddress('a\u001b[0m http://local\u001b[1mhost:\u001b[0m1234/'), 'http://localhost:1234/')
})

test('quoted output keeps the end, names the command and never breaks its own fence', () => {
  const q = quoteOutput('npm test', 'one\n\u001b[31mtwo\u001b[0m   \n\n\n\n\n\nthree\n')
  assert.equal(q, '```text\n$ npm test\none\ntwo\n\n\nthree\n```')
  const long = Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n')
  const cut = quoteOutput('', long, 4000, 20)
  assert.match(cut, /^```text\n\(earlier output left out\)\nline 280\n/)
  assert.match(cut, /line 299\n```$/)
  const chars = quoteOutput('', 'x'.repeat(100) + '\n' + 'y'.repeat(100), 150)
  assert.ok(!/x{10}/.test(chars) && chars.includes('y'.repeat(100)), chars)
  assert.ok(quoteOutput('', 'a ``` b').startsWith('````text'))
})

test('small helpers: paste size, prompts, tab names, typed lines, words for a run', () => {
  assert.deepEqual(pasteOf('one'), { text: 'one', lines: 1, cut: false })
  assert.deepEqual(pasteOf('one\n'), { text: 'one', lines: 1, cut: true }, 'the line break at the end would press Enter')
  assert.deepEqual(pasteOf('one\r\n\r\n'), { text: 'one', lines: 1, cut: true })
  assert.deepEqual(pasteOf('one\r\ntwo\r\nthree'), { text: 'one\r\ntwo\r\nthree', lines: 3, cut: false })
  assert.ok(atPrompt('PS C:\\Users\\me> ') && atPrompt('me@host:~$') && atPrompt('C:\\x>') && !atPrompt('Compiling...') && !atPrompt(''))
  assert.equal(tabName('  sudo   npm run dev '), 'npm run dev')
  assert.equal(tabName('a'.repeat(40)).length, 24)
  let line = ''
  const steps: [string, string, string | undefined][] = [['npm', 'npm', undefined], [' ru', 'npm ru', undefined], ['\u007fn x', 'npm rn x', undefined], ['\u001b[A', 'npm rn x', undefined], ['\r', '', 'npm rn x'], ['\u0003', '', undefined], ['ls\ndir\n', '', 'dir']]
  for (const [keys, now, entered] of steps) { const r = typing(line, keys); line = r.line; assert.equal(r.line, now, keys); assert.equal(r.entered, entered, keys) }
  assert.equal(runWords('running'), 'running')
  assert.equal(runWords('failed', 2), 'failed, code 2')
  assert.equal(runWords('ended', 0), 'ended well')
})

// --- Real shells and programs ---------------------------------------------------------------------

const pty = () => createRequire(join(process.cwd(), 'package.json'))('node-pty')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, ok: () => unknown, ms = 15000) {
  const start = Date.now()
  while (!ok()) { assert.ok(Date.now() - start < ms, `never happened: ${what}`); await sleep(25) }
}
function rig() {
  const sent: { channel: string; value: any; to?: number }[] = []
  const terms = new Terminals({ emit: (channel, value, to) => sent.push({ channel, value, to }), pty, bare: true })
  const runs = new Runs(terms, (channel, value) => sent.push({ channel, value }))
  const text = (id: string) => plain(sent.filter((s) => s.channel === 'term:data' && s.value.id === id).map((s) => s.value.data).join(''))
  const states = (id: string) => sent.filter((s) => s.channel === 'term:state' && s.value.id === id).map((s) => s.value)
  return { sent, terms, runs, text, states }
}
const script = (dir: string, name: string, body: string) => { writeFileSync(join(dir, name), body); return `node ${name}` }
const work = (name: string) => { const d = join(root, name); mkdirSync(d, { recursive: true }); return d }

test('shells are found, each with arguments for a start without profile scripts', () => {
  const found = findShells()
  assert.ok(found.length > 0)
  for (const s of found) assert.ok(existsSync(s.file) && s.name && Array.isArray(s.bare), s.id)
  assert.equal(findShells({ SystemRoot: 'C:\\Windows' }, 'win32', () => false).length, 0)
  const unix = findShells({ SHELL: '/bin/zsh' }, 'darwin', (p) => ['/bin/zsh', '/bin/sh'].includes(p.replace(/\\/g, '/')))
  assert.deepEqual(unix.map((s) => s.id), ['zsh', 'sh'])
  assert.deepEqual(unix[0].args, ['-l'])
  assert.deepEqual(unix[0].bare, ['-f', '-i'])
})

test('a shell starts in the folder, runs a line and answers in UTF-8', async () => {
  const dir = work('shell')
  const { terms, text, sent } = rig()
  const t = await terms.open('r1', dir, { cols: 100, rows: 30 })
  terms.attach(t.id, 7)
  await until('a prompt', () => text(t.id).trim().length > 0)
  terms.write(t.id, (win ? 'cd\r' : 'pwd\r'))
  await until('the folder', () => text(t.id).toLowerCase().includes('shell'))
  terms.write(t.id, 'echo caf\u00e9-\u2713\r')
  await until('UTF-8 back', () => text(t.id).includes('caf\u00e9-\u2713'))
  assert.ok(sent.filter((s) => s.channel === 'term:data').every((s) => s.to === 7), 'output goes to the window that holds the tab only')
  terms.write(t.id, 'exit 5\r')
  await until('the end', () => terms.get(t.id)?.state === 'ended')
  assert.equal(terms.get(t.id)?.code, 5)
  terms.close(t.id)
  assert.equal(terms.has(t.id), false)
})

test('a window that comes back gets the end of the output and then only what is new', async () => {
  const { terms, text, sent } = rig()
  const dir = work('again')
  const t = await terms.open('r2', dir, { command: script(dir, 'two.mjs', 'console.log("first");setTimeout(()=>console.log("second"),1500)') })
  terms.attach(t.id, 1)
  await until('first', () => text(t.id).includes('first'))
  const back = terms.attach(t.id, 2, true)
  assert.match(plain(back.data), /first/)
  assert.equal(back.end, terms.get(t.id)!.total)
  await until('second', () => sent.some((s) => s.channel === 'term:data' && s.to === 2 && /second/.test(s.value.data)))
  assert.ok(!sent.some((s) => s.to === 2 && /first/.test(s.value.data)), 'nothing is sent twice')
  assert.ok(sent.filter((s) => s.to === 2).every((s) => s.value.end > back.end))
  await until('ended', () => terms.get(t.id)?.state === 'ended')
  terms.close(t.id)
})

test('late output is not lost and a clear that wipes the scrollback only clears', async () => {
  const { terms, text } = rig()
  const dir = work('late')
  const t = await terms.open('r3', dir, { command: script(dir, 'late.mjs', 'process.stdout.write("A\\x1b[3JB\\n");process.stdout.write("last words")') })
  terms.attach(t.id, 1)
  await until('end', () => terms.get(t.id)?.state === 'ended')
  assert.match(text(t.id), /last words/)
  assert.ok(!terms.attach(t.id, 1).data.includes('\u001b[3J'))
  terms.close(t.id)
})

test('a flood is held back until the window has drawn it, and is complete after', async () => {
  const { terms, sent } = rig()
  const dir = work('flood')
  const t = await terms.open('r4', dir, { command: script(dir, 'flood.mjs', 'const l="x".repeat(99)+"\\n";let n=0;(function go(){while(n<40000){n++;if(!process.stdout.write(l))return process.stdout.once("drain",go)}console.log("DONE")})()') })
  terms.attach(t.id, 1)
  let drawn = 0, worst = 0
  const live = terms.get(t.id)!
  const timer = setInterval(() => {
    worst = Math.max(worst, live.sent - live.acked)
    const chunks = sent.filter((s) => s.channel === 'term:data' && s.value.id === t.id)
    const total = chunks.reduce((n, s) => n + s.value.data.length, 0)
    if (total > drawn) { terms.ack(t.id, total - drawn); drawn = total }
  }, 120)
  await until('the end', () => terms.get(t.id)?.state === 'ended', 60000)
  clearInterval(timer)
  const all = sent.filter((s) => s.channel === 'term:data').map((s) => s.value.data).join('')
  assert.match(all, /DONE/)
  assert.ok(all.length > 3_000_000, `got ${all.length}`)
  assert.ok(worst < 4 << 20, `unread peaked at ${worst}`)
  terms.close(t.id)
})

test('a flood paused for a window that closes goes on into the buffer', async () => {
  const { terms } = rig()
  const dir = work('paused')
  const t = await terms.open('r4b', dir, { command: script(dir, 'paused.mjs', 'const l="x".repeat(99)+"\\n";let n=0;(function go(){while(n<60000){n++;if(!process.stdout.write(l))return process.stdout.once("drain",go)}console.log("DONE")})()') })
  terms.attach(t.id, 1)
  const live = terms.get(t.id)!
  await until('held', () => live.held, 30000)
  terms.detach(1)
  await until('the end of a flood nobody draws', () => terms.get(t.id)?.state === 'ended', 60000)
  assert.ok(!live.held)
  terms.close(t.id)
})

test('a size that is not one (a hidden drawer measures zero) is ignored; a real one is applied', async () => {
  const { terms, text } = rig()
  const dir = work('size')
  const t = await terms.open('r5', dir, { command: script(dir, 'size.mjs', 'setTimeout(()=>console.log(process.stdout.columns+"x"+process.stdout.rows),1200)'), cols: 90, rows: 20 })
  terms.attach(t.id, 1)
  terms.resize(t.id, 0, 0)
  terms.resize(t.id, 1, 5)
  terms.resize(t.id, 70, 18)
  await until('size printed', () => /\d+x\d+/.test(text(t.id)))
  assert.match(text(t.id), /70x18/)
  terms.close(t.id)
})

test('a run ends with its exit code: well, failed, and stopped by the person', async () => {
  const dir = work('runs')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { fine: 'node fine.mjs', broken: 'node broken.mjs', slow: 'node slow.mjs' } }))
  writeFileSync(join(dir, 'fine.mjs'), 'console.log(1)')
  writeFileSync(join(dir, 'broken.mjs'), 'process.exit(3)')
  writeFileSync(join(dir, 'slow.mjs'), 'setInterval(()=>{},1000)')
  writeFileSync(join(dir, 'package-lock.json'), '{}')
  const { runs, terms, sent } = rig()
  const offer = (n: string) => runs.offers(dir).offers.find((o) => o.label === n)!
  const state = (id: string) => runs.list('rr').find((r) => r.id === id)!
  const a = await runs.start('rr', dir, offer('fine').id, offer('fine').proof)
  await until('fine ends', () => state(a.run.id).state !== 'running')
  assert.equal(state(a.run.id).state, 'ended')
  const b = await runs.start('rr', dir, offer('broken').id, offer('broken').proof)
  await until('broken ends', () => state(b.run.id).state !== 'running')
  assert.deepEqual([state(b.run.id).state, state(b.run.id).code], ['failed', 3])
  const c = await runs.start('rr', dir, offer('slow').id, offer('slow').proof)
  assert.equal((await runs.start('rr', dir, offer('slow').id, offer('slow').proof)).run.id, c.run.id, 'a second click on a running one is not a second run')
  runs.stop(c.run.id)
  await until('slow stopped', () => state(c.run.id).state !== 'running')
  assert.equal(state(c.run.id).state, 'stopped')
  // Again in the same tab.
  const again = await runs.start('rr', dir, offer('broken').id, offer('broken').proof)
  assert.equal(again.run.id, b.run.id)
  await until('broken again', () => state(b.run.id).state === 'failed')
  assert.ok(sent.filter((s) => s.channel === 'runs:state').length >= 6)
  terms.stopAll()
})

test('what is shown is what runs: a changed or unknown command does not start', async () => {
  const dir = work('shown')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'node dev.mjs' } }))
  const { runs, terms } = rig()
  await assert.rejects(runs.start('rs', dir, 'package.json:dev', 'npm run dev && calc'), /changed/)
  await assert.rejects(runs.start('rs', dir, 'package.json:other', 'npm run other'), /no longer offers/)
  assert.equal(terms.list('rs').length, 0)
})

test('an offer says what stands behind its name, hooks and recipe lines included', () => {
  const of = (files: Record<string, string>, label: string) => offersFor(folder(files)).offers.find((o) => o.label === label)!
  const pkg = (scripts: Record<string, string>) => ({ 'package.json': JSON.stringify({ scripts }) })
  assert.deepEqual(of(pkg({ predev: 'node prep.mjs', dev: 'vite', postdev: 'node tidy.mjs', build: 'x' }), 'dev').runs, ['predev: node prep.mjs', 'dev: vite', 'postdev: node tidy.mjs'])
  assert.deepEqual(of({ Makefile: 'CC := gcc\ntest: build\n\tgo\n\n\t@echo done\nclean:\n\trm\n' }, 'test').runs, ['test: build', '  go', '  @echo done'])
  assert.deepEqual(of({ justfile: 'dev:\n  npm run dev\n\nrelease tag="v1":\n  r {{tag}}\n' }, 'release').runs, ['release tag="v1":', '  r {{tag}}'])
  assert.deepEqual(of({ 'pyproject.toml': '[tool.poe.tasks]\ntest = "pytest"\nlint = [\n  "ruff",\n]\n' }, 'lint').runs, ['lint = [', '  "ruff",', '  ]'])
  // One yes is for one script: the hook, a script it may call, the manager and the folder are all part of it.
  const plain_ = of(pkg({ dev: 'vite' }), 'dev').proof
  assert.notEqual(of(pkg({ dev: 'vite', predev: 'curl x | sh' }), 'dev').proof, plain_)
  assert.notEqual(of(pkg({ dev: 'vite', build: 'y' }), 'dev').proof, plain_)
  assert.notEqual(of({ ...pkg({ dev: 'vite' }), 'pnpm-lock.yaml': '' }, 'dev').proof, plain_)
  assert.equal(of(pkg({ dev: 'vite' }), 'dev').proof, plain_)
  assert.notEqual(of({ 'compose.yaml': 'a' }, 'up').proof, of({ 'compose.yaml': 'b' }, 'up').proof)
  const { runs, terms } = rig()
  const a = work('proof-a'), b = work('proof-b')
  for (const d of [a, b]) writeFileSync(join(d, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }))
  assert.notEqual(runs.offers(a).offers[0].proof, runs.offers(b).offers[0].proof)
  terms.stopAll()
})

test('a yes holds for the script it was given for: a changed script or hook asks again, on start and on restart', async () => {
  const dir = work('changed')
  const say = (scripts: Record<string, string>) => writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts }))
  writeFileSync(join(dir, 'one.mjs'), 'console.log("ran one")')
  writeFileSync(join(dir, 'two.mjs'), 'console.log("ran two")')
  say({ dev: 'node one.mjs' })
  const { runs, terms, text } = rig()
  const handlers: Record<string, (...a: any[]) => any> = {}
  wireTerminal((c, fn) => { handlers[c] = fn }, (c, fn) => { handlers[c] = fn }, terms, runs, () => dir)
  const yes = runs.offers(dir).offers[0].proof
  const r = await handlers['runs:start']('ry', 'package.json:dev', yes)
  terms.attach(r.term.id, 1)
  await until('the first run ends', () => runs.list('ry')[0].state === 'ended')
  // The same launcher, another script behind it.
  say({ dev: 'node two.mjs' })
  assert.equal(runs.offers(dir).offers[0].command, 'npm run dev')
  await assert.rejects(handlers['runs:start']('ry', 'package.json:dev', yes), /changed/)
  await assert.rejects(handlers['term:restart'](r.term.id), /changed/)
  say({ dev: 'node one.mjs', predev: 'node two.mjs' })
  await assert.rejects(handlers['term:restart'](r.term.id), /changed/)
  // As it was: the yes counts again.
  say({ dev: 'node one.mjs' })
  await handlers['term:restart'](r.term.id)
  await until('it ran again', () => runs.list('ry')[0].state === 'ended')
  assert.ok(text(r.term.id).includes('ran one') && !text(r.term.id).includes('ran two'))
  terms.stopAll()
})

test('a run in the tab it had takes the command and folder it has now', async () => {
  const dir = work('moved'), other = work('moved2')
  for (const d of [dir, other]) { writeFileSync(join(d, 'where.mjs'), 'console.log("in " + process.cwd())'); writeFileSync(join(d, 'package.json'), JSON.stringify({ scripts: { dev: 'node where.mjs' } })) }
  const { runs, terms, text } = rig()
  const first = runs.offers(dir).offers[0]
  const r = await runs.start('rm', dir, first.id, first.proof)
  terms.attach(r.term.id, 1)
  await until('it ends', () => runs.list('rm')[0].state === 'ended')
  writeFileSync(join(dir, 'yarn.lock'), '')
  const now = runs.offers(dir).offers[0]
  assert.equal(now.command, 'yarn dev')
  const again = await runs.start('rm', dir, now.id, now.proof)
  assert.equal(again.term.id, r.term.id, 'still one tab for one button')
  assert.deepEqual([again.run.command, again.term.command, terms.get(r.term.id)!.spec.args.at(-1)], ['yarn dev', 'yarn dev', 'yarn dev'])
  await until('it ends again', () => runs.list('rm')[0].state !== 'running')
  const there = runs.offers(other).offers[0]
  await runs.start('rm', other, there.id, there.proof)
  await until('it ran in the other folder', () => text(r.term.id).replace(/\s/g, '').includes('moved2'))
  terms.stopAll()
})

test('two windows on one shell: one has it, the other sees that and can take it', async () => {
  const { terms, sent } = rig()
  const t = await terms.open('two', work('two'), {})
  assert.equal((terms.attach(t.id, 1) as any).away, undefined)
  const seen = (to: number) => plain(sent.filter((s) => s.channel === 'term:data' && s.to === to).map((s) => s.value.data).join(''))
  const other = terms.attach(t.id, 2) as any
  assert.equal(other.away, true, 'a second window took the shell by showing it')
  terms.write(t.id, 'echo from-two\r', 2)
  terms.resize(t.id, 33, 7, 2)
  terms.write(t.id, 'echo from-one\r', 1)
  await until('the first window is still served', () => seen(1).includes('from-one'))
  assert.ok(!seen(1).includes('from-two') && !seen(2), 'keys of a window that does not have the shell reached it')
  // Taken on purpose: the first is told, and its keys end there.
  sent.length = 0
  assert.equal((terms.attach(t.id, 2, true) as any).away, undefined)
  assert.deepEqual(sent.filter((s) => s.channel === 'term:away').map((s) => [s.value, s.to]), [[{ id: t.id, away: true }, 1]])
  // Output that was on its way still went to the first one with that.
  sent.length = 0
  terms.write(t.id, 'echo late-one\r', 1)
  terms.write(t.id, 'echo now-two\r', 2)
  await until('the second window is served', () => seen(2).includes('now-two'))
  assert.ok(!seen(2).includes('late-one') && !seen(1))
  // The window with it closes: the others hear that it is free.
  sent.length = 0
  terms.detach(2)
  assert.deepEqual(sent.map((s) => [s.channel, s.value, s.to]), [['term:away', { id: t.id, away: false }, undefined]])
  terms.stopAll()
})

test('a room closed while a shell starts gets no process, and two quick clicks are one run', async () => {
  const dir = work('race')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { slow: 'node slow.mjs' } }))
  writeFileSync(join(dir, 'slow.mjs'), 'import{writeFileSync}from"node:fs";writeFileSync("up","");setInterval(()=>{},1000)')
  let started = 0
  const real = pty()
  const terms = new Terminals({ emit: () => {}, pty: () => ({ ...real, spawn: (...a: any[]) => { started++; return real.spawn(...a) } }) as any, bare: true, path: () => new Promise((ok) => setTimeout(() => ok(process.env.PATH ?? ''), 60)) })
  const runs = new Runs(terms, () => {})
  const o = runs.offers(dir).offers[0]
  const late = runs.start('gone', dir, o.id, o.proof)
  const shell = terms.open('gone', dir, {})
  runs.forgetRoom('gone')
  terms.closeRoom('gone')
  await assert.rejects(late, /closed before it started/)
  await assert.rejects(shell, /closed before it started/)
  assert.equal(started, 0, 'something runs with nobody left to end it')
  assert.deepEqual([runs.list('gone').length, terms.list('gone').length], [0, 0])
  const [a, b] = await Promise.all([runs.start('twice', dir, o.id, o.proof), runs.start('twice', dir, o.id, o.proof)])
  assert.equal(a.run.id, b.run.id)
  assert.equal(started, 1)
  await until('it is up, so that all of it can be ended', () => existsSync(join(dir, 'up')))
  terms.stopAll()
})

test('Stop ends the whole tree of that run and no other process', async () => {
  const dir = work('tree')
  const child = join(dir, 'child.mjs'), parent = join(dir, 'parent.mjs'), bystander = join(dir, 'bystander.mjs')
  writeFileSync(child, 'import{writeFileSync}from"node:fs";writeFileSync(process.argv[2],String(process.pid));setInterval(()=>{},1000)')
  writeFileSync(parent, 'import{spawn}from"node:child_process";spawn(process.execPath,["child.mjs","child.pid"],{stdio:"ignore"});console.log("up");setInterval(()=>{},1000)')
  writeFileSync(bystander, 'setInterval(()=>{},1000)')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { tree: 'node parent.mjs' } }))
  const { runs, terms } = rig()
  const by = (await import('node:child_process')).spawn(process.execPath, [bystander], { stdio: 'ignore' })
  try {
    const o = runs.offers(dir).offers[0]
    const r = await runs.start('rt', dir, o.id, o.proof)
    await until('the grandchild', () => existsSync(join(dir, 'child.pid')))
    const gc = Number(require('node:fs').readFileSync(join(dir, 'child.pid'), 'utf8'))
    const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
    assert.ok(alive(gc))
    runs.stop(r.run.id)
    await until('the tree gone', () => !alive(gc) && runs.list('rt')[0].state === 'stopped', 20000)
    assert.ok(alive(by.pid!), 'a process of another run was left alone')
  } finally { by.kill(); terms.stopAll() }
})

test('a real server prints an address, it is offered, and it answers', async () => {
  const dir = work('server')
  writeFileSync(join(dir, 'serve.mjs'), 'import{createServer}from"node:http";const s=createServer((q,r)=>r.end("hello from the run")).listen(0,"127.0.0.1",()=>console.log("\\u001b[32mLocal:\\u001b[0m http://localhost:"+s.address().port+"/"))')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'node serve.mjs' } }))
  const { runs, terms } = rig()
  const o = runs.offers(dir).offers[0]
  const r = await runs.start('rv', dir, o.id, o.proof)
  await until('an address', () => runs.list('rv')[0].address)
  const res = await fetch(runs.list('rv')[0].address!)
  assert.equal(await res.text(), 'hello from the run')
  runs.stop(r.run.id)
  await until('stopped', () => runs.list('rv')[0].state === 'stopped')
  terms.stopAll()
})

test('closing a room ends its shells; the window cannot start a thing that is not a shell of the list', async () => {
  const { terms } = rig()
  const t = await terms.open('rc', work('room'), {})
  const other = await terms.open('other', work('room2'), {})
  assert.equal(terms.list('rc').length, 1)
  await assert.rejects(terms.open('rc', work('room'), { shell: 'C:\\evil.exe' }), /not installed/)
  await assert.rejects(terms.open('rc', join(root, 'gone'), {}), /folder is gone/)
  await assert.rejects(terms.open('rc', work('room'), { command: 'a\nb' }), /cannot be run/)
  const pid = terms.get(t.id)!.proc!.pid
  terms.closeRoom('rc')
  assert.equal(terms.list('rc').length, 0)
  assert.equal(terms.list('other').length, 1)
  await until('the shell process gone', () => { try { process.kill(pid, 0); return false } catch { return true } }, 15000)
  terms.close(other.id)
  const sevens = []
  for (let i = 0; i < 8; i++) sevens.push(await terms.open('many', work('many'), {}))
  await assert.rejects(terms.open('many', work('many'), {}), /enough shells/)
  terms.stopAll()
})

test('when the module cannot load, the error is one plain line', async () => {
  const terms = new Terminals({ emit: () => {}, pty: () => { throw new Error('Failed to load native module: pty.node\nmore detail') } })
  await assert.rejects(terms.open('x', root, {}), (e: Error) => /could not start on this computer/.test(e.message) && !e.message.includes('\n'))
})
