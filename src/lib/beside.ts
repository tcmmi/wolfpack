import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { inWords } from '../../shared/hunt'
import type { Act, Event, Hunt, Live, Scout, SubChat } from '../../shared/types'
import { desk } from './desk'
import { saved } from './preferences'

// Which subagents have their chat beside the room's own.

// A subagent as the room knows it: its row, the agent that sent it off, and the turn it did so in.
// scout: one of the crew instead, sent out by Wolfpack to look for skills. who is that agent then,
// and turn the search.
export type Sub = Extract<Act, { t: 'agent' }> & { who: string; turn: string; scout?: Scout; aside?: true }

export const scoutsOf = (h: Hunt): Sub[] => h.scouts.map((s) => ({
  t: 'agent', id: s.id, task: inWords(s.needs.map((i) => h.needs[i])), model: s.model, state: s.state, tools: 0, started: s.started, ms: s.ms, last: s.doing, note: s.note, who: s.who, turn: h.id, scout: s,
}))
// What came of its search, once it is over.
export const broughtBy = (s: Scout) => `${s.note ? `${s.note}. ` : ''}${s.found ? `Handed in ${s.found} skill${s.found > 1 ? 's' : ''}` : 'Handed in nothing'}`

// All of a room's subagents in the order they were started.
export function subsOf(events: Event[], live?: Live | null): Sub[] {
  const out = new Map<string, Sub>()
  const take = (acts: Act[] | undefined, who: string, turn: string) => { for (const a of acts ?? []) if (a.t === 'agent') out.set(a.id, { ...a, who, turn }) }
  const search = (h?: Hunt) => { if (h) for (const s of scoutsOf(h)) out.set(s.id, s) }
  for (const e of events) {
    if (e.kind === 'say' || e.kind === 'hands') take(e.acts, e.kind === 'say' ? e.who : e.to, e.turn ?? e.id)
    if (e.kind === 'note') search(e.hunt)
  }
  for (const t of live?.turns ?? []) take(t.acts, t.who, t.id)
  search(live?.hunt)
  return [...out.values()]
}

// For a row in a chat: opens the subagent's own. Without it, as in a saved replay, a row is only read.
export const Side = createContext<((id: string) => void) | null>(null)

// The setting that lets the chats of subagents at work open by themselves. Off unless turned on; the
// older setting, on by default, is no longer read.
export const BY_THEMSELVES = 'subagentChatsOpen'

// Several sent off in one go open together: this long after the last of them, and never later than
// that after the first.
const AFTER = 500
const LATEST = 1500

export type Beside = {
  list: Sub[]
  // The one that has the whole area, the others folded to a line.
  big?: string
  // The one asked for last, and how often one was, so that asking for the same again shows too.
  lit?: { id: string; n: number }
  show(id: string): void
  close(id: string): void
  expand(id?: string): void
  toggle(): void
}

