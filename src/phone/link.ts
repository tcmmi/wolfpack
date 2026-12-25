import { about, CHANGES, Frames, FROM, pack, unpack, use, type CallName, type Calls, type Down } from '../../shared/phone'
import { derive, random, seal, toBytes, toText, unseal } from '../../shared/seal'

// The phone's end of the line; shared/phone.ts says what travels on it. A phone is let in once,
// with the code it scanned. From then on it opens a session, makes calls, and listens to the one
// long answer that carries everything that changes. Nothing here touches the page itself, so all
// of it runs in a test against the real server.

// The computer said no, in words for the person.
export class Refused extends Error {}
// The computer could not be reached. The same call can be sent again.
export class Away extends Error {}
// This phone is not known there any more, and has to be let in again.
export class Removed extends Error {}

const AWAY = 'Wolfpack on your PC is not answering. Check that the PC is awake, Wolfpack is open, and this phone is on the same Wi-Fi.'
const said = (status: number) => (status === 413 ? 'That is too large to send from a phone.' : status === 429 ? 'Too many tries from this phone. Wait a minute.' : AWAY)

export const newId = () => toText(random(9))

// What stands behind # when the page opens: the code that was scanned, with the room it was shown
// from.
export type Arrival = { invite: string; secret: string; room?: string }
export function arrival(hash: string): Arrival | null {
  const at = new URLSearchParams(hash.replace(/^#/, ''))
  const [one = '', two = '', ...more] = (at.get('p') ?? '').split('.')
  if (more.length || !/^[\w-]{6,64}$/.test(one) || !/^[\w-]{43}$/.test(two)) return null
  const room = at.get('r') ?? ''
  return { invite: one, secret: two, ...(/^[\w.:-]{1,80}$/.test(room) ? { room } : {}) }
}

// Whether this page is the app on a home screen and not a tab.
export const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

// The name a phone gives itself when it asks to be let in, and its browser, as far as that says.
export function whoAmI(agent: string, touches = 0): { name: string; kind: string } {
  const has = (re: RegExp) => re.test(agent)
  const model = agent.match(/Android [\d.]+; ([^;)]+?)(?: Build\/|\)|;)/)?.[1].trim()
  const [name, system] = has(/iPhone/) ? ['iPhone', 'iPhone']
    : has(/iPad/) || (has(/Macintosh/) && touches > 1) ? ['iPad', 'iPad']
    // Chrome says K for every phone now, which is no name.
    : has(/Android/) ? [model && model.length > 1 && !/^(?:Mobile|Tablet|wv)$/.test(model) ? model : has(/Mobile/) ? 'Android phone' : 'Android tablet', 'Android']
    : has(/Windows/) ? ['Windows PC', 'Windows'] : has(/Macintosh/) ? ['Mac', 'macOS'] : has(/Linux|X11/) ? ['Linux PC', 'Linux'] : ['Phone', '']
  const browser = has(/EdgA|EdgiOS|Edg\//) ? 'Edge' : has(/OPR\/|OPT\//) ? 'Opera' : has(/SamsungBrowser/) ? 'Samsung Internet' : has(/FxiOS|Firefox/) ? 'Firefox' : has(/CriOS|Chrome/) ? 'Chrome' : has(/Safari/) ? 'Safari' : ''
  return { name, kind: browser && system ? `${browser} on ${system}` : browser || system || 'Unknown browser' }
}

type Net = { base?: string; fetch?: typeof fetch }
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((done) => {
  if (signal?.aborted) return done()
  const finish = () => { clearTimeout(t); signal?.removeEventListener('abort', finish); done() }
  const t = setTimeout(finish, ms)
  signal?.addEventListener('abort', finish, { once: true })
})

// One request and all of its answer, given up after a while: a phone that walked out of reach
// would wait for ever.
async function ask(net: Net, path: string, who: string, body: Uint8Array, o: { wait?: number; signal?: AbortSignal } = {}): Promise<{ status: number; bytes: Uint8Array }> {
  const cut = new AbortController()
  const late = setTimeout(() => cut.abort(), o.wait ?? 20e3)
  const stop = () => cut.abort()
  o.signal?.addEventListener('abort', stop, { once: true })
  if (o.signal?.aborted) cut.abort()
  try {
    const res = await (net.fetch ?? fetch)(`${net.base ?? ''}${path}`, { method: 'POST', headers: { [FROM]: who }, body: body as BodyInit, signal: cut.signal, cache: 'no-store' })
    return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) }
  } catch {
    throw new Away(o.signal?.aborted ? 'Stopped.' : AWAY)
  } finally {
    clearTimeout(late)
    o.signal?.removeEventListener('abort', stop)
  }
}

