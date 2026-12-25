import { execFile, execFileSync, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { constants as osConstants, setPriority } from 'node:os'
import { delimiter, join } from 'node:path'

export const isWin = process.platform === 'win32'

const comspec = () => process.env.ComSpec || 'cmd.exe'
const isBatch = (file: string) => isWin && /\.(cmd|bat)$/i.test(file)

// Use the same process group as a turn. A timeout built into execFile would stop just the shim.
function collect(file: string, args: string[], timeout: number, base: NodeJS.ProcessEnv, max: number) {
  return new Promise<{ ok: boolean; out: string }>((done) => {
    let child: ChildProcess
    try { child = launch(file, args, { env: base, stdio: ['ignore', 'pipe', 'pipe'] }) }
    catch { return done({ ok: false, out: '' }) }
    const chunks: Buffer[][] = [[], []]
    let cut = false
    const cancel = () => {
      if (cut) return
      cut = true
      stop(child)
      // No inherited output pipe should hold the lookup open after its process is gone.
      child.stdout?.destroy()
      child.stderr?.destroy()
    }
    const timer = timeout > 0 ? setTimeout(cancel, timeout) : undefined
    const take = (i: number) => {
      let size = 0
      return (b: Buffer) => {
        if ((size += b.length) > max) return cancel()
        chunks[i].push(b)
      }
    }
    child.stdout?.on('data', take(0))
    child.stderr?.on('data', take(1))
    const finish = (code: number | null) => {
      clearTimeout(timer)
      const out = cut ? '' : Buffer.concat(chunks[0].length ? chunks[0] : chunks[1]).toString()
      done({ ok: !cut && code === 0, out })
    }
    child.once('error', () => finish(null))
    child.once('close', finish)
  })
}

// A verbose model list can be several megabytes. Never use a partial list from a cut-off tool.
export async function capture(file: string, args: string[], timeout = 6000, env = process.env) {
  return (await collect(file, args, timeout, env, 1 << 24)).out
}

// Apps started from the Dock or a desktop launcher never see the PATH a shell profile sets up,
// which is where npm, Homebrew and ~/.local/bin usually come from. Ask the user's shell once.
let cached: Promise<string> | null = null
// Check again looks afresh, so a tool installed while the app was open is found.
export function resetPath() { cached = null }
export function loginPath() { return (cached ??= findPath()) }

async function findPath() {
  const first = process.env.WOLFPACK_PATH?.split(delimiter) ?? []
  // Tests look in their own folders and nowhere else, so what is installed here cannot leak in.
  if (process.env.WOLFPACK_PATH_ONLY) return unique(first)
  const home = process.env.HOME || process.env.USERPROFILE || ''
  if (isWin) {
    // Installers write the user's PATH to the registry, which this process never rereads, so the
    // usual per-user install folders are added by hand.
    const app = process.env.APPDATA, local = process.env.LOCALAPPDATA, prog = process.env.ProgramFiles
    const extra = [
      app && join(app, 'npm'), home && join(home, '.local', 'bin'), home && join(home, '.bun', 'bin'), home && join(home, '.cargo', 'bin'),
      home && join(home, 'scoop', 'shims'), local && join(local, 'agy', 'bin'), home && join(home, '.kimi-code', 'bin'), local && join(local, 'devin', 'cli', 'bin'), local && join(local, 'qwen-code', 'bin'), local && join(local, 'Programs', 'muse'), home && join(home, '.grok', 'bin'), local && join(local, 'pnpm'), local && join(local, 'Volta', 'bin'), local && join(local, 'Programs', 'Ollama'), prog && join(prog, 'nodejs'), prog && join(prog, 'Git', 'cmd'),
    ]
    return unique([...first, ...(process.env.Path || process.env.PATH || '').split(delimiter), ...extra])
  }
  const sh = process.env.SHELL || '/bin/zsh'
  // Interactive too, since nvm, fnm, volta, asdf, bun and pnpm set PATH up in ~/.zshrc or ~/.bashrc.
  // The marker skips whatever the rc files print; a shell that hangs falls back to a login one.
  const ask = async (flags: string, ms: number) => {
    const out = await capture(sh, [flags, 'printf "__PATH__%s__END__" "$PATH"'], ms)
    return out.match(/__PATH__(.*?)__END__/s)?.[1].trim() ?? ''
  }
  const found = (await ask('-ilc', 8000)) || (await ask('-lc', 4000))
  const extra = ['.local/bin', '.npm-global/bin', '.bun/bin', '.cargo/bin', '.volta/bin', '.kimi-code/bin', '.grok/bin'].map((d) => `${home}/${d}`)
  return unique([...first, ...(found || process.env.PATH || '').split(delimiter), ...extra, '/opt/homebrew/bin', '/usr/local/bin'])
}

const unique = (dirs: (string | undefined | '')[]) => [...new Set(dirs.filter(Boolean))].join(delimiter)

export async function env(extra: Record<string, string> = {}) {
  return { ...process.env, PATH: await loginPath(), NO_COLOR: '1', FORCE_COLOR: '0', ...extra }
}

// The first line of `command -v` or where.exe output that is a real path. Both print other things
// too: where.exe its "INFO: Could not find files" note, the shell a builtin's bare name.
export function firstPath(out: string, win = isWin) {
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter((l) => (win ? /^([a-z]:\\|\\\\)/i : /^\//).test(l))
  // npm puts an extensionless shell shim first on Windows, which cannot be started directly.
  return (win && lines.find((l) => /\.(exe|cmd|bat|com)$/i.test(l))) || lines[0] || ''
}

export async function which(bin: string) {
  if (!/^[\w.@+-]+$/.test(bin)) return ''
  const e = await env()
  if (isWin) return searchWin(bin, e.PATH) || firstPath(await capture('where.exe', [bin], 4000, e))
  return firstPath(await capture('/bin/sh', ['-c', `command -v ${bin}`], 4000, e))
}

// The search where.exe does, done here: where.exe prints in the console's code page, which mangles
// a user folder with letters outside it, while PATH arrives in Node intact.
function searchWin(bin: string, path: string) {
  const exts = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter((x) => /^\.(com|exe|bat|cmd)$/i.test(x))
  const names = /\.(com|exe|bat|cmd)$/i.test(bin) ? [bin] : exts.map((x) => bin + x.toLowerCase())
  for (const dir of path.split(delimiter)) {
    const d = dir.replace(/^"|"$/g, '')
    if (!d) continue
    for (const n of names) if (existsSync(join(d, n))) return join(d, n)
  }
  return ''
}

export async function version(path: string) {
  const out = await capture(path, ['--version'], 6000, await env())
  return out.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? ''
}

// Whether a tool really starts. A file on the PATH is not proof: it can be a shim left behind by
// an uninstall, a link to something that moved, a build for another kind of computer. Only one
// that answers --version without failing, in time, counts as installed. Asked something else, it
// says whether that ended well.
export async function probe(path: string, timeout = 10000, args = ['--version'], extra: Record<string, string> = {}): Promise<{ ok: boolean; version: string; out: string }> {
  const { ok, out } = await collect(path, args, timeout, await env(extra), 1 << 20)
  return { ok, version: out.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? '', out }
}

// A terminal of the person's own with one command running in it, left open so what it said can be
// read. script: a line for PowerShell on Windows and for sh elsewhere, as install lines are.
export async function terminal(title: string, line: string, base: Record<string, string | undefined>, script = false) {
  const opts = { env: base, detached: true, stdio: 'ignore' as const }
  if (process.platform === 'win32') {
    const run = script ? `powershell -NoLogo -NoExit -ExecutionPolicy Bypass -Command "${line}"` : line
    spawn(comspec(), [`/d /c start "${title}" ${script ? run : `cmd /k "${run}"`}`], { ...opts, windowsHide: false, windowsVerbatimArguments: true }).unref()
  } else if (process.platform === 'darwin') spawn('osascript', ['-e', `tell application "Terminal" to do script ${JSON.stringify(line)}`, '-e', 'tell application "Terminal" to activate'], opts).unref()
  else spawn('x-terminal-emulator', ['-e', 'sh', '-c', `${line}; exec $SHELL`], opts).on('error', () => {}).unref()
}

// Git, when it really starts. Apple's /usr/bin/git is a stub until the developer tools are
// installed, and running it opens their install dialog. xcode-select -p answers quietly whether
// they are there.
export async function findGit() {
  const git = await which('git')
  const stub = process.platform === 'darwin' && git === '/usr/bin/git'
  return git && (!stub || (await probe('/usr/bin/xcode-select', 10000, ['-p'])).ok) && (await probe(git)).ok ? git : ''
}

// A file the person pointed at by its path: there, a file, and allowed to run.
export function runnable(path: string) {
  try {
    if (!statSync(path).isFile()) return false
    if (!isWin) accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

// The user's own shell for `!` commands, so aliases and profiles behave as they do in a terminal.
export function shellFor(command: string) {
  // cmd.exe reads the line itself. Left to Node, every " in the command would arrive as \".
  if (isWin) return { file: comspec(), args: ['/d', '/s', '/c', `"${command}"`], raw: true }
  return { file: process.env.SHELL || '/bin/sh', args: ['-lc', command], raw: false }
}

// A .cmd or .bat line for cmd.exe. Each argument is quoted the way the program's C runtime splits
// them, then every character cmd.exe treats specially gets a caret, quotes included, so cmd never
// enters a quoted stretch where carets stop counting. It gets carets twice: an npm shim hands its
// arguments on with %*, and cmd parses them a second time there. Newlines cannot be carried at
// all, which is why connectors put long or multi-line requests in a file.
const META = /([()\][%!^"`<>&|;, *?])/g
export function cmdLine(path: string, args: string[]) {
  const arg = (s: string) => {
    const quoted = `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
    return quoted.replace(META, '^$1').replace(META, '^$1')
  }
  return [path.replace(META, '^$1'), ...args.map(arg)].join(' ')
}

// npm installs CLIs on Windows as .cmd shims, which only cmd.exe can start. Elsewhere each process
// leads its own group, so stopping it reaches whatever it started too.
export function launch(path: string, args: string[], options: SpawnOptions) {
  const child = isBatch(path)
    ? spawn(comspec(), ['/d', '/s', '/c', `"${cmdLine(path, args)}"`], { ...options, windowsVerbatimArguments: true, windowsHide: true })
    : spawn(path, args, { detached: !isWin, ...options, windowsHide: true })
  // Editors and local servers are deliberately detached and belong to the person.
  if (!options.detached) track(child)
  return lowered(child)
}

const active = new Set<ChildProcess>()
function track(child: ChildProcess) {
  if (!isWin || !child.pid) return
  active.add(child)
  child.once('exit', () => active.delete(child))
}

// Agents run a little behind the person's own typing, so the window stays smooth while they build.
// Set after the start, which is when the process id is known; whatever the process starts from
// then on inherits it. A process that already ended, or a system that refuses, just runs as it was.
function lowered<T extends { pid?: number }>(child: T): T {
  try { if (child.pid) setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL) } catch { /* the turn matters more than its priority */ }
  return child
}

type Child = { pid?: number; exitCode?: number | null; signalCode?: string | null; kill: (s?: NodeJS.Signals) => boolean }

function signal(child: Child, sig: NodeJS.Signals) {
  try {
    process.kill(-child.pid!, sig)
  } catch {
    if (child.exitCode === null) try { child.kill(sig) } catch {}
  }
}

const stopping = new Set<Child>()

function endTree(child: Child, now = false) {
  // A delayed Stop may run after the process has gone and its PID can be reused.
  if (!child.pid || child.exitCode != null || child.signalCode != null) return
  // On quit, exit events for trees already stopped may still be waiting for the event loop.
  if (now) try { process.kill(child.pid, 0) } catch { return }
  const file = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
  const args = ['/pid', String(child.pid), '/t', '/f']
  const fallback = () => { if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL') }
  try {
    if (now) execFileSync(file, args, { windowsHide: true, stdio: 'ignore', timeout: 5000 })
    else execFile(file, args, { windowsHide: true }, (err) => { if (err) fallback() })
  } catch { fallback() }
}

// Stop asks politely, then insists: a process that ignores SIGTERM, or left children behind, is
// killed after three seconds so nothing keeps running or holds the room's queue.
export function stop(child: Child) {
  if (isWin && child.pid) return endTree(child)
  if (!child.pid) return void child.kill('SIGTERM')
  signal(child, 'SIGTERM')
  stopping.add(child)
  setTimeout(() => { if (stopping.delete(child)) signal(child, 'SIGKILL') }, 3000).unref?.()
}

// On quit there may be no time left for a timer or even an asynchronous taskkill.
export function finishStops() {
  for (const child of active) endTree(child, true)
  active.clear()
  for (const child of stopping) signal(child, 'SIGKILL')
  stopping.clear()
}
