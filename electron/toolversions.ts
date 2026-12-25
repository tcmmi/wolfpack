import { readFileSync } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { EventEmitter } from 'node:events'
import type { AgentInfo } from '../shared/types'
import { commandFor, isTool, newer, owner, release, toolFor, tools, versionOf, type Installation, type ToolId, type ToolUpdate, type ToolVersion } from '../shared/versions'
import { writeJson } from './store'
import { env, launch, stop, which } from './system'

type Source = { url: string; json?: boolean }
const sources: Partial<Record<ToolId, Source>> = {
  claude: { url: 'https://downloads.claude.ai/claude-code-releases/latest' },
  codex: { url: 'https://registry.npmjs.org/@openai/codex/latest', json: true },
  opencode: { url: 'https://registry.npmjs.org/opencode-ai/latest', json: true },
  gemini: { url: 'https://registry.npmjs.org/@google/gemini-cli/latest', json: true },
}
// npm, pnpm and bun install the registry's latest tag, which is not always the release Claude Code's
// own installer brings. Compared with the other, such a copy would update to the same version again
// and again, so each is compared with what its own installer brings.
const registry = (id: ToolId): Source => ({ url: `https://registry.npmjs.org/${tools[id].pkg}/latest`, json: true })
const sourceFor = (id: ToolId, how: Installation['how']) => how === 'npm' || how === 'pnpm' || how === 'bun' ? registry(id) : sources[id]
const MAX = 128 * 1024
const HOUR = 3600e3
const FIRST = 5 * 60e3

// These requests carry no account, platform, local version or other information about this computer.
export async function latest(source?: Source, ms = 10000) {
  if (!source) return
  try {
    const res = await fetch(source.url, { headers: { 'user-agent': 'wolfpack' }, signal: AbortSignal.timeout(ms), redirect: 'error', credentials: 'omit' })
    if (!res.body) return
    if (res.status !== 200 || Number(res.headers.get('content-length')) > MAX) {
      await res.body.cancel()
      return
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let bytes = 0, body = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX) { await reader.cancel(); return }
      body += decoder.decode(value, { stream: true })
    }
    body += decoder.decode()
    const v: unknown = source.json ? JSON.parse(body)?.version : body.replace(/\r?\n$/, '')
    if (release(v)) return v
  } catch {
    // An unavailable or malformed release feed leaves the installed version alone.
    return undefined
  }
}

// npm's Windows shims use %dp0% or %~dp0. On Unix they use $basedir or a link.
// Read only the leading part of a shim, and never evaluate it to find the program it names.
async function targets(path: string) {
  if (/\.(exe|com|[cm]?js)$/i.test(path)) return []
  const f = await open(path, 'r')
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(16384))
    const code = buffer.toString('utf8', 0, bytesRead)
    if (code.includes('\0') || (!/\.(cmd|bat)$/i.test(path) && !code.startsWith('#!'))) return []
    const base = /^(?:%~dp0|%dp0%|\$basedir|\$\{basedir\})[\\/]*/i
    const refs: string[] = []
    for (const line of code.split(/\r?\n/)) {
      if (/^\s*@?(?:#|::|rem\b|echo\b)/i.test(line)) continue
      for (const [, double, single, word] of line.matchAll(/"([^"]+)"|'([^']+)'|([^"'\s]+)/g)) {
        const ref = double || single || word
        if (!base.test(ref) && !isAbsolute(ref)) continue
        const file = resolve(dirname(path), ref.replace(base, '').replace(/\\/g, '/'))
        if (!/[\\/]node_modules[\\/]|[\\/](claude|codex|opencode|gemini)(\.exe)?$|\.(cmd|bat)$/i.test(file)) continue
        refs.push(file)
        if (refs.length === 4) return refs
      }
    }
    return refs
  } finally { await f.close() }
}

export async function installation(id: ToolId, path: string): Promise<Installation> {
  const paths = new Set<string>()
  const pending = [path]
  for (let i = 0; i < pending.length && i < 8; i++) {
    const file = pending[i]
    if (!file || paths.has(file) || /^[\\/]{2}/.test(file)) continue
    try {
      const real = await realpath(file)
      if (!(await stat(real)).isFile()) continue
      paths.add(file)
      paths.add(real)
      pending.push(...await targets(real))
    } catch {
      // A stale or inaccessible shim must not hide the rest of the tools.
      continue
    }
  }
  return owner(id, [...paths])
}

