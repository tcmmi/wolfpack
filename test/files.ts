import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { findFiles, listDir, locate, openIn, readFileAt, realProgram, Refused, statAll, writeFileAt } from '../electron/files'
import { between, checkRel, chipName, ignores, newLines, noteBlock, parseTarget, rank, readText, takesNotes, writeText, type Shape } from '../shared/files'
import { desk } from '../src/lib/desk'
import { storeOf } from '../src/lib/filedocs'

const dirs: string[] = []
const made = () => { const d = mkdtempSync(join(tmpdir(), 'wolfpack-files-')); dirs.push(d); return d }
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
const win = process.platform === 'win32'
const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'))
const refused = (fn: () => unknown) => assert.throws(fn, Refused)

test('a path from the window has to stay inside the folder on Windows', () => {
  for (const bad of ['..\\x', 'a/../../x', '/etc/passwd', '\\\\server\\share\\x', '//server/share/x', 'C:\\Windows\\win.ini', 'c:x', 'a.txt:stream', 'a.txt::$DATA', 'NUL', 'con.txt', 'src/COM1', 'lpt1.log', 'a/aux', 'name.', 'name ', 'a<b', 'a|b', 'a?b', '$MFT', '.git/config', '.GIT\\hooks\\x', '.wolfpack/rooms/x', '', '   \u0000x']) {
    const r = checkRel(bad, true)
    // Only the last one is made of spaces and a control character; the others must all say no.
    assert.equal(r.ok, false, JSON.stringify(bad))
  }
  assert.deepEqual(checkRel('src\\app.ts', true), { ok: true, rel: 'src/app.ts', parts: ['src', 'app.ts'] })
  assert.deepEqual(checkRel('./a//b/./c.txt', true), { ok: true, rel: 'a/b/c.txt', parts: ['a', 'b', 'c.txt'] })
  assert.equal(checkRel('console.log.ts', true).ok, true)
  assert.equal(checkRel('x'.repeat(2000), true).ok, false)
  assert.equal(checkRel(42, true).ok, false)
})

test('elsewhere a colon and a backslash are only names, but the way out stays shut', () => {
  assert.equal(checkRel('a:b.txt', false).ok, true)
  assert.equal(checkRel('a\\b.txt', false).ok, true)
  assert.equal(checkRel('nul', false).ok, true)
  assert.equal(checkRel('../x', false).ok, false)
  assert.equal(checkRel('/x', false).ok, false)
  assert.equal(checkRel('.git/HEAD', false).ok, false)
})

test('locate keeps to the folder after links are followed', () => {
  const root = made()
  const outside = made()
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'a.ts'), 'a')
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  assert.equal(locate(root, 'src/a.ts').rel, 'src/a.ts')
  // An absolute path inside the folder is turned into a relative one; one outside is refused.
  assert.equal(locate(root, join(root, 'src', 'a.ts')).rel, 'src/a.ts')
  refused(() => locate(root, join(outside, 'secret.txt')))
  refused(() => locate(root, '../' + outside.split(/[\\/]/).pop() + '/secret.txt'))
  refused(() => locate(root, 'src/../../x'))
  refused(() => locate(root, ''))
  refused(() => locate(root, undefined))
  // A link to a folder outside: a junction on Windows, which needs no rights, a symlink elsewhere.
  symlinkSync(outside, join(root, 'out'), win ? 'junction' : 'dir')
  refused(() => locate(root, 'out/secret.txt'))
  refused(() => readFileAt(root, 'out/secret.txt'))
  refused(() => writeFileAt(root, 'out/secret.txt', 'x', { eol: 'lf', coding: 'utf8', bom: false, mixed: false }, 'h'))
  assert.equal(readFileSync(join(outside, 'secret.txt'), 'utf8'), 'secret')
  // Nor may a new file be put by way of it.
  refused(() => locate(root, 'out/new.txt'))
  if (win) {
    refused(() => locate(root, '\\\\localhost\\c$\\Windows\\win.ini'))
    refused(() => locate(root, '\\\\?\\C:\\Windows\\win.ini'))
    refused(() => locate(root, 'src/a.ts:hidden'))
    refused(() => locate(root, 'src/nul'))
    refused(() => locate(root, 'CON'))
  } else {
    // A file link to something outside.
    symlinkSync(join(outside, 'secret.txt'), join(root, 'peek.txt'))
    refused(() => readFileAt(root, 'peek.txt'))
  }
})

