import { createInterface } from 'node:readline'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, unlink } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import type { Access, Account, AgentInfo, Act, AgyState, AgyWay, Connector, Meter, ModelEntry, PlanWindow, Usage } from '../../shared/types'
import { HOME_VAR, login, mainHome, nobodyIn, sameLogin, share, type Door, type Login, type Who } from '../accounts'
import { capture, env, launch, probe, runnable, stop, version, which } from '../system'
import { antigravity, claudeLike, codex, gemini, limitOf, opencode, reason, textOut, type Turn, type Update } from './parse'
import { catalogue, chat, listModels, parseHeaders, PROVIDERS } from './http'
import type { Bench } from './bench'
import { AGY_MIN, agyArgs, agyAs, agyFiles, agyFolder, agyKeyMode, agyOld, agyWay, readAgyLogin } from './agy'
import { logoOf } from '../../shared/logos'
import { AGY_NEEDS } from '../../shared/logins'
import { localSetup } from '../local'
import { HOOK_TIMEOUT } from '../hands'
import { startTool } from '../toolversions'
import { acp, cloudOptions, DEVIN, DEVIN_CLOUD, KIMI, listed as listedByAcp, opened, type Kind } from './acp'
import { FACTS, learn, learnCloud, learnGrok, qwenOnPlan, signedIn, wrongVersion, type Learned } from './facts'
import { muse, museArgs, museModels } from './muse'
import { qwen, QWEN_LEVELS, qwenModels, qwenProgram } from './qwen'
import type { Rules } from './judge'
import type { Talk } from './talk'

export type Input = {
  prompt: string
  system: string
  // For HTTP agents: the conversation as cacheable blocks, with prompt then holding only the rest.
  history?: string[]
  cacheKey?: string
  cwd: string
  access: Access
  model?: string
  session?: string
  // What that session had reported in total before this turn.
  meter?: Meter
  allow?: string[]
  hands?: string
  // The lent tools an agent is told of from the start, for one that would look for them otherwise.
  always?: string[]
  // Where the agent sends each tool call before it runs, and the folder long outputs are kept in.
  hook?: string
  outputs?: string
  // The hook answers for every tool, not only commands.
  guarded?: boolean
  // The room's rules, for a tool that asks before a step over the line it is spoken with.
  rules?: Rules
  effort?: string
  // Start with the room's tools only, without the MCP servers set up outside Wolfpack.
  lean?: boolean
  // Answer from a copy of the session that is thrown away, leaving the session as it was.
  fork?: boolean
  // Ask for what this turn caches to be kept five minutes instead of Claude Code's own choice.
  short?: boolean
  fresh?: boolean
  // For HTTP agents: the room's folder and its rules, which the model works in through tools.
  bench?: Bench
  // Hands over a message the person sent while this turn runs, once, between the agent's steps.
  inbox?: () => string | null
  // Local models: free the model from memory when it has answered.
  unload?: boolean
  // The room lends the Wolfpack browser, so other browsers the agent could start are kept from it.
  ownBrowser?: boolean
  // The person's limits, when they set any.
  limits?: import('../../shared/types').Limits
  // An agent sent out by Wolfpack itself to read what strangers wrote. It gets the lent tools, with
  // 'web' the web too, and nothing else it would have: no files, no commands, no servers, hooks or
  // skills of the person's, and no session anyone goes on from. With 'read' it may read the files
  // of the folder it starts in and change nothing, which is how a message is researched first.
  only?: 'web' | 'words' | 'read'
  // For the agent's own shell: extra variables, and a folder that goes first on its PATH.
  env?: Record<string, string>
  front?: string
}

export type Result = {
  text: string
  acts: Act[]
  usage: Usage
  meter?: Meter
  session?: string
  model?: string
  first?: { read: number; written: number }
  last?: { read: number; written: number }
  quick?: number
  unsure?: boolean
  error?: string
  // model is set when the limit is that model's own rather than the whole plan's.
  limit?: { until: number; model?: string }
  denied: string[]
  ms: number
}

export type Running = { done: Promise<Result>; stop(closing?: boolean): void }

type Spec = {
  args: string[]
  stdin?: string
  file?: string
  // undefined takes a variable away.
  env?: Record<string, string | undefined>
  extra?: { path: string; text: string }[]
  // The tool is spoken with for the whole turn, and not only handed the prompt.
  talk?: Talk
  // follow: what is new since the last look in a log beside the output, where a tool keeps one.
  // logged: a line of its error output; gaveUp, when it will not go on by itself for a long while.
  parser: { turn: Turn; line: (o: any) => Update | null; raw?: (s: string) => Update | null; follow?: () => Update | null; logged?: (s: string) => { why: string; gaveUp: boolean } | null }
}

// How long a tool that logged that it gave up may still finish a last line before it is ended.
const GRACE = 5000
// OpenCode logs to stderr only when told to, and errors are all that is read there.
const OPENCODE_LOGS = ['--print-logs', '--log-level', 'ERROR']

// home: an account's own config folder, which the tool is started with.
type Def = Omit<AgentInfo, 'found' | 'ready' | 'version' | 'note' | 'models' | 'model' | 'account'> & { spawn?: (i: Input, file: string) => Spec; begin?: (path: string) => { path: string; args: string[] }; key?: string; provider?: string; home?: string; label?: string }

// The provider an HTTP agent talks to: its own local server, or the key it is billed to.
export const providerOf = (d: Def) => d.provider ?? d.key!

// A resumed session already has the protocol; it is sent again only when it changed.
const prompt = (i: Input) => (i.fresh === false ? i.prompt : `${i.system}\n\n${i.prompt}`)

