import { apply, type Down, type Found, type PhoneAgent, type PhoneFolder, type PhoneMeta, type PhoneSummary, type Taken } from '../../shared/phone'
import { FILES_ONLY } from '../../shared/pictures'
import { digits, random, toBytes, toText } from '../../shared/seal'
import type { Access, Event, Live, PlanLimits, SubChat, Waiting } from '../../shared/types'
import { arrival, Away, knock, Link, newId, whoAmI, type Reach } from './link'

// What the phone knows of the computer, and what a person can do to it from here. The page draws
// this and nothing else: every frame that comes down the line changes it in one place (heard), and
// every tap goes through one of the methods below.

// A room the phone holds: its events as far as they were sent, and the work in it right now.
// here: whether the computer has answered for it yet, and whether it still exists there.
export type Held = { id: string; meta?: PhoneMeta; events: Event[]; more: boolean; live: Live; subs: Record<string, SubChat>; here: 'loading' | 'yes' | 'gone' }
// A file this phone has put on the computer, by the name send takes for it.
export type Sent = { id: string; name: string }
// A message on its way. It stays until the computer has it, however long the line is down.
export type Pending = { id: string; room: string; text: string; files: Sent[]; access: Access; attempted?: boolean; at: number }

export type State = {
  // start: not looked yet. hello: never let in. knock: waiting for the yes. in: let in.
  // no, over: how a knock ended. removed: taken off the list there. left: forgotten from here.
  stage: 'start' | 'hello' | 'knock' | 'no' | 'over' | 'in' | 'removed' | 'left'
  digits: string
  // While knocking: whether the computer answers at all.
  there: boolean
  // since: when the line went down, 0 while it is up.
  reach: Reach & { since: number }
  // The computer has said what it has at least once.
  told: boolean
  // The page was asleep or the network came back, and the computer has not yet said anything new: what is shown may be old.
  checking: boolean
  pc: string; version: string; phone: { id: string; name: string }; access: Access[]; screen: boolean
  agents: PhoneAgent[]; crew: string[]; rooms: PhoneSummary[]; inbox: Waiting[]; folders: PhoneFolder[]; limits: Record<string, PlanLimits>
  // The room on the screen.
  at: string | null
  held: Record<string, Held>
  outbox: Pending[]
  // Cards and commands answered here, hidden until the computer says the same.
  done: string[]
  stopping: string[]
  mode: Access
  // Text handed to a room's message box: a queued message taken back, or one the computer refused.
  back: { room: string; text: string; files: Sent[]; n: number } | null
  note: { text: string; bad: boolean; n: number } | null
}

const IDLE: Live = { turns: [], runs: [], doing: '', active: null, waiting: false, queued: [] }
export const START: State = {
  stage: 'start', digits: '', there: true, reach: { on: false, since: 0 }, told: false, checking: false,
  pc: '', version: '', phone: { id: '', name: '' }, access: ['plan', 'ask', 'workspace'], screen: false,
  agents: [], crew: [], rooms: [], inbox: [], folders: [], limits: {},
  at: null, held: {}, outbox: [], done: [], stopping: [], mode: 'workspace', back: null, note: null,
}

const fresh = (id: string): Held => ({ id, events: [], more: false, live: IDLE, subs: {}, here: 'loading' })
// A room that stays open for a day grows without end; the oldest part can be asked for again.
const MOST = 600
const kept = (events: Event[]) => (events.length > MOST ? events.slice(-(MOST - 100)) : events)