// The chats of subagents open on a click, from the room's panel or from their rows in the chat.
// Only where the person turned it on in Settings do the chats of subagents at work open by
// themselves. When they are done they stay, until they are closed, until others sent off meanwhile
// need their place, or until the next ones after them are sent off. One the person opened stays
// until the person closes it. Closed while they work, the rest of that turn's stay away as well.
// ready: the room is loaded. fit: how many go well beside the chat, none where they would lie on
// top of it. moving: told before the room is laid out anew.
export function useBeside(subs: Sub[], ready: boolean, fit: () => number, moving: () => void): Beside {
  const [open, setOpen] = useState<string[]>([])
  const [big, setBig] = useState<string>()
  const [lit, setLit] = useState<Beside['lit']>()
  const seen = useRef(new Set<string>())
  const chosen = useRef(new Set<string>())
  const quiet = useRef(new Set<string>())
  const now = useRef({ subs, open, fit, moving })
  now.current = { subs, open, fit, moving }

  const change = useCallback((next: string[]) => {
    const had = now.current.open
    if (next.length === had.length && next.every((id) => had.includes(id))) return
    now.current.moving()
    setOpen(next)
  }, [])

  // One a subagent started stands in that one's chat, and opens from there.
  const fresh = subs.filter((s) => s.state === 'running' && !s.up && !seen.current.has(s.id)).map((s) => s.id).join('\n')
  const first = useRef(0)
  const loaded = useRef(0)
  if (ready && !loaded.current) loaded.current = performance.now()
  useEffect(() => {
    if (!ready || !fresh) return
    const ids = fresh.split('\n')
    first.current ||= performance.now()
    // At work before the room was opened: they are part of what it opens with.
    const wait = performance.now() - loaded.current < 200 ? 0 : Math.min(AFTER, Math.max(0, first.current + LATEST - performance.now()))
    const t = setTimeout(() => {
      first.current = 0
      for (const id of ids) seen.current.add(id)
      const { subs, open, fit } = now.current
      const next = subs.filter((s) => ids.includes(s.id) && s.state === 'running' && !quiet.current.has(s.turn))
      const room = fit()
      if (!next.length || !room || !saved(BY_THEMSELVES, false)) return
      const had = subs.filter((s) => open.includes(s.id) && !ids.includes(s.id))
      const kept = had.filter((s) => s.state === 'running' || chosen.current.has(s.id))
      const done = had.some((s) => s.state === 'running') ? had.filter((s) => !kept.includes(s)) : []
      const left = Math.max(0, room - kept.length - next.length)
      change([...kept, ...done.slice(done.length - Math.min(left, done.length)), ...next].map((s) => s.id))
    }, wait)
    return () => clearTimeout(t)
  }, [ready, fresh, change])

  const hush = () => { for (const s of now.current.subs) if (s.state === 'running') quiet.current.add(s.turn) }
  const show = useCallback((id: string) => {
    const { open } = now.current
    chosen.current.add(id)
    seen.current.add(id)
    setBig((b) => (b && b !== id && open.length > 1 ? id : b))
    setLit((l) => ({ id, n: (l?.n ?? 0) + 1 }))
    if (!open.includes(id)) change([...open, id])
  }, [change])
  const close = useCallback((id: string) => {
    const rest = now.current.open.filter((x) => x !== id)
    chosen.current.delete(id)
    if (!rest.length) hush()
    setBig((b) => (b === id ? undefined : b))
    change(rest)
  }, [change])
  const expand = useCallback((id?: string) => setBig(id), [])
  const toggle = useCallback(() => {
    const { subs, open } = now.current
    setBig(undefined)
    if (open.length) { hush(); chosen.current.clear(); return change([]) }
    // Those at work, or else all of the last turn that had any.
    const busy = subs.filter((s) => s.state === 'running' && !s.up)
    const turn = subs[subs.length - 1]?.turn
    const next = busy.length ? busy : subs.filter((s) => s.turn === turn && !s.up)
    for (const s of next) { quiet.current.delete(s.turn); seen.current.add(s.id) }
    change(next.map((s) => s.id))
  }, [change])

  const list = useMemo(() => subs.filter((s) => open.includes(s.id)), [subs, open])
  return { list, big: list.length > 1 && list.some((s) => s.id === big) ? big : undefined, lit, show, close, expand, toggle }
}

// What the chats beside the room hold, from the moment each is asked for.
export function useSubChats(room: string, ids: string[]) {
  const [chats, setChats] = useState<Record<string, SubChat | null>>({})
  useEffect(() => desk.on('room:sub', (m: { room: string; chats: SubChat[] }) => {
    if (m.room === room) setChats((c) => ({ ...c, ...Object.fromEntries(m.chats.map((x) => [x.id, x])) }))
  }), [room])
  const asked = useRef(new Set<string>())
  useEffect(() => {
    for (const id of ids) {
      if (asked.current.has(id)) continue
      asked.current.add(id)
      // One that has been heard of since is newer than this answer.
      const put = (x: SubChat | null) => setChats((c) => (c[id] ? c : { ...c, [id]: x }))
      desk.call('room:sub', room, id).then((x) => put(x ?? null), () => put(null))
    }
  }, [room, ids.join('\n')])
  return chats
}