// The MCP servers the person set up in Claude Code, for this folder and everywhere, as the names
// its permission rules use. Browsers are left out when the room lends its own.
export function claudeServers(cwd: string, ownBrowser = false): string[] {
  const names = new Set<string>()
  const add = (o: unknown) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) if (/^[\w.-]+$/.test(k)) names.add(k) }
  try {
    const config = JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json'), 'utf8'))
    add(config.mcpServers)
    add(config.projects?.[cwd]?.mcpServers)
  } catch {}
  try { add(JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8')).mcpServers) } catch {}
  names.delete('wolfpack')
  return [...names].map((n) => `mcp__${n}`).filter((n) => !(ownBrowser && OTHER_BROWSERS.includes(n)))
}

// Browser MCP servers people often have set up in Claude Code. Inside a room the Wolfpack browser
// does their job where the person can see it, so a turn that has it gets none of these.
const OTHER_BROWSERS = ['mcp__playwright', 'mcp__puppeteer', 'mcp__chrome-devtools', 'mcp__claude-in-chrome', 'mcp__browsermcp', 'mcp__browser-use', 'mcp__browserbase']

// A crewmate works until it is done or stopped, so an agent waits for it that long too: a day,
// where their own defaults are minutes. Turns end by themselves; nothing waits on a dead one.
const HANDS_TIMEOUT = 24 * 3600

// The hands URL carries a per-turn token, so it goes in a private file rather than the command
// line, where any other program on the computer could read it. Claude Code drops a network tool
// that is silent for five minutes; the server's own timeout raises that for the room's tools only.
function claudeHands(i: Input, file: string): Pick<Spec, 'extra'> & { args: string[] } {
  if (!i.hands) return { args: [] }
  const path = file.replace(/\.txt$/, '.mcp.json')
  return { args: ['--mcp-config', path], extra: [{ path, text: JSON.stringify({ mcpServers: { wolfpack: { type: 'http', url: i.hands, timeout: HANDS_TIMEOUT * 1000 } } }) }] }
}

// Claude Code calls this address before each command, so the room can shorten what it prints.
function claudeHook(i: Input, file: string): Pick<Spec, 'extra'> & { args: string[] } {
  const dirs = i.outputs ? ['--add-dir', i.outputs] : []
  if (!i.hook) return { args: dirs }
  const path = file.replace(/\.txt$/, '.settings.json')
  const settings = { hooks: {
    PreToolUse: [{ matcher: i.guarded ? '*' : 'Bash|PowerShell', hooks: [{ type: 'http', url: i.hook, timeout: HOOK_TIMEOUT }] }],
    // After each step, so a message sent mid-turn reaches the agent without stopping it.
    ...(i.inbox ? { PostToolUse: [{ matcher: '*', hooks: [{ type: 'http', url: i.hook, timeout: 10 }] }] } : {}),
  } }
  return { args: ['--settings', path, ...dirs], extra: [{ path, text: JSON.stringify(settings) }] }
}

// Codex takes servers on the command line only, so the token travels in the environment, which
// other accounts on the computer cannot read, and the URL on the command line carries none.
const HANDS_ENV = 'WOLFPACK_HANDS_TOKEN'
const codexHands = (i: Input) =>
  i.hands
    ? [
        '-c', `mcp_servers.wolfpack.url=${JSON.stringify(i.hands.replace(/\/[\w-]+$/, ''))}`,
        '-c', `mcp_servers.wolfpack.bearer_token_env_var="${HANDS_ENV}"`,
        '-c', `mcp_servers.wolfpack.tool_timeout_sec=${HANDS_TIMEOUT}`,
        '-c', 'mcp_servers.wolfpack.default_tools_approval_mode="approve"',
      ]
    : []

function geminiHands(i: Input, file: string): Pick<Spec, 'env' | 'extra'> {
  if (!i.hands && !i.only) return {}
  const path = file.replace(/\.txt$/, '.gemini.json')
  const web = ['google_web_search', 'web_fetch']
  const files = ['read_file', 'read_many_files', 'list_directory', 'glob', 'search_file_content']
  const settings = {
    ...(i.hands ? { mcpServers: { wolfpack: { httpUrl: i.hands, timeout: HANDS_TIMEOUT * 1000, trust: true } } } : {}),
    ...(i.only ? { tools: { core: i.only === 'read' ? files : web, allowed: i.only === 'web' ? web : i.only === 'read' ? files : [] }, mcp: { allowed: ['wolfpack'] } } : {}),
  }
  return { env: { GEMINI_CLI_SYSTEM_SETTINGS_PATH: path }, extra: [{ path, text: JSON.stringify(settings) }] }
}

// ---- sent out with nothing of their own (see Input.only)

function claudeOut(i: Input, file: string): Spec {
  const hands = claudeHands(i, file)
  const quiet = file.replace(/\.txt$/, '.settings.json')
  const web = ['WebSearch', 'WebFetch']
  return {
    extra: [...(hands.extra ?? []), { path: quiet, text: JSON.stringify({ disableAllHooks: true }) }],
    args: [
      '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'default',
      // Reading needs no yes inside the folder it starts in, and asks for one outside, which nobody gives.
      ...(i.only === 'web' ? ['--tools', web.join(','), '--allowedTools', [...web, ...(i.hands ? ['mcp__wolfpack'] : [])].join(',')] : i.only === 'read' ? ['--tools', 'Read,Grep,Glob'] : ['--disallowedTools', '*']),
      '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--settings', quiet, ...hands.args,
      ...(i.effort ? ['--effort', i.effort] : []),
      ...(i.model ? ['--model', i.model] : []),
    ],
    env: { FORCE_PROMPT_CACHING_5M: '1', ...(i.hands ? { MCP_TOOL_TIMEOUT: String(15 * 60e3) } : {}) },
    stdin: prompt(i),
    parser: claudeLike(),
  }
}

// Leaving the person's config out leaves out their servers, and the model they set there with them,
// so that one is named.
function codexOut(i: Input): Spec {
  const model = i.model || codexDefault(codexCache())?.slug
  return {
    args: [
      'exec', '--json', '--skip-git-repo-check', '-C', i.cwd, '-s', 'read-only', '--ephemeral', '--ignore-user-config', '--ignore-rules',
      // Codex reads files with its shell, which the read only sandbox keeps from changing anything.
      ...[...(i.only === 'read' ? [] : ['shell_tool']), 'multi_agent', 'apps', 'hooks'].flatMap((f) => ['-c', `features.${f}=false`]), '-c', `web_search="${i.only === 'web' ? 'live' : 'disabled'}"`,
      ...codexHands(i), ...(i.effort && codexTakes(model, i.effort) ? ['-c', `model_reasoning_effort="${i.effort}"`] : []), ...(model ? ['-m', model] : []), '-',
    ],
    env: i.hands ? { [HANDS_ENV]: i.hands.split('/').pop()! } : undefined,
    stdin: prompt(i),
    parser: codex(model),
  }
}

// OpenCode runs as an agent of its own that Wolfpack describes to it: its last rules count, and
// they deny everything but what is named after. The config is read for {file:} and {env:}, so
// nothing the person or a stranger wrote goes into it.
const SENT = 'wolfpack-out'
function opencodeOut(i: Input, model?: string): Spec {
  const config = {
    agent: { [SENT]: { mode: 'primary', permission: { '*': 'deny', ...(i.only === 'web' ? { webfetch: 'allow', websearch: 'allow' } : i.only === 'read' ? { read: 'allow', grep: 'allow', glob: 'allow', list: 'allow' } : {}), ...(i.hands ? { 'wolfpack_*': 'allow' } : {}) } } },
    ...(i.hands ? { mcp: { wolfpack: { type: 'remote', url: i.hands, oauth: false, enabled: true, timeout: 5 * 60e3 } } } : {}),
  }
  return {
    args: ['run', '--format', 'json', ...OPENCODE_LOGS, '--agent', SENT, ...(model ? ['--model', model] : [])],
    env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
    stdin: prompt(i),
    parser: opencode(),
  }
}

// ---- spoken with for a whole turn

// An agent that speaks the Agent Client Protocol. It takes no instructions of its own, so they stand
// in front of the first message.
function byAcp(id: string, name: string, kind: Kind, i: Input, args: string[], env: Record<string, string | undefined> = {}): Spec {
  return {
    args, env,
    ...acp({
      name, kind, prompt: prompt(i), cwd: i.cwd, access: i.access, rules: i.rules, session: i.session, hands: i.hands, model: i.model, effort: i.effort,
      learned: (o) => learned.set(id, (kind.away ? learnCloud : learn)(o, learned.get(id), !!i.model)),
    }),
  }
}
const KIMI_ENV = { KIMI_MCP_TOOL_TIMEOUT_MS: String(HANDS_TIMEOUT * 1000), KIMI_CODE_NO_AUTO_UPDATE: '1' }

// What the newer tools listed the last time one of them was started, and how each is asked.
const learned = new Map<string, Learned>()
type Listing = (path: string, folder: string) => Promise<Learned>
const LISTS: Record<string, Listing> = {
  kimi: async (path, folder) => learn(await listedByAcp(path, ['acp'], folder, await env(KIMI_ENV)), learned.get('kimi')),
  devin: async (path, folder) => learn(await listedByAcp(path, ['acp'], folder, await env()), learned.get('devin')),
  // A session Devin Cloud is never sent a word in costs nothing and is not even listed.
  'devin-cloud': async (path, folder) => learnCloud(cloudOptions(await listedByAcp(path, ['acp', '--cloud'], folder, await env())), learned.get('devin-cloud')),
  qwen: async (path, folder) => {
    const models = await qwenModels(path, qwenArgs('plan'), folder, await env(QWEN_ENV))
    return { models, levels: new Map(['', ...models.map((m) => m.id)].map((id) => [id, QWEN_LEVELS])) }
  },
  muse: async (path, folder) => museModels(path, folder, { ...(await env()), ...MUSE_ENV }),
  // Only for its levels: its models come from `grok models`, which starts nothing.
  grok: async (path, folder) => learnGrok(await opened(path, ['agent', 'stdio'], folder, await env())),
}
const asking = new Map<string, Promise<void>>()
// folder: an empty one that is always the same, since these tools keep a note of where they were started.
async function askList(id: string, folder = join(tmpdir(), 'wolfpack-ask')) {
  const running = asking.get(id)
  if (running) return running
  const work = (async () => {
    const path = paths.get(id) ?? (await locate(def(id)?.bin ?? id))
    if (!path) return
    mkdirSync(folder, { recursive: true })
    const l = await LISTS[id](path, folder)
    if (l.models.length) learned.set(id, l)
  })().catch(() => {}).finally(() => asking.delete(id))
  asking.set(id, work)
  return work
}

// Qwen Code asks before anything that is not reading in every mode but Plan, so in Full access too:
// what no mode allows is refused there as well. Its subagents would change files unasked, and what
// else starts agents or runs later would do so where nobody sees it.
const QWEN_ENV = { QWEN_CODE_NO_RELAUNCH: '1' }
const qwenArgs = (access: Access) => [
  '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages',
  ...(qwenOnPlan() ? ['--auth-type', 'qwen-subscription'] : []), '--approval-mode', access === 'plan' ? 'plan' : 'default', '--exclude-tools', 'agent,workflow,team_create,create_sub_session,cron_create,loop_wakeup,autofix_pr',
]
function qwenSpec(i: Input, file: string): Spec {
  const mcp = file.replace(/\.txt$/, '.mcp.json')
  return {
    args: [...qwenArgs(i.access), ...(i.hands ? ['--mcp-config', mcp] : []), ...(i.model ? ['-m', i.model] : []), ...(i.session ? ['--resume', i.session] : [])],
    env: QWEN_ENV,
    // Its own limit on a call that waits is one that fits the clock of a program, about three weeks.
    ...(i.hands ? { extra: [{ path: mcp, text: JSON.stringify({ mcpServers: { wolfpack: { httpUrl: i.hands, trust: true, timeout: HANDS_TIMEOUT * 1000, alwaysLoadTools: true } } }) }] } : {}),
    ...qwen({ prompt: prompt(i), cwd: i.cwd, access: i.access, rules: i.rules, effort: i.effort }, !!i.session),
  }
}
// Meta trains on what is written unless this is off, and a key left in the environment would be
// billed instead of the person's plan.
const MUSE_ENV: Record<string, string | undefined> = { MUSE_CONTRIBUTOR_MODE: '0', META_API_KEY: undefined }

// Which agents can be sent out that way. Grok Build's own list of tools has no names in its docs,
// and OpenCode writes the rules above in another form from its second version on, so those stay in
// the room, as do other connectors.
export function goesOut(a: AgentInfo): boolean {
  const d = def(a.id)
  if (!d) return false
  if (d.via !== 'cli') return !!d.tools
  if (isOpencode(d)) return /^1\./.test(a.version ?? '')
  return ['claude', 'codex', 'gemini', 'antigravity'].includes(kindOf(a.id))
}

export const CATALOG: Def[] = [
  {
    id: 'claude', name: 'Claude Code', short: 'Claude', maker: 'Anthropic', via: 'cli', bin: 'claude', tools: true, mark: 'claude',
    good: 'Design, careful edits, long reasoning', alphabet: '.:-=+*#%@',
    spawn: (i, file) => {
      if (i.only) return claudeOut(i, file)
      // Auto lets Claude Code work as it would in a terminal: commands (checked by the room's mode
      // first), the web, its skills and the MCP servers the person set up for it. A tool missing
      // here is refused without a word, since a run without a terminal cannot ask.
      const auto = i.access === 'workspace' ? ['Bash', 'WebSearch', 'WebFetch', 'Skill', 'TodoWrite', 'NotebookEdit', ...claudeServers(i.cwd, i.ownBrowser)] : []
      const allowed = ['Task', 'Agent', ...auto, ...(i.hands ? ['mcp__wolfpack'] : []), ...(i.allow ?? [])]
      const hands = claudeHands(i, file)
      const hook = claudeHook(i, file)
      return {
        extra: [...(hands.extra ?? []), ...(hook.extra ?? [])],
        args: [
          '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
          ...{ plan: ['--permission-mode', 'plan'], ask: ['--permission-mode', 'default'], workspace: ['--permission-mode', 'acceptEdits'], full: ['--dangerously-skip-permissions'] }[i.access],
          ...(allowed.length && i.access !== 'full' ? ['--allowedTools', allowed.join(',')] : []),
          ...hands.args,
          ...hook.args,
          ...(i.lean ? ['--strict-mcp-config'] : []),
          ...(i.ownBrowser ? ['--disallowedTools', OTHER_BROWSERS.join(',')] : []),
          ...(i.effort ? ['--effort', i.effort] : []),
          ...(i.model ? ['--model', i.model] : []),
          ...(i.session ? ['--resume', i.session] : []),
          ...(i.session && i.fork ? ['--fork-session', '--no-session-persistence'] : []),
        ],
        // What its subagents say comes along with what they do, for their chats. Older versions ignore it.
        env: { CLAUDE_CODE_FORWARD_SUBAGENT_TEXT: '1', ...(i.hands ? { MCP_TOOL_TIMEOUT: String(15 * 60e3) } : {}), ...(i.short ? { FORCE_PROMPT_CACHING_5M: '1' } : {}) },
        stdin: prompt(i),
        parser: claudeLike(i.meter, !!i.session),
      }
    },
  },
  {
    id: 'codex', name: 'Codex', short: 'Codex', maker: 'OpenAI', via: 'cli', bin: 'codex', tools: true, mark: 'codex',
    good: 'Building, running and fixing tests', alphabet: '.-01',
    spawn: (i) => {
      if (i.only) return codexOut(i)
      const sandbox = { plan: ['-s', 'read-only'], ask: ['-s', 'read-only'], workspace: ['-s', 'workspace-write'], full: ['--dangerously-bypass-approvals-and-sandbox'] }[i.access]
      const tail = [...codexHands(i), ...(i.effort && codexTakes(i.model, i.effort) ? ['-c', `model_reasoning_effort="${i.effort}"`] : []), ...(i.model ? ['-m', i.model] : [])]
      // `exec resume` takes neither -C nor -s: the folder comes from the working directory and the
      // sandbox from config, or every resumed turn fails and silently starts a new session.
      const resumeSandbox = i.access === 'full' ? ['--dangerously-bypass-approvals-and-sandbox'] : ['-c', `sandbox_mode="${i.access === 'workspace' ? 'workspace-write' : 'read-only'}"`]
      return {
        args: i.session
          ? ['exec', 'resume', '--json', '--skip-git-repo-check', ...resumeSandbox, ...tail, i.session, '-']
          : ['exec', '--json', '--skip-git-repo-check', '-C', i.cwd, ...sandbox, ...tail, '-'],
        env: i.hands ? { [HANDS_ENV]: i.hands.split('/').pop()! } : undefined,
        stdin: prompt(i),
        // With no model picked Codex runs its own default, which is what the turn is priced at.
        parser: codex(i.model || codexDefault(codexCache())?.slug, i.meter, !!i.session),
      }
    },
  },
  {
    id: 'grok', name: 'Grok Build', short: 'Grok', maker: 'SpaceXSI', via: 'cli', bin: 'grok', tools: true, mark: 'grok',
    good: 'Live X and web search, fast answers', alphabet: '.:/\\|X#',
    spawn: (i, file) => ({
      args: [
        '--prompt-file', file, '--output-format', 'streaming-messages-json',
        ...{ plan: ['--permission-mode', 'plan'], ask: ['--permission-mode', 'default'], workspace: ['--permission-mode', 'acceptEdits'], full: ['--always-approve'] }[i.access],
        ...(i.model ? ['-m', i.model] : []),
        ...(i.effort && grokTakes(i.model, i.effort) ? ['--effort', i.effort] : []),
        ...(i.session ? ['-r', i.session] : []),
      ],
      file: prompt(i),
      parser: claudeLike(i.meter, !!i.session),
    }),
  },
  {
    id: 'antigravity', name: 'Antigravity', short: 'Antigravity', maker: 'Google', via: 'cli', bin: 'agy', tools: true, mark: 'antigravity',
    good: 'Long files, review, second opinions', alphabet: '.,oO0@',
    // Every step it takes comes past the room first, through a hook in the folder it is lent.
    spawn: (i, dir) => ({
      args: [...agyArgs(dir, i.access), ...agyChoice(i.model, i.effort), ...(i.session ? ['--conversation', i.session] : [])],
      extra: agyFiles(dir, { way: agyHow(), access: i.access, hands: i.hands, hook: i.hook, always: i.always, timeout: HANDS_TIMEOUT }),
      ...(agyHow() === 'key' ? { env: { GEMINI_API_KEY: lastKey } } : {}),
      // A prompt as an argument would not fit a whole room on Windows; on stdin it is one message.
      stdin: JSON.stringify({ event: 'user', message: { content: prompt(i) } }) + '\n',
      parser: antigravity(!!i.session),
    }),
  },
  {
    id: 'gemini', name: 'Gemini CLI', short: 'Gemini', maker: 'Google', via: 'cli', bin: 'gemini', tools: true, mark: 'gemini',
    good: 'For a Gemini API key or Enterprise sign in; personal accounts use Antigravity', alphabet: '.,oO0@',
    spawn: (i, file) => ({
      args: [
        '-o', 'stream-json', '--skip-trust', '-p', 'Respond to the request above.',
        '--approval-mode', { plan: 'plan', ask: 'default', workspace: 'auto_edit', full: 'yolo' }[i.access],
        ...(i.only ? ['-e', 'none'] : []),
        ...(i.model ? ['-m', i.model] : []),
      ],
      ...geminiHands(i, file),
      stdin: prompt(i),
      parser: gemini(),
    }),
  },
  {
    id: 'kimi', name: 'Kimi Code', short: 'Kimi', maker: 'Moonshot AI', via: 'cli', bin: 'kimi', tools: true, mark: 'kimi',
    good: 'Long tasks in a large codebase, front ends', alphabet: '.:oO@',
    spawn: (i) => byAcp('kimi', 'Kimi Code', KIMI, i, ['acp'], KIMI_ENV),
  },
  {
    id: 'devin', name: 'Devin', short: 'Devin', maker: 'Cognition', via: 'cli', bin: 'devin', tools: true, mark: 'devin',
    good: 'Working through a task by itself from start to finish', alphabet: '.-+=#',
    // The model is one of the session's options; on the command line it counts for new sessions only.
    spawn: (i) => byAcp('devin', 'Devin', DEVIN, i, ['acp']),
  },
  {
    // Devin's own tool, relaying to Devin's computers: the same install and sign in, billed to the
    // Devin account, working on the repository Devin cloned and never on this computer.
    id: 'devin-cloud', name: 'Devin Cloud', short: 'Devin Cloud', maker: 'Cognition', via: 'cli', bin: 'devin', cloud: 'devin', tools: true, mark: 'devin',
    good: 'Long tasks by itself on its own computer in the cloud, on your GitHub repo', alphabet: '.-+=#',
    spawn: (i) => byAcp('devin-cloud', 'Devin Cloud', DEVIN_CLOUD, i, ['acp', '--cloud']),
  },
  {
    id: 'qwen', name: 'Qwen Code', short: 'Qwen', maker: 'Alibaba Cloud', via: 'cli', bin: 'qwen', tools: true, mark: 'qwen',
    good: 'Code in many languages, a second pair of eyes', alphabet: '.:+xX#',
    begin: qwenProgram, spawn: qwenSpec,
  },
  {
    id: 'muse', name: 'Muse Code', short: 'Muse', maker: 'Meta', via: 'cli', bin: 'muse', tools: true, mark: 'muse',
    good: 'Large changes across a project', alphabet: '.~:=%M',
    spawn: (i) => ({ args: museArgs(i.access), env: MUSE_ENV, ...muse({ prompt: prompt(i), cwd: i.cwd, access: i.access, rules: i.rules, session: i.session, hands: i.hands, timeout: HANDS_TIMEOUT, model: i.model, effort: i.effort }) }),
  },
  { id: 'ollama', name: 'Ollama', short: 'Ollama', maker: 'On this computer', via: 'local', bin: 'ollama', provider: 'ollama', tools: true, mark: 'local', good: 'Private and free, never leaves the machine', alphabet: '.:;il!IH#' },
  { id: 'lmstudio', name: 'LM Studio', short: 'LM Studio', maker: 'On this computer', via: 'local', bin: 'lms', provider: 'lmstudio', tools: true, mark: 'lmstudio', good: 'Any model you load in LM Studio, served locally', alphabet: '.-=≡#' },
  { id: 'llamacpp', name: 'llama.cpp', short: 'llama.cpp', maker: 'On this computer', via: 'local', bin: 'llama-server', provider: 'llamacpp', tools: true, mark: 'llamacpp', good: 'A llama-server on port 8080, or any server that speaks the OpenAI API there', alphabet: '.,:;+*' },
  { id: 'claude-api', name: 'Claude API', short: 'Claude API', maker: 'Anthropic', via: 'api', key: 'anthropic', tools: true, mark: 'claude', good: 'Pay per token, with prompt caching', alphabet: '.:-=+*#%@' },
  { id: 'openai-api', name: 'OpenAI API', short: 'GPT', maker: 'OpenAI', via: 'api', key: 'openai', tools: true, mark: 'openai', good: 'Pay per token', alphabet: '.-01' },
  { id: 'grok-api', name: 'xAI API', short: 'Grok API', maker: 'SpaceXSI (xAI)', via: 'api', key: 'xai', tools: true, mark: 'grok', good: 'Pay per token', alphabet: '.:/\\|X#' },
  { id: 'gemini-api', name: 'Gemini API', short: 'Gemini API', maker: 'Google', via: 'api', key: 'google', tools: true, mark: 'gemini', good: 'Pay per token, generous free tier', alphabet: '.,oO0@' },
  { id: 'openrouter', name: 'OpenRouter', short: 'Router', maker: 'Any model', via: 'api', key: 'openrouter', tools: true, mark: 'openrouter', good: 'Hundreds of models behind one key', alphabet: '.:+*#' },
]

// Connectors the person added, rebuilt whenever settings change.
let custom: Def[] = []
// Further logins for Claude Code and Codex, each the same tool started with its own config folder.
let accounts: Def[] = []

export function useAccounts(list: Account[] = []) {
  accounts = list.filter((a) => a.id && a.dir && (a.kind === 'claude' || a.kind === 'codex')).map((a) => {
    const base = CATALOG.find((d) => d.id === a.kind)!
    return {
      ...base, id: a.id, kin: a.kind, home: a.dir, label: a.name,
      name: `${base.name} · ${a.name}`, short: `${base.short} ${a.name}`,
      spawn: (i: Input, file: string) => { const s = base.spawn!(i, file); return { ...s, env: { ...s.env, [HOME_VAR[a.kind]]: a.dir } } },
    }
  })
  for (const a of list) try { share(a.kind, a.dir) } catch {}
}

// The tool an agent runs: an account's id names its own login, but it is Claude Code or Codex.
export const kindOf = (id: string) => def(id)?.kin ?? id
// The config folder an agent's tool uses: an account's own, or the tool's usual one.
export const homeOf = (id: string) => def(id)?.home ?? (id === 'claude' || id === 'codex' ? mainHome(id) : '')

// A command line split like a shell would, keeping quoted parts together.
export function words(s: string) {
  const out: string[] = []
  // Inside double quotes only \" and \\ are escapes, so C:\Program Files\tool.exe survives.
  for (const m of s.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) out.push(m[1] !== undefined ? m[1].replace(/\\(["\\])/g, '$1') : (m[2] ?? m[3]))
  return out
}

function fromConnector(c: Connector): Def {
  const base = { id: c.id, name: c.name, short: c.name, maker: 'Your connector', tools: true, mark: logoOf(c), good: c.good || 'Added by you', alphabet: '.:+*#' }
  if (c.kind !== 'cli') {
    PROVIDERS[`conn:${c.id}`] = { base: (c.base ?? '').replace(/\/+$/, ''), style: c.kind, prefer: c.model ? new RegExp(`^${c.model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : /./ }
    return { ...base, via: 'api', key: `conn:${c.id}`, provider: `conn:${c.id}` }
  }
  const [bin = '', ...fixed] = words(c.command ?? '')
  // Asked for its events, OpenCode also says which commands ran and what changed, not only words.
  const events = bin === 'opencode' && c.output !== 'stream-json' && [...fixed, ...words(c.args ?? '')].includes('run')
  return {
    ...base, via: 'cli', bin,
    // {prompt} is the whole request, {file} a temporary file holding it, {model}, {effort} and {cwd} as named.
    // Without {prompt} or {file} the request goes to the agent on standard input.
    spawn: (i, file) => {
      if (i.only && bin === 'opencode') return opencodeOut(i, i.model ?? c.model)
      const full = prompt(i)
      const template = [...fixed, ...words(c.args ?? '')]
      const inline = template.some((a) => a.includes('{prompt}') || a.includes('{file}'))
      // A command line can't carry a whole room on Windows, or a newline through a .cmd shim, so
      // a long or multi-line request goes in the file and the argument points at it.
      const viaFile = template.some((a) => a.includes('{prompt}')) && (full.length > 7000 || (process.platform === 'win32' && /\n/.test(full)))
      const text = viaFile ? `Read the full request in ${file} and do what it asks.` : full
      const model = i.model ?? c.model ?? ''
      const effort = i.effort ?? ''
      const vals: Record<string, string> = { prompt: text, file, model, cwd: i.cwd, effort }
      const args: string[] = []
      for (const [n, a] of template.entries()) {
        // A flag whose value would be an empty {model} or {effort} goes too, rather than eat the next flag.
        if ((a === '{model}' && !model) || (a === '{effort}' && !effort)) { if (args.length && /^-/.test(template[n - 1] ?? '')) args.pop(); continue }
        const v = a.replace(/\{(prompt|file|model|effort|cwd)\}/g, (_m, k: string) => vals[k])
        if (v !== '' && !/^-[\w-]+=$/.test(v)) args.push(v)
      }
      if (events) args.splice(args.indexOf('run') + 1, 0,
        ...(template.some((a) => a.startsWith('--format')) ? [] : ['--format', 'json']),
        ...(template.some((a) => /^--(print-logs|log-level)/.test(a)) ? [] : OPENCODE_LOGS))
      return { args, stdin: inline ? '' : full, file: viaFile || template.some((a) => a.includes('{file}')) ? full : undefined, parser: c.output === 'stream-json' ? claudeLike() : events ? opencode() : textOut() }
    },
  }
}

// A connector's extra headers live in the keychain beside its key, since they often hold one.
function wear(d: Def, keys: Record<string, string>) {
  if (!d.key?.startsWith('conn:') || !PROVIDERS[d.key]) return
  PROVIDERS[d.key].extra = parseHeaders(keys[`${d.key}:headers`])
}

const connModels = new Map<string, string>()

export function useConnectors(list: Connector[] = []) {
  for (const k of Object.keys(PROVIDERS)) if (k.startsWith('conn:')) delete PROVIDERS[k]
  connModels.clear()
  for (const c of list) if (c.kind !== 'cli' && c.model?.trim()) connModels.set(c.id, c.model.trim())
  custom = list.filter((c) => c.id && c.name).map(fromConnector)
}

const all = () => [...CATALOG, ...accounts, ...custom]

export const def = (id: string) => all().find((d) => d.id === id)

async function locate(bin: string) {
  const path = bin.replace(/^~(?=[\\/]|$)/, homedir())
  if (isAbsolute(path)) return runnable(path) ? path : ''
  // The app's own working folder means nothing to the person, so ./tools/agent starts from home.
  if (/[\\/]/.test(path)) return runnable(resolve(homedir(), path)) ? resolve(homedir(), path) : ''
  return /^[\w.@+-]+$/.test(path) ? which(path) : ''
}

const paths = new Map<string, string>()

// One login is one agent. An account signed in to a login already listed is named by that one
// instead; the tool's usual login is listed first, then accounts in the order they were added. An
// agent the person turned off neither hides another nor is hidden.
export function oneEach(list: AgentInfo[], logins: Map<string, Who>, off: string[] = []) {
  const out: AgentInfo[] = []
  for (const a of list) {
    const who = off.includes(a.id) ? undefined : logins.get(a.id)
    const first = who && out.find((b) => (b.kin ?? b.id) === (a.kin ?? a.id) && !off.includes(b.id) && sameLogin(logins.get(b.id), who))
    if (first) first.also = [...(first.also ?? []), a.id]
    else out.push(a)
  }
  return out
}

export async function detect(keys: Record<string, string>, models: Record<string, string>, health: Record<string, string>, off: string[] = []): Promise<AgentInfo[]> {
  const logins = new Map<string, Who>()
  // Google moved everyone but paid API key and Enterprise users to Antigravity, so Gemini CLI is
  // only listed where it is already installed.
  return Promise.all(
    all().map(async (d): Promise<AgentInfo> => {
      const base = { ...d, spawn: undefined, begin: undefined, key: undefined, home: undefined, label: undefined, model: models[d.id], note: health[d.id], ...(sellsMany(d.id) ? { many: true } : {}) }
      if (d.via === 'cli') {
        // One broken install shows as not found rather than hiding every other agent with it.
        const path = await locate(d.bin!).catch(() => '')
        if (!path) { paths.delete(d.id); return { ...base, found: false, ready: false } }
        // The agents Wolfpack knows have to start, not just be there. A connector is the person's
        // own command, which may not know --version, so being runnable is enough for it.
        const started = d.maker === 'Your connector' ? { ok: true, version: await version(path).catch(() => '') } : await probe(path)
        if (!started.ok) {
          paths.delete(d.id)
          return { ...base, found: false, ready: false, note: `There is a ${d.bin} at ${path}, but it does not start. Install ${d.name} again, then check again.` }
        }
        paths.set(d.id, path)
        if (d.kin && d.home) {
          const l = await login({ kind: d.kin as 'claude' | 'codex', dir: d.home }, path).catch(() => ({ signedIn: false } as Login))
          const account = { name: d.label ?? d.id, email: l.email, plan: l.plan }
          if (!l.signedIn) return { ...base, found: true, ready: false, version: started.version || undefined, account, note: 'is not signed in yet' }
          if (l.who) logins.set(d.id, l.who)
          return { ...base, found: true, ready: true, version: started.version || undefined, account }
        }
        // The tool's usual login says whose it is and on which plan, where that is on disk. Without
        // one the tool is asked, since it may well run on a key.
        if (d.id === 'claude' || d.id === 'codex') {
          const l = await login({ kind: d.id, dir: mainHome(d.id) }, path).catch(() => ({ signedIn: false } as Login))
          if (!l.signedIn && (await nobodyIn(d.id, path))) return { ...base, found: true, ready: false, version: started.version || undefined, note: 'is not signed in yet' }
          if (l.signedIn && l.who) logins.set(d.id, l.who)
          return { ...base, found: true, ready: true, version: started.version || undefined, account: l.signedIn ? { name: '', email: l.email, plan: l.plan } : undefined }
        }
        if (d.id === 'antigravity') {
          const agy = { ...base, found: true, version: started.version || undefined }
          if (agyOld(started.version)) return { ...agy, ready: false, note: `Wolfpack works with Antigravity ${AGY_MIN} or newer. Run agy update in a terminal, then check again.` }
          const s = await agyState(keys)
          return s.way ? { ...agy, ready: true, ...(s.way === 'login' ? { account: { name: '', email: s.email } } : {}) } : { ...agy, ready: false, note: AGY_NEEDS }
        }
        const known = { ...base, found: true, version: started.version || undefined }
        if (FACTS[d.id]) {
          // The version is the tool's, which may be another agent's too.
          const wrong = wrongVersion(d.id, (d.cloud && def(d.cloud)?.name) || d.name, started.version)
          if (wrong) return { ...known, ready: false, note: wrong }
          if (!(await signedIn(d.id, path).catch(() => ({ signedIn: false }))).signedIn) return { ...known, ready: false, note: 'is not signed in yet' }
        }
        return { ...known, ready: true }
      }
      if (d.via === 'local') {
        const [list, setup] = await Promise.all([listModels(providerOf(d), '').catch(() => null), localSetup(d.id, d.bin!)])
        const chatty = (list ?? []).filter((m) => !/embed/i.test(m))
        setup.running = !!list
        return { ...base, found: setup.installed || !!list, ready: chatty.length > 0, models: chatty, model: models[d.id] || chatty[0], setup }
      }
      // A connector may point at a server that needs no key, such as vLLM on this computer.
      const key = keys[d.key!]
      const mine = d.key!.startsWith('conn:')
      // The model typed into the connector is the one used, unless another was picked since.
      return { ...base, model: base.model || connModels.get(d.id) || undefined, found: mine || !!key, ready: mine || !!key }
    }),
  ).then((list) => oneEach(list.filter((a) => a.id !== 'gemini' || a.found), logins, off))
}

// What Claude Code's --model takes: its short names follow the newest of each line, the full ids
// pin a version. Anything else typed in the field is passed through as is.
const CLAUDE_MODELS = ['fable', 'opus', 'sonnet', 'haiku', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5']

// What Claude Code itself said it has. It tells every program that drives it, in answer to the
// first line it is sent and before any message, so asking uses none of the plan.
let claudeSaid: ModelEntry[] = []
export function claudeModels(said = claudeSaid): ModelEntry[] {
  const own = CLAUDE_MODELS.map((id) => said.find((m) => m.id === id) ?? { id })
  // The short names stand first, then versions, those this list does not know yet before the rest.
  return [...own.filter((m) => !m.id.startsWith('claude-')), ...said.filter((m) => !CLAUDE_MODELS.includes(m.id)), ...own.filter((m) => m.id.startsWith('claude-'))]
}

// Its rows are the short names, each with the version it stands for now, and that version is the
// model. A row for a larger window of the same model is not one of its own.
export function readClaudeModels(rows: unknown): ModelEntry[] {
  const out = new Map<string, ModelEntry>()
  for (const r of Array.isArray(rows) ? rows : []) {
    const value = String(r?.value ?? ''), full = String(r?.resolvedModel ?? value)
    const id = full.replace(/-\d{8}$/, '')
    if (/\[/.test(value + full) || !/^claude-[a-z]+-\d[\w.-]*$/.test(id)) continue
    // Its line starts with the version again, which the name already says. The first row, the one
    // for no choice, says nothing of the model.
    const says = value === 'default' ? '' : String(r?.description ?? '').split(/\s+·\s+/).filter((p, i) => i || !/^\w+ \d+(\.\d+)*\b/.test(p)).join(' · ').trim()
    const m = out.get(id) ?? { id }
    if (says && !m.says) m.says = says
    const other = value === 'default' ? '' : value
    if (other !== id) m.as = [...(m.as ?? []), other]
    out.set(id, m)
  }
  return [...out.values()]
}

// folder: an empty one that is always the same, since Claude Code keeps a note of every folder it
// was started in. Nobody's hooks or servers are started along with it.
async function askClaude(folder: string, home?: string): Promise<ModelEntry[]> {
  const path = paths.get('claude') ?? (await locate('claude'))
  if (!path) return []
  mkdirSync(folder, { recursive: true })
  const quiet = join(folder, 'quiet.json')
  writeFileSync(quiet, JSON.stringify({ disableAllHooks: true }))
  const child = launch(path, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--no-session-persistence', '--settings', quiet],
    { cwd: folder, env: await env(home ? { [HOME_VAR.claude]: home } : {}), stdio: ['pipe', 'pipe', 'ignore'] })
  const rows = await new Promise<unknown>((done) => {
    const late = setTimeout(() => done(null), 30_000)
    const end = (v: unknown) => { clearTimeout(late); done(v) }
    child.on('error', () => end(null))
    child.on('close', () => end(null))
    child.stdin?.on('error', () => {})
    createInterface({ input: child.stdout! }).on('line', (raw) => {
      if (!raw.includes('control_response')) return
      try { const m = JSON.parse(raw); if (m.type === 'control_response') end(m.response?.response?.models) } catch {}
    })
    child.stdin?.write(JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }) + '\n')
  })
  stop(child)
  const said = readClaudeModels(rows)
  if (said.length) claudeSaid = said
  return said
}

// Gemini CLI has no command that lists models; these are the ones it accepts by name, newest first.
const GEMINI_MODELS = ['auto-gemini-3', 'gemini-3.1-pro-preview', 'gemini-3-pro-preview', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-3.1-flash-lite']

// Antigravity runs on the person's Google account or on a Gemini API key, whichever they picked. A
// key saved here for Google's API is never put to work for it without that.
let agyChosen: AgyWay | undefined
export function useAntigravity(way?: AgyWay) { agyChosen = way }
const agyKey = (keys: Record<string, string>) => keys.google || process.env.GEMINI_API_KEY || ''
// The key the last agent check saw, so the model list can be read with it.
let lastKey = ''
const agyHow = (): AgyWay => agyChosen ?? (agyKeyMode() && lastKey ? 'key' : 'login')
const agyBin = async () => paths.get('antigravity') ?? (await locate('agy').catch(() => ''))
async function agyLogin() {
  const path = await agyBin()
  const { ok, out } = path ? await probe(path, 10000, [...agyAs('login'), 'login', '--status']) : { ok: false, out: '' }
  return readAgyLogin(ok, out)
}
export async function agyState(keys: Record<string, string>): Promise<AgyState> {
  lastKey = agyKey(keys)
  const s = { ...(await agyLogin()), key: !!lastKey, chosen: agyChosen }
  return { ...s, way: agyWay({ ...s, theirs: agyKeyMode() }) }
}
// Its own sign in, which opens the page in the browser and ends once the person is done there.
export const agyDoor = (): Door => ({ id: 'antigravity', args: [...agyAs('login'), 'login'], login: agyLogin })
// What the plan has left, as agy itself says. A key has no plan.
export async function agyUsage() {
  const path = await agyBin()
  if (!path || agyHow() !== 'login') return null
  return probe(path, 20000, [...agyAs('login'), 'usage', '--json'])
}

// `agy models` prints one model a line: its id, a tab, then the name it shows. A model offered
// at several efforts comes as one id per effort (gemini-3.8-flash-high); agy also takes the bare
// id with --effort, so the list shows each model once and effort is picked beside it.
const LEVEL = /-(minimal|low|medium|high|xhigh|max)$/
const agyEfforts = new Map<string, string[]>()
async function antigravityModels() {
  const path = await agyBin()
  if (!path) return []
  return learnAgyModels(await capture(path, [...agyAs(agyHow()), 'models'], 15000, await env(agyHow() === 'key' ? { GEMINI_API_KEY: lastKey } : {})))
}

export function learnAgyModels(out: string) {
  const ids = [...out.matchAll(/^([\w.:/-]+)\t/gm)].map((m) => m[1])
  const bases: string[] = []
  agyEfforts.clear()
  for (const id of ids) {
    const level = id.match(LEVEL)?.[1]
    const base = level ? id.slice(0, -level.length - 1) : id
    if (!bases.includes(base)) bases.push(base)
    if (level) agyEfforts.set(base, [...(agyEfforts.get(base) ?? []), level])
  }
  return bases
}

// The model and effort agy is started with. An id saved with its effort in it still works, and an
// effort the model has no setting for is left out, since agy refuses the whole run over it.
export function agyChoice(model?: string, effort?: string): string[] {
  if (!model) return []
  const level = model.match(LEVEL)?.[1]
  const base = level && agyEfforts.has(model.slice(0, -level.length - 1)) ? model.slice(0, -level.length - 1) : model
  const levels = agyEfforts.get(base) ?? []
  const want = effort && levels.includes(effort) ? effort : base !== model ? level : undefined
  return want ? ['--model', base, '--effort', want] : ['--model', model]
}

// Codex keeps the models this account may pick in its own cache, in the order its picker shows
// them, each with the reasoning efforts it takes.
type CodexModel = { slug?: string; description?: string; visibility?: string; priority?: number; supported_reasoning_levels?: { effort?: string }[] }
// An account reads its own cache, or the main login's until it has one.
function codexCache(home?: string): CodexModel[] {
  try {
    const own = home && join(home, 'models_cache.json')
    const file = own && existsSync(own) ? own : join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json')
    const list: CodexModel[] = JSON.parse(readFileSync(file, 'utf8')).models ?? []
    return list.filter((m) => m.slug && m.visibility !== 'hide').sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
  } catch {
    return []
  }
}
function codexModels(home?: string): ModelEntry[] {
  const list = codexCache(home), usual = codexDefault(list, home)
  return list.map((m) => ({ id: m.slug!, ...(m.description ? { says: m.description } : {}), ...(m === usual ? { as: [''] } : {}) }))
}
// The model Codex runs when none is picked: the one in its config, else the first it lists.
function codexDefault(list: CodexModel[], home?: string) {
  try {
    const conf = readFileSync(join(home || process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8')
    // Only the top of the file, before the first [table], holds the model Codex starts with.
    const top = conf.split(/^\s*\[/m)[0]
    const slug = top.match(/^\s*model\s*=\s*["']([^"']+)["']/m)?.[1]
    const m = slug && list.find((x) => x.slug === slug)
    if (m) return m
    if (slug) return undefined
  } catch {}
  return list[0]
}
// A level the model does not list is left out rather than failing the turn; with no cache to ask,
// Codex is trusted to judge it.
function codexTakes(model: string | undefined, effort: string, home?: string) {
  const list = codexCache(home)
  const m = model ? list.find((x) => x.slug === model) : codexDefault(list, home)
  return !m?.supported_reasoning_levels?.length || m.supported_reasoning_levels.some((l) => l.effort === effort)
}

// What the person can set as effort for an agent with a given model, in order. Empty when the
// tool or model has no such setting. Claude Code takes the same five levels for every model.
export async function effortsFor(id: string, model?: string): Promise<string[]> {
  const home = def(id)?.home
  id = kindOf(id)
  if (id === 'claude') return ['low', 'medium', 'high', 'xhigh', 'max']
  if (isOpencode(def(id))) return model ? ((await opencodeModels()).efforts.get(model) ?? []) : []
  if (id === 'codex') {
    const list = codexCache(home)
    const m = model ? list.find((x) => x.slug === model) : codexDefault(list, home)
    return (m?.supported_reasoning_levels ?? []).map((l) => l.effort!).filter(Boolean)
  }
  if (LISTS[id]) {
    if (!learned.has(id)) await askList(id)
    const l = learned.get(id)
    return l?.levels.get(model || l.usual || '') ?? []
  }
  if (id === 'antigravity') {
    if (!model) return []
    if (!agyEfforts.size) await antigravityModels()
    const level = model.match(LEVEL)?.[1]
    return agyEfforts.get(model) ?? (level ? agyEfforts.get(model.slice(0, -level.length - 1)) : undefined) ?? []
  }
  return []
}

// Grok prints its models with `grok models`: the default marked with *, the rest with -.
let grokAsked = false
async function grokModels(): Promise<ModelEntry[]> {
  const path = paths.get('grok') ?? (await locate('grok'))
  if (!path) return []
  const out = await capture(path, ['models'], 8000, await env())
  const list = [...out.matchAll(/^\s*([*-])\s+([\w.:/-]+)/gm)].map((m) => ({ id: m[2], ...(m[1] === '*' ? { as: [''] } : {}) }))
  // A model that came since its levels were asked for: they are asked for again when they are needed.
  const known = learned.get('grok'), usual = list.find((m) => m.as)?.id
  if (known && list.some((m) => !known.levels.has(m.id))) { learned.delete('grok'); grokAsked = false }
  else if (known && usual) known.usual = usual
  return list
}
// A level the model does not list is left out, as the one saved can be from another model.
function grokTakes(model: string | undefined, effort: string) {
  const l = learned.get('grok')
  return !!l?.levels.get(model || l.usual || '')?.includes(effort)
}

// OpenCode is added as a connector. It lists its models as provider/model, and `--verbose` follows
// each with a JSON block: its name, its price, the day it came out, and variants, which are the
// efforts it takes. Kept for five minutes.
const isOpencode = (d?: Def) => d?.via === 'cli' && d.bin === 'opencode'
const OPENCODE_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
let opencodeCache = { at: 0, list: [] as string[], efforts: new Map<string, string[]>(), about: new Map<string, ModelEntry>() }
async function opencodeModels(anew = false) {
  if (!anew && Date.now() - opencodeCache.at < 300e3 && opencodeCache.list.length) return opencodeCache
  const path = paths.get('my-opencode') ?? (await locate('opencode').catch(() => ''))
  if (!path) return opencodeCache
  const e = await env()
  const plain = await capture(path, ['models'], 15000, e)
  const { ids, efforts, about } = readOpencodeModels(await capture(path, ['models', '--verbose'], 20000, e))
  const list = plain.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w.-]+\/\S+$/.test(l))
  opencodeCache = { at: Date.now(), list: list.length ? list : ids, efforts, about }
  return opencodeCache
}

export function readOpencodeModels(out: string) {
  const lines = out.split(/\r?\n/)
  const efforts = new Map<string, string[]>()
  const about = new Map<string, ModelEntry>()
  const ids: string[] = []
  const rank = (level: string) => OPENCODE_LEVELS.indexOf(level) + 1 || 99
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([\w.-]+\/\S+)\s*$/)
    if (!m || lines[i + 1]?.trim() !== '{') continue
    let depth = 0
    let j = i + 1
    const block: string[] = []
    for (; j < lines.length; j++) {
      block.push(lines[j])
      depth += (lines[j].match(/\{/g) ?? []).length - (lines[j].match(/\}/g) ?? []).length
      if (depth <= 0) break
    }
    try {
      const meta = JSON.parse(block.join('\n')) as { id?: string; providerID?: string; name?: string; status?: string; release_date?: string; cost?: { input?: number; output?: number }; variants?: Record<string, unknown> }
      const id = meta.providerID && meta.id ? `${meta.providerID}/${meta.id}` : m[1]
      if (!ids.includes(id)) ids.push(id)
      // No price means free only where models are sold one by one; a provider on a plan has none either.
      const set = id.split('/')[0]
      const free = meta.status !== 'deprecated' && (/[:/-]free$/.test(id) || (/^(opencode|openrouter)$/.test(set) && meta.cost?.input === 0 && meta.cost.output === 0))
      const paid = !free && ((meta.cost?.input ?? 0) > 0 || (meta.cost?.output ?? 0) > 0)
      about.set(id, { id, set, ...(meta.name ? { name: meta.name.replace(/\s*\(?free\)?$/i, '') } : {}), ...(free ? { free } : {}), ...(paid ? { paid } : {}), ...(/^\d{4}-\d\d-\d\d$/.test(meta.release_date ?? '') ? { released: meta.release_date } : {}) })
      const levels = Object.keys(meta.variants ?? {})
      if (levels.length) efforts.set(id, levels.sort((a, b) => rank(a) - rank(b)))
    } catch {}
    i = j
  }
  return { ids, efforts, about }
}

const bare = (ids: string[], set?: string): ModelEntry[] => ids.map((id) => ({ id, ...(set ? { set } : {}) }))

// What the person may pick from, with what its tool calls each model. An agent that sells many makers'
// models offers only the free ones unless paid ones are allowed for it (Settings.paid).
export async function offeredFor(id: string, keys: Record<string, string>, paid = false): Promise<ModelEntry[]> {
  const list = await listedFor(id, keys)
  return sellsMany(id) && !paid ? list.filter((m) => !m.paid) : list
}
export const modelsFor = async (id: string, keys: Record<string, string>, paid = false) => (await offeredFor(id, keys, paid)).map((m) => m.id)

// What each agent that sells many said its models cost, from the last time its list was read: free,
// or paid where the list names a price. A model it gave no price for is not in here.
const prices = new Map<string, Map<string, 'free' | 'paid'>>()
// Reads an agent's list once where its prices are not known yet, as after a start, so a turn is held
// to them from the first. A list that does not come within a few seconds leaves the turn as it is.
export async function knowPrices(id: string, keys: Record<string, string>) {
  if (!sellsMany(id) || prices.has(id)) return
  await Promise.race([listedFor(id, keys).catch(() => []), new Promise((r) => setTimeout(r, 8000))])
}
// For tests: as after a start.
export const forgetPrices = () => prices.clear()

// The model a turn runs on, held to what the person allows. Where an agent sells many makers' models
// and paid ones are not allowed, a model its list prices above nothing is swapped for a free one:
// OpenRouter's own free router there, else the first free model of the same agent. instead names what
// was swapped out. OpenRouter's own default is its paid auto router, so there the default is the free
// one too. A model without a known price, and another tool's own default, are left as they are.
export function fitModel(id: string, model: string, paid: boolean): { model: string; instead?: string } {
  if (paid || !sellsMany(id)) return { model }
  const d = def(id)
  const router = !!d && d.via !== 'cli' && /openrouter/.test(PROVIDERS[providerOf(d)]?.base ?? '')
  if (!model) return { model: router ? 'openrouter/free' : '' }
  if (/[:/-]free$/.test(model) || prices.get(id)?.get(model) !== 'paid') return { model }
  const free = router ? 'openrouter/free' : [...(prices.get(id) ?? [])].find(([, p]) => p === 'free')?.[0] ?? ''
  return { model: free, instead: model }
}

// The models an agent has, as it lists them itself. ask: a folder to start a tool in that has to be
// asked, which takes a moment; without one its list can be what is known already.
export async function listedFor(id: string, keys: Record<string, string>, ask?: string): Promise<ModelEntry[]> {
  const list = await listOf(id, keys, ask)
  if (sellsMany(id) && list.length) prices.set(id, new Map(list.flatMap((m): [string, 'free' | 'paid'][] => (m.free ? [[m.id, 'free']] : m.paid ? [[m.id, 'paid']] : []))))
  return list
}
async function listOf(id: string, keys: Record<string, string>, ask?: string): Promise<ModelEntry[]> {
  const d = def(id)
  if (isOpencode(d)) { const { list, about } = await opencodeModels(!!ask); return list.map((m) => about.get(m) ?? { id: m, set: m.split('/')[0] }) }
  if (d && kindOf(d.id) === 'claude') {
    if (!ask) return claudeModels()
    const said = await askClaude(ask, d.home).catch(() => [])
    return said.length ? said : bare(CLAUDE_MODELS, 'built in')
  }
  if (d && kindOf(d.id) === 'codex') return codexModels(d.home)
  if (d?.id === 'grok') return grokModels()
  if (d?.id === 'gemini') return bare(GEMINI_MODELS)
  if (d?.id === 'antigravity') return bare(await antigravityModels())
  if (d && LISTS[d.id]) {
    if (ask || !learned.get(d.id)?.models.length) await askList(d.id, ask)
    return learned.get(d.id)?.models ?? []
  }
  if (!d || d.via === 'cli') return []
  wear(d, keys)
  const all = await catalogue(providerOf(d), keys[d.key!] ?? '')
  return d.via === 'local' ? all.filter((m) => !/embed/i.test(m.id)) : all
}

// Whether an agent is a door to models of many makers, where only what costs nothing is news.
export function sellsMany(id: string) {
  const d = def(id)
  return isOpencode(d) || (!!d && d.via !== 'cli' && /openrouter|kilo\.ai/.test(PROVIDERS[providerOf(d)]?.base ?? ''))
}
// Whether what an agent has comes from outside. What runs on a server of their own, the person put there.
export function fromOutside(id: string) {
  const d = def(id)
  return !!d && d.via !== 'local' && (d.via === 'cli' || /^https:/.test(PROVIDERS[providerOf(d)]?.base ?? ''))
}

// Claude Code says in its output how much of the login's plan windows is used. It is about the
// login and not the turn, so it goes to whoever keeps the limits.
let onPlan: (id: string, windows: PlanWindow[]) => void = () => {}
export function listenPlan(fn: typeof onPlan) { onPlan = fn }

// A crash can strand a prompt or a hook token before the turn's finally runs. Match our exact
// names and keep the file on any doubt about its owner, including a reused or inaccessible PID.
export async function sweepTurns() {
  const dir = tmpdir()
  const warn = (e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') console.warn('Could not clean up temporary turn files', e.code)
  }
  const entries = await readdir(dir, { withFileTypes: true }).catch((e) => { warn(e); return [] })
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const match = /^wolfpack-([1-9]\d{0,9})-\d{13}-[a-z0-9]{6}\.(?:txt|(?:mcp|settings|gemini)\.json)$/.exec(entry.name)
    if (!match) continue
    try { process.kill(Number(match[1]), 0) } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ESRCH') await unlink(join(dir, entry.name)).catch(warn)
    }
  }
}

export function run(id: string, input: Input, keys: Record<string, string>, onUpdate: (u: Update) => void): Running {
  const d = def(id)
  if (!d) return { done: Promise.resolve(failed(`Unknown agent ${id}`)), stop() {} }
  if (d.via !== 'cli') {
    const provider = providerOf(d)
    const ctl = new AbortController()
    const t0 = Date.now()
    wear(d, keys)
    const hands = input.bench ? { bench: input.bench, onStep: (s: { working?: string; acts?: Act[] }) => onUpdate(s), inbox: input.inbox, rounds: input.limits?.toolCalls, same: input.limits?.failures } : undefined
    if (PROVIDERS[provider]?.style === 'ollama') PROVIDERS[provider].unload = !!input.unload
    const done = chat(provider, keys[d.key ?? ''] ?? '', input.model ?? '', input.system, input.prompt, ctl.signal, (delta) => onUpdate({ delta }), input.history, input.cacheKey, hands)
      .then((r) => ({ text: r.text, acts: r.acts, usage: r.usage, denied: [], ms: Date.now() - t0 }))
      .catch((e: Error & { text?: string; acts?: Act[]; usage?: Usage }) => {
        const error = ctl.signal.aborted ? 'Stopped' : e.message
        // Whatever it wrote and did before failing is kept, as it is for a command line agent.
        return { ...failed(error), text: e.text ?? '', acts: e.acts ?? [], usage: e.usage ?? failed('').usage, limit: limitOf(error) ?? undefined, ms: Date.now() - t0 }
      })
    return { done, stop: () => ctl.abort() }
  }
  // Wolfpack can't hold a command line connector to Plan or Ask; it says so instead of running it.
  if (d.maker === 'Your connector' && d.via === 'cli' && (input.access === 'plan' || input.access === 'ask') && !(input.only && isOpencode(d))) {
    return { done: Promise.resolve(failed(`${d.name} runs with full permissions, so it does not run in ${input.access === 'plan' ? 'Plan' : 'Ask'} mode. Switch the room to Auto to use it.`)), stop() {} }
  }
  // On its own computer nothing can hold it to reading only or wait for the person's yes.
  if (d.cloud && (input.access === 'plan' || input.access === 'ask')) {
    return { done: Promise.resolve(failed(`${d.name} works on its own computer and does not ask before each step, so it does not run in ${input.access === 'plan' ? 'Plan' : 'Ask'} mode. Switch the room to Auto to use it.`)), stop() {} }
  }
  const { name } = d
  let child: ReturnType<typeof launch> | null = null
  let stopped = false
  let halt = () => {}
  const halted = new Promise<void>((ok) => { halt = ok })
  let timedOut = false
  let talk: Talk | undefined
  const release = startTool(d)
  if (!release) return { done: Promise.resolve(failed(`${name} is being updated. Try again when it finishes.`)), stop() {} }
  const done = (async (): Promise<Result> => {
    const t0 = Date.now()
    const path = paths.get(id) || (await locate(d.bin!))
    if (!path) return failed(`${d.name} is not installed on this computer`)
    if (id === 'antigravity') {
      lastKey = agyKey(keys)
      if (agyHow() === 'key' && !lastKey) return failed(AGY_NEEDS)
      if (input.model && !agyEfforts.size) await antigravityModels()
    }
    // The first turn after a start may come before anybody looked at the levels. Once only, so a Grok
    // that does not answer does not hold up each one. Turns that start meanwhile wait for the same answer.
    if (id === 'grok' && input.effort && !learned.has(id) && (!grokAsked || asking.has(id))) {
      grokAsked = true
      await Promise.race([askList(id), halted])
      if (stopped) return failed('Stopped')
    }
    const own = id === 'antigravity' ? agyFolder(input.cacheKey) : undefined
    const file = own?.dir ?? join(tmpdir(), `wolfpack-${process.pid}-${t0}-${Math.random().toString(36).slice(2, 8)}.txt`)
    let spec: Spec | undefined
    // The prompt and the hands token are in these files, so they go however the turn ends.
    try {
      spec = d.spawn!(input, file)
      if (spec.file) writeFileSync(file, spec.file, { mode: 0o600 })
      for (const x of spec.extra ?? []) { mkdirSync(dirname(x.path), { recursive: true, mode: 0o700 }); writeFileSync(x.path, x.text, { mode: 0o600 }) }
      // Stop pressed while the tool was still being found: it never starts.
      if (stopped) return failed('Stopped')
      return await cli(path, spec, t0)
    } finally {
      if (spec?.file) rmSync(file, { force: true })
      for (const x of spec?.extra ?? []) rmSync(x.path, { force: true })
      own?.drop()
    }
  })().finally(release)
  async function cli(path: string, spec: Spec, t0: number): Promise<Result> {
    let proc: ReturnType<typeof launch>
    let runs: Record<string, string | undefined>
    try {
      const base = await env()
      if (stopped) return failed('Stopped')
      runs = { ...base, ...spec.env, ...input.env, ...(input.front ? { PATH: `${input.front}${delimiter}${base.PATH}` } : {}) }
      const from = d!.begin?.(path) ?? { path, args: [] }
      proc = child = launch(from.path, [...from.args, ...spec.args], { cwd: input.cwd, env: runs, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      return failed(`${name} could not start: ${(err as Error).message}`)
    }
    let stderr = ''
    let over = false
    // A tool that logged that it gave up: its words, and the moment of grace before it is ended.
    let why = ''
    let gaveUp = false
    let grace: { at: number; timer: ReturnType<typeof setTimeout> } | undefined
    let rest = ''
    proc.stderr?.setEncoding('utf8').on('data', (s: string) => {
      if (stderr.length < 65536) stderr += s
      if (!spec.parser.logged || over) return
      const whole = (rest + s).split('\n')
      rest = whole.pop()!.slice(-65536)
      for (const l of whole) {
        const told = spec.parser.logged(l)
        if (!told) continue
        why = told.why
        if (told.gaveUp && !grace) grace = { at: Date.now(), timer: setTimeout(() => { gaveUp = true; stop(proc) }, GRACE) }
      }
    })
    proc.stdin?.on('error', () => {})
    // The turn is over when the talk is, whatever the tool ends with after that.
    let through = false
    let going: ReturnType<typeof setTimeout> | undefined
    if (spec.talk) {
      talk = spec.talk
      talk.open({
        send: (o) => { if (proc.stdin?.writable) proc.stdin.write(`${JSON.stringify(o)}\n`) },
        tell: (u) => { if (!over) onUpdate(u) },
        over() { through = true; proc.stdin?.end(); going = setTimeout(() => stop(proc), 2500) },
        env: runs,
      })
    } else proc.stdin?.end(spec.stdin ?? '')
    const lines = createInterface({ input: proc.stdout! })
    lines.on('line', (raw) => {
      if (over) return
      // Words well after it gave up: it goes on after all, say a helper's limit the rest works around.
      if (grace && !gaveUp && Date.now() - grace.at > 1000) { clearTimeout(grace.timer); grace = undefined }
      if (spec.parser.raw) {
        const u = spec.parser.raw(raw)
        if (u) onUpdate(u)
        return
      }
      if (!raw.startsWith('{')) return
      try {
        const u = spec.parser.line(JSON.parse(raw))
        if (u?.plan) { if (kindOf(id) === 'claude') onPlan(id, u.plan) } else if (u) onUpdate(u)
      } catch {}
    })
    const look = () => { const u = over ? null : spec.parser.follow?.(); if (u) onUpdate(u) }
    const watch = spec.parser.follow ? setInterval(look, 400) : undefined
    // A turn runs until it ends or is stopped, unless the person set a time limit.
    const minutes = input.limits?.minutes
    const cap = minutes ? setTimeout(() => { timedOut = true; stop(proc) }, minutes * 60_000) : undefined
    const ended = await new Promise<number | null>((ok) => {
      proc.on('close', ok)
      // A background process the CLI started can hold its output open long after the CLI is done.
      proc.on('exit', (c) => setTimeout(() => ok(c), 2000))
      proc.on('error', (e) => { stderr += String(e); ok(-1) })
    })
    look()
    over = true
    clearInterval(watch)
    clearTimeout(cap)
    clearTimeout(going)
    clearTimeout(grace?.timer)
    spec.talk?.gone()
    const code = through ? 0 : ended
    const turn = spec.parser.turn
    // The CLI's final answer is only its last message. When the turn wrote before that too, keep it all.
    const text = (turn.final && turn.text.trim().endsWith(turn.final.trim()) ? turn.text : turn.final || turn.text).trim()
    // Its log lines are not an explanation to show; why, the words from them, is.
    const said = spec.parser.logged ? stderr.replace(/^timestamp=\S+ level=.*$/gm, '') : stderr
    let error = turn.error
    if (timedOut) error = `${name} was still working after ${minutes} minutes, the limit set in Settings, so Wolfpack stopped it`
    else if (stopped) error = 'Stopped'
    else if (gaveUp) error = why
    // A crash partway through keeps what was written, but it is not a finished answer.
    else if (code !== 0 && !error) error = why || reason(said, name) || `${name} exited with code ${code}`
    else if (spec.talk && !through && !error) error = reason(said, name) || `${name} ended before it was done`
    const limit = (error && limitOf(error)) || (code !== 0 && !text ? limitOf(said) : null)
    return { text, acts: turn.acts.map((a) => located(a, input.cwd)), usage: turn.usage, meter: turn.meter, session: turn.session, model: turn.model ?? input.model, first: turn.first, last: turn.last, quick: turn.quick, unsure: turn.unsure, error, limit: limit ?? undefined, denied: turn.denied, ms: Date.now() - t0 }
  }
  return { done, stop(closing = false) {
    // Give it time to save its session only on a normal first Stop. Quit cannot wait for timers.
    const again = stopped
    stopped = true
    halt()
    if (!child) return
    const it = child
    if (!talk || again) return stop(it)
    talk.stop()
    if (closing) return stop(it)
    setTimeout(() => stop(it), 1500)
  } }
}

// Tools name pictures relative to the folder they ran in; the room needs the whole path.
function located(a: Act, cwd: string): Act {
  if (a.t !== 'tool' || !a.images?.length) return a
  const images = [...new Set(a.images.map((p) => (/^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\') ? p : resolve(cwd || process.cwd(), p))))]
  return { ...a, image: images[0], images }
}

function failed(error: string): Result {
  return { text: '', acts: [], usage: { input: 0, output: 0, cached: 0, cost: 0 }, error, denied: [], ms: 0 }
}

export { PROVIDERS }

// Checks a connector before it is saved: the command is on this computer, or the API answers
// with its list of models.
export async function testConnector(c: Connector, key: string, extra = ''): Promise<{ ok: boolean; note: string; models?: string[] }> {
  if (c.kind === 'cli') {
    const [bin] = words(c.command ?? '')
    const path = bin ? await locate(bin) : ''
    if (!path) return { ok: false, note: `${bin || 'The command'} was not found on this computer` }
    const v = await version(path).catch(() => '')
    return { ok: true, note: `Found at ${path}${v ? `, version ${v}` : ''}` }
  }
  if (!/^https?:\/\//.test(c.base ?? '')) return { ok: false, note: 'The address should start with https:// or http://' }
  const id = `test:${Date.now()}`
  PROVIDERS[id] = { base: c.base!.replace(/\/+$/, ''), style: c.kind, prefer: /./, extra: parseHeaders(extra) }
  try {
    const models = await listModels(id, key)
    return { ok: true, note: models.length ? `Connected, ${models.length} model${models.length > 1 ? 's' : ''}` : 'Connected', models }
  } catch (e) {
    return { ok: false, note: (e as Error).message || 'No answer from that address' }
  } finally {
    delete PROVIDERS[id]
  }
}

// Which of these commands are installed, for offering the ones already on this computer.
export async function installed(bins: string[]) {
  const out: Record<string, boolean> = {}
  await Promise.all(bins.slice(0, 20).map(async (b) => { out[b] = !!(await locate(b)) }))
  return out
}
