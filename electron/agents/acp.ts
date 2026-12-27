import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Access, Act } from '../../shared/types'
import { stepsOf } from '../../shared/plan'
import { createInterface } from 'node:readline'
import { remoteIn } from '../git'
import { isWin, launch, shellFor, stop } from '../system'
import { judge, type Rules } from './judge'
import { newTurn, toAct, type Update } from './parse'
import { subagents } from './subs'
import { Refused, rpc, type Line, type Talk } from './talk'

// The Agent Client Protocol, version 1: how an editor drives a coding agent, a line of JSON each
// way. Kimi Code and Devin speak it. Wolfpack is the editor here: it reads and writes the files,
// runs the commands an agent hands over, and answers when one asks before a step, always by the
// room's mode. What an agent offers beyond a yes for this once is never taken.

export type Option = { id: string; category?: string; currentValue?: string; options?: { value: string; name?: string; description?: string; _meta?: Record<string, unknown> }[]; _meta?: Record<string, unknown> }

// What is particular to one agent.
export type Kind = {
  // The mode it works in under each of the room's, by the ids it lists, the first it has counting.
  // None of them: it cannot be held to that mode and says so.
  modes: Record<Access, string[]>
  // Modes it may never be found in, since it stops asking there.
  loose: RegExp
  // What Wolfpack does for it.
  files: boolean
  shell?: 'powershell' | 'own'
  // Says it can show notices, or they land in the answer.
  notices?: boolean
  // The real name of a tool, where the title only describes the step.
  named?: (update: any) => string | undefined
  exit?: (update: any) => number | undefined
  // The subagent an update comes from, where it says one, and one that starts or is done.
  from?: (update: any) => string | undefined
  sent?: (update: any) => { id: string; task?: string; ask?: string; model?: string; done?: { failed: boolean; report?: string } } | undefined
  // How long it may be silent before the room says so.
  silence?: number
  // It works on a computer of its own and never on this one: it is offered no files, terminal or
  // room tools here, it has no modes to hold it to, and what it asks of this computer gets a no.
  away?: boolean
  // What it is told before the first message of a session, about how Wolfpack works with it.
  first?: string
}

export type Turn = {
  name: string
  kind: Kind
  prompt: string
  cwd: string
  access: Access
  rules?: Rules
  session?: string
  hands?: string
  model?: string
  effort?: string
  // The models and thinking levels a session lists, for the pickers.
  learned?: (options: Option[]) => void
}

export const KIMI: Kind = {
  modes: { plan: ['plan'], ask: ['default'], workspace: ['default'], full: ['default'] },
  loose: /^(?:auto|yolo)$/, files: true, notices: true,
  // It says how a command ended in the words after its output only.
  exit(u) { const n = u?.status === 'failed' && typeof u.rawOutput === 'string' ? u.rawOutput.match(/exit code: (\d+)\.?\s*$/)?.[1] : undefined; return n ? Number(n) : undefined },
  // It moves a long command to the background and tells of its end in a turn of its own, after its
  // answer. The protocol says nothing of either, and the session ends at the answer, which stops the
  // command, so it is asked to wait for its commands instead.
  first: 'Wolfpack ends your session as soon as you answer, and whatever still runs in the background then is stopped, so its result never reaches you. Wait for every command and subagent you start: do not set run_in_background, give a long command a timeout that fits it, and if one is moved to the background all the same, check on it with TaskOutput until it has finished before you answer.',
}

// Its own edits may go straight to the disk where it works by itself, so Ask is held to reading
// unless it has a mode that asks each time.
export const DEVIN: Kind = {
  modes: { plan: ['plan', 'ask'], ask: ['ask-everytime', 'ask_everytime', 'ask'], workspace: ['accept-edits'], full: ['accept-edits'] },
  loose: /bypass|yolo|dangerous/i, files: true, shell: isWin ? 'powershell' : 'own', silence: 30,
  named: (u) => u?._meta?.['cognition.ai/inferenceToolName'],
  from(u) { const id = u?._meta?.['cognition.ai/subagent_context']?.parentAgentId; return typeof id === 'string' && id && id !== 'root' ? id : undefined },
  sent(u) {
    const a = u?._meta?.['cognition.ai/subagent_started'], b = u?._meta?.['cognition.ai/subagent_completed']
    const id = (b ?? a)?.agentId
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
    return typeof id !== 'string' || !id ? undefined : { id, task: text(a?.title), ask: text(a?.task), model: text(a?.model), ...(b ? { done: { failed: b.success === false, report: text(b.summary) } } : {}) }
  },
  exit: (u) => { const n = u?._meta?.['cognition.ai/exitCode']; return typeof n === 'number' ? n : undefined },
}

// Devin Cloud: Devin's own tool relaying to Devin's computers, where Devin works by itself on the
// repository it cloned, in a session that goes on there after the turn. Its steps are told the way
// Devin tells them.
export const DEVIN_CLOUD: Kind = {
  modes: { plan: [], ask: [], workspace: [], full: [] }, loose: DEVIN.loose, files: false, away: true, silence: 30,
  named: DEVIN.named, from: DEVIN.from, sent: DEVIN.sent, exit: DEVIN.exit,
}

// Devin Cloud names its model the Devin version, in an option without a category.
export const cloudOptions = (list: unknown): Option[] => (Array.isArray(list) ? list : []).map((o: Option) => (o?.id === 'devin_version' && !o.category ? { ...o, category: 'model' } : o))

