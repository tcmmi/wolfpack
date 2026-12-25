import { memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { scoutName } from '../../shared/hunt'
import type { AgentInfo, SubChat } from '../../shared/types'
import { timeline } from '../../shared/weave'
import { lasted } from '../../shared/worked'
import { broughtBy, useSubChats, type Beside, type Sub } from '../lib/beside'
import { agentOf, desk, mod, tokens } from '../lib/desk'
import { useFollow } from '../lib/follow'
import { lay, type Laid } from '../lib/laid'
import { useNow } from '../lib/now'
import { Attached, Folder } from '../lib/pictures'
import { keep, saved } from '../lib/preferences'
import { flip, kinds, isOpen, registerKind, type Ctx, type Kind } from '../lib/kinds'
import { fits, folded, ROW, spans, split, tiles, type Share, type Split, type Way } from '../lib/tiles'
import { Mark } from './bits'
import { Doing, Folded, Parts, ToLatest } from './Chat'
import { AsideFoot } from './Aside'
import { IconBranches, IconCheck, IconChevron, IconClose, IconExpand, IconShrink, IconStop } from './icons'
import { sortOf, SubIcon, subState } from './Steps'

// The chats of an agent's subagents, beside the chat they belong to: what each was asked, what it
// says and does while it does it, and how it ended. Those at work at the same time stand side by
// side, so all of them can be followed at once. The agents out looking for skills have theirs here
// too: Wolfpack is the one that asks them.

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const WORD = { running: 'at work', done: 'done', failed: 'failed', halted: 'stopped' }
// The same object each time, so a chat is not drawn again because of who asked.
const WOLFPACK: AgentInfo = { ...agentOf('wolfpack'), short: 'Wolfpack' }

function Facts({ s }: { s: Sub }) {
  const now = useNow(1000, s.state === 'running')
  const sort = s.aside ? 'Side question' : s.scout ? s.task : sortOf(s)
  const used = s.scout ? s.scout.read > 0 && `${s.scout.read} opened` : s.tools > 0 && plural(s.tools, 'tool')
  return <small>{sort && <span>{sort}</span>}<i>{[used, lasted(s.ms ?? Math.max(0, now - s.started))].filter(Boolean).join(' · ')}</i></small>
}

type Act = Pick<Beside, 'show' | 'close' | 'expand'>

// One subagent's chat. by: the agent itself, where it is one of the crew. fold: only the line that
// opens it, for one there is no room for.
const Talk = memo(function Talk({ s, chat, from, by, fold, big, alone, lit, style, act, room }: { room: string; s: Sub; chat?: SubChat | null; from: AgentInfo; by?: AgentInfo; fold: boolean; big: boolean; alone: boolean; lit: number; style: CSSProperties; act: Act }) {
  const el = useRef<HTMLElement>(null)
  // Asked for by name: into sight and in the light for a moment, also when it was open already.
  useLayoutEffect(() => {
    if (!lit) return
    el.current!.scrollIntoView({ block: 'nearest' })
    el.current!.focus({ preventScroll: true })
    el.current!.classList.add('flash')
    const t = setTimeout(() => el.current?.classList.remove('flash'), 1600)
    return () => clearTimeout(t)
  }, [lit])
  const name = by ? scoutName(by.short, s.scout!) : s.task
  const title = <b title={by ? `${name}: ${s.task}` : name}>{by && <Mark seed={by.mark} size={13} />}{name}</b>
  return (
    <section ref={el} className={`talk${fold ? ' folded' : ''}`} style={style} tabIndex={-1} aria-label={by ? `${name}, ${WORD[subState(s)]}: skills for ${s.task}` : `${s.aside ? 'Side question' : 'Subagent'}, ${WORD[subState(s)]}: ${s.task}`}>
      <header className="talkhead">
        {fold ? <button type="button" className="talkopen" onClick={() => act.expand(s.id)} title="Open this chat"><SubIcon s={s} />{title}<Facts s={s} /><IconChevron /></button>
          : <><SubIcon s={s} /><div className="talkwhat">{title}<Facts s={s} /></div>
            {!alone && <button type="button" className="iconbtn" onClick={() => act.expand(big ? undefined : s.id)} title={big ? 'Show them side by side' : 'Give this chat all the room'} aria-label={big ? 'Show them side by side' : 'Give this chat all the room'}>{big ? <IconShrink /> : <IconExpand />}</button>}</>}
        <button type="button" className="iconbtn" onClick={() => { if (s.aside) desk.call('aside:close', room, s.id); act.close(s.id) }} title={s.aside ? 'Close this chat for good' : 'Close this chat'} aria-label="Close this chat"><IconClose /></button>
      </header>
      {!fold && (chat === undefined ? <div className="talkflow" /> : <Flow s={s} chat={chat} from={from} />)}
      {!fold && s.aside && <AsideFoot room={room} s={s} chat={chat} />}
    </section>
  )
})

// What was said and done, with whatever the subagent was asked at the place it was asked.
function Flow({ s, chat, from }: { s: Sub; chat: SubChat | null; from: AgentInfo }) {
  const running = s.state === 'running'
  // Opened once it was done: all of it was there before, so nothing in it comes in as if it were new.
  const done = useRef(!running).current
  const { box, column, flow, away, follow, folding, scrolled } = useFollow(running)
  const folder = useContext(Folder)
  const sent = useContext(Attached)
  useLayoutEffect(() => { flow.current?.jump() }, [])
  const parts = useMemo(() => (chat ? lay(timeline(chat.text, chat.acts, chat.asks.slice(1).map((a) => ({ mark: a.mark, acts: a.acts, help: a.text }))), { folder, sent }) : []), [chat, folder, sent])
  const rows: ReactNode[] = []
  let piece: Laid[] = []
  const flush = (last: boolean) => {
    if (!piece.length && !last) return
    rows.push(
      <div className={`ev${running && last ? ' live' : ''}${done ? ' settled' : ''}`} key={`w${rows.length}`}>
        <div className="evbody">
          <Parts parts={piece} live={running && last} />
          {last && (running ? <Doing now={chat?.now} idle={chat?.text || chat?.acts.length ? 'Thinking' : 'Starting'} /> : <End s={s} chat={chat} from={from} />)}
        </div>
      </div>)
    piece = []
  }
  for (const p of parts) {
    if (p.t !== 'help') { piece.push(p); continue }
    flush(false)
    rows.push(<Asked key={`a${rows.length}`} text={p.help} from={from} />)
  }
  flush(true)
  return (
    <div className="talkwrap">
      <div className="talkflow" ref={box} tabIndex={0} role="group" aria-label="What it was asked, said and did" onClickCapture={folding} onScroll={scrolled}>
        <div className="talkcolumn" ref={column} data-pictures>
          {chat?.asks[0] && <Asked text={chat.asks[0].text} from={from} />}
          {!!chat?.cut && <p className="talkgone">{chat.cut === 1 ? 'The step before this is' : `The ${chat.cut} steps before this are`} no longer kept.</p>}
          {rows}
        </div>
      </div>
      <ToLatest on={away} doing={running ? 'Follow along' : 'Latest'} go={follow} />
    </div>
  )
}

const Asked = ({ text, from }: { text: string; from: AgentInfo }) => (
  <div className="mine"><span className="to"><Mark seed={from.mark} size={12} />{from.short}</span><div className="bubble"><Folded text={text} most={360} /></div></div>
)

// How it ended, after its last words.
function End({ s, chat, from }: { s: Sub; chat: SubChat | null; from: AgentInfo }) {
  if (!chat) return (
    <div className="talkend"><p>Wolfpack did not keep this chat{s.note ? '. All there is of it is how it ended:' : '.'}</p>{s.note && <p>{s.note}</p>}</div>
  )
  const is = subState(s)
  if (is === 'halted') return <div className="talkend off"><IconStop />{s.note}</div>
  // One that only wrote why it could not go on has said it already.
  if (is === 'failed') return <div className="talkend bad"><IconClose />{s.note && !chat.text.replace(/\s+/g, ' ').includes(s.note.slice(0, 80)) ? s.note : 'It could not finish'}</div>
  if (s.scout) return <div className="talkend">{s.scout.found > 0 && <IconCheck />}{broughtBy(s.scout)}</div>
  if (s.aside) return <div className="talkend"><IconCheck />{from.short} answered beside the room{s.tokens ? ` · ${tokens(s.tokens)} tokens` : ''}</div>
  return <div className="talkend"><IconCheck />Reported back to {from.short}{s.tokens ? ` · ${tokens(s.tokens)} tokens` : ''}</div>
}

// The chats of subagents as a kind of tile: they flex, and take what the others leave.
function ChatsTile({ c }: { c: Ctx }) {
  const { room, beside, agents } = c
  const { big, lit, show, close, expand } = beside
  // Each update of the room makes new rows; a chat is only drawn again when its own has changed.
  const had = useRef(new Map<string, Sub>())
  const list = beside.list.map((s) => { const was = had.current.get(s.id); return was && JSON.stringify(was) === JSON.stringify(s) ? was : s })
  had.current = new Map(list.map((s) => [s.id, s]))
  const chats = useSubChats(room, list.map((s) => s.id))
  const act = useMemo(() => ({ show, close, expand }), [show, close, expand])
  const area = useRef<HTMLDivElement>(null)
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const look = () => setSize({ w: area.current!.clientWidth, h: area.current!.clientHeight })
    look()
    const ro = new ResizeObserver(look)
    ro.observe(area.current!)
    return () => ro.disconnect()
  }, [])
  const away = big ? new Set(list.flatMap((s) => (s.id === big ? [] : [s.id]))) : folded(list.map((s) => ({ id: s.id, busy: s.state === 'running' })), w, h)
  const open = list.filter((s) => !away.has(s.id))
  const { cols, rows } = tiles(open.length, w, h - away.size * ROW)
  const { of, each } = spans(open.length, cols)
  const grid: CSSProperties = big
    ? { gridTemplateRows: list.map((s) => (s.id === big ? 'minmax(200px,1fr)' : `${ROW}px`)).join(' ') }
    : { gridTemplateColumns: `repeat(${of},minmax(0,1fr))`, gridTemplateRows: `repeat(${rows},minmax(200px,1fr))${away.size ? ` repeat(${away.size},${ROW}px)` : ''}` }
  return (
    <div className="talkgrid" ref={area} style={grid} aria-label="Subagents" role="group">
      {list.map((s) => {
        const fold = away.has(s.id)
        return <Talk key={s.id} room={room} s={s} chat={chats[s.id]} from={s.scout ? WOLFPACK : agentOf(s.who, agents)} by={s.scout && agentOf(s.who, agents)} fold={fold} big={s.id === big} alone={list.length === 1} lit={lit?.id === s.id ? lit.n : 0} act={act}
          style={placed(big ? '' : fold ? 'line' : `${each[open.indexOf(s)]}`)} />
      })}
    </div>
  )
}

