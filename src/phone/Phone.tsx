import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Opened } from '../lib/pictures'
import { Loader } from '../ui/bits'
import { Logo } from '../ui/Logo'
import { standalone, whoAmI } from './link'
import { pc, usePc } from './pc'
import { Room } from './Room'
import { Rooms } from './Rooms'
import { Leaves } from './Sheets'
import { Shell, useLinger, type Leaf } from './shell'
import { arrivals, spoken, titled } from './alert'
import { carriedBy, sections } from './view'

// The page a phone opens: being let in, then the rooms, a room on top of them, and sheets on top
// of either.
export function Phone() {
  const stage = usePc((s) => s.stage)
  if (stage === 'start') return <main className="arrive" aria-busy="true" />
  return stage === 'in' ? <Home /> : <Arriving />
}

// An app on an iPhone's home screen cannot scan a code, so it is put there again by a page that is in.
const HOW = standalone() && /iPhone|iPad/.test(whoAmI(navigator.userAgent, navigator.maxTouchPoints).kind) ? 'Open Wolfpack in Safari, its menu, This phone, and put it on your home screen again.' : 'Open Wolfpack on your PC, Settings, Phone, and scan the code there.'

function Arriving() {
  const stage = usePc((s) => s.stage)
  const digits = usePc((s) => s.digits)
  const there = usePc((s) => s.there)
  return (
    <main className="arrive">
      <Logo size={36} />
      {stage === 'knock' ? (
        <>
          <h1 className="sr">Let this phone in</h1>
          <p className="digits" role="img" aria-label={`The number ${[...digits].join(' ')}`}>{[...digits].map((d, i) => <span key={i} aria-hidden="true">{d}</span>)}</p>
          <p>Your PC shows this number too. Press “Let it in” there.</p>
          <p className="waits" role="status">{there ? <><Loader size={12} />Waiting for your PC</> : 'Your PC does not answer. Is this phone in the same Wi-Fi?'}</p>
        </>
      ) : stage === 'no' ? <><h1>Your PC said no.</h1><p>To try again, show a new code on your PC and scan it.</p></>
        : stage === 'over' ? <><h1>This code has run out.</h1><p>To get a new one, {HOW.replace(/^O/, 'o')}</p></>
        : stage === 'removed' ? <><h1>This phone was removed on your PC.</h1><p>To come back, {HOW.replace(/^O/, 'o')}</p></>
        : stage === 'left' ? <><h1>This phone is forgotten.</h1><p>To come back, {HOW.replace(/^O/, 'o')}</p></>
        : <><h1>Wolfpack</h1><p>{HOW}</p></>}
    </main>
  )
}

type Place = { at?: string; leaf?: Leaf }
const here = (): Place => (history.state && typeof history.state === 'object' ? history.state as Place : {})

// A new need shows in the page's title, buzzes once where the phone can, and is spoken politely.
// Nothing is sent anywhere. A page that is hidden sleeps and hears nothing, which is what a push
// from a service would be for.
function useAlerts() {
  const rooms = usePc((s) => s.rooms)
  const inbox = usePc((s) => s.inbox)
  const done = usePc((s) => s.done)
  const told = usePc((s) => s.told)
  const checking = usePc((s) => s.checking)
  const needs = useMemo(() => sections(rooms, inbox, done).needs, [rooms, inbox, done])
  const seen = useRef<Set<string> | null>(null)
  const [said, setSaid] = useState('')
  useEffect(() => { document.title = titled(told ? needs.length : 0) }, [needs.length, told])
  useEffect(() => {
    // What the computer said before it was asked again is not news yet.
    if (!told || checking) return
    const fresh = arrivals(seen, needs)
    if (!fresh.length) return
    navigator.vibrate?.(200)
    setSaid(spoken(fresh))
  }, [needs, told, checking])
  return said
}

