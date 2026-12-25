import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PhoneStatus } from '../../shared/phone'
import { ACCESS, reason } from '../lib/desk'
import { phone, usePhone } from '../lib/phone'
import { Kept } from '../ui/Phones'
import { IconPhone } from '../ui/icons'

// While the card is up the keyboard is its own. This listens before anything else in the window
// does, so a key meant for the card never closes a sheet, stops a room or sends a message
// underneath. Escape does nothing: letting a phone in or not is a decision, not something to wave
// away. Tab goes between the two buttons, and Enter presses one only once Tab has gone to it.
let card: HTMLElement | null = null
if (typeof window !== 'undefined') {
  addEventListener('keydown', (e) => {
    if (!card) return
    e.stopImmediatePropagation()
    if (e.key !== 'Tab') {
      if (!(document.activeElement instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' '))) e.preventDefault()
      return
    }
    e.preventDefault()
    const buttons = [...card.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const to = at < 0 ? (e.shiftKey ? buttons.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length
    ;(buttons[to] ?? card).focus()
  }, true)
}

// "Let this phone in?", on top of whatever is open, for as long as a phone waits for its answer.
// Every window shows it, and it goes when the asking ends, wherever the answer was given.
export function PhoneCard() {
  const { status } = usePhone()
  const asking = status?.asking
  return asking ? <Kept key={asking.id}><Ask asking={asking} status={status} /></Kept> : null
}

function Ask({ asking, status }: { asking: NonNullable<PhoneStatus['asking']>; status: PhoneStatus }) {
  const box = useRef<HTMLDivElement>(null)
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const el = box.current!
    const from = document.activeElement as HTMLElement | null
    card = el
    // The card itself takes the focus, never a button: whoever is typing a message must not let a
    // phone in with the Enter they meant for the chat. Whatever takes the focus away gives it back.
    el.focus({ preventScroll: true })
    const stay = (e: FocusEvent) => { if (!el.contains(e.target as Node)) el.focus({ preventScroll: true }) }
    document.addEventListener('focusin', stay)
    // Nor with a click that was on its way to something else when the card came up.
    const ready = setTimeout(() => setArmed(true), 600)
    return () => {
      card = null
      clearTimeout(ready)
      document.removeEventListener('focusin', stay)
      requestAnimationFrame(() => {
        const at = document.activeElement
        if (from?.isConnected && (!at || at === document.body)) from.focus({ preventScroll: true })
      })
    }
  }, [])

  const say = async (yes: boolean) => {
    if (!armed || busy) return
    setBusy(true)
    setError('')
    try { await phone.answer(asking.id, yes) } catch (e) { setError(reason(e)); setBusy(false) }
  }

  return createPortal(
    <div className="scrim center phoneaskscrim">
      <div ref={box} className="phoneask" role="alertdialog" aria-modal="true" aria-labelledby="phoneask-title" aria-describedby="phoneask-text" tabIndex={-1}>
        <h2 id="phoneask-title"><IconPhone />Let this phone in?</h2>
        <div id="phoneask-text">
          <p className="phonewho"><b>{asking.name}</b>{asking.kind}</p>
          <p className="phonedigits"><span className="sr">Number </span>{[...asking.digits].map((digit, i) => <span key={i}>{digit}</span>)}</p>
          <p className="phonesame">Your phone shows the same number. If it shows another one, choose Not mine.</p>
          <p className="phonesame">It gets all your rooms, with {ACCESS.find((a) => a.id === status.access)?.name} as its highest mode. {status.screen ? 'It can also look at everything on this PC’s screen.' : 'It cannot see this PC’s screen.'}</p>
        </div>
        {!!error && <p className="phonebad" role="alert">That did not work: {error}</p>}
        <div className="phoneacts">
          <button className="btn quiet" aria-disabled={!armed || busy} onClick={() => void say(false)}>Not mine</button>
          <button className="btn" aria-disabled={!armed || busy} onClick={() => void say(true)}>Let it in</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
