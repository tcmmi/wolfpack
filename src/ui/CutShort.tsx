import type { RoomMeta } from '../../shared/types'
import { desk } from '../lib/desk'
import { useShared } from './GitBar'

const SHOWN = 3
const MODES = { plan: 'Plan', ask: 'Ask', workspace: 'Auto', full: 'Full access' }

// After Wolfpack was closed, or the computer stopped, in the middle of a turn: what was cut, what
// waited behind it and who else is in the folder, all before the choice to carry on in the same
// session or to have the waiting messages back in the box.
export function CutShort({ room, meta, who, say }: { room: string; meta: RoomMeta; who: string; say: (t: string) => void }) {
  const { works, own, busy } = useShared(room, meta, say)
  const cut = meta.cut
  if (!cut) return null
  const queue = meta.queue ?? []
  const closed = cut.how === 'crashed' ? 'Wolfpack stopped' : 'Wolfpack closed'
  const messages = `${queue.length === 1 ? 'a message' : `${queue.length} messages`}`
  return (
    <section className="cutshort" aria-label="Cut short">
      <p><b>Cut short.</b> {cut.who ? `${who} was working when ${closed}${queue.length ? `, and ${messages} waited behind it` : ''}. It was running in ${MODES[cut.access]}.` : `${closed} with ${messages} waiting.`}</p>
      {queue.length > 0 && (
        <ol className="cutqueue" aria-label="Waiting messages">
          {queue.slice(0, SHOWN).map((q, i) => (
            <li key={i}><span className="cuttext" title={q.text}>{q.text.trim() || 'Only files'}</span>{!!q.files?.length && <span>{q.files.length} file{q.files.length === 1 ? '' : 's'}</span>}<span>{MODES[q.access ?? cut.access]}</span></li>
          ))}
          {queue.length > SHOWN && <li>and {queue.length - SHOWN} more</li>}
        </ol>
      )}
      {works && (
        <p className="cutfolder"><span>Another room is working in this folder right now. Carrying on here changes the same files.</span>
          <button className="btn small quiet" disabled={busy} onClick={own}>Give this room its own copy</button></p>
      )}
      <div className="cutops">
        <button className="btn small" onClick={() => void desk.call('room:continue', room)}>{!cut.who ? 'Send the queue' : queue.length ? 'Resume and send queue' : 'Resume'}</button>
        <button className="btn small quiet" onClick={() => void desk.call('room:dismisscut', room)}>{queue.length ? 'Return queue to composer' : 'Leave it there'}</button>
      </div>
    </section>
  )
}
