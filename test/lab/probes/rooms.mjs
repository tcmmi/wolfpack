// Rooms that say what happened, in the real window: states in the sidebar (needs you, working,
// failed, done, unread), F8 to the next one, Later, Undo for archive and delete, a room cut short
// with its queued message, the question before closing, and the two new switches in Settings.
// node test/lab/probe.mjs test/lab/probes/rooms.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export function seed(f) {
  f.env.FAKE_DELAY = '9000'
  f.env.LB_ASK_CLOSE = '1'
  const t = Date.now()
  const by = (id) => f.metas.find((m) => m.id === id)
  by('exhibition').ended = { at: t - 300000, failed: false }
  by('error').ended = { at: t - 240000, failed: true }
  by('code').unread = true
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(9, 0, 0, 0)
  by('handover').later = tomorrow.getTime()
  by('stopped').cut = { who: 'claude', at: t - 120000, access: 'ask', how: 'closed' }
  by('stopped').queue = [{ id: 'q-1', text: 'Then add the captions to the README' }]
  f.write(join(f.data, 'rooms.json'), f.metas)
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(10000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const until = async (what, ok, ms = 15000) => {
    const start = Date.now()
    for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < ms, what); await new Promise((r) => setTimeout(r, 60)) }
  }
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  const row = (name) => p.locator('.sbroom', { hasText: name }).first()
  const menu = async (name, item) => {
    await row(name).click({ button: 'right' })
    await p.locator('[role=menu] .item', { hasText: item }).first().click()
  }
  const summary = async (id) => (await call('rooms')).find((r) => r.id === id)
  const title = () => p.evaluate(() => document.title)

  const shots = { dark: records(lab, 'peek/rooms', 'dark'), light: records(lab, 'peek/rooms', 'light') }

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode, 'new')
    const { shot } = shots[mode]

    // States. A decision waits, a turn runs, one failed, one finished, one marked unread, one put off.
    if (mode === 'dark') {
      await call('room:send', 'live', 'Please carry on with the invitations.', 'ask', false)
      await until('the room never showed Working', async () => (await p.locator('.sbroom', { hasText: 'Prepare invitations' }).locator('.rstate.rworking').count()) > 0)
    }
    const word = async (name) => (await row(name).locator('.rstate').innerText().catch(() => '')).trim()
    if (mode === 'dark') {
      assert.equal(await word('Choose a venue'), 'Needs you')
      assert.equal(await word('Check the build'), 'Failed')
      assert.equal(await word('Spring exhibition'), 'Done')
      assert.equal(await word('Guest list checks'), 'Done', 'marked unread shows as done')
      assert.equal(await p.locator('.sbroom', { hasText: 'Compare prices' }).filter({ visible: true }).count(), 0, 'a room put off is out of the list')
      assert.match(await p.locator('.sbarchived', { hasText: 'Later' }).innerText(), /Later\s*1/)
    }
    await clean('.sidebar', 'the sidebar has accessibility problems')
    await shot('1-states')

    if (mode === 'dark') {
      // F8 goes to the room that needs you, and the shortcut sheet and palette know it.
      await go(lab, 'new')
      await p.keyboard.press('F8')
      await until('F8 did not open the room that needs you', async () => (await title()) === 'Choose a venue')
      await p.keyboard.press('F8')
      await settle(p, 200)
      assert.notEqual(await title(), 'Choose a venue', 'the second press moves on')
      await p.keyboard.press('Shift+F8')
      await until('Shift+F8 did not go back', async () => (await title()) === 'Choose a venue')
      await p.keyboard.press('F1')
      await p.locator('.shortcuts').waitFor()
      assert.match(await p.locator('.shortcuts').innerText(), /F8 \/ Shift\+F8/)
      await shot('2-shortcuts')
      await p.keyboard.press('Escape')

      // Reading a finished room takes its state away; marking it unread brings it back. (The lab's
      // window never has focus, so what focus does is covered by the engine tests.)
      await go(lab, 'room:exhibition')
      await menu('Spring exhibition', 'Mark as read')
      await go(lab, 'new')
      await until('Done did not go away', async () => (await word('Spring exhibition')) === '')
      await row('Spring exhibition').click({ button: 'right' })
      await p.locator('[role=menu] .item', { hasText: 'Mark as unread' }).click()
      await until('mark as unread did not show', async () => (await word('Spring exhibition')) === 'Done')

      // Later: the sheet, then the room is out of the list and under Later.
      await menu('Guest list checks', 'Later')
      await p.locator('.latersheet').waitFor()
      await clean('.latersheet', 'the Later sheet has accessibility problems')
      await shot('3-later-sheet')
      await p.locator('.latersheet .item', { hasText: 'Tomorrow at 9:00' }).click()
      await until('the room did not leave the list', async () => (await summary('code')).later > Date.now())
      await p.locator('.sbarchived', { hasText: 'Later' }).click()
      await until('the Later list never showed both rooms', async () => (await p.locator('.sbwhen').count()) === 2)
      await shot('4-later-list')
      await p.locator('.sbarchived', { hasText: 'Hide later' }).click()

      // Undo: archiving shows a toast with a button, and the button brings the room back.
      await menu('Print cover', 'Archive')
      await p.locator('.toast', { hasText: 'Archived' }).waitFor()
      assert.equal(await p.locator('.toast button', { hasText: 'Undo' }).count(), 1)
      await shot('5-undo-toast')
      // Pointing at it holds it where it is: it neither jumps nor leaves the pointer, so its button can be pressed.
      const toast = p.locator('.toast', { hasText: 'Archived' })
      const at = await toast.boundingBox()
      await toast.hover()
      await settle(p, 300)
      assert.deepEqual(await toast.boundingBox(), at, 'the toast moved under the pointer')
      assert.equal(await toast.evaluate((el) => getComputedStyle(el).position), 'fixed')
      await p.locator('.toast button', { hasText: 'Undo' }).click()
      await until('Undo did not bring the room back', async () => !(await summary('image')).archived)
      // Delete: the room is out of the list at once, but undo still has it back.
      await row('Terminal check').click({ button: 'right' })
      await p.locator('[role=menu] .item.danger').click()
      await p.locator('[role=menu] .item.danger').click()
      await p.locator('.toast', { hasText: 'Room deleted' }).waitFor()
      assert.ok(!(await call('rooms')).some((r) => r.id === 'run'), 'the deleted room left the list')
      await p.keyboard.press('Control+z')
      await until('Ctrl+Z did not undo the delete', async () => (await call('rooms')).some((r) => r.id === 'run'))

      // Cut short: the panel, the waiting message, Resume.
      await go(lab, 'room:stopped')
      await p.locator('.cutshort').waitFor()
      assert.match(await p.locator('.cutshort').innerText(), /Cut short\.[\s\S]*a message waited behind it/)
      await clean('.cutshort', 'the cut short panel has accessibility problems')
      await shot('6-cut-short')
      await p.locator('.cutshort button', { hasText: 'Resume and send queue' }).click()
      await until('Resume did not start the turn', async () => (await summary('stopped')).busy)
      assert.equal(await p.locator('.cutshort').count(), 0)

      // Closing while agents work asks first, and Keep Wolfpack open leaves everything running.
      await lab.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
      await p.locator('.leavesheet').waitFor()
      assert.match(await p.locator('.leavesheet h2').innerText(), /rooms are still working/)
      await clean('.leavesheet', 'the closing sheet has accessibility problems')
      await shot('7-closing')
      // Trying the box and staying changes no setting.
      const before = (await call('settings')).carryOn
      await p.locator('.leavecarry input').click()
      await p.keyboard.press('Escape')
      await p.locator('.leavesheet').waitFor({ state: 'detached' })
      assert.ok((await summary('stopped')).busy, 'Keep Wolfpack open keeps the turn')
      assert.equal((await call('settings')).carryOn, before, 'the box was only tried')
    } else {
      await go(lab, 'room:stopped')
      await settle(p, 200)
      await shot('2-room')
      await menu('Choose a venue', 'Later')
      await p.locator('.latersheet').waitFor()
      await shot('3-later-sheet')
      await p.keyboard.press('Escape')
      await lab.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
      await p.locator('.leavesheet').waitFor()
      await shot('4-closing')
      await p.keyboard.press('Escape')
    }

    // Settings: the two new switches.
    await go(lab, 'settings')
    const awake = p.locator('.setting', { hasText: 'Keep the computer awake' })
    await awake.waitFor()
    assert.equal(await awake.locator('[role=switch]').getAttribute('aria-checked'), 'true', 'awake is on by default')
    await awake.scrollIntoViewIfNeeded()
    await shot('8-settings')
  }

  // The narrow window: states and the closing sheet still fit.
  await size(960, 640, 1)
  await display(lab, 'dark', 'new')
  await shots.dark.shot('9-small-sidebar')
  await go(lab, 'room:stopped')
  await settle(p, 200)
  await shots.dark.shot('10-small-room')
  await lab.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await p.locator('.leavesheet').waitFor()
  await shots.dark.shot('11-small-closing')
  await p.keyboard.press('Escape')

  // Nobody left at work, so closing the lab does not ask.
  for (const r of await call('rooms')) await call('room:stop', r.id)
  await settle(p, 300)
}
