import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { acme } from './lab/acme.mjs'
import { board } from './lab/board.mjs'
import { launch, pause, root } from './lab/isolated.mjs'
import { display, emit, go, settle } from './lab/navigate.mjs'
import { handset } from './lab/phone-window.mjs'

// The parts of the app that the pictures of the GitHub page show, each cut out of a real window at
// three times its size, in the dark. scripts/page.mjs sets them on their plates. Everything runs in
// the lab's hidden window with the made-up team of test/lab/acme.mjs.
// npm run build, then node test/page.mjs [part…]
const PARTS = join(root, 'test/shots/page')
const THEMES = ['wolfpack', 'lagoon', 'cobalt', 'meadow', 'dusk', 'glacier', 'koi']
const only = process.argv.slice(2)

const lab = await launch(acme({ scale: 3 }))
const { page, app } = lab
mkdirSync(PARTS, { recursive: true })
const call = (...a) => page.evaluate((a) => window.lb.call(...a), a)

const cdp = await page.context().newCDPSession(page)

// A window as narrow as a plate, which the app's own smallest size does not allow, and how many
// pixels of the picture stand for one of its own.
const size = async (w, h, density = 3, from = app, session = cdp) => {
  await session.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: density, mobile: false })
  await from.evaluate(({ BrowserWindow }, { w, h }) => {
    const win = BrowserWindow.getAllWindows().at(-1)
    win.setMinimumSize(200, 200)
    win.setSize(w, h)
    const b = win.contentView.getBounds()
    if (b.width !== w || b.height !== h) win.setSize(2 * w - b.width, 2 * h - b.height)
  }, { w, h })
}
// A picture of everything from the first of these elements to the last, or of the whole window. An
// element is a selector, or a selector with its number; pad is how much around it comes along.
const cut = async (name, selectors, { pad = 0, from = page, session = cdp } = {}) => {
  await from.evaluate(() => document.activeElement?.blur())
  await settle(from, 400)
  const clip = await from.evaluate(({ selectors, pad }) => {
    const boxes = (selectors ?? ['html']).map((s) => (typeof s === 'string' ? document.querySelector(s) : [...document.querySelectorAll(s[0])].at(s[1])).getBoundingClientRect())
    const x = Math.min(...boxes.map((b) => b.left)) - pad, y = Math.min(...boxes.map((b) => b.top)) - pad
    return { x, y, width: Math.max(...boxes.map((b) => b.right)) + pad - x, height: Math.max(...boxes.map((b) => b.bottom)) + pad - y }
  }, { selectors, pad })
  // Playwright's own pictures ignore the density.
  const { data } = await session.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
  writeFileSync(join(PARTS, name + '.png'), Buffer.from(data, 'base64'))
  console.log(name, Math.round(clip.width), Math.round(clip.height))
}
// The row under a message shows on a touch of the pointer and is empty space without one.
const tighten = () => page.addStyleTag({ content: '.msgtools{display:none!important}' })
// The lab asks no provider for its limits, so the window is told what the plans have left.
const look = async (view, prefs) => { await display(lab, 'dark', view, prefs); await emit(lab, 'limits', lab.limits); await settle(page, 100) }
const started = Date.now() - 44500
const live = (extra) => emit(lab, 'room:live', { room: 'live', live: { turns: [], runs: [], queued: [], waiting: false, active: 'claude', doing: '', warm: { claude: started }, ...extra } })

