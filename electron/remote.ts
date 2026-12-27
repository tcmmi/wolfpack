import { randomInt } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { askedWith, isSetup, openNeeds, standing } from '../shared/needs'
import { phoneAccess } from '../shared/phone'
import { afar } from '../shared/setup'
import type { Access, DecideAction } from '../shared/types'
import type { Picture } from './hands'
import type { Engine } from './room/engine'
import type { Answer } from './shell'
import type { Store } from './store'

type Hooks = {
  emit(channel: string, payload: unknown): void
  defaults(): { crew: string[]; workspace: string }
  // The screen of the PC as it is now. Missing where agents cannot work the PC, or may not.
  screen?(): Promise<Picture> | undefined
}

type Msg = { message_id: number; chat: { id: number; type?: string; first_name?: string; username?: string }; text?: string }
type Update = { update_id: number; message?: Msg; callback_query?: { id: string; data?: string; message?: Msg } }

export type RemoteStatus = { on: boolean; token: boolean; paired: boolean; name?: string; bot?: string; code: string; error?: string }

const LIMIT = 3800
const clip = (s: string) => (s.length > LIMIT ? s.slice(0, LIMIT).replace(/\s+\S*$/, '') + ' …' : s)
// The phone page's rules hold here too (phone/calls.ts): a choice that runs something by itself, a
// command, a flow or another try, is made on the computer, and so is every command typed with !.
const computer = (o: { action: DecideAction }) => o.action.type === 'run' || o.action.type === 'flow' || o.action.type === 'retry'
const COMMANDS = 'Commands run on the computer only. Ask an agent instead.'

// Wolfpack from a phone, through a Telegram bot the person makes with @BotFather. Only the one
// chat that sent the pairing code shown in Settings is listened to; everything else is ignored.
export class Remote {
  private running = false
  private abort: AbortController | null = null
  private offset = 0
  private room: string | null = null
  private code = String(randomInt(100000, 999999))
  private tries = 0
  private bot = ''
  private error = ''

  constructor(private store: Store, private engine: Engine, private hooks: Hooks) {}

  private get token() { return this.store.keys().telegram ?? '' }
  private get conf() { return this.store.settings.remote ?? { on: false } }

  status(): RemoteStatus {
    return { on: this.conf.on, token: !!this.token, paired: !!this.conf.chat, name: this.conf.name, bot: this.bot || undefined, code: this.code, error: this.error || undefined }
  }

  private changed() {
    this.hooks.emit('remote', this.status())
  }

