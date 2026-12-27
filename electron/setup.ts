import { isUtf8 } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import type { CatalogTool } from '../shared/catalog'
import { hidden, ignores, SKIP } from '../shared/files'
import { alike, agentFile, asWritten, changed, CLAUDE_MIN, done, factsOf, filesOf, has, hooked, hookFile, hookIn, hookOut, itemsFor, named, ours, placed, placeOf, same, servedBy, serverIn, serverOut, SERVERS_FILE, SETTINGS, SKILL_ROOTS, skillFile, starts, untouched, type SetupItem } from '../shared/setup'
import type { CodeStyle, Event, ProjectFacts, RoomMeta, SetupRow, SetupScope, SetupState } from '../shared/types'
import { home } from './commands'
import { locate, rootOf } from './files'
import type { Flows } from './flows'
import { gitExcludePath, remoteIn, runGit } from './git'
import { readFolder } from './runs'
import { putAway } from './skillhub'
import { Snapshots } from './snap'
import { which } from './system'
import type { ToolState } from './tools'

// /setup on the disk: it looks through the folder of a room, says how each offer on the card stands,
// and sets up, renews or takes out what the person clicks. What fits and what is written is decided in
// shared/setup.ts. Nothing of the person's is written over: a file that says something else stays, a
// settings file keeps everything it holds, and only what still says what was written is taken away.
// When something goes wrong halfway, everything is put back as it was.

// With forward slashes, as Node.js and Claude Code take a path on every system.
const slashes = (p: string) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p)

// ---- Looking through a project

// The folder of the project a room works on. A copy of its own stands for the folder it was made from.
export const projectOf = (m: Pick<RoomMeta, 'workspace' | 'copy'>) => (m.copy && resolve(m.workspace) === resolve(m.copy.path) ? m.copy.source : m.workspace)

const MOST = 8000
const LONG = 3000

// Its files, those near the top first, so a huge project is seen for what it is in a moment.
async function filesIn(root: string) {
  const left = ignores(await readFile(join(root, '.gitignore'), 'utf8').catch(() => ''))
  const out: string[] = [], end = Date.now() + LONG
  const more = () => out.length < MOST && Date.now() < end
  // Folders with a dot are tools' own, except the one with GitHub's workflows.
  const skip = (name: string) => SKIP.has(name) || name === 'vendor' || (name.startsWith('.') && name !== '.github')
  for (let level = ['']; level.length && more();) {
    const next: string[] = []
    for (let i = 0; i < level.length && more(); i += 16) {
      const lists = await Promise.all(level.slice(i, i + 16).map(async (dir) => ({ dir, list: await readdir(join(root, dir), { withFileTypes: true }).catch(() => []) })))
      for (const { dir, list } of lists) for (const d of list) {
        const rel = dir ? `${dir}/${d.name}` : d.name
        if (d.isDirectory()) { if (!skip(d.name) && !left(rel, true)) next.push(rel) } else if (d.isFile() && !left(rel, false)) out.push(rel)
      }
    }
    level = next
  }
  return out
}

// What speaks for which offer, or a sentence on why there is nothing to look through.
// claude: whether Claude Code is on this computer. project: the folder a copy was made from.
export async function lookThrough(folder: string, claude: boolean, project = folder): Promise<ProjectFacts | string> {
  if (!folder || !existsSync(folder)) return 'The folder of this room is not there, so there is no project to look through.'
  if (!Snapshots.fits(folder)) return 'This room works in a home folder or a whole drive, not in a project. Start a room in the folder of the project and use /setup there.'
  const names = readdirSync(folder)
  if (!names.some((n) => !hidden(n))) return 'There is nothing in this folder yet. Once there is a project in it, /setup finds what fits.'
  return factsOf({ at: slashes(resolve(project)), folder: readFolder(folder), files: await filesIn(folder), names, remote: remoteIn(folder), claude })
}

// ---- Reading and writing in it

type Json = Record<string, any>
// Puts back what one step has changed.
type Undo = () => void
const nothing: Undo = () => {}
const takeBack = (done: Undo[]) => { for (const undo of done.reverse()) try { undo() } catch {} }

