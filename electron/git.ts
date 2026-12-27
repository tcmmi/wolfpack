import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, readSync, closeSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { hidden } from '../shared/files'
import { FORMER_DRAWER } from '../shared/former'
import { parseRemote, prUrl, secretWhy, type GitFile, type GitRemote, type GitStatus } from '../shared/git'

// Where a folder's info/exclude lives. In a worktree .git is a file naming the real git dir,
// whose commondir in turn names the main repository's git dir, where the one exclude file for
// every worktree sits. Attachments kept out of git go through here, never a guessed path.
export function gitExcludePath(folder: string): string | null {
  try {
    const dot = join(folder, '.git')
    let gitDir = resolve(dot)
    // Links are followed: one that leads to a repository's own folder is read like that folder.
    if (statSync(dot).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'))
      if (!m) return null
      gitDir = resolve(folder, m[1].trim())
    }
    const commonFile = join(gitDir, 'commondir')
    const common = existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, 'utf8').trim()) : gitDir
    return join(common, 'info', 'exclude')
  } catch { return null }
}

// Keeps the app's own drawer in a folder out of what git takes in, whatever the folder's ignore rules
// say: older ones name the drawer from before the app was renamed. A worktree's .git is a file, so
// the exclude file is found through git itself.
export function hideDrawer(folder: string) {
  try {
    const exclude = gitExcludePath(folder)
    if (exclude && existsSync(dirname(exclude)) && !(existsSync(exclude) && readFileSync(exclude, 'utf8').includes('.wolfpack/'))) appendFileSync(exclude, '\n.wolfpack/\n')
  } catch {}
}

// The repository a folder is in and where it is kept: origin, else the first remote there is, read
// from git's own config, so it needs no git on this computer. The folder may be deep inside it. A
// repository of the whole home folder, as some keep for their settings, is not the project's.
export function remoteIn(folder: string): { host: string; path: string } | null {
  const home = resolve(homedir())
  for (let dir = resolve(folder); dir !== home && dirname(dir) !== dir; dir = dirname(dir)) {
    const exclude = existsSync(join(dir, '.git')) ? gitExcludePath(dir) : null
    if (!exclude) continue
    let text = ''
    try { text = readFileSync(join(dirname(dirname(exclude)), 'config'), 'utf8') } catch { return null }
    const remotes: { name: string; url: string }[] = []
    let section = ''
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim()
      const head = /^\[\s*remote\s+"([^"]+)"\s*\]$/.exec(line)
      if (head || line.startsWith('[')) { section = head?.[1] ?? ''; continue }
      const url = section ? /^url\s*=\s*(.+)$/.exec(line)?.[1]?.trim() : undefined
      if (url) remotes.push({ name: section, url })
    }
    const pick = remotes.find((r) => r.name === 'origin') ?? remotes[0]
    return pick ? parseRemote(pick.url) : null
  }
  return null
}
import { env, findGit, stop } from './system'

// The person's own git, started without a shell and without ever asking for a password. One
// operation per folder at a time, because two git processes on one index lock each other out.
// Output is capped, so a huge folder or a long hook cannot flood the window or the memory.

export type RunResult = { code: number | null; out: string; err: string; stopped?: boolean; timedOut?: boolean }
export type CommitOptions = { files: string[]; message: string; push?: boolean; branch?: string }
export type CommitResult = { ok: boolean; error?: string; out?: string; hash?: string; branch?: string; pushed?: boolean; pushError?: string; stopped?: boolean }
export type PrResult = { ok: boolean; error?: string; url?: string; title?: string; body?: string; base?: string; branch?: string }
export type DiscardResult = { ok: boolean; error?: string; undo?: string }

const MAX_OUT = 8 << 20
const MAX_FILES = 2000
const PATCH_CAP = 120_000

let cachedGit: Promise<string> | undefined
const gitBin = () => (cachedGit ??= findGit())

const locks = new Map<string, Promise<unknown>>()
// One folder, one writer: the next job waits for the one before, however it ended.
export function serialGit<T>(folder: string, job: () => Promise<T>): Promise<T> {
  const key = resolve(folder)
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.then(job, job)
  locks.set(key, next.catch(() => {}))
  return next
}

type Active = { child: ChildProcess; mark: () => void }
const active = new Map<string, Set<Active>>()

// Stops what is running in a folder: a hook that goes on too long, a push on a slow network. A room
// can sit deeper in the repository or reach it through a link, while a commit runs at its real top.
export async function stopGit(folder: string) {
  for (const key of new Set([resolve(folder), await gitRoot(folder)])) for (const a of (key && active.get(key)) || []) {
    a.mark()
    stop(a.child)
  }
}