// One frame from the computer, applied. What is said about a room counts only for the one on the
// screen: any other is asked for anew when it is opened, from the last event the phone has of it.
export function heard(s: State, d: Down): State {
  const room = (id: string, change: (h: Held) => Held): State => {
    const h = s.held[id]
    if (!h || id !== s.at) return s
    const next = change(h)
    if (next === h) return s
    const idle = next.live !== h.live && !next.live.turns.length && !next.live.runs.length && !next.live.hunt
    return { ...s, held: { ...s.held, [id]: next }, stopping: idle && s.stopping.includes(id) ? s.stopping.filter((r) => r !== id) : s.stopping }
  }
  switch (d.t) {
    case 'hello': {
      const { pc, version, phone, access, screen, agents, crew, rooms, inbox, folders, limits } = d.v
      return { ...s, told: true, checking: false, pc, version, phone, access, screen, agents, crew, rooms, inbox, folders, limits, mode: access.includes(s.mode) ? s.mode : access.at(-1) ?? 'plan' }
    }
    case 'agents': return { ...s, agents: d.v }
    case 'rooms': {
      const gone = s.at && s.rooms.some((r) => r.id === s.at) && !d.v.some((r) => r.id === s.at)
      return { ...(gone && s.at ? room(s.at, (h) => ({ ...h, here: 'gone' })) : s), rooms: d.v }
    }
    case 'inbox': return { ...s, inbox: d.v }
    case 'limits': return { ...s, limits: d.v }
    case 'room': {
      const v = d.v
      if (!v) return s.at ? room(s.at, (h) => ({ ...h, here: 'gone' })) : s
      return room(v.meta.id, (h) => {
        // Only what came after the last event the phone has: it goes behind what is there.
        const on = v.after !== undefined && h.events.at(-1)?.id === v.after
        const events = on ? [...h.events, ...v.events.filter((e) => !h.events.some((x) => x.id === e.id))] : v.events
        return { ...h, meta: v.meta, events: kept(events), more: (on ? h.more : v.more) || events.length > MOST, live: v.live, here: 'yes' }
      })
    }
    case 'event': return room(d.room, (h) => {
      if (h.events.some((e) => e.id === d.v.id)) return h
      const events = [...h.events, d.v]
      return { ...h, events: kept(events), more: h.more || events.length > MOST }
    })
    case 'splice': return room(d.room, (h) => {
      const gone = new Set(d.remove)
      const events = [...h.events.filter((e) => !gone.has(e.id)), ...d.add]
      return { ...h, events: kept(events) }
    })
    case 'meta': return room(d.room, (h) => ({ ...h, meta: d.v }))
    case 'live': return room(d.room, (h) => ({ ...h, live: apply(h.live, d.v) }))
    case 'sub': return room(d.room, (h) => ({ ...h, subs: { ...h.subs, [d.v.id]: d.v } }))
    default: return s
  }
}

// What is kept on the phone: in its browser's store, or only for as long as the page lives where
// the browser keeps nothing.
export type Kept = { get(key: string): string | null; set(key: string, value: string | null): void; keys(): string[] }
export function memory(): Kept {
  const all = new Map<string, string>()
  return { get: (k) => all.get(k) ?? null, set: (k, v) => { if (v === null) all.delete(k); else all.set(k, v) }, keys: () => [...all.keys()] }
}

// If writes are blocked or storage is full, this visit still has the latest key and drafts.
// A failed replacement must not leave the previous outbox for the next page to send again.
export function browserStore(get: () => Storage): Kept {
  let s: Storage
  try { s = get(); s.getItem('lb.phone') } catch { return memory() }
  const spare = new Map<string, string | null>()
  return {
    get(k) {
      if (spare.has(k)) return spare.get(k) ?? null
      try { return s.getItem(k) } catch { return null }
    },
    set(k, v) {
      try {
        if (v === null) s.removeItem(k)
        else s.setItem(k, v)
        spare.delete(k)
      } catch {
        spare.set(k, v)
        try { s.removeItem(k) } catch { /* Storage is blocked for this visit. */ }
      }
    },
    keys() {
      const keys = new Set<string>()
      try { for (let i = 0; i < s.length; i++) keys.add(s.key(i) ?? '') } catch { /* Only the spare is readable. */ }
      for (const [k, v] of spare) if (v === null) keys.delete(k); else keys.add(k)
      return [...keys]
    },
  }
}

