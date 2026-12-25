import { useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react'
import type { RoomSummary } from '../../shared/types'
import { ago, mod, useApp } from '../lib/desk'
import { filterRooms, titles, type History, type RoomFilter, type View } from '../lib/navigation'
import { useMedia } from '../lib/media'
import { useModal } from '../lib/modal'
import { keep, saved } from '../lib/preferences'
import { openReport } from '../lib/report'
import { useBrowser } from '../views/Browser'
import { Logo, Name } from './Logo'
import { Loader } from './bits'
import { PhoneButton } from './Phones'
import { RoomMark } from './RoomState'
import { isLater, roomState, stateWords } from '../../shared/roomstate'
import { whenText } from '../../shared/later'
import {
  IconAgents, IconArchive, IconBack, IconBrowser, IconBubble, IconClock, IconClose, IconFilter, IconFlows,
  IconForward, IconImport, IconInbox, IconKeyboard, IconLibrary, IconMoon, IconMore, IconMuted, IconPin, IconPlus, IconPool,
  IconSave, IconSearch, IconSettings, IconSidebar, IconSun, IconWorkshop,
} from './icons'

type Screen = View['name']
type Go = (view: View) => void
type Context = (room: RoomSummary) => (event: MouseEvent<HTMLButtonElement>) => void
const filters: Record<RoomFilter, string> = { all: 'All rooms', pinned: 'Pinned', working: 'Working', waiting: 'Needs you', archived: 'Archived' }

export function useNavigation() {
  const narrow = useMedia('(max-width: 819px)')
  const tight = useMedia('(max-width: 1099px)')
  const [preference, setPreference] = useState(() => saved<boolean | null>('compactNav', null))
  const [open, setOpen] = useState(false)
  const [shortcuts, setShortcuts] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [filter, setFilter] = useState<RoomFilter>('all')
  const [query, setQuery] = useState('')
  const [width, setWidth] = useState(() => Math.min(352, Math.max(220, Number(saved('navWidth', 250)) || 250)))
  const compact = !narrow && (preference ?? tight)
  const drawer = narrow && open
  const layout = narrow ? (drawer ? 'drawer' : 'hidden') : compact ? 'compact' : 'wide'
  const toggleButton = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const setCompact = (on: boolean) => { setPreference(on); keep('compactNav', on) }
  const hide = () => setOpen(false)
  const toggle = () => narrow ? setOpen(!open) : setCompact(!compact)
  const showRooms = (group: RoomFilter = 'all') => {
    if (narrow) setOpen(true)
    else if (compact) setCompact(false)
    setFiltering(true)
    setQuery('')
    setFilter(group)
    requestAnimationFrame(() => field.current?.focus())
  }
  const clear = () => {
    setFiltering(false)
    setQuery('')
    setFilter('all')
  }
  useEffect(() => { if (!narrow) setOpen(false) }, [narrow])
  useEffect(() => {
    const show = () => showRooms()
    addEventListener('lb:rooms', show)
    return () => removeEventListener('lb:rooms', show)
  })
  return { narrow, compact, drawer, layout, hide, toggle, toggleButton, field, shortcuts, setShortcuts,
    query, setQuery, filter, setFilter, clear, filtering, showRooms, width, setWidth }
}

type Navigation = ReturnType<typeof useNavigation>

export function Sidebar({ nav, view, go, pointer, searchButton, search, importing, ready, square }: {
  nav: Navigation; view: View; go: Go; pointer: Context; searchButton: RefObject<HTMLButtonElement | null>
  search: () => void; importing: () => void; ready: number; square: boolean
}) {
  const { drawer, compact, layout, hide, field, filter, query, filtering, clear } = nav
  const all = useApp(s => s.rooms)
  const version = useApp(s => s.env.version)
  const workshop = useApp(s => s.env.workshop)
  const running = useApp(s => s.running.length)
  const scheduled = useApp(s => s.flows.filter(f => f.on && f.every).length)
  const web = useBrowser()
  const [archived, setArchived] = useState(false)
  const [putOff, setPutOff] = useState(false)
  const [limit, setLimit] = useState(60)
  const rooms = useMemo(() => filterRooms(all, filter, query), [all, filter, query])
  const archive = useMemo(() => filterRooms(all, 'archived', query), [all, query])
  const needs = all.filter(r => r.waiting).length
  // The Agents badge says something is wrong: an agent that was set up and cannot be used now.
  const lapsed = useApp(s => s.agents.filter(a => a.found && !a.ready && !s.settings.disabled.includes(a.id)).length)
  const later = useMemo(() => all.filter(r => !r.archived && isLater(r, Date.now())).sort((a, b) => a.later! - b.later!), [all])
  const sidebar = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useModal(drawer)
  useEffect(() => {
    if (!drawer) return
    return () => { requestAnimationFrame(() => { if (document.activeElement === document.body) nav.toggleButton.current?.focus() }) }
  }, [drawer])
  useEffect(() => {
    setLimit(60)
    if (list.current) list.current.scrollTop = 0
  }, [filter, query])
  const roomId = view.name === 'room' ? view.id : ''
  useEffect(() => {
    if (!roomId || compact || layout === 'hidden') return
    const el = list.current?.querySelector('.sbroom.on')
    if (el) el.scrollIntoView({ block: 'nearest' })
  }, [roomId, layout])

  const route = (name: Exclude<Screen, 'room' | 'new'>, Icon: typeof IconAgents, counter?: number, active?: boolean) => (
    <button className={`sbitem${view.name === name ? ' on' : ''}${name === 'waiting' && needs ? ' needsyou' : ''}`}
      title={titles[name]} aria-current={view.name === name ? 'page' : undefined}
      onClick={() => go({ name })}>
      <Icon /><span>{titles[name]}</span>
      {active ? <Loader size={12} /> : !!counter && <small>{counter}</small>}
    </button>
  )
  const row = (r: RoomSummary) => {
    const here = r.id === roomId
    const state = roomState(r)
    const extra = [state ? stateWords[state] : r.archived ? 'Archived' : '', r.pinned && 'Pinned', r.muted && 'Muted', r.flow && 'Flow'].filter(Boolean)
    return (
      <div className={`sbentry${here ? ' here' : ''}`} key={r.id}>
        <button className={`sbroom${here ? ' on' : ''}${r.archived ? ' archived' : ''}`}
          aria-current={here ? 'page' : undefined}
          onClick={() => go({ name: 'room', id: r.id })} onContextMenu={pointer(r)} title={state ? `${r.name}, ${stateWords[state]}` : r.name}>
          <span className="roomstate" aria-hidden="true">
            {r.pinned ? <IconPin /> : r.flow ? <IconClock /> : <IconBubble />}
          </span>
          <span className="grow">{r.name}{extra.length > 0 && <span className="sr">{', ' + extra.join(', ')}</span>}</span>
          {r.muted && <span className="muted" aria-hidden="true" title="Muted"><IconMuted /></span>}
          {state ? <RoomMark state={state} /> : <small>{ago(r.updated)}</small>}
        </button>
        <button className="entryactions" aria-label={'Actions for ' + r.name} title="Room options" aria-haspopup="menu" onClick={pointer(r)}><IconMore /></button>
      </div>
    )
  }
  const resize = (width: number) => nav.setWidth(Math.max(220, Math.min(352, Math.round(width))))
  const cancelFilter = () => { clear(); sidebar.current?.querySelector<HTMLElement>('.filterrooms')?.focus() }
  return (
    <>
      {drawer && <div className="navveil" aria-hidden="true" onPointerDown={hide} />}
      <aside className="sidebar" id="navigation" ref={sidebar} tabIndex={-1} aria-label="Workspace"
        role={drawer ? 'dialog' : undefined} aria-modal={drawer || undefined} inert={layout === 'hidden'}
        onKeyDown={e => {
          if (e.key !== 'Escape' || e.defaultPrevented) return
          if (filtering) cancelFilter()
          else if (drawer) hide()
          else return
          e.preventDefault()
          e.stopPropagation()
        }}>
        <div className="sbbrand">
          <button className="sbhome" onClick={() => go({ name: 'new' })} title="Home" aria-label="Wolfpack home">
            <span aria-hidden="true"><Logo size={26} /></span><Name height={16} />
          </button>
          {drawer ? <button className="navclose" aria-label="Close sidebar" onClick={hide}><IconClose /></button> :
            <button className="sbfeedback" onClick={() => openReport()} title="Give feedback on Wolfpack" aria-label="Give feedback on Wolfpack"><IconBubble /></button>}
        </div>
        <nav className="routes" aria-label="Workspace pages">
          <button className="sbitem newtask" title="New room" aria-keyshortcuts="Control+N" onClick={() => go({ name: 'new' })}>
            <IconPlus /><span>New room</span><kbd>{mod}N</kbd>
          </button>
          <button className="sbitem navsearch" ref={searchButton} title="Search rooms, messages and actions" aria-keyshortcuts="Control+K" onClick={() => { hide(); search() }}>
            <IconSearch /><span>Search</span><kbd>{mod}K</kbd>
          </button>
          {route('waiting', IconInbox, needs)}
          {route('library', IconLibrary)}
          {route('flows', IconFlows, scheduled, !!running)}
          {route('browser', IconBrowser, undefined, web.tabs.some(t => t.busy))}
          {route('usage', IconPool)}
          {route('savings', IconSave)}
          {compact && <button className="sbitem" aria-label="Browse rooms" title="Browse rooms" onClick={() => nav.showRooms()}><IconBubble /></button>}
        </nav>

        {!compact && <div className="roomindex">
          <div className="sblabel">
            <h2>Rooms</h2>
            <button className="filterrooms" aria-label="Filter rooms" aria-expanded={filtering} title="Filter rooms"
              onClick={() => filtering ? clear() : nav.showRooms()}><IconFilter /></button>
            <button className="sbimport" onClick={() => { hide(); importing() }} title="Import a chat" aria-label="Import a chat"><IconImport /></button>
          </div>
          {filtering && <div className="roomfilter">
            <label><IconSearch /><input ref={field} type="text" value={query} aria-label="Filter by room, folder or agent" placeholder="Room, folder or agent"
              onChange={e => nav.setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && rooms[0]) go({ name: 'room', id: rooms[0].id })
                if (e.key === 'ArrowDown') { e.preventDefault(); list.current?.querySelector<HTMLElement>('.sbroom')?.focus() }
              }} />
              <button onClick={cancelFilter} aria-label="Clear room filters"><IconClose /></button>
            </label>
            <div className="filterchips" role="group" aria-label="Room status">
              {(Object.keys(filters) as RoomFilter[]).map(key => (
                <button key={key} aria-pressed={key === filter} onClick={() => nav.setFilter(key)}>{filters[key]}</button>
              ))}
            </div>
          </div>}
          <div className="sbrooms" ref={list} role="navigation" aria-label="Rooms">
            {rooms.slice(0, limit).map(row)}
            {!rooms.length && <div className="sbempty" role="status">{filtering ? 'No matching rooms.' : 'Your rooms will appear here.'}</div>}
            {rooms.length > limit && <button className="more-rooms" onClick={() => setLimit(n => n + 60)}>Show more rooms</button>}
            {!filtering && later.length > 0 && <>
              <button className="sbarchived" onClick={() => setPutOff(!putOff)} aria-expanded={putOff}>
                <IconClock />{putOff ? 'Hide later' : 'Later'}<small>{later.length}</small>
              </button>
              {putOff && later.map(r => <div className="sbentry" key={r.id}>
                <button className="sbroom" onClick={() => go({ name: 'room', id: r.id })} onContextMenu={pointer(r)} title={r.name}>
                  <span className="roomstate" aria-hidden="true"><IconClock /></span>
                  <span className="grow">{r.name}<span className="sr">, back {whenText(r.later!)}</span></span>
                  <span className="sbwhen">{whenText(r.later!)}</span>
                </button>
                <button className="entryactions" aria-label={'Actions for ' + r.name} title="Room options" aria-haspopup="menu" onClick={pointer(r)}><IconMore /></button>
              </div>)}
            </>}
            {!filtering && archive.length > 0 && <>
              <button className="sbarchived" onClick={() => setArchived(!archived)} aria-expanded={archived}>
                <IconArchive />{archived ? 'Hide archived' : 'Archived'}<small>{archive.length}</small>
              </button>
              {archived && archive.map(row)}
            </>}
          </div>
        </div>}

        <nav className="sbfoot" aria-label="Setup">
          {route('workshop', IconWorkshop, undefined, workshop)}
          {route('agents', IconAgents, lapsed)}
          <div className="sbwith">{route('settings', IconSettings)}<PhoneButton /></div>
          {square && !compact && <div className="sbversion">Wolfpack {version}</div>}
        </nav>
        {layout === 'wide' && <div className="navresize" role="separator" aria-label="Sidebar width" aria-orientation="vertical"
          tabIndex={0} aria-valuemin={220} aria-valuemax={352} aria-valuenow={nav.width}
          onPointerDown={e => { if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId) }}
          onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX) }}
          onLostPointerCapture={() => keep('navWidth', nav.width)}
          onDoubleClick={() => { resize(250); keep('navWidth', 250) }}
          onKeyDown={e => {
            const next = ({ ArrowLeft: nav.width - 12, ArrowRight: nav.width + 12, Home: 220, End: 352, Enter: 250 } as Record<string, number>)[e.key]
            if (next !== undefined) { e.preventDefault(); resize(next); keep('navWidth', Math.min(352, Math.max(220, next))) }
          }} />}
      </aside>
    </>
  )
}

