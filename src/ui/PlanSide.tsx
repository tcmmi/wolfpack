import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { oneLine } from '../../shared/command'
import type { Step } from '../../shared/plan'
import { stepOf } from '../../shared/steps'
import type { AgentInfo, Event, Live, LiveTurn } from '../../shared/types'
import { lasted, spent, turnsOf, withNow, workOf, workOn, type Lane, type Tally, type Work } from '../../shared/worked'
import { agentOf, clock, tokens } from '../lib/desk'
import { useNow } from '../lib/now'
import { Mark, still } from './bits'
import { Bar, handingOver, onHanded, PlanRow } from './Plan'
import { Inline } from './Rich'

// The plan, pinned. A new plan waits for its card to land from the chat, then draws row by row;
// the step being worked on breathes and carries what is happening under it. Resting on a step, by
// pointer or by keyboard, shows what went into it, and a click goes to where it was done.
export function PlanSide({ steps, events, live, agents, crew, late }: { steps: Step[]; events: Event[]; live: Live; agents: AgentInfo[]; crew: AgentInfo[]; late: boolean }) {
  const [opening] = useState(late)
  // Research before the crew starts is no work on any step.
  const turns = live.turns.filter((t) => !t.brief)
  const turn = turns.find((t) => t.who === live.active) ?? turns[turns.length - 1]
  const key = steps.slice(0, 2).map((s) => s.text).join('\n')
  // Opened for a plan being handed over, the panel draws it as it slides in.
  const [shown, setShown] = useState(key)
  const [start, setStart] = useState(() => (handingOver() || (late && turn?.steps) ? performance.now() : 0))
  useEffect(() => {
    if (key === shown) return
    if (!turn) { setShown(key); setStart(0); return }
    const go = () => { setShown(key); setStart(performance.now()) }
    if (handingOver()) { go(); return }
    // The chat draws the plan first and hands it over; a plan that never folds there is drawn anyway.
    const late = setTimeout(go, 9000)
    const off = onHanded(go)
    return () => { clearTimeout(late); off() }
  }, [key, !!turn])
  const done = steps.filter((s) => s.done).length
  const active = turn ? steps.findIndex((s) => !s.done) : -1
  const ready = shown === key
  const drawing = ready && start > 0

  const box = useRef<HTMLElement>(null)
  const card = useId()
  const past = useMemo(() => turnsOf(events), [events])
  const { at, look, leave, stay } = useLooking(box)
  const on = typeof at === 'number' && !steps[at] ? null : at
  // While something runs its numbers grow, so what is open is worked out again every second.
  useNow(1000, on !== null && !!turn)
  const second = Math.floor(Date.now() / 1000)
  const now = useMemo(() => Date.now(), [second, on])
  const tally = useMemo(() => (on === null ? null : workOf(steps, events, turns, now)), [on !== null, steps, events, turn && now])
  const work = useMemo(() => (typeof on === 'number' ? workOn(steps[on], events, turns, now) : null), [on, steps, events, turn && now])
  // Steps closed together share one stretch, and so one part of the bar.
  const share = useMemo(() => tally?.steps.map((s, i) => { const k = s.as ?? i; return tally.steps[k].share / (1 + tally.steps.filter((x) => x.as === k).length) }), [tally])
  // The arrow keys walk the steps as one stop on the way through the panel.
  const [stop, setStop] = useState(-1)
  const tab = steps[stop] ? stop : active >= 0 ? active : Math.max(0, done - 1)
  const latest = useRef(steps)
  latest.current = steps
  const go = useCallback((i: number) => {
    const s = latest.current[i]
    if (!s?.ref && !s?.since) return
    leave(0)
    dispatchEvent(new CustomEvent('lb:jump', { detail: { id: s.ref, at: s.at } }))
  }, [])

  // A plan still being drawn in the chat arrives here when it is handed over.
  if (!ready) return null
  const row = (el: EventTarget | null) => (el as Element | null)?.closest?.('[data-step]')?.getAttribute('data-step')
  const seen = (e: { target: EventTarget }) => { const r = row(e.target); return r == null ? null : r === 'all' ? 'all' as const : Number(r) }
  return (
    <section className={`planside${ready ? '' : ' waiting'}${drawing ? ' arriving' : ''}${opening ? ' opening' : ''}`} key={shown} ref={box}
      onPointerOver={(e: PointerEvent) => { if (e.pointerType === 'touch') return; const r = seen(e); if (r === null) leave(); else look(r) }}
      onPointerLeave={() => leave()}
      onFocus={(e) => { const r = seen(e); if (r !== null && (e.target as Element).matches(':focus-visible')) look(r, 0); if (typeof r === 'number') setStop(r) }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) leave(0) }}
      onKeyDown={(e) => walk(e, box.current)}>
      <div className="plantop" data-step="all">
        {/* The whole plan is a place to look too. A click keeps its card open where there is no pointer to rest on it. */}
        <h2><button type="button" className="planall" aria-describedby={on === 'all' ? card : undefined} onClick={() => look('all', 0)}>Plan<small>{ready ? done : 0} of {steps.length}</small></button></h2>
        <Bar items={ready ? steps : steps.map(() => ({}))} active={ready ? active : -1} share={share} look={on === 'all' ? undefined : on ?? undefined} />
      </div>
      {ready && (
        <ol className={drawing ? 'drawing' : ''}>
          {steps.map((s, i) => (
            <PlanRow key={i} i={i} start={start} done={s.done} on={i === active} live={drawing} text={s.text} render={inlineOf} go={go} can={!!s.ref || !!s.since} tab={i === tab} looked={i === on} card={i === on ? card : undefined}
              after={i === active && turn ? <PlanNow t={turn} s={s} past={past} /> : s.done && s.who !== crew[0]?.id ? <small className="planwho">{agentOf(s.who, agents).short}</small> : undefined} />
          ))}
        </ol>
      )}
      {on !== null && tally && (
        <Card id={card} box={box} at={on} stay={stay} leave={leave}>
          {on === 'all' ? <Whole steps={steps} tally={tally} active={active} agents={agents} /> : <One i={on} steps={steps} tally={tally} work={work} active={on === active} agents={agents} />}
        </Card>
      )}
    </section>
  )
}