// A folder can come with its .git from anywhere, and is read the moment it is picked. So git is
// told not to start the programs its config can name for a read: a file watcher, a signature check,
// a diff tool or a text converter. Hooks and signing on a commit run as git runs them.
const QUIET = ['-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false']
// Counting lines goes on in the background, and does not write down the times of the files it saw, for
// which git would lock the repository.
const plain = (args: string[]) => (args[0] === 'diff' ? [...(args.includes('--numstat') ? ['-c', 'diff.autoRefreshIndex=false'] : []), 'diff', '--no-ext-diff', '--no-textconv', ...args.slice(1)] : args)

export async function runGit(folder: string, args: string[], opts: { timeout?: number; onLine?: (line: string) => void; indexFile?: string; extraEnv?: Record<string, string> } = {}): Promise<RunResult> {
  const git = await gitBin()
  if (!git) return { code: -1, out: '', err: 'Git is not installed on this computer' }
  // Looking at a repository takes no lock on it: the person or an agent may be committing right then.
  const e = await env({ GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...(opts.indexFile ? { GIT_INDEX_FILE: opts.indexFile } : {}), ...(opts.extraEnv ?? {}) })
  const key = resolve(folder)
  return new Promise((done) => {
    let child: ChildProcess
    try {
      // A process group of its own off Windows, so stopping reaches the hook and its children.
      child = spawn(git, [...QUIET, '-C', folder, ...plain(args)], { env: e, windowsHide: true, detached: process.platform !== 'win32' })
    } catch (err) {
      done({ code: -1, out: '', err: err instanceof Error ? err.message : String(err) })
      return
    }
    let stopped = false
    let exitCode: number | null = null
    const entry: Active = {
      child,
      mark: () => {
        if (stopped) return
        stopped = true
        // A hook's own children can hold the pipes open long after git itself is gone, so a
        // stopped run finishes on git's exit (or this deadline), not on the last pipe closing.
        setTimeout(() => finish({ code: exitCode ?? -1, out: '', err: '' }), 5000).unref?.()
      },
    }
    const mine = active.get(key) ?? new Set()
    mine.add(entry)
    active.set(key, mine)
    const outChunks: Buffer[] = [], errChunks: Buffer[] = []
    let outBytes = 0, errBytes = 0, settled = false
    const decoders = { out: new StringDecoder('utf8'), err: new StringDecoder('utf8') }
    const partials = { out: '', err: '' }
    const feed = (which: 'out' | 'err', chunk: Buffer) => {
      partials[which] += decoders[which].write(chunk)
      let at = partials[which].indexOf('\n')
      while (at >= 0) {
        const line = partials[which].slice(0, at).replace(/\r$/, '')
        partials[which] = partials[which].slice(at + 1)
        if (line && opts.onLine) opts.onLine(line)
        at = partials[which].indexOf('\n')
      }
    }
    const timer = setTimeout(() => { entry.mark(); stop(child) }, opts.timeout ?? 30000)
    timer.unref?.()
    const finish = (result: RunResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      mine.delete(entry)
      if (!mine.size) active.delete(key)
      for (const which of ['out', 'err'] as const) {
        partials[which] += decoders[which].end()
        if (partials[which].trim() && opts.onLine) opts.onLine(partials[which].replace(/\r$/, ''))
      }
      child.stdout?.destroy()
      child.stderr?.destroy()
      done({ ...result, out: Buffer.concat(outChunks).toString('utf8'), err: Buffer.concat(errChunks).toString('utf8'), ...(stopped ? { stopped: true } : {}) })
    }
    child.stdout?.on('data', (chunk: Buffer) => { if (outBytes < MAX_OUT) { outChunks.push(chunk); outBytes += chunk.length } feed('out', chunk) })
    child.stderr?.on('data', (chunk: Buffer) => { if (errBytes < MAX_OUT) { errChunks.push(chunk); errBytes += chunk.length } feed('err', chunk) })
    child.once('error', (err) => finish({ code: -1, out: '', err: err.message }))
    child.once('exit', (code) => {
      exitCode = code
      if (stopped) setTimeout(() => finish({ code, out: '', err: '' }), 250).unref?.()
    })
    child.once('close', (code) => finish({ code, out: '', err: '' }))
  })
}

