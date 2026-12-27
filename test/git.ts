import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { bringBack, checkCopy, makeCopy, removeCopy } from '../electron/copies'
import { gitBranch, gitCommit, gitDiff, gitDiscard, gitInit, gitPr, gitPull, gitPush, gitStatus, stopGit } from '../electron/git'
import { fallbackMessage, installFor, neatMessage, nextAction, prUrl, secretWhy, suggestedBranch, type GitFile, type GitStatus } from '../shared/git'

// Everything here runs against real git in folders this file makes. The direct calls below are the
// check: what git itself says afterwards has to agree with what the code reported.
const direct = (dir: string, ...args: string[]) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' } })
const ok = (dir: string, ...args: string[]) => {
  const r = direct(dir, ...args)
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
const write = (dir: string, rel: string, text: string | Buffer, mode?: number) => {
  const file = join(dir, ...rel.split('/'))
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text, { mode })
}
// A script git starts itself. Outside Windows it only does when the file says it may be run.
const script = (dir: string, rel: string, text: string) => write(dir, rel, text, 0o755)
const read = (dir: string, rel: string) => readFileSync(join(dir, ...rel.split('/')), 'utf8')

function base(dir: string, initRepo = true) {
  const root = join(dir, '..')
  const bare = join(root, 'remote.git')
  const r = spawnSync('git', ['init', '--bare', '-q', bare], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })
  assert.equal(r.status, 0, r.stderr)
  const head = spawnSync('git', [`--git-dir=${bare}`, 'symbolic-ref', 'HEAD', 'refs/heads/main'], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })
  assert.equal(head.status, 0, head.stderr)
  if (!initRepo) return { root, dir, bare }
  ok(dir, 'init', '-q', '-b', 'main')
  ok(dir, 'config', 'user.name', 'Git Test')
  ok(dir, 'config', 'user.email', 'git@test.local')
  ok(dir, 'config', 'commit.gpgsign', 'false')
  ok(dir, 'config', 'core.autocrlf', 'false')
  return { root, dir, bare }
}
const seedCommit = (dir: string, message = 'Seed') => { ok(dir, 'add', '-A'); ok(dir, 'commit', '-q', '-m', message) }

async function withRepo(fn: (r: ReturnType<typeof base>) => Promise<void>, seed = true) {
  const root = mkdtempSync(join(tmpdir(), 'lb-git-'))
  const dir = join(root, 'grüße repo')
  mkdirSync(dir, { recursive: true })
  const r = base(dir, seed)
  try {
    if (seed) { write(dir, 'a.txt', 'a1\na2\na3\n'); seedCommit(dir) }
    await fn(r)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  }
}

const status = (over: Partial<GitStatus> = {}): GitStatus => ({
  repo: true, git: true, branch: 'main', detached: false, hasCommits: true, defaultBranch: 'main', isDefaultBranch: true,
  upstream: 'origin/main', ahead: 0, behind: 0, aheadOfDefault: 0, remote: { name: 'origin', url: 'https://github.com/o/r.git' },
  dirty: false, conflicted: false, added: 0, removed: 0, files: [], ...over,
})
const file = (path: string, over: Partial<GitFile> = {}): GitFile => ({ path, status: 'modified', staged: false, unstaged: true, added: 1, removed: 1, binary: false, ...over })

test('git next step: the bar button follows what is useful next', () => {
  assert.deepEqual(nextAction(status({ repo: false })), { label: null, reason: '' })
  assert.equal(nextAction(status({ dirty: true })).label, 'Commit')
  assert.equal(nextAction(status()).label, null)
  assert.equal(nextAction(status({ ahead: 2 })).label, 'Push')
  assert.equal(nextAction(status({ behind: 1 })).label, 'Pull')
  assert.equal(nextAction(status({ ahead: 1, behind: 1 })).label, 'Pull')
  assert.equal(nextAction(status({ branch: 'feature/x', isDefaultBranch: false, aheadOfDefault: 3 })).label, 'Open pull request')
  assert.equal(nextAction(status({ branch: 'feature/x', isDefaultBranch: false, aheadOfDefault: 3, upstream: null })).label, 'Push')
  const noRemote = nextAction(status({ branch: 'feature/x', isDefaultBranch: false, aheadOfDefault: 3, upstream: null, remote: null }))
  assert.equal(noRemote.label, 'Push')
  assert.match(noRemote.reason, /remote/)
  const detached = nextAction(status({ branch: null, detached: true, dirty: true }))
  assert.equal(detached.label, null)
  assert.match(detached.reason, /branch/)
  const busy = nextAction(status({ dirty: true }), true)
  assert.equal(busy.label, 'Commit')
  assert.equal(busy.disabled, true)
  assert.match(busy.reason, /working/)
  assert.equal(nextAction(status({ hasCommits: false, upstream: null, dirty: true })).label, 'Commit')
})