export type Env = {
  base?: string
  fetch?: typeof fetch
  // kept outlives the page, brief only a reload of it.
  kept: Kept
  brief: Kept
  // What the browser says it is, and how many fingers its screen takes.
  agent: string
  touches: number
  // How often a phone that waits to be let in asks again.
  every?: number
  quiet?: number
  tries?: number[]
}

// by: the code it came with, which an app on the home screen keeps in its address for good.
type Key = { id: string; key: string; pc: string; by?: string }
type Knocking = { invite: string; secret: string; nonce: string; room?: string; waited?: boolean }
type Shown = { url: string; type: string; name: string; size: number }

const read = <T,>(store: Kept, key: string): T | null => { try { return JSON.parse(store.get(key) ?? 'null') as T | null } catch { return null } }
export const reason = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That did not work.')

export class Pc {
  state: State = START
  private link?: Link
  private heardBy = new Set<() => void>()
  private flushing = false
  private sleeping = false
  private misses = 0
  private retry?: ReturnType<typeof setTimeout>
  private stopKnock?: AbortController
  private shown = new Map<string, Promise<Shown>>()
  private notes = 0

  constructor(private env: Env) {
    const mode = env.kept.get('lb.mode')
    const outbox = read<Pending[]>(env.kept, 'lb.outbox')
    const waiting = Array.isArray(outbox) ? outbox.filter((p) => p && typeof p.id === 'string' && typeof p.room === 'string' && typeof p.text === 'string' && Array.isArray(p.files) && START.access.includes(p.access)) : []
    this.state = { ...START, mode: mode === 'plan' || mode === 'ask' ? mode : 'workspace', outbox: waiting }
  }

  subscribe = (f: () => void) => { this.heardBy.add(f); return () => { this.heardBy.delete(f) } }
  private set(patch: Partial<State> | ((s: State) => Partial<State>)) {
    this.state = { ...this.state, ...(typeof patch === 'function' ? patch(this.state) : patch) }
    for (const f of [...this.heardBy]) f()
  }
  private get net() { return { base: this.env.base, fetch: this.env.fetch } }
  private get line() {
    if (!this.link) throw new Away('This phone is not let in.')
    return this.link
  }
  private get ready() {
    if (!this.state.reach.on) throw new Away('Not connected to your PC.')
    return this.line
  }

  // A short line for the person, shown for a moment.
  say(text: string, bad = false) { this.set({ note: { text, bad, n: ++this.notes } }) }
  private failed = (e: unknown) => { this.say(e instanceof Away ? 'Not connected to your PC. That was not sent.' : reason(e), true) }

  // The page has opened. hash is what stood behind # in its address: a code, or nothing.
  async start(hash: string) {
    const came = arrival(hash)
    const saved = read<Key>(this.env.kept, 'lb.phone')
    const key = saved && arrival(`#p=${saved.id}.${saved.key}`) ? saved : null
    const waiting = read<Knocking>(this.env.brief, 'lb.knock')
    if (came) {
      if (waiting?.invite === came.invite && waiting.secret === came.secret && waiting.nonce) return this.knock(waiting)
      if (key?.by === came.invite) return this.enter(came.room)
      // A phone that is let in already needs no second yes, wherever the code was shown.
      const known = key && await new Link({ ...this.net, phone: { id: key.id, key: toBytes(key.key) }, hear: () => {}, reach: () => {} }).known().catch(() => false)
      if (known) return this.enter(came.room)
      return this.knock({ ...came, nonce: toText(random(16)) })
    }
    // The page was loaded again while it waited for the yes.
    if (waiting?.nonce && arrival(`#p=${waiting.invite}.${waiting.secret}`)) return this.knock(waiting)
    if (key?.id && key.key) return this.enter(this.env.brief.get('lb.at') ?? undefined)
    this.set({ stage: 'hello' })
  }

