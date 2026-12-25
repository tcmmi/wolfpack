import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { lstat, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, parse, resolve, sep } from 'node:path'
import { FORMER_DRAWER, FORMER_PIN, FORMER_PRUNING } from '../shared/former'
import { env, findGit } from './system'

// Checkpoints live in a git repository of their own, outside the folder, so they never touch the
// project's history. Files the project ignores are skipped, and so are the usual heavy folders:
// dependencies, build output and caches, all of which can be made again from the sources.
const SKIP = [
  'node_modules/', '.git/', '.venv/', 'venv/', '__pycache__/', '.next/', '.nuxt/', 'target/', '.gradle/', '.DS_Store', '*.log', '.wolfpack/attachments/', `${FORMER_DRAWER}/attachments/`,
  'dist/', 'build/', 'out/', 'coverage/', '.cache/', '.turbo/', '.parcel-cache/', '.svelte-kit/', '.angular/', '.expo/', '.output/', '.vercel/',
  '.pytest_cache/', '.mypy_cache/', '.ruff_cache/', '.tox/', '.terraform/', 'DerivedData/', 'Pods/',
]
const SAFE_FILES = 20000
// Every checkpoint keeps a full copy of each changed file, so one video, dataset or model weight
// edited a few times would fill the disk. Sources and ordinary assets sit far below this.
const MAX_FILE = 25 << 20
const PATCH_CAP = 120_000

export type FileChange = {
  path: string; from?: string; status: 'added' | 'modified' | 'deleted' | 'renamed'
  added: number; removed: number; binary: boolean; patch: string; cut: boolean
}

type Git = (args: string[], timeout?: number, input?: string) => Promise<string>
const PIN = 'refs/wolfpack/'
const HASH = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

export class Snapshots {
  private git?: string
  private locks = new Map<string, Promise<unknown>>()

  constructor(private dir: string) {}

  async available() {
    this.git ??= await findGit()
    return !!this.git
  }

  // Too broad to snapshot: a home folder or a drive root would mean copying the whole disk.
  static fits(workspace: string) {
    const ws = resolve(workspace)
    return ws !== resolve(homedir()) && ws !== parse(ws).root && existsSync(ws)
  }

  private repo(workspace: string) {
    return join(this.dir, createHash('sha1').update(resolve(workspace)).digest('hex').slice(0, 16))
  }

  private async runner(workspace: string, maintenance = false): Promise<Git> {
    const gitDir = this.repo(workspace)
    // Tidying an old room does not need to touch or even find its original folder.
    const cwd = maintenance ? gitDir : workspace
    const e: NodeJS.ProcessEnv = await env({ GIT_DIR: gitDir, GIT_WORK_TREE: resolve(cwd), GIT_TERMINAL_PROMPT: '0' })
    // Never inherit another repository's object store or index, even when started from a Git hook.
    for (const key of Object.keys(e)) if (/^GIT_(COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|SHALLOW_FILE|NAMESPACE)$/i.test(key)) delete e[key]
    const git: Git = (args, timeout = 30000, input) =>
      new Promise((done, fail) => {
        let writeError: Error | undefined
        const child = execFile(this.git!, ['-c', 'core.autocrlf=false', '-c', 'core.quotepath=false', '-c', 'gc.auto=0', ...args], { cwd, env: e, timeout, maxBuffer: 32 << 20, windowsHide: true }, (err, out, stderr) => {
          if (err) fail(new Error(String(stderr || err.message).trim().split('\n')[0]))
          else if (writeError) fail(writeError)
          else done(String(out))
        })
        child.stdin?.on('error', (err) => { writeError = err }).end(input)
      })
    if (maintenance) return git
    if (!existsSync(join(gitDir, 'HEAD'))) {
      mkdirSync(gitDir, { recursive: true })
      await git(['init', '-q'])
      await git(['config', 'user.name', 'Wolfpack'])
      await git(['config', 'user.email', 'checkpoints@wolfpack.local'])
      mkdirSync(join(gitDir, 'info'), { recursive: true })
    }
    // Rewritten when the list changes, so repositories made by an older version pick it up.
    const exclude = join(gitDir, 'info', 'exclude')
    const want = SKIP.join('\n') + '\n'
    if (!existsSync(exclude) || readFileSync(exclude, 'utf8') !== want) writeFileSync(exclude, want)
    return git
  }

