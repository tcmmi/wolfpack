import { ageOf } from '../../shared/limits'
import { AGY_NEEDS } from '../../shared/logins'
import { installLine, TOOLS } from '../../shared/makers'
import type { Account, AccountKind, AgentInfo, Connector, PlanLimits, PlanWindow, Settings, Spent, Usage } from '../../shared/types'
import { APIS } from './apis'

// What the Agents page shows, in which order and in which words. All of it is worked out from what
// the main process reports, so the page, the sheets and the tests say the same.

export type Now = {
  settings: Pick<Settings, 'disabled' | 'budgets' | 'models'> & { connectors?: Connector[] }
  limits: Record<string, PlanLimits | undefined>
  spent?: Record<string, Spent | undefined>
  today?: Record<string, Usage | undefined>
  at?: number
}

const ownTool = (a: AgentInfo, connectors: Connector[] = []) => connectors.some((c) => c.id === a.id && c.kind === 'cli')
const listed = (id = '') => Object.hasOwn(TOOLS, id)
// The tool an agent is, as shared/makers.ts knows it: an account is its tool, so is one that works
// on the tool's own computers, and a command the person added is known by what it starts.
export const toolOf = (a: Pick<AgentInfo, 'id' | 'kin' | 'bin' | 'cloud'>) => [a.cloud, a.kin, a.id, a.bin?.replace(/\.(cmd|exe)$/i, '').toLowerCase()].find((id) => listed(id))
const offLast = (list: AgentInfo[], off: string[]) => [...list.filter((a) => !off.includes(a.id)), ...list.filter((a) => off.includes(a.id))]

// Subscriptions are the command line tools, which run on the person's own login: each tool followed
// by its further accounts and by what works on its own computers, then the commands they added
// themselves. Connectors are APIs with a key and nothing else. A tool that is not on this computer
// has no compartment; it is offered instead, and what comes with it with it.
export function sections(agents: AgentInfo[], settings: Pick<Settings, 'disabled' | 'connectors'>) {
  const cli = agents.filter((a) => a.via === 'cli')
  const own = cli.filter((a) => ownTool(a, settings.connectors))
  const tools = cli.filter((a) => !a.kin && !a.cloud && !own.includes(a))
  const here = (a: AgentInfo) => a.found || !!a.note
  const subs = [...tools.flatMap((t) => [...(here(t) ? [t] : []), ...cli.filter((a) => a.kin === t.id), ...cli.filter((a) => a.cloud === t.id && here(a))]), ...own]
  return {
    subs: offLast(subs, settings.disabled),
    apis: offLast(agents.filter((a) => a.via === 'api' && a.found), settings.disabled),
    local: agents.filter((a) => a.via === 'local' && a.found),
    offered: tools.filter((t) => !here(t)),
  }
}

// Why an agent cannot take work, in the one or two words its compartment says large. Ready has no
// word: there the plan stands.
export type Standing = {
  is: 'ready' | 'off' | 'missing' | 'broken' | 'out' | 'old' | 'unready' | 'limit' | 'budget'
  word: string
  tone?: 'warn' | 'bad' | 'off'
  act?: 'signin' | 'install'
  until?: number
}

export function standing(a: AgentInfo, now: Now): Standing {
  const at = now.at ?? Date.now()
  if (now.settings.disabled.includes(a.id)) return { is: 'off', word: 'Paused', tone: 'off' }
  if (a.via === 'local' && !a.ready) return a.setup?.running ? { is: 'unready', word: 'No chat model yet', tone: 'warn' } : { is: 'unready', word: 'Server is off', tone: 'off' }
  if (a.via === 'cli' && !a.found) {
    if (a.note) return { is: 'broken', word: 'Does not start', tone: 'bad' }
    // Only a tool whose makers say how can be installed from here.
    return { is: 'missing', word: 'Not installed', ...(toolOf(a) ? { act: 'install' as const } : {}) }
  }
  if (!a.ready) {
    if (a.note === AGY_NEEDS || /not signed in/i.test(a.note ?? '')) return { is: 'out', word: 'Not signed in', act: 'signin' }
    if (/\bor newer\b/i.test(a.note ?? '')) return { is: 'old', word: 'Needs an update', tone: 'warn' }
    return { is: 'unready', word: a.via === 'api' ? 'No key' : 'Not ready', tone: 'warn' }
  }
  const spent = now.spent?.[a.id]
  if (spent && spent.until > at) return { is: 'limit', word: 'Limit reached', tone: 'warn', until: spent.until }
  const budget = now.settings.budgets[a.id] ?? 0
  if (budget > 0 && (now.today?.[a.id]?.cost ?? 0) >= budget) return { is: 'budget', word: 'Budget reached', tone: 'warn' }
  return { is: 'ready', word: '' }
}

const isOpenCode = (c: Connector) => /^opencode(\.cmd|\.exe)?$/i.test((c.command ?? '').trim().split(/\s+/)[0] ?? '')
// OpenCode names its models as set/model, and one that costs nothing says so at its end.
const freeModel = (id: string) => /[:/-]free$/i.test(id)

// The large line of an agent that is ready: its plan as the provider or the login says it, and
// where neither does, what it runs on.
export function planOf(a: AgentInfo, now: Now): string {
  const said = now.limits[a.id]?.plan ?? a.account?.plan
  if (said) return said
  if (a.id === 'antigravity' && !a.account) return 'Gemini API key'
  const own = now.settings.connectors?.find((c) => c.id === a.id && c.kind === 'cli')
  if (own && isOpenCode(own)) return freeModel(now.settings.models[a.id] ?? a.model ?? '') ? 'Free models' : 'Ready'
  return own ? 'Your own tool' : 'Ready'
}

