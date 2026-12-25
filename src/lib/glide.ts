import { reduced } from './still'
// Keeps the end of a conversation where it belongs, right above the message box, while the
// conversation grows and shrinks.
//
// When a line wraps or a block arrives, everything under it is pushed down in one frame, and the
// view then has to catch up. Here the pushed rows stay where they were and travel to their new
// place at the same rate the view scrolls, so at the bottom of a room the working line stands
// still and the text above it rises. What grew is uncovered at that same rate from under the row
// it pushed, so the two never overlap.
//
// When something closes, or a turn ends and its working line goes, the text above it would drop in
// one frame. It comes down at that same rate instead, until the last line is in its place again.
// No space is ever held open for what was there.
//
// Everything is measured from the lower edge of the view: whatever moves a row nearer to that edge
// or further from it, a change in the room or the view being moved with it, becomes its travel.
// Only the reader's own scrolling does not.
//
// Only translate and clip-path are written, once per frame, and only while something is moving.

type Spot = { top: number; off: number }

// At least this many of the last rows are watched, and every row in view, up to MANY.
const ROWS = 14
const MANY = 80
const RATE = 96
// Further than this a row takes its new place at once.
const FAR = 2400
const NESTS = '.workpair, .exchange'

// The room panel opening or closing changes the column's width once. Rows then travel to where
// the new width puts them; a window being dragged wider reflows every frame and takes its places.
let toggled = 0
export const reflow = () => { toggled = performance.now() + 400 }
export const reflowing = () => performance.now() < toggled

// jump: to the end at once, as when a room opens. settle: the view was moved together with what is
// in it, as when earlier rows go in above it; read with the reader's own scrolling in one event, that
// would look like rows moving, so for a moment rows take their places without travelling.
export type Glide = { sync(): void; wake(): void; jump(): void; settle(): void; stop(): void }

// stuck: whether the view follows the end. follow: told when it does again, or has let go.
// opened: what the reader just opened in the room. The view only follows as far as that stays in
// sight, so a long list is read from its start. scrolled: where the view was last put from here.
type Options = { stuck(): boolean; follow(on: boolean): void; opened(): Element | null; scrolled(top: number): void }

