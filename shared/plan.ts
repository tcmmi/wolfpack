import type { Event, PlanStep, Span } from './types'

// at: when it was closed, and ref the event that closed it. spans: the work that went into it, over
// every turn. since: from when a turn still running is at work on it.
export type Step = { text: string; done: boolean; who: string; at?: number; ref?: string; spans?: Span[]; since?: number }

const ITEM = /^\s*(?:[-*•]|\d+[.)])\s+\[( |x|X)\]\s+(.+?)\s*$/

// The letters and numbers of a step, in any script, without the case and marks around them.
const key = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim()
const starts = (x: string, y: string) => !!x && !!y && (x.startsWith(y) || y.startsWith(x))

// Two step texts are the same step when one starts the other, so "Write the hero" and
// "Write the hero section" match.
export const same = (a: string, b: string) => starts(key(a).slice(0, 32), key(b).slice(0, 32))

// The step of a list that is worded the same.
export const exactly = <T extends { text: string }>(list: T[], text: string) => list.find((s) => !!key(text) && key(s.text) === key(text))

// The step of a list that a text means: the one worded the same, else the one that starts with it
// or that it starts with, else one worded differently further on. Never a guess between two.
export function stepFor<T extends { text: string }>(list: T[], text: string): T | undefined {
  const only = (l: T[]) => (l.length === 1 ? l[0] : undefined)
  return exactly(list, text) ?? only(list.filter((s) => starts(key(s.text), key(text)))) ?? only(list.filter((s) => same(s.text, text)))
}

// The step each one of a new list was before: the one worded the same, else the only one like it,
// else, in a list that is mostly the same, the one that stood in its place.
function before<T extends { text: string }>(prev: T[], next: { text: string }[]): (T | undefined)[] {
  const left = new Set(prev)
  const out: (T | undefined)[] = next.map((s) => { const hit = exactly([...left], s.text); if (hit) left.delete(hit); return hit })
  const take = (i: number, hit?: T) => { if (!out[i] && hit && left.delete(hit)) out[i] = hit }
  next.forEach((s, i) => { if (!out[i] && left.size) take(i, stepFor([...left], s.text)) })
  if (left.size && out.filter(Boolean).length * 2 >= next.length) next.forEach((_, i) => take(i, prev[i]))
  return out
}

// One more stretch of work. One that goes straight on from the last makes that one longer.
function onto(spans: Span[] = [], s: Span): Span[] {
  const last = spans[spans.length - 1]
  if (!last || last.to !== s.from || last.of || s.of) return [...spans, s]
  const tokens = (last.tokens ?? 0) + (s.tokens ?? 0)
  return [...spans.slice(0, -1), { from: last.from, to: s.to, ...(tokens ? { tokens } : {}) }]
}

// A new plan after a finished one is other work, also where a step is worded like one of the last.
const anew = (prev: { done: boolean }[], next: { done: boolean }[]) => prev.every((s) => s.done) && next.some((s) => !s.done)

// A turn's plan after a change to it, with the work since the last change given to the steps it went
// into: those the change closed, else the one that was open. span is that stretch of work.
export function worked(prev: PlanStep[], next: PlanStep[], span: Span): PlanStep[] {
  const was = before(prev, next)
  const fresh = anew(prev, next)
  const shut = next.filter((s, i) => s.done && !was[i]?.done)
  const open = prev.find((s) => !s.done)
  return next.map((s, i) => {
    const p = s.done || !fresh ? was[i] : undefined
    const mine = span.to > span.from && (shut.length ? shut.includes(s) : !!open && was[i] === open)
    const spans = mine ? onto(p?.spans, shut.length > 1 ? { ...span, of: shut.length } : span) : p?.spans
    const at = !s.done ? undefined : p?.done ? p.at : span.to
    return { text: s.text, done: s.done, ...(at ? { at } : {}), ...(spans?.length ? { spans } : {}) }
  })
}

// A plan with the steps closed that a crewmate's answer ticks.
export const ticked = (steps: PlanStep[], answer: string): PlanStep[] => tick(steps.map((s) => ({ ...s, who: '' })), checklists(answer).flat(), '').map(({ text, done }) => ({ text, done }))

