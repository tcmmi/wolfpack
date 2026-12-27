import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CATALOG, claudeModels, effortsFor, listedFor, readOpencodeModels, useConnectors } from '../../electron/agents'
import { FACTS, wrongVersion } from '../../electron/agents/facts'
import { homeFolder } from '../../electron/home'
import { Limits } from '../../electron/limits'
import type { Store } from '../../electron/store'
import { capture, env, probe, which } from '../../electron/system'
import { claudePrice, codexPrice } from '../../shared/prices'
import type { PlanLimits } from '../../shared/types'

// What the agents' tools offer today beside what Wolfpack knows, for the flow that watches it.
// It starts no agent and sends no message, so it uses none of a plan: it asks tools for their lists,
// versions and help, reads what the app keeps of models and plans, and reads the usage of Claude Code
// and Codex once with the app's own readers. Of a usage answer only its form is printed and kept,
// never a number, a login or a key. What it saw is kept in .wolfpack/modelcheck.json to tell what
// changed since.

// These tell their models or levels only in a session, which the app starts itself.
const TALK = ['kimi', 'devin', 'devin-cloud', 'qwen', 'muse']
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
type Seen = { versions: Record<string, string>; models: Record<string, string[]>; levels: Record<string, string[]>; usage: Record<string, string[]> }

const json = <T>(path: string): T | null => { try { return JSON.parse(readFileSync(path, 'utf8')) as T } catch { return null } }
const gaps: string[] = [], notes: string[] = []
const now: Seen = { versions: {}, models: {}, levels: {}, usage: {} }
const unread = new Map<string, string>()
const file = join('.wolfpack', 'modelcheck.json')
const before = json<Seen>(file)

const appData = process.env.APPDATA || (process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : process.env.XDG_CONFIG_HOME || join(homedir(), '.config'))
const book = json<{ seen: Record<string, string[]>; news: { agent: string; id: string; released?: string }[] }>(join(homeFolder(appData), 'data', 'models', 'seen.json'))

