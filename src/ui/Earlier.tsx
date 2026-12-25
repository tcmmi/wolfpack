import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Event } from '../../shared/types'
import { AHEAD, BUFFER, cut, cutAt, OPEN, PAGE, SLICE } from '../lib/earlier'
import type { Glide } from '../lib/glide'

// Which of a room's events are drawn. at: the first of them. Once drawn, rows stay for as long as
// the room is open. all: a search, which needs every row, from then on. reach(id): draws from the
// turn of that event on, and says whether it was drawn already. hold(): call before `all` turns on.
export function useEarlier(events: Event[], all: boolean, box: RefObject<HTMLElement | null>, flow: RefObject<Glide | null>, busy = false) {
  const [from, setFrom] = useState(() => cut(events, OPEN))
  useEffect(() => { if (all) setFrom(0) }, [all])
  // A replay starts from nothing, so it is never further back than the last turns of what it shows.
  const at = all ? 0 : Math.min(from, cut(events, OPEN))
  // Rows that go in above the view leave what is being read where it is. The browser's own anchoring
  // cannot be trusted with this, as glide moving rows switches it off; so the row that was first is
  // noted with its place, and the view is moved by as much as it was pushed down.
  const held = useRef<{ row: HTMLElement; top: number } | null>(null)
  const hold = () => {
    const el = box.current
    const row = el?.querySelector('.column > .olderbtn')?.nextElementSibling
    if (!el || !(row instanceof HTMLElement) || held.current) return
    held.current = { row, top: row.offsetTop }
    el.style.overflowAnchor = 'none'
  }
  useLayoutEffect(() => {
    const h = held.current, el = box.current
    held.current = null
    if (!h || !el) return
    // The rows that came are drawn whole for two frames: the view is moved by their true height, and
    // they keep it once they are skipped out of sight, instead of growing from a stand-in later. The
    // browser's anchoring comes back only after that, or it would move the view a second time.
    const fresh: Element[] = []
    for (let r = h.row.previousElementSibling; r && !r.classList.contains('olderbtn'); r = r.previousElementSibling) fresh.push(r)
    for (const r of fresh) r.classList.add('drawnow')
    const pushed = h.row.offsetTop - h.top
    if (pushed) { el.scrollTop += pushed; flow.current?.settle() }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const r of fresh) r.classList.remove('drawnow')
      if (!held.current) el.style.overflowAnchor = ''
    }))
  }, [at, box, flow])
  // Idle time draws earlier turns ahead of the reader, so that scrolling up into them later does not
  // wait for them: never within half a second of the person typing, pointing or scrolling, nor while
  // an answer is written, nor while the way up has the focus, and only as far as AHEAD, or BUFFER screens
  // above where the reader is.
  const touched = useRef(0)
  useEffect(() => {
    const touch = () => { touched.current = performance.now() }
    const kinds = ['keydown', 'pointerdown', 'wheel', 'input', 'touchstart'] as const
    for (const k of kinds) addEventListener(k, touch, { capture: true, passive: true })
    return () => { for (const k of kinds) removeEventListener(k, touch, { capture: true }) }
  }, [])
  const latest = useRef({ events, at })
  latest.current = { events, at }
  useEffect(() => {
    if (all || busy || at === 0) return
    let idle = 0
    const slice = (deadline: IdleDeadline) => {
      idle = 0
      const el = box.current
      const { events, at } = latest.current
      if (!el || at === 0) return
      const far = events.length - at >= OPEN + AHEAD && el.scrollTop > el.clientHeight * BUFFER
      if (far) return
      if (performance.now() - touched.current < 500 || deadline.didTimeout || document.activeElement?.classList.contains('olderbtn')) { idle = requestIdleCallback(slice, { timeout: 2000 }); return }
      hold()
      setFrom(cut(events, events.length - at + SLICE))
    }
    const soon = () => { if (!idle) idle = requestIdleCallback(slice, { timeout: 2000 }) }
    soon()
    // Scrolled up again once enough was drawn: the turns above the reader are kept topped up.
    const el = box.current
    el?.addEventListener('scroll', soon, { passive: true })
    return () => { cancelIdleCallback(idle); el?.removeEventListener('scroll', soon) }
  }, [at, all, busy, box])
  return {
    at,
    hold,
    more: () => { hold(); setFrom(cut(events, events.length - at + PAGE)) },
    reach: (id: string) => {
      const i = cutAt(events, id)
      if (i < 0 || i >= at) return true
      hold()
      setFrom(i)
      return false
    },
  }
}

// The way up to what is not drawn yet, at the top of the chat. It comes by itself once the reader is
// within two screens of it, or with a click. Not by itself while the button has the focus, which
// would carry it out of sight: from the keyboard it is Enter that brings each page.
export function Earlier({ box, at, more }: { box: RefObject<HTMLElement | null>; at: number; more: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const latest = useRef(more)
  latest.current = more
  // Made again with every page, so it says at once whether the next one is needed too.
  useEffect(() => {
    const el = ref.current, root = box.current
    if (!el || !root) return
    const io = new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting) && document.activeElement !== el) latest.current() }, { root, rootMargin: '200% 0px 0px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [at, box])
  return <button ref={ref} type="button" className="unfoldbtn olderbtn" onClick={() => latest.current()}>Earlier messages</button>
}
