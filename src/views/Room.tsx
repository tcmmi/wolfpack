import { reduced } from '../lib/still'
import { crewOf, loginOf } from '../../shared/logins'
import { createPortal } from 'react-dom'
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { AgentInfo, Event, Hunt, Live, LiveRun, LiveTurn, Queued, RoomMeta, Verdict } from '../../shared/types'
import { wallFix, wallWhy } from '../../shared/wall'
import { costWords } from '../../shared/cost'
import { clean } from '../../shared/clean'
import { plan, planOn, plansBefore, type Going, type Step } from '../../shared/plan'
import { plans, silent, stepOf } from '../../shared/steps'
import { helpIn, timeline, type Part } from '../../shared/weave'
import { lasted } from '../../shared/worked'
import { Side, subsOf, useBeside, type Sub } from '../lib/beside'
import { SubsSide } from '../ui/SubsSide'
import { useFollow } from '../lib/follow'
import { holdPlace, keepPlace, placeOf, type Place } from '../lib/place'
import { reflow } from '../lib/glide'
import { Loader, Mark, Meter, still } from '../ui/bits'
import { Here, openTile, useKindKeys, useTiles } from '../lib/kinds'
import { withNotes } from '../lib/notes'
import { withPointed } from '../lib/canvas'
import { Besides, KindButtons, useSides } from '../ui/Beside'
import { NoteChips } from '../ui/Notes'
import { Announcer } from '../ui/Announce'
import { CanvasChip } from '../ui/CanvasChip'
import { Silent } from '../ui/Silent'
import { heardLine } from '../../shared/quiet'
import { Doing, Folded, Parts, ToLatest, useElapsed, useSame } from '../ui/Chat'
import { Field, type Scene } from '../ui/Field'
import { HuntCard } from '../ui/Hunt'
import { SetupCard } from '../ui/Setup'
import { Menu } from '../ui/Access'
import { hasPerks, Perks, PlanSection } from '../ui/PlanLimits'
import { QuestionCard, QuestionSet } from '../ui/Question'
import { Cmd, CmdToAllow } from '../ui/Cmd'
import { checksOf, claimOf, isCheck, markOf, offerOf, quietRun, standing, type Checked, type ClaimMark, type Decide } from '../../shared/needs'
import { Inline, onlyPlan, Rich } from '../ui/Rich'
import { Pics, Sent } from '../ui/Pictures'
import { FILES_ONLY } from '../../shared/pictures'
import { Attached, Folder, learn, picturesIn } from '../lib/pictures'
import { lay, type Laid } from '../lib/laid'
import { handOver, planDrawing } from '../ui/Plan'
import { PlanSide } from '../ui/PlanSide'
import { roomCard } from '../ui/roomcard'
import { useMedia } from '../lib/media'
import { useNow } from '../lib/now'
import { perFrame } from '../lib/frame'
import { laid, type Heard } from '../lib/roomload'
import { rise, unroll, unwind } from '../lib/unwind'
import { openReport } from '../lib/report'
import { openPhone } from '../lib/phone'
import { IconBranches, IconCheck, IconClock, IconCopy, IconDiff, IconFolder, IconFork, IconLibrary, IconMore, IconPanel, IconPhone, IconPin, IconReview, IconRewind, IconSettings, IconSplit, IconClose, IconEdit, IconJump } from '../ui/icons'
import { seenCard } from '../lib/setup'
import { agentOf, clock, desk, KIND_LABEL, mod, money, reason, short, tail, tokens, took, unavailable, useApp, type Access } from '../lib/desk'
import { Changes } from './Changes'
import { Composer, type Replacing } from './Composer'
import { useAsides } from '../ui/Aside'
import { Marks } from '../ui/Marks'
import { Earlier, useEarlier } from '../ui/Earlier'
import { Find } from './Find'
import { Quote } from './Quote'
import { WorkshopBar, WorkshopStrip } from './Workshop'
import { DeleteRoomItem, GitBar, GitStrip, InitGitItem } from '../ui/GitBar'
import { RunMenu, TerminalButton } from '../ui/RunMenu'
import { TerminalDrawer } from '../ui/TerminalDrawer'
import type { Tell } from '../lib/toast'
import { CutShort } from '../ui/CutShort'
import { askLater } from '../ui/LaterSheet'
import { unseen } from '../../shared/roomstate'
import { whenText } from '../../shared/later'
import { CommitSheet } from '../ui/CommitSheet'

type Data = { meta: RoomMeta; events: Event[]; live: Live }
type Say = Extract<Event, { kind: 'say' }>
// The last hand back each room's message box received, kept while the app runs.
const given = new Map<string, number>()

type Actions = {
  decide(ref: string, i: number, words?: string): void
  pick(arena: string, who: string): void
  answer(run: string, a: 'once' | 'always' | 'deny'): void
  kill(run: string): void
  pin(ev: string): void
  fork(ev: string): void
  checkpoint(ev: string): boolean
  unsaved(ev: string): string | undefined
  changed(ev: string): Promise<string[]>
  rewind(target: { event?: string; ref?: string }): void
  review(ev: string): void
  edit(ev: string): void
  ask(text: string, about?: string): void
  takeBack(queued: string): void
}

const remembered = (key: string, fallback: boolean) => {
  const v = localStorage.getItem('lb.' + key)
  return v === null ? fallback : v === 'true'
}