// The windows closest to their end, at most two, in the order they were reported. One that has
// started over since it was read is left out, since nothing is known of it.
export function tightest(l: PlanLimits | undefined, now = Date.now(), most = 2): PlanWindow[] {
  if (!l) return []
  const known = l.windows.filter((w) => ageOf(w, l.at, now) !== 'over')
  const pick = new Set([...known].sort((x, y) => y.used - x.used).slice(0, most))
  return known.filter((w) => pick.has(w))
}

// Tools that take more than one login at a time, and those whose sign in Wolfpack can start and
// follow. Every other tool signs in by itself, in a terminal.
export const MANY: AccountKind[] = ['claude', 'codex']
const BROWSER = ['claude', 'codex', 'antigravity', 'kimi', 'devin', 'qwen', 'muse']
export const takesMany = (id: string): id is AccountKind => (MANY as string[]).includes(id)

// A tool to add as a subscription. missing: not on this computer. out: there, nobody signed in.
// more: signed in, and takes a further account. there: signed in, one login only.
export type Tile = {
  id: string; name: string; maker: string; mark: string; alphabet: string; bin?: string
  state: 'missing' | 'out' | 'more' | 'there'
  line: string; url?: string; plan?: string
  door: 'browser' | 'terminal'
}

// One tile for each command line tool the main process lists. The line to install it and what it
// signs in with come from shared/makers.ts, so a tool added in both places turns up here by itself.
export function tiles(agents: AgentInfo[], settings: Pick<Settings, 'connectors'>, platform: string): Tile[] {
  return agents.filter((a) => a.via === 'cli' && !a.kin && !a.cloud && !ownTool(a, settings.connectors)).map((a) => ({
    id: a.id, name: a.name, maker: a.maker, mark: a.mark, alphabet: a.alphabet, bin: a.bin,
    state: !a.found ? 'missing' : !a.ready ? 'out' : takesMany(a.id) ? 'more' : 'there',
    line: installLine(a.id, platform), url: TOOLS[a.id]?.url, plan: TOOLS[a.id]?.plan,
    door: BROWSER.includes(a.id) ? 'browser' : 'terminal',
  }))
}

// Where adding a tool starts: with installing it, with a name for a further account, or at the
// sign in itself.
export const entry = (t: Tile): 'install' | 'name' | 'signin' => (t.state === 'missing' ? 'install' : t.state === 'more' ? 'name' : 'signin')

export const nameFor = (kind: AccountKind, accounts: Account[]) => {
  const taken = accounts.filter((a) => a.kind === kind).length
  return taken ? `Account ${taken + 2}` : 'Work'
}

type SignInLike = { state: 'starting' | 'waiting' | 'done' | 'failed' | 'cancelled' }
// Whether an account made a moment ago was left with nobody signed in. One whose sign in still
// waits in the browser goes on, and so does one that turned out to be a login listed already.
export function abandoned(made: string | undefined, s: SignInLike | undefined, agents: AgentInfo[]) {
  if (!made || (s && ['starting', 'waiting', 'done'].includes(s.state))) return false
  return !agents.some((a) => (a.id === made && a.ready) || a.also?.includes(made))
}

// Command line tools that are not built in, each added as the person's own command.
export type Other = { name: string; maker: string; command: string; args: string; line?: string }
export const OTHERS: Other[] = [
  { name: 'OpenCode', maker: 'Anomaly', command: 'opencode', args: 'run {prompt}' },
  { name: 'Qoder', maker: 'Alibaba', command: 'qodercli', args: '-p {prompt}' },
  { name: 'Crush', maker: 'Charm', command: 'crush', args: 'run {prompt}' },
  { name: 'Aider', maker: 'Aider AI', command: 'aider', args: '--message {prompt} --yes-always --no-pretty' },
  { name: 'Goose', maker: 'Block', command: 'goose', args: 'run -t {prompt}' },
  { name: 'Amp', maker: 'Amp', command: 'amp', args: '-x {prompt}' },
]

// Who makes a tool the person added themselves, where its command says which tool it is.
export const makerOf = (command = '') => {
  const bin = command.trim().split(/\s+/)[0]?.replace(/^.*[\\/]/, '').replace(/\.(cmd|exe)$/i, '').toLowerCase()
  return OTHERS.find((o) => o.command === bin)?.maker ?? ''
}

// Who an agent is, in the three parts its compartment shows: who makes it, what it is called, and
// the name the person gave this login. A command of their own is known by what it starts.
export function namesOf(a: AgentInfo, agents: AgentInfo[], connectors: Connector[] = []) {
  const tool = a.kin ? agents.find((x) => x.id === a.kin) : undefined
  const mine = connectors.find((c) => c.id === a.id)
  // An API is known by whose it is, a key of the person's own by the address it goes to. A local
  // server's entry says where it runs, which is not who made it.
  const api = a.via === 'api' ? APIS.find((p) => p.agent === a.id || (!p.own && !!mine?.base && mine.base.replace(/\/+$/, '') === p.base)) : undefined
  const maker = a.via === 'local' ? '' : a.via === 'api' ? (api && api.maker !== a.name ? api.maker : '') : mine ? makerOf(mine.command) : (tool ?? a).maker
  return { maker, product: tool?.name ?? a.name, own: a.kin ? a.account?.name ?? '' : '' }
}

// The agent a new room hands the person's messages to: the first of the default crew that is
// ready, else the first ready one. usable: in the order a new room fills its crew.
export const mainOf = (usable: string[], crew: string[]) => crew.find((id) => usable.includes(id)) ?? usable[0]
// The default crew with this one in front, which makes it the main one.
export const leading = (id: string, usable: string[], crew: string[]) => [id, ...(crew.length ? crew : usable.slice(0, 3)).filter((c) => c !== id)]
