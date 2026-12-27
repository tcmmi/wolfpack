import { createHash } from 'node:crypto'
import { closeSync, existsSync, fstatSync, ftruncateSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { checkRel, hidden, ignores, rank, readText, SKIP, writeText, type Found, type Lists, type Shape } from '../shared/files'
import { isShown } from '../shared/pictures'
import { runGit } from './git'
import { isWin, launch, which } from './system'

// The room's files for the window: a tree, a file's text, its saving, and finding by name. Every
// path comes from the window and is checked here, in the main process, before anything is read or
// written: it has to stay inside the room's folder after links are followed, with no device, no
// stream and no network path, and nothing is ever started through a shell.

// What is read into the window, and the most it may write back.
export const MAX_BYTES = 12 * 1024 * 1024
const MAX_ENTRIES = 5000

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why) }

// Windows and macOS compare names without regard to case.
const folds = isWin || process.platform === 'darwin'
const key = (p: string) => (folds ? p.toLowerCase() : p)
const within = (root: string, abs: string) => {
  const r = key(root)
  const a = key(abs)
  return a === r || a.startsWith(r.endsWith(sep) ? r : r + sep)
}

export const rootOf = (folder: string) => {
  try { return realpathSync(folder) } catch { return refuse('The room’s folder is not there') }
}

// The name the system itself gives a place: Windows also answers to short ones (GIT~1 is .git).
function long(p: string): string {
  for (let at = p, rest = ''; ; rest = rest ? join(basename(at), rest) : basename(at), at = dirname(at)) {
    try { return join(realpathSync.native(at), rest) } catch { if (at === dirname(at)) return p }
  }
}

// The real place of a path from the window, which is where it is read or written: links and
// junctions followed, and refused where they lead out of the folder. A file that does not exist yet is
// placed by its nearest folder that does.
export function locate(folder: string, input: unknown, win = isWin): { abs: string; rel: string; root: string } {
  const root = rootOf(folder)
  let text = typeof input === 'string' ? input : ''
  // An absolute path is welcome only where it names something in the folder, and is then made relative.
  if (win ? /^([a-z]:|[\\/]{2})/i.test(text) || text.startsWith('/') : isAbsolute(text)) {
    if (win && /^[\\/]{2}/.test(text)) refuse('Network paths and device paths are not opened')
    const rel = relative(root, resolve(text))
    const rel2 = relative(resolve(folder), resolve(text))
    const best = [rel, rel2].find((r) => r && !r.startsWith('..') && !isAbsolute(r))
    if (best === undefined) refuse('That file is not in the room’s folder')
    text = best!
  }
  const c = checkRel(text, win)
  if (!c.ok) return refuse(c.why)
  let abs = join(root, ...c.parts)
  let missing: string[] = []
  for (let at = abs; ; at = dirname(at)) {
    try { abs = join(realpathSync(at), ...missing); break } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' && (e as NodeJS.ErrnoException).code !== 'ENOTDIR') throw e
      if (at === dirname(at)) return refuse('That file is not in the room’s folder')
      missing = [basename(at), ...missing]
    }
  }
  if (!within(root, abs)) refuse('That file is not in the room’s folder')
  // Whatever the link led to may not be git's or Wolfpack's own either.
  if (hidden(relative(root, abs)) || hidden(relative(long(root), long(abs)))) refuse('That belongs to git or Wolfpack itself')
  return { abs, rel: c.rel, root }
}

export type Entry = { name: string; dir: boolean; size?: number }
export type Opened =
  | { kind: 'text'; path: string; text: string; shape: Shape; size: number; mtime: number; hash: string }
  // Not text, too large to hold in the window, or something the room shows in its own way.
  | { kind: 'binary' | 'large' | 'media'; path: string; size: number; mtime: number }
export type Saved = { ok: true; size: number; mtime: number; hash: string } | { ok: false; conflict: true }

const sha = (bytes: Uint8Array) => createHash('sha1').update(bytes).digest('hex')

