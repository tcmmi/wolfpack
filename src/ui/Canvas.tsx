import { reduced } from '../lib/still'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKey, type ReactNode, type PointerEvent as ReactPointer } from 'react'
import { fit, inSight, snap, zoomAt, type Camera, type Frame, type Remark, type Step } from '../../shared/canvas'
import { desk, reason } from '../lib/desk'
import { board, load, onDrawn, point, useBoard, useHas, useSelection } from '../lib/canvas'
import { registerKind, openTile, type Ctx } from '../lib/kinds'
import { morph } from '../lib/morph'
import { IconClose } from './icons'
import { Picker } from './Picker'

// The room's canvas beside the chat: what the agents draw while the person watches, and what the person
// points at, changes by hand and leaves a comment on. A frame is a static document in a sandboxed iframe
// that never takes the pointer; the stage takes it, finds the element under it and draws the outlines.

const P = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.25, 'aria-hidden': true } as const
export const IconCanvas = () => <svg {...P}><rect x="2.5" y="3" width="11" height="10" rx="1" /><path d="M5 10.5l2-2.5 1.6 1.8L10 8.5l1.5 2" /></svg>
const IconMove = () => <svg {...P}><path d="M4 2.8l7.5 5.2-3.3.7-1.6 3z" /></svg>
const IconHand = () => <svg {...P}><path d="M5.5 8V4.2a1 1 0 0 1 2 0V7M7.5 7V3.4a1 1 0 0 1 2 0V7M9.5 7V4.2a1 1 0 0 1 2 0V9c0 2.5-1.5 4-3.7 4-1.7 0-2.6-.8-3.6-2.4L3 8.7a1 1 0 0 1 1.7-1z" /></svg>
const IconFrame = () => <svg {...P}><path d="M5 2.5v11M11 2.5v11M2.5 5h11M2.5 11h11" /></svg>
const IconNote = () => <svg {...P}><path d="M3 3.5h10v7H7.5L5 13v-2.5H3z" /></svg>
const IconMinus = () => <svg {...P}><path d="M3.5 8h9" /></svg>
const IconPlus = () => <svg {...P}><path d="M8 3.5v9M3.5 8h9" /></svg>
const IconList = () => <svg {...P}><path d="M3 4.5h10M3 8h10M3 11.5h10" /></svg>
const IconSave = () => <svg {...P}><path d="M8 2.5v7M5 7l3 3 3-3M3 12.5h10" /></svg>

type Tool = 'move' | 'hand' | 'frame' | 'comment'
type Sel = { frame: string; el?: string } | null
type Rect = { x: number; y: number; w: number; h: number }
type Edit = { frame: string; el: HTMLElement; id: string; before: string }
type Undo = () => Promise<unknown>

const TOOLS: { id: Tool; label: string; key: string; icon: () => ReactNode }[] = [
  { id: 'move', label: 'Select', key: 'V', icon: IconMove },
  { id: 'hand', label: 'Move the view', key: 'H', icon: IconHand },
  { id: 'frame', label: 'Mark where a frame goes', key: 'F', icon: IconFrame },
  { id: 'comment', label: 'Comment', key: 'C', icon: IconNote },
]
const near = 6
const clean = (e: unknown) => reason(e).replace(/^Error: /, '')

// ---- one frame ----

// The document is given to the iframe once; every change after that is morphed in, by stamps.
const FrameView = memo(function FrameView({ frame, html, keep, tick }: { frame: Frame; html: string | undefined; keep: { current: Element | null }; tick(): void }) {
  const ref = useRef<HTMLIFrameElement>(null)
  // The document the iframe is given once; React must never hand it another, which would load it anew.
  const [first] = useState(html ?? '')
  const last = useRef(first)
  const done = useRef(false)
  useEffect(() => {
    const ifr = ref.current
    if (!ifr || html === undefined || html === last.current) return
    const doc = ifr.contentDocument
    if (!doc?.body) return
    morph(doc, html, keep.current, !reduced())
    last.current = html
    tick()
  }, [html, keep, tick])
  return (
    <iframe ref={ref} title={frame.title} sandbox="allow-same-origin" tabIndex={-1} scrolling="no" srcDoc={first}
      style={{ width: frame.w, height: frame.h }} onLoad={() => { done.current = true; tick() }} />
  )
}, (a, b) => a.frame === b.frame && a.html === b.html)

// ---- the pane ----

