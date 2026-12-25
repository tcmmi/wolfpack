import { join } from 'node:path'
import { PORT, type PhonePatch, type PhoneStatus, type Way } from '../../shared/phone'
import type { Event, Live, RoomMeta, SubChat } from '../../shared/types'
import type { Cipher, Store } from '../store'
import { agents, inbox, Refused, summaries, Uploads, type Host } from './calls'
import { blocked, homes, tailscale, type Tail } from './net'
import { Invite, Phones } from './phones'
import { PhoneServer, type Page } from './server'
import { light, limitsFor, metaFor, subFor } from './view'

// Wolfpack on a phone, as Settings turns it on: where it listens, the code on the screen, the
// phone that waits to be let in, and the phones that were.

export type Hooks = {
  store: Store
  cipher: Cipher
  host: Omit<Host, 'most'>
  page(): Page
  emit(status: PhoneStatus): void
  // Keeps the computer awake, and the app in the notification area once its windows are closed.
  awake(on: boolean): void
  tray(on: boolean): void
  // A phone waits for a yes: a window comes to the front for it.
  asks(name: string): void
  // Tests listen on this computer alone, so no firewall asks anyone about them.
  loopback?: boolean
  tail?(): Promise<Tail>
}

export class PhoneAccess {
  readonly phones: Phones
  private server: PhoneServer
  private uploads!: Uploads
  private ways: Way[] = []
  // by: the phone that asked for the code itself, for its app on the home screen.
  private invited?: Invite & { way: Way['id']; url: string; by?: string }
  private answers = new Map<string, Invite>()
  private tail: Tail = { state: 'missing' }
  private error?: string
  private looking?: NodeJS.Timeout
  private rooms?: NodeJS.Timeout
  private turn = 0

  constructor(private o: Hooks) {
    this.phones = new Phones(join(o.store.dir, 'phones.json'), o.cipher)
    this.server = new PhoneServer({
      host: { ...o.host, most: () => this.most }, phones: this.phones, uploads: this.uploads = new Uploads(join(o.store.dir, 'attachments')), page: o.page,
      code: (id) => this.code(id),
      invite: (id) => {
        if (this.invited?.id === id) return this.invited
        const past = this.answers.get(id)
        return past?.collecting ? past : undefined
      },
      changed: () => this.changed(), gone: (id) => this.remove(id),
    })
  }

  private get conf() { return this.o.store.settings.phone ?? { on: false } }
  private get most(): PhoneStatus['access'] { const a = this.conf.access; return a === 'plan' || a === 'ask' ? a : 'workspace' }
  private save(patch: Partial<typeof this.conf>) { this.o.store.saveSettings({ phone: { ...this.conf, ...patch } }) }

  status(): PhoneStatus {
    const all = this.o.loopback ? [] : homes()
    const here = this.ways.find((w) => w.id === 'home')?.address
    const i = this.invited && !this.invited.over ? this.invited : undefined
    const code = i && !i.asking && !i.by ? i : undefined
    return {
      on: this.conf.on, error: this.error, access: this.most, awake: this.conf.awake !== false, screen: this.conf.screen === true, home: this.conf.home !== false, ways: this.ways, others: all.filter((a) => a.address !== here), tailscale: this.tail.state,
      invite: code && { way: code.way, url: code.url, until: code.until }, asking: this.invited?.late ? undefined : this.invited?.asking,
      phones: this.phones.list().map((p) => ({ id: p.id, name: p.name, kind: p.kind, added: p.added, seen: p.seen, here: this.server.here(p.id) })),
    }
  }
  private changed() { this.o.emit(this.status()) }

  async start() {
    if (this.conf.on) await this.open()
  }

