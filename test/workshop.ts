import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { liveDir, opens, save, saved, source } from '../electron/live'
import { packed, Workshop, type Host } from '../electron/workshop'
import type { WorkshopState } from '../shared/types'

// The Workshop on a made-up app: a git repository with one package beside it, a type check that
// looks for a word, and a build that copies a file. Nothing here leaves the computer.
const temp = (name: string) => mkdtempSync(join(tmpdir(), `ws-${name}-`))
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=Mara', '-c', 'user.email=mara@example.com', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const put = (dir: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) { mkdirSync(join(dir, name, '..'), { recursive: true }); writeFileSync(join(dir, name), text) }
}
const lock = (extra = {}) => JSON.stringify({ name: 'toy', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'toy', version: '1.0.0', dependencies: { part: 'file:part' } }, 'node_modules/part': { resolved: 'part', link: true }, part: { version: '1.0.0' }, ...extra } }, null, 2)

function toy() {
  const dir = temp('source')
  git(dir, 'init', '-q', '-b', 'main')
  put(dir, {
    'package.json': JSON.stringify({ name: 'toy', version: '1.0.0', scripts: { typecheck: 'node check.mjs', build: 'node build.mjs' }, dependencies: { part: 'file:part' } }, null, 2),
    'package-lock.json': lock(), 'part/package.json': '{"name":"part","version":"1.0.0"}',
    'check.mjs': "import { readFileSync } from 'node:fs'\nif (/WRONG/.test(readFileSync('app.txt', 'utf8'))) { console.log('app.txt(3,1): that is no word'); process.exit(2) }\n",
    'build.mjs': "import { cpSync, mkdirSync, readFileSync } from 'node:fs'\nif (/TORN/.test(readFileSync('app.txt', 'utf8'))) { console.error('app.txt is torn'); process.exit(1) }\nmkdirSync('out', { recursive: true })\ncpSync('app.txt', 'out/main.cjs')\n",
    'app.txt': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n', 'old.txt': 'goes\n', 'build/icon-1024.png': 'icon', 'build/icon.ico': 'icon', '.gitignore': 'node_modules/\nout/\n',
  })
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Before')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'As it shipped')
  return { dir, head: () => git(dir, 'rev-parse', 'HEAD') }
}

// A Wolfpack built from the source at one commit, and what its Workshop asked of it.
function app(from: { dir: string; head: () => string }, data = temp('data'), more: Partial<Host> & { opens?: string } = {}) {
  const out = temp('out')
  writeFileSync(join(out, 'source.json'), JSON.stringify({ commit: from.head(), from: from.dir }))
  const seen: WorkshopState[] = [], tried: string[] = []
  let again = 0
  const { opens = 'process.exit(0)', ...rest } = more
  const w = new Workshop({
    version: '1.0.0', out, data, mine: false, emit: (s) => seen.push(structuredClone(s)),
    trial: (dir, profile, log) => { tried.push(dir); assert.ok(!existsSync(profile)); return spawn(process.execPath, ['-e', opens], { stdio: ['ignore', log, log] }) },
    again: () => { again++ }, ...rest,
  })
  return { w, data, seen, tried, again: () => again }
}
const steps = (s: WorkshopState) => [...(s.busy?.past.map((p) => p.step) ?? []), s.busy?.step, ...(s.busy?.next ?? [])]
const files = (s: WorkshopState) => s.changes.map((c) => `${c.file} +${c.added} -${c.removed}${c.fresh ? ' new' : ''}`)

test('workshop: an idea starts as soon as the source is there, while what it needs still arrives', async () => {
  const src = toy(), { w, seen } = app(src)
  assert.equal((await w.state()).ready, false)
  let had: { ready: boolean; packages: boolean; closed: boolean } | undefined
  const s = await w.setup(() => { had = { ready: w.isReady(), packages: existsSync(join(w.dir, 'node_modules')), closed: w.closed } })
  assert.equal(s.busy, undefined, s.busy?.log.join('\n'))
  assert.deepEqual(had, { ready: true, packages: false, closed: true })
  assert.equal(s.ready, true)
  assert.equal(s.base, src.head())
  assert.equal(s.current, s.base)
  assert.deepEqual(s.changes, [])
  assert.ok(packed(w.dir))
  // One version, not every one before it.
  assert.equal(git(w.dir, 'rev-list', '--count', 'mine'), '1')
  assert.deepEqual(steps(seen.find((x) => x.busy)!), ['Copying Wolfpack', 'Installing what it needs'])
  const arriving = seen.find((x) => x.busy?.step === 'Installing what it needs')
  assert.equal(arriving?.busy?.kind, 'free')
  assert.equal(arriving?.busy?.past[0].step, 'Copying Wolfpack')
})

