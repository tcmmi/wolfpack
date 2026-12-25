import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { about, apply, BEAT, change, CHANGES, frame, FROM, LIVE_EVERY, pack, unpack, use, type Down, type Reply, type Up, type Way } from '../../shared/phone'
import type { Live } from '../../shared/types'
import { Bytes, hello, Refused, roomNow, TABLE, type Host, type Uploads } from './calls'
import { near } from './net'
import { newId, type Invite, type Phone, type Phones } from './phones'
import { derive, seal, unseal } from './seal'
import { liveFor } from './view'

// The small web server a phone talks to. It hands out one page and answers four addresses, and
// only to callers from near by who hold a key the person gave them on this screen.

export type Page = Map<string, { type: string; body: Buffer; gz?: Buffer }>

const HEADERS: Record<string, string> = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src blob:; connect-src 'self'; font-src 'self' data:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin',
}
// A call can carry a piece of a file; the rest is a few words.
const MOST: Record<string, number> = { '/pair': 4096, '/open': 4096, '/stream': 4096, '/call': 2 * 2 ** 20 }
// How far a slow phone may fall behind before its stream ends. It comes back and reads on.
const BEHIND = 8 * 2 ** 20
const WINDOW = 1000

type Session = { id: string; phone: string; key: Uint8Array; top: number; seen: Set<number>; at: number }

// The stream of one phone: the room it follows, and what it was last told of the work in it.
class Stream {
  room: string | null = null
  over = false
  private held: Live | null = null
  private i = 0
  private last = 0
  private timer?: NodeJS.Timeout
  private beat = setInterval(() => this.send({ t: 'beat' }), BEAT)

  constructor(private res: ServerResponse, private host: Host, private seal: (i: number, plain: Uint8Array) => Buffer) {
    res.on('close', () => this.end())
  }

  send(down: Down) {
    if (this.over) return
    if (this.res.writableLength > BEHIND) return this.end()
    this.res.write(frame(this.seal(this.i++, pack(down))))
  }

  watch(room: string | null, after?: string) {
    this.room = room
    this.held = null
    if (!room) return this.send({ t: 'room', v: null })
    const v = roomNow(this.host, room, after)
    this.held = structuredClone(v.live)
    this.last = Date.now()
    this.send({ t: 'room', v })
  }

  // The room at work moved on. Only its latest state counts, so while the last one is still on its
  // way nothing new is put behind it.
  live() {
    if (this.over || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (this.over || !this.room) return
      if (this.res.writableNeedDrain) return void this.res.once('drain', () => this.live())
      const c = structuredClone(change(this.held, liveFor(this.host.engine.live(this.room), this.host.store.room(this.room)?.workspace ?? '')))
      this.held = apply(this.held, c)
      this.last = Date.now()
      this.send({ t: 'live', room: this.room, v: c })
    }, Math.max(0, this.last + LIVE_EVERY - Date.now()))
  }

  end(why?: 'removed' | 'off') {
    if (this.over) return
    if (why) this.send({ t: 'bye', why })
    this.over = true
    clearInterval(this.beat)
    clearTimeout(this.timer)
    this.res.end()
  }
}

export type Options = {
  host: Host; phones: Phones; uploads: Uploads
  page(): Page
  // The code on the screen now, if it is this one.
  invite(id: string): Invite | undefined
  // A code for the app on this phone's home screen.
  code(phone: string): string
  // A phone came, went, or changed its name.
  changed(): void
  gone(phone: string): void
}

export class PhoneServer {
  private servers = new Map<Way['id'], { server: Server; host: string }>()
  private sessions = new Map<string, Session>()
  private streams = new Map<string, Stream>()
  private done = new Map<string, Map<string, Promise<Uint8Array>>>()
  private bad = new Map<string, { n: number; since: number }>()

  constructor(private o: Options) {
    o.host.store.keep((id) => [...this.streams.values()].some((s) => !s.over && s.room === id))
  }

  here(phone: string) { return !!this.streams.get(phone) && !this.streams.get(phone)!.over }

  // Listens on one address of this computer and never on all of them. The port is the one asked
  // for, or the next free one.
  async listen(way: Way['id'], address: string, port: number): Promise<number> {
    this.close(way)
    for (let p = port; ; p++) {
      const host = `${address}:${p}`
      const server = createServer((req, res) => { this.handle(way, host, req, res).catch(() => res.destroy()) })
      // A browser keeps its line open between calls; closing it under a call that is being sent
      // would lose the call.
      server.keepAliveTimeout = 95e3
      server.maxConnections = 200
      try {
        await new Promise<void>((ok, no) => { server.once('error', no); server.listen({ host: address, port: p, exclusive: true }, () => { server.off('error', no); ok() }) })
        server.on('error', () => {})
        this.servers.set(way, { server, host })
        return p
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        if ((code !== 'EADDRINUSE' && code !== 'EACCES') || p >= port + 20) throw e
      }
    }
  }