export function RoomView({ id, access, setAccess, open, focus, say }: {
  id: string; access: Access; setAccess: (a: Access) => void; open: (room: string) => void; focus?: string; say: Tell
}) {
  // Shown as stopped the moment the button is pressed; the engine confirms a few ms later.
  const [stopping, setStopping] = useState(false)
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [docked, setPanel] = useState(() => remembered('panel', innerWidth >= 1280))
  // A room with nothing in it has nothing for the panel to show, so it stays shut until the first
  // message, or until the person opens it.
  const [asked, setAsked] = useState(false)
  const bare = !!data && !data.events.length && !asked
  useEffect(() => { setAsked(false) }, [id])
  const [replay, setReplay] = useState<number | null>(null)
  // The commit sheet, and the files it starts with where it is about some of them only. One that is open
  // stays as it is.
  const [committing, setCommitting] = useState<{ only?: string[] } | null>(null)
  useEffect(() => {
    const on = (e: globalThis.Event) => { const d = (e as CustomEvent<{ room?: string; only?: string[] }>).detail; if (d?.room === id) setCommitting((was) => was ?? { only: d.only }) }
    addEventListener('lb:gitcommit', on)
    return () => removeEventListener('lb:gitcommit', on)
  }, [id])
  // The chats of subagents, beside the room's own.
  const asides = useAsides(id)
  const subs = useMemo(() => [...subsOf(data?.events ?? [], data?.live), ...asides], [data?.events, data?.live, asides])
  const glideFrom = useRef<Lefts | null>(null)
  const beside = useBeside(subs, !!data, () => sides.fit(), () => { glideFrom.current = lefts(); reflow() })
  const tiles = useTiles(id, replay !== null)
  const talks = (replay === null ? beside.list.length : 0) + tiles.count
  // Where the window is too narrow for two columns, the panel lies over the conversation and only
  // when asked for, and so it does where subagents' chats need its place. The saved choice for when
  // there is room is left as it is.
  const small = useMedia('(max-width: 1099px)')
  const sides = useSides(talks, docked && !small && !bare)
  const overlay = small || (talks > 0 && sides.tight)
  const [peek, setPeek] = useState(false)
  useEffect(() => { if (!overlay) setPeek(false) }, [overlay])
  const panel = overlay ? peek : docked && !bare
  const [arena, setArena] = useState(false)
  const [review, setReview] = useState<string | null>(null)
  // The message of one's own that is being changed to be sent again, marked in the chat while it is.
  const [replacing, setReplacing] = useState<Replacing | undefined>()
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  // The rows of the chat are drawn again only when something they show changed, so the actions they
  // hold are one object for good: each call goes to the newest version.
  const latest = useRef<Actions>(null as never)
  const stable = useMemo(() => new Proxy({} as Actions, { get: (_, name: string) => (...args: unknown[]) => (latest.current[name as keyof Actions] as (...a: unknown[]) => unknown)(...args) }), [])
  // The one just replaced keeps its mark until it has left the chat.
  const [leaving, setLeaving] = useState<string>()
  useEffect(() => { setReplacing(undefined); setLeaving(undefined) }, [id])
  const marked = replacing?.id ?? leaving
  useEffect(() => {
    if (!marked || !data) return
    const el = document.querySelector<HTMLElement>(`.transcript [data-id="${marked}"]`)
    if (!el) return
    // What sending will take out, said on the line it is cut along.
    const going = data.events.slice(data.events.findIndex((e) => e.id === marked)).filter((e) => e.kind === 'you' || e.kind === 'say' || e.kind === 'hands').length
    el.dataset.cut = going > 1 ? `From here down goes when you send · ${going} messages` : 'Replaced when you send'
    el.classList.add('replacing')
    return () => { el.classList.remove('replacing'); delete el.dataset.cut }
  }, [marked, data?.events.length])
  // A file held over the room: the message box shows it is where a drop goes.
  const [over, setOver] = useState(false)
  const early = useRef<Heard>({ events: [] })
  const agents = useApp((s) => s.agents)
  const atWork = useMemo(() => (data?.live.turns ?? []).map((t) => ({ who: t.who, files: t.acts.flatMap((a) => (a.t === 'edit' ? [a.path] : [])) })).filter((w) => w.files.length), [data?.live.turns])
  const kind = { room: id, folder: data?.meta.workspace ?? '', agents, beside, tiles, working: atWork }
  useKindKeys(kind)

  useEffect(() => {
    let alive = true
    early.current = { events: [] }
    // Live and meta that arrive once the room is read are newer than it. Before that they are older.
    let learning = false
    // Whether the chat is on screen, and what a change took out of it before that.
    let shown = false
    const cuts: { gone: Set<string>; add: Event[] }[] = []
    setData(null)
    setFailed(false)
    setReplay(null)
    desk.call('room', id).then(async (d: Data | null) => {
      learning = true
      // The room opens at its end with every picture's place already kept, so it does not slide
      // away while they load.
      if (d?.meta) await learn(picturesIn(d.events, d.meta.workspace), true).catch(() => {})
      if (!alive) return
      if (!d?.meta) return setFailed(true)
      learning = false
      shown = true
      setData(cuts.reduce((now, c) => ({ ...now, events: [...now.events.filter((e) => !c.gone.has(e.id)), ...c.add.filter((a) => !now.events.some((e) => e.id === a.id))] }), laid(d, early.current)))
    }, () => { if (alive) setFailed(true) })
    // A changed message takes rows out of the chat: they drain away before the chat drops them, and
    // what arrives meanwhile waits behind, so nothing lands under rows on their way out.
    type Change = { event: Event } | { gone: Set<string>; add: Event[] }
    const waiting: Change[] = []
    let draining = false
    let running = Promise.resolve()
    let held: Live | undefined
    const take = (event: Event) => setData((d) => {
      if (!d) { early.current.events.push(event); return d }
      return d.events.some((e) => e.id === event.id) ? d : { ...d, events: [...d.events, event] }
    })
    const drain = async () => {
      if (draining) return
      draining = true
      while (alive && waiting.length) {
        const op = waiting.shift()!
        if ('event' in op) { take(op.event); continue }
        const box = document.querySelector<HTMLElement>('.convo .transcript')
        const clear = box ? await unwind(box, op.gone) : () => {}
        if (!alive) { clear(); return }
        // What queued up behind the rows goes in with their leaving, so the chat changes once.
        const added = [...op.add]
        while (waiting[0] && 'event' in waiting[0]) added.push((waiting.shift() as { event: Event }).event)
        settled.current = { clear, back: op.add.map((e) => e.id), rise: added.slice(op.add.length).filter((e) => e.kind === 'you').map((e) => e.id) }
        const live = held
        held = undefined
        setData((d) => {
          if (!d) return d
          const events = d.events.filter((e) => !op.gone.has(e.id))
          return { ...d, events: [...events, ...added.filter((e) => !events.some((x) => x.id === e.id))], ...(live ? { live } : {}) }
        })
        setLeaving(undefined)
        await new Promise(requestAnimationFrame)
      }
      draining = false
      // What the crew wrote while the chat was drawn again, which nothing later may bring.
      const live = held
      held = undefined
      if (alive && live) setData((d) => d && { ...d, live })
    }
    // What is being written comes up to every 40 ms: the room takes the newest of it once a frame, and
    // none while the window is hidden.
    const lively = perFrame((live: Live) => { if (draining) held = live; else setData((d) => d && { ...d, live }) })
    const offs = [
      desk.on('room:event', ({ room, event }: { room: string; event: Event }) => {
        if (room !== id) return
        if (draining) waiting.push({ event })
        else take(event)
      }),
      desk.on('room:splice', ({ room, remove, add }: { room: string; remove: string[]; add: Event[] }) => {
        if (room !== id) return
        const gone = new Set(remove)
        // Not on screen yet: it is taken out of what arrives, with nothing to play.
        if (!shown) { cuts.push({ gone, add }); return }
        waiting.push({ gone, add })
        if (!draining) running = drain()
        drained.current = running
      }),
      desk.on('room:live', ({ room, live }: { room: string; live: Live }) => { if (room !== id) return; if (learning) early.current.live = live; else lively.push(live) }),
      desk.on('room:meta', (meta: RoomMeta) => { if (meta?.id !== id) return; if (learning) early.current.meta = meta; else setData((d) => d && { ...d, meta }) }),
    ]
    return () => { alive = false; lively.cancel(); offs.forEach((f) => f()) }
  }, [id])

  // Ends once the rows on their way out have left.
  const drained = useRef(Promise.resolve())
  // Once the chat has dropped what drained away: the stage is cleared and what arrived comes in.
  const settled = useRef<{ clear(): void; rise: string[]; back: string[] }>(undefined)
  useLayoutEffect(() => {
    const s = settled.current
    if (!s) return
    settled.current = undefined
    s.clear()
    const box = document.querySelector<HTMLElement>('.convo .transcript')
    if (!box) return
    if (s.back.length) unroll(box, new Set(s.back))
    for (const sent of s.rise) rise(box, sent)
  }, [data?.events])

  useEffect(() => {
    if (!data || replay === null) return
    if (replay >= data.events.length) { const t = setTimeout(() => setReplay(null), 1200); return () => clearTimeout(t) }
    const gap = replay ? data.events[replay].at - data.events[replay - 1].at : 0
    const t = setTimeout(() => setReplay(replay + 1), Math.min(1400, Math.max(260, gap / 6)))
    return () => clearTimeout(t)
  }, [replay, data])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); togglePanel() }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'g') { e.preventDefault(); setCommitting((was) => was ?? {}) }
      // j and k move between messages when nothing is being typed.
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '') || (e.target as HTMLElement)?.isContentEditable
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'j' || e.key === 'k')) {
        const list = [...document.querySelectorAll<HTMLElement>('.transcript .column > .ev, .transcript .column > .mine')]
        if (!list.length) return
        const box = document.querySelector('.transcript')!.getBoundingClientRect()
        const cur = list.findIndex((el) => el.classList.contains('kfocus'))
        const from = cur >= 0 ? cur : list.findIndex((el) => el.getBoundingClientRect().bottom > box.top + 40)
        const next = list[Math.max(0, Math.min(list.length - 1, from + (e.key === 'j' ? 1 : -1)))]
        list.forEach((el) => el.classList.remove('kfocus'))
        next.classList.add('kfocus')
        next.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
      // Esc refuses a pending command first; only with nothing waiting does it stop the turn. An Esc
      // that closed something, or was typed into a field, a menu or a dialog, is not meant for the turn.
      if (e.key !== 'Escape' || e.defaultPrevented || typing || (e.target as HTMLElement)?.closest?.('[role=dialog],[role=menu],[role=listbox]') || document.querySelector('.scrim')) return
      if (talks && (beside.big || sides.way === 'cover')) return beside.big ? beside.expand() : beside.toggle()
      if (turning && !data?.live.runs.some((r) => r.state === 'asking')) stop()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const turning = (data?.live.turns.length ?? 0) + (data?.live.hunt ? 1 : 0)
  useEffect(() => { if (!turning) setStopping(false) }, [turning])
  const stopped = useRef(0)
  function stop() {
    stopped.current = performance.now()
    setStopping(true)
    desk.call('room:stop', id)
  }

  // A new plan lifts out of the chat into the panel, so the panel opens for it. Only for now: the
  // choice to keep it closed stays saved. Pressing Stop is no moment for a panel to slide in.
  useEffect(() => {
    const open = () => { if (!panelOn.current.on && !panelOn.current.overlay && performance.now() - stopped.current > 4000) { glideFrom.current = lefts(); reflow(); setPanel(true) } }
    addEventListener('wolfpack:plan', open)
    return () => removeEventListener('wolfpack:plan', open)
  }, [])
  // The panel or the subagents' chats taking or giving back their width moves the centred chat; it
  // glides there instead of jumping, on the compositor.
  const panelOn = useRef({ on: panel, overlay })
  panelOn.current = { on: panel, overlay }
  useLayoutEffect(() => {
    const from = glideFrom.current
    glideFrom.current = null
    const to = lefts()
    if (!from || !to || reduced()) return
    const slide = (sel: string, d: number) => {
      if (Math.abs(d) < 2) return
      for (const el of document.querySelectorAll(sel)) el.animate([{ transform: `translateX(${d}px)` }, { transform: 'none' }], { duration: 760, easing: 'cubic-bezier(.65,0,.35,1)' })
    }
    slide('.convo .column, .convo .dock', from.column - to.column)
  }, [panel, talks])
  const slot = useSlot('room-tools')
  // Defined before the loading return: the shortcut can fire while the room is still loading.
  const togglePanel = () => {
    if (overlay) { setPeek((p) => !p); return }
    glideFrom.current = lefts()
    reflow()
    if (bare) { setAsked(true); setPanel(true); localStorage.setItem('lb.panel', 'true'); return }
    setPanel((p) => { localStorage.setItem('lb.panel', String(!p)); return !p })
  }
  // Lying over the chat, the panel makes way for what a step leads to.
  useEffect(() => {
    if (!overlay) return
    const aside = () => setPeek(false)
    addEventListener('lb:jump', aside)
    return () => removeEventListener('lb:jump', aside)
  }, [overlay])
  // Queued text handed back to the message box, once per hand back: not on every live update, and
  // not again when the room is opened later.
  const back = data?.live.back
  const returned = useMemo(() => (back && given.get(id) !== back.n ? back : undefined), [id, back?.n])
  // The main process forgets it once a window has it, so no new window or reload offers it again.
  useEffect(() => { if (returned) { given.set(id, returned.n); desk.call('room:took', id, returned.n).catch(() => {}) } }, [id, returned])
  const attached = useMemo(() => (data?.events ?? []).flatMap((e) => (e.kind === 'you' ? e.files ?? [] : [])), [data?.events])
  if (!data) return failed
    ? (
      <div className="room loading">
        <div className="roomfail">
          <p>This room could not be opened. It may have been deleted, or its file could not be read.</p>
          <button className="btn small quiet" onClick={() => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'new' } }))}>Back to New room</button>
        </div>
      </div>
    )
    : <div className="room loading"><Loader size={14} /></div>
  const { events, live } = data
  // Two ids of one login are one crewmate here.
  const mates = crewOf(data.meta.crew, agents)
  const meta = mates.join() === data.meta.crew.join() ? data.meta : { ...data.meta, crew: mates }
  const busy = !stopping && (turning > 0 || live.runs.length > 0)
  const actions: Actions = {
    decide: (ref, i, words) => desk.call('room:decide', id, ref, i, access, words),
    pick: (a, who) => desk.call('room:pick', id, a, who),
    answer: (run, a) => desk.call('run:answer', run, a),
    kill: (run) => desk.call('run:kill', run),
    pin: (ev) => { desk.call('room:pin', id, ev); say('Pinned to shared memory') },
    ask: (text, about) => desk.call('room:send', id, text, access, false, undefined, false, about),
    fork: async (ev) => { const copy = await desk.call('room:fork', id, ev); if (copy) open(copy.id) },
    checkpoint: (ev) => !!meta.checkpoints?.some((c) => c.event === ev),
    unsaved: (ev) => meta.unsaved?.find((c) => c.event === ev)?.why,
    changed: async (ev) => (await desk.call('room:changed', id, ev).catch(() => [])) ?? [],
    rewind: async (target) => {
      try {
        const r = await desk.call('room:rewind', id, target)
        say(target.ref ? 'Rewind undone' : `Folder rewound${r?.removed ? `, ${r.removed} new file${r.removed > 1 ? 's' : ''} removed` : ''}`)
      } catch (e) { say(reason(e)) }
    },
    review: (ev) => setReview(ev),
    edit: (ev) => {
      const e = events.find((x) => x.id === ev)
      if (e?.kind !== 'you') return
      const n = Date.now()
      const text = e.files?.length && e.text === FILES_ONLY ? '' : e.text
      setReplacing({ id: ev, n, title: text.replace(/\s+/g, ' ').trim().slice(0, 70) || 'the files you sent', text, files: e.files, fresh: actions.checkpoint(ev), changed: null })
      if (actions.checkpoint(ev)) actions.changed(ev).then((l) => setReplacing((r) => (r?.n === n ? { ...r, changed: l.length } : r)))
    },
    takeBack: (queued) => desk.call('room:takeback', id, queued),
  }


  latest.current = actions
  const queue = { now: (q: string) => desk.call('room:sendnow', id, q), edit: actions.takeBack, drop: (q: string) => {
    const gone = live.queued?.find((x) => x.id === q)
    const done = desk.call('room:unqueue', id, q)
    // The text is in no history, so Undo sends it again: it queues if the crew is still busy.
    if (gone) say('Removed from the queue', { label: 'Undo', run: () => { desk.call('room:send', id, gone.text, gone.access ?? access, arena, gone.files).catch((e: unknown) => say(reason(e))) } })
    return done
  } }
  const reviewed = review ? events.find((e) => e.id === review) : undefined
  // The notes on files that wait go with the message, and leave once it is on its way.
  const send = (text: string, files?: string[]) => { const w = withNotes(id, text); const p = withPointed(id, w.text); return desk.call('room:send', id, p.text, access, arena, files).then((r: unknown) => { w.sent(); p.sent(); return r }) }
  // The box is free again at once; the message it replaces stays marked until it has left.
  const redo = (text: string, files: string[] | undefined, restore: boolean) => {
    const was = replacing!
    setReplacing(undefined)
    setLeaving(was.id)
    desk.call('room:redo', id, was.id, text, access, { files, arena, restore }).then((r: { after: number; undo: string }) => {
      const undo = () => { desk.call('room:unredo', id, r.undo).then((ok: boolean) => { if (!ok) say('Too late to undo: the chat has moved on') }, (e: unknown) => say(reason(e), { label: 'Undo', run: undo })) }
      // Once the chat is still again, so there is one thing to watch at a time.
      void drained.current.then(() => say(r.after ? `Message changed, ${r.after} later message${r.after > 1 ? 's' : ''} removed` : 'Message changed', { label: 'Undo', run: undo }))
    }, (e) => {
      say(reason(e))
      const typed = text === FILES_ONLY ? '' : text
      // Left for another room meanwhile: what was typed goes into this one's message box, which may
      // be open again already.
      if (!here.current) return void desk.call('room:tobox', id, typed, files)
      // Back in the box as it was sent, to try again.
      setLeaving(undefined)
      setReplacing({ ...was, n: Date.now(), text: typed, files })
    })
  }
  const aside = (question: string) => desk.call('aside:ask', id, question).then((sid: string) => beside.show(sid), (e) => say(reason(e)))
  const sendNow = (text: string, files?: string[]) => { const w = withNotes(id, text); const p = withPointed(id, w.text); return desk.call('room:send', id, p.text, access, arena, files, true).then((r: unknown) => { w.sent(); p.sent(); return r }) }
  // While Wolfpack checks what an agent claimed, it is the one at work.
  const working = live.active ? agentOf(live.active, agents).short : live.runs.some(checkingItself) ? 'Wolfpack' : ''
  const open_ = live.asking?.length ? events.find((e) => e.id === live.asking![0]) : undefined
  const asking = open_?.kind === 'decide' && open_.question ? agentOf(open_.question.who, agents).short : ''
  const askingAt = open_?.kind === 'decide' ? standing(open_.question) : ''
  const pick = async () => { const p = await desk.call('pick'); if (p) desk.call('room:workspace', id, p) }
  const shown = replay === null ? events : events.slice(0, replay)

  return (
    <Folder.Provider value={meta.workspace}><Attached.Provider value={attached}>
    <Here.Provider value={id}><Side.Provider value={beside.show}>
    <div ref={sides.ref} data-talks={talks ? sides.way : undefined} className={`room${panel && !overlay ? ' withdetails' : ''}${overlay ? ' narrow' : ''}${overlay && panel ? ' peeking' : ''}${stopping ? ' stopping' : ''}`}
      onKeyDown={(e) => { if (e.key === 'Escape' && overlay && peek && !e.defaultPrevented) { e.preventDefault(); setPeek(false) } }}>
      <section className={`convo${over ? ' over' : ''}`} inert={talks > 0 && sides.way === 'cover'}
        // A file dropped anywhere in the room lands in the message box.
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
        onDrop={(e) => { setOver(false); if (!e.dataTransfer.files.length || (e.target as HTMLElement).closest('.composer')) return; e.preventDefault(); dispatchEvent(new CustomEvent('lb:files', { detail: e.dataTransfer.files })) }}>
        {/* The room's name and tools sit in the window's top bar, so the conversation starts right under it. */}
        {slot && createPortal(
          <div className="roomhead">
            <Title name={meta.name} rename={(n) => desk.call('room:rename', id, n)} />
            {meta.forkedFrom && <button className="tag" title={meta.forkedFrom.edit ? 'Open the chat as it was before the change' : 'Open the room this was forked from'} onClick={() => open(meta.forkedFrom!.room)}>{meta.forkedFrom.edit ? 'edited' : 'fork'}</button>}
            {meta.pack === 'workshop' && <WorkshopBar busy={busy} say={say} />}
            <GitBar room={id} workspace={meta.workspace} copy={meta.copy} say={say} />
            <KindButtons c={kind} />
            <TerminalButton room={id} />
            <RunMenu room={id} folder={meta.workspace} say={say} />
            <span className="spacer" />
            <button className="ghostbtn mono" onClick={pick} title={'Folder: ' + meta.workspace} aria-label={'Change folder, now ' + tail(meta.workspace)}><IconFolder /><span>{tail(meta.workspace)}</span></button>
            <RoomMenu id={id} meta={meta} events={events} canReplay={events.length > 1} replay={() => setReplay(0)} open={open} say={say} setUp={() => actions.ask('/setup')} />
            {subs.length > 0 && replay === null && <SubsButton working={subs.filter((s) => s.state === 'running').length} on={talks > 0} toggle={beside.toggle} />}
            <button className={`iconbtn${panel ? ' on' : ''}`} onClick={togglePanel} aria-label="Room panel" aria-pressed={panel} title={`Room panel (${mod}\\)`}><IconPanel /></button>
          </div>, slot)}
        {replay !== null && (
          <div className="replaybar">
            <span className="dot" />Replaying<code>{Math.min(replay, events.length)} / {events.length}</code>
            <span className="spacer" />
            <button className="btn small quiet" onClick={() => setReplay(null)}>Stop</button>
          </div>
        )}
        {meta.pack === 'workshop' && replay === null && <WorkshopStrip room={id} say={say} />}
        {replay === null && !working && meta.cut && <CutShort room={id} meta={meta} who={agents.find((a) => a.id === meta.cut?.who)?.short ?? 'An agent'} say={say} />}
        {replay === null && <GitStrip room={id} meta={meta} say={say} />}
        {replay === null && <Announcer key={`announce:${id}`} events={events} live={live} agents={agents} />}
        <Transcript key={id} room={id} events={shown} live={replay === null ? live : null} agents={agents} actions={stable} focus={focus} empty={!events.length} suggest={() => void send('Look around this folder and tell me in a few lines what is in it.')} />
        <div className="dock">
          {replay === null && <Silent room={id} live={live} agents={agents} />}
          {replay === null && <QueueTray list={live.queued ?? []} working={working} busy={busy} act={queue} />}
          <NoteChips room={id} />
          <CanvasChip room={id} />
          <Composer
            crew={meta.crew} setCrew={(c) => desk.call('room:crew', id, c)} onSend={send} onSendNow={sendNow} working={working} asking={asking} askingAt={askingAt} queued={live.queued?.length ?? 0} access={access} setAccess={setAccess}
            replacing={replacing} onRedo={redo} onLeave={() => setReplacing(undefined)} onAside={aside} onSetup={() => actions.ask('/setup')}
            busy={busy} onStop={stop} arena={arena} setArena={setArena} studio={!!meta.studio} setStudio={(on) => desk.call('room:studio', id, on)} opt={!!meta.optimize} setOpt={(on) => desk.call('room:optimize', id, on)} pack={meta.pack} folder={meta.workspace} draft={returned} room={id}
            placeholder={meta.crew.length > 1 ? 'Message the room. @ asks one agent, / runs a skill, ! runs a command.' : 'Message the room. / runs a skill, ! runs a command.'}
          />
        </div>
        <TerminalDrawer room={id} folder={meta.workspace} say={say} />
      </section>
      {talks > 0 && <Besides c={kind} sides={sides} />}
      {panel && overlay && <div className="panelveil" aria-hidden="true" onPointerDown={() => setPeek(false)} />}
      {panel && <Panel meta={meta} events={events} live={live} agents={agents} subs={replay === null ? subs : []} opened={beside.list.map((s) => s.id)} />}
      {review && (
        <Changes room={id} event={review} title={reviewed?.kind === 'you' ? reviewed.text.split('\n')[0].slice(0, 80) : 'this message'}
          close={() => setReview(null)} rewind={() => actions.rewind({ event: review })} />
      )}
      {committing && <CommitSheet room={id} only={committing.only} close={() => setCommitting(null)} say={say} />}
    </div>
    </Side.Provider></Here.Provider>
    </Attached.Provider></Folder.Provider>
  )
}

