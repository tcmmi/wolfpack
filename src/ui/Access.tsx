import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ACCESS, type Access } from '../lib/desk'
import { IconDown } from './icons'
import { follow, shift } from '../lib/fit'

const P = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const

// Each mode drawn as what it lets the agents do: look, ask first, work in the folder, or open
// the whole machine. Full access is drawn in the failure colour, because it is the one to notice;
// a theme may tint the other three, fainter for the modes that do less.
export function ModeIcon({ id }: { id: Access }) {
  if (id === 'plan') return <svg {...P} className="modeicon" data-mode="plan"><path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z" /><circle cx="8" cy="8" r="1.9" /></svg>
  if (id === 'ask') return <svg {...P} className="modeicon" data-mode="ask"><path d="M2.75 3.25h10.5v7.25H8.5l-3 2.5v-2.5H2.75z" /><path d="M6.6 5.9a1.45 1.45 0 1 1 2.05 1.32c-.42.2-.65.5-.65.93" /><circle cx="8" cy="9.05" r=".05" strokeWidth="1.5" /></svg>
  if (id === 'workspace') return <svg {...P} className="modeicon" data-mode="auto"><path d="M2.25 4.25h4l1.25 1.5h6.25v6.5H2.25z" /><path d="M5.9 9.1l1.4 1.35 2.8-2.85" /></svg>
  return <svg {...P} className="modeicon full"><rect x="3.25" y="7.25" width="9.5" height="6.25" rx="1.25" /><path d="M5.5 7.25V5a2.5 2.5 0 0 1 4.85-.85" /><path d="M8 9.6v1.5" /></svg>
}

// Arrow keys, Home and End walk the buttons of an open menu. Typing in a field inside it is left alone.
// A group with its own arrow keys counts as one stop: the rest of it is out of the Tab order.
export function rove(e: { key: string; target: EventTarget | null; preventDefault(): void }, menu: HTMLElement | null | undefined) {
  if (!menu || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || (e.target as HTMLElement)?.matches?.('input, textarea')) return
  const items = [...menu.querySelectorAll<HTMLElement>('button:not(:disabled, [tabindex="-1"]), [role=button][tabindex]')]
  if (!items.length) return
  e.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLElement)
  const step = e.key === 'ArrowDown' ? 1 : -1
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length
  items[next].focus()
}

// Every button in a menu is announced as one of its items.
const items = (menu: HTMLElement) => { for (const b of menu.querySelectorAll('button:not([role])')) b.setAttribute('role', 'menuitem') }

