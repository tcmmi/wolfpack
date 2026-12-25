// The Workshop for real, in the isolated window: the source is copied out of a repository made
// here, an idea starts while the packages arrive, the change is checked, built and tried out of
// sight, and the next launch on the same profile opens it. Then it breaks, and the standard one
// opens again. Needs the packages in npm's cache, which npm ci has put there.
// node test/lab/workshop.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { launch, output, pause, root } from './isolated.mjs'
import { display, go, settle } from './navigate.mjs'
import { scenes } from './scenes.mjs'

const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'core.safecrlf=false', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 }).trim()
const f = scenes()
const source = f.dir('source'), copy = join(f.profile, 'workshop'), relaunched = join(f.profile, 'relaunched.json')
// What is in the folder now, committed or not, as the source this build says it came from.
for (const file of git(root, 'ls-files', '-co', '--exclude-standard', '-z').split('\0')) {
  if (!file || file.startsWith('.wolfpack/') || !existsSync(join(root, file))) continue
  mkdirSync(dirname(join(source, file)), { recursive: true })
  copyFileSync(join(root, file), join(source, file))
}
git(source, 'init', '-q')
git(source, 'add', '-A')
git(source, '-c', 'user.name=Mara', '-c', 'user.email=mara@example.com', 'commit', '-qm', 'As it shipped')
const npm = process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', 'npm config get cache']] : ['npm', ['config', 'get', 'cache']]
Object.assign(f.env, {
  LB_LAB_WORKSHOP: '1', LB_WORKSHOP_REPO: source, LB_WORKSHOP_REF: git(source, 'rev-parse', 'HEAD'),
  npm_config_cache: execFileSync(...npm, { encoding: 'utf8' }).trim(),
})

const shots = join(output, 'peek', 'workshop-run')
mkdirSync(shots, { recursive: true })
const kept = () => JSON.parse(readFileSync(join(f.profile, 'workshop.json'), 'utf8'))
const until = async (what, ok, ms = 60000) => { for (const t = Date.now(); ; await pause(40)) { const r = await ok(); if (r) return r; assert.ok(Date.now() - t < ms, what) } }
const page = join(copy, 'src', 'views', 'Workshop.tsx')
const change = (from, to) => { const s = readFileSync(page, 'utf8'); assert.ok(s.includes(from), from); writeFileSync(page, s.replace(from, to)) }
const call = (lab, name, ...args) => lab.page.evaluate(([n, a]) => window.lb.call(n, ...a), [name, args])
const title = (lab) => lab.page.locator('.sheet .pagehead h1').innerText()
const shot = async (lab, name) => { await settle(lab.page); await lab.page.screenshot({ path: join(shots, name + '.png') }) }
// It closes by itself, having asked to be started again.
const leaves = async (lab, what) => {
  await until(`${what}: it did not close`, () => lab.child.exitCode !== null, 90000)
  assert.ok(existsSync(relaunched), `${what}: it did not ask to be started again`)
  rmSync(relaunched)
}
const open = async (args) => { const t = Date.now(); const lab = await launch(Object.assign(f, { args })); await lab.page.waitForSelector('.app, .onboard'); lab.took = Date.now() - t; return lab }