function Tile({ c }: { c: Ctx }) {
  const room = c.room
  const b = useBoard(room)
  const sel = useSelection(room)
  const stage = useRef<HTMLDivElement>(null)
  const keep = useRef<Element | null>(null)
  // What agents wrote while a word was being typed was passed over; leaving the word shows it.
  const latest = useRef(b.docs)
  latest.current = b.docs
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, k: 1 })
  const camRef = useRef(cam)
  camRef.current = cam
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [tool, setTool] = useState<Tool>('move')
  const [chosen, setChosen] = useState<Sel>(null)
  const [hover, setHover] = useState<{ frame: string; box: Rect } | null>(null)
  const [box, setBox] = useState<Rect | null>(null)
  const [drag, setDrag] = useState<Record<string, Rect>>({})
  const [ghost, setGhost] = useState<Rect | null>(null)
  const [notice, setNotice] = useState('')
  // What is only said aloud, for those who cannot see the board change.
  const [said, setSaid] = useState('')
  const [list, setList] = useState(false)
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ frame: string; el?: string; x: number; y: number } | null>(null)
  const [editing, setEditing] = useState<Edit | null>(null)
  const ended = useRef<Edit | null>(null)
  const [, bump] = useState(0)
  const undo = useRef<Undo[]>([])
  const moved = useRef(0)
  const space = useRef(false)
  const framed = useRef(false)
  const tick = useCallback(() => bump((n) => n + 1), [])

  const frames = useMemo(() => [...b.frames].sort((x, y) => x.z - y.z), [b.frames])
  const byId = useCallback((id: string) => board(room).frames.find((f) => f.id === id), [room])
  const docOf = useCallback((id: string) => stage.current?.querySelector<HTMLIFrameElement>(`[data-frame="${id}"] iframe`)?.contentDocument ?? null, [])
  const elOf = useCallback((s: Sel) => (s?.el ? docOf(s.frame)?.querySelector<HTMLElement>(`[data-lb="${s.el}"]`) ?? null : null), [docOf])
  const tell = (m: string) => { setNotice(m); setTimeout(() => setNotice((n) => (n === m ? '' : n)), 6000) }

  useLayoutEffect(() => {
    const el = stage.current!
    const look = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    look()
    const ro = new ResizeObserver(look)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The first look: everything on the board, as large as it goes.
  useEffect(() => {
    if (framed.current || !b.ready || !size.w || !frames.length) return
    framed.current = true
    setCam(fit(frames, size.w, size.h))
  }, [b.ready, frames, size])

  // While an agent draws, the camera follows it unless the person has moved it in the last two seconds.
  useEffect(() => onDrawn((ch) => {
    if (ch.room !== room || ch.who === 'you' || !ch.fresh?.length || Date.now() - moved.current < 2000 || !stage.current) return
    // A few frames are all kept in sight; with many, the one that was just drawn.
    const f = ch.frames.filter((x) => ch.fresh!.includes(x.id))
    setCam(fit(ch.frames.length <= 4 || !f.length ? ch.frames : f, stage.current.clientWidth, stage.current.clientHeight))
  }), [room])

  // Said aloud for those who do not see it.
  useEffect(() => onDrawn((ch) => {
    if (ch.room !== room || ch.who === 'you' || !ch.fresh?.length) return
    const f = ch.frames.find((x) => x.id === ch.fresh![0])
    if (f) setSaid(`${ch.who ?? 'Someone'} drew ${f.title}`)
  }), [room])

  // Where the selected element is, for its outline. Looked up again whenever a document changes.
  const sig = frames.map((f) => `${f.id}:${f.rev}:${f.w}:${f.h}`).join()
  useLayoutEffect(() => {
    if (!chosen) { setBox(null); return }
    const f = byId(chosen.frame)
    if (!f) { setChosen(null); return }
    const el = elOf(chosen)
    if (chosen.el && !el) { setChosen({ frame: chosen.frame }); return }
    const r = el?.getBoundingClientRect()
    setBox(r ? { x: f.x + r.x, y: f.y + r.y, w: r.width, h: r.height } : { x: f.x, y: f.y, w: f.w, h: f.h })
  }, [chosen, sig, elOf, byId, b.docs])

  // What is selected is what the next message points at.
  useEffect(() => {
    if (!chosen) { if (sel.at && !sel.at.remark) point(room, null); return }
    const f = byId(chosen.frame)
    if (!f) return
    const el = elOf(chosen)
    point(room, { frame: f.id, title: f.title, ...(chosen.el ? { el: chosen.el, tag: el?.localName, text: (el?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) } : {}) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, room, byId, elOf, b.docs])

  const world = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect()
    const k = camRef.current
    return { x: k.x + (e.clientX - r.left) / k.k, y: k.y + (e.clientY - r.top) / k.k }
  }
  const frameAt = (x: number, y: number) => [...board(room).frames].sort((a, z) => z.z - a.z).find((f) => x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h)
  const hit = (e: { clientX: number; clientY: number }, deep: boolean) => {
    const w = world(e)
    const f = frameAt(w.x, w.y)
    if (!f) return null
    const doc = docOf(f.id)
    const lx = w.x - f.x, ly = w.y - f.y
    let el = doc?.elementFromPoint(lx, ly) as HTMLElement | null | undefined
    while (el && !el.hasAttribute('data-lb')) el = el.parentElement
    if (!el || el === doc?.body) return { frame: f, x: lx, y: ly, el: null }
    if (!deep) {
      let best = el
      for (let p = el.parentElement; p && p !== doc?.body; p = p.parentElement) {
        const r = p.getBoundingClientRect()
        if (r.width >= f.w * 0.98 && r.height >= f.h * 0.98) break
        best = p
      }
      el = best
    }
    return { frame: f, x: lx, y: ly, el }
  }

  // ---- changing things ----

  const edit = async (frame: string, steps: Step[], remember = true) => {
    try {
      const r = await desk.call('canvas:edit', room, frame, steps) as { inverse: Step[] }
      if (remember && r.inverse.length) undo.current = [...undo.current.slice(-199), () => desk.call('canvas:edit', room, frame, r.inverse)]
      return true
    } catch (e) { tell(clean(e)); return false }
  }
  const frameOp = async (op: Record<string, unknown>) => {
    try { return await desk.call('canvas:frame', room, op) } catch (e) { tell(clean(e)); return null }
  }
  const place = async (f: Frame, to: Partial<Rect>) => {
    const was = { x: f.x, y: f.y, w: f.w, h: f.h }
    const r = await frameOp({ kind: 'place', id: f.id, ...to })
    if (r) undo.current = [...undo.current.slice(-199), () => desk.call('canvas:frame', room, { kind: 'place', id: f.id, ...was })]
  }
  const remove = async () => {
    if (!chosen) return
    const f = byId(chosen.frame)
    if (!f) return
    if (chosen.el) { await edit(f.id, [{ do: 'remove', el: chosen.el }]); setChosen({ frame: f.id }); return }
    const r = await frameOp({ kind: 'remove', id: f.id }) as { frame: Frame; remarks: Remark[] } | null
    if (r) undo.current = [...undo.current.slice(-199), () => desk.call('canvas:frame', room, { kind: 'restore', frame: r.frame, remarks: r.remarks })]
    setChosen(null)
  }
  const duplicate = async () => {
    if (!chosen) return
    if (chosen.el) { await edit(chosen.frame, [{ do: 'copy', el: chosen.el }]); return }
    const r = await frameOp({ kind: 'copy', id: chosen.frame }) as { fresh: string[] } | null
    if (r?.fresh[0]) { const id = r.fresh[0]; undo.current = [...undo.current.slice(-199), () => desk.call('canvas:frame', room, { kind: 'remove', id })]; setChosen({ frame: id }) }
  }
  const back = async () => {
    const last = undo.current.pop()
    if (last) try { await last() } catch (e) { tell(clean(e)) } else tell('Nothing of yours to undo')
  }

  // ---- text in place ----

  const finish = async (save: boolean) => {
    const ed = editing
    // Enter and the blur that follows it are one ending.
    if (!ed || ended.current === ed) return
    ended.current = ed
    keep.current = null
    setEditing(null)
    const text = ed.el.textContent ?? ''
    ed.el.removeAttribute('contenteditable')
    const now = latest.current[ed.frame]
    const doc = ed.el.ownerDocument
    const typed = save && text !== ed.before
    if (!typed) { ed.el.textContent = ed.before; if (now !== undefined) morph(doc, now, null, false) }
    stage.current?.focus()
    if (save && text !== ed.before) await edit(ed.frame, [{ do: 'text', el: ed.id, text }])
  }
  const begin = (frame: string, el: HTMLElement) => {
    if (el.children.length) return
    const id = el.getAttribute('data-lb')!
    el.setAttribute('contenteditable', 'plaintext-only')
    keep.current = el
    setEditing({ frame, el, id, before: el.textContent ?? '' })
    el.focus()
    const range = el.ownerDocument.createRange()
    range.selectNodeContents(el)
    const s = el.ownerDocument.defaultView?.getSelection()
    s?.removeAllRanges()
    s?.addRange(range)
  }
  useEffect(() => {
    if (!editing) return
    const doc = editing.el.ownerDocument
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); void finish(false) } else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); void finish(true) }
    }
    const blur = () => { void finish(true) }
    doc.addEventListener('keydown', key)
    editing.el.addEventListener('blur', blur)
    return () => { doc.removeEventListener('keydown', key); editing.el.removeEventListener('blur', blur) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  // ---- the pointer ----

  const gesture = useRef<null | { kind: 'pan' | 'frame' | 'resize' | 'ghost'; x: number; y: number; from?: Rect; id?: string; dir?: string; cam?: Camera; did?: boolean }>(null)
  const down = (e: ReactPointer<HTMLDivElement>) => {
    if (e.button === 2) return
    const target = e.target as HTMLElement
    stage.current?.focus({ preventScroll: true })
    setMenu(false)
    if (target.closest('.cvinsp, .cvpop, .cvlist')) return
    if (editing) { void finish(true) }
    const pan = e.button === 1 || tool === 'hand' || space.current
    if (pan) { gesture.current = { kind: 'pan', x: e.clientX, y: e.clientY, cam: camRef.current }; e.currentTarget.setPointerCapture(e.pointerId); return }
    const handle = target.closest<HTMLElement>('[data-handle]')
    const h = handle && byId(chosen?.frame ?? '')
    if (handle && h) { gesture.current = { kind: 'resize', x: e.clientX, y: e.clientY, from: { x: h.x, y: h.y, w: h.w, h: h.h }, id: h.id, dir: handle.dataset.handle }; e.currentTarget.setPointerCapture(e.pointerId); return }
    const title = target.closest<HTMLElement>('[data-title]')
    if (title) {
      const f = byId(title.closest<HTMLElement>('[data-frame]')!.dataset.frame!)
      if (f) { setChosen({ frame: f.id }); gesture.current = { kind: 'frame', x: e.clientX, y: e.clientY, from: { x: f.x, y: f.y, w: f.w, h: f.h }, id: f.id }; e.currentTarget.setPointerCapture(e.pointerId) }
      return
    }
    if (target.closest('[data-remark]')) return
    if (tool === 'frame') { const w = world(e); gesture.current = { kind: 'ghost', x: w.x, y: w.y }; e.currentTarget.setPointerCapture(e.pointerId); return }
    const got = hit(e, e.ctrlKey || e.metaKey)
    if (tool === 'comment') {
      if (got) { setDraft({ frame: got.frame.id, el: got.el?.getAttribute('data-lb') ?? undefined, x: Math.round(got.x), y: Math.round(got.y) }); setOpen(null) }
      return
    }
    setOpen(null)
    if (!got) { setChosen(null); gesture.current = { kind: 'pan', x: e.clientX, y: e.clientY, cam: camRef.current }; e.currentTarget.setPointerCapture(e.pointerId); return }
    setChosen(got.el ? { frame: got.frame.id, el: got.el.getAttribute('data-lb')! } : { frame: got.frame.id })
  }
  const movePointer = (e: ReactPointer<HTMLDivElement>) => {
    const g = gesture.current
    const k = camRef.current.k
    if (!g) {
      if (tool !== 'move' || editing) { if (hover) setHover(null); return }
      const t = e.target as HTMLElement
      if (t.closest('.cvinsp, .cvpop, .cvlist, [data-title], [data-handle]')) { if (hover) setHover(null); return }
      const got = hit(e, e.ctrlKey || e.metaKey)
      const r = got?.el?.getBoundingClientRect()
      const same = hover && got && hover.frame === got.frame.id
      if (!got || !r) { if (hover) setHover(null); return }
      const next = { x: got.frame.x + r.x, y: got.frame.y + r.y, w: r.width, h: r.height }
      if (!same || hover.box.x !== next.x || hover.box.y !== next.y || hover.box.w !== next.w || hover.box.h !== next.h) setHover({ frame: got.frame.id, box: next })
      return
    }
    const dx = (e.clientX - g.x) / k, dy = (e.clientY - g.y) / k
    if (g.kind === 'pan' && g.cam) { moved.current = Date.now(); setCam({ k: g.cam.k, x: g.cam.x - (e.clientX - g.x) / g.cam.k, y: g.cam.y - (e.clientY - g.y) / g.cam.k }) }
    else if (g.kind === 'frame' && g.from && g.id) {
      g.did = g.did || Math.abs(dx) + Math.abs(dy) > 2 / k
      const others = board(room).frames.filter((f) => f.id !== g.id)
      const s = snap({ x: g.from.x + dx, y: g.from.y + dy, w: g.from.w, h: g.from.h }, others, near / k)
      setDrag({ [g.id]: { x: Math.round(g.from.x + dx + s.dx), y: Math.round(g.from.y + dy + s.dy), w: g.from.w, h: g.from.h } })
    } else if (g.kind === 'resize' && g.from && g.id && g.dir) {
      const r = { ...g.from }
      if (g.dir.includes('e')) r.w = Math.max(16, g.from.w + dx)
      if (g.dir.includes('s')) r.h = Math.max(16, g.from.h + dy)
      if (g.dir.includes('w')) { r.w = Math.max(16, g.from.w - dx); r.x = g.from.x + g.from.w - r.w }
      if (g.dir.includes('n')) { r.h = Math.max(16, g.from.h - dy); r.y = g.from.y + g.from.h - r.h }
      setDrag({ [g.id]: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } })
    } else if (g.kind === 'ghost') {
      const w = world(e)
      setGhost({ x: Math.min(g.x, w.x), y: Math.min(g.y, w.y), w: Math.abs(w.x - g.x), h: Math.abs(w.y - g.y) })
    }
  }
  const up = async () => {
    const g = gesture.current
    gesture.current = null
    if (!g) return
    if (g.kind === 'frame' || g.kind === 'resize') {
      const to = g.id ? drag[g.id] : undefined
      const f = g.id ? byId(g.id) : undefined
      setDrag({})
      if (f && to && (to.x !== f.x || to.y !== f.y || to.w !== f.w || to.h !== f.h)) await place(f, to)
    } else if (g.kind === 'ghost') {
      const r = ghost
      setGhost(null)
      const small = !r || r.w < 24 || r.h < 24
      const made = await frameOp(small ? { kind: 'add', x: Math.round(g.x), y: Math.round(g.y), w: 390, h: 600 } : { kind: 'add', x: Math.round(r!.x), y: Math.round(r!.y), w: Math.round(Math.min(r!.w, 4096)), h: Math.round(Math.min(r!.h, 16384)) }) as { fresh: string[] } | null
      if (made?.fresh[0]) { const id = made.fresh[0]; undo.current = [...undo.current.slice(-199), () => desk.call('canvas:frame', room, { kind: 'remove', id })]; setChosen({ frame: id }) }
      setTool('move')
    }
  }
  const dbl = (e: ReactPointer<HTMLDivElement>) => {
    if (tool !== 'move' || (e.target as HTMLElement).closest('.cvinsp, .cvpop, .cvlist, [data-title], [data-handle]')) return
    const deep = hit(e, true)
    if (!deep?.el) return
    const here = chosen?.el ? elOf(chosen) : null
    // One level in, along the way to what is under the pointer; text is edited where it stands.
    let into: HTMLElement = deep.el
    if (here && here !== deep.el && here.contains(deep.el)) { while (into.parentElement && into.parentElement !== here) into = into.parentElement }
    else if (here === deep.el || !here) into = deep.el
    if (into === here || !into.children.length) { setChosen({ frame: deep.frame.id, el: into.getAttribute('data-lb')! }); begin(deep.frame.id, into); return }
    setChosen({ frame: deep.frame.id, el: into.getAttribute('data-lb')! })
  }
  const wheel = useCallback((e: WheelEvent) => {
    if ((e.target as HTMLElement).closest('.cvinsp, .cvlist, .cvpop')) return
    e.preventDefault()
    moved.current = Date.now()
    const r = stage.current!.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) setCam((c) => zoomAt(c, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.01)))
    else setCam((c) => ({ ...c, x: c.x + (e.shiftKey ? e.deltaY : e.deltaX) / c.k, y: c.y + (e.shiftKey ? 0 : e.deltaY) / c.k }))
  }, [])
  useEffect(() => {
    const el = stage.current!
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [wheel])

  const zoom = (f: number) => { moved.current = Date.now(); setCam((c) => zoomAt(c, size.w / 2, size.h / 2, f)) }
  const toFit = () => { moved.current = Date.now(); setCam(fit(frames, size.w, size.h)) }
  const toOne = () => { moved.current = Date.now(); setCam((c) => zoomAt(c, size.w / 2, size.h / 2, 1 / c.k)) }

  // ---- keys, only while the canvas has the focus ----

  const siblings = () => {
    if (!chosen) return frames.map((f) => ({ frame: f.id } as Sel))
    const el = elOf(chosen)
    if (!el) return frames.map((f) => ({ frame: f.id } as Sel))
    const list = [...(el.parentElement?.children ?? [])].filter((x) => x.hasAttribute('data-lb')) as HTMLElement[]
    return list.map((x) => ({ frame: chosen.frame, el: x.getAttribute('data-lb')! }) as Sel)
  }
  const keys = (e: ReactKey<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    const typing = target !== e.currentTarget && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.getAttribute('role') === 'combobox')
    if (e.key === 'Escape') {
      // The room stops its agents on Escape; here it only steps out.
      e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopPropagation()
      if (typing) { stage.current?.focus(); return }
      if (draft) setDraft(null)
      else if (open) setOpen(null)
      else if (menu) setMenu(false)
      else if (tool !== 'move') setTool('move')
      else if (chosen?.el) { const p = elOf(chosen)?.parentElement; setChosen(p && p.hasAttribute('data-lb') && p.getAttribute('data-lb') !== 'e0' ? { frame: chosen.frame, el: p.getAttribute('data-lb')! } : { frame: chosen.frame }) }
      else setChosen(null)
      return
    }
    if (typing || e.nativeEvent.isComposing) return
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); void back(); return }
    if (mod && k === 'd') { e.preventDefault(); e.stopPropagation(); void duplicate(); return }
    if (mod || e.altKey) return
    const swallow = () => { e.preventDefault(); e.stopPropagation() }
    if (k === 'v') { swallow(); setTool('move') } else if (k === 'h') { swallow(); setTool('hand') } else if (k === 'f') { swallow(); setTool('frame') } else if (k === 'c') { swallow(); setTool('comment') }
    else if (e.key === ' ') { swallow(); space.current = true }
    else if (e.key === '+' || e.key === '=') { swallow(); zoom(1.25) } else if (e.key === '-') { swallow(); zoom(0.8) } else if (e.key === '0') { swallow(); toFit() } else if (e.key === '1') { swallow(); toOne() }
    else if (e.key === 'Delete' || e.key === 'Backspace') { swallow(); void remove() }
    else if (e.key === 'Enter') {
      swallow()
      const el = elOf(chosen)
      if (!chosen) { if (frames.length) setChosen({ frame: frames[frames.length - 1].id }) } else if (!chosen.el) { const f = docOf(chosen.frame)?.body.querySelector('[data-lb]'); if (f) setChosen({ frame: chosen.frame, el: f.getAttribute('data-lb')! }) } else if (el && el.children.length) setChosen({ frame: chosen.frame, el: el.children[0].getAttribute('data-lb')! })
      else if (el) begin(chosen.frame, el)
    } else if (e.key === 'Tab') {
      swallow()
      const list = siblings()
      if (!list.length) return
      const at = list.findIndex((s) => s?.frame === chosen?.frame && s?.el === chosen?.el)
      setChosen(list[(at + (e.shiftKey ? list.length - 1 : 1)) % list.length] ?? list[0])
    } else if (e.key.startsWith('Arrow') && chosen && !chosen.el) {
      swallow()
      const f = byId(chosen.frame)
      const n = e.shiftKey ? 8 : 1
      if (f) void place(f, { x: f.x + (e.key === 'ArrowRight' ? n : e.key === 'ArrowLeft' ? -n : 0), y: f.y + (e.key === 'ArrowDown' ? n : e.key === 'ArrowUp' ? -n : 0) })
    }
  }
  const keyUp = (e: ReactKey<HTMLDivElement>) => { if (e.key === ' ') space.current = false }

  // ---- saving ----

  const saveAs = async (kind: 'png' | 'html' | 'svg') => {
    setMenu(false)
    const id = chosen?.frame ?? frames[frames.length - 1]?.id
    if (!id) return
    try {
      const path = await desk.call('canvas:save', room, id, kind, 2)
      if (path) tell(`Saved ${String(path).split(/[\\/]/).pop()}`)
    } catch (e) { tell(clean(e)) }
  }

  const k = cam.k
  const shown = (f: Frame): Frame => (drag[f.id] ? { ...f, ...drag[f.id] } : f)
  const selFrame = chosen ? byId(chosen.frame) : undefined
  // The selected frame stays in sight, also when the inspector beside the drawing takes its width.
  const sighted = useRef('')
  useEffect(() => {
    if (!chosen || !selFrame || !size.w) { sighted.current = ''; return }
    const now = `${chosen.frame} ${size.w} ${size.h}`
    if (sighted.current === now) return
    sighted.current = now
    const next = inSight(camRef.current, selFrame, size.w, size.h)
    if (next !== camRef.current) { moved.current = Date.now(); setCam(next) }
  }, [chosen, selFrame, size])
  const open1 = open ? b.remarks.find((r) => r.id === open) : undefined
  const word = frames.length ? `${frames.length} frame${frames.length > 1 ? 's' : ''}` : ''
  // A popover opens beside what it is about and is kept inside the stage.
  const screen = (x: number, y: number) => ({ left: Math.max(0, Math.min((x - cam.x) * k, size.w - 284)), top: Math.max(0, Math.min((y - cam.y) * k, size.h - 240)) })

  return (
    <section className="canvastile" aria-label="Canvas">
      <header className="cvhead">
        <span className="cvtitle">Canvas{word && <span className="cvcount">{word}</span>}</span>
        <div className="cvtools" role="toolbar" aria-label="Canvas tools">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" className={`iconbtn${tool === t.id ? ' on' : ''}`} aria-pressed={tool === t.id} aria-label={t.label} title={`${t.label} (${t.key})`} onClick={() => { setTool(t.id); stage.current?.focus() }}><t.icon /></button>
          ))}
        </div>
        <span className="cvgap" />
        <button type="button" className="iconbtn cvzb" aria-label="Zoom out" title="Zoom out (-)" onClick={() => zoom(0.8)}><IconMinus /></button>
        <button type="button" className="cvzoom" aria-label={`Zoom ${Math.round(k * 100)} percent. Show everything`} title="Show everything (0)" onClick={toFit}>{Math.round(k * 100)}%</button>
        <button type="button" className="iconbtn cvzb" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoom(1.25)}><IconPlus /></button>
        <button type="button" className={`iconbtn${list ? ' on' : ''}`} aria-pressed={list} aria-label="Frames and comments" title="Frames and comments" onClick={() => setList((v) => !v)}><IconList /></button>
        <div className="cvmenuwrap">
          <button type="button" className="iconbtn" aria-label="Save the frame" aria-expanded={menu} title="Save the frame" disabled={!frames.length} onClick={() => setMenu((v) => !v)}><IconSave /></button>
          {menu && (
            <div className="cvmenu" role="menu" aria-label="Save as">
              <p>{selFrame?.title ?? frames[frames.length - 1]?.title}</p>
              <button type="button" role="menuitem" onClick={() => saveAs('png')}>PNG, twice the size</button>
              <button type="button" role="menuitem" onClick={() => saveAs('html')}>HTML</button>
              <button type="button" role="menuitem" onClick={() => saveAs('svg')}>SVG<small>Only browsers show a page inside it</small></button>
            </div>
          )}
        </div>
        <button type="button" className="iconbtn" aria-label="Close the canvas" title="Close the canvas" onClick={() => c.tiles.hide('canvas')}><IconClose /></button>
      </header>
      <div className="cvbody">
        <div ref={stage} className={`cvstage tool-${tool}${space.current ? ' spacing' : ''}`} tabIndex={0} role="application" aria-label="Canvas. V select, H move the view, F mark a frame, C comment, plus and minus zoom, zero shows everything"
          onPointerDown={down} onPointerMove={movePointer} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setHover(null)} onDoubleClick={dbl as never} onKeyDown={keys} onKeyUp={keyUp}>
          {b.failed && !b.ready && (
            <div className="cvempty" role="alert" onPointerDown={(e) => e.stopPropagation()}><p>This canvas could not be read: {clean(b.failed)}.</p><button type="button" className="btn small" onClick={() => load(room)}>Try again</button></div>
          )}
          {!frames.length && b.ready && (
            <p className="cvempty">Nothing drawn yet. Ask for a screen, a poster or a diagram, or press F to mark where one should go.</p>
          )}
          <div className="cvworld" style={{ transform: `scale(${k}) translate(${-cam.x}px, ${-cam.y}px)`, '--k': k } as CSSProperties}>
            {frames.map((f0) => {
              const f = shown(f0)
              return (
                <div key={f.id} className={`cframe${chosen?.frame === f.id && !chosen.el ? ' on' : ''}`} data-frame={f.id} style={{ left: f.x, top: f.y, width: f.w, height: f.h }}>
                  <div className="ctitle" data-title style={{ maxWidth: f.w * k < 80 ? undefined : f.w }}>{f.title}</div>
                  <FrameView frame={f} html={b.docs[f.id]} keep={keep} tick={tick} />
                </div>
              )
            })}
            {hover && hover.frame && !(chosen?.el && box && hover.box.x === box.x && hover.box.y === box.y) && <div className="cvhover" style={{ left: hover.box.x, top: hover.box.y, width: hover.box.w, height: hover.box.h }} />}
            {box && selFrame && <div className="cvsel" style={{ left: drag[selFrame.id] && !chosen?.el ? drag[selFrame.id].x : box.x, top: drag[selFrame.id] && !chosen?.el ? drag[selFrame.id].y : box.y, width: drag[selFrame.id] && !chosen?.el ? drag[selFrame.id].w : box.w, height: drag[selFrame.id] && !chosen?.el ? drag[selFrame.id].h : box.h }} />}
            {selFrame && !chosen?.el && ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((d) => {
              const f = shown(selFrame)
              const x = d.includes('w') ? f.x : d.includes('e') ? f.x + f.w : f.x + f.w / 2
              const y = d.includes('n') ? f.y : d.includes('s') ? f.y + f.h : f.y + f.h / 2
              return <span key={d} className={`cvh h-${d}`} data-handle={d} style={{ left: x, top: y }} />
            })}
            {ghost && <div className="cvghost" style={{ left: ghost.x, top: ghost.y, width: ghost.w, height: ghost.h }} />}
            {b.remarks.map((r, i) => {
              const f = frames.find((x) => x.id === r.frame)
              if (!f) return null
              return (
                <button key={r.id} type="button" className={`cvmark${r.done ? ' done' : ''}${open === r.id ? ' on' : ''}`} data-remark style={{ left: shown(f).x + r.x, top: shown(f).y + r.y }}
                  aria-label={`Comment ${i + 1}${r.done ? ', done' : ''}: ${r.said[0]?.text.slice(0, 60) ?? ''}`} onClick={(e) => { e.stopPropagation(); setOpen(r.id); setDraft(null) }}>{r.done ? '✓' : i + 1}</button>
              )
            })}
          </div>
          {open1 && (() => {
            const f = frames.find((x) => x.id === open1.frame)
            return f ? <Thread key={open1.id} room={room} r={open1} frame={f} at={screen(shown(f).x + open1.x, shown(f).y + open1.y)} shut={() => setOpen(null)} tell={tell} /> : null
          })()}
          {draft && (() => {
            const f = frames.find((x) => x.id === draft.frame)
            return f ? <Draft room={room} d={draft} at={screen(shown(f).x + draft.x, shown(f).y + draft.y)} done={(id) => { setDraft(null); setTool('move'); if (id) setOpen(id) }} tell={tell} /> : null
          })()}
          {list && <Lists frames={frames} remarks={b.remarks} chosen={chosen?.frame} pick={(id) => { setChosen({ frame: id }); const f = byId(id); if (f && size.w) { moved.current = Date.now(); setCam(fit([f], size.w, size.h)) } }} open={(r) => { setOpen(r.id); const f = byId(r.frame); if (f) { moved.current = Date.now(); setCam(fit([f], size.w, size.h)) } }} shut={() => setList(false)} />}
        </div>
        {chosen && selFrame && <Inspector key={`${chosen.frame}/${chosen.el ?? ''}`} frame={shown(selFrame)} el={elOf(chosen)} hasEl={!!chosen.el} rev={`${selFrame.rev}`} edit={(steps) => edit(chosen.frame, steps)} place={(to) => place(selFrame, to)} />}
      </div>
      <div className="cvlive" role="status">{notice}</div>
      <div className="cvsaid" aria-live="polite">{said}</div>
    </section>
  )
}

