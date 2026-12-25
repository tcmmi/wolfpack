import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { between } from '../../shared/files'
import { place } from '../../shared/steps'
import { agentOf, desk, mod } from '../lib/desk'
import { useFiles, type Doc } from '../lib/filedocs'
import { registerKind, type Ctx, type Kind } from '../lib/kinds'
import { keep, saved } from '../lib/preferences'
import { Rich } from './Rich'
import { FileFinder } from './FileFind'
import { openFile, type Open } from './FileLink'
import { addNote, useNotes } from '../lib/notes'
import { commentKey } from './Notes'
import { FileView, WRAPS, type Pick } from './FileView'
import { IconChevron, IconClose, IconFile, IconFolder } from './icons'

// The room's files beside the chat: a thin tree that folds away, a tab for each file that is open, and
// the file's text. Reading comes first and is all there is until "Edit" is pressed.

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
const bytes = (n: number) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`)
const clean = (e: string) => e.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

type Entry = { name: string; dir: boolean; size?: number }

// ---- The tree ----

function Tree({ room, open, fold, shown, changed, pick }: { room: string; open: Set<string>; fold(dir: string, on: boolean): void; shown: string | null; changed: Set<string>; pick(path: string): void }) {
  const [lists, setLists] = useState<Record<string, Entry[] | string>>({})
  const want = [...open].sort().join('\n')
  const load = useCallback(async (dir: string) => {
    const r = (await desk.call('files:tree', room, dir).catch((e: Error) => ({ error: clean(String(e.message)) }))) as Entry[] | { error: string }
    setLists((l) => {
      const next = Array.isArray(r) ? r : r.error
      return JSON.stringify(l[dir]) === JSON.stringify(next) ? l : { ...l, [dir]: next }
    })
  }, [room])
  // What is open is read, and read again while the tile is there, so a file an agent made shows.
  useEffect(() => {
    const all = () => { for (const d of want.split('\n')) load(d) }
    all()
    const t = setInterval(all, 3000)
    return () => clearInterval(t)
  }, [want, load])
  const rows: { dir: string; e: Entry; path: string; depth: number }[] = []
  const walk = (dir: string, depth: number) => {
    const l = lists[dir]
    if (!Array.isArray(l)) return
    for (const e of l) {
      const path = dir ? `${dir}/${e.name}` : e.name
      rows.push({ dir, e, path, depth })
      if (e.dir && open.has(path)) walk(path, depth + 1)
    }
  }
  walk('', 0)
  // A folder with changed files in it shows it too, closed.
  const hot = useMemo(() => { const s = new Set<string>(); for (const p of changed) { let d = dirOf(p); while (d) { s.add(d); d = dirOf(d) } } return s }, [changed])
  const root = lists['']
  const move = (el: HTMLElement, by: number) => {
    const all = [...el.closest('.ftree')!.querySelectorAll<HTMLElement>('.trow')]
    all[Math.max(0, Math.min(all.length - 1, all.indexOf(el) + by))]?.focus()
  }
  return (
    <nav className="ftree" aria-label="Folders and files" role="tree">
      {typeof root === 'string' && <p className="fnote">{root}</p>}
      {Array.isArray(root) && !root.length && <p className="fnote">This folder is empty.</p>}
      {rows.map(({ e, path, depth }) => {
        const on = e.dir && open.has(path)
        return (
          <button key={path} type="button" role="treeitem" aria-expanded={e.dir ? on : undefined} aria-selected={shown === path} className={`trow${shown === path ? ' on' : ''}`} style={{ paddingLeft: 12 + depth * 12 }} title={path}
            onClick={() => (e.dir ? fold(path, !on) : pick(path))}
            onKeyDown={(k) => {
              if (k.key === 'ArrowDown') { k.preventDefault(); move(k.currentTarget, 1) }
              else if (k.key === 'ArrowUp') { k.preventDefault(); move(k.currentTarget, -1) }
              else if (k.key === 'ArrowRight' && e.dir && !on) { k.preventDefault(); fold(path, true) }
              else if (k.key === 'ArrowLeft' && e.dir && on) { k.preventDefault(); fold(path, false) }
            }}>
            {e.dir ? <i className={`tchev${on ? ' open' : ''}`}><IconChevron /></i> : <i className="tchev" />}
            <span className="tname">{e.name}</span>
            {(e.dir ? hot.has(path) : changed.has(path)) && <em className="tchanged" title="Changed since the last commit"><span className="sr">Changed</span></em>}
          </button>
        )
      })}
    </nav>
  )
}

// ---- The tabs ----

function Tabs({ tabs, docs, active, changed, go, shut }: { tabs: string[]; docs: Map<string, Doc>; active: string | null; changed: Set<string>; go(p: string): void; shut(p: string): void }) {
  const names = tabs.map(nameOf)
  const strip = useRef<HTMLDivElement>(null)
  const key = (e: React.KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1
    if (to < 0 || to >= tabs.length) return
    e.preventDefault()
    go(tabs[to])
    queueMicrotask(() => strip.current?.querySelectorAll<HTMLElement>('.ftabgo')[to]?.focus())
  }
  useLayoutEffect(() => { strip.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [active])
  return (
    <div className="ftabs" role="group" aria-label="Open files" ref={strip}>
      {tabs.map((p, i) => {
        const d = docs.get(p)
        const edited = !!d && d.text !== d.disk
        const label = names.indexOf(names[i]) !== names.lastIndexOf(names[i]) ? `${nameOf(dirOf(p)) || ''}/${names[i]}`.replace(/^\//, '') : names[i]
        return (
          <div key={p} className={`ftab${p === active ? ' on' : ''}`} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); shut(p) } }}>
            <button type="button" className="ftabgo" aria-current={p === active ? 'true' : undefined} title={p} onClick={() => go(p)} onKeyDown={(e) => key(e, i)}>
              <span>{label}</span>
              {(edited || changed.has(p)) && <em className={edited ? 'edited' : 'tchanged'} title={edited ? 'Not saved yet' : 'Changed since the last commit'}><span className="sr">{edited ? 'Not saved yet' : 'Changed'}</span></em>}
            </button>
            <button type="button" className="fx" aria-label={`Close ${names[i]}`} title="Close" onClick={() => shut(p)}><IconClose /></button>
          </div>
        )
      })}
    </div>
  )
}

// ---- A small list of what can be done with a file ----

function More({ room, doc, line, wrap, setWrap, rendered, setRendered, md, long }: { room: string; doc: Doc; line: number; wrap: boolean; setWrap(on: boolean): void; rendered: boolean; setRendered(on: boolean): void; md: boolean; long: boolean }) {
  const [open, setOpen] = useState(false)
  const [editors, setEditors] = useState<{ id: string; name: string }[] | null>(null)
  const [said, say] = useState('')
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    desk.call('files:editors').then((l: { id: string; name: string }[]) => setEditors(l), () => setEditors([]))
    const out = (e: PointerEvent) => { if (!el.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('pointerdown', out, true)
    return () => removeEventListener('pointerdown', out, true)
  }, [open])
  const done = (f: () => unknown) => () => { setOpen(false); Promise.resolve(f()).then((r) => { if (typeof r === 'string' && r) say(clean(r)) }, (e: Error) => say(clean(String(e.message)))) }
  return (
    <div className="fmore" ref={el} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); el.current?.querySelector<HTMLElement>('button')?.focus() } }}>
      <button type="button" className="fbtn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>More</button>
      {open && (
        <div className="fmenu" role="menu" onKeyDown={(e) => {
          const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem],[role=menuitemcheckbox]')]
          const i = items.indexOf(document.activeElement as HTMLElement)
          if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus() }
          else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus() }
        }} ref={(m) => { if (m && !m.contains(document.activeElement)) m.querySelector<HTMLElement>('[role^=menuitem]')?.focus() }}>
          {!long && <button type="button" role="menuitemcheckbox" aria-checked={wrap} onClick={() => { setWrap(!wrap); setOpen(false) }}>Wrap lines<i>{wrap ? 'on' : 'off'}</i></button>}
          {md && <button type="button" role="menuitemcheckbox" aria-checked={rendered} onClick={() => { setRendered(!rendered); setOpen(false) }}>Show it formatted<i>{rendered ? 'on' : 'off'}</i></button>}
          {(editors ?? []).map((x) => (
            <button key={x.id} type="button" role="menuitem" onClick={done(() => desk.call('files:openin', room, doc.path, line, x.id))}>Open in {x.name}{line ? <i>line {line}</i> : null}</button>
          ))}
          <button type="button" role="menuitem" onClick={done(async () => { const a = (await desk.call('files:where', room, doc.path)) as string | { error: string }; if (typeof a !== 'string') return a.error; return (await desk.call('reveal', a)) === 'missing' ? 'That file is gone' : '' })}>Show in folder</button>
          <button type="button" role="menuitem" onClick={done(() => navigator.clipboard.writeText(doc.path))}>Copy path</button>
        </div>
      )}
      {said && <span className="fsaid" role="status">{said}</span>}
    </div>
  )
}

// ---- The tile ----

// What is open stays open when the room is left and come back to; where each is scrolled is kept with the tab.
const FilesTile = memo(function FilesTile({ c, kind }: { c: Ctx; kind: Kind }) {
  const room = c.room
  const [view, store] = useFiles(room)
  const [pick, setPick] = useState<Pick | null>(null)
  const [find, setFind] = useState(false)
  const [wraps, setWraps] = useState<Record<string, boolean>>(() => saved('filewrap', {}))
  const [formatted, setFormatted] = useState<Record<string, boolean>>({})
  const [narrow, setNarrow] = useState(false)
  const root = useRef<HTMLElement>(null)
  const asked = c.tiles.get(kind.id)
  const doc = view.active ? view.docs.get(view.active) : undefined

  // Asked for from outside: a path in the chat, a line in a list of changes.
  useEffect(() => {
    const a = asked?.arg as Open | undefined
    if (a?.path) { store.open(a.path, a.line, a.end); if (narrow) store.tree(false) }
  }, [asked?.n])
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => setNarrow(root.current!.clientWidth < 600))
    ro.observe(root.current!)
    return () => ro.disconnect()
  }, [])
  const tree = view.tree
  // Where narrow, the tree lies over the file and goes when a file is chosen.
  const go = (p: string) => { store.open(p); if (narrow) store.tree(false) }

  const lines = doc?.load === 'text' ? doc.text.split('\n').length : 0
  const long = doc?.load === 'text' ? doc.size > 400000 || (doc.text.length > 200000 && lines > WRAPS) || lines > WRAPS : false
  const wrap = !!doc && !long && (wraps[doc.path] ?? doc.path.endsWith('.md'))
  const md = !!doc && /\.(md|markdown)$/i.test(doc.path)
  const rendered = !!doc && md && !!formatted[doc.path]
  const setWrap = (on: boolean) => { const n = { ...wraps, [doc!.path]: on }; setWraps(n); keep('filewrap', n) }
  const line = pick?.from ?? doc?.at?.from ?? 0
  // An agent of the room that has changed this very file in the turn it is at work on.
  const agent = useMemo(() => {
    if (!doc) return ''
    const w = c.working.find((x) => x.files.some((f) => place(f, c.folder).toLowerCase() === doc.path.toLowerCase()))
    return w ? agentOf(w.who, c.agents).short : ''
  }, [c.working, c.agents, c.folder, doc?.path])

  const changed = view.changed
  const recentChanged = useMemo(() => [...changed].filter((p) => !view.docs.has(p)).slice(0, 8), [changed, view.docs])

  return (
    <section ref={root} className={`filetile${narrow ? ' narrow' : ''}`} aria-label="Files"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f' && doc?.load === 'text' && !rendered) { e.preventDefault(); setFind(true) }
      }}>
      <header className="fhead">
        <button type="button" className={`iconbtn${view.tree ? ' on' : ''}`} aria-pressed={view.tree} aria-label={view.tree ? 'Hide the folders' : 'Show the folders'} title={view.tree ? 'Hide the folders' : 'Show the folders'} onClick={() => store.tree(!view.tree)}><IconFolder /></button>
        {view.tabs.length > 0 ? <Tabs tabs={view.tabs} docs={view.docs} active={view.active} changed={changed} go={(p) => store.activate(p)} shut={(p) => store.close(p)} /> : <span className="ftitle">Files</span>}
        <button type="button" className="iconbtn" aria-label="Close the files" title="Close the files" onClick={() => c.tiles.hide(kind.id)}><IconClose /></button>
      </header>
      <div className="fbody">
        {tree && <Tree room={room} open={view.open} fold={(d, on) => store.fold(d, on)} shown={view.active} changed={changed} pick={go} />}
        <div className="fmain">
          {doc ? <Document key={doc.path} room={room} doc={doc} agent={agent} store={store} pick={pick} setPick={setPick} find={find} setFind={setFind} wrap={wrap} rendered={rendered} long={long} md={md} line={line} setWrap={setWrap} setRendered={(on) => setFormatted((f) => ({ ...f, [doc.path]: on }))} lines={lines} />
            : <Empty changed={recentChanged} open={(p) => store.open(p)} />}
        </div>
      </div>
    </section>
  )
})

function Empty({ changed, open }: { changed: string[]; open(p: string): void }) {
  return (
    <div className="fempty">
      <p>Press <kbd>{mod}P</kbd> to find a file by its name.</p>
      {changed.length > 0 && (
        <>
          <h3>Changed since the last commit</h3>
          <ul>{changed.map((p) => <li key={p}><button type="button" onClick={() => open(p)} title={p}><b>{nameOf(p)}</b><span>{dirOf(p)}</span></button></li>)}</ul>
        </>
      )}
    </div>
  )
}

type Store = ReturnType<typeof useFiles>[1]

function Document({ room, doc, agent, store, pick, setPick, find, setFind, wrap, rendered, long, md, line, setWrap, setRendered, lines }: {
  room: string; doc: Doc; agent: string; store: Store; pick: Pick | null; setPick(p: Pick | null): void; find: boolean; setFind(on: boolean): void; wrap: boolean; rendered: boolean; long: boolean; md: boolean; line: number; setWrap(on: boolean): void; setRendered(on: boolean): void; lines: number
}) {
  const edited = doc.text !== doc.disk
  const [review, setReview] = useState(false)
  const [ask, setAsk] = useState(0)
  // What was selected in this file says nothing about the next one.
  useEffect(() => () => setPick(null), [])
  useEffect(() => { if (!doc.conflict) setReview(false) }, [!doc.conflict])
  const all = useNotes(room)
  const noted = useMemo(() => all.filter((n) => n.path === doc.path), [all, doc.path])
  const status = doc.saveError ? 'Not saved' : agent ? `${agent} is changing this file` : doc.saving ? 'Saving' : edited ? 'Edited' : ''
  const dir = dirOf(doc.path)
  return (
    <>
      <div className="fpath">
        <span className="fp" title={doc.path}>{dir && <i>{dir}/</i>}<b>{nameOf(doc.path)}</b></span>
        {doc.load === 'text' && <span className="fn">{plural(lines, 'line')}{doc.shape.eol === 'crlf' ? ' · CRLF' : doc.shape.eol === 'cr' ? ' · CR' : ''}</span>}
        {status && <span className={`fstate${doc.saveError ? ' bad' : ''}`} role="status">{status}</span>}
        <span className="spacer" />
        {doc.load === 'text' && !rendered && pick && <button type="button" className="fbtn fvcomment" onMouseDown={(e) => e.preventDefault()} onClick={() => setAsk((n) => n + 1)} title={`Comment on the selected lines (${commentKey})`}>Comment</button>}
        {doc.load === 'text' && !doc.conflict && <button type="button" className={`fbtn${doc.edit ? ' on' : ''}`} aria-pressed={doc.edit} onClick={() => store.mode(doc.path, !doc.edit)} title={!doc.edit ? 'Change this file' : edited || doc.saving ? 'Save and go back to reading' : 'Back to reading. Everything is saved.'}>{doc.edit ? 'Done' : 'Edit'}</button>}
        <More room={room} doc={doc} line={line} wrap={wrap} setWrap={setWrap} rendered={rendered} setRendered={setRendered} md={md} long={long} />
      </div>
      {doc.conflict && (
        <div className="fbanner" role="alert">
          <span>This file changed on disk while you were editing.{doc.held ? ' The tab stays open until you choose what to keep.' : ' Nothing was overwritten.'}</span>
          <span className="fbanops"><button type="button" className="btn small" onClick={() => setReview(true)}>Review changes</button></span>
        </div>
      )}
      {doc.gone && (
        <div className="fbanner" role="alert">
          <span>This file is gone from the folder.{edited ? ' What you typed is only here.' : ''}</span>
          {edited && <span className="fbanops">
            <button type="button" className="fbtn" onClick={() => navigator.clipboard.writeText(doc.text).catch(() => {})}>Copy the text</button>
            <button type="button" className="fbtn" onClick={() => store.discard(doc.path)}>Discard my edits</button>
          </span>}
        </div>
      )}
      {doc.saveError && !doc.conflict && !doc.gone && (
        <div className="fbanner bad" role="alert">
          <span>Not saved: {doc.saveError}. What you typed is still here.</span>
          <span className="fbanops">
            <button type="button" className="fbtn" onClick={() => (doc.held ? store.close(doc.path) : store.flush(doc.path))}>Try again</button>
            <button type="button" className="fbtn" onClick={() => store.discard(doc.path)}>Discard my edits</button>
          </span>
        </div>
      )}
      {review && doc.conflict && <Review doc={doc} theirs={doc.conflict.text} back={() => setReview(false)} replace={() => store.keepMine(doc.path)} discard={() => store.discard(doc.path)} />}
      {doc.load === 'loading' && <div className="fnone" aria-busy="true" />}
      {doc.load === 'error' && <div className="fnone"><p>{doc.error}</p></div>}
      {(doc.load === 'binary' || doc.load === 'large' || doc.load === 'media') && <Outside room={room} doc={doc} />}
      {doc.load === 'text' && (rendered
        ? <div className="fformatted"><div className="fdoc"><Rich text={doc.text} /></div></div>
        : <FileView key={doc.path} ask={ask} doc={doc} wrap={wrap} find={find} shut={() => setFind(false)} onType={(t) => store.type(doc.path, t)} onSave={() => store.flush(doc.path)} onPick={setPick} scrolled={(t) => store.scrolled(doc.path, t)} noted={noted} onNote={(p, note) => addNote(room, { path: doc.path, from: p.from, to: p.to, quote: p.text, note })} />)}
    </>
  )
}

// Both copies of a file that two sides changed, line by line, before one of them goes.
function Review({ doc, theirs, back, replace, discard }: { doc: Doc; theirs: string; back(): void; replace(): void; discard(): void }) {
  const box = useRef<HTMLDivElement>(null)
  const rows = useMemo(() => between(theirs, doc.text), [theirs, doc.text])
  useEffect(() => { box.current?.focus() }, [])
  return (
    <div className="freview" ref={box} tabIndex={-1} role="dialog" aria-label={`Review the changes in ${doc.path}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back() } }}>
      <div className="freviewhead">
        <h3>{nameOf(doc.path)}</h3>
        <p><span><b>−</b> only in the copy on disk</span><span><b>+</b> only in yours</span></p>
      </div>
      <div className="freviewbody" tabIndex={0} aria-label="Lines that differ">
        <table className="lines"><tbody>
          {rows.slice(0, 3000).map((l, i) => l.kind === 'gap'
            ? <tr key={i} className="hunk"><td colSpan={3}>{l.text}</td></tr>
            : <tr key={i} className={l.kind}><td className="n">{l.a ?? ''}</td><td className="n">{l.b ?? ''}</td><td className="t"><span className="sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>{l.text}</td></tr>)}
        </tbody></table>
        {rows.length > 3000 && <p className="hint pad">The rest is too long to show here.</p>}
      </div>
      <div className="freviewfoot">
        <button type="button" className="btn small quiet" onClick={back}>Back to the file</button>
        <span className="spacer" />
        <button type="button" className="btn small quiet" onClick={discard} title="Yours goes; the copy on disk is opened">Discard my edits</button>
        <button type="button" className="btn small quiet danger" onClick={replace} title="The copy on disk is overwritten with yours">Replace disk copy</button>
      </div>
    </div>
  )
}

