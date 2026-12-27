import { appendFileSync, chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import * as former from '../shared/former'
import { firstOf, isSetup, openNeeds } from '../shared/needs'
import { basename, dirname, join, resolve } from 'node:path'
import { score } from '../shared/route'
import { failed, wasSetAside, wrote } from './trouble'
import type { Category, Event, Flow, Ledger, PlanLimits, Ratings, RoomMeta, Settings, Skill, Spent, SubChat, Usage } from '../shared/types'

export type Cipher = { seal(text: string): string; open(sealed: string): string }

const DAYS = 14
// The ledger file keeps a little over a year; only the last DAYS are read into memory.
const LEDGER_DAYS = 400
// Keep the most recent logs together. A room on screen, at work or waiting for disk can stay longer.
const LOGS = 30
const RETRY = 5000

const DEFAULTS: Settings = { models: {}, budgets: {}, disabled: [], notify: true, defaultCrew: [] }
const zero = (): Usage => ({ input: 0, output: 0, cached: 0, cost: 0 })

// On Windows a virus scanner or the indexer can hold a file for a moment.
function patiently<T>(fn: () => T): T {
  for (let i = 1; ; i++) {
    try {
      return fn()
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * i)
    }
  }
}

// A file's text, or nothing where there is no file yet. Any other trouble stops the caller, which
// would otherwise write back over the file only what it managed to read.
function unlessMissing(file: string): string {
  try { return patiently(() => readFileSync(file, 'utf8')) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw e
  }
}

// Damaged files still in their place because they could not be moved, and whether a copy of each
// was kept. None of them becomes a backup, and one without a copy is never written over.
const left = new Map<string, boolean>()

// What a file holds: undefined when there is none, null when it is damaged. A file that parses but
// holds the wrong kind of thing, null or a list where an object belongs, is damaged too.
function load<T>(file: string, kind: T): T | null | undefined {
  let text: string
  try { text = patiently(() => readFileSync(file, 'utf8')) } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null }
  try {
    // An editor may have put a byte order mark in front.
    const v = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (v !== null && typeof v === 'object' && Array.isArray(v) === Array.isArray(kind)) return v as T
  } catch {}
  return null
}

// Gives where the damaged file went. One that cannot be moved is copied, and one that cannot even
// be copied stays where it is.
function moveAside(file: string) {
  const moved = `${file}.unreadable-${Date.now()}`
  try {
    patiently(() => renameSync(file, moved))
    return moved
  } catch {}
  try {
    copyFileSync(file, moved)
    // The copy of the keys must not be more open than they were. Windows has no such modes.
    try { chmodSync(moved, statSync(file).mode & 0o777) } catch {}
    left.set(file, true)
    return moved
  } catch {
    left.set(file, false)
    return file
  }
}

// A damaged file is set aside and the person told before the fallback stands in for it, so neither
// the start nor a later save can write over what it held. A damaged file never keeps the app from
// opening. what: the words the window uses for it.
export function readJson<T>(file: string, fallback: T, what = basename(file)): T {
  const v = load(file, fallback)
  if (v === null && !left.has(file)) wasSetAside({ what, moved: moveAside(file), restored: 'nothing' })
  return v ?? fallback
}

export function writeJson(file: string, value: unknown, mode?: number) {
  writeText(file, JSON.stringify(value, null, 1), mode)
}