test('the tree shows what is in the folder and leaves out git, the dependencies and links that lead out', () => {
  const root = made()
  const outside = made()
  for (const d of ['.git', 'node_modules', 'src', 'docs', '.wolfpack']) mkdirSync(join(root, d))
  writeFileSync(join(root, 'README.md'), '# hi')
  writeFileSync(join(root, 'src', 'b.ts'), 'b')
  writeFileSync(join(root, 'Z.txt'), 'z')
  symlinkSync(outside, join(root, 'away'), win ? 'junction' : 'dir')
  assert.deepEqual(listDir(root, '').map((e) => e.name), ['docs', 'src', 'README.md', 'Z.txt'])
  assert.deepEqual(listDir(root, 'src'), [{ name: 'b.ts', dir: false, size: 1 }])
  refused(() => listDir(root, '.git'))
  refused(() => listDir(root, '..'))
})

test('git and Wolfpack keep their own in every folder, however the path is spelled', async () => {
  const root = made()
  for (const bad of ['sub/.git/config', 'sub\\.GIT\\hooks\\pre-commit', 'a/b/.wolfpack/rooms/x', 'worktree/.git']) assert.equal(checkRel(bad, true).ok, false, bad)
  assert.equal(checkRel('sub/.gitignore', true).ok, true)
  assert.equal(checkRel('.github/workflows/ci.yml', true).ok, true)
  mkdirSync(join(root, 'sub', '.git', 'hooks'), { recursive: true })
  mkdirSync(join(root, 'tree'))
  writeFileSync(join(root, 'sub', '.git', 'config'), '[core]')
  writeFileSync(join(root, 'sub', 'app.ts'), 'app')
  writeFileSync(join(root, 'tree', '.git'), 'gitdir: ../sub/.git/worktrees/tree')
  symlinkSync(join(root, 'sub', '.git'), join(root, 'inner'), win ? 'junction' : 'dir')
  refused(() => readFileAt(root, 'sub/.git/config'))
  refused(() => readFileAt(root, 'inner/config'))
  refused(() => listDir(root, 'inner'))
  assert.deepEqual(statAll(root, ['sub/.git/config', 'tree/.git']), [null, null])
  assert.match(await openIn(root, 'sub/.git/config', 1, 'none').catch((e: Error) => e.message), /belongs to git/)
  assert.deepEqual(listDir(root, 'sub').map((e) => e.name), ['app.ts'])
  assert.ok(!listDir(root, '').some((e) => e.name === 'inner'), 'a link to git\u2019s own files is shown')
  assert.ok(!(await findFiles(root, '', 50)).some((f) => /\.git/.test(f.path)))
  // Windows answers to a short name too, where the disk makes them.
  if (win && existsSync(join(root, 'sub', 'GIT~1', 'config'))) refused(() => readFileAt(root, 'sub/GIT~1/config'))
})

test('reading tells text from what is not', () => {
  const root = made()
  writeFileSync(join(root, 'a.txt'), 'one\r\ntwo\r\n')
  writeFileSync(join(root, 'b.bin'), Buffer.from([1, 2, 0, 3, 4]))
  writeFileSync(join(root, 'p.png'), Buffer.from([137, 80]))
  writeFileSync(join(root, 'big.txt'), Buffer.alloc(13 * 1024 * 1024, 97))
  const a = readFileAt(root, 'a.txt')
  assert.equal(a.kind, 'text')
  if (a.kind === 'text') { assert.equal(a.text, 'one\ntwo\n'); assert.equal(a.shape.eol, 'crlf') }
  assert.equal(readFileAt(root, 'b.bin').kind, 'binary')
  assert.equal(readFileAt(root, 'p.png').kind, 'media')
  assert.equal(readFileAt(root, 'big.txt').kind, 'large')
  mkdirSync(join(root, 'src'))
  refused(() => readFileAt(root, 'src'))
  assert.throws(() => readFileAt(root, 'gone.txt'), /ENOENT/)
})

