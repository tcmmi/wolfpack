import assert from 'node:assert/strict'
import { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { autoNote, commandFor, newer, toolFor, tools, versionOf, type ToolId, type ToolUpdate } from '../shared/versions'
import { installation, latest, startTool, toolBusy, ToolVersions, wireToolVersions } from '../electron/toolversions'

const folder = () => mkdtempSync(join(tmpdir(), 'lb-tool versions-'))
function file(path: string, text = '') {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, { mode: 0o755 })
  return path
}

test('tool versions: compare numbers and accept only a complete release number', () => {
  assert.ok(newer('2.1.352', '2.1.350'))
  assert.ok(newer('2.10.0', '2.9.999'))
  assert.ok(!newer('2.10.0', '2.10.0'))
  assert.ok(!newer('0.9.0', '1.0.0'))
  assert.ok(!newer('3.0.0-rc', '2.0.0'))
  assert.equal(versionOf('2.1.350 (Claude Code)\n'), '2.1.350')
  assert.equal(versionOf('codex-cli 0.123.0'), '0.123.0')
  assert.equal(versionOf('OpenCode 1.2.3'), '1.2.3')
  assert.equal(versionOf('Requires node 22.1.0'), undefined)
  assert.equal(versionOf('1.2.3+nightly'), undefined)
  assert.equal(toolFor({ id: 'team', kin: 'claude', via: 'cli', bin: 'claude' }), 'claude')
  assert.equal(toolFor({ id: 'my-opencode', via: 'cli', bin: 'opencode' }), 'opencode')
  assert.equal(toolFor({ id: 'codex', via: 'api', bin: 'codex' }), undefined)
  assert.equal(toolFor({ id: 'mine', via: 'cli', bin: 'mine' }), undefined)
})

test('tool versions: fixed sources accept text and npm JSON, with no identity, redirects or unbounded reads', async (t) => {
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(req.headers['user-agent'] ?? '')
    if (req.url === '/redirect') return res.writeHead(302, { location: '/latest' }).end()
    if (req.url === '/huge') { res.write(' '.repeat(140000)); return res.end('1.2.3') }
    if (req.url === '/stall') return res.write('1.')
    if (req.url === '/error') return res.writeHead(503).end('1.2.3')
    if (req.url === '/bad') return res.end('1.2.3\nrun this')
    if (req.url === '/json') return res.end(JSON.stringify({ version: '0.10.0', other: 'ignored' }))
    if (req.url === '/latest') return res.end('2.1.352\n')
    res.end(decodeURIComponent(req.url!.slice(1)))
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  t.after(() => { server.closeAllConnections(); server.close() })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = `http://127.0.0.1:${addr.port}/`
  const get = (path: string, json = false, ms = 1000) => latest({ url: base + path, json }, ms)
  assert.equal(await get('latest'), '2.1.352')
  assert.equal(await get('json', true), '0.10.0')
  for (const path of ['bad', 'error', 'huge', 'redirect', 'json']) assert.equal(await get(path), undefined, path)
  for (const version of [null, 3, ['1.2.3'], '3.2.1 ', 'v2.1.3', '2.0.1-rc.3', '3..2', '1.2.3\n', '1.2.3 & echo', '1.2.' + '1'.repeat(100)]) {
    assert.equal(await get(encodeURIComponent(JSON.stringify({ version })), true), undefined)
  }
  assert.equal(await get('latest', true), undefined)
  assert.equal(await get('stall', false, 80), undefined)
  assert.ok(requests.every((ua) => ua === 'wolfpack'))
  server.closeAllConnections()
  await new Promise<void>((done) => server.close(() => done()))
  assert.equal(await get('latest'), undefined, 'offline')
})

test('tool versions: Windows npm shims name the right prefix, even with spaces', async () => {
  const dir = folder()
  const prefix = join(dir, 'custom npm')
  const target = 'node_modules\\@openai\\codex\\bin\\codex.js'
  file(join(prefix, ...target.split('\\')))
  for (const base of ['%~dp0', '%dp0%\\']) {
    const shim = file(join(prefix, 'codex.cmd'), `@echo off\r\n"%_prog%" "${base}${target}" %*\r\n`)
    const how = await installation('codex', shim)
    assert.deepEqual(how, { how: 'npm', prefix })
    const cmd = commandFor('codex', how)
    assert.equal(cmd.program, 'npm')
    assert.deepEqual(cmd.args, ['install', '-g', '--prefix', prefix, '@openai/codex@latest'])
    assert.ok(cmd.line.includes(prefix))
  }
  assert.equal((await installation('gemini', join(prefix, 'codex.cmd'))).how, 'unknown')
  assert.equal((await installation('codex', file(join(dir, 'codex.cmd'), '@echo off\r\necho npm'))).how, 'unknown')
})

