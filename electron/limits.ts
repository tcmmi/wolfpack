import { execFile } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { covers, inOrder, newest, slug } from '../shared/limits'
import { promoFor, RESET_PAGE } from '../shared/promos'
import type { PlanLimits, PlanWindow, Usage } from '../shared/types'
import { loginKey, savedUsage } from './accounts'
import type { Store } from './store'
import { env, launch, probe, which } from './system'
import { agyUsage } from './agents'

// Plan limits as each provider reports them for the login its CLI already has: how much of the
// five hour window and the week is used, and when each resets. Logins only go to the provider
// that issued them. Providers report percentages and not how many tokens a plan holds; working
// that out from the logs gave sizes six times apart for the same plan, so it is not done.
//
// A provider can refuse to say for an hour. So every number keeps the time it was read, the last
// ones are kept on disk, and Claude Code's own output is a second source while it works.

const HOUR = 3600e3
const codexHome = () => process.env.CODEX_HOME ?? join(homedir(), '.codex')
const grokHome = () => process.env.GROK_HOME ?? join(homedir(), '.grok')
const read = (p: string) => { try { return readFileSync(p, 'utf8') } catch { return '' } }
const json = <T>(p: string): T | null => { try { return JSON.parse(read(p)) as T } catch { return null } }
const sh = (file: string, args: string[]) => new Promise<string>((ok) => execFile(file, args, { timeout: 6000 }, (_e, out) => ok(String(out ?? '').trim())))
const get = async (url: string, headers: Record<string, string>, body?: unknown) => {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw Object.assign(new Error(`${res.status}`), { status: res.status, wait: res.status === 429 ? waitOf(res.headers.get('retry-after')) : undefined })
  return res.json()
}
// How long a provider asks to wait, as seconds or a date; 0 when it does not say.
export const waitOf = (after: string | null, now = Date.now()) => { const ms = !after ? 0 : /^\d+$/.test(after.trim()) ? Number(after) * 1000 : Date.parse(after) - now; return ms > 0 ? ms : 0 }
const span = (seconds: number): { id: string; label: string } => {
  const days = Math.round(seconds / 86400)
  if (days >= 27) return { id: 'month', label: 'Month' }
  if (days >= 6 && days <= 8) return { id: 'week', label: 'Week' }
  return days >= 1 ? { id: days === 1 ? 'day' : `${days}d`, label: days === 1 ? 'Day' : `${days} days` } : { id: '5h', label: `${Math.round(seconds / 3600)} hours` }
}

// What a reader brings back. wait: the provider asked to be left alone for this long, 0 when it did
// not say how long. offline: it was not reached at all, so it is worth trying again at once. A read
// that failed has stale set, and at most numbers the tool itself kept from earlier.
type Reading = PlanLimits & { wait?: number; offline?: boolean }
type Failed = { status?: number; wait?: number }
const missed = (e: Failed) => ({ stale: true, wait: e.wait, offline: !e.status || e.status >= 500 })

type Loose = Record<string, unknown>
const record = (v: unknown): Loose | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : null)
const count = (v: unknown) => { const n = typeof v === 'string' ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined }
const time = (v: unknown) => { const t = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : undefined }

// Free resets as Claude Code's own usage screen gets them: grants with a number left and dates,
// or only a total. The block has a code name and no documentation, so anything that does not
// look as expected is left out, and undefined says the login did not tell.
export function claudeResets(u: unknown, now = Date.now()): PlanLimits['resets'] {
  const c = record(record(u)?.cedar_ember)
  if (!c) return undefined
  const grants = (Array.isArray(c.persistent_grants) ? c.persistent_grants : []).map(record).filter((g): g is Loose => !!g)
  if (grants.length) {
    const live = grants.map((g) => ({ left: count(g.resets_left) ?? count(g.resets_left_total) ?? 0, from: time(g.starts_at), until: time(g.ends_at ?? g.valid_until ?? g.expires_at) }))
      .filter((g) => g.left > 0 && !(g.from && g.from > now) && !(g.until && g.until <= now))
    const ends = live.flatMap((g) => (g.until ? [g.until] : []))
    return { left: live.reduce((n, g) => n + g.left, 0), until: ends.length ? Math.min(...ends) : undefined }
  }
  const left = count(c.resets_left_total) ?? count(c.resets_left)
  return left === undefined ? undefined : { left }
}