const tail = (text: string, most = 12) => text.split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-most).join('\n').slice(0, 2500)
const useful = (r: RunResult) => tail(`${r.err}\n${r.out}`) || 'Git did not answer'
const failed = (error: string, r?: RunResult): CommitResult => ({ ok: false, error, ...(r ? { out: tail(`${r.out}\n${r.err}`, 24), stopped: r.stopped } : {}) })

export async function availableGit() {
  return !!(await gitBin())
}

export async function gitRoot(folder: string): Promise<string | undefined> {
  if (!(await gitBin()) || !folder) return undefined
  try { if (!statSync(folder).isDirectory()) return undefined } catch { return undefined }
  const r = await runGit(folder, ['rev-parse', '--show-toplevel'], { timeout: 10000 })
  return r.code === 0 && r.out.trim() ? resolve(r.out.trim()) : undefined
}

// A path inside the repository, as posix parts. Anything that would leave it, or name git's own
// files or Wolfpack's undo drawer, is refused here, where every caller passes through.
function relPath(rel: string): string {
  const clean = String(rel ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
  const parts = clean.split('/').filter((p) => p && p !== '.')
  if (!parts.length || parts.includes('..')) throw new Error('That file is outside the folder')
  if (hidden(clean)) throw new Error('That file belongs to Wolfpack or git itself')
  return parts.join('/')
}
const inside = (root: string, rel: string) => {
  const abs = resolve(root, ...relPath(rel).split('/'))
  if (abs !== resolve(root) && !abs.startsWith(resolve(root) + sep)) throw new Error('That file is outside the folder')
  return abs
}

// Line counts for a file git has never seen, from a capped read: enough for the bar's totals
// without opening a dataset. A link is never followed for this.
function countLines(abs: string): { lines: number; binary: boolean } {
  try {
    const st = lstatSync(abs)
    if (st.isSymbolicLink() || !st.isFile()) return { lines: 0, binary: false }
    const fd = openSync(abs, 'r')
    try {
      const buf = Buffer.alloc(65536)
      let read = 0, lines = 0, last = -1, binary = false
      while (read < 512 * 1024) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, 512 * 1024 - read), read)
        if (!n) break
        if (read < 8192 && buf.subarray(0, n).includes(0)) binary = true
        for (let i = 0; i < n; i++) if (buf[i] === 10) lines++
        last = buf[n - 1]
        read += n
      }
      if (read && last !== 10) lines++
      return { lines: binary ? 0 : lines, binary }
    } finally { closeSync(fd) }
  } catch { return { lines: 0, binary: false } }
}

type Counts = { added: number; removed: number; binary: boolean; from?: string }
function parseNumstat(text: string): Map<string, Counts> {
  const map = new Map<string, Counts>()
  const tokens = text.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]
    if (!entry) continue
    const parts = entry.split('\t')
    if (parts.length < 3) continue
    const [a, d, ...rest] = parts
    const binary = a === '-' || d === '-'
    const counts = { added: binary ? 0 : Number(a) || 0, removed: binary ? 0 : Number(d) || 0, binary }
    if (rest.join('\t') === '') {
      const from = tokens[++i] ?? '', to = tokens[++i] ?? ''
      if (to) map.set(to, { ...counts, from })
    } else map.set(rest.join('\t'), counts)
  }
  return map
}

function branchHeader(header: string) {
  const m = /^##\s+(.+)$/.exec(header)
  if (!m) return { branch: null as string | null, upstream: null as string | null, ahead: 0, behind: 0, gone: false }
  const body = m[1]
  const unborn = /^No commits yet on\s+(.+)$/.exec(body)
  if (unborn) return { branch: unborn[1].trim(), upstream: null, ahead: 0, behind: 0, gone: false }
  if (body.startsWith('HEAD')) return { branch: null, upstream: null, ahead: 0, behind: 0, gone: false }
  const [names, info = ''] = body.split(' [')
  const [branch, upstream] = names.split('...')
  const ahead = /ahead (\d+)/.exec(info)?.[1]
  const behind = /behind (\d+)/.exec(info)?.[1]
  return { branch: branch.trim(), upstream: upstream?.trim() ?? null, ahead: ahead ? Number(ahead) : 0, behind: behind ? Number(behind) : 0, gone: /gone/.test(info) }
}

async function pickRemote(root: string): Promise<GitRemote | null> {
  const listed = await runGit(root, ['remote'], { timeout: 10000 })
  const names = listed.out.split('\n').map((l) => l.trim()).filter(Boolean)
  const name = names.includes('origin') ? 'origin' : names[0]
  if (!name) return null
  let url = ''
  const got = await runGit(root, ['remote', 'get-url', name], { timeout: 10000 })
  if (got.code === 0) url = got.out.trim().split('\n')[0]
  if (!url) {
    const cfg = await runGit(root, ['config', '--get', `remote.${name}.url`], { timeout: 10000 })
    if (cfg.code === 0) url = cfg.out.trim()
  }
  return url ? { name, url } : null
}