function bytes(folder: string, rel: string): Buffer | undefined {
  const { abs } = locate(folder, rel)
  try {
    const s = statSync(abs)
    if (!s.isFile() || s.size > 2e6) throw new Error(`${rel} is not a file Wolfpack can read`)
    return readFileSync(abs)
  } catch (e) {
    if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return undefined
    throw e
  }
}
const text = (folder: string, rel: string) => bytes(folder, rel)?.toString('utf8')
const parsed = (words: string | undefined): Json => { try { const v = JSON.parse((words || '{}').replace(/^\uFEFF/, '')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} } }
// What a settings file holds. One that cannot be read holds nothing here, and says so when it is to
// be changed.
const data = (folder: string, rel: string): Json => { try { return parsed(text(folder, rel)) } catch { return {} } }

// How a file stands to what the card would write: not there, the same, written here before the project
// or Wolfpack changed, or the person's own.
type Stand = 'none' | 'same' | 'old' | 'own'
function stand(folder: string, rel: string, words: string): Stand {
  const now = text(folder, rel)
  return now === undefined ? 'none' : same(now, words) ? 'same' : untouched(now) ? 'old' : 'own'
}

// Writes in one go, so nobody ever reads half of it.
function write(abs: string, words: string | Buffer) {
  mkdirSync(dirname(abs), { recursive: true })
  const temp = `${abs}.${randomUUID().slice(0, 8)}.tmp`
  try {
    writeFileSync(temp, words, existsSync(abs) ? { mode: statSync(abs).mode } : {})
    // Windows does not let a file go that another program has open; writing into it still works.
    try { renameSync(temp, abs) } catch { writeFileSync(abs, words) }
  } finally { rmSync(temp, { force: true }) }
}
// The folders that were only there for a file that is gone. A link stays, and so does what it leads to.
function prune(root: string, rel: string) {
  for (let at = dirname(rel); at !== '.'; at = dirname(at)) try {
    if (lstatSync(join(root, at)).isSymbolicLink()) return
    rmdirSync(join(root, at))
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return }
}
const gone = (at: ReturnType<typeof locate>) => { rmSync(at.abs, { force: true }); prune(at.root, at.rel) }

// A file of an offer's own. One that says the same is kept, one from here that nobody has changed since
// is written anew, and one that says something else stops it.
function create(folder: string, rel: string, words: string): Undo {
  const at = locate(folder, rel), { abs } = at, was = bytes(folder, rel), is = stand(folder, rel, words)
  if (is === 'same') return nothing
  if (is === 'own') throw new Error(`There is another ${rel} here. It was left as it is.`)
  if (was) { write(abs, words); return () => write(abs, was) }
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, words, { flag: 'wx' })
  return () => gone(at)
}

// Changes a settings file. What comes back writes it, so one that cannot be read is found out before
// anything else is touched. One that held nothing else goes.
function edit(folder: string, rel: string, change: (data: Json) => void, style: CodeStyle): () => Undo {
  const at = locate(folder, rel), { abs } = at, was = bytes(folder, rel), words = was?.toString('utf8')
  let now: string | undefined
  try {
    if (was && !isUtf8(was)) throw new Error('written in letters of another kind')
    now = changed(words, change, style)
  } catch { throw new Error(`${rel} is not written in a way Wolfpack can add to. It was left as it is.`) }
  if (now === words) return () => nothing
  return () => {
    if (now === undefined) gone(at)
    else write(abs, now)
    return () => (was ? write(abs, was) : gone(at))
  }
}

// ---- Out of git, for what is only the person's

// The repository a folder is in and its own list of what git leaves out, which is never committed. An
// empty .git is no repository to git either.
type Repo = { root: string; exclude: string }
function repoOf(folder: string): Repo | null {
  for (let dir = resolve(folder); ; dir = dirname(dir)) {
    const exclude = existsSync(join(dir, '.git')) ? gitExcludePath(dir) : null
    if (exclude && existsSync(join(dirname(dirname(exclude)), 'HEAD'))) return { root: dir, exclude }
    if (dir === dirname(dir)) return null
  }
}