// Codex gives the number with the usage, and each saved reset with its date on a page of its own.
export function codexResets(u: unknown, details?: unknown, now = Date.now()): PlanLimits['resets'] {
  const left = count(record(record(u)?.rate_limit_reset_credits)?.available_count)
  const list = record(details)?.credits
  if (!Array.isArray(list)) return left === undefined ? undefined : { left }
  const live = list.map(record).filter((c): c is Loose => c?.status === 'available').map((c) => time(c.expires_at)).filter((t) => t === undefined || t > now)
  const ends = live.filter((t): t is number => t !== undefined)
  return { left: Math.max(live.length, ends.length ? 0 : left ?? 0), until: ends.length ? Math.min(...ends) : undefined }
}

// Every limit Anthropic lists for the login. limits[] is its own list, with a name for each limit
// that holds for one model or product only; answers without it have a field per window instead.
export function claudeWindows(u: unknown): PlanWindow[] {
  const all = record(u) ?? {}
  const out = new Map<string, PlanWindow>()
  const add = (id: string, label: string, percent: unknown, resets: unknown) => {
    if (typeof percent === 'number' && Number.isFinite(percent) && !out.has(id)) out.set(id, { id, label, used: Math.max(0, percent) / 100, resets: resets ? time(resets) : undefined })
  }
  const field = (key: string, id: string, label: string) => { const w = record(all[key]); if (w) add(id, label, w.utilization, w.resets_at) }
  field('five_hour', '5h', '5 hours')
  field('seven_day', 'week', 'Week')
  const rows = (Array.isArray(all.limits) ? all.limits : []).map(record).filter((r): r is Loose => !!r)
  for (const r of rows) {
    const scope = record(r.scope)
    const name = [scope?.model, scope?.surface].map((x) => record(x)?.display_name).find((x): x is string => typeof x === 'string' && !!x.trim())
    const base = r.group === 'session' || r.kind === 'session' ? { id: '5h', label: '5 hours' } : r.group === 'weekly' ? { id: 'week', label: 'Week' } : null
    // A limit for part of the plan without a name would pass for the whole plan, so it is left out.
    if (!base || (!name && r.kind !== 'session' && r.kind !== 'weekly_all')) continue
    add(name ? `${base.id}-${slug(name)}` : base.id, name ? `${base.label}, ${name}` : base.label, r.percent, r.resets_at)
  }
  if (!rows.length) for (const [key, name] of [['opus', 'Opus'], ['sonnet', 'Sonnet'], ['fable', 'Fable'], ['cowork', 'Cowork']]) field(`seven_day_${key}`, `week-${key}`, `Week, ${name}`)
  return inOrder([...out.values()])
}

// Pay as you go on top of the plan, when the person has it on. Amounts come in the smallest unit.
export function claudeExtra(u: unknown): PlanLimits['extra'] {
  const e = record(record(u)?.extra_usage)
  if (!e || e.is_enabled !== true || typeof e.used_credits !== 'number' || typeof e.currency !== 'string' || !/^[A-Za-z]{3}$/.test(e.currency)) return undefined
  const unit = 10 ** (typeof e.decimal_places === 'number' ? e.decimal_places : 2)
  return { spent: e.used_credits / unit, cap: typeof e.monthly_limit === 'number' && e.monthly_limit > 0 ? e.monthly_limit / unit : undefined, currency: e.currency.toUpperCase() }
}

type CodexWindow = { used_percent?: number; limit_window_seconds?: number; reset_at?: number }
const pair = (r: unknown, name = ''): PlanWindow[] => [record(r)?.primary_window, record(r)?.secondary_window].flatMap((x) => {
  const w = record(x) as CodexWindow | null
  if (!w || typeof w.used_percent !== 'number' || typeof w.limit_window_seconds !== 'number') return []
  const s = span(w.limit_window_seconds)
  return [{ id: name ? `${s.id}-${slug(name)}` : s.id, label: name ? `${s.label}, ${name}` : s.label, used: w.used_percent / 100, resets: w.reset_at ? w.reset_at * 1000 : undefined }]
})