  private keep(key: Key) {
    const was = read<Key>(this.env.kept, 'lb.phone')
    if (was?.id !== key.id || was.key !== key.key) this.clear()
    this.env.kept.set('lb.phone', JSON.stringify(key))
    this.env.brief.set('lb.knock', null)
  }

  // Nothing waiting on this phone belongs to a later pairing, even at the same address.
  private clear() {
    clearTimeout(this.retry)
    this.link?.stop()
    this.link = undefined
    for (const picture of this.shown.values()) picture.then((s) => URL.revokeObjectURL(s.url), () => {})
    this.shown.clear()
    const { kept, brief } = this.env
    for (const k of kept.keys()) if (/^lb\.(?:draft\.|files\.|phone$|outbox$|mode$)/.test(k)) kept.set(k, null)
    brief.set('lb.at', null)
    brief.set('lb.knock', null)
    this.set(START)
  }

  private async knock(k: Knocking) {
    this.env.brief.set('lb.knock', JSON.stringify(k))
    this.set({ stage: 'knock', digits: digits(toBytes(k.secret), k.nonce), there: true })
    const stop = this.stopKnock = new AbortController()
    try {
      const got = await knock({
        ...this.net, ...k, ...whoAmI(this.env.agent, this.env.touches), every: this.env.every, signal: stop.signal,
        reach: (there) => {
          if (there !== this.state.there) this.set({ there })
          if (there && !k.waited) { k.waited = true; this.env.brief.set('lb.knock', JSON.stringify(k)) }
        },
      })
      this.env.brief.set('lb.knock', null)
      if (got === 'no' || got === 'over') return this.set({ stage: got })
      this.keep({ ...got, by: k.invite })
      this.enter(k.room)
    } catch (e) {
      if (!stop.signal.aborted) throw e
    }
  }

  private enter(room?: string) {
    const key = read<Key>(this.env.kept, 'lb.phone')!
    this.link = new Link({
      ...this.net, phone: { id: key.id, key: toBytes(key.key) }, quiet: this.env.quiet, tries: this.env.tries,
      hear: (d) => this.set(heard(this.state, d)),
      reach: (r) => this.reached(r),
      after: (id) => this.state.held[id]?.events.at(-1)?.id,
    })
    this.set({ stage: 'in', pc: key.pc, reach: { on: false, since: Date.now() } })
    if (room) this.open(room)
    if (!this.sleeping) this.link.wake()
  }

  private reached(r: Reach) {
    if (r.why === 'removed') {
      this.clear()
      return this.set({ stage: 'removed', checking: false, reach: { on: false, why: 'removed', since: Date.now() } })
    }
    this.set((s) => ({ reach: { ...r, since: r.on ? 0 : s.reach.since || Date.now() } }))
    if (r.on) {
      this.prune()
      void this.flush()
    }
  }

  // The screen is on again, or the network is back: a new line at once.
  wake() {
    this.sleeping = false
    if (this.state.stage !== 'in') return
    // The time away does not count as time without a line: "not connected" is said after a try.
    this.set((s) => ({ ...(s.told && !s.checking ? { checking: true } : {}), ...(s.reach.on ? {} : { reach: { ...s.reach, since: Date.now() } }) }))
    this.link?.wake()
  }
  sleep() {
    this.sleeping = true
    clearTimeout(this.retry)
    if (this.state.stage === 'in' && this.state.told && !this.state.checking) this.set({ checking: true })
    this.link?.sleep()
  }
  end() { clearTimeout(this.retry); this.stopKnock?.abort(); this.link?.stop(); this.link = undefined }

  open(room: string) {
    if (this.state.at === room) return
    this.env.brief.set('lb.at', room)
    this.set((s) => {
      // The last few rooms stay as they were, so going back to one shows it at once.
      const others = Object.entries(s.held).filter(([id]) => id !== room).slice(-3)
      return { at: room, held: { ...Object.fromEntries(others), [room]: Object.hasOwn(s.held, room) ? s.held[room] : fresh(room) } }
    })
    void this.link?.watch(room)
  }