  close(way?: Way['id']) {
    for (const [id, { server }] of [...this.servers]) {
      if (way && id !== way) continue
      this.servers.delete(id)
      server.close()
      server.closeAllConnections()
    }
  }

  stop() {
    for (const s of this.streams.values()) s.end('off')
    this.streams.clear()
    this.sessions.clear()
    // Registered phones can reconnect after Turn on with an unanswered action still in flight.
    // Keep their bounded receipts across a toggle. Removing the phone clears its own receipts.
    this.o.uploads.sweep(true)
    // What was just said to the phones is let out before the lines are cut.
    const servers = [...this.servers.values()]
    this.servers.clear()
    for (const { server } of servers) { server.close(); setTimeout(() => server.closeAllConnections(), 300).unref() }
  }

  // Taken off the list: it is told, and nothing it still holds opens anything.
  drop(phone: string) {
    this.streams.get(phone)?.end('removed')
    this.streams.delete(phone)
    this.done.delete(phone)
    for (const [id, s] of this.sessions) if (s.phone === phone) this.sessions.delete(id)
  }

  // A name or permission changed. Keep the stream and the room it follows intact.
  refresh(only?: string) {
    for (const [id, stream] of this.streams) {
      const phone = this.o.phones.get(id)
      if (phone && (!only || only === id)) stream.send({ t: 'hello', v: hello(this.o.host, phone) })
    }
  }

  // Told to every phone, or to those that follow a room.
  tell(down: Down) { for (const s of this.streams.values()) s.send(down) }
  tellRoom(room: string, down: Down) { for (const s of this.streams.values()) if (s.room === room) s.send(down) }
  live(room: string) { for (const s of this.streams.values()) if (s.room === room) s.live() }
  get busy() { return this.streams.size > 0 }

  private async handle(way: Way['id'], host: string, req: IncomingMessage, res: ServerResponse) {
    const from = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
    if (!near(way, from)) return void req.socket.destroy()
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v)
    const end = (code: number) => {
      // What was not read is not waited for.
      if (!req.complete) res.setHeader('connection', 'close')
      res.writeHead(code).end()
    }
    // Any other name for this address is a page elsewhere that made its own name point here.
    if (req.headers.host !== host) return end(421)
    const origin = req.headers.origin
    if (origin !== undefined && origin !== `http://${host}`) return end(403)
    const path = (req.url ?? '/').split('?')[0]
    if (req.method === 'GET' || req.method === 'HEAD') {
      const f = this.o.page().get(path === '/' ? '/phone.html' : path)
      if (!f) return end(404)
      const gz = f.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'])) ? f.gz : undefined
      res.writeHead(200, { 'content-type': f.type, 'content-length': (gz ?? f.body).length, vary: 'accept-encoding', ...(gz ? { 'content-encoding': 'gzip' } : {}), 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store' })
      return void res.end(req.method === 'HEAD' ? undefined : gz ?? f.body)
    }
    if (req.method !== 'POST') return end(405)
    const site = req.headers['sec-fetch-site']
    if (site !== undefined && site !== 'same-origin') return end(403)
    if (!Object.hasOwn(MOST, path)) return end(404)
    if (this.guessing(from)) return end(429)
    const body = await read(req, MOST[path])
    if (!body) return end(413)
    const who = req.headers[FROM]
    if (typeof who !== 'string' || who.length > 80) return end(400)
    const wrong = (code: number) => { this.failed(from); end(code) }
    const say = (sealed: Uint8Array) => { res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'content-length': sealed.length }).end(sealed) }

    if (path === '/pair') {
      const told = this.o.invite(who)?.ask(body, from)
      return told ? say(told) : wrong(403)
    }
    if (path === '/open') {
      const phone = this.o.phones.get(who)
      if (!phone) return wrong(401)
      let r: unknown
      try { r = unpack(unseal(phone.key, about.open(phone.id, 'up'), body)).head?.r } catch { return wrong(403) }
      if (typeof r !== 'string' || r.length > 64) return wrong(403)
      return say(seal(phone.key, about.open(phone.id, 'down', r), pack({ s: this.session(phone).id })))
    }