export function Menu({ label, button, children, className = '', bare = false }: { label: string; button: ReactNode; children: (close: () => void) => ReactNode; className?: string; bare?: boolean }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  // A click with no pointer behind it (detail 0) is Enter or Space: then focus moves into the menu.
  const byKey = useRef(false)
  // Closing from inside the menu hands focus back to the button, so the keyboard stays in place.
  // It runs before any state update, so a field the chosen item opens can still take focus after.
  const close = () => {
    const at = document.activeElement
    if (at === document.body || box.current?.contains(at)) trigger.current?.focus()
    setOpen(false)
  }
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    // Capture, so the menu hears Escape before the room does and the room can tell it was used.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as Element)?.closest?.('[role=dialog]')) { e.preventDefault(); e.stopPropagation(); close() } }
    addEventListener('pointerdown', away)
    addEventListener('keydown', esc, true)
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc, true) }
  }, [open])
  // The menu stays inside the window: it flips to the side with room, and scrolls when neither has enough.
  useLayoutEffect(() => {
    const menu = open && box.current?.querySelector<HTMLElement>('.menu')
    if (menu) items(menu)
    if (menu && byKey.current) (menu.querySelector<HTMLElement>('[aria-checked=true], [aria-current=true], .item.on') ?? menu.querySelector<HTMLElement>('button:not(:disabled)'))?.focus()
    if (menu && trigger.current) return follow(menu, trigger.current)
  }, [open])
  // A control the open menu half covers cannot be pressed on its own: its free part is a sliver, and
  // a press there only closes the menu. It leaves the page's tab order and target count until the menu closes.
  useLayoutEffect(() => {
    const menu = open && box.current?.querySelector<HTMLElement>('.menu')
    if (!menu) return
    const m = menu.getBoundingClientRect()
    const covered = [...document.querySelectorAll<HTMLElement>('button, a[href], [role=button], input, select, textarea')].filter((el) => {
      if (box.current?.contains(el) || el.closest('[inert]')) return false
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.left < m.right && r.right > m.left && r.top < m.bottom && r.bottom > m.top
    })
    for (const el of covered) el.inert = true
    return () => { for (const el of covered) el.inert = false }
  }, [open])
  return (
    <div className={`menuwrap ${className}`} ref={box}
      onKeyDown={(e) => { if (open) rove(e, box.current?.querySelector<HTMLElement>('.menu')) }}
      onBlur={(e) => { if (open && e.relatedTarget && !box.current?.contains(e.relatedTarget as Node)) setOpen(false) }}>
      {/* An icon button is named by its label; a pill keeps its visible words first in its name. */}
      <button ref={trigger} className={`${bare ? 'iconbtn' : 'pill'}${open ? (bare ? ' on' : ' open') : ''}`} onClick={(e) => { byKey.current = e.detail === 0; setOpen(!open) }} aria-expanded={open} aria-haspopup="menu"
        aria-label={bare ? label : undefined} title={bare ? undefined : label}>{button}{!bare && <><span className="sr">, {label}</span><IconDown /></>}</button>
      {open && <div className="menu" role="menu">{children(close)}</div>}
    </div>
  )
}

// Where a context menu opens for an event on something: at the pointer, or just under it for the
// menu key and Shift F10, which come with no pointer.
export function menuPoint(e: { clientX: number; clientY: number; currentTarget: Element }) {
  const r = e.currentTarget.getBoundingClientRect()
  const atPointer = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
  return { x: atPointer ? e.clientX : r.left + 16, y: atPointer ? e.clientY : r.bottom }
}

// A menu opened at the pointer by a right click, kept inside the window. It closes on Escape, on a
// press elsewhere and when the window loses focus, and gives the keyboard back to what it was for.
// end: x is where its right edge goes, as under a button at the right.
export function MenuAt({ x: at, y, from, label, close, end = false, children }: { x: number; y: number; from: HTMLElement; label: string; close: () => void; end?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current!
    const r = el.getBoundingClientRect()
    const x = end ? at - el.offsetWidth : at
    if (end) el.style.transformOrigin = 'top right'
    el.style.left = `${x + shift(x, r.width, 8, innerWidth - 8)}px`
    el.style.top = `${y + shift(y, r.height, 8, innerHeight - 8)}px`
    items(el)
    el.querySelector('button')?.focus()
  }, [])
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); from.focus(); close() } }
    addEventListener('pointerdown', away)
    addEventListener('keydown', esc, true)
    addEventListener('blur', close)
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc, true); removeEventListener('blur', close) }
  }, [])
  return (
    <div ref={box} className="menu ctx" role="menu" aria-label={label} style={{ left: at, top: y }}
      onKeyDown={(e) => rove(e, box.current)}
      onBlur={(e) => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget as Node)) close() }}>
      {children}
    </div>
  )
}

export function ModePicker({ value, onChange }: { value: Access; onChange: (a: Access) => void }) {
  const now = ACCESS.find((a) => a.id === value)!
  return (
    <Menu label={`Mode: ${now.name}`} className={value === 'full' ? 'full' : ''} button={<><ModeIcon id={now.id} /><span className="pilltext">{now.name}</span></>}>
      {(close) => (
        <>
          {ACCESS.map((a) => (
            <button key={a.id} role="menuitemradio" aria-checked={a.id === value} className={`item${a.id === value ? ' on' : ''}`} onClick={() => { onChange(a.id); close() }}>
              <ModeIcon id={a.id} />
              <span className="grow"><b>{a.name}</b><span>{a.line}</span></span>
            </button>
          ))}
        </>
      )}
    </Menu>
  )
}
