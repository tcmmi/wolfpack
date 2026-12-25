import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, delimiter, dirname, join } from 'node:path'
import type { IPty } from 'node-pty'
import type { TermInfo } from '../shared/runs'

export type { TermInfo }

// The terminal drawer's shells. The window sends a room, a shell from the list found here and a
// size, never a file to start: only this file starts a process, always in a room's own folder.
// Agents have no way in: nothing in the room's tools or the engine reaches this module, because
// what is typed here is the person's own and stands outside the access modes on purpose.

export type Shell = { id: string; name: string; file: string; args: string[]; bare: string[] }
type Pty = typeof import('node-pty')

// Output goes to the window in bundles about this far apart, and a program that floods is held
// back when this much has been sent and not yet drawn.
const BUNDLE = 16
const PIECE = 64 * 1024
const HOLD = 1 << 20
const RELEASE = 256 * 1024
// What a window gets back when it attaches again: the end of the output, not all of it.
const KEPT = 256 * 1024
const PER_ROOM = 8
const ALL = 32

const UTF8 = '[Console]::InputEncoding=[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;$OutputEncoding=[Console]::OutputEncoding'

const onPath = (name: string, path: string, exists: (p: string) => boolean): string => {
  for (const dir of path.split(delimiter)) {
    if (!dir) continue
    const file = join(dir, name)
    if (exists(file)) return file
  }
  return ''
}

// The shells this computer has, best first. Windows: PowerShell 7, Windows PowerShell, cmd, Git
// Bash and WSL. Elsewhere: the person's own shell, then the usual others. Bare arguments start
// the same shell without profile scripts, which tests use so a profile cannot change what they see.
export function findShells(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync): Shell[] {
  const out: Shell[] = []
  const add = (id: string, name: string, file: string, args: string[], bare: string[]) => { if (file && !out.some((s) => s.id === id || s.file.toLowerCase() === file.toLowerCase())) out.push({ id, name, file, args, bare }) }
  const path = env.Path ?? env.PATH ?? ''
  if (platform === 'win32') {
    const root = env.SystemRoot || 'C:\\Windows'
    const prog = [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432].filter((p): p is string => !!p)
    const pwsh = onPath('pwsh.exe', path, exists) || prog.map((p) => join(p, 'PowerShell', '7', 'pwsh.exe')).find(exists) || ''
    add('pwsh', 'PowerShell 7', pwsh, ['-NoLogo', '-NoExit', '-Command', UTF8], ['-NoLogo', '-NoProfile', '-NoExit', '-Command', UTF8])
    const winps = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    add('powershell', 'Windows PowerShell', exists(winps) ? winps : '', ['-NoLogo', '-NoExit', '-Command', UTF8], ['-NoLogo', '-NoProfile', '-NoExit', '-Command', UTF8])
    const cmd = env.ComSpec || join(root, 'System32', 'cmd.exe')
    add('cmd', 'Command Prompt', exists(cmd) ? cmd : '', ['/k', 'chcp 65001>nul'], ['/d', '/k', 'chcp 65001>nul'])
    const git = onPath('git.exe', path, exists)
    const bash = [...prog.map((p) => join(p, 'Git', 'bin', 'bash.exe')), git ? join(dirname(dirname(git)), 'bin', 'bash.exe') : ''].find((p) => p && exists(p)) ?? ''
    add('gitbash', 'Git Bash', bash, ['--login', '-i'], ['--noprofile', '--norc', '-i'])
    const wsl = join(root, 'System32', 'wsl.exe')
    add('wsl', 'WSL', exists(wsl) ? wsl : '', [], [])
    return out
  }
  const bare = (file: string) => { const n = basename(file); return n === 'bash' ? ['--noprofile', '--norc', '-i'] : n === 'zsh' ? ['-f', '-i'] : n === 'fish' ? ['--no-config'] : [] }
  const login = (file: string) => (platform === 'darwin' && /\/(zsh|bash)$/.test(file) ? ['-l'] : [])
  const own = env.SHELL
  if (own && exists(own)) add(basename(own), basename(own), own, login(own), bare(own))
  for (const n of ['zsh', 'bash', 'fish', 'sh']) {
    const file = ['/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'].map((d) => join(d, n)).find(exists) ?? ''
    add(n, n, file, login(file), bare(file))
  }
  return out
}