// Opened and closed by the room's own list of subagents, not by the tiles' list; they have no button
// of their own here, the room's bar has the one that says how many are at work.
registerKind({ id: 'chats', title: 'Subagents', icon: IconBranches, order: 10, least: 280, width: 0, flex: true, button: () => false, open: (c) => c.beside.list.length > 0, toggle: (c) => c.beside.toggle(), view: ChatsTile })

// The area beside the chat, or over it where the room is narrow, and the line that moves between them.
// The tiles that are open stand side by side, from the chat outwards, each at its own width but the
// flexing one; where they would not fit at their least widths they lie one above the other.
export function Besides({ c, sides }: { c: Ctx; sides: Sides }) {
  const shown = kinds().filter((k) => isOpen(k, c))
  const el = useRef<HTMLElement>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const look = () => setW(el.current!.clientWidth)
    look()
    const ro = new ResizeObserver(look)
    ro.observe(el.current!)
    return () => ro.disconnect()
  }, [])
  const [widths, setWidths] = useState<Record<string, number>>(() => Object.fromEntries(kinds().map((k) => [k.id, saved<number>('tile.' + k.id, k.width)])))
  const least = shown.reduce((n, k) => n + k.least, 0)
  const stacked = shown.length > 1 && w > 0 && w < least
  const flexer = shown.find((k) => k.flex) ?? shown[shown.length - 1]
  const wide = (k: Kind) => Math.round(Math.max(k.least, Math.min(widths[k.id] ?? k.width, w - (least - k.least))))
  return (
    <aside className={`talks${stacked ? ' stacked' : ''}`} aria-label="Beside the chat" ref={el}>
      {shown.map((k, i) => {
        const fixed = k !== flexer
        const style: CSSProperties = stacked ? {} : fixed ? { flex: `0 0 ${wide(k)}px` } : { flex: '1 1 0', minWidth: k.least }
        const grip = fixed && !stacked && shown.length > 1 ? (i > 0 ? 'left' : 'right') : undefined
        return (
          <div key={k.id} className="tilepane" data-kind={k.id} style={style}>
            <k.view c={c} kind={k} />
            {grip && <Grip side={grip} least={k.least} now={wide(k)} set={(n) => setWidths((v) => ({ ...v, [k.id]: n }))} done={(n) => keep('tile.' + k.id, n ?? wide(k))} />}
          </div>
        )
      })}
      {sides.way !== 'cover' && <Edge sides={sides} />}
    </aside>
  )
}