// Where git comes across a file, from the top of the repository that holds it. That is where it really is,
// and a folder in the project can be a repository of its own. On Windows git goes through a link as through
// any folder, so there it is every name that leads to it. link: one of those names. macOS may hand out a
// letter with its accent apart, which git puts together.
type Spot = { rel: string; repo: Repo; path: string; link: boolean }
const spotsOf = (folder: string, rels: string[]): Spot[] => rels.flatMap((rel) => {
  let at
  // One that leads out of the folder is not written to either.
  try { at = locate(folder, rel) } catch { return [] }
  const names = process.platform === 'win32' ? [at.abs, join(at.root, rel), join(resolve(folder), rel)] : [at.abs]
  return [...new Set(names)].flatMap((p) => {
    const repo = repoOf(dirname(p)), path = repo ? slashes(relative(repo.root, p)) : ''
    return repo ? [{ rel, repo, path: process.platform === 'darwin' ? path.normalize('NFC') : path, link: p !== at.abs }] : []
  })
})
const byRoot = (spots: Spot[]) => [...new Set(spots.map((s) => s.repo.root))].map((root) => spots.filter((s) => s.repo.root === root))
// Nothing in a name is read as a pattern.
const EXACT = { timeout: 10000, extraEnv: { GIT_LITERAL_PATHSPECS: '1' } }

// The list byte for byte, whatever letters it is written in, and one file as a rule for it: from the top
// of the repository, and no pattern either.
const listed = (repo: Repo) => (existsSync(repo.exclude) ? readFileSync(repo.exclude, 'latin1') : '')
const ruled = (s: Spot) => Buffer.from(`/${s.path.replace(/[\\*?[\]]/g, '\\$&')}`).toString('latin1')
const left = (s: Spot) => { try { return listed(s.repo).split(/\r?\n/).includes(ruled(s)) } catch { return false } }

// Puts files on the lists of what git leaves out, or takes them off again. Wolfpack's rules stand between
// two lines of its own, so one the person wrote is never taken out, even where it says the same.
const BLOCK = /# Wolfpack, only yours\r?\n([\s\S]*?)# Wolfpack, end\r?\n?/
function hide(all: Spot[], on: boolean, back: Undo[] = []) {
  for (const spots of byRoot(all)) {
    const { repo } = spots[0], was = listed(repo), rules = spots.map(ruled)
    const m = BLOCK.exec(was), mine = m ? m[1].split(/\r?\n/).filter(Boolean) : []
    const rest = m ? was.slice(0, m.index) + was.slice(m.index + m[0].length) : was, theirs = rest.split(/\r?\n/)
    const next = on ? [...mine, ...rules.filter((r) => !mine.includes(r) && !theirs.includes(r))] : mine.filter((r) => !rules.includes(r))
    if (next.length === mine.length) continue
    const put = (t: string) => { mkdirSync(dirname(repo.exclude), { recursive: true }); writeFileSync(repo.exclude, t, 'latin1') }
    back.push(() => put(was))
    put(next.length ? `${rest}${rest && !rest.endsWith('\n') ? '\n' : ''}# Wolfpack, only yours\n${next.join('\n')}\n# Wolfpack, end\n` : rest)
  }
}

const taken = async (root: string, paths: string[]) => { const r = await runGit(root, ['ls-files', '-z', '--', ...paths], EXACT); return new Set(r.code === 0 ? r.out.split('\0') : []) }

// Every folder of a repository, the one it was made in and each that was added to it. They have one list.
function foldersOf(repo: Repo): string[] {
  const common = dirname(dirname(repo.exclude)), added = join(common, 'worktrees')
  const dirs = existsSync(added) ? readdirSync(added).map((n) => { try { return dirname(resolve(added, n, readFileSync(join(added, n, 'gitdir'), 'utf8').trim())) } catch { return '' } }) : []
  return [dirname(common), ...dirs.filter(Boolean)]
}
// For each of these files another folder that has it and has not committed it: a rule less would show it
// to git there, and a rule more would hide it.
async function elsewhere(spots: Spot[]) {
  const out = new Map<Spot, string>()
  for (const s of spots) for (const dir of foldersOf(s.repo)) {
    if (!out.has(s) && real(dir) !== real(s.repo.root) && existsSync(join(dir, s.path)) && !(await taken(dir, [s.path])).has(s.path)) out.set(s, dir)
  }
  return out
}

