import { useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import type { AgentInfo } from '../../shared/types'
import { clean } from '../../shared/clean'
import type { Step } from '../../shared/plan'
import { stepOf } from '../../shared/steps'
import { Folder } from '../lib/pictures'
import type { Laid } from '../lib/laid'
import { useNow } from '../lib/now'
import { Loader, Mark } from './bits'
import { IconDown } from './icons'
import { Rich } from './Rich'
import { Steps } from './Steps'

// The parts of a chat the room and the chats of its subagents are both made of.

// Words and steps in the order they happened, each stretch of text at its own pace.
// live: the last of them is still being written. flowing: this row showed the turn while it ran.
// pace: text is let out evenly instead of as it comes.
export function Parts({ parts, live = false, flowing = live, pace = flowing, plan }: { parts: Laid[]; live?: boolean; flowing?: boolean; pace?: boolean; plan?: Step[] }) {
  const folder = useContext(Folder)
  // What was written before this row was first drawn stands there whole, unless it has only begun.
  const drawn = useRef(false)
  useEffect(() => { drawn.current = true }, [])
  const texts = parts.filter((p) => p.t === 'text')
  const fresh = drawn.current || (texts.length === 1 && texts[0].text.length < 240)
  let t = 0, a = 0
  return <>{parts.map((p, i) => (p.t === 'text' ? <Said key={`t${t++}`} text={p.text} live={live && i === parts.length - 1} flowing={flowing} pace={pace && fresh} prior={p.prior} plan={plan} />
    : p.t === 'acts' ? <Steps key={`a${a++}`} acts={p.acts} pics={p.pics} loose={p.loose} folder={folder} /> : null))}</>
}

// One stretch of what an agent wrote, up to the next thing it did.
function Said({ text, live, flowing, pace, prior, plan }: { text: string; live: boolean; flowing: boolean; pace: boolean; prior?: Step[]; plan?: Step[] }) {
  const raw = useMemo(() => clean(text), [text])
  const shown = useSmooth(raw, useRef(pace).current)
  const before = useSame(prior)
  return raw.trim() ? <Rich text={shown} caret={live || shown.length < raw.length} flowing={flowing} prior={before} plan={plan} /> : null
}

// A long message from the person, a brief or a big paste, shows its opening lines and folds the
// rest away behind one button, so the room reads as a conversation. most: how many letters, or as
// many lines as those would take, are still shown whole.
export function Folded({ text, most = 700 }: { text: string; most?: number }) {
  const long = text.length > most || text.split('\n').length > most / 50
  const [open, setOpen] = useState(false)
  if (!long) return <Rich text={text} />
  return (
    <>
      <div className={`folded${open ? ' open' : ''}`}><Rich text={text} /></div>
      <button type="button" className="unfoldbtn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</button>
    </>
  )
}

// The way back to the newest line, offered once the reader has scrolled away from it. While an
// agent works it says who and on what, so the work can be followed from anywhere in the room.
export function ToLatest({ on, who, doing, go }: { on: boolean; who?: AgentInfo; doing: string; go: () => void }) {
  const [here, setHere] = useState(on)
  useEffect(() => {
    if (on) { setHere(true); return }
    const t = setTimeout(() => setHere(false), 180)
    return () => clearTimeout(t)
  }, [on])
  if (!on && !here) return null
  return (
    <button type="button" className={`tolatest${on ? '' : ' leaving'}`} tabIndex={on ? 0 : -1} onClick={go}>
      {who && <Mark seed={who.mark} size={12} active />}<span>{doing}</span><IconDown />
    </button>
  )
}

// What an agent is doing right now, in words: the verb, and the command or tool. idle stands in for
// it while there is nothing to name. The time so far comes after it.
export function Doing({ now, idle, children }: { now?: string; idle: string; children?: ReactNode }) {
  const step = now ? stepOf(now) : null
  return (
    <div className="workline">
      <Loader size={10} />
      {step ? <><span className="shimmer" key={step.verb}>{step.verb}{step.search?.query ? ' for' : ''}</span>{step.text && (step.search ? <q key={step.text}>{step.text}</q> : <code key={step.text}>{step.text}</code>)}</> : <span className="shimmer" key="idle">{idle}</span>}
      {children}
    </div>
  )
}

// Text as it streams in, let out at an even reading pace. Agents send words in bursts; shown
// as they come, the line stutters. This keeps a steady speed and only hurries when far behind,
// so it never trails the agent by more than a moment.
function useSmooth(text: string, on: boolean) {
  const target = useRef(text)
  const at = useRef(on ? 0 : text.length)
  const [, draw] = useReducer((n: number) => n + 1, 0)
  const raf = useRef(0)
  // Text that does not carry on what is on screen, such as the one a finished turn is kept with, is
  // there at once: nothing already read is typed out again.
  if (!text.startsWith(target.current.slice(0, Math.floor(at.current)))) at.current = text.length
  target.current = text
  useEffect(() => {
    if (!on || raf.current || at.current >= text.length) return
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(50, now - last)
      last = now
      const left = target.current.length - at.current
      // Caught up: the loop rests until more arrives, so a finished turn costs nothing.
      if (left <= 0) { raf.current = 0; return }
      at.current = Math.min(target.current.length, at.current + Math.max(70, left * 4.5) * dt / 1000)
      draw()
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
  }, [text, on])
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  return on ? text.slice(0, Math.floor(at.current)) : text
}

// Seconds since a live turn started, ticking while it runs: once a second, as the count changes.
export function useElapsed(since: number) {
  const now = useNow(1000, true, since)
  const s = Math.max(0, Math.floor((now - since) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// The value from the last render for as long as the new one holds the same thing.
export function useSame<T>(value: T): T {
  const last = useRef(value)
  if (last.current !== value && JSON.stringify(last.current) !== JSON.stringify(value)) last.current = value
  return last.current
}
