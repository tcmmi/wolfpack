import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cacheSaving, claudeCost, claudePrice, codexCost, codexPrice, readSaving } from '../../shared/prices'
import { oneLine, unwrap } from '../../shared/command'
import { spoken } from '../../shared/limits'
import { stepsOf } from '../../shared/plan'
import { isPc, pcDetail } from '../../shared/pc'
import { place, STOPPED } from '../../shared/steps'
import type { Act, Meter, PlanStep, PlanWindow, SubChat, Usage } from '../../shared/types'
import { subagents, type Sub } from './subs'

// Each CLI prints one JSON object per line. A parser folds those lines into a Turn and reports
// what changed so the room can show text and activity while the agent is still working.

export type Turn = {
  text: string
  final: string
  acts: Act[]
  usage: Usage
  // What the session has reported in total so far, when the CLI counts that way.
  meter?: Meter
  session?: string
  error?: string
  denied: string[]
  working?: string
  // The model that answered, as the CLI names it.
  model?: string
  // What the first and the last request of the turn read from cache and wrote to it. The first
  // says whether the session was still cached when the turn began; the last, how big it is now.
  first?: { read: number; written: number }
  last?: { read: number; written: number }
  // What this turn's five minute cache writes would have cost on top at the hour price.
  quick?: number
  // The session's running totals did not fit what was counted before, so usage is only part of
  // the turn, or nothing, and the CLI's own log has to say.
  unsure?: boolean
}

// agents carries subagents as they change; each replaces the one with the same id, and so do chats
// with what each was asked, said and did. working is the step in progress, '' once there is none;
// a step starting with ~ is a phrase rather than a tool.
// tokens counts what the agent has written so far this turn, thinking included, as it streams.
// plan carries what the tool says is used of the login's plan windows. steps is the plan for its
// work, whole, each time the agent changes it with a tool of its own.
export type Update = { delta?: string; acts?: Act[]; working?: string; agents?: Sub[]; chats?: SubChat[]; tokens?: number; plan?: PlanWindow[]; steps?: PlanStep[] }

// A step is placed by how much of the turn's text came before it was taken, not before it was done.
// from: when they began, where the agent said so, for how long they ran.
const placed = <A extends Act>(acts: A[], mark: number, from = 0): A[] => { for (const a of acts) { a.mark = mark; if (from) a.ms = Date.now() - from } return acts }

// What parts the words an agent writes after a step from those before it.
const parted = (text: string) => (!text.trim() || text.endsWith('\n\n') ? '' : '\n\n')

// Claude Code reports cache reads and writes per model, so the saving is priced per model at API
// rates. A subscription pays nothing per token; this is what the same work would have cost.
// A row is input, output, cache reads, cache writes, the hour long share of those writes, cost.
function claudeSaved(rows: Record<string, number[]>) {
  let net: number | undefined
  let gross: number | undefined
  let quick = 0
  for (const [m, [input, output, read, all, hour, cost]] of Object.entries(rows)) {
    // Claude Code reports writes by lifetime; an hour entry costs twice the input price, not 1.25.
    const u = { input, output, read, short: Math.max(0, all - hour), hour }
    // Haiku 5.5 charges more for a prompt past 100K tokens, and a turn's totals do not say how
    // long each prompt was. The long rate counts only when it explains the reported cost better.
    const long = cost > 0 && Math.abs(cost - (claudeCost(m, u, Infinity) ?? 0)) < Math.abs(cost - (claudeCost(m, u, 0) ?? 0))
    const prompt = long ? Infinity : 0
    const n = cacheSaving(m, read, u, prompt)
    const g = readSaving(m, read, prompt)
    if (n !== null) net = (net ?? 0) + n
    if (g !== null) gross = (gross ?? 0) + g
    // An hour entry costs twice the input price to write, a five minute one 1.25 times.
    const p = claudePrice(m, prompt)
    if (p) quick += (u.short * p.input * 0.75) / 1e6
  }
  return { saved: net, gross, quick }
}

const sum = (rows: Record<string, number[]>, k: number) => Object.values(rows).reduce((n, r) => n + (r[k] ?? 0), 0)

// A turn's usage from its rows. The cost is the one Claude Code reported, or else list price.
export function claudeUsage(rows: Record<string, number[]>, cost?: number): { usage: Usage; quick: number } {
  const { quick, ...saved } = claudeSaved(rows)
  const written = sum(rows, 3)
  const list = Object.entries(rows).reduce((n, [m, [input, output, read, all, hour = 0]]) => n + (claudeCost(m, { input, output, read, short: Math.max(0, all - hour), hour }, 0) ?? 0), 0)
  return { quick, usage: { input: sum(rows, 0) + written, output: sum(rows, 1), cached: sum(rows, 2), cost: cost ?? list, written, ...saved, v: 2 } }
}

// A Codex turn from its input (the cached part included), cached input and output.
export function codexUsage(model: string, [all, cached, output]: number[]): Usage {
  const input = Math.max(0, all - cached)
  const p = codexPrice(model)
  const saved = p ? { saved: (cached * (p.input - p.read)) / 1e6, gross: (cached * (p.input - p.read)) / 1e6 } : {}
  return { input, output, cached, cost: codexCost(model, { input, cached, output }) ?? 0, ...saved, v: 2 }
}

// Claude Code keeps `total_cost_usd` and `modelUsage` as running totals for a session, across
// resumes, while `usage` is the turn alone. A resumed turn's share is the total minus what the
// session had reported before. `own` is the turn's usage, which a true share can never be below.
// Totals that are the turn's own usage come from a CLI that counts per turn. Anything else cannot
// be told apart: a session that was cut off starts its totals somewhere else, and counting them
// whole once made a turn five times what it was.
function share(total: Meter, base: Meter | undefined, own: number[]): Meter | null {
  const alone = own.every((n, k) => n === sum(total.rows, k)) ? total : null
  if (!base) return alone
  const rows: Record<string, number[]> = {}
  for (const [m, r] of Object.entries(total.rows)) rows[m] = r.map((n, k) => n - (base.rows[m]?.[k] ?? 0))
  // Running totals keep every model the session has used, and never go down.
  const went = Object.keys(base.rows).every((m) => total.rows[m]) && Object.values(rows).every((r) => r.every((n) => n > -1e-9)) && own.every((n, k) => sum(rows, k) >= n)
  return went ? { cost: Math.max(0, total.cost - base.cost), rows } : alone
}

// A command-line agent with no structured output: everything it prints is the answer.
export function textOut() {
  const turn = newTurn()
  return {
    turn,
    line: () => null,
    raw: (s: string): Update => {
      const delta = (turn.text ? '\n' : '') + s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
      turn.text += delta
      return { delta }
    },
  }
}