const recent = new Map<string, string[]>()
const touched = (root: string, rel: string) => {
  const l = (recent.get(root) ?? []).filter((p) => p !== rel)
  l.unshift(rel)
  recent.set(root, l.slice(0, 40))
}

export function listDir(folder: string, dir: unknown): Entry[] {
  const root = rootOf(folder)
  const at = dir === '' || dir === undefined ? { abs: root } : locate(folder, dir)
  const out: Entry[] = []
  for (const d of readdirSync(at.abs, { withFileTypes: true })) {
    if (out.length >= MAX_ENTRIES) break
    if (hidden(d.name) || d.name === 'node_modules') continue
    let dirish = d.isDirectory()
    let size: number | undefined
    if (d.isSymbolicLink() || (!dirish && !d.isFile())) {
      // A link is shown only where it leads to something inside the folder.
      try {
        const real = realpathSync(join(at.abs, d.name))
        if (!within(root, real) || hidden(relative(root, real))) continue
        const s = statSync(real)
        if (!s.isDirectory() && !s.isFile()) continue
        dirish = s.isDirectory()
        size = dirish ? undefined : s.size
      } catch { continue }
    } else if (!dirish) {
      try { size = statSync(join(at.abs, d.name)).size } catch { size = undefined }
    }
    out.push({ name: d.name, dir: dirish, ...(size === undefined ? {} : { size }) })
  }
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

export function readFileAt(folder: string, input: unknown): Opened {
  const { abs, rel, root } = locate(folder, input)
  const st = statSync(abs)
  if (!st.isFile()) refuse('That is not a file')
  const base = { path: rel, size: st.size, mtime: st.mtimeMs }
  touched(root, rel)
  if (isShown(rel)) return { kind: 'media', ...base }
  if (st.size > MAX_BYTES) return { kind: 'large', ...base }
  const bytes = readFileSync(abs)
  const t = readText(bytes)
  if (!t) return { kind: 'binary', ...base }
  return { kind: 'text', ...base, text: t.text, shape: t.shape, hash: sha(bytes) }
}

function put(fd: number, bytes: Uint8Array) {
  for (let at = 0; at < bytes.length;) at += writeSync(fd, bytes, at, bytes.length - at, at)
  ftruncateSync(fd, bytes.length)
}

// Writes an edited text where the file was, unless the file is no longer what the editor started
// from: then nothing is touched and the editor is told, so neither side is lost. It is written in
// place, so the file keeps its rights and its identity, and through one handle from the check to the
// end, so nothing can be put in its place between them.
export function writeFileAt(folder: string, input: unknown, text: unknown, shape: unknown, base: unknown, write = put): Saved {
  if (typeof text !== 'string' || typeof base !== 'string') return refuse('Nothing to save')
  const s = shape as Shape
  if (!s || !['lf', 'crlf', 'cr'].includes(s.eol) || !['utf8', 'utf16le', 'latin1'].includes(s.coding)) refuse('Nothing to save')
  const { abs } = locate(folder, input)
  const st = lstatSync(abs, { bigint: true })
  if (!st.isFile()) refuse('That is not a file')
  // A second name for the same bytes may lead out of the folder, which a path check cannot see.
  if (st.nlink > 1n) refuse('This file has other names: it is not saved from here')
  const shaped: Shape = { eol: s.eol, coding: s.coding, bom: !!s.bom, mixed: !!s.mixed }
  const fd = openSync(abs, 'r+')
  try {
    const open = fstatSync(fd, { bigint: true })
    if (open.ino !== st.ino || open.dev !== st.dev) return { ok: false, conflict: true }
    const was = readFileSync(fd)
    if (sha(was) !== base) return { ok: false, conflict: true }
    const old = readText(was)
    const bytes = writeText(text, shaped, old?.ends ? { text: old.text, ends: old.ends } : undefined)
    if (bytes.length > MAX_BYTES) refuse('This file would be too large to save here')
    try { write(fd, bytes) } catch (e) {
      // A full disk stops it half way: what was there is put back, and it fits, since it was there.
      put(fd, was)
      throw e
    }
    const now = statSync(abs)
    // Another program wrote in the same moment: the editor is shown what is there instead of a yes.
    if (now.size !== bytes.length || sha(readFileSync(abs)) !== sha(bytes)) return { ok: false, conflict: true }
    return { ok: true, size: now.size, mtime: now.mtimeMs, hash: sha(bytes) }
  } finally { closeSync(fd) }
}

// Where a list of files stands now: size and time, or null where it is gone. For the tile to see
// that an agent has written to a file that is open.
export function statAll(folder: string, paths: unknown): ({ size: number; mtime: number } | null)[] {
  if (!Array.isArray(paths)) return []
  return paths.slice(0, 50).map((p) => {
    try {
      const st = statSync(locate(folder, p).abs)
      return st.isFile() ? { size: st.size, mtime: st.mtimeMs } : null
    } catch { return null }
  })
}

// ---- Finding by name ----

type Listing = { at: number; all: string[]; lower: string[]; changed: Set<string>; busy?: Promise<void> }
const listings = new Map<string, Listing>()
// A listing this old is made again in the background, so a file an agent just wrote is found soon.
const STALE = 4000

export async function walk(root: string, max = 300000, links = true): Promise<string[]> {
  const out: string[] = []
  const stack = ['']
  const mine = ignores(await readFile(join(root, '.gitignore'), 'utf8').catch(() => ''))
  while (stack.length && out.length < max) {
    // Look a few folders ahead without queuing a whole project on the file system at once.
    const batch = await Promise.all(stack.splice(-8).map(async (dir) => ({
      dir, list: await readdir(join(root, dir), { withFileTypes: true }).catch(() => []),
    })))
    for (const { dir, list } of batch) for (const d of list) {
      const rel = dir ? `${dir}/${d.name}` : d.name
      if (d.isDirectory()) {
        if (!SKIP.has(d.name) && !mine(rel, true)) stack.push(rel)
      } else if ((d.isFile() || (links && d.isSymbolicLink())) && !mine(rel, false)) {
        out.push(rel)
        if (out.length === max) return out
      }
    }
  }
  return out
}

// The files git sees as changed or new, with their paths from the folder.
async function changedNow(root: string): Promise<string[]> {
  const st = await runGit(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { timeout: 20000 })
  if (st.code !== 0) return []
  // Git names a path from the top of the repository; the room's folder may be a part of it.
  const prefix = (await runGit(root, ['rev-parse', '--show-prefix'], { timeout: 10000 })).out.trim()
  const out: string[] = []
  const parts = st.out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]
    if (e.length < 4) continue
    if (e[0] === 'R' || e[0] === 'C') i++
    if (e[0] === 'D' || e[1] === 'D') continue
    const p = e.slice(3)
    if (p.startsWith(prefix)) out.push(p.slice(prefix.length))
  }
  return out.filter((p) => !hidden(p))
}