// A damaged answer is no confirmation. Retry the same message id just as for a lost answer.
function read(key: Uint8Array, about: string, bytes: Uint8Array) {
  try { return unpack(unseal(key, about, bytes)) } catch { throw new Away(AWAY) }
}

// Asks to be let in until the computer answers: a yes with this phone's key, a no, or over, when
// the code has run out or someone else had it first. reach: whether the computer can be heard, told
// each time it says to wait. waited: it said so before, to a page that has been loaded again since.
export type Let = { id: string; key: string; pc: string } | 'no' | 'over'
export async function knock(o: Net & { invite: string; secret: string; nonce: string; name: string; kind: string; waited?: boolean; every?: number; reach?(there: boolean): void; signal?: AbortSignal }): Promise<Let> {
  const key = derive(toBytes(o.secret), o.invite, use.invite)
  for (let waited = !!o.waited; ;) {
    if (o.signal?.aborted) throw new Away('Stopped.')
    let slow = 1
    try {
      const a = await ask(o, '/pair', o.invite, seal(key, about.pair(o.invite, 'up'), pack({ nonce: o.nonce, name: o.name, kind: o.kind })), { wait: 8000, signal: o.signal })
      // Too many misses from this address: the computer answers again in a minute.
      if (a.status === 429) slow = 4
      else if (a.status !== 200) return 'over'
      else {
        const { head } = read(key, about.pair(o.invite, 'down'), a.bytes)
        if (typeof head?.id === 'string' && typeof head.key === 'string') return { id: head.id, key: head.key, pc: String(head.pc ?? '') }
        // A no that comes first is a code that was used or has run out, not an answer.
        if (head?.no) return waited ? 'no' : 'over'
        waited = true
        o.reach?.(true)
      }
    } catch (e) {
      if (!(e instanceof Away)) return 'over'
      if (o.signal?.aborted) throw e
      o.reach?.(false)
    }
    await sleep((o.every ?? 1500) * slow, o.signal)
  }
}

// Whether the line is up. why: what ended it, when the computer said so. next: when it is tried again.
export type Reach = { on: boolean; why?: 'off' | 'removed'; next?: number }

type Session = { id: string; key: Uint8Array; n: number }
type Options = Net & {
  phone: { id: string; key: Uint8Array }
  hear(down: Down): void
  reach(r: Reach): void
  // The newest event of a room the page still holds, so that only what came after it is sent.
  after?(room: string): string | undefined
  // How long the line may be silent before it counts as dead, and how long to wait before each new try.
  quiet?: number
  tries?: number[]
}

const TRIES = [300, 1000, 2000, 4000, 8000, 15000]
// Files go in pieces a call can carry.
const PIECE = 2 ** 20

export class Link {
  private session?: Promise<Session>
  private over = false
  private turn = 0
  private cut?: AbortController
  private up = false
  private why?: 'off' | 'removed'
  private room: string | null = null
  // The room the computer has been told this line follows. undefined: not said yet.
  private told?: string | null
  private watching = Promise.resolve()

  constructor(private o: Options) {}

  // Opens the line, or opens it anew at once: the screen is on again, the network is back. A line
  // that was asleep with the phone looks open and is dead, so it is not asked how it feels.
  wake() {
    if (this.over) return
    this.sleep()
    void this.run(this.turn)
  }

  // There is one stream per phone. A hidden tab leaves it for the page on the home screen.
  sleep() {
    if (this.over) return
    this.turn++
    this.cut?.abort()
    this.watching = Promise.resolve()
    this.told = undefined
    this.up = false
    this.o.reach({ on: false, why: this.why })
  }

  stop() {
    this.over = true
    this.up = false
    this.cut?.abort()
  }

  // Whether the computer still knows this phone. It throws Away when it cannot be asked.
  async known(): Promise<boolean> {
    try { await this.open(); return true } catch (e) { if (e instanceof Removed) return false; throw e }
  }

