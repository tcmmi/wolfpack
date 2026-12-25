import { useEffect, useRef, useState } from 'react'
import type { RoomSummary } from '../../shared/types'
import { order, step } from '../../shared/recent'
import { roomState, stateWords } from '../../shared/roomstate'

// Ctrl+Tab: hold Ctrl, Tab moves down the rooms you used last, letting go opens the one chosen.
// Shift+Tab moves back up, Esc leaves it. It is not a dialog that takes focus: the keys stay with
// the page so that the Ctrl release is seen wherever the person was typing.
export function Switcher({ rooms, recent, current, go }: { rooms: RoomSummary[]; recent: string[]; current?: string; go: (id: string) => void }) {
  const [open, setOpen] = useState<{ ids: string[]; at: number } | null>(null)
  const now = useRef(open)
  now.current = open
  const props = useRef({ rooms, recent, current, go })
  props.current = { rooms, recent, current, go }
  const set = (v: { ids: string[]; at: number } | null) => { now.current = v; setOpen(v) }

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const state = now.current
      if (e.key === 'Escape' && state) { e.preventDefault(); e.stopPropagation(); set(null); return }
      if (e.key !== 'Tab' || !e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
      // Another sheet or the palette owns the keys while it is open.
      if (!state && document.querySelector('.scrim:not(.leaving), [role=menu], .viewer')) return
      e.preventDefault()
      e.stopPropagation()
      const dir = e.shiftKey ? -1 : 1
      if (state) { set({ ...state, at: step(state.at, state.ids.length, dir) }); return }
      const p = props.current
      const live = new Set(p.rooms.filter((r) => !r.archived).map((r) => r.id))
      const ids = order(p.recent, (id) => live.has(id), p.current && live.has(p.current) ? p.current : undefined)
      if (ids.length < 2) return
      // From a page that is no room, the first step goes to the room used last.
      const from = p.current && live.has(p.current) ? 0 : -1
      set({ ids, at: step(from, ids.length, dir) })
    }
    const up = (e: KeyboardEvent) => {
      const state = now.current
      if (e.key !== 'Control' || !state) return
      set(null)
      props.current.go(state.ids[state.at])
    }
    const leave = () => { if (now.current) set(null) }
    addEventListener('keydown', down, true)
    addEventListener('keyup', up, true)
    addEventListener('blur', leave)
    return () => { removeEventListener('keydown', down, true); removeEventListener('keyup', up, true); removeEventListener('blur', leave) }
  }, [])

  if (!open) return null
  const by = new Map(rooms.map((r) => [r.id, r]))
  const chosen = by.get(open.ids[open.at])
  return (
    <div className="switcher" role="dialog" aria-label="Switch room">
      <div className="swlist">
        {open.ids.slice(0, 9).map((id, i) => {
          const r = by.get(id)
          if (!r) return null
          const s = roomState(r)
          return (
            <div key={id} className={`swrow${i === open.at ? ' on' : ''}`} aria-current={i === open.at ? 'true' : undefined}>
              <span className="swname">{r.name}</span>
              {s && <small className={`swstate ${s}`}>{stateWords[s]}</small>}
            </div>
          )
        })}
      </div>
      <p className="swhint">Tab next, Shift+Tab back, Esc cancels</p>
      <span className="sr" aria-live="polite">{chosen ? `${chosen.name}, ${open.at + 1} of ${open.ids.length}` : ''}</span>
    </div>
  )
}
