import { useEffect, useState } from 'react'
import { desk, reason } from '../lib/desk'
import { pastedLines, pasteLabel, readPaste } from '../lib/pastes'
import { IconChevron, IconClose, IconFile } from './icons'

// Long pastes waiting in the message box, one chip each. A chip opens to the first lines of the text,
// and the text can be put back into the box, where it is an ordinary message again.
const PEEK = 40

function Peek({ path, back, show }: { path: string; back: () => void; show: () => void }) {
  const [got, setGot] = useState<{ text: string; cut: boolean } | null | undefined>(undefined)
  const [error, setError] = useState('')
  useEffect(() => { readPaste(path).then(setGot, (e) => { setError(reason(e)); setGot(null) }) }, [path])
  if (got === undefined) return <div className="pastepeek" role="status">Reading the text…</div>
  if (!got) return <div className="pastepeek" role="status">{error || 'The file is gone, so the text cannot be shown.'}</div>
  const lines = got.text.split('\n')
  return (
    <div className="pastepeek">
      <pre tabIndex={0} aria-label="The first lines of the pasted text">{lines.slice(0, PEEK).join('\n')}</pre>
      <footer>
        <span>{lines.length > PEEK ? `The first ${PEEK} of ${lines.length.toLocaleString('en-US')} lines.` : 'All of it.'}{got.cut ? ' Longer than Wolfpack reads back, so the end is cut.' : ''}</span>
        <button type="button" onClick={show}>Show file</button>
        <button type="button" onClick={back}>Put back as text</button>
      </footer>
    </div>
  )
}

export function PasteChips({ files, drop, text }: { files: string[]; drop: (path: string) => void; text: (path: string, body: string) => void }) {
  const [open, setOpen] = useState<string | null>(null)
  const [fail, setFail] = useState('')
  if (!files.length) return null
  const back = async (path: string) => {
    try {
      const got = await readPaste(path)
      if (!got) return setFail('The file is gone, so the text cannot be put back.')
      setFail('')
      setOpen(null)
      text(path, got.text)
    } catch (e) { setFail(reason(e)) }
  }
  return (
    <div className="pastes">
      {files.map((f) => (
        <div key={f} className="paste">
          <button type="button" className="pastechip" aria-expanded={open === f} onClick={() => setOpen(open === f ? null : f)} title="Look at the text">
            <IconFile /><span>{pasteLabel(pastedLines(f) ?? 0)}</span><IconChevron />
          </button>
          <button type="button" className="iconbtn" onClick={() => { setOpen(null); drop(f) }} aria-label="Remove the pasted text" title="Remove"><IconClose /></button>
          {open === f && <Peek path={f} back={() => back(f)} show={() => desk.call('file:show', f)} />}
        </div>
      ))}
      {fail && <p className="pastefail" role="alert">{fail}</p>}
    </div>
  )
}
