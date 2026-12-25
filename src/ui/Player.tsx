import { reduced } from '../lib/still'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { nameOf } from '../../shared/pictures'
import { clock, FrameDeck, PLAYS_NOT, source, useDeck, VideoDeck, type Deck } from '../lib/deck'
import { desk } from '../lib/desk'
import { open, sizeFor, useFacts, usePicture, whyNot, type Left } from '../lib/pictures'
import { IconExpand, IconFrameBack, IconFrameOn, IconFull, IconImage, IconLoop, IconMuted, IconPause, IconPlay, IconSound } from './icons'

// What plays in a chat, a video or a moving picture, and the controls that everything which plays
// has, here and on the light table. They stand under the picture and never on it.

// A line to drag along, click on or move along by the arrow keys. It is moved many times a second,
// so it is written to the page straight and not drawn anew.
export function Track({ at, to, label, say, step, listen, held, tip = true, className = '' }: {
  at: () => number; to: (share: number) => void; label: string; say: (share: number) => string; step: number
  listen: (fn: () => void) => () => void; held?: (on: boolean) => void; tip?: boolean; className?: string
}) {
  const el = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLSpanElement>(null)
  const down = useRef(false)
  useLayoutEffect(() => {
    const put = () => {
      const now = at()
      el.current!.style.setProperty('--at', String(now))
      el.current!.setAttribute('aria-valuenow', String(Math.round(now * 1000) / 10))
      el.current!.setAttribute('aria-valuetext', say(now))
    }
    put()
    return listen(put)
  }, [at, say, listen])
  const share = (e: PointerEvent) => { const box = el.current!.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) }
  const over = (e: PointerEvent) => {
    const s = share(e)
    if (mark.current) { mark.current.textContent = say(s); el.current!.style.setProperty('--tip', String(s)) }
    if (down.current) to(s)
  }
  const key = (e: KeyboardEvent) => {
    const by = ({ ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -0.1, PageUp: 0.1 } as Record<string, number>)[e.key]
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? 1 : by ? Math.max(0, Math.min(1, at() + by)) : null
    if (next === null || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    e.stopPropagation()
    to(next)
  }
  return (
    <div ref={el} className={`scrub ${className}`} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={100} onKeyDown={key}
      onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); down.current = true; el.current!.focus({ preventScroll: true }); held?.(true); to(share(e)) }}
      onPointerMove={over} onLostPointerCapture={() => { if (down.current) { down.current = false; held?.(false) } }}>
      <i className="scrubbed" /><i className="scrubknob" />
      {tip && <span ref={mark} className="scrubtip" aria-hidden />}
    </div>
  )
}

const most = (d: Deck) => (d.counted ? d.length - 1 : d.length)
const told = (d: Deck, share: number, fine: boolean) => (d.counted ? String(Math.round(share * most(d)) + 1) : clock(share * d.length, fine))

// Where in it one is. Held, it stands still under the hand, and goes on when it is let go.
export function Scrub({ deck, fine = false }: { deck: Deck; fine?: boolean }) {
  const was = useRef(false)
  const at = useCallback(() => (most(deck) > 0 ? Math.max(0, Math.min(1, deck.at / most(deck))) : 0), [deck])
  const say = useCallback((s: number) => told(deck, s, fine), [deck, fine])
  const listen = useCallback((fn: () => void) => deck.listen(fn), [deck])
  return <Track at={at} to={(s) => deck.seek(s * most(deck))} label={deck.counted ? 'Frame' : 'Position'} say={say} listen={listen}
    step={deck.counted ? 1 / Math.max(1, most(deck)) : deck.length ? Math.min(5, deck.length / 20) / deck.length : 0}
    held={(on) => { if (on) { was.current = deck.playing; deck.pause() } else if (was.current) deck.play() }} />
}

// Words that follow it as it plays.
export function Now({ deck, say, className }: { deck: Deck; say: (d: Deck) => string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => { const put = () => { el.current!.textContent = say(deck) }; put(); return deck.listen(put) }, [deck, say])
  return <span ref={el} className={className} />
}
const here = (d: Deck) => (d.counted ? String(Math.max(0, d.at) + 1) : clock(d.at))

