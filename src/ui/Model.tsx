import { useCallback, useEffect, useImperativeHandle, useReducer, useRef, useState, type PointerEvent } from 'react'
import { nameOf } from '../../shared/pictures'
import { source } from '../lib/deck'
import { copyCanvas, open, standIn, useFacts, usePicture, whyNot } from '../lib/pictures'
import type { Facts, Look, Stage } from '../lib/stage'
import type { LitProps } from './Lit'
import { Controls, deckKey, OpenButton, Reel } from './Player'
import { IconCube, IconImage, IconMinus, IconPlus, IconSpin } from './icons'
import { Picker } from './Picker'

// A 3D model in a room: lit like a thing on a table, turned where it stands, and closer to on the
// light table.

const many = (n: number, one: string, more = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : more}`
const made = (f: Facts) => (f.triangles ? many(f.triangles, 'triangle') : many(f.points, 'point'))
export const megabytes = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)} MB`)
// Small things in centimetres, since nobody pictures 0.034 metres.
function measured({ size, metres }: Facts) {
  const small = metres && Math.max(...size) < 1
  const all = small ? size.map((n) => n * 100) : size
  const most = Math.max(...all)
  return all.map((n) => n.toFixed(most >= 100 ? 0 : most >= 10 ? 1 : most >= 0.1 ? 2 : 4)).join(' × ') + (small ? ' cm' : metres ? ' m' : '')
}

// One model is live at a time, in the chat or on the light table. The others stand as pictures,
// each the way it was left, so a room full of them costs no more than one.
let stage: Stage | null = null
let leave: (() => void) | null = null
let rest: ReturnType<typeof setTimeout> | undefined
const views = new Map<string, { src: string; eye: number[]; at: number }>()

// Too large even when it is asked for: opening it could take the window down with it.
const most = (path: string) => (/\.(glb|stl)$/i.test(path) ? 600e6 : 200e6)

async function take(path: string, mine: () => void): Promise<Stage> {
  if (leave !== mine) leave?.()
  leave = mine
  clearTimeout(rest)
  const from = await source(path)
  if (!from) throw new Error('The file is no longer there')
  if (from.bytes > most(path)) throw new Error(`Too large to open here, at ${megabytes(from.bytes)}`)
  const { Stage } = await import('../lib/stage')
  if (leave !== mine) throw new Error('superseded')
  const s = (stage ??= new Stage())
  if (s.loaded === from.url) return s
  await s.load(from.url, nameOf(path))
  const view = views.get(from.url)
  if (view) { s.moves?.seek(view.at); s.eye = view.eye }
  return s
}
// Whoever had it keeps a picture of how it stood.
function giveUp(mine: () => void) {
  if (leave !== mine) return
  leave = null
  if (!stage) return
  stage.stop()
  stage.moves?.pause()
  if (stage.loaded) {
    const { eye, loaded } = stage
    stage.show('real')
    stage.size(1280, 800, 1)
    views.set(loaded, { src: stage.shot().toDataURL('image/webp', 0.9), eye, at: stage.moves?.at ?? 0 })
    if (views.size > 40) views.delete(views.keys().next().value!)
    dispatchEvent(new CustomEvent('lb:turned'))
  }
  stage.canvas.remove()
  rest = setTimeout(() => { if (!leave) { stage?.close(); stage = null } }, 20000)
}

// Its size follows the place it stands in.
function fit(box: HTMLElement) {
  const ro = new ResizeObserver(() => { if (box.clientWidth && box.clientHeight) stage?.size(box.clientWidth, box.clientHeight) })
  ro.observe(box)
  return () => ro.disconnect()
}

// One this large is not opened because the pointer came by.
const LARGE = 60e6