type Agent = Pick<AgentInfo, 'id' | 'kin' | 'bin' | 'via' | 'found' | 'version' | 'also'>
type Deps = {
  dir: string
  agents: () => Agent[]
  busy: (tool: ToolId) => boolean
  on: () => boolean
  // Whether the person lets a newer version install by itself (Settings, toolInstall).
  install?: () => boolean
  emit: (state: ToolUpdate) => void
  now?: () => number
  find?: typeof which
  read?: (id: ToolId, url: string) => Promise<string | undefined>
  log?: (e: unknown) => void
}
// url: where newest was read, which is only about the copies that update from there.
type Reading = { at: number; newest?: string; url?: string }
type Plan = { row: ToolVersion; path: string; program: string; args: string[]; manager: string }
type Job = { plan: Plan; ctl: AbortController; running: boolean; done: Promise<ToolUpdate>; finish: (r: ToolUpdate) => void }

// Cache pings have no visible turn, and another room can start work while an update runs.
// Take the same lock in both directions. Several ordinary turns may share it.
const users = new Map<ToolId, number>()
const updating = new Set<ToolId>()
export function startTool(a: Pick<Agent, 'id' | 'kin' | 'bin' | 'via'>) {
  // An explicit path can block a conflicting update, but never supplies its target.
  const id = toolFor({ ...a, bin: a.bin?.split(/[\\/]/).at(-1) })
  if (!id) return () => {}
  if (updating.has(id)) return
  users.set(id, (users.get(id) ?? 0) + 1)
  return () => { users.set(id, users.get(id)! - 1) }
}

const tail = (s: string) => stripVTControlCharacters(s).split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).slice(-8).join('\n').slice(-2048)