// How git stands to a file: it has it, so a change reaches everyone whatever a list says, it would take
// it in, or it leaves it out by a rule from here. The first of these that holds for one of its names is
// what counts. One that is in no repository is not in here.
type Reach = 'taken' | 'open' | 'left'
async function reachOf(folder: string, rels: string[]) {
  const reach = new Map<string, Reach>()
  for (const spots of byRoot(spotsOf(folder, rels))) {
    const has = await taken(spots[0].repo.root, spots.map((s) => s.path))
    for (const s of spots) {
      const was = reach.get(s.rel), is = has.has(s.path) ? 'taken' : left(s) ? 'left' : 'open'
      if (!was || is === 'taken' || was === 'left') reach.set(s.rel, is)
    }
  }
  return reach
}

// Stops it where git would take one of them in all the same, by whatever name.
async function unseen(folder: string, rels: string[]) {
  for (const spots of byRoot(spotsOf(folder, rels))) {
    const r = await runGit(spots[0].repo.root, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...spots.map((s) => s.path)], EXACT)
    // Without git on this computer nothing is committed from it.
    if (r.code === -1 && !r.stopped) continue
    if (r.code !== 0) throw new Error(`Git could not say whether it leaves ${rels[0]} out: ${r.stopped ? 'it took too long' : r.err.trim().split('\n')[0].replace(/^fatal: /, '') || 'it stopped'}`)
    const open = new Set(r.out.split('\0')), s = spots.find((x) => open.has(x.path))
    if (s) throw new Error(`A rule with ! in a .gitignore has git take in ${s.rel} all the same, so it would reach everyone`)
  }
}

// ---- The card

type Deps = {
  data: string
  room(id: string): RoomMeta | undefined
  events(id: string): Event[]
  // How something is taken away so that it can be got back.
  trash(path: string): Promise<void>
  tools: { on(id: string): boolean; missing(t: CatalogTool): string[]; set(id: string, on: boolean): Promise<Pick<ToolState, 'state' | 'error'> | undefined> }
  flows: Pick<Flows, 'list' | 'put' | 'remove'>
  // The agents that can work now.
  ready(): string[]
  // Where Claude Code keeps what is the person's in every project, and which version it is.
  claude(): { home: string; version?: string }
  // A line in the room, for the person and its agents.
  note(room: string, text: string): void
  emit(channel: string, value: unknown): void
  // Skills came or went.
  reread(): void
}

// at: when it was put into the room. home: the folder of the project, and copy: whether the room works
// in a copy of it.
type Card = { meta: RoomMeta; facts: ProjectFacts; at: number; folder: string; home: string; copy: boolean; items: SetupItem[] }
// What counts for every row: the settings, the repository the folder is in, how git stands to our files,
// and why a hook could not run here.
type Here = { local: Json; shared: Json; servers: Json; repo: Repo | null; reach: Map<string, Reach>; still: string }

const real = (p: string) => { try { return realpathSync.native(p) } catch { return resolve(p) } }

export class Setups {
  // What is being set up in a folder, and what went wrong with an offer when it was last tried.
  private going = new Map<string, Set<string>>()
  private wrong = new Map<string, Map<string, { why: string; scope: SetupScope }>>()
  constructor(private o: Deps) {}

  private card(room: string, ref: string): Card {
    const meta = this.o.room(room)
    const e = this.o.events(room).find((x) => x.id === ref)
    if (!meta || e?.kind !== 'note' || !e.setup) throw new Error('That card is not in the room any more')
    const project = projectOf(meta)
    if (real(project) !== real(e.setup.at)) throw new Error('This is for the folder the room worked in before. Type /setup to look through the one it works in now')
    return { meta, facts: e.setup, at: e.at, folder: resolve(meta.workspace), home: resolve(project), copy: project !== meta.workspace, items: itemsFor(e.setup) }
  }

