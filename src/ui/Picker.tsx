import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { clockOf, move, seek, stepClock, widest } from '../lib/controls'
import { shift, side, type Side } from '../lib/fit'
import { IconCheck, IconDown } from './icons'

export type Choice<T> = { value: T; label: string; disabled?: boolean }

const GAP = 6
const EDGE = 8
// Typed letters that follow each other this closely are one word.
const WORD = 700

// The list hangs under its field, or over it when only that side has room, inside the window.
// `keep` holds the side while the page scrolls under an open list, so it never jumps across.
function hang(list: HTMLElement, field: HTMLElement, keep?: Side) {
  const r = field.getBoundingClientRect()
  const s = list.style
  s.minWidth = `${Math.round(r.width)}px`
  s.maxHeight = ''
  const room = { up: r.top - GAP - EDGE, down: innerHeight - r.bottom - GAP - EDGE }
  const fit = keep ? { side: keep, max: room[keep] } : side(list.offsetHeight, room.up, room.down, 'down')
  list.dataset.side = fit.side
  s.maxHeight = `${Math.max(96, Math.min(360, Math.floor(fit.max)))}px`
  s.top = fit.side === 'down' ? `${r.bottom + GAP}px` : 'auto'
  s.bottom = fit.side === 'up' ? `${innerHeight - r.top + GAP}px` : 'auto'
  s.left = `${Math.round(r.left + shift(r.left, list.offsetWidth, EDGE, innerWidth - EDGE))}px`
}

function reveal(list: HTMLElement, i: number) {
  const el = list.children[i] as HTMLElement | undefined
  if (!el) return
  if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop - 4
  else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight + 4
}

// Whether the field can still be seen, inside every box that scrolls or cuts around it.
function seen(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  if (r.bottom <= 0 || r.top >= innerHeight) return false
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (getComputedStyle(p).overflowY === 'visible') continue
    const b = p.getBoundingClientRect()
    if (r.bottom <= b.top || r.top >= b.bottom) return false
  }
  return true
}

type Row = { label: string; on?: boolean; disabled?: boolean }

