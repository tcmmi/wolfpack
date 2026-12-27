import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, relative } from 'node:path'
import { LAST, type PhoneAgent, type PhoneMeta, type PhoneRoom, type PhoneSummary } from '../../shared/phone'
import { afar } from '../../shared/setup'
import type { Act, AgentInfo, Event, Live, PlanLimits, RoomMeta, RoomSummary, SubChat, Waiting } from '../../shared/types'

// What of the app leaves this computer for a phone. Each shape is written out field by field, so a
// field added to a room or an agent later stays here until someone decides otherwise.

export const agentFor = (a: AgentInfo, out: string | null): PhoneAgent => ({
  id: a.id, kin: a.kin, name: a.name, short: a.short, maker: a.maker, via: a.via, ready: a.ready, tools: a.tools, model: a.model, good: a.good, alphabet: a.alphabet, mark: a.mark,
  ...(a.account ? { account: { name: a.account.name, plan: a.account.plan } } : {}), ...(out ? { out } : {}),
})

export const metaFor = (m: RoomMeta): PhoneMeta => ({
  id: m.id, name: m.name, created: m.created, updated: m.updated, crew: m.crew, pack: m.pack, studio: m.studio, pinned: m.pinned, archived: m.archived, folder: basename(m.workspace),
})

export const summaryFor = (r: RoomSummary, last?: string): PhoneSummary => ({
  id: r.id, name: r.name, created: r.created, updated: r.updated, crew: r.crew, pack: r.pack, flow: r.flow, pinned: r.pinned, archived: r.archived, busy: r.busy, waiting: r.waiting, working: r.working,
  folder: basename(r.workspace), ...(last ? { last } : {}),
})

export const limitsFor = (all: Record<string, PlanLimits>): Record<string, PlanLimits> => Object.fromEntries(Object.entries(all).map(([id, l]) => [id, {
  agent: l.agent, plan: l.plan, windows: l.windows, at: l.at, error: l.error, reached: l.reached, stale: l.stale, resets: l.resets, bonus: l.bonus, extra: l.extra, credits: l.credits,
}]))

// What commands printed is most of a room's weight and nobody reads it all on a phone: the end is
// sent, and the whole event when the person opens it.
const tail = (s: string, n: number) => (s.length > n ? `…${s.slice(-n)}` : s)

