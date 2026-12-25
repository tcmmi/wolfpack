import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CHANGED, localAddress, offersFor, plain, type Folder, type Offer, type Offered, type RunInfo, type TermInfo } from '../shared/runs'
import type { Terminals } from './terminal'

// The project's own buttons: what a folder offers is read from its files by name, and nothing runs
// before a click. A run is a tab of the drawer whose process is ended with its whole tree.

export type { RunInfo }

export function readFolder(dir: string): Folder {
  const at = (name: string) => join(dir, ...name.split('/'))
  return {
    // The folder is part of it: a yes in one folder is none for the same script in another.
    sign: (text) => createHash('sha256').update(`${dir}\0${text}`).digest('hex'),
    has: (name) => existsSync(at(name)),
    read: (name) => {
      try {
        const file = at(name)
        // A manifest is small; a gigabyte named package.json is not one.
        const s = statSync(file)
        return s.isFile() && s.size < 1 << 20 ? readFileSync(file, 'utf8') : undefined
      } catch { return undefined }
    },
  }
}

export class Runs {
  private runs = new Map<string, RunInfo>()
  private tail = new Map<string, string>()
  private starting = new Map<string, Promise<{ run: RunInfo; term: TermInfo }>>()
  constructor(private terms: Terminals, private emit: (channel: string, value: unknown) => void) {
    terms.tap({
      out: (id, text) => this.output(id, text),
      end: (id, code, stopped) => {
        const run = this.runs.get(id)
        if (!run) return
        this.change(run, { state: stopped ? 'stopped' : code === 0 ? 'ended' : 'failed', code })
      },
    })
  }

  offers(dir: string): Offered { return offersFor(readFolder(dir)) }
  list(room: string) { return [...this.runs.values()].filter((r) => r.room === room) }

  private change(run: RunInfo, patch: Partial<RunInfo>) {
    Object.assign(run, patch)
    this.emit('runs:state', { ...run })
  }

  private output(id: string, text: string) {
    const run = this.runs.get(id)
    if (!run || run.address || run.state !== 'running') return
    const seen = ((this.tail.get(id) ?? '') + plain(text)).slice(-4000)
    this.tail.set(id, seen)
    const address = localAddress(seen)
    if (address) this.change(run, { address })
  }

  // The window names the offer and the proof of what it showed. If the folder says something else by
  // now (a script or a hook edited since the person looked), nothing starts and they look again.
  start(room: string, dir: string, offerId: string, shown: string, size: { cols?: number; rows?: number } = {}): Promise<{ run: RunInfo; term: TermInfo }> {
    // A second click while the first is still starting is the same start.
    const key = `${room}\0${offerId}\0${shown}`
    const same = this.starting.get(key)
    if (same) return same
    const now = this.begin(room, dir, offerId, shown, size).finally(() => this.starting.delete(key))
    this.starting.set(key, now)
    return now
  }

  private async begin(room: string, dir: string, offerId: string, shown: string, size: { cols?: number; rows?: number }): Promise<{ run: RunInfo; term: TermInfo }> {
    const offer: Offer | undefined = this.offers(dir).offers.find((o) => o.id === offerId)
    if (!offer) throw new Error('This folder no longer offers that')
    if (offer.proof !== shown) throw new Error(CHANGED)
    const before = [...this.runs.values()].find((r) => r.room === room && r.offer === offer.id)
    if (before?.state === 'running') return { run: before, term: this.terms.list(room).find((t) => t.id === before.id)! }
    // Again, in the tab it had: one tab per button, not one more each time.
    if (before && this.terms.has(before.id)) {
      this.tail.delete(before.id)
      // In this folder and with this command, whatever the tab ran before.
      const term = await this.terms.restart(before.id, size.cols, size.rows, { cwd: dir, command: offer.command })
      this.change(before, { command: offer.command, proof: offer.proof, state: 'running', code: undefined, address: undefined, at: Date.now() })
      return { run: before, term }
    }
    const term = await this.terms.open(room, dir, { command: offer.command, name: offer.label, env: { BROWSER: 'none' }, ...size })
    const run: RunInfo = { id: term.id, room, offer: offer.id, label: offer.label, command: offer.command, proof: offer.proof, state: 'running', at: Date.now() }
    this.runs.set(run.id, run)
    this.emit('runs:state', { ...run })
    return { run, term }
  }

  stop(id: string) {
    const run = this.runs.get(id)
    if (run?.state === 'running') this.terms.stop(id)
  }

  // The tab was closed or its room deleted.
  forget(id: string) { this.runs.delete(id); this.tail.delete(id) }
  forgetRoom(room: string) { for (const r of this.list(room)) this.forget(r.id) }
}

type Handle = (channel: string, fn: (...args: any[]) => unknown) => void
type HandleFrom = (channel: string, fn: (from: Electron.BrowserWindow, ...args: any[]) => unknown) => void

// The one place the window reaches the terminal. Every call names a room or a shell by id: the
// folder always comes from the room, and what runs from the list this module found or from the
// folder's own files, never from a path or a line the window sends.
export function wireTerminal(hw: HandleFrom, h: Handle, terms: Terminals, runs: Runs, folderOf: (room: string) => string) {
  const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '')
  const size = (o: any) => ({ cols: Number(o?.cols) || undefined, rows: Number(o?.rows) || undefined })
  const mine = (id: unknown) => { const t = terms.get(text(id, 20)); if (!t) throw new Error('That shell is gone'); return t }
  h('term:shells', () => terms.shells().map((s) => ({ id: s.id, name: s.name })))
  h('term:list', (room: string) => { folderOf(text(room)); return terms.list(text(room)) })
  h('term:open', (room: string, o?: { shell?: string; cols?: number; rows?: number }) => terms.open(text(room), folderOf(text(room)), { shell: text(o?.shell, 40) || undefined, ...size(o) }))
  hw('term:attach', (from, id: string, take?: boolean) => {
    const t = mine(id)
    const r = terms.attach(t.id, from.webContents.id, take === true)
    from.webContents.once('destroyed', () => terms.detach(from.webContents.id))
    return r
  })
  hw('term:input', (from, id: string, data: string) => { terms.write(text(id, 20), typeof data === 'string' ? data : '', from.webContents.id) })
  hw('term:resize', (from, id: string, cols: number, rows: number) => { terms.resize(text(id, 20), Number(cols), Number(rows), from.webContents.id) })
  hw('term:ack', (from, id: string, n: number) => { terms.ack(text(id, 20), Number(n), from.webContents.id) })
  h('term:restart', async (id: string, o?: unknown) => {
    const t = mine(id)
    const run = runs.list(t.room).find((r) => r.id === t.id)
    // A run goes through its own start, so that its state is told too.
    return run ? (await runs.start(t.room, folderOf(t.room), run.offer, run.proof, size(o))).term : terms.restart(t.id, size(o).cols, size(o).rows)
  })
  h('term:stop', (id: string) => { terms.stop(mine(id).id) })
  h('term:close', (id: string) => { const t = terms.get(text(id, 20)); if (!t) return; runs.forget(t.id); terms.close(t.id) })
  h('runs:offers', (room: string) => runs.offers(folderOf(text(room))))
  h('runs:list', (room: string) => { folderOf(text(room)); return runs.list(text(room)) })
  h('runs:start', (room: string, offer: string, shown: string, o?: unknown) => runs.start(text(room), folderOf(text(room)), text(offer, 120), text(shown, 400), size(o)))
}
