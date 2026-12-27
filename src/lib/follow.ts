import { useLayoutEffect, useRef, useState, type UIEvent } from 'react'
import { glide, type Glide } from './glide'

// A chat that stays at its end for as long as the reader is there, and says when they are not.
// Rows moved by what grows or closes above them travel at the pace the view follows, so nothing in
// the chat moves in one step.
// live: someone is at work in it, so the way back is offered as soon as the view lets go of that.
export function useFollow(live: boolean) {
  const box = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  // Far enough up that the newest message is out of sight: a way back down is offered.
  const [away, setAway] = useState(false)
  const live_ = useRef(live)
  live_.current = live
  const far = (gap: number) => gap > (live_.current ? 120 : 600)
  // Where the follower last put the view, so its own scrolls are not read as the reader's.
  const ours = useRef(-1)
  const lastTop = useRef(0)
  // What the reader just opened, a list of steps or a folded answer. The view goes after its end
  // only as far as its start stays in sight, and is back at the end of the chat once it is closed.
  const unfolded = useRef<{ el: Element; until: number } | null>(null)
  const leftFor = useRef<Element | null>(null)
  const flow = useRef<Glide | null>(null)
  useLayoutEffect(() => {
    const el = box.current!
    const g = glide(el, column.current!, {
      stuck: () => stick.current,
      follow: (on) => {
        stick.current = on
        leftFor.current = on ? null : unfolded.current?.el ?? null
        setAway(!on && far(el.scrollHeight - el.clientHeight - el.scrollTop))
      },
      opened: () => (unfolded.current && performance.now() < unfolded.current.until ? unfolded.current.el : null),
      scrolled: (top) => { ours.current = top },
    })
    flow.current = g
    return () => g.stop()
  }, [])
  useLayoutEffect(() => { flow.current?.sync(); flow.current?.wake() })
  const follow = () => { stick.current = true; unfolded.current = leftFor.current = null; setAway(false); flow.current?.wake() }
  const folding = (e: { target: EventTarget }) => {
    const el = (e.target as Element).closest?.('[aria-expanded]:not([aria-haspopup])')
    if (el && el === leftFor.current) return follow()
    unfolded.current = el?.getAttribute('aria-expanded') === 'false' ? { el, until: performance.now() + 900 } : null
  }
  // Something longer than the view came in at the end: it is read from its start, like what was opened.
  const begin = (el: Element | null) => { if (el) unfolded.current = { el, until: performance.now() + 900 } }
  // The view was put back on a place further up: it stays there, with the way down offered when far.
  // A place that is now the end, as when what stood under it has gone, is followed again.
  const stay = () => {
    const el = box.current!
    const gap = el.scrollHeight - el.clientHeight - el.scrollTop
    stick.current = gap < 2
    ours.current = lastTop.current = el.scrollTop
    setAway(!stick.current && far(gap))
    flow.current?.settle()
  }
  // Following stops on any move up the reader makes, by wheel, scrollbar, keys or j and k, and
  // starts again once they come back within reach of the bottom. A move down never stops it: rows
  // drawn above push the view down, often before the end has been caught up with.
  const scrolled = (e: UIEvent<HTMLElement>) => {
    const el = e.currentTarget
    const top = el.scrollTop
    // Up from where it last was, or, while following, from where it was last put: what the follower
    // moves in the same frame would otherwise hide a small move up.
    const up = top < lastTop.current - 0.5 || (stick.current && top < ours.current - 1)
    lastTop.current = top
    if (Math.abs(top - ours.current) < 1) return
    // The reader's own: where it was put before this is behind them.
    ours.current = -1
    const gap = el.scrollHeight - el.clientHeight - top
    stick.current = gap < 2 || (!up && (stick.current || gap < 80))
    leftFor.current = null
    const out = !stick.current && far(gap)
    if (out !== away) setAway(out)
  }
  return { box, column, flow, stick, away, follow, begin, stay, folding, scrolled }
}