test('git words: secrets, fallback message, branch name, neat message, install command', () => {
  assert.match(secretWhy('.env') ?? '', /secret/i)
  assert.match(secretWhy('config/.env.production') ?? '', /secret/i)
  assert.match(secretWhy('keys/id_rsa') ?? '', /key/i)
  assert.match(secretWhy('certs/server.pem') ?? '', /key|certificate/i)
  assert.match(secretWhy('credentials.json') ?? '', /secret/i)
  assert.equal(secretWhy('.env.example'), undefined)
  assert.equal(secretWhy('src/env.ts'), undefined)
  assert.equal(secretWhy('monkey.ts'), undefined)

  assert.equal(fallbackMessage([]), 'Save changes')
  assert.equal(fallbackMessage([file('a.ts')]), 'Update a.ts')
  assert.equal(fallbackMessage([file('a.ts'), file('b.ts', { status: 'added' })]), 'Update a.ts, b.ts')
  assert.equal(fallbackMessage([file('old.ts', { status: 'deleted' })]), 'Remove old.ts')
  assert.equal(fallbackMessage([file('new.ts', { status: 'added' })]), 'Add new.ts')
  assert.equal(fallbackMessage([file('a.ts'), file('b.ts'), file('c.ts'), file('d.ts'), file('e.ts')]), 'Update a.ts, b.ts and 3 more files')

  assert.equal(suggestedBranch([file('src/components/LoginForm.tsx')]), 'wolfpack/login-form')
  assert.equal(suggestedBranch([]), 'wolfpack/changes')
  assert.equal(suggestedBranch([file('fix-the_signup.form.ts')]), 'wolfpack/fix-the-signup-form')

  const neat = neatMessage('```\n**Fix** the  signup   form\n\nExplain the change\nin a second line\nand a third\nand a fourth that goes\n')
  assert.equal(neat.split('\n')[0], 'Fix the signup form')
  assert.ok(neat.split('\n').length <= 4)
  assert.ok(neatMessage(`Fix ${'word '.repeat(30)}`).split('\n')[0].length <= 72)

  assert.equal(installFor(['package-lock.json'])?.label, 'npm install')
  assert.equal(installFor(['pnpm-lock.yaml'])?.label, 'pnpm install')
  assert.equal(installFor(['yarn.lock', 'package-lock.json'])?.label, 'yarn install')
  assert.equal(installFor(['bun.lockb'])?.label, 'bun install')
  assert.match(installFor(['requirements.txt'])?.label ?? '', /requirements/)
  assert.equal(installFor(['src/index.ts']), null)
})

test('git pull request page: hosts and addresses are read, the text is capped', () => {
  const github = prUrl('git@github.com:octo/demo.git', 'main', 'feature/x', 'Fix it', 'Line one\nLine two')
  assert.equal(github, 'https://github.com/octo/demo/compare/main...feature/x?quick_pull=1&title=Fix%20it&body=Line%20one%0ALine%20two')
  assert.ok(prUrl('ssh://git@gitlab.com/group/sub/demo.git', 'main', 'feat', 'T', 'B')?.startsWith('https://gitlab.com/group/sub/demo/-/merge_requests/new?'))
  assert.match(prUrl('ssh://git@gitlab.com/group/sub/demo.git', 'main', 'feat', 'T', 'B') ?? '', /merge_request%5Bsource_branch%5D/)
  assert.equal(prUrl('https://bitbucket.org/team/demo.git', 'main', 'feat', 'T', 'B'), 'https://bitbucket.org/team/demo/pull-requests/new?source=feat&dest=main')
  assert.equal(prUrl('/tmp/remote.git', 'main', 'feat', 'T', 'B'), null)
  assert.equal(prUrl('https://example.com/o/r.git', 'main', 'feat', 'T', 'B'), null)
  const long = prUrl('https://github.com/o/r.git', 'main', 'feat', 'x'.repeat(500), 'y'.repeat(9000)) ?? ''
  assert.ok(long.length < 5000, `url of ${long.length} chars is too long to open`)
})

