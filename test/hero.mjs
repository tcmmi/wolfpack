import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, launch, root } from './lab/isolated.mjs'
import { display, settle } from './lab/navigate.mjs'

// The README images: one room where the crew works together and the claim is proved, played by
// the stand-in agents, in dark and light. It runs in the lab's hidden window with a home folder of
// its own, so the header reads ~/acme-site and nothing of the person's is touched.
// npm run build, then node test/hero.mjs
const out = join(root, '.github/assets')
const f = fixture({ agents: ['claude', 'codex', 'grok'], script: 'showcase', scale: 2, settings: { route: 'order', defaultCrew: ['claude', 'codex', 'grok'] } })
// The stand-ins are copies in a folder of their own, so what they play from goes with them.
for (const file of ['showcase.mjs', 'fixtures/showcase-banner.png']) cpSync(join(root, 'test', file), join(f.temp, 'bin', file))
f.work = f.env.LB_WORKSPACE = f.dir('home', 'acme-site')
f.write(join(f.work, 'index.html'), '<h1>Acme</h1>\n')
Object.assign(f.env, { FAKE_DELAY: '25', SHOWCASE_HOLD: '60000' })

const lab = await launch(f)
const { page, close, size } = lab
try {
  await size(1440, 900)
  await display(lab, 'dark')
  await page.click('.composer textarea')
  await page.keyboard.type('Our hackathon Build Night is in three weeks. Find out what people on X want from hackathons, write the announcement, design the banner and put up the event page.')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.room')
  // Mid-flight: Grok has answered, Codex's banner is in the room, and Codex is running the tests.
  await page.waitForFunction(() => !!document.querySelector('.room .transcript img') && document.body.innerText.includes('npm test'), null, { timeout: 60000 })
    .catch(async (e) => { await page.screenshot({ path: join(root, 'test/shots/hero-failed.png') }); throw e })
  const id = await page.evaluate(() => window.lb.call('rooms').then((rooms) => rooms[0].id))
  for (const mode of ['dark', 'light']) {
    await display(lab, mode, { name: 'room', id })
    await page.waitForSelector('.room .transcript img')
    // From Grok's answer down: Grok, Codex's banner and Claude's announcement in the chat, with
    // Codex's test run in the crew panel. A turn of the wheel first, so the room stops following.
    await page.evaluate(() => {
      const t = document.querySelector('.transcript')
      const grok = [...t.querySelectorAll('.ev')].find((e) => e.textContent.includes('answered'))
      t.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }))
      t.scrollTop += grok.getBoundingClientRect().top - t.getBoundingClientRect().top - 24
      document.activeElement?.blur()
    })
    await settle(page, 600)
    await page.screenshot({ path: join(out, `room-${mode}.png`) })
  }
} finally { await close() }
