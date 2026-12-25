import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { gitRoot, gitStatus, runGit, serialGit, type RunResult } from './git'
import { installFor, type CopyInfo } from '../shared/git'

// A room in its own copy of the folder: a git worktree on a new branch, made beside Wolfpack's
// other room folders and never inside the repository. The room works there; bringing it back
// merges its branch into the branch it came from and takes the copy away again.

export type CopyMade = CopyInfo & { carried: boolean; skipped: number }
export type CopyCheck = { copy: boolean; clean: boolean; files: string[]; branch?: string }
export type BringResult =
  | { ok: true; merged: true; branch: string; base: string; source: string; note?: string }
  | { ok: false; error: string; conflicts?: string[] }

const plain = (r: RunResult) => (r.err || r.out).split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join('\n') || 'git did not answer'

function slugWords(text: string): string {
  return String(text ?? '')
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('-').slice(0, 48).replace(/-+$/, '')
}

// Git names a copy by its real path, which a link on the way to the room folders hides.
const real = (path: string) => { try { return realpathSync.native(path) } catch { return resolve(path) } }

async function registered(source: string): Promise<string[]> {
  const r = await runGit(source, ['worktree', 'list', '--porcelain'], { timeout: 15000 })
  if (r.code !== 0) return []
  return r.out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => real(l.slice('worktree '.length).trim()))
}

async function branchFree(source: string, name: string) {
  const r = await runGit(source, ['rev-parse', '--verify', '-q', `refs/heads/${name}`], { timeout: 10000 })
  return r.code !== 0
}

// Links are unlinked, never followed, before a copy folder is removed: node_modules and the like
// are often junctions into a shared folder, and deleting through one would empty that instead.
function unlinkLinks(root: string) {
  const stack = [root]
  let seen = 0
  while (stack.length && seen++ < 50000) {
    const dir = stack.pop()!
    let entries: string[] = []
    try { entries = readdirSync(dir) } catch { continue }
    for (const name of entries) {
      const path = join(dir, name)
      try {
        const st = lstatSync(path)
        if (st.isSymbolicLink()) {
          try { unlinkSync(path) } catch { try { rmdirSync(path) } catch {} }
        } else if (st.isDirectory()) stack.push(path)
      } catch {}
    }
  }
}

function removeFolder(folder: string) {
  unlinkLinks(folder)
  rmSync(folder, { recursive: true, force: true })
}

async function removeWorktree(source: string, dest: string): Promise<void> {
  if (!existsSync(dest)) {
    await runGit(source, ['worktree', 'prune'], { timeout: 15000 }).catch(() => undefined)
    return
  }
  // Only Windows has the folder links git would follow. Elsewhere it takes a link away as a link, and
  // one the project keeps has to be in place, or the copy counts as changed.
  if (process.platform === 'win32') unlinkLinks(dest)
  const r = await runGit(source, ['worktree', 'remove', dest], { timeout: 60000 })
  if (r.code !== 0) throw new Error(plain(r).split('\n')[0])
  await runGit(source, ['worktree', 'prune'], { timeout: 15000 }).catch(() => undefined)
}