// The text is on the disk before it takes the file's place, so a power cut leaves the old file or
// the new one, never one of zeros. mode keeps a file to this account alone, for the keys. keep:
// where the file it replaces goes, so the backup is always a whole earlier version.
function writeText(file: string, text: string, mode?: number, keep?: string) {
  if (left.get(file) === false && existsSync(file)) throw new Error(`${basename(file)} is damaged and could not be set aside, so Wolfpack does not write over it`)
  const tmp = `${file}.${process.pid}.tmp`
  const fd = openSync(tmp, 'w', mode)
  try {
    writeFileSync(fd, text)
    fsyncSync(fd)
  } finally { closeSync(fd) }
  // A backup that cannot be replaced just now stays the older one.
  if (keep && !left.has(file) && existsSync(file)) try { patiently(() => renameSync(file, keep)) } catch {}
  try {
    patiently(() => renameSync(tmp, file))
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
  left.delete(file)
}

// The room list is the one file whose loss loses everything. Each write keeps the list before it as
// the backup, a damaged list is set aside, and when neither can be read the list is made again from
// the rooms' own logs. home: the folder for a room whose log names none.
export function readRooms(dir: string, home = ''): RoomMeta[] {
  const file = join(dir, 'rooms.json')
  const bak = `${file}.bak`
  const list = load<RoomMeta[]>(file, [])
  if (list) return list
  const backup = load<RoomMeta[]>(bak, [])
  if (list === undefined && backup?.length) return backup
  const kept = backup === null ? moveAside(bak) : undefined
  const moved = list === null ? moveAside(file) : kept
  const rooms = backup?.length ? backup : fromLogs(join(dir, 'rooms'), home)
  let backupAt: number | undefined
  try { if (backup?.length) backupAt = statSync(bak).mtimeMs } catch {}
  if (moved) wasSetAside({ what: 'room list', moved, restored: backup?.length ? 'backup' : rooms.length ? 'logs' : 'nothing', backupAt })
  return rooms
}

// Each room as its log tells it: named after its first message as a new room is, or the project it set
// up, the crew as last set or else who led and spoke, and the folder its commands ran in, /setup looked
// through or its attachments went to.
// The sessions start over, so every agent hears the whole room.
function fromLogs(dir: string, home: string): RoomMeta[] {
  let names: string[] = []
  try { names = readdirSync(dir).filter((f) => /^[\w-]{1,64}\.jsonl$/.test(f)) } catch {}
  return names.map((name) => {
    const events: Event[] = []
    let made = Date.now()
    try {
      made = statSync(join(dir, name)).mtimeMs
      for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
        try {
          const e = JSON.parse(line)
          if (e && typeof e.at === 'number') events.push(e)
        } catch {}
      }
    } catch {}
    type Of<K> = Extract<Event, { kind: K }>
    const said = firstOf(events)
    const fit = events.findLast((e) => e.kind === 'note' && !!e.setup?.at) as Of<'note'> | undefined
    const project = fit && resolve(String(fit.setup!.at))
    const set = events.findLast((e) => e.kind === 'crew') as Of<'crew'> | undefined
    const ran = events.findLast((e) => e.kind === 'run') as Of<'run'> | undefined
    const spoke = events.flatMap((e) => e.kind === 'say' ? [e.who] : e.kind === 'you' ? [...(e.lead ? [e.lead] : []), ...(e.to ?? [])] : [])
    const sent = events.flatMap((e) => (e.kind === 'you' && e.files) || []).map((f) => f.split(former.ATTACHED)).findLast((p) => p.length === 2)
    // The same name a new room takes from its first message (title in room/engine.ts).
    const line = (said?.text ?? (project ? `Set up ${basename(project)}` : '')).split('\n')[0].replace(/^[!@]\S*\s*/, '').replace(/[.?!:;,]+$/, '').trim()
    return {
      id: name.slice(0, -6),
      name: line.length <= 48 ? line || 'New room' : line.slice(0, 48).replace(/\s+\S*$/, '') + '…',
      created: events[0]?.at ?? made,
      updated: events.at(-1)?.at ?? made,
      crew: set?.crew ?? [...new Set(spoke)],
      workspace: ran?.cwd || project || sent?.[0] || home,
      sessions: {}, seen: {}, heard: {},
      blocks: said ? [{ id: 'brief', title: 'Brief', text: said.text, v: 1, at: said.at, by: 'you' }] : [],
      saved: { full: 0, sent: 0 },
    }
  })
}