test('git init: a folder gets versions, a .gitignore and no first commit', async () => {
  await withRepo(async ({ dir }) => {
    write(dir, 'app.txt', 'one\ntwo\n')
    const s = await gitStatus(dir)
    assert.equal(s.repo, false)
    await gitInit(dir)
    assert.ok(existsSync(join(dir, '.git')))
    assert.match(read(dir, '.gitignore'), /node_modules/)
    assert.match(read(dir, '.gitignore'), /\.wolfpack\//)
    assert.notEqual(direct(dir, 'rev-parse', '--verify', '-q', 'HEAD').status, 0)
    const after = await gitStatus(dir)
    assert.equal(after.repo, true)
    assert.deepEqual(after.files.map((f) => f.path).sort(), ['.gitignore', 'app.txt'])
    assert.equal(after.files.find((f) => f.path === 'app.txt')?.added, 2)
    // A .gitignore the person already has is theirs: init leaves it alone.
    write(dir, '.gitignore', 'mine\n')
    await gitInit(dir)
    assert.equal(read(dir, '.gitignore'), 'mine\n')
  }, false)
})

test('git status: branch, upstream, counts and one row per file, as git itself sees them', async () => {
  await withRepo(async ({ dir, bare }) => {
    write(dir, 'b.txt', 'b1\nb2\nb3\n')
    write(dir, 'd.txt', 'dx\ndy\n')
    write(dir, 'e.txt', 'same\n')
    write(dir, 'bin.dat', Buffer.from([0, 1, 2, 3]))
    seedCommit(dir, 'More files')
    ok(dir, 'remote', 'add', 'origin', bare)
    ok(dir, 'push', '-q', '-u', 'origin', 'main')
    write(dir, 'ahead.txt', 'ahead\n')
    ok(dir, 'add', 'ahead.txt')
    ok(dir, 'commit', '-q', '-m', 'Ahead one')

    write(dir, 'a.txt', 'a1\nA2\na3\na4\n')
    write(dir, 'b.txt', 'b1\nb2\nb3\nb4\nb5\n')
    ok(dir, 'add', 'b.txt')
    write(dir, 'b.txt', 'b1\nb2\nb3\nb4\nb5\nb6\n')
    unlinkSync(join(dir, 'd.txt'))
    ok(dir, 'add', '-A', 'd.txt')
    renameSync(join(dir, 'e.txt'), join(dir, 'f.txt'))
    ok(dir, 'add', '-A', 'e.txt', 'f.txt')
    write(dir, 'c.txt', '1\n2\n3\n4\n')
    write(dir, '.env', 'KEY=x\n')
    write(dir, 'bin.dat', Buffer.from([9, 8, 7, 6, 5]))

    const s = await gitStatus(dir)
    assert.equal(s.repo, true)
    assert.equal(s.branch, 'main')
    assert.equal(s.upstream, 'origin/main')
    assert.equal(s.ahead, 1)
    assert.equal(s.behind, 0)
    assert.equal(s.defaultBranch, 'main')
    assert.equal(s.isDefaultBranch, true)
    assert.equal(s.remote?.name, 'origin')
    assert.equal(s.remote?.url, bare)
    assert.equal(s.dirty, true)
    const byPath = new Map(s.files.map((f) => [f.path, f]))
    assert.deepEqual([byPath.get('a.txt')?.staged, byPath.get('a.txt')?.unstaged, byPath.get('a.txt')?.added, byPath.get('a.txt')?.removed], [false, true, 2, 1])
    assert.deepEqual([byPath.get('b.txt')?.staged, byPath.get('b.txt')?.unstaged, byPath.get('b.txt')?.added], [true, true, 3])
    assert.equal(byPath.get('d.txt')?.status, 'deleted')
    assert.equal(byPath.get('f.txt')?.status, 'renamed')
    assert.equal(byPath.get('f.txt')?.from, 'e.txt')
    assert.equal(byPath.get('c.txt')?.untracked, true)
    assert.equal(byPath.get('c.txt')?.added, 4)
    assert.match(byPath.get('.env')?.secret ?? '', /secret/i)
    assert.equal(byPath.get('bin.dat')?.binary, true)
    // The totals are the diff against HEAD plus the new files, counted the way git counts below.
    const counted = [...s.files].reduce((t, f) => ({ add: t.add + f.added, del: t.del + f.removed }), { add: 0, del: 0 })
    assert.deepEqual({ add: s.added, del: s.removed }, { add: counted.add, del: counted.del })
    assert.ok(s.added >= 10 && s.removed >= 3, `counts ${s.added}/${s.removed}`)
    assert.equal(nextAction(s).label, 'Commit')
  })
})

test('git status: looking takes no lock, so it is never in the way of a commit', async () => withRepo(async ({ dir }) => {
  // git would write down the new time of the file, which it needs the lock for.
  utimesSync(join(dir, 'a.txt'), 1e9, 1e9)
  const index = readFileSync(join(dir, '.git/index'))
  assert.deepEqual((await gitStatus(dir)).files, [])
  assert.ok(readFileSync(join(dir, '.git/index')).equals(index))
  ok(dir, 'status', '--porcelain')
  assert.ok(!readFileSync(join(dir, '.git/index')).equals(index), 'which git does when it is not told otherwise')
}))

test('git commit: only the ticked files go in, the rest keeps the state it had', async () => {
  await withRepo(async ({ dir }) => {
    for (const n of ['a', 'b', 'c', 'd']) write(dir, `${n}.txt`, `${n}1\n${n}2\n`)
    seedCommit(dir, 'All')
    write(dir, 'a.txt', 'a1\nA2\n')
    write(dir, 'b.txt', 'b1\nB2\n')
    ok(dir, 'add', 'b.txt')
    write(dir, 'b.txt', 'b1\nB2\nB3\n')
    write(dir, 'c.txt', 'c1\nC2\n')
    unlinkSync(join(dir, 'd.txt'))
    write(dir, 'e.txt', 'e1\n')

    const r = await gitCommit(dir, { files: ['a.txt', 'e.txt'], message: 'Update a and add e' })
    assert.equal(r.ok, true, r.error)
    assert.match(r.hash ?? '', /^[0-9a-f]{40}$/)
    assert.equal(ok(dir, 'log', '-1', '--format=%s'), 'Update a and add e')
    assert.equal(ok(dir, 'show', 'HEAD:a.txt'), 'a1\nA2')
    assert.equal(ok(dir, 'show', 'HEAD:e.txt'), 'e1')
    assert.equal(ok(dir, 'show', 'HEAD:b.txt'), 'b1\nb2')
    const porcelain = ok(dir, 'status', '--porcelain=v1')
    assert.match(porcelain, /^MM b\.txt$/m)
    assert.match(porcelain, /^ M c\.txt$/m)
    assert.match(porcelain, /^ D d\.txt$/m)
    const s = await gitStatus(dir)
    assert.equal(s.files.find((f) => f.path === 'b.txt')?.staged, true)
    assert.equal(s.files.find((f) => f.path === 'b.txt')?.unstaged, true)
    assert.equal(s.files.find((f) => f.path === 'c.txt')?.staged, false)
  })
})

test('git commit: a new branch is made in the same step, an existing one is refused', async () => {
  await withRepo(async ({ dir }) => {
    write(dir, 'a.txt', 'a1\nA2\n')
    const r = await gitCommit(dir, { files: ['a.txt'], message: 'Branch work', branch: 'feature/from-sheet' })
    assert.equal(r.ok, true, r.error)
    assert.equal(ok(dir, 'branch', '--show-current'), 'feature/from-sheet')
    assert.equal(ok(dir, 'log', '-1', '--format=%s', 'main'), 'Seed')
    write(dir, 'a.txt', 'a1\nA3\n')
    const again = await gitCommit(dir, { files: ['a.txt'], message: 'Again', branch: 'feature/from-sheet' })
    assert.equal(again.ok, false)
    assert.match(again.error ?? '', /already exists|invalid/i)
    assert.equal(ok(dir, 'log', '-1', '--format=%s'), 'Branch work')
    // A plain branch change on its own works too, and a bad name is refused before git sees it.
    const made = await gitBranch(dir, 'plain/one')
    assert.equal(made, 'plain/one')
    await assert.rejects(gitBranch(dir, 'bad name'))
  })
})

test('git commit: a failing hook stops it, and signing is never skipped', async () => {
  await withRepo(async ({ dir }) => {
    script(dir, '.git/hooks/pre-commit', '#!/bin/sh\necho hook says no\nexit 1\n')
    write(dir, 'a.txt', 'a1\nA2\n')
    const blocked = await gitCommit(dir, { files: ['a.txt'], message: 'Blocked' })
    assert.equal(blocked.ok, false)
    assert.match(`${blocked.error ?? ''}\n${blocked.out ?? ''}`, /hook says no/)
    assert.equal(ok(dir, 'log', '-1', '--format=%s'), 'Seed')

    unlinkSync(join(dir, '.git/hooks/pre-commit'))
    script(dir, 'fake-gpg.sh', '#!/bin/sh\necho no signing key >&2\nexit 1\n')
    ok(dir, 'config', 'commit.gpgsign', 'true')
    ok(dir, 'config', 'gpg.program', join(dir, 'fake-gpg.sh'))
    const unsigned = await gitCommit(dir, { files: ['a.txt'], message: 'Unsigned' })
    assert.equal(unsigned.ok, false)
    assert.match(`${unsigned.error ?? ''}\n${unsigned.out ?? ''}`, /no signing key|signing failed|failed to sign/i)
    assert.equal(ok(dir, 'log', '-1', '--format=%s'), 'Seed')
  })
})

for (const [where, at] of [['', ''], [', also from a room deeper in the repository', 'deep/er']]) test(`git commit: a slow hook shows its output and can be stopped${where}`, async () => {
  await withRepo(async ({ dir }) => {
    mkdirSync(join(dir, at), { recursive: true })
    script(dir, '.git/hooks/pre-commit', '#!/bin/sh\necho slow-started\nsleep 30\necho slow-finished\n')
    write(dir, 'a.txt', 'a1\nA2\n')
    const seen: string[] = []
    const pending = gitCommit(join(dir, at), { files: ['a.txt'], message: 'Slow' }, (line) => seen.push(line))
    const deadline = Date.now() + 8000
    while (!seen.join('\n').includes('slow-started') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50))
    assert.match(seen.join('\n'), /slow-started/)
    const started = Date.now()
    await stopGit(join(dir, at))
    const r = await pending
    assert.ok(Date.now() - started < 15000, `stopping took ${Date.now() - started}ms`)
    assert.equal(r.ok, false)
    assert.equal(r.stopped, true)
    assert.equal(ok(dir, 'log', '-1', '--format=%s'), 'Seed')
  })
})

