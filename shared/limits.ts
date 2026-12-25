import type { PlanLimits, PlanWindow } from './types'

// What a plan window is about, how old its number is and when that number stops being true.
// A number is only ever one a provider reported; what changes here is how it may be shown.

const HOUR = 3600e3
const SPANS: Record<string, number> = { '5h': 5 * HOUR, day: 24 * HOUR, week: 7 * 24 * HOUR, month: 31 * 24 * HOUR }
const ORDER = Object.keys(SPANS)

// A name as it can stand in an id: "GPT-5.3-Codex-Spark" and the model "gpt-5.3-codex-spark" agree.
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// A window for one model or feature only (Week, Opus) has an id like week-opus, one for several
// week-claude+gpt.
export const scopeOf = (w: Pick<PlanWindow, 'id'>) => w.id.split('-').slice(1).join('-')
export const covers = (w: Pick<PlanWindow, 'id'>, model = '') => { const only = scopeOf(w); return !only || only.split('+').some((m) => slug(model).includes(m)) }

// The label inside a sentence: "week", or "Fable week" for one that holds for a model only.
export const called = (label: string, names: Record<string, string> = {}) => {
  const [span, ...of] = label.split(', ')
  return `${of.length ? `${of.join(', ')} ` : ''}${names[span] ?? span.toLowerCase()}`
}

// When the window starts over. One that has not begun has no time yet, and by its length after the
// reading it would have begun and ended, so nothing is known from then on.
const endOf = (w: PlanWindow, at: number) => w.resets ?? at + (SPANS[w.id.split('-')[0]] ?? 24 * HOUR)

// now: the number is current. old: true when it was read, a while ago. over: the window has
// started over since, so what is left of it is not known until the next reading.
export function ageOf(w: PlanWindow, at: number, now = Date.now()): 'now' | 'old' | 'over' {
  const read = w.at ?? at
  return endOf(w, read) <= now ? 'over' : now - read > 15 * 60e3 ? 'old' : 'now'
}

// The plan's own windows first, then those for one model, each from the shortest to the longest.
export const inOrder = (list: PlanWindow[]) =>
  [...list].sort((x, y) => scopeOf(x).localeCompare(scopeOf(y)) || ORDER.indexOf(x.id.split('-')[0]) - ORDER.indexOf(y.id.split('-')[0]))

// The windows of both readings, the newer number of each.
export function newest(a: { windows: PlanWindow[]; at: number } | undefined, b: { windows: PlanWindow[]; at: number }): PlanWindow[] {
  const by = new Map<string, PlanWindow>()
  for (const l of [a, b]) for (const w of l?.windows ?? []) {
    const x = { ...w, at: w.at ?? l!.at }
    const y = by.get(w.id)
    if (!y || x.at >= y.at!) by.set(w.id, x)
  }
  return inOrder([...by.values()])
}

// The windows Claude Code names in its own output (rate_limit_event), as it reads them from the
// headers of an answer: a share from 0 to 1 and the reset in seconds. An answer that got through
// at a full window contradicts itself, so that one is left for the provider's own page to say.
export function spoken(info: unknown): PlanWindow[] {
  const i = (info && typeof info === 'object' ? info : {}) as { status?: string; rateLimitType?: string; utilization?: number; resetsAt?: number; unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number } | undefined> }
  const out = new Map<string, PlanWindow>()
  const add = (id: string, label: string, w?: { utilization?: number; resetsAt?: number }) => {
    const used = w?.utilization
    if (typeof used !== 'number' || !(used >= 0 && used <= 1.2) || out.has(id) || (used >= 0.995 && i.status !== 'rejected')) return
    out.set(id, { id, label, used, resets: typeof w!.resetsAt === 'number' && w!.resetsAt > 0 ? w!.resetsAt * 1000 : undefined })
  }
  add('5h', '5 hours', i.unifiedWindows?.five_hour)
  add('week', 'Week', i.unifiedWindows?.seven_day)
  const named = ({ five_hour: ['5h', '5 hours'], seven_day: ['week', 'Week'], seven_day_opus: ['week-opus', 'Week, Opus'], seven_day_sonnet: ['week-sonnet', 'Week, Sonnet'] } as Record<string, [string, string]>)[i.rateLimitType ?? '']
  if (named) add(...named, i)
  return [...out.values()]
}

// Why the numbers are missing or old, and when they are read again. Nothing while they are current.
export function trouble(l: PlanLimits | undefined, now = Date.now()) {
  if (!l?.error || (l.windows.length && l.windows.every((w) => ageOf(w, l.at, now) === 'now'))) return null
  return { text: l.error, retry: l.retry && l.retry > now ? l.retry : undefined }
}