// Shows and hides the chats of subagents, and says how many are at work.
function SubsButton({ working, on, toggle }: { working: number; on: boolean; toggle: () => void }) {
  const label = `${on ? 'Hide' : 'Show'} the subagents’ chats${working ? `, ${working} at work` : ''}`
  return <button className={`iconbtn subsbtn${on ? ' on' : ''}`} onClick={toggle} aria-label={label} aria-pressed={on} title={label}><IconBranches />{working > 0 && <small>{working}</small>}</button>
}

type Lefts = { column: number }
// Where the chat column is before and after the panel moves it.
const lefts = (): Lefts | null => {
  const column = document.querySelector('.convo .column')
  return column ? { column: column.getBoundingClientRect().left } : null
}

// A place another part of the window keeps for this view, found once it is on the page.
function useSlot(id: string) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => setSlot(document.getElementById(id)), [id])
  return slot
}

function Title({ name, rename }: { name: string; rename: (n: string) => void }) {
  const [editing, setEditing] = useState(false)
  // The room menu's Rename opens the same inline field as a double click.
  useEffect(() => { const on = () => setEditing(true); addEventListener('lb:rename', on); return () => removeEventListener('lb:rename', on) }, [])
  const [value, setValue] = useState(name)
  useEffect(() => setValue(name), [name])
  // Enter or Esc unmounts the field, and the blur that follows must not save a second time.
  const closed = useRef(false)
  useEffect(() => { if (editing) closed.current = false }, [editing])
  if (!editing) return <h1 onDoubleClick={() => setEditing(true)} title="Double click to rename">{name}</h1>
  const done = (save: boolean) => {
    if (closed.current) return
    closed.current = true
    if (save && value.trim() && value.trim() !== name) rename(value.trim())
    setValue(name)
    setEditing(false)
  }
  return (
    <input className="titleedit" autoFocus value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => done(true)}
      onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.preventDefault(); done(false) } }} />
  )
}

function RoomMenu({ id, meta, events, canReplay, replay, open, say, setUp }: { id: string; meta: RoomMeta; events: Event[]; canReplay: boolean; replay: () => void; open: (r: string) => void; say: Tell; setUp: () => void }) {
  const agents = useApp((s) => s.agents)
  return (
    <Menu bare label="Room actions" button={<IconMore />} className="right">
      {(close) => (
        <>
          {/* In the smallest window these leave the top bar and are found here. */}
          <button className="item narrowonly" onClick={() => { close(); openTile(id, 'files') }}><span className="grow"><b>Files</b><span>The room's folder beside the chat ({mod}E)</span></span></button>
          <button className="item narrowonly" onClick={() => { close(); openTile(id, 'canvas') }}><span className="grow"><b>Canvas</b><span>What agents draw, beside the chat</span></span></button>
          <button className="item narrowonly" onClick={() => { close(); dispatchEvent(new CustomEvent('lb:term', { detail: { do: 'toggle' } })) }}><span className="grow"><b>Terminal</b><span>Shells in the room's folder ({mod}J)</span></span></button>
          {/* Below 1100 px the top bar keeps its width for the room's name: these two leave it and are found here. */}
          <button className="item midonly" onClick={() => { close(); document.querySelector<HTMLButtonElement>('.navmode')?.click() }}><span className="grow"><b>{document.documentElement.dataset.theme === 'light' ? 'Switch to night' : 'Switch to day'}</b><span>Appearance</span></span></button>
          <button className="item midonly" onClick={() => { close(); document.querySelector<HTMLButtonElement>('.navkeys')?.click() }}><span className="grow"><b>Keyboard shortcuts</b><span>F1</span></span></button>
          <button className="item" disabled={!canReplay} onClick={() => { replay(); close() }}>
            <span className="grow"><b>Replay</b><span>Watch the room happen again, faster</span></span>
          </button>
          <button className="item" onClick={async () => { close(); const s = await desk.call('room:skill', id); say(s ? `Saved “${s.name}” as a skill. Type / in any composer to use it.` : 'Nothing to learn from yet') }}>
            <span className="grow"><b>Save as skill</b><span>Keep the brief and the steps that worked</span></span>
          </button>
          <button className="item" onClick={async () => { close(); const c = await desk.call('room:fork', id, ''); if (c) open(c.id) }}>
            <span className="grow"><b>Fork room</b><span>Try another direction, keep this one as it is</span></span>
          </button>
          <button className="item" onClick={() => { close(); dispatchEvent(new Event('lb:rename')) }}>
            <span className="grow"><b>Rename</b><span>{meta.name}</span></span>
          </button>
          <button className={`item${meta.pinned ? ' checked' : ''}`} onClick={() => { desk.call('room:mark', id, { pinned: !meta.pinned }); close(); say(meta.pinned ? 'Unpinned' : 'Pinned to the top of your rooms') }}>
            <span className="grow"><b>{meta.pinned ? 'Unpin' : 'Pin to top'}</b><span>Keep it above the rest of your rooms</span></span>
            {meta.pinned && <i className="check" />}
          </button>
          <button className="item" onClick={() => { close(); askLater(id) }}>
            <span className="grow"><b>{meta.later && meta.later > Date.now() ? 'Later, change' : 'Later'}</b><span>{meta.later && meta.later > Date.now() ? `Out of the list until ${whenText(meta.later)}` : 'Out of the list until you want it back'}</span></span>
          </button>
          <button className="item" onClick={() => { desk.call('room:mark', id, { unread: !unseen(meta) }); close(); say(unseen(meta) ? 'Marked as read' : 'Marked as unread') }}>
            <span className="grow"><b>{unseen(meta) ? 'Mark as read' : 'Mark as unread'}</b><span>Show it in the list until you open it again</span></span>
          </button>
          <button className={`item${meta.muted ? ' checked' : ''}`} onClick={() => { desk.call('room:mark', id, { muted: !meta.muted }); close(); say(meta.muted ? 'Unmuted' : 'Muted. The list still shows what it does.') }}>
            <span className="grow"><b>{meta.muted ? 'Unmute room' : 'Mute room'}</b><span>{meta.muted ? 'Banners, sound, the badge and the phone again' : 'No banner, sound, badge or phone message; the list still shows it'}</span></span>
            {meta.muted && <i className="check" />}
          </button>
          <button className="item" onClick={() => { desk.call('room:mark', id, { archived: !meta.archived }); close(); if (meta.archived) say('Back in your rooms'); else say('Archived. Find it under Archived in the sidebar.', { label: 'Undo', run: () => { desk.call('room:mark', id, { archived: false }) } }) }}>
            <span className="grow"><b>{meta.archived ? 'Unarchive' : 'Archive'}</b><span>{meta.archived ? 'Bring it back to your rooms' : 'Out of the list, nothing deleted'}</span></span>
          </button>
          <button className="item" onClick={() => { close(); setUp() }}>
            <span className="grow"><b>Set up this project</b><span>Hooks, skills, tools and more that fit this folder</span></span>
          </button>
          <button className="item" onClick={() => { desk.call('reveal', meta.workspace); close() }}>
            <span className="grow"><b>Open folder</b><span>{short(meta.workspace)}</span></span>
          </button>
          <button className="item" onClick={() => { close(); openPhone(id) }}>
            <span className="grow"><b>Open on your phone</b><span>Scan a code and carry on there</span></span>
          </button>
          <InitGitItem room={id} workspace={meta.workspace} say={say} done={close} />
          <div className="sep" />
          <button className="item" onClick={async () => { close(); if (await desk.call('room:export', id, 'html')) say('Replay saved. It holds the whole room, so read it before you share it.') }}>
            <span className="grow"><b>Share as a replay</b><span>One file anyone can open and play back</span></span>
          </button>
          <button className="item" onClick={() => { close(); roomCard(meta, events, agents, say) }}>
            <span className="grow"><b>Share as image</b><span>One card for X: the crew, the handoffs, what was proved</span></span>
          </button>
          <button className="item" onClick={async () => { close(); if (await desk.call('room:export', id, 'md')) say('Saved as Markdown') }}>
            <span className="grow"><b>Export as Markdown</b><span>The conversation as plain text</span></span>
          </button>
          <button className={`item${meta.project ? ' checked' : ''}`} onClick={async () => {
            close()
            try {
              const written: string[] = await desk.call('room:project', id, !meta.project)
              say(meta.project ? 'Stopped writing memory to the project' : `Room memory is now kept in ${written.join(', ')}`)
            } catch (e) { say(reason(e)) }
          }}>
            <span className="grow"><b>{meta.project ? 'Stop writing to AGENTS.md' : 'Keep memory in AGENTS.md'}</b><span>{meta.project ? 'Removes the section Wolfpack added' : 'So the same agents know it outside Wolfpack too'}</span></span>
            {meta.project && <i className="check" />}
          </button>
          <div className="sep" />
          <DeleteRoomItem room={id} done={close} say={say} open={open} />
        </>
      )}
    </Menu>
  )
}

// The saved event a live row turns into when its turn ends. Rooms from before an event said which
// turn it came out of go by who spoke and when.
const replaces = (e: Event, t: LiveTurn) => ((e.kind === 'say' || e.kind === 'hands') && e.turn ? e.turn === t.id : e.at >= t.started && (e.kind === 'say' ? e.who === t.who : e.kind === 'hands' ? e.to === t.who && e.via !== 'cli' : e.kind === 'image' && !!t.image && e.by === t.who))

