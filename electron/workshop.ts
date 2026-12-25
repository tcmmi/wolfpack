import type { ChildProcess } from 'node:child_process'
import { appendFileSync, closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Env, WorkshopChange, WorkshopState } from '../shared/types'
import { NAME } from '../shared/former'
import { LIVE, liveDir, opens, save, saved, source, workshopDir, type Saved, type Source } from './live'
import { capture, env, findGit, launch, probe, stop, which } from './system'

// The Workshop is the person's own copy of Wolfpack's source, the one this app was built from, on
// a branch called mine where their agents add what they want. Their changes are commits on top of
// it, so a new version is the same commits moved onto its source. What they build is tried out
// unseen first and then opens in place of the app that shipped (start.ts).

const BRANCH = 'mine'
// Where Undo keeps the work it takes out.
const AWAY = 'away'
const COPY = 'Copying Wolfpack', INSTALL = 'Installing what it needs', CHECK = 'Checking the types', BUILD = 'Building it', TRY = 'Making sure it opens'
const FETCH = 'Getting the new version', MOVE = 'Moving your changes over'
type Step = { file: string; args: string[] }
type Busy = NonNullable<WorkshopState['busy']>

export type Host = {
  version: string
  // Where this app was built to, and where it keeps its data.
  out: string
  data: string
  // This is the person's own build.
  mine: boolean
  emit(state: WorkshopState): void
  // Starts a build out of sight with an empty profile. It ends well once its pages have drawn.
  trial(dir: string, profile: string, log: number): ChildProcess
  // Closes this app and opens Wolfpack again, theirs or the standard one.
  again(): void
}

export class Workshop {
  readonly dir: string
  private from: Source
  private busy?: Busy
  // Everything the last step printed, for the agent that is asked to put it right.
  private log: string[] = []
  // The idea waiting for the copy, and the room it then started in.
  waiting?: string
  launched?: { room: string; at: number }
  private child?: ChildProcess
  private seen: WorkshopChange[] = []
  private fresh = false
  private soon?: NodeJS.Timeout
  private works = ''
  private adopting?: Promise<void>

  constructor(private host: Host) {
    this.dir = workshopDir(host.data)
    this.from = source(host.out, host.version)
    // Their own build is what is in the copy, whatever that started from.
    if (host.mine && this.kept.base) this.from = { ...this.from, ref: this.kept.base }
  }

  private get kept(): Saved { return saved(this.host.data) }
  private save(patch: Partial<Saved>) { save(this.host.data, patch) }

  isReady() { return existsSync(join(this.dir, '.git')) && !!this.kept.base }
  get tried() { return this.kept.tried ?? 0 }
  // Nobody may start work in the copy while a step moves things about in it.
  get closed() { return !!this.busy && !this.busy.error && this.busy.kind !== 'free' }
  // Why their build is not the one that opened, though they chose it.
  aside(): Env['aside'] {
    const kept = this.kept, { failed, use, live } = kept
    const why = failed ? 'failed' : use && live && !opens(kept, this.from) ? 'behind' : ''
    return this.host.mine || !why ? undefined : { why, id: `${why} ${live} ${this.from.ref}` }
  }

  async state(): Promise<WorkshopState> {
    const [git, npm] = await Promise.all([this.found(), which('npm')])
    const ready = this.isReady()
    // Git is left alone while a step runs in the copy.
    if (ready && git && (!this.busy || this.busy.error)) {
      if (this.kept.app !== NAME) this.adopting ??= this.adopt()
      await this.adopting
      if (this.kept.base !== this.from.ref) await this.arrived()
      const [seen, loose, at] = await Promise.all([this.changes(), this.git('status', '--porcelain'), this.git('rev-parse', BRANCH)])
      this.seen = seen
      this.fresh = seen.length > 0 && (!!loose.out.trim() || at.out.trim() !== this.kept.opened)
    }
    const s = this.kept
    return {
      ready, dir: this.dir, base: s.base, current: this.from.ref, version: this.host.version, lost: this.from.lost,
      mine: this.host.mine, use: !!s.use && !!s.live, changes: ready ? this.seen : [], fresh: ready && this.fresh, needs: { git: !!git, node: !!npm },
      busy: this.busy, failed: s.failed, waiting: this.waiting, launched: this.launched,
      away: s.away?.base === s.base ? s.away : undefined,
    }
  }