const emptyStatus = (git: boolean): GitStatus => ({
  repo: false, git, branch: null, detached: false, hasCommits: false, defaultBranch: null, isDefaultBranch: false,
  upstream: null, ahead: 0, behind: 0, aheadOfDefault: 0, remote: null, dirty: false, conflicted: false, added: 0, removed: 0, files: [],
})

export async function gitStatus(folder: string): Promise<GitStatus> {
  const git = !!(await gitBin())
  if (!git || !folder) return emptyStatus(git)
  const root = await gitRoot(folder)
  if (!root) return emptyStatus(git)

  const [statusRun, headRun, branchRun, conflictRun] = await Promise.all([
    runGit(root, ['status', '--porcelain=v1', '-z', '--branch', '--untracked-files=all'], { timeout: 30000 }),
    runGit(root, ['rev-parse', '--verify', '-q', 'HEAD'], { timeout: 10000 }),
    runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { timeout: 10000 }),
    runGit(root, ['ls-files', '-u', '-z'], { timeout: 15000 }),
  ])
  const hasCommits = headRun.code === 0
  const symbolic = branchRun.code === 0 ? branchRun.out.trim() : ''
  let header = { branch: null as string | null, upstream: null as string | null, ahead: 0, behind: 0, gone: false }
  const files: GitFile[] = []
  let conflicted = !!conflictRun.out.trim()
  if (statusRun.code === 0) {
    const tokens = statusRun.out.split('\0')
    // Files seen through a linked folder are not this folder's own work, and are never counted
    // or offered for a commit: deleting the link must lose nothing, and adding through it
    // would pull another folder's files into this repository.
    const linkCache = new Map<string, boolean>()
    const throughLink = (p: string) => {
      const parts = p.split('/')
      let cur = root
      for (let k = 0; k < parts.length - 1; k++) {
        cur = join(cur, parts[k])
        let v = linkCache.get(cur)
        if (v === undefined) {
          try { v = lstatSync(cur).isSymbolicLink() } catch { v = false }
          linkCache.set(cur, v)
        }
        if (v) return true
      }
      return false
    }
    let i = 0
    if (tokens[0]?.startsWith('##')) { header = branchHeader(tokens[0]); i = 1 }
    const counts = await numstat(root, hasCommits)
    for (; i < tokens.length; i++) {
      const entry = tokens[i]
      if (!entry || entry.length < 4) continue
      const x = entry[0], y = entry[1]
      let path = entry.slice(3)
      let from: string | undefined
      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') from = tokens[++i]
      // Wolfpack's own drawer in the folder (attachments, undo copies) is never the person's
      // versions to commit, whatever the folder's ignore rules say.
      if (hidden(path) || (from && hidden(from))) continue
      if (throughLink(path) || (from ? throughLink(from) : false)) continue
      const untracked = x === '?' && y === '?'
      if (/U/.test(`${x}${y}`) || `${x}${y}` === 'AA' || `${x}${y}` === 'DD') conflicted = true
      const status = x === 'D' || y === 'D' ? 'deleted' : x === 'R' || y === 'R' ? 'renamed' : x === 'A' || untracked ? 'added' : x === 'C' ? 'renamed' : 'modified'
      const known = counts.get(path)
      let added = known?.added ?? 0, removed = known?.removed ?? 0, binary = known?.binary ?? false
      if (untracked) {
        const counted = countLines(join(root, ...path.split('/')))
        added = counted.lines
        binary = counted.binary
      }
      files.push({
        path, ...(from || known?.from ? { from: from ?? known?.from } : {}), status,
        staged: !untracked && x !== ' ' && x !== '?', unstaged: untracked || y !== ' ',
        ...(untracked ? { untracked: true } : {}), added, removed, binary,
        ...((secretWhy(path) ?? (from ? secretWhy(from) : undefined)) ? { secret: secretWhy(path) ?? secretWhy(from ?? '') } : {}),
      })
    }
  }
  const branch = symbolic || header.branch
  let upstream = header.upstream
  if (!upstream && branch) {
    const up = await runGit(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], { timeout: 10000 })
    if (up.code === 0 && up.out.trim()) upstream = up.out.trim()
  }
  const remote = await pickRemote(root)
  const defaultBranch = await findDefault(root, remote)
  let aheadOfDefault = 0
  if (branch && defaultBranch && branch !== defaultBranch) {
    const ref = (await verifyRef(root, remote ? `refs/remotes/${remote.name}/${defaultBranch}` : '')) || (await verifyRef(root, `refs/heads/${defaultBranch}`)) || ''
    if (ref) {
      const r = await runGit(root, ['rev-list', '--count', `${ref}..HEAD`], { timeout: 15000 })
      if (r.code === 0) aheadOfDefault = Number(r.out.trim()) || 0
    }
  }
  const added = files.reduce((t, f) => t + f.added, 0)
  const removed = files.reduce((t, f) => t + f.removed, 0)
  return {
    repo: true, git: true, root, branch: branch || null, detached: !branch && hasCommits, hasCommits,
    defaultBranch, isDefaultBranch: !!branch && branch === defaultBranch,
    upstream, ...(header.gone ? { upstreamGone: true } : {}), ahead: header.ahead, behind: header.behind, aheadOfDefault,
    remote, dirty: files.length > 0, conflicted, added, removed,
    files: files.slice(0, MAX_FILES), ...(files.length > MAX_FILES ? { truncated: true } : {}),
  }
}