  // A flow works in the project itself, also when it is made from a room with a copy of its own.
  private flow(c: Card, i: SetupItem & { kind: 'flow' }) {
    const steps = (l: { text: string; to?: string }[]) => JSON.stringify(l.map((s) => [s.text, s.to]))
    const f = this.o.flows.list().find((x) => x.workspace && resolve(x.workspace) === c.home && x.name === i.flow.name)
    return { f, ours: !!f && steps(f.steps) === steps(i.flow.steps) }
  }

  // One of the person's own of that name. A subagent of theirs would no longer be used here, and a skill
  // of theirs would be used instead.
  private own(i: SetupItem) {
    const claude = this.o.claude().home
    return (i.kind === 'agent' ? [join(claude, 'agents', `${i.id}.md`)] : [join(claude, 'skills', i.id), join(home(), '.agents', 'skills', i.id)]).some((p) => existsSync(p))
  }

  // Written since this card was made, so it may come from a newer one.
  private newer(c: Card, f: string) { return statSync(locate(c.folder, f).abs).mtimeMs >= c.at }

  private row(c: Card, i: SetupItem, here: Here): SetupRow {
    if (i.kind === 'mcp') {
      const had = servedBy(here.servers, i.tool), me = this.o.tools.on(i.id), missing = this.o.tools.missing(i.tool)
      return {
        ...(me ? { me } : {}), ...(had?.ours ? { everyone: true } : had ? { there: `It is in ${SERVERS_FILE} already` } : {}),
        ...(!me && missing.length ? { needs: `Needs ${missing.join(' and ')}`, tool: i.id } : {}),
      }
    }
    if (i.kind === 'flow') {
      const { f, ours: mine } = this.flow(c, i)
      if (f) return mine ? { me: true } : { there: 'You have a flow of this name for this folder' }
      return this.o.ready().length ? {} : { needs: 'Needs an agent that is ready' }
    }
    const files = filesOf(i), all = files.map((f) => stand(c.folder, f, i.text))
    // One list of what git leaves out holds for the project and all its copies.
    if (c.copy && files.some((f) => here.reach.get(f) === 'left' && existsSync(join(c.home, f)))) return { there: 'You have it in the project already, only for you' }
    const aged = files.some((f, n) => all[n] === 'old' && !this.newer(c, f))
    if (i.kind === 'hook') {
      // One of the person's own that goes by this name, also where their settings start it much like ours.
      if (all[0] === 'own' && !ours(text(c.folder, files[0]) ?? '') && !asWritten(here.local, i) && !asWritten(here.shared, i)) return { there: `There is another ${files[0]} here` }
      const local = starts(here.local, i), shared = starts(here.shared, i)
      if (local || shared) {
        // A person's own settings that git has taken in reach everyone like the others.
        const me = local && here.reach.get(SETTINGS.me) !== 'taken', everyone = shared || (local && !me)
        const right = shared ? !local && hooked(here.shared, i, placeOf(c.facts, 'everyone')) : hooked(here.local, i, placeOf(c.facts, 'me'))
        return { ...(me ? { me } : {}), ...(everyone ? { everyone } : {}), ...(!right || aged || all[0] === 'none' ? { old: true } : {}) }
      }
      if (all[0] === 'own') return { there: `There is another ${files[0]} here` }
      if (alike(here.local, i) || alike(here.shared, i)) return { there: 'Another hook here does this already' }
      return here.still ? { needs: here.still } : {}
    }
    const what = i.kind === 'skill' ? 'skill' : 'subagent'
    if (all.includes('own')) return { there: `There is a ${what} of this name here already` }
    if (all.every((s) => s === 'none')) return this.own(i) ? { there: `You have a ${what} of your own with this name` } : {}
    // A file is only the person's where git leaves it out. Without git it is both.
    const how = files.filter((_, n) => all[n] !== 'none').map((f) => here.reach.get(f)), mine = how.every((r) => r === 'left')
    return { ...(how.every((r) => !r || r === 'left') ? { me: true } : {}), ...(mine ? {} : { everyone: true }), ...(aged || all.includes('none') ? { old: true } : {}) }
  }

