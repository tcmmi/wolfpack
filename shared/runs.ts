// What a folder offers to run, and the small pure helpers of the terminal drawer. Nothing here starts
// anything or reads a disk: the caller says what is in the folder, so every rule can be tested.

export type Offer = {
  id: string
  label: string
  // Shown to the person before it runs the first time, and what the shell is given.
  command: string
  // The file the name was read from.
  source: string
  // Main offers lead the menu; the rest follow under More.
  main: boolean
  // What stands behind the name: the script with the hooks around it, or the lines of the recipe.
  runs: string[]
  // Stands for all of it, and for whatever in that file it could reach. A yes holds for this and no other.
  proof: string
}

export type Folder = {
  // Whether a file or folder of that name is there, relative to the folder.
  has: (name: string) => boolean
  read: (name: string) => string | undefined
  // Shortens what an offer stands for to something that can be kept and compared.
  sign?: (text: string) => string
}

// Said when a button would run something other than what was allowed.
export const CHANGED = 'What this runs has changed since you allowed it. Look at it again before it starts'

export type Offered = { manager: string; offers: Offer[] }

// What the main process tells the window about its shells and runs.
export type TermInfo = { id: string; room: string; name: string; shell: string; kind: 'shell' | 'run'; state: 'running' | 'ended'; code?: number; command?: string; pid?: number }
export type RunInfo = { id: string; room: string; offer: string; label: string; command: string; proof: string; state: RunState; code?: number; address?: string; at: number }

// A script name goes into a command line, so only plain ones are offered: a name with a space, a
// quote or a semicolon in it is ignored, never escaped.
const PLAIN = /^[A-Za-z0-9][\w:.@/-]{0,60}$/
const FIRST = ['dev', 'start', 'test', 'build', 'lint']
const SOON = ['dev', 'run', 'start', 'serve', 'test', 'build', 'lint', 'check']
const MANY = 40

const rank = (names: string[], order: string[]) => [...names].sort((a, b) => {
  const x = order.indexOf(a), y = order.indexOf(b)
  return (x < 0 ? order.length : x) - (y < 0 ? order.length : y)
})

function json(text: string | undefined): Record<string, any> | undefined {
  if (!text) return undefined
  try {
    const v = JSON.parse(text.replace(/^\uFEFF/, ''))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined
  } catch { return undefined }
}

// The package manager comes from the lock file, as every tool does; the packageManager field
// decides only when no lock file is there.
export function managerOf(folder: Folder, pkg?: Record<string, any>) {
  if (folder.has('pnpm-lock.yaml')) return 'pnpm'
  if (folder.has('yarn.lock')) return 'yarn'
  if (folder.has('bun.lock') || folder.has('bun.lockb')) return 'bun'
  if (folder.has('package-lock.json') || folder.has('npm-shrinkwrap.json')) return 'npm'
  const field = typeof pkg?.packageManager === 'string' ? pkg.packageManager.split('@')[0] : ''
  return ['pnpm', 'yarn', 'bun', 'npm'].includes(field) ? field : 'npm'
}

type Found = Omit<Offer, 'proof'> & { basis: string }

const run = (manager: string, script: string) => manager === 'yarn' ? `yarn ${script}` : `${manager} run ${script}`

function scripts(folder: Folder): { manager: string; offers: Found[] } | undefined {
  const pkg = json(folder.read('package.json'))
  const all = pkg?.scripts
  if (!all || typeof all !== 'object') return undefined
  const names = Object.keys(all).filter((n) => typeof all[n] === 'string' && PLAIN.test(n))
  // pre and post hooks run by themselves around the script they belong to.
  const own = names.filter((n) => !(/^(pre|post)/.test(n) && names.includes(n.replace(/^(pre|post)/, ''))))
  if (!own.length) return undefined
  const manager = managerOf(folder, pkg)
  const first = rank(own.filter((n) => FIRST.includes(n)), FIRST)
  const rest = own.filter((n) => !FIRST.includes(n))
  const lines = (n: string) => [`pre${n}`, n, `post${n}`].filter((x) => typeof all[x] === 'string').map((x) => `${x}: ${all[x]}`)
  // A script can call any other by name, so a change to one of them is a change to all.
  const basis = JSON.stringify(all)
  return { manager, offers: [...first, ...rest].slice(0, MANY).map((n) => ({ id: `package.json:${n}`, label: n, command: run(manager, n), source: 'package.json', main: FIRST.includes(n), runs: lines(n), basis })) }
}

// A recipe is the line with its name and the indented ones under it.
function recipe(text: string, name: string) {
  const rows = text.split(/\r?\n/), out: string[] = []
  const head = new RegExp(`^@?${name.replace(/[.\\-]/g, '\\$&')}(?![\\w.-])[^:]*:(?!=)`)
  for (let i = 0; i < rows.length; i++) {
    if (!head.test(rows[i])) continue
    out.push(rows[i].trim())
    while (i + 1 < rows.length && (/^[ \t]/.test(rows[i + 1]) || !rows[i + 1].trim())) if (rows[++i].trim()) out.push(`  ${rows[i].trim()}`)
  }
  return out
}

