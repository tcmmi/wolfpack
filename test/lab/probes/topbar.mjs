// The room's top bar with everything it can hold: git with changes and Commit, files, terminal, Run and
// the canvas, at 1440, 1000 and the window's least width, dark and light. Nothing may leave the bar or
// be cut, and the buttons keep the agreed order: git, then the tiles beside the chat (files, canvas),
// then terminal and Run.
// node test/lab/probe.mjs test/lab/probes/topbar.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' } })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
}

export default async function (lab) {
  const { page: p, size, app } = lab
  p.setDefaultTimeout(10000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const env = (vars) => app.evaluate((_, vars) => { for (const [k, v] of Object.entries(vars)) if (v === null) delete process.env[k]; else process.env[k] = v }, vars)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok, ms = 30000) => { const s = Date.now(); for (;;) { if (await ok()) return; assert.ok(Date.now() - s < ms, what); await pause(60) } }

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/topbar', mode)
    const dir = join(lab.work, `Pier site ${mode}`)
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'pier-site', scripts: { dev: 'node -e 0', build: 'node -e 0', test: 'node -e 0' } }, null, 2))
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const seats = 12\n')
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'config', 'user.name', 'Top Bar Probe')
    git(dir, 'config', 'user.email', 'probe@test.local')
    git(dir, 'config', 'commit.gpgsign', 'false')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'First')
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const seats = 14\nexport const tables = 3\n')
    const m = await call('room:create', { name: 'Spring exhibition at the pier', crew: ['claude'], workspace: dir })
    await go(lab, 'room:' + m.id)
    // A canvas, so that its button is there too.
    await env({ FAKE_CANVAS_PAUSE: '0' })
    await call('room:send', m.id, 'Canvas: draw the checkout screen and a poster', 'full', false)
    await until('the canvas was never drawn', async () => (await p.locator('.roomhead button[aria-label$="canvas"]').count()) === 1)
    await until('the turn did not end', async () => !(await call('room', m.id)).live.turns.length)
    await env({ FAKE_CANVAS_PAUSE: null })
    await p.locator('.cvhead button[aria-label="Close the canvas"]').click().catch(() => {})
    await until('Run never showed', async () => (await p.locator('.roomhead .runmenu, .roomhead button', { hasText: 'Run' }).count()) > 0)

    for (const [w, h] of [[1440, 900], [1080, 700], [1000, 700], [960, 640]]) {
      await size(w, h, 1)
      await settle(p, 300)
      // The bar settles after the window changes: looked at once it stands still.
      const where = () => p.evaluate(() => JSON.stringify([...document.querySelectorAll('.roomhead button')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)] })))
      for (let was = '', now = await where(), i = 0; was !== now && i < 40; i++) { await pause(150); was = now; now = await where() }
      const bar = await p.evaluate(() => {
        const head = document.querySelector('.roomhead')
        const r = head.getBoundingClientRect()
        const kids = [...head.querySelectorAll('button, .gitbar, h1, input')].filter((e) => e.getClientRects().length)
        const out = kids.filter((e) => { const b = e.getBoundingClientRect(); return b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1 }).map((e) => e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30))
        const cut = kids.filter((e) => e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).textOverflow !== 'ellipsis' && !/ghostbtn/.test(e.className)).map((e) => e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30))
        const dbg = [r.left, r.right, ...kids.map((e) => Math.round(e.getBoundingClientRect().right))]
        const label = (q) => { const e = [...head.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').toLowerCase().includes(q) || b.textContent.trim().toLowerCase().startsWith(q)); return e ? e.getBoundingClientRect().left : -1 }
        return { dbg, out, cut, order: [label('commit'), label('files'), label('canvas'), label('terminal'), label('run')], labels: [...head.querySelectorAll('button')].map((b) => `${b.getAttribute('aria-label') ?? ''}|${b.textContent.trim()}`) }
      })
      // The room's name keeps a readable width; below 1100 px the theme and keyboard buttons leave the bar for the room's menu.
      const name = await p.evaluate(() => ({ width: Math.round(document.querySelector('.roomhead h1').getBoundingClientRect().width), icons: ['.navmode', '.navkeys'].map((q) => !!document.querySelector(q).getClientRects().length) }))
      assert.ok(name.width >= (w < 1100 ? 140 : 72), `${mode} ${w}: the room's name has ${name.width} px`)
      assert.deepEqual(name.icons, w < 1100 ? [false, false] : [true, true], `${mode} ${w}: theme and keyboard buttons in the bar`)
      if (w < 1100) {
        await p.getByRole('button', { name: 'Room actions' }).click()
        assert.equal(await p.locator('.menu .item.midonly').count(), 2, `${mode} ${w}: the menu lacks theme and keyboard`)
        await p.locator('.menu .item.midonly', { hasText: 'Keyboard shortcuts' }).click()
        await p.getByRole('dialog').waitFor()
        await p.keyboard.press('Escape')
        await p.getByRole('dialog').waitFor({ state: 'detached' })
      }
      await shot(`bar-${w}`)
      assert.deepEqual(bar.out, [], `${mode} ${w}: these leave the top bar ${JSON.stringify(bar.dbg)}`)
      assert.deepEqual(bar.cut, [], `${mode} ${w}: these are cut in the top bar`)
      const seen = bar.order.filter((x) => x >= 0)
      assert.ok(bar.order.every((x) => x >= 0), `${mode} ${w}: something is missing from the top bar ${JSON.stringify(bar.order)} ${JSON.stringify(bar.labels)}`)
      assert.deepEqual(seen, [...seen].sort((a, b) => a - b), `${mode} ${w}: the order is not git, files, canvas, terminal, Run`)
    }
  }
  console.log('topbar ok')
}
