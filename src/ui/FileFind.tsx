import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { desk } from '../lib/desk'

// Ctrl+P: a file of the room by a few letters of its name. The ones that were changed lately and the
// ones opened last come first; the main process does the matching (electron/files.ts), because a
// folder can hold a hundred thousand files.

type Found = { path: string; changed?: boolean }

export function FileFinder({ room, shut, open }: { room: string; shut(): void; open(path: string): void }) {
  const [words, setWords] = useState('')
  const [list, setList] = useState<Found[]>([])
  const [at, setAt] = useState(0)
  const [asked, setAsked] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const back = useRef<Element | null>(document.activeElement)
  const ask = useRef(0)
  // Enter pressed while the answer to the last letters is on its way opens the first of that answer, not of the old one.
  const waiting = useRef(false)
  // Whether the list on the screen answers the letters in the field: a ref, since a key can come before a render.
  const fresh = useRef(true)
  useEffect(() => {
    const n = ++ask.current
    desk.call('files:find', room, words, 12).then((r: Found[]) => {
      if (n !== ask.current) return
      setList(r); setAt(0); setAsked(true); fresh.current = true
      if (waiting.current) { waiting.current = false; if (r[0]) open(r[0].path) }
    }, () => { if (n === ask.current) { setAsked(true); fresh.current = true; waiting.current = false } })
  }, [room, words])
  useEffect(() => {
    field.current?.focus()
    return () => { if (back.current instanceof HTMLElement && document.contains(back.current)) back.current.focus() }
  }, [])
  const go = (f?: Found) => { if (f) open(f.path) }
  return createPortal(
    <div className="scrim top" onPointerDown={(e) => { if (e.target === e.currentTarget) shut() }}>
      <div className="finder" role="dialog" aria-modal="true" aria-label="Find a file"
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut() }
          else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(list.length - 1, a + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(0, a - 1)) }
          else if (e.key === 'Enter') { e.preventDefault(); if (!fresh.current) waiting.current = true; else go(list[at]) }
          else if (e.key === 'Tab') e.preventDefault()
        }}>
        <input ref={field} value={words} onChange={(e) => { fresh.current = false; setAsked(false); setWords(e.target.value) }} placeholder="Find a file by its name" aria-label="Find a file by its name" role="combobox" aria-expanded="true" aria-controls="finder-list" aria-activedescendant={list[at] ? `finder-${at}` : undefined} spellCheck={false} autoComplete="off" />
        <ul id="finder-list" role="listbox" aria-label="Files">
          {list.map((f, i) => {
            const name = f.path.slice(f.path.lastIndexOf('/') + 1)
            const dir = f.path.slice(0, f.path.length - name.length)
            return (
              <li key={f.path} id={`finder-${i}`} role="option" aria-selected={i === at} className={i === at ? 'on' : ''} onPointerMove={() => setAt(i)} onClick={() => go(f)} ref={(el) => { if (el && i === at) el.scrollIntoView({ block: 'nearest' }) }}>
                <b>{name}</b><span>{dir}</span>{f.changed && <em>changed</em>}
              </li>
            )
          })}
        </ul>
        {asked && !list.length && <p className="finderno">{words ? 'No file of that name in this folder.' : 'This folder has no files yet.'}</p>}
      </div>
    </div>,
    document.body,
  )
}