// ---- comments ----

function Draft({ room, d, at, done, tell }: { room: string; d: { frame: string; el?: string; x: number; y: number }; at: { left: number; top: number }; done(id?: string): void; tell(m: string): void }) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  const keep = async () => {
    if (!text.trim()) return
    try {
      const r = await desk.call('canvas:remark', room, { kind: 'add', frame: d.frame, el: d.el, x: d.x, y: d.y, text }) as { remarks: Remark[] }
      done(r.remarks[r.remarks.length - 1]?.id)
    } catch (e) { tell(clean(e)) }
  }
  return (
    <form className="cvpop" style={{ left: at.left + 12, top: at.top + 12 }} aria-label="New comment" onSubmit={(e) => { e.preventDefault(); void keep() }}>
      <textarea ref={ref} rows={3} value={text} placeholder="What should change here?" aria-label="Your comment" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void keep() } }} />
      <div className="cvops"><button type="button" className="fbtn" onClick={() => done()}>Cancel</button><button type="submit" className="btn small" disabled={!text.trim()}>Comment</button></div>
    </form>
  )
}

function Thread({ room, r, frame, at, shut, tell }: { room: string; r: Remark; frame: Frame; at: { left: number; top: number }; shut(): void; tell(m: string): void }) {
  const [text, setText] = useState('')
  const run = async (op: Record<string, unknown>) => { try { await desk.call('canvas:remark', room, { id: r.id, ...op }) } catch (e) { tell(clean(e)) } }
  return (
    <div className="cvpop thread" style={{ left: at.left + 12, top: at.top + 12 }} role="dialog" aria-label={`Comment on ${frame.title}`}>
      <ul>{r.said.map((s, i) => <li key={i}><b>{s.who === 'you' ? 'You' : s.who}</b>{s.text}</li>)}</ul>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { void run({ kind: 'reply', text }); setText('') } }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply" aria-label="Your reply" />
      </form>
      <div className="cvops">
        <button type="button" className="fbtn" onClick={() => { point(room, { frame: frame.id, title: frame.title, el: r.el, remark: r.id }); shut() }} title="The next message points at this comment">Ask the room</button>
        <button type="button" className="fbtn" onClick={() => run({ kind: 'done', done: !r.done })}>{r.done ? 'Reopen' : 'Done'}</button>
        <button type="button" className="fbtn" onClick={() => { void run({ kind: 'remove' }); shut() }}>Delete</button>
        <button type="button" className="fbtn" onClick={shut}>Close</button>
      </div>
    </div>
  )
}

