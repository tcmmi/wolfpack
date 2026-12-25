import { useSyncExternalStore } from 'react'
import type { Terminal } from '@xterm/xterm'
import type { FitAddon } from '@xterm/addon-fit'
import type { SearchAddon } from '@xterm/addon-search'
import { atPrompt, CHANGED, tabName, typing, type RunInfo, type TermInfo } from '../../shared/runs'
import { desk, reason } from './desk'

// The terminal drawer's side of the shells. A shell lives in the main process; here each one has a
// screen (xterm) that is kept for as long as the shell is, so changing rooms or closing the drawer
// loses nothing. This file is the only one that talks to the shells; the drawer only draws.

export type { RunInfo, TermInfo }
export type Tab = TermInfo & { label: string }
export type Shells = { id: string; name: string }[]
// asked: the room the person opened the drawer in, which starts a shell of its own once.
type State = { tabs: Record<string, Tab[]>; runs: Record<string, RunInfo[]>; active: Record<string, string>; open: boolean; height: number; tall: boolean; shells: Shells; loading: Record<string, boolean>; failed: string; away: Record<string, boolean>; asked: string }

const KEY = { open: 'lb.term.open', height: 'lb.term.h', tall: 'lb.term.tall' }
const stored = (k: string, d: number) => { const n = Number(localStorage.getItem(k)); return Number.isFinite(n) && n > 0 ? n : d }
let state: State = { tabs: {}, runs: {}, active: {}, open: localStorage.getItem(KEY.open) === '1', height: stored(KEY.height, 280), tall: localStorage.getItem(KEY.tall) === '1', shells: [], loading: {}, failed: '', away: {}, asked: '' }
const subs = new Set<() => void>()
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; subs.forEach((f) => f()) }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useTerm = () => useSyncExternalStore(subscribe, () => state)
export const termNow = () => state

export type View = {
  id: string; term: Terminal; fit: FitAddon; search: SearchAddon; host: HTMLElement
  // Where in the shell's output this screen is, so nothing is drawn twice.
  end: number; ready: boolean; queue: { data: string; end: number }[]; opened: boolean
  asked?: boolean; line: string; command: string; busy: boolean; idle?: ReturnType<typeof setTimeout>; ended: boolean
}
const views = new Map<string, View>()
export const viewOf = (id: string) => views.get(id)

// --- Colours from the theme ---------------------------------------------------------------------

const probe = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d', { willReadFrequently: true })
// Any CSS colour, as the red, green, blue and alpha of what is drawn.
function rgba(css: string): [number, number, number, number] {
  if (!probe) return [0, 0, 0, 1]
  probe.clearRect(0, 0, 1, 1)
  probe.fillStyle = '#000'
  probe.fillStyle = css
  probe.fillRect(0, 0, 1, 1)
  const d = probe.getImageData(0, 0, 1, 1).data
  return [d[0], d[1], d[2], d[3] / 255]
}
const hex = (c: number[]) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
const mix = (a: number[], b: number[], t: number) => a.slice(0, 3).map((v, i) => v * (1 - t) + b[i] * t)

function themeNow() {
  const root = getComputedStyle(document.documentElement)
  const token = (name: string, fallback: string) => rgba(root.getPropertyValue(name).trim() || fallback)
  const ground = token('--ground', '#1b1a18'), ink = token('--ink', '#eee'), dim = token('--dim', '#aaa'), faint = token('--faint', '#888')
  const bad = token('--bad', '#e5484d'), okay = token('--okay', '#3fb950'), warn = token('--warn', '#d9a21b'), link = token('--link', '#58a6ff')
  const magenta = mix(bad, link, 0.5), cyan = mix(okay, link, 0.5)
  // Bright colours lean toward the ink, so they stay readable in both modes.
  const bright = (c: number[]) => hex(mix(c, ink, 0.3))
  return {
    background: hex(ground), foreground: hex(ink), cursor: hex(ink), cursorAccent: hex(ground),
    selectionBackground: `rgba(${ink.slice(0, 3).map(Math.round).join(',')},0.28)`, selectionInactiveBackground: `rgba(${ink.slice(0, 3).map(Math.round).join(',')},0.16)`,
    black: hex(mix(ground, ink, 0.18)), red: hex(bad), green: hex(okay), yellow: hex(warn), blue: hex(link), magenta: hex(magenta), cyan: hex(cyan), white: hex(dim),
    brightBlack: hex(faint), brightRed: bright(bad), brightGreen: bright(okay), brightYellow: bright(warn), brightBlue: bright(link), brightMagenta: bright(magenta), brightCyan: bright(cyan), brightWhite: hex(ink),
  }
}
export function retheme() {
  const theme = themeNow()
  for (const v of views.values()) v.term.options.theme = theme
}
if (typeof document !== 'undefined') {
  new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-look', 'data-palette', 'class', 'style'] })
}

