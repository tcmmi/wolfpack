import type { Act, SubChat } from '../../shared/types'

// The subagents of one turn. Each has a row among the steps of whoever started it, and a chat of
// its own: what it was asked, said and did, in the order it happened. The parsers tell this what
// they hear; it keeps the two in step and says what changed.

export type Sub = Extract<Act, { t: 'agent' }>
// off: how many characters went from the front of its words, so a place noted before still fits.
// last: the words it said last.
// woken: it was done once and written to again, so what a tool counts for its last run is not all.
type One = { row: Sub; chat: SubChat; off: number; last: string; woken?: boolean }
export type Ending = { failed?: boolean; report?: string; note?: string; ms?: number; tools?: number; tokens?: number }

// A very long chat keeps its end, and gives a stretch away at a time rather than a line at each step.
const STEPS = 400
const WORDS = 40_000
const SLACK = 1.25

// Whether two texts are one: a long one is sometimes passed on cut short.
const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) > 200 && (a.startsWith(b) || b.startsWith(a)))
// The start of a report as one line, for the row: its words, without tables and what marks a list.
const gist = (text: string) => text.replace(/^\s*\|.*$/gm, '').replace(/^\s*(?:#+|[-*•]|\d+[.)])\s+/gm, '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim().slice(0, 200) || undefined

// acts: the steps of the turn the rows belong to.
export function subagents(acts: Act[]) {
  const all = new Map<string, One>()
  // What else a subagent is called: its task, the agent behind it, a later call that woke it.
  const names = new Map<string, string>()
  const rows = new Set<One>()
  const chats = new Set<One>()

  const of = (name?: unknown) => (typeof name === 'string' ? all.get(names.get(name) ?? name) : undefined)
  const at = (id: string) => { const s = of(id); return s ? s.off + s.chat.text.length : 0 }
  // The row of one that another subagent started stands in that one's chat as well.
  const moved = (s: One) => {
    rows.add(s)
    const up = of(s.row.up)
    const i = up ? up.chat.acts.findIndex((a) => a.t === 'agent' && a.id === s.row.id) : -1
    if (i < 0) return
    up!.chat.acts[i] = { ...s.row, mark: up!.chat.acts[i].mark }
    chats.add(up!)
  }

  function start(id: string, o: { task: string; ask: string; kind?: string; model?: string; up?: string; back?: boolean; mark: number; started?: number }) {
    const row: Sub = { t: 'agent', id, task: o.task, kind: o.kind, model: o.model, state: 'running', tools: 0, started: o.started ?? Date.now(), mark: o.mark, ...(o.up ? { up: o.up } : {}), ...(o.back ? { back: true } : {}) }
    const s: One = { row, chat: { id, asks: [], text: '', acts: [] }, off: 0, last: '' }
    all.set(id, s)
    // On the list from its start, so one that never reports back is still on it.
    acts.push(row)
    const up = of(o.up)
    if (up) up.chat.acts.push({ ...row, mark: up.chat.text.length })
    if (o.ask) ask(id, o.ask)
    chats.add(s)
    moved(s)
    return s
  }

  // Told once however often it is heard: the call that sends it, the start of a run and the
  // subagent's own messages all carry it, not always whole.
  function ask(id: string, words: string) {
    const s = of(id)
    const text = words.trim().slice(0, 20_000)
    if (!s || !text) return
    const before = s.chat.asks.at(-1)?.text
    if (before !== undefined && same(before, text)) return
    s.chat.asks.push({ text, mark: s.chat.text.length, acts: s.chat.acts.length })
    chats.add(s)
  }

  // more, for words that come as they are written: false for the first piece, true for the next.
  function say(id: string, words: string, more?: boolean) {
    const s = of(id)
    if (!more) words = more === undefined ? words.trim() : words.trimStart()
    if (!s || !words) return
    const { chat } = s
    chat.text += (more || !chat.text.trim() || chat.text.endsWith('\n\n') ? '' : '\n\n') + words
    s.last = more ? s.last + words : words
    chat.now = undefined
    chats.add(s)
    trim(s)
  }

  // What it does this moment, in the words a turn's own live line is written in.
  function busy(id: string, now: string) {
    const s = of(id)
    if (!s || s.row.state !== 'running') return
    if (s.chat.now !== now) { s.chat.now = now; s.chat.nowAt = Date.now() }
    s.row.last = now.slice(0, 160)
    chats.add(s)
    moved(s)
  }

  // What else is learned about it: the model it runs on, that it works in the background.
  function set(id: string, more: Partial<Pick<Sub, 'back' | 'model'>>) {
    const s = of(id)
    if (!s || Object.entries(more).every(([k, v]) => s.row[k as 'back'] === v)) return
    Object.assign(s.row, more)
    moved(s)
  }
  // A tool it called, once: for the count, before anything comes back.
  function uses(id: string) { const s = of(id); if (s) { s.row.tools++; moved(s) } }
  // What its tool has counted for it so far, which can be more than was heard of here.
  function used(id: string, tools = 0, tokens?: number) {
    const s = of(id)
    if (!s) return
    s.row.tools = Math.max(s.row.tools, tools)
    if (tokens) s.row.tokens = tokens
    moved(s)
  }

  // Steps it finished. mark: where in its words they were begun, from at().
  function did(id: string, list: Act[], mark: number) {
    const s = of(id)
    if (!s) return
    for (const a of list) {
      const { out: _, ...step } = a as Act & { out?: string }
      s.chat.acts.push({ ...step, at: a.at ?? Date.now(), mark: Math.min(s.chat.text.length, Math.max(0, mark - s.off)) } as Act)
    }
    s.chat.now = undefined
    chats.add(s)
    trim(s)
  }

  // Its end, which can be told in pieces: that it is over, what it used, and its report.
  function end(id: string, e: Ending) {
    const s = of(id)
    if (!s) return
    const { row, chat } = s
    const report = e.report?.trim()
    // Its last words are its report. Where those were not passed on, the report says them.
    const spoke = chat.text.length > (chat.acts.at(-1)?.mark ?? 0)
    if (report && !spoke) say(id, report)
    const ms = s.woken ? undefined : e.ms
    if (row.state === 'running') {
      row.state = e.failed ? 'failed' : 'done'
      row.ms = Date.now() - row.started
    }
    row.ms = ms ?? row.ms
    used(id, e.tools, e.tokens)
    row.last = undefined
    const note = gist(e.note ?? '')
    const words = gist(report || s.last)
    row.note = row.state === 'failed' ? note ?? words : words ?? note
    chat.now = chat.nowAt = undefined
    chats.add(s)
    moved(s)
  }

  // One that was done and is written to again. The time it lay still in between does not count.
  function again(id: string) {
    const s = of(id)
    if (!s || s.row.state === 'running') return
    Object.assign(s.row, { state: 'running', started: Date.now() - (s.row.ms ?? 0), ms: undefined, note: undefined })
    s.last = ''
    s.woken = true
    moved(s)
  }

  function trim(s: One) {
    const { chat } = s
    let gone = chat.acts.length > STEPS * SLACK ? chat.acts.length - STEPS : 0
    if (chat.text.length > WORDS * SLACK) {
      const from = chat.text.length - WORDS
      const next = chat.text.indexOf('\n\n', from)
      const cut = next < 0 ? from : next + 2
      chat.text = chat.text.slice(cut)
      s.off += cut
      const kept = chat.acts.findIndex((a) => a.mark! > cut)
      gone = Math.max(gone, kept < 0 ? chat.acts.length : kept)
      for (const a of [...chat.acts, ...chat.asks]) a.mark = Math.max(0, a.mark! - cut)
    }
    if (!gone) return
    chat.acts.splice(0, gone)
    for (const a of chat.asks) a.acts = Math.max(0, a.acts - gone)
    chat.cut = (chat.cut ?? 0) + gone
  }

  return {
    of, at, start, ask, say, busy, set, uses, used, did, end, again,
    // Another name for one it already knows.
    call(id: string, name: unknown) { if (typeof name === 'string' && name && name !== id && !all.has(name)) names.set(name, id) },
    // How many the agent itself has out.
    running: () => [...all.values()].filter((s) => !s.row.up && s.row.state === 'running').length,
    // What changed since this was last asked, for the room.
    take(): { agents?: Sub[]; chats?: SubChat[] } {
      const out = { ...(rows.size ? { agents: [...rows].map((s) => ({ ...s.row })) } : {}), ...(chats.size ? { chats: [...chats].map((s) => ({ ...s.chat })) } : {}) }
      rows.clear()
      chats.clear()
      return out
    },
  }
}