const inlineOf = (text: string) => <Inline text={text} />

// What is happening on the step being worked on, for how long now, and what was written for it.
// The time stands still while the agent waits for the person.
function PlanNow({ t, s, past }: { t: LiveTurn; s: Step; past: ReturnType<typeof turnsOf> }) {
  const now = useNow(250)
  const step = t.now ? stepOf(t.now) : null
  const own = s.since ? Math.floor(spent(s, [...past, ...turnsOf([], [t], now)], now) / 1000) : Math.max(0, Math.floor((now - t.started) / 1000))
  const wrote = s.since ? withNow(s, [t], now).reduce((n, x) => n + (x.tokens ?? 0), 0) : t.tokens ?? 0
  return (
    <span className="plannow">
      <span className="what">{step ? `${step.verb}${step.text ? ` ${step.text}` : ''}` : 'Thinking'}</span>
      <span className="meta">{Math.floor(own / 60)}:{String(own % 60).padStart(2, '0')}{wrote ? ` · ${tokens(wrote)} tokens` : ''}</span>
    </span>
  )
}

// The arrow keys, Home and End go from step to step.
function walk(e: KeyboardEvent, box: HTMLElement | null) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || !(e.target as Element).closest('ol')) return
  const rows = [...(box?.querySelectorAll<HTMLElement>('button.plantext') ?? [])]
  const at = rows.indexOf(e.target as HTMLElement)
  if (at < 0) return
  e.preventDefault()
  rows[e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))].focus()
}