  // Stages the folder as it is now, leaving out files over MAX_FILE. A file that is already in an
  // earlier checkpoint keeps that version. Returns false when the folder has too many files to
  // snapshot, and throws when git could not stage it, so nobody commits a stale index.
  private async stage(workspace: string, git: Git) {
    const listed = (await git(['ls-files', '-z', '-t', '--cached', '--others', '--modified', '--exclude-standard'], 60000)).split('\0').filter(Boolean)
    let count = 0
    const touched: string[] = []
    for (const line of listed) {
      const tag = line[0], path = line.slice(2)
      if (tag !== 'C') count++
      if (tag === '?' || tag === 'C') touched.push(path)
    }
    if (count > SAFE_FILES) return false
    const big: string[] = []
    for (let i = 0; i < touched.length; i += 256) {
      await Promise.all(touched.slice(i, i + 256).map(async (path) => {
        const size = await stat(join(workspace, path)).then((s) => (s.isFile() ? s.size : 0), () => 0)
        if (size > MAX_FILE) big.push(path)
      }))
    }
    const specs = join(this.repo(workspace), 'wolfpack-pathspec')
    writeFileSync(specs, ['.', ...big.map((p) => `:(exclude,literal)${p}`)].join('\0') + '\0')
    try {
      await git(['add', '-A', '--ignore-errors', `--pathspec-from-file=${specs}`, '--pathspec-file-nul'], 60000)
    } catch (err) {
      // With --ignore-errors git still adds everything it can read and reports each unreadable file
      // as an "error:" line. Anything else (a timeout, a locked index) means nothing was staged.
      if (!/^error: /.test((err as Error).message)) throw err
    }
    return true
  }

  private serial<T>(workspace: string, job: () => Promise<T>): Promise<T> {
    const key = this.repo(workspace)
    const prev = this.locks.get(key) ?? Promise.resolve()
    const next = prev.then(job, job)
    const release = () => { if (this.locks.get(key) === tail) this.locks.delete(key) }
    const tail = next.then(release, release)
    this.locks.set(key, tail)
    return next
  }

  // Records the folder as it is now. Says why when it cannot or should not be done, so the room can
  // tell the person instead of leaving a Rewind button out without a word.
  attempt(workspace: string, label: string): Promise<{ ref: string } | { why: string }> {
    return this.serial(workspace, async () => {
      if (!(await this.available())) return { why: 'git was not found on this computer' }
      if (!Snapshots.fits(workspace)) return { why: 'the folder is too broad (a home folder or a drive root)' }
      try {
        const git = await this.runner(workspace)
        if (!(await this.stage(workspace, git))) return { why: `the folder has more than ${SAFE_FILES.toLocaleString('en')} files` }
        // A root commit for each point in time. Shared trees and blobs are still stored only once.
        const tree = (await git(['write-tree'])).trim()
        const ref = (await git(['-c', 'commit.gpgsign=false', 'commit-tree', tree, '-m', label.slice(0, 200)])).trim()
        await git(['update-ref', PIN + ref, ref])
        return { ref }
      } catch (err) {
        return { why: `a git step failed (${(err as Error).message.slice(0, 120)})` }
      }
    })
  }

  // Read the room list inside the folder lock, after earlier attempts have saved their results.
  // A failure here can wait until the next checkpoint. It must not interrupt the person's turn.
  prune(workspace: string, kept: () => string[] | null, unused = false) {
    return this.serial(workspace, async () => {
      const dir = this.repo(workspace)
      const head = await lstat(join(dir, 'HEAD')).catch((e) => {
        if (e.code !== 'ENOENT') throw e
        return null
      })
      if (!head?.isFile() || !(await this.available())) return
      if (!(await lstat(dir)).isDirectory() || !(await lstat(join(dir, 'objects'))).isDirectory() || existsSync(join(dir, 'commondir'))) return
      const git = await this.runner(workspace, true)
      const names = (await git(['for-each-ref', '--format=%(refname)', PIN, FORMER_PIN, 'refs/heads/'])).trim().split('\n')
      const refs = kept()
      if (!refs || refs.some((r) => !HASH.test(r))) return
      const wanted = new Set(refs)
      const old = names.some((n) => n.startsWith('refs/heads/'))
      const pinned = names.flatMap((name) => { const pin = [PIN, FORMER_PIN].find((p) => name.startsWith(p)); return pin ? [{ name, ref: name.slice(pin.length) }] : [] })
      const gone = pinned.filter((p) => HASH.test(p.ref) && !wanted.has(p.ref))
      const retry = join(dir, 'wolfpack-pruning'), before = join(dir, FORMER_PRUNING)
      const interrupted = existsSync(retry) || existsSync(before)
      if (!old && !gone.length && !unused && !interrupted) return

      // A room can change folders. Protect every listed object present in this repository,
      // even if its only reference is an Undo message or it never got its own Git ref.
      const live = new Set(pinned.map((p) => p.ref).filter((r) => wanted.has(r)))
      const check = [...wanted].filter((r) => !live.has(r))
      const add: string[] = []
      if (check.length) {
        const types = (await git(['cat-file', '--batch-check=%(objecttype)'], 60000, check.join('\n') + '\n')).trim().split('\n')
        if (types.length !== check.length) throw new Error('Could not read all the checkpoint ids')
        for (const [i, r] of check.entries()) {
          if (types[i] === r + ' missing') continue
          if (types[i] !== 'commit') throw new Error('Could not verify a checkpoint')
          add.push(r)
          live.add(r)
        }
      }
      if (unused && !live.size) return rm(dir, { recursive: true, force: true })
      if (!interrupted) await writeFile(retry, '', { flag: 'wx' })

      // Older versions used one chain. Mark the retained commits as shallow roots so Git can
      // collect their parents while every old hash, including in an Undo message, stays valid.
      // Pin first. A failed update-ref aborts before the old branch or any other ref is removed.
      if (add.length) await git(['update-ref', '--stdin'], 30000, add.map((r) => `update ${PIN}${r} ${r}\n`).join(''))
      if (old) {
        const tmp = join(dir, 'wolfpack-shallow.tmp')
        await writeFile(tmp, [...live].map((r) => r + '\n').join(''))
        await rename(tmp, join(dir, 'shallow'))
        // Git does not rebuild its optional commit index while the repository is shallow.
        await rm(join(dir, 'objects', 'info', 'commit-graph'), { force: true })
      }
      const remove = gone.map((p) => `delete ${p.name}\n`)
      if (old) remove.push('delete HEAD\n')
      if (remove.length) await git(['update-ref', '--stdin'], 30000, remove.join(''))
      if (old || interrupted) await git(['reflog', 'expire', '--expire=now', '--all'])
      if (!live.size) await git(['read-tree', '--empty'])
      if ((await readdir(join(dir, 'objects', 'pack'))).some((p) => p.endsWith('.pack'))) {
        await git(['-c', 'gc.cruftPacks=false', 'gc', '--quiet', '--prune=now'], 120000)
      } else await git(['prune', '--expire=now'], 60000)
      await rm(retry, { force: true })
      await rm(before, { force: true })
    }).catch((e) => { console.warn('Could not tidy checkpoints:', (e as Error).message) })
  }