// Before 0.1.6 a resumed Claude Code turn was recorded with its session's running cost and
// savings, and a resumed Codex turn with running totals of everything, so each turn counted the
// ones before it again. Files stay as written; what is read from them is each turn's own share.
// A row continues the one before when nothing in it went down, so a new session that happens to
// look like a continuation is counted low, never high.
export function turnsOnly() {
  const last = new Map<string, Usage>()
  return (agent: string, key: string, u: Usage): Usage => {
    if (u.v === 2 || (agent !== 'claude' && agent !== 'codex')) return u
    const prev = last.get(`${key}:${agent}`)
    last.set(`${key}:${agent}`, u)
    if (!prev || prev.v === 2 || (u.gross ?? 0) < (prev.gross ?? 0)) return u
    const less = (a?: number, b?: number) => (a === undefined ? undefined : a - (b ?? 0))
    const money = { saved: less(u.saved, prev.saved), gross: less(u.gross, prev.gross) }
    if (agent === 'claude') return u.cost < prev.cost ? u : { ...u, cost: u.cost - prev.cost, ...money }
    if (u.input < prev.input || u.output < prev.output || u.cached < prev.cached) return u
    return { ...u, input: u.input - prev.input, output: u.output - prev.output, cached: u.cached - prev.cached, ...money }
  }
}

// One bad line, say from a crash halfway through a write, costs that row and nothing after it.
export function readLedger(file: string, since: number) {
  const rows: { at: number; agent: string; room: string; usage: Usage }[] = []
  const own = turnsOnly()
  let text = ''
  try { text = readFileSync(file, 'utf8') } catch { return rows }
  const keep = Date.now() - LEDGER_DAYS * 86400e3
  const kept: string[] = []
  for (const line of text.split('\n')) {
    if (!line) continue
    let row
    try { row = JSON.parse(line) } catch { continue }
    if (!row || typeof row.at !== 'number' || !row.usage) continue
    if (row.at >= keep) kept.push(line)
    row.usage = own(row.agent, row.room, row.usage)
    if (row.at >= since) rows.push(row)
  }
  // Old and unreadable rows are dropped from the file too, once per start.
  if (kept.length < text.split('\n').filter(Boolean).length) {
    try { writeText(file, kept.map((l) => l + '\n').join('')) } catch {}
  }
  return rows
}

// Models on this computer cost nothing, so a turn of theirs without a cost lacks nothing.
const LOCAL = new Set(['ollama', 'lmstudio', 'llamacpp'])

export function addUsage(a: Usage, b: Partial<Usage>) {
  a.input += b.input ?? 0
  a.output += b.output ?? 0
  a.cached += b.cached ?? 0
  a.cost += b.cost ?? 0
  if (b.written) a.written = (a.written ?? 0) + b.written
  if (b.saved) a.saved = (a.saved ?? 0) + b.saved
  if (b.gross) a.gross = (a.gross ?? 0) + b.gross
  if (b.kept) a.kept = (a.kept ?? 0) + b.kept
  if (b.premium) a.premium = (a.premium ?? 0) + b.premium
  if (b.cut) a.cut = (a.cut ?? 0) + b.cut
  if (b.held) a.held = (a.held ?? 0) + b.held
  if (b.sifted) a.sifted = (a.sifted ?? 0) + b.sifted
  if (b.spared) a.spared = (a.spared ?? 0) + b.spared
  if (b.trimmed) a.trimmed = (a.trimmed ?? 0) + b.trimmed
  if (b.warmed) a.warmed = (a.warmed ?? 0) + b.warmed
  if (b.scripted) a.scripted = (a.scripted ?? 0) + b.scripted
  if (b.pings) a.pings = (a.pings ?? 0) + b.pings
  if (b.unpriced) a.unpriced = (a.unpriced ?? 0) + b.unpriced
  return a
}

