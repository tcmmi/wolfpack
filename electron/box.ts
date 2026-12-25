import { existsSync, readFileSync, statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { rank, type Found } from '../shared/finder'
import { walk } from './files'
import { gitStatus, runGit } from './git'
import type { Engine } from './room/engine'
import type { Access } from '../shared/types'

// What the message box asks of the main process: files to mention with @, and the text of a long
// paste that was kept as a file.

type Handle = (channel: string, fn: (...args: any[]) => unknown) => void
type Deps = { folder: (room: string) => string | undefined; engine: () => Pick<Engine, 'asides' | 'redo' | 'unredo' | 'toBox'> }

const MOST_FILES = 30000
const KEEP_FOR = 8000

type Listed = { at: number; files: string[]; changed: Set<string> }
const listings = new Map<string, Promise<Listed>>()
const taken = new Map<string, number>()

async function list(root: string): Promise<Listed> {
  const repo = await runGit(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { timeout: 15000 }).catch(() => null)
  const files = repo?.code === 0 ? repo.out.split('\0').filter(Boolean).slice(0, MOST_FILES) : await walk(root, MOST_FILES, false)
  const status = repo?.code === 0 ? await gitStatus(root).catch(() => null) : null
  return { at: Date.now(), files, changed: new Set((status?.files ?? []).map((f) => f.path.replace(/\\/g, '/'))) }
}

// Files and the folders they stand in, matched by words. Changed and lately touched ones come first.
export async function find(root: string, words: string, max = 8): Promise<Found[]> {
  const now = Date.now()
  let p = listings.get(root)
  if (!p || now - (taken.get(root) ?? 0) > KEEP_FOR) {
    p = list(root)
    listings.set(root, p)
    taken.set(root, now)
    // A failed look is looked for again next time, not remembered.
    p.catch(() => { listings.delete(root) })
  }
  const { files, changed } = await p
  const dirs = new Set<string>()
  for (const f of files) { let d = dirname(f); while (d && d !== '.' && !dirs.has(d)) { dirs.add(d); d = dirname(d) } }
  const all = [...files.map((path) => ({ path, changed: changed.has(path) })), ...[...dirs].map((d) => ({ path: `${d}/`, folder: true, changed: [...changed].some((c) => c.startsWith(`${d}/`)) }))]
  // Only what already fits is looked at for its time, so a big folder is not read file by file.
  // A file outside the best 60 in its batch cannot be in the best 60 overall.
  const best: Found[] = []
  for (let i = 0; i < all.length; i += 3000) {
    if (i) await new Promise<void>((done) => setImmediate(done))
    best.push(...rank(all.slice(i, i + 3000), words, 60, now))
  }
  const first = best.length > 60 ? rank(best, words, 60, now) : best
  const timed = await Promise.all(first.map(async (f) => ({ ...f, at: (await stat(join(root, f.path)).catch(() => null))?.mtimeMs })))
  return rank(timed, words, max, now)
}

export function wireBox(h: Handle, d: Deps) {
  // folder: the room's own, or on Home the one chosen for the room to come.
  h('box:find', async (room: string | null, folder: string, words: string, max?: number) => {
    const root = (typeof room === 'string' && d.folder(room)) || (typeof folder === 'string' ? folder : '')
    if (!root || !existsSync(root) || !statSync(root).isDirectory()) return []
    return find(resolve(root), String(words ?? '').slice(0, 200), Math.min(20, Math.max(1, Number(max) || 8)))
  })
  // Side questions: asked beside the room, answered apart from its history.
  h('aside:ask', (room: string, question: string) => d.engine().asides.ask(String(room), String(question)))
  h('aside:more', (room: string, id: string, question: string) => d.engine().asides.more(String(room), String(id), String(question)))
  h('aside:close', (room: string, id: string) => d.engine().asides.close(String(room), String(id)))
  h('aside:list', (room: string) => d.engine().asides.list(String(room)))
  h('room:redo', (room: string, event: string, text: string, access: Access, o?: { files?: string[]; arena?: boolean; restore?: boolean }) =>
    d.engine().redo(String(room), String(event), String(text), access, { files: Array.isArray(o?.files) ? o!.files.filter((f) => typeof f === 'string') : undefined, arena: o?.arena === true, restore: o?.restore === true }))
  h('room:unredo', (room: string, undo: string) => d.engine().unredo(String(room), String(undo)))
  h('room:tobox', (room: string, text: string, files?: string[]) => d.engine().toBox(String(room), String(text), Array.isArray(files) ? files.filter((f) => typeof f === 'string') : undefined))
  // Only what the message box itself saved as a paste is read, never any other file.
  h('paste:read', (path: string) => {
    const file = resolve(String(path))
    if (!/pasted-\d+l-[\w-]*\.txt$/i.test(basename(file)) || !/[\\/]attachments$/.test(dirname(file)) || !existsSync(file)) return null
    const size = statSync(file).size
    const cut = size > 8e6
    const text = readFileSync(file, 'utf8')
    return { text: cut ? text.slice(0, 8e6) : text, cut }
  })
}
