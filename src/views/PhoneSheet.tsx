import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { PhoneStatus } from '../../shared/phone'
import { desk, reason, useApp } from '../lib/desk'
import { useMedia } from '../lib/media'
import { useModal } from '../lib/modal'
import { useNow } from '../lib/now'
import { noted, phone, usePhone } from '../lib/phone'
import { drawing, first, fit, fresh, help, HELP, lasts, newcomer, roomOf, shown, type Held, type Shown, type WayId } from '../lib/phonesheet'
import { keep, saved } from '../lib/preferences'
import { Loader } from '../ui/bits'
import { IconCheck, IconClose } from '../ui/icons'
import { Kept, Phones } from '../ui/Phones'
import { PhoneCard } from './PhoneCard'

const WAYS: [WayId, string][] = [['home', 'This Wi-Fi'], ['tailscale', 'Anywhere, with Tailscale']]

// How many screen pixels one CSS pixel is. Nothing announces a change, so a media query for the
// value of the moment is watched and set up again each time it stops matching.
function useScale() {
  return useSyncExternalStore((changed) => {
    let query: MediaQueryList
    const moved = () => { query.removeEventListener('change', moved); watch(); changed() }
    const watch = () => { query = matchMedia(`(resolution: ${devicePixelRatio}dppx)`); query.addEventListener('change', moved) }
    watch()
    return () => query.removeEventListener('change', moved)
  }, () => devicePixelRatio)
}

// The code itself: dark on white whatever the look, since that is what a camera reads best.
const Code = memo(function Code({ text, plate, label }: { text: string; plate: number; label: string }) {
  const scale = useScale()
  const { n, d } = useMemo(() => drawing(text), [text])
  const side = fit(n, plate, scale)
  return (
    <svg className="phonecode" role="img" aria-label={label} width={side} height={side} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges">
      <rect width={n} height={n} />
      <path d={d} />
    </svg>
  )
})

// What stands where the code would be while there is none: why, and what to do about it.
function Plate({ stage, side, again }: { stage: Shown; side: number; again: () => void }) {
  const size = { width: side, height: side }
  if (stage.is === 'code') {
    return <div className="phoneplate scan" style={size}><Code text={stage.url} plate={side} label={`QR code. Scan it with your phone’s camera to open Wolfpack at ${stage.at}.`} /></div>
  }
  if (stage.is === 'note') {
    return (
      <div className={`phoneplate${stage.tone ? ' bad' : ''}`} style={size} role={stage.tone ? 'alert' : 'status'}>
        <b>{stage.text}</b>
        <span>{stage.fix}</span>
        {stage.link && <button className="linkbtn" onClick={() => window.open(stage.link, '_blank')}>{stage.link.replace('https://', '')}</button>}
        {stage.again && <button className="btn small quiet" onClick={again}>Try again</button>}
      </div>
    )
  }
  // The code has done its work: where it stood, the sign that it did.
  if (stage.is === 'in') return <i className="phonetick" aria-hidden="true"><IconCheck /></i>
  return (
    <div className="phoneplate" style={size} role="status">
      <Loader size={18} />
      {stage.is === 'asking' && <><b>A phone has the code</b><span>Answer on the card.</span></>}
    </div>
  )
}

