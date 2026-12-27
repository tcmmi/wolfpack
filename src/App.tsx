import { startTransition, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { roomsRoot } from '../shared/former'
import type { Hit, RoomSummary } from '../shared/types'
import { Loader } from './ui/bits'
import { DeleteRoomItem } from './ui/GitBar'
import { Sidebar, WorkspaceBar, Shortcuts, useNavigation } from './ui/Navigation'
import { keep, saved } from './lib/preferences'
import { destination, filterRooms, navigate, type History, type View } from './lib/navigation'
import { RoomView } from './views/Room'
import { NewRoom } from './views/NewRoom'
import { Notices } from './ui/Notices'
import { TroubleBar } from './ui/Trouble'
import { MenuAt, menuPoint } from './ui/Access'
import { Viewer } from './ui/Viewer'
import { Guard } from './ui/Guard'
import { openReport, type ReportOpen } from './lib/report'
import { Browser } from './views/Browser'
import { Agents } from './views/Agents'
import { Settings } from './views/Settings'
import { Flows } from './views/Flows'
import { Usage } from './views/Usage'
import { WaitingPage } from './views/Waiting'
import { Savings } from './views/Savings'
import { FreeModels } from './views/Free'
import { Library } from './views/Library'
import { Workshop } from './views/Workshop'
import { ReportSheet } from './views/Report'
// The first screen of a fresh install is part of the first load, so nothing waits for it.
import { Onboarding } from './views/Onboarding'
import { ImportSheet } from './views/Import'
import { Palette, type Command } from './views/Palette'
import { Switcher } from './ui/Switcher'
import { touch } from '../shared/recent'
import { autoNote, type ToolUpdate } from '../shared/versions'
import { THEMES, asciiOf, reachOf, themeOf, tokens, withTune, type AsciiId, type Mode, type Reach, type Theme, type ThemeId } from './lib/themes'
import { loadCustom, saveCustom, themeBrief } from './lib/custom'
import { codeColours, wellOf } from './lib/codecolors'
import { NO_TUNE, tuned, type Tune } from './lib/tune'
import { loadTweaks, saveTweaks, withTweak, type Tweak } from './lib/tweaks'
import { putCommand } from './lib/skills'
import { openPhone } from './lib/phone'
import { openTile } from './lib/kinds'
import { nextRoom, unseen } from '../shared/roomstate'
import { whenText } from '../shared/later'
import { LeaveSheet } from './ui/LeaveSheet'
import { askLater, LaterSheet } from './ui/LaterSheet'
import { toastPlace, type Tell, type ToastAction } from './lib/toast'
import { startAccess, keepAccess } from '../shared/access'
import { Comfort } from './ui/Comfort'
import { reduced } from './lib/still'
import { ago, boot, desk, mod, reload, unavailable, useApp, type Access } from './lib/desk'

export type { View } from './lib/navigation'
export type Look = 'wolfpack' | 'neyra'

const waiting = <div className="booting" role="status"><Loader size={18} /><span>Loading…</span></div>
const steps = (n: number) => `${n} step${n === 1 ? '' : 's'}`
const calm = () => !document.startViewTransition || reduced()

// Native view transitions for every change a person makes. Elements that share a
// view-transition-name morph into each other; everything else crossfades.
export function flow(change: () => void, animate = true) {
  if (!animate || calm()) return change()
  document.startViewTransition(() => flushSync(change))
}

let revealing: ViewTransition | null = null

// The new theme grows out of the point that was clicked, as one circle over the old one.
function reveal(change: () => void, at?: { x: number; y: number }) {
  if (calm()) return change()
  const x = at?.x ?? innerWidth - 120
  const y = at?.y ?? innerHeight - 60
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  const root = document.documentElement
  root.classList.add('revealing')
  const t = document.startViewTransition(() => flushSync(change))
  revealing = t
  // A transition that is skipped, by a second click or a hidden window, rejects ready.
  t.ready.then(() => root.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
    { duration: 620, easing: 'cubic-bezier(.65,0,.25,1)', pseudoElement: '::view-transition-new(root)' },
  ), () => {})
  // Only the newest reveal takes the class off, or a quick second switch would crossfade.
  t.finished.catch(() => {}).finally(() => { if (revealing === t) root.classList.remove('revealing') })
}

// A build from the Workshop that is only tried out, out of sight (electron/start.ts).
const trial = new URLSearchParams(location.search).has('trial')

