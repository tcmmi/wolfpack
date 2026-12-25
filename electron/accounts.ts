// More than one login for Claude Code or Codex. Each account is the same CLI with a config folder
// of its own (CLAUDE_CONFIG_DIR, CODEX_HOME) inside Wolfpack's data, so its sign in, sessions and
// limits are its own. It joins the crew as an agent like any other, and when one account reaches
// its limit another account of the same tool carries the very same session on.

import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { Account, AccountKind } from '../shared/types'
import { launch, probe, stop } from './system'

export const HOME_VAR: Record<AccountKind, string> = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' }

// The folder the main login of each tool uses: what the person set for it, or the tool's default.
export const mainHome = (kind: AccountKind) =>
  kind === 'claude' ? process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') : process.env.CODEX_HOME || join(homedir(), '.codex')

export const accountsRoot = (data: string) => join(data, 'accounts')

// A handle that reads well after an @ and never takes an id Wolfpack already uses.
export function accountId(kind: AccountKind, name: string, taken: string[]) {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'account'
  const base = `${kind}-${slug === 'api' ? 'api-account' : slug}`
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}

// What an account shares with the tool's main login, so it works the way the person set the tool
// up: their instructions, settings, skills, agents and commands. Never a credential, a session or
// a history. Folders are linked and follow the main login; files are copied again at each start.
const SHARED: Record<AccountKind, { files: string[]; dirs: string[] }> = {
  claude: { files: ['CLAUDE.md', 'settings.json'], dirs: ['skills', 'agents', 'commands', 'output-styles'] },
  codex: { files: ['config.toml', 'AGENTS.md'], dirs: ['prompts', 'skills'] },
}

const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink() } catch { return false } }

export function share(kind: AccountKind, dir: string) {
  const from = mainHome(kind)
  if (resolve(from) === resolve(dir)) return
  mkdirSync(dir, { recursive: true })
  for (const f of SHARED[kind].files) {
    const src = join(from, f)
    try { if (existsSync(src) && statSync(src).isFile()) copyFileSync(src, join(dir, f)) } catch {}
  }
  for (const d of SHARED[kind].dirs) {
    const src = join(from, d), to = join(dir, d)
    if (!existsSync(src) || existsSync(to) || isLink(to)) continue
    // A junction needs no special rights on Windows; elsewhere a plain link to the folder.
    try { symlinkSync(src, to, process.platform === 'win32' ? 'junction' : 'dir') } catch {}
  }
}

// Removing an account signs it out on this computer: its folder goes, credentials with it. The
// shared folders are links into the main login's own folder, so each is unlinked on its own first
// and nothing they point at is ever touched. Only folders under Wolfpack's accounts folder go.
export function forget(account: Account, data: string) {
  const root = resolve(accountsRoot(data))
  const dir = resolve(account.dir)
  if (!dir.startsWith(root + sep) || dir === root) return
  const unlinkAll = (at: string) => {
    let names: string[] = []
    try { names = readdirSync(at) } catch { return }
    for (const n of names) {
      const p = join(at, n)
      if (isLink(p)) { try { unlinkSync(p) } catch { try { rmSync(p, { force: true }) } catch {} } }
      else { try { if (lstatSync(p).isDirectory()) unlinkAll(p) } catch {} }
    }
  }
  unlinkAll(dir)
  // Only plain files and folders are left now.
  rmSync(dir, { recursive: true, force: true })
}

export type Login = { signedIn: boolean; email?: string; plan?: string; who?: Who }

// Whose login it is, by the provider's own ids. A person can be in several organisations with one
// email, each with a plan of its own, so the organisation counts too. Stays in the main process.
export type Who = { id?: string; email?: string; org?: string }

// Whether two logins are one. Only what is known is compared, and too little known means no.
export function sameLogin(a?: Who, b?: Who) {
  if (!a || !b) return false
  const user = a.id && b.id ? a.id === b.id : !!a.email && a.email === b.email
  return user && (!a.org || !b.org || a.org === b.org)
}

const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
const file = (path: string) => { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null } }

// Claude Code keeps who is signed in beside its folder for the usual login, and inside the folder
// when it was given one.
const profile = (dir: string) => (!process.env.CLAUDE_CONFIG_DIR && resolve(dir) === resolve(mainHome('claude')) ? join(homedir(), '.claude.json') : join(dir, '.claude.json'))