// The buttons of the kinds that have one, in the room's top bar.
export function KindButtons({ c }: { c: Ctx }) {
  return <>{kinds().map((k) => k.host && <k.host key={k.id} c={c} />)}{kinds().filter((k) => !k.button || k.button(c)).map((k) => {
    const on = isOpen(k, c)
    const label = `${on ? 'Hide' : 'Show'} ${k.title.toLowerCase()}`
    return <button key={k.id} type="button" className={`iconbtn kindbtn${on ? ' on' : ''}`} onClick={() => flip(k, c)} aria-label={label} aria-pressed={on} title={k.key ? `${label} (${mod}${k.key.toUpperCase()})` : label}><k.icon /></button>
  })}</>
}

// The line between two tiles: moves the width of the one it belongs to.
function Grip({ side, least, now, set, done }: { side: 'left' | 'right'; least: number; now: number; set(n: number): void; done(n?: number): void }) {
  const pane = (e: { currentTarget: HTMLElement }) => e.currentTarget.parentElement!
  const to = (e: React.PointerEvent<HTMLElement>) => {
    const box = pane(e).getBoundingClientRect()
    const room = pane(e).parentElement!.clientWidth
    const most = room - 280
    return Math.round(Math.max(least, Math.min(most, side === 'left' ? box.right - e.clientX : e.clientX - box.left)))
  }
  return (
    <div className={`tilegrip ${side}`} role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Width of this tile" aria-valuenow={now}
      onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId) } }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) set(to(e)) }}
      onLostPointerCapture={() => done()}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0
        if (!by) return
        e.preventDefault()
        const n = Math.max(least, now + (side === 'left' ? by : -by))
        set(n)
        done(n)
      }} />
  )
}