  // The Git that is known to start. Another one on the PATH is looked at first.
  private async found() {
    if (!this.works || this.works !== (await which('git'))) this.works = await findGit()
    return this.works
  }

  // A step can print hundreds of lines a second, and each window needs only the latest state.
  push() {
    this.soon ??= setTimeout(() => { this.soon = undefined; void this.state().then((s) => this.host.emit(s)) }, 80)
  }

  private async git(...args: string[]) {
    return probe(await this.found(), 60000, ['-C', this.dir, ...args])
  }

  // Everything that differs from the source it started from: committed on mine, edited, or new.
  async changes(): Promise<WorkshopChange[]> {
    const base = this.kept.base
    if (!base) return []
    const ask = async (...args: string[]) => { const r = await this.git(...args, '-z'); return r.ok ? r.out.split('\0').filter(Boolean) : [] }
    const [stat, made, fresh] = await Promise.all([
      ask('diff', '--numstat', '--no-renames', base),
      ask('diff', '--name-only', '--diff-filter=A', '--no-renames', base),
      ask('ls-files', '--others', '--exclude-standard'),
    ])
    const known = stat.flatMap((l): WorkshopChange[] => {
      const [added, removed, file] = l.split('\t')
      return file && file !== 'package-lock.json' ? [{ file, added: Number(added) || 0, removed: Number(removed) || 0, fresh: made.includes(file) || undefined }] : []
    })
    return [...known, ...fresh.map((file) => ({ file, added: linesIn(join(this.dir, file)), removed: 0, fresh: true }))]
  }

  // A copy made under the old name may start from a version both apps have, under the same tag. It
  // names the commit from now on, so what is in it can be brought along like from any version before,
  // and the tag is free for Wolfpack's own.
  private async adopt() {
    const { base = '' } = this.kept
    const at = (await this.git('rev-parse', '--verify', '-q', `${base}^{commit}`)).out.trim()
    if (!at) return
    this.save({ app: NAME, base: at, live: undefined })
    await this.git('tag', '-d', base)
  }

  // An agent that moved the changes over by hand leaves them on the new source already.
  private async arrived() {
    if ((await this.git('merge-base', '--is-ancestor', this.from.ref, BRANCH)).ok) this.settle()
  }

  // The copy is on this app's source now. What was built from the one before is not opened again.
  private settle() {
    this.save({ app: NAME, base: this.from.ref, live: undefined })
  }

  // ---- a job and its steps

  private begin(step: string, kind?: Busy['kind']) {
    const b = this.busy!
    if (b.step === step) { b.kind = kind ?? b.kind; return }
    this.log = []
    this.busy = { job: b.job, step, kind, past: [...b.past, { step: b.step, ms: Date.now() - b.at }], next: b.next.slice(b.next.indexOf(step) + 1), log: [], at: Date.now() }
    this.push()
  }