async function verifyRef(root: string, ref: string): Promise<string> {
  if (!ref) return ''
  const r = await runGit(root, ['rev-parse', '--verify', '-q', ref], { timeout: 10000 })
  return r.code === 0 ? ref : ''
}

async function findDefault(root: string, remote: GitRemote | null): Promise<string | null> {
  if (remote) {
    const head = await runGit(root, ['symbolic-ref', '--short', '-q', `refs/remotes/${remote.name}/HEAD`], { timeout: 10000 })
    if (head.code === 0 && head.out.trim()) return head.out.trim().replace(new RegExp(`^${remote.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`), '')
  }
  for (const cand of ['main', 'master', 'develop']) {
    if (remote && (await verifyRef(root, `refs/remotes/${remote.name}/${cand}`))) return cand
    if (await verifyRef(root, `refs/heads/${cand}`)) return cand
  }
  return null
}

async function numstat(root: string, hasCommits: boolean): Promise<Map<string, Counts>> {
  if (hasCommits) {
    const r = await runGit(root, ['diff', 'HEAD', '--numstat', '-z', '-M'], { timeout: 30000 })
    return r.code === 0 ? parseNumstat(r.out) : new Map()
  }
  const [staged, unstaged] = await Promise.all([
    runGit(root, ['diff', '--cached', '--numstat', '-z', '-M'], { timeout: 30000 }),
    runGit(root, ['diff', '--numstat', '-z', '-M'], { timeout: 30000 }),
  ])
  const map = parseNumstat(staged.code === 0 ? staged.out : '')
  for (const [path, c] of parseNumstat(unstaged.code === 0 ? unstaged.out : '')) {
    const prev = map.get(path)
    map.set(path, prev ? { added: prev.added + c.added, removed: prev.removed + c.removed, binary: prev.binary || c.binary, from: c.from ?? prev.from } : c)
  }
  return map
}

const IGNORED = ['node_modules/', '.wolfpack/', 'dist/', 'build/', 'out/', 'coverage/', '.DS_Store', '*.log', '.env', '.env.*', '!.env.example']

export async function gitInit(folder: string): Promise<string> {
  return serialGit(folder, async () => {
    mkdirSync(folder, { recursive: true })
    if (!(await gitRoot(folder))) {
      let r = await runGit(folder, ['init', '-q', '-b', 'main'], { timeout: 20000 })
      if (r.code !== 0) r = await runGit(folder, ['init', '-q'], { timeout: 20000 })
      if (r.code !== 0) throw new Error(useful(r))
    }
    const ignore = join(folder, '.gitignore')
    if (!existsSync(ignore)) writeFileSync(ignore, [...IGNORED, ...(existsSync(join(folder, FORMER_DRAWER)) ? [`${FORMER_DRAWER}/`] : []), ''].join('\n'))
    return folder
  })
}

