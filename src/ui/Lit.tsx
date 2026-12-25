import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as Point, type Ref } from 'react'
import { isModel, isVideo, nameOf } from '../../shared/pictures'
import { clock, PLAYS_NOT, source, VideoDeck } from '../lib/deck'
import { copyCanvas, copyPicture, left, load, standIn, toneOf, useFacts, type Opened, type Picture } from '../lib/pictures'
import { LitModel, megabytes } from './Model'
import { Controls, deckKey, useFrames } from './Player'

// What lies on the light table: a picture, a video, the frames of a moving picture or a 3D model.
// Each says for itself what the line above tells of it, what is copied, and which keys it hears
// before the table does.
export type Hand = { copy: () => Promise<unknown>; key: (e: KeyboardEvent) => boolean }
export type LitProps = {
  path: string; hand: Ref<Hand>; close: () => void; tell: (facts: string, gone?: boolean) => void
  // Where to go on in it, and whether it plays from there.
  at?: Opened['at']; plays?: boolean
  // Kept free on both sides, for the buttons that lead to the next one.
  side: number
}

export function Lit(p: LitProps) {
  const facts = useFacts(p.path)
  if (isVideo(p.path)) return <LitVideo {...p} />
  if (isModel(p.path)) return <LitModel {...p} />
  return facts?.moves ? <LitFrames {...p} /> : <LitPicture {...p} />
}

const PAD = 32
const MOST = 8

// A thing of one size in a space of another: all of it at first, and as close as one likes. most:
// how far a small one is enlarged by itself. press: what a click on it does, or it comes closer.
function useEasel(size: { width: number; height: number } | null | undefined, most: number, { side, close }: LitProps, press?: () => void) {
  const stage = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState({ w: 0, h: 0, full: false })
  // null: the whole of it in view. A number: that many screen pixels for each of its own.
  const [zoom, setZoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = stage.current!
    const read = () => setRoom({ w: el.clientWidth, h: el.clientHeight, full: !!document.fullscreenElement })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [x, y] = room.full ? [0, 0] : [side, PAD]
  const fit = size && room.w ? Math.min((room.w - x * 2) / size.width, (room.h - y * 2) / size.height, room.full ? Infinity : most) : 0
  const scale = zoom ?? fit
  const shown = useRef({ scale, fit, zoom })
  shown.current = { scale, fit, zoom }

  // The point under the pointer stays under it while the picture grows around it.
  const hold = useRef<{ x: number; y: number; u: number; v: number } | null>(null)
  const zoomTo = useCallback((to: number | null, x?: number, y?: number) => {
    const box = stage.current!.getBoundingClientRect()
    const img = stage.current!.querySelector('.lit')?.getBoundingClientRect()
    const px = x ?? box.left + box.width / 2, py = y ?? box.top + box.height / 2
    if (img?.width) hold.current = { x: px, y: py, u: (px - img.left) / img.width, v: (py - img.top) / img.height }
    const { fit } = shown.current
    setZoom(to === null || Math.abs(to - fit) < 0.005 ? null : Math.min(MOST, Math.max(Math.min(fit, 0.1), to)))
  }, [])
  useLayoutEffect(() => {
    const h = hold.current, el = stage.current, img = el?.querySelector('.lit')?.getBoundingClientRect()
    hold.current = null
    if (!h || !el || !img) return
    el.scrollLeft += img.left + h.u * img.width - h.x
    el.scrollTop += img.top + h.v * img.height - h.y
  }, [scale])
  useEffect(() => {
    const el = stage.current!
    // A pinch on a trackpad arrives as a wheel with Ctrl held.
    const wheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomTo(shown.current.scale * Math.exp(-e.deltaY / 240), e.clientX, e.clientY) } }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoomTo])
  const key = useCallback((e: KeyboardEvent) => {
    const { scale, zoom } = shown.current
    if (e.key === 'Escape' && zoom !== null) zoomTo(null)
    else if (e.key === '+' || e.key === '=') zoomTo(scale * 1.4)
    else if (e.key === '-') zoomTo(scale / 1.4)
    else if (e.key === '0') zoomTo(null)
    else if (e.key === '1' && !e.ctrlKey && !e.metaKey) zoomTo(1)
    else return false
    return true
  }, [zoomTo])

  // Dragging moves a picture that is larger than the window; a press without a move is a click.
  const grab = useRef<{ x: number; y: number; l: number; t: number; moved: boolean } | null>(null)
  const props = {
    onPointerDown: (e: Point<HTMLDivElement>) => {
      if (e.button) return
      const el = stage.current!
      grab.current = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop, moved: false }
    },
    onPointerMove: (e: Point<HTMLDivElement>) => {
      const g = grab.current, el = stage.current!
      if (!g || !(e.buttons & 1)) return
      if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return
      if (!g.moved) { g.moved = true; el.setPointerCapture(e.pointerId) }
      el.scrollLeft = g.l - (e.clientX - g.x)
      el.scrollTop = g.t - (e.clientY - g.y)
    },
    onPointerUp: (e: Point<HTMLDivElement>) => {
      const g = grab.current
      grab.current = null
      if (!g || g.moved) return
      if ((e.target as Element).closest('.lit')) { if (press) press(); else zoomTo(zoom === null ? (fit < 1 ? 1 : fit * 2) : null, e.clientX, e.clientY) }
      else if (!(e.target as Element).closest('.gonecard') && !document.fullscreenElement) close()
    },
    onPointerCancel: () => { grab.current = null },
  }
  const style: CSSProperties = size && scale ? { width: size.width * scale, height: size.height * scale } : { visibility: 'hidden' }
  return { stage, scale, key, style, props: { ...props, className: `stage${zoom !== null && scale > fit ? ' over' : ''}` } }
}