test('git push and pull: upstream is set, fast-only pull works, a divergent pull refuses', async () => {
  await withRepo(async ({ dir, bare, root }) => {
    ok(dir, 'remote', 'add', 'origin', bare)
    write(dir, 'one.txt', 'one\n')
    ok(dir, 'add', 'one.txt')
    ok(dir, 'commit', '-q', '-m', 'One')
    // With no upstream at all, push refused is a plain sentence, never a network attempt.
    assert.equal((await gitStatus(dir)).upstream, null)
    const pushed = await gitPush(dir)
    assert.equal(pushed.ok, true, pushed.error)
    assert.equal(spawnSync('git', [`--git-dir=${bare}`, 'rev-parse', 'refs/heads/main'], { encoding: 'utf8' }).stdout.trim(), ok(dir, 'rev-parse', 'HEAD'))
    assert.equal(ok(dir, 'config', 'branch.main.remote'), 'origin')

    const other = join(root, 'other clone')
    const clone = spawnSync('git', ['clone', '-q', bare, other], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })
    assert.equal(clone.status, 0, clone.stderr)
    ok(other, 'config', 'user.name', 'Other')
    ok(other, 'config', 'user.email', 'other@test.local')
    ok(other, 'config', 'commit.gpgsign', 'false')
    ok(other, 'config', 'core.autocrlf', 'false')
    write(other, 'two.txt', 'two from other\n')
    ok(other, 'add', 'two.txt')
    ok(other, 'commit', '-q', '-m', 'Two')
    ok(other, 'push', '-q', 'origin', 'main')

    const pulled = await gitPull(dir)
    assert.equal(pulled.ok, true, pulled.error)
    assert.equal(read(dir, 'two.txt'), 'two from other\n')

    write(dir, 'clash.txt', 'mine\n')
    ok(dir, 'add', 'clash.txt')
    ok(dir, 'commit', '-q', '-m', 'Mine')
    write(other, 'clash.txt', 'theirs\n')
    ok(other, 'add', 'clash.txt')
    ok(other, 'commit', '-q', '-m', 'Theirs')
    ok(other, 'push', '-q', 'origin', 'main')
    const head = ok(dir, 'rev-parse', 'HEAD')
    const refused = await gitPull(dir)
    assert.equal(refused.ok, false)
    assert.equal(refused.refused, true)
    assert.equal(ok(dir, 'rev-parse', 'HEAD'), head)
    assert.equal(existsSync(join(dir, '.git', 'MERGE_HEAD')), false)
    assert.deepEqual((await gitStatus(dir)).files, [])
  })
})

