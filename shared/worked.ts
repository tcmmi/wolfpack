import type { Step } from './plan'
import { didOf, silent, sumOf } from './steps'
import type { Act, Event, LiveTurn, Span } from './types'

// What went into the steps of the plan, from what the room wrote down while the work ran. Nothing
// here is estimated: what was not recorded is left out.

type Range = [number, number]

// Stretches of time in order, those that touch or overlap made one.
export function union(list: Range[]): Range[] {
  const out: Range[] = []
  for (const [a, b] of list.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

// What two of them share, and what is left of one without the other.
function both(a: Range[], b: Range[]): Range[] {
  const out: Range[] = []
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const from = Math.max(a[i][0], b[j][0])
    const to = Math.min(a[i][1], b[j][1])
    if (to > from) out.push([from, to])
    if (a[i][1] < b[j][1]) i++
    else j++
  }
  return out
}
function without(a: Range[], b: Range[]): Range[] {
  const out: Range[] = []
  for (let [from, to] of a) {
    for (const [x, y] of b) {
      if (y <= from || x >= to) continue
      if (x > from) out.push([from, x])
      from = y
    }
    if (to > from) out.push([from, to])
  }
  return out
}
const long = (list: Range[]) => list.reduce((n, [a, b]) => n + b - a, 0)

// Where the time of a step went. Each moment counts once, for the first of these it was: waiting
// for the person, a crewmate or subagent at work, and so on; the rest is thinking and writing.
export type Lane = 'think' | 'change' | 'run' | 'read' | 'web' | 'pc' | 'use' | 'crew' | 'wait'
const FIRST: Lane[] = ['wait', 'crew', 'run', 'pc', 'web', 'change', 'read', 'use']
const SHOWN: Lane[] = ['think', 'change', 'run', 'read', 'web', 'pc', 'use', 'crew', 'wait']
const LANE = { read: 'read', code: 'read', page: 'web', web: 'web', x: 'web', find: 'web', skill: 'web', hand: 'use', run: 'run', change: 'change', agent: 'crew', pc: 'pc', use: 'use' } as const
const CREW = /(?:^|__|\.)(?:ask_crewmate|bring_in|make_image|search_x|search_web|find_skills)$/

function laneOf(a: Act): Lane {
  return a.t === 'tool' && CREW.test(a.name) ? 'crew' : LANE[didOf(a).kind]
}

// The same for what an agent is doing this moment, from the words the room shows for it.
function laneNow(now: string): Lane | undefined {
  if (now.startsWith('~')) return undefined
  const [name, ...rest] = now.split(' ')
  if (/^(?:\$|run_terminal_command|run_shell_command|run_command|Bash|PowerShell|shell|exec_command)$/.test(name)) return 'run'
  if (/^(?:Edit|MultiEdit|NotebookEdit|Write|write_file|create_file|edit_file|replace|search_replace)$/.test(name)) return 'change'
  return laneOf({ t: 'tool', name, detail: rest.join(' ') })
}

// A turn as it counts here: who took it, when, what it did, and whether it was help for another.
type Turn = { id: string; who: string; from: number; to: number; helps: boolean; acts: Act[]; waits: Range[]; doing?: { lane: Lane; from: number } }

export function turnsOf(events: Event[], live: LiveTurn[] = [], now = Date.now()): Turn[] {
  const said = events.flatMap((e): Turn[] => {
    if ((e.kind !== 'say' && e.kind !== 'hands') || (e.kind === 'say' && e.arena)) return []
    // Rooms from before turns kept their start have how long a reply took.
    const from = e.began ?? (e.ms ? e.at - e.ms : e.at)
    return [{ id: e.id, who: e.kind === 'say' ? e.who : e.to, from, to: e.at, helps: e.kind === 'hands' || !!e.helps, acts: e.acts ?? [], waits: (e.waits ?? []).map(([a, b]): Range => [a, b ?? e.at]) }]
  })
  const saying = live.filter((t) => !t.arena).map((t): Turn => {
    const lane = t.now && t.nowAt ? laneNow(t.now) : undefined
    return { id: t.id, who: t.who, from: t.started, to: now, helps: t.kind === 'hands' || !!t.helps, acts: t.acts, waits: (t.waits ?? []).map(([a, b]): Range => [a, b ?? now]), ...(lane ? { doing: { lane, from: t.nowAt! } } : {}) }
  })
  return [...said, ...saying]
}

const spansOf = (s: Step, now: number): Span[] => [...(s.spans ?? []), ...(s.since && s.since < now ? [{ from: s.since, to: now }] : [])]
const waiting = (turns: Turn[]) => union(turns.flatMap((t) => t.waits))

// How long a step has been worked on, without the time an agent waited for the person.
export const spent = (s: Step, turns: Turn[], now = Date.now()) => long(without(union(spansOf(s, now).map((x): Range => [x.from, x.to])), waiting(turns)))

export type Work = {
  ms: number
  waited: number
  from: number
  to: number
  // How many steps were closed at the same moment, this one with them: the time was for all of them.
  of: number
  // The replies the work was spread over, who gave them, and who helped.
  replies: number
  who: string[]
  helped: string[]
  // Where the time went, over the time: each cell is a slot of it, and holds how much of the slot.
  // vague: most of what was done came without how long it ran, so the rest is not only thinking.
  lanes: { lane: Lane; ms: number; cells: number[] }[]
  vague?: boolean
  acts: Act[]
  done: string
  failed: number
  files: string[]
  commands: number
  longest?: { command: string; ms: number }
  tokens?: number
}

export const CELLS = 26

// What went into some stretches of time.
function during(spans: Span[], turns: Turn[], now: number): Work | null {
  const all = union(spans.map((s): Range => [s.from, s.to]))
  if (!all.length) return null
  const [from, to] = [all[0][0], all[all.length - 1][1]]
  const there = turns.filter((t) => t.to > from && t.from < to && both([[t.from, t.to]], all).length)
  const at = (t: number) => all.some(([a, b]) => t > a && t <= b)
  // What was done has its time. In rooms from before that, a turn that went into it whole counts.
  const acts = there.flatMap((t) => {
    const whole = !without([[t.from, t.to]], all).length
    return t.acts.filter((a) => { const end = a.at ?? (a.t === 'agent' && a.ms !== undefined ? a.started + a.ms : undefined); return end === undefined ? whole : at(end) })
  })
  const taken = new Map<Lane, Range[]>()
  const put = (lane: Lane, r: Range) => { if (r[1] > r[0]) taken.set(lane, [...(taken.get(lane) ?? []), r]) }
  for (const t of there) {
    for (const w of t.waits) put('wait', w)
    // What a crewmate did while it helped is its own; for the room it was help.
    if (t.helps) { put('crew', [t.from, t.to]); continue }
    for (const a of t.acts) {
      if (a.t === 'agent') {
        const to = a.ms === undefined ? t.to : a.started + a.ms
        // The agent goes on by itself while one works in the background, so it only waited for it
        // from its own last step on.
        const own = a.back ? t.acts.reduce((m, x) => (x.t !== 'agent' && x.at && x.at <= to ? Math.max(m, x.at) : m), a.started) : a.started
        put('crew', [own, to])
      } else if (a.at && a.ms) put(laneOf(a), [a.at - a.ms, a.at])
    }
    if (t.doing) put(t.doing.lane, [t.doing.from, t.to])
  }
  const lanes = new Map<Lane, Range[]>()
  let left = all
  for (const lane of FIRST) {
    const mine = both(union(taken.get(lane) ?? []), left)
    if (mine.length) lanes.set(lane, mine)
    left = without(left, mine)
  }
  lanes.set('think', left)
  // An agent that never says when a step began has only its whole time to show.
  const told = [...lanes.keys()].some((l) => l !== 'think')
  const waited = long(lanes.get('wait') ?? [])
  const shown = acts.filter((a) => !silent(a))
  const own = there.filter((t) => !t.helps).flatMap((t) => t.acts.filter((a) => shown.includes(a)))
  const vague = own.filter((a) => a.ms === undefined).length * 2 > own.length
  const cmds = shown.filter((a): a is Extract<Act, { t: 'cmd' }> => a.t === 'cmd')
  const longest = cmds.reduce<Work['longest']>((m, a) => ((a.ms ?? 0) >= 1000 && a.ms! > (m?.ms ?? 0) ? { command: a.command, ms: a.ms! } : m), undefined)
  const tokens = spans.reduce((n, s) => n + (s.tokens ?? 0), 0)
  const sum = sumOf(shown)
  const lead = [...new Set(there.filter((t) => !t.helps).map((t) => t.who))]
  return {
    ms: long(all) - waited, waited, from, to,
    of: spans.reduce((n, s) => Math.max(n, s.of ?? 1), 1),
    replies: there.filter((t) => !t.helps).length,
    who: lead, helped: [...new Set(there.filter((t) => t.helps && !lead.includes(t.who)).map((t) => t.who))],
    lanes: told ? SHOWN.flatMap((lane) => { const r = lanes.get(lane) ?? []; const ms = long(r); return ms >= 1000 ? [{ lane, ms, cells: slots(r, all) }] : [] }) : [],
    ...(vague ? { vague } : {}),
    acts: shown, done: sum.text, failed: sum.failed,
    files: [...new Set(shown.flatMap((a) => (a.t === 'edit' ? [a.path] : [])))],
    commands: cmds.length, ...(longest ? { longest } : {}), ...(tokens ? { tokens } : {}),
  }
}

// How much of each slot of a time some stretches of it fill. Breaks between replies take no room.
function slots(part: Range[], all: Range[]): number[] {
  const slot = long(all) / CELLS
  const out = new Array<number>(CELLS).fill(0)
  let before = 0
  for (const [a, b] of all) {
    for (const [x, y] of both(part, [[a, b]])) {
      const [from, to] = [before + x - a, before + y - a]
      for (let i = Math.floor(from / slot); i < CELLS && i * slot < to; i++) out[i] += Math.max(0, Math.min(to, (i + 1) * slot) - Math.max(from, i * slot)) / slot
    }
    before += b - a
  }
  return out.map((v) => Math.min(1, v))
}

// A step's stretches with the one still going on, and the tokens the agent has written in it where
// its plan moves through a tool, which says how many there were by then.
export function withNow(s: Step, live: LiveTurn[], now: number): Span[] {
  const t = s.since ? live.find((t) => (t.since ?? t.started) === s.since && !!t.tokens) : undefined
  return spansOf(s, now).map((x) => (t && x.from === s.since && x.to === now ? { ...x, tokens: Math.max(0, t.tokens! - (t.wrote ?? 0)) } : x))
}

// What went into one step, or null where the room did not keep count.
export const workOn = (s: Step, events: Event[], live: LiveTurn[] = [], now = Date.now()) => during(withNow(s, live, now), turnsOf(events, live, now), now)

export type Tally = {
  work: Work | null
  // Per step: how long it took, and the step it was closed together with, whose time it shares.
  steps: { ms: number; share: number; as?: number }[]
}

// The whole plan: what went into it, and each step's part of that.
export function workOf(steps: Step[], events: Event[], live: LiveTurn[] = [], now = Date.now()): Tally {
  const turns = turnsOf(events, live, now)
  const ms = steps.map((s) => spent(s, turns, now))
  // Steps closed at one moment have the same last stretch. The one worked on before that as well
  // stands for it, else the first.
  const as = steps.map((s, i) => {
    const last = s.spans?.[s.spans.length - 1]
    if (!s.done || !last?.of || s.spans!.length > 1) return undefined
    let k = i
    steps.forEach((x, n) => { if (x.done && x.spans?.some((y) => y.of && y.from === last.from && y.to === last.to) && (x.spans.length > steps[k].spans!.length || (x.spans.length === steps[k].spans!.length && n < k))) k = n })
    return k === i ? undefined : k
  })
  const total = ms.reduce((n, x, i) => n + (as[i] === undefined ? x : 0), 0)
  return {
    work: during(steps.flatMap((s, i) => (as[i] === undefined ? withNow(s, live, now) : [])), turns, now),
    steps: ms.map((x, i) => ({ ms: x, share: total && as[i] === undefined ? x / total : 0, ...(as[i] === undefined ? {} : { as: as[i] }) })),
  }
}

// A length of time the way a person says it: "38 s", "2 min 10 s", "43 min", "1 h 12 min". Like a
// clock, it only counts what is full.
export function lasted(ms: number): string {
  const s = Math.floor(ms / 1000)
  if (s < 1) return 'under 1 s'
  if (s < 60) return `${s} s`
  if (s < 600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}

// How long is left until something is back, compact enough for a menu row and always counting at
// the smallest unit it shows: `9s`, `4m 09s`, `2h 14m 09s`, `6d 4h 12m`. Seconds are padded with a
// larger unit before them, so a live timer keeps one width as it ticks.
export function backIn(until: number, at = Date.now()): string {
  const s = Math.max(0, Math.floor((until - at) / 1000))
  if (!s) return 'now'
  const two = (n: number) => String(n).padStart(2, '0')
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${two(s % 60)}s`
  if (s < 86400) return `${Math.floor(s / 3600)}h ${two(Math.floor(s / 60) % 60)}m ${two(s % 60)}s`
  return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h ${Math.floor(s / 60) % 60}m`
}
