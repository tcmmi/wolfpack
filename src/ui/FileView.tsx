import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { colourLines, langOf, runs, type Mark } from '../lib/colourlines'
import type { Doc } from '../lib/filedocs'
import { mod } from '../lib/desk'
import { NoteForm } from './Notes'

// One file's text: the whole text in a text area whose own text is clear, and under it the same text
// coloured, only for the lines that are on the screen. The text area does what a text area does
// best (selecting, undo, the keys, scrolling a very long text without a frame lost); the layer only
// has to stand where it stands. Both use the same font, line height, padding and tab width, so
// they cannot drift. The text area is the only place the text is kept while it is typed, and no
// outside change is ever written into it without the file asking (Doc.rev).

export const LH = 20
const PAD = 8
// Lines drawn above and below the screen, so a scroll never shows an edge.
const OVER = 80
// Wrapping needs every line drawn to know where it ends, so only a file that is not long has it.
export const WRAPS = 5000

export type Pick = { from: number; to: number; text: string }

// The offset where each line begins.
function starts(text: string): number[] {
  const out = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) out.push(i + 1)
  return out
}
const lineAt = (at: number[], offset: number) => {
  let lo = 0
  let hi = at.length - 1
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (at[m] <= offset) lo = m; else hi = m - 1 }
  return lo
}

// What a Tab is: a tab where the file uses them, otherwise as many spaces as it indents by.
export function unit(text: string): string {
  let tabs = 0
  let least = 99
  const lines = text.slice(0, 20000).split('\n')
  for (const l of lines) {
    if (l[0] === '\t') tabs++
    else { const m = /^( +)\S/.exec(l); if (m && m[1].length < least) least = m[1].length }
  }
  if (tabs > 0 && tabs >= lines.length / 40) return '\t'
  return ' '.repeat(least === 99 ? 2 : Math.min(8, Math.max(2, least)))
}

// Puts text where the selection is as one step the undo of the text area knows.
function put(ta: HTMLTextAreaElement, text: string, from = ta.selectionStart, to = ta.selectionEnd) {
  ta.focus()
  ta.setSelectionRange(from, to)
  if (!document.execCommand('insertText', false, text)) ta.setRangeText(text, from, to, 'end')
}

// The key presses that make it an editor: Tab, Shift+Tab and a new line that keeps the indent.
function keys(e: KeyboardEvent<HTMLTextAreaElement>, tab: string) {
  const ta = e.currentTarget
  if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault()
    const { selectionStart: a, selectionEnd: b, value } = ta
    const first = value.lastIndexOf('\n', a - 1) + 1
    if (a === b && !e.shiftKey) return put(ta, tab)
    // The lines the selection touches, not counting the one it only reaches the start of.
    const end = b > a && value[b - 1] === '\n' ? b - 1 : b
    const lastEnd = value.indexOf('\n', end)
    const to = lastEnd < 0 ? value.length : lastEnd
    const block = value.slice(first, to).split('\n')
    const next = e.shiftKey
      ? block.map((l) => (l.startsWith('\t') ? l.slice(1) : l.replace(new RegExp(`^ {1,${tab.length}}`), '')))
      : block.map((l) => (l ? tab + l : l))
    const text = next.join('\n')
    if (text === value.slice(first, to)) return
    put(ta, text, first, to)
    ta.setSelectionRange(first, first + text.length)
    return
  }
  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    const { selectionStart: a, value } = ta
    const first = value.lastIndexOf('\n', a - 1) + 1
    const indent = /^[ \t]*/.exec(value.slice(first, a))![0]
    if (!indent) return
    e.preventDefault()
    put(ta, '\n' + indent)
  }
}