export const PlayButton = ({ playing, act, hint = '' }: { playing: boolean; act: () => void; hint?: string }) => (
  <button type="button" className="iconbtn" onClick={act} aria-label={playing ? 'Pause' : 'Play'} title={(playing ? 'Pause' : 'Play') + hint}>{playing ? <IconPause /> : <IconPlay />}</button>
)
export const SoundButton = ({ deck }: { deck: Deck }) => {
  const off = deck.muted || !deck.volume
  const set = () => { if (off && !deck.volume) deck.setVolume(1); else deck.mute(!off) }
  return <button type="button" className="iconbtn" onClick={set} aria-label={off ? 'Turn the sound on' : 'Mute'} title={off ? 'Turn the sound on' : 'Mute'}>{off ? <IconMuted /> : <IconSound />}</button>
}
export const OpenButton = ({ go }: { go: (from: HTMLElement) => void }) => (
  <button type="button" className="iconbtn" onClick={(e) => go(e.currentTarget)} aria-label="Open large" title="Open large"><IconExpand /></button>
)

const SPEEDS = [0.25, 0.5, 1, 2]
const finely = (d: Deck) => (d.counted ? here(d) : clock(d.at, true))

// All of it, where there is room: picture by picture, slower, over again, and how loud.
export function Controls({ deck, full, children }: { deck: Deck; full?: () => void; children?: ReactNode }) {
  useDeck(deck)
  const loudness = useCallback(() => (deck.muted ? 0 : deck.volume ?? 0), [deck])
  const listen = useCallback((fn: () => void) => deck.listen(fn), [deck])
  return (
    <div className="deck wide">
      <button type="button" className="iconbtn" onClick={() => deck.step(-1)} aria-label="One frame back" title="One frame back (,)"><IconFrameBack /></button>
      <PlayButton playing={deck.playing} act={() => deck.toggle()} hint=" (Space)" />
      <button type="button" className="iconbtn" onClick={() => deck.step(1)} aria-label="One frame on" title="One frame on (.)"><IconFrameOn /></button>
      <Now deck={deck} say={finely} className={`decktime${deck.counted ? ' count' : ' fine'}`} />
      <Scrub deck={deck} fine />
      <span className="decktime">{deck.counted ? deck.length : clock(deck.length, true)}</span>
      {children}
      <span className="seg small" role="group" aria-label="Speed">{SPEEDS.map((n) => <button key={n} type="button" className={deck.speed === n ? 'on' : ''} aria-pressed={deck.speed === n} onClick={() => deck.setSpeed(n)}>{n}×</button>)}</span>
      <button type="button" className={`iconbtn${deck.loop ? ' on' : ''}`} aria-pressed={deck.loop} onClick={() => deck.setLoop(!deck.loop)} aria-label="Over and over" title={deck.loop ? 'Stop at the end' : 'Over and over'}><IconLoop /></button>
      {deck.volume !== null && <span className="loud"><SoundButton deck={deck} /><Track at={loudness} to={(n) => deck.setVolume(n)} label="Volume" say={(n) => `${Math.round(n * 100)}%`} step={0.1} listen={listen} tip={false} /></span>}
      {full && <button type="button" className="iconbtn" onClick={full} aria-label="Full screen" title="Full screen (F)"><IconFull /></button>}
    </div>
  )
}

// The keys all that plays hears: Space or K, five seconds with J and L, one picture with , and .
export function deckKey(deck: Deck | null | undefined, e: globalThis.KeyboardEvent): boolean {
  if (!deck || e.ctrlKey || e.metaKey || e.altKey) return false
  const jump = (by: number) => (deck.counted ? deck.step(by * 10) : deck.seek(deck.at + by * 5))
  const k = e.key.toLowerCase()
  // Reached with Tab, a button is pressed by Space as everywhere.
  if (k === ' ' && (e.target as Element).matches?.('button:focus-visible,select')) return false
  if (k === ' ' || k === 'k') { if (!e.repeat) deck.toggle() }
  else if (k === 'j') jump(-1)
  else if (k === 'l') jump(1)
  else if (k === ',') deck.step(-1)
  else if (k === '.') deck.step(1)
  else if (k === 'm' && deck.volume !== null) { if (!e.repeat) deck.mute(!deck.muted) }
  else return false
  return true
}