function Lists({ frames, remarks, chosen, pick, open, shut }: { frames: Frame[]; remarks: Remark[]; chosen?: string; pick(id: string): void; open(r: Remark): void; shut(): void }) {
  return (
    <aside className="cvlist" aria-label="Frames and comments">
      <h3>Frames</h3>
      {frames.length ? <ul>{frames.map((f) => <li key={f.id}><button type="button" className={f.id === chosen ? 'on' : ''} onClick={() => pick(f.id)}><b>{f.title}</b><span>{f.w} x {f.h}</span></button></li>)}</ul> : <p>None yet.</p>}
      <h3>Comments</h3>
      {remarks.length ? <ul>{remarks.map((r, i) => <li key={r.id}><button type="button" onClick={() => open(r)}><b>{i + 1}{r.done ? ', done' : ''}</b><span>{r.said[0]?.text}</span></button></li>)}</ul> : <p>None yet.</p>}
      <button type="button" className="fbtn" onClick={shut}>Close the list</button>
    </aside>
  )
}

// ---- the inspector, only while something is selected ----

const px = (v: string) => (v === 'normal' ? '' : v.replace(/px$/, ''))
function toHex(v: string) {
  const m = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/)
  if (!m || m[4] === '0') return ''
  return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')
}

function Inspector({ frame, el, hasEl, rev, edit, place }: { frame: Frame; el: HTMLElement | null; hasEl: boolean; rev: string; edit(steps: Step[]): Promise<boolean>; place(to: Partial<Rect> & { title?: string }): Promise<void> }) {
  if (!hasEl || !el) return <FrameFields frame={frame} place={place} />
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el)
  const set = (prop: string, value: string) => { void edit([{ do: 'style', el: el.getAttribute('data-lb')!, set: { [prop]: value } }]) }
  const num = (label: string, prop: string, now: string, unit = 'px') => <Field key={`${prop}${rev}`} label={label} value={px(now)} apply={(v) => set(prop, v === '' ? '' : /^-?[\d.]+$/.test(v) ? v + unit : v)} />
  const colour = (label: string, prop: string, now: string) => <Colour key={`${prop}${rev}`} label={label} value={toHex(now)} apply={(v) => set(prop, v)} />
  const align = cs.textAlign === 'start' ? 'left' : cs.textAlign
  return (
    <aside className="cvinsp" aria-label={`Look of ${el.localName}`}>
      <h3>{el.localName}</h3>
      <fieldset><legend>Text</legend>
        {num('Size', 'font-size', cs.fontSize)}
        <div className="cvf"><span>Weight</span><Weight key={rev} now={cs.fontWeight} set={(w) => set('font-weight', w)} /></div>
        {num('Line', 'line-height', cs.lineHeight === 'normal' ? '' : cs.lineHeight)}
        {colour('Colour', 'color', cs.color)}
        <div className="cvf"><span>Align</span><span className="cvseg" role="group" aria-label="Alignment">{['left', 'center', 'right'].map((a) => <button key={a} type="button" className={align === a ? 'on' : ''} aria-pressed={align === a} onClick={() => set('text-align', a)}>{a[0].toUpperCase() + a.slice(1)}</button>)}</span></div>
      </fieldset>
      <fieldset><legend>Box</legend>
        {colour('Fill', 'background-color', cs.backgroundColor)}
        {num('Width', 'width', cs.width)}
        {num('Height', 'height', cs.height)}
        {num('Padding', 'padding', cs.padding === '0px' ? '' : cs.padding)}
        {num('Margin', 'margin', cs.margin === '0px' ? '' : cs.margin)}
        {num('Gap', 'gap', cs.gap === 'normal' ? '' : cs.gap)}
        {num('Radius', 'border-radius', cs.borderRadius === '0px' ? '' : cs.borderRadius)}
      </fieldset>
    </aside>
  )
}

