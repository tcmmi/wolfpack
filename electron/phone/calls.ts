import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { openNeeds } from '../../shared/needs'
import type { CallName, Found, Hello, PhoneFolder, Taken } from '../../shared/phone'
import { phoneAccess, UPLOAD } from '../../shared/phone'
import { eachShown, isPicture, isShown, locate } from '../../shared/pictures'
import type { Access, Event, PlanLimits, Queued, RoomMeta } from '../../shared/types'
import type { Picture } from '../hands'
import type { Engine } from '../room/engine'
import { kill } from '../shell'
import type { Store } from '../store'
import { label, type Phone } from './phones'
import { agentFor, inboxFor, lastLine, light, limitsFor, markBare, markFor, newest, roomFor, subFor, summaryFor } from './view'

// What a phone may do. Everything it can call is in the table below, and whatever is not there
// does not exist for it: no keys, accounts, settings, tools, updates or paths. Each argument is
// checked here, since a paired phone is still a program on somebody else's network.

export type Host = {
  engine: Engine
  store: Store
  pc: string
  version: string
  // The most a phone may ask for.
  most(): Access
  defaults(): { crew: string[]; workspace: string }
  // A new folder for a room, named after what it is for.
  folder(about: string): string
  // Brings files into a room's own folder, as the window does.
  into(room: string, files: string[]): string[]
  picture(path: string, wide?: number): { src: string } | null
  limits(): Record<string, PlanLimits>
  mark(room: string, patch: { pinned?: boolean; archived?: boolean }): void
  screen?(): Promise<Picture> | undefined
}

// Refused in words for the person.
export class Refused extends Error {}
export class Bytes { constructor(readonly v: unknown, readonly body: Uint8Array) {} }

const ORDER: Access[] = ['plan', 'ask', 'workspace', 'full']
const most = (h: Host) => phoneAccess(h.most())
const mode = (h: Host, asked: unknown): Access => {
  if (asked !== undefined && !ORDER.includes(asked as Access)) throw new Refused('That mode does not exist.')
  return phoneAccess((asked as Access) ?? 'workspace', most(h))
}

const ID = /^[\w.:-]{1,80}$/
const id = (v: unknown) => { if (typeof v !== 'string' || !ID.test(v)) throw new Refused('That is not there any more.'); return v }
const known = (h: Host, v: unknown): RoomMeta => {
  const meta = typeof v === 'string' && ID.test(v) ? h.store.room(v) : undefined
  if (!meta) throw new Refused('That room is gone.')
  return meta
}
const words = (v: unknown, files: boolean) => {
  if (typeof v !== 'string' || v.length > 200_000) throw new Refused('That message is too long.')
  // A line that starts with ! is a command of its own on the computer.
  if (v.trimStart().startsWith('!')) throw new Refused('Commands run on the computer only. Ask an agent instead.')
  if (!v.trim() && !files) throw new Refused('The message is empty.')
  return v
}

// Files a phone sends come in pieces and are only good for the phone that sent them, under a name
// this computer chose. What it may attach is what is written down here for it, never a path.
type Upload = { path: string; part: string; name: string; size: number; got: number; at: number; done?: boolean }
const KEPT = 24 * 3600e3
export class Uploads {
  private all = new Map<string, Upload>()
  // Files wait in a folder of their own until a message takes them, so what nobody sent can go.
  private waiting: string
  constructor(private dir: string, private now = Date.now) {
    this.waiting = join(dir, 'from-phone')
    let left: string[] = []
    try { left = readdirSync(this.waiting) } catch {}
    for (const f of left) try { if (this.now() - statSync(join(this.waiting, f)).mtimeMs > KEPT) rmSync(join(this.waiting, f), { force: true }) } catch {}
  }

