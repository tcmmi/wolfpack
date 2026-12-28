import { useSyncExternalStore } from 'react'
import { release, releaseRoom } from './stash'
import type { Access, AgentInfo, Env, Flow, FlowState, Kind, Ledger, Pack, RoomSummary, Settings, Skill, Spent, PlanLimits, UpdateState } from '../../shared/types'

import { forget, hydrate, prune } from './drafts'
import { backIn, lasted } from '../../shared/worked'
export { backIn }

export type { Access, Kind }
export type LedgerView = Ledger & { spent: Record<string, Spent>; budgets: Record<string, number> }

export type RemoteStatus = { on: boolean; token: boolean; paired: boolean; name?: string; bot?: string; code: string; error?: string }

type Bridge = {
  call(channel: string, ...args: unknown[]): Promise<any>
  on(channel: string, fn: (value: any) => void): () => void
  pathOf?(file: File): string
}

declare global { interface Window { lb?: Bridge } }

const EMPTY: Record<string, unknown> = {
  env: { home: '', platform: 'web', version: '0.0.0', cwd: '', data: '' },
  agents: [], 'agents:refresh': [], rooms: [], ledger: null, settings: null, skills: [], packs: [], keys: {}, search: [], flows: { flows: [], running: [] },
}

const browser: Bridge = {
  call: async (channel) => EMPTY[channel] ?? null,
  on: () => () => {},
}

// Unwraps the message Electron puts around errors thrown in the main process.
export const reason = (e: unknown, fallback = 'That did not work') =>
  e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : fallback

// Read where there is no window at all, the message renderer in a test, it is the empty one.
const given = typeof window === 'undefined' ? undefined : window.lb
export const desk: Bridge = given ?? browser
export const isDesktop = !!given

type State = {
  env: Env
  agents: AgentInfo[]
  rooms: RoomSummary[]
  settings: Settings
  ledger: LedgerView | null
  limits: Record<string, PlanLimits>
  skills: Skill[]
  packs: Pack[]
  flows: Flow[]
  running: FlowState[]
  update: UpdateState
  // Restarts into the new version once no room is at work.
  restartAsked: boolean
  loaded: boolean
}

let state: State = {
  env: EMPTY.env as Env,
  agents: [], rooms: [], ledger: null, limits: {}, skills: [], packs: [], flows: [], running: [], update: { state: 'idle' }, restartAsked: false, loaded: false,
  settings: { models: {}, budgets: {}, disabled: [], notify: true, defaultCrew: [] },
}
const subs = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}
const subscribe = (f: () => void) => {
  subs.add(f)
  return () => subs.delete(f)
}

export function useApp<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state))
}
export const now = () => state

let booted: Promise<void> | null = null
export function boot() {
  booted ??= (async () => {
    // What an update brought while the window was still starting is newer than the first answers
    // below: those must not undo it. The agents' scan ending during the start left the Agents and
    // Usage pages empty until a reload.
    const heard = new Set<string>()
    const hear = <T>(c: string, fn: (v: T) => void) => desk.on(c, (v: T) => { heard.add(c); fn(v) })
    hear('agents', (agents: AgentInfo[]) => set({ agents }))
    hear('rooms', (rooms: RoomSummary[]) => set({ rooms }))
    // A room hidden for its Undo is out of the list but not gone: only the main process says when it is.
    desk.on('room:gone', (id: string) => { if (typeof id === 'string') { forget(id); releaseRoom(id) } })
    hear('ledger', (ledger: LedgerView | null) => set({ ledger }))
    hear('limits', (limits: Record<string, PlanLimits>) => set({ limits }))
    desk.call('limits').then((limits) => limits && !heard.has('limits') && set({ limits }))
    hear('update', (update: UpdateState) => set({ update }))
    desk.call('update').then((update) => update && !heard.has('update') && set({ update })).catch(() => {})
    hear('skills', (skills: Skill[]) => set({ skills }))
    hear('flows', (f: { flows: Flow[]; running: FlowState[] }) => set({ flows: f.flows, running: f.running }))
    // Saved in another window.
    desk.on('settings', (settings) => { if (settings) { heard.add('settings'); set({ settings }) } })
    hear('packs', (packs: Pack[] | null) => set({ packs: packs ?? [] }))
    // One part failing to load must not leave the app on its loading screen for good: the rest
    // opens, and that part starts empty.
    const [env, agents, rooms, settings, ledger, skills, packs, flows] = await Promise.all(
      ['env', 'agents', 'rooms', 'settings', 'ledger', 'skills', 'packs', 'flows'].map((c) => desk.call(c).catch((e) => { desk.call('error:log', `boot ${c}: ${reason(e)}`).catch(() => {}); return null })),
    )
    // Before anything draws a message box, so it opens on the text the main process kept.
    hydrate(await desk.call('drafts').catch(() => null))
    // What belongs to rooms deleted while no window listened goes now. Hidden rooms are still counted.
    const every = await desk.call('rooms:all').catch(() => null)
    if (Array.isArray(every)) { prune(every); release(every) }
    const first = <K extends keyof State>(c: string, part: Pick<State, K>) => (heard.has(c) ? {} : part)
    set({
      env: env ?? state.env, ...first('agents', { agents: agents ?? [] }), ...first('rooms', { rooms: rooms ?? [] }),
      ...first('settings', { settings: settings ?? state.settings }), ...first('ledger', { ledger }), ...first('skills', { skills: skills ?? [] }),
      ...first('packs', { packs: packs ?? [] }), ...first('flows', { flows: flows?.flows ?? [], running: flows?.running ?? [] }), loaded: true,
    })
  })()
  return booted
}