export class Store {
  private rooms = new Map<string, RoomMeta>()
  private logs = new Map<string, Event[]>()
  private keepers: ((id: string) => boolean)[] = []
  // Lines that could not be written yet, a full disk say, in order, per room or for the ledger.
  private pending = new Map<string, string>()
  private dirty = new Set<string>()
  private flushTimer: NodeJS.Timeout | null = null
  settings: Settings
  spent: Record<string, Spent>
  // Per agent, per model: epoch until which that model is out on its own limit.
  modelLimits: Record<string, Record<string, number>>
  // What each plan had left when it was last read, and a mark of the login that was for.
  limits: Record<string, PlanLimits & { login?: string }>
  // The last correction of the ledger that was carried out.
  recounted?: string
  health: Record<string, string>
  // What Wolfpack has seen of each agent's caching when it leaves it alone: how long it asks for
  // its cache to be kept, in seconds, and the most tokens a new session has read from cache,
  // which is the part every session shares.
  lifetimes: Record<string, number>
  shared: Record<string, number>
  skills: Skill[]
  flows: Flow[]
  private ledger: { at: number; agent: string; room: string; usage: Usage }[] = []
  private arena: Record<string, number>
  private recovered = false
  ratings: Ratings

  // home: the folder for a room the list has to be made again for and whose log names none.
  constructor(readonly dir: string, private cipher: Cipher, home = '') {
    mkdirSync(join(dir, 'rooms'), { recursive: true })
    mkdirSync(join(dir, 'subs'), { recursive: true })
    mkdirSync(join(dir, 'packs'), { recursive: true })
    for (const meta of readRooms(dir, home)) {
      this.rooms.set(meta.id, meta)
      // Another version can append without updating the summary. A crash can also leave the
      // log ahead of rooms.json, even when two events have the same timestamp.
      if (meta.log) {
        if (meta.log.at !== meta.updated) delete meta.log
        else try {
          if (statSync(this.file(meta.id)).size !== meta.log.bytes) delete meta.log
        } catch {}
      }
    }
    // A list that stood in for a damaged or missing one is saved as it is.
    if (this.rooms.size && !existsSync(join(dir, 'rooms.json'))) { this.recovered = true; this.touch(this.rooms.keys().next().value!) }
    this.settings = { ...DEFAULTS, ...readJson<Partial<Settings>>(join(dir, 'settings.json'), {}, 'settings') }
    // Nobody spoke in a room that only looked through its project.
    if (this.recovered) for (const meta of this.rooms.values()) if (!meta.crew.length) meta.crew = [...this.settings.defaultCrew]
    const state = readJson<{ recounted?: string; spent?: Record<string, Spent>; modelLimits?: Record<string, Record<string, number>>; health?: Record<string, string>; arena?: Record<string, number>; ratings?: Ratings; lifetimes?: Record<string, number>; shared?: Record<string, number>; limits?: Record<string, PlanLimits & { login?: string }> }>(join(dir, 'state.json'), {}, 'limits and ratings')
    this.spent = state.spent ?? {}
    this.modelLimits = state.modelLimits ?? {}
    this.limits = state.limits ?? {}
    this.recounted = state.recounted
    this.health = state.health ?? {}
    this.lifetimes = state.lifetimes ?? {}
    this.shared = state.shared ?? {}
    this.arena = state.arena ?? {}
    this.ratings = state.ratings ?? {}
    this.skills = readJson<Skill[]>(join(dir, 'skills.json'), [], 'skills')
    this.flows = readJson<Flow[]>(join(dir, 'flows.json'), [], 'flows')
    this.ledger = readLedger(join(dir, 'ledger.jsonl'), Date.now() - DAYS * 86400e3)
  }

  list() {
    return [...this.rooms.values()].sort((a, b) => b.updated - a.updated)
  }

  room(id: string) {
    return this.rooms.get(id)
  }

  keep(needed: (id: string) => boolean) { this.keepers.push(needed) }

  private remember(id: string, log: Event[]) {
    this.logs.delete(id)
    this.logs.set(id, log)
    if (this.logs.size > LOGS) for (const other of this.logs.keys()) {
      if (other === id || this.keepers.some((needed) => needed(other))) continue
      if (this.pending.size && this.pending.has(this.file(other))) continue
      this.logs.delete(other)
      if (this.logs.size <= LOGS) break
    }
    return log
  }