const SHAPE: Shape = { eol: 'lf', coding: 'utf8', bom: false, mixed: false }

test('what is saved keeps line ends, the missing last newline, the byte order mark and the encoding', () => {
  const root = made()
  const cases: { name: string; raw: Buffer; edit: (t: string) => string; want: Buffer }[] = [
    { name: 'crlf.txt', raw: Buffer.from('a\r\nb\r\nc\r\n'), edit: (t) => t.replace('b', 'B\nnew'), want: Buffer.from('a\r\nB\r\nnew\r\nc\r\n') },
    { name: 'mixed.txt', raw: Buffer.from('a\r\nb\nc\r\nd\ne\nf\n'), edit: (t) => t.replace('c', 'C'), want: Buffer.from('a\r\nb\nC\r\nd\ne\nf\n') },
    { name: 'mixed2.txt', raw: Buffer.from('a\r\nb\nc\r\nd\ne\nf\n'), edit: (t) => t.replace('e\n', 'e\nx\n').replace('a\n', 'a\nq\n'), want: Buffer.from('a\r\nq\nb\nc\r\nd\ne\nx\nf\n') },
    { name: 'cr.txt', raw: Buffer.from('a\rb'), edit: (t) => t + '!', want: Buffer.from('a\rb!') },
    { name: 'nonl.txt', raw: Buffer.from('a\nb'), edit: (t) => t.replace('a', 'A'), want: Buffer.from('A\nb') },
    { name: 'bom.txt', raw: Buffer.from('\ufeffä\n', 'utf8'), edit: (t) => t + 'ö', want: Buffer.from('\ufeffä\nö', 'utf8') },
    { name: 'u16.txt', raw: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hi\r\n', 'utf16le')]), edit: (t) => t + 'é', want: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hi\r\né', 'utf16le')]) },
    { name: 'latin.txt', raw: Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]), edit: (t) => t + '€', want: Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x80]) },
  ]
  for (const c of cases) {
    writeFileSync(join(root, c.name), c.raw)
    const o = readFileAt(root, c.name)
    assert.equal(o.kind, 'text', c.name)
    if (o.kind !== 'text') continue
    const r = writeFileAt(root, c.name, c.edit(o.text), o.shape, o.hash)
    assert.equal(r.ok, true, c.name)
    assert.deepEqual(readFileSync(join(root, c.name)), c.want, c.name)
  }
  // Saving what was not changed writes the very same bytes back.
  for (const c of cases) {
    writeFileSync(join(root, c.name), c.raw)
    const o = readFileAt(root, c.name)
    if (o.kind === 'text') writeFileAt(root, c.name, o.text, o.shape, o.hash)
    assert.deepEqual(readFileSync(join(root, c.name)), c.raw, c.name)
  }
})

test('the encodings agree with what Node itself writes', () => {
  const text = 'Grüße, 日本語 \u{1F600}\nzwei'
  assert.deepEqual(Buffer.from(writeText(text, SHAPE)), Buffer.from(text, 'utf8'))
  assert.deepEqual(Buffer.from(writeText(text.replace('\u{1F600}', ''), { ...SHAPE, coding: 'utf16le', bom: true })), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text.replace('\u{1F600}', ''), 'utf16le')]))
  assert.equal(readText(bytes(text))!.text, text)
  const lat = Buffer.from('café ñ ü', 'latin1')
  assert.equal(readText(new Uint8Array(lat))!.text, lat.toString('latin1'))
  assert.equal(readText(new Uint8Array(lat))!.shape.coding, 'latin1')
  assert.throws(() => writeText('日', { ...SHAPE, coding: 'latin1' }), /cannot hold/)
  assert.equal(readText(new Uint8Array([0xfe, 0xff, 0, 65])), null)
  assert.equal(readText(new Uint8Array([65, 0, 66])), null)
  assert.equal(readText(new Uint8Array([]))!.text, '')
})