// The same place is the same object, for the same reason.
const places = new Map<string, CSSProperties>([['', {}], ['line', { gridColumn: '1 / -1', order: 1 }]])
function placed(at: string): CSSProperties {
  if (!places.has(at)) places.set(at, { gridColumn: `span ${at}` })
  return places.get(at)!
}

// How the room is shared between its own chat and the ones beside it. The width goes straight to
// the page: a room is drawn again only when the way they stand to each other changes.
// tight: with the room panel docked there would be too little left for both, so it makes way and
// comes over them when asked for.
export type Sides = { way: Way; tight: boolean; ref: (el: HTMLElement | null) => void; fit(): number; now(): { share: number; least: number; most: number }; move(at: { x?: number; y?: number; by?: number; reset?: boolean }): void; done(): void }

const docked = (w: number) => (document.documentElement.dataset.look === 'neyra' ? Math.max(320, w * 0.38) : 320)

export function useSides(n: number, panel: boolean): Sides {
  const [el, ref] = useState<HTMLElement | null>(null)
  const [at, setAt] = useState<{ way: Way; tight: boolean }>({ way: 'side', tight: false })
  const share = useRef<Share>(saved('beside', {}))
  // Without the overlay of a narrow window the panel takes its own part of the room.
  const inner = useCallback(() => {
    const [w, h] = [el?.clientWidth ?? 0, el?.clientHeight ?? 0]
    const tight = w - docked(w) < 1000
    return { w: panel && !tight ? w - docked(w) : w, h, tight }
  }, [el, panel])
  const put = useCallback((): Split => {
    const { w, h, tight } = inner()
    const s = split(w, h, n, share.current)
    el?.style.setProperty('--chat', `${s.chat}px`)
    setAt((was) => (was.way === s.way && was.tight === tight ? was : { way: s.way, tight }))
    return s
  }, [el, inner, n])
  useLayoutEffect(() => {
    if (!el) return
    if (!n) { const { tight } = inner(); setAt((was) => (was.tight === tight ? was : { ...was, tight })); return }
    put()
    const ro = new ResizeObserver(put)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el, n, put, inner])
  const now = () => {
    const { w, h } = inner()
    const s = split(w, h, n, share.current)
    const all = s.way === 'side' ? w : h
    return { share: s.chat / all, least: s.least / all, most: s.most / all }
  }
  return {
    ...at, ref, now,
    fit: () => { const { w, h } = inner(); return w ? fits(w, h, share.current) : 0 },
    move({ x, y, by = 0, reset }) {
      const { w, h } = inner()
      const box = el!.getBoundingClientRect()
      const { way } = split(w, h, n, share.current)
      const key = way === 'side' ? 'side' : 'top'
      const all = way === 'side' ? w : h
      const to = x !== undefined && way === 'side' ? x - box.left : y !== undefined && way === 'top' ? box.bottom - y : now().share * all + by
      share.current = { ...share.current, [key]: reset ? undefined : to / all }
      const s = put()
      if (!reset) share.current = { ...share.current, [key]: s.chat / all }
    },
    done: () => keep('beside', share.current),
  }
}

// Moves with the pointer, by the arrow keys, and back to its own place with a double click.
function Edge({ sides }: { sides: Sides }) {
  const at = sides.now()
  const side = sides.way === 'side'
  const percent = (n: number) => Math.round(n * 100)
  return (
    <div className="talkedge" role="separator" tabIndex={0} aria-label={side ? 'Width of the chat' : 'Height of the chat'} aria-orientation={side ? 'vertical' : 'horizontal'}
      aria-valuemin={percent(at.least)} aria-valuemax={percent(at.most)} aria-valuenow={percent(at.share)}
      onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId) } }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) sides.move({ x: e.clientX, y: e.clientY }) }}
      onLostPointerCapture={sides.done}
      onDoubleClick={() => { sides.move({ reset: true }); sides.done() }}
      onKeyDown={(e) => {
        const by = ({ ArrowLeft: side ? -24 : 0, ArrowRight: side ? 24 : 0, ArrowUp: side ? 0 : 24, ArrowDown: side ? 0 : -24 } as Record<string, number>)[e.key]
        if (e.key === 'Enter') sides.move({ reset: true })
        else if (by) sides.move({ by })
        else return
        e.preventDefault()
        sides.done()
      }} />
  )
}