  events(id: string) {
    const log = this.logs.get(id) ?? this.load(id)
    return this.rooms.has(id) ? this.remember(id, log) : log
  }

  // A preview should not displace a room the person opened more recently.
  peek(id: string) {
    return this.logs.get(id) ?? this.load(id)
  }

  // A room's file, named by its id. An id is letters and digits; anything else, a path among
  // them, names no room.
  private file(id: string) {
    if (!/^[\w-]{1,64}$/.test(String(id))) throw new Error('No such room')
    return join(this.dir, 'rooms', `${id}.jsonl`)
  }

  private load(id: string) {
    try {
      let text = readFileSync(this.file(id), 'utf8')
      // A crash in the middle of a write leaves a last line without its end. The next event
      // would be glued onto it and both lost, so the line is closed first.
      if (text && !text.endsWith('\n')) try { appendFileSync(this.file(id), '\n'); text += '\n' } catch {}
      const log = this.parse(text)
      const meta = this.rooms.get(id)
      if (meta && (!meta.log || meta.log.bytes !== Buffer.byteLength(text))) this.summarize(meta, log, text)
      return log
    } catch { return [] }
  }

  private parse(text: string) {
    const log: Event[] = []
    const own = turnsOnly()
    text.split('\n').forEach((line, i) => {
      if (!line) return
      // A line that does not parse keeps its place, since agents' heard marks count lines.
      try {
        const e: Event = former.event(JSON.parse(line))
        if (e.kind === 'say' && e.usage) e.usage = own(e.who, '', e.usage)
        if (e.kind === 'hands' && e.usage) e.usage = own(e.to, '', e.usage)
        log.push(e)
      } catch { log.push({ kind: 'note', id: `unreadable-${i}`, at: 0, text: 'A line of this room could not be read.', tone: 'warn' }) }
    })
    return log
  }

  private summarize(meta: RoomMeta, log: Event[], text: string) {
    const undos: string[] = []
    for (const e of log) if (e.kind === 'note' && e.undo) undos.push(e.undo)
    meta.log = { at: meta.updated, bytes: Buffer.byteLength(text), open: openNeeds(log).length > 0, wall: log.findLast((e) => !isSetup(e))?.kind === 'wall', undos: undos.length ? undos : undefined }
    this.touch(meta.id)
  }

  // Read once for rooms from older versions. Searches also yield between rooms, even cached ones,
  // and use the newer in-memory log if the person opened it while the read was in flight.
  async indexRooms() {
    for (const m of this.list()) if (!m.log) await this.scan(m.id)
  }