test('a file that changed meanwhile is not overwritten, and the hash is of the bytes', () => {
  const root = made()
  writeFileSync(join(root, 'a.txt'), 'mine\n')
  const o = readFileAt(root, 'a.txt')
  if (o.kind !== 'text') throw new Error('text')
  writeFileSync(join(root, 'a.txt'), 'theirs\n')
  assert.deepEqual(writeFileAt(root, 'a.txt', 'mine edited\n', o.shape, o.hash), { ok: false, conflict: true })
  assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'theirs\n')
  // Rewritten with the same bytes, it is the same file.
  writeFileSync(join(root, 'a.txt'), 'mine\n')
  const r = writeFileAt(root, 'a.txt', 'ok\n', o.shape, o.hash)
  assert.equal(r.ok, true)
  if (r.ok) assert.equal(r.hash, require('node:crypto').createHash('sha1').update('ok\n').digest('hex'))
  refused(() => writeFileAt(root, 'a.txt', 5, o.shape, o.hash))
  refused(() => writeFileAt(root, 'a.txt', 'x', { eol: 'weird' }, o.hash))
  assert.throws(() => writeFileAt(root, 'nothing/here.txt', 'x', SHAPE, 'h'), /ENOENT/)
})

test('a save that breaks off leaves the file as it was, and one that met another is not a yes', () => {
  const root = made()
  const shape = { eol: 'lf', coding: 'utf8', bom: false, mixed: false }
  const file = join(root, 'a.txt')
  const old = 'the text as it was, longer than what replaces it\n'
  writeFileSync(file, old)
  const open = readFileAt(root, 'a.txt')
  assert.ok(open.kind === 'text')
  assert.throws(() => writeFileAt(root, 'a.txt', 'new text', shape, open.hash, (fd: number) => { writeSync(fd, 'new', 0); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }) }), /no space/)
  assert.equal(readFileSync(file, 'utf8'), old)
  // Another program writes in the same moment.
  const met = writeFileAt(root, 'a.txt', 'new text', shape, open.hash, (fd: number, bytes: Uint8Array) => { writeSync(fd, bytes, 0, bytes.length, 0); writeFileSync(file, 'theirs, at the same time') })
  assert.deepEqual(met, { ok: false, conflict: true })
  assert.equal(readFileSync(file, 'utf8'), 'theirs, at the same time')
  const again = readFileAt(root, 'a.txt')
  assert.ok(again.kind === 'text')
  assert.equal(writeFileAt(root, 'a.txt', 'short', shape, again.hash).ok, true)
  assert.equal(readFileSync(file, 'utf8'), 'short')
})

