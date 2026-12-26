// The window the scripts of electron/room/scripts.ts run in, inside this repository's own Electron
// with a temporary profile: a script reaches the tools it was given and nothing else.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Ran } from '../electron/room/scripts'

const repo = process.cwd()
const electron = existsSync(join(repo, 'node_modules', 'electron')) ? createRequire(join(repo, 'package.json'))('electron') as string : ''

type Wall = { seen: number; datagrams: { control: number; scripts: number }; leaked: string[]; results: Record<string, Ran>; asked: string[]; followed: number; windows: number; error?: string }

test('A script reaches the tools it was given and nothing else, and one that runs away is stopped', { skip: !electron && 'Electron is not installed' }, () => {
  const out = mkdtempSync(join(tmpdir(), 'sandbox-electron-'))
  const built = spawnSync(process.execPath, ['test/lab/sandboxbuild.mjs', out], { cwd: repo, encoding: 'utf8', windowsHide: true })
  assert.equal(built.status, 0, built.stdout + built.stderr)
  const env = { ...process.env }
  for (const k of ['WOLFPACK_USER_DATA', 'WOLFPACK_WORKSHOP', 'WOLFPACK_STANDARD', 'ELECTRON_RUN_AS_NODE']) delete env[k]
  const run = spawnSync(electron, [join(out, 'sandboxwall.cjs'), join(out, 'sandboxpage.js'), `--user-data-dir=${join(out, 'profile')}`], { encoding: 'utf8', env, timeout: 4 * 60e3, windowsHide: true })
  const line = run.stdout.split('\n').find((l) => l.startsWith('RESULT '))
  assert.ok(line, `Electron gave no result (exit ${run.status}): ${run.stderr.slice(0, 600)}${run.stdout.slice(0, 600)}`)
  const wall = JSON.parse(line.slice(7)) as Wall
  assert.equal(wall.error, undefined)
  const r = wall.results

  // The proof is only worth something if the server sees a request that nothing holds back.
  assert.equal(wall.seen, 1, 'the server did not see the control request')
  assert.ok(wall.datagrams.control > 0, 'the server did not see the control datagram')
  assert.equal(wall.datagrams.scripts, 0, 'no datagram left a script')
  assert.notEqual(r.notify.value, 'granted', 'a script cannot raise notifications')
  assert.equal(r.globals.value, `${'undefined,'.repeat(8)}null`, 'no Node, no page, no way to the app, no origin')
  assert.deepEqual(wall.leaked, [], 'nothing reached the server')
  const got = JSON.parse(r.network.value)
  assert.equal(got.read, 'undefined', 'neither the file nor the server\'s script was read')
  delete got.read
  assert.deepEqual(Object.entries(got).filter(([, how]) => how !== 'stopped'), [])

  assert.deepEqual(JSON.parse(r.tools.value), { a: { n: 1, list: [2] }, b: 'plain words', c: {}, d: { d: 1 } })
  assert.equal(r.saved.value, '42 object')
  assert.equal(r.thrown.error, 'Error: No such issue (line 2)')
  assert.match(r.broken.error!, /^TypeError: .* \(line 3\)$/)
  assert.match(r.unknown.error!, /There is no tool delete_everything\. find_tools lists them\./)
  assert.equal(r.forged.value, 'done')
  assert.ok(!wall.asked.includes('secrets') && !wall.asked.includes('delete_everything'), 'only what was given ran')
  assert.equal(r.logged.value, 'three')
  assert.deepEqual(r.logged.logs, ['one {"two":2}', 'Unhandled: unheard'])
  assert.equal(r.logged.missed, true)
  assert.deepEqual([r.unawaited.value, r.unawaited.missed, r.unawaited.logs, wall.followed], ['sent', true, ['Unhandled: No such issue'], 1])
  assert.match(r.syntax.error!, /SyntaxError/)
  assert.match(r.huge.error!, /returned too much/)
  assert.match(r.loop.error!, /ran for 4 seconds by itself/)
  assert.match(r.stuck.error!, /ran for 4 seconds by itself/)
  assert.equal(r.patient.value, 'all', r.patient.error ?? 'a wait for a tool was counted')
  assert.match(r.stopped.error!, /The turn ended/)
  // On Windows the worker ends at the memory limit set for this run. Elsewhere that limit may not
  // reach it, and then the time limit stops it.
  assert.match(r.memory.error!, process.platform === 'win32' ? /memory/ : /memory|by itself/)
  assert.equal(r.after.value, 'still here')
  assert.equal(wall.windows, 0, 'every window is gone')
})
