import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clean } from '../../shared/clean'
import { oneLine, unwrap } from '../../shared/command'
import type { PhoneAgent } from '../../shared/phone'
import { FILES_ONLY, isShown, isVideo, isWhole, nameOf } from '../../shared/pictures'
import { plansBefore, type Step } from '../../shared/plan'
import { didOf, halted, plans, stepOf, type Did } from '../../shared/steps'
import type { Act, LiveTurn } from '../../shared/types'
import { lasted } from '../../shared/worked'
import { useNow } from '../lib/now'
import { Loader, Mark, still } from '../ui/bits'
import { IconBranches, IconCheck, IconChevron, IconClose, IconCode, IconDiff, IconDown, IconEdit, IconFile, IconGlobe, IconImage, IconLibrary, IconList, IconPlay, IconPlus, IconPointer, IconSearch, IconStop, IconTerminal, IconX } from '../ui/icons'
import { onlyPlan, Rich } from '../ui/Rich'
import { pc, usePc, wide } from './pc'
import { useShell } from './shell'
import type { Held } from './state'
import { agentOf, clock, fold, forPhone, many, pieces, since, talk, type Piece, type Row, type Sub } from './view'

// The conversation of a room, newest at the bottom. It keeps to its end while the person is there,
// and offers the way back once they have scrolled up and something new has come.

export function Talk({ held, plan }: { held: Held; plan: Step[] }) {
  const agents = usePc((s) => s.agents)
  const rows = useMemo(() => talk(held.events, held.live, agents), [held.events, held.live, agents])
  const priors = useMemo(() => plansBefore(held.events), [held.events])
  const box = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  const tall = useRef(0)
  const [away, setAway] = useState(false)
  const [asking, setAsking] = useState(false)
  const end = useCallback((smooth = false) => {
    const el = box.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth && !still() ? 'smooth' : 'auto' })
  }, [])

  // It stays at its end when what it shows grows, and when the room gets lower, as over a keyboard.
  useLayoutEffect(() => {
    const el = box.current, col = column.current
    if (!el || !col) return
    end()
    const seen = new ResizeObserver(() => {
      const grew = col.scrollHeight > tall.current + 1
      tall.current = col.scrollHeight
      if (stuck.current) end()
      else if (grew) setAway(true)
    })
    seen.observe(col)
    seen.observe(el)
    return () => seen.disconnect()
  }, [end])

  // A message the person just sent is where they want to be, wherever they had scrolled to.
  const mine = rows.findLast((r) => r.t === 'you')?.key
  const sent = useRef(mine)
  useLayoutEffect(() => {
    if (mine && mine !== sent.current) { stuck.current = true; setAway(false); end() }
    sent.current = mine
  }, [mine, end])

  // Earlier messages go in above what is read, which stays where it is.
  const first = held.events[0]?.id
  const before = useRef<{ first?: string; tall: number }>({ first, tall: 0 })
  useLayoutEffect(() => {
    const el = box.current
    if (el && before.current.first && first !== before.current.first && before.current.tall) {
      el.scrollTop += el.scrollHeight - before.current.tall
      tall.current = column.current?.scrollHeight ?? tall.current
    }
    before.current = { first, tall: 0 }
  }, [first])
  const earlier = async () => {
    before.current = { first, tall: box.current?.scrollHeight ?? 0 }
    setAsking(true)
    try { await pc.earlier(held.id) } catch { pc.say('Not connected to your PC. The earlier messages could not be fetched.', true) } finally { setAsking(false) }
  }

  const scrolled = () => {
    const el = box.current!
    stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    if (stuck.current) setAway(false)
  }
  const working = held.live.turns.length > 0 || held.live.runs.length > 0
  return (
    <div className="talkwrap">
      <div className="transcript" ref={box} onScroll={scrolled} data-pictures tabIndex={0} aria-label="Conversation">
        <div className="column" ref={column}>
          {held.more && held.here === 'yes' && <button type="button" className="earlier" disabled={asking} onClick={earlier}>{asking ? 'Fetching' : 'Earlier messages'}</button>}
          {held.here === 'loading' && !rows.length && <p className="lone" aria-busy="true"><Loader size={14} /></p>}
          {held.here === 'yes' && !rows.length && !working && <p className="lone">Nothing here yet. Say what you need and the crew takes it from there.</p>}
          {rows.map((r) => <Line key={r.key} r={r} room={held.id} agents={agents} plan={plan} prior={(r.t === 'turn' || r.t === 'hands') && r.e ? priors.get(r.e.id) : undefined} doing={held.live.doing} />)}
        </div>
      </div>
      {away && <button type="button" className="newbelow" onClick={() => { stuck.current = true; setAway(false); end(true) }}>New below<IconDown /></button>}
    </div>
  )
}