test('tool versions: follow links and Unix npm wrappers without executing them', async () => {
  const dir = folder()
  const target = file(join(dir, 'lib', 'node_modules', '@google', 'gemini-cli', 'dist', 'index.js'))
  const wrapper = file(join(dir, 'bin', 'gemini'), '#!/bin/sh\nexec node "$basedir/../lib/node_modules/@google/gemini-cli/dist/index.js" "$@"')
  assert.deepEqual(await installation('gemini', wrapper), { how: 'npm', prefix: dir })
  const link = join(dir, 'linked')
  symlinkSync(dirname(target), link, process.platform === 'win32' ? 'junction' : 'dir')
  assert.deepEqual(await installation('gemini', join(link, 'index.js')), { how: 'npm', prefix: dir })
  const local = file(join(dir, 'node_modules', '.bin', 'gemini.cmd'), '"%~dp0\\..\\@google\\gemini-cli\\dist\\index.js" %*')
  assert.equal((await installation('gemini', local)).how, 'unknown')
})

test('tool versions: identify the owner before choosing the update program', async () => {
  const dir = folder()
  for (const [id, path, how, program, args] of [
    ['claude', '.local/bin/claude.exe', 'native', 'claude', ['update']],
    ['claude', '.local/share/claude/versions/2.1.350', 'native', 'claude', ['update']],
    ['opencode', '.opencode/bin/opencode', 'native', 'opencode', ['upgrade']],
    ['codex', 'Local/pnpm/global/5/node_modules/@openai/codex/bin/codex.js', 'pnpm', 'pnpm', ['add', '-g', '@openai/codex@latest']],
    ['gemini', '.local/share/pnpm/gemini', 'pnpm', 'pnpm', ['add', '-g', '@google/gemini-cli@latest']],
    ['opencode', '.bun/bin/opencode.exe', 'bun', 'bun', ['add', '-g', 'opencode-ai@latest']],
    ['codex', '.bun/install/global/node_modules/@openai/codex/bin/codex.js', 'bun', 'bun', ['add', '-g', '@openai/codex@latest']],
    ['opencode', 'opt/homebrew/Cellar/opencode/1.2.0/bin/opencode', 'brew', 'brew', ['upgrade', 'opencode']],
    ['claude', 'usr/local/Caskroom/claude-code/2.1.350/claude', 'brew', 'brew', ['upgrade', '--cask', 'claude-code']],
    ['codex', 'opt/homebrew/Caskroom/codex/0.125.0/codex', 'brew', 'brew', ['upgrade', '--cask', 'codex']],
  ] as const) {
    const install = await installation(id, file(join(dir, path)))
    assert.equal(install.how, how, path)
    const cmd = commandFor(id, install)
    assert.equal(cmd.program, program, path)
    assert.deepEqual(cmd.args, args, path)
  }
})

test('tool versions: Windows stores and unknown installs only offer a line to copy', async () => {
  const dir = folder()
  for (const [path, how, line] of [
    ['Microsoft/WinGet/Links/claude.exe', 'winget', /winget upgrade/],
    ['WinGet/Packages/Anthropic.ClaudeCode_abc/claude.exe', 'winget', /winget upgrade/],
    ['scoop/shims/claude.exe', 'scoop', /scoop update/],
    ['scoop/apps/claude-code/current/claude.exe', 'scoop', /scoop update/],
    ['ProgramData/chocolatey/bin/claude.exe', 'choco', /choco upgrade/],
    ['tools/claude.exe', 'unknown', /./],
  ] as const) {
    const install = await installation('claude', file(join(dir, path)))
    assert.equal(install.how, how, path)
    const cmd = commandFor('claude', install)
    assert.match(cmd.line, line)
    assert.equal(cmd.program, undefined)
  }
})

const agent = (id: ToolId) => ({ id, via: 'cli' as const, bin: id, found: true, version: '1.2.3' })

