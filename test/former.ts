import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import Module from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gitDiscard, gitInit } from '../electron/git'
import { heldByFormer, hold, homeFolder, keyName } from '../electron/home'
import { merge, strip } from '../electron/room/project'
import { Snapshots } from '../electron/snap'
import { Store } from '../electron/store'
import { HIDDEN, SKIP } from '../shared/files'
import { roomsRoot } from '../shared/former'
import type { Event, SubChat } from '../shared/types'
import { THEMES, themeOf } from '../src/lib/themes'
import { loadTweaks } from '../src/lib/tweaks'

// Wolfpack was called Lunchbox until version 0.1.9. Whoever used it then finds everything they
// made, and nothing new carries the old name.
const temp = (name: string) => mkdtempSync(join(tmpdir(), `wolfpack-former-${name}-`))
const plain = { seal: (t: string) => t, open: (t: string) => t }

test('former name: the folder with the rooms and logins stays where it is', () => {
  const at = (...there: string[]) => homeFolder('/data', (p) => there.map((t) => join('/data', t)).includes(p))
  assert.equal(at(), join('/data', 'Wolfpack'), 'someone new gets a folder with the new name')
  assert.equal(at('Lunchbox/data'), join('/data', 'Lunchbox'), 'someone who used Lunchbox keeps theirs')
  assert.equal(at('Wolfpack/data'), join('/data', 'Wolfpack'))
  assert.equal(at('Lunchbox/data', 'Wolfpack/data'), join('/data', 'Wolfpack'), 'whoever has a new one stays with it')
  assert.equal(at('Lunchbox'), join('/data', 'Wolfpack'), 'a folder with no rooms in it is not one to keep')
})

test('former name: the start finds the old folder, its keys and no build it cannot open', async () => {
  assert.equal(keyName(join('/data', 'Wolfpack'), 'darwin'), 'Wolfpack')
  assert.equal(keyName(join('/data', 'Lunchbox'), 'linux'), 'Lunchbox')
  assert.equal(keyName(join('/data', 'Lunchbox'), 'win32'), 'Wolfpack', 'Windows keeps the key in the folder itself')

  // The start itself, on a Mac where Lunchbox left its rooms and a build from its Workshop in use.
  const appData = temp('start'), old = join(appData, 'Lunchbox')
  mkdirSync(join(old, 'data'), { recursive: true })
  mkdirSync(join(old, 'workshop', '.live', 'theirs', 'out'), { recursive: true })
  writeFileSync(join(old, 'workshop', '.live', 'theirs', 'out', 'main.cjs'), '')
  writeFileSync(join(old, 'workshop.json'), JSON.stringify({ base: 'v0.1.9', use: true, live: 'theirs', shown: true }))
  const names: string[] = [], opened: string[] = [], ready: (() => void)[] = [], paths: Record<string, string> = { appData }
  const app = {
    setName: (n: string) => names.push(n), getPath: (k: string) => paths[k], setPath: (k: string, v: string) => { paths[k] = v }, getVersion: () => '0.1.9',
    commandLine: { hasSwitch: () => false }, once: (e: string, fn: () => void) => { if (e === 'ready') ready.push(fn) }, on: () => {}, requestSingleInstanceLock: () => true,
  }
  const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown }, load = loader._load
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  loader._load = (id, ...rest) => (id === 'electron' ? { app } : id.endsWith('main.cjs') ? void opened.push(id) : load.call(Module, id, ...rest))
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' })
  try { await import('../electron/start') } finally { loader._load = load; Object.defineProperty(process, 'platform', platform) }
  assert.equal(paths.userData, old)
  assert.equal(names.at(-1), 'Lunchbox', 'the keychain is asked under the name the keys were saved with')
  ready.forEach((fn) => fn())
  assert.equal(names.at(-1), 'Wolfpack')
  assert.equal(opened.length, 1)
  assert.ok(!opened[0].startsWith(old), 'the app that shipped opens, not the build made by Lunchbox')
})

test('former name: what is thrown away in a project from before stays out of git', async () => {
  const dir = temp('ignored'), git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim()
  git('init', '-q')
  writeFileSync(join(dir, '.gitignore'), '.lunchbox/\n')
  writeFileSync(join(dir, 'token.txt'), 'secret')
  const r = await gitDiscard(dir, 'token.txt')
  assert.ok(r.ok && existsSync(join(dir, r.undo!, 'token.txt')), 'it can still be brought back')
  git('add', '-A')
  assert.equal(git('diff', '--cached', '--name-only'), '.gitignore')
})