type Shared = { room: string; agents: PhoneAgent[]; plan: Step[]; prior?: Step[] }

// One row. It is drawn again only when what it shows has changed, not with every word another
// row gets.
const Line = memo(function Line({ r, doing, ...o }: Shared & { r: Row; doing: string }) {
  const name = (id: string) => agentOf(id, o.agents)
  switch (r.t) {
    case 'you': return <Mine e={r.e} {...o} />
    case 'turn': return <Reply r={r} {...o} doing={doing} />
    case 'hands': return <Answer r={r} {...o} />
    case 'image': {
      const by = name(r.e.by)
      return (
        <article className="reply">
          <header className="by"><Mark seed={by.mark} size={16} /><b>{by.short}</b><span>made an image for {name(r.e.for).short}</span><time>{clock(r.e.at)}</time></header>
          <Shots room={o.room} paths={[r.e.path]} alt={r.e.prompt} large />
          <p className="caption">{r.e.prompt}</p>
        </article>
      )
    }
    case 'drawing': {
      const by = name(r.live.who)
      return (
        <article className="reply">
          <header className="by"><Mark seed={by.mark} size={16} /><b>{by.short}</b><span>is drawing an image</span></header>
          {r.live.label && <p className="caption">{r.live.label}</p>}
          <Now t={r.live} />
        </article>
      )
    }
    case 'run': {
      const e = r.e
      return <Ran command={e.command} out={e.out} tail={e.code === null ? e.how || 'not run' : e.code === 0 ? lasted(e.ms) : `exit ${e.code}`} bad={e.code !== 0} />
    }
    case 'asked': {
      const who = r.e.question ? name(r.e.question.who) : undefined
      const missed = r.chose.how === 'stopped' || r.chose.how === 'message'
      return (
        <div className="settled">
          <p>{who ? <><Mark seed={who.mark} size={14} />{who.short} asked</> : 'You were asked'}</p>
          <p className="what">{r.e.text}</p>
          <p className="chose">{!missed && <IconCheck />}<b>{r.chose.label}</b></p>
        </div>
      )
    }
    case 'line': return <div className={`aside${r.tone ? ` ${r.tone}` : ''}`}>{r.rich ? <Rich text={r.text} /> : <p>{r.text}</p>}</div>
  }
}, (a, b) => same(a.r, b.r) && a.plan === b.plan && a.prior === b.prior && a.agents === b.agents && (a.r.t !== 'turn' || !a.r.live || a.doing === b.doing))

// Whether two rows show the same thing. The rows are put together anew with every word an agent
// writes, while the events they are made of stay the very same.
function same(a: Row, b: Row): boolean {
  if (a.t !== b.t || a.key !== b.key) return false
  const x = b as never as Record<string, unknown>
  if (a.t === 'line') return a.text === x.text && a.tone === x.tone
  if (a.t === 'drawing') return a.live === x.live
  if (a.t === 'asked') return a.e === x.e && a.chose === x.chose
  if (a.t === 'hands') return a.e === x.e && a.live === x.live
  if (a.t === 'turn') return a.e === x.e && a.live === x.live && a.grouped === x.grouped && a.changes?.files.join() === (x.changes as typeof a.changes)?.files.join() && JSON.stringify(a.marks) === JSON.stringify(x.marks)
  return a.e === x.e
}