// OpenCode's `run --format json`: an event for each step, text and tool call as it is finished.
// Its tools go by the names the room knows. A version that prints words instead is read as text.
const OPENCODE_TOOLS: Record<string, string> = { bash: 'Bash', read: 'Read', edit: 'Edit', write: 'Write', apply_patch: 'Edit', grep: 'Grep', glob: 'Glob', list: 'LS', webfetch: 'WebFetch', websearch: 'WebSearch', todowrite: 'TodoWrite', skill: 'Skill', task: 'Task' }
export function opencode() {
  const words = textOut()
  const { turn } = words
  const subs = subagents(turn.acts)
  let spoke = false

  function tool(part: any): Act[] {
    const s = part.state ?? {}
    const failed = s.status === 'error'
    const name = OPENCODE_TOOLS[part.tool] ?? String(part.tool ?? 'tool').replace(/^wolfpack_/, 'mcp__wolfpack__')
    const { filePath, ...input } = s.input ?? {}
    if (filePath) input.file_path = filePath
    const out = String((failed ? s.error : s.output) ?? '')
    // The exit code comes on its own; there is none when the command was cut off.
    if (name === 'Bash') return [{ t: 'cmd', command: String(input.command ?? ''), exit: failed ? 1 : typeof s.metadata?.exit === 'number' ? s.metadata.exit : null, out: clip(out, 1500) }]
    // An edit that failed changed nothing, so it is a step and not a changed file.
    if (failed) return [{ t: 'tool', name, detail: detail(input), ok: false }]
    if (part.tool === 'apply_patch') return (s.metadata?.files ?? []).map((f: any) => ({ t: 'edit', path: String(f.filePath ?? ''), change: String(f.type ?? 'edit') }))
    return [toAct(name, input, out, false)]
  }

  function line(o: any): Update | null {
    const part = o.part ?? {}
    switch (o.type) {
      case 'step_start':
        return { working: '~Thinking' }
      case 'text': {
        const text = String(part.text ?? '').trim()
        if (!text) return null
        const delta = (turn.text ? '\n\n' : '') + text
        turn.text += delta
        turn.final = text
        return { delta }
      }
      case 'tool_use': {
        if (part.tool === 'todowrite' && part.state?.status === 'completed' && Array.isArray(part.state.input?.todos)) return { steps: stepsOf(part.state.input.todos) }
        const { start, end } = part.state?.time ?? {}
        // A subagent is only told of when it is done, with its report and none of its steps.
        if (part.tool === 'task') {
          const { input = {}, output = '', error, status } = part.state ?? {}
          const ask = String(input.prompt ?? '')
          const id = String(part.callID ?? part.id ?? turn.acts.length)
          subs.start(id, { task: named(input), ask, kind: input.subagent_type || undefined, mark: turn.text.length, started: start })
          subs.end(id, { failed: status === 'error', note: error, report: output.match(/<task_result>([\s\S]*?)<\/task_result>/)?.[1] ?? output, ms: end >= start ? end - start : undefined })
          return subs.take()
        }
        const acts = placed(tool(part), turn.text.length)
        // It comes when the tool is done, and says itself how long that took.
        if (end >= start) for (const a of acts) a.ms = end - start
        turn.acts.push(...acts)
        return { acts }
      }
      case 'step_finish': {
        // Input leaves out what was read from cache or written to it; thinking is billed as output.
        const { input = 0, output = 0, reasoning = 0, cache = {} } = part.tokens ?? {}
        const u = turn.usage
        const written = (u.written ?? 0) + (cache.write ?? 0)
        turn.usage = { input: u.input + input + (cache.write ?? 0), output: u.output + output + reasoning, cached: u.cached + (cache.read ?? 0), cost: u.cost + (part.cost ?? 0), ...(written ? { written } : {}) }
        return null
      }
      case 'error':
        turn.error = String(o.error?.data?.message ?? o.error?.message ?? o.error?.name ?? 'OpenCode stopped')
        return null
    }
    return null
  }

  return {
    turn,
    line,
    raw: (s: string): Update | null => {
      let o: any
      if (s.startsWith('{')) try { o = JSON.parse(s) } catch {}
      if (o?.sessionID && typeof o.type === 'string') { spoke = true; return line(o) }
      return spoke ? null : words.raw(s)
    },
    // With --print-logs its errors come on stderr too. A used up plan is one it only logs: it puts
    // off its next try by hours and `run` prints nothing until then. The words of such a limit come
    // back, so the turn can end. The title's model has a line of its own, which ends nothing.
    logged: (s: string): { why: string; gaveUp: boolean } | null => {
      if (!/\blevel=ERROR\b/.test(s) || !s.includes('message="stream error"') || !/\bsmall=false\b/.test(s)) return null
      let why = ''
      try { why = String(JSON.parse(s.match(/\berror\.error=("(?:[^"\\]|\\.)*")/)?.[1] ?? '""')) } catch {}
      why = why.replace(/^AI_\w+Error:\s*/, '').replace(/(https?:\/\/[^\s?]+)\?\S*/g, '$1').trim()
      if (!why) return null
      const limit = limitOf(why)
      // A short wait it sits out by itself; only one of many minutes leaves the room standing.
      return { why, gaveUp: !!limit && limit.until - Date.now() > 5 * 60e3 }
    },
  }
}

export const newTurn = (): Turn => ({ text: '', final: '', acts: [], usage: { input: 0, output: 0, cached: 0, cost: 0 }, denied: [] })

const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'run_terminal_command', 'run_shell_command', 'run_command', 'shell', 'exec_command'])
// What a shell tool answers when it only started the command, or gave up waiting for it.
const LATER = /^Command (?:running in background|[^\n]{0,120}?\b(?:moved to the background|backgrounded))\b/i
const X_SEARCH = /^(x[ _-]?search:?|x_keyword_search|x_semantic_search|search_x)$/i
const WEB_SEARCH = /^(websearch|web_search|google_web_search|search_web)$/i
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'search_replace', 'write_file', 'replace', 'edit_file', 'create_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content', 'sed_file', 'notebook_edit'])

const clip = (s: string, n = 4000) => (s.length > n ? '…' + s.slice(-n) : s)

function detail(input: Record<string, unknown> = {}) {
  if (typeof input.command === 'string') return oneLine(input.command, 160)
  // What was looked for says more than the folder it was looked for in.
  const v = input.file_path ?? input.target_file ?? input.pattern ?? input.query ?? input.path ?? input.url ?? input.skill ?? input.prompt ?? input.description
  return typeof v === 'string' ? v.split('\n')[0].slice(0, 160) : ''
}

function toolText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (typeof c === 'string' ? c : c?.text ?? '')).join('\n')
  return ''
}