type Spec = { file: string; args: string[]; command?: string; env?: Record<string, string> }

type Live = {
  id: string; room: string; cwd: string; name: string; shell: string; kind: 'shell' | 'run'; spec: Spec
  proc?: IPty; state: 'running' | 'ended'; code?: number
  ring: string; total: number; pending: string; sent: number; acked: number; held: boolean; timer?: NodeJS.Timeout; to?: number
}

export type Tap = { out?: (id: string, text: string) => void; end?: (id: string, code: number, stopped: boolean) => void }

export type Options = {
  emit: (channel: string, value: unknown, to?: number) => void
  // The native module, loaded on first use. The default is node-pty itself.
  pty?: () => Pty
  path?: () => string | Promise<string>
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  // Start shells without their profile scripts.
  bare?: boolean
  shells?: Shell[]
}

let seq = 0

export class Terminals {
  private all = new Map<string, Live>()
  private loaded?: Pty
  private taps: Tap[] = []
  private stopped = new Set<string>()
  constructor(private o: Options) {}

  tap(t: Tap) { this.taps.push(t) }

  private pty(): Pty {
    if (this.loaded) return this.loaded
    try {
      // Not a literal, so that the bundle leaves the native module where it is.
      const name = 'node-pty'
      const loaded = (this.o.pty ?? (() => require(name)))()
      return (this.loaded = loaded)
    } catch (e) {
      throw new Error(`The terminal could not start on this computer (${(e as Error).message.split('\n')[0]}). Commands with ! still work.`)
    }
  }

  shells(): Shell[] { return this.o.shells ?? findShells(this.o.env ?? process.env, this.o.platform) }

  private info(t: Live): TermInfo {
    return { id: t.id, room: t.room, name: t.name, shell: t.shell, kind: t.kind, state: t.state, ...(t.code !== undefined ? { code: t.code } : {}), ...(t.spec.command ? { command: t.spec.command } : {}), ...(t.proc ? { pid: t.proc.pid } : {}) }
  }
  list(room: string) { return [...this.all.values()].filter((t) => t.room === room).map((t) => this.info(t)) }
  get(id: string) { return this.all.get(id) }
  has(id: string) { return this.all.has(id) }
  count(room: string) { return [...this.all.values()].filter((t) => t.room === room).length }