function Home() {
  const at = usePc((s) => s.at)
  const said = useAlerts()
  const stale = usePc((s) => s.checking)
  const [leaf, setLeaf] = useState<Leaf | null>(null)
  const room = useLinger(at, 200)
  const top = useLinger(leaf, 160)

  useEffect(() => {
    // The page starts on the list. A room it opens in lies on top of that, so going back leads there.
    history.replaceState({}, '')
    if (pc.state.at) history.pushState({ at: pc.state.at }, '')
    const moved = () => {
      const to = here()
      if (to.at) { if (pc.state.at !== to.at) pc.open(to.at) } else if (pc.state.at) pc.close()
      setLeaf(to.leaf ?? null)
    }
    addEventListener('popstate', moved)
    return () => removeEventListener('popstate', moved)
  }, [])

  const shell = useMemo<Shell>(() => ({
    go: (to) => {
      if (here().at) history.replaceState({ at: to }, '')
      else history.pushState({ at: to }, '')
      pc.open(to)
    },
    back: () => { if (here().at) history.back(); else pc.close() },
    show: (l) => {
      if (here().leaf) history.replaceState({ ...here(), leaf: l }, '')
      else history.pushState({ ...here(), leaf: l }, '')
      setLeaf(l)
    },
    hide: () => { if (here().leaf) history.back(); else setLeaf(null) },
    enter: (to) => {
      // The sheet's place in the history becomes the room's, so one step back leads to the list.
      history.replaceState({ at: to }, '')
      setLeaf(null)
      pc.open(to)
    },
  }), [])

  // A picture in a message was tapped: the parts shared with the window say so this way.
  const look = useCallback((e: Event) => {
    const { path, list } = (e as CustomEvent<Opened>).detail
    const one = carriedBy(path)
    if (one) shell.show({ t: 'picture', room: one.room, path: one.ref, list: list.flatMap((p) => carriedBy(p)?.ref ?? []) })
  }, [shell])
  useEffect(() => {
    addEventListener('lb:picture', look)
    return () => removeEventListener('lb:picture', look)
  }, [look])

  return (
    <Shell.Provider value={shell}>
      <div className={`screens${at ? ' inroom' : ''}${stale ? ' stale' : ''}`} inert={!!leaf} aria-busy={stale || undefined}>
        <Rooms covered={!!at} />
        {room.value ? <Room key={room.value} id={room.value} leaving={room.leaving} /> : <div className="screen noroom"><p>Pick a room, or start a new one.</p></div>}
      </div>
      {top.value && <Leaves leaf={top.value} leaving={top.leaving} />}
      <Note />
      <p className="sr" role="status" aria-live="polite">{said}</p>
    </Shell.Provider>
  )
}

// A short word from the page: something was not sent, or was answered already. What went well
// goes after three seconds; what failed stays until it is tapped, since whoever looked away for a
// moment still has to learn why nothing happened.
export const NOTE_MS = 3000
function Note() {
  const note = usePc((s) => s.note)
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (!note) return
    setShown(note.n)
    if (note.bad) return
    const t = setTimeout(() => setShown(0), NOTE_MS)
    return () => clearTimeout(t)
  }, [note])
  const on = note && shown === note.n
  return (
    <div className="notes" role="status">
      {on && (note.bad
        ? <button type="button" className="bad" onClick={() => setShown(0)}><span>{note.text}</span><small>Tap to close</small></button>
        : <p>{note.text}</p>)}
    </div>
  )
}

// The line that says the computer cannot be heard. It waits a moment before it shows: a line
// that is cut and back within the blink of an eye is nothing a person has to know about.
export function Reach() {
  const reach = usePc((s) => s.reach)
  const checking = usePc((s) => s.checking)
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (reach.on || !reach.since) { setLate(false); return }
    const wait = Math.max(0, reach.since + 800 - Date.now())
    setLate(wait === 0)
    const t = setTimeout(() => setLate(true), wait)
    return () => clearTimeout(t)
  }, [reach.on, reach.since])
  // Until the computer has answered, what is shown may be old, and says so.
  if (checking && !late) return <div className="reach" role="status"><Loader size={12} /><span>Checking your PC</span></div>
  if (!late || reach.on) return null
  return (
    <div className="reach" role="status">
      <i aria-hidden="true" />
      <span>{reach.why === 'off' ? 'Phone access is off on your PC.' : 'Not connected to your PC.'}</span>
      <button type="button" className="textbtn" onClick={() => pc.wake()}>Try now</button>
    </div>
  )
}