test('tool versions: an OpenCode connector naming its Windows shim checks that exact program', async () => {
  const dir = folder()
  const prefix = join(dir, 'npm')
  const path = file(join(prefix, 'opencode.cmd'), '@node "%~dp0node_modules\\opencode-ai\\bin\\opencode" %*')
  file(join(prefix, 'node_modules', 'opencode-ai', 'bin', 'opencode'))
  const a = { ...agent('opencode'), id: 'my-opencode', bin: 'opencode.cmd' }
  const versions = new ToolVersions({
    dir, agents: () => [a], on: () => false, busy: () => false, emit() {},
    find: async (name) => name === 'opencode.cmd' ? path : '',
  })
  const [v] = await versions.list()
  assert.equal(v?.id, 'opencode')
  assert.equal(v.how, 'npm')
  assert.equal(v.prefix, prefix)
  assert.equal(toolFor({ ...a, bin: path }), undefined)
})

test('tool versions: manual checks share one hour, daily checks opt in after five minutes and survive restarts', async () => {
  const dir = folder()
  let now = Date.now(), on = false, calls = 0
  const tool = file(join(dir, '.local', 'bin', 'claude.exe'))
  const deps = {
    dir, now: () => now, on: () => on, busy: () => false, emit() {},
    agents: () => [agent('claude'), { ...agent('claude'), id: 'claude-other', kin: 'claude' }, { ...agent('gemini'), found: false }, { ...agent('codex'), id: 'unknown', bin: 'other' }],
    find: async (id: string) => id === 'claude' ? tool : '',
    read: async (id: ToolId) => { assert.equal(id, 'claude'); calls++; return '1.2.4' },
  }
  const versions = new ToolVersions(deps)
  assert.equal((await versions.list()).length, 1)
  assert.equal((await versions.list())[0].newest, undefined)
  now += 6 * 60000
  await versions.daily()
  assert.equal(calls, 0)
  on = true
  const fresh = new ToolVersions(deps)
  now += 299999
  await fresh.daily()
  assert.equal(calls, 0)
  now++
  await fresh.daily()
  assert.equal(calls, 1)
  const [v] = await fresh.check()
  assert.equal(v.installed, '1.2.3')
  assert.equal(v.newest, '1.2.4')
  assert.equal(v.how, 'native')
  assert.equal(v.canUpdate, true)
  assert.equal(calls, 1)
  const again = new ToolVersions(deps)
  now += 3600001
  await again.daily()
  assert.equal(calls, 1)
  await Promise.all([again.check(), again.check()])
  assert.equal(calls, 2)
  now += 86400000
  await again.daily()
  assert.equal(calls, 3)
})

// The only programs in this lookup table are scripts written here and run by the test's own Node.
function standIns(ids: ToolId[] = ['claude', 'codex']) {
  const dir = folder()
  const prefix = join(dir, 'my npm (R&D)')
  const win = process.platform === 'win32'
  const programs = new Map<string, string>()
  function shim(name: string, script: string, code: string) {
    const bin = win ? prefix : join(prefix, 'bin')
    file(join(bin, script), code)
    const path = file(join(bin, name + (win ? '.cmd' : '')), win
      ? `@echo off\r\n"${process.execPath}" "%~dp0${script.replace(/\//g, '\\')}" %*\r\n`
      : `#!/bin/sh\nbasedir=$(dirname "$0")\nexec "${process.execPath}" "$basedir/${script}" "$@"\n`)
    programs.set(name, path)
  }
  const agents = ids.map(agent)
  const events: ToolUpdate[] = []
  const busy = new Set<ToolId>()
  const log = join(dir, 'runs')
  const runs = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string[]) : []
  const mode = (id: ToolId, value: string) => file(join(dir, id + '.mode'), value)
  for (const id of ids) {
    mode(id, 'ok')
    shim(id, (win ? '' : '../lib/') + 'node_modules/' + tools[id].pkg + '/probe.cjs', `
      const fs = require('node:fs')
      if (process.argv.slice(2).join() !== '--version') process.exit(21)
      const mode = fs.readFileSync(${JSON.stringify(join(dir, id + '.mode'))}, 'utf8')
      if (mode === 'broken') { console.error('Cannot load the agent'); process.exit(1) }
      if (mode === 'bad answer') console.log('Requires Node 22.1.0')
      else console.log(fs.readFileSync(${JSON.stringify(join(dir, id + '.version'))}, 'utf8'))
    `)
  }
  shim('npm', 'manager.cjs', `
    const fs = require('node:fs'), { join } = require('node:path')
    const dir = ${JSON.stringify(dir)}
    const args = process.argv.slice(2)
    fs.appendFileSync(join(dir, 'runs'), JSON.stringify(args) + '\\n')
    const id = Object.entries(${JSON.stringify(tools)}).find(([, v]) => v.pkg + '@latest' === args.at(-1))?.[0]
    if (!id || args[3] !== ${JSON.stringify(prefix)}) process.exit(31)
    const started = Date.now()
    function step() {
      const mode = fs.readFileSync(join(dir, id + '.mode'), 'utf8')
      if (mode === 'wait' && Date.now() - started < 15000) return setTimeout(step, 25)
      if (mode === 'fail') {
        console.error('first noise')
        for (let n = 0; n < 20; n++) console.error('line ' + n)
        console.error('\\x1b[31mCould not finish\\x1b[0m')
        process.exitCode = 2
        return
      }
      fs.writeFileSync(join(dir, id + '.version'), mode === 'old' ? '1.2.3' : mode === 'partial' ? '1.2.4' : '2.0.0')
    }
    step()
  `)
  const deps = {
    dir, agents: () => agents, on: () => false, busy: (id: ToolId) => busy.has(id),
    find: async (name: string) => programs.get(name) ?? '', read: async () => '2.0.0', emit: (e: ToolUpdate) => events.push(e),
  }
  const service = new ToolVersions(deps)
  const states = (id: ToolId) => events.filter((e) => e.id === id).map((e) => e.state)
  return { service, runs, mode, busy, states, prefix, programs, agents, deps }
}

