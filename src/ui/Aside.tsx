import { useEffect, useRef, useState } from 'react'
import type { Act, SubChat } from '../../shared/types'
import type { Sub } from '../lib/beside'
import { desk, reason } from '../lib/desk'
import { quoteOf } from '../views/Quote'
import { IconUp } from './icons'

// What /btw asks beside the room: the small chats of questions that are answered apart from it.
// They show in the area of the subagents' chats and work the same way there; this file is what is
// only theirs, the list of them and the line under one with which to ask more or take the answer in.

type Row = Extract<Act, { t: 'agent' }> & { who: string }

export function useAsides(room: string): Sub[] {
  const [list, setList] = useState<Row[]>([])
  useEffect(() => {
    let on = true
    setList([])
    desk.call('aside:list', room).then((l: Row[]) => { if (on && Array.isArray(l)) setList(l) }, () => {})
    const off = desk.on('room:aside', (m: { room: string; list: Row[] }) => { if (m.room === room) setList(m.list) })
    return () => { on = false; off() }
  }, [room])
  return list.map((r) => ({ ...r, turn: 'aside', aside: true as const }))
}

// Under an answer: its words go into the message box as a quote, or the chat goes on with another
// question. Closing the chat ends it; nothing of it was ever in the room.
export function AsideFoot({ room, s, chat }: { room: string; s: Sub; chat?: SubChat | null }) {
  const [more, setMore] = useState('')
  const [oops, setOops] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const running = s.state === 'running'
  // What it said since the last question the person asked it.
  const answer = chat ? chat.text.slice(chat.asks.at(-1)?.mark ?? 0).trim() : ''
  const ask = () => {
    const q = more.trim()
    if (!q || running) return
    desk.call('aside:more', room, s.id, q).then(() => { setMore(''); setOops('') }, (e) => setOops(reason(e)))
  }
  useEffect(() => { if (!running) setOops('') }, [running])
  return (
    <footer className="asidefoot">
      <div className="asideask">
        <textarea ref={input} rows={1} value={more} disabled={running} aria-label="Ask more, beside the room" placeholder={running ? 'Answering…' : 'Ask more, beside the room'}
          onChange={(e) => setMore(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask() } }} />
        <button type="button" className="iconbtn" disabled={running || !more.trim()} onClick={ask} aria-label="Ask" title="Ask (Enter)"><IconUp /></button>
      </div>
      <div className="asidenote">
        <span>{s.state === 'running' ? 'Not part of the room until you add it.' : 'Beside the room: it is not in its history.'}</span>
        <button type="button" disabled={!answer} onClick={() => dispatchEvent(new CustomEvent('lb:quote', { detail: quoteOf('Beside the room', answer) }))}>Add to the room</button>
      </div>
      {oops && <p className="boxoops" role="alert">{oops}</p>}
    </footer>
  )
}