export function Shape({ path, alt }: { path: string; alt?: string }) {
  const { spot, pic, missing } = usePicture<HTMLDivElement>(path, 1280)
  const facts = useFacts(path)
  const view = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'still' | 'coming' | 'live'>('still')
  const [spinning, setSpinning] = useState(false)
  const [about, setAbout] = useState<Facts>()
  const [why, setWhy] = useState<string>()
  const now = useRef(state)
  const off = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [, turned] = useReducer((n: number) => n + 1, 0)
  useEffect(() => { addEventListener('lb:turned', turned); return () => removeEventListener('lb:turned', turned) }, [])

  const be = (s: typeof state) => { now.current = s; setState(s) }
  const away = useCallback(() => {
    clearTimeout(off.current)
    if (now.current === 'still') return
    be('still')
    setSpinning(false)
    giveUp(away)
  }, [])
  const grab = useCallback(async (spin = false) => {
    clearTimeout(off.current)
    if (now.current !== 'still') { if (now.current === 'live' && spin) { stage!.spin(true); setSpinning(true) } return }
    be('coming')
    try {
      const s = await take(path, away)
      const box = view.current
      if (leave !== away || !box) return
      s.free(false)
      s.grabbed = () => setSpinning(false)
      s.size(box.clientWidth, box.clientHeight)
      box.append(s.canvas)
      s.start()
      s.spin(spin)
      setSpinning(spin)
      setAbout(s.facts!)
      be('live')
    } catch (e) {
      if (leave === away) setWhy(whyNot(e))
      away()
    }
  }, [path, away])
  useEffect(() => away, [away])
  // It stands still again once it is out of sight.
  useEffect(() => {
    if (state !== 'live') return
    const box = view.current!
    const unfit = fit(box)
    const seen = new IntersectionObserver((s) => { if (!s.at(-1)!.isIntersecting) away() }, { root: box.closest('.transcript') })
    seen.observe(box)
    return () => { unfit(); seen.disconnect() }
  }, [state, away])

  const near = () => { clearTimeout(off.current); if (now.current === 'still' && pic?.src && pic.bytes < LARGE) off.current = setTimeout(() => grab(), 140) }
  const gone = () => { clearTimeout(off.current); if (now.current !== 'still' && !stage?.turning) off.current = setTimeout(away, 5000) }
  // A press without a move opens it; with one it is turned.
  const from = useRef<{ x: number; y: number } | null>(null)
  const down = (e: PointerEvent) => { from.current = e.button ? null : { x: e.clientX, y: e.clientY }; if (!e.button) grab() }
  const up = (e: PointerEvent<HTMLDivElement>) => { const f = from.current; from.current = null; if (f && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 4) open(path, e.currentTarget) }

  const still = (pic?.url && views.get(pic.url)?.src) || pic?.src
  const known = about ?? pic?.about
  return (
    <Reel spot={spot} path={path} size={{ width: 1600, height: 1000 }} label={alt || '3D model'} why={why ?? pic?.why} missing={missing || facts === null} className="model"
      view={<div ref={view} className={`modelview${state === 'live' ? ' live' : ''}`} onPointerEnter={near} onPointerLeave={gone} onPointerDown={down} onPointerUp={up}>
        {still ? <img src={still} alt={alt || nameOf(path)} draggable={false} />
          : pic?.large && state === 'still' ? <span className="picgone"><IconCube /><b>{megabytes(pic.bytes)}</b><small>Click to open it</small></span>
          : state !== 'live' && <span className="picwait" aria-hidden><i className="dots" /><i className="dots lit" /></span>}
      </div>}
      line={<>
        <button type="button" className={`iconbtn${spinning ? ' on' : ''}`} aria-pressed={spinning} aria-label="Turn it round" title={spinning ? 'Stop turning' : 'Turn it round'}
          onClick={() => { if (spinning) { stage?.spin(false); setSpinning(false) } else grab(true) }}><IconSpin /></button>
        <span className="deckname" title={path}>{nameOf(path)}</span><span className="spacer" />
        {known && <span className="decktime">{made(known)}</span>}
        <OpenButton go={(el) => open(path, el)} />
      </>} />
  )
}

const LOOKS: { id: Look; name: string; hint: string }[] = [
  { id: 'real', name: 'Material', hint: 'With its own colours and materials' },
  { id: 'clay', name: 'Clay', hint: 'One plain material, to judge the shape' },
  { id: 'wire', name: 'Wire', hint: 'Its edges, to judge how it is built' },
]

