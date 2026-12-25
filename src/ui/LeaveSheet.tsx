import { useEffect, useRef, useState } from 'react'
import { workingTitle } from '../../shared/leaving'
import { desk } from '../lib/desk'
import { useModal } from '../lib/modal'

type Ask = { rooms: { id: string; name: string }[]; carry: boolean; unsaved?: boolean }

// Wolfpack's own question when it is about to close with agents still working. The main process
// asks again every moment until this has drawn, and goes on without an answer if nothing draws.
export function LeaveSheet() {
  const [ask, setAsk] = useState<Ask | null>(null)
  useEffect(() => desk.on('leave:ask', (a: Ask) => setAsk((was) => was ?? a)), [])
  useEffect(() => { if (ask) void desk.call('leave:shown') }, [ask])
  return ask ? <Sheet ask={ask} done={() => setAsk(null)} /> : null
}

function Sheet({ ask, done }: { ask: Ask; done: () => void }) {
  const [carry, setCarry] = useState(ask.carry)
  const keep = useRef<HTMLButtonElement>(null)
  useModal()
  useEffect(() => { keep.current?.focus() }, [])
  const stay = () => { void desk.call('leave:answer', false); done() }
  // The choice is kept only when the window really closes, not by trying the box and staying.
  const stop = async () => {
    done()
    if (carry !== ask.carry) await desk.call('settings:set', { carryOn: carry }).catch(() => {})
    void desk.call('leave:answer', true)
  }
  return (
    <div className="scrim center" onMouseDown={e => { if (e.target === e.currentTarget) stay() }}>
      <div className="sheetcard leavesheet" role="alertdialog" aria-modal aria-labelledby="leavetitle" aria-describedby="leavelist"
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stay() } }}>
        <h2 id="leavetitle">{ask.rooms.length ? workingTitle(ask.rooms.length) : 'Some of your work is not saved'}</h2>
        <ul id="leavelist">
          {ask.rooms.slice(0, 6).map(r => <li key={r.id}>{r.name}</li>)}
          {ask.rooms.length > 6 && <li className="more">and {ask.rooms.length - 6} more</li>}
        </ul>
        <label className="leavecarry">
          <input type="checkbox" checked={carry} onChange={e => setCarry(e.target.checked)} />
          <span>Carry on when I open Wolfpack again</span>
        </label>
        {ask.unsaved && <p className="leavenote" role="alert">Wolfpack cannot write to its data folder right now, so the latest lines of some rooms are held in memory only and are lost if you close. Free space or close what locks the file, then press Retry in the bar at the top.</p>}
        {ask.rooms.length > 0 && <p className="leavenote">If you stop, each one is kept as cut short{carry ? ' and carries on by itself when Wolfpack opens' : ', and you can resume it there'}{ask.unsaved ? ', as far as it could be saved' : ''}.</p>}
        <div className="leavebtns">
          <button className="btn quiet" onClick={() => void stop()}>{ask.rooms.length ? 'Stop and close' : 'Close anyway'}</button>
          <button className="btn" ref={keep} onClick={stay}>Keep Wolfpack open</button>
        </div>
      </div>
    </div>
  )
}