test('git pull request: commits become a title and text, a local remote has no page', async () => {
  await withRepo(async ({ dir, bare }) => {
    ok(dir, 'checkout', '-q', '-b', 'feature/demo')
    write(dir, 'a.txt', 'a1\na2\n')
    ok(dir, 'add', 'a.txt')
    ok(dir, 'commit', '-q', '-m', 'First change')
    write(dir, 'b.txt', 'b\n')
    ok(dir, 'add', 'b.txt')
    ok(dir, 'commit', '-q', '-m', 'Second change')
    ok(dir, 'remote', 'add', 'origin', bare)
    const local = await gitPr(dir)
    assert.equal(local.ok, false)
    assert.match(local.error ?? '', /web page|remote/i)

    ok(dir, 'remote', 'set-url', 'origin', 'https://github.com/octo/demo.git')
    const pr = await gitPr(dir)
    assert.equal(pr.ok, true, pr.error)
    assert.match(pr.url ?? '', /^https:\/\/github\.com\/octo\/demo\/compare\/main\.\.\.feature\/demo\?quick_pull=1&title=/)
    assert.equal(pr.title, 'Second change')
    assert.match(pr.body ?? '', /First change/)
    assert.match(pr.body ?? '', /Second change/)
  })
})

test('git diff: tracked, new, deleted and binary files, each capped', async () => {
  await withRepo(async ({ dir }) => {
    write(dir, 'a.txt', 'a1\nCHANGED\na3\n')
    const changed = await gitDiff(dir, 'a.txt')
    assert.match(changed.patch, /@@/)
    assert.match(changed.patch, /^\+CHANGED$/m)
    write(dir, 'fresh.txt', 'one\ntwo\n')
    const fresh = await gitDiff(dir, 'fresh.txt')
    assert.match(fresh.patch, /^\+one$/m)
    assert.match(fresh.patch, /^\+two$/m)
    unlinkSync(join(dir, 'a.txt'))
    const gone = await gitDiff(dir, 'a.txt')
    assert.match(gone.patch, /^-a1$/m)
    write(dir, 'bin.dat', Buffer.from([0, 1, 2]))
    ok(dir, 'add', 'bin.dat')
    ok(dir, 'commit', '-q', '-m', 'Binary')
    write(dir, 'bin.dat', Buffer.from([5, 4, 3, 2, 1]))
    const binary = await gitDiff(dir, 'bin.dat')
    assert.equal(binary.binary, true)
    assert.equal(binary.patch, '')
    await assert.rejects(gitDiff(dir, '../outside.txt'))
  })
})