// On the light table: turned, moved and brought closer by hand, in three materials, with its
// movements to choose from.
export function LitModel({ path, hand, tell }: LitProps) {
  const view = useRef<HTMLDivElement>(null)
  const [live, setLive] = useState<Stage | null>(null)
  const [look, setLook] = useState<Look>('real')
  const [spinning, setSpinning] = useState(false)
  const [why, setWhy] = useState<string>()
  const [clip, setClip] = useState(0)
  const [pic] = useState(() => standIn(path))
  useEffect(() => {
    let on = true
    let unfit = () => {}
    const away = () => { if (!on) return; on = false; unfit(); setLive(null); giveUp(away) }
    take(path, away).then((s) => {
      const box = view.current
      if (!on || !box) return
      s.free(true)
      s.grabbed = () => setSpinning(false)
      s.size(box.clientWidth, box.clientHeight)
      box.append(s.canvas)
      s.spin(false)
      s.start()
      unfit = fit(box)
      setClip(s.moves?.clip ?? 0)
      setLive(s)
    }).catch((e) => { if (on) setWhy(whyNot(e)) })
    return away
  }, [path])
  const facts = live?.facts ?? pic?.about
  const line = facts ? [made(facts), facts.meshes > 1 && many(facts.meshes, 'mesh', 'meshes'), facts.materials > 0 && many(facts.materials, 'material'), measured(facts)].filter(Boolean).join(' · ') : ''
  useEffect(() => tell(line, !!why), [line, why])

  const show = (to: Look) => { setLook(to); live?.show(to) }
  const spin = (on: boolean) => { setSpinning(on); live?.spin(on) }
  useImperativeHandle(hand, () => ({
    copy: () => (live ? copyCanvas(live.shot(getComputedStyle(view.current!).backgroundColor)) : Promise.reject(new Error('It is still being opened'))),
    key: (e) => {
      if (!live || e.ctrlKey || e.metaKey || e.altKey) return false
      const turn = ({ ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, 15], ArrowDown: [0, -15] } as Record<string, [number, number]>)[e.key]
      const k = e.key.toLowerCase()
      if (turn && (e.shiftKey || k === 'arrowup' || k === 'arrowdown')) { live.turn(...turn); setSpinning(false) }
      else if (k === '+' || k === '=') live.near(0.8)
      else if (k === '-') live.near(1.25)
      else if (k === '0') live.home()
      else if (k === 't') { if (!e.repeat) spin(!spinning) }
      else if (k === 'w') { if (!e.repeat) show(LOOKS[(LOOKS.findIndex((l) => l.id === look) + 1) % 3].id) }
      else return deckKey(live.moves, e)
      return true
    },
  }), [live, look, spinning])

  const { moves } = live ?? {}
  return (
    <div className="litbox">
      <div ref={view} className={`stage shapeview${live ? ' live' : ''}`} role="img" aria-label={`${nameOf(path)}${line ? `, ${line}` : ''}`}>
        {why ? <div className="gonecard"><IconImage /><b>{why}</b><span>{path}</span></div>
          : !live && (pic?.src ? <img src={pic.src} alt="" draggable={false} /> : <span className="picwait" aria-hidden><i className="dots" /><i className="dots lit" /></span>)}
      </div>
      {live && (
        <div className="decks">
          {moves && <Controls deck={moves}>{live.facts!.clips.length > 1 && (
            <Picker label="Movement" className="cliplist" value={clip} choices={live.facts!.clips.map((c, i) => ({ value: i, label: c }))} onChange={(i) => { setClip(i); const on = moves.playing; moves.pause(); moves.choose(i); if (on) moves.play() }} />
          )}</Controls>}
          <div className="deck wide">
            <button type="button" className={`iconbtn${spinning ? ' on' : ''}`} aria-pressed={spinning} aria-label="Turn it round" title={`${spinning ? 'Stop turning' : 'Turn it round'} (T)`} onClick={() => spin(!spinning)}><IconSpin /></button>
            {!!live.facts!.triangles && <span className="seg small" role="group" aria-label="Shown in">{LOOKS.map((l) => <button key={l.id} type="button" className={look === l.id ? 'on' : ''} aria-pressed={look === l.id} title={`${l.hint} (W)`} onClick={() => show(l.id)}>{l.name}</button>)}</span>}
            <span className="spacer" />
            <span className="deckhint">Drag to turn, right-drag to move, wheel to come closer</span>
            <button type="button" className="iconbtn" onClick={() => live.near(1.25)} aria-label="Farther" title="Farther (−)"><IconMinus /></button>
            <button type="button" className="iconbtn" onClick={() => live.near(0.8)} aria-label="Closer" title="Closer (+)"><IconPlus /></button>
            <button type="button" className="ghostbtn" onClick={() => live.home()} title="All of it, from the front (0)">Whole</button>
          </div>
        </div>
      )}
    </div>
  )
}
