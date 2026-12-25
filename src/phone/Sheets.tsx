import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ageOf, trouble } from '../../shared/limits'
import { FILES_ONLY, isVideo, nameOf } from '../../shared/pictures'
import type { Access, SubChat } from '../../shared/types'
import { useModal } from '../lib/modal'
import { useNow } from '../lib/now'
import { Loader, Mark, Meter } from '../ui/bits'
import { IconBack, IconCheck, IconChevron, IconClose, IconForward, IconReload } from '../ui/icons'
import { LETTER, rows, type FileChange } from '../views/Changes'
import { MODES } from './Box'
import { Away, standalone, whoAmI } from './link'
import { pc, usePc, wide } from './pc'
import { useShell, type Leaf } from './shell'
import { reason } from './state'
import { Parts } from './Talk'
import { agentOf, clock, many, pieces, when } from './view'

// Everything that lies on top of a screen for a moment: it rises from the foot, has a visible way
// out, keeps the keyboard inside, and gives it back when it goes.

export function Leaves({ leaf, leaving }: { leaf: Leaf; leaving: boolean }) {
  switch (leaf.t) {
    case 'menu': return <More leaving={leaving} />
    case 'limits': return <Limits leaving={leaving} />
    case 'screen': return <Screen leaving={leaving} />
    case 'phone': return <ThisPhone leaving={leaving} />
    case 'home': return <HomeScreen leaving={leaving} />
    case 'new': return <NewRoom leaving={leaving} />
    case 'mode': return <Mode leaving={leaving} />
    case 'queue': return <Queue room={leaf.room} leaving={leaving} />
    case 'changes': return <Changes {...leaf} leaving={leaving} />
    case 'sub': return <Subagent {...leaf} leaving={leaving} />
    case 'picture': return <Viewer {...leaf} leaving={leaving} />
  }
}

