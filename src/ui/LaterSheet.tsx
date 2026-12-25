import { useEffect, useRef, useState } from 'react'
import { chances, fromField, toField, whenText } from '../../shared/later'
import type { RoomSummary } from '../../shared/types'
import { desk, useApp } from '../lib/desk'
import { useModal } from '../lib/modal'
import type { Tell } from '../lib/toast'
import { days } from '../lib/controls'
import { Picker, TimeField } from './Picker'

// "Later" in a room's menu opens this by event, so the two menus need no sheet of their own.
export const askLater = (room: string) => dispatchEvent(new CustomEvent('lb:later', { detail: { room } }))

export function LaterSheet({ say }: { say: Tell }) {
  const [room, setRoom] = useState<string | null>(null)
  useEffect(() => {
    const open = (e: Event) => setRoom((e as CustomEvent<{ room: string }>).detail.room)
    addEventListener('lb:later', open)
    return () => removeEventListener('lb:later', open)
  }, [])
  const found = useApp(s => s.rooms.find(r => r.id === room))
  return room && found ? <Sheet room={found} close={() => setRoom(null)} say={say} /> : null
}

function Sheet({ room, close, say }: { room: RoomSummary; close: () => void; say: Tell }) {
  const now = new Date()
  const first = useRef<HTMLButtonElement>(null)
  const [picking, setPicking] = useState(false)
  const [value, setValue] = useState(() => toField(chances(now)[0].at))
  const at = fromField(value)
  const set = (when: number | null) => {
    void desk.call('room:later', room.id, when)
    if (when) say(`Back in your rooms ${whenText(when, new Date())}, or when an agent asks something`)
    else say('Back in your rooms')
    close()
  }
  useModal()
  useEffect(() => { first.current?.focus() }, [])
  return (
    <div className="scrim center" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className="sheetcard latersheet" role="dialog" aria-modal aria-label={`Put off ${room.name}`}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }}>
        <h2>Later</h2>
        <p className="faint">{room.name} leaves the list until then, or until an agent asks something in it.</p>
        <div className="laterlist">
          {chances(now).map((c, i) => (
            <button key={c.id} ref={i === 0 ? first : undefined} className="item" onClick={() => set(c.at)}>
              <span className="grow"><b>{c.label}</b></span>{c.id !== 'tomorrow' && <small>{c.id === 'hour' ? whenText(c.at, now) : new Date(c.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric' })}</small>}
            </button>
          ))}
          {!picking && <button className="item" onClick={() => setPicking(true)}><span className="grow"><b>Pick a time</b></span></button>}
        </div>
        {picking && (
          <div className="laterpick">
            <span>Back in your rooms</span>
            <Picker label="Day" autoFocus value={value.slice(0, 10)} choices={days(now, 60)} onChange={d => setValue(d + value.slice(10))} />
            <span>at</span>
            <TimeField label="Time" value={value.slice(11)} onChange={t => setValue(value.slice(0, 11) + t)} />
            <button className="btn" disabled={at === null || at <= Date.now()} onClick={() => at && set(at)}>Put off</button>
          </div>
        )}
        {room.later && room.later > Date.now() && <button className="btn quiet" onClick={() => set(null)}>Bring back now</button>}
      </div>
    </div>
  )
}