// --- Opening links ------------------------------------------------------------------------------

const LOCAL = /^https?:\/\/(localhost|127(\.\d+){3}|\[::1\])(:\d+)?(\/|$)/i
export async function openLink(uri: string) {
  if (LOCAL.test(uri)) {
    await desk.call('browser:open', uri)
    dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'browser' } }))
  } else if (/^https:\/\//i.test(uri)) await desk.call('term:link', uri)
}

// --- One screen per shell -----------------------------------------------------------------------

const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace'

// xterm comes with the first screen a shell needs, not with the window: most rooms never open one.
let xterm: typeof import('./screen') | undefined
const screens = async () => (xterm ??= await import('./screen'))

// Only after screens() has resolved.
function make(info: TermInfo): View {
  const win = /Win/i.test(navigator.platform)
  const { term, fit, search } = xterm!.screen({
    fontFamily: mono(), fontSize: 13, lineHeight: 1.25, scrollback: 5000, cursorBlink: false, cursorStyle: 'bar', cursorWidth: 2,
    theme: themeNow(), minimumContrastRatio: 4.5, allowProposedApi: false, macOptionIsMeta: true, rightClickSelectsWord: true,
    ...(win ? { windowsPty: { backend: 'conpty' as const, buildNumber: 22621 } } : {}),
  }, (uri) => { openLink(uri).catch(() => {}) })
  const host = document.createElement('div')
  host.className = 'termhost'
  const v: View = { id: info.id, term, fit, search, host, end: 0, ready: false, queue: [], opened: false, line: '', command: info.command ?? '', busy: false, ended: info.state === 'ended' }
  views.set(info.id, v)
  term.onData((d) => {
    if (state.away[v.id]) return
    if (v.ended) { if (d === '\r') restart(v.id); return }
    desk.call('term:input', v.id, d).catch(() => {})
    const t = typing(v.line, d)
    v.line = t.line
    if (t.entered) { v.command = t.entered; v.busy = true; relabel(v.id, tabName(t.entered)) }
  })
  term.onResize(({ cols, rows }) => { if (cols > 1 && rows > 0) desk.call('term:resize', v.id, cols, rows).catch(() => {}) })
  return v
}

// Drawn from the moment it is shown, not before: a drawer nobody opened takes no shell from the
// window that is using it. take: the person wants it here.
export function attach(id: string, take = false) {
  const v = views.get(id)
  if (!v || (v.asked && !take)) return
  v.asked = true
  void begin(v, take)
}

const away = (id: string, on: boolean) => { if (!!state.away[id] !== on) set({ away: { ...state.away, [id]: on } }) }

async function begin(v: View, take: boolean) {
  try {
    v.ready = false
    v.queue = []
    const r = await desk.call('term:attach', v.id, take)
    if (take) v.term.reset()
    away(v.id, !!r.away)
    // The end of what the shell printed so far; whatever came in while asking is drawn after it, once.
    v.term.write(r.data)
    v.end = r.end
    v.ready = true
    const queued = v.queue
    v.queue = []
    for (const q of queued) draw(v, q.data, q.end)
    if (r.info.state === 'ended') said(v, r.info)
    // Another window's size may be the shell's until now.
    else if (!r.away) desk.call('term:resize', v.id, v.term.cols, v.term.rows).catch(() => {})
  } catch (e) {
    v.term.write(`\r\n${reason(e)}\r\n`)
  }
}