function checkBranchName(name: string): string {
  const n = String(name ?? '').trim()
  if (!n || n.length > 200 || /[\s~^:?*[\\]/.test(n) || n.includes('..') || n.startsWith('-') || n.startsWith('/') || n.endsWith('/') || n.endsWith('.lock') || /(^|\/)\./.test(n) || n.endsWith('.')) {
    throw new Error(`“${n}” is not a usable branch name`)
  }
  return n
}

async function createBranch(root: string, want: string): Promise<{ ok: boolean; error?: string; branch?: string }> {
  let name: string
  try { name = checkBranchName(want) } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) } }
  const checked = await runGit(root, ['check-ref-format', '--branch', name], { timeout: 10000 })
  if (checked.code !== 0) return { ok: false, error: `“${name}” is not a usable branch name` }
  const r = await runGit(root, ['checkout', '-b', name], { timeout: 30000 })
  if (r.code !== 0) return { ok: false, error: useful(r) }
  const now = await runGit(root, ['branch', '--show-current'], { timeout: 10000 })
  return { ok: true, branch: now.code === 0 ? now.out.trim() : name }
}

export async function gitBranch(folder: string, name: string): Promise<string> {
  return serialGit(folder, async () => {
    const root = await gitRoot(folder)
    if (!root) throw new Error('This folder is not a git repository')
    const r = await createBranch(root, name)
    if (!r.ok) throw new Error(r.error)
    return r.branch ?? name
  })
}

async function pushLocked(root: string, onLine?: (line: string) => void): Promise<CommitResult> {
  const branchRun = await runGit(root, ['branch', '--show-current'], { timeout: 10000 })
  const branch = branchRun.code === 0 ? branchRun.out.trim() : ''
  if (!branch) return { ok: false, error: 'Detached HEAD. Check out a branch first' }
  const up = await runGit(root, ['rev-parse', '--verify', '-q', '@{upstream}'], { timeout: 10000 })
  const hasUpstream = up.code === 0
  const remote = hasUpstream ? null : await pickRemote(root)
  if (!hasUpstream && !remote) return { ok: false, error: 'No remote to push to. Add one in a terminal first' }
  const args = hasUpstream ? ['push'] : ['push', '-u', remote!.name, branch]
  const r = await runGit(root, args, { timeout: 180000, onLine })
  if (r.code !== 0) return failed(r.stopped ? 'Push stopped' : `Push failed: ${useful(r).split('\n')[0]}`, r)
  return { ok: true }
}

export async function gitPush(folder: string, onLine?: (line: string) => void): Promise<CommitResult> {
  return serialGit(folder, async () => {
    const root = await gitRoot(folder)
    if (!root) return { ok: false, error: 'This folder is not a git repository' }
    return pushLocked(root, onLine)
  })
}

function pullPlain(r: RunResult): string {
  const text = `${r.err}\n${r.out}`
  if (/fast-forward|diverged|non-fast-forward/i.test(text)) return 'Your branch and the remote have both moved, so pulling would not be a clean fast-forward. Nothing was changed.'
  if (/would be overwritten|local changes/i.test(text)) return 'Changes in this folder are in the way of the pull. Nothing was changed.'
  if (/CONFLICT|conflict/i.test(text)) return 'The pull ran into conflicting changes. Nothing was merged.'
  return `Pull failed: ${useful(r).split('\n')[0]}`
}

async function pullLocked(root: string, onLine?: (line: string) => void) {
  const up = await runGit(root, ['rev-parse', '--verify', '-q', '@{upstream}'], { timeout: 10000 })
  if (up.code !== 0) return { ok: false, refused: true, error: 'This branch has no upstream to pull from. Push it first' }
  const r = await runGit(root, ['pull', '--ff-only'], { timeout: 180000, onLine })
  if (r.code === 0) return { ok: true, out: tail(`${r.out}\n${r.err}`, 24) }
  return { ok: false, refused: true, error: r.stopped ? 'Pull stopped' : pullPlain(r), out: tail(`${r.out}\n${r.err}`, 24), stopped: r.stopped }
}

export async function gitPull(folder: string, onLine?: (line: string) => void) {
  return serialGit(folder, async () => {
    const root = await gitRoot(folder)
    if (!root) return { ok: false, refused: true, error: 'This folder is not a git repository' }
    return pullLocked(root, onLine)
  })
}