  put(phone: Phone, v: unknown, body: Uint8Array) {
    const f = v as { id?: unknown; name?: unknown; size?: unknown; at?: unknown }
    const key = `${phone.id}:${id(f?.id)}`
    const size = Number(f.size), at = Number(f.at)
    if (!Number.isSafeInteger(size) || size < 1 || size > UPLOAD) throw new Refused('A file from the phone can have 25 MB at most.')
    this.sweep()
    let u = this.all.get(key)
    if (!u) {
      if (at !== 0) throw new Refused('That file has to be sent again.')
      const name = label(f.name, 80, 'file').replace(/[<>:"/\\|?*]/g, '-')
      const ext = extname(name).replace(/[^.\w]/g, '').slice(0, 10)
      mkdirSync(this.waiting, { recursive: true })
      const path = join(this.waiting, `${new Date(this.now()).toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}${ext}`)
      u = { path, part: `${path}.part`, name, size, got: 0, at: this.now() }
      this.all.set(key, u)
    }
    // Pieces come in order. One that was sent twice, because its answer got lost, changes nothing.
    if (u.done || at < u.got) return { got: u.got, ...(u.done ? { file: String(f.id) } : {}) }
    if (at !== u.got || size !== u.size || u.got + body.length > size) throw new Refused('That file has to be sent again.')
    const fd = openSync(u.part, 'a')
    try { for (let at = 0; at < body.length;) at += writeSync(fd, body, at, body.length - at) } finally { closeSync(fd) }
    u.got += body.length
    u.at = this.now()
    if (u.got < size) return { got: u.got }
    renameSync(u.part, u.path)
    u.done = true
    return { got: u.got, file: String(f.id) }
  }

  // A file this computer has already, from a message the phone took back, to be sent again.
  lend(phone: Phone, path: string) {
    const key = randomUUID()
    this.all.set(`${phone.id}:${key}`, { path, part: '', name: basename(path), size: 0, got: 0, at: this.now(), done: true })
    return { id: key, name: basename(path) }
  }

  paths(phone: Phone, v: unknown): string[] {
    if (v === undefined) return []
    if (!Array.isArray(v) || v.length > 20) throw new Refused('Twenty files at most go with one message.')
    return v.map((x) => {
      const u = this.all.get(`${phone.id}:${id(x)}`)
      if (!u?.done || !existsSync(u.path)) throw new Refused('A file did not arrive whole. Attach it again.')
      return u.path
    })
  }

  // The files of a message that goes, out of the folder where they waited.
  take(phone: Phone, v: unknown, place?: (paths: string[]) => string[]): string[] {
    const paths = [...new Set(this.paths(phone, v))].map((path) => {
      if (dirname(path) !== this.waiting) return path
      const to = join(this.dir, basename(path))
      renameSync(path, to)
      for (const u of this.all.values()) if (u.path === path) u.path = to
      return to
    })
    if (!paths.length || !place) return paths
    const sent = place(paths)
    // An upload id still works after taking back a queued message or retrying a send.
    paths.forEach((path, i) => {
      if (path !== sent[i] && dirname(path) === this.dir) {
        for (const u of this.all.values()) if (u.path === path) u.path = sent[i]
      }
    })
    return sent
  }

  // The person took it off the message again. A file a room has already stays where it is.
  drop(phone: Phone, v: unknown) {
    for (const x of Array.isArray(v) ? v.slice(0, 20) : []) this.lose(`${phone.id}:${id(x)}`)
  }
  private lose(key: string) {
    const u = this.all.get(key)
    if (!u) return
    this.all.delete(key)
    if (!u.done) rmSync(u.part, { force: true })
    else if (dirname(u.path) === this.waiting) rmSync(u.path, { force: true })
  }

  // What was begun and never finished is removed after ten minutes, and what no message took after
  // a day.
  sweep(all = false) {
    for (const [key, u] of this.all) if (u.done ? this.now() - u.at > KEPT : all || this.now() - u.at > 10 * 60e3) this.lose(key)
  }
}

// The folders rooms work in, for a new one. A phone names them by a mark, not by their path.
const markOf = (path: string) => createHash('sha256').update(path).digest('hex').slice(0, 16)
function folders(h: Host): (PhoneFolder & { path: string })[] {
  const out = new Map<string, PhoneFolder & { path: string }>()
  for (const m of [...h.store.list()].sort((a, b) => b.updated - a.updated)) {
    if (out.size >= 30) break
    if (m.workspace && !out.has(m.workspace) && existsSync(m.workspace)) out.set(m.workspace, { id: markOf(m.workspace), name: basename(m.workspace) || m.workspace, used: m.updated, path: m.workspace })
  }
  return [...out.values()]
}

// The last line of a room is read from its log, so it is kept until the room moves on.
const lines = new WeakMap<Store, Map<string, { updated: number; line?: string }>>()
export function summaries(h: Host) {
  let kept = lines.get(h.store)
  if (!kept) lines.set(h.store, kept = new Map())
  return h.engine.summaries().map((r, i) => {
    if (r.busy) return summaryFor(r, h.engine.live(r.id).doing || undefined)
    let had = kept!.get(r.id)
    if (had?.updated !== r.updated && i < 40) kept!.set(r.id, had = { updated: r.updated, line: lastLine(h.store.peek(r.id)) })
    return summaryFor(r, had?.line)
  })
}

export const agents = (h: Host) => h.engine.agents.filter((a) => a.ready || a.found).map((a) => agentFor(a, h.engine.why(a.id)))

export const hello = (h: Host, phone: Phone): Hello => ({
  pc: h.pc, version: h.version, phone: { id: phone.id, name: phone.name }, access: ORDER.slice(0, ORDER.indexOf(most(h)) + 1), screen: !!h.screen && h.store.settings.pc?.on !== false && h.store.settings.phone?.screen === true,
  agents: agents(h), crew: h.defaults().crew, rooms: summaries(h), inbox: inbox(h), folders: folders(h).map(({ path, ...f }) => f), limits: limitsFor(h.limits()),
})

export const inbox = (h: Host) => inboxFor(h.engine.inbox(), (room) => h.store.room(room)?.workspace ?? '')

export const roomNow = (h: Host, room: unknown, after?: unknown) => {
  const meta = known(h, room)
  return roomFor(meta, h.store.events(meta.id), h.engine.live(meta.id), typeof after === 'string' ? after : undefined)
}

// The files a room shows: attached to a message, or made or looked at by an agent, which the phone
// knows by their marks, and those an agent's words show as a picture. A file that is only talked
// about is not one of them, and neither is what the phone itself wrote, or it could ask for any
// picture on this computer by naming it.
function shown(events: Event[], ref: string, folder: string): string | null {
  for (const e of events) {
    const listed = e.kind === 'you' ? e.files ?? [] : e.kind === 'image' ? [e.path] : e.kind === 'say' || e.kind === 'hands' ? e.acts.flatMap((a) => (a.t === 'tool' ? [...(a.image ? [a.image] : []), ...a.images ?? []] : [])) : []
    const path = listed.find((p) => isAbsolute(p) && markFor(p, false) === markBare(ref))
    if (path) return path
    let named = false
    if (e.kind === 'say' || e.kind === 'hands') eachShown(e.kind === 'say' ? e.text : e.answer, (all, _alt, r) => { named ||= r === ref; return all })
    if (named) return locate(ref, folder)
  }
  return null
}

const TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg',
}
const LARGEST = 60 * 2 ** 20

function file(h: Host, roomId: unknown, v: unknown, wide: unknown): Bytes {
  const meta = known(h, roomId)
  const none = new Refused('That file is not part of this room.')
  if (typeof v !== 'string' || !v || v.length > 1000 || v.includes('\0')) throw none
  const live = h.engine.live(meta.id)
  const now = live.turns.map((t): Event => ({ id: '', at: 0, kind: 'say', who: t.who, text: t.text, acts: t.acts }))
  const path = shown([...h.store.events(meta.id), ...now], v, meta.workspace)
  // Opening a network share signs in to whoever runs the server, so a phone never leads to one.
  if (!path || !isShown(path) || /^(\\\\|\/\/)/.test(path)) throw none
  let real = ''
  try { real = realpathSync(path) } catch { throw new Refused('That file is not there any more.') }
  // A link that leads to something else than it says is not followed.
  const type = TYPES[extname(real).toLowerCase()]
  const s = statSync(real)
  if (!s.isFile() || /^(\\\\|\/\/)/.test(real) || !isShown(real) || !type) throw none
  const width = Number(wide)
  if (isPicture(real) && Number.isFinite(width) && width >= 40) {
    const small = h.picture(real, Math.min(4096, Math.round(width)))?.src.match(/^data:([\w/+.-]+);base64,(.+)$/)
    if (small) return new Bytes({ name: basename(path), type: small[1], size: s.size }, Buffer.from(small[2], 'base64'))
  }
  if (s.size > LARGEST) throw new Refused('That file is too large for the phone. Open it on the computer.')
  return new Bytes({ name: basename(path), type, size: s.size }, readFileSync(real))
}

// call: the number the phone gave this call.
export type Ctx = { host: Host; phone: Phone; uploads: Uploads; call?: string; code(): string; watch(room: string | null, after?: string): void; leave(): void; renamed(): void }

const taken = ({ phone, uploads }: Ctx, q: Queued): Taken => ({
  text: q.text, files: (q.files ?? []).map((f) => uploads.lend(phone, f)), access: q.access,
})

export const TABLE: Record<CallName, (c: Ctx, a: unknown[], body: Uint8Array) => unknown> = {
  watch: ({ host, watch }, [room, after]) => watch(room === null ? null : known(host, room).id, typeof after === 'string' ? after : undefined),
  earlier: ({ host }, [room, before]) => {
    const meta = known(host, room), all = host.store.events(meta.id)
    const at = all.findIndex((e) => e.id === before)
    return at < 0 ? newest(all, meta.workspace) : newest(all, meta.workspace, at)
  },
  event: ({ host }, [room, event]) => {
    const meta = known(host, room), e = host.store.events(meta.id).find((x) => x.id === event)
    return e ? light(e, meta.workspace, true) : null
  },
  sub: ({ host }, [room, sub]) => {
    const meta = known(host, room), chat = host.engine.sub(meta.id, id(sub))
    return chat ? subFor(chat, meta.workspace) : null
  },
  changed: ({ host }, [room, event]) => host.engine.changedSince(known(host, room).id, id(event)),
  changes: ({ host }, [room, event]) => host.engine.changesFor(known(host, room).id, id(event)),
  search: async ({ host }, [text]): Promise<Found[]> => (typeof text === 'string' ? (await host.engine.search(text.slice(0, 200))).map((x) => ({ room: x.room, name: x.roomName, event: x.event, text: x.text })) : []),
  file: ({ host }, [room, path, wide]) => file(host, room, path, wide),
  put: ({ uploads, phone }, [f], body) => uploads.put(phone, f, body),
  send: ({ host, phone, uploads, call }, [room, text, how]) => {
    const meta = known(host, room)
    // It arrived before this app was started again, and only the phone does not know.
    if (call && host.engine.sent(meta.id, call)) return
    const o = (how ?? {}) as { access?: unknown; files?: unknown; now?: unknown }
    const said = words(text, uploads.paths(phone, o.files).length > 0), access = mode(host, o.access)
    const files = uploads.take(phone, o.files, (paths) => host.into(meta.id, paths))
    host.engine.send(meta.id, said, access, { from: 'phone', phone: phone.id, sent: call, files: files.length ? files : undefined, now: o.now === true })
  },
  sendnow: ({ host }, [room, queued, asked]) => {
    const meta = known(host, room), q = host.engine.live(meta.id).queued.find((x) => x.id === queued)
    if (!q) return
    words(q.text, !!q.files?.length)
    const access = q.access ?? 'workspace'
    if (phoneAccess(access, mode(host, asked)) !== access) throw new Refused('Send this message on the computer. It needs more access.')
    host.engine.sendNow(meta.id, q.id)
  },
  unqueue: ({ host }, [room, queued]) => host.engine.dropQueued(known(host, room).id, id(queued)),
  // Into the phone's own message box. The windows on the computer keep theirs as they are.
  takeback: (c, [room, queued]) => {
    const meta = known(c.host, room), q = c.host.engine.live(meta.id).queued.find((x) => x.id === queued)
    if (!q) return null
    if (q.files?.length && !c.host.engine.queuedBy(q, c.phone.id)) throw new Refused('Take this attachment back on the device that sent it.')
    c.host.engine.dropQueued(meta.id, q.id)
    return taken(c, q)
  },
  stop: (c, [room]) => c.host.engine.stopPhone(known(c.host, room).id, c.phone.id).map((q) => taken(c, q)),
  decide: ({ host, phone, uploads }, [room, card, n, asked, own]) => {
    const meta = known(host, room), open = openNeeds(host.store.events(meta.id)).find((e) => e.id === card)
    if (!open || typeof n !== 'number' || !Number.isInteger(n) || n < (open.question ? -1 : 0) || n >= open.options.length) return false
    const action = open.options[n]?.action.type
    if (!open.question && (action === 'run' || action === 'flow' || action === 'retry')) throw new Refused('Make this choice on the computer.')
    const said = own as { text?: unknown; files?: unknown } | null | undefined
    if (!said) host.engine.decide(meta.id, open.id, n, mode(host, asked), undefined, phone.id)
    else {
      if (!open.question) throw new Refused('Choose one of the answers on the card.')
      const text = words(said.text, uploads.paths(phone, said.files).length > 0), access = mode(host, asked)
      const there = uploads.take(phone, said.files, (paths) => host.into(meta.id, paths))
      host.engine.decide(meta.id, open.id, -1, access, [text.trim(), there.length ? `Attached: ${there.join(', ')}` : ''].filter(Boolean).join('\n'), phone.id)
    }
    return true
  },
  // Only what this room is asking for right now, and only for once: a yes for everything after it
  // is given on the computer.
  answer: ({ host }, [room, run, say, asked]) => {
    const live = host.engine.live(known(host, room).id).runs.find((r) => r.id === run && r.state === 'asking')
    if (!live || (say !== 'once' && say !== 'deny')) return false
    if (say === 'once' && mode(host, asked) === 'plan') throw new Refused('Plan cannot approve this. Allow it on the computer.')
    host.engine.answerPhone(live, say)
    return true
  },
  kill: ({ host }, [room, run]) => { const live = host.engine.live(known(host, room).id).runs.find((r) => r.id === run); if (live) kill(live.id) },
  create: ({ host, phone, uploads }, [text, how]) => {
    const o = (how ?? {}) as { crew?: unknown; folder?: unknown; access?: unknown; files?: unknown }
    const said = words(text, uploads.paths(phone, o.files).length > 0), access = mode(host, o.access)
    const ready = new Set(host.engine.agents.filter((a) => !host.engine.why(a.id)).map((a) => a.id))
    const crew = Array.isArray(o.crew) && o.crew.length ? [...new Set(o.crew.slice(0, 12).map(id))].filter((a) => ready.has(a)) : host.defaults().crew
    if (!crew.length) throw new Refused('No agent is ready on the computer.')
    const folder = o.folder === undefined ? host.folder(said) : folders(host).find((f) => f.id === o.folder)?.path
    if (!folder) throw new Refused('That folder is not there any more.')
    mkdirSync(folder, { recursive: true })
    const meta = host.engine.create({ crew, workspace: resolve(folder) })
    const files = uploads.take(phone, o.files, (paths) => host.into(meta.id, paths))
    host.engine.send(meta.id, said, access, { from: 'phone', phone: phone.id, files: files.length ? files : undefined })
    return meta.id
  },
  rename: ({ host }, [room, name]) => { const meta = known(host, room); host.engine.rename(meta.id, label(name, 80, meta.name)) },
  mark: ({ host }, [room, patch]) => {
    const p = (patch ?? {}) as { pinned?: unknown; archived?: unknown }
    host.mark(known(host, room).id, { ...(typeof p.pinned === 'boolean' ? { pinned: p.pinned } : {}), ...(typeof p.archived === 'boolean' ? { archived: p.archived } : {}) })
  },
  screen: async ({ host }) => {
    if (!host.store.settings.phone?.screen) throw new Refused('Phones may not see this screen. That is turned on in Wolfpack, Settings, Phone.')
    const shot = host.screen?.()
    if (!shot) throw new Refused('Working this computer is off, in Wolfpack under Library, Tools.')
    const p = await shot.catch((e: Error) => { throw new Refused(e.message === 'locked' ? 'The computer is locked, so there is nothing to see.' : `That did not work: ${e.message}`) })
    return new Bytes({ type: p.type }, Buffer.from(p.data, 'base64'))
  },
  name: ({ phone, renamed }, [name]) => { phone.name = label(name, 40, phone.name); renamed() },
  leave: ({ leave }) => leave(),
  code: ({ code }) => code(),
  drop: ({ uploads, phone }, [files]) => uploads.drop(phone, files),
}