test('a tab with unsaved text closes only once it is on disk', async () => {
  const shape = { eol: 'lf', coding: 'utf8', bom: false, mixed: false }
  let disk = 'one\n', slow = 0, fail = ''
  const hash = (t: string) => `h:${t}`
  const calls: string[] = []
  desk.call = async (channel: string, _room: unknown, path: any, text?: any, _shape?: any, base?: any) => {
    if (channel === 'files:read') return { kind: 'text', path, text: disk, shape, size: disk.length, mtime: 1, hash: hash(disk) }
    if (channel !== 'files:write') return null
    if (slow) await new Promise((ok) => setTimeout(ok, slow))
    calls.push(text)
    if (fail) return { error: fail }
    if (base !== hash(disk)) return { ok: false, conflict: true }
    disk = text
    return { ok: true, size: disk.length, mtime: 2, hash: hash(disk) }
  }
  const wait = async (what: string, ok: () => boolean) => { const t = Date.now(); while (!ok()) { assert.ok(Date.now() - t < 3000, `never: ${what}`); await new Promise((r) => setTimeout(r, 5)) } }
  const s = storeOf('closing')
  const tabs = () => s.get().tabs
  const doc = () => s.get().docs.get('a.txt')!
  await s.open('b.txt')
  await s.open('a.txt')
  // Typed on while the version before is still being written.
  slow = 60
  s.type('a.txt', 'one two\n')
  void s.flush('a.txt')
  s.type('a.txt', 'one two three\n')
  s.close('a.txt')
  assert.deepEqual(tabs(), ['b.txt', 'a.txt'], 'it went before its text was saved')
  await wait('the tab closes', () => tabs().length === 1)
  assert.equal(disk, 'one two three\n')
  // Closing in the middle of a conflict keeps the tab, in front, with both texts.
  slow = 0
  await s.open('a.txt')
  s.type('a.txt', 'mine\n')
  disk = 'theirs\n'
  s.activate('b.txt')
  s.close('a.txt')
  await wait('the conflict', () => !!doc()?.conflict && !!doc().held)
  assert.deepEqual([tabs(), s.get().active, doc().text, doc().conflict!.text, disk], [['b.txt', 'a.txt'], 'a.txt', 'mine\n', 'theirs\n', 'theirs\n'])
  s.keepMine('a.txt')
  await wait('it closes after the choice', () => tabs().length === 1)
  assert.equal(disk, 'mine\n')
  // A save that fails keeps it too; trying again or letting go are both the person's.
  await s.open('a.txt')
  fail = 'The disk is full'
  s.type('a.txt', 'more\n')
  s.close('a.txt')
  await wait('the failure', () => doc()?.saveError === 'The disk is full' && !doc().closing)
  assert.equal(doc().text, 'more\n')
  fail = ''
  s.close('a.txt')
  await wait('it closes after trying again', () => tabs().length === 1)
  assert.equal(disk, 'more\n')
  await s.open('a.txt')
  fail = 'The disk is full'
  s.type('a.txt', 'never mind\n')
  s.close('a.txt')
  await wait('the failure again', () => !!doc()?.held)
  s.discard('a.txt')
  assert.deepEqual([tabs(), disk], [['b.txt'], 'more\n'])
})

test('two texts side by side: what only one of them has, and a little around it', () => {
  const a = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)
  const b = [...a]
  b[9] = 'mine'
  b.splice(15, 0, 'extra')
  const show = (l: ReturnType<typeof between>) => l.map((x) => `${{ same: ' ', add: '+', del: '-', gap: '~' }[x.kind]}${x.text}`)
  assert.deepEqual(show(between(a.join('\n'), b.join('\n'), 1)), ['~8 unchanged lines', ' line 9', '-line 10', '+mine', ' line 11', '~3 unchanged lines', ' line 15', '+extra', ' line 16', '~4 unchanged lines'])
  assert.deepEqual(between('a\nb', 'a\nb'), [{ kind: 'gap', text: '2 unchanged lines' }])
  const long = Array.from({ length: 30000 }, (_, i) => `x${i}`)
  const t = Date.now()
  assert.equal(between(long.join('\n'), long.map((x) => x + 'y').join('\n')).length, 60000)
  assert.ok(Date.now() - t < 2000)
})

test('a file with a second name is not written from here', () => {
  const root = made()
  const outside = made()
  writeFileSync(join(outside, 'f.txt'), 'x')
  try { linkSync(join(outside, 'f.txt'), join(root, 'hard.txt')) } catch { return }
  refused(() => writeFileAt(root, 'hard.txt', 'changed', SHAPE, 'h'))
  assert.equal(readFileSync(join(outside, 'f.txt'), 'utf8'), 'x')
})

test('stat tells when a file was written and when it is gone', () => {
  const root = made()
  writeFileSync(join(root, 'a.txt'), 'x')
  const [a, gone, out] = statAll(root, ['a.txt', 'b.txt', '../x'])
  assert.equal(a?.size, 1)
  assert.equal(gone, null)
  assert.equal(out, null)
})