// whole: it takes the whole screen, for what is looked at rather than filled in.
function Sheet({ title, leaving, whole = false, foot, children }: { title: string; leaving: boolean; whole?: boolean; foot?: ReactNode; children: ReactNode }) {
  const { hide } = useShell()
  useModal()
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); hide() } }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [hide])
  return createPortal(
    <div className={`scrim${leaving ? ' leaving' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget) hide() }}>
      <div className={`leaf${whole ? ' whole' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><button type="button" className="iconbtn" aria-label="Close" onClick={hide}><IconClose /></button></header>
        <div className="leafbody">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </div>,
    document.body,
  )
}

type Out = { leaving: boolean }

function More({ leaving }: Out) {
  const { show } = useShell()
  const screen = usePc((s) => s.screen)
  const name = usePc((s) => s.phone.name)
  const pcName = usePc((s) => s.pc)
  const go = (t: 'limits' | 'screen' | 'phone', title: string, line: string) => (
    <li><button type="button" className="pick" onClick={() => show({ t })}><span className="grow"><b>{title}</b><small>{line}</small></span><IconChevron /></button></li>
  )
  return (
    <Sheet title={pcName || 'Your PC'} leaving={leaving}>
      <ul className="picks">
        {go('limits', 'Limits', 'What is left of each subscription')}
        {screen && go('screen', 'The PC’s screen', 'What is on it right now')}
        {go('phone', 'This phone', name)}
      </ul>
    </Sheet>
  )
}

// A time that is still to come: the hour today, the day with it this week, the date after that.
const due = (t: number) => (new Date(t).toDateString() === new Date().toDateString() || t - Date.now() >= 6 * 86400e3 ? when(t) : `${when(t)} ${clock(t)}`)

function Limits({ leaving }: Out) {
  const limits = usePc((s) => s.limits)
  const agents = usePc((s) => s.agents)
  const now = Date.now()
  const list = Object.values(limits).filter((l) => l.windows.length || l.error || (l.resets?.left ?? 0) > 0 || (l.bonus && l.bonus.until > now))
  return (
    <Sheet title="Limits" leaving={leaving}>
      {!list.length && <p className="lone">No subscription reports its limits right now.</p>}
      {list.map((l) => {
        const a = agentOf(l.agent, agents)
        const why = trouble(l)
        return (
          <section key={l.agent} className="plan-of">
            <h3><Mark seed={a.mark} size={16} />{a.short}{(l.plan || a.account?.plan) && <small>{l.plan ?? a.account?.plan}</small>}</h3>
            {l.windows.map((w) => {
              const age = ageOf(w, l.at)
              const left = Math.max(0, 1 - w.used)
              const low = age !== 'over' && left < 0.15
              return (
                <div key={w.id} className={`window${low ? ' low' : ''}`}>
                  <span className="grow">{w.label}</span>
                  <b>{age === 'over' ? 'not read yet' : `${Math.round(left * 100)}% left`}</b>
                  <Meter value={age === 'over' ? 0 : left} cells={20} tone={low ? 'warn' : undefined} />
                  <small>{age === 'over' ? 'It has started over since it was read.' : `${w.resets ? `Starts over ${due(w.resets)}` : ''}${age === 'old' ? `${w.resets ? ', ' : ''}read ${when(w.at ?? l.at)}` : ''}`}</small>
                </div>
              )
            })}
            {why && <p className="why">{why.text}{why.retry ? `, next try ${clock(why.retry)}` : ''}</p>}
            {(l.resets?.left ?? 0) > 0 && <p className="perk">{many(l.resets!.left, 'free reset')}{l.resets!.until ? `, to be used by ${due(l.resets!.until)}` : ''}</p>}
            {l.bonus && l.bonus.until > now && <p className="perk">{l.bonus.times}× usage until {due(l.bonus.until)}</p>}
          </section>
        )
      })}
    </Sheet>
  )
}

function Screen({ leaving }: Out) {
  const [shot, setShot] = useState<{ url: string; at: number } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [close, setClose] = useState(false)
  const last = useRef('')
  const look = () => {
    setBusy(true)
    pc.screen().then((s) => {
      if (last.current) URL.revokeObjectURL(last.current)
      last.current = s.url
      setShot(s)
      setError('')
    }, (e) => setError(e instanceof Away ? 'Not connected to your PC.' : reason(e))).finally(() => setBusy(false))
  }
  useEffect(() => { look(); return () => { if (last.current) URL.revokeObjectURL(last.current) } }, [])
  return (
    <Sheet title="The PC’s screen" leaving={leaving} whole
      foot={<><span className="grow">{shot ? `As it was at ${new Date(shot.at).toLocaleTimeString('en-GB')}` : ''}</span><button type="button" className="btn quiet" disabled={busy} onClick={look}><IconReload />Refresh</button></>}>
      {error && <p className="lone bad">{error}</p>}
      {!error && (
        <button type="button" className={`pcscreen${close ? ' close' : ''}`} aria-label={close ? 'Show the whole screen' : 'Show it in full size'} aria-busy={busy} onClick={() => setClose(!close)}>
          {shot ? <img src={shot.url} alt="Your PC’s screen" draggable={false} /> : <Loader size={14} />}
        </button>
      )}
    </Sheet>
  )
}

function ThisPhone({ leaving }: Out) {
  const phone = usePc((s) => s.phone)
  const name = usePc((s) => s.pc)
  const version = usePc((s) => s.version)
  const { show } = useShell()
  const [text, setText] = useState(phone.name)
  const [sure, setSure] = useState(false)
  const [error, setError] = useState('')
  const fail = (e: unknown) => setError(e instanceof Away ? 'Not connected to your PC, so nothing was changed.' : reason(e))
  const changed = text.trim() && text.trim() !== phone.name
  return (
    <Sheet title="This phone" leaving={leaving}>
      <form className="named" onSubmit={(e) => { e.preventDefault(); if (changed) pc.rename(text).then(() => setError(''), fail) }}>
        <label htmlFor="phone-name">The name your PC shows for it</label>
        <div className="row"><input id="phone-name" value={text} maxLength={40} enterKeyHint="done" autoComplete="off" onChange={(e) => setText(e.target.value)} /><button type="submit" className="btn quiet" disabled={!changed}>Save</button></div>
      </form>
      {error && <p className="why bad" role="alert">{error}</p>}
      <ul className="picks">
        <li><button type="button" className="pick" onClick={() => show({ t: 'home' })}><span className="grow"><b>Put on your home screen</b><small>Open Wolfpack like an app</small></span><IconChevron /></button></li>
        <li>
          {sure ? (
            <div className="pick asking">
              <span className="grow"><b>Forget this phone?</b><small>It will need a new code from your PC to come back.</small></span>
              <div className="row"><button type="button" className="btn danger" onClick={() => pc.leave().catch(fail)}>Forget</button><button type="button" className="btn quiet" onClick={() => setSure(false)}>Keep</button></div>
            </div>
          ) : <button type="button" className="pick" onClick={() => setSure(true)}><span className="grow"><b>Forget this phone</b><small>Takes it off your PC’s list</small></span></button>}
        </li>
      </ul>
      <p className="about">Wolfpack {version} on {name}</p>
    </Sheet>
  )
}

// An app on the home screen of an iPhone starts with a store of its own, so it is not let in yet.
// While this sheet is open the address holds a code for it, never this phone's key: good once,
// for a few minutes, and only after a yes on the PC.
function HomeScreen({ leaving }: Out) {
  const { kind } = whoAmI(navigator.userAgent, navigator.maxTouchPoints)
  const apple = /iPhone|iPad/.test(kind), android = /Android/.test(kind)
  const there = standalone()
  const [trouble, setTrouble] = useState('')
  useEffect(() => {
    if (!apple || there) return
    let over = false
    const lay = () => pc.code().then((code) => { if (!over) { history.replaceState(history.state, '', code); setTrouble('') } }, (e) => { if (!over) setTrouble(e instanceof Away ? 'Not connected to your PC. The app needs it to be let in.' : reason(e)) })
    void lay()
    const again = setInterval(lay, 4 * 60e3)
    return () => { over = true; clearInterval(again); history.replaceState(history.state, '', location.pathname + location.search) }
  }, [])
  return (
    <Sheet title="Put on your home screen" leaving={leaving}>
      {there ? <p className="lone">This is Wolfpack from your home screen already.</p> : (
        <>
          {(apple || !android) && <ol className="how">{!android && !apple && <li className="for">On an iPhone or iPad, in Safari</li>}<li>Tap the Share button.</li><li>Choose “Add to Home Screen”.</li><li>Open Wolfpack from there.</li></ol>}
          {(android || !apple) && <ol className="how">{!android && !apple && <li className="for">On Android, in Chrome</li>}<li>Open the browser’s menu.</li><li>Choose “Add to Home screen”.</li></ol>}
          {apple && <p className="about">Keep this sheet open until you have opened it there. Your PC then asks once whether to let it in.</p>}
          {trouble && <p className="why bad" role="alert">{trouble}</p>}
        </>
      )}
    </Sheet>
  )
}

function Mode({ leaving }: Out) {
  const mode = usePc((s) => s.mode)
  const access = usePc((s) => s.access)
  const { hide } = useShell()
  const most = MODES.findLast((m) => access.includes(m.id))
  return (
    <Sheet title="Mode" leaving={leaving}>
      <div className="picks" role="radiogroup" aria-label="Mode">
        {MODES.map((m) => {
          const may = access.includes(m.id)
          return (
            <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className="pick" disabled={!may} onClick={() => { pc.setMode(m.id); hide() }}>
              <span className="grow"><b>{m.name}</b><small>{m.line}</small></span>{mode === m.id && <IconCheck />}
            </button>
          )
        })}
      </div>
      {most && most.id !== 'workspace' && <p className="about">Your PC lets a phone go up to {most.name}. That is set there, in Settings, Phone.</p>}
    </Sheet>
  )
}

function Queue({ room, leaving }: Out & { room: string }) {
  const queued = usePc((s) => s.held[room]?.live.queued)
  const busy = usePc((s) => { const l = s.held[room]?.live; return !!l && (l.turns.length > 0 || l.runs.length > 0 || !!l.hunt) })
  const { hide } = useShell()
  const list = queued ?? []
  // The last one has gone: there is nothing left to choose.
  useEffect(() => { if (queued && !queued.length && !leaving) hide() }, [queued?.length])
  return (
    <Sheet title="Queued" leaving={leaving}>
      <p className="about">These go one after the other once the work is done, each in the mode it was sent in.</p>
      <ol className="queue">
        {list.map((q) => {
          const words = q.files?.length && q.text === FILES_ONLY ? '' : q.text.trim()
          return (
            <li key={q.id}>
              <p>{words || many(q.files!.length, 'file')}{words && q.files?.length ? <small> with {many(q.files.length, 'file')}</small> : null}</p>
              <div className="row">
                <button type="button" className="btn quiet" onClick={() => { pc.sendNow(room, q.id); hide() }}>{busy ? 'Stop and send now' : 'Send now'}</button>
                <button type="button" className="btn quiet" onClick={() => { pc.takeBack(room, q.id); hide() }}>Take back</button>
                <button type="button" className="textbtn" onClick={() => pc.unqueue(room, q.id)}>Remove</button>
              </div>
            </li>
          )
        })}
      </ol>
    </Sheet>
  )
}

const NEW = 'new'

function NewRoom({ leaving }: Out) {
  const agents = usePc((s) => s.agents)
  const usual = usePc((s) => s.crew)
  const folders = usePc((s) => s.folders)
  const access = usePc((s) => s.access)
  const mode = usePc((s) => s.mode)
  const { enter } = useShell()
  const [text, setText] = useState(() => pc.draft(NEW))
  const [crew, setCrew] = useState(() => usual.filter((id) => agents.some((a) => a.id === id && a.ready && !a.out)))
  const [folder, setFolder] = useState('')
  const [how, setHow] = useState<Access>(mode)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => pc.saveDraft(NEW, text), [text])
  const can = !!text.trim() && crew.length > 0 && !busy
  const start = () => {
    if (!can) return
    setBusy(true)
    pc.create(text, { crew, access: how, ...(folder ? { folder } : {}) }).then((room) => { pc.saveDraft(NEW, ''); setText(''); enter(room) }, (e) => {
      // What was typed stays, with the reason and nothing started.
      setError(e instanceof Away ? 'Not connected to your PC. Nothing was started.' : reason(e))
      setBusy(false)
    })
  }
  const flip = (id: string) => setCrew((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  return (
    <Sheet title="New room" leaving={leaving} foot={<button type="button" className="btn act" disabled={!can} onClick={start}>{busy ? 'Starting' : 'Start'}</button>}>
      <label className="over" htmlFor="new-for">What is it for?</label>
      <textarea id="new-for" autoFocus rows={3} value={text} enterKeyHint="enter" placeholder="Say what you need. The crew takes it from there." onChange={(e) => setText(e.target.value)} />
      {error && <p className="why bad" role="alert">{error}</p>}
      <h3 className="over">Crew</h3>
      <ul className="picks">
        {agents.map((a) => {
          const on = crew.includes(a.id)
          const out = a.out || (!a.ready ? `${a.short} is not ready` : '')
          return (
            <li key={a.id}>
              <button type="button" role="checkbox" aria-checked={on} className="pick" disabled={!!out} onClick={() => flip(a.id)}>
                <Mark seed={a.mark} size={18} />
                <span className="grow"><b>{a.short}</b><small>{out ? out : on && crew[0] === a.id ? 'Leads the room' : a.good}</small></span>
                <i className={`tick${on ? ' on' : ''}`} aria-hidden="true">{on && <IconCheck />}</i>
              </button>
            </li>
          )
        })}
      </ul>
      {!agents.length && <p className="why">No agent is set up on your PC.</p>}
      <h3 className="over">Folder</h3>
      <div className="picks" role="radiogroup" aria-label="Folder">
        {[{ id: '', name: 'A new folder', line: 'Named after what the room is for' }, ...folders.map((f) => ({ id: f.id, name: f.name, line: `Last used ${when(f.used)}` }))].map((f) => (
          <button key={f.id || NEW} type="button" role="radio" aria-checked={folder === f.id} className="pick" onClick={() => setFolder(f.id)}>
            <span className="grow"><b>{f.name}</b><small>{f.line}</small></span>{folder === f.id && <IconCheck />}
          </button>
        ))}
      </div>
      <h3 className="over">Mode</h3>
      <div className="picks" role="radiogroup" aria-label="Mode">
        {MODES.filter((m) => access.includes(m.id)).map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={how === m.id} className="pick" onClick={() => setHow(m.id)}>
            <span className="grow"><b>{m.name}</b><small>{m.line}</small></span>{how === m.id && <IconCheck />}
          </button>
        ))}
      </div>
    </Sheet>
  )
}