  close() {
    const room = this.state.at
    if (!room) return
    this.env.brief.set('lb.at', null)
    // What was at work in it is not followed any more, so it is not shown as if it were.
    this.set((s) => ({ at: null, held: s.held[room] ? { ...s.held, [room]: { ...s.held[room], live: IDLE } } : s.held }))
    void this.link?.watch(null)
  }

  async earlier(room: string) {
    const first = this.state.held[room]?.events[0]
    if (!first) return
    const r = await this.line.call('earlier', room, first.id)
    this.set((s) => {
      const h = s.held[room]
      if (!h || h.events[0]?.id !== first.id) return {}
      return { held: { ...s.held, [room]: { ...h, events: [...r.events.filter((e) => !h.events.some((x) => x.id === e.id)), ...h.events], more: r.more } } }
    })
  }

  setMode(mode: Access) {
    if (!this.state.access.includes(mode)) return
    this.env.kept.set('lb.mode', mode)
    this.set({ mode })
  }

  // What was typed in a room and not sent yet.
  draft(room: string) { return this.env.kept.get(`lb.draft.${room}`) ?? '' }
  saveDraft(room: string, text: string) {
    if (this.state.stage === 'in') this.env.kept.set(`lb.draft.${room}`, text || null)
  }
  draftFiles(room: string) {
    const files = read<Sent[]>(this.env.kept, `lb.files.${room}`)
    return Array.isArray(files) ? files.filter((f) => f && typeof f.id === 'string' && typeof f.name === 'string') : []
  }
  saveDraftFiles(room: string, files: Sent[]) {
    if (this.state.stage === 'in') this.env.kept.set(`lb.files.${room}`, files.length ? JSON.stringify(files) : null)
  }
  // Drafts of rooms that are gone go with them.
  private prune() {
    if (!this.state.told) return
    const known = new Set(this.state.rooms.map((r) => r.id))
    for (const key of this.env.kept.keys()) {
      const room = key.match(/^lb\.(?:draft|files)\.(.+)$/)?.[1]
      if (room && room !== 'new' && !known.has(room)) this.env.kept.set(key, null)
    }
  }

  // Words that come back to a room's message box go in front of what stands there. The box on the
  // screen takes them itself, with what is typed in it this moment; for any other room they join
  // its draft.
  private handBack(room: string, text: string, files: Sent[] = []) {
    if (this.state.stage !== 'in') return
    if (this.state.at !== room) {
      const now = this.draft(room)
      if (text) this.saveDraft(room, now.trim() ? `${text}\n\n${now}` : text)
      if (files.length) this.saveDraftFiles(room, [...files, ...this.draftFiles(room)])
      return
    }
    this.set((s) => ({ back: { room, text, files, n: (s.back?.n ?? 0) + 1 } }))
  }

  // A message for a room. It is kept until the computer has it, and sent once however often it
  // takes: with no line it waits, and goes when the line is back.
  send(room: string, text: string, files: Sent[] = [], now = false): boolean {
    const said = text.trim() ? text : files.length ? FILES_ONLY : ''
    if (!said || this.state.stage !== 'in') return false
    // Holding Send interrupts work, so like Stop it must never wait for the connection to return.
    if (now) {
      if (!this.state.reach.on || this.state.outbox.length) {
        this.say('Wait until your PC is connected and the earlier messages have arrived.', true)
        return false
      }
      this.ready.call('send', room, said, { access: this.state.mode, files: files.map((f) => f.id), now: true }).catch((e) => {
        this.handBack(room, text, files)
        this.say(e instanceof Away ? 'Could not confirm Send now. Check the room before trying again.' : reason(e), true)
      })
      return true
    }
    const p: Pending = { id: newId(), room, text: said, files, access: this.state.mode, at: Date.now() }
    this.set((s) => ({ outbox: [...s.outbox, p] }))
    this.saveOutbox()
    void this.flush()
    return true
  }

