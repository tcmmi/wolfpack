import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clean } from '../shared/clean'
import { STOPPED } from '../shared/steps'
import type { Act, AgentInfo, Event, RoomMeta, SubChat, Usage } from '../shared/types'
import { wasSetAside } from './trouble'
import { run, type Running } from './agents'
import type { Update } from './agents/parse'
import { line } from './room/context'

// A question asked beside the room with /btw: the lead agent answers it in a small chat of its own.
// It knows the room so far, may read and may not change anything, runs on its own beside whatever
// the room is doing, and never enters the room's history. The chats of a room are kept in a file of
// their own beside the rooms (dir), so they are there after a restart; an older Wolfpack ignores it.

export type Aside = Extract<Act, { t: 'agent' }>

export type Deps = {
  meta(room: string): RoomMeta | undefined
  events(room: string): Event[]
  // The agent that answers: the lead of the room, or the first of the others that can.
  lead(meta: RoomMeta): string | undefined
  agent(id: string): AgentInfo | undefined
  why(id: string): string | null
  name(id: string): string
  keys(): Record<string, string>
  settings(): { models: Record<string, string>; effort?: Record<string, string>; unload?: boolean }
  spent(who: string, room: string, usage: Usage): void
  emit(channel: string, value: unknown): void
  // Where the chats are kept, one file per room.
  dir?(): string
}

// As much of the room as fits, newest at the end, so the agent knows what the question is about.
const ROOM = 24000
const RULES = [
  'You are answering a side question from the person who works in this room. You are not one of the room\'s crew: your answer stays beside the room and is never added to its history, and what you say changes nothing in it.',
  'You may read files in the folder and look things up. Never change, create or delete a file, never run anything that changes something, and do not ask the person to do so for you. If the answer needs a change, say what you would change and where.',
  'Answer briefly and plainly, in the language of the question. What the room has said and done so far follows, oldest first.',
].join('\n\n')

export function roomSoFar(events: Event[], name: (id: string) => string, most = ROOM) {
  const lines = events.flatMap((e) => { const l = line(e, name); return l ? [l] : [] })
  let out = ''
  let n = 0
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].length > 3000 ? `${lines[i].slice(0, 3000)} […]` : lines[i]
    if (out.length + l.length > most) break
    out = `${l}\n\n${out}`
    n++
  }
  return n < lines.length ? `[${lines.length - n} earlier messages are left out]\n\n${out}` : out
}

// What the answer to the first question was asked with, and what a later one adds to it: the
// earlier questions and answers of this chat, so it reads on.
export function asideBrief(events: Event[], name: (id: string) => string, asked: { ask: string; said?: string }[]) {
  const earlier = asked.slice(0, -1).map((a) => `Person asked: ${a.ask}\nYou answered: ${a.said ?? ''}`).join('\n\n')
  return `${roomSoFar(events, name)}\n\n---\n${earlier ? `${earlier}\n\n` : ''}Person asks now: ${asked.at(-1)!.ask}`
}

type Chat = SubChat & { room: string; row: Aside; who: string; asked: { ask: string; said?: string }[]; running?: Running; closed?: boolean }
type Kept = Omit<Chat, 'running' | 'closed' | 'now' | 'nowAt'>

export class Asides {
  private chats = new Map<string, Chat>()
  private timers = new Map<string, NodeJS.Timeout>()
  private read = new Set<string>()
  constructor(private d: Deps) {}

  private file(room: string) { return this.d.dir && /^[\w-]{1,80}$/.test(room) ? join(this.d.dir(), `${room}.json`) : '' }

  // The chats a room had when Wolfpack last closed. One that was still being answered then is cut short.
  private load(room: string) {
    if (this.read.has(room)) return
    this.read.add(room)
    const f = this.file(room)
    if (!f || !existsSync(f)) return
    let kept: unknown
    try { kept = JSON.parse(readFileSync(f, 'utf8')) } catch {
      // Set aside, not overwritten: whoever looks can still find what it held.
      const moved = `${f}.unreadable-${Date.now()}`
      try { renameSync(f, moved); wasSetAside({ what: 'side chats', moved, restored: 'nothing' }) } catch {}
      return
    }
    for (const k of Array.isArray(kept) ? kept as Kept[] : []) {
      if (!k || typeof k.id !== 'string' || k.room !== room || !k.row || !Array.isArray(k.asks) || this.chats.has(k.id)) continue
      const cut = k.row.state === 'running'
      this.chats.set(k.id, { ...k, row: cut ? { ...k.row, state: 'failed', note: 'Cut short when Wolfpack closed' } : k.row })
    }
  }

  private keep(room: string) {
    const f = this.file(room)
    if (!f) return
    const list: Kept[] = [...this.chats.values()].filter((c) => c.room === room).map(({ running: _r, closed: _c, now: _n, nowAt: _a, ...k }) => k)
    try {
      if (!list.length) { rmSync(f, { force: true }); return }
      mkdirSync(this.d.dir!(), { recursive: true })
      writeFileSync(`${f}.tmp`, JSON.stringify(list))
      renameSync(`${f}.tmp`, f)
    } catch (e) {
      // Still there until the app closes; the person is told it will not be after that.
      for (const c of this.chats.values()) if (c.room === room) c.row = { ...c.row, note: `Not kept for the next start: ${e instanceof Error ? e.message : String(e)}` }
    }
  }

  list(room: string): (Aside & { who: string })[] {
    this.load(room)
    return [...this.chats.values()].filter((c) => c.room === room).map((c) => ({ ...c.row, who: c.who }))
  }

