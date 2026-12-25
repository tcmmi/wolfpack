// Git in the room in the real window: the bar's next step, the commit sheet (ticked files, a
// secret left out, a typed message the draft must not overwrite, one file undone), push to a
// bare remote, a pushed feature branch, a new room in its own copy brought back, and the sheet
// in a small window. Repositories are made here with the real git, in the lab's own folders.
// node test/lab/probe.mjs test/lab/probes/git.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const COMMITTED = '<h1>April at North Pier</h1>\nStep-free entrance\n'
const CHANGED = '<h1>April at North Pier</h1>\nStep-free entrance, lift by the door\n'

function git(dir, ...args) {
  // The bar polls git status in the background, which can hold the index lock for a moment:
  // a direct git call here waits it out instead of failing the probe on a race.
  for (let i = 0; ; i++) {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' } })
    if (r.status === 0) return r.stdout.trim()
    if (i >= 20 || !/index\.lock/.test(r.stderr)) assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
  }
}
function setupRepo(dir) {
  rmSync(dir, { recursive: true, force: true })
  rmSync(dir + '-bare.git', { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'Git Probe')
  git(dir, 'config', 'user.email', 'probe@test.local')
  git(dir, 'config', 'commit.gpgsign', 'false')
  git(dir, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(dir, 'invite.html'), COMMITTED)
  writeFileSync(join(dir, 'notes.md'), '# Notes\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Seed')
  const bare = dir + '-bare.git'
  const made = spawnSync('git', ['init', '--bare', '-q', bare], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })
  assert.equal(made.status, 0, made.stderr)
  git(dir, 'remote', 'add', 'origin', bare)
  git(dir, 'push', '-q', '-u', 'origin', 'main')
  return bare
}
const dirtyUp = (dir) => {
  writeFileSync(join(dir, 'invite.html'), CHANGED)
  writeFileSync(join(dir, 'extra.md'), 'Extra notes\n')
  writeFileSync(join(dir, '.env'), 'API_KEY=probe-secret\n')
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(10000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const until = async (what, ok, ms = 20000) => {
    const start = Date.now()
    for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < ms, what); await new Promise((r) => setTimeout(r, 60)) }
  }
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  const primary = () => p.locator('.gitbar .gitprimary').innerText().catch(() => '')
  const refreshBar = () => p.evaluate(() => dispatchEvent(new Event('lb:git')))
  const shots = { dark: records(lab, 'peek/git', 'dark'), light: records(lab, 'peek/git', 'light') }
  const rooms = {}

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = shots[mode]
    const repo = join(lab.work, 'gitprobe-' + mode)
    const bare = setupRepo(repo)
    dirtyUp(repo)
    const meta = await call('room:create', { name: 'Git probe ' + mode, crew: ['claude'], workspace: repo })
    rooms[mode] = meta.id
    await go(lab, 'room:' + meta.id)
    await until('the git bar never showed the branch', async () => (await p.locator('.gitbar .gitbranchname').innerText().catch(() => '')) === 'main')
    assert.equal(await primary(), 'Commit')
    assert.match(await p.locator('.gitbar .gitcounts').innerText(), /^\+/)
    await clean('.gitbar', 'the git bar has accessibility problems')
    await shot('1-room')

    await p.locator('.gitbar .gitprimary').click()
    await p.locator('.commitsheet').waitFor()
    await settle(p, 300)
    assert.equal(await p.locator('.commitfile', { hasText: '.env' }).locator('input').isChecked(), false, 'a secret starts unticked')
    assert.equal(await p.locator('.commitfile', { hasText: 'invite.html' }).locator('input').isChecked(), true)
    // The secret is a tag on the status line and one note under the list, so its row is as tall as the others.
    const rows = await p.locator('.commitfile').evaluateAll((l) => l.map((e) => [e.innerText.includes('may hold secrets'), Math.round(e.getBoundingClientRect().height)]))
    assert.equal(rows.filter(([s]) => s).length, 1, 'one row says it may hold secrets')
    assert.equal(new Set(rows.map(([, h]) => h)).size, 1, `every file row is as tall as the next: ${JSON.stringify(rows)}`)
    assert.equal(await p.locator('.commitfiles', { hasText: 'Files that may hold secrets start unticked.' }).count(), 1)
    await clean('.commitsheet', 'the commit sheet has accessibility problems')
    await shot('2-sheet')

    await p.locator('.commitsheet textarea').fill('Update the invitation page')
    await settle(p, 1600)
    assert.equal(await p.locator('.commitsheet textarea').inputValue(), 'Update the invitation page', 'the drafted message overwrote what was typed')
    await p.locator('.commitsheet').getByRole('button', { name: 'Commit', exact: true }).click()
    await until('the commit never landed', () => git(repo, 'log', '-1', '--format=%s') === 'Update the invitation page')
    assert.doesNotMatch(git(repo, 'log', '-1', '--name-only', '--format='), /\.env/, 'the secret was committed')
    assert.match(git(repo, 'show', 'HEAD:invite.html'), /lift by the door/)
    unlinkSync(join(repo, '.env'))
    await refreshBar()
    await until('push was never offered next', async () => (await primary()) === 'Push')
    await shot('3-committed')

    await p.locator('.gitbar .gitprimary').click()
    await until('the bare remote never got the commit', () => execFileSync('git', [`--git-dir=${bare}`, 'rev-parse', 'refs/heads/main'], { encoding: 'utf8' }).trim() === git(repo, 'rev-parse', 'HEAD'))
    await shot('4-pushed')

    // One file undone from the sheet, asked twice, old content kept.
    writeFileSync(join(repo, 'invite.html'), CHANGED.replace('lift by the door', 'a bad edit'))
    await refreshBar()
    await until('commit was never offered again', async () => (await primary()) === 'Commit')
    await p.keyboard.press('Control+Shift+G')
    await p.locator('.commitsheet').waitFor()
    await settle(p, 300)
    await p.locator('.commitsheet').getByRole('button', { name: /Undo invite\.html/ }).click()
    await p.locator('.commitsheet').getByRole('button', { name: 'Click again to undo this file', exact: true }).click()
    await until('undo never restored the file', () => readFileSync(join(repo, 'invite.html'), 'utf8').includes('lift by the door') && !readFileSync(join(repo, 'invite.html'), 'utf8').includes('bad edit'))
    assert.ok(existsSync(join(repo, '.wolfpack', 'git-undo')), 'the undone content was not kept')
    await shot('5-undone')
    await p.keyboard.press('Escape')
    await p.locator('.commitsheet').waitFor({ state: 'detached' }).catch(() => {})

    // A pushed feature branch offers the pull request page (not clicked: it would open a browser).
    git(repo, 'checkout', '-q', '-b', 'feature/probe')
    writeFileSync(join(repo, 'feature.md'), 'feature\n')
    git(repo, 'add', 'feature.md')
    git(repo, 'commit', '-q', '-m', 'Add the feature note')
    git(repo, 'push', '-q', '-u', 'origin', 'feature/probe')
    await refreshBar()
    await until('open pull request was never offered', async () => (await primary()) === 'Open pull request')
  }

  // A new room in its own copy, then brought back.
  await size(1440, 900, 1)
  await display(lab, 'dark')
  const { shot } = shots.dark
  const source = join(lab.work, 'gitprobe-copy-src')
  setupRepo(source)
  writeFileSync(join(source, 'package.json'), '{}\n')
  writeFileSync(join(source, 'package-lock.json'), '{}\n')
  git(source, 'add', 'package.json', 'package-lock.json')
  git(source, 'commit', '-q', '-m', 'Add lock files')
  git(source, 'push', '-q', 'origin', 'main')
  writeFileSync(join(source, 'invite.html'), CHANGED)
  await p.evaluate((dir) => localStorage.setItem('lb.workspace', JSON.stringify(dir)), source)
  await p.reload()
  await p.waitForSelector('.composer textarea')
  await p.getByRole('radio', { name: 'In its own copy' }).waitFor()
  await settle(p, 300)
  await shot('6-newroom-copy')
  await p.getByRole('radio', { name: 'In its own copy' }).click()
  assert.equal(await p.locator('.copycarry input').isChecked(), true, 'uncommitted work is not carried by default choice')
  await p.locator('.composer textarea').fill('Say hello from the copy')
  await p.locator('.composer textarea').press('Enter')
  const copyRoom = await until('the copy room never opened', async () => {
    const all = await call('rooms')
    return all.find((r) => typeof r.workspace === 'string' && r.workspace.includes('copies'))
  })
  const meta = (await call('room', copyRoom.id)).meta
  assert.ok(meta.copy, 'the room has no copy on it')
  assert.match(meta.copy.branch, /^wolfpack\//)
  assert.equal(meta.workspace, meta.copy.path)
  assert.match(readFileSync(join(meta.copy.path, 'invite.html'), 'utf8'), /lift by the door/, 'uncommitted work did not come along')
  // The same edit still sits uncommitted in the original folder; it lives in the copy now.
  git(source, 'checkout', '--', 'invite.html')
  await go(lab, 'room:' + copyRoom.id)
  await until('the copy tag never showed', async () => (await p.locator('.gittag').innerText().catch(() => '')).startsWith('copy'))
  await until('the install line never showed', async () => (await p.locator('.gitstrip').innerText().catch(() => '')).includes('npm install'))
  await shot('7-copy-room')

  writeFileSync(join(meta.copy.path, 'invite.html'), CHANGED)
  writeFileSync(join(meta.copy.path, 'brought.txt'), 'brought back\n')
  git(meta.copy.path, 'add', '-A')
  git(meta.copy.path, 'commit', '-q', '-m', 'Copy work')
  await refreshBar()
  await until('bring it back was never offered', async () => (await primary()) === 'Bring it back')
  await clean('.gitbar', 'the git bar in a copy has accessibility problems')
  await p.locator('.gitbar .gitprimary').click()
  await until('the copy was never brought back', () => git(source, 'log', '-1', '--format=%s') === 'Copy work')
  await until('the copy folder was never removed', () => !existsSync(meta.copy.path))
  await until('the room never left the copy', async () => !(await call('room', copyRoom.id)).meta.copy)
  await until('the bar never came back to the original branch', async () => (await p.locator('.gitbar .gitbranchname').innerText().catch(() => '')) === 'main')
  await shot('8-brought-back')

  // The sheet in a small window.
  await size(960, 640, 1)
  const repo = join(lab.work, 'gitprobe-dark')
  dirtyUp(repo)
  await go(lab, 'room:' + rooms.dark)
  await refreshBar()
  await until('commit was never offered in the small window', async () => (await primary()) === 'Commit')
  await p.keyboard.press('Control+Shift+G')
  await p.locator('.commitsheet').waitFor()
  await settle(p, 300)
  await shot('9-small-sheet')
  await clean('.commitsheet', 'the commit sheet in a small window has accessibility problems')
  await p.keyboard.press('Escape')
  console.log('git ok')
}