  private heard(text: string) {
    const lines = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n|\r/).map((l) => l.trimEnd()).filter(Boolean)
    if (!lines.length || !this.busy) return
    this.log = [...this.log, ...lines].slice(-300)
    this.busy.log = this.log.slice(-12)
    this.push()
  }

  private async run({ file, args }: Step) {
    const e = await env({ CI: '1', GIT_TERMINAL_PROMPT: '0', npm_config_fund: 'false', npm_config_audit: 'false', npm_config_update_notifier: 'false' })
    await new Promise<void>((done, fail) => {
      const p = launch(file, args, { cwd: existsSync(this.dir) ? this.dir : this.host.data, env: e, stdio: ['ignore', 'pipe', 'pipe'] })
      this.child = p
      p.stdout?.on('data', (b: Buffer) => this.heard(b.toString()))
      p.stderr?.on('data', (b: Buffer) => this.heard(b.toString()))
      p.on('error', fail)
      p.on('close', (code) => {
        this.child = undefined
        if (code === 0) done()
        else fail(new Error(`${this.busy?.step} did not work${code === null ? '' : ` (exit ${code})`}.`))
      })
    })
  }

  private async job(job: Busy['job'], [step, ...next]: string[], run: () => Promise<void>) {
    if (this.busy && !this.busy.error) throw new Error('The Workshop is already busy')
    this.log = []
    this.busy = { job, step, past: [], next, log: [], at: Date.now() }
    this.push()
    try {
      await run()
      this.busy = undefined
    } catch (e) {
      this.busy = { ...this.busy!, error: (e as Error).message }
    }
    this.push()
    return this.state()
  }

  private async needs() {
    const [git, npm] = await Promise.all([this.found(), which('npm')])
    if (!git) throw new Error('Git is needed. Install it from git-scm.com, then try again.')
    if (!npm) throw new Error('Node.js is needed. Install the LTS version from nodejs.org, then try again.')
    return { git: (...args: string[]) => this.run({ file: git, args: ['-C', this.dir, ...args] }), npm: (...args: string[]) => this.run({ file: npm, args }) }
  }

  // ---- the copy

  // One version is all it takes, so the years before it stay where they are.
  private async fetch(git: Awaited<ReturnType<Workshop['needs']>>['git']) {
    const { ref, from, tag, lost } = this.from
    if (lost) throw new Error(`This Wolfpack was built from the source in ${from}, which is not there any more. Put it back, or install a released version of Wolfpack.`)
    const all = existsSync(join(this.dir, '.git', 'index')) && !existsSync(join(this.dir, '.git', 'shallow'))
    await git('fetch', '--no-tags', ...(all ? [] : ['--depth', '1']), from, tag ? `refs/tags/${ref}:refs/tags/${ref}` : ref)
  }

  private async install(npm: Awaited<ReturnType<Workshop['needs']>>['npm'], how = existsSync(join(this.dir, 'package-lock.json')) ? 'ci' : 'install') {
    this.begin(INSTALL)
    await npm(how, '--no-audit', '--no-fund', '--prefer-offline')
  }

  // copied: once the source is there. An agent reads for a while before it runs anything, so an
  // idea can start then, while the packages arrive.
  setup(copied?: () => void) {
    const fresh = !this.isReady()
    return this.job('setup', [...(fresh ? [COPY] : []), INSTALL], async () => {
      const { git, npm } = await this.needs()
      if (fresh) {
        // A folder that has work in it but no longer says what it started from is put aside whole.
        if ((await this.git('rev-parse', '--verify', '-q', 'HEAD')).ok && existsSync(join(this.dir, '.git'))) renameSync(this.dir, `${this.dir}-${Date.now()}`)
        mkdirSync(this.dir, { recursive: true })
        await git('init', '-q')
        hide(this.dir)
        await this.fetch(git)
        await git('checkout', '-q', '-f', '-B', BRANCH, this.from.ref)
        this.save({ app: NAME, base: this.from.ref })
      }
      copied?.()
      this.begin(INSTALL, 'free')
      if (!packed(this.dir)) await this.install(npm)
    })
  }

  // Changes the agents left uncommitted become one commit, so moving and sending them is exact.
  private async commit(message: string) {
    await this.git('add', '-A')
    if ((await this.git('diff', '--cached', '--quiet')).ok) return
    const r = await this.git(...(await this.signed()), 'commit', '-q', '-m', message)
    if (!r.ok) throw new Error(`Git could not save your changes. ${r.out.trim().split('\n').at(-1)}`)
  }

  // Git wants a name for a commit, which not everyone has set, and may be set up to ask for a key.
  private async signed() {
    const named = (await this.git('config', 'user.email')).out.trim()
    return ['-c', 'commit.gpgsign=false', '-c', 'core.editor=true', ...(named ? [] : ['-c', 'user.name=Wolfpack Workshop', '-c', 'user.email=workshop@wolfpack.local'])]
  }

  // ---- opening it

  // Builds the person's version, sees whether it opens, and hands over to it. ideas: what it is
  // called in the copy's history. anyway: with types that do not add up.
  open(ideas: string[] = [], anyway = false) {
    const fresh = !packed(this.dir)
    return this.job('open', [...(fresh ? [INSTALL] : []), ...(anyway ? [] : [CHECK]), BUILD, TRY], async () => {
      const { npm } = await this.needs()
      if (!this.isReady()) throw new Error('Set up the Workshop first')
      if (this.kept.base !== this.from.ref) throw new Error('Bring your changes to this version of Wolfpack first')
      if (fresh) await this.install(npm)
      if (!anyway) { this.begin(CHECK, 'check'); await npm('run', 'typecheck', '--if-present', '--silent') }
      this.begin(BUILD, 'build')
      await npm('run', 'build', '--silent')
      await this.commit(ideas.length ? `${ideas[0]}${ideas.length > 1 ? `\n\n${ideas.map((i) => `- ${i}`).join('\n')}` : ''}` : 'Workshop changes')
      this.begin(TRY, 'open')
      const live = this.publish()
      try { await this.tryOut(liveDir(this.host.data, live)) } catch (e) { drop(liveDir(this.host.data, live)); throw e }
      const opened = (await this.git('rev-parse', BRANCH)).out.trim()
      this.save({ use: true, live, shown: false, starts: 0, failed: undefined, log: undefined, tried: Date.now(), opened })
      this.host.again()
    })
  }

  // What was built gets a folder of its own. Agents go on building in the copy, and the version in
  // use stays the one that was tried.
  private publish() {
    const live = Date.now().toString(36)
    const to = liveDir(this.host.data, live)
    hide(this.dir)
    cpSync(join(this.dir, 'out'), join(to, 'out'), { recursive: true })
    for (const icon of [join('build', 'icon-1024.png'), join('build', 'icon.ico')]) if (existsSync(join(this.dir, icon))) cpSync(join(this.dir, icon), join(to, icon))
    return live
  }

  private async tryOut(dir: string) {
    const temp = mkdtempSync(join(tmpdir(), 'wolfpack-trial-'))
    const said = join(temp, 'said.txt'), log = openSync(said, 'a')
    try {
      const child = this.child = this.host.trial(dir, join(temp, 'profile'), log)
      const code = await new Promise<number | null>((done) => {
        const late = setTimeout(() => stop(child), 60_000)
        child.once('error', () => { clearTimeout(late); done(-1) })
        child.once('exit', (c) => { clearTimeout(late); done(c) })
      })
      if (code !== 0) { this.heard(readFileSync(said, 'utf8')); throw new Error('Your version did not open when it was tried out.') }
    } finally {
      this.child = undefined
      closeSync(log)
      // Its last processes can hold the folder for a moment longer.
      drop(temp)
      if (existsSync(temp)) setTimeout(() => drop(temp), 3000).unref()
    }
  }

  // Their build reports that its page is on the screen. The ones before it are not needed any more.
  up() {
    if (!this.host.mine) return
    this.save({ starts: 0, shown: true })
    const live = this.kept.live
    try { for (const d of readdirSync(join(this.dir, LIVE))) if (d !== live) drop(join(this.dir, LIVE, d)) } catch {}
  }

  // Back to the Wolfpack that shipped, which is the one that opens from now on.
  back() {
    this.save({ use: false })
    this.host.again()
  }

  dismiss() {
    this.save({ failed: undefined, log: undefined })
    this.waiting = undefined
    if (this.busy?.error) this.busy = undefined
    return this.state()
  }

  // What went wrong last, for the agent that is asked to put it right.
  trouble() {
    const { failed, log, base } = this.kept
    const b = this.busy?.error ? this.busy : undefined
    if (b?.kind === 'conflict') return `Bring what I built onto the new version of Wolfpack. Git could not do it alone, because the same code is different there. Run \`git rebase --onto ${this.from.ref} ${base} ${BRANCH}\` in this folder and settle each conflict by hand: keep what my change was for, and what the new version does. Leave package-lock.json to npm install. Then make npm run typecheck, npm test and npm run build pass.`
    const what = b ? ({ check: 'the type check fails', build: 'it does not build', open: 'it builds, but nothing appears when it is started' } as Record<string, string>)[b.kind ?? ''] ?? `“${b.step}” did not work` : failed ? 'it was built, but it did not open' : ''
    if (!what) return ''
    const said = (b ? this.log.join('\n') : log ?? '').slice(-6000).trim()
    return `I pressed Try it, and ${what}.${said ? `\n\n\`\`\`text\n${said}\n\`\`\`` : ''}\n\nFind the reason and fix it without losing what was built. Run npm run typecheck, npm test and npm run build before you say it works.`
  }

  // ---- undo and new versions

  // Back to the source as it shipped. What was there stays on a branch, so it can come back.
  reset() {
    return this.job('reset', ['Taking your changes out'], async () => {
      const { git } = await this.needs()
      const { base } = this.kept
      if (!base) throw new Error('Set up the Workshop first')
      const files = (await this.changes()).length
      await this.commit('Workshop changes')
      await git('branch', '-f', AWAY, BRANCH)
      await git('reset', '-q', '--hard', base)
      this.save({ use: false, away: { at: Date.now(), files, base } })
    })
  }

  restore() {
    return this.job('restore', ['Bringing your changes back'], async () => {
      const { git } = await this.needs()
      if ((await this.changes()).length) throw new Error('There are newer changes in the copy. Undo those first.')
      await git('reset', '-q', '--hard', AWAY)
      this.save({ away: undefined })
    })
  }

  // Moves the person's commits onto the source of the version they now run. When the two disagree
  // the move is undone, and an agent is asked instead.
  update() {
    return this.job('update', [FETCH, MOVE, INSTALL], async () => {
      const { git, npm } = await this.needs()
      const from = this.kept.base, to = this.from.ref
      if (!from) throw new Error('Set up the Workshop first')
      await this.commit('Workshop changes')
      await this.fetch(git)
      await this.arrived()
      let locks = 0
      if (this.kept.base !== to) {
        this.begin(MOVE)
        locks = await this.move(from, to)
        this.settle()
      }
      if (locks || !packed(this.dir)) await this.install(npm, locks ? 'install' : undefined)
      if (locks) await this.commit('Packages')
    })
  }

  // How many times the lock file had to give way. npm writes it anew from package.json, so when it
  // is all that is torn nobody needs to look.
  private async move(from: string, to: string) {
    const own = await this.signed(), lock = 'package-lock.json'
    let r = await this.git(...own, 'rebase', '--onto', to, from, BRANCH)
    let locks = 0
    while (!r.ok) {
      const torn = (await this.git('diff', '--name-only', '--diff-filter=U')).out.trim()
      if (torn !== lock || ++locks > 99) {
        this.heard(torn || r.out)
        await this.git('rebase', '--abort')
        if (!torn) throw new Error('Git could not move your changes over.')
        this.busy!.kind = 'conflict'
        throw new Error('Some of your changes touch code that is different in the new version. An agent can bring them over by hand.')
      }
      await this.git('checkout', '--ours', '--', lock)
      await this.git('add', lock)
      const empty = (await this.git('diff', '--cached', '--quiet')).ok
      r = await this.git(...own, 'rebase', empty ? '--skip' : '--continue')
    }
    return locks
  }

  // What goes with a suggestion: a summary of the files and the change itself.
  async patch(): Promise<{ stat: string; diff: string }> {
    const git = await this.found(), base = this.kept.base
    if (!git || !base) throw new Error('Set up the Workshop first')
    await this.commit('Workshop changes')
    const e = await env()
    const ask = (...args: string[]) => capture(git, ['-C', this.dir, 'diff', ...args, base, BRANCH, '--', '.', ':(exclude)package-lock.json'], 15000, e)
    const [stat, diff] = await Promise.all([ask('--stat'), ask()])
    this.push()
    return { stat: stat.trim(), diff }
  }

  // The app is closing: nothing it started here goes on without it.
  stop() {
    if (this.child) stop(this.child)
  }
}

const drop = (dir: string) => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch {} }

function linesIn(path: string) {
  try {
    if (statSync(path).size > 2e6) return 0
    const text = readFileSync(path)
    if (text.includes(0) || !text.length) return 0
    let n = text.at(-1) === 10 ? 0 : 1
    for (const b of text) if (b === 10) n++
    return n
  } catch { return 0 }
}

// The builds in use lie in the copy, where their packages are found, and are nobody's change.
function hide(dir: string) {
  const file = join(dir, '.git', 'info', 'exclude')
  try {
    if (existsSync(file) && readFileSync(file, 'utf8').includes(`/${LIVE}/`)) return
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `\n/${LIVE}/\n`)
  } catch {}
}

// Whether the packages that are there are the ones the lock file names, so they need not be
// installed again. npm leaves out what is made for other systems.
export function packed(dir: string) {
  type Entry = { version?: string; integrity?: string; optional?: boolean }
  const read = (file: string): Record<string, Entry> => JSON.parse(readFileSync(join(dir, file), 'utf8')).packages
  try {
    const have = read(join('node_modules', '.package-lock.json'))
    return Object.entries(read('package-lock.json')).every(([path, want]) => {
      const it = have[path]
      return !path || (it ? it.version === want.version && it.integrity === want.integrity : !!want.optional)
    })
  } catch { return false }
}
