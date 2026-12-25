import { Component, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { PhoneStatus } from '../../shared/phone'
import { desk, isDesktop, reason } from '../lib/desk'
import { openPhone, phone, usePhone } from '../lib/phone'
import { seen } from '../lib/phonesheet'
import { Sure } from './bits'
import { IconEdit, IconPhone, IconTrash } from './icons'

type Phone = PhoneStatus['phones'][number]

// The phones the person has let in, the same in the sheet and in Settings: who is here now, who
// was when, a name to change in place and a way to take one off the list.
export function Phones({ phones, now }: { phones: readonly Phone[]; now: number }) {
  const id = useId()
  return (
    <section className="phones">
      <h3 id={id}>Phones you let in</h3>
      <ul aria-labelledby={id}>{phones.map((p) => <Row key={p.id} p={p} now={now} />)}</ul>
    </section>
  )
}

function Row({ p, now }: { p: Phone; now: number }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(p.name)
  const [error, setError] = useState('')
  const edit = useRef<HTMLButtonElement>(null)
  // Enter or Esc takes the field away, and the blur that follows must not save a second time.
  const closed = useRef(true)
  useEffect(() => { if (!editing) setName(p.name) }, [p.name, editing])
  const done = (save: boolean) => {
    if (closed.current) return
    closed.current = true
    setEditing(false)
    const next = name.trim()
    if (save && next && next !== p.name) phone.rename(p.id, next).then(() => setError(''), (e) => setError(reason(e)))
    // The keyboard stays on this row.
    requestAnimationFrame(() => { if (document.activeElement === document.body) edit.current?.focus() })
  }
  return (
    <li className="phonerow">
      <span className="grow">
        {editing
          ? <input className="phonename" autoFocus value={name} maxLength={40} aria-label={`Name of ${p.name}`} onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)} onBlur={() => done(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); done(true) }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false) }
              }} />
          : <b title={p.name}>{p.name}</b>}
        <span>{error ? <span className="phonebad" role="alert">{error}</span> : p.kind}</span>
      </span>
      <span className={`phoneseen${p.here ? ' here' : ''}`}>{p.here && <i aria-hidden="true" />}{seen(p, now)}</span>
      <button ref={edit} className="iconbtn" aria-label={`Rename ${p.name}`} title="Rename" onClick={() => { closed.current = false; setEditing(true) }}><IconEdit /></button>
      <Sure className="iconbtn" label={`Remove ${p.name}`} act={() => phone.remove(p.id).catch((e) => setError(reason(e)))}>
        {(sure) => (sure ? 'Click again to remove' : <IconTrash />)}
      </Sure>
    </li>
  )
}

// The sheet and the card stand beside the app, not inside one of its pages. If one of them throws
// while drawing, it goes away and the app under it keeps working.
export class Kept extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  componentDidCatch(e: unknown) { desk.call('error:log', e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e), true).catch(() => {}) }
  render() { return this.state.broken ? null : this.props.children }
}

// The way to the sheet at the foot of the sidebar, with a quiet sign while a phone is here.
export function PhoneButton() {
  const { status } = usePhone()
  if (!isDesktop) return null
  const here = status?.phones.filter((p) => p.here) ?? []
  const label = here.length ? `Open on your phone. ${here.length === 1 ? `${here[0].name} is` : `${here.length} phones are`} here now.` : 'Open on your phone'
  return (
    <button className="sbphone" onClick={() => openPhone()} aria-label={label} title={label}>
      <IconPhone />{here.length > 0 && <i aria-hidden="true" />}
    </button>
  )
}