// What of the plan is being looked at: a step, the whole of it, or nothing. The first card takes a
// moment, so a pointer on its way past opens none; the next one is there at once.
type Look = number | 'all' | null
function useLooking(box: RefObject<HTMLElement | null>) {
  const [at, setAt] = useState<Look>(null)
  const open = useRef<Look>(at)
  const next = useRef<Look>(at)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  open.current = at
  const to = useCallback((x: Look, wait: number) => {
    if (next.current === x && open.current !== x && wait) return
    clearTimeout(timer.current)
    next.current = x
    if (wait) timer.current = setTimeout(() => setAt(x), wait)
    else setAt(x)
  }, [])
  const look = useCallback((x: Look, wait = open.current === null ? 220 : 50) => to(x, wait), [])
  const leave = useCallback((wait = 180) => to(null, wait), [])
  const stay = useCallback(() => { clearTimeout(timer.current); next.current = open.current }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (at === null) return
    const shut = () => leave(0)
    // Escape puts it away. It only keeps the key to itself where the keyboard opened it: elsewhere
    // the key still means what it always does.
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (box.current?.contains(document.activeElement)) { e.preventDefault(); e.stopPropagation() }
      shut()
    }
    const moved = (e: globalThis.Event) => { if (box.current && (e.target as Node).contains?.(box.current)) shut() }
    addEventListener('keydown', esc, true)
    addEventListener('scroll', moved, true)
    addEventListener('blur', shut)
    addEventListener('resize', shut)
    return () => { removeEventListener('keydown', esc, true); removeEventListener('scroll', moved, true); removeEventListener('blur', shut); removeEventListener('resize', shut) }
  }, [at !== null])
  return { at, look, leave, stay }
}

// The card beside the plan, level with what it is about. It glides along as the pointer moves from
// step to step, and stays inside the window; where there is no room beside the panel it lies over it.
function Card({ id, box, at, stay, leave, children }: { id: string; box: RefObject<HTMLElement | null>; at: Look; stay: () => void; leave: () => void; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null)
  const was = useRef(0)
  useLayoutEffect(() => {
    const me = el.current
    const from = box.current?.querySelector(`[data-step="${at}"]`)
    const panel = box.current?.closest('.panel') ?? box.current
    if (!me || !from || !panel) return
    const put = () => {
      const [a, side] = [from.getBoundingClientRect(), panel.getBoundingClientRect()]
      const [w, h] = [me.offsetWidth, me.offsetHeight]
      const beside = side.left - 10 - w
      const x = beside >= 8 ? beside : Math.max(8, Math.min(side.left + 12, innerWidth - w - 8))
      const y = beside >= 8 ? Math.max(8, Math.min(a.top - 10, innerHeight - h - 8)) : a.bottom + 6 + h <= innerHeight - 8 ? a.bottom + 6 : Math.max(8, a.top - 6 - h)
      me.style.translate = `${Math.round(x)}px ${Math.round(y)}px`
    }
    put()
    // Its height follows along, so the next step's numbers do not jump in.
    if (was.current && was.current !== me.offsetHeight && !still()) me.animate([{ height: `${was.current}px` }, { height: `${me.offsetHeight}px` }], { duration: 220, easing: 'cubic-bezier(.23,1,.32,1)' })
    was.current = me.offsetHeight
    const first = requestAnimationFrame(() => me.classList.add('glides'))
    const grown = new ResizeObserver(() => { if (!me.getAnimations().some((a) => !(a instanceof CSSAnimation))) { put(); was.current = me.offsetHeight } })
    grown.observe(me)
    return () => { cancelAnimationFrame(first); grown.disconnect() }
  }, [at])
  return createPortal(<div ref={el} id={id} role="tooltip" className="stepcard" onPointerEnter={stay} onPointerLeave={() => leave()}><div className="peekbody" key={String(at)}>{children}</div></div>, document.body)
}

const LANES: Record<Lane, string> = { think: 'Thinking', change: 'Changing files', run: 'Commands', read: 'Reading', web: 'Web', pc: 'This PC', use: 'Other tools', crew: 'Crewmates', wait: 'Waiting for you' }

// A moment, with its day where that was not today.
function moment(t: number, now = Date.now()) {
  const day = (x: number) => new Date(x).setHours(0, 0, 0, 0)
  if (day(t) === day(now)) return clock(t)
  return `${new Date(t).toLocaleDateString('en-GB', now - t < 6 * 86400e3 ? { weekday: 'short' } : { day: 'numeric', month: 'short' })} ${clock(t)}`
}

