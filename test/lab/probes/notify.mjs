// Mute a room, quiet hours and the sound in Settings, in both modes and at 960 x 640.
// node test/lab/probe.mjs test/lab/probes/notify.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { output } from '../isolated.mjs'
import { display, go, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  for (const [mode, w, h] of [['dark', 1440, 900], ['light', 1440, 900], ['dark', 960, 640]]) {
    const dir = join(output, 'peek/notify', `${mode}-${w}`)
    mkdirSync(dir, { recursive: true })
    const shot = async (n) => { await settle(p, 250); await p.screenshot({ path: join(dir, n + '.png') }) }
    await size(w, h, 1)
    await display(lab, mode)
    await go(lab, 'room:live')
    // At 960 the sidebar is shut; the room's own menu does the same and the settings below are what is checked.
    if (w >= 1200) {
      await p.waitForSelector('.sbroom')

      // The sidebar's room menu mutes; the row keeps its place and says so.
      await p.locator('.entryactions').first().click()
      await p.getByRole('menuitem', { name: /Mute room/ }).or(p.locator('.item', { hasText: 'Mute room' })).first().click()
      await p.waitForSelector('.sbroom .muted')
      assert.match(await p.locator('.sbroom').first().innerText(), /./)
      await shot('1-muted-row')
      await settle(p, 300)
      await p.locator('.sbentry').first().hover()
      await p.locator('.entryactions').first().click()
      await p.waitForSelector('.item:has-text("Unmute room")')
      await shot('2-menu-unmute')
      await p.click('.item:has-text("Unmute room")')
      await p.waitForSelector('.sbroom .muted', { state: 'detached' })

    }

    await go(lab, 'settings')
    await p.waitForSelector('[aria-label="Quiet hours"]')
    await p.click('[aria-label="Quiet hours"]')
    await p.waitForSelector('[aria-label="Quiet from"]')
    await p.locator('[aria-label="Notification sound"]').scrollIntoViewIfNeeded()
    assert.equal(await p.getAttribute('[aria-label="Notification sound"]', 'aria-checked'), 'true')
    await p.click('[aria-label="Notification sound"]')
    assert.equal(await p.getAttribute('[aria-label="Notification sound"]', 'aria-checked'), 'false')
    const saved = await call('settings')
    assert.deepEqual([saved.sound, saved.quiet?.on, saved.quiet?.from, saved.quiet?.to], [false, true, '22:00', '07:00'])
    await shot('3-settings')
    await clean('.settings', 'the settings')
    await p.click('[aria-label="Notification sound"]')
    await p.click('[aria-label="Quiet hours"]')
  }
}