// Keep the manager's slot until its process has actually exited, even after Stop.
function run(file: string, args: string[], base: NodeJS.ProcessEnv, signal: AbortSignal, timeout: number) {
  signal.throwIfAborted()
  return new Promise<string>((done, fail) => {
    const child = launch(file, args, { env: base, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', expired = false
    const collect = (s: string) => { out = (out + s).slice(-8192) }
    child.stdout!.setEncoding('utf8').on('data', collect)
    child.stderr!.setEncoding('utf8').on('data', collect)
    const cancel = () => { if (child.pid && child.exitCode === null && child.signalCode === null) stop(child) }
    let timer = setTimeout(() => { expired = true; cancel() }, timeout)
    signal.addEventListener('abort', cancel, { once: true })
    child.once('error', fail)
    const finish = (code: number | null) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      child.off('close', finish)
      child.stdout!.destroy()
      child.stderr!.destroy()
      if (expired) fail(new Error('The command took too long.'))
      else if (code !== 0) fail(new Error(tail(out) || `The command stopped${code === null ? '' : ' with exit code ' + code}.`))
      else done(stripVTControlCharacters(out))
    }
    child.once('close', finish)
    // A background helper can inherit the pipes. Give the last output a moment to arrive.
    child.once('exit', (code) => {
      clearTimeout(timer)
      timer = setTimeout(() => finish(code), 1000)
    })
  })
}

export class ToolVersions {
  private readings = new Map<ToolId, Reading>()
  private checking = new Map<ToolId, Promise<void>>()
  private plans = new Map<ToolId, Plan>()
  private jobs = new Map<ToolId, Job>()
  private states = new Map<ToolId, ToolUpdate>()
  // What failed to install by itself, or installed and stayed older: the version and when, so the same
  // one waits a day. Kept on disk, since a restart is no reason to try again at once.
  private tried = new Map<ToolId, { newest: string; at: number }>()
  private readonly started: number
  private readonly file: string

  constructor(private d: Deps) {
    this.started = this.now()
    this.file = join(d.dir, 'tool-versions.json')
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8'))
      for (const id of Object.keys(sources) as ToolId[]) {
        const row = saved?.[id]
        if (Number.isSafeInteger(row?.at) && row.at <= this.started && row.at > this.started - 24 * HOUR) {
          this.readings.set(id, { at: row.at, newest: release(row.newest) ? row.newest : undefined, url: typeof row.url === 'string' ? row.url : undefined })
        }
        const failed = saved?.tried?.[id]
        if (release(failed?.newest) && Number.isSafeInteger(failed.at) && failed.at <= this.started && failed.at > this.started - 24 * HOUR) this.tried.set(id, { newest: failed.newest, at: failed.at })
      }
    } catch {
      // A missing or unreadable cache only means nothing has been checked yet.
    }
  }

  private now() { return this.d.now?.() ?? Date.now() }

  private installed() {
    const out = new Map<ToolId, Agent>()
    for (const a of this.d.agents()) {
      const id = toolFor(a)
      if (id && a.found && !out.has(id)) out.set(id, a)
    }
    return out
  }

  private async inspect(id: ToolId, a: Agent) {
    const find = this.d.find ?? which
    const path = await find(a.bin ?? id)
    const how = await installation(id, path)
    const cmd = commandFor(id, how)
    const program = cmd.program === id ? path : cmd.program ? await find(cmd.program) : ''
    const installed = release(a.version) ? a.version : undefined
    const newest = this.reading(id, sourceFor(id, how.how))?.newest
    const row: ToolVersion = { id, ...how, installed, newest, canUpdate: !!program && newer(newest, installed), line: cmd.line, update: this.states.get(id) }
    return { row, path, program, args: cmd.args, manager: cmd.program ?? '' }
  }

  async list() {
    const plans = await Promise.all([...this.installed()].map(([id, a]) => this.inspect(id, a)))
    this.plans = new Map(plans.map((p) => [p.row.id, p]))
    return plans.map((p) => p.row)
  }

  // A reading made before the url was kept came from the source the tool had then.
  private reading(id: ToolId, source?: Source) {
    const seen = this.readings.get(id)
    return seen && source && (seen.url ?? sources[id]?.url) === source.url ? seen : undefined
  }

  private read(id: ToolId, source: Source | undefined, daily: boolean) {
    const seen = this.reading(id, source)
    if (!source || (seen && this.now() - seen.at < (daily ? 24 * HOUR : seen.newest ? HOUR : 0))) return
    const running = this.checking.get(id)
    if (running) return running
    const check = (async () => {
      const newest = await (this.d.read ? this.d.read(id, source.url) : latest(source))
      this.readings.set(id, { at: this.now(), newest: release(newest) ? newest : undefined, url: source.url })
    })().finally(() => this.checking.delete(id))
    this.checking.set(id, check)
    return check
  }

  private save() {
    writeJson(this.file, { ...Object.fromEntries(this.readings), tried: Object.fromEntries(this.tried) })
  }

  private async look(daily: boolean) {
    const find = this.d.find ?? which
    const sourced = await Promise.all([...this.installed()].map(async ([id, a]) => [id, sourceFor(id, (await installation(id, await find(a.bin ?? id))).how)] as const))
    const checks = sourced.map(([id, source]) => this.read(id, source, daily)).filter(Boolean)
    if (!checks.length) return false
    await Promise.all(checks)
    this.save()
    return true
  }

  async daily() {
    return this.d.on() && this.now() - this.started >= FIRST && this.look(true)
  }

  async check() {
    await this.look(false)
    return this.list()
  }

  // Installs what is newer by itself, where the person switched that on: only a tool that is not at
  // work, through the same checks as the Update button, and a version that failed only again a day
  // later. Gives what came of each, for the window to tell.
  async auto(): Promise<ToolUpdate[]> {
    if (!this.d.install?.()) return []
    const due = [...this.installed()].some(([id, a]) => newer(this.readings.get(id)?.newest, release(a.version) ? a.version : undefined))
    if (!due) return []
    const now = this.now()
    const rows = (await this.list()).filter((r) => {
      const failed = this.tried.get(r.id)
      return r.canUpdate && !!r.newest && !this.jobs.has(r.id) && !this.busy(r.id) && !(failed?.newest === r.newest && now - failed.at < 24 * HOUR)
    })
    const results = await Promise.all(rows.map((r) => this.update(r.id).then((u) => {
      if (u.state === 'failed' || u.state === 'old') this.tried.set(r.id, { newest: r.newest!, at: now })
      else this.tried.delete(r.id)
      return u
    })))
    if (results.length) try { this.save() } catch (e) { this.d.log?.(e) }
    return results
  }

  private tell(r: ToolUpdate) {
    this.states.set(r.id, r)
    this.d.emit(r)
    return r
  }

  private busy(id: ToolId) {
    return updating.has(id) || !!users.get(id) || this.d.busy(id)
  }

  async update(id: unknown): Promise<ToolUpdate> {
    if (!isTool(id) || !this.installed().has(id)) throw new Error('Unknown or uninstalled tool.')
    const other = this.jobs.get(id)
    if (other) return other.done
    const plan = this.plans.get(id)
    if (!plan?.row.canUpdate) return this.tell({ id, state: 'failed', error: 'No automatic update is available. Check again.' })
    if (this.busy(id)) return this.tell({ id, state: 'failed', error: 'This tool is still working. Try again when it finishes.' })
    let finish!: Job['finish']
    const done = new Promise<ToolUpdate>((ok) => { finish = ok })
    const job = { plan, ctl: new AbortController(), running: false, done, finish }
    this.jobs.set(id, job)
    this.tell({ id, state: 'queued' })
    this.next(plan.manager)
    return done
  }

  stop(id: unknown) {
    const job = isTool(id) && this.jobs.get(id)
    if (!job || job.ctl.signal.aborted) return false
    job.ctl.abort()
    if (!job.running) this.finish(job, { id: job.plan.row.id, state: 'stopped' })
    return true
  }

  stopAll() {
    for (const id of [...this.jobs.keys()].reverse()) this.stop(id)
  }

  private next(manager: string) {
    const job = [...this.jobs.values()].find((j) => j.plan.manager === manager)
    if (!job || job.running) return
    job.running = true
    const id = job.plan.row.id
    void this.perform(job).then(
      (result) => this.finish(job, result),
      (e: Error) => this.finish(job, job.ctl.signal.aborted ? { id, state: 'stopped' } : { id, state: 'failed', error: e.message }),
    )
  }

  private finish(job: Job, result: ToolUpdate) {
    this.jobs.delete(result.id)
    job.finish(this.tell(result))
    this.next(job.plan.manager)
  }

  private async perform({ plan, ctl }: Job): Promise<ToolUpdate> {
    const { id } = plan.row
    const a = this.installed().get(id)
    if (!a) throw new Error('This tool is no longer installed.')
    // Both the PATH and the work happening in the rooms can change while another update runs.
    const base = await env()
    const { row, path, program, args } = await this.inspect(id, a)
    ctl.signal.throwIfAborted()
    if (!row.canUpdate || path !== plan.path || program !== plan.program || row.prefix !== plan.row.prefix || row.how !== plan.row.how) throw new Error('The installation changed. Check again.')
    if (this.busy(id)) throw new Error('This tool is still working. Try again when it finishes.')
    updating.add(id)
    try { return await this.replace(row, program, args, path, base, ctl.signal) }
    finally { updating.delete(id) }
  }

  private async replace(row: ToolVersion, program: string, args: string[], path: string, base: NodeJS.ProcessEnv, signal: AbortSignal): Promise<ToolUpdate> {
    const { id } = row
    this.tell({ id, state: 'running' })
    await run(program, args, base, signal, 10 * 60e3)
    let version: string | undefined
    try {
      version = versionOf(await run(path, ['--version'], base, signal, 10000))
    } catch (e) {
      throw new Error(`The updated tool did not start. ${(e as Error).message}`)
    }
    signal.throwIfAborted()
    if (!version) throw new Error('The updated tool did not report its version.')
    for (const agent of this.d.agents()) if (toolFor(agent) === id) agent.version = version
    return newer(row.newest, version) ? { id, state: 'old', version, newest: row.newest } : { id, state: 'done', version }
  }
}

