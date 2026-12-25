import type { Act, Event, Inside } from './types'

// A turn's text split at each of the given points. They stand where a paragraph ended when an
// agent stopped writing to do something; one that has slipped into a paragraph, because the text
// was cleaned up since, goes to the nearer end of it, so no sentence is cut in two.
export function cut(text: string, marks: number[]): string[] {
  const out: string[] = []
  let from = 0
  let last = -1
  for (const m of marks) {
    if (m === last) { out.push(''); continue }
    last = m
    let at = Math.min(Math.max(m, from), text.length)
    const low = Math.max(from, at - 2)
    const near = at < text.length ? text.slice(low, at + 4).indexOf('\n\n') : -1
    if (near >= 0) at = low + near
    else if (at > from && at < text.length) {
      const back = text.lastIndexOf('\n\n', at)
      const next = text.indexOf('\n\n', at)
      const [start, end] = [back >= from ? back : from, next < 0 ? text.length : next]
      at = at - start <= end - at ? start : end
    }
    out.push(text.slice(from, at).trim())
    from = at
  }
  out.push(text.slice(from).trim())
  return out
}

// What a turn holds, in the order it happened: words, runs of steps, and the help it called for.
// loose: steps from before each was kept with its place, which stand together after the words.
export type Part<H = never> = { t: 'text'; text: string } | { t: 'acts'; acts: Act[]; loose?: true } | { t: 'help'; help: H }

const by = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1)
// Two places among the steps: the first number that differs decides, and what stands under a step
// comes right after it.
const along = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return by(a[i] ?? -1, b[i] ?? -1)
  return 0
}

// Everything in a turn is placed by how much of the text came before it, then by how many steps.
export function timeline<H = never>(text: string, acts: Act[], helps: (Pick<Inside, 'mark' | 'acts' | 'since'> & { help: H })[] = []): Part<H>[] {
  type Place = { mark: number; way: number[] }
  type Item = Place & { since: number; act?: Act; help?: H }
  // A subagent that another one started stands under that one, not where the agent itself had got
  // to by then.
  const sent = new Map(acts.flatMap((a, n) => (a.t === 'agent' ? [[a.id, n] as const] : [])))
  const place = (n: number): Place => {
    const act = acts[n]
    const up = act.t === 'agent' && act.up ? sent.get(act.up) ?? n : n
    if (up >= n) return { mark: act.mark ?? Infinity, way: [n] }
    const over = place(up)
    return { mark: over.mark, way: [...over.way, n] }
  }
  const items: Item[] = [
    ...acts.map((act, n) => ({ ...place(n), since: 0, act })),
    ...helps.map((h) => ({ mark: h.mark, way: [h.acts === undefined ? Infinity : h.acts - 0.5], since: h.since ?? 0, help: h.help })),
  ]
  items.sort((a, b) => by(a.mark, b.mark) || along(a.way, b.way) || by(a.since, b.since))
  const words = cut(text, items.map((i) => i.mark))
  const out: Part<H>[] = []
  items.forEach((item, i) => {
    if (words[i]) out.push({ t: 'text', text: words[i] })
    if (!item.act) { out.push({ t: 'help', help: item.help as H }); return }
    const loose = item.act.mark === undefined
    const run = out[out.length - 1]
    if (run?.t === 'acts' && !!run.loose === loose) run.acts.push(item.act)
    else out.push({ t: 'acts', acts: [item.act], ...(loose ? { loose: true as const } : {}) })
  })
  if (words[words.length - 1]) out.push({ t: 'text', text: words[words.length - 1] })
  return out
}

// Where a point of a turn's live text is in the text the room keeps of it. That one can be
// shorter: cleaned up, without the lines that asked someone, or only the last message.
export function placer(live: string, kept: string): (mark: number) => number {
  const at = kept ? live.lastIndexOf(kept) : -1
  if (at >= 0) return (m) => Math.min(Math.max(m - at, 0), kept.length)
  // Line by line: each is looked for among the kept ones, from the last one found on. Letters and
  // numbers decide, so a line that only lost a stray mark is still the same line.
  const key = (line: string) => line.replace(/[^\p{L}\p{N}]+/gu, '')
  const places = new Map<string, number[]>()
  let pos = 0
  for (const line of kept.split('\n')) {
    pos += line.length + 1
    const k = key(line)
    if (k) places.set(k, [...(places.get(k) ?? []), pos - 1])
  }
  const found: { live: number; kept: number }[] = []
  let seen = -1
  pos = 0
  for (const line of live.split('\n')) {
    pos += line.length + 1
    const hit = places.get(key(line))?.find((p) => p > seen)
    if (hit === undefined) continue
    seen = hit
    found.push({ live: pos - 1, kept: hit })
  }
  return (m) => found.findLast((f) => f.live <= m)?.kept ?? 0
}

type Say = Extract<Event, { kind: 'say' }>

// The help a turn called for, each with its place in the text the room kept of that turn.
export const helpIn = (e: Pick<Say, 'marks'> | undefined, list: Event[]) => list.map((h) => ({ ...h.inside!, mark: e?.marks?.[h.id] ?? h.inside!.mark, help: h }))

// The room in reading order for exports: help a turn called for while it ran sits inside that
// turn, where it was asked for, instead of before the whole turn. Each piece keeps the steps
// taken in it; the turn's proof and plan stay with its last piece.
export function weave(events: Event[]): Event[] {
  const hosts = new Set(events.flatMap((e) => (e.kind === 'say' && e.turn ? [e.turn] : [])))
  const inner = new Map<string, Event[]>()
  for (const e of events) if (e.inside && hosts.has(e.inside.turn)) inner.set(e.inside.turn, [...(inner.get(e.inside.turn) ?? []), e])
  const out: Event[] = []
  for (const e of events) {
    if (e.inside && hosts.has(e.inside.turn)) continue
    const list = e.kind === 'say' && e.turn ? inner.get(e.turn) : undefined
    if (e.kind !== 'say' || !list) { out.push(e); continue }
    let text = ''
    let acts: Act[] = []
    let n = 0
    for (const p of timeline(e.text, e.acts, helpIn(e, list))) {
      if (p.t === 'text') text += (text ? '\n\n' : '') + p.text
      else if (p.t === 'acts') acts.push(...p.acts.map((a) => ({ ...a, mark: text.length })))
      else {
        if (text || acts.length) out.push({ ...e, id: `${e.id}:${n++}`, text, acts, proof: undefined, usage: undefined, error: undefined, steps: undefined })
        out.push(p.help)
        text = ''
        acts = []
      }
    }
    out.push({ ...e, text, acts })
  }
  return out
}