// What the crew changed in answer to one message. files: what the agents say they changed, for
// when there is no copy of the folder to compare with.
function Changes({ room, event, files: named, leaving }: Out & { room: string; event: string; files: string[] }) {
  const [files, setFiles] = useState<FileChange[] | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => {
    pc.changes(room, event).then((f) => { const list = (f as FileChange[] | null) ?? []; setFiles(list); if (list.length === 1) setOpen(0) }, (e) => setError(e instanceof Away ? 'Not connected to your PC.' : reason(e)))
  }, [room, event])
  const total = useMemo(() => (files ?? []).reduce((t, f) => ({ add: t.add + f.added, del: t.del + f.removed }), { add: 0, del: 0 }), [files])
  const file = open === null ? undefined : files?.[open]
  const lines = useMemo(() => (file ? rows(file.patch) : []), [file])
  return (
    <Sheet title="Changes" leaving={leaving} whole>
      {!files && !error && <p className="lone" aria-busy="true"><Loader size={14} /></p>}
      {error && <p className="lone bad">{error}</p>}
      {files && !files.length && (
        <div className="lone">
          <p>There is no difference to show. Either the folder is as it was before this message, or no copy of it was kept then.</p>
          {named.length > 0 && <p>The agents say they changed {named.map(nameOf).join(', ')}.</p>}
        </div>
      )}
      {files && files.length > 0 && !file && (
        <>
          <p className="about counts">{many(files.length, 'file')}, <span className="plus">+{total.add}</span> <span className="minus">−{total.del}</span></p>
          <ul className="picks">
            {files.map((f, i) => {
              const slash = f.path.lastIndexOf('/')
              return (
                <li key={f.path}>
                  <button type="button" className="pick" onClick={() => setOpen(i)}>
                    <i className="letter" title={f.status}>{LETTER[f.status]}<span className="sr"> {f.status}</span></i>
                    <span className="grow"><b>{f.path.slice(slash + 1)}</b>{slash > 0 && <small>{f.path.slice(0, slash)}</small>}</span>
                    <span className="counts">{f.binary ? 'binary' : <><span className="plus">+{f.added}</span> <span className="minus">−{f.removed}</span></>}</span>
                    <IconChevron />
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {file && files && (
        <div className="diff">
          {files.length > 1 && <button type="button" className="textbtn" onClick={() => setOpen(null)}><IconBack />All {files.length} files</button>}
          <p className="path">{file.from && <span>{file.from} → </span>}{file.path}<span className="counts"><span className="plus">+{file.added}</span> <span className="minus">−{file.removed}</span></span></p>
          {file.binary ? <p className="about">A file that is not text. Open it on your PC to see the new version.</p>
            : !lines.length ? <p className="about">{file.status === 'renamed' ? 'Renamed without changes.' : 'An empty file.'}</p>
            : (
              <div className="lines" tabIndex={0} role="group" aria-label={`What changed in ${nameOf(file.path)}`}>
                <table>
                  <tbody>
                    {lines.map((l, i) => (l.kind === 'hunk'
                      ? <tr key={i} className="hunk"><td colSpan={3}>{l.text}</td></tr>
                      : <tr key={i} className={l.kind}><td className="n">{l.b ?? l.a ?? ''}</td><td className="sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</td><td className="t">{l.text}</td></tr>))}
                  </tbody>
                </table>
              </div>
            )}
          {file.cut && <p className="about">The rest of this difference is too long to show here.</p>}
        </div>
      )}
    </Sheet>
  )
}

// What one subagent was asked, said and did. It is read from the computer when it opens, and
// follows along while that one works.
function Subagent({ room, id, task, leaving }: Out & { room: string; id: string; task: string }) {
  const live = usePc((s) => s.held[room]?.subs[id])
  const [kept, setKept] = useState<SubChat | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    pc.sub(room, id).then((c) => { if (c) setKept(c); else setError('Nothing was kept of this subagent.') }, (e) => setError(e instanceof Away ? 'Not connected to your PC.' : reason(e)))
  }, [room, id])
  const chat = live ?? kept
  const parts = useMemo(() => (chat ? pieces(chat.text, chat.acts, !!chat.now) : []), [chat])
  const now = useNow(1000, !!chat?.now)
  return (
    <Sheet title="Subagent" leaving={leaving} whole>
      <blockquote className="wanted">{chat?.asks[0]?.text ?? task}</blockquote>
      {!chat && !error && <p className="lone" aria-busy="true"><Loader size={14} /></p>}
      {!chat && error && <p className="lone bad">{error}</p>}
      {chat && (
        <div className="reply">
          {!!chat.cut && <p className="about">{many(chat.cut, 'earlier step')} of it are not kept.</p>}
          <Parts parts={parts} room={room} />
          {chat.now && <p className="nowline"><Loader size={12} /><span className="doing">{chat.now}</span>{chat.nowAt ? <time>{Math.max(0, Math.round((now - chat.nowAt) / 1000))} s</time> : null}</p>}
          {!parts.length && !chat.now && <p className="about">It said and did nothing that was kept.</p>}
        </div>
      )}
    </Sheet>
  )
}

// A picture or a video, large, with the others of its message to step through. A video is
// fetched whole before it plays, since a phone is handed files, not a stream.
function Viewer({ room, path: first, list, leaving }: Out & { room: string; path: string; list: string[] }) {
  const all = list.includes(first) ? list : [first]
  const [at, setAt] = useState(all.indexOf(first))
  const path = all[at]
  const video = isVideo(path)
  const [got, setGot] = useState<{ for: string; url: string } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let on = true
    setError('')
    pc.picture(room, path, video ? undefined : wide(2560)).then((p) => { if (on) setGot({ for: path, url: p.url }) }, (e) => { if (on) setError(e instanceof Away ? 'Not connected to your PC.' : reason(e)) })
    return () => { on = false }
  }, [room, path, video])
  const here = got?.for === path ? got.url : ''
  const step = (by: number) => setAt((i) => (i + by + all.length) % all.length)
  return (
    <Sheet title={nameOf(path)} leaving={leaving} whole
      foot={all.length > 1 ? <><button type="button" className="iconbtn" aria-label="The one before" onClick={() => step(-1)}><IconBack /></button><span className="grow count">{at + 1} of {all.length}</span><button type="button" className="iconbtn" aria-label="The next one" onClick={() => step(1)}><IconForward /></button></> : undefined}>
      <div className="viewer" aria-busy={!here && !error}>
        {error ? <p className="lone bad">{error}</p>
          : !here ? <p className="lone"><Loader size={14} />{video && <span>Fetching the video</span>}</p>
          : video ? <video key={here} src={here} controls playsInline />
          : <img key={here} src={here} alt={nameOf(path)} />}
      </div>
    </Sheet>
  )
}