export async function gitCommit(folder: string, opts: CommitOptions, onLine?: (line: string) => void): Promise<CommitResult> {
  return serialGit(folder, async () => {
    const root = await gitRoot(folder)
    if (!root) return { ok: false, error: 'This folder is not a git repository' }
    const files = [...new Set((opts.files ?? []).map((f) => relPath(f)))]
    if (!files.length) return { ok: false, error: 'Tick at least one file to commit' }
    const message = String(opts.message ?? '').trim()
    if (!message) return { ok: false, error: 'Write a message for this commit' }
    if (opts.branch) {
      const made = await createBranch(root, opts.branch)
      if (!made.ok) return { ok: false, error: made.error }
    }
    // Stage into an index that starts from HEAD and commit from there, so the person's own index
    // is untouched by the commit: only the ticked files go in, and whatever was staged before
    // stays staged afterwards, exactly as it was. Hooks and signing run as git runs them.
    const known = new Map((await gitStatus(root)).files.map((f) => [f.path, f]))
    const expanded = [...new Set(files.flatMap((f) => (known.get(f)?.from ? [known.get(f)!.from!, f] : [f])))]
    const tmpIndex = join(tmpdir(), `wolfpack-git-${process.pid}-${randomUUID()}.index`)
    try {
      const head = await runGit(root, ['rev-parse', '--verify', '-q', 'HEAD'], { timeout: 10000 })
      if (head.code === 0) {
        const tree = await runGit(root, ['read-tree', 'HEAD'], { timeout: 30000, indexFile: tmpIndex })
        if (tree.code !== 0) return failed(useful(tree), tree)
      }
      const staged = await runGit(root, ['add', '--', ...expanded], { timeout: 60000, indexFile: tmpIndex, onLine })
      if (staged.code !== 0) return failed(staged.stopped ? 'Stopped while preparing the commit' : useful(staged), staged)
      const committed = await runGit(root, ['commit', '-q', '-m', message], { timeout: 180000, indexFile: tmpIndex, onLine })
      if (committed.code !== 0) {
        return failed(committed.stopped ? 'Commit stopped' : useful(committed), committed)
      }
      const hash = (await runGit(root, ['rev-parse', 'HEAD'], { timeout: 10000 })).out.trim()
      const now = (await runGit(root, ['branch', '--show-current'], { timeout: 10000 })).out.trim()
      const result: CommitResult = { ok: true, hash, branch: now || undefined }
      const sync = await runGit(root, ['add', '--', ...expanded], { timeout: 60000 })
      if (sync.code !== 0) result.out = 'Committed, but the ticked files could not be marked clean in your index. What you had staged before is unchanged.'
      if (opts.push) {
        const pushed = await pushLocked(root, onLine)
        if (pushed.ok) result.pushed = true
        else result.pushError = pushed.error
      }
      return result
    } finally {
      rmSync(tmpIndex, { force: true })
    }
  })
}