export const reload = {
  packs: async () => set({ packs: await desk.call('packs') }),
  // The change shows at once and the next one builds on it. Saving also looks for agents again,
  // which takes a moment; a second change made in that moment used to be built on the old
  // settings and undo the first.
  settings: async (patch: Partial<Settings>) => {
    const before = state.settings
    set({ settings: { ...before, ...patch } })
    try {
      const saved = await desk.call('settings:set', patch)
      if (saved) set({ settings: saved })
    } catch (e) {
      // Not saved, so the screen goes back to what is.
      set({ settings: before })
      throw e
    }
  },
  agents: async () => set({ agents: await desk.call('agents:refresh') }),
}

// Restarting stops every agent, so one asked for while a room works waits until all are quiet
// (Notices.tsx, which is always there).
export function restartToUpdate() {
  if (state.rooms.some((r) => r.busy)) return set({ restartAsked: true })
  dispatchEvent(new CustomEvent('lb:restarting'))
  desk.call('update:install').then((r) => { if (r === 'busy') set({ restartAsked: true }) })
}

export const isMac = /Mac/.test(navigator.platform)
export const mod = isMac ? '⌘' : 'Ctrl+'
export const machine = () => (state.env.platform === 'darwin' || (!isDesktop && isMac) ? 'this Mac' : 'this computer')

export const ACCESS: { id: Access; name: string; line: string; level: number }[] = [
  { id: 'plan', name: 'Plan', line: 'Read and plan. Nothing on disk changes.', level: 0 },
  { id: 'ask', name: 'Ask', line: 'Reading is free. Edits and commands wait for your OK.', level: 1 },
  { id: 'workspace', name: 'Auto', line: 'Free inside the folder. Anything outside it asks.', level: 2 },
  { id: 'full', name: 'Full access', line: 'Anything on this computer, without asking. Only wiping the disk or your home folder is refused.', level: 3 },
]

export const KIND_LABEL: Record<Kind, string> = {
  read: 'reads', write: 'edits files', network: 'network', outside: 'other folders', danger: 'risky', blocked: 'blocked',
}

export const short = (path: string, home = state.env.home) => (home && path.startsWith(home) ? '~' + path.slice(home.length) : path)
// A long path by its end, which is the part that says which folder it is.
export const tail = (path: string, max = 34) => {
  const s = short(path)
  if (s.length <= max) return s
  const parts = s.split(/[\\/]/).filter(Boolean)
  return `…/${parts.slice(-2).join('/')}`.length <= max + 6 ? `…/${parts.slice(-2).join('/')}` : `…/${parts[parts.length - 1]}`
}

export const agentOf = (id: string, list = state.agents): AgentInfo =>
  list.find((a) => a.id === id) ?? list.find((a) => a.also?.includes(id)) ?? { id, name: id, short: id, maker: '', via: 'cli', found: false, ready: false, tools: false, good: '', alphabet: '.:+*#', mark: id }

export function ago(t: number) {
  const s = (Date.now() - t) / 1000
  if (s < 45) return 'now'
  if (s < 3600) return `${Math.round(s / 60)}m`
  if (s < 86400) return `${Math.round(s / 3600)}h`
  if (s < 604800) return `${Math.round(s / 86400)}d`
  return new Date(t).toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
}

// How long something took: to a tenth while that says something, in minutes and hours after.
export const took = (ms: number) => (ms < 60e3 ? `${(ms / 1000).toFixed(1)} s` : lasted(ms))

export const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

// "in 3h", "tomorrow 08:00", "Fri 09:00": when something scheduled happens next.
export function upcoming(t: number) {
  const s = (t - Date.now()) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `in ${Math.round(s / 60)}m`
  const d = new Date(t)
  const today = new Date()
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(today).setHours(0, 0, 0, 0)) / 86400e3)
  if (days === 0) return `today ${clock(t)}`
  if (days === 1) return `tomorrow ${clock(t)}`
  if (days < 7) return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${clock(t)}`
  return d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
}

export function tokens(n: number) {
  if (n < 1000) return String(Math.round(n))
  // The unit is picked after rounding, so 999,999 reads 1.0M and never 1000k.
  if (n < 9995) return `${(n / 1000).toFixed(1)}k`
  if (n < 999500) return `${Math.round(n / 1000)}k`
  return `${(n / 1e6).toFixed(1)}M`
}

export const money = (n: number) => (n >= 0.995 ? `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : n > 0 ? `${Math.max(1, Math.round(n * 100))}¢` : '$0')

// Why an agent cannot take work right now, in the words the panel shows. Mirrors Engine.why. The
// deadline is said twice: how long is left, which the caller ticks with useNow, and the time of
// day, for scanning. `at` is that tick.
export function unavailable(a: AgentInfo, s: State = state, at = Date.now()): string | null {
  if (s.settings.disabled.includes(a.id)) return 'Paused'
  if (!a.ready && a.setup && a.found) return !a.setup.running ? 'Installed, server is off' : a.setup.suggest ? 'No chat model yet, one click to get one' : 'No model loaded'
  if (!a.ready) return a.found ? a.note ?? 'Not ready' : a.note && a.via === 'cli' ? 'Installed, but it does not start' : 'Not set up'
  const spent = s.ledger?.spent[a.id]
  if (spent && spent.until > at) return `Back in ${backIn(spent.until, at)} · ${clock(spent.until)}`
  const budget = s.settings.budgets[a.id]
  if (budget > 0 && (s.ledger?.today[a.id]?.cost ?? 0) >= budget) return 'Over today’s budget'
  return null
}