  // The same, for callers that only need to know whether it worked.
  async take(workspace: string, label: string): Promise<{ ref: string } | null> {
    const r = await this.attempt(workspace, label)
    return 'ref' in r ? r : null
  }

  // Files that differ between a checkpoint and the folder as it is now.
  changed(workspace: string, ref: string): Promise<string[]> {
    return this.serial(workspace, async () => {
      if (!(await this.available())) return []
      const git = await this.runner(workspace)
      await this.stage(workspace, git).catch(() => {})
      const out = await git(['diff', '--cached', '--name-only', ref]).catch(() => '')
      return out.split('\n').filter(Boolean)
    })
  }

  // What changed between two checkpoints, or between one and the folder as it is now: one entry per
  // file with its line counts and patch. Patches are capped so a generated file cannot flood the view.
  diff(workspace: string, from: string, to?: string): Promise<FileChange[]> {
    return this.serial(workspace, async () => {
      if (!(await this.available())) return []
      const git = await this.runner(workspace)
      let range = [from, ...(to ? [to] : [])]
      if (!to) {
        await this.stage(workspace, git).catch(() => {})
        range = ['--cached', from]
      }
      const [status, counts, patch] = await Promise.all([
        git(['diff', '--name-status', '-M', ...range]).catch(() => ''),
        git(['diff', '--numstat', '-M', ...range]).catch(() => ''),
        git(['diff', '--no-color', '--no-ext-diff', '-M', '-U3', ...range], 30000).catch(() => ''),
      ])
      const patches = new Map<string, string>()
      for (const part of patch.split(/^(?=diff --git )/m)) {
        const head = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part)
        if (head) patches.set(head[2], part.slice(part.indexOf('\n') + 1))
      }
      const lines = counts.split('\n').filter(Boolean).map((l) => l.split('\t'))
      return status.split('\n').filter(Boolean).map((l, i): FileChange => {
        const [code, a, b] = l.split('\t')
        const path = b ?? a
        const [add, del] = lines[i] ?? []
        const text = patches.get(path) ?? ''
        return {
          path, from: b ? a : undefined,
          status: code[0] === 'A' ? 'added' : code[0] === 'D' ? 'deleted' : code[0] === 'R' ? 'renamed' : 'modified',
          added: add === '-' ? 0 : Number(add) || 0, removed: del === '-' ? 0 : Number(del) || 0,
          binary: add === '-',
          patch: text.length > PATCH_CAP ? text.slice(0, PATCH_CAP) : text,
          cut: text.length > PATCH_CAP,
        }
      })
    })
  }

  // Puts the folder back the way it was at `ref`. What is there now is kept as a checkpoint first,
  // so a rewind can itself be undone.
  async restore(workspace: string, ref: string) {
    const undo = await this.take(workspace, 'Before rewind')
    if (!undo) throw new Error('Could not record the folder before rewinding, so nothing was changed.')
    return this.serial(workspace, async () => {
      const git = await this.runner(workspace)
      const added = (await git(['diff', '--name-only', '--diff-filter=A', ref, undo.ref])).split('\n').filter(Boolean)
      const root = resolve(workspace) + sep
      for (const f of added) {
        const abs = resolve(workspace, f)
        if (abs.startsWith(root)) rmSync(abs, { force: true })
      }
      if ((await git(['ls-tree', '--name-only', ref])).trim()) await git(['checkout', ref, '--', '.'])
      await git(['read-tree', undo.ref])
      return { undo: undo.ref, removed: added.length }
    })
  }
}