// The crew at work, from the first word to the proof: the window's own pictures, the time each was
// taken at, and when things happened. The stand-ins write, search and test at the pace of real agents,
// and scripts/film.mjs cuts the waits.
async function film(name, w, h, pixels) {
  const f = acme({ scale: 1, agents: ['claude', 'codex', 'grok'], script: 'showcase' }), to = join(PARTS, name)
  for (const file of ['showcase.mjs', 'fixtures/showcase-banner.png']) cpSync(join(root, 'test', file), join(f.temp, 'bin', file))
  Object.assign(f.env, { SHOWCASE_PACE: 'real', SHOWCASE_HOLD: '3600' })
  rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  const own = await launch(f), p = own.page
  try {
    // The story of this room is told anew.
    await p.evaluate(() => window.lb.call('room:remove', 'launch'))
    await display(own, 'dark', 'new', { compactNav: true })
    await p.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
    await emit(own, 'limits', own.limits)
    const session = await p.context().newCDPSession(p)
    await size(w, h, pixels / w, own.app, session)
    // This computer may check the spelling in another language.
    await own.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.session.setSpellCheckerEnabled(false))
    await p.evaluate(() => document.querySelector('.composer textarea').focus({ preventScroll: true }))
    await p.mouse.move(w * 0.56, 6)
    await pause(700)
    const start = performance.now(), times = [], marks = {}, now = () => Math.round(performance.now() - start)
    let rolling = true
    const reel = (async () => {
      for (; rolling; await pause(20)) {
        const { data } = await session.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
        writeFileSync(join(to, String(times.push(now()) - 1).padStart(4, '0') + '.png'), Buffer.from(data, 'base64'))
      }
    })()
    const mark = async (name, words) => {
      await p.waitForFunction((words) => (words.startsWith('.') ? !!document.querySelector(words) : document.querySelector('.transcript')?.innerText.includes(words)), words, { timeout: 30000 })
      marks[name] = now()
    }
    marks.typing = 0
    // The first line becomes the room's name.
    await p.keyboard.type('Plan Build Night', { delay: 24 })
    await p.keyboard.press('Shift+Enter')
    await p.keyboard.type('Find out what people on X want from a hackathon, write the announcement, design the banner and put up the event page.', { delay: 20 })
    await pause(300)
    marks.sent = now()
    await p.keyboard.press('Enter')
    await mark('leads', 'On it.')
    await mark('searches', 'Searching X')
    await mark('found', '.xsearch')
    await mark('brief', 'Grok found three')
    await mark('draws', '.developing')
    // The first picture taken with the banner in it: one takes up to seventy milliseconds.
    const since = now() - Date.now()
    marks.banner = await (await p.waitForFunction(() => document.querySelector('.picture img') && Date.now(), null, { timeout: 30000 })).jsonValue() + since + 70
    await mark('writes', 'Banner is in')
    await mark('builds', 'then run the tests')
    await mark('tests', 'npm test')
    await mark('passed', 'All 18 tests pass')
    await mark('proved', 'Proved')
    // Until every line of the list is ticked.
    await pause(4600)
    marks.end = now()
    rolling = false
    await reel
    writeFileSync(join(to, 'film.json'), JSON.stringify({ times, marks }))
    console.log(name, times.length, 'pictures', JSON.stringify(marks))
    if (own.errors.length) throw new Error(own.errors.join('\n'))
  } finally { await own.close() }
}

