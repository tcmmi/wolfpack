import { point, pointedLine, useSelection } from '../lib/canvas'
import { IconClose } from './icons'

// What is selected on the canvas, above the message box until the next message has taken it along.
// The chip says where, and the person takes it back with its cross.
export function CanvasChip({ room }: { room: string }) {
  const { at, used } = useSelection(room)
  if (!at || used) return null
  const name = at.remark ? `Comment on ${at.title}` : at.el ? `${at.tag ?? 'Element'}${at.text ? ` "${at.text}"` : ''}` : at.title
  return (
    <ul className="notechips" aria-label="What the next message points at on the canvas">
      <li className="notechip" title={pointedLine(at)}>
        <span className="notego"><b>This one</b><span>{name}</span></span>
        <button type="button" className="notex" onClick={() => point(room, null)} aria-label="Stop pointing at it" title="Stop pointing at it"><IconClose /></button>
      </li>
    </ul>
  )
}
