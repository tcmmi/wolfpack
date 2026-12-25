import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative, resolve, isAbsolute } from 'node:path'
import type { Access, AgyWay } from '../../shared/types'
import { HOOK_TIMEOUT, privateDir, type Gate } from '../hands'
import { isWin } from '../system'
import { inside, PLAN } from './bench'

// Antigravity, Google's coding agent. Google lets another app start its command line tool, on a
// person's Google account as well as on a Gemini API key (section 6 of its terms at
// antigravity.google/terms, since the end of November 2026). Its login stays its own: Wolfpack
// starts agy and asks agy, and never reads the login or uses it for anything else.

// Before this it knew neither settings for one run nor how to do its own work without a server
// that other windows share, whose steps Wolfpack could not stop.
export const AGY_MIN = '1.6.0'
export const agyOld = (version: string) => !!version && version.localeCompare(AGY_MIN, undefined, { numeric: true }) < 0

// The person's own settings for it, which are only read: an empty provider is the Google account.
export const agySettings = () => join(homedir(), '.gemini', 'antigravity-cli', 'settings.json')
export function agyKeyMode() {
  try { return JSON.parse(readFileSync(agySettings(), 'utf8')).modelProvider === 'gemini' } catch { return false }
}
const provider = (way: AgyWay) => (way === 'key' ? 'gemini' : '')
// Settings for one run, in front of a subcommand, whatever the person's own say.
export const agyAs = (way: AgyWay) => ['--settings', JSON.stringify({ modelProvider: provider(way) })]

// `agy login --status`, which ends well only when somebody is signed in.
export const readAgyLogin = (ok: boolean, out: string) => ({ signedIn: ok, email: ok ? out.match(/\bas ([^\s@]+@[^\s@()]+\w)/)?.[1] : undefined })

// The way it runs: the one the person picked, else the one its own settings name, else the login.
export function agyWay(o: { chosen?: AgyWay; signedIn: boolean; key: boolean; theirs: boolean }): AgyWay | undefined {
  if (o.chosen) return (o.chosen === 'key' ? o.key : o.signedIn) ? o.chosen : undefined
  return o.theirs && o.key ? 'key' : o.signedIn ? 'login' : undefined
}

// What a room lends it lies in a folder that is added to the run: the room's tools, the hook that
// asks the room before each step, and settings for that run alone. Its path stands in the system
// prompt, so an agent gets the same one in a room every time and its cache holds.
const LENT = join(tmpdir(), 'wolfpack-agy')
const inUse = new Set<string>()
export function agyFolder(key: string = randomUUID()) {
  const name = `tools-${createHash('sha256').update(key).digest('hex').slice(0, 16)}`
  let dir = join(LENT, name)
  for (let n = 2; inUse.has(dir); n++) dir = join(LENT, `${name}-${n}`)
  // What a run that broke off left there would lend tools that are gone.
  rmSync(dir, { recursive: true, force: true })
  if (!privateDir(dir)) dir = mkdtempSync(join(tmpdir(), 'wolfpack-agy-'))
  inUse.add(dir)
  return { dir, drop() { inUse.delete(dir); rmSync(dir, { recursive: true, force: true }) } }
}

// agy goes on as if there were no hook when one fails, so the command itself says no when the room
// does not answer. It gives up before agy would.
const SILENT = JSON.stringify({ decision: 'deny', reason: 'Wolfpack did not answer, so this did not run.' })
export function hookCommand(url: string, win = isWin) {
  const curl = `-s -f --noproxy 127.0.0.1 -m ${HOOK_TIMEOUT - 10} --data-binary @-`
  if (win) return `curl.exe ${curl} ${url} || echo ${SILENT}`
  return `curl ${curl} '${url}' 2>/dev/null || wget -q -O - --no-proxy --post-file=/dev/stdin '${url}' 2>/dev/null || echo '${SILENT}'`
}