type CodexAuth = { tokens?: { id_token?: string; access_token?: string; account_id?: string }; OPENAI_API_KEY?: string }
const codexWho = (auth: CodexAuth): Who | undefined => {
  if (!auth.tokens?.access_token) return auth.OPENAI_API_KEY ? { id: `key:${createHash('sha256').update(auth.OPENAI_API_KEY).digest('hex')}` } : undefined
  const claims = jwt(auth.tokens.id_token)
  const openai = (claims?.['https://api.openai.com/auth'] ?? {}) as { chatgpt_user_id?: string; user_id?: string; chatgpt_account_id?: string }
  const email = text(claims?.email) ?? text((claims?.['https://api.openai.com/profile'] as { email?: string } | undefined)?.email)
  return { id: text(openai.chatgpt_user_id) ?? text(openai.user_id) ?? text(claims?.sub), email: email?.toLowerCase(), org: text(auth.tokens.account_id) ?? text(openai.chatgpt_account_id) }
}
const claudeWho = (me?: { accountUuid?: string; emailAddress?: string; organizationUuid?: string }): Who | undefined => (me ? { id: text(me.accountUuid), email: text(me.emailAddress)?.toLowerCase(), org: text(me.organizationUuid) } : undefined)

// A mark that tells one login from another and nothing about whose it is, so numbers kept on disk
// are never shown for someone who signed in later. Undefined where the login does not say.
export function loginKey(kind: Account['kind'], dir = mainHome(kind)) {
  const who = kind === 'claude' ? claudeWho(file(profile(dir))?.oauthAccount) : codexWho(file(join(dir, 'auth.json')) ?? {})
  const is = who?.id ?? who?.email
  return is ? createHash('sha256').update(`${kind}:${is}:${who?.org ?? ''}`).digest('hex').slice(0, 16) : undefined
}

// The last answer Claude Code's own usage screen got, which it keeps beside the login it is for.
export function savedUsage(dir = mainHome('claude')): { usage: unknown; at: number } | undefined {
  const me = file(profile(dir))
  const kept = me?.cachedUsageUtilization
  if (!kept?.utilization || typeof kept.fetchedAtMs !== 'number' || !kept.accountUuid || kept.accountUuid !== me.oauthAccount?.accountUuid) return undefined
  return { usage: kept.utilization, at: Math.min(kept.fetchedAtMs, Date.now()) }
}

// Whether an account is signed in, and as whom, from the account's own folder.
export async function login(account: Pick<Account, 'kind' | 'dir'>, bin?: string): Promise<Login> {
  if (account.kind === 'codex') {
    const auth: CodexAuth | null = file(join(account.dir, 'auth.json'))
    if (!auth) return { signedIn: false }
    const claims = jwt(auth.tokens?.id_token)
    const openai = (claims?.['https://api.openai.com/auth'] ?? {}) as { chatgpt_plan_type?: string }
    const plan = openai.chatgpt_plan_type ? title(openai.chatgpt_plan_type) : auth.OPENAI_API_KEY ? 'API key' : undefined
    const email = text(claims?.email) ?? text((claims?.['https://api.openai.com/profile'] as { email?: string } | undefined)?.email)
    return { signedIn: !!(auth.tokens?.access_token || auth.OPENAI_API_KEY), email, plan, who: codexWho(auth) }
  }
  // Claude Code keeps the login in a file on Windows and Linux; on a Mac it is in the keychain,
  // where only the CLI itself can say.
  const creds: { claudeAiOauth?: { accessToken?: string; subscriptionType?: string; rateLimitTier?: string } } | null = file(join(account.dir, '.credentials.json'))
  const me = file(profile(account.dir))?.oauthAccount
  const email = text(me?.emailAddress)
  const who = claudeWho(me)
  const o = creds?.claudeAiOauth
  if (o?.accessToken) return { signedIn: true, email, plan: planOf(o), who }
  if (process.platform === 'darwin' && bin) {
    const s = await claudeSays(bin, resolve(account.dir) === resolve(mainHome('claude')) ? undefined : account.dir)
    if (s) return { signedIn: !!s.loggedIn, email: text(s.email) ?? email, plan: s.subscriptionType ? title(s.subscriptionType) : undefined, who }
  }
  return { signedIn: false }
}

// What Claude Code says of its own login. It ends with 1 when there is none, and says so all the same.
async function claudeSays(bin: string, dir?: string): Promise<{ loggedIn?: boolean; email?: string; subscriptionType?: string } | null> {
  const { out } = await probe(bin, 10000, ['auth', 'status'], dir ? { [HOME_VAR.claude]: dir } : {})
  try { return JSON.parse(out) } catch { return null }
}

// Whether a tool says that nobody is signed in to its usual login. Asked only where there is no login
// on disk: a key, a cloud provider or a keychain is one too, and only the tool knows of those. An
// answer that says neither counts as signed in, since a run would show otherwise.
export async function nobodyIn(kind: AccountKind, bin: string) {
  if (kind === 'claude') return (await claudeSays(bin))?.loggedIn === false
  const { ok, out } = await probe(bin, 10000, ['login', 'status'])
  return !ok && /not (logged|signed) in/i.test(out)
}