  private saveOutbox() { this.env.kept.set('lb.outbox', this.state.outbox.length ? JSON.stringify(this.state.outbox) : null) }

  // A message that waits, taken out again: back into its room's message box.
  unsend(id: string) {
    const p = this.state.outbox.find((x) => x.id === id)
    if (!p || p.attempted) return
    this.set((s) => ({ outbox: s.outbox.filter((x) => x.id !== id) }))
    this.saveOutbox()
    this.handBack(p.room, p.text === FILES_ONLY ? '' : p.text, p.files)
  }

  // Sends what waits, in the order it was written. It stops at the first one that does not get
  // through and goes on from there when the line is back, or after a wait that grows: one answer
  // can get lost on a line that is otherwise up.
  private async flush() {
    if (this.flushing || !this.link || !this.state.reach.on) return
    this.flushing = true
    clearTimeout(this.retry)
    try {
      for (let p = this.state.outbox[0]; p && this.link && this.state.reach.on; p = this.state.outbox[0]) {
        // After the first try, a lost reply and an undelivered message look alike. Only a
        // confirmation under this same id can say whether the message made it.
        if (!p.attempted) {
          this.set((s) => ({ outbox: s.outbox.map((x) => x === p ? { ...x, attempted: true } : x) }))
          this.saveOutbox()
        }
        try {
          await this.link.again(p.id, 'send', p.room, p.text, { access: p.access, ...(p.files.length ? { files: p.files.map((f) => f.id) } : {}) })
          this.misses = 0
        } catch (e) {
          if (!this.link) return
          if (e instanceof Away) {
            if (!this.state.reach.on) return
            const waits = this.env.tries ?? [1000, 2000, 4000, 8000, 15000]
            this.retry = setTimeout(() => void this.flush(), waits[Math.min(this.misses++, waits.length - 1)])
            return
          }
          // The computer will not take it: back to where it can be changed, with the reason.
          if (this.state.outbox.some((x) => x.id === p.id)) this.handBack(p.room, p.text === FILES_ONLY ? '' : p.text, p.files)
          this.say(reason(e), true)
        }
        this.set((s) => ({ outbox: s.outbox.filter((x) => x.id !== p.id) }))
        this.saveOutbox()
      }
    } finally { this.flushing = false }
  }

  private settle(id: string, undo = false) { this.set((s) => ({ done: undo ? s.done.filter((x) => x !== id) : [...s.done.filter((x) => x !== id), id].slice(-60) })) }

  // The answer to a command that waits. It goes now or not at all: a yes that arrives later, when
  // nobody is looking, is no yes.
  async answer(room: string, run: string, say: 'once' | 'deny') {
    this.settle(run)
    try {
      if (!await this.ready.call('answer', room, run, say, this.state.mode)) this.say('That was answered already.')
    } catch (e) {
      this.settle(run, true)
      this.failed(e)
    }
  }

  // option: its place on the card, -1 for "You decide".
  async decide(room: string, card: string, option: number) {
    this.settle(card)
    try {
      if (!await this.ready.call('decide', room, card, option, this.state.mode)) this.say('That was answered already.')
    } catch (e) {
      this.settle(card, true)
      this.failed(e)
    }
  }

  // The answer in one's own words, to this card and no other. Like every answer it goes now or not
  // at all: false leaves the words where they were typed.
  async reply(room: string, card: string, text: string, files: Sent[] = []): Promise<boolean> {
    try {
      if (await this.ready.call('decide', room, card, -1, this.state.mode, { text, files: files.map((f) => f.id) })) { this.settle(card); return true }
      this.settle(card)
      this.say('That was answered already. Your words are still in the box.', true)
    } catch (e) { this.failed(e) }
    return false
  }