// A folder can come with its .git from anywhere, an archive or a shared folder, and Wolfpack reads
// it the moment it is picked. Each program is first seen to start under git itself, so a quiet
// result below means Wolfpack kept it from starting, not that it could never have run.
test('git reads start no program that the folder\'s own config names', async () => {
  await withRepo(async ({ dir, root }) => {
    const ran = join(root, 'ran.log')
    const seen = () => (existsSync(ran) ? [...new Set(readFileSync(ran, 'utf8').split(/\s+/).filter(Boolean))].sort() : [])
    const program = (name: string, rest = '') => {
      const file = join(root, `${name}.sh`)
      writeFileSync(file, `#!/bin/sh\necho ${name} >> '${ran.replace(/\\/g, '/')}'\n${rest}`, { mode: 0o755 })
      return file.replace(/\\/g, '/')
    }
    // A signed commit on a branch of its own, as the pull request page reads it.
    ok(dir, 'checkout', '-q', '-b', 'feature/signed')
    const tree = ok(dir, 'rev-parse', 'HEAD^{tree}'), parent = ok(dir, 'rev-parse', 'HEAD')
    const raw = `tree ${tree}\nparent ${parent}\nauthor A <a@b> 1700000000 +0000\ncommitter A <a@b> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n iQEzBAABCAAdFiEE\n -----END PGP SIGNATURE-----\n\nSigned change\n`
    const signed = spawnSync('git', ['-C', dir, 'hash-object', '-t', 'commit', '-w', '--stdin'], { encoding: 'utf8', input: raw }).stdout.trim()
    ok(dir, 'update-ref', 'refs/heads/feature/signed', signed)
    ok(dir, 'remote', 'add', 'origin', 'https://github.com/octo/demo.git')
    write(dir, '.gitattributes', 'a.txt diff=shown\n')
    ok(dir, 'config', 'core.fsmonitor', `'${program('fsmonitor', 'exit 1\n')}'`)
    ok(dir, 'config', 'diff.shown.textconv', `'${program('textconv', 'cat "$1"\n')}'`)
    ok(dir, 'config', 'diff.external', `'${program('external')}'`)
    ok(dir, 'config', 'log.showSignature', 'true')
    ok(dir, 'config', 'gpg.program', program('gpg', 'exit 1\n'))
    write(dir, 'a.txt', 'a1\nCHANGED\na3\n')
    direct(dir, 'status')
    direct(dir, 'diff', '--no-ext-diff', 'HEAD', '--', 'a.txt')
    direct(dir, 'diff', 'HEAD', '--', 'a.txt')
    direct(dir, 'log', '-1', '--format=%s')
    assert.deepEqual(seen(), ['external', 'fsmonitor', 'gpg', 'textconv'], 'git itself starts every one of them')
    rmSync(ran)

    const s = await gitStatus(dir)
    assert.equal(s.files.find((f) => f.path === 'a.txt')?.status, 'modified')
    const d = await gitDiff(dir, 'a.txt')
    assert.match(d.patch, /^\+CHANGED$/m)
    const pr = await gitPr(dir)
    assert.equal(pr.title, 'Signed change')
    const made = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Carried', carry: true })
    assert.deepEqual(seen(), [], 'Wolfpack started what the folder named')
    assert.equal(read(made.path, 'a.txt'), 'a1\nCHANGED\na3\n')
  })
})

test('git discard one file: the folder returns, the old content is kept where it can be brought back', async () => {
  await withRepo(async ({ dir }) => {
    write(dir, 'a.txt', 'a1\nbroken\n')
    const tracked = await gitDiscard(dir, 'a.txt')
    assert.equal(tracked.ok, true, tracked.error)
    assert.equal(read(dir, 'a.txt'), 'a1\na2\na3\n')
    assert.equal(read(dir, `${tracked.undo}/a.txt`), 'a1\nbroken\n')

    write(dir, 'new.txt', 'brand new\n')
    const fresh = await gitDiscard(dir, 'new.txt')
    assert.equal(fresh.ok, true, fresh.error)
    assert.equal(existsSync(join(dir, 'new.txt')), false)
    assert.equal(read(dir, `${fresh.undo}/new.txt`), 'brand new\n')

    write(dir, 'staged.txt', 'staged new\n')
    ok(dir, 'add', 'staged.txt')
    const staged = await gitDiscard(dir, 'staged.txt')
    assert.equal(staged.ok, true, staged.error)
    assert.equal(existsSync(join(dir, 'staged.txt')), false)
    assert.equal(read(dir, `${staged.undo}/staged.txt`), 'staged new\n')
    assert.deepEqual((await gitStatus(dir)).files, [])
    await assert.rejects(gitDiscard(dir, '../outside.txt'))
    await assert.rejects(gitDiscard(dir, '.git/config'))
  })
})

