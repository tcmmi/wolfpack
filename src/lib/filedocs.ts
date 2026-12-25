import { useSyncExternalStore } from 'react'
import { newLines, type Shape } from '../../shared/files'
import { desk } from './desk'

// The files open beside the chat, one store for each room: what is in each tab, what is on disk, what
// was typed and not yet saved, and what changed underneath. The text in an editor belongs to the
// editor while it is typed: this store follows it (type) and is only ever allowed to put text into
// it (rev) where nothing was typed that is not on disk.

export type Fresh = { lines: number[]; at: number }
export type Theirs = { text: string; shape: Shape; hash: string; mtime: number; size: number }
export type Doc = {
  path: string
  load: 'loading' | 'text' | 'binary' | 'large' | 'media' | 'error'
  error?: string
  size: number
  mtime: number
  // What the editor holds, what is on disk as far as is known, and the bytes' hash it started from.
  text: string
  disk: string
  hash: string
  shape: Shape
  edit: boolean
  saving: boolean
  saveError?: string
  gone?: boolean
  conflict?: Theirs
  // Asked to close: it goes once what was typed is on disk. Where that cannot be, it stays, held.
  closing?: boolean
  held?: boolean
  fresh?: Fresh
  // Counts the times the text was replaced from outside: the editor follows it.
  rev: number
  // A line (and the last of them) asked for from outside, and how often it was.
  at?: { from: number; to: number; n: number }
  scroll: number
}
export type View = { tabs: string[]; active: string | null; docs: Map<string, Doc>; changed: Set<string>; tree: boolean; open: Set<string>; v: number }

const PLAIN: Shape = { eol: 'lf', coding: 'utf8', bom: false, mixed: false }
// How long what an agent wrote stays lit, and how long typing may rest before it is saved.
export const LIT = 2600
const QUIET = 500
const EVERY = 1000

type Answer = { error: string } | { kind: 'text'; path: string; text: string; shape: Shape; size: number; mtime: number; hash: string } | { kind: 'binary' | 'large' | 'media'; path: string; size: number; mtime: number }

class Store {
  view: View = { tabs: [], active: null, docs: new Map(), changed: new Set(), tree: true, open: new Set(['']), v: 0 }
  private subs = new Set<() => void>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private poller: ReturnType<typeof setInterval> | null = null
  private users = 0
  private seen = 0
  private misses = new Map<string, number>()
  // Counts the times what is known to be on disk was changed from here, so that a read of the file
  // that began before that is never taken for the state of it afterwards.
  private epochs = new Map<string, number>()
  private bump(path: string) { this.epochs.set(path, (this.epochs.get(path) ?? 0) + 1) }

  constructor(readonly room: string) {}

  subscribe = (fn: () => void) => {
    this.subs.add(fn)
    if (!this.users++) this.start()
    return () => {
      this.subs.delete(fn)
      if (!--this.users) this.stop()
    }
  }
  get = () => this.view
  private tell() { this.view = { ...this.view, v: ++this.seen }; for (const fn of this.subs) fn() }
  private doc(path: string) { return this.view.docs.get(path) }
  private patch(path: string, change: Partial<Doc>) {
    const d = this.doc(path)
    if (!d) return
    this.view.docs.set(path, { ...d, ...change })
    this.tell()
  }

  private start() {
    this.poll()
    this.poller = setInterval(() => this.poll(), EVERY)
    addEventListener('focus', this.onFocus)
  }
  private stop() {
    if (this.poller) clearInterval(this.poller)
    this.poller = null
    removeEventListener('focus', this.onFocus)
    for (const p of [...this.timers.keys()]) this.flush(p)
  }
  private onFocus = () => this.poll()

  // ---- Opening ----

  async open(path: string, line?: number, end?: number) {
    const at = line ? { from: line, to: Math.max(line, end ?? line), n: (this.doc(path)?.at?.n ?? 0) + 1 } : undefined
    if (!this.doc(path)) {
      this.view.docs.set(path, { path, load: 'loading', size: 0, mtime: 0, text: '', disk: '', hash: '', shape: PLAIN, edit: false, saving: false, rev: 0, scroll: 0, at })
      this.view.tabs = [...this.view.tabs, path]
      this.view.active = path
      this.tell()
      await this.load(path)
    } else {
      this.view.active = path
      if (at) this.view.docs.set(path, { ...this.doc(path)!, at })
      this.tell()
    }
  }

