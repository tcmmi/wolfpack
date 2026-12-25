import { useCallback, useEffect, useRef, useState } from 'react'
import { pasteOf, quoteOutput, runWords } from '../../shared/runs'
import { mod } from '../lib/desk'
import { attach, clearFailure, closeTab, leave, loadRoom, openShell, resize, restart, select, show, startsIn, tall, useTerm, viewOf, type Tab, type View } from '../lib/term'
import { Menu } from './Access'
import { IconClose, IconDown, IconExpand, IconPlus, IconSearch } from './icons'

// The drawer under the message box. Shells live in the main process and keep running when the drawer
// is closed or the room is left; this only draws them. Keys that the app owns (Ctrl+J, F-keys, the
// Ctrl+Shift ones) pass through the terminal; everything else, Ctrl+E and Ctrl+P included, belongs to
// the shell, as in any terminal.

const MIN = 120
const isMac = /Mac/i.test(navigator.platform)

export function TerminalDrawer({ room, say }: { room: string; folder: string; say: (t: string) => void }) {
  const t = useTerm()
  const tabs = t.tabs[room]
  const list = tabs ?? []
  const open = t.open
  const id = t.active[room]
  const tab = list.find((x) => x.id === id) ?? list[0]
  const body = useRef<HTMLDivElement>(null)
  const drawer = useRef<HTMLElement>(null)
  const find = useRef<HTMLInputElement>(null)
  const focusSoon = useRef(false)
  // A shell the person asked for is on its way: the drawer has its full height already.
  const [coming, setComing] = useState(false)
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [missing, setMissing] = useState(false)
  // Asked for one shell, and answered for that one: another tab or room takes the question away.
  const [pasting, setPasting] = useState<{ id: string; text: string; lines: number } | null>(null)
  const [selected, setSelected] = useState(false)

  useEffect(() => { void loadRoom(room) }, [room])
  // A shell the person asked for starts in this room and takes the keys.
  const start = (shell?: string) => {
    focusSoon.current = true
    setComing(true)
    void openShell(room, shell, measure()).finally(() => setComing(false))
  }
  // The drawer opened here, with the button or Ctrl+J, starts a shell once. A room opened while the
  // drawer stays open starts nothing by itself and leaves the keys where they are.
  useEffect(() => { if (startsIn(room, t)) start() }, [t, room])
  useEffect(() => () => leave(room), [room])

  const view = tab ? viewOf(tab.id) : undefined
  const sendSelection = useCallback(() => {
    const v = tab ? viewOf(tab.id) : undefined
    const text = v?.term.getSelection() ?? ''
    if (!v || !text.trim()) { say('Select some output first'); return }
    dispatchEvent(new CustomEvent('lb:quote', { detail: quoteOutput(v.command, text) }))
  }, [tab?.id, say])
  const copy = (v: View) => { const s = v.term.getSelection(); if (s) navigator.clipboard.writeText(s).catch(() => say('Could not copy')) }

  // Puts the active screen in the drawer, fits it, and keeps it fitted as the drawer changes.
  useEffect(() => {
    const el = body.current
    if (!open || !el || !view) return
    el.querySelector('.termhost')?.remove()
    el.prepend(view.host)
    if (!view.opened) { view.term.open(view.host); view.opened = true }
    const fit = () => { if (el.clientWidth > 40 && el.clientHeight > 20) try { view.fit.fit() } catch {} }
    fit()
    attach(view.id)
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    const sel = view.term.onSelectionChange(() => setSelected(view.term.hasSelection()))
    setSelected(view.term.hasSelection())
    view.term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey
      if (e.key === 'F1' || e.key === 'F8') return false
      if (!ctrl) return true
      if (!e.shiftKey && !e.altKey && k === 'j') return false
      if (e.shiftKey && k === 'enter') return false
      // Ctrl+Shift+C comments on lines of a file everywhere in the app; here Ctrl+C with a selection copies.
      if (!e.shiftKey && k === 'c' && view.term.hasSelection() && (isMac ? e.metaKey : e.ctrlKey)) { copy(view); view.term.clearSelection(); return false }
      // The paste event does the rest, so that several lines can be asked about first.
      if (k === 'v') return false
      if (!e.shiftKey && !e.altKey && k === 'f') { e.preventDefault(); e.stopPropagation(); setFinding(true); return false }
      return !e.shiftKey
    })
    const paste = (e: ClipboardEvent) => {
      const p = pasteOf(e.clipboardData?.getData('text') ?? '')
      if (p.lines < 2 && !p.cut) return
      e.preventDefault()
      e.stopPropagation()
      if (p.lines < 2) view.term.paste(p.text)
      else setPasting({ id: view.id, text: p.text, lines: p.lines })
    }
    view.host.addEventListener('paste', paste, true)
    if (focusSoon.current) { focusSoon.current = false; view.term.focus() }
    return () => { ro.disconnect(); sel.dispose(); view.host.removeEventListener('paste', paste, true) }
  }, [open, view?.id, t.height, t.tall])

  // Ctrl+J from the app: open, then go to the shell, then back to the message box.
  useEffect(() => {
    const on = (e: Event) => {
      const what = (e as CustomEvent<{ do: string }>).detail?.do
      if (what === 'new') { start(); return }
      if (what === 'hide') { show(false); return }
      if (!open) { focusSoon.current = true; show(true, room); return }
      if (body.current?.contains(document.activeElement) || drawer.current?.contains(document.activeElement)) document.querySelector<HTMLElement>('.composer textarea')?.focus()
      else if (view) view.term.focus()
      // Open in a room that has no shell yet: asked for one.
      else if (!coming) start()
    }
    const send = (e: KeyboardEvent) => { if (open && (e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'Enter') { e.preventDefault(); sendSelection() } }
    addEventListener('lb:term', on)
    addEventListener('keydown', send)
    return () => { removeEventListener('lb:term', on); removeEventListener('keydown', send) }
  }, [room, open, view, sendSelection, coming])

  useEffect(() => { if (finding) find.current?.focus() }, [finding])
  useEffect(() => setPasting(null), [room, tab?.id])

  // The size a new shell starts with: the drawer's own, or the default of a fresh one.
  function measure() {
    const v = viewOf(tab?.id ?? '')
    return v ? { cols: v.term.cols, rows: v.term.rows } : { cols: 100, rows: Math.max(8, Math.floor((t.height - 80) / 16)) }
  }

  const grip = (e: React.PointerEvent<HTMLDivElement>) => {
    const startY = e.clientY, startH = drawer.current?.offsetHeight ?? t.height
    const room_ = (drawer.current?.parentElement?.clientHeight ?? 600) - 200
    const move = (m: PointerEvent) => resize(Math.max(MIN, Math.min(Math.max(MIN, room_), startH + startY - m.clientY)))
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    e.preventDefault()
  }

  const search = (back: boolean, text = query) => {
    if (!view || !text) { setMissing(false); return }
    const ok = back ? view.search.findPrevious(text) : view.search.findNext(text, { incremental: !back })
    setMissing(!ok)
  }
  const stopFind = () => { setFinding(false); setMissing(false); view?.search.clearDecorations(); view?.term.focus() }

  const answered = (yes: boolean) => {
    const v = pasting && viewOf(pasting.id)
    if (yes && pasting) v?.term.paste(pasting.text)
    setPasting(null)
    v?.term.focus()
  }

  // Not drawn until the room's shells are known, so it does not change its height a moment later.
  if (!open || (!tabs && !t.failed)) return null
  // Open in a room with no shell: one line, and a shell only when the person asks for it.
  if (!list.length && !coming) return (
    <section ref={drawer} className="termdrawer termidle" aria-label="Terminal">
      <div className="termbar">
        <span className={`termsay${t.failed ? ' bad' : ''}`} role="status">{t.failed || 'No shell in this room.'}</span>
        <button className="btn small quiet" onClick={() => start()}>Start a terminal</button>
        <span className="spacer" />
        <button className="iconbtn" aria-label="Hide terminal" title="Hide" onClick={() => show(false)}><IconClose /></button>
      </div>
    </section>
  )
  const note = (x: Tab) => {
    if (x.kind === 'run') { const r = (t.runs[room] ?? []).find((y) => y.id === x.id); return r ? { state: r.state, words: runWords(r.state, r.code) } : null }
    return x.state === 'ended' ? { state: 'ended', words: `ended, code ${x.code ?? '?'}` } : null
  }
  // Two shells of one kind are told apart by their number.
  const named = (x: Tab) => { const same = list.filter((y) => y.label === x.label); return same.length > 1 ? `${x.label} ${same.indexOf(x) + 1}` : x.label }
  return (
    <section ref={drawer} className={`termdrawer${t.tall ? ' tall' : ''}`} aria-label="Terminal" style={t.tall ? undefined : { height: t.height }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && finding) { e.preventDefault(); stopFind() } }}>
      <div className="termgrip" role="separator" aria-orientation="horizontal" aria-label="Resize terminal" aria-valuenow={t.height} aria-valuemin={MIN} tabIndex={0} onPointerDown={grip}
        onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); resize(Math.max(MIN, t.height + (e.key === 'ArrowUp' ? 24 : -24))) } }} />
      <div className="termbar">
        <div className="termtabs" role="group" aria-label="Shells">
          {list.map((x) => {
            const n = note(x)
            return (
              <div key={x.id} className={`termtab${x.id === tab?.id ? ' on' : ''}`}>
                <button className="termname" aria-current={x.id === tab?.id ? 'true' : undefined} onClick={() => { select(room, x.id); focusSoon.current = true }} title={x.command ?? x.shell}>
                  <span className="mono">{named(x)}</span>{n && <span className={`termnote is-${n.state}`}>{n.words}</span>}
                </button>
                {x.state === 'ended' && x.id === tab?.id && <button className="termagain" onClick={() => void restart(x.id)}>{x.kind === 'run' ? 'Run again' : 'Start again'}</button>}
                <button className="termx" aria-label={`Close ${named(x)}`} title="Close" onClick={() => void closeTab(room, x.id)}><IconClose /></button>
              </div>
            )
          })}
        </div>
        <button className="iconbtn" aria-label="New shell" title="New shell" onClick={() => start()}><IconPlus /></button>
        {t.shells.length > 1 && (
          <Menu bare label="Choose a shell" className="right shellmenu" button={<IconDown />}>
            {(close) => <>{t.shells.map((s) => <button key={s.id} className="item" role="menuitem" onClick={() => { close(); start(s.id) }}><span className="grow"><b>{s.name}</b></span></button>)}</>}
          </Menu>
        )}
        <span className="spacer" />
        {selected && <button className="btn small quiet termsend" title={`Put the selected output in the message box (${mod}Shift+Enter)`} onClick={sendSelection}>Send to message</button>}
        <button className={`iconbtn${finding ? ' on' : ''}`} aria-label="Find in output" aria-pressed={finding} title={`Find (${mod}F)`} onClick={() => (finding ? stopFind() : setFinding(true))}><IconSearch /></button>
        <button className={`iconbtn${t.tall ? ' on' : ''}`} aria-label={t.tall ? 'Give the chat its room back' : 'Use the whole height'} aria-pressed={t.tall} title={t.tall ? 'Give the chat its room back' : 'Use the whole height'} onClick={() => tall(!t.tall)}><IconExpand /></button>
        <button className="iconbtn" aria-label="Hide terminal" title={`Hide (${mod}J from the message box)`} onClick={() => show(false)}><IconClose /></button>
      </div>
      {t.failed && <p className="termfail" role="status">{t.failed} <button className="btn small quiet" onClick={clearFailure}>Dismiss</button></p>}
      {tab && t.away[tab.id] && (
        <div className="termaway" role="status">
          <span><b>{named(tab)}</b> is in use in another window. What it prints now shows there.</span>
          <button className="btn small" onClick={() => { attach(tab.id, true); view?.term.focus() }}>Use it here</button>
        </div>
      )}
      {finding && (
        <div className="termfind" role="search">
          <input ref={find} className="mono" aria-label="Find in output" placeholder="Find" value={query} spellCheck={false}
            onChange={(e) => { setQuery(e.target.value); search(false, e.target.value) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(e.shiftKey) } }} />
          <span className="termmiss" role="status">{missing && query ? 'No match' : ''}</span>
          <button className="btn small quiet" onClick={() => search(true)}>Previous</button>
          <button className="btn small quiet" onClick={() => search(false)}>Next</button>
          <button className="iconbtn" aria-label="Close find" onClick={stopFind}><IconClose /></button>
        </div>
      )}
      {pasting && tab && pasting.id === tab.id && (
        <div className="termpaste" role="alertdialog" aria-label="Paste several lines" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); answered(false) } }}>
          <div className="pastehead">
            <span>Paste {pasting.lines} lines into <b>{named(tab)}</b>? Each may run as a command.</span>
            <button className="btn small" onClick={() => answered(true)}>Paste</button>
            <button className="btn small quiet" autoFocus onClick={() => answered(false)}>Cancel</button>
          </div>
          <pre className="mono" tabIndex={0} aria-label="What would be pasted">{pasting.text}</pre>
        </div>
      )}
      <div className="termbody" ref={body}>
      </div>
    </section>
  )
}