function make(folder: Folder): Found[] {
  const text = folder.read('Makefile') ?? folder.read('makefile') ?? folder.read('GNUmakefile')
  if (text === undefined) return []
  const names: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Za-z][\w.-]*)\s*:(?![=:])/.exec(line)
    if (m && !names.includes(m[1])) names.push(m[1])
  }
  return rank(names, SOON).slice(0, MANY).map((n) => ({ id: `Makefile:${n}`, label: n, command: `make ${n}`, source: 'Makefile', main: SOON.includes(n), runs: recipe(text, n), basis: text }))
}

function just(folder: Folder): Found[] {
  const text = ['justfile', 'Justfile', '.justfile'].map((f) => folder.read(f)).find((t) => t !== undefined)
  if (text === undefined) return []
  const names: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^@?([A-Za-z][\w-]*)((?:[ \t]+[+*$]?\w+(?:=(?:"[^"]*"|'[^']*'|\S+))?)*)[ \t]*:(?!=)/.exec(line)
    if (!m || /^(set|alias|export|import|mod)$/.test(m[1])) continue
    // A recipe that needs an argument cannot be started by a button.
    if (m[2].split(/\s+/).some((p) => p && !p.includes('=') && !/^[+*$]/.test(p))) continue
    if (!names.includes(m[1])) names.push(m[1])
  }
  return rank(names, SOON).slice(0, MANY).map((n) => ({ id: `justfile:${n}`, label: n, command: `just ${n}`, source: 'justfile', main: SOON.includes(n), runs: recipe(text, n), basis: text }))
}

// The plain tables of a pyproject.toml, read by line: no TOML parser, and nothing that needs one
// (a table behind a dotted key, an inline table over several lines) is guessed at.
function section(text: string, names: string[]) {
  const out: { name: string; lines: string[] }[] = []
  let on = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const head = /^\[([^\]]+)\]$/.exec(line)
    if (head) { on = names.includes(head[1].trim()); continue }
    const key = on && /^"?([A-Za-z][\w.-]*)"?\s*=/.exec(line)
    if (key) out.push({ name: key[1], lines: [line] })
    // A value over several lines belongs to the name above it.
    else if (on && line) out.at(-1)?.lines.push(`  ${line}`)
  }
  return out
}

function python(folder: Folder): Found[] {
  const text = folder.read('pyproject.toml')
  if (text === undefined) return []
  const uv = folder.has('uv.lock')
  const found: Found[] = []
  const add = (all: { name: string; lines: string[] }[], command: (n: string) => string) => {
    const basis = all.flatMap((x) => x.lines).join('\n')
    for (const { name: n, lines } of all) if (PLAIN.test(n) && !found.some((o) => o.label === n)) found.push({ id: `pyproject.toml:${n}`, label: n, command: command(n), source: 'pyproject.toml', main: SOON.includes(n), runs: lines, basis })
  }
  add(section(text, ['tool.poe.tasks']), (n) => `poe ${n}`)
  add(section(text, ['tool.pdm.scripts']), (n) => `pdm run ${n}`)
  add(section(text, ['project.scripts', 'tool.poetry.scripts']), (n) => (uv ? `uv run ${n}` : n))
  return found.slice(0, MANY)
}

function other(folder: Folder): Found[] {
  const found: Found[] = []
  const add = (source: string, label: string, command: string, main: boolean, basis = '') => found.push({ id: `${source}:${label}`, label, command, source, main, runs: [], basis })
  if (folder.has('Cargo.toml')) {
    const bin = folder.has('src/main.rs') || /^\[\[bin\]\]/m.test(folder.read('Cargo.toml') ?? '')
    if (bin) add('Cargo.toml', 'run', 'cargo run', true)
    add('Cargo.toml', 'test', 'cargo test', true)
    add('Cargo.toml', 'build', 'cargo build', true)
  }
  if (folder.has('go.mod')) {
    if (folder.has('main.go')) add('go.mod', 'run', 'go run .', true)
    add('go.mod', 'test', 'go test ./...', true)
    add('go.mod', 'build', 'go build ./...', true)
  }
  const compose = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'].find((f) => folder.has(f))
  if (compose) {
    const text = [compose, compose.replace(/\.(ya?ml)$/, '.override.$1')].map((f) => folder.read(f) ?? '').join('\n')
    add(compose, 'up', 'docker compose up', true, text)
    add(compose, 'build', 'docker compose build', false, text)
    add(compose, 'down', 'docker compose down', false, text)
  }
  return found
}

export function offersFor(folder: Folder): Offered {
  const js = scripts(folder)
  const sign = folder.sign ?? ((t: string) => t)
  const all = [...(js?.offers ?? []), ...make(folder), ...just(folder), ...python(folder), ...other(folder)]
  return { manager: js?.manager ?? '', offers: all.map(({ basis, ...o }) => ({ ...o, proof: sign([o.id, o.command, ...o.runs, basis].join('\0')) })) }
}