test('former name: the folder early versions saved as if it was picked still means one for each room', () => {
  const root = join('/docs', 'Wolfpack')
  assert.ok(roomsRoot(root, root) && roomsRoot(join('/docs', 'Lunchbox'), root))
  assert.ok(!roomsRoot(join('/docs', 'Lunchbox', 'spring'), root) && !roomsRoot(join('/docs', 'site'), root))
})

test('former name: a second Wolfpack is told apart from a Lunchbox that is still open', () => {
  const old = join(temp('held'), 'Lunchbox')
  mkdirSync(old)
  assert.equal(heldByFormer(old), true, 'Lunchbox leaves no note of its own')
  hold(old)
  assert.equal(heldByFormer(old), false, 'this Wolfpack has it open')
  assert.equal(heldByFormer(old, () => false), true, 'the note of a Wolfpack that is gone does not count')
  assert.equal(heldByFormer(join(temp('held'), 'Wolfpack')), false, 'Lunchbox never opens the new folder')
})

test('former name: a room from before reads with the tools and names of today', () => {
  const dir = temp('rooms'), id = 'spring'
  mkdirSync(join(dir, 'rooms')); mkdirSync(join(dir, 'subs'))
  const acts = [
    { t: 'tool', name: 'mcp__lunchbox__remember', detail: 'lunchbox.remember', ok: true }, { t: 'tool', name: 'mcp_lunchbox_browser_open', ok: true },
    { t: 'tool', name: 'lunchbox.ask_crewmate', ok: true }, { t: 'tool', name: 'Read', detail: 'lunchbox.md', ok: true },
    { t: 'cmd', command: 'ls lunchbox', exit: 0 }, { t: 'agent', id: 's1', task: 'Look', state: 'done', last: 'mcp__lunchbox__expert_look' },
  ]
  const events = [
    { kind: 'you', id: 'e1', at: 1, text: 'What is in my lunchbox?', files: [join(dir, 'work', '.lunchbox', 'attachments', 'a.png')] },
    { kind: 'say', id: 'e2', at: 2, who: 'claude', text: 'Lunchbox has it.', ms: 1, acts },
    { kind: 'run', id: 'e3', at: 3, who: 'lunchbox', cwd: dir, command: 'npm test', verdict: { kind: 'read', reason: '' }, code: 0, ms: 1, out: '', how: 'auto' },
  ]
  writeFileSync(join(dir, 'rooms', `${id}.jsonl`), events.map((e) => JSON.stringify(e)).join('\n') + '\n')
  writeFileSync(join(dir, 'subs', `${id}.jsonl`), JSON.stringify({ id: 's1', agent: 'claude', acts: [{ t: 'tool', name: 'mcp__lunchbox__recall', ok: true }] }) + '\n')
  writeFileSync(join(dir, 'rooms', 'sent.jsonl'), JSON.stringify(events[0]) + '\n')
  // The list of rooms is gone, so it is made again from the logs. One room only shows where it
  // worked by what was attached there.
  const store = new Store(dir, plain)
  assert.equal(store.room('sent')?.workspace, join(dir, 'work'))
  const [you, say, run] = store.events(id) as [Extract<Event, { kind: 'you' }>, Extract<Event, { kind: 'say' }>, Extract<Event, { kind: 'run' }>]
  assert.deepEqual(say.acts.map((a) => (a.t === 'tool' ? a.name : a.t === 'agent' ? a.last : a.t === 'cmd' ? a.command : '')),
    ['mcp__wolfpack__remember', 'mcp_wolfpack_browser_open', 'wolfpack.ask_crewmate', 'Read', 'ls lunchbox', 'mcp__wolfpack__expert_look'])
  assert.equal(run.who, 'wolfpack')
  assert.equal(you.text, 'What is in my lunchbox?', 'what somebody wrote is left as they wrote it')
  assert.equal(say.text, 'Lunchbox has it.')
  assert.deepEqual((store.sub(id, 's1') as SubChat).acts!.map((a) => (a.t === 'tool' ? a.name : '')), ['mcp__wolfpack__recall'])
  store.flush()
})