  async scan(id: string): Promise<Event[]> {
    await yieldTurn()
    const meta = this.rooms.get(id)
    if (!meta) return []
    const cached = this.logs.get(id)
    if (cached) return cached
    let text: string
    try { text = await readFile(this.file(id), 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return []
      text = ''
    }
    if (this.rooms.get(id) !== meta) return []
    const log = this.logs.get(id) ?? this.parse(text)
    if (!meta.log) this.summarize(meta, log, text)
    return log
  }

  // Confirm a possible limit stop against the very last line, including an incomplete one, but for
  // what /setup left after it. A long last message can span several reads. No earlier messages enter
  // the cache.
  lastWall(id: string): Event | undefined {
    const cached = this.logs.get(id)
    if (cached) return cached.findLast((e) => !isSetup(e))
    const info = this.rooms.get(id)?.log
    if (info && !info.wall) return
    let fd: number | undefined
    try {
      const path = this.file(id)
      const size = statSync(path).size
      fd = openSync(path, 'r')
      for (let n = 4096; size > 0; n *= 2) {
        const start = Math.max(0, size - n)
        const buf = Buffer.alloc(size - start)
        if (readSync(fd, buf, 0, buf.length, start) !== buf.length) return
        for (let end = buf.toString('utf8').replace(/\n+$/, ''), at; (at = end.lastIndexOf('\n')) >= 0 || !start; end = end.slice(0, at)) {
          const e = JSON.parse(end.slice(at + 1)) as Event
          if (at < 0 || !isSetup(e)) return e
        }
      }
    } catch {} finally { if (fd !== undefined) closeSync(fd) }
  }

  create(meta: RoomMeta, events: Event[] = []) {
    this.rooms.set(meta.id, meta)
    this.remember(meta.id, [...events])
    const text = events.map((e) => JSON.stringify(e) + '\n').join('')
    if (text) writeFileSync(this.file(meta.id), text)
    this.summarize(meta, events, text)
  }

  append(id: string, event: Event) {
    // A turn still finishing in a deleted room must not bring its log back.
    const meta = this.rooms.get(id)
    if (!meta) return
    const events = this.events(id)
    events.push(event)
    const line = JSON.stringify(event) + '\n'
    this.write(this.file(id), line)
    meta.updated = event.at
    const info = meta.log ??= { at: event.at, bytes: 0, open: false }
    info.at = event.at
    info.bytes += Buffer.byteLength(line)
    if (!isSetup(event)) info.wall = event.kind === 'wall'
    if (event.kind === 'decide' || event.kind === 'chose') info.open = openNeeds(events).length > 0
    if (event.kind === 'note' && event.undo) (info.undos ??= []).push(event.undo)
    this.touch(id)
  }

  // Include archived rooms, forks, rooms since moved to another folder and old Undo messages.
  // Never collect ahead of an incomplete save or while a room's log could not be indexed.
  checkpointRefs() {
    // A list that stood in for a damaged one may not name every checkpoint there is.
    if (this.recovered) return null
    this.flush()
    if (this.dirty.size || this.pending.size) return null
    const refs: string[] = []
    for (const room of this.rooms.values()) {
      if (!room.log) return null
      for (const point of room.checkpoints ?? []) refs.push(point.ref)
      for (const ref of room.log.undos ?? []) refs.push(ref)
    }
    return refs
  }

  // Appends a line, after any earlier lines for the same file that failed. A failure keeps the
  // line for the next try instead of throwing into whoever was adding an event.
  private write(file: string, line: string) {
    const text = (this.pending.get(file) ?? '') + line
    try {
      appendFileSync(file, text)
      this.pending.delete(file)
      wrote(file)
    } catch (e) {
      if (!existsSync(dirname(file))) return
      this.pending.set(file, text)
      failed(file, e)
      console.error(`Could not write ${file}: ${(e as Error).message}`)
      this.flushTimer ??= setTimeout(() => this.flush(), RETRY)
    }
  }

  update(id: string, change: (meta: RoomMeta) => void) {
    const meta = this.rooms.get(id)
    if (!meta) return
    change(meta)
    this.touch(id)
  }

  remove(id: string) {
    this.rooms.delete(id)
    this.logs.delete(id)
    for (const file of [this.file(id), this.side(id)]) {
      this.pending.delete(file)
      rmSync(file, { force: true })
    }
    this.touch(id)
  }

  // What a room's subagents were asked, said and did is kept beside its log, so opening the room
  // reads none of it. The last line with an id is the one that counts.
  private side(id: string) {
    return this.file(id).replace(/rooms([\\/][^\\/]+)$/, 'subs$1')
  }

  keepSubs(id: string, chats: SubChat[]) {
    if (this.rooms.has(id) && chats.length) this.write(this.side(id), chats.map((c) => JSON.stringify(c) + '\n').join(''))
  }

  sub(id: string, chat: string): SubChat | null {
    const file = this.side(id)
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch {}
    const head = `{"id":${JSON.stringify(String(chat))},`
    const line = (text + (this.pending.get(file) ?? '')).split('\n').findLast((l) => l.startsWith(head))
    try {
      const sub: SubChat | null = line ? JSON.parse(line) : null
      if (sub) former.steps(sub.acts ?? [])
      return sub
    } catch { return null }
  }

  copySubs(from: string, to: string) {
    try { copyFileSync(this.side(from), this.side(to)) } catch {}
  }

  // The room's log from its line `from` on is swapped for `put`, and the lines that stood there are
  // handed back. Lines still waiting for the disk go with the rest. The file is written whole, so a
  // failure leaves it and what is in memory as they were.
  splice(id: string, from: number, put: string[]): string[] {
    const meta = this.rooms.get(id)
    if (!meta) return []
    const file = this.file(id)
    const lines = (unlessMissing(file) + (this.pending.get(file) ?? '')).split('\n').filter(Boolean)
    const next = [...lines.slice(0, from), ...put].map((l) => `${l}\n`).join('')
    writeText(file, next)
    this.pending.delete(file)
    meta.updated = Date.now()
    const log = this.parse(next)
    this.remember(id, log)
    this.summarize(meta, log, next)
    return lines.slice(from)
  }

  // The subagent chats with these ids leave the room's side file, and can be put back.
  cutSubs(id: string, chats: Set<string>): string[] {
    if (!chats.size) return []
    const file = this.side(id)
    const lines = (unlessMissing(file) + (this.pending.get(file) ?? '')).split('\n').filter(Boolean)
    const of = (line: string) => { try { return String(JSON.parse(line).id) } catch { return '' } }
    const gone = lines.filter((l) => chats.has(of(l)))
    if (!gone.length) return []
    writeText(file, lines.filter((l) => !chats.has(of(l))).map((l) => `${l}\n`).join(''))
    this.pending.delete(file)
    return gone
  }

  putSubs(id: string, lines: string[]) {
    if (lines.length && this.rooms.has(id)) this.write(this.side(id), lines.map((l) => `${l}\n`).join(''))
  }

  private touch(id: string) {
    this.dirty.add(id)
    this.flushTimer ??= setTimeout(() => this.flush(), 250)
  }

  // Runs from a timer, so it never throws: what could not be written stays marked and is tried
  // again a little later.
  flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    for (const [file, text] of [...this.pending]) {
      this.pending.delete(file)
      this.write(file, text)
    }
    if (!this.dirty.size) return
    const done = [...this.dirty]
    try {
      writeText(join(this.dir, 'rooms.json'), JSON.stringify([...this.rooms.values()], null, 1), undefined, join(this.dir, 'rooms.json.bak'))
      for (const id of done) this.dirty.delete(id)
      wrote(join(this.dir, 'rooms.json'))
    } catch (e) {
      console.error(`Could not save the room list: ${(e as Error).message}`)
      failed(join(this.dir, 'rooms.json'), e)
      this.flushTimer ??= setTimeout(() => this.flush(), RETRY)
    }
  }