// ---- The tools: versions, whether they take a thinking level, and the levels Wolfpack offers.
useConnectors([{ id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode run' }])
const tools = [...CATALOG.filter((d) => d.via === 'cli' && d.bin).map((d) => ({ id: d.id, name: d.name, bin: d.bin! })), { id: 'my-opencode', name: 'OpenCode', bin: 'opencode' }]

async function tool({ id, name, bin }: (typeof tools)[number]) {
  const path = await which(bin)
  if (!path) { notes.push(`${name} is not installed here, so it was not checked.`); return }
  const [v, help] = await Promise.all([probe(path, 15000), probe(path, 15000, ['--help'])])
  if (v.version) now.versions[name] = v.version
  if (FACTS[id] && v.version) { const why = wrongVersion(id, name, v.version); if (why) gaps.push(why) }
  if (TALK.includes(id)) {
    if (book?.seen[id]) now.models[name] = book.seen[id]
    notes.push(`${name} tells its levels only in a session. They were not checked.`)
    return
  }
  const list = id === 'claude' ? (book?.seen.claude ?? []) : (await listedFor(id, {}).catch(() => [])).map((m) => m.id)
  if (!list.length) { notes.push(`${name} listed no models. It may be signed out.`); return }
  now.models[name] = list
  // Grok's levels come from the tool itself for each model, but only in a session.
  if (id === 'grok') { notes.push(`${name} tells its levels only in a session. They were not checked.`); return }
  const none: string[] = []
  for (const m of list) {
    const levels = await effortsFor(id, m)
    if (levels.length) now.levels[`${name} ${m}`] = levels
    else none.push(m)
    const odd = levels.filter((l) => !LEVELS.includes(l))
    if (odd.length) gaps.push(`${name} ${m} has a level without a name in src/lib/levels.ts: ${odd.join(', ')}`)
  }
  const flag = help.out.match(/--(?:reasoning-)?effort\b[^\n]*(?:\n\s{12,}[^\n-][^\n]*)?/)?.[0].replace(/\s+/g, ' ')
  if (flag && none.length === list.length) gaps.push(`${name} takes a thinking level ("${flag}") and Wolfpack offers none for any of its ${list.length} models. See effortsFor and spawn in electron/agents/index.ts.`)
  else if (none.length && id !== 'my-opencode') gaps.push(`${name}: no levels for ${none.join(', ')}. Check whether these take any.`)
  if (id === 'claude' && flag) {
    const said = LEVELS.filter((l) => new RegExp(`\\b${l}\\b`).test(flag)), ours = await effortsFor('claude')
    if (said.length && said.join() !== ours.join()) gaps.push(`Claude Code names the levels ${said.join(', ')}, Wolfpack offers ${ours.join(', ')}.`)
  }
  if (id === 'my-opencode') {
    // A model that says it reasons and lists no levels may have none, or its list is written another way now.
    const out = await capture(path, ['models', '--verbose'], 30000, await env())
    const { ids, efforts } = readOpencodeModels(out)
    if (ids.length && !efforts.size) gaps.push(`OpenCode lists ${ids.length} models and Wolfpack read no level for any of them.`)
    notes.push(`OpenCode: ${efforts.size} of ${ids.length} models have levels.`)
  }
}

// ---- The plans: the form of each usage answer, and the windows Wolfpack reads out of it.
const NAMES = new Set(['kind', 'group', 'limit_name', 'display_name', 'product', 'type'])
function form(v: unknown, at = '', out = new Set<string>()) {
  if (Array.isArray(v)) for (const x of v) form(x, `${at}[]`, out)
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
    // Names of limits are worth telling. Any other text could be about the person.
    if (NAMES.has(k) && typeof x === 'string' && /^[\w .:+-]{1,40}$/.test(x)) out.add(`${at}.${k}=${x}`)
    else form(x, `${at}.${/^[a-z][a-z0-9_]{0,40}$/i.test(k) ? k : '*'}`, out)
  }
  else out.add(`${at}: ${v === null ? 'null' : typeof v}`)
  return out
}
async function usage() {
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const res = await real(input, init)
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (res.ok) await res.clone().json().then((j) => { now.usage[url.host + url.pathname] = [...form(j)].map((x) => x.replace(/^\./, '')).sort() }).catch(() => {})
    return res
  }
  // The app's own readers, on a store that keeps nothing.
  const store = { settings: { models: {} }, limits: {}, spent: {}, modelLimits: {}, saveState() {} } as unknown as Store
  let read: Record<string, PlanLimits> = {}
  try {
    const limits = new Limits(store, (l) => { read = l }, () => ['claude', 'codex', 'gemini'])
    await limits.poll()
  } finally { globalThis.fetch = real }
  // Grok and Antigravity are asked through their own command, which agents may not start from a room.
  // The app does that itself all day, so what it read last counts.
  const kept = json<{ limits?: Record<string, PlanLimits> }>(join(homeFolder(appData), 'data', 'state.json'))?.limits ?? {}
  read = { ...read, ...Object.fromEntries(['grok', 'antigravity'].filter((id) => kept[id]).map((id) => [id, kept[id]])) }
  for (const [id, l] of Object.entries(read)) {
    if (!l.windows.length && l.error) unread.set(id, l.error)
    console.log(`${id}: ${l.windows.map((w) => w.label).join(' | ') || 'no windows'}${l.error ? ` (${l.error})` : ''}`)
  }
}

console.log('PLAN WINDOWS WOLFPACK READS')
await Promise.all([...tools.map((t) => tool(t).catch((e) => notes.push(`${t.name}: ${(e as Error).message}`))), usage().catch((e) => notes.push(`Usage: ${(e as Error).message}`))])

// ---- Models Wolfpack has no entry or price for.
const own = claudeModels([]).map((m) => m.id), said = now.models['Claude Code'] ?? []
// The picker shows these as well once the app has asked Claude Code. The app's list also holds what is gone.
const other = said.filter((id) => !own.includes(id))
if (other.length) notes.push(`Claude Code has also offered ${other.join(', ')}. They are not in CLAUDE_MODELS (electron/agents/index.ts), so they only show once the app has asked it.`)
const priced = [...new Set([...said, ...own])].filter((id) => id.startsWith('claude-') && !claudePrice(id))
if (priced.length) gaps.push(`No price in shared/prices.ts for ${priced.join(', ')}.`)
const codex = (now.models.Codex ?? []).filter((id) => !codexPrice(id))
if (codex.length) gaps.push(`No Codex price in shared/prices.ts for ${codex.join(', ')}.`)
const api = CATALOG.filter((d) => d.via !== 'cli').map((d) => d.name)
notes.push(`Agents behind an API have no thinking level in Wolfpack: ${api.join(', ')}.`)
if (!book) notes.push('The app has kept no list of models yet, so Claude Code was not compared.')

// A tool that is signed in, since it lists its models, but whose plan cannot be read.
for (const { id, name } of tools) if (unread.has(id) && now.models[name]) gaps.push(`${name} lists its models, but its plan usage cannot be read: "${unread.get(id)}". See the reader in electron/limits.ts.`)

// ---- What is different from the last time.
const changes: string[] = []
if (before) {
  for (const [name, v] of Object.entries(now.versions)) if (before.versions[name] && before.versions[name] !== v) changes.push(`${name}: ${before.versions[name]} is now ${v}`)
  const diff = (what: string, a: Record<string, string[]>, b: Record<string, string[]>) => {
    for (const [key, list] of Object.entries(b)) {
      if (!a[key]) { if (what !== 'levels') changes.push(`${what}, ${key}: seen for the first time`); continue }
      const more = list.filter((x) => !a[key].includes(x)), less = a[key].filter((x) => !list.includes(x))
      if (more.length) changes.push(`${what}, ${key}: new ${more.join(', ')}`)
      if (less.length) changes.push(`${what}, ${key}: gone ${less.join(', ')}`)
    }
  }
  diff('models', before.models, now.models)
  diff('levels', before.levels, now.levels)
  diff('usage answer', before.usage, now.usage)
}

const show = (title: string, list: string[]) => console.log(`\n${title}\n${list.length ? list.map((x) => `- ${x}`).join('\n') : '- none'}`)
show('GAPS', gaps)
show(before ? 'CHANGED SINCE THE LAST CHECK' : 'CHANGED SINCE THE LAST CHECK (first run, nothing to compare)', changes)
show('VERSIONS', Object.entries(now.versions).map(([n, v]) => `${n} ${v}`))
show('NEW MODELS THE APP NOTED IN THE LAST TWO WEEKS', (book?.news ?? []).map((n) => `${n.agent}: ${n.id}${n.released ? `, out ${n.released}` : ''}`))
show('LIMITS NAMED IN THE USAGE ANSWERS', Object.entries(now.usage).map(([u, f]) => `${u}: ${f.filter((x) => x.includes('=')).join(', ') || `${f.length} fields, no names`}`))
show('NOT CHECKED OR GOOD TO KNOW', notes)
mkdirSync('.wolfpack', { recursive: true })
// What could not be read this time keeps its last state, so it is compared when it is back.
writeFileSync(file, JSON.stringify({ versions: { ...before?.versions, ...now.versions }, models: { ...before?.models, ...now.models }, levels: { ...before?.levels, ...now.levels }, usage: { ...before?.usage, ...now.usage } }, null, 1))
process.exit(0)