  chat(room: string, id: string): SubChat | null {
    this.load(room)
    const c = this.chats.get(id)
    if (!c || c.room !== room) return null
    const { room: _r, row: _w, who: _h, asked: _a, running: _n, closed: _c, ...chat } = c
    return chat
  }

  has(id: string) { return this.chats.has(id) }

  private told(room: string) { this.d.emit('room:aside', { room, list: this.list(room) }) }

  private sub(c: Chat) {
    if (this.timers.has(c.id)) return
    this.timers.set(c.id, setTimeout(() => {
      this.timers.delete(c.id)
      const chat = this.chat(c.room, c.id)
      if (chat) this.d.emit('room:sub', { room: c.room, chats: [chat] })
    }, 60))
  }

  // Starts a small chat with the question, and says which one it is.
  ask(room: string, question: string): string {
    const meta = this.d.meta(room)
    const text = String(question ?? '').trim().slice(0, 8000)
    if (!meta) throw new Error('That room is gone')
    if (!text) throw new Error('Ask something after /btw')
    const id = `aside-${randomUUID().slice(0, 8)}`
    const row: Aside = { t: 'agent', id, task: text.replace(/\s+/g, ' ').slice(0, 120), state: 'running', tools: 0, started: Date.now() }
    this.load(room)
    const chat: Chat = { id, asks: [{ text, mark: 0, acts: 0 }], text: '', acts: [], room, row, who: '', asked: [{ ask: text }] }
    this.chats.set(id, chat)
    this.go(chat)
    this.keep(room)
    return id
  }

  // One more question in the same chat.
  more(room: string, id: string, question: string) {
    this.load(room)
    const c = this.chats.get(id)
    const text = String(question ?? '').trim().slice(0, 8000)
    if (!c || c.room !== room) throw new Error('That chat is gone')
    if (!text) return
    if (c.row.state === 'running') throw new Error('Wait until it has answered')
    c.asks.push({ text, mark: c.text.length, acts: c.acts.length })
    c.asked.push({ ask: text })
    c.row = { ...c.row, task: c.row.task, state: 'running', started: Date.now(), ms: undefined, note: undefined }
    this.go(c)
    this.keep(room)
  }

  close(room: string, id: string) {
    this.load(room)
    const c = this.chats.get(id)
    if (!c || c.room !== room) return
    c.closed = true
    c.running?.stop()
    this.chats.delete(id)
    this.keep(room)
    this.told(room)
  }

  // Every chat of a room that is gone or about to be rewound.
  drop(room: string) {
    this.load(room)
    for (const c of [...this.chats.values()]) if (c.room === room) this.close(room, c.id)
  }

  private go(c: Chat) {
    const meta = this.d.meta(c.room)
    const finish = (state: Aside['state'], note?: string) => {
      c.row = { ...c.row, state, ms: Date.now() - c.row.started, ...(note ? { note } : { note: undefined }) }
      delete c.now
      c.running = undefined
      if (!c.closed) this.keep(c.room)
      this.told(c.room)
      this.sub(c)
    }
    if (!meta) return finish('failed', 'That room is gone')
    // The lead of the room if it can answer, else the first agent that is ready.
    const lead = this.d.lead(meta)
    const who = lead && !this.d.why(lead) ? lead : meta.crew.find((id) => this.d.agent(id) && !this.d.why(id))
    if (!who) return finish('failed', lead ? `${this.d.name(lead)} ${this.d.why(lead) ?? 'cannot answer'}` : 'Nobody in this room can answer')
    const me = this.d.agent(who)!
    c.who = who
    c.row = { ...c.row, model: me.model }
    const set = this.d.settings()
    const brief = asideBrief(this.d.events(c.room), this.d.name, c.asked)
    const mark = c.text.length
    this.told(c.room)
    this.sub(c)
    let running: Running
    try {
      running = run(who, {
        prompt: brief, system: RULES, cwd: meta.workspace, access: 'plan', cacheKey: `${c.room}:${c.id}`, fresh: true,
        model: set.models[who] || me.model, effort: set.effort?.[who], unload: set.unload, lean: true,
      }, this.d.keys(), (u: Update) => {
        if (c.closed) return
        if (u.delta) c.text += u.delta
        if (u.acts) { for (const a of u.acts) { a.mark ??= c.text.length; a.at ??= Date.now() } c.acts.push(...u.acts); c.row = { ...c.row, tools: c.acts.length } }
        c.now = u.acts || u.working === '' ? undefined : u.working?.slice(0, 160) ?? c.now
        if (c.now !== undefined) c.nowAt = Date.now()
        this.sub(c)
      })
    } catch (e) { return finish('failed', e instanceof Error ? e.message : String(e)) }
    c.running = running
    running.done.then((r) => {
      if (c.closed) return
      const text = clean(r.text)
      // What it wrote while it ran is the answer; the saved text is what it ended with.
      if (text && text !== c.text.slice(mark).trim()) c.text = `${c.text.slice(0, mark)}${text}`
      this.d.spent(who, c.room, r.usage)
      c.asked[c.asked.length - 1].said = text
      if (r.error === 'Stopped') return finish('failed', STOPPED)
      if (r.error && !text) return finish('failed', r.error)
      finish('done', r.error ? `Broke off: ${r.error}` : undefined)
    }, (e) => { if (!c.closed) finish('failed', e instanceof Error ? e.message : String(e)) })
  }
}