function FrameFields({ frame, place }: { frame: Frame; place(to: Partial<Rect> & { title?: string }): Promise<void> }) {
  return (
    <aside className="cvinsp" aria-label="Frame">
      <h3>Frame</h3>
      <fieldset><legend>Name</legend>
        <Field label="Title" wide value={frame.title} apply={(v) => void place({ title: v })} />
      </fieldset>
      <fieldset><legend>Size</legend>
        <Field label="Width" value={String(frame.w)} apply={(v) => void place({ w: Number(v) })} />
        <Field label="Height" value={String(frame.h)} apply={(v) => void place({ h: Number(v) })} />
      </fieldset>
      <fieldset><legend>Place</legend>
        <Field label="X" value={String(frame.x)} apply={(v) => void place({ x: Number(v) })} />
        <Field label="Y" value={String(frame.y)} apply={(v) => void place({ y: Number(v) })} />
      </fieldset>
    </aside>
  )
}

const WEIGHTS = ['300', '400', '500', '600', '700', '800'].map((w) => ({ value: w, label: w }))
// Shows the weight picked at once; the element's own style catches up when the edit lands.
function Weight({ now, set }: { now: string; set(w: string): void }) {
  const [w, setW] = useState(now)
  return <Picker label="Weight" value={w} choices={WEIGHTS} onChange={(v) => { setW(v); set(v) }} />
}

