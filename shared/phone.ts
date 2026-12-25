import type { Access, Act, AgentInfo, Event, Live, LiveTurn, PlanLimits, RoomMeta, RoomSummary, SubChat, Waiting } from './types'

// Wolfpack on a phone. The main process serves one page and answers its calls; what the two say to
// each other is written down here, for both. Every message is a head of JSON with, where it carries
// a file, the file's bytes behind it, and travels sealed (shared/seal.ts).

export const PORT = 4269
// Settings can be lowered between sending a message and the room getting to it. Never Full.
export const phoneAccess = (asked: Access, limit: Access = 'workspace') =>
  asked === 'plan' || limit === 'plan' ? 'plan' : asked === 'ask' || limit === 'ask' ? 'ask' : 'workspace'
// How long a code on the screen can be used, and how often it can be tried with the wrong secret.
export const INVITE = { ms: 5 * 60e3, tries: 5 }
// A room at work changes many times a second; a phone gets its latest state this often.
export const LIVE_EVERY = 300
export const BEAT = 20e3
// How many events of a room come at once, and the largest file a phone may send.
export const LAST = 200
export const UPLOAD = 25 * 2 ** 20

// The header that says who a message is from: the invitation, the phone or its session with the
// number of the message. A page from elsewhere cannot send it without asking first, and is refused.
export const FROM = 'x-wolfpack'

// What a message is for is part of its seal.
export const about = {
  pair: (invite: string, way: 'up' | 'down') => `pair ${way} ${invite}`,
  open: (phone: string, way: 'up' | 'down', r = '') => `open ${way} ${phone} ${r}`,
  call: (session: string, n: number, way: 'up' | 'down') => `call ${way} ${session} ${n}`,
  frame: (session: string, n: number, i: number) => `frame ${session} ${n} ${i}`,
}
export const use = { invite: 'wolfpack invite', session: 'wolfpack session' }

const utf8 = new TextEncoder()
export function pack(head: unknown, body: Uint8Array = new Uint8Array(0)): Uint8Array {
  const h = utf8.encode(JSON.stringify(head))
  const out = new Uint8Array(4 + h.length + body.length)
  new DataView(out.buffer).setUint32(0, h.length)
  out.set(h, 4)
  out.set(body, 4 + h.length)
  return out
}
export function unpack(bytes: Uint8Array): { head: any; body: Uint8Array } {
  if (bytes.length < 4) throw new Error('Too short to be a message')
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
  if (n > bytes.length - 4) throw new Error('The message is cut off')
  return { head: JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n))), body: bytes.subarray(4 + n) }
}

// The stream is one frame after the other, each with its length in front. A network hands them on
// in pieces of any size.
export class Frames {
  private held = new Uint8Array(0)
  constructor(private most = 64 * 2 ** 20) {}
  take(piece: Uint8Array): Uint8Array[] {
    const all = new Uint8Array(this.held.length + piece.length)
    all.set(this.held)
    all.set(piece, this.held.length)
    const out: Uint8Array[] = []
    let at = 0
    while (all.length - at >= 4) {
      const n = new DataView(all.buffer).getUint32(at)
      if (n > this.most) throw new Error('A frame is too large')
      if (all.length - at - 4 < n) break
      out.push(all.subarray(at + 4, at + 4 + n))
      at += 4 + n
    }
    this.held = all.slice(at)
    return out
  }
}
export function frame(sealed: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + sealed.length)
  new DataView(out.buffer).setUint32(0, sealed.length)
  out.set(sealed, 4)
  return out
}