// always: the tools it is told of from the start. It finds the others by the names it is given.
export function agyFiles(dir: string, o: { way: AgyWay; access: Access; hands?: string; hook?: string; always?: string[]; timeout: number }) {
  const file = (name: string, value: unknown) => ({ path: join(dir, name), text: JSON.stringify(value) })
  return [
    // Its own approval settings give way to the room's mode, which the hook keeps. Ask has no mode
    // of its own there: it is the one it starts in when nothing else is set.
    file('settings.json', { modelProvider: provider(o.way), ...(o.access === 'full' ? {} : { toolPermission: 'request-review' }), ...(o.access === 'ask' ? { agentMode: '' } : {}) }),
    ...(o.hands ? [file(join('.agents', 'mcp_config.json'), { mcpServers: { wolfpack: { serverUrl: o.hands, timeoutSeconds: o.timeout, tools: Object.fromEntries((o.always ?? []).map((t) => [t, { eager: true }])) } } })] : []),
    ...(o.hook ? [file(join('.agents', 'hooks.json'), { wolfpack: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: hookCommand(o.hook), timeout: HOOK_TIMEOUT }] }] } })] : []),
  ]
}

export const agyArgs = (dir: string, access: Access) => [
  // On its own instead of through the server its windows share, where its work would go on after a stop.
  '--no-server', '--settings', join(dir, 'settings.json'),
  '--print=', '--input-format', 'stream-json', '--output-format', 'stream-json',
  ...{ plan: ['--mode', 'plan'], ask: [], workspace: ['--mode', 'accept-edits'], full: ['--dangerously-skip-permissions'] }[access],
  '--add-dir', dir,
]

// What the gate asks the room. Each answers with nothing when it is fine, or throws or says why not.
export type AgyRoom = {
  access: Access
  root: string
  // The tools the room lends.
  held: string[]
  // The room's own check of a command: why it may not run, or null.
  command(line: string, cwd?: string): Promise<string | null>
  // Before a change in the folder, where the room's mode asks. False when the person says no.
  confirm(what: string): Promise<boolean>
  // Before a change outside the folder and before a tool from a server of the person's own.
  outside(what: string, path: string): Promise<unknown>
  connected(tool: string): Promise<unknown>
}

const WRITES = /^(?:write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content|sed_file|notebook_edit)$/
const READS = /^(?:read_file|view_file)$/
// What agy keeps from its model in the folder whatever a hook says. Asking for one of these would
// end the turn on the spot, so the model hears why and goes on.
const KEPT = /^(?:\.git|\.vscode)(?:\/|$)|^(?:\.env(?!\.example$)(?:\.[^/]+)?|\.npmrc|\.netrc|\.pypirc)$/i
// Places outside the folder that hold logins and keys.
export const SECRET = /(?:^|\/)\.(?:ssh|aws|azure|gnupg|kube|docker)\/|(?:^|\/)(?:\.env(?!\.example$)(?:\.[^/]+)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.credentials\.json|credentials(?:\.\w+)?|auth\.json|keys\.json|id_(?:rsa|dsa|ecdsa|ed25519))$/i
// What it puts in front of the name of a tool the room lends it.
const LENDS = 'mcp_wolfpack_'
export const BROWSERS = /browser|playwright|puppeteer|chrome-devtools|claude-in-chrome/i
const browser = (front: string) => `Use the Wolfpack browser instead, so the person sees it: ${front}browser_open and the tools that go with it.`
export const BROWSER = browser('mcp__wolfpack__')
const under = (dir: string, path: string) => { const r = relative(dir, path); return !r.startsWith('..') && !isAbsolute(r) }
const text = (v: unknown) => (typeof v === 'string' ? v : '')

// For agy sent out on its own: what it is lent, the web where it may, and nothing else.
export const agyOnly = (held: string[], web: boolean): Gate => async (tool, args) => {
  const lent = /^call_mcp_tool$/.test(tool) ? args.ServerName === 'wolfpack' : tool.startsWith(LENDS) && held.includes(tool.slice(LENDS.length))
  return lent || (web && /^(?:search_web|read_url_content)$/.test(tool)) ? { yes: true } : { no: `This run has only ${web ? 'the web and ' : ''}the tools Wolfpack lends it${web ? '' : ', and none are needed'}. Go on without that step.` }
}