function draw(v: View, data: string, end: number) {
  if (end <= v.end) return
  const from = end - data.length
  const piece = from < v.end ? data.slice(v.end - from) : data
  v.end = end
  // Acknowledged once drawn, which is what lets the shell go on after a flood.
  v.term.write(piece, () => { desk.call('term:ack', v.id, piece.length).catch(() => {}) })
  clearTimeout(v.idle)
  if (v.busy) v.idle = setTimeout(() => settle(v), 350)
}

// A command is over when the line the cursor stands on looks like a prompt again.
function settle(v: View) {
  const b = v.term.buffer.active
  const line = b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? ''
  // What is being typed stands after the prompt, so the prompt is what is left without it.
  const row = v.line && line.endsWith(v.line) ? line.slice(0, -v.line.length) : line
  if (!atPrompt(row)) { v.idle = setTimeout(() => settle(v), 700); return }
  v.busy = false
  const info = find(v.id)
  if (info) relabel(v.id, info.name)
}

const find = (id: string) => Object.values(state.tabs).flat().find((t) => t.id === id)
function relabel(id: string, label: string) {
  const tabs = { ...state.tabs }
  for (const room of Object.keys(tabs)) tabs[room] = tabs[room].map((t) => (t.id === id && t.kind === 'shell' ? { ...t, label } : t))
  set({ tabs })
}

function said(v: View, info: TermInfo) {
  v.ended = true
  const how = info.kind === 'run' ? 'Press Enter to run it again.' : 'Press Enter to start it again.'
  v.term.write(`\r\n\u001b[90m${info.kind === 'run' ? 'Ended' : 'Shell ended'} with code ${info.code ?? '?'}. ${how}\u001b[0m\r\n`)
}

export async function restart(id: string) {
  const v = views.get(id)
  if (!v) return
  try {
    await desk.call('term:restart', id, { cols: v.term.cols, rows: v.term.rows })
    v.ended = false
    v.term.write('\r\n')
  } catch (e) {
    v.term.write(`\r\n${reason(e)}\r\n`)
    const run = Object.values(state.runs).flat().find((r) => r.id === id)
    if (run && reason(e).includes(CHANGED)) dispatchEvent(new CustomEvent('lb:runchanged', { detail: { room: run.room, offer: run.offer } }))
  }
}

// Keeps what the drawer shows in step with the shells in the main process.
let wired = false
function wire() {
  if (wired) return
  wired = true
  desk.on('term:data', ({ id, data, end }: { id: string; data: string; end: number }) => {
    const v = views.get(id)
    if (!v) return
    if (v.ready) draw(v, data, end)
    else v.queue.push({ data, end })
  })
  // Taken by another window, or free again because that window closed.
  desk.on('term:away', ({ id, away: gone }: { id: string; away: boolean }) => {
    if (gone) away(id, true)
    else if (state.away[id]) attach(id, true)
  })
  desk.on('term:state', (info: TermInfo) => {
    const known = find(info.id)
    if (!known) return
    const v = views.get(info.id)
    if (info.state === 'ended' && v && !v.ended) { v.busy = false; said(v, info) }
    const tabs = { ...state.tabs }
    tabs[info.room] = tabs[info.room].map((t) => (t.id === info.id ? { ...info, label: info.kind === 'run' ? info.name : views.get(info.id)?.busy ? t.label : info.name } as Tab : t))
    set({ tabs })
  })
  desk.on('runs:state', (run: RunInfo) => {
    const list = state.runs[run.room] ?? []
    set({ runs: { ...state.runs, [run.room]: list.some((r) => r.id === run.id) ? list.map((r) => (r.id === run.id ? run : r)) : [...list, run] } })
  })
}

const tab = (t: TermInfo): Tab => ({ ...t, label: t.name })

// What the room has running already: tabs after a reload, or from another window.
export async function loadRoom(room: string) {
  wire()
  if (state.loading[room]) return
  set({ loading: { ...state.loading, [room]: true } })
  try {
    const [list, runs, shells] = await Promise.all([desk.call('term:list', room), desk.call('runs:list', room), state.shells.length ? Promise.resolve(state.shells) : desk.call('term:shells')])
    if ((list as TermInfo[]).some((t) => !views.has(t.id))) await screens()
    const have = state.tabs[room] ?? []
    const tabs = (list as TermInfo[]).map((t) => have.find((h) => h.id === t.id) ?? tab(t))
    for (const t of tabs) if (!views.has(t.id)) make(t)
    set({ tabs: { ...state.tabs, [room]: tabs }, runs: { ...state.runs, [room]: runs }, shells, active: { ...state.active, [room]: tabs.some((t) => t.id === state.active[room]) ? state.active[room] : tabs[0]?.id ?? '' } })
  } catch (e) {
    set({ failed: reason(e) })
  } finally {
    set({ loading: { ...state.loading, [room]: false } })
  }
}