export async function gitPr(folder: string): Promise<PrResult> {
  const s = await gitStatus(folder)
  if (!s.repo || !s.root) return { ok: false, error: 'This folder is not a git repository' }
  if (s.detached || !s.branch) return { ok: false, error: 'Detached HEAD. Check out a branch first' }
  if (!s.remote) return { ok: false, error: 'This folder has no remote to open a pull request on' }
  if (!s.defaultBranch) return { ok: false, error: 'Wolfpack cannot tell which branch pull requests go to here' }
  if (s.branch === s.defaultBranch) return { ok: false, error: `Already on ${s.defaultBranch}, so there is nothing to merge` }
  const ref = (await verifyRef(s.root, `refs/remotes/${s.remote.name}/${s.defaultBranch}`)) || (await verifyRef(s.root, `refs/heads/${s.defaultBranch}`))
  if (!ref) return { ok: false, error: `Wolfpack cannot find ${s.defaultBranch} to compare against` }
  const log = await runGit(s.root, ['log', '--format=%s%x1e', `${ref}..HEAD`], { timeout: 20000 })
  if (log.code !== 0) return { ok: false, error: useful(log) }
  const subjects = log.out.split('\x1e').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const human = s.branch.replace(/^(feature|fix|feat|chore)\//, '').split(/[-_/]+/).filter(Boolean).join(' ')
  const title = subjects[0] || (human ? human[0].toUpperCase() + human.slice(1) : s.branch)
  const body = subjects.length
    ? [...subjects.slice().reverse().map((x) => `- ${x}`), ...(subjects.length > 25 ? ['', `…and ${subjects.length - 25} more commits`] : [''])].join('\n')
    : ''
  const url = prUrl(s.remote.url, s.defaultBranch, s.branch, title, body)
  if (!url) return { ok: false, error: 'This remote has no web page Wolfpack knows for pull requests' }
  return { ok: true, url, title, body, base: s.defaultBranch, branch: s.branch }
}

function synthesizePatch(abs: string): { patch: string; binary: boolean; cut: boolean } {
  try {
    const st = lstatSync(abs)
    if (st.isSymbolicLink()) {
      const target = readlinkSync(abs)
      return { patch: `@@ -0,0 +1,1 @@\n+${target}\n`, binary: false, cut: false }
    }
    if (!st.isFile()) return { patch: '', binary: false, cut: false }
    const fd = openSync(abs, 'r')
    try {
      const chunks: Buffer[] = []
      let size = 0
      const buf = Buffer.alloc(65536)
      while (size <= PATCH_CAP) {
        const n = readSync(fd, buf, 0, buf.length, size)
        if (!n) break
        chunks.push(Buffer.from(buf.subarray(0, n)))
        size += n
      }
      const data = Buffer.concat(chunks)
      if (data.subarray(0, 8192).includes(0)) return { patch: '', binary: true, cut: false }
      const text = data.toString('utf8')
      const lines = text.split('\n')
      const body = text.endsWith('\n') ? lines.slice(0, -1) : lines
      const patch = [`@@ -0,0 +1,${body.length} @@`, ...body.map((l) => `+${l}`)].join('\n') + '\n'
      return { patch: patch.length > PATCH_CAP ? patch.slice(0, PATCH_CAP) : patch, binary: false, cut: patch.length > PATCH_CAP || size > PATCH_CAP }
    } finally { closeSync(fd) }
  } catch { return { patch: '', binary: false, cut: false } }
}

export async function gitDiff(folder: string, relInput: string): Promise<{ patch: string; cut: boolean; binary: boolean; path: string }> {
  const root = await gitRoot(folder)
  if (!root) throw new Error('This folder is not a git repository')
  const rel = relPath(relInput)
  const abs = inside(root, rel)
  const tracked = await runGit(root, ['ls-files', '--error-unmatch', '--', rel], { timeout: 10000 })
  if (tracked.code !== 0 || !tracked.out.trim()) {
    if (!existsSync(abs)) throw new Error('That file is not there any more')
    return { ...synthesizePatch(abs), path: rel }
  }
  const head = await runGit(root, ['rev-parse', '--verify', '-q', 'HEAD'], { timeout: 10000 })
  if (head.code !== 0) return { ...(existsSync(abs) ? synthesizePatch(abs) : { patch: '', binary: false, cut: false }), path: rel }
  const r = await runGit(root, ['diff', 'HEAD', '--no-color', '--no-ext-diff', '-M', '-U3', '--', rel], { timeout: 30000 })
  if (r.code !== 0) throw new Error(useful(r))
  if (/^Binary files .* differ$/m.test(r.out)) return { patch: '', cut: false, binary: true, path: rel }
  const patch = r.out.replace(/^diff --git [^\n]*\n/, '')
  return { patch: patch.length > PATCH_CAP ? patch.slice(0, PATCH_CAP) : patch, cut: patch.length > PATCH_CAP, binary: false, path: rel }
}

export async function gitDiscard(folder: string, relInput: string): Promise<DiscardResult> {
  const rel = relPath(relInput)
  return serialGit(folder, async () => {
    const root = await gitRoot(folder)
    if (!root) return { ok: false, error: 'This folder is not a git repository' }
    const abs = inside(root, rel)
    const undo = `.wolfpack/git-undo/${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 4)}`
    const save = () => {
      if (!existsSync(abs)) return
      hideDrawer(root)
      const to = join(root, ...undo.split('/'), ...rel.split('/'))
      mkdirSync(dirname(to), { recursive: true })
      if (lstatSync(abs).isSymbolicLink()) writeFileSync(to, readlinkSync(abs))
      else copyFileSync(abs, to)
    }
    const trackedRun = await runGit(root, ['ls-files', '--error-unmatch', '--', rel], { timeout: 10000 })
    const tracked = trackedRun.code === 0 && !!trackedRun.out.trim()
    if (!tracked) {
      if (!existsSync(abs)) return { ok: false, error: 'That file is already gone' }
      if (lstatSync(abs).isDirectory()) return { ok: false, error: 'Choose files here, not folders' }
      save()
      unlinkSync(abs)
      return { ok: true, undo }
    }
    save()
    const known = (await gitStatus(root)).files.find((f) => f.path === rel)
    const paths = known?.from ? [rel, known.from] : [rel]
    const head = await runGit(root, ['rev-parse', '--verify', '-q', 'HEAD'], { timeout: 10000 })
    if (head.code === 0) {
      const r = await runGit(root, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...paths], { timeout: 30000 })
      if (r.code !== 0) return { ok: false, error: useful(r) }
    } else {
      if (existsSync(abs) && !lstatSync(abs).isDirectory()) unlinkSync(abs)
      const r = await runGit(root, ['restore', '--staged', '--', ...paths], { timeout: 30000 })
      if (r.code !== 0) return { ok: false, error: useful(r) }
    }
    return { ok: true, undo }
  })
}