async function until(ready: () => boolean) {
  const start = Date.now()
  while (!ready()) {
    if (Date.now() - start > 8000) assert.fail('Stand-in did not start')
    await wait(20)
  }
}

test('tool updates: only a known tool with a newer version and an identified owner can run', async () => {
  const { service, programs, runs } = standIns()
  for (const id of ['__proto__', 'constructor', 'npm', 'codex latest', 'gemini', {}, undefined]) {
    await assert.rejects(service.update(id), /unknown|installed/i)
    assert.equal(service.stop(id), false)
  }
  assert.equal((await service.update('claude')).state, 'failed')
  programs.set('codex', file(join(folder(), 'scoop', 'shims', 'codex.exe')))
  const list = await service.check()
  assert.equal(list.find((v) => v.id === 'codex')?.canUpdate, false)
  assert.equal((await service.update('codex')).state, 'failed')
  assert.deepEqual(runs(), [])
})

test('tool updates: one npm job at a time, double click runs once, verified result reaches the list', async () => {
  const { service, runs, mode, states, prefix } = standIns()
  await service.check()
  mode('claude', 'wait')
  const first = service.update('claude')
  const twice = service.update('claude')
  const second = service.update('codex')
  await until(() => runs().length >= 1)
  assert.deepEqual(states('claude'), ['queued', 'running'])
  assert.deepEqual(states('codex'), ['queued'])
  assert.deepEqual(runs(), [['install', '-g', '--prefix', prefix, '@anthropic-ai/claude-code@latest']])
  mode('claude', 'ok')
  for (const result of await Promise.all([first, twice, second])) {
    assert.equal(result.state, 'done', result.error ?? 'The verified update should finish')
    assert.equal(result.version, '2.0.0')
  }
  assert.deepEqual(states('codex'), ['queued', 'running', 'done'])
  assert.deepEqual(states('claude'), ['queued', 'running', 'done'])
  assert.equal(runs().length, 2)
  assert.ok((await service.list()).every((row) => row.installed === '2.0.0' && !row.canUpdate))
})

// Switched on by the person, a newer version installs by itself: only while the tool is not working,
// told when done, and after a failure the same version waits a day.
test('tool updates: installed by themselves when switched on, only while the tool is idle, and a failure waits a day', async () => {
  const { service, runs, mode, busy, deps } = standIns(['claude'])
  let install = false, now = Date.now()
  Object.assign(deps, { install: () => install, now: () => now })
  await service.check()
  // Off, as it starts: nothing installs.
  assert.deepEqual(await service.auto(), [])
  assert.equal(runs().length, 0)
  install = true
  // At work: it waits.
  busy.add('claude')
  assert.deepEqual(await service.auto(), [])
  assert.equal(runs().length, 0)
  busy.delete('claude')
  // A failure is told, and not tried again the same day.
  mode('claude', 'fail')
  const [failed] = await service.auto()
  assert.equal(failed?.state, 'failed')
  assert.equal(runs().length, 1)
  assert.deepEqual(await service.auto(), [])
  assert.equal(runs().length, 1, 'not again the same day')
  // A day later it is tried again, and the verified version is told.
  now += 25 * 3600e3
  mode('claude', 'ok')
  const [done] = await service.auto()
  assert.deepEqual([done?.state, done?.version], ['done', '2.0.0'])
  // Up to date: nothing more to do.
  assert.deepEqual(await service.auto(), [])
  assert.equal(runs().length, 2)
})

