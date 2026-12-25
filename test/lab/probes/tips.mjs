// The app's own hints, in the real window: no title is left for the system's tooltip on any page,
// a pointed-at control shows its hint after a moment, the pointer may move onto it, leaving or Esc
// puts it away, the keyboard gets it at once, and a screen reader is told what the title told it.
// node test/lab/probe.mjs test/lab/probes/tips.mjs
import assert from 'node:assert/strict'
import { display, go, records, settle } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const tip = p.locator('#lb-tip')
  const shown = async () => (await tip.count()) > 0 && !(await tip.evaluate((t) => t.hidden))
  // Titles the system would still draw a tooltip for. A frame's title is its name and stays.
  const left = () => p.evaluate(() => [...document.querySelectorAll('[title]:not([title=""])')].filter((e) => !e.matches('iframe, webview, object, embed')).map((e) => `${e.tagName}.${e.className}: ${e.getAttribute('title')}`).slice(0, 5))

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/tips', mode)

    for (const page of ['new', 'room:exhibition', 'settings', 'agents', 'usage', 'library']) {
      await go(lab, page)
      await settle(p, 300)
      assert.deepEqual(await left(), [], `titles left for the system on ${page}`)
    }

    // A control named only by its title is named by its hint; one with words is described by it.
    await go(lab, 'room:exhibition')
    await settle(p, 300)
    const own = await p.evaluate(() => ({
      label: [...document.querySelectorAll('[data-tip-own=label]')].every((e) => e.getAttribute('aria-label') === e.getAttribute('data-tip')),
      labels: document.querySelectorAll('[data-tip-own=label]').length,
      description: [...document.querySelectorAll('[data-tip-own=description]')].every((e) => e.getAttribute('aria-description') === e.getAttribute('data-tip')),
      descriptions: document.querySelectorAll('[data-tip-own=description]').length,
    }))
    // The app names its icon buttons itself, so labels are rare; where there is one it is the hint.
    assert.ok(own.label && own.description && own.descriptions > 0, JSON.stringify(own))

    // Pointed at: nothing at once, the hint after a moment, under the control and inside the window.
    const target = p.locator('.composer [data-tip]').first()
    const text = await target.getAttribute('data-tip')
    await target.hover()
    await pause(150)
    assert.equal(await shown(), false, 'not at once')
    await pause(700)
    assert.equal(await shown(), true, 'after a moment')
    assert.equal(await tip.innerText(), text)
    const [b, t] = [await target.boundingBox(), await tip.boundingBox()]
    assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.width <= 1440 && t.y + t.height <= 900, JSON.stringify(t))
    assert.ok(t.y + t.height <= b.y || t.y >= b.y + b.height, 'beside the control, not over it')
    await shot('1-composer')
    // The pointer may move onto it.
    await p.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 4 })
    await pause(300)
    assert.equal(await shown(), true, 'it stays under the pointer')
    // Away from both, it goes.
    await p.mouse.move(720, 300, { steps: 4 })
    await pause(400)
    assert.equal(await shown(), false, 'it goes when the pointer leaves')

    // In the top bar there is no room above, so it stands below.
    const top = p.locator('header [data-tip], .topbar [data-tip], .roomhead [data-tip]').first()
    if (await top.count()) {
      await top.hover()
      await pause(800)
      assert.equal(await shown(), true)
      const [tb, tt] = [await top.boundingBox(), await tip.boundingBox()]
      assert.ok(tt.y >= tb.y + tb.height, 'below the top bar')
      await shot('2-top-bar')
      await p.keyboard.press('Escape')
      await pause(100)
      assert.equal(await shown(), false, 'Esc puts it away')
    }

    // The keyboard gets it at once.
    await p.mouse.move(720, 450)
    await p.locator('.composer textarea, .composer [contenteditable]').first().focus()
    let found = false
    for (let i = 0; i < 25 && !found; i++) {
      await p.keyboard.press('Tab')
      found = await p.evaluate(() => !!document.activeElement?.closest('[data-tip]'))
    }
    assert.ok(found, 'a control with a hint is reached by Tab')
    await pause(60)
    assert.equal(await shown(), true, 'at once for the keyboard')
    await shot('3-keyboard')
    await p.keyboard.press('Escape')
    await pause(100)
    assert.equal(await shown(), false)
  }
  assert.deepEqual(lab.errors, [])
  console.log('tips ok')
}
