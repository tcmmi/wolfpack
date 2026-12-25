import type { RoomState } from '../../shared/roomstate'
import { stateWords } from '../../shared/roomstate'
import { Loader } from './bits'
import { IconCheck, IconClose } from './icons'

// One state of a room as the sidebar shows it: a symbol and, while there is room, its word.
export function RoomMark({ state }: { state: Exclude<RoomState, ''> }) {
  return (
    <span className={`rstate r${state}`} aria-hidden="true">
      {state === 'needs' ? <i className="waitdot" /> : state === 'working' ? <Loader size={11} /> : state === 'failed' ? <IconClose /> : <IconCheck />}
      <span className="rword">{stateWords[state]}</span>
    </span>
  )
}