export async function openShell(room: string, shell?: string, size?: { cols: number; rows: number }) {
  wire()
  if (state.asked === room) set({ asked: '' })
  try {
    // Before the shell starts, so a screen that could not load leaves no shell behind.
    await screens()
    const info: TermInfo = await desk.call('term:open', room, { shell, ...size })
    const t = tab(info)
    make(info)
    set({ failed: '', tabs: { ...state.tabs, [room]: [...(state.tabs[room] ?? []), t] }, active: { ...state.active, [room]: t.id }, open: true })
    localStorage.setItem(KEY.open, '1')
    return t
  } catch (e) {
    set({ failed: reason(e), open: true })
    return undefined
  }
}

// A run answered by the main process has its tab here too.
export function tabForRun(term: TermInfo, run: RunInfo) {
  wire()
  const room = term.room
  const known = (state.tabs[room] ?? []).some((t) => t.id === term.id)
  // The tab is there at once; its screen follows once xterm is loaded, and asks for what was printed meanwhile.
  if (!views.has(term.id)) screens().then(() => { if (!views.has(term.id) && find(term.id)) { make(term); set({}) } }, (e) => set({ failed: reason(e) }))
  else if (views.get(term.id)!.ended) { const v = views.get(term.id)!; v.ended = false; v.command = term.command ?? v.command; v.term.write('\r\n') }
  const list = state.runs[room] ?? []
  set({
    failed: '', open: true,
    tabs: { ...state.tabs, [room]: known ? state.tabs[room].map((t) => (t.id === term.id ? { ...tab(term), label: term.name } : t)) : [...(state.tabs[room] ?? []), tab(term)] },
    runs: { ...state.runs, [room]: list.some((r) => r.id === run.id) ? list.map((r) => (r.id === run.id ? run : r)) : [...list, run] },
    active: { ...state.active, [room]: term.id },
  })
  localStorage.setItem(KEY.open, '1')
}

export async function closeTab(room: string, id: string) {
  await desk.call('term:close', id).catch(() => {})
  const v = views.get(id)
  v?.term.dispose()
  v?.host.remove()
  views.delete(id)
  const tabs = (state.tabs[room] ?? []).filter((t) => t.id !== id)
  // Closing the last shell is closing the terminal, so the drawer shuts too.
  if (!tabs.length) localStorage.setItem(KEY.open, '0')
  set({
    ...(tabs.length ? {} : { open: false }),
    tabs: { ...state.tabs, [room]: tabs }, runs: { ...state.runs, [room]: (state.runs[room] ?? []).filter((r) => r.id !== id) },
    active: { ...state.active, [room]: state.active[room] === id ? tabs.at(-1)?.id ?? '' : state.active[room] },
  })
}

export const select = (room: string, id: string) => set({ active: { ...state.active, [room]: id } })
export function showTab(room: string, id: string) { localStorage.setItem(KEY.open, '1'); set({ open: true, active: { ...state.active, [room]: id } }) }
// room: where the person opened it, with the button or Ctrl+J. The drawer is open for every room,
// and stays so after a restart, but only that room starts a shell by itself.
export function show(open: boolean, room = '') { localStorage.setItem(KEY.open, open ? '1' : '0'); set({ open, asked: open ? room : '' }) }
export const startsIn = (room: string, s = state) => s.open && s.asked === room && !!s.tabs[room] && !s.tabs[room].length && !s.loading[room] && !s.failed
// The person left the room before its shell was started: coming back later starts none.
export const leave = (room: string) => { if (state.asked === room) set({ asked: '' }) }
export function resize(height: number) { const h = Math.round(height); localStorage.setItem(KEY.height, String(h)); set({ height: h }) }
export function tall(on: boolean) { localStorage.setItem(KEY.tall, on ? '1' : '0'); set({ tall: on }) }
export const clearFailure = () => set({ failed: '' })