// What cannot be read here, and what can be done with it instead.
function Outside({ room, doc }: { room: string; doc: Doc }) {
  const [editors, setEditors] = useState<{ id: string; name: string }[]>([])
  const [said, say] = useState('')
  useEffect(() => { desk.call('files:editors').then(setEditors, () => {}) }, [])
  const why = doc.load === 'large' ? `This file is ${bytes(doc.size)}, too large to read here.` : doc.load === 'media' ? 'This is a picture, a video or a model.' : `This file is not text (${bytes(doc.size)}).`
  const show = async () => {
    const a = (await desk.call('files:where', room, doc.path)) as string | { error: string }
    say(typeof a === 'string' ? (((await desk.call('reveal', a)) as string) === 'missing' ? 'That file is gone' : '') : a.error)
  }
  return (
    <div className="fnone">
      <p>{why}</p>
      <div className="fops">
        {editors[0] && <button type="button" className="btn small" onClick={() => desk.call('files:openin', room, doc.path, 0, editors[0].id).then((r: string) => say(clean(r)))}>Open in {editors[0].name}</button>}
        <button type="button" className="btn small quiet" onClick={show}>Show in folder</button>
      </div>
      {said && <p className="fsaid" role="status">{said}</p>}
    </div>
  )
}

// ---- Registered, and the key that finds a file from anywhere in the room ----

function Host({ c }: { c: Ctx }) {
  const [finding, setFinding] = useState(false)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p' && !e.defaultPrevented) { e.preventDefault(); setFinding(true) }
    }
    const ask = (e: globalThis.Event) => { if ((e as CustomEvent<{ room: string }>).detail.room === c.room) setFinding(true) }
    addEventListener('keydown', on)
    addEventListener('lb:findfile', ask)
    return () => { removeEventListener('keydown', on); removeEventListener('lb:findfile', ask) }
  }, [c.room])
  return finding ? <FileFinder room={c.room} shut={() => setFinding(false)} open={(p) => { setFinding(false); openFile(c.room, p) }} /> : null
}

registerKind({ id: 'files', title: 'Files', icon: IconFile, order: 0, least: 360, width: 640, key: 'e', view: FilesTile, host: Host })
