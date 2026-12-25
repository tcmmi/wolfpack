// Where a chat was left further up than its end, so it opens on the same words again. Kept while the
// app is open, and by message rather than pixels, since older messages are only drawn when needed.
export type Place = { id: string; at: number }
const places = new Map<string, Place>()
const MOVES = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const

export const placeOf = (room: string) => places.get(room)

// Where a row stands once it has arrived: glide may still be carrying it there.
const topOf = (row: HTMLElement) => row.getBoundingClientRect().top - (parseFloat(row.style.translate.split(' ')[1]) || 0)

// Notes where the view stands: the first message still in it and how far down, or nothing at the end.
export function keepPlace(room: string, box: HTMLElement, atEnd: boolean) {
  const top = box.getBoundingClientRect().top
  const rows = atEnd ? [] : [...box.querySelectorAll<HTMLElement>('.column > [data-id]')]
  const row = rows.find((r) => r.getBoundingClientRect().bottom > top) ?? rows.at(-1)
  if (row) places.set(room, { id: row.dataset.id!, at: topOf(row) - top })
  else places.delete(room)
}

// Puts that message back where it stood, and holds it there while the rows around it come in and take
// their true heights: until the reader moves, or for a second and a half. moved is told every time.
// Returns the stop.
export function holdPlace(box: HTMLElement, row: HTMLElement, at: number, moved: () => void) {
  let held = true
  let drawn = false
  const put = () => {
    const off = topOf(row) - box.getBoundingClientRect().top - at
    if (Math.abs(off) >= 1) box.scrollTop += off
    moved()
    // Once the rows near it are drawn, a chat that ends before the place is reached has lost what
    // stood under it: this is its end now, and what comes next is not part of the place.
    if (drawn && box.scrollHeight - box.clientHeight - box.scrollTop < 1) stop()
  }
  const watch = new ResizeObserver(put)
  const stop = () => { held = false; clearTimeout(timer); watch.disconnect(); for (const k of MOVES) removeEventListener(k, stop, true) }
  const timer = setTimeout(stop, 1500)
  for (const k of MOVES) addEventListener(k, stop, { capture: true, passive: true })
  watch.observe(row.parentElement!)
  put()
  // Rows in view take their true heights in the frames after they are first drawn.
  requestAnimationFrame(() => requestAnimationFrame(() => { drawn = true; if (held) put() }))
  return stop
}