  private restore(room: string, list: Taken[]) {
    if (!list.length || this.state.stage !== 'in') return
    // A message taken back never gains access in the box.
    const modes = this.state.access
    for (const q of list) if (q.access && modes.includes(q.access) && modes.indexOf(q.access) < modes.indexOf(this.state.mode)) this.setMode(q.access)
    const text = list.flatMap((q) => q.text && q.text !== FILES_ONLY ? [q.text] : []).join('\n\n')
    this.handBack(room, text, list.flatMap((q) => q.files))
  }

  // The computer stops the room and hands back this phone's messages in one go. Nothing in
  // the queue can start between the two.
  async stop(room: string) {
    if (this.state.stopping.includes(room)) return
    this.set((s) => ({ stopping: [...s.stopping.filter((r) => r !== room), room] }))
    try {
      const back = await this.ready.call('stop', room)
      if (back) this.restore(room, back)
    } catch (e) {
      this.set((s) => ({ stopping: s.stopping.filter((r) => r !== room) }))
      if (e instanceof Away) this.say('Could not confirm Stop. Check the room before trying again.', true)
      else this.failed(e)
    }
  }

  async sendNow(room: string, queued: string) { try { await this.ready.call('sendnow', room, queued, this.state.mode) } catch (e) { this.failed(e) } }
  async unqueue(room: string, queued: string) { try { await this.ready.call('unqueue', room, queued) } catch (e) { this.failed(e) } }
  async takeBack(room: string, queued: string) {
    try {
      const got = await this.ready.call('takeback', room, queued)
      if (got) this.restore(room, [got])
    } catch (e) {
      this.failed(e)
    }
  }

  // A new room, with what it is for as its first message. Answers with the room.
  async create(text: string, how: { crew?: string[]; folder?: string; access?: Access; files?: string[] }) {
    return this.ready.call('create', text, how)
  }

  search(text: string): Promise<Found[]> { return this.line.call('search', text) }
  sub(room: string, id: string) { return this.line.call('sub', room, id) }
  changes(room: string, event: string) { return this.line.call('changes', room, event) }
  put(file: Blob, name: string, o: { sent?(bytes: number): void; signal?: AbortSignal }) { return this.line.put(file, name, o) }

  async rename(name: string) {
    await this.line.call('name', name)
    // The computer keeps a name on one line, forty letters at most.
    this.set((s) => ({ phone: { ...s.phone, name: name.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 40) || s.phone.name } }))
  }

  // Off the computer's list and gone from this phone.
  async leave() {
    await this.ready.call('leave')
    this.clear()
    this.set({ stage: 'left' })
  }

  // A picture or a video the room shows, as an address this page can draw from. wide: the width a
  // picture is wanted in. They are kept for as long as the page is open, the last sixty of them.
  picture(room: string, path: string, wide?: number): Promise<Shown> {
    const key = `${room}|${path}|${wide ?? ''}`
    const had = this.shown.get(key)
    if (had) return had
    const got = this.line.bytes('file', room, path, wide).then(({ v, body }) => ({ url: URL.createObjectURL(new Blob([body as BlobPart], { type: v.type })), type: v.type, name: v.name, size: v.size }))
    this.shown.set(key, got)
    got.catch(() => { if (this.shown.get(key) === got) this.shown.delete(key) })
    if (this.shown.size > 60) {
      const [old, gone] = this.shown.entries().next().value!
      this.shown.delete(old)
      gone.then((s) => URL.revokeObjectURL(s.url), () => {})
    }
    return got
  }

  // The computer's screen as it is now.
  async screen(): Promise<{ url: string; at: number }> {
    const { v, body } = await this.line.bytes('screen')
    return { url: URL.createObjectURL(new Blob([body as BlobPart], { type: v.type })), at: Date.now() }
  }

  // A code for this page's app on the home screen, which starts with a store of its own and has
  // to be let in like any phone.
  async code(): Promise<string> { return this.ready.call('code') }
  // A file taken off a message again.
  drop(file: string) { if (this.state.reach.on) this.line.call('drop', [file]).catch(() => {}) }
}

export type { PhoneAgent, PhoneFolder, PhoneMeta, PhoneSummary }