test('own copy: made beside the room folders on a new branch, outside the repository', async () => {
  await withRepo(async ({ dir, root }) => {
    const copies = join(root, 'room folders')
    const made = await makeCopy({ source: dir, root: copies, name: 'Signup form fix' })
    assert.equal(made.branch, 'wolfpack/signup-form-fix')
    assert.equal(made.base, 'main')
    assert.equal(made.source, resolve(dir))
    assert.ok(!made.path.startsWith(resolve(dir) + sep), `${made.path} is inside the repository`)
    assert.ok(made.path.startsWith(resolve(copies) + sep), `${made.path} is not beside the room folders`)
    assert.equal(ok(made.path, 'branch', '--show-current'), made.branch)
    assert.equal(ok(made.path, 'rev-parse', 'HEAD'), ok(dir, 'rev-parse', 'HEAD'))
    assert.match(ok(dir, 'worktree', 'list', '--porcelain'), /worktree .*grüße repo/)
    assert.equal(made.install, undefined)
    assert.equal((await gitStatus(made.path)).branch, made.branch)
  })
})

test('own copy: uncommitted work comes along only when asked, staged state included', async () => {
  await withRepo(async ({ dir, root }) => {
    write(dir, '.gitignore', 'node_modules/\n')
    write(dir, 'b.txt', 'b1\nb2\n')
    write(dir, 'c.txt', 'c1\n')
    seedCommit(dir, 'More')
    write(dir, 'a.txt', 'a1\nA2\n')
    write(dir, 'b.txt', 'b1\nB2\n')
    ok(dir, 'add', 'b.txt')
    write(dir, 'b.txt', 'b1\nB2\nB3\n')
    unlinkSync(join(dir, 'c.txt'))
    ok(dir, 'add', '-A', 'c.txt')
    write(dir, 'new.txt', 'new\n')
    write(dir, 'node_modules/pkg/index.js', 'ignored\n')

    const copies = join(root, 'room folders')
    const left = await makeCopy({ source: dir, root: copies, name: 'Clean copy' })
    assert.equal(read(left.path, 'a.txt'), 'a1\na2\na3\n')
    assert.equal(existsSync(join(left.path, 'new.txt')), false)
    await removeCopy(left)

    const made = await makeCopy({ source: dir, root: copies, name: 'Carried copy', carry: true })
    assert.equal(made.carried, true)
    assert.equal(read(made.path, 'a.txt'), 'a1\nA2\n')
    assert.equal(read(made.path, 'b.txt'), 'b1\nB2\nB3\n')
    assert.equal(existsSync(join(made.path, 'c.txt')), false)
    assert.equal(read(made.path, 'new.txt'), 'new\n')
    assert.equal(existsSync(join(made.path, 'node_modules')), false)
    const porcelain = ok(made.path, 'status', '--porcelain=v1')
    assert.match(porcelain, /^MM b\.txt$/m)
    assert.match(porcelain, /^D  c\.txt$/m)
    const carriedStatus = await gitStatus(made.path)
    assert.deepEqual([carriedStatus.files.find((f) => f.path === 'a.txt')?.staged, carriedStatus.files.find((f) => f.path === 'a.txt')?.unstaged], [false, true])
    assert.deepEqual([carriedStatus.files.find((f) => f.path === 'c.txt')?.staged, carriedStatus.files.find((f) => f.path === 'c.txt')?.status], [true, 'deleted'])
    // The original folder is untouched by all of it.
    assert.equal(read(dir, 'a.txt'), 'a1\nA2\n')
    assert.match(ok(dir, 'status', '--porcelain=v1'), /^MM b\.txt$/m)
  })
})

test('own copy: a lock file names the one install command, and unborn or detached sources refuse', async () => {
  await withRepo(async ({ dir, root }) => {
    write(dir, 'package.json', '{}\n')
    write(dir, 'package-lock.json', '{}\n')
    seedCommit(dir, 'Lock')
    const made = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Needs packages' })
    assert.equal(made.install, 'npm install')
    await removeCopy(made)
    ok(dir, 'checkout', '-q', '--detach', 'HEAD')
    await assert.rejects(makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Detached' }), /branch/)
  })
  await withRepo(async ({ dir, root }) => {
    await gitInit(dir)
    write(dir, 'a.txt', 'a\n')
    await assert.rejects(makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Unborn' }), /first commit/)
  }, false)
})

test('own copy: deleting it keeps committed work on its branch and never follows links', async () => {
  await withRepo(async ({ dir, root }) => {
    const made = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Disposable' })
    write(made.path, 'work.txt', 'saved work\n')
    ok(made.path, 'add', 'work.txt')
    ok(made.path, 'commit', '-q', '-m', 'Work in the copy')
    const target = join(root, 'outside target')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'keep.txt'), 'keep me\n')
    symlinkSync(target, join(made.path, 'linked'), 'junction')
    // Git takes no notice of a folder link on Windows. Elsewhere a link is a file of the project.
    if (process.platform !== 'win32') { ok(made.path, 'add', 'linked'); ok(made.path, 'commit', '-q', '-m', 'Work in the copy') }
    assert.deepEqual(await checkCopy(made), { copy: true, clean: true, files: [], branch: made.branch })

    await removeCopy(made)
    assert.equal(existsSync(made.path), false)
    assert.equal(readFileSync(join(target, 'keep.txt'), 'utf8'), 'keep me\n')
    assert.equal(ok(dir, 'rev-parse', made.branch), ok(dir, 'rev-parse', made.branch))
    assert.equal(ok(dir, 'log', '-1', '--format=%s', made.branch), 'Work in the copy')
    assert.doesNotMatch(ok(dir, 'worktree', 'list', '--porcelain'), /Disposable|Disposable-2/)
  })
})