// --- Output ---------------------------------------------------------------------------------

// Colour, cursor and title sequences, and the hyperlink and window title ones that end in a bell.
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[()][A-Za-z0-9]|\u001b[=>]/g
export const plain = (text: string) => text.replace(ANSI, '').replace(/\r(?!\n)/g, '\n')

const HOST = /(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\])/i

// The address a dev server prints, or null. Only this computer's own: a Network line with the
// address of the machine on the LAN is never offered, since Open is for the person's own browser tab.
export function localAddress(output: string): string | null {
  const text = plain(output)
  const url = new RegExp(`\\bhttps?://(${HOST.source})(?::(\\d{1,5}))?(/[^\\s"'<>)\\]]*)?`, 'i').exec(text)
  const fix = (host: string, port: string | undefined, path = '') => {
    const n = port ? Number(port) : 0
    if (port && (n < 1 || n > 65535)) return null
    const h = /^(0\.0\.0\.0|\[::\])$/.test(host) ? 'localhost' : host.toLowerCase()
    return `http://${h}${port ? ':' + n : ''}${path.replace(/[.,;:]+$/, '') || '/'}`
  }
  if (url) return fix(url[1], url[2], url[3])
  const bare = new RegExp(`(?:^|[\\s(])(${HOST.source}):(\\d{2,5})(/[^\\s"'<>)\\]]*)?`, 'i').exec(text)
  if (bare) return fix(bare[1], bare[2], bare[3])
  const port = /\b(?:listening|running|serving|started|ready|available)\b[^\n]{0,40}?\bport\s*:?\s*(\d{2,5})\b/i.exec(text) ?? /\b(?:listening|serving)\s+(?:on|at)\s+:(\d{2,5})\b/i.exec(text)
  return port ? fix('localhost', port[1]) : null
}

// What a run is doing, in words for its button.
export type RunState = 'running' | 'ended' | 'failed' | 'stopped'
export const runWords = (state: RunState, code?: number | null) =>
  state === 'running' ? 'running' : state === 'ended' ? 'ended well' : state === 'stopped' ? 'stopped' : `failed${typeof code === 'number' ? `, code ${code}` : ''}`

// Output for the message box: the command when it is known, and the end of what was printed.
export function quoteOutput(command: string, output: string, max = 4000, lines = 80) {
  let body = plain(output).split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n{4,}/g, '\n\n\n').replace(/^\n+|\n+$/g, '')
  let cut = false
  const rows = body.split('\n')
  if (rows.length > lines) { body = rows.slice(-lines).join('\n'); cut = true }
  if (body.length > max) {
    body = body.slice(-max)
    // Begin at a line of its own, not in the middle of one.
    const at = body.indexOf('\n')
    if (at >= 0 && at < body.length - 1) body = body.slice(at + 1)
    cut = true
  }
  const ticks = '`'.repeat(Math.max(3, ...(body.match(/`+/g) ?? []).map((t) => t.length + 1)))
  const head = command.trim() ? `$ ${command.trim()}\n` : ''
  return `${ticks}text\n${head}${cut ? '(earlier output left out)\n' : ''}${body}\n${ticks}`
}

// What a paste puts into a shell. A line break at its end would press Enter by itself, so it is left
// out; more than one line is asked about first.
export function pasteOf(text: string) {
  const body = text.replace(/[\r\n]+$/, '')
  return { text: body, lines: body.split(/\r\n|\r|\n/).length, cut: body !== text }
}

// A prompt is what a shell leaves at the cursor when it waits: the line ends in one of these.
export const atPrompt = (line: string) => /[>$#%❯»]\s*$/.test(line.replace(/\s+$/, '') + ' ') && line.trim().length > 0

// The words of a command for a tab: the line as typed, short.
export function tabName(line: string, max = 24) {
  const words = line.trim().replace(/^(sudo|time)\s+/, '').replace(/\s+/g, ' ')
  return words.length > max ? `${words.slice(0, max - 1)}…` : words
}

// What the person has typed on the line so far, from the keys sent to a shell. Escape sequences
// (arrows, function keys) are not text; backspace and Ctrl+U edit it; Enter finishes it.
export function typing(line: string, keys: string): { line: string; entered?: string } {
  let now = line
  let entered: string | undefined
  for (let i = 0; i < keys.length; i++) {
    const c = keys[i]
    if (c === '\u001b') { i = skip(keys, i); continue }
    if (c === '\r' || c === '\n') { if (now.trim()) entered = now; now = ''; continue }
    if (c === '\u007f' || c === '\b') { now = now.slice(0, -1); continue }
    if (c === '\u0015' || c === '\u0003' || c === '\u0004') { now = ''; continue }
    if (c >= ' ') now += c
  }
  return entered === undefined ? { line: now } : { line: now, entered }
}
function skip(keys: string, at: number) {
  const next = keys[at + 1]
  if (next !== '[' && next !== 'O') return at + (next ? 1 : 0)
  let i = at + 2
  while (i < keys.length && !/[@-~]/.test(keys[i])) i++
  return i
}