export async function makeCopy(opts: { source: string; root: string; name?: string; branch?: string; carry?: boolean }): Promise<CopyMade> {
  const top = await gitRoot(opts.source)
  if (!top) throw new Error('That folder is not a git repository')
  if (!opts.root) throw new Error('Wolfpack does not know where its room folders are')
  return serialGit(top, async () => {
    const branchNow = await runGit(top, ['branch', '--show-current'], { timeout: 10000 })
    const base = branchNow.code === 0 ? branchNow.out.trim() : ''
    if (!base) throw new Error('Check out a branch in this folder first, then make its copy')
    const head = await runGit(top, ['rev-parse', '--verify', '-q', 'HEAD'], { timeout: 10000 })
    if (head.code !== 0) throw new Error('Make a first commit in this folder before its own copy')

    let stagedPatch = '', unstagedPatch = ''
    let untracked: string[] = []
    if (opts.carry) {
      const [staged, unstaged] = await Promise.all([
        runGit(top, ['diff', '--cached', '--binary', '-M', '--no-color'], { timeout: 60000 }),
        runGit(top, ['diff', '--binary', '-M', '--no-color'], { timeout: 60000 }),
      ])
      if (staged.code !== 0) throw new Error(`Uncommitted work could not be read: ${plain(staged).split('\n')[0]}`)
      if (unstaged.code !== 0) throw new Error(`Uncommitted work could not be read: ${plain(unstaged).split('\n')[0]}`)
      stagedPatch = staged.out
      unstagedPatch = unstaged.out
      if (stagedPatch.length + unstagedPatch.length > 6_000_000) throw new Error('There is too much uncommitted work to carry into a copy. Commit it first')
      untracked = (await gitStatus(top)).files.filter((f) => f.untracked).map((f) => f.path)
    }

    const repoSlug = slugWords(basename(top)) || 'repo'
    const slug = slugWords(opts.name ?? '') || repoSlug
    let branch = opts.branch?.trim() ?? ''
    if (branch) {
      const checked = await runGit(top, ['check-ref-format', '--branch', branch], { timeout: 10000 })
      if (checked.code !== 0) throw new Error(`“${branch}” is not a usable branch name`)
    } else {
      branch = `wolfpack/${slug}`
      for (let n = 2; !(await branchFree(top, branch)); n++) {
        if (n > 20) throw new Error('Wolfpack could not find a free branch name for this copy')
        branch = `wolfpack/${slug}-${n}`
      }
    }
    const rootAbs = resolve(opts.root)
    let dest = join(rootAbs, 'copies', `${repoSlug}-${slug}`.slice(0, 100))
    if (dest.startsWith(top + sep) || rootAbs.startsWith(top + sep)) dest = join(dirname(top), `${repoSlug}-wolfpack-copy-${slug}`.slice(0, 100))
    if (dest.startsWith(top + sep)) throw new Error('A copy has to live outside this repository')
    for (let n = 2; existsSync(dest); n++) dest = dest.replace(/-\d+$/, '') + `-${n}`

    mkdirSync(dirname(dest), { recursive: true })
    const added = await runGit(top, ['worktree', 'add', '-b', branch, dest, 'HEAD'], { timeout: 60000 })
    if (added.code !== 0) throw new Error(plain(added).split('\n')[0])

    let carried = false
    let skipped = 0
    const patches: string[] = []
    try {
      const apply = async (patch: string, index: boolean) => {
        if (!patch.trim()) return
        const file = join(tmpdir(), `wolfpack-copy-${randomUUID()}.patch`)
        patches.push(file)
        writeFileSync(file, patch)
        const r = await runGit(dest, ['apply', '--binary', ...(index ? ['--index'] : []), file], { timeout: 60000 })
        if (r.code !== 0) throw new Error(plain(r).split('\n')[0])
      }
      await apply(stagedPatch, true)
      await apply(unstagedPatch, false)
      carried = !!stagedPatch.trim() || !!unstagedPatch.trim()
      for (const rel of untracked) {
        const from = join(top, ...rel.split('/'))
        const to = join(dest, ...rel.split('/'))
        try {
          const st = lstatSync(from)
          if (st.isSymbolicLink() || !st.isFile() || st.size > 100 * 1024 * 1024) { skipped++; continue }
          mkdirSync(dirname(to), { recursive: true })
          copyFileSync(from, to)
          carried = true
        } catch { skipped++ }
      }
    } catch (e) {
      await runGit(top, ['worktree', 'remove', '--force', dest], { timeout: 30000 }).catch(() => undefined)
      if (existsSync(dest)) removeFolder(dest)
      for (const f of patches) rmSync(f, { force: true })
      throw new Error(`Uncommitted work could not come along: ${e instanceof Error ? e.message : String(e)}. The original folder is unchanged`)
    }
    for (const f of patches) rmSync(f, { force: true })

    let install: string | undefined
    try { install = installFor(readdirSync(dest))?.label } catch {}
    return { source: top, path: resolve(dest), branch, base, at: Date.now(), ...(install ? { install } : {}), carried, skipped }
  })
}

export async function checkCopy(copy: CopyInfo): Promise<CopyCheck> {
  if (!existsSync(copy.path)) return { copy: true, clean: true, files: [], branch: copy.branch }
  const s = await gitStatus(copy.path)
  if (!s.repo) return { copy: true, clean: false, files: [], branch: copy.branch }
  return { copy: true, clean: s.files.length === 0, files: s.files.map((f) => f.path), branch: copy.branch }
}

