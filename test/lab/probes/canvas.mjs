// The room's canvas in the real window: an agent draws a checkout screen and a poster in several steps and
// the pane opens by itself and shows them grow; then selecting, the inspector, text in place, undo,
// moving a frame, a comment, the chip above the message box, and Escape that never stops the agents.
// node test/lab/probe.mjs test/lab/probes/canvas.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { display, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export default async function (lab) {
  const { page: p, size, app } = lab
  p.setDefaultTimeout(10000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const env = (vars) => app.evaluate((_, vars) => { for (const [k, v] of Object.entries(vars)) if (v === null) delete process.env[k]; else process.env[k] = v }, vars)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok, ms = 30000) => { const start = Date.now(); for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < ms, what); await pause(50) } }
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  const stage = p.locator('.cvstage')
  // The centre of an element in a frame, on screen.
  const where = (frame, selector) => p.evaluate(({ frame, selector }) => {
    const ifr = document.querySelector(`[data-frame="${frame}"] iframe`)
    const el = ifr.contentDocument.querySelector(selector)
    const r = el.getBoundingClientRect(), f = ifr.getBoundingClientRect(), k = f.width / ifr.offsetWidth
    return { x: f.x + (r.x + r.width / 2) * k, y: f.y + (r.y + r.height / 2) * k }
  }, { frame, selector })
  const inFrame = (frame, expr) => p.evaluate(({ frame, expr }) => { const d = document.querySelector(`[data-frame="${frame}"] iframe`).contentDocument; return new Function('d', `return ${expr}`)(d) }, { frame, expr })

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/canvas', mode)
    const m = await call('room:create', { name: 'Canvas probe ' + mode, crew: ['claude'], workspace: lab.work })
    await go(lab, 'room:' + m.id)
    assert.equal(await p.locator('.roomhead button[aria-label$="canvas"]').count(), 0, 'the button shows before there is a canvas')

    // The agent draws: the pane opens by itself and the checkout grows group by group.
    await env({ FAKE_CANVAS_PAUSE: '700' })
    await call('room:send', m.id, 'Canvas: draw the checkout screen and a poster', 'full', false)
    await stage.waitFor()
    await shot('1-empty-or-ground', 10)
    await until('the checkout never grew', async () => (await inFrame('f1', `d.querySelectorAll('li').length`).catch(() => 0)) >= 3)
    await shot('2-growing')
    await until('the poster was never drawn', async () => (await p.locator('.cframe').count()) === 2)
    await until('the turn did not end', async () => !(await call('room', m.id)).live.turns.length)
    await env({ FAKE_CANVAS_PAUSE: null })
    await settle(p, 400)
    assert.equal(await p.locator('.roomhead button[aria-label$="canvas"]').count(), 1, 'the button does not show once there is a canvas')
    await shot('3-drawn')
    await clean('.canvastile', 'the canvas has accessibility problems')
    assert.equal(await p.locator('.cframe iframe').first().getAttribute('sandbox'), 'allow-same-origin')

    // Select, look at it, change it.
    const button = await where('f1', 'button.x, .pay button')
    // A click takes the outermost thing that is not the whole frame; Ctrl takes the one under the pointer.
    await p.mouse.click(button.x, button.y)
    await p.locator('.cvinsp').waitFor()
    assert.match(await p.locator('.notechip').last().innerText(), /main/i)
    await p.keyboard.down('Control')
    await p.mouse.click(button.x, button.y)
    await p.keyboard.up('Control')
    await until('the button was not taken', async () => /button/i.test(await p.locator('.notechip').last().innerText()))
    assert.match(await p.locator('.notechip').last().innerText(), /button/i)
    await shot('4-selected')
    // The inspector stands beside the drawing, never over the selected frame, and the frame is in sight.
    const placed = await p.evaluate(() => {
      const r = (q) => document.querySelector(q).getBoundingClientRect()
      const f = r('[data-frame="f1"]'), i = r('.cvinsp'), s = r('.cvstage')
      return { over: f.right > i.left && f.left < i.right && f.bottom > i.top && f.top < i.bottom, seen: f.left >= s.left - 1 && f.right <= s.right + 1 }
    })
    assert.deepEqual(placed, { over: false, seen: true }, 'the inspector lies over the selected frame, or the frame is out of sight')
    await p.locator('.cvinsp .cvf', { hasText: 'Radius' }).locator('input').fill('24')
    await p.keyboard.press('Enter')
    await until('the radius was not set', async () => (await inFrame('f1', `getComputedStyle(d.querySelector('.pay button')).borderTopLeftRadius`)) === '24px')
    await pause(300)
    await p.locator('.cvstage').focus()
    await p.keyboard.press('Control+z')
    await until('undo did nothing', async () => (await inFrame('f1', `getComputedStyle(d.querySelector('.pay button')).borderTopLeftRadius`)) === '6px')

    // Text in place.
    const title = await where('f1', 'h1')
    await p.mouse.dblclick(title.x, title.y)
    await p.keyboard.type('Pay')
    await p.keyboard.press('Enter')
    await until('the words were not kept', async () => (await inFrame('f1', `d.querySelector('h1').textContent`)) === 'Pay')
    await pause(300)
    await p.locator('.cvstage').focus()
    await p.keyboard.press('Control+z')
    await until('undo of the words did nothing', async () => (await inFrame('f1', `d.querySelector('h1').textContent`)) === 'Checkout')

    // An agent changes the heading while it is being typed in: leaving with Escape shows the agent's words, not the old ones.
    const heading = await where('f1', 'h1')
    const stamp = await inFrame('f1', `d.querySelector('h1').getAttribute('data-lb')`)
    await p.mouse.dblclick(heading.x, heading.y)
    await p.keyboard.type('Mine')
    await call('canvas:edit', m.id, 'f1', [{ do: 'text', el: stamp, text: 'Theirs' }])
    await pause(400)
    await p.keyboard.press('Escape')
    await until('the agent\'s words stayed invisible', async () => (await inFrame('f1', `d.querySelector('h1').textContent`)) === 'Theirs')

    // Escape inside the canvas steps out and does not stop anyone.
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
    await shot('5-escaped')

    // A comment.
    await p.keyboard.press('c')
    const promo = await where('f1', '.promo input')
    await p.mouse.click(promo.x, promo.y)
    await p.locator('.cvpop textarea').fill('Make this field wider')
    await p.keyboard.press('Enter')
    await p.locator('.cvpop.thread').waitFor()
    await shot('6-comment')
    await p.locator('.cvpop.thread button', { hasText: 'Close' }).click()
    assert.equal(await p.locator('.cvmark').count(), 1)

    // A frame moves by its title.
    const t = await p.locator('[data-frame="f2"] .ctitle').boundingBox()
    await p.mouse.move(t.x + 6, t.y + t.height / 2)
    await p.mouse.down()
    await p.mouse.move(t.x + 6, t.y + 80, { steps: 5 })
    await p.mouse.up()
    await until('the frame did not move', async () => (await call('canvas:get', m.id)).frames.find((f) => f.id === 'f2').y !== 0)
    await shot('7-moved')
    await p.keyboard.press('0')
    await shot('8-fit')

    // Smaller and wider windows.
    for (const [w, h, name] of [[960, 640, '9-small'], [1800, 900, '10-wide']]) {
      await size(w, h, 1)
      await settle(p, 300)
      await p.locator('.cvstage').focus()
      await p.keyboard.press('0')
      await shot(name)
    }
  }
}