// When the login on disk was last written, so a new one can be told from the one already there.
const written = (a: Pick<Account, 'kind' | 'dir'>) => { try { return statSync(join(a.dir, a.kind === 'claude' ? '.credentials.json' : 'auth.json')).mtimeMs } catch { return 0 } }

// Changes when a tool that has more than one login here is signed in again, in a terminal too.
export const loginStamp = (list: Account[]) => {
  const kinds = [...new Set(list.map((a) => a.kind))]
  return [...kinds.map((kind) => ({ kind, dir: mainHome(kind) })), ...list].map(written).join()
}

const title = (s: string) => s.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
const planOf = (o: { subscriptionType?: string; rateLimitTier?: string }) => {
  const tier = String(o.rateLimitTier ?? '')
  return /max_20x/.test(tier) ? 'Max 20x' : /max_5x/.test(tier) ? 'Max 5x' : o.subscriptionType ? title(o.subscriptionType) : undefined
}
function jwt(token?: string): Record<string, unknown> | null {
  try { return JSON.parse(Buffer.from((token ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) } catch { return null }
}

// Signing in happens in Wolfpack: the tool's own login runs with the account's folder, its sign in
// page opens in the browser, and the account is ready the moment the tool has written the login.
// A tool that wants a code pasted back gets it from the person through the same card.
// written: when its login on disk was last written, for a tool that may stay open after that.
// drive: for a tool whose sign in is a page of its own server, which is asked for the link and
// followed from what the tool prints. going says whether the sign in is still waited for.
export type Door = {
  id: string; args: string[]; env?: Record<string, string>; written?: () => number; login: () => Promise<Login>
  drive?: (line: string, to: { say(text: string): void; fail(text: string): void; going(): boolean }) => void
}
export const SIGN_IN: Record<AccountKind, string[]> = { claude: ['auth', 'login'], codex: ['login'] }
// The door to the login a tool uses in a terminal too, for signing in without one.
export function usualDoor(kind: AccountKind, bin?: string): Door {
  const at = { kind, dir: mainHome(kind) }
  return { id: kind, args: SIGN_IN[kind], written: () => written(at), login: () => login(at, bin) }
}
// quiet: the tool has said nothing for a while since it started. Some, as Devin, open the browser
// themselves without a word, maybe behind Wolfpack; the card says so and offers a terminal.
export type SignInState = { account: string; state: 'starting' | 'waiting' | 'done' | 'failed' | 'cancelled'; url?: string; code?: string; asks?: boolean; error?: string; email?: string; plan?: string; log: string[]; quiet?: boolean }

export class SignIns {
  private runs = new Map<string, { child: ReturnType<typeof launch>; state: SignInState; timer: NodeJS.Timeout; hush: NodeJS.Timeout }>()
  // How long a tool may say nothing before the card says it has not.
  quietAfter = 15e3

  constructor(private emit: (s: SignInState) => void, private opened: (url: string) => void, private ready: (account: string) => void) {}

  get(id: string) { return this.runs.get(id)?.state }

  start(account: Account, bin: string, base: Record<string, string | undefined>) {
    mkdirSync(account.dir, { recursive: true })
    this.open({ id: account.id, args: SIGN_IN[account.kind], env: { [HOME_VAR[account.kind]]: account.dir }, written: () => written(account), login: () => login(account, bin) }, bin, base)
  }

  open(door: Door, bin: string, base: Record<string, string | undefined>) {
    const { id } = door
    this.cancel(id, true)
    const state: SignInState = { account: id, state: 'starting', log: [] }
    let child: ReturnType<typeof launch>
    try {
      child = launch(bin, door.args, { env: { ...base, ...door.env, NO_COLOR: '1', FORCE_COLOR: '0' }, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      this.emit({ ...state, state: 'failed', error: (e as Error).message })
      return
    }
    // Signing in again starts from an account that is signed in, so only a login newer than the one
    // it had counts, or the tool itself ending well.
    const stamp = door.written ?? (() => 0)
    const before = stamp()
    const fresh = () => stamp() > before
    let seenUrl = false
    const take = (b: Buffer) => {
      const text = b.toString().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
      for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim()
        if (!line) continue
        state.quiet = undefined
        state.log = [...state.log, line].slice(-12)
        door.drive?.(line, {
          say: (text) => take(Buffer.from(text)),
          fail(text) { state.log = [...state.log, text].slice(-12); try { stop(child) } catch {} },
          going: () => this.runs.get(id)?.child === child,
        })
        const url = line.match(/https:\/\/[^\s"'<>]+/)?.[0]
        if (url && !state.url) state.url = url
        // A device code shown to type on the page, as Codex's device sign in does.
        const code = line.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/)?.[1]
        if (code) state.code = code
        if (/paste|enter (the )?code|authorization code/i.test(line)) state.asks = true
      }
      if (state.url && !seenUrl) {
        seenUrl = true
        // Both tools open the page themselves and say so. Wolfpack opens it only for one that does
        // not, or the person would get it twice; the card has a button either way.
        const url = state.url
        setTimeout(() => {
          if (state.state === 'waiting' && !state.log.some((l) => /open(ing|ed)?\b.*\bbrowser|browser\b.*\bopen/i.test(l))) this.opened(url)
        }, 1200)
      }
      if (state.state === 'starting') state.state = 'waiting'
      this.emit({ ...state })
    }
    child.stdout?.on('data', take)
    child.stderr?.on('data', take)
    child.stdin?.on('error', () => {})
    // The login is done when the tool has written it, whether or not it exits straight away, and
    // whether or not it said a word before: Devin signs in without one.
    const timer = setInterval(async () => {
      if (!fresh()) return
      const l = await door.login()
      if (!l.signedIn || (state.state !== 'waiting' && state.state !== 'starting')) return
      Object.assign(state, { state: 'done', email: l.email, plan: l.plan })
      this.finish(id)
      this.emit({ ...state })
      this.ready(id)
    }, 1500)
    child.on('close', async (code) => {
      if (state.state === 'done' || state.state === 'cancelled') return
      const l = await door.login()
      if (l.signedIn && (code === 0 || fresh())) {
        Object.assign(state, { state: 'done', email: l.email, plan: l.plan })
        this.ready(id)
      } else Object.assign(state, { state: 'failed', error: state.log.at(-1) ?? `The sign in ended (code ${code}) before the account was signed in` })
      this.finish(id)
      this.emit({ ...state })
    })
    const hush = setTimeout(() => { if (state.state === 'starting' && this.runs.get(id)?.child === child) { state.quiet = true; this.emit({ ...state }) } }, this.quietAfter)
    this.runs.set(id, { child, state, timer, hush })
    this.emit({ ...state })
  }

  // A code the sign in page showed, typed back into the waiting tool.
  answer(id: string, code: string) {
    const r = this.runs.get(id)
    if (!r || !code.trim()) return
    r.child.stdin?.write(code.trim() + '\n')
  }

  cancel(id: string, quiet = false) {
    const r = this.runs.get(id)
    if (!r) return
    r.state.state = 'cancelled'
    this.finish(id)
    if (!quiet) this.emit({ ...r.state })
  }

  private finish(id: string) {
    const r = this.runs.get(id)
    if (!r) return
    clearInterval(r.timer)
    clearTimeout(r.hush)
    this.runs.delete(id)
    try { stop(r.child) } catch {}
  }

  stopAll() { for (const id of [...this.runs.keys()]) this.cancel(id, true) }
}

// When one account hands a task to another of the same tool, the second picks up the first's
// session instead of a briefing: its file is copied into the second account's folder, where the
// tool finds it by its id. Returns whether it was carried.
export function carry(kind: AccountKind, fromHome: string, toHome: string, session: string, cwd: string) {
  if (!session || resolve(fromHome) === resolve(toHome)) return false
  try {
    if (kind === 'claude') {
      const folder = cwd.replace(/[^a-zA-Z0-9]/g, '-')
      const src = join(fromHome, 'projects', folder, `${session}.jsonl`)
      if (!existsSync(src)) return false
      const to = join(toHome, 'projects', folder)
      mkdirSync(to, { recursive: true })
      copyFileSync(src, join(to, `${session}.jsonl`))
      // Subagents and long tool results live in a folder named after the session.
      const extra = join(fromHome, 'projects', folder, session)
      if (existsSync(extra)) cpSync(extra, join(to, session), { recursive: true, force: true })
      return true
    }
    const root = join(fromHome, 'sessions')
    const found = find(root, (n) => n.endsWith(`${session}.jsonl`))
    if (!found) return false
    const to = join(toHome, 'sessions', relative(root, found))
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(found, to)
    return true
  } catch {
    return false
  }
}

// The newest file under a folder that matches, looking at most four levels down.
function find(dir: string, match: (name: string) => boolean, depth = 0): string | null {
  if (depth > 4) return null
  let names: string[] = []
  try { names = readdirSync(dir).sort().reverse() } catch { return null }
  for (const n of names) {
    const p = join(dir, n)
    if (match(n)) return p
    try { if (statSync(p).isDirectory()) { const f = find(p, match, depth + 1); if (f) return f } } catch {}
  }
  return null
}