// The steps in what a tool was given: Wolfpack's own, Codex's todo_list, OpenCode's todowrite or
// Antigravity's update_steps, where one it skipped is dealt with as well.
export function stepsOf(list: unknown): PlanStep[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((s) => {
    const o = (typeof s === 'string' ? { text: s } : s ?? {}) as Record<string, unknown>
    const text = String(o.text ?? o.step ?? o.content ?? o.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
    return text && o.status !== 'cancelled' ? [{ text, done: o.done === true || o.completed === true || /^(?:completed|done|skipped)$/.test(String(o.status)) }] : []
  }).slice(0, 30)
}

// A step that names a crewmate, "Tests for the collector (Codex)" or "@codex: tests", is theirs.
function named(text: string, crew: { id: string; short: string }[]) {
  const tags = [...text.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].toLowerCase())
  const at = text.toLowerCase().match(/@([\w-]+)/)?.[1]
  return crew.find((a) => {
    const name = a.short.toLowerCase().replace(/[^\w ]/g, '').trim()
    return at === a.id.toLowerCase() || (!!name && tags.some((t) => new RegExp(`\\b${name}\\b`).test(t)))
  })?.id
}

// The newest checklist an agent wrote is the plan. Later ticks from anyone update it by matching
// the start of the step, so "- [x] Write the hero" closes "- [ ] Write the hero section".
// A step is credited to the agent who ticked it; an agent posting the whole list again with
// everything ticked does not take over steps that others finished.
// A plan set through a tool is taken as it is, with steps opened again. A crewmate helping out
// ticks steps, but the list it keeps for its own work is not the room's plan.
export function plan(events: Event[], crew: { id: string; short: string }[] = []): Step[] {
  let steps: Step[] = []
  for (const e of events) steps = advance(steps, e, crew)
  return steps
}

// A plan carried on through more events, such as the turns still being written.
export function planOn(steps: Step[], events: Event[], crew: { id: string; short: string }[] = []): Step[] {
  for (const e of events) steps = advance(steps, e, crew)
  return steps
}

// The plan as it stood just before each event, by event id, so a message can show only what it
// changed instead of the whole list again.
export function plansBefore(events: Event[]): Map<string, Step[]> {
  const out = new Map<string, Step[]>()
  let steps: Step[] = []
  for (const e of events) {
    out.set(e.id, steps)
    steps = advance(steps, e, [])
  }
  return out
}

// A reply, also one still being written: that has the time it started as both its start and its end,
// and since, from when the open step has been worked on.
export type Going = Event & { since?: number }
type Said = Extract<Event, { kind: 'say' | 'hands' }> & { since?: number }

// One event's effect on the plan. Returns a new list and never changes the one it was given.
function advance(steps: Step[], e: Event, crew: { id: string; short: string }[]): Step[] {
  if (e.kind !== 'say' && e.kind !== 'hands') return steps
  // Side by side, each answer has a list of its own and none of them is the room's.
  if (e.kind === 'say' && e.arena) return steps
  return timed(steps, moved(steps, e, crew), e)
}

function moved(steps: Step[], e: Said, crew: { id: string; short: string }[]): Step[] {
  const who = e.kind === 'say' ? e.who : e.to
  const lists = checklists((e.kind === 'say' ? e.text : e.answer) ?? '')
  if (e.kind === 'say' && e.steps) {
    const set = e.steps.map((s) => {
      const prev = exactly(steps, s.text)
      return { text: s.text, done: s.done, who: named(s.text, crew) ?? (prev?.done ? prev.who : s.done ? who : prev?.who ?? who) }
    })
    return tick(set, lists.flat(), who)
  }
  if (!lists.length) return steps
  const open = steps.some((s) => !s.done)
  // An answer, to a tool or to an "@handle:" line, is help: whatever list it holds only ticks.
  if (e.inside || e.kind === 'hands' || (e.kind === 'say' && e.helps)) return tick(steps, lists.flat(), who)
  const items = lists.filter(whole).pop() ?? lists.flat()
  if (!items.length) return steps
  // Some of the plan's steps posted again tick it. They do not take the rest of it away, and nor
  // does a report of what is done, mostly its steps, while others are open. Posted again from its
  // first step with one still open, it is the plan as it stands now: that is how an agent without
  // a plan tool drops steps.
  const hits = new Set(items.flatMap((i) => stepFor(steps, i.text) ?? []))
  const restated = stepFor(steps, items[0].text) === steps[0] && items.some((i) => !i.check)
  const part = open && !restated && (hits.size === items.length ? items.length < steps.length : hits.size * 2 > items.length && items.every((i) => i.check) && steps.some((s) => !s.done && !hits.has(s)))
  if (whole(items) && !part) {
    // The plan posted again keeps its ticks. A new plan starts open, also where a step is worded
    // like one of the last.
    const again = open && items.filter((i) => exactly(steps, i.text)).length * 2 >= items.length
    return items.map((i) => {
      const prev = exactly(steps, i.text)
      const done = !!i.check || (again && !!prev?.done)
      const owner = named(i.text, crew) ?? (prev?.done ? (done ? prev.who : who) : done ? who : prev?.who ?? who)
      return { text: i.text, done, who: owner }
    })
  }
  // A few lines: ticks close their steps, and a new open step joins the end of the plan.
  const next = tick(steps, items, who)
  for (const i of items) if (!i.check && next.length && !stepFor(next, i.text)) next.push({ text: i.text, done: false, who })
  return next
}

