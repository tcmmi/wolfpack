// Finding a room again: Ctrl+Tab between the rooms used last, and the palette's Recent rooms and prefixes.
// node test/lab/probe.mjs test/lab/probes/find.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { display, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(10000)
  const title = () => p.evaluate(() => document.title)
  const until = async (what, ok, ms = 8000) => {
    const start = Date.now()
    for (;;) { if (await ok()) return; assert.ok(Date.now() - start < ms, what); await new Promise((r) => setTimeout(r, 60)) }
  }
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  const shots = { dark: records(lab, 'peek/find', 'dark'), light: records(lab, 'peek/find', 'light') }

  for (const [mode, w, h] of [['dark', 1440, 900], ['light', 1440, 900], ['dark', 960, 640]]) {
    await size(w, h, 1)
    await display(lab, mode, 'new', { recent: [] })
    const shot = async (id) => shots[mode].shot(w < 1000 ? 'small-' + id : id)

    for (const id of ['exhibition', 'decision', 'code']) { await go(lab, 'room:' + id); await settle(p, 120) }
    assert.equal(await title(), 'Guest list checks')

    // Hold Ctrl, Tab: the room before is chosen, Esc keeps this one.
    await p.keyboard.down('Control')
    await p.keyboard.press('Tab')
    await p.locator('.switcher').waitFor()
    assert.equal((await p.locator('.swrow.on .swname').innerText()).trim(), 'Choose a venue')
    await shot('1-switcher')
    await clean('.switcher', 'the switcher has accessibility problems')
    await p.keyboard.press('Tab')
    assert.equal((await p.locator('.swrow.on .swname').innerText()).trim(), 'Spring exhibition')
    await p.keyboard.press('Shift+Tab')
    assert.equal((await p.locator('.swrow.on .swname').innerText()).trim(), 'Choose a venue')
    await p.keyboard.press('Escape')
    await p.keyboard.up('Control')
    assert.equal(await p.locator('.switcher').count(), 0)
    await settle(p, 100)
    assert.equal(await title(), 'Guest list checks', 'Esc left the room as it was')

    // Letting go opens it; the same again returns.
    await p.keyboard.down('Control')
    await p.keyboard.press('Tab')
    await p.keyboard.up('Control')
    await until('Ctrl+Tab did not open the room before', async () => (await title()) === 'Choose a venue')
    await p.keyboard.down('Control')
    await p.keyboard.press('Tab')
    await p.keyboard.up('Control')
    await until('Ctrl+Tab did not return', async () => (await title()) === 'Guest list checks')

    // The palette starts with the rooms used last.
    await p.keyboard.press('Control+k')
    await p.locator('.palette').waitFor()
    await settle(p, 400)
    const groups = await p.locator('.pgroup').allInnerTexts()
    assert.equal(groups[0], 'Recent')
    const first = await p.locator('.plist button').first().innerText()
    assert.match(first, /Choose a venue/)
    assert.ok(await p.locator('.phint').count(), 'the hint about prefixes is missing')
    await shot('2-palette-recent')
    await clean('.palette', 'the palette has accessibility problems')
    await p.keyboard.type('#spring')
    await settle(p, 200)
    assert.deepEqual(await p.locator('.pgroup').allInnerTexts(), ['Rooms'])
    await p.keyboard.press('Control+a')
    await p.keyboard.type('>theme')
    await settle(p, 200)
    assert.ok(!(await p.locator('.pgroup').allInnerTexts()).includes('Rooms'))
    assert.ok((await p.locator('.plist button').count()) > 0)
    await shot('3-palette-actions')
    await p.keyboard.press('Escape')
    await settle(p, 300)
  }
  console.log('find ok')
}
