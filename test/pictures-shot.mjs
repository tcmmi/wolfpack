import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Pictures in a room, with real files read by the real main process: what was sent, shown and
// looked at, the light table and its keys, and the way back into the message box.
// It opens a window of its own on a profile of its own. No agent runs.
// node test/pictures-shot.mjs   (npm run build first)
// APP=release/win-unpacked/Wolfpack.exe runs it against a packaged app instead.
const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, 'test', 'shots', 'pictures-')
mkdirSync(join(root, 'test', 'shots'), { recursive: true })
const temp = (name) => mkdtempSync(join(tmpdir(), `wolfpack-${name}-`))
const profile = temp('profile'), work = join(temp('work'), 'Build Night')
mkdirSync(join(work, 'looks'), { recursive: true })
const put = (from, to) => { copyFileSync(join(root, from), join(work, to)); return join(work, to) }
const banner = put('test/fixtures/showcase-banner.png', 'final banner (1).png')
const dark = put('.github/assets/room-dark.png', 'looks/dark.png')
const light = put('.github/assets/room-light.png', 'looks/light.png')
const icon = put('build/icon-1024.png', 'icon.png')
writeFileSync(join(work, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><path d="M20 20h80v80H20zM40 40v40h40V40z" fill="#0b0b0a" fill-rule="evenodd"/><path d="M130 45h170v12H130zM130 66h110v12H130z" fill="#0b0b0a"/></svg>')
writeFileSync(join(work, 'notes.md'), '# Notes\n')

// A long run of captures, as an agent leaves behind, three of them cleared away since.
const run = Array.from({ length: 14 }, (_, i) => put(['.github/assets/room-dark.png', '.github/assets/room-light.png', '.github/assets/social-web.png'][i % 3], `looks/run-${i + 1}.png`))
const cleared = ['a', 'b', 'c'].map((n) => join(work, 'looks', `cleared-${n}.png`))
const now = Date.now(), id = 'pictures', crew = ['claude']
mkdirSync(join(profile, 'data', 'rooms'), { recursive: true })
const meta = { id, name: 'Build Night, Stockholm', crew, workspace: work, created: now - 9e5, updated: now, blocks: [], saved: { full: 0, sent: 0 }, sessions: {}, seen: {}, heard: {} }
const events = [
  { kind: 'you', id: 'e1', at: now - 8e5, text: 'Can you check this banner before I send it?', files: [banner] },
  { kind: 'say', id: 'e2', at: now - 7e5, who: 'claude', ms: 9000, text: 'It reads well. Here is the logo on its own:\n\n![The logo](logo.svg)\n\nI wrote it down in [the notes](notes.md). `looks/dark.png` is the night version, `looks/never.png` was never made.', acts: [{ t: 'tool', name: 'Read', detail: banner, ok: true, images: [banner] }, { t: 'tool', name: 'expert_look', detail: '', ok: true, images: [dark, light] }] },
  { kind: 'you', id: 'e3', at: now - 6e5, text: 'Have a look at the attached files.', files: [icon, join(work, 'notes.md')] },
  { kind: 'say', id: 'e4', at: now - 5e5, who: 'claude', ms: 4000, text: 'Both, side by side.\n\n![Night](looks/dark.png)\n\n![Day](<looks/light.png>)\n\n![Final](final%20banner%20(1).png)\n\n![Elsewhere](https://example.com/a.png)', acts: [] },
  { kind: 'say', id: 'e5', at: now - 4e5, who: 'claude', ms: 4000, text: 'Checked every size.', acts: [{ t: 'tool', name: 'expert_look', detail: '', ok: true, images: [cleared[0], ...run.slice(0, 7)] }, { t: 'tool', name: 'expert_look', detail: '', ok: true, images: [...run.slice(7), cleared[1], cleared[2]] }] },
]
// A packaged app counts installs; a test is not one.
writeFileSync(join(profile, 'data', 'settings.json'), JSON.stringify({ count: false }))
writeFileSync(join(profile, 'data', 'rooms.json'), JSON.stringify([meta]))
writeFileSync(join(profile, 'data', 'rooms', `${id}.jsonl`), events.map((e) => JSON.stringify(e)).join('\n') + '\n')

const nothing = temp('bin')
const app = await electron.launch({
  executablePath: process.env.APP ? join(root, process.env.APP) : createRequire(import.meta.url)('electron'),
  args: [...(process.env.APP ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
  env: { ...process.env, LB_FOLDER: 'shared', LB_PLAN_LIMITS: 'off', LB_WORKSPACE: temp('home'), WOLFPACK_PATH: nothing, WOLFPACK_PATH_ONLY: '1' },
  timeout: 30000,
})
const kill = setTimeout(() => { console.log('timed out'); app.close().finally(() => process.exit(1)) }, 55000)
const errors = []
const ok = (yes, what) => { console.log(`${yes ? 'ok  ' : 'FAIL'} ${what}`); if (!yes) errors.push(what) }
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900))
  await page.evaluate(() => { localStorage.setItem('lb.ready', 'true'); localStorage.setItem('lb.panel', 'false') })
  await page.reload()
  await page.click('.sbroom >> nth=0')
  await page.waitForSelector('.pics .pic.here')
  const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${out}${name}.png` }) }
  // Where every picture stood when the room opened, against where it stands once all have loaded.
  const places = () => page.$$eval('.column .pic', (all) => all.map((el) => { const c = document.querySelector('.column').getBoundingClientRect(), r = el.getBoundingClientRect(); return [Math.round(r.top - c.top), Math.round(r.width), Math.round(r.height)].join() }).join(' '))
  const before = await places()
  await shot('end')
  const far = await page.$$eval('.column .pic:not(.here)', (a) => a.map((p) => p.title))
  // The ones a long way up are only read once the view comes near them.
  await page.evaluate(() => { document.querySelector('.transcript').scrollTop = 0 })
  await page.waitForFunction(() => [...document.querySelectorAll('.column .pic')].every((p) => p.classList.contains('here')))
  ok(true, `every picture arrives, ${far.length} of them only when scrolled to`)
  ok(await places() === before, 'no picture moves or changes size while they load')
  ok(await page.$$eval('.ev[data-id=e2] .actshots .pic', (a) => a.length) === 2, 'a picture the person sent is not shown again under the work')
  ok(await page.$$eval('.ev[data-id=e4] .pics .pic', (a) => a.length) === 3, 'three pictures in a row, spaces and brackets in a name included')
  ok(await page.$('.mine[data-id=e3] .bubble') === null, 'files sent without words stand alone')
  ok(await page.$eval('.ev[data-id=e4] a', (a) => a.href) === 'https://example.com/a.png', 'a picture from the web is a link')
  ok(await page.$$eval('.fileref.path', (a) => a.map((x) => x.textContent).join()) === 'looks/dark.png', 'only a file that is there can be opened')
  ok(await page.$eval('.pic[data-pic$="logo.svg"]', (p) => p.dataset.tone) === 'dark', 'a dark logo gets a light plate at night')
  const natural = await page.$eval('.mine[data-id=e1] .pic img', (i) => [i.naturalWidth, i.width / i.height])
  ok(natural[0] === 1024 && Math.abs(natural[1] - 1536 / 864) < 0.02, `a sent picture keeps its shape, copy ${natural[0]} px wide`)

  // The table: opened, stepped, zoomed, closed, and the keyboard back where it was.
  await shot('start')
  await page.click('.mine[data-id=e1] .pic')
  await page.waitForSelector('.viewer .lit')
  await page.waitForFunction(() => /MB|KB/.test(document.querySelector('.viewhead .facts').textContent))
  await shot('viewer')
  const box = await page.$eval('.viewer', (v) => { const r = v.getBoundingClientRect(); return r.left === 0 && r.top === 0 && r.width === innerWidth && r.height === innerHeight })
  ok(box, 'the table covers the whole window')
  const title = () => page.$eval('.viewhead b', (b) => b.textContent)
  const count = await page.$eval('.film .facts', (f) => f.textContent)
  ok(count === `1 / ${5 + run.length}`, `every picture of the room once, the cleared ones left out, ${count}`)
  await page.keyboard.press('ArrowRight')
  ok(await title() === 'logo.svg', 'the right arrow goes on')
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction(() => /%/.test(document.querySelector('.viewhead .facts').textContent))
  const zoom = () => page.$eval('.viewhead .facts', (f) => Number(f.textContent.match(/(\d+)%/)?.[1]))
  const fit = await zoom()
  await page.click('.lit')
  ok(await zoom() > fit, `a click brings it closer, ${fit}% to ${await zoom()}%`)
  await shot('zoomed')
  await page.keyboard.press('Escape')
  ok(await zoom() === fit && await page.$('.viewer'), 'Escape first shows it whole again')
  const inside = await page.evaluate(() => document.querySelector('.viewer').contains(document.activeElement))
  ok(inside, 'the keyboard stays in the table')
  await page.click('.viewhead [aria-label="Copy image"]')
  await page.waitForSelector('.viewhead [aria-label="Copied"]', { timeout: 6000 })
  const copied = await app.evaluate(async ({ clipboard }) => { const items = clipboard.read ? await clipboard.read().catch(() => null) : null; return Array.isArray(items) ? items.flatMap((i) => i.types) : null })
  ok(!copied || copied.includes('image/png'), 'the picture is on the clipboard')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.viewer:not(.gone)'))
  // It is handed back on the frame after the table has gone. It has to come, and to the right picture.
  const back = await page.waitForFunction(() => document.activeElement?.closest('[data-pic]')?.dataset.pic, null, { timeout: 2000 }).then((h) => h.jsonValue(), () => '')
  ok(back === banner, 'closing it gives the keyboard back to the picture it was opened from')

  // By mouse, in a window as large as a big screen, from the strip at the end of the room.
  const large = await app.evaluate(({ BrowserWindow, screen }) => { const w = BrowserWindow.getAllWindows()[0], a = screen.getPrimaryDisplay().workArea; w.setBounds({ x: a.x, y: a.y, width: Math.min(2576, a.width), height: Math.min(1329, a.height) }); return w.getContentSize() })
  await page.evaluate(() => { document.querySelector('.transcript').scrollTop = 1e6 })
  await page.click('.ev[data-id=e5] .actshots .pic >> nth=0')
  await page.waitForFunction(() => /MB|KB/.test(document.querySelector('.viewhead .facts')?.textContent))
  await shot('large')
  const middle = await page.$eval('.lit', (i) => { const r = i.getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect(); return [Math.abs((r.left + r.right) / 2 - innerWidth / 2), Math.abs((r.top + r.bottom) / 2 - (s.top + s.bottom) / 2)] })
  ok(middle.every((d) => d < 2), `the picture stands in the middle of a ${large.join(' × ')} window`)
  ok(await title() === 'run-1.png', 'it opens on the picture that was clicked')
  await page.click('[aria-label="Next picture"]')
  ok(await title() === 'run-2.png', 'the button on the right goes on')
  await page.click('[aria-label="Previous picture"]'); await page.click('[aria-label="Previous picture"]')
  ok(await title() !== 'run-1.png' && await title() !== 'run-2.png', 'the button on the left goes back')
  await page.click('.frames .frame >> nth=-1')
  ok(await title() === `run-${run.length}.png`, 'a small picture at the foot goes straight there')
  const reach = await page.$$eval('.viewstep', (all) => all.map((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.viewstep') === b && r.width >= 44 && r.height >= 44 }))
  ok(reach.length === 2 && reach.every(Boolean), 'both buttons are large and nothing lies on them')
  const open = () => page.$('.viewer:not(.gone)').then(Boolean)
  const again = async () => { await page.waitForFunction(() => !document.querySelector('.viewer')); await page.click('.ev[data-id=e5] .actshots .pic >> nth=0'); await page.waitForSelector('.viewer .lit') }
  // The window's own buttons are drawn by Windows over the top right; Close has to stand clear of them.
  const clear = await page.$eval('.shut', (b) => { const o = navigator.windowControlsOverlay; const r = b.getBoundingClientRect(); return !o?.visible || r.right <= o.getTitlebarAreaRect().right })
  ok(clear, 'Close stands clear of the window buttons')
  await page.click('.shut'); await page.waitForTimeout(80)
  ok(!await open(), 'Close closes it')
  await again()
  const edge = await page.$eval('.lit', (i) => { const r = i.getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect(); return { x: (r.left + s.left) / 2, y: s.bottom - 14 } })
  await page.mouse.click(edge.x, edge.y); await page.waitForTimeout(80)
  ok(!await open(), 'a click beside the picture closes it')
  await again()
  await page.keyboard.press('Escape'); await page.waitForTimeout(80)
  ok(!await open(), 'Escape closes it')
  await page.waitForFunction(() => !document.querySelector('.viewer'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900))
  await page.evaluate(() => { document.querySelector('.transcript').scrollTop = 0 })

  // Back into the message box, from the menu on a picture.
  await page.click('.mine[data-id=e1] .pic', { button: 'right' })
  await page.waitForSelector('.menu.ctx')
  await shot('menu')
  await page.click('.menu.ctx >> text=Attach to message')
  await page.waitForSelector('.composer .held .pic.here')
  await page.fill('.composer textarea', 'Make the date larger.')
  await shot('attached')
  await page.click('.composer .held .drop', { force: true })
  ok(await page.$('.composer .held') === null, 'and out again')

  rmSync(join(work, 'icon.png'))
  await page.click('.sbitem >> nth=0')
  await page.click('.sbroom >> nth=0')
  await page.waitForSelector('.pic.gone')
  await shot('gone')
  ok((await page.$eval('.pic.gone', (g) => g.textContent)).includes('icon.png'), 'a file that has gone says so by name')
} catch (e) { errors.push(String(e)); console.log('waiting on', await app.windows()[0]?.$$eval('.column .pic', (a) => a.filter((p) => !p.classList.contains('here')).map((p) => `${p.title} ${Math.round(p.getBoundingClientRect().top)}`)).catch(() => 'nothing')); await app.windows()[0]?.screenshot({ path: `${out}failed.png` }).catch(() => {}) }
clearTimeout(kill)
await app.close()
console.log(errors.length ? `\n${errors.length} problem(s):\n${errors.join('\n')}` : '\nall good')
process.exit(errors.length ? 1 : 0)
