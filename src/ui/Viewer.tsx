import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { isModel, isPicture, isVideo, nameOf } from '../../shared/pictures'
import { desk, reason } from '../lib/desk'
import { attach, copyPicture, toneOf, usePicture, type Opened } from '../lib/pictures'
import { useModal } from '../lib/modal'
import { MenuAt } from './Access'
import { Lit, type Hand } from './Lit'
import { Sort } from './Pictures'
import { IconBack, IconCheck, IconClip, IconClose, IconCopy, IconFolder, IconForward, IconImport } from './icons'

const canAttach = () => !!document.querySelector('.composer')

// The one place pictures, videos and models open, whichever message, card or message box they were clicked in.
export function Viewer({ say }: { say: (t: string) => void }) {
  const [at, setAt] = useState<Opened | null>(null)
  const [menu, setMenu] = useState<{ path: string; x: number; y: number; from: HTMLElement } | null>(null)
  useEffect(() => {
    const show = (e: Event) => setAt((e as CustomEvent<Opened>).detail)
    const ask = (e: Event) => setMenu((e as CustomEvent).detail)
    addEventListener('lb:picture', show)
    addEventListener('lb:picture-menu', ask)
    return () => { removeEventListener('lb:picture', show); removeEventListener('lb:picture-menu', ask) }
  }, [])
  const act = (fn: () => Promise<string>) => { setMenu(null); fn().then((t) => t && say(t), (e) => say(reason(e))) }
  return (
    <>
      {menu && (
        <MenuAt key={menu.path + menu.x + menu.y} x={menu.x} y={menu.y} from={menu.from} label={nameOf(menu.path)} close={() => setMenu(null)}>
          {isPicture(menu.path) && <button className="item" onClick={() => act(async () => { await copyPicture(menu.path); return 'Image copied' })}><span className="grow"><b>Copy image</b></span></button>}
          <button className="item" onClick={() => act(async () => ((await desk.call('file:saveas', menu.path)) ? 'Copy saved' : ''))}><span className="grow"><b>Save a copy</b></span></button>
          <button className="item" onClick={() => act(async () => { await desk.call('file:show', menu.path); return '' })}><span className="grow"><b>Show in folder</b></span></button>
          {canAttach() && !menu.from.closest('.composer') && <button className="item" onClick={() => act(async () => { attach(menu.path); return '' })}><span className="grow"><b>Attach to message</b></span></button>}
        </MenuAt>
      )}
      {at && <Table key={at.path + at.list.length} at={at} close={() => setAt(null)} say={say} />}
    </>
  )
}