// Codex has the plan's own windows, and a list of further limits that hold for one model each.
export function codexWindows(u: unknown): PlanWindow[] {
  const all = record(u) ?? {}
  const more = (Array.isArray(all.additional_rate_limits) ? all.additional_rate_limits : []).map(record)
  return [...pair(all.rate_limit), ...more.flatMap((m) => (typeof m?.limit_name === 'string' && m.limit_name.trim() ? pair(m.rate_limit, m.limit_name.trim()) : []))]
}

export function codexCredits(u: unknown): PlanLimits['credits'] {
  const c = record(record(u)?.credits)
  if (c?.unlimited === true) return { unlimited: true }
  const left = c?.has_credits === true ? Number(c.balance) : NaN
  return c?.balance !== null && Number.isFinite(left) && left > 0 ? { left } : undefined
}

// Whether a free reset was used between two readings: a window went down well before it was due.
export function resetUsed(prev: PlanLimits | undefined, next: PlanLimits, now = Date.now()) {
  if (!prev) return false
  return next.windows.some((w) => { const p = prev.windows.find((x) => x.id === w.id); return !!p?.resets && p.resets > now + 60e3 && p.used - w.used >= 0.1 })
}

// home: an account's own config folder; the main login otherwise. agent names whose plan it is.
async function claude(home?: string, agent = 'claude'): Promise<Reading> {
  let raw = ''
  if (process.platform === 'darwin' && !home) raw = await sh('/usr/bin/security', ['find-generic-password', '-s', 'Claude Code-credentials', '-w'])
  if (!raw) raw = read(join(home ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), '.credentials.json'))
  const auth = (() => { try { return JSON.parse(raw).claudeAiOauth } catch { return null } })()
  if (!auth?.accessToken) return { agent, windows: [], at: Date.now(), error: 'Not signed in to a Claude plan' }
  const tier = String(auth.rateLimitTier ?? '')
  const plan = /max_20x/.test(tier) ? 'Max 20x' : /max_5x/.test(tier) ? 'Max 5x' : auth.subscriptionType ? String(auth.subscriptionType).replace(/^\w/, (c: string) => c.toUpperCase()) : undefined
  const promo = promoFor('claude', plan)
  const claim = promo?.claim && promo.claim.until > Date.now() ? promo.claim : undefined
  const known = { agent, plan, bonus: promo && { times: promo.times, until: promo.to, url: promo.url }, page: RESET_PAGE.claude }
  try {
    const headers = { authorization: `Bearer ${auth.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20', 'user-agent': 'wolfpack' }
    // cedar_ember asks for the free resets too, the way Claude Code's usage screen does. A server
    // that refuses the question still answers the plain one.
    const u = await get('https://api.anthropic.com/api/oauth/usage?cedar_ember=1&skip_spend=1', headers).catch((e: { status?: number }) => {
      if (e.status === 400 || e.status === 404 || e.status === 422) return get('https://api.anthropic.com/api/oauth/usage', headers)
      throw e
    })
    const resets = claudeResets(u)
    return { ...known, windows: claudeWindows(u), at: Date.now(), resets, claim: resets ? undefined : claim, extra: claudeExtra(u) }
  } catch (e) {
    const { status } = e as Failed
    // Claude Code keeps the last answer its own usage screen got, which is better than nothing.
    const own = savedUsage(home)
    return {
      ...known, claim, windows: own ? claudeWindows(own.usage) : [], at: own?.at ?? Date.now(), ...missed(e as Failed),
      error: status === 401 ? 'The login expired. It renews the next time Claude Code runs.' : status === 429 ? 'Anthropic asked to wait before reading usage again' : 'Could not reach Anthropic',
    }
  }
}

async function codex(home?: string, agent = 'codex'): Promise<Reading> {
  const auth = json<{ tokens?: { access_token?: string; account_id?: string } }>(join(home ?? codexHome(), 'auth.json'))
  const token = auth?.tokens?.access_token
  if (!token) return { agent, windows: [], at: Date.now(), error: 'Signed in with an API key, which is billed per token and has no plan window' }
  try {
    const headers = { authorization: `Bearer ${token}`, 'chatgpt-account-id': auth?.tokens?.account_id ?? '', 'user-agent': 'codex_cli_rs' }
    const u = await get('https://chatgpt.com/backend-api/wham/usage', headers)
    // The dates are only asked for when there is a reset to have one.
    const saved = codexResets(u)
    const resets = saved?.left ? codexResets(u, await get('https://chatgpt.com/backend-api/wham/rate-limit-reset-credits', headers).catch(() => null)) : saved
    const promo = promoFor('codex', u.plan_type)
    return { agent, plan: u.plan_type ? String(u.plan_type).replace(/^\w/, (c: string) => c.toUpperCase()) : undefined, windows: codexWindows(u), at: Date.now(), reached: !!u.rate_limit?.limit_reached, credits: codexCredits(u), resets, bonus: promo && { times: promo.times, until: promo.to, url: promo.url }, page: RESET_PAGE.codex }
  } catch (e) {
    const { status } = e as Failed
    return { ...fromRollouts(home, agent), ...missed(e as Failed), error: status === 401 ? 'The login expired. It renews the next time Codex runs.' : status === 429 ? 'OpenAI asked to wait before reading usage again' : 'Could not reach OpenAI' }
  }
}

// Codex writes its limits into every session log, so the last run is the fallback when the
// usage endpoint cannot be reached.
function fromRollouts(home?: string, agent = 'codex'): PlanLimits {
  const root = join(home ?? codexHome(), 'sessions')
  const files: { path: string; at: number }[] = []
  const walk = (dir: string, depth: number) => {
    for (const name of (() => { try { return readdirSync(dir) } catch { return [] } })()) {
      const p = join(dir, name)
      if (depth < 3) walk(p, depth + 1)
      else if (name.endsWith('.jsonl')) files.push({ path: p, at: statSync(p).mtimeMs })
    }
  }
  walk(root, 0)
  for (const f of files.sort((a, b) => b.at - a.at).slice(0, 20)) {
    // A line can be about another limit than the plan's own, or about credits and no window.
    const lines = read(f.path).split('\n').filter((l) => l.includes('"rate_limits"')).reverse()
    for (const line of lines) {
      const r = (() => { try { return JSON.parse(line).payload?.rate_limits } catch { return null } })()
      if (!r || (r.limit_id && r.limit_id !== 'codex')) continue
      const windows = [r.primary, r.secondary].flatMap((x?: { used_percent: number; window_minutes: number; resets_at?: number }) =>
        x ? [{ ...span(x.window_minutes * 60), used: x.used_percent / 100, resets: x.resets_at ? x.resets_at * 1000 : undefined }] : [])
      if (windows.length) return { agent, plan: r.plan_type ? String(r.plan_type).replace(/^\w/, (c: string) => c.toUpperCase()) : undefined, windows, at: f.at }
    }
  }
  return { agent, windows: [], at: Date.now() }
}

// Google publishes Gemini CLI's quota as requests a day: 1,000 with a personal Google login,
// 250 on a free API key. Gemini CLI logs every model reply, so today's count is read from there.
// The day turns over at midnight Pacific time.
async function gemini(): Promise<PlanLimits> {
  const settings = json<{ security?: { auth?: { selectedType?: string } }; selectedAuthType?: string }>(join(homedir(), '.gemini', 'settings.json'))
  const mode = settings?.security?.auth?.selectedType ?? settings?.selectedAuthType ?? ''
  const limit = mode === 'oauth-personal' ? 1000 : mode === 'gemini-api-key' ? 250 : 0
  if (!limit) return { agent: 'gemini', windows: [], at: Date.now(), error: 'Signed in a way Google does not publish a limit for' }
  const start = pacificMidnight()
  const n = geminiRequests(start)
  return {
    agent: 'gemini', plan: mode === 'oauth-personal' ? 'Google account' : 'Free API key', at: Date.now(),
    windows: [{ id: 'day', label: 'Day', used: Math.min(1, n / limit), resets: start + 86400e3, total: limit, unit: 'requests' }],
  }
}

function pacificMidnight() {
  const now = new Date()
  const la = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }))
  const midnight = new Date(la)
  midnight.setHours(0, 0, 0, 0)
  return now.getTime() - (la.getTime() - midnight.getTime())
}

function geminiRequests(since: number) {
  const root = join(homedir(), '.gemini', 'tmp')
  const seen = new Set<string>()
  for (const project of (() => { try { return readdirSync(root) } catch { return [] } })()) {
    const dir = join(root, project, 'chats')
    for (const name of (() => { try { return readdirSync(dir) } catch { return [] } })()) {
      const path = join(dir, name)
      try { if (statSync(path).mtimeMs < since) continue } catch { continue }
      for (const m of read(path).matchAll(/"id":"([0-9a-f]{16,})","timestamp":"([^"]+)","type":"gemini"/g)) {
        if (Date.parse(m[2]) >= since) seen.add(m[1])
      }
    }
  }
  return seen.size
}

// What `grok usage --json` says of the plan, from Grok Build 2: how much of it is used, in percent, and
// when it starts over. A plan without a span named is one limit of its own. Null when it does not say.
export function grokPlan(u: unknown): Pick<PlanLimits, 'plan' | 'windows' | 'extra'> | null {
  const all = record(u)
  // It says so itself when part of the numbers could not be had.
  if (all?.status !== 'ok' || typeof all.usedPercent !== 'number' || !Number.isFinite(all.usedPercent) || all.partialFailure) return null
  const period = String(all.period ?? '')
  const [id, label] = /week/i.test(period) ? ['week', 'Week'] : /month/i.test(period) ? ['month', 'Month'] : /da(?:y|ily)/i.test(period) ? ['day', 'Day'] : ['plan', 'Plan']
  const more = record(all.payAsYouGo)
  const spent = more && more.mode !== 'disabled' ? count(more.usedCents) : undefined
  const cap = count(more?.limitCents)
  return {
    plan: typeof all.plan === 'string' && all.plan.trim() ? all.plan.trim() : undefined,
    windows: [{ id, label, used: Math.max(0, all.usedPercent) / 100, resets: all.resetsAt ? time(all.resetsAt) : undefined }],
    extra: spent === undefined ? undefined : { spent: spent / 100, cap: cap ? cap / 100 : undefined, currency: 'USD' },
  }
}

// Grok reads the plan itself, whichever login it runs on, and renews that login on the way.
async function grokSays(): Promise<Reading> {
  const at = Date.now(), agent = 'grok'
  const bin = await which('grok')
  const r = bin ? await probe(bin, 20000, ['usage', '--json']) : null
  const u = (() => { try { return JSON.parse(r!.out) } catch { return null } })()
  const got = grokPlan(u)
  if (got) return { agent, at, ...got }
  const status = record(u)?.status
  // Neither has a plan that could be used up, whatever the one before it was at.
  if (status === 'managedByTeam') return { agent, windows: [], at, reached: false, error: 'Your team manages the limits of this plan' }
  if (status === 'modelEndpoint') return { agent, windows: [], at, reached: false, error: 'Grok runs on a model endpoint of your own, which has no plan' }
  return { agent, windows: [], at, stale: true, error: 'Grok did not say what is left of the plan. It needs Grok Build 2 or newer.' }
}

// Grok Build bills from one weekly credit pool shared with Grok's other products. Its login
// renews itself whenever Grok runs; `grok models` is the cheapest run, it uses no credits.
async function grok(): Promise<Reading> {
  const path = join(grokHome(), 'auth.json')
  const logins = () => json<Record<string, { key?: string; expires_at?: string }>>(path) ?? {}
  // A Cursor login is not one of xAI's, so it never goes to xAI's address. Which one it is and its key
  // come from the same look at the file, as somebody can sign in to the other one in between.
  const entry = () => { const all = logins(); return Object.keys(all).some((k) => k.startsWith('cursor::')) ? 'cursor' as const : Object.values(all)[0] }
  let auth = entry()
  if (auth === 'cursor') return grokSays()
  if (!auth?.key) return { agent: 'grok', windows: [], at: Date.now(), error: 'Not signed in to Grok' }
  if (!auth.expires_at || Date.parse(auth.expires_at) < Date.now() + 60e3) {
    const bin = await which('grok')
    // launch, not execFile: on Windows an npm installed CLI is a .cmd that only cmd.exe can start.
    if (bin) await new Promise((ok) => {
      const child = launch(bin, ['models'], { env: { ...process.env, ...envCache }, stdio: 'ignore' })
      const timer = setTimeout(() => { child.kill(); ok(null) }, 20000)
      child.on('exit', () => { clearTimeout(timer); ok(null) })
      child.on('error', () => { clearTimeout(timer); ok(null) })
    })
    auth = entry()
    if (auth === 'cursor') return grokSays()
    if (!auth?.key) return { agent: 'grok', windows: [], at: Date.now(), error: 'Not signed in to Grok' }
  }
  try {
    const b = await get('https://cli-chat-proxy.grok.com/v1/billing?format=credits', { authorization: `Bearer ${auth.key}`, 'x-grok-client-version': json<{ version?: string }>(join(grokHome(), 'version.json'))?.version ?? '1.0.0', 'user-agent': 'grok-shell' })
    const c = b.config ?? {}
    const build = (c.productUsage ?? []).find((p: { product?: string }) => p.product === 'GrokBuild')
    const period = c.currentPeriod ?? {}
    const label = String(period.type ?? '').includes('MONTH') ? 'Month' : 'Week'
    return {
      agent: 'grok', at: Date.now(),
      windows: [{ id: label.toLowerCase(), label, used: (c.creditUsagePercent ?? 0) / 100, resets: period.end ? Date.parse(period.end) : undefined, share: build ? build.usagePercent / 100 : undefined, start: period.start ? Date.parse(period.start) : undefined }],
    }
  } catch (e) {
    const { status } = e as Failed
    return { agent: 'grok', windows: [], at: Date.now(), ...missed(e as Failed), error: status === 401 ? 'Sign in to Grok again with grok login' : status === 429 ? 'xAI asked to wait before reading usage again' : 'Could not reach xAI' }
  }
}
let envCache: Record<string, string | undefined> = {}
env().then((e) => { envCache = e })

// Antigravity's plan is a week and five hours for its Gemini models, and the same again for the
// others. Google does not document how agy writes that down, so only what is plain to read counts:
// a share that is left, for a span and models it names.
export function agyWindows(u: unknown): PlanWindow[] {
  const said = (o: Loose) => Object.entries(o).filter(([k, v]) => typeof v === 'string' && !/time/i.test(k)).map(([, v]) => v).join(' ')
  const list = (v: unknown) => (Array.isArray(v) ? v : []).map(record).filter((x): x is Loose => !!x)
  return inOrder(list(record(u)?.groups).flatMap((g) => {
    const models = ['Gemini', 'Claude', 'GPT'].filter((m) => new RegExp(`\\b${m}\\b`, 'i').test(said(g)))
    return list(g.buckets).flatMap((b) => {
      const left = b.remaining_fraction ?? b.remainingFraction
      const [id, label] = /week/i.test(said(b)) ? ['week', 'Week'] : /five|\b5 ?h|hour/i.test(said(b)) ? ['5h', '5 hours'] : []
      return id && models.length && typeof left === 'number' && left >= 0 && left <= 1 ? [{ id: `${id}-${models.join('+').toLowerCase()}`, label: `${label}, ${models.join(' and ')}`, used: 1 - left, resets: time(b.reset_time ?? b.resetTime) }] : []
    })
  }))
}

// It is asked through its own command. A Gemini API key has no plan.
async function antigravity(): Promise<Reading> {
  const r = await agyUsage()
  const windows = r?.ok ? agyWindows((() => { try { return JSON.parse(r.out) } catch { return null } })()) : []
  return { agent: 'antigravity', windows, at: Date.now(), ...(!r || windows.length ? {} : { stale: true, error: 'Antigravity did not say what is left of the plan' }) }
}

const READERS: Record<string, () => Promise<Reading>> = { claude: () => claude(), codex: () => codex(), gemini, grok, antigravity }

// Each further Claude Code or Codex account has a plan of its own, read from its own folder.
let ACCOUNTS: Record<string, { kind: 'claude' | 'codex'; dir: string }> = {}
export function limitAccounts(list: { id: string; kind: 'claude' | 'codex'; dir: string }[] = []) {
  ACCOUNTS = Object.fromEntries(list.map((a) => [a.id, { kind: a.kind, dir: a.dir }]))
}
const readerOf = (id: string): (() => Promise<Reading>) | undefined => {
  const a = ACCOUNTS[id]
  if (a) return a.kind === 'claude' ? () => claude(a.dir, id) : () => codex(a.dir, id)
  return READERS[id]
}
const toolOf = (id: string) => ACCOUNTS[id]?.kind ?? id
const keyOf = (id: string) => { const kind = toolOf(id); return kind === 'claude' || kind === 'codex' ? loginKey(kind, ACCOUNTS[id]?.dir) : undefined }

// A window for one model only does not take the whole agent out: it only stops it when that model
// is the one it runs.
export function fullWindows(l: PlanLimits, model = '', now = Date.now()) {
  return l.windows.filter((w) => covers(w, model) && w.used >= 0.995 && !!w.resets && w.resets > now)
}

// What is known after a reading. One that failed says nothing new: each number stays the last one
// read, with its time, until its window starts over.
export function settle(prev: PlanLimits | undefined, l: Reading, now = Date.now()): PlanLimits {
  const { wait: _wait, offline: _offline, ...got } = l
  if (!l.stale) return { ...got, windows: got.windows.map((w) => ({ ...w, at: w.at ?? got.at })) }
  const windows = newest(prev, l)
  const resets = l.resets ?? prev?.resets
  return {
    ...got, plan: l.plan ?? prev?.plan, windows, at: windows.length ? Math.max(...windows.map((w) => w.at!)) : now,
    reached: prev?.reached, resets, claim: resets ? undefined : l.claim, bonus: l.bonus ?? prev?.bonus, page: l.page ?? prev?.page, extra: prev?.extra, credits: prev?.credits, refilled: prev?.refilled,
  }
}

// Anthropic refuses its usage page for up to an hour when it is read often, and Claude Code says
// the same numbers in its output while it works, so the page is only read now and then.
// Antigravity starts up for each answer.
// How often a plan is asked over the network: when nobody works on it (idle), and after one of its
// turns (turn). Usage pages answer "wait" quickly: Anthropic's is reported to refuse after a few
// requests per login (claude-code issues 30930, 31021 and 31637), so Claude Code's own replies are
// the main source there and its page is asked least. Gemini is read from its own logs and stays free.
const EVERY: Record<string, { idle: number; turn: number }> = {
  claude: { idle: 15 * 60e3, turn: 5 * 60e3 },
  codex: { idle: 10 * 60e3, turn: 3 * 60e3 },
  grok: { idle: 10 * 60e3, turn: 3 * 60e3 },
  antigravity: { idle: 10 * 60e3, turn: 3 * 60e3 },
}
const often = (id: string) => EVERY[toolOf(id)] ?? { idle: 0, turn: 0 }

export class Limits {
  private now: Record<string, PlanLimits> = {}
  private timer: NodeJS.Timeout | null = null
  private soon = new Map<string, NodeJS.Timeout>()
  private busy = false
  private saved = 0
  // When each was last asked, how often in a row it was told to wait, and which had a turn since.
  private asked: Record<string, number> = {}
  private waits: Record<string, number> = {}
  private moved = new Set<string>()
  private logins: Record<string, string | undefined> = {}

  // refilled: an agent's limit was lifted before it was due, by a free reset.
  constructor(private store: Store, private emit: (l: Record<string, PlanLimits>) => void, private present: () => string[], private refilled: (agent: string) => void = () => {}) {
    if (this.off()) return
    for (const [id, { login, ...l }] of Object.entries(store.limits)) {
      if (!Array.isArray(l.windows)) continue
      this.now[id] = l
      this.logins[id] = login
    }
  }

  // Test runs use stand-in agents and must never read, or be gated by, the real plans on this computer.
  private off() { return this.store.settings.planLimits === false || process.env.LB_PLAN_LIMITS === 'off' }

  start() {
    this.poll()
    this.timer = setInterval(() => this.poll(), 90e3)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.save()
  }

  private save() {
    if (!this.off()) this.store.limits = Object.fromEntries(Object.entries(this.now).map(([id, l]) => [id, { ...l, login: this.logins[id] }]))
    this.store.saveState()
    this.saved = Date.now()
  }

  get() { return this.now }

  // asked: the person wants it now, or has just signed in, so only a wait the provider set holds.
  async poll(only?: string, asked = false) {
    if (this.off() || this.busy) return
    this.busy = true
    try {
      const ids = (only ? [only] : this.present()).filter((id) => readerOf(id))
      const back: string[] = []
      let gated = false
      await Promise.all(ids.map(async (id) => {
        // Signed in to someone else since: neither the numbers nor the wait are about this login.
        const login = keyOf(id)
        if (login && this.logins[id] && this.logins[id] !== login) for (const k of [this.now, this.asked, this.waits]) delete k[id]
        if (login) this.logins[id] = login
        if (this.due(id, asked)) {
          this.asked[id] = Date.now()
          this.moved.delete(id)
          const l = await readerOf(id)!().catch(() => null)
          if (l) {
            const next = settle(this.now[id], l)
            if (l.offline) this.asked[id] = 0
            this.waits[id] = l.wait === undefined ? 0 : (this.waits[id] ?? 0) + 1
            // Without a time from the provider: five minutes, then twice as long each time.
            if (l.wait !== undefined) next.retry = Date.now() + Math.min(HOUR, Math.max(60e3, l.wait || 5 * 60e3 * 2 ** (this.waits[id] - 1)))
            if (this.take(id, next, back)) gated = true
          }
        } else if (this.now[id] && this.gate(id, this.now[id])) gated = true
      }))
      // An agent that is gone, or turned out to be the same login as another, has no reading of its own.
      if (!only) for (const id of Object.keys(this.now)) if (!ids.includes(id)) delete this.now[id]
      this.done(gated, back)
    } finally {
      this.busy = false
    }
  }

  private due(id: string, asked: boolean) {
    const l = this.now[id]
    // Told to wait: not before that is over, whoever asks, and right after it.
    if (l?.retry) return l.retry <= Date.now()
    const { idle, turn } = often(id)
    return asked || Date.now() - (this.asked[id] ?? 0) >= (this.moved.has(id) ? turn : idle)
  }

  // Windows Claude Code named in its own output, from the headers of the answer it just got.
  heard(id: string, windows: PlanWindow[]) {
    if (this.off() || !windows.length || !readerOf(id)) return
    const prev = this.now[id]
    const at = Date.now()
    const back: string[] = []
    const next: PlanLimits = { ...(prev ?? { agent: id }), windows: newest(prev, { windows: windows.map((w) => ({ ...w, at })), at }), at }
    // A reading as good as asking: the next round waits its full time before it asks the provider.
    this.asked[id] = at
    this.moved.delete(id)
    this.done(this.take(id, next, back), back)
  }

  // Returns whether who is out changed.
  private take(id: string, l: PlanLimits, back: string[]) {
    const prev = this.now[id]
    let gated = false
    l.refilled = prev?.refilled
    if (resetUsed(prev, l)) {
      // The person used a free reset. Whatever took the agent or one of its models out was on
      // the old count, so it is back in the crew at once instead of at the time it was given.
      l.refilled = Date.now()
      if (this.store.spent[id] && !fullWindows(l, this.store.settings.models[id]).length) { delete this.store.spent[id]; gated = true }
      if (this.store.modelLimits[id]) { delete this.store.modelLimits[id]; gated = true }
      back.push(id)
    }
    this.now[id] = l
    return this.gate(id, l) || gated
  }

  private done(gated: boolean, back: string[]) {
    // A change to who is out is saved at once; new readings can wait, losing a few costs little.
    if (gated || Date.now() - this.saved > 5 * 60e3) this.save()
    this.emit(this.now)
    for (const id of back) this.refilled(id)
  }

  // After an agent's turn the provider's numbers have moved; look again shortly.
  turned(agent: string, _u: Usage) {
    if (!readerOf(agent)) return
    this.moved.add(agent)
    clearTimeout(this.soon.get(agent))
    this.soon.set(agent, setTimeout(() => this.poll(agent), 4000))
  }

  // A full window takes the agent out of rotation until it resets, the same way a hit limit does.
  // Returns whether that changed.
  private gate(id: string, l: PlanLimits) {
    const full = fullWindows(l, this.store.settings.models[id])
    const spent = this.store.spent[id]
    // That the plan is used up, without a full window to show for it, only counts when just read.
    if (full.length || (l.reached && !l.stale)) {
      const until = full.length ? Math.max(...full.map((w) => w.resets!)) : Date.now() + HOUR
      this.store.spent[id] = { until, reason: 'plan limit reached' }
      return spent?.until !== until || spent.reason !== 'plan limit reached'
    }
    if (spent?.reason === 'plan limit reached' && (l.windows.length || (l.reached === false && !l.stale)) && !l.reached) {
      delete this.store.spent[id]
      return true
    }
    return false
  }
}