// The plan an event left, with when its steps were closed and the time that went into them. A turn
// that set the plan through a tool kept count itself. For any other, a step it ticks took the work
// since the tick before, and what is left went into the step still open.
function timed(prev: Step[], next: Step[], e: Said): Step[] {
  const open = next.findIndex((s) => !s.done)
  const who = e.kind === 'say' ? e.who : e.to
  const helps = !!e.inside || (e.kind === 'say' && !!e.helps)
  // A turn that left the plan alone was at work on it where the open step is its own.
  const own = open >= 0 && !helps && (next !== prev || e.kind === 'hands' || next[open].who === who)
  if (next === prev && !own) return prev
  const from = e.began ?? (e.ms ? e.at - e.ms : e.at)
  const going = e.began !== undefined && e.at <= e.began
  const was = next === prev ? prev : before(prev, next)
  const fresh = next !== prev && anew(prev, next)
  const kept = e.kind === 'say' && e.began !== undefined ? e.steps : undefined
  const text = (e.kind === 'say' ? e.text : e.answer) ?? ''
  const rows = next === prev || kept ? [] : lines(text)
  // A line was written right after the last thing done before it. Without the times of what was
  // done, all there is to go by is the end of the turn.
  const told = e.acts?.filter((a) => a.at !== undefined && a.mark !== undefined) ?? []
  const when = (mark?: number) => (mark === undefined || !told.length ? e.at : told.reduce((t, a) => (a.mark! <= mark && a.at! > t ? a.at! : t), from))
  const out = next.map((s, i): Step => {
    const p = s.done || !fresh ? was[i] : undefined
    const mine = kept?.[i]
    const spans = [...(p?.spans ?? []), ...(mine?.spans ?? [])]
    const at = !s.done ? undefined : p?.done ? p.at : mine?.at ?? when(rows.find((r) => r.check && stepFor(next, r.text) === s)?.at)
    const ref = !s.done ? undefined : p?.done ? p.ref : e.id
    return { text: s.text, done: s.done, who: s.who, ...(at ? { at } : {}), ...(ref ? { ref } : {}), ...(spans.length ? { spans } : {}), ...(!s.done && p?.since ? { since: p.since } : {}) }
  })
  if (kept) {
    if (going && open >= 0) out[open].since = e.since ?? from
    return out
  }
  // A plan first written down in this turn starts there.
  let at = was.some(Boolean) || !told.length ? from : when(rows[0]?.at)
  const shut = out.filter((s, i) => s.done && !was[i]?.done)
  for (const t of [...new Set(shut.map((s) => s.at ?? 0))].sort((a, b) => a - b)) {
    if (t <= at) continue
    const both = shut.filter((s) => s.at === t)
    for (const s of both) s.spans = onto(s.spans, { from: at, to: t, ...(both.length > 1 ? { of: both.length } : {}) })
    at = t
  }
  if (own && going) out[open].since = at
  else if (own && e.at > at) out[open].spans = onto(out[open].spans, { from: at, to: e.at })
  return out
}

// The checklist lines of a text and where each stands in it, code blocks left out.
function lines(text: string) {
  const out: { text: string; check: boolean; at: number }[] = []
  let fenced = false
  let at = 0
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const m = fenced ? null : line.match(ITEM)
    if (m) out.push({ text: m[2], check: m[1] !== ' ', at })
    at += line.length + 1
  }
  return out
}

// The steps with those ticked in a message closed, credited to whoever closed them.
function tick(steps: Step[], items: Item[], who: string): Step[] {
  const next = steps.map((s) => ({ ...s }))
  for (const i of items) {
    const hit = i.check ? stepFor(next, i.text) : undefined
    if (hit && !hit.done) Object.assign(hit, { done: true, who })
  }
  return next
}