// The list both fields open: the app's menu, raised into the top layer, so no sheet or scrolling box
// cuts it off. Focus stays on the field, which points at the row the keys are on.
function List({ id, label, rows, at, keyed, mono, field, pick, hover, away }: {
  id: string; label: string; rows: Row[]; at: number; keyed: boolean; mono: boolean; field: RefObject<HTMLElement | null>
  pick: (i: number) => void; hover: (i: number) => void; away: () => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const leave = useRef(away)
  leave.current = away
  useLayoutEffect(() => {
    const el = list.current, f = field.current
    if (!el || !f) return
    el.showPopover()
    hang(el, f)
    const again = () => { if (seen(f)) hang(el, f, el.dataset.side as Side); else leave.current() }
    const scrolled = (e: Event) => { if (!el.contains(e.target as Node)) again() }
    const outside = (e: PointerEvent) => { if (!el.contains(e.target as Node) && !f.contains(e.target as Node)) leave.current() }
    const resized = () => hang(el, f)
    addEventListener('scroll', scrolled, true)
    addEventListener('resize', resized)
    addEventListener('pointerdown', outside, true)
    return () => {
      removeEventListener('scroll', scrolled, true)
      removeEventListener('resize', resized)
      removeEventListener('pointerdown', outside, true)
      if (el.isConnected && el.matches(':popover-open')) el.hidePopover()
    }
  }, [])
  // A list that narrows as the person types keeps its side and only changes its height.
  useLayoutEffect(() => { if (list.current && field.current) hang(list.current, field.current, list.current.dataset.side as Side) }, [rows.length])
  useLayoutEffect(() => { if (list.current) reveal(list.current, at) }, [at])
  return (
    <div ref={list} popover="manual" id={`${id}list`} role="listbox" aria-label={label} className={`menu choicelist${mono ? ' mono' : ''}${keyed ? ' keyed' : ''}`}
      onMouseDown={(e) => e.preventDefault()}>
      {rows.map((r, i) => (
        <div key={i} id={`${id}${i}`} role="option" aria-selected={i === at} aria-disabled={r.disabled || undefined}
          className={`item choiceopt${r.on ? ' on' : ''}${i === at ? ' at' : ''}`}
          onPointerMove={() => { if (i !== at && !r.disabled) hover(i) }} onClick={() => { if (!r.disabled) pick(i) }}>
          <span className="grow">{r.label}</span>{r.on && <IconCheck />}
        </div>
      ))}
    </div>
  )
}

// One value from a list, in place of the browser's select, whose list Chromium draws white and
// square. The field looks like the fields around it, and a screen reader hears it as a select.
export function Picker<T extends string | number>({ value, choices, onChange, label, className = '', mono = false, disabled = false, autoFocus = false }: {
  value: T; choices: Choice<T>[]; onChange: (value: T) => void; label: string; className?: string; mono?: boolean; disabled?: boolean; autoFocus?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  // Opened or moved by keys: the row the keys are on wears the focus ring.
  const [keyed, setKeyed] = useState(false)
  const id = useId()
  const field = useRef<HTMLButtonElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const now = choices.findIndex((c) => c.value === value)
  const start = now >= 0 && !choices[now].disabled ? now : move(choices, -1, 1)

  const show = (to: number, byKeys: boolean) => { setAt(to); setKeyed(byKeys); setOpen(true) }
  const choose = (i: number) => {
    setOpen(false)
    const c = choices[i]
    if (c && !c.disabled && c.value !== value) onChange(c.value)
  }
  const find = (letter: string, from: number) => {
    const t = typed.current
    const stamp = performance.now()
    t.text = stamp - t.at < WORD ? t.text + letter : letter
    t.at = stamp
    return seek(choices, from, t.text)
  }
  const typing = () => performance.now() - typed.current.at < WORD

  // What a key does: open the list on a choice, move in it, choose, or close. Null leaves the key alone.
  const act = (e: KeyboardEvent<HTMLButtonElement>): (() => void) | null => {
    const k = e.key
    const letter = k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey
    const go = (to: number) => () => { setAt(to); setKeyed(true) }
    const edge = () => move(choices, k === 'Home' ? 0 : choices.length - 1, 0)
    if (!open) {
      if (['Enter', ' ', 'F4', 'ArrowDown', 'ArrowUp'].includes(k)) return () => show(start, true)
      if (k === 'Home' || k === 'End') return () => show(edge(), true)
      if (letter) { const hit = find(k, now); return () => show(hit >= 0 ? hit : start, true) }
      return null
    }
    if (k === 'Escape') return () => setOpen(false)
    if (k === 'Enter' || (k === ' ' && !typing()) || (e.altKey && (k === 'ArrowDown' || k === 'ArrowUp'))) return () => choose(at)
    if (k === 'ArrowDown' || k === 'ArrowUp') return go(move(choices, at, k === 'ArrowDown' ? 1 : -1))
    if (k === 'PageDown' || k === 'PageUp') return go(move(choices, at, k === 'PageDown' ? 10 : -10))
    if (k === 'Home' || k === 'End') return go(edge())
    if (letter) { const hit = find(k, at); return go(hit >= 0 ? hit : at) }
    return null
  }
  const keys = (e: KeyboardEvent<HTMLButtonElement>) => {
    // Tab takes the choice the keys are on and moves on, as a select's list does.
    if (open && e.key === 'Tab') return choose(at)
    const then = act(e)
    if (!then) return
    e.preventDefault()
    e.stopPropagation()
    then()
  }

  const text = now >= 0 ? choices[now].label : String(value)
  return (
    <>
      <button ref={field} type="button" role="combobox" className={`select choice${mono ? ' mono' : ''}${className ? ' ' + className : ''}`}
        aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${id}list` : undefined}
        aria-activedescendant={open && at >= 0 ? `${id}${at}` : undefined} disabled={disabled} autoFocus={autoFocus}
        onClick={() => (open ? setOpen(false) : show(start, false))} onKeyDown={keys} onBlur={() => setOpen(false)}>
        {/* The longest labels stand in the same cell, so the field is as wide as the longest and does not jump. */}
        <span className="choicetext">{widest(choices.map((c) => c.label)).map((l, i) => <span key={i} aria-hidden="true">{l}</span>)}<span>{text}</span></span>
        <IconDown />
      </button>
      {open && <List id={id} label={label} rows={choices.map((c) => ({ label: c.label, on: c.value === value, disabled: c.disabled }))} at={at} keyed={keyed} mono={mono} field={field}
        pick={choose} hover={(i) => { setAt(i); setKeyed(false) }} away={() => setOpen(false)} />}
    </>
  )
}

// A field to type in with suggestions under it, in place of the browser's datalist, whose list
// Chromium draws itself. What is typed stays as it is. `done` hears the text when the field is
// left or Enter is pressed, for a change that is saved then.
export function Suggest({ value, options, onChange, done, label, placeholder, autoFocus = false }: {
  value: string; options: string[]; onChange?: (value: string) => void; done?: (value: string) => void; label: string; placeholder?: string; autoFocus?: boolean
}) {
  const [text, setText] = useState(value)
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  const [keyed, setKeyed] = useState(false)
  // Typed since the list opened: it shows only the suggestions that hold the words.
  const [narrow, setNarrow] = useState(false)
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => setText(value), [value])
  const q = text.trim().toLowerCase()
  const shown = (narrow && q ? options.filter((o) => o.toLowerCase().includes(q)) : options).slice(0, 100)
  const put = (v: string) => { setText(v); onChange?.(v) }
  const show = (all: boolean) => { if (all) setNarrow(false); setAt(-1); setOpen(options.length > 0) }
  // As with the browser's list, a suggestion fills the field; leaving it or Enter keeps it.
  const pick = (i: number) => {
    setOpen(false)
    if (shown[i] !== undefined) put(shown[i])
  }
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    const k = e.key
    if ((k === 'ArrowDown' || k === 'ArrowUp') && !(open && shown.length)) { e.preventDefault(); return show(!narrow) }
    if (open && (k === 'ArrowDown' || k === 'ArrowUp' || k === 'PageDown' || k === 'PageUp')) {
      e.preventDefault()
      const by = k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : k === 'PageDown' ? 10 : -10
      setAt(at < 0 ? (by > 0 ? 0 : shown.length - 1) : Math.max(0, Math.min(shown.length - 1, at + by)))
      setKeyed(true)
    } else if (k === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false) }
    else if (k === 'Enter' && open && at >= 0) { e.preventDefault(); pick(at) }
    else if (k === 'Enter' && done) { e.preventDefault(); e.currentTarget.blur() }
    else if (k === 'Enter' || k === 'Tab') setOpen(false)
  }
  const listed = open && shown.length > 0
  return (
    <span className="typeahead">
      <input ref={field} value={text} role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={listed} aria-controls={listed ? `${id}list` : undefined}
        aria-activedescendant={listed && at >= 0 ? `${id}${at}` : undefined} placeholder={placeholder} autoFocus={autoFocus} spellCheck={false} autoComplete="off"
        onChange={(e) => { put(e.target.value); setNarrow(true); setAt(-1); setOpen(options.length > 0) }} onKeyDown={keys}
        onBlur={() => { setOpen(false); done?.(text) }} />
      {options.length > 0 && <span className="typeaheadarrow" aria-hidden="true" onMouseDown={(e) => { e.preventDefault(); field.current?.focus(); if (open) setOpen(false); else show(true) }}><IconDown /></span>}
      {listed && <List id={id} label={label} rows={shown.map((o) => ({ label: o, on: o === text }))} at={at} keyed={keyed} mono={false} field={field}
        pick={pick} hover={(i) => { setAt(i); setKeyed(false) }} away={() => setOpen(false)} />}
    </span>
  )
}

// A time of day, typed, kept as 24 hour HH:MM. The browser's own time field brings a clock button
// with a picker of its own and shows the system's 12 or 24 hours. Arrow keys move the hour or the
// minute the caret is on; a time that cannot be read goes back to the last good one.
export function TimeField({ value, onChange, label, className = '' }: { value: string; onChange: (value: string) => void; label: string; className?: string }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => {
    const v = clockOf(text)
    setText(v ?? value)
    if (v && v !== value) onChange(v)
  }
  const step = (el: HTMLInputElement, by: number) => {
    const caret = el.selectionStart ?? 0
    const v = stepClock(clockOf(text) ?? value, caret <= 2 ? 'hour' : 'minute', by)
    setText(v)
    if (v !== value) onChange(v)
    requestAnimationFrame(() => el.setSelectionRange(caret, caret))
  }
  return (
    <input className={`select mono timefield${className ? ' ' + className : ''}`} value={text} aria-label={label} placeholder="hh:mm"
      inputMode="numeric" maxLength={5} spellCheck={false} autoComplete="off"
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); step(e.currentTarget, e.key === 'ArrowUp' ? 1 : -1) }
        else if (e.key === 'Escape' && text !== value) { e.preventDefault(); e.stopPropagation(); setText(value) }
      }} />
  )
}