// An agent as a phone gets it: nothing of its login but the name the person gave the account and
// its plan. out: why it cannot take work now.
export type PhoneAgent = Pick<AgentInfo, 'id' | 'kin' | 'name' | 'short' | 'maker' | 'via' | 'ready' | 'tools' | 'model' | 'good' | 'alphabet' | 'mark'> & { account?: { name: string; plan?: string }; out?: string }
// A room without its sessions, its folder by name and not by path.
export type PhoneMeta = Pick<RoomMeta, 'id' | 'name' | 'created' | 'updated' | 'crew' | 'pack' | 'studio' | 'pinned' | 'archived'> & { folder: string }
export type PhoneSummary = Omit<RoomSummary, 'workspace'> & { folder: string; last?: string }
// The room a phone follows: its last events, whether there are earlier ones, and what runs in it.
// after: the events are only those since that one, which the phone said it has.
export type PhoneRoom = { meta: PhoneMeta; events: Event[]; more: boolean; live: Live; after?: string }
// A folder a new room can work in: one a room already uses. id is all a phone can name it by.
export type PhoneFolder = { id: string; name: string; used: number }

// What a phone is told first. access: the modes it may choose from, the most it may have last.
// screen: whether it may see this computer's screen.
export type Hello = {
  pc: string; version: string; phone: { id: string; name: string }; access: Access[]; screen: boolean
  agents: PhoneAgent[]; crew: string[]; rooms: PhoneSummary[]; inbox: Waiting[]; folders: PhoneFolder[]; limits: Record<string, PlanLimits>
}

// Long texts and lists of steps only grow while an agent works, so a turn carries what is new: keep
// is how much of the text the phone has stays, held how many of its steps.
export type TurnChange = Omit<LiveTurn, 'text' | 'acts'> & { keep: number; text: string; held: number; acts: Act[] }
export type LiveChange = Omit<Live, 'turns'> & { turns: TurnChange[] }

// before is the state the phone has. The room's own state is written over as it goes on, so what
// was sent is kept as a copy: apply(before, structuredClone(change(before, now))).
export function change(before: Live | null, now: Live): LiveChange {
  const { turns, ...rest } = now
  return {
    ...rest,
    turns: turns.map(({ text, acts, ...turn }) => {
      const old = before?.turns.find((t) => t.id === turn.id)
      const keep = old && text.startsWith(old.text) ? old.text.length : 0
      let held = 0
      while (old && held < old.acts.length && held < acts.length && JSON.stringify(old.acts[held]) === JSON.stringify(acts[held])) held++
      return { ...turn, keep, text: text.slice(keep), held, acts: acts.slice(held) }
    }),
  }
}
export function apply(before: Live | null, c: LiveChange): Live {
  const { turns, ...rest } = c
  return {
    ...rest,
    turns: turns.map(({ keep, text, held, acts, ...turn }) => {
      const old = before?.turns.find((t) => t.id === turn.id)
      return { ...turn, text: (old?.text.slice(0, keep) ?? '') + text, acts: [...(old?.acts.slice(0, held) ?? []), ...acts] }
    }),
  }
}

// What comes down the stream. hello is always the first. room is the whole room after a call to
// watch, and everything about it that follows changes that state.
export type Down =
  | { t: 'hello'; v: Hello }
  | { t: 'agents'; v: PhoneAgent[] }
  | { t: 'rooms'; v: PhoneSummary[] }
  | { t: 'inbox'; v: Waiting[] }
  | { t: 'limits'; v: Record<string, PlanLimits> }
  | { t: 'room'; v: PhoneRoom | null }
  | { t: 'event'; room: string; v: Event }
  // Events that left the chat, as when an earlier message is changed, and any that came back.
  | { t: 'splice'; room: string; remove: string[]; add: Event[] }
  | { t: 'meta'; room: string; v: PhoneMeta }
  | { t: 'live'; room: string; v: LiveChange }
  | { t: 'sub'; room: string; v: SubChat }
  | { t: 'beat' }
  // removed: the person took this phone off the list. off: the phone access was turned off.
  | { t: 'bye'; why: 'removed' | 'off' }

export type Found = { room: string; name: string; event?: string; text: string }

export type Taken = { text: string; files: { id: string; name: string }[]; access?: Access }