export function glide(box: HTMLElement, column: HTMLElement, o: Options): Glide {
  const spots = new WeakMap<HTMLElement, Spot>()
  const moving = new Set<HTMLElement>()
  const veiled = new Set<HTMLElement>()
  const still = { get matches() { return reduced() } }
  // A room that has just opened, or reflowed to a new width, takes its places without travelling.
  let calm = performance.now() + 300
  let known = new Set<HTMLElement>()
  let pads = 0
  let width = column.offsetWidth
  let tall = column.offsetHeight
  let view = box.clientHeight
  let at = box.scrollTop
  let raf = 0
  let last = 0
  let idle = 0

  const measurePads = () => { const s = getComputedStyle(box); pads = parseFloat(s.paddingTop) + parseFloat(s.paddingBottom) }
  // Where the view rests with the end in place. Rows on their way may reach past it for a moment.
  const rest = () => Math.max(0, Math.min(pads + column.offsetHeight, box.scrollHeight) - box.clientHeight)

  const place = (el: HTMLElement, rebase: boolean, moved = 0) => {
    const top = el.offsetTop
    const s = spots.get(el)!
    const d = top - s.top - moved
    s.top = top
    if (rebase) s.off = 0
    else if (Math.abs(d) > 1 && Math.abs(d) < FAR) { s.off -= d; moving.add(el) }
  }
  const unit = (el: HTMLElement, rebase: boolean) => {
    if (spots.has(el)) place(el, rebase)
    else spots.set(el, { top: el.offsetTop, off: 0 })
  }

  // The last rows of the room; the empty marker that ends the column is not one of them.
  const rows = () => {
    const all = column.children as HTMLCollectionOf<HTMLElement>
    const out: HTMLElement[] = []
    for (let i = all.length - 1; i >= 0 && out.length < MANY; i--) {
      if (all[i].classList.contains('tail')) continue
      if (out.length >= ROWS && all[i].offsetTop + all[i].offsetHeight < box.scrollTop - 200) break
      out.push(all[i])
    }
    return out.reverse()
  }

  const measure = () => {
    const w = column.offsetWidth
    const h = box.clientHeight
    const stuck = o.stuck()
    const rebase = (w !== width && !reflowing()) || still.matches || performance.now() < calm
    const end = rest()
    // Just after a room opens the end is kept exactly: the rows near it take their true heights a
    // moment after they are first drawn, and the view would be seen travelling after them.
    // The message box growing or shrinking moves the lower edge, and the end of the chat with it.
    let top = stuck && performance.now() < calm && !o.opened() ? end : stuck && h !== view ? Math.max(0, Math.min(end, at + view - h)) : column.offsetHeight < tall ? Math.min(box.scrollTop, end) : box.scrollTop
    if (Math.abs(top - box.scrollTop) > 0.5) { box.scrollTop = top; top = box.scrollTop }
    const moved = top - at + (stuck ? h - view : 0)
    width = w
    view = h
    tall = column.offsetHeight
    if (at !== top) { at = top; o.scrolled(top); if (top >= end - 1) o.follow(true) }
    const list = rows()
    const first = list.findIndex((el) => known.has(el))
    list.forEach((row, i) => {
      if (known.has(row)) place(row, rebase, moved)
      else {
        // A row that comes into sight from above has moved with the view; a new one at the end
        // starts from behind the row before it.
        const off = rebase ? 0 : i < first ? (Math.abs(moved) > 1 && Math.abs(moved) < FAR ? moved : 0) : i ? spots.get(list[i - 1])!.off : 0
        spots.set(row, { top: row.offsetTop, off })
        if (off) moving.add(row)
      }
      const body = row.classList.contains('ev') ? row.lastElementChild : null
      if (!body) return
      for (const part of body.children as HTMLCollectionOf<HTMLElement>) {
        unit(part, rebase)
        if (part.matches(NESTS)) for (const inner of part.children as HTMLCollectionOf<HTMLElement>) unit(inner, rebase)
      }
    })
    known = new Set(list)
    if (rebase) { for (const el of moving) { spots.get(el)!.off = 0; el.style.translate = '' } moving.clear(); unveil() }
  }

  // How far below the upper edge of the view something is once every row has arrived.
  const depth = (el: Element) => {
    let y = el.getBoundingClientRect().top - box.getBoundingClientRect().top
    for (let p: Element | null = el; p && p !== column; p = p.parentElement) y -= spots.get(p as HTMLElement)?.off ?? 0
    return y
  }

  const unveil = () => { for (const el of veiled) el.style.clipPath = ''; veiled.clear() }

  const paint = () => {
    const covered = new Set<HTMLElement>()
    for (const el of moving) {
      const s = spots.get(el)!
      if (!el.isConnected || Math.abs(s.off) < 0.5) { s.off = 0; el.style.translate = ''; moving.delete(el); continue }
      el.style.translate = `0 ${s.off.toFixed(2)}px`
      // The row above shows only as far as this one has moved out of its way.
      const above = el.previousElementSibling as HTMLElement | null
      const a = above && spots.get(above)
      const over = a ? a.off - s.off : 0
      if (above && over > 0.5) { above.style.clipPath = `inset(0 0 ${over.toFixed(2)}px 0)`; covered.add(above) }
    }
    for (const el of veiled) if (!covered.has(el)) { el.style.clipPath = ''; veiled.delete(el) }
    for (const el of covered) veiled.add(el)
  }

  const step = (size: number, k: number) => Math.min(size, Math.max(1, size * k))

  const tick = (now: number) => {
    const dt = Math.min(50, now - (last || now - 16))
    last = now
    measure()
    const k = 1 - Math.exp(-dt / RATE)
    for (const el of moving) {
      const s = spots.get(el)!
      s.off -= Math.sign(s.off) * step(Math.abs(s.off), k)
    }
    paint()
    let gap = 0
    if (o.stuck()) {
      const end = rest()
      const el = o.opened()
      const to = Math.min(end, el?.isConnected ? Math.max(box.scrollTop, box.scrollTop + depth(el) - 44) : Infinity)
      gap = to - box.scrollTop
      if (gap > 0.5) {
        const before = box.scrollTop
        box.scrollTop += still.matches ? gap : step(gap, k)
        at = box.scrollTop
        o.scrolled(at)
        // As far as it goes: a screen that is not one to one can leave the last part of a pixel.
        if (at === before) gap = 0
      }
      if (gap <= 0.5 && to < end - 2) o.follow(false)
    }
    idle = moving.size || gap > 0.5 ? 0 : idle + dt
    raf = idle > 1200 ? 0 : requestAnimationFrame(tick)
  }

  const wake = () => { idle = 0; if (!raf) { last = 0; raf = requestAnimationFrame(tick) } }

  // Sizes change after layout and before paint, which is when the pushed rows have to be put
  // back; waiting for the next frame would show the push for one frame first.
  const watched = new Set<Element>()
  const ro = new ResizeObserver(() => { measure(); paint(); wake() })
  const sync = () => {
    measurePads()
    const now = new Set<Element>([box, column, ...rows()])
    for (const el of watched) if (!now.has(el)) { ro.unobserve(el); watched.delete(el) }
    for (const el of now) if (!watched.has(el)) { ro.observe(el); watched.add(el) }
  }
  // The reader's own scrolling is taken as it is. One that comes with a change of size is the
  // browser's, which moves the view when the end comes up.
  const scroll = () => {
    if (column.offsetHeight === tall && box.clientHeight === view) at = box.scrollTop
    else { measure(); paint(); wake() }
  }
  const jump = () => {
    box.scrollTop = box.scrollHeight
    at = box.scrollTop
    view = box.clientHeight
    o.scrolled(at)
    calm = performance.now() + 300
    wake()
  }
  const settle = () => { at = box.scrollTop; o.scrolled(at); calm = performance.now() + 300; wake() }
  box.addEventListener('scroll', scroll, { passive: true })
  sync()
  wake()

  return {
    sync, wake, jump, settle,
    stop() {
      cancelAnimationFrame(raf)
      ro.disconnect()
      box.removeEventListener('scroll', scroll)
      for (const el of moving) el.style.translate = ''
      unveil()
    },
  }
}