  private async load(path: string) {
    const a = (await desk.call('files:read', this.room, path).catch((e: Error) => ({ error: String(e.message ?? e) }))) as Answer
    if (!this.doc(path)) return
    if ('error' in a) return this.patch(path, { load: 'error', error: a.error.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    if (a.kind === 'text') this.patch(path, { load: 'text', text: a.text, disk: a.text, hash: a.hash, shape: a.shape, size: a.size, mtime: a.mtime, error: undefined })
    else this.patch(path, { load: a.kind, size: a.size, mtime: a.mtime, error: undefined })
  }

  activate(path: string) { if (this.doc(path)) { this.view.active = path; this.tell() } }
  // A tab goes only when nothing in it is unsaved; until then it stays and says what is in the way.
  close(path: string) {
    const d = this.doc(path)
    if (!d) return
    if (d.load !== 'text' || (d.text === d.disk && !d.saving)) return this.drop(path)
    this.patch(path, { closing: true, held: false })
    void this.flush(path)
  }
  private settle(path: string) {
    const d = this.doc(path)
    if (!d?.closing || d.saving) return
    if (d.text === d.disk) return this.drop(path)
    if (!d.conflict && !d.saveError) return void this.flush(path)
    this.view.active = path
    this.patch(path, { closing: false, held: true })
  }
  private drop(path: string) {
    clearTimeout(this.timers.get(path))
    this.timers.delete(path)
    const i = this.view.tabs.indexOf(path)
    this.view.tabs = this.view.tabs.filter((p) => p !== path)
    this.view.docs.delete(path)
    if (this.view.active === path) this.view.active = this.view.tabs[Math.min(i, this.view.tabs.length - 1)] ?? null
    this.tell()
  }
  tree(on: boolean) { this.view.tree = on; this.tell() }
  fold(dir: string, open: boolean) {
    const s = new Set(this.view.open)
    if (open) s.add(dir); else s.delete(dir)
    this.view.open = s
    this.tell()
  }
  scrolled(path: string, top: number) { const d = this.doc(path); if (d) d.scroll = top }

  // ---- Typing and saving ----

  // The editor holds this text now.
  type(path: string, text: string) {
    const d = this.doc(path)
    if (!d || d.text === text) return
    this.view.docs.set(path, { ...d, text, saveError: undefined })
    // Not a render of the tile for every key: only the marks that say "edited" and "saved" change.
    if (d.text === d.disk || text === d.disk) this.tell()
    clearTimeout(this.timers.get(path))
    this.timers.set(path, setTimeout(() => this.flush(path), QUIET))
  }
  mode(path: string, edit: boolean) {
    if (!edit) this.flush(path)
    this.patch(path, { edit })
  }

  // Saves now what was typed, one write at a time and never over what changed on disk.
  async flush(path: string): Promise<void> {
    clearTimeout(this.timers.get(path))
    this.timers.delete(path)
    const d = this.doc(path)
    if (!d || d.load !== 'text' || d.text === d.disk || d.conflict) return this.settle(path)
    if (d.saving) { this.timers.set(path, setTimeout(() => this.flush(path), 100)); return }
    const text = d.text
    this.bump(path)
    this.patch(path, { saving: true, saveError: undefined })
    type Res = { error: string } | { ok: true; size: number; mtime: number; hash: string } | { ok: false; conflict: true }
    const r = (await desk.call('files:write', this.room, path, text, d.shape, d.hash).catch((e: Error) => ({ error: String(e.message ?? e) }))) as Res
    const now = this.doc(path)
    this.bump(path)
    if (!now) return
    if ('error' in r) {
      this.patch(path, { saving: false, saveError: r.error.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
      return this.settle(path)
    }
    if (!r.ok) {
      this.patch(path, { saving: false })
      await this.compare(path)
      const n = this.doc(path)
      if (n && n.text !== n.disk && !n.conflict && !n.saveError) this.patch(path, { saveError: 'The file on disk has changed and could not be read' })
      return this.settle(path)
    }
    this.patch(path, { saving: false, disk: text, hash: r.hash, mtime: r.mtime, size: r.size, held: false })
    // More was typed while this was written: that is saved next.
    if (this.doc(path)!.text === text) this.settle(path)
    else this.timers.set(path, setTimeout(() => this.flush(path), this.doc(path)!.closing ? 0 : QUIET))
  }
  // The way out where saving is not: what was typed goes, and with it a tab that was asked to close.
  discard(path: string) {
    const d = this.doc(path)
    if (!d) return
    if (d.gone || d.held) return this.drop(path)
    if (d.conflict) return this.loadTheirs(path)
    this.patch(path, { text: d.disk, saveError: undefined, rev: d.rev + 1 })
  }

  keepMine(path: string) {
    const d = this.doc(path)
    if (!d?.conflict) return
    this.bump(path)
    this.patch(path, { hash: d.conflict.hash, disk: d.conflict.text, mtime: d.conflict.mtime, size: d.conflict.size, conflict: undefined, saveError: undefined, gone: false, closing: d.held, held: false })
    this.flush(path)
  }
  loadTheirs(path: string) {
    const d = this.doc(path)
    if (!d?.conflict) return
    this.bump(path)
    const c = d.conflict
    this.patch(path, { text: c.text, disk: c.text, hash: c.hash, shape: c.shape, mtime: c.mtime, size: c.size, conflict: undefined, saveError: undefined, rev: d.rev + 1 })
  }

  // ---- What changes underneath ----

  private async poll() {
    const paths = this.view.tabs
    try {
      const ch = (await desk.call('files:changed', this.room)) as string[]
      if (ch.length !== this.view.changed.size || ch.some((p) => !this.view.changed.has(p))) { this.view.changed = new Set(ch); this.tell() }
    } catch {}
    if (!paths.length) return
    const st = (await desk.call('files:stat', this.room, paths).catch(() => null)) as ({ size: number; mtime: number } | null)[] | { error: string } | null
    if (!Array.isArray(st)) return
    for (let i = 0; i < paths.length; i++) {
      const d = this.doc(paths[i])
      if (!d || d.saving || d.load === 'loading') continue
      const s = st[i]
      // A file being written is missing for a moment on some systems: gone is two misses in a row.
      if (!s) {
        const n = (this.misses.get(d.path) ?? 0) + 1
        this.misses.set(d.path, n)
        if (n >= 2 && !d.gone && d.load !== 'error') this.patch(d.path, { gone: true })
        continue
      }
      this.misses.delete(d.path)
      if (d.gone) this.patch(d.path, { gone: false })
      if (s.mtime !== d.mtime || s.size !== d.size) await this.compare(d.path)
    }
  }

  // The file on disk is not what this started from: read it and either follow it or ask.
  private async compare(path: string) {
    const was = this.epochs.get(path) ?? 0
    const a = (await desk.call('files:read', this.room, path).catch(() => null)) as Answer | null
    const d = this.doc(path)
    if (!d || !a || 'error' in a || d.saving || (this.epochs.get(path) ?? 0) !== was) return
    if (a.kind !== 'text') return this.patch(path, d.text === d.disk ? { load: a.kind, size: a.size, mtime: a.mtime } : { size: a.size, mtime: a.mtime, saveError: a.kind === 'large' ? 'The file on disk is now too large to edit here' : 'The file on disk is no longer text' })
    if (a.text === d.disk && a.hash === d.hash) return this.patch(path, { mtime: a.mtime, size: a.size })
    const theirs: Theirs = { text: a.text, shape: a.shape, hash: a.hash, mtime: a.mtime, size: a.size }
    if (a.text === d.text) return this.patch(path, { disk: a.text, hash: a.hash, shape: a.shape, mtime: a.mtime, size: a.size, conflict: undefined })
    // Typed and not saved yet: nothing is overwritten, whichever side it would be.
    if (d.text !== d.disk) return this.patch(path, { conflict: theirs, saveError: undefined })
    const lines = newLines(d.text, a.text)
    this.patch(path, { text: a.text, disk: a.text, hash: a.hash, shape: a.shape, mtime: a.mtime, size: a.size, rev: d.rev + 1, conflict: undefined, fresh: lines.length ? { lines, at: Date.now() } : d.fresh })
    if (lines.length) setTimeout(() => { const n = this.doc(path); if (n?.fresh && Date.now() - n.fresh.at >= LIT - 50) this.patch(path, { fresh: undefined }) }, LIT)
  }

  async reload(path: string) { await this.compare(path) }
}

const stores = new Map<string, Store>()
export const storeOf = (room: string) => { let s = stores.get(room); if (!s) stores.set(room, (s = new Store(room))); return s }
export const useFiles = (room: string) => {
  const s = storeOf(room)
  return [useSyncExternalStore(s.subscribe, s.get), s] as const
}
