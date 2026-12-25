import { useEffect, useRef, useState } from 'react'
import { chipName, lines, type Note } from '../../shared/files'
import { mod } from '../lib/desk'
import { takeBack, useNotes } from '../lib/notes'
import { IconClose } from './icons'
import { openFile } from './FileLink'

// The notes on lines of files, above the message box until they are sent with the next message.
// Each is a chip: where it is, and the start of what was written; the file opens from it, and it is
// taken back with its cross.
export function NoteChips({ room }: { room: string }) {
  const notes = useNotes(room)
  if (!notes.length) return null
  return (
    <ul className="notechips" aria-label="Notes that go with your next message">
      {notes.map((n) => (
        <li key={n.id} className="notechip">
          <button type="button" className="notego" onClick={() => openFile(room, n.path, n.from, n.to)} title={`${n.path}, ${lines(n)}\n${n.note}`}>
            <b>{chipName(n)}</b><span>{n.note}</span>
          </button>
          <button type="button" className="notex" onClick={() => takeBack(room, n.id)} aria-label={`Take back the note on ${chipName(n)}`} title="Take it back"><IconClose /></button>
        </li>
      ))}
    </ul>
  )
}

// The field a note is written in, where the lines are. Enter keeps it, Shift+Enter is a new line, Escape drops it.
export function NoteForm({ where, quote, keep, drop }: { where: { from: number; to: number; path: string }; quote: string; keep(note: string): void; drop(): void }) {
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { field.current?.focus() }, [])
  const done = () => { if (text.trim()) keep(text.trim()) }
  return (
    <form className="noteform" aria-label={`Note on ${lines(where)}`} onSubmit={(e) => { e.preventDefault(); done() }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); drop() }
        else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); done() }
      }}>
      <p className="notewhere">{where.path.split('/').pop()}, {lines(where)}</p>
      {quote && <pre className="notequote">{quote.split('\n').slice(0, 3).join('\n')}{quote.split('\n').length > 3 ? '\n…' : ''}</pre>}
      <textarea ref={field} value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="What should the agent know about these lines?" aria-label="Your note" />
      <div className="noteops">
        <span>Goes with your next message</span>
        <button type="button" className="fbtn" onClick={drop}>Cancel</button>
        <button type="submit" className="btn small" disabled={!text.trim()}>Add note</button>
      </div>
    </form>
  )
}

export const commentKey = `${mod}⇧C`
export type { Note }