test('workshop: a copy that could not be made keeps the way open for the next try', async () => {
  const src = toy(), { w, data } = app(src)
  const real = src.dir + '-away'
  execFileSync(process.execPath, ['-e', `require('fs').renameSync(${JSON.stringify(src.dir)}, ${JSON.stringify(real)})`])
  let s = await w.setup()
  assert.match(s.busy?.error ?? '', /did not work/)
  assert.equal(s.ready, false)
  assert.equal(w.closed, false)
  execFileSync(process.execPath, ['-e', `require('fs').renameSync(${JSON.stringify(real)}, ${JSON.stringify(src.dir)})`])
  s = await w.setup()
  assert.equal(s.busy, undefined)
  assert.equal(s.ready, true)

  // Work in a folder nobody can say the start of is moved aside, never written over.
  writeFileSync(join(w.dir, 'app.txt'), 'mine\n')
  writeFileSync(join(data, 'workshop.json'), '{}')
  s = await w.setup()
  assert.equal(s.ready, true)
  const aside = readdirSync(data).find((f) => /^workshop-\d+$/.test(f))
  assert.equal(readFileSync(join(data, aside!, 'app.txt'), 'utf8'), 'mine\n')
  assert.match(readFileSync(join(w.dir, 'app.txt'), 'utf8'), /^one/)
})

test('workshop: a Wolfpack built from a folder that is gone says so', async () => {
  const out = temp('out'), commit = 'a'.repeat(40)
  assert.deepEqual(source(out, '1.2.0'), { ref: 'v1.2.0', from: 'https://github.com/tcmmi/wolfpack.git', tag: true })
  writeFileSync(join(out, 'source.json'), JSON.stringify({ commit, from: join(out, 'gone') }))
  assert.deepEqual(source(out, '1.2.0'), { ref: commit, from: join(out, 'gone'), tag: false, lost: true })
  const { w } = app({ dir: join(out, 'gone'), head: () => commit })
  const s = await w.setup()
  assert.equal(s.lost, true)
  assert.match(s.busy?.error ?? '', /which is not there any more/)
})

test('workshop: a release is copied by its tag', async () => {
  const src = toy(), out = temp('out')
  git(src.dir, 'tag', 'v1.0.0')
  const at = src.head()
  put(src.dir, { 'app.txt': 'later\n' })
  git(src.dir, 'commit', '-qam', 'Later')
  process.env.LB_WORKSHOP_REPO = src.dir
  try {
    const w = new Workshop({ version: '1.0.0', out, data: temp('data'), mine: false, emit: () => {}, trial: () => { throw new Error('no') }, again: () => {} })
    const s = await w.setup()
    assert.equal(s.busy, undefined)
    assert.equal(s.base, 'v1.0.0')
    assert.equal(git(w.dir, 'rev-parse', 'mine'), at)
  } finally { delete process.env.LB_WORKSHOP_REPO }
})

test('workshop: what differs from the source, new files with their lines', async () => {
  const { w } = app(toy())
  await w.setup()
  put(w.dir, { 'app.txt': 'one\nzwei\nthree\nfour\nfive\nsix\nseven\n', 'src/Größe der Halle.txt': 'a\nb\nc', 'package-lock.json': lock({ x: {} }), 'pic.bin': 'a\0b\n', '.live/x/out/main.cjs': 'built' })
  rmSync(join(w.dir, 'old.txt'))
  assert.deepEqual(files(await w.state()).sort(), ['app.txt +1 -1', 'old.txt +0 -1', 'pic.bin +0 -0 new', 'src/Größe der Halle.txt +3 -0 new'])
  // Committed by an agent, they are the same changes.
  git(w.dir, 'add', '-A')
  git(w.dir, 'commit', '-qm', 'By an agent')
  assert.deepEqual(files(await w.state()).sort(), ['app.txt +1 -1', 'old.txt +0 -1', 'pic.bin +0 -0 new', 'src/Größe der Halle.txt +3 -0 new'])
})

