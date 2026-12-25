import { useEffect, useState } from 'react'
import type { SetAside, Trouble } from '../../shared/types'
import { desk } from '../lib/desk'

const at = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
// The one sign of work about to be lost, so it is drawn here and nowhere else.
const IconAlert = () => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" aria-hidden><path d="M8 2.25 14.25 13.5H1.75z" /><path d="M8 6.5v3.25" /><circle cx="8" cy="11.6" r=".7" fill="currentColor" stroke="none" /></svg>

// What happened to the app's own files: a lasting bar while saving keeps failing, with Retry, and
// a one-time note for each file that was damaged and set aside.
export function aside(a: SetAside) {
  const kept = `Wolfpack kept the damaged file at ${a.moved}`
  return a.restored === 'backup'
    ? `Your ${a.what} could not be read. ${kept} and restored the ${a.what} from the backup of ${at(a.backupAt ?? a.at)}.`
    : a.restored === 'logs'
      ? `Your ${a.what} could not be read. ${kept} and made the list again from the room files. Check each room's name, crew and folder before you go on.`
      : `Your ${a.what} could not be read. ${kept} and started the ${a.what} empty.${a.what === 'room list' ? ' The room files in the data folder are untouched.' : ''}`
}

export function TroubleBar() {
  const [t, setT] = useState<Trouble>({ aside: [] })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    desk.call('trouble').then((v: Trouble) => v && setT(v)).catch(() => {})
    return desk.on('trouble', (v) => setT(v as Trouble))
  }, [])
  const retry = async () => { setBusy(true); try { setT(await desk.call('trouble:retry')) } finally { setBusy(false) } }
  const s = t.saving
  if (!s && !t.aside.length) return null
  return (
    <div className="troublebar" role="alert">
      {s && (
        <div className="trouble lost">
          <IconAlert />
          <span><b>Wolfpack cannot save {s.list && !s.rooms.length ? 'the room list' : s.rooms.length > 1 ? 'these rooms' : s.rooms.length ? 'this room' : 'its files'}</b>: {s.why}. What you do now is held in memory and is lost if Wolfpack closes. Fix that, then press Retry.</span>
          <button className="btn small" disabled={busy} onClick={() => void retry()}>Retry</button>
        </div>
      )}
      {t.aside.map((a) => (
        <div className="trouble damaged" key={a.moved}>
          <span>{aside(a)}</span>
          <button className="btn small quiet" onClick={() => void desk.call('trouble:ack')}>Got it</button>
        </div>
      ))}
    </div>
  )
}