type Room = {
  turns: { who: string }[]
  active?: string | null
  hunt?: { by?: string; scouts: { who: string; state: string }[] }
}

export function toolBusy(id: ToolId, engine: { agents: Agent[]; live: (id: string) => Room }, store: { list: () => { id: string }[] }, signins?: { get: (id: string) => { state: string } | undefined }) {
  const names = new Set(engine.agents.filter((a) => toolFor(a) === id).flatMap((a) => [a.id, ...(a.also ?? [])]))
  for (const name of names) {
    const state = signins?.get(name)?.state
    if (state === 'starting' || state === 'waiting') return true
  }
  return store.list().some((room) => {
    const { active, turns, hunt } = engine.live(room.id)
    return names.has(active ?? '') || turns.some((t) => names.has(t.who)) || names.has(hunt?.by ?? '') || !!hunt?.scouts.some((s) => s.state === 'running' && names.has(s.who))
  })
}

type Handle = (channel: string, fn: (...args: unknown[]) => unknown) => void
type Emit = (channel: string, value: unknown) => void

export function wireToolVersions(h: Handle, emit: Emit, app: Pick<EventEmitter, 'once'>, d: Omit<Deps, 'emit'> & { log: (e: unknown) => void }) {
  const versions = new ToolVersions({
    ...d,
    emit: (state) => {
      emit('tools:update', state)
      if (state.version) emit('agents', d.agents())
    },
  })
  h('tools:versions', () => versions.list())
  h('tools:check', () => versions.check())
  h('tools:update', (id) => versions.update(id))
  h('tools:stop', (id) => versions.stop(id))

  // Read the switch again each time so changing it needs no restart.
  const timer = setInterval(() => {
    versions.daily()
      .then((changed) => { if (changed) emit('agents', d.agents()) })
      // Then, where the person allows it, what is newer installs by itself and the window is told.
      .then(() => versions.auto())
      .then((done) => { for (const u of done) emit('tools:auto', u) })
      .catch(d.log)
  }, FIRST)
  timer.unref()
  app.once('before-quit', () => { clearInterval(timer); versions.stopAll() })
}