test('workshop: a version opens only once it was checked, built and tried out', async () => {
  const src = toy(), { w, data, seen, tried, again } = app(src, undefined, { opens: 'setTimeout(() => process.exit(0), 500)' })
  await w.setup()
  put(w.dir, { 'app.txt': 'WRONG\n' })
  let s = await w.open(['A sound at the end'])
  assert.equal(s.busy?.kind, 'check')
  assert.match(s.busy!.log.join('\n'), /that is no word/)
  assert.match(w.trouble(), /I pressed Try it, and the type check fails[\s\S]*that is no word/)
  assert.deepEqual(steps(s), ['Checking the types', 'Building it', 'Making sure it opens'])

  put(w.dir, { 'app.txt': 'TORN\n' })
  s = await w.open([])
  assert.equal(s.busy?.kind, 'build')
  assert.match(s.busy!.log.join('\n'), /app\.txt is torn/)
  assert.equal(tried.length, 0)
  assert.equal(saved(data).use, undefined)

  // Types that do not add up can be passed over, a build that fails cannot.
  put(w.dir, { 'app.txt': 'WRONG but it runs\n' })
  s = await w.open(['A sound at the end', 'A page for the hall'], true)
  assert.equal(s.busy, undefined, s.busy?.log.join('\n'))
  assert.equal(again(), 1)
  const { live } = saved(data)
  assert.equal(tried[0], liveDir(data, live!))
  assert.equal(readFileSync(join(tried[0], 'out', 'main.cjs'), 'utf8'), 'WRONG but it runs\n')
  for (const icon of ['icon-1024.png', 'icon.ico']) assert.equal(readFileSync(join(tried[0], 'build', icon), 'utf8'), 'icon')
  assert.equal(git(w.dir, 'log', '-1', '--format=%B', 'mine'), 'A sound at the end\n\n- A sound at the end\n- A page for the hall')
  assert.deepEqual({ use: saved(data).use, shown: saved(data).shown, starts: saved(data).starts }, { use: true, shown: false, starts: 0 })
  assert.ok(seen.some((x) => x.busy?.step === 'Making sure it opens' && x.busy.past.length === 1))
  // What it runs from is no change of theirs, and the next build does not touch it.
  assert.deepEqual(files(s), ['app.txt +1 -7'])
  assert.equal(s.fresh, false)
  put(w.dir, { 'out/main.cjs': 'an agent built something' })
  assert.equal(readFileSync(join(tried[0], 'out', 'main.cjs'), 'utf8'), 'WRONG but it runs\n')
  assert.equal((await w.state()).fresh, false)
  put(w.dir, { 'new.txt': 'more\n' })
  assert.equal((await w.state()).fresh, true)
  git(w.dir, 'add', '-A')
  git(w.dir, 'commit', '-qm', 'By an agent')
  assert.equal((await w.state()).fresh, true)
})

test('workshop: one that shows nothing when it is tried out does not open', async () => {
  const { w, data, tried, again } = app(toy(), undefined, { opens: "console.error('Uncaught Error: no room'); process.exit(1)" })
  await w.setup()
  put(w.dir, { 'app.txt': 'mine\n' })
  const s = await w.open([])
  assert.equal(s.busy?.kind, 'open')
  assert.match(s.busy!.log.join('\n'), /no room/)
  assert.match(w.trouble(), /nothing appears when it is started[\s\S]*no room/)
  assert.equal(again(), 0)
  assert.equal(saved(data).use, undefined)
  assert.ok(!existsSync(tried[0]))
  // Closed again, there is nothing left to fix.
  assert.equal((await w.dismiss()).busy, undefined)
  assert.equal(w.trouble(), '')
})

test('workshop: once theirs is on the screen, the builds before it go', async () => {
  const src = toy(), first = app(src)
  await first.w.setup()
  put(liveDir(first.data, 'old'), { 'out/main.cjs': 'old' })
  put(liveDir(first.data, 'new'), { 'out/main.cjs': 'new' })
  save(first.data, { use: true, live: 'new', starts: 1, shown: false })
  first.w.up()
  assert.equal(saved(first.data).starts, 1, 'the standard one has no say in that')
  const theirs = app(src, first.data, { mine: true })
  assert.equal(theirs.w.aside(), undefined)
  theirs.w.up()
  assert.deepEqual({ starts: saved(first.data).starts, shown: saved(first.data).shown }, { starts: 0, shown: true })
  assert.ok(!existsSync(liveDir(first.data, 'old')) && existsSync(liveDir(first.data, 'new')))
  theirs.w.back()
  assert.equal(saved(first.data).use, false)
  assert.equal(theirs.again(), 1)
})