const lately = new Map<string, { at: number; list: string[] }>()
// Which files are changed now, for the marks in the tree and on the tabs.
export async function changedFiles(folder: string): Promise<string[]> {
  const root = rootOf(folder)
  const was = lately.get(root)
  if (was && Date.now() - was.at < 1500) return was.list
  const list = await changedNow(root)
  lately.set(root, { at: Date.now(), list })
  return list
}

async function build(folder: string): Promise<Listing> {
  const root = rootOf(folder)
  let all: string[] = []
  const changed = new Set<string>()
  const ls = await runGit(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { timeout: 20000 })
  if (ls.code === 0) {
    const gone = new Set((await runGit(root, ['ls-files', '-z', '--deleted'], { timeout: 20000 })).out.split('\0'))
    all = [...new Set(ls.out.split('\0'))].filter((p) => p && !gone.has(p))
    for (const p of await changedNow(root)) changed.add(p)
  } else all = await walk(root)
  all = all.filter((p) => !hidden(p))
  return { at: Date.now(), all, lower: all.map((p) => p.toLowerCase()), changed }
}

export async function findFiles(folder: string, words: unknown, max: unknown): Promise<Found[]> {
  const root = rootOf(folder)
  let l = listings.get(root)
  // Another call is making the first listing: this one waits for it too.
  if (l?.busy && !l.at) { await l.busy; l = listings.get(root) }
  if (!l) {
    const first: Listing = { at: 0, all: [], lower: [], changed: new Set() }
    first.busy = build(folder).then((b) => { listings.set(root, b) }, () => { listings.delete(root) })
    listings.set(root, first)
    await first.busy
    l = listings.get(root) ?? first
  } else if (Date.now() - l.at > STALE && !l.busy) {
    const old = l
    old.busy = build(folder).then((b) => { listings.set(root, b) }, () => { old.busy = undefined })
  }
  const n = typeof max === 'number' && max > 0 ? Math.min(500, Math.floor(max)) : 50
  const lists: Lists = { all: l.all, lower: l.lower, changed: l.changed, recent: recent.get(root) }
  return rank(lists, typeof words === 'string' ? words.slice(0, 200) : '', n)
}

