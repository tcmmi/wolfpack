import type { AgentInfo } from './types'

export const tools = {
  claude: { pkg: '@anthropic-ai/claude-code', brew: 'claude-code', winget: 'Anthropic.ClaudeCode', native: 'update', cask: true },
  codex: { pkg: '@openai/codex', brew: 'codex', winget: 'OpenAI.Codex', native: '', cask: true },
  opencode: { pkg: 'opencode-ai', brew: 'opencode', winget: 'SST.OpenCode', native: 'upgrade', cask: false },
  gemini: { pkg: '@google/gemini-cli', brew: 'gemini-cli', winget: 'Google.GeminiCLI', native: '', cask: false },
}

export type ToolId = keyof typeof tools
export type Installation = { how: 'native' | 'npm' | 'pnpm' | 'bun' | 'brew' | 'winget' | 'scoop' | 'choco' | 'unknown'; prefix?: string }
export type ToolVersion = Installation & { id: ToolId; installed?: string; newest?: string; canUpdate: boolean; line: string; update?: ToolUpdate }
export type ToolUpdate = { id: ToolId; state: 'queued' | 'running' | 'done' | 'old' | 'failed' | 'stopped'; version?: string; newest?: string; error?: string }

export const isTool = (id: unknown): id is ToolId => typeof id === 'string' && Object.hasOwn(tools, id)

export function autoNote(u: ToolUpdate, name: string) {
  if (u.state === 'done') return `Updated ${name} to ${u.version}`
  if (u.state === 'old') return `${name} is still at ${u.version}: the installer did not bring ${u.newest}. Wolfpack tries again tomorrow.`
  if (u.state === 'failed') return `${name} could not be updated: ${u.error ?? 'it did not finish'}. Wolfpack tries again tomorrow.`
}

// Further logins and connectors named by the person can use the same executable.
export function toolFor(a: Pick<AgentInfo, 'id' | 'kin' | 'via' | 'bin'>) {
  if (a.via !== 'cli') return
  const id = a.bin?.replace(/\.(exe|cmd|bat)$/i, '').toLowerCase() ?? a.kin ?? a.id
  return isTool(id) ? id : undefined
}

export const release = (v: unknown): v is string => typeof v === 'string' && /^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(v)

// --version may name the tool. A warning about the version of Node is not an answer.
export function versionOf(out: string) {
  for (const line of out.split(/\r?\n/)) {
    const v = /^(?:(?:codex(?:-cli)?|claude(?: code)?|gemini(?: cli)?|opencode) )?v?([\d.]+)(?: \(Claude Code\))?$/i.exec(line.trim())?.[1]
    if (release(v)) return v
  }
}

export function newer(a?: string, b?: string) {
  if (!release(a) || !release(b)) return false
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

// The outer package manager owns the update even when its package contains a node_modules tree.
export function owner(id: ToolId, paths: string[]): Installation {
  const files = paths.map((p) => p.replace(/\\/g, '/').toLowerCase())
  const any = (pattern: RegExp) => files.some((p) => pattern.test(p))
  if (any(/\/winget\/(?:packages|links)\//)) return { how: 'winget' }
  if (any(/\/scoop\/(?:apps|shims)\//)) return { how: 'scoop' }
  if (any(/\/chocolatey\/(?:lib|bin)\//)) return { how: 'choco' }
  // Homebrew may own Node while npm owns the agent installed with it.
  if (files.some((p) => p.includes(`/cellar/${tools[id].brew}/`) || p.includes(`/caskroom/${tools[id].brew}/`))) return { how: 'brew' }
  if (any(/\/node_modules\/\.bin\//)) return { how: 'unknown' }
  if (any(/\/pnpm\/(?:global\/|(?:bin\/)?[^/]+$)|\/\.pnpm-global\//)) return { how: 'pnpm' }
  if (any(/\/\.bun\/(?:bin|install\/global)\//)) return { how: 'bun' }

  const pkg = `/node_modules/${tools[id].pkg}/`
  for (const [i, path] of files.entries()) {
    const at = path.indexOf(pkg)
    if (at < 0) continue
    const unix = path.slice(0, at).endsWith('/lib') && !any(/\.(cmd|bat)$/)
    if (!unix && !/^[a-z]:\//.test(path) && !any(/\.(cmd|bat)$/)) continue
    const prefix = paths[i].slice(0, unix ? at - 4 : at)
    if (prefix && !/[\x00-\x1f]/.test(prefix)) return { how: 'npm', prefix }
  }
  if (id === 'claude' && any(/\/\.local\/(?:bin\/claude(?:\.exe)?|share\/claude\/versions\/[\d.]+(?:\.exe)?)$/)) return { how: 'native' }
  if (id === 'opencode' && any(/\/\.opencode\/bin\/opencode(?:\.exe)?$/)) return { how: 'native' }
  return { how: 'unknown' }
}

export type UpdateCommand = { program?: string; args: string[]; line: string }

// Only the displayed copy uses quotes. The runner always takes separate arguments.
export function commandFor(id: ToolId, { how, prefix }: Installation): UpdateCommand {
  const t = tools[id]
  const pkg = `${t.pkg}@latest`
  const run = (program: string, ...args: string[]) => {
    const quote = (s: string) => /^[\w@./:+\\-]+$/.test(s) ? s : `'${s.replace(/'/g, /^[a-z]:[\\/]/i.test(s) ? "''" : "'\\''")}'`
    return { program, args, line: [program, ...args.map(quote)].join(' ') }
  }
  if (how === 'native' && t.native) return run(id, t.native)
  if (how === 'npm' && prefix) return run('npm', 'install', '-g', '--prefix', prefix, pkg)
  if (how === 'pnpm' || how === 'bun') return run(how, 'add', '-g', pkg)
  if (how === 'brew') return run('brew', 'upgrade', ...(t.cask ? ['--cask'] : []), t.brew)
  const line = how === 'winget' ? `winget upgrade --id ${t.winget} --exact`
    : how === 'scoop' ? `scoop update ${t.brew}`
    : how === 'choco' ? `choco upgrade ${t.brew}`
    : t.native ? `${id} ${t.native}` : `Update ${id} with its original installer.`
  return { args: [], line }
}