test('finding by name: in git, ignored files stay out, changed ones come first', async () => {
  const root = made()
  const git = (...a: string[]) => assert.equal(spawnSync('git', ['-C', root, ...a], { encoding: 'utf8' }).status, 0)
  git('init', '-q')
  git('config', 'user.email', 'a@b.c')
  git('config', 'user.name', 'n')
  for (const f of ['src/app.ts', 'src/util/strings.ts', 'docs/app.md', 'dist/app.js', 'node_modules/x/app.js', '.wolfpack/a.png']) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), f) }
  writeFileSync(join(root, '.gitignore'), 'dist/\nnode_modules/\n')
  git('add', 'src', 'docs', '.gitignore')
  git('commit', '-qm', 'one')
  writeFileSync(join(root, 'docs', 'app.md'), 'changed')
  writeFileSync(join(root, 'src', 'new.ts'), 'new')
  const all = (await findFiles(root, 'app', 20)).map((f) => f.path)
  assert.deepEqual(all.filter((p) => /app/.test(p)).sort(), ['docs/app.md', 'src/app.ts'])
  assert.ok(!all.some((p) => p.startsWith('dist/') || p.startsWith('node_modules/') || p.startsWith('.wolfpack/')))
  const hit = (await findFiles(root, 'app', 20))
  assert.equal(hit[0].path, 'docs/app.md', 'the changed one first')
  assert.equal(hit[0].changed, true)
  assert.equal((await findFiles(root, '', 20))[0].changed, true)
  assert.ok((await findFiles(root, 'newts', 5)).some((f) => f.path === 'src/new.ts'))
})

test('finding by name: without git the folder is walked, with its ignore rules', async () => {
  const root = made()
  for (const f of ['a/one.ts', 'build/two.ts', 'node_modules/p/three.ts', 'keep/four.log', 'keep/five.ts']) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), f) }
  writeFileSync(join(root, '.gitignore'), '*.log\n')
  const all = (await findFiles(root, '', 50)).map((f) => f.path).sort()
  assert.deepEqual(all, ['.gitignore', 'a/one.ts', 'keep/five.ts'])
})

test('ranking prefers the name, the start of words and what is short', () => {
  const all = ['src/components/Beside.tsx', 'src/lib/besides.ts', 'docs/notes/beside-the-chat.md', 'src/b/e/s/i/d/e.ts', 'README.md']
  const top = (q: string) => rank({ all }, q, 5).map((f) => f.path)
  assert.equal(top('beside')[0], 'src/components/Beside.tsx')
  assert.ok(!top('beside').includes('README.md'))
  assert.equal(top('rdm')[0], 'README.md')
  assert.deepEqual(top('comp tsx'), ['src/components/Beside.tsx'])
  assert.deepEqual(top('zzz'), [])
  assert.deepEqual(top('src\\lib')[0], 'src/lib/besides.ts')
  const r = rank({ all, recent: ['docs/notes/beside-the-chat.md'] }, '', 2)
  assert.equal(r[0].path, 'docs/notes/beside-the-chat.md')
})

test('ranking 100,000 paths is fast', () => {
  const all: string[] = []
  for (let i = 0; i < 100000; i++) all.push(`packages/p${i % 97}/src/module${i % 1013}/file${i}.ts`)
  const lower = all.map((p) => p.toLowerCase())
  const t = performance.now()
  for (const q of ['file99', 'p5 mod ts', 'zq', '']) rank({ all, lower }, q, 50)
  const each = (performance.now() - t) / 4
  assert.ok(each < 150, `${Math.round(each)} ms each`)
})

test('a path in a message', () => {
  const t = (s: string) => parseTarget(s)
  assert.deepEqual(t('src/app.ts:42'), { path: 'src/app.ts', line: 42 })
  assert.deepEqual(t('src/app.ts:42:7'), { path: 'src/app.ts', line: 42, col: 7 })
  assert.deepEqual(t('src/app.ts:10-20'), { path: 'src/app.ts', line: 10, end: 20 })
  assert.deepEqual(t('src/app.ts#L12'), { path: 'src/app.ts', line: 12 })
  assert.deepEqual(t('src/app.ts#L12-L20'), { path: 'src/app.ts', line: 12, end: 20 })
  assert.deepEqual(t('C:\\proj\\src\\app.ts:42'), { path: 'C:\\proj\\src\\app.ts', line: 42 })
  assert.deepEqual(t('`src/app.ts`.'), { path: 'src/app.ts' })
  assert.deepEqual(t('(README.md)'), { path: 'README.md' })
  assert.equal(t('https://example.com/a.ts'), null)
  assert.equal(t('two words.ts'), null)
  assert.equal(t('hello'), null)
  assert.equal(t(''), null)
})