    const [id, count] = who.split('.')
    const s = this.sessions.get(id), n = Number(count)
    const phone = s && this.o.phones.get(s.phone)
    if (!s || !phone) return end(409)
    let up: { head: unknown; body: Uint8Array }
    try { up = unpack(unseal(s.key, about.call(id, n, 'up'), body)) } catch { return wrong(403) }
    // Caught on the way and sent again: it opens, but its number was used.
    if (!fresh(s, n)) return end(403)
    s.at = Date.now()
    if (path === '/stream') return this.stream(phone, s, n, res, up.head as { room?: unknown; after?: unknown })
    say(seal(s.key, about.call(id, n, 'down'), await this.run(phone, up.head as Up, up.body)))
  }

  private session(phone: Phone): Session {
    const mine = [...this.sessions.values()].filter((s) => s.phone === phone.id).sort((a, b) => a.at - b.at)
    while (mine.length >= 6) this.sessions.delete(mine.shift()!.id)
    const id = newId(16)
    const s: Session = { id, phone: phone.id, key: derive(phone.key, id, use.session), top: 0, seen: new Set(), at: Date.now() }
    this.sessions.set(id, s)
    this.o.phones.touch(phone)
    return s
  }

  private stream(phone: Phone, s: Session, n: number, res: ServerResponse, head: { room?: unknown; after?: unknown }) {
    this.streams.get(phone.id)?.end()
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' })
    const stream = new Stream(res, this.o.host, (i, plain) => seal(s.key, about.frame(s.id, n, i), plain))
    this.streams.set(phone.id, stream)
    res.on('close', () => {
      if (this.streams.get(phone.id) === stream) this.streams.delete(phone.id)
      this.o.phones.touch(phone)
      this.o.changed()
    })
    stream.send({ t: 'hello', v: hello(this.o.host, phone) })
    if (typeof head?.room === 'string') {
      // The room it had open can be gone by now; it is told so and stays connected.
      try { stream.watch(head.room, typeof head.after === 'string' ? head.after : undefined) } catch { stream.watch(null) }
    }
    this.o.changed()
  }

  private run(phone: Phone, up: Up, body: Uint8Array): Promise<Uint8Array> {
    const name = up?.n
    if (typeof name !== 'string' || !Object.hasOwn(TABLE, name)) return Promise.resolve(pack({ e: 'A phone cannot do that.' } satisfies Reply))
    if (!CHANGES.includes(name)) return this.answer(phone, up, body)
    const id = up.id
    if (typeof id !== 'string' || !/^[\w-]{8,64}$/.test(id)) return Promise.resolve(pack({ e: 'A phone cannot do that.' } satisfies Reply))
    // Asked twice, because the first answer got lost: it ran once and is only told again.
    let done = this.done.get(phone.id)
    if (!done) this.done.set(phone.id, done = new Map())
    const had = done.get(id)
    if (had) return had
    const answer = this.answer(phone, up, body)
    done.set(id, answer)
    if (done.size > 200) done.delete(done.keys().next().value!)
    return answer
  }

  private async answer(phone: Phone, up: Up, body: Uint8Array): Promise<Uint8Array> {
    try {
      const v = await TABLE[up.n]({
        host: this.o.host, phone, uploads: this.o.uploads, call: up.id, code: () => this.o.code(phone.id),
        watch: (room, after) => this.streams.get(phone.id)?.watch(room, after),
        renamed: () => { this.o.phones.save(); this.o.changed() },
        // Its own goodbye is answered before the line is cut.
        leave: () => { setTimeout(() => this.o.gone(phone.id), 100) },
      }, Array.isArray(up.a) ? up.a : [], body)
      return v instanceof Bytes ? pack({ v: v.v }, v.body) : pack({ v: v ?? null } satisfies Reply)
    } catch (e) {
      return pack({ e: e instanceof Refused ? e.message : `That did not work: ${(e as Error).message}` } satisfies Reply)
    }
  }

  // Keys cannot be guessed, but whoever tries keeps the computer busy: thirty misses a minute.
  private guessing(from: string) {
    const b = this.bad.get(from)
    return !!b && b.n >= 30 && Date.now() - b.since < 60e3
  }
  private failed(from: string) {
    const b = this.bad.get(from)
    if (!b || Date.now() - b.since > 60e3) {
      if (this.bad.size > 1000) this.bad.clear()
      this.bad.set(from, { n: 1, since: Date.now() })
    } else b.n++
  }
}

// Whether a message has its number for the first time. Calls overtake each other on the way, so
// the last thousand numbers are kept, and anything older than those is refused.
function fresh(s: Session, n: number) {
  if (!Number.isSafeInteger(n) || n < 1 || n > s.top + 1e6 || n <= s.top - WINDOW || s.seen.has(n)) return false
  s.seen.add(n)
  if (n > s.top) s.top = n
  if (s.seen.size > 2 * WINDOW) for (const old of s.seen) if (old <= s.top - WINDOW) s.seen.delete(old)
  return true
}

function read(req: IncomingMessage, most: number): Promise<Buffer | null> {
  if (Number(req.headers['content-length'] ?? 0) > most) return Promise.resolve(null)
  return new Promise((ok, no) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (b: Buffer) => {
      size += b.length
      if (size > most) { req.pause(); return ok(null) }
      parts.push(b)
    })
    req.on('end', () => ok(Buffer.concat(parts)))
    req.on('error', no)
    req.on('aborted', () => no(new Error('The phone went away')))
  })
}