let lab = await open()
try {
  await lab.size(1280, 800)
  await display(lab, 'light', 'new')
  await go(lab, 'workshop')

  // The first idea: a copy, a room, and the packages on their way while the agent reads.
  const start = Date.now()
  await lab.page.fill('.ws-field textarea', 'Put my name on the Workshop')
  await lab.page.press('.ws-field textarea', 'Enter')
  await until('the room of the first idea did not open', () => lab.page.locator('.room .composer').count())
  console.log(`idea to room: ${Date.now() - start} ms`)
  assert.equal(await lab.page.locator('.roomhead h1').innerText(), 'Put my name on the Workshop')
  const strip = lab.page.locator('.ws-strip')
  assert.match(await strip.innerText(), /Installing what it needs/)
  await shot(lab, '1-room')
  await until('the packages did not arrive', async () => !(await call(lab, 'workshop')).busy, 240000)
  console.log(`idea to everything there: ${Date.now() - start} ms`)
  await until('the strip stayed', async () => !(await strip.count()))
  await until('the agent did not answer', async () => !(await call(lab, 'rooms')).some((r) => r.busy))
  const room = (await call(lab, 'rooms')).find((r) => r.pack === 'workshop')
  assert.equal(room.workspace, copy)

  // A mistake stops at the type check, and the room it is built in hears what it was.
  change('<h1>Workshop</h1>', '<h1>Mara’s Workshop{nobody}</h1>')
  await go(lab, 'workshop')
  await until('the change did not show', async () => (await call(lab, 'workshop')).changes.length === 1)
  await go(lab, 'usage')
  await go(lab, 'workshop')
  await lab.page.click('.ws-built .btn:has-text("Try it")')
  await lab.page.waitForSelector('.ws-progress:not(.failed)')
  await lab.page.waitForSelector('.ws-progress.failed', { timeout: 60000 })
  await shot(lab, '2-types')
  assert.match(await lab.page.locator('.ws-progress.failed').innerText(), /type check found a mistake[\s\S]*Cannot find name 'nobody'/)
  await lab.page.click('.ws-progress.failed .btn:has-text("Let an agent fix it")')
  await lab.page.waitForSelector('.room .composer')
  assert.match(await until('the room was not told', () => lab.page.locator('.mine .bubble').last().innerText()), /the type check fails[\s\S]*Cannot find name 'nobody'/)
  change('{nobody}', '')
  await until('the agent did not answer', async () => !(await call(lab, 'rooms')).some((r) => r.busy))

  // Tried from the room: out of sight first, then this window closes for it.
  await until('Try it did not light up', () => lab.page.locator('.ws-try').isEnabled())
  const tried = Date.now()
  await lab.page.click('.ws-try')
  await lab.page.waitForSelector('.ws-strip')
  await shot(lab, '3-opening')
  await leaves(lab, 'Try it')
  console.log(`Try it to closing: ${Date.now() - tried} ms`)
  assert.deepEqual({ use: kept().use, shown: kept().shown }, { use: true, shown: false })
  assert.equal(git(copy, 'log', '-1', '--format=%s', 'mine'), 'Put my name on the Workshop')
  assert.deepEqual(readdirSync(f.temp).filter((d) => d.startsWith('wolfpack-trial-')), [], 'the trial left its profile behind')

  // Theirs, with the same rooms, the same light and the room it was asked from.
  lab = await open()
  console.log(`their version, launch to page: ${lab.took} ms`)
  assert.equal((await call(lab, 'env')).workshop, true)
  assert.equal(await lab.page.locator('.roomhead h1').innerText(), 'Put my name on the Workshop')
  assert.equal(await lab.page.evaluate(() => document.documentElement.dataset.theme), 'light')
  await until('it did not say that it is up', () => kept().shown && !kept().starts)
  await lab.size(1280, 800)
  await go(lab, 'workshop')
  assert.equal(await title(lab), 'Mara’s Workshop')
  await lab.page.waitForSelector('.ws-built:has-text("You are using your Wolfpack")')
  assert.equal(await lab.page.locator('.ws-built .btn:has-text("Restart with it")').count(), 0)
  await shot(lab, '4-theirs')

  // And back again.
  await lab.page.click('.ws-built .btn:has-text("Switch back")')
  await leaves(lab, 'Switch back')
  lab = await open()
  assert.equal((await call(lab, 'env')).workshop, false)
  await lab.page.waitForSelector('.ws-page')
  assert.equal(await title(lab), 'Workshop')
  assert.equal(await lab.page.locator('.ntoast').count(), 0)
  await lab.page.click('.ws-built .btn:has-text("Try it")')
  await leaves(lab, 'Try it again')

  // Theirs again, asked to stay away.
  lab = await open(['--standard'])
  assert.equal((await call(lab, 'env')).workshop, false)
  assert.equal(kept().use, false)
  await lab.close()

  // One that breaks after all: nothing opens, and the standard one says so.
  const { live } = kept()
  writeFileSync(join(f.profile, 'workshop.json'), JSON.stringify({ ...kept(), use: true }))
  writeFileSync(join(copy, '.live', live, 'out', 'main.cjs'), "throw new Error('no room at the pier')")
  const none = await launch(Object.assign(f, { args: [] })).then((l) => l, () => null)
  assert.equal(none, null, 'a build that throws opened a window')
  await until('it did not ask for the standard one', () => existsSync(relaunched))
  rmSync(relaunched)
  assert.match(kept().failed, /could not start/)
  lab = await open()
  await lab.size(1280, 800)
  await lab.page.waitForSelector('.ntoast:has-text("Your Wolfpack did not open")')
  await shot(lab, '5-did-not-open')
  await lab.page.click('.ntoast .linkbtn')
  await lab.page.waitForSelector('.ws-progress.failed:has-text("Your version did not open")')
  assert.equal(await lab.page.locator('.ntoast').count(), 0)
  await shot(lab, '6-why')
  await lab.page.click('.ws-progress.failed .btn:has-text("Let an agent fix it")')
  await lab.page.waitForSelector('.room .composer')
  assert.match(await until('the room was not told', () => lab.page.locator('.mine .bubble').last().innerText()), /did not open[\s\S]*no room at the pier/)
  await until('the agent did not answer', async () => !(await call(lab, 'rooms')).some((r) => r.busy))
  assert.deepEqual(lab.errors, [])
  console.log('workshop, for real: ok')
} catch (e) {
  await lab.page.screenshot({ path: join(output, 'failed.png') }).catch(() => {})
  throw e
} finally { await lab.close() }