test('own copy: room folders reached through a link hold copies like any other', async () => {
  await withRepo(async ({ dir, root }) => {
    mkdirSync(join(root, 'real folders'))
    symlinkSync(join(root, 'real folders'), join(root, 'room folders'), 'junction')
    const made = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Linked' })
    write(made.path, 'work.txt', 'saved work\n')
    ok(made.path, 'add', 'work.txt')
    ok(made.path, 'commit', '-q', '-m', 'Work in the copy')
    const back = await bringBack(made)
    assert.ok(back.ok, back.ok ? '' : back.error)
    assert.equal(read(dir, 'work.txt'), 'saved work\n')
    const other = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Not needed' })
    await removeCopy(other)
    assert.deepEqual([made.path, other.path].filter((p) => existsSync(p)), [])
  })
})

test('own copy: a copy with uncommitted work is not deleted', async () => {
  await withRepo(async ({ dir, root }) => {
    const made = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Busy copy' })
    write(made.path, 'a.txt', 'changed in the copy\n')
    const check = await checkCopy(made)
    assert.equal(check.clean, false)
    assert.deepEqual(check.files, ['a.txt'])
    await assert.rejects(removeCopy(made), /uncommitted/i)
    assert.ok(existsSync(made.path))
  })
})

test('bring it back: the copy merges into its branch and the copy goes away', async () => {
  await withRepo(async ({ dir, root }) => {
    write(dir, 'shared.txt', 'one\ntwo\n')
    seedCommit(dir, 'Shared')
    const made = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Bring me back' })
    write(made.path, 'shared.txt', 'one\nTWO FROM COPY\n')
    write(made.path, 'added.txt', 'added\n')
    ok(made.path, 'add', '-A')
    ok(made.path, 'commit', '-q', '-m', 'Copy work')
    const r = await bringBack(made)
    assert.equal(r.ok, true, !r.ok ? r.error : '')
    assert.equal(read(dir, 'shared.txt'), 'one\nTWO FROM COPY\n')
    assert.equal(read(dir, 'added.txt'), 'added\n')
    assert.equal(existsSync(made.path), false)
    assert.equal(ok(dir, 'log', '-1', '--format=%s', made.base), 'Copy work')
    assert.equal(ok(dir, 'rev-parse', made.branch), ok(dir, 'rev-parse', 'HEAD'))
  })
})

test('bring it back: conflicts leave both sides as they were, reported by file', async () => {
  await withRepo(async ({ dir, root }) => {
    write(dir, 'shared.txt', 'one\ntwo\n')
    seedCommit(dir, 'Shared')
    const made = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Clashing copy' })
    write(made.path, 'shared.txt', 'one\ncopy line\n')
    ok(made.path, 'add', '-A')
    ok(made.path, 'commit', '-q', '-m', 'Copy line')
    write(dir, 'shared.txt', 'one\nmain line\n')
    ok(dir, 'add', '-A')
    ok(dir, 'commit', '-q', '-m', 'Main line')
    const head = ok(dir, 'rev-parse', 'HEAD')
    const r = await bringBack(made)
    assert.equal(r.ok, false)
    assert.deepEqual(r.ok === false ? r.conflicts : [], ['shared.txt'])
    assert.equal(ok(dir, 'rev-parse', 'HEAD'), head)
    assert.equal(read(dir, 'shared.txt'), 'one\nmain line\n')
    assert.equal(existsSync(join(dir, '.git', 'MERGE_HEAD')), false)
    assert.ok(existsSync(made.path))
    assert.deepEqual((await gitStatus(dir)).files, [])
  })
})

test('bring it back: uncommitted work in the copy, or nothing new, stops it plainly', async () => {
  await withRepo(async ({ dir, root }) => {
    const made = await makeCopy({ source: dir, root: join(root, 'room folders'), name: 'Unfinished' })
    write(made.path, 'a.txt', 'not committed\n')
    const dirty = await bringBack(made)
    assert.equal(dirty.ok, false)
    assert.match(dirty.ok === false ? dirty.error : '', /uncommitted/i)
    assert.equal(read(dir, 'a.txt'), 'a1\na2\na3\n')
    unlinkSync(join(made.path, 'a.txt'))
    ok(made.path, 'checkout', '--', 'a.txt')
    const empty = await bringBack(made)
    assert.equal(empty.ok, false)
    assert.match(empty.ok === false ? empty.error : '', /nothing new/i)
  })
})