  private async environment() {
    const base = { ...(this.o.env ?? process.env) }
    for (const k of Object.keys(base)) if (k === 'ELECTRON_RUN_AS_NODE' || k.startsWith('WOLFPACK_') || k === 'ELECTRON_NO_ATTACH_CONSOLE') delete base[k]
    const path = await this.o.path?.()
    if (path) base[(this.o.platform ?? process.platform) === 'win32' ? 'Path' : 'PATH'] = path
    const win = (this.o.platform ?? process.platform) === 'win32'
    // TERM is set by hand: a window has none of its own, and colour programs look at it.
    const env: Record<string, string> = { ...(base as Record<string, string>), TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Wolfpack' }
    if (!win && !env.LANG && !env.LC_ALL) env.LANG = 'en_US.UTF-8'
    return env
  }

  // A shell in the room's folder, or with a command: then the shell runs just that, ends with its
  // exit code and the tab keeps what it printed.
  async open(room: string, cwd: string, o: { shell?: string; cols?: number; rows?: number; command?: string; name?: string; env?: Record<string, string> } = {}): Promise<TermInfo> {
    if (!existsSync(cwd)) throw new Error('The room\'s folder is gone')
    if (this.count(room) >= PER_ROOM || this.all.size >= ALL) throw new Error('That is enough shells for now: close one first')
    const list = this.shells()
    const win = (this.o.platform ?? process.platform) === 'win32'
    let spec: Spec, shell: Shell | undefined
    if (o.command !== undefined) {
      spec = this.running(o.command, o.env)
    } else {
      shell = (o.shell ? list.find((s) => s.id === o.shell) : undefined) ?? list[0]
      if (o.shell && shell?.id !== o.shell) throw new Error('That shell is not installed')
      if (!shell) throw new Error('No shell was found on this computer')
      spec = { file: shell.file, args: this.o.bare ? shell.bare : shell.args }
    }
    this.pty()
    const t: Live = { id: `t${++seq}`, room, cwd, name: o.name ?? shell?.name ?? 'run', shell: shell?.name ?? (win ? 'cmd' : 'sh'), kind: o.command !== undefined ? 'run' : 'shell', spec, state: 'running', ring: '', total: 0, pending: '', sent: 0, acked: 0, held: false }
    this.all.set(t.id, t)
    try { await this.start(t, o.cols, o.rows) } catch (e) { this.all.delete(t.id); throw e }
    return this.info(t)
  }

  private running(command: string, env?: Record<string, string>): Spec {
    if (!command.trim() || /[\r\n\0]/.test(command)) throw new Error('That command cannot be run')
    return (this.o.platform ?? process.platform) === 'win32' ? { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', command], command, env } : { file: '/bin/sh', args: ['-c', command], command, env }
  }

  private async start(t: Live, cols = 80, rows = 24) {
    const env = await this.environment()
    // Reading the environment takes a moment: the tab or its room can be closed in it, and nothing is
    // left then to end what would start here. Nor is a second process started in one tab.
    if (this.all.get(t.id) !== t) throw new Error('That shell was closed before it started')
    if (t.proc) return
    const size = { cols: Math.max(2, Math.min(500, Math.floor(cols) || 80)), rows: Math.max(1, Math.min(200, Math.floor(rows) || 24)) }
    let proc: IPty
    try {
      proc = this.pty().spawn(t.spec.file, t.spec.args, { name: 'xterm-256color', ...size, cwd: t.cwd, env: { ...env, ...t.spec.env } })
    } catch (e) {
      throw new Error(`${t.shell} could not start: ${(e as Error).message}`)
    }
    t.proc = proc
    t.state = 'running'
    t.code = undefined
    proc.onData((d) => this.data(t, d))
    proc.onExit(({ exitCode }) => {
      if (t.proc !== proc) return
      // The last output can still be on its way when the process is already gone.
      setTimeout(() => {
        if (t.proc !== proc) return
        this.flush(t)
        const stopped = this.stopped.delete(t.id)
        t.state = 'ended'
        t.code = exitCode
        t.proc = undefined
        this.o.emit('term:state', this.info(t))
        for (const tap of this.taps) tap.end?.(t.id, exitCode, stopped)
      }, 60)
    })
  }

  private data(t: Live, raw: string) {
    // A clear that also wipes the scrollback is turned into a plain clear: the history stays.
    const d = raw.replace(/\u001b\[3J/g, '')
    t.ring = (t.ring + d).slice(-KEPT)
    t.total += d.length
    t.pending += d
    for (const tap of this.taps) tap.out?.(t.id, d)
    if (!t.timer) t.timer = setTimeout(() => this.flush(t), BUNDLE)
  }

  private flush(t: Live) {
    clearTimeout(t.timer)
    t.timer = undefined
    if (t.to === undefined) { t.pending = ''; return }
    while (t.pending) {
      const piece = t.pending.slice(0, PIECE)
      t.pending = t.pending.slice(PIECE)
      t.sent += piece.length
      this.o.emit('term:data', { id: t.id, data: piece, end: t.total - t.pending.length }, t.to)
    }
    this.hold(t)
  }

  // A flood is slowed down at its source: the process stops being read until the window has drawn most of it.
  private hold(t: Live) {
    const unread = t.sent - t.acked
    if (!t.held && unread > HOLD) { t.held = true; try { t.proc?.pause() } catch {} }
    else if (t.held && unread < RELEASE) { t.held = false; try { t.proc?.resume() } catch {} }
  }

  ack(id: string, n: number, from?: number) {
    const t = this.all.get(id)
    if (!this.mine(t, from) || !Number.isFinite(n) || n <= 0) return
    t.acked = Math.min(t.sent, t.acked + n)
    this.hold(t)
  }

  // One window has the tab: it gets the end of the output so far and everything after it, and only
  // its keys and size count. Another window that shows it gets the output up to now and is told so; it
  // has the tab once it takes it, and the one before is told that.
  attach(id: string, to: number, take = false) {
    const t = this.all.get(id)
    if (!t) throw new Error('That shell is gone')
    if (t.to !== undefined && t.to !== to) {
      if (!take) return { data: t.ring, end: t.total, info: this.info(t), away: true }
      this.o.emit('term:away', { id, away: true }, t.to)
    }
    this.flush(t)
    t.to = to
    // What the window now has is counted as drawn, so a replay never holds the shell back.
    t.sent = t.acked = 0
    this.hold(t)
    return { data: t.ring, end: t.total, info: this.info(t) }
  }
  // The window is gone: whichever other one shows its tabs can have them.
  // What it had not yet drawn is no longer waited for, or a flood would stay stopped until some window came back.
  detach(to: number) { for (const t of this.all.values()) if (t.to === to) { t.to = undefined; t.sent = t.acked = 0; this.hold(t); this.o.emit('term:away', { id: t.id, away: false }) } }
  private mine(t: Live | undefined, from?: number): t is Live { return !!t && (from === undefined || t.to === from) }

  write(id: string, data: string, from?: number) {
    const t = this.all.get(id)
    if (!this.mine(t, from) || !t.proc || typeof data !== 'string' || data.length > HOLD) return
    t.proc.write(data)
  }
  resize(id: string, cols: number, rows: number, from?: number) {
    const t = this.all.get(id)
    // A hidden drawer measures zero columns: that is not a size.
    if (!this.mine(t, from) || !t.proc || !(cols >= 2) || !(rows >= 1) || cols > 1000 || rows > 500) return
    try { t.proc.resize(Math.floor(cols), Math.floor(rows)) } catch {}
  }

  // Again in the same tab; a run says what it is now, since its command or folder may have changed.
  async restart(id: string, cols?: number, rows?: number, now?: { cwd: string; command: string }) {
    const t = this.all.get(id)
    if (!t) throw new Error('That shell is gone')
    if (t.proc) return this.info(t)
    if (now) { t.spec = this.running(now.command, t.spec.env); t.cwd = now.cwd }
    await this.start(t, cols, rows)
    this.o.emit('term:state', this.info(t))
    return this.info(t)
  }

  // Ends what runs in a tab, with everything it started, and only that. The tab stays and says so.
  stop(id: string, why = true) {
    const t = this.all.get(id)
    if (!t?.proc) return
    if (why) this.stopped.add(id)
    this.tree(t, false)
  }

  private tree(t: Live, now: boolean) {
    const proc = t.proc, pid = proc?.pid
    if (!proc || !pid) return
    if ((this.o.platform ?? process.platform) === 'win32') {
      // Closing a pseudo console ends every process attached to it, which is this tab's whole tree and no other. On the way out nothing would wait for that, so taskkill does it at once.
      if (now) spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true })
      else try { proc.kill() } catch {}
      return
    }
    const signal = (s: NodeJS.Signals) => { try { process.kill(-pid, s) } catch { try { proc.kill(s) } catch {} } }
    // An interactive shell takes no notice of SIGTERM. It ends when its terminal hangs up.
    signal(now ? 'SIGKILL' : t.kind === 'shell' ? 'SIGHUP' : 'SIGTERM')
    if (now) return
    // What is still there after three seconds is killed, also when its tab has been closed by then.
    const late = setTimeout(() => signal('SIGKILL'), 3000)
    proc.onExit(() => clearTimeout(late))
  }

  close(id: string) {
    const t = this.all.get(id)
    if (!t) return
    this.all.delete(id)
    clearTimeout(t.timer)
    this.tree(t, false)
    t.proc = undefined
  }

  closeRoom(room: string) { for (const t of [...this.all.values()]) if (t.room === room) this.close(t.id) }

  // The app is quitting: nothing is left running, and no timer will fire to finish a polite stop.
  stopAll() {
    for (const t of this.all.values()) { clearTimeout(t.timer); this.tree(t, true); t.proc = undefined }
    this.all.clear()
  }
}