// Pictures a tool touched, so the room can show them the way the terminal does. Only the paths
// travel in the room log; the renderer asks for the bytes when it draws the preview.
const PICTURE = /\.(png|jpe?g|gif|webp)$/i
function picturePaths(name: string, input: Record<string, unknown> = {}, raw = '') {
  const found: string[] = []
  const add = (value: unknown) => {
    if (typeof value !== 'string') return
    let path = value.trim().replace(/^["'`]+|["'`]+$/g, '').replace(/[),.;:]+$/, '')
    if (path.startsWith('file://')) {
      try { path = decodeURIComponent(path.slice(7)) } catch { return }
    }
    if (!path || /^(?:[a-z]+:)?\/\//i.test(path) || path.startsWith('data:')) return
    if (!PICTURE.test(path.split(/[?#]/)[0])) return
    if (!found.includes(path)) found.push(path)
  }
  for (const key of ['file_path', 'path', 'target_file', 'file', 'target']) add(input[key])
  const text = String(raw ?? '')
  const scan = (line: string) => {
    for (const m of line.matchAll(/[A-Za-z]:[\\/][^\r\n"'`<>|]+?\.(?:png|jpe?g|gif|webp)/gi)) add(m[0])
    for (const m of line.matchAll(/(?:^|[\s("'`])((?:[\w.-]+[\\/])*[\w.-]+\.(?:png|jpe?g|gif|webp))/gi)) add(m[1])
  }
  if (/screenshot|look|states|view|image/i.test(name)) scan(text)
  for (const line of text.split(/\r?\n/)) if (/^\s*Saved\b/i.test(line)) scan(line)
  return found.slice(0, 12)
}

// An agent that does nothing but wait for the subagents it has out.
const waiting = (n: number) => (n ? `~Waiting for ${n > 1 ? `${n} subagents` : 'a subagent'}` : '~Thinking')

// What a script called is on the last line of its answer (electron/room/scripts.ts). The person
// sees it beside what the agent said the script does.
const SCRIPT = /(?:^|__|\.)run_script$/
const head = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
function scriptDetail(input: Record<string, unknown>, raw: string) {
  const calls = [...raw.matchAll(/\[\d+ calls?: ([\w ×,-]+)/g)].at(-1)?.[1]
  // What the agent said is cut short, so that the tools stay in sight on the line.
  return calls ? `${head(detail(input), 48)} (${head(calls.replace(/_/g, ' '), 160)})`.trimStart() : detail(input)
}

// The same, whatever the tool: work on the PC is told in words of its own, from what was asked for
// or, once it is done, from what came of it.
const worded = (name: string, input: Record<string, unknown> = {}, raw = '') => (isPc(name) ? pcDetail(name.replace(/^.*(?:__|\.)/, ''), input, raw) : SCRIPT.test(name) ? scriptDetail(input, raw) : detail(input))
export function toAct(name: string, input: Record<string, unknown>, raw: string, failed: boolean): Act {
  let output = raw
  let exit: number | undefined
  if (raw.startsWith('{')) {
    try {
      const j = JSON.parse(raw)
      if (typeof j.exit_code === 'number') exit = j.exit_code
      if (typeof j.output_for_prompt === 'string') output = j.output_for_prompt.replace(/^exit: -?\d+\n/, '')
    } catch {}
  }
  if (SHELL_TOOLS.has(name)) {
    const code = output.match(/exit(?:ed with)? code:?\s*(-?\d+)/i)
    // Left running in the background it has not passed: the call only says it was started.
    const later = !failed && ([input.run_in_background, input.is_background, input.background].includes(true) || LATER.test(output))
    return { t: 'cmd', command: String(input.command ?? ''), exit: later ? null : exit ?? (code ? Number(code[1]) : failed ? 1 : 0), out: clip(output, 1500), ...(later ? { background: true } : {}) }
  }
  // Every CLI names its search differently. Grok only says "X search:" when it starts and puts the
  // query in the result, so the act carries the query from wherever it is.
  if (X_SEARCH.test(name) || WEB_SEARCH.test(name)) {
    let query = detail(input)
    let mode = ''
    try {
      const j = JSON.parse(raw)
      const inner = typeof j.input === 'string' ? JSON.parse(j.input) : j.input ?? {}
      query = inner.query ?? query
      mode = inner.mode ? ` --${String(inner.mode).toLowerCase()}` : ''
    } catch {}
    return { t: 'tool', name: X_SEARCH.test(name) ? 'x_search' : 'web_search', detail: `${query}${mode}`.trim(), ok: !failed }
  }
  // A change that failed or was refused changed nothing, so it is no edit.
  if (EDIT_TOOLS.has(name) && !failed) return { t: 'edit', path: String(input.file_path ?? input.path ?? input.target_file ?? ''), change: name === 'Write' || name === 'write_file' || name === 'create_file' || name === 'write_to_file' ? 'write' : 'edit' }
  // A window's text can name pictures that are only listed there.
  const pictures = failed ? [] : picturePaths(isPc(name) ? 'pc' : name, isPc(name) ? {} : input, raw)
  return { t: 'tool', name, detail: worded(name, input, raw), ok: !failed, ...(pictures.length ? { image: pictures[0], images: pictures } : {}) }
}

// Claude Code and Grok Build share this shape: system/init, stream_event deltas, assistant and
// user messages carrying tool_use and tool_result, then a result line with usage.
const SUBAGENT = /^(Task|Agent)$/
// What a subagent was sent to do, in a line.
const named = (i: Record<string, any>) => String(i.description || String(i.prompt ?? '').split('\n')[0] || 'Subagent').slice(0, 140)
// The answer to a call that only sent one off, and what is meant for the agent alone at the end of
// a report: how to write to it again and what it used.
const SENT_OFF = /^Async agent launched/
const TRAILER = /\n*agentId: \S+ \([\s\S]*$|\n*<usage>[\s\S]*?<\/usage>\s*$/
// How a message reaches a subagent that is at work.
const TOLD = /^The coordinator sent a message while you were working:\n([\s\S]*?)(?:\n\nAddress this before completing your current task\.)?$/
const field = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim()

// A tool call streams its input before it runs, and writing a long file can take minutes. The
// field that names what it works on is read out of the JSON as soon as it is complete.
const FIELD = /"(?:file_path|path|target_file|notebook_path|command|pattern|query|url|description|skill)"\s*:\s*"((?:[^"\\]|\\.)*)"/
function early(json: string) {
  const m = json.match(FIELD)
  if (!m) return ''
  try { return (JSON.parse(`"${m[1]}"`) as string).split('\n')[0].slice(0, 160) } catch { return '' }
}

// base is what the resumed session had reported before this turn; resumed without one means the
// session is older than the count, and only the turn's own usage can be trusted.
export function claudeLike(base?: Meter, resumed = false) {
  const turn = newTurn()
  type Call = { name: string; input: Record<string, unknown>; mark: number; at: number }
  const pending = new Map<string, Call>()
  const subs = subagents(turn.acts)
  // The subagents' own calls, and which of them had words come piece by piece: true while they do.
  const theirs = new Map<string, Call>()
  const streaming = new Map<string, boolean>()
  // Commands left running in the background, by the call that started them.
  const behind = new Map<string, Extract<Act, { t: 'cmd' }>>()
  // Whether the agent has said its last for now.
  let over = false
  // When it began to write each call. Changing a file is mostly writing it, so that counts as part
  // of the change; a command only takes as long as it runs.
  const writes = new Map<string, number>()
  let streamed = false
  // Whether a tool was used since the last words.
  let used = false
  let model: string | undefined
  // Written tokens, estimated: Claude Code counts thinking for us; text and tool input are about
  // four characters a token.
  let tokens = 0
  let chars = 0
  let call: { name: string; json: string; shown: string } | null = null
  const count = () => tokens + Math.round(chars / 4)
  // What each request used, by model. The last line of the output says it for the whole turn, and
  // one that is cut off before that line has only this, which leaves its subagents out.
  const rows: Record<string, number[]> = {}
  let row: number[] = []
  let wrote = 0
  function spent(e: any) {
    const u = e.message?.usage ?? e.usage
    if (!u || turn.meter) return
    if (e.type === 'message_start') {
      row = rows[e.message?.model ?? model ?? ''] ??= [0, 0, 0, 0, 0]
      wrote = 0
      row[0] += u.input_tokens ?? 0
      row[2] += u.cache_read_input_tokens ?? 0
      row[3] += u.cache_creation_input_tokens ?? 0
      row[4] += u.cache_creation?.ephemeral_1h_input_tokens ?? 0
    }
    // What it wrote is counted up as it goes, so only what is new since the last count is added.
    const out = Math.max(wrote, u.output_tokens ?? 0)
    if (row.length) row[1] += out - wrote
    wrote = out
    turn.usage = claudeUsage(rows).usage
    turn.unsure = true
  }

  // While the agent does nothing but wait for subagents, the room says so.
  function waits(): string | undefined {
    const calls = [...pending.values()]
    if (calls.some((c) => !SUBAGENT.test(c.name)) || !(over || calls.length)) return
    return waiting(subs.running())
  }

  const start = (c: any, mark: number, up?: string) => subs.start(c.id, { task: named(c.input ?? {}), ask: String(c.input?.prompt ?? ''), kind: c.input?.subagent_type || undefined, model: c.input?.model || undefined, mark, up })

  // What came back for the call that started a subagent: that it is off, or its report.
  function returned(c: any, o: any) {
    const { id } = subs.of(c.tool_use_id)!.row
    const r = o.tool_use_result ?? {}
    const text = toolText(c.content)
    subs.call(id, r.agentId ?? text.match(/^agentId: (\S+)/m)?.[1])
    if (!c.is_error && (r.isAsync || /_launched$/.test(r.status ?? '') || SENT_OFF.test(text))) {
      subs.set(id, { back: true, ...(r.resolvedModel ? { model: r.resolvedModel } : {}) })
      return
    }
    subs.end(id, { failed: !!c.is_error, report: toolText(r.content) || text.replace(TRAILER, ''), ms: r.totalDurationMs, tools: r.totalToolUseCount, tokens: r.totalTokens })
  }

  // How a command left in the background ended, once it says so.
  function ended(id: string | undefined, status: string | undefined, summary = '') {
    const act = behind.get(id ?? '')
    if (!act) return
    const code = summary.match(/exit code:?\s*(-?\d+)/i)
    act.exit = code ? Number(code[1]) : status === 'failed' ? 1 : null
    behind.delete(id!)
  }

  // Claude Code follows its subagents as tasks: when a run begins, how it comes along, how it
  // ends. A command in the background is a task as well, and none of theirs.
  function task(o: any): Update | null {
    if (o.subtype === 'task_notification') ended(o.tool_use_id, o.status, o.summary)
    let s = subs.of(o.task_id) ?? subs.of(o.tool_use_id)
    if (o.subtype === 'task_started') {
      // One the agent did not start through a call of its own, or was started by one that is not heard.
      if (!s && o.subagent_type && !o.ambient && !o.skip_transcript) s = start({ id: o.tool_use_id ?? o.task_id, input: { ...o } }, subs.of(o.parent_task_id)?.row.mark ?? turn.text.length, subs.of(o.parent_task_id)?.row.id)
      if (!s) return null
      const { id } = s.row
      subs.call(id, o.task_id)
      subs.call(id, o.tool_use_id)
      if (o.is_backgrounded) subs.set(id, { back: true })
      subs.again(id)
      subs.ask(id, o.prompt ?? '')
    }
    if (!s) return null
    const { id } = s.row
    const u = o.usage ?? {}
    if (o.subtype === 'task_progress') subs.used(id, u.tool_uses, u.total_tokens)
    // Stopped or killed is the run around it ending, a new message to the agent say, and no failure
    // of its own: the row says it stopped. Its summary is only its task again, so it is no reason.
    const cut = o.status === 'stopped' || o.status === 'killed'
    if (o.subtype === 'task_notification') subs.end(id, { failed: o.status !== 'completed', note: cut ? STOPPED : o.error ?? (o.status === 'completed' ? undefined : o.summary), ms: u.duration_ms, tools: u.tool_uses, tokens: u.total_tokens })
    if (o.subtype === 'task_updated') {
      const { status, error, is_backgrounded } = o.patch ?? {}
      if (is_backgrounded) subs.set(id, { back: true })
      if (status === 'completed') subs.end(id, {})
      if (status === 'failed' || status === 'killed') subs.end(id, { failed: true, note: status === 'killed' ? STOPPED : error })
    }
    return { ...subs.take(), working: s.row.state === 'running' ? undefined : waits() }
  }

  // The same in words, for the agent to read: how a version that sends no tasks tells of the end.
  function noticed(text: string) {
    for (const [, xml] of text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
      ended(field(xml, 'tool-use-id'), field(xml, 'status'), field(xml, 'summary'))
      const s = subs.of(field(xml, 'task-id')) ?? subs.of(field(xml, 'tool-use-id'))
      const failed = field(xml, 'status') !== 'completed'
      if (s) subs.end(s.row.id, { failed, report: field(xml, 'result'), note: failed ? field(xml, 'summary') : undefined })
    }
  }

  // A subagent's own messages carry the id of the call that started it. They never reach the
  // answer; they are its chat.
  function inside(o: any): Update | null {
    const s = subs.of(o.parent_tool_use_id) ?? subs.of(o.agent_id)
    if (!s) return null
    const { id } = s.row
    const content = o.message?.content
    const blocks: any[] = typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? []
    if (o.type === 'stream_event') {
      const { type, content_block: block, delta: d } = o.event ?? {}
      if (type === 'content_block_start' && block?.type === 'thinking') subs.busy(id, '~Thinking')
      if (type === 'content_block_delta' && d?.type === 'text_delta' && d.text) { subs.say(id, d.text, !!streaming.get(id)); streaming.set(id, true) }
      if (type === 'content_block_stop' && streaming.has(id)) streaming.set(id, false)
    }
    if (o.type === 'assistant') {
      if (o.message?.model && !/^</.test(o.message.model)) subs.set(id, { model: o.message.model })
      for (const c of blocks) {
        if (/thinking$/.test(c.type)) subs.busy(id, '~Thinking')
        // Words that came piece by piece come once more as a whole.
        if (c.type === 'text' && c.text && !streaming.delete(id)) subs.say(id, c.text)
        if (c.type !== 'tool_use') continue
        subs.uses(id)
        if (SUBAGENT.test(c.name)) { start(c, s.row.mark ?? 0, id); continue }
        const input = c.input ?? {}
        theirs.set(c.id, { name: c.name, input, mark: subs.at(id), at: Date.now() })
        subs.busy(id, `${c.name} ${worded(c.name, input)}`.trim())
      }
    }
    if (o.type === 'user') {
      for (const c of blocks) {
        if (c.type === 'text' && c.text) {
          noticed(c.text)
          const text = c.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
          const told = text.match(TOLD)?.[1]
          if (told || !s.chat.asks.length) subs.ask(id, told ?? text)
        }
        if (c.type !== 'tool_result') continue
        if (subs.of(c.tool_use_id)) { returned(c, o); continue }
        const call = theirs.get(c.tool_use_id)
        if (!call) continue
        theirs.delete(c.tool_use_id)
        subs.did(id, placed([toAct(call.name, call.input, toolText(c.content) || toolText(o.tool_use_result?.stdout), !!c.is_error)], call.mark, call.at), call.mark)
      }
    }
    return subs.take()
  }

  function line(o: any): Update | null {
    if (o.parent_tool_use_id) return inside(o)
    switch (o.type) {
      case 'system':
        if (/^task_/.test(o.subtype)) return task(o)
        if (o.subtype === 'init' && o.session_id) turn.session = o.session_id
        if (o.subtype === 'init' && typeof o.model === 'string') turn.model = model = o.model
        if (o.subtype === 'thinking_tokens' && typeof o.estimated_tokens_delta === 'number') {
          tokens += o.estimated_tokens_delta
          return { working: '~Thinking', tokens: count() }
        }
        if (o.subtype === 'status' && o.status === 'requesting') { over = false; return { working: '~Thinking' } }
        if (o.subtype === 'status' && o.status === 'compacting') return { working: '~Compacting the conversation to make room' }
        // The API was busy or dropped the request; Claude Code waits and sends it again.
        if (o.subtype === 'api_retry') return { working: `~Reconnecting${o.max_retries ? `, try ${o.attempt + 1} of ${o.max_retries + 1}` : ''}` }
        return null
      case 'stream_event': {
        const e = o.event ?? {}
        const d = e.delta
        const block = e.content_block
        if (e.type === 'message_start' || e.type === 'message_delta') spent(e)
        if (e.type === 'message_start') over = false
        // It has said its last, and those it sent off to the background are still at work.
        if (e.type === 'message_delta' && d?.stop_reason === 'end_turn') {
          over = true
          return subs.running() ? { working: waits() } : null
        }
        if (e.type === 'content_block_start' && block?.type === 'thinking') return { working: '~Thinking' }
        if (e.type === 'content_block_start' && block?.type === 'tool_use') {
          if (block.id && EDIT_TOOLS.has(block.name)) writes.set(block.id, Date.now())
          call = SUBAGENT.test(block.name) ? null : { name: block.name, json: '', shown: '' }
          return call ? { working: block.name } : null
        }
        if (e.type === 'content_block_delta' && d?.type === 'input_json_delta' && d.partial_json) {
          chars += d.partial_json.length
          if (!call) return { tokens: count() }
          call.json += d.partial_json
          if (!call.shown) call.shown = early(call.json)
          return { working: `${call.name} ${call.shown}`.trim(), tokens: count() }
        }
        if (e.type === 'content_block_stop') call = null
        // A turn that writes, uses a tool, then writes again: keep the parts as paragraphs.
        if (e.type === 'content_block_start' && block?.type === 'text') {
          used = false
          const gap = parted(turn.text)
          turn.text += gap
          return gap ? { delta: gap, working: '' } : { working: '' }
        }
        if (e.type === 'content_block_delta' && d?.type === 'text_delta' && d.text) {
          streamed = true
          chars += d.text.length
          turn.text += d.text
          return { delta: d.text, tokens: count() }
        }
        return null
      }
      case 'assistant': {
        const count = o.message?.usage
        if (count && typeof count.cache_read_input_tokens === 'number') {
          turn.last = { read: count.cache_read_input_tokens, written: count.cache_creation_input_tokens ?? 0 }
          turn.first ??= turn.last
        }
        let delta = ''
        for (const c of o.message?.content ?? []) {
          if (c.type === 'text' && !streamed && c.text) {
            delta += (used ? parted(turn.text + delta) : '') + c.text
            used = false
          }
          if (c.type !== 'tool_use') continue
          used = true
          const mark = turn.text.length + delta.length
          const input = { ...c.input }
          if (SUBAGENT.test(c.name)) start(c, mark)
          // One it writes to is named by what it was sent to do, and hears one more thing.
          else if (c.name === 'SendMessage') {
            const s = subs.of(input.to)
            input.description = s?.row.task ?? input.to
            if (s) subs.ask(s.row.id, String(input.message ?? ''))
          }
          pending.set(c.id, { name: c.name, input, mark, at: writes.get(c.id) ?? Date.now() })
        }
        streamed = false
        const tool = [...pending.values()].filter((t) => !SUBAGENT.test(t.name)).pop()
        const working = tool ? `${tool.name} ${worded(tool.name, tool.input)}`.trim() : pending.size ? waits() : undefined
        if (delta) turn.text += delta
        const more = subs.take()
        return delta || working || more.agents || more.chats ? { delta: delta || undefined, working, ...more } : null
      }
      case 'user': {
        const acts: Act[] = []
        const content = o.message?.content
        for (const c of typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? []) {
          if (c.type === 'text' && c.text) noticed(c.text)
          if (c.type !== 'tool_result') continue
          const call = pending.get(c.tool_use_id)
          if (!call) continue
          pending.delete(c.tool_use_id)
          if (SUBAGENT.test(call.name)) { returned(c, o); continue }
          const act = toAct(call.name, call.input, toolText(c.content) || toolText(o.tool_use_result?.stdout), !!c.is_error)
          if (act.t === 'cmd' && o.tool_use_result?.backgroundTaskId) Object.assign(act, { exit: null, background: true })
          if (act.t === 'cmd' && act.background) behind.set(c.tool_use_id, act)
          acts.push(...placed([act], call.mark, call.at))
        }
        turn.acts.push(...acts)
        const more = subs.take()
        return acts.length || more.agents ? { ...(acts.length ? { acts } : {}), ...more, ...(more.agents ? { working: waits() } : {}) } : null
      }
      case 'rate_limit_event': {
        const plan = spoken(o.rate_limit_info)
        return plan.length ? { plan } : null
      }
      case 'result': {
        const u = o.usage ?? {}
        const own = [u.input_tokens ?? 0, u.output_tokens ?? 0, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0, u.cache_creation?.ephemeral_1h_input_tokens ?? 0]
        const models: [string, any][] = Object.entries(o.modelUsage ?? {})
        const total: Meter = {
          cost: o.total_cost_usd ?? models.reduce((n, [, m]) => n + (m.costUSD ?? 0), 0),
          rows: Object.fromEntries(models.map(([m, r]) => [m, [r.inputTokens ?? 0, r.outputTokens ?? 0, r.cacheReadInputTokens ?? 0, r.cacheCreationInputTokens ?? 0, r.cacheCreationEphemeral1hInputTokens ?? 0, r.costUSD ?? 0]])),
        }
        if (models.length) turn.meter = total
        const counted = !models.length ? null : !resumed ? total : share(total, base, own)
        // Without per model rows, or on a session resumed without a count, the turn's own usage
        // is priced at the model the session started with.
        const mine = counted ?? {
          cost: !resumed && o.total_cost_usd !== undefined ? total.cost : claudeCost(model ?? '', { input: own[0], output: own[1], read: own[2], short: own[3] - own[4], hour: own[4] }) ?? 0,
          rows: { [model ?? '']: own },
        }
        turn.unsure = (models.length > 0 && !counted) || undefined
        const { usage, quick } = claudeUsage(mine.rows, mine.cost)
        turn.quick = quick
        turn.usage = usage
        // Claude Code says how long it asked for what it cached this turn to be kept.
        if (own[3] > 0 && u.cache_creation) turn.usage.ttl = own[3] > own[4] ? 300 : 3600
        if (typeof o.result === 'string') turn.final = o.result
        if (o.session_id) turn.session = o.session_id
        if (o.is_error) turn.error = typeof o.result === 'string' && o.result ? o.result : o.subtype || 'The agent stopped with an error'
        for (const d of o.permission_denials ?? []) turn.denied.push(d.tool_name + (d.tool_input?.command ? `(${String(d.tool_input.command).split(' ').slice(0, 2).join(' ')}:*)` : ''))
        return null
      }
    }
    return null
  }
  return { turn, line }
}

// Codex prints thread and item lifecycle events. Warnings arrive as items of type "error", which
// do not end the turn; only turn.failed and top level errors do.
// Codex counts a thread's tokens as running totals, across resumes; base and resumed as above.
// Its output count has the thinking in it, which it also lists on its own.
export function codex(model = '', base?: Meter, resumed = false) {
  const turn = newTurn()
  // How much was written when each item started, and when; it may go on while Codex writes.
  const marks = new Map<string, { mark: number; at: number }>()
  const subs = subagents(turn.acts)
  // Codex runs its subagents beside itself and hears of them when it waits for one: what each was
  // told and what it reports. Their steps stay with them.
  function collab(it: any, done: boolean): Update | null {
    const ids: string[] = it.receiver_thread_ids ?? []
    if (done && it.status !== 'failed') for (const id of ids) {
      if (it.prompt && !subs.of(id)) subs.start(id, { task: named({ prompt: it.prompt }), ask: it.prompt, back: true, mark: marks.get(it.id)?.mark ?? turn.text.length })
      else if (it.prompt) { subs.again(id); subs.ask(id, it.prompt) }
    }
    for (const [id, s] of Object.entries<any>(it.agents_states ?? {})) {
      if (subs.of(id)?.row.state !== 'running') continue
      if (s.status === 'completed') subs.end(id, { report: s.message ?? undefined })
      if (/^(errored|interrupted|shutdown|not_found)$/.test(s.status)) subs.end(id, { failed: true, note: s.message ?? (s.status === 'errored' ? undefined : STOPPED) })
    }
    const n = subs.running()
    return { ...subs.take(), ...(it.tool === 'wait' && n ? { working: waiting(n) } : {}) }
  }
  function line(o: any): Update | null {
    // The plan it keeps for its work: started once, then updated with every step it closes.
    if (o.item?.type === 'todo_list') return { steps: stepsOf(o.item.items) }
    switch (o.type) {
      case 'thread.started':
        turn.session = o.thread_id
        return null
      case 'item.started':
        if (o.item?.id) marks.set(o.item.id, { mark: turn.text.length, at: Date.now() })
        if (o.item?.type === 'collab_tool_call') return collab(o.item, false)
        if (o.item?.type === 'command_execution') return { working: `$ ${oneLine(o.item.command ?? '', 160)}` }
        if (o.item?.type === 'mcp_tool_call' && o.item.server === 'wolfpack') return { working: `${o.item.tool} ${worded(String(o.item.tool), o.item.arguments ?? {})}`.trim() }
        return null
      case 'item.completed': {
        const it = o.item ?? {}
        if (it.type === 'collab_tool_call') return collab(it, true)
        if (it.type === 'agent_message' && it.text) {
          const delta = (turn.text ? '\n\n' : '') + it.text
          turn.text += delta
          turn.final = it.text
          return { delta }
        }
        // Codex sums up its reasoning as it goes, headed with a short bold title.
        if (it.type === 'reasoning' && it.text) {
          const head = (String(it.text).match(/\*\*(.+?)\*\*/)?.[1] ?? String(it.text).split('\n')[0]).replace(/[*_`]/g, '').trim().slice(0, 90)
          return head ? { working: `~${head}` } : null
        }
        const acts: Act[] = []
        if (it.type === 'command_execution') acts.push({ t: 'cmd', command: unwrap(it.command ?? ''), exit: it.exit_code ?? null, out: clip(it.aggregated_output ?? '', 1500) })
        if (it.type === 'file_change') for (const c of it.changes ?? []) acts.push({ t: 'edit', path: c.path, change: c.kind ?? 'edit' })
        if (it.type === 'web_search' || it.type === 'mcp_tool_call') acts.push({ t: 'tool', name: it.type === 'web_search' ? 'web_search' : `${it.server}.${it.tool}`, detail: it.query ?? (it.server === 'wolfpack' ? worded(String(it.tool), it.arguments ?? {}, toolText(it.result?.content ?? (it.tool === 'run_script' ? it.error?.message : ''))) : ''), ok: it.status !== 'failed' })
        if (acts.length) {
          const start = marks.get(it.id)
          turn.acts.push(...placed(acts, start?.mark ?? turn.text.length, start?.at))
          return { acts }
        }
        return null
      }
      case 'turn.completed': {
        const u = o.usage ?? {}
        const total = [u.input_tokens ?? 0, u.cached_input_tokens ?? 0, u.output_tokens ?? 0]
        turn.meter = { cost: 0, rows: { [model]: total } }
        const before = base && Object.values(base.rows)[0]
        const since = before && total.map((n, k) => n - (before[k] ?? 0))
        // A resumed thread with no count that fits is never counted whole; its log says instead.
        turn.unsure = (resumed && !since?.every((n) => n >= 0)) || undefined
        turn.usage = codexUsage(model, !resumed ? total : turn.unsure ? [0, 0, 0] : since!)
        return null
      }
      case 'turn.failed':
        turn.error = o.error?.message ?? 'Codex stopped'
        return null
      case 'error':
        turn.error = o.message ?? 'Codex stopped'
        return null
    }
    return null
  }
  return { turn, line }
}

// Gemini CLI headless stream-json: init, message deltas, tool_use / tool_result pairs, result.
export function gemini() {
  const turn = newTurn()
  const pending = new Map<string, { name: string; input: Record<string, unknown>; mark: number; at: number }>()
  let used = false
  function line(o: any): Update | null {
    switch (o.type) {
      case 'init':
        return null
      case 'message':
        if (o.role === 'assistant' && o.content) {
          const delta = (used ? parted(turn.text) : '') + o.content
          used = false
          turn.text += delta
          return { delta }
        }
        return null
      case 'tool_use': {
        used = true
        // A tool of a server goes by the server's name too: mcp_wolfpack_remember.
        const name = String(o.tool_name).replace(/^mcp_([^_]+)_(?=.)/, 'mcp__$1__')
        pending.set(o.tool_id, { name, input: o.parameters ?? {}, mark: turn.text.length, at: Date.now() })
        return { working: `${name} ${worded(name, o.parameters)}`.trim() }
      }
      case 'tool_result': {
        const call = pending.get(o.tool_id)
        if (!call) return null
        pending.delete(o.tool_id)
        const acts = placed([toAct(call.name, call.input, toolText(o.output ?? o.error?.message ?? ''), o.status !== 'success')], call.mark, call.at)
        turn.acts.push(...acts)
        return { acts }
      }
      case 'error':
        if (o.severity !== 'warning') turn.error = o.message
        return null
      case 'result': {
        const s = o.stats ?? {}
        // input_tokens counts the cached part too; `input` is what was billed in full.
        const cached = s.cached ?? s.cached_tokens ?? 0
        turn.usage = { input: s.input ?? Math.max(0, (s.input_tokens ?? 0) - cached), output: s.output_tokens ?? 0, cached, cost: 0 }
        if (o.status && o.status !== 'success') turn.error ??= o.error?.message ?? 'Gemini stopped'
        return null
      }
    }
    return null
  }
  return { turn, line }
}

// Antigravity names its tool inputs in Pascal case; these are the ones the room shows.
const AGY_FIELDS: Record<string, string> = { CommandLine: 'command', AbsolutePath: 'file_path', TargetFile: 'file_path', Path: 'path', SearchPath: 'path', DirectoryPath: 'path', Query: 'query', Url: 'url', Pattern: 'pattern' }
type Call = { name: string; input: Record<string, unknown>; mark: number; at?: number }
// A tool of a server goes by the server's name too, or is called through one tool for them all.
function agyCall(tool: string, p: Record<string, any> = {}): Pick<Call, 'name' | 'input'> {
  if (tool === 'call_mcp_tool') return { name: `mcp__${p.ServerName}__${p.ToolName}`, input: p.Arguments && typeof p.Arguments === 'object' ? p.Arguments : {} }
  return { name: tool.replace(/^mcp_([^_]+)_(?=.)/, 'mcp__$1__'), input: Object.fromEntries(Object.entries(p).map(([k, v]) => [AGY_FIELDS[k] ?? k, v])) }
}
// What it puts in front of a result: when the step ran, for how long and how a command ended. Behind
// one with a picture it says where it put a copy.
const AGY_COPY = /\n?\[Resource offloaded to file:\/\/[^\]\n]+\]/g
const AGY_HEAD = /^(?:Created At:.*\n)?(?:Completed At:.*\n)?(?:Duration:.*\n)?(?:Command exited with code (-?\d+)\.\s*)?(?:Command output:\n)?/
function agyAct({ name, input }: Pick<Call, 'name' | 'input'>, raw: string, failed: boolean): Act {
  const [head, exit] = raw.match(AGY_HEAD)!
  const out = raw.slice(head.length).replace(/^tool call denied by pre-tool hook: |^No output from the command\.$/, '').replace(AGY_COPY, '')
  if (name === 'run_command') return { t: 'cmd', command: String(input.command ?? ''), exit: exit ? Number(exit) : failed ? 1 : 0, out: clip(out, 1500) }
  // An edit that failed changed nothing, so it is a step and not a changed file.
  if (failed && EDIT_TOOLS.has(name)) return { t: 'tool', name, detail: detail(input), ok: false }
  return toAct(name, input, out, failed)
}

// Antigravity keeps a log of every subagent, which is where the room learns what they do: their
// words, each call they make, and a line for what came back of it.
type Log = { path: string; from: number; calls: Call[]; tasks: Map<string, Call>; tokens: number }
const AGY_LOG = /[\\/]\.system_generated[\\/]logs[\\/]transcript\.jsonl$/
const AGY_MESSAGE = /\[Message\] timestamp=\S+ sender=(\S+) .*?content=([\s\S]*?)\n?<\/SYSTEM_MESSAGE>/
// The whole lines a log has grown by.
function grown(l: Log): string[] {
  let fd: number | undefined
  try {
    fd = openSync(l.path, 'r')
    const more = Buffer.alloc(Math.max(0, fstatSync(fd).size - l.from))
    const end = more.lastIndexOf(10, readSync(fd, more, 0, more.length, l.from) - 1) + 1
    l.from += end
    return more.toString('utf8', 0, end).split('\n').filter(Boolean)
  } catch { return [] } finally { if (fd !== undefined) closeSync(fd) }
}

// Antigravity CLI stream-json: init, then a step_update for each step as it starts and ends (text
// arrives as deltas on agent_response steps), then result. Each answer of the model says what it
// used. The count in result is that of the whole conversation, so it can only stand in for them in
// a new one.
export function antigravity(resumed = false) {
  const turn = newTurn()
  const subs = subagents(turn.acts)
  const open = new Map<number, Call>()
  const logs = new Map<string, Log>()
  // The step its last words came in.
  let said: number | undefined
  // What it has written itself, and whether it says so.
  let wrote: number | undefined
  // It has nothing to do until a subagent is done.
  let rests = false
  // What its own rules last kept it from.
  let refused = ''

  const count = (u: any) => { turn.usage = { input: turn.usage.input + (u.input_tokens ?? 0), output: turn.usage.output + (u.output_tokens ?? 0), cached: turn.usage.cached + (u.cache_read_tokens ?? 0), cost: 0 } }
  const shown = (c: Call) => `${c.name} ${worded(c.name, c.input)}`.trim()
  // One that writes to a subagent names it by what that one was sent to do.
  const called = (tool: string, p: Record<string, any> | undefined, mark: number): Call => tool === 'send_message'
    ? { name: 'SendMessage', input: { description: subs.of(p?.Recipient)?.row.task ?? 'the agent that sent it' }, mark, at: Date.now() }
    : { ...agyCall(tool, p), mark, at: Date.now() }

  function sent(a: any, mark: number, up?: string) {
    const id = a.conversation_id
    if (typeof id !== 'string' || subs.of(id)) return
    subs.start(id, { task: a.role || named({ prompt: a.initial_prompt }), ask: String(a.initial_prompt ?? ''), kind: a.type_name === 'self' ? undefined : a.type_name, back: true, mark, up })
    let path = ''
    try { path = fileURLToPath(a.log_uri) } catch {}
    if (AGY_LOG.test(path)) logs.set(id, { path, from: 0, calls: [], tasks: new Map(), tokens: 0 })
  }

  // One that has answered is done once nothing it started is still going.
  const waits = (id: string) => !!logs.get(id)?.tasks.size || [...logs.keys()].some((x) => subs.of(x)?.row.up === id && subs.of(x)?.row.state === 'running')
  const read = (id: string) => { const l = logs.get(id); if (l) for (const row of grown(l)) try { logged(id, l, JSON.parse(row)) } catch {} }

  function logged(id: string, l: Log, o: any) {
    const content = String(o.content ?? '')
    const did = (c: Call, out: string, failed: boolean) => subs.did(id, placed([agyAct(c, out, failed)], c.mark, c.at), c.mark)
    if (o.type === 'SYSTEM_MESSAGE') {
      const [, from = 'system', words = ''] = content.match(AGY_MESSAGE) ?? []
      const task = l.tasks.get(from)
      if (task && /^Task id \S+ finished/.test(words)) { l.tasks.delete(from); did(task, words.replace(/^.*\n/, '').replace(/\n+Log: \S+\s*$/, ''), false) }
      // One it sent off came to rest, which its own log may not say.
      const [, idle, report] = (from === 'system' && words.match(/^Subagent (\S+) has gone idle\b(?:[\s\S]*?most recent response: ([\s\S]*))?/)) || []
      if (idle && subs.of(idle)?.row.up === id) { read(idle); if (subs.of(idle)!.row.state === 'running' && !waits(idle)) subs.end(idle, { report }) }
      // Word from whoever sent it off, and not from Antigravity itself or one it sent off.
      if (!task && from !== 'system' && subs.of(from)?.row.up !== id) { subs.again(id); subs.ask(id, words) }
      return
    }
    if (o.type === 'PLANNER_RESPONSE') {
      subs.again(id)
      if (o.model) subs.set(id, { model: o.model })
      count(o)
      subs.used(id, 0, l.tokens += (o.input_tokens ?? 0) + (o.output_tokens ?? 0))
      if (content) subs.say(id, content)
      for (const c of o.tool_calls ?? []) {
        const args = Object.fromEntries(Object.entries<any>(c.args ?? {}).map(([k, v]) => { try { return [k, JSON.parse(v)] } catch { return [k, v] } }))
        const call = called(String(c.name), args, subs.at(id))
        l.calls.push(call)
        subs.uses(id)
        subs.busy(id, shown(call))
      }
      if (content && !l.calls.length && !waits(id)) subs.end(id, {})
      return
    }
    const call = o.source === 'MODEL' ? l.calls.shift() : undefined
    if (!call) return
    const task = o.status === 'RUNNING' && content.match(/task id: (\S+)/)?.[1]
    if (task) { l.tasks.set(task, call); return }
    const [, child] = content.match(/"conversationId": "([^"]+)"/) ?? []
    if (call.name === 'invoke_subagent' && child) sent({ conversation_id: child, log_uri: content.match(/"logAbsoluteUri": "([^"]+)"/)?.[1], role: call.input.Role, type_name: call.input.TypeName, initial_prompt: call.input.Prompt }, subs.of(id)?.row.mark ?? 0, id)
    else did(call, o.error ?? content, o.status !== 'DONE')
  }

  function follow(): Update | null {
    for (const id of logs.keys()) read(id)
    const more = subs.take()
    return more.agents || more.chats ? { ...more, ...(rests ? { working: waiting(subs.running()) } : {}) } : null
  }

  function line(o: any): Update | null {
    switch (o.event) {
      case 'init':
        turn.session = o.conversation_id
        turn.model = o.init?.model
        return null
      case 'step_update': {
        const s = o.step_update ?? {}
        const { step_index: at, step_type: type, state } = s
        rests = type === 'agent_response' && state !== 'ACTIVE'
        if (s.usage && state !== 'ACTIVE') { count(s.usage); wrote = (wrote ?? 0) + (s.usage.output_tokens ?? 0) }
        if (type === 'agent_response') {
          // The end of what it wrote comes with a line break that is not its own.
          const words = String(s.text_delta ?? '')
          const text = rests ? words.replace(/\n$/, '') : words
          const now = rests && subs.running() ? waiting(subs.running()) : text ? '' : rests ? undefined : '~Thinking'
          if (!text) return now || s.usage ? { working: now, tokens: wrote } : null
          const delta = (said === at ? '' : parted(turn.text)) + text
          said = at
          turn.text += delta
          return { delta, working: now, tokens: wrote }
        }
        if (type === 'subagent' && state !== 'ERROR') {
          if (state === 'DONE') for (const a of s.subagent_info?.subagents ?? []) sent(a, turn.text.length)
          return subs.take()
        }
        // The end of some steps comes without the name they started under.
        const tool = s.tool_name ?? s.tool_info?.name
        const call: Call | undefined = open.get(at) ?? (tool ? { ...called(tool, s.tool_info?.parameters, turn.text.length), ...(state === 'ACTIVE' ? {} : { at: undefined }) } : undefined)
        if (!call) return null
        if (state === 'ACTIVE') { open.set(at, call); return call.name === 'update_steps' ? null : { working: shown(call) } }
        if (state !== 'DONE' && state !== 'ERROR') return null
        open.delete(at)
        const failed = state === 'ERROR'
        if (call.name === 'update_steps') return failed ? null : { steps: stepsOf(call.input.steps) }
        const error = String(s.tool_info?.error?.message ?? '')
        if (failed && /denied permission/i.test(error)) refused = `${call.name === 'run_command' ? 'run' : EDIT_TOOLS.has(call.name) ? 'change' : /^(?:read|view)_file$/.test(call.name) ? 'open' : `use ${call.name}`} ${place(worded(call.name, call.input))}`.trim()
        const acts = placed([agyAct(call, failed ? error : toolText(s.tool_info?.output), failed)], call.mark, call.at)
        // It knows better how long a step ran: the end of one can wait behind others.
        if (typeof s.duration_seconds === 'number') acts[0].ms = Math.round(s.duration_seconds * 1000)
        turn.acts.push(...acts)
        return { acts }
      }
      case 'result': {
        const r = o.result ?? {}
        turn.session ??= r.conversation_id
        if (wrote === undefined && !resumed && r.usage) count(r.usage)
        if (r.status && r.status !== 'SUCCESS') turn.error ??= r.error ?? 'Antigravity stopped'
        // A no from its own rules ends the turn on the spot, with nothing said.
        else if (r.denied_actions?.length && !rests) turn.error ??= `It stopped there: Antigravity's own rules do not let it ${refused || `use ${r.denied_actions[0].display_name ?? r.denied_actions[0].action}`}`
        if (!turn.text && r.response) turn.text = r.response
        // What it left running ends with it.
        const acts = [...open.values()].filter((c) => c.name === 'run_command').flatMap((c) => placed<Act>([{ t: 'cmd', command: String(c.input.command ?? ''), exit: null }], c.mark, c.at))
        open.clear()
        turn.acts.push(...acts)
        const last = follow()
        for (const a of turn.acts) if (a.t === 'agent' && a.state === 'running') subs.end(a.id, logs.has(a.id) ? { failed: true, note: STOPPED } : {})
        const { agents = [], chats = [] } = subs.take()
        const more: Update = { agents: [...(last?.agents ?? []), ...agents], chats: [...(last?.chats ?? []), ...chats] }
        return acts.length || more.agents!.length || more.chats!.length ? { ...(acts.length ? { acts } : {}), ...more } : null
      }
    }
    return null
  }
  return { turn, line, follow }
}

// The Claude models to move to when one hits its own limit, best first: the names that follow the
// newest version, and the pinned ones.
export const MODEL_FALLBACK = {
  alias: ['fable', 'opus', 'sonnet', 'haiku'],
  specific: ['claude-fable-5-2', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
}
export const MODEL_LABEL: Record<string, string> = {
  fable: 'Fable',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  'claude-fable-5-2': 'Claude Fable 5.2',
  'claude-fable-5-1': 'Claude Fable 5.1',
  'claude-opus-5-6': 'Opus 5.6',
  'claude-opus-5-5': 'Opus 5.5',
  'claude-sonnet-5-6': 'Sonnet 5.6',
  'claude-sonnet-5-5': 'Sonnet 5.5',
  'claude-haiku-5-5': 'Haiku 5.5',
}

function zoneParts(ts: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]))
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second }
}

// Wall-clock time in a named zone to an epoch, so "Dec 22, 6am (Europe/Berlin)" is the same instant here.
function zoneWall(y: number, mo: number, d: number, h: number, mi: number, tz: string): number | null {
  let ts = Date.UTC(y, mo - 1, d, h, mi, 0)
  try {
    for (let i = 0; i < 3; i++) {
      const p = zoneParts(ts, tz)
      const off = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - ts
      const next = Date.UTC(y, mo - 1, d, h, mi, 0) - off
      if (next === ts) break
      ts = next
    }
    return ts
  } catch { return null }
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }

// The moment a message says a limit resets, by date or by clock, in the zone it names or this one.
function resetWhen(text: string): number | null {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone
  const tzOf = (name?: string) => {
    const zone = name?.trim()
    if (!zone || !/^[A-Za-z][A-Za-z0-9_+\-]*\/[A-Za-z0-9_+\-]+(?:\/[A-Za-z0-9_+\-]+)?$/.test(zone)) return local
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone })
      return zone
    } catch { return local }
  }
  const hour = (n: string, half = '') => {
    const h = Number(n)
    if (half.toLowerCase() === 'pm' && h < 12) return h + 12
    return half.toLowerCase() === 'am' && h === 12 ? 0 : h
  }
  const dated = text.match(/\bresets?\s+(?:on\s+)?(?:[A-Za-z]{3,9},?\s+)?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:\(([^)]+)\))?/i)
  if (dated) {
    const tz = tzOf(dated[6])
    const year = zoneParts(Date.now(), tz).y
    const at = (y: number) => zoneWall(y, MONTHS[dated[1].toLowerCase()], Number(dated[2]), hour(dated[3], dated[5]), Number(dated[4] ?? 0), tz)
    const when = at(year)
    return when !== null && when <= Date.now() - 60e3 ? at(year + 1) : when
  }
  const clock = text.match(/\bresets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:\(([^)]+)\))?/i)
  if (clock) {
    const tz = tzOf(clock[4])
    const now = zoneParts(Date.now(), tz)
    const at = (d: number) => zoneWall(now.y, now.mo, d, hour(clock[1], clock[3]), Number(clock[2] ?? 0), tz)
    const when = at(now.d)
    return when !== null && when <= Date.now() ? at(now.d + 1) : when
  }
  return null
}

// The model a limit message names, when the limit is that model's own and not the whole plan's.
function limitModel(text: string): string | undefined {
  const m = text.match(/(?:hit|reached)\s+(?:your|the)\s+(?:Claude\s+)?([A-Za-z0-9][A-Za-z0-9 .\-]{0,24}?)\s+(?:usage\s+|plan\s+|weekly\s+|daily\s+)?limit/i)
  const name = m?.[1]?.trim().toLowerCase()
  if (!name || /^(usage|rate|current|daily|weekly|session|monthly|this|that|account|plan|model|claude|claude code|kimi|qwen|devin|muse|\d+[- ]hours?|weekly.*|monthly.*)$/.test(name)) return undefined
  const flat = name.replace(/[\s.]+/g, '')
  return MODEL_FALLBACK.alias.find((id) => id === flat)
    ?? MODEL_FALLBACK.specific.find((id) => id.replace(/-/g, '').endsWith(flat))
    ?? name.replace(/\s+/g, '-')
}

// Limits read differently in every CLI. Anything that says the plan or quota is used up counts,
// and a reset time is kept when one is given.
export function limitOf(text: string): { until: number; model?: string } | null {
  if (!/usage limit|rate.?limit|limit reached|(?:hit|reached)\s+(?:your|the)\s+[^\n]{0,40}?\blimit|hit your limit|quota|too many requests|\b429\b|credit balance|used up your|out of credits|resets? (at|in)/i.test(text)) return null
  const model = limitModel(text)
  const done = (until: number) => (model ? { until, model } : { until })
  const epoch = text.match(/\|(\d{10})\b/)
  if (epoch) return done(Number(epoch[1]) * 1000)
  // The unit must end where it ends: "in 349ms" is not 349 minutes, and "in 20s" is not an hour.
  const wait = text.match(/(?:in|after)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)(?![a-z])/i)
  if (wait) {
    const unit = wait[2].toLowerCase()
    return done(Date.now() + Number(wait[1]) * (/^(ms|mil)/.test(unit) ? 1 : unit[0] === 's' ? 1e3 : unit[0] === 'h' ? 3600e3 : 60e3))
  }
  // "in 3 days and 4 hours", "in 2 days"
  const days = text.match(/\bin\s+(\d+)\s*(?:d|days?)\b(?:[\s,]+(?:and\s+)?(\d+)\s*(?:h|hrs?|hours?)\b)?/i)
  if (days) return done(Date.now() + Number(days[1]) * 864e5 + Number(days[2] ?? 0) * 3600e3)
  const when = resetWhen(text)
  if (when !== null) return done(when)
  // A request rate limit with no time given clears in about a minute; a used up plan does not.
  if (/rate.?limit|too many requests|\b429\b/i.test(text) && !/usage limit|hit your|quota|credit/i.test(text)) return done(Date.now() + 60e3)
  return done(Date.now() + 3600e3)
}

// Terminal colours, with or without the escape character that some consoles drop.
const uncolor = (text: string) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\[\d{1,3}(;\d{1,3})*m/g, '')

// Turn a wall of stderr into the one line a person needs.
export function reason(stderr: string, tool = '') {
  const lines = uncolor(stderr).split('\n').map((l) => l.trim()).filter((l) => !/^at\s|node:internal|^\^/.test(l))
  // cmd.exe wraps even a short sentence in two. Keep its continuation with the command it names.
  const messages = lines.join('\n').trim().split(/(?<=[.!?:\n])\n|\n(?=\w+:)|\n(?!\p{Ll})/u).filter(Boolean)
  const hit = messages.find((l) => /not supported|no longer supported|migrate|sign ?in|log ?in|auth|api key|quota|limit|not found|permission|denied|error/i.test(l))
  const raw = hit ?? messages.pop() ?? ''
  const text = plain(raw.replace(/^(error|fatal):\s*/i, ''))
  return (tool && raw.includes('\n') && !text.startsWith(tool) ? `${tool}: ${text}` : text).slice(0, 300)
}

// CLIs often pass the provider's JSON error straight through. Keep the sentence a person needs.
export function plain(text: string) {
  text = uncolor(text)
  const start = text.indexOf('{')
  let message = text
  if (start >= 0) {
    try {
      const o = JSON.parse(text.slice(start))
      message = o.error?.message ?? o.message ?? (typeof o.error === 'string' ? o.error : text)
    } catch {}
  }
  const model = message.match(/['"`]([\w.:-]+)['"`] model is not supported when using Codex with a ChatGPT account/)
  if (model) return `its model ${model[1]} is not available on a ChatGPT plan. Pick another model for Codex in Agents, or change model in ~/.codex/config.toml`
  // Google closed the free personal sign in for Gemini CLI in November 2026.
  if (/IneligibleTierError|no longer supported for Gemini Code Assist for individuals/i.test(message)) return 'Google no longer lets Gemini CLI sign in with a personal Google account. Add Antigravity in Agents, the Google CLI that replaced it, or Gemini API with a free key from aistudio.google.com'
  return message.replace(/\s+/g, ' ').trim()
}