test('former name: the notes in a project are replaced, not written a second time', () => {
  const own = '# Acme\n\nUse npm.\n', was = '<!-- lunchbox:memory -->\n## What the Lunchbox room "Site" knows\n<!-- /lunchbox:memory -->'
  const now = '<!-- wolfpack:memory -->\n## What the Wolfpack room "Site" knows\n<!-- /wolfpack:memory -->'
  assert.equal(merge(`${own}\n${was}\n`, now), `${own}\n${now}\n`)
  assert.equal(merge(`${own}\n${now}\n\n${was}\n`, now).trimEnd(), `${own}\n${now}`, 'one that was left beside the new one goes')
  assert.equal(strip(`${own}\n${was}\n`), own)
  assert.equal(strip(`${was}\n\n${own}\n${now}\n`), own)
  assert.equal(strip(own), own)
})

test('former name: checkpoints from before can be rewound to, and are tidied away like the new ones', async () => {
  const root = temp('snaps'), work = join(root, 'work'), page = join(work, 'page.txt')
  mkdirSync(work)
  const snaps = new Snapshots(join(root, 'snaps'))
  const take = async (text: string) => { writeFileSync(page, text); return (await snaps.take(work, text))!.ref }
  const kept = await take('kept'), gone = await take('gone'), later = await take('later')
  const repo = join(root, 'snaps', readdirSync(join(root, 'snaps'))[0])
  const git = (...args: string[]) => execFileSync('git', args, { cwd: work, env: { ...process.env, GIT_DIR: repo, GIT_WORK_TREE: work }, encoding: 'utf8', windowsHide: true }).trim()
  for (const ref of [kept, gone]) { git('update-ref', `refs/lunchbox/${ref}`, ref); git('update-ref', '-d', `refs/wolfpack/${ref}`) }
  // A tidying that Lunchbox began and did not finish is finished.
  writeFileSync(join(repo, 'lunchbox-pruning'), '')
  await snaps.prune(work, () => [kept, later])
  assert.deepEqual(git('for-each-ref', '--format=%(refname)').split('\n').sort(), [`refs/lunchbox/${kept}`, `refs/wolfpack/${later}`])
  assert.throws(() => git('cat-file', '-e', gone), 'the one no room needs is gone')
  assert.ok(!existsSync(join(repo, 'lunchbox-pruning')) && !existsSync(join(repo, 'wolfpack-pruning')))
  await snaps.restore(work, kept)
  assert.equal(readFileSync(page, 'utf8'), 'kept')
})

test('former name: the old drawer in a folder stays out of sight and out of git', async () => {
  for (const set of [HIDDEN, SKIP]) assert.ok(set.has('.lunchbox') && set.has('.wolfpack'))
  const fresh = temp('fresh'), used = temp('used')
  mkdirSync(join(used, '.lunchbox'))
  for (const dir of [fresh, used]) await gitInit(dir)
  const lines = (dir: string) => readFileSync(join(dir, '.gitignore'), 'utf8').split('\n')
  assert.ok(lines(used).includes('.lunchbox/') && lines(used).includes('.wolfpack/'))
  assert.ok(!lines(fresh).includes('.lunchbox/'), 'a new project never hears of it')
})

test('former name: the colours someone chose stay on', () => {
  assert.equal(themeOf('lunchbox').id, 'wolfpack')
  assert.equal(THEMES[0].id, 'wolfpack')
  const box = (saved: Record<string, unknown>) => ({ getItem: (k: string) => (k in saved ? JSON.stringify(saved[k]) : null), setItem: () => {} })
  const tune = { dark: { '--ink': '#3366ff' }, light: {} }
  const now = loadTweaks(box({ 'lb.tweaks': { lunchbox: { tune }, lagoon: { tune } } }))
  assert.deepEqual(Object.keys(now), ['wolfpack', 'lagoon'])
  assert.deepEqual(Object.keys(loadTweaks(box({ 'lb.palette': 'lunchbox', 'lb.tune': tune }))), ['wolfpack'])
})

// Work from before the new name can still be merged in, and would bring the old one back.
test('former name: only the file that reads old data knows it', () => {
  const shown: string[] = []
  const look = (path: string) => {
    if (/\.(png|ico|jpg|woff2?)$/.test(path) || path === 'shared/former.ts') return
    if (/lunchbox/i.test(readFileSync(path, 'utf8'))) shown.push(path)
  }
  for (const dir of ['src', 'electron', 'shared', 'scripts', 'stats']) for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) if (f.isFile()) look(join(f.parentPath, f.name).replace(/\\/g, '/'))
  for (const f of ['package.json', 'index.html', 'phone.html', 'vite.config.ts']) look(f)
  assert.deepEqual(shown, [])
})