  saveSettings(patch: Partial<Settings>) {
    Object.assign(this.settings, patch)
    writeJson(join(this.dir, 'settings.json'), this.settings)
  }

  saveState() {
    writeJson(join(this.dir, 'state.json'), { spent: this.spent, modelLimits: this.modelLimits, health: this.health, arena: this.arena, ratings: this.ratings, recounted: this.recounted, lifetimes: this.lifetimes, shared: this.shared, limits: this.limits })
  }

  saveSkills() {
    writeJson(join(this.dir, 'skills.json'), this.skills)
  }

  saveFlows() {
    writeJson(join(this.dir, 'flows.json'), this.flows)
  }

  keys(): Record<string, string> {
    const sealed = readJson<Record<string, string>>(join(this.dir, 'keys.json'), {}, 'saved keys')
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(sealed)) {
      try { out[k] = this.cipher.open(v) } catch {}
    }
    return out
  }

  setKey(provider: string, key: string) {
    const sealed = readJson<Record<string, string>>(join(this.dir, 'keys.json'), {}, 'saved keys')
    if (key) sealed[provider] = this.cipher.seal(key)
    else delete sealed[provider]
    writeJson(join(this.dir, 'keys.json'), sealed, 0o600)
  }

  record(agent: string, room: string, usage: Usage) {
    const row = { at: Date.now(), agent, room, usage }
    this.ledger.push(row)
    this.write(join(this.dir, 'ledger.jsonl'), JSON.stringify(row) + '\n')
  }

  // Rows that turned out wrong replaced by right ones. The file as it was stays beside it.
  rewriteLedger(wrong: (row: { at: number; agent: string; room: string }) => boolean, right: { at: number; agent: string; room: string; usage: Usage }[]) {
    this.flush()
    const file = join(this.dir, 'ledger.jsonl')
    if (existsSync(file)) copyFileSync(file, join(this.dir, 'ledger.before-recount.jsonl'))
    const kept = (existsSync(file) ? readFileSync(file, 'utf8') : '').split('\n').flatMap((l) => { try { const r = JSON.parse(l); return r && !wrong(r) ? [r] : [] } catch { return [] } })
    writeText(file, [...kept, ...right].sort((a, b) => a.at - b.at).map((r) => JSON.stringify(r) + '\n').join(''))
    this.ledger = readLedger(file, Date.now() - DAYS * 86400e3)
  }

  win(agent: string, cat: Category, losers: string[]) {
    this.arena[agent] = (this.arena[agent] ?? 0) + 1
    this.ratings = score(this.ratings, cat, agent, losers)
    this.saveState()
  }

  totals(): Ledger {
    const day = new Date()
    day.setHours(0, 0, 0, 0)
    const days = Array.from({ length: DAYS }, (_, i) => {
      // By the calendar, not in steps of 24 hours, which land an hour off after the clocks change.
      const d = new Date(day.getFullYear(), day.getMonth(), day.getDate() - (DAYS - 1 - i))
      return { day: localDay(d), start: d.getTime(), cost: 0, tokens: 0, input: 0, cached: 0, output: 0, unpriced: 0, saved: 0, gross: 0, cut: 0, held: 0, sifted: 0, trimmed: 0, warmed: 0, scripted: 0, pings: 0 }
    })
    // Today and the six days before it, the same days the charts show.
    const week = days[DAYS - 7].start
    const out: Ledger = { today: {}, week: {}, arena: { ...this.arena }, ratings: this.ratings, days: [], rooms: {} }
    for (const raw of this.ledger) {
      const u = { ...raw.usage }
      // Nothing is priced after the fact: what came without a cost is counted as such. A row that
      // has no cost has no price behind its saving either.
      const read = u.input + u.output + u.cached
      if (!(u.cost > 0) && read > 0) {
        if (!LOCAL.has(raw.agent)) u.unpriced = read
        delete u.saved
        delete u.gross
      }
      // What storing the cache cost is the gap between what the reads saved and the net.
      if (u.gross !== undefined && u.saved !== undefined && u.gross > u.saved) u.premium = u.gross - u.saved
      const row = { ...raw, usage: u }
      if (row.at >= week) {
        addUsage((out.week[row.agent] ??= zero()), row.usage)
        addUsage((out.rooms[row.room] ??= zero()), row.usage)
      }
      if (row.at >= day.getTime()) addUsage((out.today[row.agent] ??= zero()), row.usage)
      const slot = days.findLast((d) => row.at >= d.start)
      if (slot) {
        slot.cost += row.usage.cost
        slot.tokens += row.usage.input + row.usage.output + row.usage.cached
        slot.input += row.usage.input
        slot.cached += row.usage.cached
        slot.saved += row.usage.saved ?? 0
        slot.output += row.usage.output
        slot.unpriced += row.usage.unpriced ?? 0
        slot.gross += row.usage.gross ?? 0
        slot.cut += row.usage.cut ?? 0
        slot.held += row.usage.held ?? 0
        slot.trimmed += row.usage.trimmed ?? 0
        slot.warmed += row.usage.warmed ?? 0
        slot.sifted += row.usage.sifted ?? 0
        slot.scripted += row.usage.scripted ?? 0
        slot.pings += row.usage.pings ?? 0
      }
    }
    out.days = days.map(({ start: _, ...d }) => d)
    return out
  }

  packFiles() {
    const dir = join(this.dir, 'packs')
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f))
  }
}

// The calendar date where the user is, not in UTC: local midnight in Stockholm is the day before in UTC.
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