export function WorkspaceBar({ nav, go, history, step, ready, day, switchMode, search }: {
  nav: Navigation; go: Go; history: History; step: (where: -1 | 1) => void; ready: number; day: boolean
  switchMode: (e: MouseEvent<HTMLButtonElement>) => void; search: () => void
}) {
  const { view } = history
  const label = nav.layout === 'wide' ? 'Collapse sidebar' : 'Open sidebar'
  return (
    <header className="workspacebar" inert={nav.drawer}>
      <button className="iconbtn" ref={nav.toggleButton} aria-label={label} aria-controls="navigation" aria-expanded={nav.layout === 'wide' || nav.drawer}
        title={label + ' (' + mod + 'B)'} onClick={nav.toggle}><IconSidebar /></button>
      <button className="iconbtn navback" aria-label="Go back" title="Go back (Alt+Left)" disabled={!history.past.length} onClick={() => step(-1)}><IconBack /></button>
      <button className="iconbtn navforward" aria-label="Go forward" title="Go forward (Alt+Right)" disabled={!history.future.length} onClick={() => step(1)}><IconForward /></button>
      {view.name === 'room' ? <div id="room-tools" /> : <><span className="where">{titles[view.name]}</span><span className="spacer" /></>}
      {view.name !== 'room' && <button className="availability" onClick={() => go({ name: 'agents' })} title="Manage agents">
        <i className={ready ? 'up' : ''} />{ready ? `${ready} agent${ready === 1 ? '' : 's'} ready` : 'Set up an agent'}
      </button>}
      {nav.narrow && <button className="iconbtn narrowsearch" aria-label="Search" title="Search" onClick={search}><IconSearch /></button>}
      <button className="iconbtn navmode" title={day ? 'Switch to night' : 'Switch to day'} aria-label={day ? 'Switch to night' : 'Switch to day'} onClick={switchMode}>
        {day ? <IconMoon /> : <IconSun />}
      </button>
      <button className="iconbtn navkeys" title="Keyboard shortcuts (F1)" aria-label="Keyboard shortcuts" onClick={() => nav.setShortcuts(true)}><IconKeyboard /></button>
    </header>
  )
}