// The transcript is a timeline. Agent turns hang off a thin thread in the gutter so a chain of
// handoffs reads as one piece of work; your messages sit on the right and break the thread.
function Transcript({ room, events, live, agents, actions, focus, empty, suggest }: { room: string; events: Event[]; live: Live | null; agents: AgentInfo[]; actions: Actions; focus?: string; empty: boolean; suggest: () => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const working = !!live?.turns.length || !!live?.runs.length || !!live?.hunt
  const { box, column, flow, stick, away, follow, begin, stay, folding, scrolled } = useFollow(working)
  const [finding, setFinding] = useState(false)
  // A long room opens with its last turns drawn; a search draws them all.
  const early = useEarlier(events, finding, box, flow, working)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f' || e.defaultPrevented || document.querySelector('.scrim')) return
      e.preventDefault()
      // Pressed again while open, it goes back to the field with the words selected.
      if (finding) dispatchEvent(new Event('lb:find'))
      else { early.hold(); setFinding(true) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [finding])
  // The card of what fits a project, while it is the last thing in the room: there is more of it than
  // fits in the view, so the room opens on its start the first time it is seen.
  const newest = events.at(-1)
  const card = newest?.kind === 'note' && newest.setup ? newest.id : undefined
  // Opening a room lands at its end at once, and one left further up opens on the same words.
  const opened = useRef(false)
  const back = useRef<Place | undefined>(undefined)
  useLayoutEffect(() => {
    if (!events.length || opened.current) return
    opened.current = true
    const left = focus ? undefined : placeOf(room) ?? (card && !seenCard(card) ? { id: card, at: 44 } : undefined)
    if (!left || !events.some((e) => e.id === left.id)) return flow.current?.jump()
    back.current = left
    stick.current = false
    early.reach(left.id)
  }, [events.length > 0])
  // That message may only be drawn with the next render.
  const holding = useRef<() => void>(undefined)
  useLayoutEffect(() => {
    const left = back.current
    if (!left || !early.reach(left.id)) return
    back.current = undefined
    const row = box.current!.querySelector<HTMLElement>(`.column > [data-id="${left.id}"]`)
    if (row) holding.current = holdPlace(box.current!, row, left.at, stay)
    // Not drawn as a row after all: the end, followed.
    else { stick.current = true; flow.current?.jump() }
  }, [events.length > 0, early.at])
  // Leaving notes the place; not while it is still being looked for, which would lose it.
  useLayoutEffect(() => () => {
    holding.current?.()
    if (opened.current && !back.current && box.current) keepPlace(room, box.current, stick.current)
  }, [])
  // A message the person just sent is where they want to be, wherever they had scrolled to.
  const mine = events.findLast((e) => e.kind === 'you' && !e.from && !e.inside)?.id
  const sentBefore = useRef(mine)
  useLayoutEffect(() => {
    if (mine && mine !== sentBefore.current && opened.current) follow()
    sentBefore.current = mine
  }, [mine])
  const cardBefore = useRef(card)
  useLayoutEffect(() => {
    if (card && card !== cardBefore.current && stick.current) begin(box.current!.querySelector(`[data-id="${card}"]`))
    cardBefore.current = card
  }, [card])
  const seen = useRef(new Map<string, LiveTurn>())
  for (const t of live?.turns ?? []) seen.current.set(t.id, t)
  // The live turn each saved event came out of. The row that showed the turn carries on as the
  // event under the same key, so nothing is drawn a second time when a turn ends.
  const born = useRef(new Map<string, string>())
  const turnOf = (e: Event) => {
    const known = born.current.get(e.id)
    if (known !== undefined) return known || undefined
    const taken = new Set(born.current.values())
    const t = [...seen.current.values()].find((t) => !taken.has(t.id) && replaces(e, t))
    born.current.set(e.id, t?.id ?? '')
    return t?.id
  }
  // far: the rows on the way were only just drawn, and more may come above it; a smooth scroll would
  // be broken off by them, so the view goes there at once.
  const land = (el?: Element | null, far = false) => {
    if (!el) return
    stick.current = false
    el.scrollIntoView({ block: 'center', behavior: far || still() ? 'auto' : 'smooth' })
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 1600)
  }
  // A message that is not drawn yet is drawn first, from where its turn starts, and gone to then.
  const reach = useRef(early.reach)
  reach.current = early.reach
  const after = useRef<((far: boolean) => void) | null>(null)
  const reachThen = (id: string, go: (far: boolean) => void) => { if (reach.current(id)) go(false); else after.current = go }
  useLayoutEffect(() => {
    const go = after.current
    after.current = null
    // Once glide has taken in the rows that came: until then the view is still at the end, which
    // would have it follow the end again and take the view back there.
    if (go) requestAnimationFrame(() => requestAnimationFrame(() => go(true)))
  }, [early.at])
  useEffect(() => { if (focus) reachThen(focus, (far) => land(box.current?.querySelector(`[data-id="${focus}"]`), far)) }, [focus, events.length > 0])
  // To where a step of the plan was done: the work its turn did last before that, else the message.
  // A step still being worked on is at the end.
  const told = useRef({ events, live })
  told.current = { events, live }
  useEffect(() => {
    const jump = (e: globalThis.Event) => {
      const { id, at = 0 } = (e as CustomEvent<{ id?: string; at?: number }>).detail
      const said = told.current.events.find((x) => x.id === id)
      const began = said && (said.kind === 'say' || said.kind === 'hands') ? said.began : told.current.live?.turns.find((t) => t.id === id)?.started
      if (!id) return follow()
      reachThen(id, (far) => {
        const work = began ? [...box.current?.querySelectorAll('[data-at]') ?? []].filter((x) => { const t = Number(x.getAttribute('data-at')); return t >= began && t <= at }).pop() : undefined
        land(work ?? box.current?.querySelector(`[data-id="${id}"]`), far)
      })
    }
    addEventListener('lb:jump', jump)
    return () => removeEventListener('lb:jump', jump)
  }, [])

  const chosen = useMemo(() => new Map(events.flatMap((e) => (e.kind === 'chose' ? [[e.ref, e] as const] : []))), [events])
  const held = useSame(live?.asking)
  // Questions asked together are drawn as one card, where the first of them stands.
  const sets = useMemo(() => {
    const out = new Map<string, Decide[]>()
    for (const e of events) if (e.kind === 'decide' && e.question?.group) out.set(e.question.group, [...(out.get(e.question.group) ?? []), e])
    return out
  }, [events])
  // How each message's unproved claims stand: the offer to check, and what a check has found.
  const checking = useSame(live?.runs.flatMap((r) => (r.checks && r.state === 'running' ? [{ command: r.command, checks: r.checks }] : [])) ?? [])
  const checks = useMemo(() => checksOf(events, checking), [events, checking])
  const picks = useMemo(() => new Map(events.flatMap((e) => (e.kind === 'pick' ? [[e.arena, e.who] as const] : []))), [events])
  const priors = useMemo(() => plansBefore(events), [events])
  const current = useMemo(() => plan(events), [events])
  // Every live update makes a new list; rows only draw again when a step in it has changed.
  const going = useSame(useMemo(() => planOn(current, liveEvents(live ?? undefined)), [current, live]))
  // A plan set through a tool has no list in the chat to hand over, so it goes to the panel at once.
  const set = live?.turns.find((t) => t.steps?.length)?.steps!.slice(0, 2).map((s) => s.text).join('\n')
  useEffect(() => { if (set) handOver() }, [set])
  const turns = live?.turns ?? []
  const landed = (t: LiveTurn) => events.some((e) => replaces(e, t))
  // Help a turn called for while it ran is shown inside that turn, where it was asked for. A
  // crewmate still at it takes that place from its first moment, so nothing moves when what it
  // says is saved.
  const hosts = new Set<string>([...events.flatMap((e) => (e.kind === 'say' && e.turn ? [e.turn] : [])), ...turns.map((t) => t.id)])
  const helped = new Map<string, Event[]>()
  for (const e of events) if (e.inside && hosts.has(e.inside.turn)) helped.set(e.inside.turn, [...(helped.get(e.inside.turn) ?? []), e])
  const helping = new Map<string, LiveTurn[]>()
  for (const x of turns) if (x.inside && hosts.has(x.inside.turn) && !landed(x)) helping.set(x.inside.turn, [...(helping.get(x.inside.turn) ?? []), x])
  const nested = new Set([...helping.values()].flat().map((x) => x.id))
  // A search for skills has one card: the live one, until what it found is saved in its place.
  const hunts = events.flatMap((e) => (e.kind === 'note' && e.hunt ? [e.hunt.id] : []))
  const looking = live?.hunt && !hunts.includes(live.hunt.id) ? live.hunt : undefined
  const caller = looking && turns.find((t) => t.id === looking.inside?.turn && !landed(t))?.id
  const folder = useContext(Folder)
  const sent = useContext(Attached)
  const put = useRef(new WeakMap<Event, { n: number; sent: string[]; parts: Laid<Event>[] }>())

  const shared = { agents, actions, plan: going, checks }
  const hunting = (h: Hunt, id?: string) => (
    <Ev key={h.id} id={id} mark={<Mark seed="wolfpack" size={16} active={!id} />} still={!!id} who="Wolfpack">
      <HuntCard hunt={h} agents={agents} room={room} latest={h.id === (looking?.id ?? hunts.at(-1))} ask={(text) => actions.ask(text, h.id)} />
    </Ev>
  )
  const fits = events.flatMap((e) => (e.kind === 'note' && e.setup ? [e.id] : []))
  const row = (e: Event, still: boolean) => {
    if (e.kind === 'note' && e.hunt) return hunting(e.hunt, e.id)
    if (e.kind === 'note' && e.setup) return <Ev key={e.id} id={e.id} mark={<Mark seed="wolfpack" size={16} />} still={still} who="Wolfpack"><SetupCard facts={e.setup} room={room} id={e.id} latest={e.id === fits.at(-1)} ask={actions.ask} /></Ev>
    if (e.kind === 'hands') return <Hands key={turnOf(e) ?? e.id} e={e} prior={priors.get(e.id)} {...shared} />
    // The report of a crewmate brought in for a piece of work.
    if (e.kind === 'say') return <Turn key={turnOf(e) ?? e.id} who={e.who} e={e} grouped={false} prior={priors.get(e.id)} {...shared} />
    const set = e.kind === 'decide' && e.question?.group ? sets.get(e.question.group) : undefined
    return <Settled.Provider key={e.id} value={still}><Row e={e} agents={agents} actions={actions} chosen={chosen} held={held} set={set} kept={e.kind === 'you' && actions.checkpoint(e.id)} why={e.kind === 'you' ? actions.unsaved(e.id) : undefined} /></Settled.Provider>
  }
  const lead = (t: LiveTurn) => (live!.active === t.who ? live!.doing : '')
  // Someone still at work, for the turn that asked them or on their own.
  const atWork = (x: LiveTurn) => (x.image ? <Drawing key={x.id} t={x} agents={agents} />
    : x.kind === 'hands' ? <Hands key={x.id} t={x} doing={lead(x)} prior={current} {...shared} />
      : <Turn key={x.id} who={x.who} t={x} grouped={false} doing={lead(x)} prior={current} {...shared} />)
  // A turn drawn around the help it called for: the words and steps before it, the help, then what
  // followed. The first piece carries the name, the last one the outcome and the message tools.
  const around = <H,>(key: string, who: string, parts: Laid<H>[], draw: (h: H) => ReactNode, grouped: boolean, still: boolean, o: { e?: Say; t?: LiveTurn; helper?: AgentInfo }) => {
    let n = 0
    let piece: Laid[] = []
    const flush = (last: boolean) => {
      // A slice between two cards that holds only steps nobody is shown gets no row of its own.
      if (n && !last && piece.every((p) => p.t === 'acts' && !p.pics.length && p.acts.every(silent))) return
      rows.push(<Turn key={`${key}:${n}`} who={who} e={o.e} t={last ? o.t : undefined} parts={piece} first={!n} last={last} grouped={!n && grouped} still={still && !last} doing={last && o.t ? lead(o.t) : ''} helper={last ? o.helper : undefined} {...shared} />)
    }
    for (const p of parts) {
      if (p.t !== 'help') { piece.push(p); continue }
      flush(false)
      rows.push(draw(p.help))
      n++
      piece = []
    }
    flush(true)
  }
  // A command the person was asked about has a card of its own, so it is not listed as a step too.
  const beside = <H,>(parts: Part<H>[], list: Event[]) => {
    const ran = list.flatMap((e) => (e.kind === 'run' ? [e.command] : []))
    if (!ran.length) return parts
    return parts.flatMap((p): Part<H>[] => {
      if (p.t !== 'acts') return [p]
      const acts = p.acts.filter((a) => { const i = a.t === 'cmd' ? ran.indexOf(a.command) : -1; if (i >= 0) ran.splice(i, 1); return i < 0 })
      return acts.length ? [{ ...p, acts }] : []
    })
  }
  // Rows are drawn again with every word an agent writes; a finished turn is only put together once.
  const woven = (e: Say, list: Event[]) => {
    const had = put.current.get(e)
    if (had?.n === list.length && had.sent === sent) return had.parts
    const parts = lay(beside(timeline(e.text, e.acts, helpIn(e, list)), list), { folder, sent, prior: priors.get(e.id), who: e.who })
    put.current.set(e, { n: list.length, sent, parts })
    return parts
  }
  const arenas = new Set<string>()
  const rows: ReactNode[] = []
  let last = ''
  for (const e of events.slice(early.at)) {
    if (e.inside && hosts.has(e.inside.turn)) continue
    if (e.kind === 'say' && e.arena) {
      if (arenas.has(e.arena)) continue
      arenas.add(e.arena)
      const done = events.filter((x): x is Say => x.kind === 'say' && x.arena === e.arena)
      const going = turns.filter((t) => t.arena === e.arena)
      rows.push(<Arena key={`arena:${e.arena}`} id={e.arena} done={done} going={going} picked={picks.get(e.arena)} agents={agents} pick={actions.pick} />)
      last = ''
      continue
    }
    if (e.kind === 'say') {
      const from = turnOf(e)
      const key = from ?? e.id
      const list = e.turn ? helped.get(e.turn) : undefined
      if (list) around(key, e.who, woven(e, list), (h) => row(h, !!turnOf(h)), last === e.who, !!from, { e })
      else rows.push(<Turn key={`${key}:0`} who={e.who} e={e} grouped={last === e.who} prior={priors.get(e.id)} {...shared} />)
      last = e.who
      continue
    }
    // A check that passed is told by the mark on the message it was run for.
    if (isCheck(e) || quietRun(e)) continue
    rows.push(row(e, !!turnOf(e)))
    last = e.kind
  }
  for (const t of turns) {
    if (landed(t) || nested.has(t.id)) continue
    if (t.arena) {
      if (!arenas.has(t.arena)) { arenas.add(t.arena); rows.push(<Arena key={`arena:${t.arena}`} id={t.arena} done={[]} going={turns.filter((x) => x.arena === t.arena)} agents={agents} pick={actions.pick} />) }
      continue
    }
    if (t.image || t.kind === 'hands' || t.inside) { rows.push(atWork(t)); last = t.who; continue }
    const list = helped.get(t.id) ?? []
    const now = helping.get(t.id) ?? []
    const helps = [...helpIn(undefined, list).map((h) => ({ ...h, help: row(h.help, !!turnOf(h.help)) })), ...now.map((x) => ({ ...x.inside!, help: atWork(x) })), ...(looking && caller === t.id ? [{ ...looking.inside!, help: hunting(looking) }] : [])]
    around(t.id, t.who, lay(saying(beside(timeline(t.text, t.acts, helps), list)), { folder, sent, prior: current, who: t.who }), (h) => h, last === t.who, true, { t, helper: now[0] ? agentOf(now[0].who, agents) : caller === t.id ? CREW : undefined })
    last = t.who
  }
  if (looking && !caller) rows.push(hunting(looking))
  // /setup is still looking through the folder, which takes a moment in a large one.
  if (newest?.kind === 'you' && newest.setup && live?.doing) rows.push(<Ev key={`fit:${newest.id}`} mark={<Mark seed="wolfpack" size={16} active />} className="fitting"><span className="shimmer">{live.doing}</span></Ev>)
  // Only the first command waiting for an answer takes the keyboard, so one key never answers two.
  const first = live?.runs.find((r) => r.state === 'asking')?.id
  for (const r of live?.runs ?? []) rows.push(<Ev key={r.id} mark={null} className="evrun"><RunBlock run={r} answer={actions.answer} kill={actions.kill} keys={r.id === first} /></Ev>)
  // Messages sent while the room was busy wait in the tray over the message box, not here: the
  // transcript only ever shows what the crew has actually been asked.

  return (
    <div className={`transwrap${finding ? ' finding' : ''}`} ref={wrap}>
    {finding && <Find box={box} close={() => setFinding(false)} moving={() => { stick.current = false }} />}
    <Quote wrap={wrap} />
    <Marks box={box} column={column} events={events} />
    <div className="transcript" ref={box} role="log" aria-label="Conversation" aria-live="off" tabIndex={0} data-fade="24 32" onClickCapture={folding} onScroll={scrolled}>
      <div className="column" ref={column} data-pictures>
        {early.at > 0 && <Earlier box={box} at={early.at} more={early.more} />}
        {empty && !working && <div className="roomempty"><p>Say what you need and the crew takes it from there.</p><button type="button" className="btn small quiet" onClick={suggest}>Or have them look around this folder</button></div>}
        {rows}
        <div className="tail" />
      </div>
    </div>
    <ToLatest on={away} who={working && live?.active ? agentOf(live.active, agents) : undefined} doing={working ? live?.doing || 'Follow the work' : 'Latest'}
      go={follow} />
    </div>
  )
}