  private async rows(c: Card): Promise<{ rows: Record<string, SetupRow>; here: Here }> {
    const version = this.o.claude().version
    const here: Here = {
      local: data(c.folder, SETTINGS.me), shared: data(c.folder, SETTINGS.everyone), servers: data(c.folder, SERVERS_FILE),
      repo: repoOf(rootOf(c.folder)), reach: await reachOf(c.folder, [SETTINGS.me, ...c.items.flatMap(filesOf)]),
      still: !(await which('node')) ? 'Needs Node.js, which was not found on this computer'
        : version && version.localeCompare(CLAUDE_MIN, undefined, { numeric: true }) < 0 ? `Needs Claude Code ${CLAUDE_MIN} or newer, and this is ${version}` : '',
    }
    return { here, rows: Object.fromEntries(c.items.map((i) => { try { return [i.id, this.row(c, i, here)] } catch (e) { return [i.id, { there: said(e).slice(0, -1) }] } })) }
  }

  async state(room: string, ref: string): Promise<SetupState> {
    const c = this.card(room, ref)
    const { rows, here } = await this.rows(c)
    const going = this.going.get(c.folder), wrong = this.wrong.get(c.folder)
    for (const i of c.items) {
      const r = rows[i.id], w = wrong?.get(i.id)
      if (going?.has(i.id)) r.busy = true
      // Not where the row says the same by itself.
      else if (w && (r.old || !has(i, r, w.scope)) && !(r.there && w.why.startsWith(r.there))) r.error = w.why
    }
    return { rows, ...(c.copy ? { only: 'copy' as const } : {}), ...(going || !here.repo ? {} : await this.git(c, rows, here.repo)) }
  }