// Everything a phone may call. What is not here does not exist for it.
export type Calls = {
  // The room to follow from now on, null for none. It comes down the stream. after: the last event
  // the phone still has of it.
  watch(room: string | null, after?: string): void
  earlier(room: string, before: string): { events: Event[]; more: boolean }
  // One event whole: what commands printed is cut short in the others.
  event(room: string, id: string): Event | null
  sub(room: string, id: string): SubChat | null
  changed(room: string, event: string): unknown
  changes(room: string, event: string): unknown
  search(text: string): Found[]
  // A picture, video or file the room shows; its bytes are the body. wide: the width a picture is
  // wanted in, so a phone does not load a screenshot of a large screen whole.
  file(room: string, path: string, wide?: number): { name: string; type: string; size: number }
  // One piece of a file to attach, its bytes in the body. The last piece answers with what send takes.
  put(file: { id: string; name: string; size: number; at: number }): { got: number; file?: string }
  send(room: string, text: string, how?: { access?: Access; files?: string[]; now?: boolean }): void
  sendnow(room: string, queued: string, access?: Access): void
  unqueue(room: string, queued: string): void
  // A queued message, back into the phone's own message box. id is what send takes for a file.
  takeback(room: string, queued: string): Taken | null
  stop(room: string): Taken[]
  // option: its place on the card, -1 for "You decide". own: a question answered in one's own words.
  decide(room: string, card: string, option: number, access?: Access, own?: { text: string; files?: string[] }): boolean
  answer(room: string, run: string, say: 'once' | 'deny', access?: Access): boolean
  kill(room: string, run: string): void
  create(text: string, how?: { crew?: string[]; folder?: string; access?: Access; files?: string[] }): string
  rename(room: string, name: string): void
  mark(room: string, patch: { pinned?: boolean; archived?: boolean }): void
  // The computer's screen as it is now, the picture in the body.
  screen(): { type: string }
  name(name: string): void
  leave(): void
  // A code for this phone's app on the home screen, as it stands behind the page's address. It is
  // good once, for a few minutes, and only after a yes on the computer.
  code(): string
  // Files sent for a message that will not go.
  drop(files: string[]): void
}
export type CallName = keyof Calls
// A call that changes something carries an id of its own. Sent twice, because an answer got lost,
// it runs once.
export const CHANGES: readonly CallName[] = ['put', 'send', 'sendnow', 'unqueue', 'takeback', 'stop', 'decide', 'answer', 'kill', 'create', 'rename', 'mark', 'name', 'leave', 'drop']
export type Up = { n: CallName; a: unknown[]; id?: string }
// e is written for the person.
export type Reply = { v: unknown } | { e: string }

// The page's side on the computer: Settings and the sheet with the code.
export type Way = { id: 'home' | 'tailscale'; url: string; address: string; name: string }
export type PhoneStatus = {
  on: boolean
  // Why it could not start, in words for the person.
  error?: string
  // The most a phone may ask for. Never full.
  access: Exclude<Access, 'full'>
  // This computer stays awake while it is on.
  awake: boolean
  // Whether a phone may ask for a picture of the whole screen.
  screen: boolean
  // Whether it answers in the home network, or over Tailscale alone.
  home: boolean
  // Where it answers now. others: further addresses on this computer the person can pick from.
  ways: Way[]
  others: { address: string; name: string }[]
  tailscale: 'missing' | 'off' | 'on'
  invite?: { way: Way['id']; url: string; until: number }
  // A phone that has the code and waits to be let in. digits: what its screen shows.
  asking?: { id: string; name: string; kind: string; from: string; digits: string; at: number }
  phones: { id: string; name: string; kind: string; added: number; seen?: number; here: boolean }[]
}
export type PhonePatch = { on?: boolean; access?: PhoneStatus['access']; awake?: boolean; address?: string; screen?: boolean; home?: boolean }