// A toast that reports a failure keeps its Report this button and stays a little longer.
const failure = (t: string) => /\b(fail(ed|s)?|error|could ?n[o']t|cannot|can't|not found|denied|refused|unable|timed out|crash)/i.test(t)

export function App() {
  // 'theme' has always held dark or light, so it stays the mode; the theme is saved beside it.
  const [mode, setModeState] = useState<Mode>(saved<string>('theme', 'dark') === 'light' ? 'light' : 'dark')
  // Themes a person made, and the one being made right now, shown on the app before it is saved.
  const [custom, setCustom] = useState<Theme[]>(loadCustom)
  const [theme, setThemeState] = useState<ThemeId>(() => themeOf(saved('palette', 'wolfpack'), custom).id)
  const [preview, setPreview] = useState<Theme | null>(null)
  const [reach, setReachState] = useState<Reach>(() => reachOf(saved('reach', 'balanced')))
  // The ASCII colour and the single colours changed by hand belong to the theme they were set on.
  const [tweaks, setTweaks] = useState(loadTweaks)
  const ascii: AsciiId = tweaks[theme]?.ascii ?? 'theme'
  const tune: Tune = tweaks[theme]?.tune ?? NO_TUNE
  const tweak = (change: Tweak) => setTweaks((all) => { const next = withTweak(all, theme, change); saveTweaks(next); return next })
  const setAscii = (a: AsciiId) => tweak({ ascii: a })
  const setTune = (t: Tune) => tweak({ tune: t })
  const [look, setLookState] = useState<Look>(() => ((new URLSearchParams(location.search).get('look') ?? saved('look', 'wolfpack')) === 'neyra' ? 'neyra' : 'wolfpack'))
  const [ready, setReady] = useState<boolean>(() => trial || saved<unknown>('ready', false) === true)
  const [arriving, setArriving] = useState(false)
  // Every launch starts at home, except right after an update, which reopens the page it left.
  const [history, dispatch] = useReducer(navigate, undefined, (): History => {
    const room = new URLSearchParams(location.search).get('room')
    if (room) return { past: [], view: { name: 'room', id: room }, future: [] }
    const back = saved<View | null>('resume', null)
    try { localStorage.removeItem('lb.resume') } catch {}
    return { past: [], view: back && typeof back === 'object' ? destination(back) : { name: 'new' }, future: [] }
  })
  const { view } = history
  const nav = useNavigation()
  const [palette, setPalette] = useState(false)
  // The rooms last visited, newest first: Ctrl+Tab and the palette's Recent group read it.
  const [recent, setRecent] = useState<string[]>(() => { const r = saved<unknown>('recent', []); return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string') : [] })
  const [toast, setToast] = useState<{ text: string; id: number; action?: ToastAction } | null>(null)
  const [report, setReport] = useState<ReportOpen | null>(null)
  const [importing, setImporting] = useState(false)
  useEffect(() => {
    const leaving = () => keep('resume', destination(view))
    addEventListener('lb:restarting', leaving)
    return () => removeEventListener('lb:restarting', leaving)
  })
  // Deep links from inside components, such as See all agents in the crew menu.
  useEffect(() => {
    const to = (e: Event) => go((e as CustomEvent<View>).detail)
    addEventListener('lb:go', to)
    return () => removeEventListener('lb:go', to)
  })
  useEffect(() => {
    const open = (e: Event) => setReport((e as CustomEvent<ReportOpen>).detail ?? {})
    addEventListener('lb:report', open)
    return () => removeEventListener('lb:report', open)
  }, [])
  const [access, setAccessState] = useState<Access>(() => startAccess(saved<Access>('access', 'workspace')))
  const [workspace, setWorkspaceState] = useState<string>(() => { const w = saved<unknown>('workspace', ''); return typeof w === 'string' ? w : '' })
  const loaded = useApp((s) => s.loaded)
  const all = useApp((s) => s.rooms)
  // Pinned rooms lead the list; archived ones leave it and wait under their own heading.
  const rooms = useMemo(() => filterRooms(all, 'all', ''), [all])
  const [ctx, setCtx] = useState<{ room: RoomSummary; x: number; y: number; from: HTMLElement } | null>(null)
  const menuFor = (room: RoomSummary) => (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault()
    setCtx({ room, ...menuPoint(e), from: e.currentTarget })
  }
  const agents = useApp((s) => s.agents)
  const skills = useApp((s) => s.skills)
  const flows = useApp((s) => s.flows)
  const env = useApp((s) => s.env)

  useEffect(() => { boot() }, [])
  // The page died and was loaded again by the main process: say so once it is up.
  useEffect(() => { desk.call('page:back').then((why: string | null) => { if (why) say('Wolfpack stopped and was reloaded. Your rooms and what you were typing are kept.') }).catch(() => {}) }, [])
  // An empty workspace means each room makes its own folder. Older installs saved the shared root
  // as their folder by default; that now means the same thing.
  useEffect(() => { if (workspace && roomsRoot(workspace, env.cwd)) setWorkspaceState('') }, [env.cwd, workspace])
  // The theme's colours go on the root as custom properties, and the ASCII colour after them, on
  // its own or following the theme. data-glyphs says a ramp is in use, so the bands, the field,
  // the strips and the dot fields colour themselves; without it they are ink.
  const painted = useRef<string[]>([])
  useLayoutEffect(() => {
    const root = document.documentElement
    const t = preview ?? themeOf(theme, custom)
    // A theme still being made is shown as itself.
    const a = asciiOf(preview ? 'theme' : ascii)
    const set: Record<string, string> = tokens(preview ? t : withTune(t, mode, tune[mode]), mode, reach)
    const own = a.id === 'theme' || a.id === 'ink' ? null : a[mode]!
    own?.forEach((c, i) => { set[`--glyph-${i + 1}`] = c })
    // The tune goes last, so a colour picked by hand wins over the theme's.
    if (!preview) Object.assign(set, tuned(tune, mode))
    // Code is written in the colours that ended up on the root, so a tune or an ASCII colour of
    // its own carries into it.
    Object.assign(set, codeColours({ accent: set['--accent'], block: set['--block'], glyphs: [1, 2, 3, 4].map((i) => set[`--glyph-${i}`]), well: /^#/.test(set['--well'] ?? '') ? set['--well'] : wellOf(t, mode), mode }))
    for (const k of painted.current) if (!(k in set)) root.style.removeProperty(k)
    for (const [k, v] of Object.entries(set)) root.style.setProperty(k, v)
    painted.current = Object.keys(set)
    root.dataset.theme = mode
    root.dataset.palette = t.id
    if (own || a.id === 'theme') root.dataset.glyphs = ''
    else delete root.dataset.glyphs
    root.dataset.ascii = a.id
    root.dataset.reach = reach
    keep('reach', reach)
    keep('theme', mode)
    if (!preview) keep('palette', t.id)
    desk.call('theme', mode === 'dark')
  }, [theme, mode, ascii, custom, preview, tweaks, reach])
  useLayoutEffect(() => { document.documentElement.dataset.look = look; keep('look', look) }, [look])
  // Every window shares one saved appearance, so a change made in one is put on in the others.
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      const key = e.key?.startsWith('lb.') ? e.key.slice(3) : ''
      if (key === 'theme') setModeState(saved<string>('theme', 'dark') === 'light' ? 'light' : 'dark')
      if (key === 'palette' || key === 'themes') {
        const list = loadCustom()
        setCustom(list)
        setThemeState(themeOf(saved('palette', 'wolfpack'), list).id)
      }
      if (key === 'tweaks') setTweaks(loadTweaks())
      if (key === 'reach') setReachState(reachOf(saved('reach', 'balanced')))
      if (key === 'look') setLookState(saved<string>('look', 'wolfpack') === 'neyra' ? 'neyra' : 'wolfpack')
      if (key === 'ready') setReady(saved<unknown>('ready', false) === true)
    }
    addEventListener('storage', sync)
    return () => removeEventListener('storage', sync)
  }, [])
  useLayoutEffect(() => { document.documentElement.dataset.platform = /^Win/.test(navigator.platform) ? 'win32' : /Mac/.test(navigator.platform) ? 'darwin' : 'linux' }, [])
  const searchButton = useRef<HTMLButtonElement>(null)
  const listed = useRef(new Set<string>())
  const first = useRef(true)
  // Archived rooms still exist, so archiving the open room leaves it open; only a deleted room sends you home.
  useEffect(() => {
    if (!loaded) return
    const ids = new Set(all.map((r) => r.id))
    const removed = new Set([...listed.current].filter(id => !ids.has(id)))
    if (first.current && view.name === 'room' && !ids.has(view.id)) removed.add(view.id)
    listed.current = ids
    first.current = false
    if (removed.size) dispatch({ remove: removed })
  }, [loaded, all, view])

  const setTheme = (t: ThemeId, e?: MouseEvent) => { if (t !== theme) reveal(() => setThemeState(t), e && { x: e.clientX, y: e.clientY }) }
  // A theme saved from the editor or from an agent's offer in a room replaces one with its id, or
  // joins the list, and is put on at once.
  const keepTheme = useCallback((t: Theme) => {
    setCustom((list) => { const next = [...list.filter((x) => x.id !== t.id), t]; saveCustom(next); return next })
    setPreview(null)
    setThemeState(t.id)
  }, [])
  const dropTheme = (id: string) => {
    const next = custom.filter((x) => x.id !== id)
    setCustom(next)
    saveCustom(next)
    setTweaks((all) => { const rest = withTweak(all, id, { ascii: 'theme', tune: NO_TUNE }); saveTweaks(rest); return rest })
    if (theme === id) setTheme('wolfpack')
  }
  useEffect(() => {
    const offer = (e: Event) => keepTheme((e as CustomEvent<Theme>).detail)
    const show = (e: Event) => setPreview((e as CustomEvent<Theme | null>).detail)
    addEventListener('lb:theme', offer)
    addEventListener('lb:theme-preview', show)
    return () => { removeEventListener('lb:theme', offer); removeEventListener('lb:theme-preview', show) }
  }, [keepTheme])
  const themeWithAgent = () => go({ name: 'new', text: themeBrief(themeOf(theme, custom)), send: true })
  const setMode = (m: Mode, e?: MouseEvent) => { if (m !== mode) reveal(() => setModeState(m), e && { x: e.clientX, y: e.clientY }) }
  const setLook = (l: Look) => flow(() => setLookState(l))
  const setReach = (r: Reach, e?: MouseEvent) => { if (r !== reach) reveal(() => setReachState(r), e && { x: e.clientX, y: e.clientY }) }
  const setAccess = (a: Access) => { setAccessState(a); const k = keepAccess(a); if (k) keep('access', k) }
  const setWorkspace = (w: string) => { setWorkspaceState(w); keep('workspace', w) }
  const toastRef = useRef(toast)
  toastRef.current = toast
  const say: Tell = useCallback((text, action) => setToast({ text, id: Date.now(), action }), [])
  // The timer waits while the pointer or focus is on the toast; a failure stays until it is dismissed.
  const [toastHeld, holdToast] = useState(false)
  useEffect(() => {
    if (!toast || toastHeld || failure(toast.text)) return
    const t = setTimeout(() => setToast(null), toast.action ? 6000 : 2800)
    return () => clearTimeout(t)
  }, [toast, toastHeld])
  useEffect(() => { if (!toast) holdToast(false) }, [toast])
  // A toast keeps off the message box: placed before it is painted, and again when the window changes.
  const toastEl = useRef<HTMLDivElement>(null)
  const [toastAt, setToastAt] = useState<{ left: number; bottom: number }>()
  useLayoutEffect(() => {
    if (!toast) return
    const place = () => setToastAt(toastPlace(toastEl.current))
    place()
    addEventListener('resize', place)
    return () => removeEventListener('resize', place)
  }, [toast])

  // Page changes are plain state changes: the new page rises in with CSS and the sidebar highlight
  // simply sits on the current item. A view transition here snapshotted the whole window and cost
  // a frame each time.
  const go = (v: View) => {
    setPalette(false)
    nav.hide()
    nav.setShortcuts(false)
    startTransition(() => dispatch({ to: v }))
  }
  const step = (direction: -1 | 1) => { nav.hide(); startTransition(() => dispatch({ step: direction })) }
  // The next room that needs the person; with 'result' the next that failed or finished while they were away.
  const goNext = (dir: 1 | -1, kind: 'needs' | 'result' = 'needs') => {
    const id = nextRoom(filterRooms(all, 'all', ''), view.name === 'room' ? view.id : undefined, dir, Date.now(), kind)
    if (id) go({ name: 'room', id })
    else say(kind === 'needs' ? 'No other room needs you' : 'No other room has a result to look at')
  }
  const openPalette = (open: boolean) => { if (open) nav.hide(); setPalette(open) }
  useEffect(() => desk.on('open-room', (id: string) => go({ name: 'room', id })), [])
  // A tool update that installed by itself (Settings, Install tool updates by themselves) is told.
  useEffect(() => desk.on('tools:auto', (u: ToolUpdate) => {
    const name = ({ claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', gemini: 'Gemini CLI' } as Record<string, string>)[u.id] ?? u.id
    const note = autoNote(u, name)
    if (note) say(note)
  }), [])
  // The app is on the screen, which is how the person's own build proves itself. One that is tried
  // out has to draw the Workshop too, since that is where the way back is.
  const drawn = loaded && (!trial || view.name === 'workshop')
  useEffect(() => { if (drawn) void desk.call('drawn'); else if (loaded) go({ name: 'workshop' }) }, [drawn, loaded])
  // The main process is told which room this window is on, and the window is named after it, so
  // the Window menu and a notification can find it.
  const here = view.name === 'room' ? view.id : null
  const title = here ? all.find((r) => r.id === here)?.name : ''
  useEffect(() => { desk.call('window:view', here) }, [here])
  useEffect(() => { if (here) setRecent((r) => { const next = touch(r, here); keep('recent', next); return next }) }, [here])
  useEffect(() => { document.title = title || 'Wolfpack' }, [title])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!ready || e.defaultPrevented || e.isComposing || document.querySelector('.scrim:not(.leaving), [role=menu], .viewer')) return
      const k = e.key.toLowerCase()
      // In a text field Alt+arrows belong to the field (on macOS they move by word).
      const editing = (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable=true]')
      if (e.altKey && !editing && !e.shiftKey && !e.ctrlKey && !e.metaKey && (k === 'arrowleft' || k === 'arrowright')) {
        e.preventDefault()
        step(k === 'arrowleft' ? -1 : 1)
        return
      }
      if (k === 'f1' || ((e.metaKey || e.ctrlKey) && k === '/')) {
        e.preventDefault()
        nav.hide()
        nav.setShortcuts(true)
        return
      }
      if (k === 'z' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !editing && toastRef.current?.action) { e.preventDefault(); toastRef.current.action.run(); setToast(null); return }
      if (k === 'f8' && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); goNext(e.shiftKey ? -1 : 1); return }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return
      if (k === 'b' && !e.shiftKey) { e.preventDefault(); nav.toggle() }
      if (k === 'j' && !e.shiftKey && view.name === 'room') { e.preventDefault(); dispatchEvent(new CustomEvent('lb:term', { detail: { do: 'toggle' } })) }
      if (k === 'k') { e.preventDefault(); if (e.shiftKey) nav.showRooms(); else openPalette(true) }
      if (k === 'n' && e.shiftKey) { e.preventDefault(); desk.call('window:new') }
      else if (k === 'n') { e.preventDefault(); go({ name: 'new' }) }
      if (k === ',') { e.preventDefault(); go({ name: 'settings' }) }
      if (e.shiftKey && k === 'f') { e.preventDefault(); go({ name: 'flows' }) }
      if (e.shiftKey && k === 'u') { e.preventDefault(); go({ name: 'usage' }) }
      if (e.shiftKey && k === 's') { e.preventDefault(); go({ name: 'savings' }) }
      if (e.shiftKey && k === 'a') { e.preventDefault(); go({ name: 'agents' }) }
      if (e.shiftKey && k === 'l') { e.preventDefault(); go({ name: 'library' }) }
      if (e.shiftKey && k === 'b') { e.preventDefault(); go({ name: 'browser' }) }
      if (/^[1-9]$/.test(k) && rooms[Number(k) - 1]) { e.preventDefault(); go({ name: 'room', id: rooms[Number(k) - 1].id }) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const finish = (folder: string | null) => {
    if (folder) setWorkspace(folder)
    keep('ready', true)
    setReady(true)
    setArriving(true)
    setTimeout(() => setArriving(false), 1100)
  }

  if (!loaded) return waiting
  if (!ready) return <Onboarding onDone={finish} workspace={workspace} theme={theme} setTheme={setTheme} mode={mode} setMode={setMode} />

  // Rooms with one name are told apart by their folder.
  const folderName = (w: string) => w.split(/[\\/]/).filter(Boolean).pop() ?? ''
  const twins = new Set(all.map((r) => r.name).filter((n, i, a) => a.indexOf(n) !== i))
  const commands: Command[] = palette ? [
    { group: 'Actions', label: 'New room', hint: `${mod}N`, run: () => go({ name: 'new' }) },
    { group: 'Actions', label: 'New window', hint: `${mod}⇧N`, run: () => { desk.call('window:new') } },
    ...[...rooms, ...filterRooms(all, 'archived', '')].map((r) => ({ group: 'Rooms' as const, room: r.id, find: `${folderName(r.workspace)} ${r.crew.join(' ')}`, label: r.name, hint: [r.archived ? 'archived' : r.waiting ? 'needs you' : r.busy ? 'working' : ago(r.updated), twins.has(r.name) ? folderName(r.workspace) : ''].filter(Boolean).join(' · '), run: () => go({ name: 'room', id: r.id }) })),
    ...skills.map((s) => ({ group: 'Skills' as const, label: s.name, hint: steps(s.steps.length), run: () => go({ name: 'new', skill: s }) })),
    ...flows.map((f) => ({ group: 'Flows' as const, label: `Run ${f.name}`, hint: steps(f.steps.length), run: async () => { const room = await desk.call('flows:run', f.id); if (room) go({ name: 'room', id: room }) } })),
    { group: 'Go to', label: 'Needs you', hint: 'Decisions and approvals', run: () => go({ name: 'waiting' }) },
    { group: 'Go to', label: 'Free models', hint: 'Agents', run: () => go({ name: 'free' }) },
    { group: 'Go to', label: 'Next room that needs you', hint: 'F8', run: () => goNext(1) },
    { group: 'Go to', label: 'Previous room that needs you', hint: '⇧F8', run: () => goNext(-1) },
    { group: 'Go to', label: 'Next finished or failed room', hint: 'Not yet looked at', run: () => goNext(1, 'result') },
    { group: 'Actions', label: 'Filter rooms', hint: mod + '⇧K', run: () => nav.showRooms() },
    { group: 'Actions', label: 'Archived rooms', hint: 'Browse', run: () => nav.showRooms('archived') },
    { group: 'Actions', label: 'Keyboard shortcuts', hint: 'F1', run: () => nav.setShortcuts(true) },
    { group: 'Actions', label: 'Toggle sidebar', hint: mod + 'B', run: nav.toggle },
    { group: 'Go to', label: 'Flows', hint: `${mod}⇧F`, run: () => go({ name: 'flows' }) },
    { group: 'Go to', label: 'Usage', hint: `${mod}⇧U`, run: () => go({ name: 'usage' }) },
    { group: 'Go to', label: 'Savings', hint: `${mod}⇧S`, run: () => go({ name: 'savings' }) },
    { group: 'Go to', label: 'Library', hint: `${mod}⇧L`, run: () => go({ name: 'library' }) },
    { group: 'Go to', label: 'Workshop', hint: 'Add what Wolfpack is missing', run: () => go({ name: 'workshop' }) },
    { group: 'Go to', label: 'Browser', hint: `${mod}⇧B`, run: () => go({ name: 'browser' }) },
    { group: 'Actions', label: 'New flow', hint: 'Flows', run: () => go({ name: 'flows', edit: 'new' }) },
    { group: 'Actions', label: 'Put the message aside', hint: `${mod}S`, run: () => dispatchEvent(new Event('lb:putaside')) },
    ...(view.name === 'room' ? [
      { group: 'Actions' as const, label: 'Files beside the chat', hint: `${mod}E`, run: () => { openTile(view.id, 'files') } },
      { group: 'Actions' as const, label: 'Find a file by name', hint: `${mod}P`, run: () => { dispatchEvent(new CustomEvent('lb:findfile', { detail: { room: view.id } })) } },
      { group: 'Actions' as const, label: 'Canvas beside the chat', hint: 'What agents draw', run: () => { openTile(view.id, 'canvas') } },
      { group: 'Actions' as const, label: 'Ask beside the room', hint: '/btw', run: () => putCommand('/btw') },
      { group: 'Actions' as const, label: 'Set up this project', hint: 'Hooks, skills and tools that fit it', run: () => { desk.call('room:send', view.id, '/setup', access) } },
    ] : []),
    { group: 'Actions', label: 'Show or hide the terminal', hint: `${mod}J`, run: () => { if (view.name === 'room') dispatchEvent(new CustomEvent('lb:term', { detail: { do: 'toggle' } })); else say('Open a room first, then its terminal') } },
    { group: 'Actions', label: 'New shell in the terminal', hint: 'Terminal', run: () => { if (view.name === 'room') dispatchEvent(new CustomEvent('lb:term', { detail: { do: 'new' } })); else say('Open a room first, then its terminal') } },
    { group: 'Actions', label: 'Commit changes', hint: `${mod}⇧G`, run: () => { if (view.name === 'room') dispatchEvent(new CustomEvent('lb:gitcommit', { detail: { room: view.id } })); else say('Open a room first, then commit its changes') } },
    { group: 'Actions', label: 'Find skills', hint: 'Skill researcher: say what for, the crew searches', run: () => (view.name === 'room' || view.name === 'new' ? putCommand('/skills') : go({ name: 'new', text: '/skills ' })) },
    { group: 'Actions', label: 'Import a chat', hint: 'From Claude Code, Codex, Gemini CLI or Grok', run: () => setImporting(true) },
    { group: 'Actions', label: 'Open on your phone', hint: 'Scan a code with its camera', run: () => openPhone() },
    { group: 'Go to', label: 'Agents', hint: `${mod}⇧A`, run: () => go({ name: 'agents' }) },
    { group: 'Go to', label: 'Settings', hint: `${mod},`, run: () => go({ name: 'settings' }) },
    { group: 'Actions', label: mode === 'dark' ? 'Switch to day' : 'Switch to night', hint: 'Appearance', run: () => setMode(mode === 'dark' ? 'light' : 'dark') },
    ...[...THEMES, ...custom].filter((t) => t.id !== theme).map((t) => ({ group: 'Actions' as const, label: `Theme: ${t.name}`, hint: t.note, run: () => setTheme(t.id) })),
    { group: 'Actions', label: 'Make a theme with an agent', hint: 'Appearance', run: themeWithAgent },
    { group: 'Actions', label: look === 'neyra' ? 'Look: Wolfpack' : 'Look: Square', hint: 'Appearance', run: () => setLook(look === 'neyra' ? 'wolfpack' : 'neyra') },
    { group: 'Actions', label: 'Check for agents again', hint: 'Agents', run: async () => { await reload.agents(); say('Checked again') } },
    { group: 'Actions', label: 'Mode: Plan', hint: 'Read and plan only', run: () => setAccess('plan') },
    { group: 'Actions', label: 'Mode: Ask', hint: 'Changes wait for your OK', run: () => setAccess('ask') },
    { group: 'Actions', label: 'Mode: Auto', hint: 'Free inside the folder', run: () => setAccess('workspace') },
    { group: 'Actions', label: 'Mode: Full access', hint: 'Anything on this computer', run: () => setAccess('full') },
  ] : []
  const openHit = (h: Hit) => go({ name: 'room', id: h.room, focus: h.event })

  const ready_ = agents.filter((a) => !unavailable(a)).length
  return (
    <div className={`app${arriving ? ' arriving' : ''}`} data-nav={nav.layout} data-view={view.name}
      style={{ '--nav-width': nav.width + 'px' } as CSSProperties}>
      <Comfort />
      <button className="skip" inert={nav.drawer} onClick={() => document.getElementById('workspace')?.focus()}>Skip to workspace</button>
      <Sidebar nav={nav} view={view} go={go} pointer={menuFor} searchButton={searchButton} search={() => openPalette(true)}
        importing={() => setImporting(true)} ready={ready_} square={look === 'neyra'} />
      <WorkspaceBar nav={nav} go={go} history={history} step={step} ready={ready_} day={mode === 'light'}
        switchMode={e => setMode(mode === 'dark' ? 'light' : 'dark', e)} search={() => openPalette(true)} />
      <main className="sheet" id="workspace" tabIndex={-1} inert={nav.drawer}>
        <TroubleBar />
        <Suspense fallback={waiting}>
        <Guard key={view.name === 'room' ? `room:${view.id}` : view.name}>
        {view.name === 'room' && <RoomView key={view.id} id={view.id} focus={view.focus} access={access} setAccess={setAccess} open={(id) => go({ name: 'room', id })} say={say} />}
        {view.name === 'new' && <NewRoom key={view.skill?.id ?? (view.pack ? `${view.pack}:${view.crew?.join(',') ?? ''}` : undefined) ?? (view.send ? 'send' : 'new')} skill={view.skill} pack={view.pack} text={view.text} send={view.send} suggested={view.crew} onCreated={(id) => go({ name: 'room', id })} go={go} say={say} access={access} setAccess={setAccess} workspace={workspace} setWorkspace={setWorkspace} />}
        {view.name === 'agents' && <Agents add={view.add} id={view.id} go={go} say={say} />}
        {view.name === 'free' && <FreeModels go={go} say={say} />}
        {view.name === 'flows' && <Flows key={view.edit ?? view.template ?? 'list'} edit={view.edit} template={view.template} go={go} say={say} workspace={workspace || env.cwd} />}
        {view.name === 'usage' && <Usage go={go} say={say} />}
        {view.name === 'waiting' && <WaitingPage go={go} access={access} />}
        {view.name === 'savings' && <Savings go={go} />}
        {view.name === 'library' && <Library tool={view.tool} go={go} say={say} />}
        {view.name === 'workshop' && <Workshop go={go} say={say} />}
        {view.name === 'browser' && <Browser say={say} covered={palette || nav.drawer || nav.shortcuts || !!ctx || !!report || importing} />}
        {view.name === 'settings' && <Settings edit={view.edit} theme={theme} setTheme={setTheme} mode={mode} setMode={setMode} custom={custom} tune={tune} setTune={setTune} keepTheme={keepTheme} dropTheme={dropTheme} themeWithAgent={themeWithAgent} ascii={ascii} setAscii={setAscii} reach={reach} setReach={setReach} look={look} setLook={setLook} say={say} restart={() => flow(() => { keep('ready', false); setReady(false) })} />}
        </Guard>
        </Suspense>
      </main>

      <Notices />
      <Viewer say={say} />
      {ctx && <RoomContext key={ctx.room.id + ctx.x + ctx.y} {...ctx} close={() => setCtx(null)} say={say} open={(id) => go({ name: 'room', id })} />}
      <LeaveSheet />
      <LaterSheet say={say} />
      {nav.shortcuts && <Shortcuts close={() => nav.setShortcuts(false)} />}
      <Suspense fallback={null}>
      {importing && <ImportSheet close={() => setImporting(false)} open={(id) => go({ name: 'room', id })} say={say} />}
      {report && <ReportSheet open={report} close={() => setReport(null)} say={say} />}
      </Suspense>
      {palette && <Palette commands={commands} close={() => openPalette(false)} openHit={openHit} anchor={searchButton} recent={recent} current={here ?? undefined} />}
      <Switcher rooms={all} recent={recent} current={here ?? undefined} go={(id) => go({ name: 'room', id })} />
      <div className="sr" role="status" aria-live="polite" aria-atomic="true">{toast?.text ?? ''}</div>
      {toast && (
        <div key={toast.id} ref={toastEl} className={`toast${failure(toast.text) || toast.action ? ' long' : ''}${toastHeld ? ' paused' : ''}`} style={toastAt}
          onMouseEnter={() => holdToast(true)} onMouseLeave={() => holdToast(false)} onFocus={() => holdToast(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) holdToast(false) }}>
          {toast.text}
          {toast.action && <button className="reportbtn" aria-keyshortcuts="Control+Z" title={`${toast.action.label} (${mod}Z)`} onClick={() => { toast.action!.run(); setToast(null) }}>{toast.action.label}</button>}
          {failure(toast.text) && <button className="reportbtn" onClick={() => openReport({ context: toast.text })}>Report this</button>}
          {failure(toast.text) && <button className="reportbtn" onClick={() => setToast(null)}>Dismiss</button>}
        </div>
      )}
    </div>
  )
}

// Right click on a room in the sidebar, for the few things people look for there. Delete asks twice,
// the same way the room's own menu does.
function RoomContext({ room, x, y, from, close, say }: { room: RoomSummary; x: number; y: number; from: HTMLElement; close: () => void; say: Tell; open: (id: string) => void }) {
  const done = (refocus: boolean) => { if (refocus) from.focus(); close() }
  const archive = () => {
    desk.call('room:mark', room.id, { archived: !room.archived })
    if (room.archived) say('Back in your rooms')
    else say('Archived. Find it under Archived in the sidebar.', { label: 'Undo', run: () => { desk.call('room:mark', room.id, { archived: false }) } })
    done(true)
  }
  return (
    <MenuAt x={x} y={y} from={from} label={room.name} close={close}>
      <button className="item" onClick={() => { desk.call('window:new', room.id); done(false) }}>
        <span className="grow"><b>Open in new window</b><span>Beside this one, and the two stay in step</span></span>
      </button>
      <div className="sep" />
      <button className="item" onClick={() => { desk.call('room:mark', room.id, { pinned: !room.pinned }); done(true) }}>
        <span className="grow"><b>{room.pinned ? 'Unpin room' : 'Pin room'}</b><span>{room.pinned ? 'Return to date order' : 'Keep at the top of your rooms'}</span></span>
      </button>
      <button className="item" onClick={() => { askLater(room.id); done(false) }}>
        <span className="grow"><b>{room.later && room.later > Date.now() ? 'Later, change' : 'Later'}</b><span>{room.later && room.later > Date.now() ? `Out of the list until ${whenText(room.later)}` : 'Out of the list until you want it back'}</span></span>
      </button>
      <button className="item" onClick={() => { desk.call('room:mark', room.id, { unread: !unseen(room) }); done(true) }}>
        <span className="grow"><b>{unseen(room) ? 'Mark as read' : 'Mark as unread'}</b><span>Show it in the list until you open it again</span></span>
      </button>
      <button className="item" onClick={() => { desk.call('room:mark', room.id, { muted: !room.muted }); done(true) }}>
        <span className="grow"><b>{room.muted ? 'Unmute room' : 'Mute room'}</b><span>{room.muted ? 'Banners, sound, the badge and the phone again' : 'No banner, sound, badge or phone message; the list still shows it'}</span></span>
      </button>
      <button className="item" onClick={archive}>
        <span className="grow"><b>{room.archived ? 'Unarchive' : 'Archive'}</b><span>{room.archived ? 'Bring it back to your rooms' : 'Out of the list, nothing deleted'}</span></span>
      </button>
      <div className="sep" />
      <DeleteRoomItem room={room.id} done={() => done(false)} say={say} open={open} />
    </MenuAt>
  )
}