const percent = (n: number) => !!n && `${Math.round(n * 100)}%`
const across = (s: { width: number; height: number } | null | undefined) => !!s && `${s.width} × ${s.height}`
const Gone = ({ path, why }: { path: string; why?: string }) => <div className="gonecard"><b>{why ?? 'This file is not there any more'}</b><span>{path}</span></div>

function LitPicture(p: LitProps) {
  const { path, hand, tell } = p
  const [pic, setPic] = useState<Picture | null>(() => standIn(path) ?? null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading')
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [tone, setTone] = useState<string>()
  useEffect(() => {
    let alive = true
    load(path).then((p) => { if (!alive) return; if (p) { setPic(p); setState('ready') } else setState('missing') })
    return () => { alive = false }
  }, [path])
  const size = pic?.width ? { width: pic.width, height: pic.height } : natural
  const drawn = /\.svg$/i.test(path)
  const e = useEasel(size, drawn ? Infinity : 1, p)
  const facts = [!drawn && across(size), state === 'ready' && pic && megabytes(pic.bytes), size && percent(e.scale)].filter(Boolean).join(' · ')
  useEffect(() => tell(facts, state === 'missing'), [facts, state])
  useImperativeHandle(hand, () => ({ copy: () => copyPicture(path), key: e.key }), [path, e.key])
  return (
    <div ref={e.stage} {...e.props}>
      <div className="spread">
        {state === 'missing' ? <Gone path={path} />
          : pic && <img className="lit" src={pic.src} alt={nameOf(path)} data-tone={tone} draggable={false} style={e.style}
              onLoad={(ev) => { const n = ev.currentTarget; if (!pic.width) setNatural({ width: n.naturalWidth, height: n.naturalHeight }); setTone(toneOf(n)) }} />}
      </div>
    </div>
  )
}

function LitFrames(p: LitProps) {
  const { path, hand, tell } = p
  const known = useFacts(path)
  const { canvas, deck, why } = useFrames(path, true)
  const size = deck ? { width: deck.canvas.width, height: deck.canvas.height } : known
  const e = useEasel(size, 1, p)
  const [bytes, setBytes] = useState(0)
  useEffect(() => { source(path).then((s) => setBytes(s?.bytes ?? 0)) }, [path])
  const facts = [across(size), deck && `${deck.length} frames`, bytes && megabytes(bytes), percent(e.scale)].filter(Boolean).join(' · ')
  useEffect(() => tell(facts, !!why), [facts, why])
  useImperativeHandle(hand, () => ({
    copy: () => (deck ? copyCanvas(deck.canvas) : Promise.reject(new Error('It is still being opened'))),
    key: (ev) => deckKey(deck, ev) || e.key(ev),
  }), [deck, e.key])
  return (
    <div className="litbox">
      <div ref={e.stage} {...e.props}>
        <div className="spread">{why ? <Gone path={path} why={why} /> : <canvas ref={canvas} className="lit" role="img" aria-label={nameOf(path)} style={e.style} />}</div>
      </div>
      {deck && deck.length > 1 && <Controls deck={deck} />}
    </div>
  )
}

function LitVideo(p: LitProps) {
  const { path, hand, tell, at, plays } = p
  const known = useFacts(path)
  const box = useRef<HTMLDivElement>(null)
  const [file, setFile] = useState<{ url: string; bytes: number }>()
  const [deck, setDeck] = useState<VideoDeck | null>(null)
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [why, setWhy] = useState<string>()
  const [pic] = useState(() => standIn(path))
  useEffect(() => { source(path).then((s) => (s ? setFile(s) : setWhy('This file is not there any more'))) }, [path])
  const video = useCallback((el: HTMLVideoElement | null) => {
    if (!el) return
    const d = new VideoDeck(el, known?.fps, known?.sound !== false)
    setDeck(d)
    if (at?.s) d.seek(at.s)
    if (plays) d.play()
    // The small one in the chat goes on from where this one stops.
    return () => { left({ path, s: d.at }); d.close() }
  }, [file?.url])
  const shape = size ?? known
  const e = useEasel(shape, 2, p, () => deck?.toggle())
  const facts = [across(shape), known?.fps && `${+known.fps.toFixed(2)} fps`, known?.ms && clock(known.ms / 1000), file && megabytes(file.bytes), percent(e.scale)].filter(Boolean).join(' · ')
  useEffect(() => tell(facts, !!why), [facts, why])

  const full = useCallback(() => { if (document.fullscreenElement) document.exitFullscreen(); else box.current?.requestFullscreen().catch(() => {}) }, [])
  useImperativeHandle(hand, () => ({
    copy: () => (deck?.el.videoWidth ? copyCanvas(deck.shot()) : Promise.reject(new Error('It is still being opened'))),
    key: (ev) => {
      if (ev.key === 'Escape' && document.fullscreenElement) { document.exitFullscreen(); return true }
      if (ev.key.toLowerCase() === 'f' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { if (!ev.repeat) full(); return true }
      return deckKey(deck, ev) || e.key(ev)
    },
  }), [deck, full, e.key])
  // Over the whole screen the controls leave with the pointer.
  const [idle, setIdle] = useState(false)
  const stir = useRef<ReturnType<typeof setTimeout>>(undefined)
  const awake = () => { setIdle(false); clearTimeout(stir.current); stir.current = setTimeout(() => setIdle(true), 2200) }
  useEffect(() => () => clearTimeout(stir.current), [])
  return (
    <div ref={box} className={`litbox${idle ? ' idle' : ''}`} onPointerMove={awake}>
      <div ref={e.stage} {...e.props}>
        <div className="spread">
          {why ? <Gone path={path} why={why} /> : file && <video key={file.url} ref={video} className="lit" crossOrigin="anonymous" src={file.url} poster={at?.s ? undefined : pic?.src} preload="auto" playsInline disablePictureInPicture
            aria-label={nameOf(path)} style={e.style} onLoadedMetadata={(ev) => { const v = ev.currentTarget; if (v.videoWidth) setSize({ width: v.videoWidth, height: v.videoHeight }) }} onError={() => setWhy(PLAYS_NOT)} />}
        </div>
      </div>
      {deck && !why && <Controls deck={deck} full={full} />}
    </div>
  )
}