// An installer that runs but leaves the tool older than the newest it was told of, a lagging mirror
// say, would otherwise run again every five minutes and be told as updated each time.
test('tool updates: one that ends older than the newest waits a day like a failure, also after a restart, and says so', async () => {
  const { service, runs, mode, deps } = standIns(['claude'])
  let now = Date.now()
  Object.assign(deps, { install: () => true, now: () => now })
  await service.check()
  mode('claude', 'old')
  const [old] = await service.auto()
  assert.deepEqual([old?.state, old?.version, old?.newest], ['old', '1.2.3', '2.0.0'])
  assert.equal(autoNote(old, 'Claude Code'), 'Claude Code is still at 1.2.3: the installer did not bring 2.0.0. Wolfpack tries again tomorrow.')
  assert.deepEqual(await service.auto(), [], 'not again on the next round')
  const restarted = new ToolVersions(deps)
  await restarted.check()
  assert.deepEqual(await restarted.auto(), [], 'nor after a restart the same day')
  assert.equal(runs().length, 1)
  now += 25 * 3600e3
  mode('claude', 'ok')
  const [done] = await restarted.auto()
  assert.deepEqual([done?.state, done?.version], ['done', '2.0.0'])
  assert.equal(autoNote(done, 'Claude Code'), 'Updated Claude Code to 2.0.0')
  assert.equal(runs().length, 2)
})

// npm, pnpm and bun install the registry's latest tag, which is not always the release Claude Code's
// own installer brings. Each copy is compared with what its own installer would bring.
test('tool versions: Claude Code installed with npm is compared with npm\'s latest, the native one with its own feed', async () => {
  const { service, deps, programs } = standIns(['claude', 'codex'])
  const asked: string[] = []
  Object.assign(deps, { read: async (_: ToolId, url: string) => { asked.push(url); return url.startsWith('https://registry.npmjs.org/') ? '2.0.0' : '3.0.0' } })
  const newest = (rows: { id: string; newest?: string }[]) => rows.find((r) => r.id === 'claude')?.newest
  assert.equal(newest(await service.check()), '2.0.0')
  assert.deepEqual(asked.splice(0).sort(), ['https://registry.npmjs.org/@anthropic-ai/claude-code/latest', 'https://registry.npmjs.org/@openai/codex/latest'])
  // The same tool moved to the native installer is read from its own feed at once, not an hour later.
  programs.set('claude', file(join(folder(), '.local', 'bin', 'claude.exe')))
  assert.equal(newest(await service.check()), '3.0.0')
  assert.deepEqual(asked.splice(0), ['https://downloads.claude.ai/claude-code-releases/latest'])
  // A reading saved by an earlier version came from Claude Code's own feed, so it says nothing about npm's.
  const npm = standIns(['claude'])
  writeFileSync(join(npm.deps.dir, 'tool-versions.json'), JSON.stringify({ claude: { at: Date.now(), newest: '9.9.9' } }))
  const earlier = new ToolVersions({ ...npm.deps, read: async (_: ToolId, url: string) => { asked.push(url); return '2.0.0' } })
  assert.equal(newest(await earlier.list()), undefined)
  assert.equal(newest(await earlier.check()), '2.0.0')
  assert.deepEqual(asked, ['https://registry.npmjs.org/@anthropic-ai/claude-code/latest'])
})

test('tool updates: a busy tool is refused, also when a turn starts while the update waits', async () => {
  const { service, runs, busy, mode, states } = standIns()
  await service.check()
  busy.add('codex')
  assert.match((await service.update('codex')).error!, /working|busy/i)
  assert.deepEqual(runs(), [])
  busy.clear()
  mode('claude', 'wait')
  const first = service.update('claude')
  await until(() => runs().length === 1)
  const next = service.update('codex')
  await until(() => states('codex').at(-1) === 'queued')
  busy.add('codex')
  mode('claude', 'ok')
  await first
  assert.match((await next).error!, /working|busy/i)
  assert.equal(runs().length, 1)
})

