import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import type { Audit, InstalledSkill, Risk, SkillFacts, SkillFlag, SkillPage } from '../shared/types'
import { front } from '../shared/front'
import { isScript, scan } from '../shared/skillscan'
import { home, slug } from './commands'

// Where skills come from and where they go. Two public directories say which skills exist, GitHub
// holds the skills themselves, and everything a person is shown about one is read there again by
// Wolfpack: what an agent claims about a skill never reaches the card unchecked. No source needs a
// key. The words of a search go out, and nothing else about the person or the room.

// A test puts one server of its own in front of every source.
const address = (host: string, path: string) => (process.env.LB_SKILLS_BASE ? `${process.env.LB_SKILLS_BASE}/${host}${path}` : `https://${host}${path}`)

const MOST_FILES = 300
const MOST_BYTES = 25e6
const MOST_TEXT = 512e3
const FRESH = 10 * 60e3

export type Hit = { ref: string; name: string; repo: string; about?: string; installs?: number; stars?: number; updated?: number }
type Blob = { path: string; size: number; run?: boolean }
type Listed = { slug?: string; installs?: number; stars?: number; updated?: number }
type Repo = { stars?: number; license?: string }
// A skill as it was read: its folder in the repository, its files, and the text of those that are text.
type Open = { repo: string; path: string; files: Blob[]; text: string; meta: Record<string, string>; name: string; about: string }
type Checked = Open & { facts: SkillFacts; got: Map<string, Buffer> }