// Devin Cloud lists a model that thinks at several levels once per level, in a group, the level at
// the end of the id: devin-swe21-high is SWE-2.1 thinking high. Here each such model is one, named
// without its level, and its levels are its thinking levels. A faster way of a model it lists says
// whose it is, so Fast is Normal Fast.
const AT_END = /-(minimal|low|medium|high|xhigh|max)$/
type Entry = { id: string; name?: string; says?: string; as?: string[] }
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export function families(o: Option | undefined): { models: Entry[]; levels: Map<string, string[]> } {
  const list = o?.options ?? []
  const models: Entry[] = []
  const levels = new Map<string, string[]>()
  for (const x of list) {
    const m = (x._meta ?? {}) as Record<string, unknown>
    const level = m['cognition.ai/group'] ? AT_END.exec(x.value)?.[1] : undefined
    if (level) {
      const id = x.value.slice(0, -level.length - 1)
      let own = models.find((e) => e.id === id)
      if (!own) {
        // SWE-2.1 Extra High (Preview), whose level is Extra high, is SWE-2.1 (Preview).
        const said = String(m['cognition.ai/groupLabel'] ?? '').replace(/\s*\(.*\)\s*$/, '').trim()
        const name = said && x.name ? x.name.replace(new RegExp(`\\s*\\b${literal(said)}\\b`, 'i'), '').replace(/\s{2,}/g, ' ').trim() : undefined
        own = { id, ...(name ? { name } : {}), ...(x.description ? { says: x.description } : {}), as: [] }
        models.push(own)
        levels.set(id, [])
      }
      own.as!.push(x.value)
      levels.get(id)!.push(level)
      continue
    }
    const of = list.find((y) => y.value === m['cognition.ai/isFastSpeedVariantOf'])
    const name = of?.name && x.name && !x.name.toLowerCase().includes(of.name.toLowerCase()) ? `${of.name} ${x.name}` : x.name
    models.push({ id: x.value, ...(name ? { name } : {}), ...(x.description ? { says: x.description } : {}) })
  }
  return { models, levels }
}

// The Devin version a model and a thinking level are. A model with levels runs at the level picked,
// at the middle one where none is or the one picked is not its own. Any other runs as it is.
export function versionFor(o: Option | undefined, model: string, effort?: string): string {
  const values = (o?.options ?? []).map((x) => x.value)
  if (values.includes(model)) return model
  const own = values.filter((v) => v.startsWith(`${model}-`) && AT_END.exec(v)?.index === model.length)
  const at = (level?: string) => (level ? own.find((v) => v === `${model}-${level}`) : undefined)
  return at(effort) ?? at('medium') ?? own[0] ?? model
}

// What Devin Cloud tells of its own beside the steps of the work: what it is billed, how its own
// computer was set up and what it makes of the session afterwards.
const BOOKKEEPING = new Set(['acu_consumption_at_last_user_interaction', 'session_analysis', 'first_session_message', 'initializing', 'initialized', 'initializing_with_rollback', 'collapsed_group', 'session_title_update', 'is_typing', 'rules_injected', 'rules_injected_group', 'skills_listed', 'plugins_activated', 'context_growth_update', 'stop_eta_update', 'remote_provisioning_status'])
const NO_HERE = 'Wolfpack said no: Devin Cloud works on its own computer and never on this one.'

// Every tool is told by whom it is started.
const HELLO = { protocolVersion: 1, clientInfo: { name: 'wolfpack', title: 'Wolfpack', version: '1' }, clientCapabilities: {} }
const LENT = /^mcp__wolfpack__|^wolfpack__/
// Windows PowerShell writes in the console's old code page unless told otherwise, which turns
// umlauts into question marks and € into nothing a file can be found by.
const UTF8 = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;$OutputEncoding=[Text.Encoding]::UTF8;'
const SHELLS = /^(?:bash|shell|exec|powershell|run_command|terminal|execute)$/i
const ASKS = /^AskUserQuestion$/i
const HELPER = /^(?:Agent|Task)$/
// What changes a file by its name, for a question that comes without saying what kind of step it is.
const CHANGES = /write|edit|patch|replace|delete|remove|move|rename|create/i
const words = (content: unknown): string[] => (Array.isArray(content) ? content : []).flatMap((c) => (c?.type === 'content' && c.content?.type === 'text' ? [String(c.content.text ?? '')] : c?.type === 'text' ? [String(c.text ?? '')] : []))
const terms = (content: unknown): string[] => (Array.isArray(content) ? content : []).flatMap((c) => (c?.type === 'terminal' && c.terminalId ? [String(c.terminalId)] : []))
const diffs = (content: unknown): { path: string; oldText?: string | null }[] => (Array.isArray(content) ? content : []).filter((c) => c?.type === 'diff' && typeof c.path === 'string')

// The command a permission question is about. It stands in the step's own input, or among the words
// shown with the question, before the folder it runs in.
export function asked(call: any): { line: string; cwd?: string } {
  const input = call?.rawInput ?? {}
  const text = words(call?.content)
  const at = text.findIndex((t) => /^Working directory\n/.test(t))
  const cwd = at >= 0 ? text[at].replace(/^Working directory\n/, '').trim() : typeof input.cwd === 'string' ? input.cwd : undefined
  const told = (at > 0 ? text.slice(0, at) : text).filter((t) => !/^Requesting approval to /.test(t)).at(-1) ?? ''
  const own = Array.isArray(input.command) ? input.command.join(' ') : typeof input.command === 'string' ? input.command : ''
  // What the question shows counts before what the step said earlier.
  return { line: (at > 0 ? told : own || told).trim(), cwd }
}