test('tool updates: cancel a queued update, stop a running one, then reuse the manager', async () => {
  const { service, runs, mode, states } = standIns()
  await service.check()
  mode('claude', 'wait')
  const first = service.update('claude')
  await until(() => runs().length === 1)
  const second = service.update('codex')
  assert.ok(service.stop('codex'))
  assert.equal((await second).state, 'stopped')
  assert.ok(service.stop('claude'))
  assert.equal((await first).state, 'stopped')
  assert.equal(service.stop('claude'), false)
  assert.deepEqual(states('codex'), ['queued', 'stopped'])
  assert.equal((await service.update('codex')).state, 'done')
  assert.equal(runs().length, 2)
})

test('tool updates: keep the failing tail, verify startup and distinguish an unchanged or partial update', async () => {
  const { service, mode, runs } = standIns(['codex'])
  await service.check()
  mode('codex', 'fail')
  const failed = await service.update('codex')
  assert.equal(failed.state, 'failed')
  assert.match(failed.error!, /line 19\nCould not finish/)
  assert.doesNotMatch(failed.error!, /first noise|\x1b/)
  for (const how of ['broken', 'bad answer']) {
    mode('codex', how)
    const r = await service.update('codex')
    assert.equal(r.state, 'failed')
    assert.match(r.error!, /start|version/i)
  }
  for (const how of ['old', 'partial']) {
    mode('codex', how)
    const r = await service.update('codex')
    assert.equal(r.state, 'old')
    assert.equal(r.version, how === 'old' ? '1.2.3' : '1.2.4')
  }
  assert.equal(runs().length, 5)
})

test('tool updates: a helper holding the output pipe after exit cannot block the next update', async (t) => {
  const { service, runs } = standIns()
  await service.check()
  // Hold back the first close until the second job has had its turn. The process itself still exits.
  let close: (() => void) | undefined
  const emit = EventEmitter.prototype.emit
  t.mock.method(ChildProcess.prototype, 'emit', function (this: ChildProcess, event: string, ...args: unknown[]) {
    if (event !== 'close' || close) return emit.call(this, event, ...args)
    close = () => emit.call(this, event, ...args)
    return true
  })
  const first = service.update('claude')
  const next = service.update('codex')
  try {
    await until(() => !!close)
    const finished = await Promise.race([first, wait(3000, undefined, { ref: false })])
    assert.equal(finished?.state, 'done')
    assert.equal((await next).state, 'done')
    assert.equal(runs().length, 2)
  } finally { close?.(); service.stopAll(); await Promise.all([first, next]) }
})

test('tool updates: any login, OpenCode connector or running skill search makes its tool busy', () => {
  const agents = [{ ...agent('codex'), also: ['another-login'] }, { ...agent('claude'), id: 'claude-work', kin: 'claude' }, { ...agent('opencode'), id: 'my-opencode' }]
  const store = { list: () => [{ id: 'one' }, { id: 'two' }] }
  const engine = { agents, live: (id: string) => id === 'one' ? { turns: [] } : {
    turns: [{ who: 'claude-work' }], hunt: { scouts: [{ who: 'my-opencode', state: 'running' }, { who: 'codex', state: 'done' }] },
  } }
  assert.equal(toolBusy('claude', engine, store), true)
  assert.equal(toolBusy('opencode', engine, store), true)
  assert.equal(toolBusy('codex', engine, store), false)
  assert.equal(toolBusy('codex', engine, store, { get: (id) => id === 'codex' ? { state: 'waiting' } : undefined }), true)
  assert.equal(toolBusy('codex', engine, store, { get: (id) => id === 'another-login' ? { state: 'starting' } : undefined }), true)
})

test('tool updates: IPC ignores caller overrides, publishes progress and stops jobs when the app quits', async () => {
  const app = new EventEmitter()
  const handlers = new Map<string, (...args: unknown[]) => any>()
  const { deps, runs, mode, states } = standIns()
  wireToolVersions((name, handler) => handlers.set(name, handler), (name, value) => {
    if (name === 'tools:update') deps.emit(value as ToolUpdate)
  }, app, { ...deps, log: (e) => assert.fail(String(e)) })
  assert.deepEqual([...handlers.keys()].sort(), ['tools:check', 'tools:stop', 'tools:update', 'tools:versions'])
  assert.equal((await handlers.get('tools:versions')!())[0].newest, undefined)
  await handlers.get('tools:check')!()
  mode('codex', 'wait')
  const result = handlers.get('tools:update')!('codex', { program: 'something else' })
  await until(() => runs().length === 1)
  assert.equal(runs()[0].at(-1), '@openai/codex@latest')
  assert.equal(handlers.get('tools:stop')!('claude'), false)
  app.emit('before-quit')
  assert.equal((await result).state, 'stopped')
  assert.deepEqual(states('codex'), ['queued', 'running', 'stopped'])
})

