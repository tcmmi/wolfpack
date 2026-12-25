import { useEffect, useMemo, useRef, useState } from 'react'
import type { Found, PhoneSummary } from '../../shared/phone'
import { useMedia } from '../lib/media'
import { Loader, Mark } from '../ui/bits'
import { IconClose, IconMore, IconPin, IconPlus, IconSearch } from '../ui/icons'
import { Logo } from '../ui/Logo'
import { Away } from './link'
import { AskCard, RunCard } from './Needs'
import { Reach } from './Phone'
import { pc, usePc } from './pc'
import { useShell } from './shell'
import { agentOf, matching, sections, when } from './view'

// The first screen: what needs the person, answerable where it stands, then the rooms at work
// with what their agent does this moment, then the rest by time.
export function Rooms({ covered }: { covered: boolean }) {
  const rooms = usePc((s) => s.rooms)
  const inbox = usePc((s) => s.inbox)
  const done = usePc((s) => s.done)
  const told = usePc((s) => s.told)
  const name = usePc((s) => s.pc)
  const { show } = useShell()
  // From 900 px the list stands beside the room and stays in use.
  const beside = useMedia('(min-width: 900px)')
  const [finding, setFinding] = useState(false)
  const s = useMemo(() => sections(rooms, inbox, done), [rooms, inbox, done])
  const list = useRef<HTMLDivElement>(null)
  // Pulled down from its top, the list offers the search.
  const pull = useRef<number | null>(null)
  const empty = told && !s.needs.length && !s.working.length && !s.rest.length

  return (
    <section className="screen rooms" aria-label="Rooms" inert={covered && !beside}>
      {finding ? <Find close={() => setFinding(false)} /> : (
        <>
          <header className="topbar">
            <Logo size={24} />
            <div className="grow"><h1>Wolfpack</h1>{name && <small>{name}</small>}</div>
            <button type="button" className="iconbtn" aria-label="Search" onClick={() => setFinding(true)}><IconSearch /></button>
            <button type="button" className="iconbtn" aria-label="Limits, screen and this phone" onClick={() => show({ t: 'menu' })}><IconMore /></button>
          </header>
          <Reach />
          <div className="list" ref={list}
            onTouchStart={(e) => { pull.current = list.current!.scrollTop <= 0 ? e.touches[0].clientY : null }}
            onTouchEnd={(e) => { if (pull.current !== null && list.current!.scrollTop <= 0 && e.changedTouches[0].clientY - pull.current > 72) setFinding(true); pull.current = null }}>
            {!told ? <Coming /> : empty ? <p className="lone">No rooms yet. Start one here and your agents get to work on your PC.</p> : (
              <>
                {s.needs.length > 0 && (
                  <>
                    <h2 className="sect asks">Needs you</h2>
                    <div className="needs">
                      {s.needs.map((n) => (n.kind === 'run'
                        ? <RunCard key={n.id} room={n.room} place={n.name} id={n.id} who={n.who} command={n.command} cwd={n.cwd} why={n.reason} edit={n.edit} asks={n.asks} />
                        : <AskCard key={n.ref} room={n.room} place={n.name} id={n.ref} text={n.text} options={n.options} details={n.details} who={n.who} />))}
                    </div>
                  </>
                )}
                {s.working.length > 0 && <><h2 className="sect">Working</h2><ul className="entries">{s.working.map((r) => <Entry key={r.id} r={r} />)}</ul></>}
                {s.rest.length > 0 && <><h2 className="sect">Rooms</h2><ul className="entries">{s.rest.map((r) => <Entry key={r.id} r={r} />)}</ul></>}
              </>
            )}
          </div>
        </>
      )}
      <footer className="foot">
        <button type="button" className="btn act" onClick={() => show({ t: 'new' })}><IconPlus />New room</button>
      </footer>
    </section>
  )
}

// The list before the computer has said what it has: its rows stand where the rooms will.
function Coming() {
  return <ul className="entries coming" aria-busy="true" aria-label="Loading your rooms">{[62, 44, 70, 52].map((w) => <li key={w}><span className="entry"><i /><span className="grow"><b style={{ width: `${w}%` }} /><small style={{ width: `${w + 18}%` }} /></span></span></li>)}</ul>
}

function Entry({ r }: { r: PhoneSummary }) {
  const agents = usePc((s) => s.agents)
  const on = usePc((s) => s.at === r.id)
  const { go } = useShell()
  // Whoever works in it, else whoever leads it.
  const who = agentOf((r.busy && r.working?.[0]) || r.crew[0] || '', agents)
  return (
    <li>
      <button type="button" className={`entry${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => go(r.id)}>
        <Mark seed={who.mark} size={18} />
        <span className="grow">
          <b>{r.name}</b>
          {r.busy
            ? <small className="doing"><Loader size={11} /><span>{r.last || `${who.short} is working`}</span></small>
            : <small>{r.last || `In ${r.folder}`}</small>}
        </span>
        <span className="end">{r.pinned && <><IconPin /><span className="sr">Pinned</span></>}<time>{when(r.updated)}</time></span>
      </button>
    </li>
  )
}

// Search, in place of the top bar: rooms by their name at once, and what was said in them as soon
// as the computer has looked.
function Find({ close }: { close: () => void }) {
  const rooms = usePc((s) => s.rooms)
  const { go } = useShell()
  const [text, setText] = useState('')
  const [found, setFound] = useState<{ for: string; list: Found[]; away?: boolean } | null>(null)
  const named = useMemo(() => matching(rooms.filter((r) => !r.archived), text), [rooms, text])
  useEffect(() => {
    const q = text.trim()
    if (q.length < 2) { setFound(null); return }
    let on = true
    const t = setTimeout(() => {
      pc.search(q).then((list) => { if (on) setFound({ for: q, list }) }, (e) => { if (on) setFound({ for: q, list: [], away: e instanceof Away }) })
    }, 250)
    return () => { on = false; clearTimeout(t) }
  }, [text])
  // A room shown by its name is not shown a second time for the same name.
  const said = (found?.list ?? []).filter((f) => f.event || !named.some((r) => r.id === f.room))
  const open = (room: string) => { close(); go(room) }
  const q = text.trim()
  return (
    <>
      <form className="topbar finding" role="search" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === 'Escape') close() }}>
        <IconSearch />
        <input autoFocus type="search" enterKeyHint="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search your rooms" aria-label="Search your rooms" />
        <button type="button" className="iconbtn" aria-label="Close search" onClick={close}><IconClose /></button>
      </form>
      <Reach />
      <div className="list">
        {named.length > 0 && <ul className="entries">{named.map((r) => <Entry key={r.id} r={r} />)}</ul>}
        {said.length > 0 && (
          <>
            <h2 className="sect">Said in a room</h2>
            <ul className="entries">{said.map((f, i) => (
              <li key={`${f.room}${f.event ?? ''}${i}`}><button type="button" className="entry" onClick={() => open(f.room)}><span className="grow"><b>{f.name}</b><small>{f.text}</small></span></button></li>
            ))}</ul>
          </>
        )}
        {q.length >= 2 && found?.for === q && !named.length && !said.length && <p className="lone">{found.away ? 'Not connected to your PC, so only the names of rooms can be searched.' : `Nothing found for “${q}”.`}</p>}
        {q.length < 2 && <p className="lone">Type a name, or words that were said in a room.</p>}
      </div>
    </>
  )
}