  // Opens on the home address and on Tailscale's, where there is one. Called again when the
  // computer moved to another network: what still stands is left alone, so no phone loses its line.
  private async open() {
    const turn = ++this.turn
    const tail = this.o.loopback ? await (this.o.tail?.() ?? { state: 'missing' as const }) : await (this.o.tail ?? tailscale)()
    if (turn !== this.turn || !this.conf.on) return
    const before = JSON.stringify([this.ways, this.error, this.tail])
    this.tail = tail
    const all = this.o.loopback ? [{ address: '127.0.0.1', name: 'This computer' }] : homes()
    const home = this.conf.home === false ? undefined : all.find((a) => a.address === this.conf.address) ?? all[0]
    const wanted = [
      ...(home ? [{ id: 'home' as const, address: home.address, name: home.name }] : []),
      ...(!this.o.loopback && tail.state === 'on' && tail.address ? [{ id: 'tailscale' as const, address: tail.address, name: 'Tailscale' }] : []),
    ]
    let error = wanted.length ? undefined : this.conf.home === false ? 'Phones reach this PC over Tailscale only, and Tailscale is not running.' : 'This computer is not in a network right now.'
    const ways: Way[] = []
    for (const had of this.ways) if (!wanted.some((w) => w.id === had.id && w.address === had.address)) this.server.close(had.id)
    for (const w of wanted) {
      const had = this.ways.find((x) => x.id === w.id && x.address === w.address)
      if (had) { ways.push({ ...had, name: w.name }); continue }
      try {
        const port = await this.server.listen(w.id, w.address, this.conf.port ?? PORT)
        if (turn !== this.turn || !this.conf.on) return this.server.close(w.id)
        if (w.id === 'home' && port !== this.conf.port && !this.o.loopback) this.save({ port })
        ways.push({ ...w, url: `http://${w.address}:${port}` })
      } catch (e) { error = `The page for the phone could not start: ${(e as Error).message}` }
    }
    this.ways = ways
    const code = this.invited
    if (code && !ways.some((w) => w.id === code.way && code.url.startsWith(w.url + '/'))) this.invited = undefined
    this.error = ways.length ? undefined : error
    this.o.awake(this.conf.awake !== false && ways.length > 0)
    this.o.tray(true)
    clearInterval(this.looking)
    if (!this.o.loopback) { this.looking = setInterval(() => { this.uploads.sweep(); void this.open() }, 30e3); this.looking.unref() }
    if (JSON.stringify([this.ways, this.error, this.tail]) !== before) this.changed()
  }

  // quitting: what a phone queued stays written down with the rest, for the next start to look at.
  private shut(quitting = false) {
    this.turn++
    clearInterval(this.looking)
    this.invited = undefined
    this.answers.clear()
    // What a phone queued while it could still talk goes back to the computer, never on without it.
    if (!quitting) this.o.host.engine.revokePhone()
    this.server.stop()
    this.ways = []
    this.error = undefined
    this.o.awake(false)
    this.o.tray(false)
  }

  // Closing the app. The setting stays, so the next start opens again.
  stop() { this.shut(true) }
  knows(id: string) { return this.conf.on && !!this.phones.get(id) }

  async set(patch: PhonePatch): Promise<PhoneStatus> {
    const was = JSON.stringify([this.most, this.conf.screen])
    const on = typeof patch.on === 'boolean' ? patch.on : this.conf.on
    this.save({
      on,
      ...(patch.access === 'plan' || patch.access === 'ask' || patch.access === 'workspace' ? { access: patch.access } : {}),
      ...(typeof patch.awake === 'boolean' ? { awake: patch.awake } : {}),
      ...(typeof patch.screen === 'boolean' ? { screen: patch.screen } : {}),
      ...(typeof patch.home === 'boolean' ? { home: patch.home } : {}),
      ...(typeof patch.address === 'string' && homes().some((a) => a.address === patch.address) ? { address: patch.address } : {}),
    })
    if (was !== JSON.stringify([this.most, this.conf.screen]) && on) this.server.refresh()
    if (on) await this.open()
    else this.shut()
    this.changed()
    return this.status()
  }

  // A new code, which ends the one before. room: where the phone should land.
  async invite(way: unknown, room?: unknown): Promise<PhoneStatus> {
    // A refresh requested just before Turn off or a scan must never undo that decision.
    if (!this.conf.on || this.status().asking) return this.status()
    const w = this.ways.find((x) => x.id === way)
    if (!w) return this.status()
    this.issue(w, typeof room === 'string' && this.o.store.room(room) ? `&r=${room}` : '')
    return this.status()
  }

  private issue(w: Way, to = '', by?: string) {
    const i = new Invite(this.o.host.pc, () => { if (this.invited?.asking) this.o.asks(this.invited.asking.name); this.changed() })
    const hash = `#p=${i.id}.${i.secret}${to}`
    this.invited = Object.assign(i, { way: w.id, url: `${w.url}/${hash}`, by })
    // The sheet shows that a code is over without having to ask, and the card that a phone nobody
    // answered has been turned away.
    for (const at of [i.until, i.last]) setTimeout(() => { if (this.invited === i) this.changed() }, at - Date.now() + 500).unref()
    this.changed()
    return hash
  }