// The card everything that plays or turns stands on: its picture in its own shape, and under it
// the line with its controls. Whatever can not be shown says why, in the same place.
export function Reel({ spot, path, size, label, why, missing, className = '', view, line, onPress }: {
  spot: React.Ref<HTMLDivElement>; path: string; size?: { width: number; height: number } | null; label: string; why?: string; missing?: boolean; className?: string
  view: ReactNode; line?: ReactNode; onPress?: (from: HTMLElement) => void
}) {
  const name = nameOf(path)
  const [w, h] = size?.width ? [size.width, size.height] : [1280, 720]
  const style = { '--ar': +(w / h).toFixed(4), '--w': w, '--h': h } as CSSProperties
  const off = missing ? 'Moved or deleted' : why
  if (off) return (
    <div ref={spot} className="reel off" title={path}>
      <IconImage />
      <span className="grow"><b>{name}</b><small>{off}</small></span>
      {!missing && <button type="button" className="ghostbtn" onClick={() => desk.call('file:show', path)}>Show in folder</button>}
    </div>
  )
  return (
    <div ref={spot} className={`reel ${className}`} style={style} data-pic={path} role="group" aria-label={`${label} ${name}`}
      onContextMenu={(e) => { e.preventDefault(); dispatchEvent(new CustomEvent('lb:picture-menu', { detail: { path, x: e.clientX, y: e.clientY, from: e.currentTarget } })) }}>
      <div className="reelview" onClick={(e) => onPress?.(e.currentTarget)}>{view}</div>
      {line && <div className="deck">{line}</div>}
    </div>
  )
}

// A video in a chat. Until it is played it is one picture of itself; its file is only opened then.
export function Clip({ path, alt }: { path: string; alt?: string }) {
  const { spot, pic, missing } = usePicture<HTMLDivElement>(path, 1280)
  const facts = useFacts(path) ?? sizeFor(path)
  const [src, setSrc] = useState<string>()
  const [deck, setDeck] = useState<VideoDeck | null>(null)
  const [shown, setShown] = useState(false)
  const [why, setWhy] = useState<string>()
  // What to do once it is open: where to go, and whether to play from there.
  const then = useRef({ at: 0, play: true })
  useDeck(deck)
  const start = useCallback(async (at: number, play: boolean) => {
    then.current = { at, play }
    const from = await source(path)
    if (from) setSrc(from.url)
    else setWhy('Moved or deleted')
  }, [path])
  const { fps, sound } = facts ?? {}
  const video = useCallback((el: HTMLVideoElement | null) => {
    if (!el) return
    const d = new VideoDeck(el, fps, sound !== false)
    setDeck(d)
    if (then.current.at) d.seek(then.current.at)
    if (then.current.play) d.play()
    return () => { d.close(); setDeck(null); setShown(false) }
  }, [src])
  useEffect(() => {
    const go = (e: Event) => {
      const { path: p, s } = (e as CustomEvent<Left>).detail
      if (p !== path || !s) return
      if (deck) deck.seek(s)
      else start(s, false)
    }
    addEventListener('lb:left', go)
    return () => removeEventListener('lb:left', go)
  }, [path, deck, start])
  const press = () => (deck ? deck.toggle() : src ? undefined : start(0, true))
  const large = (from: HTMLElement) => { const at = deck ? { s: deck.at, playing: deck.playing } : undefined; deck?.pause(); open(path, from, at) }
  const size = pic?.width ? pic : facts
  return (
    <Reel spot={spot} path={path} size={size} label={alt || 'Video'} why={why ?? pic?.why} missing={missing || facts === null} onPress={press}
      view={<>
        {pic?.src ? <img src={pic.src} alt={alt || nameOf(path)} draggable={false} /> : <span className="picwait" aria-hidden><i className="dots" /><i className="dots lit" /></span>}
        {src && <video key={src} ref={video} className={shown ? 'shown' : ''} crossOrigin="anonymous" src={src} preload="auto" playsInline disablePictureInPicture
          onLoadedData={() => { if (!then.current.at) setShown(true) }} onSeeked={() => setShown(true)} onPlaying={() => setShown(true)} onError={() => { setSrc(undefined); setWhy(PLAYS_NOT) }} />}
      </>}
      line={<>
        <PlayButton playing={!!deck?.playing} act={press} />
        {deck?.length
          ? <><Now deck={deck} say={here} className="decktime" /><Scrub deck={deck} /><span className="decktime">{clock(deck.length)}</span>{deck.volume !== null && <SoundButton deck={deck} />}</>
          : <><span className="deckname" title={path}>{nameOf(path)}</span><span className="spacer" />{!!facts?.ms && <span className="decktime">{clock(facts.ms / 1000)}</span>}</>}
        <OpenButton go={large} />
      </>} />
  )
}