const Settled = createContext(false)
// Whom an agent waits for while it has everybody out looking for skills.
const CREW: AgentInfo = { ...agentOf('wolfpack'), short: 'the crew' }

// who: the name a quote from this row is given.
function Ev({ mark, grouped = false, className = '', id, still = false, who, children }: { mark: ReactNode; grouped?: boolean; className?: string; id?: string; still?: boolean; who?: string; children: ReactNode }) {
  const settled = useContext(Settled) || still
  return (
    <div className={`ev ${className}${grouped ? ' grouped' : ''}${settled ? ' settled' : ''}`} data-id={id} data-who={who}>
      <div className="gut">{!grouped && mark}</div>
      <div className="evbody">{children}</div>
    </div>
  )
}

function wallText(e: Extract<Event, { kind: 'wall' }>, agents: AgentInfo[]) {
  const from = agentOf(e.from, agents).short
  const why = wallWhy(from, e.reason)
  const next = e.to ? `${agentOf(e.to, agents).short} took over with the same memory.` : e.arena ? 'The others answered without it.' : 'Nobody else in the crew could take over.'
  return `${why}. ${next}${e.until && e.until > Date.now() ? ` Back at ${clock(e.until)}.` : ''}`
}

type Chose = Extract<Event, { kind: 'chose' }>
const Row = memo(function Row({ e, agents, actions, chosen, held, set, kept, why }: { e: Event; agents: AgentInfo[]; actions: Actions; chosen: Map<string, Chose>; held?: string[]; set?: Decide[]; kept: boolean; why?: string }) {
  const limits = useApp((s) => s.limits)
  switch (e.kind) {
    case 'you':
      return (
        <div className="mine" data-id={e.id} data-who="You">
          {e.from && <span className="to">{e.from === 'flow' ? <><IconClock />from a flow</> : <><IconPhone />from your phone</>}</span>}
          {e.to && <span className="to">to {e.to.map((w) => agentOf(w, agents).short).join(', ')}</span>}
          {e.arena && <span className="to"><IconSplit />side by side</span>}
          {e.hunt && <span className="to"><IconLibrary />Skill researcher</span>}
          {e.setup && <span className="to"><IconSettings />Project setup</span>}
          {e.files && e.files.length > 0 && <Sent files={e.files} />}
          {/* Files sent without a word stand alone; the line agents were given was never typed. */}
          {!(e.files?.length && e.text === FILES_ONLY) && <div className="bubble"><Folded text={e.text} /></div>}
          {/* The room for it is kept from the start: the checkpoint is recorded a moment after the message lands. */}
          {!e.hunt && !e.setup ? <Rewind id={e.id} actions={actions} kept={kept} why={kept ? undefined : why} /> : <div className="rewind" aria-hidden />}
        </div>
      )
    case 'image': {
      const by = agentOf(e.by, agents)
      return (
        <Ev id={e.id} mark={<Mark seed={by.mark} size={16} />} className="hands">
          <div className="handhead"><b className="name">{by.short}</b><span>made an image for</span><Mark seed={agentOf(e.for, agents).mark} size={12} /><span>{agentOf(e.for, agents).short}</span><span className="when">{clock(e.at)}</span></div>
          <Picture path={e.path} prompt={e.prompt} />
        </Ev>
      )
    }
    case 'wall':
      // Nobody could take over: the room has stopped, so say why, when it goes on and what helps.
      if (!e.to && !e.arena) {
        const who = agentOf(e.from, agents).short
        const limit = /limit|budget/.test(e.reason)
        const fix = wallFix(e.reason)
        const back = e.until && e.until > Date.now() ? clock(e.until) : ''
        return (
          <Ev id={e.id} mark={<span className="gutdot warn" />} className="note stopcard">
            <div className={`stopped${limit ? ' limit' : ''}`} role="status">
              <b>{wallWhy(who, e.reason)}</b>
              <span>{e.held ? 'Nobody else was called. Choose what happens next in the question below.' : `${back ? `The room picks up again on its own at ${back}, if it is still waiting then. ` : ''}Add another agent to the crew below, or send a message to try again.`}</span>
              {limit && limits[e.from] && hasPerks({ ...limits[e.from], bonus: undefined, refilled: undefined }) && <Perks l={limits[e.from]} only="resets" />}
              {fix && <button className="btn small quiet" onClick={() => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'agents', id: e.from } }))}>{fix === 'install' ? 'Open Agents' : 'Sign in again'}</button>}
              {!limit && !fix && !e.held && <button className="reportbtn" onClick={() => openReport({ context: wallText(e, agents) })}>Report this</button>}
            </div>
          </Ev>
        )
      }
      return (
        <Ev id={e.id} mark={<span className="gutdot" />} className="note">
          <span className="switch"><Mark seed={agentOf(e.from, agents).mark} size={12} /><i className="wire" />{e.to && <Mark seed={agentOf(e.to, agents).mark} size={12} />}</span>
          <span>{wallText(e, agents)}</span>
          {wallFix(e.reason) && <button className="btn small quiet" onClick={() => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'agents', id: e.from } }))}>{wallFix(e.reason) === 'install' ? 'Open Agents' : 'Sign in again'}</button>}
          {!/limit|paused|turned off|budget/.test(e.reason) && !wallFix(e.reason) && <button className="reportbtn" onClick={() => openReport({ context: wallText(e, agents) })}>Report this</button>}
        </Ev>
      )
    case 'joined':
      return (
        <Ev id={e.id} mark={<span className="gutdot" />} className="note joinline">
          <span className="switch"><Mark seed={agentOf(e.by, agents).mark} size={12} /><i className="wire" /><Mark seed={agentOf(e.who, agents).mark} size={12} /></span>
          <span>{agentOf(e.by, agents).short} brought in {agentOf(e.who, agents).short}<span className="quiet">: {e.task}</span></span>
        </Ev>
      )
    case 'left':
      return (
        <Ev id={e.id} mark={<span className="gutdot" />} className="note joinline">
          <span className="switch"><Mark seed={agentOf(e.who, agents).mark} size={12} /></span>
          <span className="quiet">{agentOf(e.who, agents).short} stepped out</span>
        </Ev>
      )
    case 'decide': {
      const chose = chosen.get(e.id)
      const c = chose?.label
      // A claim nobody proved is marked in the message that made it, with the way to check it.
      if (isCheck(e)) return null
      if (e.question && set) {
        if (set[0].id !== e.id) return null
        const items = set.map((x) => ({ id: x.id, text: x.text, options: x.options.map((o) => o.label), details: x.question?.details, chose: chosen.get(x.id) }))
        return (
          <Ev id={e.id} mark={<span className={`gutdot${items.every((x) => x.chose) ? '' : ' warn'}`} />} className="decision">
            <QuestionSet needs={e.id} agent={agentOf(e.question.who, agents)} items={items} held={set.some((x) => held?.includes(x.id))} answer={actions.decide} />
          </Ev>
        )
      }
      if (e.question) {
        const where = standing(e.question)
        return (
          <Ev id={e.id} mark={<span className={`gutdot${c ? '' : ' warn'}`} />} className="decision">
            <QuestionCard needs={e.id} agent={agentOf(e.question.who, agents)} text={e.text} options={e.options.map((o) => o.label)} details={e.question.details} held={held?.includes(e.id)} chose={chosen.get(e.id)} count={where && where[0].toUpperCase() + where.slice(1)} answer={(i, words) => actions.decide(e.id, i, words)} />
          </Ev>
        )
      }
      return (
        <Ev id={e.id} mark={<span className={`gutdot${c ? '' : ' warn'}`} />} className="decision">
          <div className={`decide${c ? ' settled' : ''}`}>
            <span className="qwho">{!c ? 'Needs you' : chose?.how === 'message' ? c : `You chose: ${c}`}</span>
            <p>{e.text}</p>
            {!c && <div className="row">{e.options.map((o, i) => (
              <button key={o.label} className={`btn small${i ? ' quiet' : ''}`} onClick={() => actions.decide(e.id, i)}>{o.label}</button>
            ))}</div>}
          </div>
        </Ev>
      )
    }
    case 'run':
      return (
        <Ev id={e.id} mark={null} className="evrun">
          <RunBlock run={{ ...e, state: e.code === null ? 'denied' : 'done' }} />
        </Ev>
      )
    case 'pick':
      return <Ev id={e.id} mark={<span className="gutdot" />} className="note"><span>You kept {agentOf(e.who, agents).short}’s answer. It is in the room’s memory as a decision.</span></Ev>
    case 'note':
      return (
        <Ev id={e.id} mark={<span className={`gutdot${e.tone === 'bad' ? ' bad' : e.tone === 'warn' ? ' warn' : ''}`} />} className={`note${e.tone ? ' ' + e.tone : ''}`}>
          <span><Rich text={e.text} /></span>
          {e.undo && <button className="btn small quiet" onClick={() => actions.rewind({ ref: e.undo })}>Undo</button>}
        </Ev>
      )
    case 'opt': {
      const by = agentOf(e.by, agents)
      return (
        <Ev id={e.id} mark={<Mark seed={by.mark} size={16} />} className="note optbrief">
          <div className="opthead"><b>Prompt optimized</b><span>by {by.short}{e.model ? ` on ${e.model}` : ''} · {e.free ? 'free' : 'low cost'}</span></div>
          <Folded text={e.text} />
        </Ev>
      )
    }
    case 'crew':
      return (
        <Ev id={e.id} mark={<span className="gutdot" />} className="note">
          <span className="stack">{e.crew.map((w) => <span key={w}><Mark seed={agentOf(w, agents).mark} size={12} /></span>)}</span>
          <span>Crew is now {e.crew.map((w) => agentOf(w, agents).short).join(', ')}</span>
        </Ev>
      )
    default:
      return null
  }
})