test('which lines are new', () => {
  assert.deepEqual(newLines('a\nb\nc', 'a\nb\nc'), [])
  assert.deepEqual(newLines('a\nb\nc', 'a\nX\nb\nc'), [2])
  assert.deepEqual(newLines('a\nb\nc', 'a\nB\nY\nc'), [2, 3])
  assert.deepEqual(newLines('', 'a\nb'), [1, 2])
  assert.deepEqual(newLines('a\nb', 'a\nb\nc'), [3])
  assert.deepEqual(newLines('a\nb\nc\nd', 'a\nd'), [])
})

test('ignore rules', () => {
  const ig = ignores('# note\n*.log\n/build/\nnode_modules\n!keep.log\ndocs/*.tmp\n**/cache/\n')
  assert.equal(ig('a.log', false), true)
  assert.equal(ig('deep/er/a.log', false), true)
  assert.equal(ig('keep.log', false), false)
  assert.equal(ig('build', true), true)
  assert.equal(ig('build', false), false)
  assert.equal(ig('src/build', true), false)
  assert.equal(ig('x/node_modules', true), true)
  assert.equal(ig('docs/a.tmp', false), true)
  assert.equal(ig('docs/sub/a.tmp', false), false)
  assert.equal(ig('a/b/cache', true), true)
  assert.equal(ig('src/a.ts', false), false)
})

test('notes go to the agent with their lines and what they quote', () => {
  const n = { id: '1', path: 'src/a.ts', from: 3, to: 5, quote: 'x\ny\nz\n', note: ' Why is this here? ' }
  assert.equal(noteBlock([n]), 'Note on src/a.ts, lines 3-5:\n> x\n> y\n> z\nWhy is this here?')
  assert.equal(noteBlock([{ ...n, from: 3, to: 3, quote: 'one' }, { ...n, id: '2', note: 'b' }]), 'Note on src/a.ts, line 3:\n> one\nWhy is this here?\n\nNote on src/a.ts, lines 3-5:\n> x\n> y\n> z\nb')
  assert.equal(noteBlock([]), '')
  assert.equal(chipName(n), 'a.ts:3-5')
})

test('notes wait for a message to an agent, never join a command or a skill search', () => {
  // A line that starts with ! runs as a command: a quoted line of a note would run with it.
  assert.equal(takesNotes('!npm test'), false)
  assert.equal(takesNotes('  !git status'), false)
  assert.equal(takesNotes('/skills SEO audits'), false)
  assert.equal(takesNotes('/btw why is this slow?'), false)
  assert.equal(takesNotes('Please look at these lines'), true)
  assert.equal(takesNotes('Why does it say 14 seats? !important'), true)
})

test('an editor is only started as a program, never as a batch file through a shell', () => {
  const root = made()
  const exe = join(root, 'Code.exe')
  writeFileSync(exe, '')
  assert.equal(realProgram(join(root, 'bin', 'code.cmd'), () => [exe]), exe)
  assert.equal(realProgram(join(root, 'bin', 'code.CMD'), () => [join(root, 'none.exe')]), '')
  assert.equal(realProgram(exe, () => []), exe)
})

test('opening in an editor stays in the folder and names an editor that exists', async () => {
  const root = made()
  writeFileSync(join(root, 'a.txt'), 'x')
  await assert.rejects(() => openIn(root, '../outside.txt', 1, 'code'), Refused)
  await assert.rejects(() => openIn(root, win ? '\\\\host\\share\\a.txt' : '/etc/passwd', 1, 'code'), Refused)
  await assert.rejects(() => openIn(root, 'a.txt', 1, 'no-such-editor'), Refused)
})
