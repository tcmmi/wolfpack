// The room's canvas: frames drawn by agents and the person, as plain data. What a frame shows is one
// static HTML document kept by its hash (see canvasdom.ts); nothing here needs a browser.

export type Frame = {
  id: string
  title: string
  x: number
  y: number
  w: number
  h: number
  // Order of drawing, also the order of the iframes in the page: moving an iframe in the page reloads it.
  z: number
  rev: number
  // sha1 of the document, which is kept on disk under that name and never rewritten.
  doc: string
  // The number the next element of this frame gets.
  next: number
  by: string
  at: number
}
export type Said = { who: string; text: string; at: number }
export type Remark = { id: string; frame: string; el?: string; x: number; y: number; said: Said[]; done?: boolean }
export type Canvas = { v: 1; frames: Frame[]; remarks: Remark[] }
// What the person points at, in the words an agent is told.
export type Pointed = { frame: string; title: string; el?: string; tag?: string; text?: string; remark?: string }

// inner is only ever made by an undo: it sets what an element holds, as it was.
export const STEPS = ['text', 'style', 'attr', 'add', 'replace', 'move', 'copy', 'remove', 'frame', 'drop', 'inner'] as const
export const PLACES = ['end', 'start', 'before', 'after'] as const
export type Step = {
  do: (typeof STEPS)[number]
  el?: string
  to?: string
  at?: (typeof PLACES)[number]
  // As the child with this number of el, which is how an undo puts something back to the node.
  n?: number
  // For remove: take out just this element, not the blank text before it. What an undo of an add does.
  exact?: boolean
  // For an undo: what el has to look like for it to go through, as a short signature made by the
  // canvas. Where someone changed it since, the undo is refused and their work stays.
  if?: string
  text?: string
  html?: string
  set?: Record<string, string>
}

export const LIMITS = {
  frames: 60,
  bytes: 256 * 1024,
  elements: 3000,
  steps: 100,
  // One tool call holds 1 MB (hands.ts), so a single document never needs more.
  call: 1_000_000,
  pic: 5 * 1024 * 1024,
  // What one document may hold once its pictures are shown: the same picture used over and over counts each time.
  shown: 24 * 1024 * 1024,
  minW: 16,
  maxW: 4096,
  minH: 16,
  maxH: 16384,
  outline: 400,
  past: 60,
  remarks: 200,
  said: 20,
  title: 80,
  // The longest side of a picture an agent is given.
  look: 1568,
}

export const empty = (): Canvas => ({ v: 1, frames: [], remarks: [] })

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function sizeOf(w: unknown, h: unknown) {
  const a = num(w), b = num(h)
  if (a === undefined || b === undefined) throw new Error('width and height are required, in pixels')
  if (a < LIMITS.minW || a > LIMITS.maxW) throw new Error(`width has to be between ${LIMITS.minW} and ${LIMITS.maxW} px`)
  if (b < LIMITS.minH || b > LIMITS.maxH) throw new Error(`height has to be between ${LIMITS.minH} and ${LIMITS.maxH} px`)
  return { w: Math.round(a), h: Math.round(b) }
}

export const titleOf = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, LIMITS.title) : '') || 'Untitled'

const ID = /^[a-z]{1,2}\d{1,6}$/
export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)

// Steps as an agent or the window sent them, checked before anything is touched. A step names what is
// wrong with it so the agent can put it right.
export function checkSteps(raw: unknown): Step[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error('steps is required: a list of steps, each with "do"')
  if (raw.length > LIMITS.steps) throw new Error(`At most ${LIMITS.steps} steps in one call; this one has ${raw.length}. Send the rest in a second call.`)
  return raw.map((r, i) => {
    const at = `Step ${i + 1}`
    if (!r || typeof r !== 'object') throw new Error(`${at} is not an object`)
    const s = r as Record<string, unknown>
    const kind = String(s.do)
    if (!(STEPS as readonly string[]).includes(kind)) throw new Error(`${at}: "do" is ${JSON.stringify(s.do)}; use one of ${STEPS.join(', ')}`)
    const step: Step = { do: kind as Step['do'] }
    const need = (key: 'el' | 'to' | 'text' | 'html') => {
      const v = s[key]
      if (typeof v !== 'string' || (key !== 'text' && !v)) throw new Error(`${at} (${kind}): ${key} is required`)
      return v
    }
    if (kind !== 'frame' && kind !== 'drop') {
      step.el = need('el')
      if (!isId(step.el)) throw new Error(`${at} (${kind}): el "${step.el}" is not an element id. Take one from canvas_look, such as e12.`)
    }
    if (kind === 'text') step.text = need('text')
    if (kind === 'add' || kind === 'replace' || kind === 'inner') step.html = need('html')
    if (kind === 'move') step.to = need('to')
    if (kind === 'style' || kind === 'attr' || kind === 'frame') {
      const set = s.set
      if (!set || typeof set !== 'object' || Array.isArray(set) || !Object.keys(set).length) throw new Error(`${at} (${kind}): set is required, an object of name and value`)
      step.set = {}
      for (const [k, v] of Object.entries(set)) {
        if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`${at} (${kind}): the value of ${k} has to be text`)
        step.set[k] = String(v)
      }
    }
    if (s.at !== undefined) {
      if (!(PLACES as readonly string[]).includes(String(s.at))) throw new Error(`${at} (${kind}): at is ${JSON.stringify(s.at)}; use one of ${PLACES.join(', ')}`)
      step.at = s.at as Step['at']
    }
    if (s.n !== undefined) {
      if (typeof s.n !== 'number' || !Number.isInteger(s.n) || s.n < 0) throw new Error(`${at} (${kind}): n has to be a whole number, 0 or more`)
      step.n = s.n
    }
    if (s.exact === true) step.exact = true
    if (s.if !== undefined) {
      if (typeof s.if !== 'string' || !/^[0-9a-z]{1,13}$/.test(s.if)) throw new Error(`${at} (${kind}): if is a signature the canvas makes for an undo`)
      step.if = s.if
    }
    if ((kind === 'add' || kind === 'move') && !step.at) step.at = 'end'
    return step
  })
}

