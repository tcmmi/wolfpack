import { reduced } from './still'

// Changing an earlier message: what leaves the chat drains down towards the message box, the newest
// first, while a seam rises from there to the cut, shedding characters. What Undo brings back unrolls
// from the cut again, and the new message comes up from the box. Only transform and opacity move.

const GLYPHS = '.:;-=+*#%'
const OUT = 'cubic-bezier(.23,1,.32,1)'
// Sine in and out, which the delays below turn around to know when the seam reaches a row.
const SEAM = 'cubic-bezier(.37,0,.63,1)'

const rows = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(':scope > .column > *')].filter((el) => !el.matches('.tail, .olderbtn'))
const inView = (el: Element, view: DOMRect) => { const r = el.getBoundingClientRect(); return r.bottom > view.top && r.top < view.bottom }

// Plays the leaving of every row from the first removed one on. Resolves when they are out of sight,
// with what clears the stage, to be called once the chat has dropped them.
export function unwind(box: HTMLElement, gone: Set<string>): Promise<() => void> {
  const all = rows(box)
  const first = reduced() ? -1 : all.findIndex((el) => !!el.dataset.id && gone.has(el.dataset.id))
  const view = box.getBoundingClientRect()
  const leaving = first < 0 ? [] : all.slice(first)
  const seen = leaving.filter((el) => inView(el, view))
  if (!seen.length) return Promise.resolve(() => {})
  const cut = Math.max(view.top, leaving[0].getBoundingClientRect().top)
  const foot = Math.min(view.bottom, seen.at(-1)!.getBoundingClientRect().bottom)
  const span = Math.max(1, foot - cut)
  const sweep = Math.min(440, Math.max(260, 200 + span * 0.3))
  const reaches = (y: number) => (Math.acos(1 - 2 * Math.min(1, Math.max(0, (foot - y) / span))) / Math.PI) * sweep
  const played = seen.map((el) => {
    const r = el.getBoundingClientRect()
    return el.animate(
      [{ opacity: getComputedStyle(el).opacity, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(44px)' }],
      // From when the seam reaches the row's lower part, so it is pushed away rather than left behind.
      { duration: 200, delay: reaches(Math.min(r.bottom, foot) - Math.min(r.height, span) * 0.2), easing: 'cubic-bezier(.3,0,.8,.3)', fill: 'both' },
    )
  })
  const seam = drawSeam(box, cut, foot, sweep)
  return Promise.all(played.map((a) => a.finished.catch(() => undefined))).then(() => () => { for (const a of played) a.cancel(); seam?.remove() })
}

function drawSeam(box: HTMLElement, cut: number, foot: number, sweep: number) {
  const wrap = box.parentElement
  const column = box.querySelector(':scope > .column')
  if (!wrap || !column) return
  const around = wrap.getBoundingClientRect()
  const { left, width } = column.getBoundingClientRect()
  const stage = document.createElement('div')
  stage.className = 'seam'
  stage.setAttribute('aria-hidden', 'true')
  stage.style.left = `${left - around.left}px`
  stage.style.width = `${width}px`
  const line = stage.appendChild(document.createElement('i'))
  line.animate(
    [
      { transform: `translateY(${foot - around.top}px)`, opacity: 0, offset: 0 },
      { opacity: 1, offset: 0.12 },
      { transform: `translateY(${cut - around.top}px)`, opacity: 1, offset: sweep / (sweep + 220) },
      { transform: `translateY(${cut - around.top}px)`, opacity: 0, offset: 1 },
    ],
    { duration: sweep + 220, easing: SEAM, fill: 'both' },
  )
  // Crumbs shed by the seam where it is at the time, falling towards the box.
  const many = Math.round(Math.min(44, width / 16))
  for (let i = 0; i < many; i++) {
    const at = (i / many) * sweep
    const y = foot - around.top - (1 - Math.cos((Math.PI * at) / sweep)) / 2 * (foot - cut)
    // Scattered evenly but not in order: the golden ratio lands no two beside each other.
    const x = ((i * 0.618034) % 1) * (width - 8)
    const crumb = stage.appendChild(document.createElement('b'))
    crumb.textContent = GLYPHS[(i * 7) % GLYPHS.length]
    crumb.animate(
      [
        { transform: `translate(${x}px,${y}px)`, opacity: 0, offset: 0 },
        { opacity: 0.9, offset: 0.15 },
        { transform: `translate(${x}px,${y + 26 + ((i * 29) % 34)}px)`, opacity: 0, offset: 1 },
      ],
      { duration: 380, delay: at, easing: 'cubic-bezier(.4,0,.8,.6)', fill: 'both' },
    )
  }
  wrap.appendChild(stage)
  return stage
}

// The rows Undo brought back, one after the other from the cut down.
export function unroll(box: HTMLElement, ids: Set<string>) {
  if (reduced()) return
  const view = box.getBoundingClientRect()
  rows(box).filter((el) => !!el.dataset.id && ids.has(el.dataset.id) && inView(el, view))
    .forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(-14px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 260, delay: Math.min(280, i * 40), easing: OUT, fill: 'backwards' }))
}

// The new message comes up out of the box, where it was written.
export function rise(box: HTMLElement, id: string) {
  if (reduced()) return
  box.querySelector<HTMLElement>(`:scope > .column > [data-id="${id}"]`)
    ?.animate([{ opacity: 0, transform: 'translateY(40px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 340, easing: OUT, fill: 'backwards' })
}