const WAITED = 'The time it waited for you is not counted'
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const part = (share: number) => (share >= 0.995 ? 'all' : share < 0.01 ? 'under 1%' : `${Math.round(share * 100)}%`)

// One step: how long it took, how that compares, when what was done, and what came of it.
function One({ i, steps, tally, work: w, active, agents }: { i: number; steps: Step[]; tally: Tally; work: Work | null; active: boolean; agents: AgentInfo[] }) {
  const s = steps[i]
  const timed = tally.steps.flatMap((x, k) => (x.ms > 0 && x.as === undefined ? [{ ...x, k }] : []))
  if (!w || (!s.done && !active)) {
    const ran = timed.filter((x) => steps[x.k].done)
    const ahead = steps.slice(0, i).filter((x) => !x.done).length
    return (
      <>
        <div className="peekhead"><b>{s.done ? 'Done' : active ? 'Just started' : w ? lasted(w.ms) : 'Not started'}</b>{s.done && s.at ? <span>{moment(s.at)}</span> : null}</div>
        <p className="peeknote">{s.done ? 'How long it took was not written down.' : w ? 'Begun, then left for later.' : ahead ? `${many(ahead, 'step')} to go before it.` : 'Next in line.'}</p>
        {!s.done && !w && ran.length > 1 && <p className="peeknote">A step has taken {lasted(ran.reduce((n, x) => n + x.ms, 0) / ran.length)} on average so far.</p>}
        {s.done && <Who w={null} s={s} agents={agents} />}
      </>
    )
  }
  const as = tally.steps[i].as
  const me = tally.steps[as ?? i]
  const [most, least] = [timed.every((x) => x.ms <= me.ms), timed.every((x) => x.ms >= me.ms)]
  const far = steps.every((x) => x.done) ? '' : ' so far'
  const place = timed.length < 2 ? '' : most ? (active ? 'already the longest step' : `the longest step${far}`) : least && !active ? `the quickest step${far}` : ''
  const about = [active ? 'at work on it now' : '', place].filter(Boolean).join(', ')
  return (
    <>
      <div className="peekhead"><b>{lasted(w.ms)}</b>{timed.length > 1 && <span>{part(me.share)} of the work</span>}</div>
      {about && <p className="peeknote">{about.replace(/^./, (c) => c.toUpperCase())}</p>}
      {s.done && w.of > 1 && <p className="peeknote">Ticked with {w.of === 2 ? 'another step' : `${w.of - 1} others`}, so this is the time for {w.of === 2 ? 'both' : `all ${w.of}`}</p>}
      {w.waited >= 1000 && <p className="peeknote">{WAITED}</p>}
      <Lanes w={w} going={active} />
      <Facts w={w} />
      <Who w={w} s={s} agents={agents} />
    </>
  )
}

// Where the time went, as rows of cells: left to right is the time the step took, a cell is lit by
// how much of its slot went into the row. Names and amounts stand beside them, so nothing hangs on
// the shades.
function Lanes({ w, going }: { w: Work; going: boolean }) {
  if (!w.lanes.length) return <p className="peekspan"><span>{moment(w.from)}</span><i /><span>{going ? 'now' : moment(w.to)}</span></p>
  const subs = !w.helped.length && w.acts.some((a) => a.t === 'agent')
  return (
    <div className="peeklanes">
      {w.lanes.map((l) => (
        <div key={l.lane} className="lane" data-lane={l.lane}>
          <span>{l.lane === 'think' && w.vague ? 'Everything else' : l.lane === 'crew' && subs ? 'Subagents' : LANES[l.lane]}</span>
          <span className={`cells${going ? ' going' : ''}`} aria-hidden>{l.cells.map((v, i) => <i key={i} className={v > 0 ? 'on' : ''} style={{ '--v': v, '--i': i } as CSSProperties} />)}</span>
          <b>{lasted(l.ms)}</b>
        </div>
      ))}
      <div className="lane" data-lane="ends"><span /><span><span>{moment(w.from)}</span><span>{going ? 'now' : moment(w.to)}</span></span></div>
    </div>
  )
}