function Field({ label, value, apply, wide }: { label: string; value: string; apply(v: string): void; wide?: boolean }) {
  const [v, setV] = useState(value)
  const sent = useRef(value)
  useEffect(() => { setV(value); sent.current = value }, [value])
  // Enter and then leaving the field is one change, not two.
  const commit = () => { if (v.trim() !== sent.current) { sent.current = v.trim(); apply(v.trim()) } }
  return (
    <label className={`cvf${wide ? ' wide' : ''}`}><span>{label}</span>
      <input value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit() } }} /></label>
  )
}

function Colour({ label, value, apply }: { label: string; value: string; apply(v: string): void }) {
  const [v, setV] = useState(value)
  const sent = useRef(value)
  useEffect(() => { setV(value); sent.current = value }, [value])
  const commit = (x: string) => { if (x.trim() !== sent.current) { sent.current = x.trim(); apply(x.trim()) } }
  return (
    <label className="cvf"><span>{label}</span>
      <span className="cvcolour">
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : '#000000'} aria-label={`${label} picker`} onChange={(e) => { setV(e.target.value); commit(e.target.value) }} />
        <input value={v} placeholder="none" onChange={(e) => setV(e.target.value)} onBlur={() => commit(v)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(v) } }} />
      </span></label>
  )
}

// ---- opening by itself ----

// Mounted with the room: the canvas opens at the first drawing of a turn, and stays closed for the rest of
// that turn when the person closes it.
function Host({ c }: { c: Ctx }) {
  const turns = useRef(new Set<string>())
  useBoard(c.room)
  useEffect(() => onDrawn((ch) => {
    if (ch.room !== c.room || ch.who === 'you' || !ch.fresh?.length || !ch.turn || turns.current.has(ch.turn)) return
    turns.current.add(ch.turn)
    openTile(c.room, 'canvas')
  }), [c.room])
  return null
}

// A hook, called where the room's top bar asks whether to show the button: the same each time it renders.
const useHasCanvas = (c: Ctx) => useHas(c.room)

registerKind({
  id: 'canvas', title: 'Canvas', icon: IconCanvas, order: 1, least: 400, width: 720, flex: true,
  // Only once the room has something drawn on it.
  button: useHasCanvas, view: Tile, host: Host,
})
