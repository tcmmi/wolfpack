import type { Act } from './types'

// What an agent is doing right now, from the step its tool reports. Every CLI names a shell
// command differently, so they all become "$ <command>" here before anything reads them.

export type Search = { source: 'X' | 'the web'; query: string; filters: string[] }
export type Step = { verb: string; text: string; search?: Search }

const SHELL = /^(?:\$|run_terminal_command|run_shell_command|run_command|Bash|PowerShell|shell|exec_command)\s+/

export function searchOf(now: string): Search | null {
  const s = now.replace(SHELL, '').replace(/^mcp__wolfpack__/, '')
  // Commands quote the query; the room's own tools pass it bare, so a bare query runs to the first flag.
  const m = s.match(/^(x[ _-]?search:?|x_keyword_search|search_x|web[-_]?search|websearch|google_web_search|search_web)(?:\s+(?:"([^"]+)"|([^-][^]*?)))?(\s+--.*|)\s*$/i)
  if (!m) return null
  const filters: string[] = []
  // X's own operators: since:2026-11-02 reads as a filter, not part of the words searched.
  let query = (m[2] ?? m[3] ?? '').trim()
  const date = query.match(/\bsince:(\d{4}-\d{2}-\d{2})\b/)
  if (date) {
    query = query.replace(date[0], '').trim()
    filters.push(`since ${new Date(`${date[1]}T12:00:00`).toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })}`)
  }
  m[4] = m[4] ?? ''
  if (/--top\b/.test(m[4])) filters.push('Top posts')
  if (/--latest\b/.test(m[4])) filters.push('Latest posts')
  const since = m[4].match(/--since\s+(\d+)([dhw])/)
  if (since) filters.push(`last ${since[1]} ${{ d: 'days', h: 'hours', w: 'weeks' }[since[2] as 'd' | 'h' | 'w']}`)
  return { source: /^x|_x$/i.test(m[1]) ? 'X' : 'the web', query, filters }
}

// Tools by what they do, worded as the step a person would describe.
const VERBS: Record<string, string> = {
  Read: 'Reading', read_file: 'Reading', view: 'Reading', Write: 'Writing', write_file: 'Writing', create_file: 'Writing',
  Edit: 'Editing', MultiEdit: 'Editing', NotebookEdit: 'Editing', edit_file: 'Editing', replace: 'Editing', search_replace: 'Editing',
  Grep: 'Searching the code for', grep: 'Searching the code for', search_file_content: 'Searching the code for', Glob: 'Finding files', glob: 'Finding files',
  LS: 'Looking through', list_directory: 'Looking through', WebFetch: 'Reading', web_fetch: 'Reading', TodoWrite: 'Updating its plan', update_steps: 'Updating its plan', update_plan: 'Updating the plan', Skill: 'Using the skill',
  ToolSearch: 'Loading tools', ask_person: 'Waiting for your answer', ask_crewmate: 'Asking a crewmate', bring_in: 'Bringing in a crewmate', remember: 'Saving to room memory', room_memory: 'Reading room memory',
  pc_open: 'Opening', pc_look: 'Looking at', pc_do: 'Using the PC:',
  search_skills: 'Searching for', read_skill: 'Reading the skill', hand_in: 'Handing in', find_skills: 'Sending the crew out for skills',
  run_script: 'Running a script:', find_tools: 'Looking up tools:',
  SendMessage: 'Writing to', manage_task: 'Checking on a command', schedule: 'Setting a timer', invoke_subagent: 'Sending off a subagent', define_subagent: 'Preparing a subagent', manage_subagents: 'Checking on its subagents', propose_flow: 'Suggesting a flow', expert_look: 'Looking at', expert_audit: 'Auditing', expert_states: 'Checking hover and focus on', expert_view: 'Viewing',
}
const QUIET = new Set(['TodoWrite', 'update_steps', 'update_plan', 'ToolSearch', 'ask_person', 'ask_crewmate', 'bring_in', 'remember', 'room_memory', 'propose_flow', 'find_skills'])

// A call that only keeps the plan. The plan itself shows it, so it is not listed as work.
export const plans = (name: string) => /(^|__|\.)update_plan$|^(?:TodoWrite|update_steps)$/.test(name)

// Paths are long and the folder is known; the last few parts say which file it is.
const short = (text: string) => (/^(?:[a-z]:[\\/]|\/)/i.test(text) ? place(text) : text)
// A skill by its name first, then whose it is: the way to its folder is long, and it ends with what
// says which one it is.
const skillAt = (ref: string) => {
  const [owner, repo, ...way] = ref.replace(/^https?:\/\/(?:www\.)?github\.com\//i, '').split('/').filter(Boolean)
  return way.length ? `${way.at(-1)}, ${owner}/${repo}` : ref
}

export function stepOf(now: string): Step {
  if (now.startsWith('~')) return { verb: now.slice(1), text: '' }
  const search = searchOf(now)
  if (search) return { verb: `Searching ${search.source}`, text: search.query, search }
  if (SHELL.test(now)) return { verb: 'Running', text: now.replace(SHELL, '') }
  const s = now.replace(/^mcp__wolfpack__/, '')
  if (s.startsWith('make_image')) return { verb: 'Waiting for the image', text: '' }
  const [tool, ...rest] = s.split(' ')
  const verb = VERBS[tool]
  if (verb) {
    const text = QUIET.has(tool) ? '' : /^(?:read_skill|hand_in)$/.test(tool) ? skillAt(rest.join(' ')) : short(rest.join(' '))
    // A verb that leads up to something drops its colon when there is nothing to name.
    return { verb: text ? verb : verb.replace(/:$/, ''), text }
  }
  // Another server's tool, mcp__github__create_issue: "Using github create issue".
  const mcp = tool.match(/^mcp__(.+?)__(.+)$/)
  if (mcp) return { verb: `Using ${mcp[1]}`, text: mcp[2].replace(/_/g, ' ') }
  return { verb: tool.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), text: rest.join(' ') }
}

// The same step as a sentence for the status line: "Grok is searching X for hackathon".
export function sentence(who: string, now: string) {
  const s = stepOf(now)
  if (s.search) return `${who} is searching ${s.search.source} for “${s.search.query}”`
  const verb = s.verb.replace(/^./, (c) => c.toLowerCase())
  // A phrase the agent wrote itself may not start with a verb: "Codex: fix plan".
  if (now.startsWith('~') && !/ing\b/.test(verb.split(' ')[0])) return `${who}: ${s.verb}`.slice(0, 110)
  return `${who} is ${/ing\b/.test(verb.split(' ')[0]) ? '' : 'using '}${verb}${s.text ? ` ${s.text}` : ''}`.slice(0, 110)
}

// A subagent that was stopped, with the turn that sent it off or by it. That is no failure of its own.
export const STOPPED = 'Stopped before it finished'
export const halted = (a: Act) => a.t === 'agent' && a.state === 'failed' && a.note === STOPPED

// What a step was, for the lines that say what has been done.
type Kind = 'read' | 'page' | 'find' | 'skill' | 'hand' | 'code' | 'run' | 'change' | 'web' | 'x' | 'agent' | 'pc' | 'use'
export type Did = { kind: Kind; verb: string; text: string; tail?: string; bad: boolean }

// Every CLI names its tools its own way; what they do is the same few things.
const DID: [RegExp, Kind, string][] = [
  [/^(?:read|read_file|view|view_file|read_many_files|notebookread)$/i, 'read', 'Read'],
  [/^(?:webfetch|web_fetch|fetch|fetch_url|read_url_content|browse_page)$/i, 'page', 'Read'],
  [/^(?:grep|grep_search|search_file_content|search_files|codebase_search)$/i, 'code', 'Searched the code for'],
  [/^(?:glob|find_by_name|find_files|file_search)$/i, 'code', 'Looked for'],
  [/^(?:ls|list_directory|list_dir|list_files)$/i, 'code', 'Looked through'],
  // One that went through is an edit.
  [/^(?:write_file|edit_file|write_to_file|(?:multi_)?replace_file_content|sed_file|notebook_edit)$/, 'use', 'Tried to change'],
  [/^browser_open$/, 'page', 'Opened'], [/^browser_read$/, 'use', 'Read the page'], [/^browser_find$/, 'use', 'Searched the page for'],
  [/^browser_click$/, 'use', 'Clicked'], [/^browser_type$/, 'use', 'Typed'], [/^browser_screenshot$/, 'use', 'Took a screenshot'], [/^browser_console$/, 'use', 'Read the console'],
  [/^pc_open$/, 'pc', 'Opened'], [/^pc_look$/, 'pc', 'Looked at'],
  [/^search_skills$/, 'find', 'Searched for'], [/^read_skill$/, 'skill', 'Read the skill'], [/^hand_in$/, 'hand', 'Handed in'],
  [/^expert_look$/, 'use', 'Looked at'], [/^expert_audit$/, 'use', 'Audited'], [/^expert_states$/, 'use', 'Checked hover and focus on'], [/^expert_view$/, 'use', 'Viewed'],
  [/^SendMessage$/, 'use', 'Wrote to'], [/^manage_task$/, 'use', 'Checked on a command'], [/^schedule$/, 'use', 'Set a timer'], [/^invoke_subagent$/, 'use', 'Sent off a subagent'], [/^define_subagent$/, 'use', 'Prepared a subagent'], [/^manage_subagents$/, 'use', 'Checked on its subagents'], [/^skill$/i, 'use', 'Used the skill'], [/^remember$/, 'use', 'Saved to room memory'], [/^room_memory$/, 'use', 'Read room memory'],
]
// Calls the room shows in a place of their own once they have gone through.
const OWN = /(?:^|__|\.)(?:make_image|ask_crewmate|bring_in|search_x|search_web|ask_person|propose_flow|find_skills)$/
// What says nothing about the work: keeping the plan, and a CLI loading its own tools.
export const silent = (a: Act) => a.t === 'tool' && (plans(a.name) || a.name === 'ToolSearch' || (OWN.test(a.name) && a.ok !== false))

// A file as a person would name it: from the room's folder down, or its last parts.
export function place(path: string, folder = '') {
  const p = path.replace(/\\/g, '/')
  const root = folder.replace(/\\/g, '/').replace(/\/+$/, '')
  if (root && p.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return p.slice(root.length + 1)
  return /^(?:[a-z]:)?\/(?:[^/]+\/){3,}[^/]+$/i.test(p) ? `…/${p.split('/').slice(-3).join('/')}` : p
}

// The search a step was. A command counts only where it is one of the room's own search tools.
export const searched = (a: Act) => (a.t === 'cmd' ? searchOf(a.command) : a.t === 'tool' && /^(?:x|web)_search$/.test(a.name) ? searchOf(`${a.name} ${a.detail ?? ''}`) : null)

// One finished step in words.
export function didOf(a: Act, folder = ''): Did {
  const q = searched(a)
  if (q) return { kind: q.source === 'X' ? 'x' : 'web', verb: `Searched ${q.source}${q.query ? ' for' : ''}`, text: q.query && `“${q.query}”`, tail: q.filters.join(', ') || undefined, bad: a.t === 'cmd' ? a.exit !== 0 : a.t === 'tool' && a.ok === false }
  if (a.t === 'cmd') {
    if (a.background && a.exit === null) return { kind: 'run', verb: 'Started', text: a.command, tail: 'in the background', bad: false }
    return { kind: 'run', verb: 'Ran', text: a.command, tail: a.exit === 0 ? undefined : a.exit === null ? 'stopped' : `exit ${a.exit}`, bad: a.exit !== 0 }
  }
  if (a.t === 'edit') return { kind: 'change', verb: /^(?:add|write)$/.test(a.change) ? 'Wrote' : a.change === 'delete' ? 'Deleted' : 'Changed', text: place(a.path, folder), bad: false }
  if (a.t === 'agent') return { kind: 'agent', verb: 'Ran a subagent:', text: a.task, tail: halted(a) ? 'stopped' : a.state === 'failed' ? 'failed' : undefined, bad: a.state === 'failed' && !halted(a) }
  const bad = a.ok === false
  const end = { tail: bad ? 'failed' : undefined, bad }
  const name = a.name.replace(/^mcp__wolfpack__|^wolfpack\./, '')
  // What was done on the PC comes in words already: “clicked Play, typed hello”.
  if (name === 'pc_do') { const [verb, ...rest] = (a.detail || 'used the PC').split(' '); return { kind: 'pc', verb: verb.replace(/^./, (c) => c.toUpperCase()), text: rest.join(' '), ...end } }
  // A script says what it did in its description, and a lookup what it asked for.
  const script = name === 'run_script' ? 'Ran a script' : name === 'find_tools' ? 'Looked up tools' : ''
  if (script) return { kind: 'use', verb: a.detail ? `${script}:` : script, text: a.detail ?? '', ...end }
  const known = DID.find(([re]) => re.test(name))
  if (known) return { kind: known[1], verb: known[2], text: known[1] === 'read' || /^(?:Looked through|Tried to change)$/.test(known[2]) ? place(a.detail ?? '', folder) : /^(?:skill|hand)$/.test(known[1]) ? skillAt(a.detail ?? '') : a.detail ?? '', ...end }
  // Another server's tool, mcp__github__create_issue or github.create_issue.
  const mcp = name.match(/^mcp__(.+?)__(.+)$/) ?? name.match(/^([\w-]+)\.([\w-]+)$/)
  const words = (s: string) => s.replace(/_/g, ' ')
  return { kind: 'use', verb: 'Used', text: [mcp ? `${words(mcp[1])}: ${words(mcp[2])}` : words(name), a.detail].filter(Boolean).join(' '), ...end }
}

const COUNT: Record<Kind, (n: number) => string> = {
  read: (n) => (n > 1 ? `read ${n} files` : 'read a file'),
  page: (n) => (n > 1 ? `read ${n} pages` : 'read a page'),
  find: (n) => (n > 1 ? `searched ${n} times` : 'searched once'),
  skill: (n) => (n > 1 ? `read ${n} skills` : 'read a skill'),
  hand: (n) => (n > 1 ? `handed in ${n} skills` : 'handed in a skill'),
  code: (n) => (n > 1 ? `searched the code ${n} times` : 'searched the code'),
  run: (n) => (n > 1 ? `ran ${n} commands` : 'ran a command'),
  change: (n) => (n > 1 ? `changed ${n} files` : 'changed a file'),
  web: (n) => (n > 1 ? `searched the web ${n} times` : 'searched the web'),
  x: (n) => (n > 1 ? `searched X ${n} times` : 'searched X'),
  agent: (n) => (n > 1 ? `ran ${n} subagents` : 'ran a subagent'),
  pc: (n) => (n > 1 ? `used the PC ${n} times` : 'used the PC'),
  use: (n) => (n > 1 ? `used ${n} tools` : 'used a tool'),
}
// The same file read or changed again is still one file.
const ONCE = new Set<Kind>(['read', 'page', 'skill', 'hand', 'change'])

// Many steps in one line, in the order each kind of work began: "Read 4 files, ran 2 commands".
export function sumOf(acts: Act[]): { text: string; failed: number } {
  const by = new Map<Kind, string[]>()
  let failed = 0
  for (const a of acts) {
    if (silent(a)) continue
    const d = didOf(a)
    if (d.bad) failed++
    by.set(d.kind, [...(by.get(d.kind) ?? []), d.text])
  }
  const text = [...by].map(([kind, list]) => COUNT[kind](ONCE.has(kind) ? new Set(list).size : list.length)).join(', ')
  return { text: text.replace(/^./, (c) => c.toUpperCase()), failed }
}

// The lines a run of steps takes in the room, in the order they were taken: searches one each,
// so what was looked for can be read, and the quiet work between them together. A long run keeps
// its newest lines and folds the ones before into a single line, so it never grows past a few.
export type Line = { t: 'work' | 'search' | 'more'; acts: Act[] } | { t: 'agents'; acts: Extract<Act, { t: 'agent' }>[] }
const MOST = 6
export function linesOf(acts: Act[]): Line[] {
  const out: Line[] = []
  for (const a of acts) {
    if (silent(a)) continue
    const last = out[out.length - 1]
    if (a.t === 'agent') { if (last?.t === 'agents') last.acts.push(a); else out.push({ t: 'agents', acts: [a] }) }
    else if (searched(a)) out.push({ t: 'search', acts: [a] })
    else if (last?.t === 'work') last.acts.push(a)
    else out.push({ t: 'work', acts: [a] })
  }
  if (out.length <= MOST) return out
  const cut = out.length - MOST + 1
  const fold: Line[] = []
  for (const l of out.slice(0, cut)) {
    const last = fold[fold.length - 1]
    if (l.t === 'agents') fold.push(l)
    else if (last?.t === 'more') last.acts.push(...l.acts)
    else fold.push({ t: 'more', acts: [...l.acts] })
  }
  return [...fold, ...out.slice(cut)]
}