export async function removeCopy(copy: CopyInfo): Promise<{ ok: true }> {
  return serialGit(copy.source, async () => {
    const dest = resolve(copy.path)
    if (existsSync(dest)) {
      const known = await registered(copy.source)
      if (!known.includes(real(dest))) throw new Error('That folder is not a copy Wolfpack made of this repository')
      const check = await checkCopy(copy)
      if (!check.clean) throw new Error(`This copy still has uncommitted work (${check.files.slice(0, 3).join(', ')}${check.files.length > 3 ? '…' : ''}), so it was not deleted`)
      await removeWorktree(copy.source, dest)
    } else {
      await runGit(copy.source, ['worktree', 'prune'], { timeout: 15000 }).catch(() => undefined)
    }
    return { ok: true as const }
  })
}

// Commits on the copy's branch that its base does not have yet, for the bar's Bring it back.
export async function copyAhead(copy: CopyInfo): Promise<number> {
  const r = await runGit(copy.source, ['rev-list', '--count', `${copy.base}..${copy.branch}`], { timeout: 15000 })
  return r.code === 0 ? Number(r.out.trim()) || 0 : 0
}

export async function bringBack(copy: CopyInfo, onLine?: (line: string) => void): Promise<BringResult> {
  return serialGit(copy.source, async () => {
    const source = resolve(copy.source)
    const dest = resolve(copy.path)
    if (!existsSync(dest)) return { ok: false, error: 'This copy is not there any more' }
    const known = await registered(source)
    if (!known.includes(real(dest))) return { ok: false, error: 'That folder is not a copy Wolfpack made of this repository' }
    const inCopy = await gitStatus(dest)
    if (!inCopy.repo) return { ok: false, error: 'This copy is not there any more' }
    if (inCopy.files.length) {
      return { ok: false, error: `This copy has uncommitted work (${inCopy.files.slice(0, 3).map((f) => f.path).join(', ')}). Commit it in the copy first` }
    }
    if (inCopy.branch !== copy.branch) return { ok: false, error: `This copy is on ${inCopy.branch ?? 'no branch'}, not ${copy.branch}. Bring it back from ${copy.branch}` }
    const inSource = await gitStatus(source)
    if (!inSource.repo) return { ok: false, error: 'The folder this copy came from is not there any more' }
    if (inSource.branch !== copy.base) return { ok: false, error: `${basename(source)} is on ${inSource.branch ?? 'no branch'}, not ${copy.base}. Switch it to ${copy.base} first` }
    if (inSource.files.some((f) => !f.untracked)) {
      return { ok: false, error: `${basename(source)} has uncommitted work of its own. Finish or commit that first` }
    }
    const ahead = await runGit(source, ['rev-list', '--count', `${copy.base}..${copy.branch}`], { timeout: 15000 })
    if (ahead.code !== 0 || !(Number(ahead.out.trim()) > 0)) return { ok: false, error: `Nothing new in this copy to bring back to ${copy.base}` }

    const merged = await runGit(source, ['merge', '--no-edit', copy.branch], { timeout: 180000, onLine })
    if (merged.code !== 0) {
      const unmerged = await runGit(source, ['ls-files', '-u', '-z'], { timeout: 15000 })
      const conflicts = [...new Set(unmerged.out.split('\0').filter(Boolean).map((e) => e.split('\t').at(-1) ?? '').filter(Boolean))]
      const merging = await runGit(source, ['rev-parse', '--verify', '-q', 'MERGE_HEAD'], { timeout: 10000 })
      if (merging.code === 0) await runGit(source, ['merge', '--abort'], { timeout: 30000 })
      return conflicts.length
        ? { ok: false, conflicts, error: `${copy.branch} no longer merges cleanly into ${copy.base}. Nothing was changed` }
        : { ok: false, error: plain(merged).split('\n')[0] }
    }
    try {
      await removeWorktree(source, dest)
      return { ok: true, merged: true, branch: copy.branch, base: copy.base, source }
    } catch (e) {
      return { ok: true, merged: true, branch: copy.branch, base: copy.base, source, note: `Merged into ${copy.base}, but the copy folder is still at ${dest}. It can be deleted by hand — its branch is merged` }
    }
  })
}