// The sheet "Open on your phone": the code, how the phone reaches this computer, and the phones
// that were let in. It asks for a code when it opens and shortly before one runs out, never while
// a phone waits for its answer, and takes the code back when it closes.
function PhoneSheet({ room, close }: { room?: string; close: () => void }) {
  useModal()
  const { status, error } = usePhone()
  const platform = useApp((s) => s.env.platform)
  const rooms = useApp((s) => s.rooms)
  const small = useMedia('(max-width: 559px), (max-height: 519px)')
  const now = useNow(1000)
  const [picked, setPicked] = useState<WayId | null>(null)
  const [held, setHeld] = useState<Held & { joinedId?: string }>({})
  const [switching, setSwitching] = useState(false)
  const [trouble, setTrouble] = useState('')
  const [turned, setTurned] = useState(false)
  const [blocked, setBlocked] = useState<boolean | null>(null)
  const [since, setSince] = useState<{ way: WayId; at: number } | null>(null)

  // A phone that is on the list once the asking is over was let in; none means it was turned
  // away. Worked out before anything is drawn, so no new code is asked for in between.
  const [before, setBefore] = useState<PhoneStatus | null>(status)
  if (status !== before) {
    setBefore(status)
    if (before?.asking && status && !status.asking) {
      const who = newcomer(before.phones.map((p) => p.id), status.phones)
      setHeld(who ? { joined: who.name, joinedId: who.id } : {})
      setTurned(!who)
      setSince(null)
    } else if (held.joinedId) {
      const current = status?.on && status.phones.find((p) => p.id === held.joinedId)
      setHeld(current ? { joined: current.name, joinedId: current.id } : {})
    }
  }

  const want = picked ?? first(status, saved<unknown>('phoneWay', 'home'))
  // A code made in another window is the one that counts, whichever way it is for.
  const way: WayId = held.making ? want : status?.invite?.way ?? want
  const stage = shown(status, way, now, held)

  const making = useRef(false)
  const closed = useRef(false)
  const code = useRef<string | undefined>(undefined)
  const opened = useRef(false)
  const make = useCallback(async (to: WayId) => {
    if (making.current) return
    making.current = true
    setPicked(to)
    setHeld({ making: true })
    let failed: string | undefined
    try {
      const s = await phone.invite(to, room)
      if (closed.current && s?.invite) return void phone.uninvite(s.invite.url).catch(noted)
      if (s?.on && !s.invite && !s.asking && !s.error) failed = 'This PC has no address a phone can reach right now.'
    } catch (e) { failed = reason(e) }
    making.current = false
    if (!closed.current) setHeld((h) => h.joined ? h : failed ? { failed } : {})
  }, [room])
  useEffect(() => {
    if (!status) return
    code.current = status.invite?.url
    // A new room menu may open while another window is showing a different room's code.
    const different = !opened.current && status.invite && roomOf(status.invite.url) !== room
    opened.current = true
    if (different || fresh(status, way, now, held)) void make(way)
  })
  useEffect(() => {
    closed.current = false
    return () => { closed.current = true; if (code.current) phone.uninvite(code.current).catch(noted) }
  }, [])

  // A minute of looking at a code without a phone asking: time for a hint, and for a look at the
  // firewall, which is slow and so only asked now.
  useEffect(() => { setSince((s) => (stage.is === 'code' ? (s?.way === way ? s : { way, at: Date.now() }) : stage.is === 'wait' ? s : null)) }, [stage.is, way])
  const hint = stage.is === 'code' && since?.way === way && now - since.at >= HELP ? help(way, blocked) : null
  const looked = useRef(false)
  useEffect(() => {
    if (!hint || looked.current) return
    looked.current = true
    phone.check().then((r) => setBlocked(!!r?.blocked), noted)
  }, [!!hint])

  // Back from Tailscale's own window: the main process looks again at once, not half a minute later.
  const waiting = stage.is === 'note' && way === 'tailscale'
  useEffect(() => {
    if (!waiting) return
    const look = () => { phone.set({}).catch(noted) }
    addEventListener('focus', look)
    return () => removeEventListener('focus', look)
  }, [waiting])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close() } }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [close])

  const turn = async (on: boolean) => {
    setSwitching(true)
    setTrouble('')
    try { await phone.set({ on }) } catch (e) { setTrouble(reason(e)) } finally { setSwitching(false) }
  }
  const choose = (to: WayId) => {
    keep('phoneWay', to)
    setTurned(false)
    if (status?.ways.some((w) => w.id === to)) return void make(to)
    // No code can stand for a way that is not there, so the one for the other way goes.
    setPicked(to)
    setHeld({})
    if (status?.invite) phone.uninvite(status.invite.url).catch(noted)
  }
  // Has the main process look at the network and at Tailscale again.
  const again = () => { setHeld({}); phone.set({}).catch((e) => setHeld({ failed: reason(e) })) }

  const target = stage.is === 'code' ? roomOf(stage.url) : undefined
  const into = target && rooms.find((r) => r.id === target)?.name

  return createPortal(
    <div className="scrim center phonescrim" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className={`sheetcard phonesheet${stage.is === 'off' || !status ? ' off' : stage.is === 'in' ? ' paired' : ''}`} role="dialog" aria-modal="true" aria-labelledby="phonesheet-title">
        <button className="iconbtn phoneclose" onClick={close} aria-label="Close"><IconClose /></button>
        {!status ? (
          <div className="phoneoff">
            <h2 id="phonesheet-title">Open on your phone</h2>
            {error ? <p className="phonebad" role="alert">Wolfpack could not say whether a phone may come in: {error}</p> : <Loader size={14} />}
          </div>
        ) : stage.is === 'off' ? (
          <div className="phoneoff">
            <h2 id="phonesheet-title">Open on your phone</h2>
            <p>See your rooms on your phone, answer what agents ask and send them work. It talks to this PC directly, nothing goes through a server of ours.</p>
            <p className="phonefine">It opens {status.others.length ? `in ${[...new Set(status.others.map((a) => a.name))].join(' and ')}` : 'in your home network'}{status.tailscale === 'missing' ? '' : ' and over Tailscale'}. Everybody in that network can reach its first page, though not your rooms, so turn it on only where you trust the network.</p>
            {platform === 'win32' && <p className="phonefine">Windows may ask once whether Wolfpack may be reached in the network. Allow access on private networks.</p>}
            {!!trouble && <p className="phonebad" role="alert">{trouble}</p>}
            <div className="phoneacts"><button className="btn" disabled={switching} onClick={() => void turn(true)}>{switching && <Loader size={12} />}Turn on</button></div>
          </div>
        ) : (
          <>
            <div className="phonetop">
              <Plate stage={stage} side={small ? 200 : 272} again={again} />
              <div className="phonesay">
                {stage.is === 'in' ? (
                  <>
                    <h2 id="phonesheet-title" aria-live="polite">{stage.name} is in</h2>
                    <p className="phonelead">This phone can open your rooms while phone access is on. Remove it below to sign it out.</p>
                    <div className="phoneacts">
                      <button className="btn quiet" onClick={() => void make(way)}>Add another phone</button>
                      <button className="btn" onClick={close}>Done</button>
                    </div>
                  </>
                ) : (
                  <>
                    <h2 id="phonesheet-title">Open on your phone</h2>
                    <p className="phonelead">
                      {stage.is !== 'note' && <b>Scan it with your phone’s camera. </b>}
                      {way === 'home' ? 'Both have to be in the same Wi-Fi.' : 'Works from anywhere, as long as this PC is on. Your phone needs Tailscale too.'}
                    </p>
                    <div className="seg" role="radiogroup" aria-label="Address for this code">
                      {WAYS.filter(([id]) => status.home || id !== 'home').map(([id, name]) => <button key={id} role="radio" aria-checked={id === way} className={id === way ? 'on' : ''} onClick={() => { if (id !== way) choose(id) }}>{name}</button>)}
                    </div>
                    {stage.is === 'code' && (
                      <p className="phonefine">
                        {turned && 'That phone was turned away, and this is a new code. '}
                        One phone per code. Good for {lasts(stage.until, now)}, then a new one appears.
                        {into && <> It opens in “{into}”.</>}
                      </p>
                    )}
                    {stage.is === 'code' && (
                      <p className="phonefine phonecheck">
                        <b>If the phone cannot open it:</b> {way === 'home' ? `same Wi-Fi as this PC, not a guest network${platform === 'win32' ? ', the Windows question answered with Allow' : ''}` : 'Tailscale on, on this PC and on the phone'}, and a code younger than 5 minutes. The browser will say “Not secure”: the page comes over plain http, and Wolfpack encrypts what you send.
                      </p>
                    )}
                    {hint && <p className={`phonehelp${hint.tone ? ' bad' : ''}`} role="status">{hint.text}</p>}
                    {stage.is === 'code' && <code className="phoneat">{stage.at}</code>}
                  </>
                )}
              </div>
            </div>
            {status.phones.length > 0 && <Phones phones={status.phones} now={now} />}
            <footer className="phonefoot">
              <p>Messages and files are encrypted. On Wi-Fi you don’t trust, use Tailscale.{!!trouble && <span className="phonebad" role="alert"> {trouble}</span>}</p>
              <button className="btn small quiet" disabled={switching} onClick={() => void turn(false)}>Turn off</button>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

// Stands beside the app, not inside it: the card has to come up over the welcome screens too. The
// sheet opens from anywhere in the window (openPhone) and from the icon next to the clock.
export function PhoneDesk() {
  const [open, setOpen] = useState<{ room?: string } | null>(null)
  const close = useCallback(() => setOpen(null), [])
  useEffect(() => {
    const show = (e: Event) => setOpen({ room: (e as CustomEvent<string | undefined>).detail })
    addEventListener('lb:phone', show)
    const off = desk.on('phone:open', () => setOpen((o) => o ?? {}))
    return () => { removeEventListener('lb:phone', show); off() }
  }, [])
  return (
    <>
      <PhoneCard />
      {open && <Kept><PhoneSheet key={open.room ?? ''} room={open.room} close={close} /></Kept>}
    </>
  )
}