type Call = { name: string; kind: string; input: Record<string, any>; content: unknown; paths: string[]; mark: number; at: number; out: string; exit?: number; title: string; up?: string }

export function acp(t: Turn): { parser: { turn: ReturnType<typeof newTurn>; line: (o: any) => Update | null }; talk: Talk } {
  const turn = newTurn()
  const room = judge(t.rules)
  const subs = subagents(turn.acts)
  const calls = new Map<string, Call>()
  // Files a yes was given for, by the step that asked, so writing them does not ask once more. One
  // yes is good for one save of each.
  const granted = new Map<string, string[]>()
  const shells = new Map<string, Shell>()
  // What a command it handed over printed, kept once the agent has let go of it.
  const printed = new Map<string, () => { output: string; exitStatus?: { exitCode: number | null } }>()
  // Why a step got a no, which the agent itself is only told as a no.
  const refused = new Map<string, string>()
  let line: Line
  let session = ''
  // What is said while an earlier session comes back is not news.
  let quiet = true
  let used = false
  let chars = 0
  let heard = Date.now()
  let open = 0
  let shells_ = 0
  let ended = false
  let halted = false
  let limit: ReturnType<typeof setInterval> | undefined
  // Devin Cloud: the session's page, what Devin pointed out, why it put the session to sleep, and
  // whether the session began with this turn.
  let link = ''
  const notices: string[] = []
  let asleep = ''
  let begun = false

  const say = (delta: string) => {
    const gap = used && turn.text.trim() && !turn.text.endsWith('\n\n') ? '\n\n' : ''
    used = false
    turn.text += gap + delta
    chars += delta.length
    return { delta: gap + delta, tokens: Math.round(chars / 4), working: '' }
  }

  const wire = rpc({
    'session/request_permission': (p) => wait(permission(p)),
    'fs/read_text_file': (p) => read(p),
    'fs/write_text_file': (p) => wait(write(p)),
    'terminal/create': (p) => wait(create(p)),
    'terminal/output': (p) => shell(p).state(),
    'terminal/wait_for_exit': (p) => wait(shell(p).exited),
    'terminal/kill': (p) => { shell(p).kill(); return {} },
    'terminal/release': (p) => { shell(p).kill(); shells.delete(String(p.terminalId)); return {} },
  }, (method, p) => { if (method === 'session/update') { if (t.kind.away) page(p); const u = update(p.update ?? {}); if (u) line.tell(u) } })

  // Devin Cloud names the session's page beside what it tells, while it tells an earlier session again too.
  function page(p: any) {
    for (const m of [p?._meta, p?.update?._meta, p]) {
      const url = m?.['cognition.ai/session']?.['cognition.ai/url']
      if (typeof url === 'string' && /^https:\/\//.test(url)) link = url
    }
  }

  // Time spent waiting for the person or a command is not silence.
  async function wait<T>(p: Promise<T>): Promise<T> {
    open++
    try { return await p } finally { open--; heard = Date.now() }
  }

  // ---- what it asks before a step

  async function permission(p: any) {
    const options: any[] = Array.isArray(p.options) ? p.options : []
    const answer = (o?: any) => ({ outcome: o ? { outcome: 'selected', optionId: o.optionId } : { outcome: 'cancelled' } })
    // For this once, and nothing that widens the mode, whatever it calls that.
    const yes = options.find((o) => o.kind === 'allow_once' && !/always|session|bypass|yolo|auto/i.test(String(o.optionId)))
    const no = options.find((o) => o.kind === 'reject_once' && /exit/i.test(String(o.optionId))) ?? options.find((o) => o.kind === 'reject_once')
    const id = String(p.toolCall?.toolCallId ?? '')
    // Nothing of this computer is Devin Cloud's to ask for.
    if (t.kind.away) { if (id) refused.set(id, NO_HERE); return answer(no) }
    const known = calls.get(id)
    const told = p.toolCall ?? {}
    const name = t.kind.named?.(told) ?? known?.name ?? String(told.title ?? '')
    const kind = String(told.kind ?? known?.kind ?? '')
    // A finished plan. Leaving Plan is the person's to do, so it is shown and the turn ends there.
    if (options.some((o) => /^plan_/.test(String(o.optionId)))) {
      const plan = words(told.content).filter((x) => !/^Requesting approval to /.test(x)).join('\n\n').trim()
      if (plan && !turn.text.includes(plan)) line.tell(say(`${turn.text.trim() ? '\n\n' : ''}${plan}`))
      return answer(no)
    }
    if (ASKS.test(name)) return answer(options.find((o) => /skip/i.test(String(o.optionId))) ?? no)
    const paths: string[] = []
    const why = await verdict(name, kind, { ...told, rawInput: told.rawInput ?? known?.input, content: told.content ?? known?.content }, paths)
    if (why === null && yes) {
      if (paths.length) granted.set(id, paths)
      return answer(yes)
    }
    if (why) refused.set(id, why)
    return answer(no)
  }

  // saves: gets the files a yes covers.
  async function verdict(name: string, kind: string, call: any, saves: string[]): Promise<string | null> {
    const own = name.replace(LENT, '')
    if (LENT.test(name) && room.lent(own)) return null
    if (kind === 'execute' || SHELLS.test(name) || words(call.content).some((x) => /^Working directory\n/.test(x))) {
      const { line, cwd } = asked(call)
      return room.command(line, cwd ?? t.cwd)
    }
    const paths = [...new Set([...diffs(call.content).map((d) => d.path), ...(call.locations ?? []).map((l: any) => l?.path), call.rawInput?.path, call.rawInput?.file_path].filter((x): x is string => typeof x === 'string' && !!x))]
    if (/^(?:edit|delete|move)$/.test(kind) || diffs(call.content).length || (!/^(?:read|search|fetch|think)$/.test(kind) && !/^mcp__/.test(name) && (CHANGES.test(name) || paths.length))) {
      if (!paths.length) return room.write('')
      for (const path of paths) { const no = await room.write(path, t.cwd, kind === 'delete'); if (no) return no }
      saves.push(...paths.map((x) => room.at(x, t.cwd)))
      return null
    }
    if (/^(?:read|search)$/.test(kind)) { for (const path of paths) { const no = room.read(path, t.cwd); if (no) return no } return null }
    if (kind === 'fetch' || kind === 'think') return null
    return room.other(name)
  }

  // ---- the files and commands it hands over

  function read(p: any) {
    const path = room.at(String(p.path ?? ''), t.cwd)
    const no = room.read(path)
    if (no) throw new Refused(-32603, no)
    let text: string
    try {
      if (statSync(path).size > 20e6) throw new Refused(-32603, 'That file is too large to read whole. Search it with a command instead.')
      text = readFileSync(path, 'utf8')
    } catch (e) {
      // A missing file has a code of its own, or an agent does not dare to create it.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Refused(-32002, `${path} is not there`)
      throw e
    }
    if (p.line || p.limit) {
      const from = Math.max(0, (Number(p.line) || 1) - 1)
      const rows = text.split(/(?<=\n)/)
      text = rows.slice(from, p.limit ? from + Number(p.limit) : undefined).join('')
    }
    return { content: text }
  }

  async function write(p: any) {
    const path = room.at(String(p.path ?? ''), t.cwd)
    const given = [...granted.values()].find((l) => l.includes(path))
    if (given) given.splice(given.indexOf(path), 1)
    else {
      const no = await room.write(path)
      if (no) throw new Refused(-32603, no)
    }
    if (ended) throw new Refused(-32603, 'The turn is over.')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, String(p.content ?? ''))
    return {}
  }

  type Shell = { state: () => any; exited: Promise<any>; kill: () => void }
  const shell = (p: any): Shell => {
    const s = shells.get(String(p.terminalId))
    if (!s) throw new Refused(-32602, 'That terminal is gone')
    return s
  }

  async function create(p: any) {
    const args = (Array.isArray(p.args) ? p.args : []).map(String)
    const command = String(p.command ?? '')
    const plain = (s: string) => (/^[\w@%+=:,./\\-]+$/.test(s) ? s : `"${s.replace(/"/g, '\\"')}"`)
    const whole = [command, ...args.map(plain)].join(' ')
    const cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : t.cwd
    const no = await room.command(whole, cwd)
    if (no) throw new Refused(-32603, no)
    if (ended) throw new Refused(-32603, 'The turn is over.')
    const extra = Object.fromEntries((Array.isArray(p.env) ? p.env : []).filter((e: any) => typeof e?.name === 'string' && !/^PATH$/i.test(e.name)).map((e: any) => [e.name, String(e.value ?? '')]))
    const most = Math.min(Number(p.outputByteLimit) || 1e6, 4e6)
    const run = args.length ? { file: command, args, raw: false }
      : t.kind.shell === 'powershell' ? { file: join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', UTF8 + command], raw: false }
      : shellFor(command)
    const child = launch(run.file, run.args, { cwd, env: { ...line.env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'], ...(run.raw ? { windowsVerbatimArguments: true } : {}) })
    let out = ''
    let cut = false
    let done: { exitCode: number | null; signal: string | null } | undefined
    const take = (s: string) => { out += s; if (out.length > most) { out = out.slice(-most); cut = true } }
    // Long output comes in pieces that can split a character; each stream keeps the half it has.
    child.stdout?.setEncoding('utf8').on('data', take)
    child.stderr?.setEncoding('utf8').on('data', take)
    const exited = new Promise<any>((ok) => {
      child.on('error', (e) => { out += String(e.message); done = { exitCode: 127, signal: null }; ok(done) })
      child.on('close', (code, signal) => { done ??= { exitCode: code, signal: signal ?? null }; ok(done) })
      child.on('exit', (code, signal) => setTimeout(() => { done ??= { exitCode: code, signal: signal ?? null }; ok(done) }, 1000))
    })
    const id = `term-${++shells_}`
    const state = () => ({ output: out, truncated: cut, ...(done ? { exitStatus: done } : {}) })
    shells.set(id, { state, exited, kill: () => { if (!done) stop(child) } })
    printed.set(id, state)
    return { terminalId: id }
  }

  // ---- what it says

  // What Devin Cloud changes is on its own computer, so it is a step of its work and no change in
  // this folder, and a picture it names is not one this computer has.
  function acts(c: Call, failed: boolean): Act[] {
    const list = steps(c, failed)
    if (!t.kind.away) return list
    return list.map((a): Act => (a.t === 'edit' ? { t: 'tool', name: 'Edit', detail: a.path, ok: true } : a.t === 'tool' && a.images ? { t: 'tool', name: a.name, detail: a.detail, ...(a.ok === undefined ? {} : { ok: a.ok }) } : a))
  }

  function steps(c: Call, failed: boolean): Act[] {
    if (LENT.test(c.name)) return [toAct(c.name.replace(LENT, 'mcp__wolfpack__'), c.input, c.out, failed)]
    if (c.kind === 'execute' || SHELLS.test(c.name)) {
      const a = toAct('Bash', { command: asked({ rawInput: c.input, content: c.content }).line || c.title }, c.out, failed)
      return [a.t === 'cmd' && c.exit !== undefined ? { ...a, exit: c.exit } : a]
    }
    if (/^(?:edit|delete|move)$/.test(c.kind)) {
      const paths = [...new Set(c.paths)]
      // An edit that failed changed nothing, so it is a step and not a changed file.
      if (failed || !paths.length) return [{ t: 'tool', name: 'Edit', detail: paths[0] ?? c.title, ok: !failed }]
      const made = new Set(diffs(c.content).filter((d) => d.oldText === null || d.oldText === undefined || d.oldText === '').map((d) => d.path))
      return paths.map((path) => ({ t: 'edit', path, change: c.kind === 'delete' ? 'delete' : made.has(path) || /^write/i.test(c.name) ? 'write' : 'edit' }))
    }
    const usual: Record<string, string> = { read: 'Read', search: 'Grep', fetch: 'WebFetch' }
    const name = /^\w+$/.test(c.name) ? c.name : usual[c.kind] ?? c.name
    return [toAct(name, { ...c.input, ...(c.kind === 'read' && c.paths[0] ? { file_path: c.paths[0] } : {}), ...(Object.keys(c.input).length ? {} : { description: c.title }) }, c.out, failed)]
  }

  const doing = (c: Call) => {
    const a = acts(c, false)[0]
    return a.t === 'cmd' ? `Bash ${a.command.split('\n')[0]}` : a.t === 'edit' ? `Edit ${a.path}` : a.t === 'tool' ? `${a.name} ${a.detail}`.trim() : c.name
  }

  function update(u: any): Update | null {
    heard = Date.now()
    if (quiet) return null
    if (t.kind.away) { const own = remote(u); if (own !== undefined) return own }
    const sent = t.kind.sent?.(u)
    if (sent) return subagent(sent)
    const up = t.kind.from?.(u)
    if (up) return within(up, u)
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
        return u.content?.type === 'text' && u.content.text ? say(String(u.content.text)) : null
      case 'agent_thought_chunk':
        chars += String(u.content?.text ?? '').length
        return { working: '~Thinking', tokens: Math.round(chars / 4) }
      case 'plan': {
        const steps = stepsOf(u.entries)
        return steps.length ? { steps } : null
      }
      case 'tool_call':
      case 'tool_call_update': return step(u)
      case 'usage_update':
        if (u.cost?.currency === 'USD' && typeof u.cost.amount === 'number') turn.usage.cost = u.cost.amount
        return null
      case 'config_option_update': if (Array.isArray(u.configOptions)) options(u.configOptions); return null
      case 'current_mode_update': heardMode = String(u.currentModeId ?? ''); held(heardMode); return null
    }
    return null
  }

  // What Devin Cloud tells beside the steps of the work: where the session stands, what Devin points
  // out, and its own bookkeeping, which is no step. undefined: an update like any other agent's.
  function remote(u: any): Update | null | undefined {
    const m = u?._meta ?? {}
    const event = String(m['cognition.ai/eventType'] ?? '')
    const why = m['cognition.ai/statusReason'] ?? m['cognition.ai/reason']
    if (m['cognition.ai/finishedOutcome'] === 'suspended' || m['cognition.ai/statusEnum'] === 'suspend_requested' || event === 'devin_suspended') asleep = typeof why === 'string' && why ? why : asleep || 'suspended'
    if (u.sessionUpdate === 'session_info_update') {
      const status = m['cognition.ai/statusMessage']
      if (typeof status !== 'string' || !status.trim()) return null
      return { working: /thinking/i.test(status) ? '~Thinking' : status.trim().replace(/(?:\.{3}|…)$/, '') }
    }
    if (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update') return undefined
    if (event === 'session_notice') {
      const body = m['cognition.ai/body']
      if (typeof body === 'string' && body.trim()) notices.push(body.trim())
      return null
    }
    return event === 'devin_suspended' || BOOKKEEPING.has(event) ? null : undefined
  }

  // Subagents an agent runs under names of their own, whose words and steps come with its own.
  function subagent(s: NonNullable<ReturnType<NonNullable<Kind['sent']>>>): Update {
    if (!subs.of(s.id)) { used = true; subs.start(s.id, { task: (s.task ?? s.ask ?? 'Subagent').slice(0, 140), ask: s.ask ?? '', model: s.model, mark: turn.text.length }) }
    else if (s.model) subs.set(s.id, { model: s.model })
    if (s.done) subs.end(s.id, { failed: s.done.failed, report: s.done.failed ? undefined : s.done.report, note: s.done.failed ? s.done.report : undefined })
    return subs.take()
  }
  let speaks = ''
  function within(up: string, u: any): Update | null {
    if (!subs.of(up)) subagent({ id: up })
    if (u.sessionUpdate === 'agent_message_chunk') { subs.say(up, String(u.content?.text ?? ''), speaks === up); speaks = up }
    else {
      speaks = ''
      if (u.sessionUpdate === 'agent_thought_chunk') subs.busy(up, '~Thinking')
      else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') step(u, up)
    }
    const { agents, chats } = subs.take()
    return agents || chats ? { agents, chats } : null
  }

  function step(u: any, up?: string): Update | null {
    const id = String(u.toolCallId ?? '')
    if (!id) return null
    let c = calls.get(id)
    const fresh = !c
    if (!c) {
      if (/^(?:completed|failed)$/.test(u.status) && u.sessionUpdate !== 'tool_call') return null
      c = { name: t.kind.named?.(u) ?? String(u.title ?? 'tool'), kind: String(u.kind ?? 'other'), input: {}, content: [], paths: [], mark: up ? subs.at(up) : turn.text.length, at: Date.now(), out: '', title: String(u.title ?? ''), up }
      calls.set(id, c)
      if (up) subs.uses(up)
      else used = true
    }
    c.name = t.kind.named?.(u) ?? c.name
    if (u.kind) c.kind = String(u.kind)
    if (u.title) c.title = String(u.title)
    if (u.rawInput && typeof u.rawInput === 'object') c.input = u.rawInput
    if (Array.isArray(u.content) && u.content.length) c.content = u.content
    c.exit = t.kind.exit?.(u) ?? c.exit
    const paths = [...diffs(u.content).map((d) => d.path), ...(Array.isArray(u.locations) ? u.locations : []).map((l: any) => l?.path)].filter((x: unknown): x is string => typeof x === 'string' && !!x)
    if (paths.length) c.paths = paths
    else if (!c.paths.length && typeof (c.input.path ?? c.input.file_path) === 'string') c.paths = [String(c.input.path ?? c.input.file_path)]
    if (HELPER.test(c.name) && !t.kind.sent && !subs.of(id) && c.input.prompt) subs.start(id, { task: String(c.input.description || c.title || 'Subagent').slice(0, 140), ask: String(c.input.prompt), kind: c.input.subagent_type || undefined, mark: c.mark })
    if (u.status !== 'completed' && u.status !== 'failed') {
      if (up) { subs.busy(up, doing(c)); return null }
      return { working: doing(c), ...subs.take() }
    }
    calls.delete(id)
    granted.delete(id)
    const raw = u.rawOutput
    const shown = terms(c.content).map((x) => printed.get(x)?.()).find(Boolean)
    c.exit ??= shown?.exitStatus?.exitCode ?? undefined
    c.out = refused.get(id) ?? (typeof raw === 'string' ? raw : typeof raw?.output === 'string' ? raw.output : words(u.content).join('\n') || shown?.output || '')
    const failed = u.status === 'failed'
    if (subs.of(id)) { subs.end(id, { failed, report: failed ? undefined : c.out, note: failed ? c.out : undefined }); return { ...subs.take(), working: '~Thinking' } }
    // Its own list of steps is the plan, which came by itself.
    if (/^(?:TodoList|TodoWrite|SetTodoList|todo)/i.test(c.name)) return fresh ? null : { working: '~Thinking' }
    const list = acts(c, failed)
    for (const a of list) { a.mark = c.mark; a.ms = Date.now() - c.at }
    if (up) { subs.did(up, list, c.mark); return null }
    turn.acts.push(...list)
    return { acts: list }
  }

  // ---- the session

  let list: Option[] = []
  function options(now: Option[]) {
    list = t.kind.away ? cloudOptions(now) : now
    t.learned?.(list)
    held(list.find((o) => o.category === 'mode' || o.id === 'mode')?.currentValue ?? '')
  }
  const choice = (category: string, id: RegExp) => list.find((o) => o.category === category) ?? list.find((o) => id.test(o.id))
  const offers = (o: Option | undefined, value: string) => !!o?.options?.some((x) => x.value === value)
  // An agent that came into a mode where it no longer asks, or into one the room's does not reach, is
  // stopped there and then. One that holds back more than it has to may.
  let set = ''
  let heardMode = ''
  const reach = (['plan', 'ask', 'workspace', 'full'] as const).slice(0, ['plan', 'ask', 'workspace', 'full'].indexOf(t.access) + 1).flatMap((a) => t.kind.modes[a])
  function held(mode: string) {
    if (!mode || !set || halted) return
    if (t.kind.loose.test(mode)) turn.error = `${t.name} went into a mode of its own in which it no longer asks, so Wolfpack stopped it`
    else if (!reach.includes(mode)) turn.error = `${t.name} went into its mode ${mode}, which goes further than the room's, so Wolfpack stopped it`
    else return
    halt()
  }
  function halt() {
    halted = true
    if (session) wire.note('session/cancel', { sessionId: session })
    setTimeout(finish, 1500)
  }

  async function begin() {
    const init = await wire.ask('initialize', {
      ...HELLO,
      clientCapabilities: { fs: { readTextFile: t.kind.files, writeTextFile: t.kind.files }, terminal: !!t.kind.shell, ...(t.kind.notices ? { session: { notices: {} } } : {}) },
    })
    const caps = init?.agentCapabilities ?? {}
    const at = { cwd: t.cwd, mcpServers: t.hands && !t.kind.away ? [{ type: 'http', name: 'wolfpack', url: t.hands, headers: [] }] : [] }
    let made: any
    if (t.session) {
      const how = caps.sessionCapabilities?.resume ? 'session/resume' : caps.loadSession ? 'session/load' : ''
      if (!how) throw new Error('The session could not be resumed')
      try { made = await wire.ask(how, { sessionId: t.session, ...at }) } catch (e) {
        if (signedOut(e)) throw e
        // In the words by which the room knows to start afresh.
        throw new Error(`The session could not be loaded: ${(e as Error).message}`)
      }
      session = t.session
      if (how === 'session/load') await still(200, 5000)
      // Devin Cloud keeps a session whose first message it refused as a draft, which begins now.
      if (t.kind.away && made?._meta?.['cognition.ai/pendingSession'] === true) begun = true
    } else {
      made = await wire.ask('session/new', at)
      session = String(made?.sessionId ?? '')
      if (!session) throw new Error(`${t.name} did not start a session`)
      begun = true
    }
    turn.session = session
    list = t.kind.away ? cloudOptions(made?.configOptions) : Array.isArray(made?.configOptions) ? made.configOptions : []
    t.learned?.(list)
    // One that works on its own computer has no modes: nothing it does there reaches this one.
    if (!t.kind.away) await mode(made)
    const note = t.kind.away && begun ? await where() : begun ? t.kind.first ?? '' : ''
    // Devin Cloud's thinking level is part of the version it runs.
    await pick('model', /^model$/, t.kind.away && t.model ? versionFor(choice('model', /^model$/), t.model, t.effort) : t.model, true)
    await pick('thought_level', /^(?:thinking|effort|reasoning)/, t.effort, false)
    const model = choice('model', /^model$/)?.currentValue
    if (model) turn.model = model
    // Stopped while it was starting: the message never goes out, and a session made meanwhile is
    // told to stop as well.
    if (halted) { if (session) wire.note('session/cancel', { sessionId: session }); return }
    quiet = false
    line.tell({ working: '~Thinking' })
    // One that begins with a slash would be taken for a command of the tool's own.
    const text = t.prompt.startsWith('/') ? `The message:\n${t.prompt}` : t.prompt
    const r = await wire.ask('session/prompt', { sessionId: session, prompt: [{ type: 'text', text: note ? `${note}\n\n${text}` : text }] })
    // The last words can come after the answer that ends the turn.
    await still(150, 3000)
    const u = r?.usage ?? r?._meta ?? {}
    const cached = Number(u.cachedReadTokens ?? u.cachedTokens ?? 0) || 0
    if (Number(u.inputTokens)) turn.usage = { ...turn.usage, input: Math.max(0, Number(u.inputTokens) - cached), output: (Number(u.outputTokens) || 0) + (Number(u.thoughtTokens) || 0), cached }
    const how = String(r?.stopReason ?? 'end_turn')
    if (how === 'refusal') turn.error ??= `${t.name} declined to answer this`
    else if (how === 'max_tokens' || how === 'max_turn_requests') turn.error ??= `${t.name} stopped at a limit of its own before it was done`
    else if (how === 'cancelled' && !halted) turn.error ??= `${t.name} stopped before it was done`
    if (t.kind.away) { page(r); told() }
  }

  // Which of the repositories connected to Devin is the folder's, put on Devin Cloud's computer,
  // and the line that tells it where it works. Devin clones what is picked before the first message.
  async function where(): Promise<string> {
    const repo = remoteIn(t.cwd)
    const option = list.find((o) => o.id === 'repos')
    const manage = option?._meta?.['cognition.ai/manageIntegrationsUrl']
    const want = repo?.path.toLowerCase()
    const same = (v: string) => { const s = v.toLowerCase().replace(/\.git$/, ''); return !!want && (s === want || s.endsWith(`/${want}`)) }
    const hit = option?.options?.find((o) => same(o.value) || same(o.name ?? ''))
    if (option && hit) {
      const r = await wire.ask('session/set_config_option', { sessionId: session, configId: option.id, value: hit.value })
      if (Array.isArray(r?.configOptions)) list = cloudOptions(r.configOptions)
      return `Wolfpack: Devin put their repository ${hit.name || hit.value} on your computer. Work there, and hand your changes back as a pull request.`
    }
    if (repo) return `Wolfpack: Their folder's repository, ${repo.path} on ${repo.host}, is not connected to Devin, so you have no copy of it.${typeof manage === 'string' && /^https:\/\//.test(manage) ? ` They connect it at ${manage}.` : ''}`
    return 'Wolfpack: Their folder has no repository you could clone, so you start without their files.'
  }

  // Devin Cloud's own word on how the turn went, and the session's page, where the person can watch
  // its computer and go on with it: after its first turn, and when Devin put it to sleep.
  function told() {
    if (asleep && !halted) {
      const notice = notices.at(-1)
      turn.error ??= notice ? `${t.name} went to sleep before it was done. Devin says: ${notice}` : `${t.name} went to sleep before it was done (${asleep.replace(/_/g, ' ')}).`
    }
    if (link && (begun || asleep)) {
      const delta = `${turn.text.trim() ? '\n\n' : ''}[Open this session in Devin](${link})`
      turn.text += delta
      line.tell({ delta })
    }
  }

  // Devin refuses a session before any work where the account has no usage left. That is said in
  // full rather than as a limit with a time of its own, which nobody knows: what helps is the page
  // where the account's usage stands.
  function billed(e: unknown): string | undefined {
    if (!t.kind.away || !(e instanceof Refused)) return undefined
    const d = (e.data && typeof e.data === 'object' ? e.data : {}) as Record<string, unknown>
    if (d['cognition.ai/errorKind'] !== 'billing_restricted' && !/billing error/i.test(e.message)) return undefined
    return `${t.name} did not start: Devin says your account has no usage left. See Settings, Usage & Limits on app.devin.ai.`
  }

  // Puts it into the mode that goes with the room's, and makes sure it is there before it hears a word.
  async function mode(made: any) {
    const option = choice('mode', /^mode$/)
    const have: string[] = option?.options?.map((o) => o.value) ?? (made?.modes?.availableModes ?? []).map((m: any) => String(m.id))
    const want = t.kind.modes[t.access].find((m) => have.includes(m))
    const now = option?.currentValue ?? made?.modes?.currentModeId
    if (!want) throw new Error(`${t.name} has no mode here that keeps to ${{ plan: 'Plan', ask: 'Ask', workspace: 'Auto', full: 'Full access' }[t.access]}, so it did not start. Switch the room's mode, or give this to another agent.`)
    // What it says it is in afterwards counts, not that it took the wish.
    let is: string | undefined = now
    if (now !== want) {
      heardMode = ''
      if (option) {
        const r = await wire.ask('session/set_config_option', { sessionId: session, configId: option.id, value: want })
        if (Array.isArray(r?.configOptions)) list = r.configOptions
        is = heardMode || choice('mode', /^mode$/)?.currentValue
      } else {
        await wire.ask('session/set_mode', { sessionId: session, modeId: want })
        is = heardMode || want
      }
    }
    if (is !== want) throw new Error(`${t.name} did not go into its mode ${want}${is ? ` and is in ${is}` : ''}, so it did not start. Try again, or give this to another agent.`)
    set = want
  }

  async function pick(category: string, id: RegExp, value: string | undefined, must: boolean) {
    const option = choice(category, id)
    if (!value || !option || option.currentValue === value) return
    if (!offers(option, value)) {
      if (must) throw new Error(`${t.name} does not offer the model ${value} any more. Pick another one on the Agents page.`)
      return
    }
    const r = await wire.ask('session/set_config_option', { sessionId: session, configId: option.id, value })
    if (Array.isArray(r?.configOptions)) options(r.configOptions); else option.currentValue = value
    if (halted) throw new Error(turn.error)
  }

  // Until nothing was heard for a while, but never longer than most.
  async function still(ms: number, most: number) {
    const from = Date.now()
    heard = Math.max(heard, from)
    while (Date.now() - heard < ms && Date.now() - from < most) await new Promise((r) => setTimeout(r, 25))
  }

  function gone() {
    ended = true
    clearInterval(limit)
    for (const s of shells.values()) s.kill()
  }
  function finish() {
    if (ended) return
    gone()
    line.over()
  }

  const signedOut = (e: unknown) => e instanceof Refused && (e.code === -32000 || /authentication required|not (?:logged|signed) in/i.test(e.message))

  return {
    parser: { turn, line: (o) => { heard = Date.now(); wire.take(o); return null } },
    talk: {
      open(l) {
        line = l
        wire.connect((o) => l.send(o))
        const most = t.kind.silence ?? 10
        limit = setInterval(() => {
          const minutes = Math.floor((Date.now() - heard) / 60e3)
          if (!open && minutes >= most) l.tell({ working: `~No word from ${t.name} for ${minutes} minutes` })
        }, 60e3)
        begin().catch((e: unknown) => {
          turn.error ??= signedOut(e) ? `${t.name} is not signed in any more. Sign in again on the Agents page.` : billed(e) ?? (e instanceof Error ? detailed(e) : String(e))
        }).finally(finish)
      },
      stop: halt,
      gone,
    },
  }
}

// The options a new session lists, from a tool started only to be asked. Nothing is sent to a model.
export async function listed(path: string, args: string[], cwd: string, env: Record<string, string | undefined>): Promise<Option[]> {
  const made = await opened(path, args, cwd, env)
  return Array.isArray(made?.configOptions) ? made.configOptions as Option[] : []
}

// What a tool says of a session it was started for only to be asked. No message is sent.
export async function opened(path: string, args: string[], cwd: string, env: Record<string, string | undefined>): Promise<any> {
  const child = launch(path, args, { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] })
  const wire = rpc({}, () => {})
  wire.connect((o) => { child.stdin?.write(`${JSON.stringify(o)}\n`) })
  child.stdin?.on('error', () => {})
  createInterface({ input: child.stdout! }).on('line', (raw) => { if (raw.startsWith('{')) try { wire.take(JSON.parse(raw)) } catch {} })
  let late: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      (async () => {
        await wire.ask('initialize', HELLO)
        return wire.ask('session/new', { cwd, mcpServers: [] })
      })(),
      new Promise<never>((_, no) => {
        late = setTimeout(() => no(new Error('It did not answer')), 30_000)
        child.on('error', no)
        child.on('close', () => no(new Error('It ended before it answered')))
      }),
    ])
  } finally {
    clearTimeout(late)
    child.stdin?.end()
    stop(child)
  }
}

// The protocol calls most failures an internal error and keeps the reason beside it.
function detailed(e: Error) {
  const d = e instanceof Refused ? e.data as any : undefined
  const more = typeof d === 'string' ? d : d?.details ?? d?.message ?? d?.error
  return typeof more === 'string' && more && !e.message.includes(more) ? (/^internal error$/i.test(e.message) ? more : `${e.message}: ${more}`) : e.message
}