// In two columns that fill from the top: the long group of the room first, so neither leaves a hole.
const groups = [
  ['In a room', ['Find in the room, or in the file or terminal in focus', mod + 'F'], ['Toggle room panel', mod + '\\'], ['Commit changes', mod + 'Shift+G'], ['Files beside the chat', mod + 'E'], ['Find a file by name', mod + 'P'],
    ['Comment on the selected lines of a file', mod + 'Shift+C'], ['Terminal: open, go to, leave', mod + 'J'], ['Selected terminal output into the message box', mod + 'Shift+Enter'], ['Next / previous message outside the editor', 'J / K'],
    ['Send a message', 'Enter'], ['Send now while agents work; on New room, start and stay', mod + 'Enter'], ['Put the message aside', mod + 'S'], ['Paste as text, not as a file', mod + 'Shift+V'], ['Insert a line', 'Shift+Enter'], ['Recall the last draft sent from this box', '↑'], ['Dismiss or stop', 'Esc']],
  ['Start a message', ['Mention an agent, a file or a folder', '@'], ['Ask beside the room', '/btw'], ['Commands and skills', '/'], ['Run a shell command', '!']],
  ['Navigate', ['New room', mod + 'N'], ['New window', mod + 'Shift+N'], ['Search and commands', mod + 'K'], ['Back / forward', 'Alt+← / →'], ['Switch between recent rooms', 'Ctrl+Tab'], ['Next / previous room that needs you', 'F8 / Shift+F8'],
    ['Toggle sidebar', mod + 'B'], ['Filter rooms', mod + 'Shift+K'], ['First nine rooms', mod + '1–9'], ['Settings', mod + ',']],
  ['Pages', ['Library', mod + 'Shift+L'], ['Browser', mod + 'Shift+B'], ['Agents', mod + 'Shift+A'], ['Flows', mod + 'Shift+F'],
    ['Usage', mod + 'Shift+U'], ['Savings', mod + 'Shift+S'], ['Keyboard shortcuts', 'F1']],
  ['On the canvas, with it in focus', ['Select, move the view, mark a frame, comment', 'V H F C'], ['Move the view while held', 'Space'], ['Zoom in / out', '+ / −'], ['Show everything / at actual size', '0 / 1'],
    ['Undo your own last step', mod + 'Z'], ['Duplicate what is selected', mod + 'D'], ['Remove what is selected', 'Delete'], ['Go into / step out of what is selected', 'Enter / Esc']],
] as const

export function Shortcuts({ close }: { close: () => void }) {
  useModal()
  return (
    <div className="scrim center" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className="sheetcard shortcuts" role="dialog" aria-modal aria-label="Keyboard shortcuts"
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }}>
        <header className="row"><h2 className="grow">Keyboard shortcuts</h2><button className="iconbtn" aria-label="Close" onClick={close}><IconClose /></button></header>
        <div className="keygroups">
          {groups.map(([name, ...items]) => (
            <section key={name}><h3>{name}</h3>
              <dl>{items.map(([action, key]) => <div key={action}><dt>{action}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