export const FileView = memo(function FileView({ doc, wrap, find, shut, onType, onSave, onPick, scrolled, noted, onNote, ask }: {
  doc: Doc
  // Counts the times Comment was pressed in the head of the file.
  ask: number
  // The lines that have a note waiting, and what to do with a new one.
  noted: { from: number; to: number }[]
  onNote(p: Pick, note: string): void
  wrap: boolean
  find: boolean
  shut(): void
  onType(text: string): void
  onSave(): void
  onPick(p: Pick | null): void
  scrolled(top: number): void
}) {
  const ta = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const nums = useRef<HTMLDivElement>(null)
  const text = useRef(doc.text)
  const [version, setVersion] = useState(0)
  const [sel, setSel] = useState<Pick | null>(null)
  const [writing, setWriting] = useState<Pick | null>(null)
  const anchor = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState<[number, number]>([0, 120])
  const [size, setSize] = useState({ w: 0, h: 0 })
  const lang = useMemo(() => langOf(doc.path), [doc.path])
  const lines = useMemo(() => text.current.split('\n'), [version])
  const at = useMemo(() => starts(text.current), [version])
  const tab = useMemo(() => unit(text.current), [doc.path, doc.rev])
  const digits = String(lines.length).length
  const [a, b] = wrap ? [0, lines.length] : [Math.min(range[0], lines.length), Math.min(Math.max(range[1], range[0] + 1), lines.length)]

  // The text goes in once, here, and never as a default value that React would set again at every
  // render: that empties the undo history of the text area.
  useLayoutEffect(() => { ta.current!.value = doc.text }, [])

  // Where the layer stands: where the text area is scrolled, and the lines drawn start at line a.
  const placed = useRef({ a })
  placed.current.a = a
  // The line the note field stands at: the last of the selected ones.
  const anchored = useRef({ to: 1 })
  anchored.current.to = (writing ?? sel)?.to ?? 1
  const rowTop = (line: number) => PAD + (wrap ? (box.current?.children[Math.min(lines.length, line) - 1] as HTMLElement | undefined)?.offsetTop ?? 0 : (line - 1) * LH) - (wrap ? 0 : 0)
  const place = () => {
    const t = ta.current
    if (!t || !box.current) return
    const top = PAD + (wrap ? 0 : placed.current.a * LH) - t.scrollTop
    box.current.style.transform = `translate(${-t.scrollLeft}px,${top}px)`
    if (nums.current) nums.current.style.transform = `translateY(${top}px)`
    if (anchor.current) anchor.current.style.transform = `translateY(${Math.max(4, Math.min(t.clientHeight - 36, rowTop(anchored.current.to) + LH - t.scrollTop))}px)`
  }
  useLayoutEffect(place)

  // Which lines the screen shows now, and a new set of lines to draw once it is near the edge of these.
  const look = () => {
    const t = ta.current
    if (!t || wrap) return
    const first = Math.floor(Math.max(0, t.scrollTop - PAD) / LH)
    const last = first + Math.ceil(t.clientHeight / LH) + 1
    setRange((was) => {
      const n = lines.length
      const slack = OVER / 3
      if ((first >= was[0] + slack || was[0] === 0) && (last <= was[1] - slack || was[1] >= n)) return was
      return [Math.max(0, first - OVER), Math.min(n, last + OVER)]
    })
  }
  const onScroll = () => { place(); look(); scrolled(ta.current!.scrollTop) }
  useEffect(look, [version, wrap, size.h])

  useLayoutEffect(() => {
    const t = ta.current!
    const watch = () => setSize({ w: t.clientWidth, h: t.clientHeight })
    watch()
    const ro = new ResizeObserver(watch)
    ro.observe(t)
    return () => ro.disconnect()
  }, [])

  // The text was replaced from outside (an agent wrote the file, or "Load theirs"): the text area
  // follows, where it was scrolled and the caret where it was.
  const seen = useRef(doc.rev)
  useLayoutEffect(() => {
    if (seen.current === doc.rev) return
    seen.current = doc.rev
    const t = ta.current!
    const [top, left, s, e] = [t.scrollTop, t.scrollLeft, t.selectionStart, t.selectionEnd]
    t.value = doc.text
    text.current = doc.text
    t.setSelectionRange(Math.min(s, doc.text.length), Math.min(e, doc.text.length))
    t.scrollTop = top
    t.scrollLeft = left
    setVersion((v) => v + 1)
  }, [doc.rev])

  // A line asked for: in sight, a little above the middle, and in the light for a moment.
  const [target, setTarget] = useState<{ from: number; to: number } | null>(null)
  const goto = (line: number) => {
    const t = ta.current!
    const row = wrap ? (box.current?.children[Math.min(lines.length, line) - 1] as HTMLElement | undefined)?.offsetTop ?? 0 : (line - 1) * LH
    t.scrollTop = Math.max(0, row - t.clientHeight / 3)
    place()
    look()
  }
  useLayoutEffect(() => {
    if (!doc.at || doc.load !== 'text') return
    const { from, to } = doc.at
    const line = Math.min(lines.length, Math.max(1, from))
    goto(line)
    ta.current!.setSelectionRange(at[line - 1], at[line - 1])
    setTarget({ from: line, to: Math.min(lines.length, Math.max(line, to)) })
    const timer = setTimeout(() => setTarget(null), 1800)
    return () => clearTimeout(timer)
  }, [doc.at?.n])
  // Where it was left when the tab comes back.
  useLayoutEffect(() => { if (!doc.at && doc.scroll) { ta.current!.scrollTop = doc.scroll; place(); look() } }, [])

  // The lines the selection touches, from where the caret is: asked of the document, because a
  // text area is not told by React when it is moved by keys or by a call.
  useEffect(() => {
    const on = () => {
      const t = ta.current
      if (!t || document.activeElement !== t) return
      if (t.selectionStart === t.selectionEnd) { setSel(null); return onPick(null) }
      const lo = lineAt(at, t.selectionStart)
      const hi = lineAt(at, Math.max(t.selectionStart, t.selectionEnd - (t.value[t.selectionEnd - 1] === '\n' ? 1 : 0)))
      const p = { from: lo + 1, to: hi + 1, text: t.value.slice(at[lo], at[hi + 1] === undefined ? t.value.length : at[hi + 1] - 1) }
      setSel((was) => (was && was.from === p.from && was.to === p.to && was.text === p.text ? was : p))
      onPick(p)
    }
    document.addEventListener('selectionchange', on)
    return () => document.removeEventListener('selectionchange', on)
  }, [at, onPick])

  useEffect(() => { if (ask && sel) setWriting(sel) }, [ask])

  // ---- Find ----

  const [query, setQuery] = useState('')
  const [now, setNow] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { if (find) { field.current?.focus(); field.current?.select() } }, [find])
  const hits = useMemo(() => {
    if (!find || !query || query.includes('\n')) return [] as number[]
    const smart = query === query.toLowerCase()
    const hay = smart ? text.current.toLowerCase() : text.current
    const out: number[] = []
    for (let i = hay.indexOf(query); i >= 0 && out.length < 20000; i = hay.indexOf(query, i + query.length)) out.push(i)
    return out
  }, [find, query, version])
  const cur = hits.length ? Math.min(now, hits.length - 1) : -1
  const marksOf = useMemo(() => {
    const m = new Map<number, Mark[]>()
    if (!hits.length) return m
    let lo = 0
    let hi = hits.length
    const from = at[a] ?? 0
    while (lo < hi) { const mid = (lo + hi) >> 1; if (hits[mid] < from) lo = mid + 1; else hi = mid }
    const stop = at[b] ?? Infinity
    for (let i = lo; i < hits.length && hits[i] < stop; i++) {
      const line = lineAt(at, hits[i])
      const list = m.get(line) ?? []
      list.push({ col: hits[i] - at[line], len: query.length, now: i === cur })
      m.set(line, list)
    }
    return m
  }, [hits, cur, a, b, at, query])
  const reveal = (i: number) => {
    if (i < 0) return
    const line = lineAt(at, hits[i])
    const t = ta.current!
    const row = wrap ? (box.current?.children[line] as HTMLElement | undefined)?.offsetTop ?? 0 : line * LH
    if (row < t.scrollTop || row > t.scrollTop + t.clientHeight - 3 * LH) { t.scrollTop = Math.max(0, row - t.clientHeight / 2); place(); look() }
  }
  useEffect(() => reveal(cur), [cur, query])
  const step = (by: number) => { if (hits.length) { const n = (cur + by + hits.length) % hits.length; setNow(n); reveal(n) } }
  const leave = () => {
    const t = ta.current!
    if (cur >= 0) { t.focus(); t.setSelectionRange(hits[cur], hits[cur] + query.length) } else t.focus()
    shut()
  }

  const fresh = useMemo(() => new Set(doc.fresh?.lines), [doc.fresh])
  const rows = useMemo(() => colourLines(lines, lang, a, b), [lines, lang, a, b])

  const style = { '--gw': `${digits + 2}ch`, '--cw': `${size.w}px` } as CSSProperties
  return (
    <div className={`fv${wrap ? ' wrap' : ''}${doc.edit ? ' editing' : ''}`} style={style}>
      {!wrap && <div className="fvnums" aria-hidden="true"><div ref={nums} className="fvn">{Array.from({ length: b - a }, (_, i) => a + i + 1).join('\n')}</div></div>}
      <div className="fvcode">
        <div className="fvlayer" aria-hidden="true">
          <div className="fvlines" ref={box}>
            {rows.map((toks, i) => {
              const n = a + i + 1
              const mark = marksOf.get(n - 1)
              return (
                <div key={n} className={`ln${fresh.has(n) ? ' lnnew' : ''}${target && n >= target.from && n <= target.to ? ' target' : ''}${writing && n >= writing.from && n <= writing.to ? ' noting' : ''}${noted.some((r) => n >= r.from && n <= r.to) ? ' noted' : ''}`} data-n={n}>
                  {runs(toks, mark).map((r, j) => (r.mark || r.role ? <span key={j} className={`${r.role ?? ''}${r.mark ? ` ${r.mark}` : ''}`}>{r.text}</span> : r.text))}
                </div>
              )
            })}
          </div>
        </div>
        <textarea
          ref={ta} className="fvtext" readOnly={!doc.edit} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap={wrap ? 'soft' : 'off'}
          aria-label={`Text of ${doc.path}${doc.edit ? '' : ', read only'}`} aria-multiline="true"
          onScroll={onScroll}
          onInput={(e) => { const v = e.currentTarget.value; text.current = v; onType(v); setVersion((n) => n + 1) }}
          onBlur={onSave}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave(); return }
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') { e.preventDefault(); if (sel) setWriting(sel); return }
            if (doc.edit) keys(e, tab)
          }} />
      </div>
      {writing && (
        <div className="fvanchor" ref={anchor}>
          <NoteForm where={{ ...writing, path: doc.path }} quote={writing.text} drop={() => { setWriting(null); ta.current?.focus() }} keep={(note) => { onNote(writing, note); setWriting(null); setSel(null); const t = ta.current!; t.focus(); t.setSelectionRange(t.selectionEnd, t.selectionEnd) }} />
        </div>
      )}
      {find && (
        <div className="fvfind" role="search" onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); leave() }
          else if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
        }}>
          <input ref={field} value={query} onChange={(e) => { setQuery(e.target.value); setNow(0) }} spellCheck={false} placeholder="Find in this file" aria-label="Find in this file" />
          <span className="fvcount" aria-live="polite">{!query ? '' : hits.length ? `${cur + 1} of ${hits.length}${hits.length >= 20000 ? '+' : ''}` : 'No match'}</span>
          <button type="button" className="fvstep" onClick={() => step(-1)} disabled={!hits.length} aria-label="Previous match" title="Previous (Shift+Enter)">↑</button>
          <button type="button" className="fvstep" onClick={() => step(1)} disabled={!hits.length} aria-label="Next match" title={`Next (Enter)`}>↓</button>
        </div>
      )}
    </div>
  )
})

export const findKey = `${mod}F`