  private async api<T = unknown>(method: string, body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const res = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
    })
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string }
    if (!json.ok) throw new Error(json.description || `Telegram answered ${res.status}`)
    return json.result as T
  }

  async start() {
    this.stop()
    if (!this.conf.on || !this.token) return this.changed()
    try {
      const me = await this.api<{ username: string }>('getMe')
      this.bot = me.username
      this.error = ''
    } catch (e) {
      this.error = (e as Error).message
      return this.changed()
    }
    this.running = true
    this.offset = this.saved()
    this.changed()
    this.loop(++this.round)
  }

  stop() {
    this.running = false
    this.abort?.abort()
    this.abort = null
  }

  // From Settings. The mode is checked here, where it comes in, as a phone's is: never Full access.
  async set(patch: { on?: unknown; access?: unknown; token?: unknown }) {
    if (typeof patch.token === 'string') this.store.setKey('telegram', patch.token.trim())
    const access = patch.access === 'plan' || patch.access === 'ask' || patch.access === 'workspace' ? patch.access : undefined
    this.store.saveSettings({ remote: { ...this.conf, ...(typeof patch.on === 'boolean' ? { on: patch.on } : {}), ...(access ? { access } : {}) } })
    await this.start()
    return this.status()
  }

  unpair() {
    this.store.saveSettings({ remote: { on: this.conf.on, access: this.conf.access } })
    this.code = String(randomInt(100000, 999999))
    this.tries = 0
    this.changed()
  }

  // Telegram only forgets an update once the next poll passes its offset, so the offset is kept on
  // disk: a restart would otherwise run the last message from the phone a second time. It is
  // kept per bot, since update numbers mean nothing to a different one.
  private get offsetFile() { return join(this.store.dir, 'telegram-offset.json') }
  private saved() {
    try {
      const o = JSON.parse(readFileSync(this.offsetFile, 'utf8'))
      return o.bot === this.token.split(':')[0] && Number.isInteger(o.offset) ? o.offset : 0
    } catch {
      return 0
    }
  }

  // Each start is a new round. A loop from an earlier one, still in its wait after an error or
  // busy with a message, ends itself instead of polling beside the new one.
  private round = 0
  private async loop(round: number) {
    while (this.running && round === this.round) {
      this.abort = new AbortController()
      try {
        const updates = await this.api<Update[]>('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, this.abort.signal)
        if (this.error) { this.error = ''; this.changed() }
        for (const u of updates) {
          this.offset = u.update_id + 1
          // Saved before handling: a crash halfway should drop the message, not repeat it.
          try { writeFileSync(this.offsetFile, JSON.stringify({ bot: this.token.split(':')[0], offset: this.offset })) } catch {}
          await this.handle(u).catch((e) => this.reply(u.message?.chat.id ?? u.callback_query?.message?.chat.id, `Something broke: ${(e as Error).message}`))
        }
      } catch (e) {
        if (!this.running || round !== this.round) return
        this.error = (e as Error).message
        this.changed()
        await new Promise((r) => setTimeout(r, 8000))
      }
    }
  }

  private reply(chat: number | undefined, text: string, buttons?: { text: string; data: string }[][]) {
    if (!chat) return Promise.resolve()
    return this.api('sendMessage', {
      chat_id: chat, text: clip(text), disable_web_page_preview: true,
      ...(buttons ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } } : {}),
    }).catch(() => {})
  }

  private async photo(chat: number, p: Picture) {
    const form = new FormData()
    form.set('chat_id', String(chat))
    form.set('document', new Blob([Buffer.from(p.data, 'base64')], { type: p.type }), p.type === 'image/jpeg' ? 'screen.jpg' : 'screen.png')
    const res = await fetch(`https://api.telegram.org/bot${this.token}/sendDocument`, { method: 'POST', body: form })
    if (!res.ok) throw new Error(`Telegram answered ${res.status}`)
  }

  private current() {
    const rooms = this.engine.summaries()
    if (this.room && rooms.some((r) => r.id === this.room)) return this.room
    return (this.room = rooms[0]?.id ?? null)
  }

  // A mode saved before it was checked, Full access included, still stops at Auto.
  private get access(): Access { return phoneAccess(this.conf.access ?? 'workspace') }

  private async handle(u: Update) {
    if (u.callback_query) {
      const q = u.callback_query
      if (!q.message || !this.conf.chat || q.message.chat.id !== this.conf.chat) return
      const [kind, room, ref, i] = (q.data ?? '').split(':')
      if (kind === 'd') {
        const open = this.store.room(room) ? openNeeds(this.store.events(room)).find((e) => e.id === ref) : undefined
        const n = Number(i)
        if (open && !open.question && open.options[n] && computer(open.options[n])) await this.reply(this.conf.chat, 'Make this choice on the computer.')
        else if (open && Number.isInteger(n) && n >= (open.question ? -1 : 0) && n < open.options.length) this.answering(room, () => this.engine.decide(room, ref, n, this.access))
      }
      // A command, an app or a site waiting for a yes. Only one that is still being asked, and only for
      // this once, given the way a phone gives it, so nothing is kept for the folder.
      if (kind === 'a') {
        const run = this.store.room(room) ? this.engine.live(room).runs.find((r) => r.id === ref && r.state === 'asking') : undefined
        if (!run) await this.reply(this.conf.chat, 'That was answered already.')
        else if (i !== 'once' && i !== 'deny') await this.reply(this.conf.chat, 'From Telegram a yes is for this once. Allow it for good on the computer.')
        else if (i === 'once' && this.access === 'plan') await this.reply(this.conf.chat, 'Plan cannot approve this. Allow it on the computer.')
        else this.engine.answerPhone(run, i)
      }
      if (kind === 'r') { this.room = room; await this.reply(this.conf.chat, `Now talking to “${this.store.room(room)?.name ?? 'that room'}”.`) }
      await this.api('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {})
      return
    }
    const m = u.message
    if (!m?.text) return
    const text = m.text.trim()
    if (!this.conf.chat) {
      // Only a private chat can pair, so a group the bot sits in never gets control.
      if (m.chat.type && m.chat.type !== 'private') return
      // Six digits can be guessed; five wrong tries end pairing until a new code is made.
      if (this.tries >= 5) return
      if (text.replace(/^\/start\s*/, '') === this.code) {
        this.store.saveSettings({ remote: { ...this.conf, chat: m.chat.id, name: m.chat.first_name || m.chat.username } })
        this.changed()
        return this.reply(m.chat.id, 'Paired with Wolfpack. Write to talk to your latest room, /rooms to pick another, /new to start one, /stop to stop the work, /screen to see your PC.')
      }
      if (/^\/start\s*\d|^\d{4,}$/.test(text)) this.tries++
      return this.reply(m.chat.id, this.tries >= 5 ? 'Too many wrong codes. Make a new one in Wolfpack, Settings, Phone.' : 'Send the six digit code shown in Wolfpack, Settings, Phone.')
    }
    if (m.chat.id !== this.conf.chat) return

    if (text === '/rooms' || text === '/start') {
      const rooms = this.engine.summaries().slice(0, 8)
      if (!rooms.length) return this.reply(m.chat.id, 'No rooms yet. Start one with /new and what you need.')
      return this.reply(m.chat.id, 'Pick a room:', rooms.map((r) => [{ text: `${r.id === this.current() ? '• ' : ''}${r.name}${r.waiting ? ' (needs you)' : r.busy ? ' (working)' : ''}`, data: `r:${r.id}` }]))
    }
    if (text === '/stop') {
      const room = this.current()
      if (room) this.engine.stop(room)
      return this.reply(m.chat.id, 'Stopped.')
    }
    if (text === '/screen') {
      const shot = this.hooks.screen?.()
      if (!shot) return this.reply(m.chat.id, 'Working this PC is off in Wolfpack, Library, Tools, or this computer is not a Windows PC.')
      try { return await this.photo(m.chat.id, await shot) } catch (e) { return this.reply(m.chat.id, (e as Error).message === 'locked' ? 'The PC is locked, so there is nothing to see.' : `That did not work: ${(e as Error).message}`) }
    }
    if (text === '/status') {
      const room = this.current()
      if (!room) return this.reply(m.chat.id, 'No rooms yet.')
      const live = this.engine.live(room)
      return this.reply(m.chat.id, `${this.store.room(room)?.name}: ${live.waiting ? 'waiting for you' : live.doing || 'quiet'}`)
    }
    if (text.startsWith('!')) return this.reply(m.chat.id, COMMANDS)
    if (text.startsWith('/new')) {
      const goal = text.replace(/^\/new\s*/, '')
      if (!goal) return this.reply(m.chat.id, 'Say what the room is for, like /new find out what people think of our launch')
      if (goal.startsWith('!')) return this.reply(m.chat.id, COMMANDS)
      const d = this.hooks.defaults()
      if (!d.crew.length) return this.reply(m.chat.id, 'No agent is ready on the computer.')
      mkdirSync(d.workspace, { recursive: true })
      const meta = this.engine.create({ crew: d.crew, workspace: d.workspace })
      this.room = meta.id
      this.engine.send(meta.id, goal, this.access, { from: 'phone' })
      return this.reply(m.chat.id, 'Started. I will write when it is done or needs you.')
    }
    const room = this.current()
    if (!room) return this.reply(m.chat.id, 'No rooms yet. Start one with /new and what you need.')
    this.answering(room, () => this.engine.send(room, text, this.access, { from: 'phone' }))
    return this.api('sendChatAction', { chat_id: m.chat.id, action: 'typing' }).catch(() => {})
  }

  // One of several questions asked together was answered from here: the next one goes out.
  private answering(room: string, answer: () => void) {
    const open = () => openNeeds(this.store.events(room)).filter((e) => e.question?.group).length
    const before = open()
    answer()
    const after = open()
    if (after && after < before) void this.forward(room, '')
  }

  // Called when a room finishes or needs the person: the last word, and any open decision as buttons.
  forward(room: string, body: string) {
    if (!this.running || !this.conf.chat) return
    const meta = this.store.room(room)
    if (!meta) return
    const run = this.engine.live(room).runs.findLast((r) => r.state === 'asking')
    if (run) {
      // What needs a yes, with the same three answers as in the room.
      const who = run.who === 'you' ? 'you' : this.engine.agents.find((a) => a.id === run.who)?.short ?? run.who
      const what = run.asks ? `${run.command}?\n\n${run.asks.text}` : run.edit ? `${run.command}?` : `Run this command? It ${run.verdict?.reason ?? 'needs your yes'}.\n\n${run.command}`
      const b = (text: string, a: Answer) => ({ text, data: `a:${room}:${run.id}:${a}` })
      // A yes from here is for this once, as on the phone page, and Plan gives none.
      const plan = this.access === 'plan'
      return this.reply(this.conf.chat, `${meta.name}, ${who} asks:\n\n${what}${plan ? '\n\nTelegram is in Plan, which allows nothing. Allow it on the computer.' : ''}`, [[...(plan ? [] : [b(run.edit ? 'Allow' : 'Run', 'once')]), b(run.edit ? 'Don’t allow' : 'Don’t run', 'deny')]])
    }
    const events = this.store.events(room)
    const needs = openNeeds(events), last = needs.at(-1)
    // Of questions asked together, the first still open: the one a written answer goes to.
    const open = last && askedWith(needs, last)[0]
    if (open?.question) {
      // What the person writes next is the answer, so it has to go to this room.
      this.room = room
      const who = this.engine.agents.find((a) => a.id === open.question!.who)?.short ?? open.question.who
      const where = standing(open.question)
      const text = [`${meta.name}, ${who} asks${where && ` (${where})`}:`,open.text, ...open.options.flatMap((o, i) => (open.question!.details[i] ? [`${o.label}: ${open.question!.details[i]}`] : [])), 'Tap an answer or write your own.'].join('\n\n')
      return this.reply(this.conf.chat, text, [...open.options.map((o, i) => [{ text: o.label, data: `d:${room}:${open.id}:${i}` }]), [{ text: 'You decide', data: `d:${room}:${open.id}:-1` }]])
    }
    if (open) {
      const there = open.options.filter(computer).map((o) => o.label)
      const here = open.options.flatMap((o, i) => (computer(o) ? [] : [{ text: o.label, data: `d:${room}:${open.id}:${i}` }]))
      return this.reply(this.conf.chat, `${meta.name}\n\n${open.text}${there.length ? `\n\nOn the computer only: ${there.join(', ')}.` : ''}`, here.length ? [here] : undefined)
    }
    // What /setup found is no answer of an agent, and still what was asked for last.
    const asked = events.findLast((e) => e.kind === 'you'), fit = asked?.kind === 'you' && !!asked.setup
    const said = events.findLast((e) => (e.kind === 'say' && !!e.text) || (fit && e.kind === 'note' && isSetup(e)))
    const name = (id: string) => this.engine.agents.find((a) => a.id === id)?.short ?? id
    return this.reply(this.conf.chat, said?.kind === 'say' ? `${meta.name}, ${name(said.who)}:\n\n${said.text}` : `${meta.name}: ${said?.kind === 'note' ? afar(said) : body}`)
  }
}