// How a frame is told to an agent: one line each.
export const frameLine = (f: Frame) => `${f.id} "${f.title}" ${f.w}x${f.h} at ${f.x},${f.y}, last changed by ${f.by}`

// One element as the outline names it: its id, tag, size and the words it carries.
export function outlineLine(id: string, tag: string, w: number, h: number, text: string, depth = 0) {
  const words = text.replace(/\s+/g, ' ').trim()
  return `${'  '.repeat(depth)}${id} ${tag} ${Math.round(w)}x${Math.round(h)}${words ? ` "${words.length > 60 ? words.slice(0, 59) + '…' : words}"` : ''}`
}

// Where a new frame goes: right of the last one, on the same top.
export function place(frames: Frame[]) {
  const last = frames.reduce<Frame | undefined>((a, f) => (!a || f.x + f.w > a.x + a.w ? f : a), undefined)
  return last ? { x: last.x + last.w + 80, y: last.y } : { x: 0, y: 0 }
}

export function nextId(taken: string[], prefix: string) {
  let n = 1
  for (const id of taken) if (id.startsWith(prefix)) n = Math.max(n, (Number(id.slice(prefix.length)) || 0) + 1)
  return `${prefix}${n}`
}

// The camera: a point of the board at the stage's top left and a scale.
export type Camera = { x: number; y: number; k: number }
export const KMIN = 0.05
export const KMAX = 4

export function zoomAt(c: Camera, px: number, py: number, factor: number): Camera {
  const k = clamp(c.k * factor, KMIN, KMAX)
  // The board point under the pointer stays under it.
  return { k, x: c.x + px / c.k - px / k, y: c.y + py / c.k - py / k }
}

export function fit(frames: Pick<Frame, 'x' | 'y' | 'w' | 'h'>[], width: number, height: number, margin = 48): Camera {
  if (!frames.length || width <= 0 || height <= 0) return { x: 0, y: 0, k: 1 }
  const x0 = Math.min(...frames.map((f) => f.x)), y0 = Math.min(...frames.map((f) => f.y))
  const x1 = Math.max(...frames.map((f) => f.x + f.w)), y1 = Math.max(...frames.map((f) => f.y + f.h))
  const k = clamp(Math.min((width - margin * 2) / (x1 - x0), (height - margin * 2) / (y1 - y0)), KMIN, 1)
  return { k, x: (x0 + x1) / 2 - width / 2 / k, y: (y0 + y1) / 2 - height / 2 / k }
}

// The camera moved as little as it takes for a rectangle of the board to stand inside a view of w by
// h, a margin from its edges. One larger than the view shows its top left corner. Unmoved, the same camera.
export function inSight(cam: Camera, r: { x: number; y: number; w: number; h: number }, w: number, h: number, margin = 24): Camera {
  const along = (at: number, pos: number, size: number, view: number) => {
    const lo = (pos - at) * cam.k, hi = lo + size * cam.k
    if (size * cam.k > view - 2 * margin || lo < margin) return pos - margin / cam.k
    if (hi > view - margin) return at + (hi - (view - margin)) / cam.k
    return at
  }
  if (w <= 0 || h <= 0) return cam
  const x = along(cam.x, r.x, r.w, w), y = along(cam.y, r.y, r.h, h)
  return x === cam.x && y === cam.y ? cam : { ...cam, x, y }
}

type Box = { x: number; y: number; w: number; h: number }

// A moving frame sticks to the edges and the centres of the others when it comes within `near` board
// pixels. Edges are compared on each axis alone.
export function snap(box: Box, others: Box[], near: number): { dx: number; dy: number } {
  const axis = (from: number[], to: number[]) => {
    let best: number | undefined
    for (const a of from) for (const b of to) if (Math.abs(b - a) <= near && (best === undefined || Math.abs(b - a) < Math.abs(best))) best = b - a
    return best ?? 0
  }
  const xs = [box.x, box.x + box.w / 2, box.x + box.w], ys = [box.y, box.y + box.h / 2, box.y + box.h]
  return {
    dx: axis(xs, others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])),
    dy: axis(ys, others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])),
  }
}

export function clampStore(c: Canvas): Canvas {
  return { v: 1, frames: c.frames.slice(0, LIMITS.frames), remarks: c.remarks.slice(0, LIMITS.remarks) }
}