const calm = reduced

// Opens the frames of a moving picture on a canvas for as long as it is near enough to be seen.
export function useFrames(path: string, on: boolean) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [deck, setDeck] = useState<FrameDeck | null>(null)
  const [why, setWhy] = useState<string>()
  useEffect(() => {
    if (!on) return
    let alive = true
    let made: FrameDeck | null = null
    source(path).then(async (from) => {
      if (!from) throw new Error('The file is no longer there')
      const d = await FrameDeck.open(from.url, canvas.current!)
      if (!alive) return d.close()
      made = d
      setDeck(d)
      setWhy(undefined)
      if (d.length > 1 && !calm()) d.play()
    }).catch((e) => { if (alive) setWhy(whyNot(e)) })
    return () => { alive = false; made?.close(); setDeck(null) }
  }, [path, on])
  useDeck(deck)
  return { canvas, deck, why }
}

// A GIF or another picture that moves. It runs while it is in sight, and can be held and stepped.
export function Moving({ path, alt }: { path: string; alt?: string }) {
  const spot = useRef<HTMLDivElement>(null)
  const facts = useFacts(path)
  const [near, setNear] = useState(false)
  const { canvas, deck, why } = useFrames(path, near)
  useEffect(() => {
    const root = spot.current!.closest('.transcript')
    const close = new IntersectionObserver((seen) => setNear(seen.at(-1)!.isIntersecting), { root, rootMargin: '900px 0px' })
    close.observe(spot.current!)
    return () => close.disconnect()
  }, [])
  useEffect(() => {
    if (!deck) return
    const seen = new IntersectionObserver((s) => deck.rest(!s.at(-1)!.isIntersecting), { root: spot.current!.closest('.transcript') })
    seen.observe(spot.current!)
    return () => seen.disconnect()
  }, [deck])
  const size = facts ?? (deck && { width: deck.canvas.width, height: deck.canvas.height })
  return (
    <Reel spot={spot} path={path} size={size} label={alt || 'Moving picture'} why={why} missing={facts === null} className="moving" onPress={() => deck?.toggle()}
      view={<>{!deck && <span className="picwait" aria-hidden><i className="dots" /><i className="dots lit" /></span>}<canvas ref={canvas} role="img" aria-label={alt || nameOf(path)} /></>}
      line={deck?.length !== 1 && <>
        <PlayButton playing={!!deck?.playing} act={() => deck?.toggle()} />
        {deck ? <><Now deck={deck} say={here} className="decktime count" /><Scrub deck={deck} /><span className="decktime">{deck.length}</span></> : <><span className="deckname" title={path}>{nameOf(path)}</span><span className="spacer" /></>}
        <OpenButton go={(from) => { deck?.pause(); open(path, from) }} />
      </>} />
  )
}