  // What git makes of the files for everyone: whether it takes them in at all, and what of that was
  // written or taken out from here and is not committed yet. A commit from the room goes into the
  // repository of its folder and takes nothing in through a link.
  private async git(c: Card, rows: Record<string, SetupRow>, repo: Repo): Promise<Pick<SetupState, 'ignored' | 'fresh'>> {
    const at = (...rels: string[]) => spotsOf(c.folder, rels).filter((s) => !s.link && s.repo.root === repo.root)
    const files = at(SETTINGS.everyone, hookFile('x'), agentFile('x'), ...SKILL_ROOTS.map((r) => skillFile(r, 'x')), SERVERS_FILE)
    const places = at(SETTINGS.everyone, SERVERS_FILE, dirname(hookFile('x')), dirname(agentFile('x')), ...SKILL_ROOTS)
    if (!places.length) return {}
    const [out, open] = await Promise.all([
      runGit(repo.root, ['-c', 'core.quotePath=false', 'check-ignore', '-v', '--', ...files.map((s) => s.path)], { timeout: 10000 }),
      runGit(repo.root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', ...places.map((s) => s.path)], { ...EXACT, timeout: 20000 }),
    ])
    // For each file the ignore file, the line in it and the rule. One with ! takes it back in.
    const by = out.code === 0 ? out.out.split('\n').map((l) => /^(.+?):\d+:(.*)\t/.exec(l)).find((m) => m && !m[2].startsWith('!'))?.[1] : undefined
    const mine = new Set(at(...c.items.filter((i) => rows[i.id].everyone).flatMap(filesOf)).map((s) => s.path)), fresh: string[] = []
    const own = async (path: string) => {
      const s = places.find((x) => `${path}/`.startsWith(`${x.path}/`)), rel = s && s.rel + path.slice(s.path.length)
      if (!rel) return false
      const before = async () => { const r = await runGit(repo.root, ['show', `HEAD:${path}`], { timeout: 10000 }); return r.code === 0 ? r.out : '' }
      return rel === SETTINGS.everyone || rel === SERVERS_FILE ? placed(parsed(await before())) !== placed(data(c.folder, rel)) : mine.has(path) || ours(text(c.folder, rel) ?? await before())
    }
    // One that cannot be read is not from here.
    for (const path of open.code === 0 ? open.out.split('\0').map((l) => l.slice(3)).filter(Boolean) : []) if (await own(path).catch(() => false)) fresh.push(path)
    return { ...(by ? { ignored: by } : {}), ...(fresh.length ? { fresh } : {}) }
  }

  private tell(folder: string) { this.o.emit('setup:changed', folder) }

  // One thing at a time in a folder: two windows on the same card do not write over each other.
  private async alone<T>(c: Card, ids: string[], work: (left: Set<string>) => Promise<T>): Promise<T> {
    if (this.going.has(c.folder)) throw new Error('Something is being set up in this project already. Wait until it is done')
    const left = new Set(ids)
    this.going.set(c.folder, left)
    try { return await work(left) } finally { this.going.delete(c.folder); this.tell(c.folder) }
  }

  // Sets up what was ticked, one after the other, and brings up to date what is there from before. One
  // that goes wrong says why in its row, and the others are still set up.
  async apply(room: string, ref: string, ids: string[], to: SetupScope) {
    const c = this.card(room, ref)
    // A copy goes back to the project with its commits, and what git leaves out stays behind.
    const chosen: SetupScope = c.copy ? 'everyone' : to
    const want = c.items.filter((i) => ids.includes(i.id))
    await this.alone(c, want.map((i) => i.id), async (left) => {
      const wrong = this.wrong.get(c.folder) ?? new Map<string, { why: string; scope: SetupScope }>()
      this.wrong.set(c.folder, wrong)
      for (const i of want) wrong.delete(i.id)
      const made: SetupItem[] = [], renewed: SetupItem[] = []
      let git = false
      for (const i of want) {
        this.tell(c.folder)
        let scope = chosen
        try {
          const { rows, here } = await this.rows(c), r = rows[i.id]
          git = !!here.repo
          // It stays for those who have it.
          if (r.old) scope = r.everyone ? 'everyone' : 'me'
          // A server is in two places, the project's list and the Library. What is in one is no bar to the other.
          if (r.there && !(i.kind === 'mcp' && scope === 'me')) throw new Error(`${r.there}. It was left as it is`)
          if (r.old || !has(i, r, scope)) { await this.put(c, i, scope, here); (r.old ? renewed : made).push(i) }
        } catch (e) { wrong.set(i.id, { why: said(e), scope }) }
        left.delete(i.id)
      }
      if ([...made, ...renewed].some((i) => i.kind === 'skill')) this.o.reread()
      const lines = [renewed.length && `Brought up to date: ${named(renewed)}.`, made.length && done(made, chosen, git)].filter(Boolean)
      if (lines.length) this.o.note(room, lines.join(' '))
    })
  }

  private async put(c: Card, i: SetupItem, scope: SetupScope, here: Here) {
    if (i.kind === 'mcp') return this.serve(c, i.tool, scope)
    if (i.kind === 'flow') return this.plan(c, i)
    if (i.kind === 'hook' && here.still) throw new Error(here.still)
    const files = filesOf(i), hook = i.kind === 'hook' ? i : undefined
    const back: Undo[] = []
    try {
      const add = hook && edit(c.folder, SETTINGS[scope], (d) => hookIn(d, hook, placeOf(c.facts, scope)), c.facts.style)
      // For me and for everyone it would run twice.
      const drop = hook && scope === 'everyone' && starts(here.local, hook) && edit(c.folder, SETTINGS.me, (d) => hookOut(d, hook), c.facts.style)
      const mine = scope === 'me' ? [...files, ...(hook ? [SETTINGS.me] : [])] : []
      const open = mine.find((f) => here.reach.get(f) === 'taken')
      if (open) throw new Error(`git has ${open} already, so it would reach everyone. Set it up for everyone instead`)
      const spots = spotsOf(c.folder, files), others = await elsewhere(spots), other = spots.find((s) => others.has(s) && left(s) === (scope === 'everyone'))
      if (other) throw new Error(`${scope === 'everyone' ? `You have it only for you in ${others.get(other)}` : `${other.rel} is in ${others.get(other)} and not committed yet`}, and git has one list of what it leaves out for both folders. ${scope === 'everyone' ? 'Take it out' : 'Commit it'} there first`)
      // A script the person has made their own since stays, and only the settings are put right.
      const kept = hook && (starts(here.local, hook) || starts(here.shared, hook)) && stand(c.folder, files[0], i.text) === 'own'
      if (!kept) for (const f of files) if (stand(c.folder, f, i.text) !== 'old' || !this.newer(c, f)) back.push(create(c.folder, f, i.text))
      hide(spotsOf(c.folder, mine), true, back)
      if (add) back.push(add())
      if (drop) back.push(drop())
      await unseen(c.folder, mine)
      if (scope === 'everyone') await this.show(c, files, back)
    } catch (e) { takeBack(back); throw e }
  }

  // No longer kept out of git, and neither are the person's own settings once there are none. What they
  // have for themselves in another folder of the repository stays on the list.
  private async show(c: Card, files: string[], back?: Undo[]) {
    const spots = spotsOf(c.folder, [...files, ...(existsSync(join(c.folder, SETTINGS.me)) ? [] : [SETTINGS.me])]), others = await elsewhere(spots)
    hide(spots.filter((s) => !others.has(s)), false, back)
  }

  private async serve(c: Card, tool: CatalogTool, scope: SetupScope) {
    if (scope === 'everyone') return void edit(c.folder, SERVERS_FILE, (d) => serverIn(d, tool), c.facts.style)()
    const missing = this.o.tools.missing(tool)
    if (missing.length) throw new Error(`It needs ${missing.join(' and ')} first`)
    const s = await this.o.tools.set(tool.id, true)
    // One that does not start is not left switched on.
    if (s?.state === 'error') { await this.o.tools.set(tool.id, false); throw new Error(s.error || 'It did not start') }
  }

  private plan(c: Card, i: SetupItem & { kind: 'flow' }) {
    const ready = this.o.ready(), t = i.flow
    const crew = [t.crew, c.meta.crew, ready.slice(0, 2)].map((l) => l.filter((id) => ready.includes(id))).find((l) => l.length)
    if (!crew) throw new Error('It needs an agent that is ready')
    this.o.flows.put({ name: t.name, steps: t.steps, crew, workspace: c.home, pack: t.pack, access: 'workspace', every: t.every, at: t.at, day: t.day, on: true })
  }

  // Takes one out again. A file that was changed since is the person's own by now and stays. from: for
  // a server, which of its two places it goes out of.
  async remove(room: string, ref: string, id: string, from: SetupScope) {
    const c = this.card(room, ref)
    const i = c.items.find((x) => x.id === id)
    if (!i) return
    await this.alone(c, [id], async () => {
      const r = (await this.rows(c)).rows[id]
      if (i.kind === 'mcp' ? !r[from] : !r.me && !r.everyone) return
      this.wrong.get(c.folder)?.delete(id)
      this.tell(c.folder)
      const kept: string[] = []
      if (i.kind === 'mcp') {
        if (from === 'everyone') edit(c.folder, SERVERS_FILE, (d) => serverOut(d, i.tool), c.facts.style)()
        else await this.o.tools.set(i.id, false)
      } else if (i.kind === 'flow') this.o.flows.remove(this.flow(c, i).f!.id)
      else {
        const back: Undo[] = []
        try {
          for (const rel of Object.values(SETTINGS)) if (starts(data(c.folder, rel), i)) back.push(edit(c.folder, rel, (d) => hookOut(d, i), c.facts.style)())
          for (const rel of filesOf(i)) {
            const is = stand(c.folder, rel, i.text), { abs, root } = locate(c.folder, rel)
            if (is === 'own') kept.push(rel)
            if (is === 'own' || is === 'none') continue
            // A skill is its folder, unless something else was put into it.
            await putAway(i.kind === 'skill' && readdirSync(dirname(abs)).length === 1 ? dirname(abs) : abs, this.o)
            prune(root, rel)
          }
          // A hook whose file stays, as while another program holds it, is started as before.
        } catch (e) { takeBack(back); throw e }
        await this.show(c, filesOf(i).filter((f) => !kept.includes(f)))
      }
      if (i.kind === 'skill') this.o.reread()
      this.o.note(room, `${i.kind === 'mcp' && from === 'me' ? 'Switched off' : 'Took out'} ${named([i])}.${kept.length ? ` ${kept.join(' and ')} was changed since it was written, so the file stays.` : ''}`)
    })
  }
}

// What went wrong, as a sentence. Only another program says more than fits on the card, and then it shows.
const said = (e: unknown) => {
  const t = e instanceof Error ? e.message : String(e)
  return t.length > 600 ? `${t.slice(0, 600)}…` : t.replace(/[^.!?]$/, '$&.')
}