const base = (path: string) => path.split(/[\\/]/).pop() || path

// What came of the work, in the words the chat uses for it.
function Facts({ w, more }: { w: Work; more?: ReactNode }) {
  // The files changed most come first.
  const files = useMemo(() => {
    const n = new Map<string, number>()
    for (const a of w.acts) if (a.t === 'edit') n.set(base(a.path), (n.get(base(a.path)) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1]).map(([f]) => f)
  }, [w.acts])
  const slow = w.longest && w.commands > 1 && w.longest.ms >= 5000 ? w.longest : null
  if (!w.done && !files.length && !w.tokens && !more) return null
  return (
    <div className="peekfacts">
      {w.done && <p>{w.done}{w.failed > 0 && <span className="bad">, {w.failed} failed</span>}</p>}
      <dl>
        {files.length > 0 && <><dt>Files</dt><dd title={files.join('\n')}>{files.slice(0, 2).join(', ')}{files.length > 2 ? ` and ${files.length - 2} more` : ''}</dd></>}
        {slow && <><dt>Longest command</dt><dd><code>{oneLine(slow.command, 60)}</code><em>{lasted(slow.ms)}</em></dd></>}
        {!!w.tokens && <><dt>Written</dt><dd>{tokens(w.tokens)} tokens</dd></>}
        {more}
      </dl>
    </div>
  )
}

function Who({ w, s, agents }: { w: Work | null; s?: Step; agents: AgentInfo[] }) {
  const who = w?.who.length ? w.who : w?.helped.length ? w.helped : s ? [s.who] : []
  const helped = w?.who.length ? w.helped : []
  const names = (ids: string[]) => ids.map((id) => agentOf(id, agents).short).join(' and ')
  if (!who.length) return null
  return (
    <div className="peekwho">
      {who.slice(0, 3).map((id) => <Mark key={id} seed={agentOf(id, agents).mark} size={12} />)}
      <span>{names(who)}{helped.length ? `, with help from ${names(helped)}` : ''}</span>
      {(s?.ref || s?.since) && <span className="hint">Click to see it</span>}
    </div>
  )
}

// The whole plan: what it took so far, and every step's part of that.
function Whole({ steps, tally, active, agents }: { steps: Step[]; tally: Tally; active: number; agents: AgentInfo[] }) {
  const w = tally.work
  const done = steps.filter((s) => s.done).length
  if (!w) return (
    <>
      <div className="peekhead"><b>{done} of {steps.length} done</b></div>
      <p className="peeknote">{done ? 'How long it took was not written down.' : 'No step has been worked on yet.'}</p>
    </>
  )
  const most = Math.max(...tally.steps.map((s) => s.ms))
  const ran = tally.steps.filter((x, i) => steps[i].done && x.ms > 0 && x.as === undefined)
  return (
    <>
      <div className="peekhead"><b>{lasted(w.ms)}</b><span>{done} of {steps.length} done</span></div>
      <p className="peeknote">Since {moment(w.from)}{w.replies > 1 ? `, over ${w.replies} replies` : ''}</p>
      <ol className="peekbars">
        {steps.map((s, i) => {
          const t = tally.steps[i]
          return (
            <li key={i} className={i === active ? 'on' : s.done ? 'done' : ''}>
              <span className="n">{i + 1}</span><span className="t"><Inline text={s.text} /></span>
              <span className="v">{t.as !== undefined ? `with ${t.as + 1}` : t.ms > 0 ? lasted(t.ms) : s.done ? moment(s.at ?? 0) : i === active ? 'now' : ''}</span>
              <i style={{ '--w': t.as === undefined && most ? t.ms / most : 0, '--i': i } as CSSProperties} />
            </li>
          )
        })}
      </ol>
      <Facts w={w} more={<>
        {w.waited >= 1000 && <><dt>Waiting for you</dt><dd>{lasted(w.waited)}, not counted</dd></>}
        {ran.length > 1 && <><dt>A step took</dt><dd>{lasted(ran.reduce((n, x) => n + x.ms, 0) / ran.length)} on average</dd></>}
      </>} />
      <Who w={w} agents={agents} />
    </>
  )
}