test('workshop: undo puts the changes away and can bring them back', async () => {
  const { w, data } = app(toy())
  await w.setup()
  put(w.dir, { 'app.txt': 'mine\n', 'new.txt': 'a\nb\n' })
  save(data, { use: true, live: 'x' })
  let s = await w.reset()
  assert.deepEqual(s.changes, [])
  assert.equal(s.use, false)
  assert.equal(s.away?.files, 2)
  assert.ok(!existsSync(join(w.dir, 'new.txt')))
  assert.match(readFileSync(join(w.dir, 'app.txt'), 'utf8'), /^one/)
  // Not over newer ones.
  put(w.dir, { 'newer.txt': 'c\n' })
  s = await w.restore()
  assert.match(s.busy?.error ?? '', /newer changes/)
  rmSync(join(w.dir, 'newer.txt'))
  s = await w.restore()
  assert.equal(s.busy, undefined)
  assert.equal(s.away, undefined)
  assert.deepEqual(files(s).sort(), ['app.txt +1 -7', 'new.txt +2 -0 new'])
})

test('workshop: a new version of Wolfpack takes the changes along', async () => {
  const src = toy(), before = app(src)
  await before.w.setup()
  put(before.w.dir, { 'app.txt': 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n', 'mine.txt': 'a\n' })
  save(before.data, { use: true, live: 'x' })
  put(src.dir, { 'app.txt': 'one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n' })
  git(src.dir, 'commit', '-qam', 'The next one')
  const { w, data } = app(src, before.data)
  assert.equal(w.aside()?.why, 'behind')
  let s = await w.state()
  assert.notEqual(s.base, s.current)
  s = await w.open([])
  assert.match(s.busy?.error ?? '', /Bring your changes to this version/)
  s = await w.update()
  assert.equal(s.busy, undefined, s.busy?.log.join('\n'))
  assert.equal(s.base, src.head())
  assert.equal(readFileSync(join(w.dir, 'app.txt'), 'utf8'), 'ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n')
  assert.deepEqual(files(s).sort(), ['app.txt +1 -1', 'mine.txt +1 -0 new'])
  assert.equal(saved(data).live, undefined, 'the build made from the old source is not opened again')
  assert.equal(w.aside(), undefined)
})

test('workshop: what was built when Wolfpack was Lunchbox does not open, and can be brought along', async () => {
  // The same version of both, each in a repository of its own.
  const old = toy(), src = toy(), data = temp('data')
  git(old.dir, 'tag', 'v1.0.0')
  put(src.dir, { 'app.txt': 'one\ntwo\nthree\nfour\nfive\nsix\nWolfpack\n' })
  git(src.dir, 'commit', '-qam', 'The new name')
  git(src.dir, 'tag', 'v1.0.0')
  const open = () => new Workshop({ version: '1.0.0', out: temp('out'), data, mine: false, emit: () => {}, trial: () => { throw new Error('no') }, again: () => {} })
  try {
    process.env.LB_WORKSHOP_REPO = old.dir
    await open().setup()
    put(join(data, 'workshop'), { 'app.txt': 'mine\ntwo\nthree\nfour\nfive\nsix\nseven\n' })
    const { app: _, ...left } = saved(data)
    writeFileSync(join(data, 'workshop.json'), JSON.stringify({ ...left, use: true, live: 'old', shown: true }))

    process.env.LB_WORKSHOP_REPO = src.dir
    const w = open()
    assert.equal(opens(saved(data), source(temp('out'), '1.0.0')), false)
    assert.equal(w.aside()?.why, 'behind')
    // Two looks at once, as the page and the room's header take them.
    const [a, b] = await Promise.all([w.state(), w.state()])
    for (const s of [a, b]) assert.deepEqual([s.base, s.current, s.use, files(s)], [old.head(), 'v1.0.0', false, ['app.txt +1 -1']])
    const s = await w.update()
    assert.equal(s.busy, undefined, s.busy?.log.join('\n'))
    assert.equal(s.base, 'v1.0.0')
    assert.equal(git(w.dir, 'rev-parse', 'v1.0.0'), src.head())
    assert.equal(readFileSync(join(w.dir, 'app.txt'), 'utf8'), 'mine\ntwo\nthree\nfour\nfive\nsix\nWolfpack\n')
    assert.ok(opens(saved(data), source(temp('out'), '1.0.0')))
  } finally { delete process.env.LB_WORKSHOP_REPO }
})

test('workshop: changes that meet other changes are left as they were, for an agent to bring over', async () => {
  const src = toy(), before = app(src)
  await before.w.setup()
  put(before.w.dir, { 'app.txt': 'mine\ntwo\nthree\nfour\nfive\nsix\nseven\n' })
  const from = src.head()
  put(src.dir, { 'app.txt': 'theirs\ntwo\nthree\nfour\nfive\nsix\nseven\n' })
  git(src.dir, 'commit', '-qam', 'The next one')
  const { w } = app(src, before.data)
  let s = await w.update()
  assert.equal(s.busy?.kind, 'conflict')
  assert.match(s.busy!.log.join('\n'), /app\.txt/)
  assert.equal(s.base, from)
  assert.match(readFileSync(join(w.dir, 'app.txt'), 'utf8'), /^mine/)
  assert.equal(git(w.dir, 'status', '--porcelain'), '')
  const command = w.trouble().match(/`git (rebase --onto \S+ \S+ mine)`/)?.[1]
  assert.ok(command, w.trouble())
  // What the agent does with that is found by itself.
  assert.throws(() => git(w.dir, ...command!.split(' ')))
  put(w.dir, { 'app.txt': 'both\ntwo\nthree\nfour\nfive\nsix\nseven\n' })
  git(w.dir, 'add', '-A')
  git(w.dir, '-c', 'core.editor=true', 'rebase', '--continue')
  await w.dismiss()
  s = await w.state()
  assert.equal(s.base, src.head())
  assert.deepEqual(files(s), ['app.txt +1 -1'])
})

test('workshop: a lock file that differs on both sides is written anew', async () => {
  const src = toy(), before = app(src)
  await before.w.setup()
  const pkg = JSON.parse(readFileSync(join(src.dir, 'package.json'), 'utf8'))
  const add = (dir: string, name: string) => put(dir, {
    'package.json': JSON.stringify({ ...pkg, dependencies: name < 'part' ? { [name]: `file:${name}`, part: 'file:part' } : { part: 'file:part', [name]: `file:${name}` } }, null, 2),
    [`${name}/package.json`]: `{"name":"${name}","version":"1.0.0"}`,
    'package-lock.json': lock({ [`node_modules/${name}`]: { resolved: name, link: true }, [name]: { version: '1.0.0', note: name } }),
  })
  // Theirs is a change to the lock file alone, so nothing but that file is torn.
  put(before.w.dir, { 'package-lock.json': lock({ mine: { version: '1.0.0' } }), 'mine.txt': 'a\n' })
  add(src.dir, 'zone')
  git(src.dir, 'add', '-A')
  git(src.dir, 'commit', '-qm', 'One more package')
  const { w } = app(src, before.data)
  const s = await w.update()
  assert.equal(s.busy, undefined, s.busy?.log.join('\n'))
  assert.equal(s.base, src.head())
  assert.deepEqual(files(s), ['mine.txt +1 -0 new'])
  assert.ok(existsSync(join(w.dir, 'node_modules', 'zone')))
  assert.equal(git(w.dir, 'status', '--porcelain'), '')
})

test('workshop: one job at a time, and closing the app ends it', async () => {
  const { w } = app(toy())
  await w.setup()
  put(w.dir, { 'check.mjs': "setTimeout(() => {}, 60000)\nconsole.log('looking')\n" })
  const at = Date.now(), one = w.open([])
  await assert.rejects(w.reset(), /already busy/)
  while (!(await w.state()).busy?.log.includes('looking')) { assert.ok(Date.now() - at < 20000); await new Promise((r) => setTimeout(r, 50)) }
  assert.equal(w.closed, true)
  w.stop()
  const s = await one
  assert.match(s.busy?.error ?? '', /did not work/)
  assert.ok(Date.now() - at < 30000)
})

test('workshop: packages are installed again only when the ones there are not the ones named', () => {
  const dir = temp('packed')
  const write = (have: object, want: object) => put(dir, { 'package-lock.json': JSON.stringify({ packages: want }), 'node_modules/.package-lock.json': JSON.stringify({ packages: have }) })
  assert.equal(packed(dir), false)
  const a = { version: '1.0.0', integrity: 'sha-a' }
  write({ 'node_modules/a': a }, { '': { name: 'x' }, 'node_modules/a': a })
  assert.equal(packed(dir), true)
  write({ 'node_modules/a': a }, { 'node_modules/a': { ...a, version: '1.0.1' } })
  assert.equal(packed(dir), false)
  write({ 'node_modules/a': a }, { 'node_modules/a': a, 'node_modules/for-a-mac': { ...a, optional: true } })
  assert.equal(packed(dir), true)
  write({}, { 'node_modules/a': a })
  assert.equal(packed(dir), false)
})