  // An app on an iPhone's home screen starts with a store of its own and knows no key. The phone it
  // is made on may ask for a code for it, which lets nobody in without a yes here. One that stands
  // on this screen for somebody else is left alone.
  private code(phone: string) {
    const i = this.invited, w = this.ways[0]
    if (!w || i?.asking || (i && !i.over && i.by !== phone)) throw new Refused('Your PC is letting another phone in right now. Try again in a moment.')
    return this.issue(w, '', phone)
  }

  uninvite(url?: unknown) {
    if (!this.invited || this.invited.asking || (url !== undefined && this.invited.url !== url)) return
    this.invited = undefined
    this.changed()
  }

  // The person's answer to "Let this phone in?".
  let(id: unknown, yes: unknown) {
    const i = this.invited
    if (!i?.asking || i.late || i.asking.id !== id) return
    i.say(yes === true ? this.phones.add(i.asking.name, i.asking.kind) : null)
    this.invited = undefined
    this.answers.set(i.id, i)
    setTimeout(() => this.answers.delete(i.id), 60e3).unref()
    this.changed()
  }

  rename(id: unknown, name: unknown) {
    this.phones.rename(String(id), String(name ?? ''))
    this.server.refresh(String(id))
    this.changed()
  }
  remove(id: unknown) {
    for (const [key, i] of this.answers) if (i.givenTo?.id === id) this.answers.delete(key)
    this.o.host.engine.revokePhone(String(id))
    this.phones.remove(String(id))
    this.server.drop(String(id))
    this.changed()
  }
  async check() { return { blocked: this.o.loopback ? false : await blocked() } }

  // What the windows are told is told to the phones too, as far as it is meant for them.
  tell(channel: string, value: unknown) {
    if (!this.server.busy) return
    const h = this.o.host
    if (channel === 'settings') this.server.refresh()
    else if (channel === 'room:event') {
      const { room, event } = value as { room: string; event: Event }
      this.server.tellRoom(room, { t: 'event', room, v: light(event, h.store.room(room)?.workspace ?? '') })
    } else if (channel === 'room:splice') {
      const { room, remove, add } = value as { room: string; remove: string[]; add: Event[] }
      const workspace = h.store.room(room)?.workspace ?? ''
      this.server.tellRoom(room, { t: 'splice', room, remove, add: add.map((e) => light(e, workspace)) })
    } else if (channel === 'room:live') this.server.live((value as { room: string; live: Live }).room)
    else if (channel === 'room:sub') {
      const { room, chats } = value as { room: string; chats: SubChat[] }
      for (const chat of chats) this.server.tellRoom(room, { t: 'sub', room, v: subFor(chat, h.store.room(room)?.workspace ?? '') })
    } else if (channel === 'room:meta') {
      const meta = value as RoomMeta | undefined
      if (meta) this.server.tellRoom(meta.id, { t: 'meta', room: meta.id, v: metaFor(meta) })
    } else if (channel === 'agents') this.server.tell({ t: 'agents', v: agents({ ...h, most: () => this.most }) })
    else if (channel === 'limits') this.server.tell({ t: 'limits', v: limitsFor(h.limits()) })
    else if (channel === 'rooms' && !this.rooms) {
      // The list changes with every step an agent takes; a phone gets it twice a second at most.
      this.rooms = setTimeout(() => {
        this.rooms = undefined
        this.server.tell({ t: 'rooms', v: summaries({ ...h, most: () => this.most }) })
        this.server.tell({ t: 'inbox', v: inbox({ ...h, most: () => this.most }) })
      }, 500)
      this.rooms.unref()
    }
  }
}

type Handle = (channel: string, fn: (...args: any[]) => unknown) => void
export function wirePhone(h: Handle, phone: PhoneAccess) {
  h('phone', () => phone.status())
  h('phone:set', (patch: PhonePatch) => phone.set(patch ?? {}))
  h('phone:invite', (way: unknown, room?: unknown) => phone.invite(way, room))
  h('phone:uninvite', (url?: unknown) => phone.uninvite(url))
  h('phone:let', (id: unknown, yes: unknown) => phone.let(id, yes))
  h('phone:rename', (id: unknown, name: unknown) => phone.rename(id, name))
  h('phone:remove', (id: unknown) => phone.remove(id))
  h('phone:check', () => phone.check())
}