// A file an agent made or removed is in the next listing at once.
export const forget = (folder: string) => { try { listings.delete(rootOf(folder)) } catch {} }

// ---- Other editors ----

type Editor = { id: string; name: string; path: string; line(file: string, line: number): string[] }
type Maker = { id: string; name: string; bins: string[]; places: () => string[]; mac?: string; line(file: string, line: number): string[] }

const goto = (f: string, l: number) => ['--goto', l > 0 ? `${f}:${l}` : f]
const pf = () => [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean) as string[]
const under = (...tail: string[]) => () => pf().map((d) => join(d, ...tail))
const jet = (id: string, name: string, folder: string, exe: string, mac: string): Maker => ({
  id, name, bins: [id], mac, places: () => pf().flatMap((d) => { try { return readdirSync(join(d, 'JetBrains')).filter((x) => x.startsWith(folder)).map((x) => join(d, 'JetBrains', x, 'bin', exe)) } catch { return [] } }),
  line: (f, l) => (l > 0 ? ['--line', String(l), f] : [f]),
})

const MAKERS: Maker[] = [
  { id: 'code', name: 'VS Code', bins: ['code'], places: under('Microsoft VS Code', 'Code.exe'), mac: 'Visual Studio Code', line: goto },
  { id: 'cursor', name: 'Cursor', bins: ['cursor'], places: under('cursor', 'Cursor.exe'), mac: 'Cursor', line: goto },
  { id: 'windsurf', name: 'Windsurf', bins: ['windsurf'], places: under('Windsurf', 'Windsurf.exe'), mac: 'Windsurf', line: goto },
  { id: 'zed', name: 'Zed', bins: ['zed'], places: under('Zed', 'Zed.exe'), mac: 'Zed', line: (f, l) => [l > 0 ? `${f}:${l}` : f] },
  { id: 'subl', name: 'Sublime Text', bins: ['subl'], places: under('Sublime Text', 'sublime_text.exe'), mac: 'Sublime Text', line: (f, l) => [l > 0 ? `${f}:${l}` : f] },
  { id: 'notepadpp', name: 'Notepad++', bins: [], places: under('Notepad++', 'notepad++.exe'), line: (f, l) => (l > 0 ? [`-n${l}`, f] : [f]) },
  jet('idea', 'IntelliJ IDEA', 'IntelliJ', 'idea64.exe', 'IntelliJ IDEA'),
  jet('webstorm', 'WebStorm', 'WebStorm', 'webstorm64.exe', 'WebStorm'),
  jet('pycharm', 'PyCharm', 'PyCharm', 'pycharm64.exe', 'PyCharm'),
  jet('rider', 'Rider', 'JetBrains Rider', 'rider64.exe', 'Rider'),
  jet('clion', 'CLion', 'CLion', 'clion64.exe', 'CLion'),
  jet('goland', 'GoLand', 'GoLand', 'goland64.exe', 'GoLand'),
  jet('phpstorm', 'PhpStorm', 'PhpStorm', 'phpstorm64.exe', 'PhpStorm'),
]

