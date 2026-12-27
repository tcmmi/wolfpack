import { askedWith, checksOf, claimOf, isCheck, markOf, openNeeds, quietRun, type ClaimMark, type Decide } from '../../shared/needs'
import type { PhoneAgent, PhoneSummary } from '../../shared/phone'
import { eachShown, isModel, isPicture, isVideo, nameOf } from '../../shared/pictures'
import { plan, planOn, type Going, type Step } from '../../shared/plan'
import { didOf, silent } from '../../shared/steps'
import type { Act, Event, Live, LiveRun, LiveTurn, Waiting } from '../../shared/types'
import { wallWhy } from '../../shared/wall'
import { timeline, type Part } from '../../shared/weave'
import { backIn } from '../../shared/worked'
import type { Held } from './state'

// What the screens say, worked out from what the phone knows. Nothing here draws or calls, so a
// test can ask it anything.

export const agentOf = (id: string, agents: PhoneAgent[]): PhoneAgent =>
  agents.find((a) => a.id === id) ?? { id, name: id, short: id, maker: '', via: 'cli', ready: false, tools: false, good: '', alphabet: '.:+*#', mark: id }

// The time of day for today, the day for this week, the date before that, as the phone writes them.
export function when(t: number, now = Date.now()): string {
  const d = new Date(t)
  if (d.toDateString() === new Date(now).toDateString()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (now - t < 6 * 86400e3) return d.toLocaleDateString('en-GB', { weekday: 'short' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
export const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

// How long something has been going, as a clock counts it: 0:42, 12:05, 1:02:10.
export function since(from: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - from) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
}

export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

// The first screen: what waits for the person, then the rooms at work, then the rest, pinned ones
// first and the newest after them. A room that waits is in the first part only, under its card.
export type Need = { room: string; name: string } & Waiting['items'][number]
export const needKey = (n: Waiting['items'][number]) => (n.kind === 'run' ? n.id : n.ref)
export function sections(rooms: PhoneSummary[], inbox: Waiting[], done: string[] = []): { needs: Need[]; working: PhoneSummary[]; rest: PhoneSummary[] } {
  const visible = new Set(rooms.filter((r) => !r.archived).map((r) => r.id))
  const needs = inbox.filter((w) => visible.has(w.room)).flatMap((w) => w.items.filter((it) => !done.includes(needKey(it))).map((it): Need => ({ room: w.room, name: w.name, ...it })))
  const asked = new Set(needs.map((n) => n.room))
  const open = rooms.filter((r) => !r.archived && !asked.has(r.id))
  const newest = (a: PhoneSummary, b: PhoneSummary) => b.updated - a.updated
  return { needs, working: open.filter((r) => r.busy).sort(newest), rest: open.filter((r) => !r.busy).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || newest(a, b)) }
}

// Rooms by what was typed: every word has to be in the name, the folder or the last line.
export function matching(rooms: PhoneSummary[], text: string): PhoneSummary[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return rooms.filter((r) => { const all = `${r.name} ${r.folder} ${r.last ?? ''}`.toLowerCase(); return words.every((w) => all.includes(w)) })
}

// What stands over the message box: commands that wait for a yes, then questions and decisions,
// the oldest first. done: answered on this phone a moment ago.
export type Asked = { t: 'run'; id: string; run: LiveRun } | { t: 'card'; id: string; card: Decide; held: boolean }
export function asked(h: Held, done: string[] = []): Asked[] {
  return [
    ...h.live.runs.filter((r) => r.state === 'asking' && !done.includes(r.id)).map((run): Asked => ({ t: 'run', id: run.id, run })),
    // Of questions asked together only the first still open: the next follows its answer.
    ...openNeeds(h.events).filter((e) => !done.includes(e.id)).filter((e, _, open) => askedWith(open, e)[0] === e).map((card): Asked => ({ t: 'card', id: card.id, card, held: !!h.live.asking?.includes(card.id) })),
  ]
}

// A room's state in words, for the line under its name.
export function stateOf(h: Held | undefined, agents: PhoneAgent[], o: { done?: string[]; stopping?: boolean; busy?: boolean; last?: string } = {}): { words: string; needs?: boolean; working?: boolean } {
  if (!h || h.here === 'loading') return o.busy ? { words: o.last || 'Working', working: true } : { words: '' }
  if (h.here === 'gone') return { words: 'This room is gone' }
  const waits = asked(h, o.done)
  const first = waits[0]
  if (first?.t === 'run') return { words: 'Waiting for your OK', needs: true }
  if (first?.t === 'card' && first.held) return { words: `${agentOf(first.card.question?.who ?? '', agents).short} waits for your answer`, needs: true }
  if (o.stopping) return { words: 'Stopping' }
  const live = h.live
  if (live.turns.length || live.runs.length || live.hunt) return { words: live.doing || (live.active ? `${agentOf(live.active, agents).short} is working` : 'Working'), working: true }
  if (first) return { words: 'Waiting for your answer', needs: true }
  return { words: 'Quiet' }
}

// Turns still being written, read as if they had landed, so the plan moves while the work does.
function going(live: Live): Event[] {
  return live.turns.filter((t) => !t.arena && !t.image).map((t) => ({
    id: t.id, at: t.started, began: t.started, since: t.since, acts: t.acts, ...(t.helps ? { inside: { turn: '', mark: 0 } } : {}),
    ...(t.kind === 'hands' ? { kind: 'hands', from: t.from ?? '', to: t.who, ask: t.ask ?? '', answer: t.text } : { kind: 'say', who: t.who, text: t.text, steps: t.steps }),
  }) as Going)
}
export const planOf = (h: Held, crew: PhoneAgent[] = []): Step[] => planOn(plan(h.events, crew), going(h.live), crew)
// The plan in one line: how far it is, and the step it is at.
export function planLine(steps: Step[]): { done: number; of: number; at: string } | null {
  if (!steps.length) return null
  const done = steps.filter((s) => s.done).length
  return { done, of: steps.length, at: steps.find((s) => !s.done)?.text ?? 'all done' }
}

// Many steps in one line: how many, how many files they changed, and how many went wrong.
export function fold(acts: Act[]): { steps: number; files: number; failed: number; words: string } {
  const real = acts.filter((a) => !silent(a))
  const files = new Set(real.flatMap((a) => (a.t === 'edit' ? [a.path] : []))).size
  const failed = real.filter((a) => didOf(a).bad).length
  return { steps: real.length, files, failed, words: `${many(real.length, 'step')}${files ? `, ${many(files, 'file')} changed` : ''}` }
}

// A turn in the order it happened: what was written, the steps between, and the subagents sent
// off, each run of them by itself. A turn still being written leaves out a line that hands work to
// a crewmate, which gets a row of its own when the turn ends.
export type Sub = Extract<Act, { t: 'agent' }>
export type Piece = { t: 'text'; text: string } | { t: 'acts'; acts: Act[] } | { t: 'subs'; subs: Sub[] }
export function pieces(text: string, acts: Act[], live = false): Piece[] {
  const parts: Part[] = timeline(text, acts)
  const out: Piece[] = []
  parts.forEach((p, i) => {
    if (p.t === 'text') {
      let said = p.text
      if (live) {
        said = said.replace(/(^|\n)@[\w.-]+:[^\n]*(?=\n|$)/g, '')
        if (i === parts.length - 1) said = said.replace(/(^|\n)@[\w.-]*:?[^\n]*$/, '')
      }
      if (said.trim()) out.push({ t: 'text', text: live ? said.trimEnd() : said })
    } else if (p.t === 'acts') {
      for (const a of p.acts) {
        if (silent(a)) continue
        const last = out[out.length - 1]
        if (a.t === 'agent') { if (last?.t === 'subs') last.subs.push(a); else out.push({ t: 'subs', subs: [a] }) }
        else if (last?.t === 'acts') last.acts.push(a)
        else out.push({ t: 'acts', acts: [a] })
      }
    }
  })
  return out
}

type Of<K extends Event['kind']> = Extract<Event, { kind: K }>
// One row of the conversation. key stays the same when a turn that was being written is saved,
// so its row is not drawn anew. changes: the files the crew changed in answer to a message, on the
// last row of that answer.
export type Row =
  | { t: 'you'; key: string; e: Of<'you'> }
  | { t: 'turn'; key: string; who: string; e?: Of<'say'>; live?: LiveTurn; grouped: boolean; changes?: { event: string; files: string[] }; marks?: (ClaimMark & { claim: string })[] }
  | { t: 'hands'; key: string; e?: Of<'hands'>; live?: LiveTurn }
  | { t: 'image'; key: string; e: Of<'image'> }
  | { t: 'drawing'; key: string; live: LiveTurn }
  | { t: 'run'; key: string; e: Of<'run'> }
  | { t: 'asked'; key: string; e: Decide; chose: Of<'chose'> }
  | { t: 'line'; key: string; text: string; tone?: 'bad' | 'warn'; rich?: boolean }

export function talk(events: Event[], live: Live, agents: PhoneAgent[]): Row[] {
  const name = (id: string) => agentOf(id, agents).short
  const chosen = new Map(events.flatMap((e) => (e.kind === 'chose' ? [[e.ref, e] as const] : [])))
  // What a message claimed, as it stands now that a check may have run for it.
  const checks = checksOf(events, live.runs.filter((r) => r.state === 'running'))
  const marked = (e: Of<'say'>) => (e.proof ?? []).flatMap((p) => { const m = markOf(p, claimOf(checks.get(e.id), p.claim)); return m ? [{ claim: p.claim, ...m }] : [] })
  const rows: Row[] = []
  let last = ''
  const line = (e: Event, text: string, tone?: 'bad' | 'warn', rich = false) => { rows.push({ t: 'line', key: e.id, text, tone, rich }); last = '' }
  for (const e of events) {
    switch (e.kind) {
      case 'you': rows.push({ t: 'you', key: e.id, e }); last = ''; break
      case 'say': rows.push({ t: 'turn', key: e.turn ?? e.id, who: e.who, e, grouped: last === e.who, marks: e.proof && marked(e) }); last = e.who; break
      case 'hands': rows.push({ t: 'hands', key: e.turn ?? e.id, e }); last = ''; break
      case 'image': rows.push({ t: 'image', key: e.id, e }); last = ''; break
      case 'run': if (!quietRun(e)) { rows.push({ t: 'run', key: e.id, e }); last = '' } break
      case 'decide': {
        // One that is still open stands over the message box, where it can be answered.
        const chose = chosen.get(e.id)
        if (chose && !isCheck(e)) { rows.push({ t: 'asked', key: e.id, e, chose }); last = '' }
        break
      }
      case 'wall': {
        const next = e.to ? `${name(e.to)} took over with the same memory.` : e.arena ? 'The others answered without it.' : 'Nobody else in the crew could take over.'
        const back = e.until && e.until > Date.now() ? ` Back at ${clock(e.until)} · back in ${backIn(e.until)}.` : ''
        line(e, `${wallWhy(name(e.from), e.reason)}. ${next}${back}`, e.to || e.arena ? undefined : 'warn')
        break
      }
      case 'joined': line(e, `${name(e.by)} brought in ${name(e.who)}: ${e.task}`); break
      case 'left': line(e, `${name(e.who)} stepped out`); break
      case 'crew': line(e, `Crew is now ${e.crew.map(name).join(', ')}`); break
      case 'pick': line(e, `You kept ${name(e.who)}’s answer.`); break
      case 'opt': line(e, `${name(e.by)} researched this first and left the crew a brief.`); break
      case 'note': line(e, e.text, e.tone, true); break
    }
  }
  // A turn is saved a moment before it is taken off the work in progress; it is not shown twice.
  // One that does not say which turn it came out of goes by who spoke and when.
  const landed = (t: LiveTurn) => events.some((e) => ((e.kind === 'say' || e.kind === 'hands') && e.turn ? e.turn === t.id
    : e.at >= t.started && (e.kind === 'say' ? e.who === t.who : e.kind === 'hands' ? e.to === t.who && e.via !== 'cli' : e.kind === 'image' && !!t.image && e.by === t.who)))
  for (const t of live.turns) {
    if (landed(t)) continue
    if (t.image) rows.push({ t: 'drawing', key: t.id, live: t })
    else if (t.kind === 'hands') rows.push({ t: 'hands', key: t.id, live: t })
    else rows.push({ t: 'turn', key: t.id, who: t.who, live: t, grouped: last === t.who })
    last = t.image || t.kind === 'hands' ? '' : t.who
  }
  // What an answer changed is offered once, under its last word, when the work on it is over.
  let said: string | undefined
  let files: string[] = []
  let end: Extract<Row, { t: 'turn' }> | undefined
  let open = false
  const close = () => { if (said && end && files.length && !open) end.changes = { event: said, files: [...new Set(files)] } }
  for (const r of rows) {
    if (r.t === 'you') {
      if (r.e.inside || r.e.setup) continue
      close()
      said = r.e.id
      files = []
      end = undefined
      open = false
    } else if (r.t === 'turn' || r.t === 'hands') {
      files.push(...(r.e?.acts ?? r.live?.acts ?? []).flatMap((a) => (a.t === 'edit' ? [a.path] : [])))
      if (r.live) open = true
      else if (r.t === 'turn') end = r
    }
  }
  close()
  return rows
}

// A picture, video or model named in a message, on its way through the parts the desktop draws
// messages with. Those look for a file where a path says; a phone has no folder to look in and
// asks the computer by the very words the message used. So each reference travels under a made-up
// path that stands for its room and its words, and is turned back before the computer is asked.
const carried = new Map<string, { room: string; ref: string }>()
const paths = new Map<string, string>()
export function carry(room: string, ref: string): string {
  const key = `${room}\n${ref}`
  let path = paths.get(key)
  if (!path) {
    path = `/shown/${paths.size}/${nameOf(ref).replace(/%[0-9a-f]{2}/gi, '_').replace(/[()<>%\s]/g, '_')}`
    paths.set(key, path)
    carried.set(path, { room, ref })
  }
  return path
}
export const carriedBy = (path: string) => carried.get(path)

// A message as the phone draws it: its pictures under paths that find their way back, a video as
// a link that opens it, and a 3D model by its name, since a phone is not sent those.
export const forPhone = (text: string, room: string) => eachShown(text, (all, alt, ref) => {
  if (isPicture(ref)) return `![${alt}](${carry(room, ref)})`
  if (isVideo(ref)) return `[Video: ${alt || nameOf(ref)}](${carry(room, ref)})`
  return isModel(ref) ? `\`${nameOf(ref)}\` (a 3D model, to be seen on your PC)` : all
})