test('tool versions: follow a forwarding shim, ignore comments, cycles, dead links and unrelated packages', async () => {
  const dir = folder()
  const npm = join(dir, 'Cellar', 'node', '26', 'lib', 'npm')
  const target = 'node_modules/@openai/codex/bin/codex.js'
  file(join(npm, target))
  file(join(npm, 'codex.cmd'), '@node %~dp0node_modules\\@openai\\codex\\bin\\codex.js %*')
  const shim = file(join(dir, 'codex.cmd'), '@call "%~dp0Cellar\\node\\26\\lib\\npm\\codex.cmd" %*')
  assert.deepEqual(await installation('codex', shim), { how: 'npm', prefix: npm })
  file(shim, '@echo off\r\nrem "%~dp0node_modules\\@openai\\codex\\bin\\codex.js"\r\n@call "%~dp0codex.cmd" %*')
  assert.equal((await installation('codex', shim)).how, 'unknown')
  file(shim, '@node "%~dp0node_modules\\@openai\\codex\\missing.js" %*')
  assert.equal((await installation('codex', shim)).how, 'unknown')
  assert.equal((await installation('codex', join(dir, 'missing'))).how, 'unknown')
})

test('tool updates: recheck the selected installation at dispatch and leave unrelated managers independent', async () => {
  const { service, runs, mode, programs, prefix } = standIns(['claude', 'codex', 'gemini'])
  const bun = join(folder(), '.bun', 'bin')
  const bin = programs.get('gemini')!
  const other = file(join(bun, process.platform === 'win32' ? 'gemini.cmd' : 'gemini'), readFileSync(bin, 'utf8'))
  programs.set('gemini', other)
  programs.set('bun', programs.get('npm')!)
  await service.check()
  mode('claude', 'wait')
  const first = service.update('claude')
  await until(() => runs().length === 1)
  try {
    const second = service.update('codex')
    programs.set('codex', file(join(prefix, 'scoop', 'shims', 'codex.exe')))
    const separate = service.update('gemini')
    await until(() => runs().length === 2)
    assert.deepEqual(runs()[1], ['add', '-g', '@google/gemini-cli@latest'])
    assert.equal((await separate).state, 'failed', 'the stand-in accepts npm arguments only')
    mode('claude', 'ok')
    assert.equal((await first).state, 'done')
    assert.match((await second).error!, /changed/i)
    assert.equal(runs().length, 2)
  } finally { service.stopAll() }
})

test('tool versions: broken files fail closed and do not hide another installation', async () => {
  const { service, programs } = standIns()
  programs.set('claude', folder())
  const rows = await service.check()
  assert.equal(rows.find((r) => r.id === 'claude')?.how, 'unknown')
  assert.ok(rows.find((r) => r.id === 'codex')?.canUpdate)
})

test('tool updates: background CLI work holds the tool and a running update holds it through verification', async () => {
  const { service, runs, mode } = standIns()
  await service.check()
  const a = agent('claude')
  const first = startTool(a)
  const second = startTool({ ...a, id: 'other', kin: 'claude' })
  assert.ok(first && second)
  first()
  assert.match((await service.update('claude')).error!, /working|busy/i)
  assert.deepEqual(runs(), [])
  second()
  mode('claude', 'wait')
  const result = service.update('claude')
  try {
    await until(() => runs().length === 1)
    assert.equal(startTool(a), undefined)
    const free = startTool(agent('codex'))
    assert.ok(free)
    free()
  } finally { service.stop('claude'); await result }
  const again = startTool(a)
  assert.ok(again)
  again()
  mode('claude', 'ok')
  for (const bin of ['claude', 'C:\\my tool\\claude.cmd']) {
    const alias = startTool({ ...a, id: 'my-other-cli', bin })
    assert.ok(alias)
    assert.match((await service.update('claude')).error!, /working|busy/i)
    alias()
  }
})