// Turns still being written, read as if they had landed, so the plan moves while the work does. One
// that is over later than it began is over; these are not, and say since when they are on their step.
function liveEvents(live?: Live): Event[] {
  return (live?.turns ?? []).filter((t) => !t.arena && !t.image).map((t) => ({
    id: t.id, at: t.started, began: t.started, since: t.since, acts: t.acts, ...(t.helps ? { inside: { turn: '', mark: 0 } } : {}),
    ...(t.kind === 'hands' ? { kind: 'hands', from: t.from ?? '', to: t.who, ask: t.ask ?? '', answer: t.text } : { kind: 'say', who: t.who, text: t.text, steps: t.steps }),
  }) as Going)
}

// What a live turn has said so far. A line that hands work to a crewmate ("@grok: ...") becomes
// its own handoff block when the turn ends, so it is never typed out here first, and nor is the
// start of one at the end of what is written.
function saying<H>(parts: Part<H>[]): Part<H>[] {
  return parts.flatMap((p, i): Part<H>[] => {
    if (p.t !== 'text') return [p]
    let text = p.text.replace(/(^|\n)@[\w.-]+:[^\n]*(?=\n|$)/g, '')
    if (i === parts.length - 1) text = text.replace(/(^|\n)@[\w.-]*:?[^\n]*$/, '')
    return text.trim() ? [{ ...p, text: text.trimEnd() }] : []
  })
}

type Shared = { agents: AgentInfo[]; actions: Actions; plan?: Step[]; checks?: Map<string, Map<string, Checked>> }

const PROOF: Record<ClaimMark['state'], string> = { ok: '', open: ' bad', failed: ' bad failed', running: ' running' }
// A check nobody asked for, as against a command the person or an agent has running.
const checkingItself = (r: LiveRun) => r.who === 'wolfpack' && !!r.checks

// One agent's turn, while it runs and after. The same row shows both, so when the turn ends the
// text keeps its place and its pace, the working line gives way to the outcome, and nothing is
// drawn again. A turn that called for help is drawn in pieces around it: parts are what this
// piece holds, first carries the name, and last the outcome and the message tools.
const Turn = memo(function Turn({ who, e, t, parts, first = true, last = true, grouped, still, doing = '', helper, prior, plan, agents, actions, checks }: Shared & {
  who: string; e?: Say; t?: LiveTurn; parts?: Laid[]; first?: boolean; last?: boolean; grouped: boolean; still?: boolean; doing?: string; helper?: AgentInfo; prior?: Step[]
}) {
  const a = agentOf(who, agents)
  const flowing = useRef(!!t).current
  const folder = useContext(Folder)
  const sent = useContext(Attached)
  const own = useMemo(() => parts ?? lay(t ? saying(timeline(t.text, t.acts)) : timeline(e?.text ?? '', e?.acts ?? []), { folder, sent, prior, who }), [parts, t, e, folder, sent, prior, who])
  const work = useLeaving(t)
  const mine = e && checks?.get(e.id)
  const proof = useMemo(() => (e?.proof ?? []).flatMap((p) => { const c = claimOf(mine, p.claim); const m = markOf(p, c); return m ? [{ p, m, c: p.ok ? undefined : c }] : [] }), [e, mine])
  // A turn that did nothing but plan: one line for it, whether it wrote the plan or set it by tool.
  const planned = useMemo(() => {
    if (t || !e || !first || !last || e.error || e.proof?.length || e.acts?.some((a) => !(a.t === 'tool' && plans(a.name)))) return 0
    const raw = clean(e.text)
    return (!raw.trim() && e.steps?.length) || onlyPlan(raw, prior, plan)
  }, [t, first, last, e, prior, plan])
  if (planned) return (
    <Ev id={e?.id} mark={<Mark seed={a.mark} size={16} />} grouped={grouped} className="turn planned" who={a.short}>
      <div className="who"><b className="name">{a.short}</b><span className="planline">set a plan of {planned} steps</span>
        <button className="linkbtn" onClick={() => dispatchEvent(new Event('wolfpack:plan'))}>Show plan</button>
        {e && <span className="when">{clock(e.at)}</span>}</div>
    </Ev>
  )
  return (
    <Ev id={first ? e?.id : undefined} mark={<Mark seed={a.mark} size={16} active={!!t} />} grouped={grouped} className={`turn${t ? ' live' : ''}${first ? '' : ' on'}`} still={still} who={a.short}>
      {first && !grouped && <div className="who"><b className="name">{a.short}</b>{e && <span className="when">{clock(e.at)}</span>}</div>}
      <Parts parts={own} live={!!t} flowing={flowing} plan={plan} />
      {last && e?.error && <div className={`err${e.error === 'Stopped' || e.error === 'Cut short' ? ' soft' : ''}`}>{e.error}{e.error !== 'Stopped' && e.error !== 'Cut short' && <button className="reportbtn" onClick={() => openReport({ context: `${a.short}: ${e.error}` })}>Report this</button>}</div>}
      {last && work && <Working t={work} a={a} fallback={doing} waiting={helper} plan={plan} leaving={!t} />}
      {last && !work && proof.length > 0 && <div className="proofs">{proof.map(({ p, m, c }) => (
        <div key={p.claim} className={`proof${PROOF[m.state]}`}><b>{m.state === 'ok' ? <IconCheck /> : m.state === 'running' ? <Loader size={9} /> : m.state === 'failed' ? <IconClose /> : <i />}{m.title}: {p.claim}</b>
          <div className="how">{m.command && <Cmd command={m.command} short={m.ran} />}{m.note && <span className="note">{m.note}</span>}
          {c?.open && m.state !== 'ok' && m.state !== 'running' && <span className="checkacts">{c.card.options.map((o, i) => (
            <button key={o.label} className="btn small quiet" onClick={() => actions.decide(c.card.id, i)}>{offerOf(o, m.state)}</button>
          ))}</span>}</div>
        </div>
      ))}</div>}
      {last && !work && e && <Tools e={e} actions={actions} />}
    </Ev>
  )
})

// One agent answering another: who answers whom, the question as it was asked, and what comes
// back. The row is the same while the answer is written and once it is saved.
const Hands = memo(function Hands({ e, t, doing = '', prior, plan, agents, actions }: Shared & { e?: Extract<Event, { kind: 'hands' }>; t?: LiveTurn; doing?: string; prior?: Step[] }) {
  const to = agentOf(t ? t.who : e!.to, agents)
  const from = agentOf(t ? t.from ?? '' : e!.from, agents)
  const flowing = useRef(!!t).current
  const folder = useContext(Folder)
  const sent = useContext(Attached)
  const parts = useMemo(() => lay(t ? saying(timeline(t.text, t.acts)) : timeline(e!.answer, e!.acts ?? []), { folder, sent, prior, who: to.id }), [t, e, folder, sent, prior, to.id])
  const said = parts.some((p) => p.t === 'text')
  const tool = e?.via === 'tool'
  // One agent started the other from its own command line. It ran outside the room, so all the
  // room has is what the command printed.
  const cli = e?.via === 'cli'
  const work = useLeaving(t)
  return (
    <Ev id={e?.id} mark={<Mark seed={to.mark} size={16} active={!!t} />} className={`hands${t ? ' live' : ''}`} who={to.short}>
      <div className="handhead">
        <b className="name">{to.short}</b><span>{t ? 'is answering' : cli ? 'was run by' : tool ? 'lent a hand to' : 'answered'}</span><Mark seed={from.mark} size={12} /><span>{from.short}</span>
        {tool && <span className="tag" title={`${from.short} called ${to.short} through the room's tools and kept working with the answer`}>while working</span>}
        {cli && <span className="tag" title={`${from.short} started ${to.short} from its own command line. It ran outside the room, without the room's memory or its access mode. This is what the command printed.`}>outside the room</span>}
        {e && <span className="when">{clock(e.at)}</span>}
      </div>
      <div className="exchange">
        <p className="asked">{t ? t.ask : e!.ask}</p>
        {parts.length > 0 && <Got long={!flowing && lengthy(e!.answer)}><Parts parts={parts} live={!!t} flowing={flowing} plan={plan} /></Got>}
        {!said && e && <div className="got"><span className={cli && !e.error ? 'err soft' : 'err'}>{e.error ?? (cli ? 'What it printed went somewhere else, so there is nothing to show here.' : 'No answer')}</span></div>}
        {said && !cli && e?.error && <div className="err">Broke off: {e.error}</div>}
        {/* The heading already says who is answering whom. */}
        {work && <Working t={work} a={to} fallback={/ is answering /.test(doing) ? '' : doing} leaving={!t} />}
      </div>
      {!work && e && <Tools e={e} actions={actions} />}
    </Ev>
  )
})

const lengthy = (text: string) => text.length > 900 || text.split('\n').length > 16

// A long answer between agents, read back later, shows its opening and keeps the rest one click
// away: the main agent's own answer is what the person came for. The row that watched it being
// written stays open, so nothing closes under the reader.
function Got({ long, children }: { long: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  if (!long) return <div className="got">{children}</div>
  return (
    <>
      <div className={`got folded${open ? ' open' : ''}`}>{children}</div>
      <button type="button" className="unfoldbtn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show the whole answer'}</button>
    </>
  )
}

// The turn a row was showing, kept for a moment after it ends: its working line fades where it
// stands, and the outcome takes its place in one step, so the row changes height once.
function useLeaving(t?: LiveTurn) {
  const last = useRef(t)
  if (t) last.current = t
  const [gone, setGone] = useState(!t)
  useEffect(() => {
    if (t) { setGone(false); return }
    const out = setTimeout(() => setGone(true), 200)
    return () => clearTimeout(out)
  }, [!!t])
  return t ?? (gone ? undefined : last.current)
}

function Drawing({ t, agents }: { t: LiveTurn; agents: AgentInfo[] }) {
  const a = agentOf(t.who, agents)
  const from = agentOf(t.from ?? '', agents)
  return (
    <Ev mark={<Mark seed={a.mark} size={16} active />} className="hands live">
      <div className="handhead"><b className="name">{a.short}</b><span>is drawing an image for</span><Mark seed={from.mark} size={12} /><span>{from.short}</span></div>
      <Developing t={t} a={a} />
    </Ev>
  )
}

// What an agent is doing right now, in words: the verb, the command or tool, and how long it
// has taken so far.
function Working({ t, a, fallback, waiting, plan, leaving = false }: { t: LiveTurn; a: AgentInfo; fallback: string; waiting?: AgentInfo; plan?: Step[]; leaving?: boolean }) {
  const elapsed = useElapsed(t.started)
  // With a plan, the line says which step the work is on, above what is happening this moment.
  // The step line belongs to the agent leading the room; a crewmate answering shows only its work.
  const at = plan && t.kind === 'say' && !t.brief ? plan.findIndex((s) => !s.done) : -1
  const step = !!plan && at >= 0 && !waiting && !planDrawing()
  return (
    <div className={`workpair${leaving ? ' leaving' : ''}`} aria-hidden={leaving || undefined}>
      {step && <div className="workstep" key={at}><span className="n">{at + 1}/{plan!.length}</span><span className="t"><Inline text={plan![at].text} /></span></div>}
      {/* Mid-turn help: the crewmate's own row shows the work, this line says who has it. */}
      {waiting ? <div className="workline"><Loader size={10} /><span className="shimmer">Waiting for {waiting.short}</span><time>{elapsed}</time></div>
        : <Now t={t} a={a} fallback={fallback} elapsed={elapsed} />}
    </div>
  )
}

const Now = ({ t, a, fallback, elapsed }: { t: LiveTurn; a: AgentInfo; fallback: string; elapsed: string }) => (
  <Doing now={t.now} idle={fallback.startsWith(a.short + ' ') ? fallback : fallback ? `${a.short} is thinking` : 'Thinking'}>
    <time>{heardLine(t.started, t.heard, Date.now()) || elapsed}</time>
    {!!t.tokens && <time className="tok">{tokensOf(t.tokens)}</time>}
  </Doing>
)

const tokensOf = (n: number) => `${n < 1000 ? n : n < 1e5 ? (n / 1000).toFixed(1) + 'k' : Math.round(n / 1000) + 'k'} tokens`

// An image on its way, at the size it will arrive. Light passes over a field of dots until the
// picture lands in the same place.
function Developing({ t, a }: { t: LiveTurn; a: AgentInfo }) {
  const elapsed = useElapsed(t.started)
  const [w, h] = (t.size?.match(/^(\d+)x(\d+)$/)?.slice(1).map(Number)) ?? [1024, 1024]
  return (
    <figure className="developing" style={{ '--ar': `${w} / ${h}` } as CSSProperties}>
      <div className="canvas" role="img" aria-label={`${a.short} is drawing an image`}>
        <i className="dots" /><i className="dots lit" />
      </div>
      <figcaption><span>{t.label}</span><small>{w} × {h} · {elapsed}</small></figcaption>
    </figure>
  )
}

// A picture made in the room, with what was asked for under it.
function Picture({ path, prompt }: { path: string; prompt: string }) {
  return (
    <figure className="picture">
      <Pics list={[{ path, alt: prompt }]} />
      <figcaption><span title={prompt}>{prompt}</span><button type="button" onClick={() => desk.call('file:show', path)} title="Show in folder"><code>{short(path)}</code></button></figcaption>
    </figure>
  )
}

// What a rewind does not touch, as checkpoints leave these out (electron/snap.ts).
const REWIND_LEAVES = 'Stops the running agent. Leaves files over 25 MB and dist, build, out and log files as they are.'

// Under your message: which files changed since it was sent, and a way back to before it.
function Rewind({ id, actions, kept, why }: { id: string; actions: Actions; kept: boolean; why?: string }) {
  const [files, setFiles] = useState<string[] | null>(null)
  const [sure, setSure] = useState(false)
  const look = () => { if (files === null) actions.changed(id).then(setFiles) }
  return (<>
    {why && <div className="nocheck">No checkpoint for this message: {why}. Rewind is not offered for it.</div>}
    <div className="rewind" onMouseEnter={look} onFocus={look} onMouseLeave={() => setSure(false)}>
      {!sure && <button onClick={() => actions.edit(id)} title="Put this message back in the box to change it and send it again"><IconEdit />Edit and send again</button>}
      {kept && <button className={sure ? 'sure' : ''} onClick={() => { if (!sure) return setSure(true); setSure(false); setFiles(null); actions.rewind({ event: id }) }}
        title={`Put the folder back the way it was before this message. ${REWIND_LEAVES}`}>
        <IconRewind />{sure ? `Rewind ${files?.length ? `${files.length} file${files.length > 1 ? 's' : ''}` : 'the folder'}?` : 'Rewind'}
      </button>}
      {kept && !sure && (
        <button onClick={() => actions.review(id)} title="Files changed in answer to this message, with diffs">
          <IconDiff />{files && files.length > 0 ? `${files.length} changed since` : 'Changes'}
        </button>
      )}
      {kept && sure && <span className="changed">{REWIND_LEAVES}</span>}
    </div>
  </>)
}

function Tools({ e, actions }: { e: Extract<Event, { kind: 'say' | 'hands' }>; actions: Actions }) {
  const text = e.kind === 'say' ? e.text : e.answer
  const u = e.usage
  const via = useApp((s) => s.agents).find((a) => a.id === (e.kind === 'say' ? e.who : e.to))?.via
  // The copy button shows a tick for a moment, so the click is seen to have worked.
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div className="msgtools">
      {e.ms ? <span>{took(e.ms)}</span> : null}
      {u && u.input + u.output > 0 ? <span>{tokens(u.input + u.output + u.cached)} tokens{u.cached ? <span className="viacache">{`, ${Math.round((u.cached / (u.input + u.cached)) * 100)}% from cache`}</span> : null}</span> : null}
      {u && u.cost > 0 ? <span title="At API list prices: what this would cost per token. A subscription is not billed that way.">{costWords(money(u.cost), via)}</span> : null}
      <span className="spacer" />
      {text && <button onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => {})} title={copied ? 'Copied' : 'Copy'} aria-label="Copy">{copied ? <IconCheck /> : <IconCopy />}</button>}
      {text && <button onClick={() => actions.pin(e.id)} title="Pin to shared memory" aria-label="Pin to shared memory"><IconPin /></button>}
      {text && <Review e={e} actions={actions} />}
      <button onClick={() => actions.fork(e.id)} title="Fork the room from here" aria-label="Fork the room from here"><IconFork /></button>
    </div>
  )
}