  // The room to follow, null for none. It comes down the line, now or once the line is up.
  async watch(room: string | null) {
    // Even closing and immediately reopening the same room needs a fresh live snapshot.
    if (room !== this.room) this.told = undefined
    this.room = room
    if (!this.up) return
    // Two quick taps must never reach the computer in reverse order. Skip any intermediate room.
    const cut = this.cut
    const tell = async () => {
      if (!this.up || !cut || cut.signal.aborted || this.room !== room || this.told === room) return
      this.told = room
      try {
        await this.send('watch', [room, room ? this.o.after?.(room) : undefined], { signal: cut.signal })
      } catch (e) {
        if (cut.signal.aborted || this.room !== room) return
        this.told = undefined
        if (e instanceof Refused) this.o.hear({ t: 'room', v: null })
        // A request can go missing while the stream itself is fine. A fresh stream asks for the room too.
        else this.wake()
      }
    }
    return this.watching = this.watching.then(tell, tell)
  }

  call<N extends CallName>(name: N, ...args: Parameters<Calls[N]>): Promise<Awaited<ReturnType<Calls[N]>>> {
    return this.send(name, args).then((r) => r.v as Awaited<ReturnType<Calls[N]>>)
  }

  // A change under an id the page keeps, so that sending it again after a lost answer runs it once.
  again<N extends CallName>(id: string, name: N, ...args: Parameters<Calls[N]>): Promise<Awaited<ReturnType<Calls[N]>>> {
    return this.send(name, args, { id }).then((r) => r.v as Awaited<ReturnType<Calls[N]>>)
  }

  // A picture, a video or the computer's screen: what is said about it, and its bytes.
  bytes<N extends 'file' | 'screen'>(name: N, ...args: Parameters<Calls[N]>): Promise<{ v: Awaited<ReturnType<Calls[N]>>; body: Uint8Array }> {
    return this.send(name, args, { wait: 90e3 }) as Promise<{ v: Awaited<ReturnType<Calls[N]>>; body: Uint8Array }>
  }