const parts = {
  // Three hundred and seventy wide, which leaves a plate the same margin on both sides.
  async proof() {
    await size(394, 1100)
    await go(lab, 'room:proof')
    await tighten()
    await cut('proof', [['.ev.turn .gut svg', 0], ['.ev.turn .who', 0], '.proofs'])
    await cut('proof-run', ['.evrun .term'])
  },
  // From the message to the banner. The bubble once more in the width it has beside a title.
  async handover() {
    await size(406, 1400)
    await go(lab, 'room:launch')
    await tighten()
    const top = () => page.evaluate(() => {
      const t = document.querySelector('.transcript')
      t.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }))
      t.scrollTop = 0
    })
    await top()
    await cut('handover-ask-narrow', ['.mine .bubble'])
    await cut('handover-grok', [['.ev.hands', 0]])
    await cut('handover-claude', [['.ev.turn', 0]])
    await cut('handover-codex', [['.ev.hands', 1]])
    await size(496, 1400)
    await settle(page, 300)
    await top()
    await cut('handover-ask', ['.mine .bubble'])
  },
  async relay() {
    await size(394, 1100)
    await go(lab, 'room:relay')
    await tighten()
    await cut('relay', [['.ev.turn', 0], ['.ev.turn', 1]])
  },
  // A command that Auto does not run by itself, in the words of electron/policy.ts.
  async leash() {
    await size(394, 900)
    await go(lab, 'room:live')
    await live({ waiting: true, active: 'codex', turns: [{ id: 't', who: 'codex', kind: 'say', started, text: 'The page fits a phone now. I put the fix into the last commit, so the push replaces what is there.', acts: [], now: '', tokens: 834 }], runs: [{ id: 'r', state: 'asking', who: 'codex', started, cwd: lab.site, command: 'git push --force origin main', verdict: { kind: 'danger', reason: 'rewrites history on a remote' }, out: '' }] })
    await page.waitForSelector('.term.asking')
    // The words come in as they are written.
    await pause(2500)
    await cut('leash-say', [['.ev.turn .gut svg', -1], ['.ev.turn .who', -1], ['.ev.turn .rich', -1]])
    // A folder's name stays in one piece.
    await page.addStyleTag({ content: '.term.asking code{white-space:nowrap}' })
    await cut('leash', ['.term.asking'])
  },
  // A checkpoint comes from a message that was really sent.
  async rewind() {
    await size(394, 900)
    const { id } = await call('room:create', { name: 'Event page on phones', crew: ['claude'], workspace: lab.site })
    await call('room:send', id, 'Make the event page work on phones.', 'workspace', false)
    for (let i = 0; i < 200; i++) { const r = await call('room', id); if (r.events.length > 1 && !r.live.turns.length && !r.live.active) break; await pause(100) }
    writeFileSync(join(lab.site, 'events/build-night.html'), '<meta name="viewport" content="width=device-width">\n<link rel="stylesheet" href="build-night.css">\n<img src="build-night.png" alt="Build Night">\n<h1>Build Night</h1>\n<p>One night. Real prizes. Stockholm, 29 November.</p>\n<a href="/join">Join with a team</a>\n')
    writeFileSync(join(lab.site, 'events/build-night.css'), 'img { width: 100% }\nh1 { font-size: clamp(32px, 9vw, 72px) }\na { display: block; padding: 16px }\n')
    writeFileSync(join(lab.site, 'index.html'), '<h1>Acme</h1>\n<a href="/events/build-night.html">Build Night</a>\n')
    await go(lab, 'room:' + id)
    await page.hover('.mine')
    await page.hover('.rewind')
    await pause(900)
    await page.click('.rewind button:has-text("Rewind")')
    await cut('rewind', ['.mine .bubble', '.rewind button'])
    await page.mouse.move(5, 500)
    await size(700, 900)
    await page.hover('.mine')
    await page.hover('.rewind')
    await page.click('.rewind button >> nth=2')
    await page.waitForFunction(() => document.querySelector('.changes')?.innerText.includes('clamp('))
    await page.mouse.move(5, 500)
    await cut('changes', ['.changes'])
    await page.keyboard.press('Escape')
    await call('room:remove', id)
    rmSync(join(lab.site, 'events/build-night.css'))
    execFileSync('git', ['checkout', '--', 'events', 'index.html'], { cwd: lab.site, windowsHide: true })
  },
  // Some of each kind, a third of a plate wide and, for a phone, as wide as one.
  async library() {
    const press = async (where, name) => { await page.locator(where + ' button', { hasText: name }).click(); await settle(page, 300) }
    for (const [w, to] of [[299, ''], [418, '-narrow']]) {
      await size(w, 1500)
      await go(lab, 'library')
      await press('.tabs', 'Playbooks')
      await press('.libtools', 'Fix')
      await cut('library-fix' + to, [['.cards .card', 1]])
      await press('.libtools', 'Research')
      await cut('library-research' + to, ['.cards .card'])
      await press('.tabs', 'Tools')
      await cut('library-tools' + to, ['.libbody .tools'])
      await press('.tabs', 'Packs')
      await cut('library-software' + to, ['.cards .card'])
      await cut('library-writing' + to, [['.cards .card', 6]])
    }
  },
  async flows() {
    await size(596, 1000)
    await go(lab, 'flows')
    await cut('flows', ['.flows', ['.tcard', 3]])
  },
  async limits() {
    await size(1440, 1200, 3.9)
    await look({ name: 'room', id: 'launch' })
    // A plan that is nearly used up is what a person wants to see coming.
    const claude = structuredClone(lab.limits.claude)
    claude.windows[0].used = 0.91
    await emit(lab, 'limits', { ...lab.limits, claude })
    await cut('limits', ['.plansection'])
  },
  async workshop() {
    await size(419, 1200)
    await go(lab, 'workshop')
    await page.fill('.page textarea', 'A button that copies the whole room as Markdown')
    // At this width the line that says who builds it has no room.
    await page.addStyleTag({ content: '.ws-by{visibility:hidden}' })
    await cut('workshop-ask', ['.ws-field'])
    await cut('workshop', ['.ws-steps'])
  },
  async side() {
    await size(980, 900, 3.367)
    await go(lab, 'room:side')
    await cut('side-ask', ['.mine .bubble'])
    await cut('side', ['.arenacols'])
    // As narrow as a phone they still stand side by side. The time each took is there on a touch of
    // the pointer only, and takes a second line.
    await size(394, 900)
    await page.addStyleTag({ content: '.arenacol .when{white-space:nowrap}' })
    await cut('side-ask-narrow', ['.mine .bubble'])
    await cut('side-narrow', ['.arenacols'])
  },
  async board() {
    await size(1180, 760)
    await look({ name: 'room', id: 'poster' }, { compactNav: true, panel: false })
    const banner = await page.evaluate(async (src) => {
      const pic = Object.assign(new Image(), { src }), c = document.createElement('canvas')
      await pic.decode()
      c.width = 1170
      c.height = Math.round((1170 * pic.height) / pic.width)
      const g = c.getContext('2d')
      g.imageSmoothingQuality = 'high'
      g.drawImage(pic, 0, 0, c.width, c.height)
      return c.toDataURL('image/jpeg', 0.84)
    }, 'data:image/png;base64,' + readFileSync(lab.banner).toString('base64'))
    const ids = []
    for (const { head, body, ...place } of board(banner)) {
      const { fresh: [id] } = await call('canvas:frame', 'poster', { kind: 'add', ...place })
      await call('canvas:edit', 'poster', id, [{ do: 'add', el: 'h0', html: head }])
      await call('canvas:edit', 'poster', id, [{ do: 'add', el: 'e0', html: body }])
      ids.push(id)
    }
    await call('canvas:remark', 'poster', { kind: 'add', frame: ids[0], x: 24, y: 680, text: 'Light one window for each team that has signed up.' })
    // An agent answers under the comment with the canvas's own tool.
    const file = readdirSync(lab.profile, { recursive: true }).map(String).find((n) => n.endsWith('canvas.json'))
    const kept = JSON.parse(readFileSync(join(lab.profile, file), 'utf8'))
    kept.remarks[0].said.push({ who: 'Codex', text: 'Done. 19 of 48 are lit.', at: Date.now() })
    writeFileSync(join(lab.profile, file), JSON.stringify(kept))
    await look({ name: 'room', id: 'poster' }, { compactNav: true, panel: false })
    if (!await page.locator('.cvstage').count()) await page.evaluate(() => dispatchEvent(new CustomEvent('lb:tile', { detail: { room: 'poster', id: 'canvas' } })))
    await page.waitForSelector('.cvstage iframe')
    await pause(900)
    await page.focus('.cvstage')
    await page.keyboard.press('0')
    await pause(300)
    await page.mouse.move(900, 200)
    await page.mouse.wheel(0, 110)
    await pause(300)
    await page.click('.cvmark')
    await cut('board')
    await display(lab, 'dark', 'new', { compactNav: false, panel: true })
  },
  async themes() {
    await size(1240, 700)
    for (const palette of THEMES) {
      await look('new', { palette })
      // A strip of the bar ends before the shortcuts, or in the middle of one.
      await page.addStyleTag({ content: 'kbd{visibility:hidden}' })
      await cut('theme-' + palette)
    }
    await display(lab, 'dark')
  },
  async windows() {
    // As small as a window with everything in it gets, so its words are as large as they can be in a
    // picture four hundred wide.
    await size(1104, 690, 2880 / 1104)
    await look('new', { compactNav: true })
    await cut('window-home')
    for (const name of ['room', 'agents', 'library', 'flows', 'usage']) {
      await go(lab, name === 'room' ? 'room:launch' : name)
      // The room from the banner down. A turn of the wheel first, so it stops following.
      if (name === 'room') await page.evaluate(() => {
        const t = document.querySelector('.transcript')
        t.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }))
        t.scrollTop += t.querySelector('.picture').getBoundingClientRect().top - t.getBoundingClientRect().top - 24
      })
      await cut('window-' + name)
    }
    // A phone gets the start page from a window as narrow as itself.
    await size(424, 806, 1230 / 424)
    await look('new', { compactNav: true })
    await cut('window-home-phone')
  },
  // The page on a phone comes from the app's own server on this computer, in a second window. It has
  // a lab of its own, so no other picture shows a phone connected.
  async phone() {
    const f = acme({ scale: 3 })
    Object.assign(f.env, { LB_LAB_PHONE: '1', LB_PC: 'off' })
    const own = await launch(f)
    try {
      await own.size(1440, 900)
      await display(own, 'dark')
      const sheet = own.page.locator('.phonesheet'), button = (where, name) => where.getByRole('button', { name, exact: true })
      await own.page.click('.sbphone')
      await button(sheet, 'Turn on').click()
      await sheet.locator('.phoneplate.scan svg').waitFor()
      const { ways, invite } = await own.page.evaluate(() => window.lb.call('phone'))
      const { p, session, visit } = await handset(own, ways[0].url)
      await visit(invite.url)
      await button(own.page.locator('.phoneask'), 'Let it in').click()
      await p.waitForSelector('.rooms button.entry')
      await p.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
      await session.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, screenWidth: 390, screenHeight: 844, deviceScaleFactor: 3, mobile: true })
      await cut('phone-rooms', null, { from: p, session })
      await p.locator('button.entry').filter({ hasText: 'Double charge' }).click()
      await p.waitForSelector('.room textarea')
      await cut('phone-room', null, { from: p, session })
    } finally { await own.close() }
  },
  film: () => film('film', 1100, 700, 1660),
  // The same in a window as narrow as a phone, for the phones that open the page.
  'film-phone': () => film('film-phone', 424, 636, 984),
}

try {
  await size(410, 900)
  await display(lab, 'dark')
  for (const [name, take] of Object.entries(parts)) {
    if (only.length && !only.includes(name)) continue
    try { await take() } catch (e) { console.error(name, String(e).slice(0, 400)); await page.screenshot({ path: join(PARTS, '_' + name + '.png') }); process.exitCode = 1 }
  }
  if (lab.errors.length) { console.error(lab.errors); process.exitCode = 1 }
} finally { await lab.close() }
