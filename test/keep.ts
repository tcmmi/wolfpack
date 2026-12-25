import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Drafts, ErrorLog, Revive } from '../electron/keep'

const dir = () => mkdtempSync(join(tmpdir(), 'wolfpack-keep-'))

test('a draft reaches the file at once on flush and comes back in a new run', () => {
  const file = join(dir(), 'drafts.json')
  const a = new Drafts(file, 60000)
  a.set('r1', { text: 'half a thought', files: ['a.png'] })
  assert.ok(!existsSync(file), 'written only after the wait or a flush')
  a.flush()
  const b = new Drafts(file)
  assert.deepEqual(b.list(), { r1: { text: 'half a thought', files: ['a.png'] } })
})

test('an emptied or sent draft is dropped, and the file goes with the last one', () => {
  const file = join(dir(), 'drafts.json')
  const a = new Drafts(file, 60000)
  a.set('r1', { text: 'x', files: [] })
  a.set('r2', { text: 'y', files: [] })
  a.set('r1', { text: '', files: [] })
  a.flush()
  assert.deepEqual(Object.keys(new Drafts(file).list()), ['r2'])
  a.set('r2', null)
  a.flush()
  assert.ok(!existsSync(file))
})

test('rubbish in the drafts file or in a call is ignored', () => {
  const file = join(dir(), 'drafts.json')
  writeFileSync(file, '{"r1":{"text":3,"files":[]},"r2":{"text":"ok","files":[]},"r3":"x"}')
  const a = new Drafts(file, 60000)
  assert.deepEqual(Object.keys(a.list()), ['r2'])
  a.set('', { text: 'no room', files: [] })
  a.set('r4', { text: 'x'.repeat(20001), files: [] })
  a.set('r5', { text: 'x', files: [1] })
  assert.deepEqual(Object.keys(a.list()), ['r2'])
  writeFileSync(file, 'not json')
  assert.deepEqual(new Drafts(file).list(), {})
})

test('the error log appends, keeps lines together and moves a full file aside', () => {
  const file = join(dir(), 'errors.log')
  const log = new ErrorLog(file)
  log.add('main', 'boom\nat here', Date.UTC(2026, 11, 23, 10, 0, 0))
  assert.equal(readFileSync(file, 'utf8'), '[2026-12-23T10:00:00.000Z main] boom\n  at here\n')
  writeFileSync(file, 'x'.repeat(201 * 1024))
  log.add('window', 'again')
  assert.ok(existsSync(`${file}.old`))
  assert.match(readFileSync(file, 'utf8'), /^\[.* window\] again\n$/)
})

test('a page that dies is brought back once, not in a loop', () => {
  const r = new Revive(60e3)
  assert.equal(r.allow(1, 1000), true)
  assert.equal(r.allow(1, 20000), false)
  assert.equal(r.allow(2, 20000), true)
  assert.equal(r.allow(1, 70000), true)
})