// Where things are on this computer stays here. A file or folder is named from the room's folder
// on, or by its name alone outside of it. What somebody wrote, a command included, is sent as it is.
const slashes = (p: string) => p.split('\\').join('/')
const beyond = (p: string) => p.startsWith('..') || isAbsolute(p)
export function placeOf(root: string, folder: string): string {
  const p = relative(root, folder)
  return !p ? basename(root) : beyond(p) ? `${basename(folder)}, outside the room’s folder` : `${basename(root)}/${slashes(p)}`
}
const named = (root: string, path: string) => {
  const p = isAbsolute(path) ? relative(root, path) : path
  return beyond(p) ? basename(path) : slashes(p)
}
const plain = (root: string, s: string) => [`${root}\\`, `${root}/`, `${slashes(root)}/`].reduce((t, part) => t.split(part).join(''), s).split(homedir()).join('~').split(slashes(homedir())).join('~')
// A file the room shows goes under a mark that only this computer can turn back into its place.
// A file that is written again later gets another mark, so a phone that kept the first picture asks for the new one.
export const markFor = (path: string, version = true) => {
  if (!isAbsolute(path)) return path
  let stamp = ''
  if (version) try { const s = statSync(path); stamp = `-${Math.round(s.mtimeMs).toString(36)}${s.size.toString(36)}` } catch {}
  return `/shown/${createHash('sha256').update(path).digest('hex').slice(0, 16)}${stamp}/${basename(path)}`
}
// What a mark names whatever the file was when it was given out.
export const markBare = (ref: string) => ref.replace(/^(\/shown\/[0-9a-f]{16})-[0-9a-z]+\//, '$1/')

function step(root: string, a: Act, most = 600): Act {
  if (a.t === 'cmd') return a.out && a.out.length > most ? { ...a, out: tail(a.out, most) } : a
  if (a.t === 'edit') return { ...a, path: named(root, a.path) }
  return a.t === 'tool' ? { ...a, detail: plain(root, a.detail), ...(a.image ? { image: markFor(a.image) } : {}), ...(a.images ? { images: a.images.map((p) => markFor(p)) } : {}) } : a
}
// whole: with everything its commands printed.
export function light(e: Event, root: string, whole = false): Event {
  const most = whole ? Infinity : 600
  if (e.kind === 'say' || e.kind === 'hands') return { ...e, acts: e.acts.map((a) => step(root, a, most)) }
  if (e.kind === 'you') return e.files ? { ...e, files: e.files.map((p) => markFor(p)) } : e
  if (e.kind === 'image') return { ...e, path: markFor(e.path) }
  // What fits a project is read here, and set up in the room on the computer.
  if (e.kind === 'note') return e.setup ? { ...e, setup: undefined, text: afar(e) } : e.skill ? { ...e, skill: undefined } : e
  return e.kind === 'run' ? { ...e, cwd: placeOf(root, e.cwd), out: whole ? e.out : tail(e.out, 2000) } : e
}
export const subFor = (c: SubChat, root: string): SubChat => ({ ...c, acts: c.acts.map((a) => step(root, a, Infinity)) })
export const inboxFor = (all: Waiting[], rootOf: (room: string) => string): Waiting[] =>
  all.map((w) => ({ ...w, items: w.items.map((it) => (it.kind === 'run' ? { ...it, cwd: placeOf(rootOf(w.room), it.cwd) } : it)) }))

// Text handed back to the message boxes after a Stop belongs to the windows, not to a phone.
export const liveFor = ({ back, turns, runs, queued, ...live }: Live, root: string): Live => ({
  ...live, queued: queued.map((q) => (q.files ? { ...q, files: q.files.map((p) => markFor(p)) } : q)),
  turns: turns.map((t) => ({ ...t, acts: t.acts.map((a) => step(root, a)) })), runs: runs.map(({ raw, ...r }) => ({ ...r, cwd: placeOf(root, r.cwd), out: tail(r.out, 4000) })),
})

// The newest events up to a number and a weight a phone network carries at once.
const WEIGHT = 1.5e6
export function newest(all: Event[], root: string, end = all.length): { events: Event[]; more: boolean } {
  const events: Event[] = []
  let weight = 0
  for (let i = end - 1; i >= 0 && events.length < LAST; i--) {
    const e = light(all[i], root)
    weight += JSON.stringify(e).length
    if (events.length && weight > WEIGHT) break
    events.push(e)
  }
  return { events: events.reverse(), more: end > events.length }
}

export function roomFor(meta: RoomMeta, all: Event[], live: Live, after?: string): PhoneRoom {
  const at = after ? all.findLastIndex((e) => e.id === after) : -1
  const since = at >= 0 && all.length - at <= LAST
  return { meta: metaFor(meta), live: liveFor(live, meta.workspace), ...(since ? { events: all.slice(at + 1).map((e) => light(e, meta.workspace)), more: true, after } : newest(all, meta.workspace)) }
}

// One line of what was said last, for the list of rooms.
export function lastLine(events: Event[]): string | undefined {
  const e = events.findLast((x) => (x.kind === 'say' || x.kind === 'you') && !!x.text.trim())
  if (e?.kind !== 'say' && e?.kind !== 'you') return
  const line = e.text.split('\n').map((l) => l.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[\s>#*+-]+|[*_`]+/g, '').replace(/^\[(?: |x|X)\]\s*/, '').trim()).filter((l) => /[\p{L}\p{N}]/u.test(l)).at(e.kind === 'say' ? -1 : 0)
  return line ? line.slice(0, 140) : undefined
}