// A SKILL.md by its words. Git writes the line ends of a file anew, which changes nothing in it.
const wording = (data: Buffer) => createHash('sha256').update(data.toString('utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 24)

// A source that asked to be left alone for a while.
export class Busy extends Error {
  constructor(readonly host: string, readonly until: number) {
    super(`${host.startsWith('api.github') ? 'GitHub' : host.split(' ')[0]} takes no more requests until ${new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`)
  }
}
// A skill that is not there, or does not hold up, in words for whoever handed it in.
export class Unfit extends Error {}

const NAME = /^[\w.-]+$/
const isRepo = (s: string) => { const [a, b, more] = s.split('/'); return !!a && !!b && !more && NAME.test(a) && NAME.test(b) && !/^\.+$/.test(a) && !/^\.+$/.test(b) }

// The repository and the folder or name in it, from a link or a short form. A link with a branch
// keeps what follows the branch.
export function refOf(text: string): { repo: string; want: string } | null {
  const t = text.trim().replace(/^[<("'`]+|[>)"'`.,;]+$/g, '')
  const m = t.match(/^(?:https?:\/\/)?(?:www\.)?(github\.com|raw\.githubusercontent\.com|skills\.sh|cdn\.jsdelivr\.net\/gh)\/(.+)$/i)
  if (!m && /^[a-z][a-z+.-]*:/i.test(t)) return null
  const host = m?.[1].toLowerCase() ?? ''
  let rest = (m?.[2] ?? t).replace(/[?#].*$/, '')
  try { rest = decodeURIComponent(rest) } catch {}
  const [owner, whole, ...path] = rest.split('/').filter(Boolean)
  if (!owner || !whole) return null
  // owner/repository@skill is how the skills command names one; on the CDN it is a version.
  const [name, after] = whole.replace(/\.git$/, '').split('@')
  if (after && !host.startsWith('cdn')) path.unshift(after)
  if (host === 'github.com') {
    if (/^(?:tree|blob|raw)$/.test(path[0] ?? '')) path.splice(0, 2)
    else if (/^(?:issues?|pulls?|wiki|releases?|actions|discussions|commits?|compare|security|stargazers)$/.test(path[0] ?? '')) return null
  }
  if (host === 'skills.sh') path.splice(1)
  if (host.startsWith('raw')) path.splice(0, path[0] === 'refs' ? 3 : 1)
  if (/^skill\.md$/i.test(path.at(-1) ?? '')) path.pop()
  const repo = `${owner}/${name}`
  return isRepo(repo) && !path.includes('..') ? { repo, want: path.join('/') } : null
}

const last = (p: string) => p.split('/').at(-1) ?? ''
const inside = (folder: string, path: string) => (folder ? `${folder}/${path}` : path)
const folderName = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64)
// How a person calls a skill, or nothing for one that only agents may reach for.
const command = (meta: Record<string, string>, folder: string) => (meta['user-invocable'] === 'false' ? '' : `/${slug(meta.name || folder)}`)
// The skills of a repository, by folder. The same skill is often kept once for each agent in a
// folder that starts with a dot; the plain one is the original.
const skillsIn = (tree: Blob[]) =>
  tree.flatMap((b) => (last(b.path) === 'SKILL.md' ? [b.path.slice(0, -9)] : []))
    .sort((a, b) => Number(/(?:^|\/)\./.test(a)) - Number(/(?:^|\/)\./.test(b)) || a.split('/').length - b.split('/').length || a.localeCompare(b))

// Everything in the skill's folder, without the skills that live further down in it. A repository
// that is one skill brings no settings of its own along.
function filesOf(tree: Blob[], folder: string): Blob[] {
  const under = folder ? `${folder}/` : ''
  const others = skillsIn(tree).filter((s) => s !== folder && s.startsWith(under))
  return tree.flatMap((b) => {
    if (!b.path.startsWith(under) || others.some((s) => b.path.startsWith(`${s}/`))) return []
    const path = b.path.slice(under.length)
    return /^\.git(?:hub|ignore|attributes|modules)?(?:\/|$)/.test(path) || /(?:^|\/)(?:node_modules|__pycache__|\.DS_Store)(?:\/|$)/.test(path) ? [] : [{ ...b, path }]
  })
}

const BINARY = /\.(?:exe|dll|so|dylib|bin|jar|wasm|msi|scr|com|node|pyc|class|app|dmg|pkg|deb|rpm)$/i
const PACKED = /\.(?:zip|7z|rar|tar|t?gz|bz2|xz|cab|iso)$/i
const plain = (b: Buffer) => !b.subarray(0, 8000).includes(0)

const RISKS: Risk[] = ['safe', 'low', 'medium', 'high', 'critical']
const AUDITORS: Record<string, { by: string; page: string }> = { ath: { by: 'Gen', page: 'agent-trust-hub' }, socket: { by: 'Socket', page: 'socket' }, snyk: { by: 'Snyk', page: 'snyk' } }

// What a licence line in a SKILL.md comes to: a name, or that it brings terms of its own.
function licence(own: string, repo: string | undefined, files: Blob[]) {
  const named = own.split(/[.;,(]\s|\.$/)[0].trim()
  if (named && named.length <= 24 && !/terms|see\b|licen[cs]e\.txt/i.test(named)) return named
  if (own || files.some((f) => /^licen[cs]e(?:\.\w+)?$/i.test(f.path))) return 'its own licence'
  return repo
}

const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i
// A path that can be written below a folder on every system, and only below it.
const safe = (path: string) => path.length < 200 && path.split('/').every((p) => p && p !== '.' && p !== '..' && !/[\\:*?"<>|\u0000-\u001f]|[. ]$/.test(p) && !DEVICE.test(p))

// Words that say what a person wants done rather than what it is about. A word search does better
// without them.
const FILLER = /^(?:a|an|the|and|or|of|for|to|in|on|with|my|our|me|from|into|that|which|make|making|create|creating|write|writing|build|building|do|doing|get|help|helps|using|use|some|good|best|nice|great|better|skill|skills|agent|agents|ai)$/i
export const gist = (need: string) => { const w = need.split(/[^\p{L}\p{N}+#.-]+/u).filter((x) => x && !FILLER.test(x)); return (w.length ? w : need.split(/\s+/)).slice(0, 4).join(' ') }

type Record_ = { id: string; name: string; repo: string; url: string; mark: string; wrote: string; at: number; dirs: string[]; everywhere: boolean }
export type Where = 'everywhere' | 'folder'
export type Installed = { done: InstalledSkill } | { taken: { name: string; repo?: string } } | { changed: SkillPage }

// Takes a file or a folder away so it can be brought back. A link only loses the link.
export async function putAway(path: string, o: { data: string; trash(path: string): Promise<void> }) {
  if (lstatSync(path).isSymbolicLink()) { unlinkSync(path); return }
  try { await o.trash(path) } catch {}
  if (!existsSync(path)) return
  // No recycle bin here, as on a network drive: Wolfpack keeps it instead.
  const to = join(o.data, 'skills-removed', `${basename(path)}-${Date.now()}`)
  mkdirSync(dirname(to), { recursive: true })
  cpSync(path, to, { recursive: true })
  rmSync(path, { recursive: true, force: true })
}

export class SkillHub {
  private resting = new Map<string, number>()
  private busy = new Map<string, { n: number; line: (() => void)[] }>()
  private kept = new Map<string, { at: number; value: Promise<unknown> }>()
  // What the directories said about a skill when they listed it, by repository and name.
  private listed = new Map<string, Listed>()
  private repos: { repo: string; ok(r: Repo): void; no(e: Error): void }[] = []

  // agents: the kinds of agents on this computer. trash: how a folder is taken away so that the
  // person can get it back.
  constructor(private o: { data: string; agents(): string[]; trash(path: string): Promise<void>; claude?(): string }) {}

  // ---- asking the sources

  private async get(host: string, path: string, max = 2e6): Promise<Buffer> {
    // GitHub counts searches apart from everything else.
    const key = host === 'api.github.com' ? `${host} ${path.startsWith('/search') ? 'search' : 'core'}` : host
    const until = this.resting.get(key) ?? 0
    if (until > Date.now()) throw new Busy(key, until)
    const line = this.busy.get(host) ?? { n: 0, line: [] }
    this.busy.set(host, line)
    if (line.n >= 6) await new Promise<void>((ok) => line.line.push(ok))
    line.n++
    try {
      const rest = this.resting.get(key) ?? 0
      if (rest > Date.now()) throw new Busy(key, rest)
      const r = await fetch(address(host, path), { headers: { 'user-agent': 'wolfpack', accept: 'application/json, text/plain, */*' }, signal: AbortSignal.timeout(20e3) })
      const wait = Number(r.headers.get('retry-after')) * 1000
      if (r.status === 429 || (r.status === 403 && (wait || r.headers.get('x-ratelimit-remaining') === '0'))) {
        const reset = Number(r.headers.get('x-ratelimit-reset')) * 1000
        const to = wait ? Date.now() + wait : reset > Date.now() ? reset : Date.now() + 60e3
        this.resting.set(key, to)
        throw new Busy(key, to)
      }
      if (r.status === 404 || r.status === 451 || r.status === 403) throw new Unfit(`Nothing is at ${host}${path.split('?')[0]}`)
      if (!r.ok) throw new Error(`${host} answered with an error (${r.status})`)
      const parts: Uint8Array[] = []
      let size = 0
      for await (const part of r.body ?? []) {
        size += part.length
        if (size > max) throw new Unfit(`What is at ${host}${path.split('?')[0]} is too large to read`)
        parts.push(part)
      }
      return Buffer.concat(parts)
    } finally {
      line.n--
      line.line.shift()?.()
    }
  }

  private async json(host: string, path: string, max?: number) {
    return JSON.parse((await this.get(host, path, max)).toString('utf8'))
  }

  // One answer serves every agent that asks the same within ten minutes. An error is asked again.
  private once<T>(key: string, make: () => Promise<T>): Promise<T> {
    const hit = this.kept.get(key)
    if (hit && Date.now() - hit.at < FRESH) return hit.value as Promise<T>
    const value = make()
    this.kept.delete(key)
    this.kept.set(key, { at: Date.now(), value })
    value.catch(() => { if (this.kept.get(key)?.value === value) this.kept.delete(key) })
    while (this.kept.size > 300) this.kept.delete(this.kept.keys().next().value!)
    return value
  }

  // A file as it is now. GitHub's own copy first, a public mirror of it when GitHub is busy.
  private async file(repo: string, path: string, max = MOST_TEXT) {
    const p = path.split('/').map(encodeURIComponent).join('/')
    try { return await this.get('raw.githubusercontent.com', `/${repo}/HEAD/${p}`, max) } catch (e) { if (!(e instanceof Busy)) throw e }
    return this.get('cdn.jsdelivr.net', `/gh/${repo}@HEAD/${p}`, max)
  }

  private tree(repo: string): Promise<Blob[]> {
    return this.once(`tree ${repo.toLowerCase()}`, async () => {
      try {
        const j = await this.json('api.github.com', `/repos/${repo}/git/trees/HEAD?recursive=1`, 24e6)
        // Links and other repositories inside this one are left out: they point somewhere else.
        return (j.tree as { path: string; mode: string; type: string; size?: number }[]).flatMap((b) => (b.type === 'blob' && b.mode !== '120000' ? [{ path: b.path, size: b.size ?? 0, ...(b.mode === '100755' ? { run: true } : {}) }] : []))
      } catch (e) {
        if (e instanceof Unfit) throw new Unfit(`There is no public repository ${repo} on GitHub`)
        if (!(e instanceof Busy)) throw e
      }
      const j = await this.json('data.jsdelivr.com', `/v1/packages/gh/${repo}@HEAD?structure=flat`, 24e6)
      return (j.files as { name: string; size: number }[]).map((f) => ({ path: f.name.replace(/^\//, ''), size: f.size }))
    })
  }

  // Stars and licences of up to ten repositories in one request, as GitHub allows few of them.
  private repo(repo: string): Promise<Repo> {
    return this.once(`repo ${repo.toLowerCase()}`, () => new Promise<Repo>((ok, no) => {
      this.repos.push({ repo, ok, no })
      if (this.repos.length === 1) setTimeout(() => void this.askRepos(), process.env.LB_SKILLS_BASE ? 20 : 300)
    }))
  }

  private async askRepos() {
    const batch = this.repos.splice(0, 10)
    if (this.repos.length) setTimeout(() => void this.askRepos(), 300)
    try {
      const j = await this.json('api.github.com', `/search/repositories?q=${batch.map((b) => `repo:${b.repo}`).join('+')}+fork:true&per_page=${batch.length}`, 4e6)
      for (const b of batch) {
        const r = (j.items as { full_name: string; stargazers_count: number; license?: { spdx_id?: string } }[]).find((x) => x.full_name.toLowerCase() === b.repo.toLowerCase())
        const id = r?.license?.spdx_id
        b.ok(r ? { stars: r.stargazers_count, ...(id && id !== 'NOASSERTION' ? { license: id } : {}) } : {})
      }
    } catch (e) { for (const b of batch) b.no(e as Error) }
  }

  // ---- finding

  private note(repo: string, names: (string | undefined)[], more: Listed) {
    for (const n of new Set(names.filter((x): x is string => !!x).map((x) => x.toLowerCase()))) {
      const k = `${repo}/${n}`.toLowerCase()
      this.listed.set(k, { ...this.listed.get(k), ...more })
    }
    while (this.listed.size > 5000) this.listed.delete(this.listed.keys().next().value!)
  }

  private skillsSh(q: string, limit = 20): Promise<Hit[]> {
    return this.once(`skills.sh ${limit} ${q.toLowerCase()}`, async () => {
      const j = await this.json('skills.sh', `/api/search?q=${encodeURIComponent(q)}&limit=${limit}`)
      return (j.skills as { source: string; skillId: string; name: string; installs?: number }[] ?? []).flatMap((s) => {
        if (!isRepo(s.source ?? '') || !s.skillId) return []
        this.note(s.source, [s.skillId, s.name], { slug: s.skillId, installs: s.installs })
        return [{ ref: `${s.source}/${s.skillId}`, name: s.name || s.skillId, repo: s.source, installs: s.installs }]
      })
    })
  }

  private skillsMp(q: string): Promise<Hit[]> {
    return this.once(`skillsmp ${q.toLowerCase()}`, async () => {
      const j = await this.json('skillsmp.com', `/api/v1/skills/search?q=${encodeURIComponent(q)}&limit=20`)
      type Row = { name: string; description?: string; contentLanguage?: string; githubUrl?: string; stars?: number; updatedAt?: number | string }
      return (j.data?.skills as Row[] ?? []).flatMap((s) => {
        const at = refOf(s.githubUrl ?? '')
        if (!at || (s.contentLanguage && !/^en/i.test(s.contentLanguage))) return []
        const updated = Number(s.updatedAt) * 1000 || undefined
        this.note(at.repo, [s.name, last(at.want)], { stars: s.stars, updated })
        return [{ ref: `${at.repo}${at.want ? `/${at.want}` : ''}`, name: s.name, repo: at.repo, about: s.description, stars: s.stars, updated }]
      })
    })
  }

  private github(q: string): Promise<Hit[]> {
    return this.once(`github ${q.toLowerCase()}`, async () => {
      type Row = { full_name: string; name: string; description?: string; stargazers_count: number; pushed_at?: string }
      const ask = async (words: string) => (await this.json('api.github.com', `/search/repositories?q=${encodeURIComponent(words)}&sort=stars&per_page=12`, 4e6)).items as Row[] ?? []
      let rows = await ask(`${q} topic:agent-skills`)
      if (rows.length < 6) rows = [...rows, ...(await ask(`${q} skill in:name,description,topics`).catch(() => []))]
      const seen = new Set<string>()
      return rows.filter((r) => !seen.has(r.full_name) && seen.add(r.full_name)).map((r) => ({ ref: r.full_name, name: r.name, repo: r.full_name, about: r.description ?? undefined, stars: r.stargazers_count }))
    })
  }

  // What the directories list for these words. The second directory allows few searches a day, so
  // it is only asked about the person's own words (first). out: who did not answer, and why.
  async search(words: string, o: { where?: 'github'; first?: boolean } = {}): Promise<{ hits: Hit[]; out: string[] }> {
    const q = words.replace(/\s+/g, ' ').trim().slice(0, 120)
    if (q.length < 2) return { hits: [], out: [] }
    const out: string[] = []
    const ask = (what: Promise<Hit[]>, name: string) => what.catch((e: Error) => { out.push(e instanceof Busy ? e.message : `${name} did not answer`); return [] as Hit[] })
    if (o.where === 'github') return { hits: await ask(this.github(q), 'GitHub'), out }
    let [a, b] = await Promise.all([ask(this.skillsSh(q), 'skills.sh'), o.first ? ask(this.skillsMp(q), 'skillsmp.com') : []])
    const short = gist(q)
    if (a.length + b.length < 5 && short !== q) [a, b] = await Promise.all([a.length < 3 ? ask(this.skillsSh(short), 'skills.sh') : a, o.first && b.length < 3 ? ask(this.skillsMp(short), 'skillsmp.com') : b])
    // One from each in turn, so neither directory's order drowns the other's.
    const hits: Hit[] = []
    const at = new Map<string, Hit>()
    for (let i = 0; i < Math.max(a.length, b.length); i++) for (const h of [a[i], b[i]]) {
      if (!h) continue
      const k = `${h.repo}/${h.name}`.toLowerCase()
      const had = at.get(k)
      if (had) { had.about ??= h.about; had.installs ??= h.installs; had.stars ??= h.stars; had.updated ??= h.updated; continue }
      const own = { ...h }
      at.set(k, own)
      hits.push(own)
    }
    return { hits, out: [...new Set(out)] }
  }

  // The folder of a skill in a repository. want is a path, the end of one, or the skill's name,
  // which need not be its folder's.
  private async find(repo: string, want: string, tree: Blob[]): Promise<string> {
    const all = skillsIn(tree)
    if (!all.length) throw new Unfit(`${repo} holds no skill: there is no SKILL.md in it`)
    const parts = want.split('/').filter(Boolean)
    for (let i = 0; i < parts.length; i++) { const p = parts.slice(i).join('/'); if (all.includes(p)) return p }
    if (!parts.length && (all.length === 1 || all[0] === '')) return all[0]
    const several = parts.length ? all.filter((p) => p.startsWith(`${want}/`)) : all
    if (several.length === 1) return several[0]
    if (several.length) throw new Unfit(`${repo}${want ? `/${want}` : ''} holds ${several.length} skills. Name one: ${several.slice(0, 40).map((p) => `${repo}/${p}`).join(', ')}`)
    const name = parts.at(-1)!.toLowerCase()
    const same = all.find((p) => last(p).toLowerCase() === name)
    if (same !== undefined) return same
    const near = (p: string) => { const n = last(p).toLowerCase(); return !!n && (name.includes(n) || n.includes(name)) }
    for (const p of [...all.filter(near), ...all.filter((p) => !near(p))].slice(0, 12)) {
      const { meta } = front((await this.file(repo, inside(p, 'SKILL.md'))).toString('utf8'))
      if (slug(meta.name ?? '') === slug(name)) return p
    }
    throw new Unfit(`${repo} holds no skill called ${name}`)
  }

  // A skill opened at its source: its text, its files and whether it is one at all.
  private open(ref: string): Promise<Open> {
    const at = refOf(ref)
    if (!at) throw new Unfit('That is not a skill on GitHub. Name it as owner/repository/folder, or give the link to its folder')
    return this.once(`open ${at.repo}/${at.want}`.toLowerCase(), async () => {
      const tree = await this.tree(at.repo)
      const path = await this.find(at.repo, at.want, tree)
      const files = filesOf(tree, path)
      const text = (await this.file(at.repo, inside(path, 'SKILL.md'))).toString('utf8')
      const { meta, body } = front(text)
      const name = folderName(meta.name || last(path) || last(at.repo))
      if (!name) throw new Unfit('Its SKILL.md has no name')
      if (!meta.description) throw new Unfit('Its SKILL.md has no description, so an agent would not know when to use it')
      if (body.trim().length < 80) throw new Unfit('Its SKILL.md has next to nothing in it')
      return { repo: at.repo, path, files, text, meta, name, about: meta.description }
    })
  }

  // The skills in a repository, for an agent that was given one: with what each is for, when there
  // are few enough to read.
  async inside(repo: string): Promise<{ ref: string; about?: string }[]> {
    const all = skillsIn(await this.tree(repo))
    if (!all.length) throw new Unfit(`${repo} holds no skill: there is no SKILL.md in it`)
    if (all.length > 12) return all.slice(0, 150).map((p) => ({ ref: inside(repo, p) }))
    return Promise.all(all.map(async (p) => ({ ref: p ? `${repo}/${p}` : repo, about: await this.file(repo, inside(p, 'SKILL.md')).then((b) => front(b.toString('utf8')).meta.description, () => undefined) })))
  }

  // ---- checking

  private async numbers(o: Open): Promise<Listed> {
    const find = () => [o.name, last(o.path)].map((n) => this.listed.get(`${o.repo}/${n}`.toLowerCase())).filter(Boolean).reduce<Listed>((a, b) => ({ ...b, ...a }), {})
    const had = find()
    if (had.slug) return had
    await this.skillsSh(o.name, 50).catch(() => [])
    return find()
  }

  // When the skill itself last changed, not its repository.
  private async changed(o: Open): Promise<number | undefined> {
    const p = o.path ? `/${o.path.split('/').map(encodeURIComponent).join('/')}` : ''
    const feed = (await this.get('github.com', `/${o.repo}/commits/HEAD${p}.atom`)).toString('utf8')
    return Date.parse(feed.match(/<updated>([^<]+)<\/updated>/)?.[1] ?? '') || undefined
  }

  private async audits(repo: string, name: string): Promise<Audit[]> {
    const j = await this.json('add-skill.vercel.sh', `/audit?source=${encodeURIComponent(repo)}&skills=${encodeURIComponent(name)}`)
    const all = (j[name] ?? {}) as Record<string, { risk?: string } | undefined>
    return Object.entries(AUDITORS).flatMap(([k, a]) => {
      const risk = all[k]?.risk?.toLowerCase() as Risk
      return RISKS.includes(risk) ? [{ by: a.by, risk, url: `https://skills.sh/${repo}/${name}/security/${a.page}` }] : []
    })
  }

  private sketch(o: Open, listed: Listed, r: Repo): SkillFacts {
    return {
      id: o.path ? `${o.repo}/${o.path}` : o.repo, name: o.name, about: o.about, repo: o.repo, path: o.path,
      url: `https://github.com/${o.repo}${o.path ? `/tree/HEAD/${o.path}` : ''}`, mark: '',
      stars: r.stars ?? listed.stars, installs: listed.installs, license: licence(o.meta.license ?? '', r.license, o.files), updated: listed.updated,
      files: o.files.length, scripts: o.files.filter((f) => isScript(f.path)).length, bytes: o.files.reduce((n, f) => n + f.size, 0), flags: [],
    }
  }

  // A skill for an agent to judge: its text and what is known about it, without its other files.
  async look(ref: string): Promise<{ facts: SkillFacts; text: string; files: string[] }> {
    const o = await this.open(ref)
    const [listed, r] = await Promise.all([this.numbers(o).catch(() => ({})), this.repo(o.repo).catch(() => ({}))])
    return { facts: { ...this.sketch(o, listed, r), flags: scan([{ path: 'SKILL.md', text: o.text }]) }, text: o.text, files: o.files.map((f) => f.path) }
  }

  private async check(ref: string): Promise<Checked> {
    const o = await this.open(ref)
    // These hold whole files, so fewer of them are kept.
    for (const k of [...this.kept.keys()].filter((x) => x.startsWith('check ')).slice(0, -40)) this.kept.delete(k)
    return this.once(`check ${o.repo}/${o.path}`.toLowerCase(), async () => {
      const bytes = o.files.reduce((n, f) => n + f.size, 0)
      if (o.files.length > MOST_FILES || bytes > MOST_BYTES) throw new Unfit(`It is too large for Wolfpack to look through (${o.files.length} files, ${Math.round(bytes / 1e6)} MB)`)
      const bad = o.files.find((f) => !safe(f.path))
      if (bad) throw new Unfit(`It has a file whose name cannot be written here: ${bad.path.slice(0, 80)}`)
      if (new Set(o.files.map((f) => f.path.toLowerCase())).size < o.files.length) throw new Unfit('It has two files whose names only differ in upper and lower case')
      const got = new Map<string, Buffer>([['SKILL.md', Buffer.from(o.text)]])
      const sealed = (p: string) => BINARY.test(p) || PACKED.test(p) || /\.(?:png|jpe?g|gif|webp|ico|ttf|otf|woff2?|pdf|mp[34]|wav|docx|xlsx|pptx)$/i.test(p)
      await Promise.all(o.files.filter((f) => f.path !== 'SKILL.md' && f.size <= MOST_TEXT && !sealed(f.path)).map(async (f) => { got.set(f.path, await this.file(o.repo, inside(o.path, f.path))) }))
      const listed = await this.numbers(o).catch(() => ({}) as Listed)
      const [r, updated, audits] = await Promise.all([
        this.repo(o.repo).catch(() => ({})),
        this.changed(o).catch(() => undefined),
        listed.slug ? this.audits(o.repo, listed.slug).catch(() => []) : [],
      ])
      const texts = o.files.flatMap((f) => { const b = got.get(f.path); return b && plain(b) ? [{ path: f.path, text: b.toString('utf8') }] : [] })
      const unread = (test: RegExp, what: string, worse: boolean): SkillFlag[] => { const f = o.files.find((x) => test.test(x.path)); return f ? [{ what, file: f.path, bad: worse }] : [] }
      const flags = [
        ...unread(BINARY, 'Brings a program along that nobody can read', true),
        ...scan(texts),
        ...unread(PACKED, 'Brings a packed file along that Wolfpack did not look into', false),
        ...o.files.filter((f) => f.size > MOST_TEXT && !sealed(f.path)).slice(0, 1).map((f) => ({ what: 'Has a file too large for Wolfpack to look through', file: f.path, bad: false })),
      ].sort((a, b) => Number(b.bad) - Number(a.bad))
      // The mark covers every file: its text where it was read, else its name and size.
      const mark = createHash('sha256')
      for (const f of [...o.files].sort((a, b) => (a.path < b.path ? -1 : 1))) mark.update(`${f.path}\0${got.has(f.path) ? createHash('sha256').update(got.get(f.path)!).digest('hex') : f.size}\n`)
      const facts = this.sketch(o, listed, r)
      return { ...o, got, facts: { ...facts, mark: mark.digest('hex').slice(0, 24), flags, updated: updated ?? facts.updated, ...(audits.length ? { audits } : {}) } }
    })
  }

  async facts(ref: string): Promise<SkillFacts> { return (await this.check(ref)).facts }

  async page(ref: string): Promise<SkillPage> {
    const c = await this.check(ref)
    let left = 800e3
    return {
      facts: c.facts, text: c.text,
      files: c.files.map((f) => {
        const b = f.path === 'SKILL.md' ? undefined : c.got.get(f.path)
        const text = b && b.length <= 120e3 && b.length <= left && plain(b) ? b.toString('utf8') : undefined
        left -= text?.length ?? 0
        return { path: f.path, size: f.size, ...(isScript(f.path) ? { script: true } : {}), ...(text !== undefined ? { text } : {}) }
      }),
    }
  }

  // ---- on this computer

  private get book() { return join(this.o.data, 'skills-installed.json') }
  private read(): Record_[] { try { const l = JSON.parse(readFileSync(this.book, 'utf8')); return Array.isArray(l) ? l : [] } catch { return [] } }
  private write(list: Record_[]) {
    mkdirSync(this.o.data, { recursive: true })
    writeFileSync(`${this.book}.new`, JSON.stringify(list, null, 1))
    renameSync(`${this.book}.new`, this.book)
  }

  // What Wolfpack put in this folder, as long as the SKILL.md there is still the one it wrote. One
  // that was changed since, or that took its place, is the person's own.
  private put(book: Record_[], dir: string): Record_ | undefined {
    const b = book.find((x) => x.dirs.some((d) => resolve(d) === resolve(dir)))
    try { return b && wording(readFileSync(join(dir, 'SKILL.md'))) === b.wrote ? b : undefined } catch { return undefined }
  }

  // Claude Code reads a folder of its own; Codex, Gemini CLI, OpenCode and others share one.
  private roots(folder?: string) {
    const kinds = this.o.agents()
    const claude = folder ? join(folder, '.claude', 'skills') : join(process.env.LB_COMMANDS_HOME ? join(home(), '.claude') : this.o.claude?.() ?? join(home(), '.claude'), 'skills')
    const shared = join(folder ?? home(), '.agents', 'skills')
    const own = kinds.includes('claude')
    return { all: [claude, shared], use: [...(own ? [claude] : []), ...(!own || kinds.some((k) => k !== 'claude') ? [shared] : [])] }
  }

  installed(folder?: string): InstalledSkill[] {
    const book = this.read()
    const out: InstalledSkill[] = []
    const own = folder && resolve(folder) !== resolve(home()) ? this.roots(folder).all : []
    for (const [everywhere, roots] of [[false, own], [true, this.roots().all]] as const) {
      const here = new Map<string, InstalledSkill>()
      for (const root of roots) {
        let names: string[] = []
        try { names = readdirSync(root).filter((n) => !n.startsWith('.')) } catch { continue }
        for (const n of names) {
          const dir = join(root, n)
          let text = ''
          try { text = readFileSync(join(dir, 'SKILL.md'), 'utf8').slice(0, 64e3) } catch { continue }
          const { meta } = front(text)
          const name = meta.name || n
          const had = here.get(name)
          const from = this.put(book, dir)
          const source = from && { id: from.id, repo: from.repo, url: from.url, at: from.at }
          if (had) { had.dirs.push(dir); had.source ??= source; continue }
          here.set(name, { name, command: command(meta, n), about: meta.description ?? '', dirs: [dir], everywhere, ...(source ? { source } : {}) })
        }
      }
      out.push(...here.values())
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  // What is written is what was checked and shown: mark is the version the person saw, and when the
  // skill has changed since, they see it again first. A skill of that name that is already there
  // stays unless they said to replace it.
  async install(o: { id: string; mark: string; where: Where; folder?: string; replace?: boolean }): Promise<Installed> {
    if (o.where === 'folder' && !o.folder) throw new Error('Pick a folder first')
    const c = await this.check(o.id)
    if (c.facts.mark !== o.mark) return { changed: await this.page(o.id) }
    const everywhere = o.where === 'everywhere'
    const dirs = this.roots(everywhere ? undefined : o.folder).use.map((r) => join(r, c.name))
    if (DEVICE.test(c.name)) throw new Error('A folder cannot have the name of this skill on Windows')
    const book = this.read()
    const there = dirs.filter((d) => { try { return !!lstatSync(d) } catch { return false } })
    const other = there.find((d) => this.put(book, d)?.id !== c.facts.id)
    if (other && !o.replace) return { taken: { name: c.name, repo: this.put(book, other)?.repo } }
    // Every file is here before anything on the computer changes.
    const files = await Promise.all(c.files.map(async (f) => ({ ...f, data: c.got.get(f.path) ?? (await this.file(c.repo, inside(c.path, f.path), MOST_BYTES)) })))
    for (const dir of dirs) {
      const root = dirname(dir)
      mkdirSync(root, { recursive: true })
      const temp = join(root, `.wolfpack-${randomUUID().slice(0, 8)}`)
      try {
        for (const f of files) {
          const to = join(temp, ...f.path.split('/'))
          if (relative(temp, to).startsWith('..')) throw new Error('A file of this skill points outside its folder')
          mkdirSync(dirname(to), { recursive: true })
          writeFileSync(to, f.data)
          if (f.run && process.platform !== 'win32') chmodSync(to, 0o755)
        }
        if (there.includes(dir)) await putAway(dir, this.o)
        // Windows holds a new folder for a moment while it is scanned, and refuses to rename it.
        try { renameSync(temp, dir) } catch { cpSync(temp, dir, { recursive: true }) }
      } finally { rmSync(temp, { recursive: true, force: true }) }
    }
    const at = Date.now()
    const source = { id: c.facts.id, repo: c.repo, url: c.facts.url, at }
    const gone = new Set(dirs.map((d) => resolve(d)))
    const rest = book.map((b) => ({ ...b, dirs: b.dirs.filter((d) => !gone.has(resolve(d))) })).filter((b) => b.dirs.length)
    this.write([...rest, { ...source, name: c.name, mark: c.facts.mark, wrote: wording(files.find((f) => f.path === 'SKILL.md')!.data), dirs, everywhere }])
    return { done: { name: c.name, command: command(c.meta, c.name), about: c.about, dirs, everywhere, source } }
  }

  // Only what Wolfpack put there goes, and only while it is still that.
  async remove(dirs: string[]): Promise<number> {
    const book = this.read()
    const wanted = new Set(dirs.map((d) => resolve(d)))
    let n = 0
    for (const b of book) for (const d of [...b.dirs]) {
      if (!wanted.has(resolve(d))) continue
      if (this.put([b], d)) { await putAway(d, this.o); n++ }
      b.dirs = b.dirs.filter((x) => x !== d)
    }
    this.write(book.filter((b) => b.dirs.length))
    return n
  }
}