// On the PATH an editor is often a batch file (code.cmd), which only a shell can start. The program it
// belongs to is found at its usual place instead, and an editor that has none is left out.
export function realProgram(path: string, places: () => string[]): string {
  if (!/\.(cmd|bat)$/i.test(path)) return path
  const exe = places().find((p) => existsSync(p)) ?? ''
  return exe
}

let found: { at: number; list: Editor[] } | null = null

// The editors on this computer: at their usual places and on the PATH. Not started to find out.
export async function editors(): Promise<Editor[]> {
  if (found && Date.now() - found.at < 60000) return found.list
  const list: Editor[] = []
  for (const m of MAKERS) {
    let path = ''
    if (process.platform === 'darwin') {
      const app = m.mac && [join('/Applications', `${m.mac}.app`), join(homedir(), 'Applications', `${m.mac}.app`)].find((a) => existsSync(a))
      if (app) path = app
    } else path = m.places().find((p) => existsSync(p)) ?? ''
    for (const b of m.bins) if (!path) path = await which(b)
    path = realProgram(path, m.places)
    if (path) list.push({ id: m.id, name: m.name, path, line: m.line })
  }
  found = { at: Date.now(), list }
  return list
}

export const editorList = async () => (await editors()).map((e) => ({ id: e.id, name: e.name }))

// Opens a file of the room in an editor the person has, at its line. The path is the checked, real
// one and goes to the editor as one argument, never through a shell.
export async function openIn(folder: string, input: unknown, line: unknown, id: unknown): Promise<string> {
  const { abs } = locate(folder, input)
  if (!statSync(abs).isFile()) refuse('That is not a file')
  const e = (await editors()).find((x) => x.id === id)
  if (!e) return refuse('That editor was not found on this computer')
  const at = typeof line === 'number' && line > 0 ? Math.floor(line) : 0
  const args = e.line(abs, at)
  const child = process.platform === 'darwin' ? launch('/usr/bin/open', ['-a', e.path, '--args', ...args], { stdio: 'ignore', detached: true }) : launch(e.path, args, { stdio: 'ignore', detached: true })
  child.on('error', () => {})
  child.unref()
  return ''
}

// What the window gets for a call that may be refused: the reason in plain words.
export function wireFiles(h: (channel: string, fn: (...args: any[]) => unknown) => void, folderOf: (room: string) => string) {
  const at = (room: unknown) => folderOf(String(room ?? ''))
  const safe = <T>(fn: () => T): T | { error: string } => {
    try { return fn() } catch (e) {
      if (e instanceof Refused) return { error: e.message }
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return { error: 'That file is gone' }
      if (code === 'EACCES' || code === 'EPERM') return { error: 'That file cannot be opened: it is not allowed' }
      if (code === 'EBUSY') return { error: 'That file is in use by another program' }
      if (code === 'ENOSPC') return { error: 'The disk is full' }
      return { error: e instanceof Error ? e.message : String(e) }
    }
  }
  h('files:tree', (room: unknown, dir: unknown) => safe(() => listDir(at(room), dir)))
  h('files:read', (room: unknown, path: unknown) => safe(() => readFileAt(at(room), path)))
  h('files:write', (room: unknown, path: unknown, text: unknown, shape: unknown, base: unknown) => safe(() => writeFileAt(at(room), path, text, shape, base)))
  h('files:stat', (room: unknown, paths: unknown) => safe(() => statAll(at(room), paths)))
  h('files:find', async (room: unknown, words: unknown, max?: unknown) => {
    try { return await findFiles(at(room), words, max) } catch { return [] }
  })
  h('files:changed', async (room: unknown) => { try { return await changedFiles(at(room)) } catch { return [] } })
  h('files:editors', () => editorList())
  h('files:openin', async (room: unknown, path: unknown, line: unknown, id: unknown) => {
    try { return await openIn(at(room), path, line, id) } catch (e) { return e instanceof Error ? e.message : String(e) }
  })
  h('files:rel', (room: unknown, path: unknown) => safe(() => locate(at(room), path).rel))
  h('files:where', (room: unknown, path: unknown) => safe(() => locate(at(room), path).abs))
}