// What the person wrote, and what they sent with it.
function Mine({ e, room }: Shared & { e: Extract<Row, { t: 'you' }>['e'] }) {
  const agents = usePc((s) => s.agents)
  const [open, setOpen] = useState(false)
  const long = e.text.length > 700 || e.text.split('\n').length > 14
  return (
    <div className="mine" data-id={e.id}>
      {(e.from === 'flow' || e.to || e.arena) && <p className="tags">{e.from === 'flow' && <span>from a flow</span>}{e.to && <span>to {e.to.map((w) => agentOf(w, agents).short).join(', ')}</span>}{e.arena && <span>side by side</span>}</p>}
      {!!e.files?.length && <Shots room={room} paths={e.files} />}
      {/* Files sent without a word stand alone; the line agents were given was never typed. */}
      {!(e.files?.length && e.text === FILES_ONLY) && (
        <div className="bubble">
          <div className={long && !open ? 'clamped' : undefined}><Rich text={e.text} /></div>
          {long && <button type="button" className="textbtn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</button>}
        </div>
      )}
    </div>
  )
}

// What an agent wrote, with the pictures it names fetched from the computer.
function Words({ text, room, live, plan, prior }: { text: string; room: string; live?: boolean; plan?: Step[]; prior?: Step[] }) {
  const said = useMemo(() => forPhone(clean(text), room), [text, room])
  return said.trim() ? <Rich text={said} caret={!!live} flowing={false} plan={plan} prior={prior} /> : null
}

const PROOF = { ok: '', open: ' open', failed: ' open failed', running: ' running' }

// A turn in the order it happened: words, the steps between them, and subagents sent off.
// live: its last words are still being written.
export function Parts({ parts, room, live = false, plan, prior }: { parts: Piece[]; room: string; live?: boolean; plan?: Step[]; prior?: Step[] }) {
  return <>{parts.map((p, i) => (p.t === 'text' ? <Words key={i} text={p.text} room={room} live={live && i === parts.length - 1} plan={plan} prior={prior} />
    : p.t === 'acts' ? <Steps key={i} acts={p.acts} room={room} /> : <Subs key={i} subs={p.subs} room={room} />))}</>
}

// One agent's turn, while it runs and after: the same row shows both, so nothing is drawn anew
// when the turn ends.
function Reply({ r, room, agents, plan, prior, doing }: Shared & { r: Extract<Row, { t: 'turn' }>; doing: string }) {
  const { show } = useShell()
  const a = agentOf(r.who, agents)
  const e = r.e, t = r.live
  const parts = useMemo(() => pieces(t ? t.text : e?.text ?? '', t ? t.acts : e?.acts ?? [], !!t), [t, e])
  // A turn that did nothing but plan: one line for it, since the plan itself stands at the top.
  const planned = useMemo(() => {
    if (t || !e || e.error || e.proof?.length || e.acts.some((x) => !(x.t === 'tool' && plans(x.name)))) return 0
    const raw = clean(e.text)
    return !raw.trim() && e.steps?.length ? e.steps.length : onlyPlan(raw, prior, plan)
  }, [t, e, prior, plan])
  const head = !r.grouped && <header className="by"><Mark seed={a.mark} size={16} /><b>{a.short}</b>{e?.arena && <span>side by side</span>}{e && <time>{clock(e.at)}</time>}</header>
  if (planned) return <article className="reply" data-id={e?.id}><header className="by"><Mark seed={a.mark} size={16} /><b>{a.short}</b><span>set a plan of {many(planned, 'step')}</span>{e && <time>{clock(e.at)}</time>}</header></article>
  return (
    <article className={`reply${r.grouped ? ' on' : ''}`} data-id={e?.id}>
      {head}
      <Parts parts={parts} room={room} live={!!t} plan={plan} prior={t ? plan : prior} />
      {t && <Now t={t} idle={doing.startsWith(`${a.short} `) ? doing : ''} />}
      {e?.error && <p className={e.error === 'Stopped' ? 'ended' : 'ended bad'}>{e.error}</p>}
      {r.marks?.map((m) => (
        <p key={m.claim} className={`proof${PROOF[m.state]}`}>{m.state === 'ok' ? <IconCheck /> : m.state === 'running' ? <Loader size={9} /> : m.state === 'failed' && <IconClose />}<b>{m.title}: {m.claim}</b>{m.command && <code>{m.ran ?? oneLine(m.command)}</code>}{m.note && <span>{m.note}</span>}</p>
      ))}
      {r.changes && (
        <button type="button" className="changed" onClick={() => show({ t: 'changes', room, event: r.changes!.event, files: r.changes!.files })}>
          <IconDiff /><span className="grow">{many(r.changes.files.length, 'file')} changed</span><IconChevron />
        </button>
      )}
    </article>
  )
}

// One agent answering another: who answers whom, what was asked, and what came back.
function Answer({ r, room, agents, plan, prior }: Shared & { r: Extract<Row, { t: 'hands' }> }) {
  const e = r.e, t = r.live
  const to = agentOf(t ? t.who : e!.to, agents)
  const from = agentOf(t ? t.from ?? '' : e!.from, agents)
  const text = t ? t.text : e!.answer
  const parts = useMemo(() => pieces(text, t ? t.acts : e!.acts ?? [], !!t), [t, e, text])
  const long = !t && (text.length > 900 || text.split('\n').length > 16)
  const [open, setOpen] = useState(false)
  const cli = e?.via === 'cli'
  return (
    <article className="reply hands" data-id={e?.id}>
      <header className="by"><Mark seed={to.mark} size={16} /><b>{to.short}</b><span>{t ? 'is answering' : cli ? 'was run by' : e?.via === 'tool' ? 'lent a hand to' : 'answered'} {from.short}</span>{e && <time>{clock(e.at)}</time>}</header>
      <blockquote className="wanted">{t ? t.ask : e!.ask}</blockquote>
      <div className={long && !open ? 'clamped' : undefined}>
        <Parts parts={parts} room={room} live={!!t} plan={plan} prior={prior} />
      </div>
      {long && <button type="button" className="textbtn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show the whole answer'}</button>}
      {t && <Now t={t} />}
      {e && !text.trim() && <p className={cli && !e.error ? 'ended' : 'ended bad'}>{e.error ?? (cli ? 'What it printed went somewhere else.' : 'No answer')}</p>}
      {e?.error && !!text.trim() && !cli && <p className="ended bad">Broke off: {e.error}</p>}
    </article>
  )
}

// What an agent does this moment, in one quiet line, with how long the turn has taken.
function Now({ t, idle = '' }: { t: LiveTurn; idle?: string }) {
  const now = useNow(1000)
  const step = t.now ? stepOf(t.now) : null
  return (
    <p className="nowline">
      <Loader size={12} />
      <span className="doing">{step ? <>{step.verb}{step.search?.query ? ' for' : ''}{step.text && <> <code>{step.text}</code></>}</> : idle || 'Thinking'}</span>
      <time>{since(t.started, now)}</time>
    </p>
  )
}

const ICONS: Record<Did['kind'], () => ReactNode> = { read: IconFile, page: IconGlobe, code: IconSearch, run: IconTerminal, change: IconEdit, web: IconGlobe, x: IconX, find: IconSearch, skill: IconLibrary, hand: IconPlus, agent: IconBranches, pc: IconPointer, use: IconCode }

// The pictures a run of steps looked at or made. Only those named by their whole path: the
// computer hands out a step's picture by exactly the path the step gave.
const touched = (acts: Act[]) => [...new Set(acts.flatMap((a) => (a.t === 'tool' ? a.images ?? (a.image ? [a.image] : []) : [])).filter((p) => isWhole(p) && isShown(p)))]

// What an agent did between two stretches of text. One step says what it was; several fold into
// a line that opens.
function Steps({ acts, room }: { acts: Act[]; room: string }) {
  const [open, setOpen] = useState(false)
  const sum = useMemo(() => fold(acts), [acts])
  const pics = useMemo(() => touched(acts), [acts])
  return (
    <div className="steps">
      {acts.length === 1 ? <One act={acts[0]} /> : (
        <>
          <button type="button" className="stepline sum" aria-expanded={open} onClick={() => setOpen(!open)}>
            <IconList /><span className="verb">{sum.words}</span>{sum.failed > 0 && <small className="bad">{sum.failed} failed</small>}<IconChevron />
          </button>
          {open && <div className="steplist">{acts.map((a, i) => <One key={i} act={a} />)}</div>}
        </>
      )}
      {pics.length > 0 && <Shots room={room} paths={pics} />}
    </div>
  )
}

// One step in one line. A command opens to all of it and to the end of what it printed.
function One({ act }: { act: Act }) {
  const d = didOf(act)
  const Icon = ICONS[d.kind]
  if (act.t === 'cmd') return <Ran command={act.command} out={act.out} tail={d.tail} bad={d.bad} />
  return <p className="stepline"><Icon /><span className="verb">{d.verb}</span>{d.text && <code>{d.text}</code>}{d.tail && <small className={d.bad ? 'bad' : undefined}>{d.tail}</small>}</p>
}

function Ran({ command, out, tail, bad }: { command: string; out?: string; tail?: string; bad?: boolean }) {
  const [open, setOpen] = useState(false)
  const line = useMemo(() => oneLine(command, 120), [command])
  return (
    <>
      <button type="button" className="stepline" aria-expanded={open} onClick={() => setOpen(!open)}>
        <IconTerminal /><span className="verb">Ran</span><code>{line}</code>{tail && <small className={bad ? 'bad' : undefined}>{tail}</small>}<IconChevron />
      </button>
      {open && (
        <div className="ran">
          <pre tabIndex={0} aria-label="The whole command">{unwrap(command).trim()}</pre>
          {out?.trim() ? <pre className="out" tabIndex={0} aria-label="The end of what it printed">{out.trim()}</pre> : <p>It printed nothing.</p>}
        </div>
      )}
    </>
  )
}

// Subagents an agent sent off, one row each. A row opens what that one was asked, said and did.
function Subs({ subs, room }: { subs: Sub[]; room: string }) {
  const { show } = useShell()
  const now = useNow(1000, subs.some((s) => s.state === 'running'))
  return (
    <div className="subs">
      {subs.map((s) => {
        const is = halted(s) ? 'halted' : s.state
        const step = s.state === 'running' && s.last ? stepOf(s.last) : null
        return (
          <button key={s.id} type="button" className={`subrow ${is}`} onClick={() => show({ t: 'sub', room, id: s.id, task: s.task })}>
            <span className="substate">{is === 'running' ? <Loader size={12} /> : is === 'failed' ? <IconClose /> : is === 'halted' ? <IconStop /> : <IconCheck />}</span>
            <span className="grow">
              <b>{s.task}</b>
              <small>{is === 'running' ? (step ? `${step.verb}${step.text ? ` ${step.text}` : ''}` : s.tools ? 'Thinking' : 'Starting') : is === 'failed' ? s.note || 'Failed' : is === 'halted' ? 'Stopped' : 'Done'}, {lasted(s.ms ?? now - s.started)}</small>
            </span>
            <IconChevron />
          </button>
        )
      })}
    </div>
  )
}

// Pictures and videos as the computer hands them out, each fetched when its place comes near.
// large: one picture given the width of the conversation.
export function Shots({ room, paths, alt, large = false }: { room: string; paths: string[]; alt?: string; large?: boolean }) {
  const shown = paths.filter(isShown)
  const rest = paths.filter((p) => !isShown(p))
  return (
    <>
      {shown.length > 0 && <div className={`shots${large || shown.length === 1 ? ' one' : ''}`}>{shown.map((p) => <Shot key={p} room={room} path={p} list={shown} alt={alt} large={large || shown.length === 1} />)}</div>}
      {rest.length > 0 && <p className="docs">{rest.map((p) => <span key={p}><IconFile />{nameOf(p)}</span>)}</p>}
    </>
  )
}

function Shot({ room, path, list, alt, large }: { room: string; path: string; list: string[]; alt?: string; large: boolean }) {
  const { show } = useShell()
  const spot = useRef<HTMLButtonElement>(null)
  const [got, setGot] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  const name = nameOf(path)
  const video = isVideo(path)
  useEffect(() => {
    // A video is fetched when it is played, not to be looked at from outside.
    if (video || !spot.current) return
    let on = true
    const near = new IntersectionObserver((seen) => {
      if (!seen.some((s) => s.isIntersecting)) return
      near.disconnect()
      pc.picture(room, path, wide(large ? 1280 : 480)).then((p) => { if (on) setGot(p.url) }, (e) => { if (on) setWhy(e instanceof Error ? e.message : 'It cannot be shown here.') })
    }, { rootMargin: '600px 0px' })
    near.observe(spot.current)
    return () => { on = false; near.disconnect() }
  }, [room, path, video, large])
  if (why) return <span className="shot gone" title={why}><IconImage /><b>{name}</b><small>{why}</small></span>
  return (
    <button ref={spot} type="button" className={`shot${got ? ' here' : ''}${video ? ' video' : ''}`} aria-label={`Open ${alt || name}`} onClick={() => show({ t: 'picture', room, path, list })}>
      {video ? <><IconPlay /><b>{name}</b></> : got ? <img src={got} alt={alt || name} draggable={false} /> : <i aria-hidden="true" />}
    </button>
  )
}