// A checklist in a later message that repeats the room's plan shows only what it changes: steps
// it ticks, and steps that are new. A repeat that changes nothing disappears; a different list
// is left alone, and so is a new plan after a finished one, which may share some of its steps.
export function sincePlan<B>(blocks: B[], itemsOf: (b: B) => Item[] | undefined, prior: { text: string; done: boolean }[]): B[] {
  if (!prior.length) return blocks
  const finished = prior.every((s) => s.done)
  return blocks.filter((b) => {
    const items = itemsOf(b)
    if (!items?.length || items.some((i) => i.check === undefined)) return true
    if (finished && items.some((i) => !i.check)) return true
    const known = items.map((i) => stepFor(prior, i.text))
    const matched = known.filter(Boolean).length
    if (matched < items.length && !(matched >= 2 && matched * 2 >= prior.length)) return true
    const changed = items.filter((i, n) => !known[n] || (i.check && !known[n]!.done))
    items.splice(0, items.length, ...changed)
    return changed.length > 0
  })
}

type Item = { text: string; check?: boolean }

// A whole plan rather than a few ticks: three steps or more, or at least two still open.
const whole = (items: Item[]) => items.length >= 3 || items.filter((i) => !i.check).length >= 2

// The checklists of one message: repeated copies of a list fold into one, the way the message shows
// them, and when a message holds different lists the last whole one is the plan, as across messages.
// Blank lines do not end a list; any other line does. A list inside a code block is code. A tick
// after a blank line was written later and may shorten its step; in one list, two steps are two.
function checklists(text: string): Item[][] {
  const lists: Item[][] = []
  let open = false
  let fenced = false
  let apart = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const m = fenced ? null : line.match(ITEM)
    if (m) {
      if (!open) lists.push([])
      const list = lists[lists.length - 1]
      // A step ticked further down the same list closes it rather than joining it twice.
      const hit = m[1] !== ' ' ? (apart ? stepFor : exactly)(list, m[2]) : undefined
      if (hit) hit.check = true
      else list.push({ text: m[2], check: m[1] !== ' ' })
      open = true
    } else if (line.trim()) open = false
    apart = !line.trim()
  }
  return foldChecklists(lists, (l) => l)
}

// Agents post their checklist again as they work, with more steps ticked. Within one message the
// first copy stays where it is and takes each later state: a list whose steps are all in it ticks
// them, a fuller list that shares most of its steps replaces it, and either later copy is dropped.
// A list about something else is left alone.
export function foldChecklists<B>(blocks: B[], itemsOf: (b: B) => Item[] | undefined): B[] {
  const out: B[] = []
  const kept: Item[][] = []
  for (const b of blocks) {
    const items = itemsOf(b)
    if (!items?.length || items.some((i) => i.check === undefined)) {
      out.push(b)
      continue
    }
    const shared = (into: Item[]) => items.filter((i) => stepFor(into, i.text)).length
    const covered = kept.find((into) => shared(into) === items.length)
    if (covered) {
      for (const i of items) {
        const hit = stepFor(covered, i.text)
        if (hit) hit.check = i.check
      }
      continue
    }
    const fuller = kept.find((into) => shared(into) >= 2 && shared(into) * 2 >= into.length)
    if (fuller) {
      fuller.splice(0, fuller.length, ...items.map((i) => ({ ...i })))
      continue
    }
    kept.push(items)
    out.push(b)
  }
  return out
}

// A line that starts with a crewmate's handle is a request to them: "@grok: what is trending".
export function asks(text: string, handles: string[]) {
  const out: { to: string; ask: string }[] = []
  const rest: string[] = []
  let fenced = false
  for (const line of text.split('\n')) {
    // Only "@handle:" asks. "@codex, thanks" is talk, and a line inside a code block is code. Small
    // models dress the line up: bullets, numbers, quotes and headings in front, any of them stacked,
    // and bold, italics or backticks around the handle ("> - **@codex**: ..."), so all of that is
    // looked past. A checklist step that names someone is a plan, not an ask. Each mark can be
    // matched one way only: a pattern with a choice at every mark took minutes on a long row of #.
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const m = fenced ? null : line.match(/^(?:[-*+>#\s]|\d+[.)])*[*_`]*@([a-z][\w-]*?)[*_`]*\s*:[*_`\s]*(.+?)\s*$/i)
    const to = m && handles.find((h) => h.toLowerCase() === m[1].toLowerCase())
    if (m && to) out.push({ to, ask: m[2].trim() })
    else rest.push(line)
  }
  return { asks: out, text: rest.join('\n').trim() }
}