  // A file to attach, piece by piece. Answers with what send takes for it.
  async put(file: Blob, name: string, o: { sent?(bytes: number): void; signal?: AbortSignal } = {}): Promise<string> {
    const id = newId()
    for (let at = 0, misses = 0; ;) {
      const piece = new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer())
      try {
        const { v } = await this.send('put', [{ id, name, size: file.size, at }], { body: piece, wait: 90e3, signal: o.signal }) as { v: { got: number; file?: string } }
        o.sent?.(v.got)
        if (v.file) return v.file
        if (v.got <= at) throw new Refused('That file did not arrive. Attach it again.')
        at = v.got
        misses = 0
      } catch (e) {
        // A piece that got lost on the way is sent once more; one that arrived twice changes nothing.
        if (!(e instanceof Away) || o.signal?.aborted || ++misses > 3) throw e
        await sleep(1000 * misses, o.signal)
      }
    }
  }

  private async send(name: CallName, args: unknown[], o: { id?: string; body?: Uint8Array; wait?: number; signal?: AbortSignal } = {}): Promise<{ v: unknown; body: Uint8Array }> {
    const id = o.id ?? (CHANGES.includes(name) ? newId() : undefined)
    for (let again = 0; ; again++) {
      const s = await this.open()
      const n = ++s.n
      if (this.over || o.signal?.aborted) throw new Away('Stopped.')
      const body = seal(s.key, about.call(s.id, n, 'up'), pack({ n: name, a: args, ...(id ? { id } : {}) }, o.body))
      let a
      try {
        a = await ask(this.o, '/call', `${s.id}.${n}`, body, o)
        if (a.status === 200) {
          const answer = read(s.key, about.call(s.id, n, 'down'), a.bytes)
          if (answer.head && 'e' in answer.head) throw new Refused(String(answer.head.e))
          return { v: answer.head?.v ?? null, body: answer.body }
        }
      } catch (e) {
        // A lost answer here would lose the draft or create a second room on a second tap.
        if (this.up && !again && e instanceof Away && (name === 'takeback' || name === 'create')) continue
        throw e
      }
      // The app on the computer was started again and knows no session: a new one, the same call.
      if ((a.status === 409 || a.status === 403) && again < 2) { await this.forget(s); continue }
      if (a.status === 413) throw new Refused(said(a.status))
      throw new Away(said(a.status))
    }
  }

  private open(): Promise<Session> {
    return this.session ??= (async () => {
      const { id, key } = this.o.phone
      const r = toText(random(8))
      const a = await ask(this.o, '/open', id, seal(key, about.open(id, 'up'), pack({ r })))
      // Taken off the list, or held with a key that opens nothing there.
      if (a.status === 401 || a.status === 403) throw new Removed('This phone was removed on your PC.')
      if (a.status !== 200) throw new Away(said(a.status))
      const s = String(read(key, about.open(id, 'down', r), a.bytes).head.s)
      return { id: s, key: derive(key, s, use.session), n: 0 }
    })().catch((e) => {
      this.session = undefined
      if (e instanceof Removed) this.end()
      throw e
    })
  }

  private async forget(s: Session) {
    const had = this.session
    if (await had?.catch(() => undefined) === s && this.session === had) this.session = undefined
  }

  private end() {
    if (this.over) return
    this.stop()
    this.up = false
    this.o.reach({ on: false, why: 'removed' })
  }

  // The line for as long as the page lives: opened, read to its end, and opened again after a
  // wait that grows while the computer stays away.
  private async run(turn: number) {
    const mine = () => !this.over && turn === this.turn
    for (let miss = 0; mine(); miss++) {
      const cut = this.cut = new AbortController()
      try { await this.follow(cut, () => { miss = 0 }) }
      catch (e) { if (mine() && e instanceof Removed) return this.end() }
      finally { cut.abort() }
      if (!mine()) return
      this.watching = Promise.resolve()
      this.up = false
      const wait = (this.o.tries ?? TRIES)[Math.min(miss, (this.o.tries ?? TRIES).length - 1)]
      this.o.reach({ on: false, why: this.why, next: Date.now() + wait })
      const rest = this.cut = new AbortController()
      await sleep(wait, rest.signal)
    }
  }

  private async follow(cut: AbortController, heard: () => void) {
    for (let again = 0; ; again++) {
      const s = await this.open()
      if (cut.signal.aborted) return
      const n = ++s.n
      const room = this.room
      const head = room ? { room, after: this.o.after?.(room) } : {}
      const late = setTimeout(() => cut.abort(), 15e3)
      let res: Response
      try {
        res = await (this.o.fetch ?? fetch)(`${this.o.base ?? ''}/stream`, { method: 'POST', headers: { [FROM]: `${s.id}.${n}` }, body: seal(s.key, about.call(s.id, n, 'up'), pack(head)) as BodyInit, signal: cut.signal, cache: 'no-store' })
      } finally { clearTimeout(late) }
      if ((res.status === 409 || res.status === 403) && again < 2) { await this.forget(s); continue }
      if (res.status !== 200 || !res.body) throw new Away(said(res.status))
      const reader = res.body.getReader(), frames = new Frames()
      let i = 0, starting = true, firstRoom = !!room
      let quiet: ReturnType<typeof setTimeout> | undefined
      const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => cut.abort(), this.o.quiet ?? 45e3) }
      alive()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done || cut.signal.aborted) return
          alive()
          for (const f of frames.take(value)) {
            if (cut.signal.aborted) return
            const down = unpack(unseal(s.key, about.frame(s.id, n, i++), f)).head as Down
            // A late watch(null) confirms that we left a room. Only the opening snapshot can
            // mean that the room we asked for is gone.
            if (down.t === 'room') {
              const gone = firstRoom && this.room === room
              firstRoom = false
              if (!down.v && !gone) continue
            }
            this.o.hear(down)
            if (down.t === 'hello' && starting) {
              starting = false
              this.up = true
              this.why = undefined
              this.told = room
              heard()
              this.o.reach({ on: true })
              if (this.room !== room) void this.watch(this.room)
            }
            if (down.t === 'bye') {
              this.why = down.why
              if (down.why === 'removed') throw new Removed('This phone was removed on your PC.')
              return
            }
          }
        }
      } finally {
        clearTimeout(quiet)
        reader.cancel().catch(() => {})
      }
    }
  }
}
