import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Event } from '../../shared/types'
import { FILES_ONLY } from '../../shared/pictures'

// Marks for the person's own messages at the right edge of a long chat: a short line for each,
// the first words of it on hover and focus, and a click that goes there. Only where the room is
// several screens long and there is free room beside the text, so the marks are never in its way.
const SCREENS = 3
const FEWEST = 4
const GAP = 24

type Mark = { id: string; at: number; words: string }
type Laid = { marks: Mark[]; here: string }

const words = (e: Extract<Event, { kind: 'you' }>) => {
  const t = e.text === FILES_ONLY && e.files?.length ? `${e.files.length} file${e.files.length > 1 ? 's' : ''}` : e.text.replace(/\s+/g, ' ').trim()
  return t.length > 120 ? `${t.slice(0, 120)}…` : t || 'Message'
}

export function Marks({ box, column, events }: { box: RefObject<HTMLDivElement | null>; column: RefObject<HTMLDivElement | null>; events: Event[] }) {
  const mine = events.filter((e): e is Extract<Event, { kind: 'you' }> => e.kind === 'you' && !e.inside && !e.hunt && !e.setup)
  const [laid, setLaid] = useState<Laid | null>(null)
  const track = useRef<HTMLElement>(null)
  const now = useRef(mine)
  now.current = mine
  useEffect(() => {
    const el = box.current, col = column.current
    if (!el || !col) return
    let wait = 0
    let marks: Mark[] = []
    // Where each mark's message stands, in pixels from the top of the chat, from the last full look.
    let px: number[] = []
    const put = () => {
      const at = el.scrollTop + el.clientHeight * 0.3
      const id = marks[[...marks.keys()].reverse().find((k) => px[k] <= at) ?? 0]?.id ?? ''
      setLaid((was) => (was && was.here === id && was.marks === marks ? was : { marks, here: id }))
    }
    // Reading every message's place makes the page lay itself out, so it is done a moment after the
    // last change, never while the person types or an answer is written.
    const measure = () => {
      const long = el.scrollHeight > el.clientHeight * SCREENS && now.current.length >= FEWEST
      const free = el.getBoundingClientRect().right - col.getBoundingClientRect().right
      if (!long || free < 28) { marks = []; px = []; return setLaid((was) => (was ? null : was)) }
      const per = Math.max(1, Math.floor(((track.current?.clientHeight ?? el.clientHeight - 72) || 1) / GAP))
      const rows = new Map<string, HTMLElement>()
      for (const r of col.children) if (r instanceof HTMLElement && r.dataset.id) rows.set(r.dataset.id, r)
      const next: Mark[] = []
      const slots = new Set<number>()
      const tops: number[] = []
      for (const e of now.current) {
        const row = rows.get(e.id)
        if (!row) continue
        const top = row.offsetTop
        const slot = Math.min(per - 1, Math.floor(Math.min(0.999, Math.max(0, top / el.scrollHeight)) * per))
        if (slots.has(slot)) continue
        slots.add(slot)
        tops.push(top)
        next.push({ id: e.id, at: slot / per, words: words(e) })
      }
      const same = next.length === marks.length && next.every((m, k) => m.id === marks[k].id && m.at === marks[k].at)
      px = tops
      if (!same) marks = next
      put()
    }
    const later = () => { clearTimeout(wait); wait = window.setTimeout(measure, 200) }
    measure()
    const ro = new ResizeObserver(later)
    ro.observe(el); ro.observe(col)
    el.addEventListener('scroll', put, { passive: true })
    return () => { clearTimeout(wait); ro.disconnect(); el.removeEventListener('scroll', put) }
  }, [mine.length])
  if (!laid) return null
  return (
    <nav className="minimap" aria-label="Your messages in this room" ref={track}>
      {laid.marks.map((m) => (
        <button key={m.id} type="button" className={m.id === laid.here ? 'here' : ''} style={{ top: `${m.at * 100}%` }} aria-label={`Go to your message: ${m.words}`}
          onClick={() => dispatchEvent(new CustomEvent('lb:jump', { detail: { id: m.id } }))}><span aria-hidden="true">{m.words}</span></button>
      ))}
    </nav>
  )
}
