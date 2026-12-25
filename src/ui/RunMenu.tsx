import { useCallback, useEffect, useRef, useState } from 'react'
import { runWords, type Offer, type Offered } from '../../shared/runs'
import { desk, mod, reason } from '../lib/desk'
import { openLink, show, showTab, tabForRun, termNow, useTerm, type RunInfo } from '../lib/term'
import { Menu } from './Access'
import { IconPlay, IconTerminal } from './icons'

// The room's top bar: the terminal's button, and Run when the folder has something to run. The
// names come from the folder's own files and nothing runs before a click. The first time, and again
// whenever the script behind a name has changed, it is shown first; what is shown is also what the
// main process checks.

const SEEN = 'lb.runok'
const place = (folder: string, o: Offer) => `${folder}\0${o.id}\0`
const known = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(SEEN) || '[]')) } catch { return new Set<string>() } }
const remember = (key: string) => { const all = [...known().add(key)].slice(-300); localStorage.setItem(SEEN, JSON.stringify(all)) }
const tail = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p

export function TerminalButton({ room }: { room: string }) {
  const open = useTerm().open
  return (
    <button className={`iconbtn termbtn${open ? ' on' : ''}`} aria-label="Terminal" aria-pressed={open} title={`Terminal (${mod}J)`} onClick={() => show(!termNow().open, room)}><IconTerminal /></button>
  )
}

export function RunMenu({ room, folder, say }: { room: string; folder: string; say: (t: string) => void }) {
  const [offered, setOffered] = useState<Offered | null>(null)
  const [asking, setAsking] = useState<Offer | null>(null)
  const [busy, setBusy] = useState(false)
  const runs = useTerm().runs[room] ?? []
  const last = [...runs].sort((a, b) => b.at - a.at)[0] as RunInfo | undefined
  const ask = useRef<HTMLDivElement>(null)

  const load = useCallback(() => { if (folder) desk.call('runs:offers', room).then(setOffered, () => setOffered(null)) }, [room, folder])
  useEffect(() => { setOffered(null); setAsking(null); load() }, [room, folder, load])
  useEffect(() => { addEventListener('focus', load); return () => removeEventListener('focus', load) }, [load])
  useEffect(() => {
    if (!asking) return
    ask.current?.querySelector<HTMLElement>('.runno')?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAsking(null) } }
    addEventListener('keydown', esc, true)
    return () => removeEventListener('keydown', esc, true)
  }, [asking])

  const start = async (offer: Offer) => {
    setBusy(true)
    try {
      const r = await desk.call('runs:start', room, offer.id, offer.proof, { cols: 100, rows: 24 })
      remember(place(folder, offer) + offer.proof)
      tabForRun(r.term, r.run)
    } catch (e) { say(reason(e)); load() } finally { setBusy(false) }
  }
  const choose = (offer: Offer) => {
    const running = runs.find((r) => r.offer === offer.id && r.state === 'running')
    if (running) { showTab(room, running.id); return }
    if (known().has(place(folder, offer) + offer.proof)) void start(offer)
    else setAsking(offer)
  }
  // "Run again" on a run whose script has changed since: it is shown again first.
  useEffect(() => {
    const again = (e: Event) => {
      const d = (e as CustomEvent<{ room: string; offer: string }>).detail
      if (d.room !== room) return
      desk.call('runs:offers', room).then((now: Offered) => {
        setOffered(now)
        const offer = now.offers.find((o) => o.id === d.offer)
        if (offer) setAsking(offer)
      }, () => {})
    }
    addEventListener('lb:runchanged', again)
    return () => removeEventListener('lb:runchanged', again)
  }, [room])

  if (!offered?.offers.length && !last) return null
  const offers = offered?.offers ?? []
  const main = offers.filter((o) => o.main), more = offers.filter((o) => !o.main)
  const running = last?.state === 'running'
  const item = (o: Offer) => (
    <button key={o.id} className="item" role="menuitem" onClick={() => choose(o)}>
      <span className="grow runitem"><b>{o.label}</b><span className="mono">{o.command}</span></span>
    </button>
  )
  return (
    <span className="runbar">
      <Menu label={last ? `Run, last: ${last.label} ${runWords(last.state, last.code)}` : 'Run a script of this project'} className="right runmenu" button={
        last
          ? <span className="runface"><i className={`rundot is-${last.state}`} aria-hidden="true" /><span className="mono">{last.label}</span><span className={`runwords is-${last.state}`}>{runWords(last.state, last.code)}</span></span>
          : <span className="runface"><IconPlay /><span>Run</span></span>
      }>
        {(close) => <>
          {last && <button className="item" role="menuitem" onClick={() => { showTab(room, last.id); close() }}><span className="grow runitem"><b>Show output</b><span className="mono">{last.command}</span></span></button>}
          {main.map((o) => <span key={o.id} onClick={close}>{item(o)}</span>)}
          {more.length > 0 && <div className="runmore" role="presentation">More</div>}
          {more.map((o) => <span key={o.id} onClick={close}>{item(o)}</span>)}
        </>}
      </Menu>
      {running && last?.address && <button className="btn small quiet" onClick={() => openLink(last.address!).catch((e) => say(reason(e)))} title={`Open ${last.address} in Wolfpack's browser`}>Open</button>}
      {running && <button className="btn small quiet" onClick={() => desk.call('term:stop', last!.id).catch((e) => say(reason(e)))} title={`Stop ${last!.label} and everything it started`}>Stop</button>}
      {asking && (
        <div className="runask" ref={ask} role="dialog" aria-label="Run this command" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setAsking(null) }}>
          <p>Run <b>{asking.label}</b> in <b>{tail(folder)}</b>?</p>
          {[...known()].some((k) => k.startsWith(place(folder, asking))) && <p className="runchanged">It has changed since you last allowed it.</p>}
          <div className="runlines mono" tabIndex={0} role="group" aria-label="What runs">
            <code>{asking.command}</code>
            {asking.runs.map((l, i) => <code key={i} className="runline">{l}</code>)}
          </div>
          <p className="runnote">From {asking.source}. It asks again when that changes.</p>
          <div className="runbtns">
            <button className="btn small" disabled={busy} onClick={() => { const o = asking; setAsking(null); void start(o) }}>Run</button>
            <button className="btn small quiet runno" onClick={() => setAsking(null)}>Cancel</button>
          </div>
        </div>
      )}
    </span>
  )
}