// Puts the room's mode in front of every step agy takes. agy refuses for good what it would ask a
// person about, and ends the turn there, so in a room nothing is left to that question: a step
// goes ahead, or its model is told why not. Null leaves a step to agy's own rules.
export function agyGate(r: AgyRoom): Gate {
  const yes = { yes: true as const }
  const has = (tool: string) => r.held.includes(tool)
  return async (tool, args, cwd) => {
    if (tool === 'run_command' || (tool === 'manage_task' && args.Action === 'send_input')) {
      const line = text(tool === 'run_command' ? args.CommandLine : args.Input)
      const no = line.trim() ? await r.command(line, cwd) : null
      return no ? { no } : yes
    }
    if (tool === 'ask_question') return { no: has('ask_person') ? `Nobody sees that question. Put it to the person with the tool ${LENDS}ask_person: they get a card, you get the answer.` : 'Nobody is there to ask. Decide yourself and say what you decided.' }
    if (/^ask_(?:custom_)?permission$/.test(tool)) return { no: 'Take the step itself: Wolfpack asks the person where the room wants that.' }

    const lazy = /^(?:call_mcp_tool|list_resources|read_resource)$/.test(tool)
    if (lazy ? args.ServerName === 'wolfpack' : tool.startsWith(LENDS) && has(tool.slice(LENDS.length))) return yes
    if (has('browser_open') && BROWSERS.test(`${tool} ${text(args.ServerName)}`)) return { no: browser(LENDS) }
    if (r.access === 'full') return null
    if (lazy || tool.startsWith('mcp_') || BROWSERS.test(tool)) {
      if (r.access === 'plan') return { no: PLAN }
      if (r.access === 'ask') await r.connected(lazy ? [args.ServerName, args.ToolName].map(text).filter(Boolean).join(' ') : tool.replace(/^mcp_/, ''))
      return yes
    }
    // Code of its own that starts further agents and commands, none of which come past here.
    if (tool === 'run_workflow' || tool === 'swarm') return { no: 'Workflows and swarms do not run in a Wolfpack room, where nobody would see their steps. Use run_command, or hand parts to subagents.' }

    const writes = WRITES.test(tool)
    const named = text(args.Path ?? args.TargetFile ?? args.AbsolutePath)
    if (!named || (!writes && !READS.test(tool))) return null
    // From the room's folder on, so a path in it is known however its letters are cased on Windows.
    const path = resolve(r.root, relative(r.root, resolve(cwd || r.root, named)))
    // Its own notes and what it was lent.
    if (under(join(homedir(), '.gemini', 'antigravity-cli'), path)) return null
    if (under(LENT, path)) return { no: 'That folder is only how Wolfpack lends you its tools. Work in the room\'s folder.' }
    if (writes && r.access === 'plan') return { no: PLAN }
    // Links are followed, so one that points out of the folder counts as outside.
    let here = true
    try { inside(r.root, path) } catch { here = false }
    const shown = (here ? relative(r.root, path) : path).split('\\').join('/')
    if ((here ? KEPT : SECRET).test(shown)) return { no: `Antigravity does not open or change ${shown} for you: files like it hold logins or settings. Do without it, or tell the person what you need from it.` }
    if (!writes) return here ? null : yes
    const what = `${/^write/.test(tool) ? (existsSync(path) ? (args.Append ? 'Add to' : 'Rewrite') : 'Create') : 'Edit'} ${shown}`
    if (!here) await r.outside(what, path)
    else if (r.access !== 'ask') return null
    else if (!(await r.confirm(what))) return { no: `The person declined the change to ${shown}. Ask them what they want instead.` }
    return yes
  }
}