// A second opinion on one answer: another agent checks it before you build on it.
function Review({ e, actions }: { e: Extract<Event, { kind: 'say' | 'hands' }>; actions: Actions }) {
  const agents = useApp((s) => s.agents)
  const author = e.kind === 'say' ? e.who : e.to
  const others = agents.filter((a) => a.ready && a.id !== author)
  if (!others.length) return null
  const name = agentOf(author, agents).short
  return (
    <Menu bare label="Have another agent review this" button={<IconReview />} className="up">
      {(close) => (
        <>
          <div className="menuhead">Review {name}'s answer with</div>
          {others.map((a) => (
            <button key={a.id} className="item" onClick={() => {
              close()
              actions.ask(`@${a.id} Review ${name}'s answer above before I use it. Check the facts, the code and any claim that something works. List only real problems, most serious first, or say plainly that it holds up.`, e.id)
            }}>
              <Mark seed={a.mark} size={14} /><span className="grow"><b>{a.short}</b><span>{a.good}</span></span>
            </button>
          ))}
        </>
      )}
    </Menu>
  )
}

function Arena({ id, done, going, picked, agents, pick }: { id: string; done: Say[]; going: LiveTurn[]; picked?: string; agents: AgentInfo[]; pick: Actions['pick'] }) {
  const folder = useContext(Folder)
  const sent = useContext(Attached)
  // An answer is saved a moment before its live turn is taken away; for that moment it must not
  // show as two columns, which would squeeze the others and wrap their text.
  going = going.filter((t) => !done.some((e) => e.who === t.who))
  const cols = [
    ...done.map((e) => ({ who: e.who, said: !!e.text, parts: lay(saying(timeline(e.text, e.acts)), { folder, sent }), live: false, now: undefined, error: e.error, ms: e.ms })),
    ...going.map((t) => ({ who: t.who, said: !!t.text, parts: lay(saying(timeline(t.text, t.acts)), { folder, sent }), live: true, now: t.now, error: undefined, ms: undefined })),
  ]
  // Columns keep the place they started in, whoever finishes first.
  const order = useRef<string[]>([])
  for (const c of [...going, ...done]) if (!order.current.includes(c.who)) order.current.push(c.who)
  cols.sort((a, b) => order.current.indexOf(a.who) - order.current.indexOf(b.who))
  const settled = !going.length
  return (
    <div className="arena">
      <div className="arenahead">
        <IconSplit /><b>Side by side</b>
        <span>{picked ? `You kept ${agentOf(picked, agents).short}` : settled ? 'Keep the answer you like best' : `${going.length} still working`}</span>
      </div>
      <div className="arenacols" style={{ '--n': Math.min(cols.length, 3) } as CSSProperties}>
        {cols.map((c) => {
          const a = agentOf(c.who, agents)
          return (
            <div key={c.who + id} className={`arenacol${picked === c.who ? ' picked' : picked ? ' dim' : ''}`}>
              <div className="who"><Mark seed={a.mark} size={14} active={c.live} /><b className="name">{a.short}</b><span className="when">{c.ms ? took(c.ms) : ''}</span></div>
              <Parts parts={c.parts} live={c.live} pace={false} />
              {c.live ? c.parts.at(-1)?.t !== 'text' && <div className="busyline"><span className="shimmer">{c.now ? stepOf(c.now).verb : 'Thinking'}</span></div> : !c.said && c.error && <div className="err">{c.error}</div>}
              {settled && !picked && !c.error && <button className="btn small quiet keep" onClick={() => pick(id, c.who)}>Keep this one</button>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

type RunView = { id?: string; asks?: LiveRun['asks']; command: string; cwd: string; state: LiveRun['state'] | 'done' | 'denied'; verdict?: Verdict; out: string; code?: number | null; ms?: number; how?: string; edit?: boolean }

// A command in the room: what it is, what the mode made of it, and its output.
function RunBlock({ run, answer, kill, keys = true }: { run: RunView; answer?: Actions['answer']; kill?: Actions['kill']; keys?: boolean }) {
  const asking = run.state === 'asking'
  useEffect(() => {
    if (!asking || !answer || !run.id || !keys) return
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'TEXTAREA') return
      // A key that closed a dialog or a menu, or was pressed inside one, was not about this command.
      if (e.defaultPrevented || document.querySelector('.scrim') || (e.target as HTMLElement)?.closest?.('[role=dialog],[role=menu],[role=listbox],input')) return
      // ⌘Enter runs it, so pressing Enter on some other button never approves a command.
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); answer(run.id!, 'once') }
      if (e.key === 'Escape') { e.preventDefault(); answer(run.id!, 'deny') }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [asking, run.id, answer, keys])
  const failed = run.state === 'done' && run.code !== 0
  const v = run.verdict
  const status =
    run.state === 'checking' ? 'checking' :
    run.state === 'asking' ? 'waiting for you' :
    run.state === 'running' ? 'running' :
    run.state === 'denied' ? run.how ?? 'not run' :
    `exit ${run.code ?? '?'} · ${took(run.ms ?? 0)}`
  return (
    <div className={`term ${run.state}${failed ? ' failed' : ''}`}>
      <div className="termhead">
        {run.edit ? <code className="cmdline">{run.command}</code> : <><span className="sh">$</span>{asking ? <CmdToAllow command={run.command} /> : <Cmd command={run.command} />}</>}
        <span className={`status${failed || run.state === 'denied' ? ' bad' : ''}`}>
          {v && v.kind !== 'blocked' && !run.asks && run.state !== 'checking' && <span className="kind">{KIND_LABEL[v.kind]} ·</span>}
          {(run.state === 'running' || run.state === 'checking') && <Loader size={9} />}{status}
        </span>
        {run.state === 'running' && kill && run.id && <button className="btn small quiet" onClick={() => kill(run.id!)}>Stop</button>}
      </div>
      {asking && answer && run.id && (
        <div className="ask" data-needs={run.id} tabIndex={-1} role="group" aria-label={run.asks ? 'Question waiting for you' : run.edit ? 'Change waiting for your yes' : 'Command waiting for your yes'}>
          {run.asks ? <span>{run.asks.text}</span> : run.edit ? <span>Ask mode checks each change with you first. Allow this one in <code>{short(run.cwd)}</code>?</span> : <span>This {v?.reason}. Run it in <code>{short(run.cwd)}</code>?</span>}
          <div className="row">
            <button className="btn small" onClick={() => answer(run.id!, 'once')}>{run.edit ? 'Allow' : 'Run'} <kbd>{mod}↵</kbd></button>
            {v?.kind !== 'danger' && <button className="btn small quiet" title="Until Wolfpack is closed, for this folder only" onClick={() => answer(run.id!, 'always')}>{run.asks?.always ?? 'For this session, in this folder'}</button>}
            <button className="btn small quiet" onClick={() => answer(run.id!, 'deny')}>{run.edit ? 'Don’t allow' : 'Don’t run'} <kbd>Esc</kbd></button>
          </div>
        </div>
      )}
      {run.state === 'denied' && v && <div className="ask note">This {v.reason}.</div>}
      {(run.out || run.state === 'running') && <pre className="out">{run.out}{run.state === 'running' && <span className="caret" />}</pre>}
    </div>
  )
}

// The room at a glance. The field is the room itself: each agent is a region of its own alphabet,
// the one working glows, a handoff draws a cable, an agent that is out fades, and the whole field
// nearly stops while it waits for you.
function Panel({ meta, events, live, agents, subs, opened }: { meta: RoomMeta; events: Event[]; live: Live; agents: AgentInfo[]; subs: Sub[]; opened: string[] }) {
  const ledger = useApp((s) => s.ledger)
  const budgets = useApp((s) => s.settings.budgets)
  const crew = meta.crew.map((id) => agentOf(id, agents))
  const scene = useRef<Scene>({ sources: [], active: -1, cables: [] })
  const cables = useRef<{ from: string; to: string; at: number }[]>([])
  const lastCable = useRef(0)
  if (live.cable && live.cable.at !== lastCable.current) {
    lastCable.current = live.cable.at
    cables.current = [...cables.current.slice(-4), { from: live.cable.from, to: live.cable.to, at: performance.now() / 1000 }]
  }
  // While anyone in the crew is out on a limit, their line counts down to when they are back.
  const tick = useNow(1000, crew.some((a) => (ledger?.spent[a.id]?.until ?? 0) > Date.now()))
  const out = (a: AgentInfo) => !!unavailable(a, undefined, tick)
  scene.current.sources = crew.map((a, i) => ({ alphabet: a.alphabet, x: (i + 0.5) / crew.length, y: i % 2 ? 0.66 : 0.34, energy: out(a) ? -0.3 : 0.22 }))
  scene.current.active = live.active ? meta.crew.indexOf(live.active) : -1
  // A command held for a yes stops the work. A decision left open does not: an agent answering
  // the next message is working, and the panel says so.
  const waiting = live.waiting && (!live.turns.length || !!live.asking?.length || live.runs.some((r) => r.state === 'asking'))
  scene.current.hold = waiting
  scene.current.cables = cables.current.filter((c) => meta.crew.includes(c.from) && meta.crew.includes(c.to)).map((c) => ({ from: meta.crew.indexOf(c.from), to: meta.crew.indexOf(c.to), at: c.at }))
  const prev = useRef(events.length)
  if (prev.current !== events.length) { prev.current = events.length; scene.current.bump = (scene.current.bump ?? 0) + 1 }

  // A plan that turns up once the panel is standing opens its own room instead of shoving the
  // sections under it down; one that is there from the start is simply part of the panel.
  const born = useRef(performance.now())
  const state = waiting ? 'waiting' : live.active || live.hunt || live.runs.some(checkingItself) ? 'working' : 'idle'
  const caption = live.asking?.length ? 'Waiting for your answer' : waiting ? 'Waiting for you' : live.doing || (events.length ? 'Quiet' : 'Ready when you are')
  const settledSteps = useMemo(() => plan(events, crew), [events, meta.crew.join(), agents])
  const steps = useSame(useMemo(() => planOn(settledSteps, liveEvents(live), crew), [settledSteps, live]))
  // Who is out looking for skills, and who puts them in order.
  const scouting = new Set(live.hunt?.scouts.flatMap((s) => (s.state === 'running' ? [s.who] : [])))
  const judge = live.hunt?.state === 'comparing' ? live.hunt.by : undefined

  return (
    <aside className="panel">
      <div className={`panelhead ${state}`} role="status"><i /><span>{caption}</span></div>
      {/* The crew's field only takes room while something is happening, and stays out with reduced motion. */}
      {state !== 'idle' && !still() && <div className="now"><Field scene={scene} height={96} quiet={0.3} className="nowfield" /></div>}

      {steps.length > 0 && <PlanSide steps={steps} events={events} live={live} agents={agents} crew={crew} late={performance.now() - born.current > 700} />}

      <section>
        <h2>Crew<small>{crew.length}</small></h2>
        {crew.map((a, i) => {
          const why = unavailable(a, undefined, tick)
          const today = ledger?.today[a.id]
          const budget = budgets[a.id]
          // The main agent follows the room; everyone else is on call until brought in.
          const seeking = scouting.has(a.id) ? 'Looking for skills' : judge === a.id ? 'Comparing skills' : ''
          const working = live.turns.some((t) => t.who === a.id) || !!seeking
          const used = today ? `${tokens(today.input + today.output + today.cached)} tokens today${today.cost ? `, ${costWords(money(today.cost), a.via, true)}` : ''}` : ''
          const role = i === 0 ? 'Main' : 'On call'
          const status = working ? (waiting && live.active === a.id ? (live.asking?.length ? 'Waiting for your answer' : 'Waiting for your OK') : seeking || (i === 0 ? 'Main, working' : 'Working')) : why ?? [role, used].filter(Boolean).join(', ')
          return (
            <div key={a.id} className={`crew${working ? ' on' : ''}${why ? ' spent' : ''}`} title={a.name}>
              <Mark seed={a.mark} size={16} active={working && !waiting} />
              <span className="grow">{a.short}<small className={why?.startsWith('Back in') ? 'liveback' : undefined}>{status}</small></span>
              {budget > 0 && <Meter value={Math.max(0, 1 - (today?.cost ?? 0) / budget)} cells={10} tone={(today?.cost ?? 0) > budget * 0.75 ? 'warn' : undefined} />}
            </div>
          )
        })}
      </section>

      <SubsSide subs={subs} opened={opened} agents={agents} />
      <PlanSection crew={crew} />
      <Memory meta={meta} crew={crew} />
      <Receipt meta={meta} events={events} agents={agents} kept={live.warm} />
    </aside>
  )
}

// What this room cost, who spent it, and what the shared memory saved.
// How long each agent's prompt cache stays warm. Claude says how long it asked for its cache to be
// kept, five minutes or an hour, and each use starts that time again. An agent that does not say
// gets no clock.
function CacheClock({ events, agents, kept }: { events: Event[]; agents: AgentInfo[]; kept?: Record<string, number> }) {
  const last = new Map<string, { at: number; life: number }>()
  for (const e of events) {
    if (e.kind !== 'say' && e.kind !== 'hands') continue
    const u = e.usage
    if (!u || !(u.cached > 0 || (u.written ?? 0) > 0)) continue
    const who = e.kind === 'say' ? e.who : e.to
    // A turn that only read keeps the time of the entries it read.
    const life = u.ttl ? u.ttl * 1000 : last.get(who)?.life
    if (life) last.set(who, { at: e.at, life })
  }
  // It ticks until a minute after the last cache cooled, as long as that is shown.
  const now = useNow(1000, [...last].some(([who, { at, life }]) => Math.max(at, kept?.[who] ?? 0) + life + 60e3 > Date.now()))
  // The room reads a session again just before its cache runs out, which starts the time again.
  const warm = [...last.entries()].map(([who, { at, life }]) => ({ who, life, held: (kept?.[who] ?? 0) > at, left: Math.max(at, kept?.[who] ?? 0) + life - now })).filter((x) => x.left > -60e3)
  if (!warm.length) return null
  const fmt = (ms: number) => `${Math.floor(ms / 60e3)}:${String(Math.floor((ms % 60e3) / 1000)).padStart(2, '0')}`
  return (
    <div className="cacheclock" title="A message while the cache is warm only pays for what is new. After it cools, the next message reads the whole room again. The time is the one the agent reported. Wolfpack keeps a room warm for a while after its last turn.">
      {warm.map(({ who, life, left, held }) => {
        const a = agentOf(who, agents)
        return (
          <div key={who} className={`cclock${left <= 0 ? ' cold' : left < 60e3 ? ' soon' : ''}`}>
            <Mark seed={a.mark} size={12} />
            <span className="grow">{a.short} cache</span>
            {/* In hundredths: each change starts the bar's one second slide again, and a smaller one is not seen. */}
            <i style={{ '--k': Math.round(Math.max(0, Math.min(1, left / life)) * 100) / 100 } as CSSProperties} />
            <span className="mono">{left > 0 ? `${held ? 'kept warm' : 'warm'} ${fmt(left)}` : 'cooled'}</span>
          </div>
        )
      })}
    </div>
  )
}

function Receipt({ meta, events, agents, kept }: { meta: RoomMeta; events: Event[]; agents: AgentInfo[]; kept?: Record<string, number> }) {
  const rows = useMemo(() => {
    const by = new Map<string, { cost: number; tokens: number; turns: number; ms: number }>()
    for (const e of events) {
      if ((e.kind !== 'say' && e.kind !== 'hands') || (e.kind === 'hands' && e.via === 'cli')) continue
      const who = loginOf(e.kind === 'say' ? e.who : e.to, agents)
      const r = by.get(who) ?? { cost: 0, tokens: 0, turns: 0, ms: 0 }
      r.cost += e.usage?.cost ?? 0
      r.tokens += (e.usage?.input ?? 0) + (e.usage?.output ?? 0) + (e.usage?.cached ?? 0)
      r.turns += 1
      r.ms += e.ms ?? 0
      by.set(who, r)
    }
    for (const [id, s] of Object.entries(meta.aside ?? {})) {
      const who = loginOf(id, agents)
      const r = by.get(who) ?? { cost: 0, tokens: 0, turns: 0, ms: 0 }
      r.cost += s.cost
      r.tokens += s.tokens
      by.set(who, r)
    }
    return [...by.entries()].sort((a, b) => b[1].cost - a[1].cost || b[1].tokens - a[1].tokens)
  }, [events, meta.aside, agents])
  if (!rows.length) return null
  const total = rows.reduce((n, [, r]) => n + r.cost, 0)
  const cut = events.reduce((n, e) => n + ((e.kind === 'say' || e.kind === 'hands') && e.usage?.cut || 0), 0)
  const checks = meta.checkpoints?.length ?? 0
  return (
    <section>
      <h2>Receipt<small title="At API list prices. A subscription is not billed per token.">{!total || rows.every(([who]) => agentOf(who, agents).via === 'api') ? money(total) : costWords(money(total), undefined, true)}</small></h2>
      {rows.map(([who, r]) => {
        const a = agentOf(who, agents)
        return (
          <div key={who} className="receipt">
            <Mark seed={a.mark} size={12} />
            {/* One line: what is too long for it goes, and the turns are left. */}
            <span className="grow">{a.short}{r.turns > 0 && <small><span>{r.turns} turn{r.turns > 1 ? 's' : ''}</span><span>· {lasted(r.ms)}</span></small>}</span>
            <span className="mono">{tokens(r.tokens)}</span>
            <span className="mono amount">{r.cost ? costWords(money(r.cost), a.via, true) : a.via === 'local' ? 'free' : r.tokens ? 'no price' : ''}</span>
          </div>
        )
      })}
      <CacheClock events={events} agents={agents} kept={kept} />
      <div className="memfoot">
        {cut > 0 && `Long command output was shortened by about ${tokens(cut)} tokens. `}
        {checks > 0 ? `${checks} checkpoint${checks > 1 ? 's' : ''} of the folder; hover your message to rewind.` : ''}
      </div>
    </section>
  )
}

const ORDER = (id: string) => (id === 'brief' ? 0 : id === 'decisions' ? 1 : id === 'files' ? 2 : 3)

// What the room knows, and whether each agent has the latest of it. An agent that is behind only
// gets the changes on its next turn, never the whole thing again.
function Memory({ meta, crew }: { meta: RoomMeta; crew: AgentInfo[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const blocks = [...meta.blocks].sort((a, b) => ORDER(a.id) - ORDER(b.id) || b.at - a.at)
  const total = blocks.reduce((n, b) => n + b.text.length / 4, 0)
  const behindOf = (id: string, v: number) => crew.filter((a) => (meta.seen[a.id]?.[id] ?? 0) < v)
  const behind = new Set(blocks.flatMap((b) => behindOf(b.id, b.v).map((a) => a.id))).size
  return (
    <section>
      <h2>Shared memory<small>{blocks.length ? `${tokens(total)} tokens` : ''}</small></h2>
      {!blocks.length && <p className="hint">The brief, answers between agents, changed files and your decisions collect here. Pin any message to add it.</p>}
      {blocks.map((b) => {
        const late = behindOf(b.id, b.v)
        const isOpen = open === b.id
        return (
          <div key={b.id} className={`memrow${isOpen ? ' open' : ''}`}>
            <button className="mem" onClick={() => { setOpen(isOpen ? null : b.id); setDraft(null) }}>
              <span className="grow" title={b.title}><b>{b.title}</b><small>{tokens(b.text.length / 4)}</small></span>
              {late.length
                ? <span className="late">{late.map((a) => <Mark key={a.id} seed={a.mark} size={12} />)}behind</span>
                : <span className="fresh">current</span>}
            </button>
            {isOpen && (
              <div className="memtext">
                {draft === null ? <pre>{b.text}</pre> : <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} />}
                <div className="row">
                  {draft === null ? (
                    <>
                      {b.id !== 'files' && <button className="btn small quiet" onClick={() => setDraft(b.text)}>Edit</button>}
                      {b.id !== 'brief' && <button className="btn small quiet" onClick={() => { desk.call('room:block', meta.id, b.id, null); setOpen(null) }}>Remove</button>}
                    </>
                  ) : (
                    <>
                      <button className="btn small" onClick={() => { desk.call('room:block', meta.id, b.id, draft); setDraft(null) }}>Save</button>
                      <button className="btn small quiet" onClick={() => setDraft(null)}>Cancel</button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
      {blocks.length > 0 && (
        <div className="memfoot">
          {behind > 0 ? `${behind === 1 ? 'One agent is' : `${behind} agents are`} behind. They get only the changes on their next turn.` : 'Everyone has the latest.'}
        </div>
      )}
    </section>
  )
}

// Messages waiting for the room to be free, in the order they will go, right over the message box
// where they were written. Send now stops what runs and sends that one at once; Edit puts it back
// in the box; Remove drops it. Each runs in the mode it was sent in.
const MODE_WORD: Record<Access, string> = { plan: 'Plan', ask: 'Ask', workspace: 'Auto', full: 'Full access' }
function QueueTray({ list, working, busy, act }: { list: Queued[]; working: string; busy: boolean; act: { now(id: string): void; edit(id: string): void; drop(id: string): void } }) {
  if (!list.length) return null
  const modes = new Set(list.map((q) => q.access))
  return (
    <section className="qtray" aria-label={`${list.length} queued message${list.length > 1 ? 's' : ''}`}>
      <header>
        <IconClock /><b>Queued</b><span className="qcount">{list.length}</span>
        <span className="qnote">{busy ? `Goes when ${working || 'the crew'} is done` : 'Going next'}</span>
      </header>
      <ol>
        {list.map((q, i) => {
          const words = q.files?.length && q.text === FILES_ONLY ? '' : q.text.replace(/\s+/g, ' ').trim()
          return (
            <li key={q.id} className="queued">
              <span className="qn" aria-hidden="true">{i + 1}</span>
              <span className="qtext" title={q.text}>
                {words || <i>{q.files!.length} file{q.files!.length > 1 ? 's' : ''}</i>}
                {words && q.files?.length ? <small>+{q.files.length} file{q.files.length > 1 ? 's' : ''}</small> : null}
              </span>
              {modes.size > 1 && q.access && <span className="qmode">{MODE_WORD[q.access]}</span>}
              <button type="button" className="qnow" onClick={() => act.now(q.id)} title={busy ? `Stop ${working || 'what runs'} and send this now. What it did so far is kept.` : 'Send this first'}><IconJump /><span>Send now</span></button>
              <button type="button" className="qback" onClick={() => act.edit(q.id)} aria-label="Edit" title="Back to the message box to edit"><IconEdit /></button>
              <button type="button" className="qdrop" onClick={() => act.drop(q.id)} aria-label="Remove from queue" title="Remove"><IconClose /></button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