// The light table: one thing lit, the rest of the window dark, the others along the foot.
function Table({ at, close, say }: { at: Opened; close: () => void; say: (t: string) => void }) {
  useModal()
  const [i, setI] = useState(() => Math.max(0, at.list.indexOf(at.path)))
  // Only what was opened begins by itself; what one comes to on the way waits to be started.
  const [stepped, setStepped] = useState(false)
  const path = at.list[i]
  const many = at.list.length > 1
  const go = useCallback((n: number) => { setStepped(true); setI(n) }, [])
  const step = useCallback((d: number) => { setStepped(true); setI((n) => (n + d + at.list.length) % at.list.length) }, [at.list.length])
  const hand = useRef<Hand>(null)
  const [{ facts, gone }, setSaid] = useState({ facts: '', gone: false })
  const tell = useCallback((facts: string, gone = false) => setSaid({ facts, gone }), [])
  const [copied, setCopied] = useState(false)
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => setCopied(false), [path])
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])

  const copy = useCallback(() => { hand.current?.copy().then(() => setCopied(true), (e) => say(reason(e))) }, [say])
  useEffect(() => {
    // Capture, so the room behind never hears a key that was meant for the picture: Escape there
    // stops the agent that is working.
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      const done = () => { e.preventDefault(); e.stopPropagation() }
      // A line that is dragged along, and a list to choose from, are moved by the same keys. A
      // picker takes every key while it has focus, and Escape too while its list is open.
      if (/^(Arrow|Page|Home|End)/.test(e.key) && (e.target as Element).closest?.('[role=slider],select')) return
      const picker = (e.target as Element).closest?.('[role=combobox]')
      if (picker && (e.key !== 'Escape' || picker.getAttribute('aria-expanded') === 'true')) return
      if (hand.current?.key(e)) done()
      else if (e.key === 'Escape') { done(); close() }
      else if (many && !mod && e.key === 'ArrowRight') { done(); step(1) }
      else if (many && !mod && e.key === 'ArrowLeft') { done(); step(-1) }
      else if (mod && e.key.toLowerCase() === 'c' && !getSelection()?.toString()) { done(); copy() }
    }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [many, step, close, copy])
  // A plain wheel turns up and down; over the strip it goes along it.
  useEffect(() => {
    const el = strip.current
    if (!el) return
    const along = (e: WheelEvent) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); el.scrollLeft += e.deltaY } }
    el.addEventListener('wheel', along, { passive: false })
    return () => el.removeEventListener('wheel', along)
  }, [many])

  const copies = isVideo(path) ? 'Copy this frame' : isModel(path) ? 'Copy this view' : 'Copy image'
  return (
    <div className="scrim viewer">
      {/* A click leaves the keyboard where it is, so Space plays, whichever button was used last. */}
      <div className="viewbox" role="dialog" aria-modal aria-label={nameOf(path)} onMouseDown={(e) => { if ((e.target as Element).closest('button')) e.preventDefault() }}>
        <header className="viewhead">
          <b title={path}>{nameOf(path)}</b>
          <span className="facts" title={facts}>{facts}</span>
          <span className="spacer" />
          {canAttach() && !at.from?.closest('.composer') && <button className="ghostbtn" onClick={() => { attach(path); close() }} title="Attach to your next message"><IconClip /><span>Attach</span></button>}
          <button className="iconbtn" onClick={copy} disabled={gone} aria-label={copied ? 'Copied' : copies} title={copied ? 'Copied' : copies}>{copied ? <IconCheck /> : <IconCopy />}</button>
          <button className="iconbtn" onClick={() => desk.call('file:saveas', path).then((f) => f && say('Copy saved'), (e) => say(reason(e)))} disabled={gone} aria-label="Save a copy" title="Save a copy"><IconImport /></button>
          <button className="iconbtn" onClick={() => desk.call('file:show', path)} aria-label="Show in folder" title="Show in folder"><IconFolder /></button>
          <span className="divide" />
          <button className="ghostbtn shut" onClick={close} title="Close. Esc, or a click beside the picture, does the same"><IconClose /><span>Close</span></button>
        </header>
        <div className="viewmid">
          <Lit key={path} path={path} hand={hand} tell={tell} close={close} at={stepped ? undefined : at.at} plays={!stepped && (at.at?.playing ?? true)} side={many ? 80 : 32} />
          {many && <button className="viewstep back" onClick={() => step(-1)} aria-label="Previous file" title="Previous (←)"><IconBack /></button>}
          {many && <button className="viewstep on" onClick={() => step(1)} aria-label="Next file" title="Next (→)"><IconForward /></button>}
        </div>
        {many && (
          <footer className="film">
            <span className="facts">{i + 1} / {at.list.length}</span>
            <div className="frames" ref={strip}>{at.list.map((p, n) => <Frame key={p} path={p} on={n === i} go={() => go(n)} />)}</div>
          </footer>
        )}
      </div>
    </div>
  )
}

function Frame({ path, on, go }: { path: string; on: boolean; go: () => void }) {
  const { spot, pic } = usePicture<HTMLButtonElement>(path, 640)
  const [tone, setTone] = useState<string>()
  useLayoutEffect(() => { if (on) spot.current?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [on])
  const ar = pic?.width ? Math.min(2, Math.max(0.5, pic.width / pic.height)) : 1.4
  return (
    <button ref={spot} type="button" className={`frame${on ? ' on' : ''}`} data-tone={tone} style={{ '--ar': ar } as CSSProperties} onClick={go} aria-label={nameOf(path)} aria-current={on || undefined} title={nameOf(path)}>
      {pic?.src && <img src={pic.src} alt="" draggable={false} onLoad={(e) => { if (isPicture(path)) setTone(toneOf(e.currentTarget)) }} />}
      <Sort path={path} />
    </button>
  )
}
