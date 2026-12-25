import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { capture, finishStops, isWin, launch, probe } from '../electron/system'

function alive(pid: number) {
  try { process.kill(pid, 0); return true } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw e
  }
}

// A shim starts its tool, which leaves another process holding a resource. Each has a short
// lifetime even if the test fails. The file names their actual PIDs, each time in a fresh folder.
function tree(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'lb-process-'))
  const file = join(dir, isWin ? 'slow.cmd' : 'slow')
  const ids = join(dir, 'pids')
  writeFileSync(join(dir, 'slow.cjs'), `
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { stdio: 'ignore' })
    require('node:fs').writeFileSync(${JSON.stringify(ids)}, JSON.stringify([process.pid, child.pid]))
    console.log('slow 1.2.3')
  `)
  writeFileSync(file, isWin ? `@echo off\r\n"${process.execPath}" "%~dp0slow.cjs"\r\n` : `#!/bin/sh\n"${process.execPath}" "${join(dir, 'slow.cjs')}"\n`, { mode: 0o755 })
  const pids = () => JSON.parse(readFileSync(ids, 'utf8')) as number[]
  t.after(() => { if (existsSync(ids)) for (const pid of pids()) if (alive(pid)) process.kill(pid) })
  return { file, ids, pids }
}

test('quitting ends a Windows shim, its agent and its child before returning, leaving detached programs alone', { skip: !isWin }, async (t) => {
  const job = tree(t)
  const editor = launch(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { detached: true, stdio: 'ignore' })
  const shim = launch(job.file, [], { stdio: 'ignore' })
  t.after(() => { editor.kill(); shim.kill() })
  for (const start = Date.now(); !existsSync(job.ids); await wait(10)) assert.ok(Date.now() - start < 8000)
  const pids = [shim.pid!, ...job.pids()]
  assert.ok(pids.every(alive))
  finishStops()
  assert.deepEqual(pids.filter(alive), [])
  assert.ok(alive(editor.pid!))
  finishStops()
})

for (const kind of ['probe', 'model list']) test(`a timed-out ${kind} stops the whole tree even if a version was printed`, async (t) => {
  const job = tree(t)
  if (kind === 'probe') assert.deepEqual(await probe(job.file, 1500), { ok: false, version: '', out: '' })
  else assert.equal(await capture(job.file, ['models'], 1500), '')
  assert.ok(existsSync(job.ids), 'the tool had actually started')
  const pids = job.pids()
  for (const start = Date.now(); pids.some(alive) && Date.now() - start < 1000;) await wait(20)
  assert.deepEqual(pids.filter(alive), [])
})

test('tool lookups keep UTF-8, the larger model list limit and a failed tool’s diagnostic', async () => {
  const script = ['-e', "process.stdout.write('€'.repeat(400000))"]
  assert.equal(await capture(process.execPath, script), '€'.repeat(400000))
  assert.deepEqual(await probe(process.execPath, 5000, script), { ok: false, version: '', out: '' })
  assert.deepEqual(await probe(process.execPath, 5000, ['-e', "console.error('Tool 1.2.3 failed'); process.exitCode = 1"]), { ok: false, version: '1.2.3', out: 'Tool 1.2.3 failed\n' })
  assert.equal(await capture('wolfpack-missing-program', []), '')
})

test('startup removes only the expired turn files of a process known to be gone', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lb-stale-'))
  const { TMP, TEMP, TMPDIR } = process.env
  t.after(() => { Object.assign(process.env, { TMP, TEMP, TMPDIR }) })
  Object.assign(process.env, { TMP: dir, TEMP: dir, TMPDIR: dir })
  assert.equal(tmpdir(), dir)
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(dir, 'data'), { seal: (s: string) => s, open: (s: string) => s })
  const engine = new Engine(store, { emit() {}, notify() {}, packs: () => [] })
  t.after(() => store.flush())
  const gone = spawnSync(process.execPath, ['-e', '0'], { windowsHide: true }).pid
  assert.ok(gone > 0 && !alive(gone))
  const old = `wolfpack-${gone}-1797737839396-g60fmm`
  const files = ['txt', 'mcp.json', 'settings.json', 'gemini.json'].map((ext) => `${old}.${ext}`)
  const keep = [`wolfpack-${process.pid}-1797737839396-g60fmm.txt`, `${old}.png`, `${old}.txt.bak`, `wolfpack-${gone}-notes.txt`, 'wolfpack-0-1797737839396-g60fmm.txt', 'other.txt']
  for (const f of [...files, ...keep]) writeFileSync(join(dir, f), 'keep private')
  const folder = `${old.slice(0, -6)}folder.txt`
  mkdirSync(join(dir, folder))
  await engine.sweep()
  await engine.sweep()
  const left = readdirSync(dir)
  assert.deepEqual(files.filter((f) => left.includes(f)), [])
  assert.deepEqual([...keep, folder].filter((f) => !left.includes(f)), [])
})

test('a wrapped Windows failure reaches the room with the program and the tool that needed it', async (t) => {
  const { run, useConnectors } = await import('../electron/agents')
  const { reason } = await import('../electron/agents/parse')
  assert.equal(reason('preparing update\nerror: permission denied\n    at helper()'), 'permission denied')
  const dir = mkdtempSync(join(tmpdir(), 'lb-stderr-'))
  const stderr = 'Hinweis von gestern\r\n\r\nDer Befehl "node" ist entweder falsch geschrieben oder\r\nkonnte nicht gefunden werden.\r\n'
  writeFileSync(join(dir, 'missing.cjs'), `console.error(${JSON.stringify(stderr)}); process.exitCode = 1`)
  useConnectors([{ id: 'my-tool', name: 'My tool', kind: 'cli', command: `"${process.execPath}" missing.cjs` }])
  t.after(() => useConnectors([]))
  const result = await run('my-tool', { cwd: dir, access: 'workspace', prompt: 'Check the file', system: '' }, {}, () => {}).done
  assert.equal(result.error, 'My tool: Der Befehl "node" ist entweder falsch geschrieben oder konnte nicht gefunden werden.')
})
