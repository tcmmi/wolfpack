// The thinking level: its button beside the crew and the same list under an agent's models, by mouse
// and keyboard, with five levels and with eight, moving and still, and what the agent is started with.
// node test/lab/probe.mjs test/lab/probes/thinking.mjs
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { output } from '../isolated.mjs'
import { display, go, records, settle } from '../navigate.mjs'

const crew = ':is([aria-label="Agents in this room"],[title="Agents in this room"],[data-tip="Agents in this room"])'
const pill = '.thinkmenu .pill'
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function (lab) {
  const { page: p, app, size } = lab
  p.setDefaultTimeout(8000)
  const saved = () => p.evaluate(() => window.lb.call('settings').then((s) => s.effort?.claude ?? ''))
  const set = (patch) => p.evaluate((patch) => window.lb.call('settings:set', patch), patch)
  const levels = (list) => app.evaluate(({ ipcMain }, list) => { ipcMain.removeHandler('agents:efforts'); ipcMain.handle('agents:efforts', () => list) }, list)
  const lit = () => p.locator(`${pill} [data-lit]`).count()
  const label = () => p.innerText(`${pill} .pilltext`)
  const until = async (what, ok) => { for (const t = Date.now(); ; await wait(20)) { if (await ok()) return; assert.ok(Date.now() - t < 5000, what) } }
  // How much taller what is in the menu is than the menu, and whether it lies inside the window.
  const menu = () => p.$eval('.menu', (m) => { const r = m.getBoundingClientRect(); return { over: m.scrollHeight - m.clientHeight, inside: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth } })
  const models = async () => {
    await p.locator(crew).first().click()
    await p.locator('.crewrow .modelchip').first().click()
    await p.waitForSelector('.modelset .levels')
    await settle(p, 350)
  }
  const five = ['low', 'medium', 'high', 'xhigh', 'max']

  for (const mode of ['dark', 'light']) {
    const { shot } = records(lab, 'peek/thinking', mode)
    await size(1440, 900, 1)
    await levels(five)
    await set({ effort: {}, models: {} })
    await display(lab, mode)
    await p.waitForSelector(pill)

    // Its own menu: a plain list, Default first.
    assert.deepEqual([await label(), await lit()], ['Thinking', 0])
    await p.click(pill)
    await p.waitForSelector('.thinkmenu .levels')
    await settle(p, 200)
    assert.deepEqual(await p.$$eval('.levels b', (b) => b.map((x) => x.textContent)), ['Default', 'Low', 'Medium', 'High', 'Extra high', 'Max'])
    assert.equal(await p.getAttribute('.levels [aria-checked=true]', 'data-level'), '')
    assert.deepEqual(await menu(), { over: 0, inside: true })
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async () => (await window.axe.run('.thinkmenu', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')))
    assert.deepEqual(found, [], 'axe finds nothing in the open menu')
    await shot('1-menu')

    // A pick closes it, is saved, and stands on the button.
    await p.click('.levels [data-level=high]')
    await until('High is saved', async () => await saved() === 'high')
    assert.equal(await p.locator('.menu').count(), 0, 'a pick closes the menu')
    assert.deepEqual([await label(), await lit()], ['High', 3])
    assert.match(await p.$eval(pill, (e) => e.getAttribute('data-tip') || e.getAttribute('title')), /^Thinking level( for Claude)?: High$/)
    await shot('2-high')

    // By keyboard, and back to Default.
    assert.ok(await p.evaluate((s) => document.activeElement === document.querySelector(s), pill), 'the keyboard is back on the button')
    await p.keyboard.press('Enter')
    await p.waitForSelector('.thinkmenu .levels')
    await p.keyboard.press('End'); await p.keyboard.press('ArrowUp')
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.level), 'xhigh')
    await p.keyboard.press('Enter')
    await until('Extra high is saved', async () => await saved() === 'xhigh')
    await p.keyboard.press('Enter')
    await p.waitForSelector('.thinkmenu .levels')
    await p.keyboard.press('Escape')
    assert.deepEqual([await p.locator('.menu').count(), await saved()], [0, 'xhigh'], 'Escape leaves it as it was')

    // With reduced motion nothing runs round the box.
    await p.click(pill); await p.click('.levels [data-level=max]')
    await until('Max is saved', async () => await saved() === 'max')
    assert.equal(await p.locator('.beam').count(), 0, 'no light with reduced motion')
    assert.equal(await lit(), 5)

    // Moving: a light sets off at the button, goes round once and is gone. Only at the deepest.
    await p.emulateMedia({ reducedMotion: 'no-preference' })
    await p.click(pill); await p.click('.levels [data-level=low]')
    await wait(150)
    assert.equal(await p.locator('.beam').count(), 0, 'Low is only picked')
    for (const [v, n] of [['max', '3-max'], ['ultra', '4-ultra']]) {
      if (v === 'ultra') { await levels([...five, 'ultra']); await p.reload(); await p.waitForSelector(pill) }
      await p.click(pill); await p.click(`.levels [data-level=${v}]`)
      await p.waitForSelector('.beam')
      const at = () => p.evaluate(() => { const e = document.querySelector('.beam i:last-child'); return e && parseFloat(getComputedStyle(e, '::before').offsetDistance) })
      const first = await at()
      for (const [i, ms] of [120, 420, 420].entries()) { await wait(ms); await p.screenshot({ path: join(output, 'peek/thinking', mode, `${n}-${i + 1}.png`) }) }
      const then = await at()
      assert.ok(then === null || then > first + 20, `the light moves on: ${first} then ${then}`)
      await until('the light goes out', async () => await p.locator('.beam').count() === 0)
      assert.equal(await label(), v === 'max' ? 'Max' : 'Ultra')
    }
    await p.emulateMedia({ reducedMotion: 'reduce' })

    // Under the models it is the same list, a line a level, and the whole menu fits.
    await levels(five)
    await p.reload(); await p.waitForSelector(pill)
    await models()
    assert.deepEqual(await menu(), { over: 0, inside: true }, 'models and levels fit without scrolling the menu')
    await p.click('.modelset [data-level=medium]')
    await until('Medium is saved', async () => await saved() === 'medium')
    assert.equal(await p.locator('.modelset [aria-checked=true][data-level=medium]').count(), 1, 'the menu stays open with the check moved')
    await shot('5-under-the-models')
    await p.locator('.modelhead').first().click()
    await settle(p, 350)
    assert.match(await p.locator('.crewrow .modelchip').first().innerText(), /Medium/)
    await shot('6-crew-row')
    await p.keyboard.press('Escape')

    // As many levels as any model takes.
    await levels(['minimal', ...five, 'ultra', 'persistent'])
    await p.reload(); await p.waitForSelector(pill)
    await p.click(pill); await p.waitForSelector('.thinkmenu .levels'); await settle(p, 200)
    assert.deepEqual(await menu(), { over: 0, inside: true })
    await shot('7-eight')
    await p.keyboard.press('Escape')
    await models()
    assert.deepEqual(await menu(), { over: 0, inside: true }, 'eight levels under the models fit too')
    await shot('8-eight-under-the-models')
    await p.keyboard.press('Escape')

    // Small windows: the menus stay inside, and the row of buttons never runs over.
    await set({ effort: { claude: 'xhigh' } })
    for (const [w, h] of [[1180, 720], [960, 640], [760, 480]]) {
      await size(w, h, 1)
      await go(lab, 'room:' + (await p.evaluate(() => window.lb.call('rooms'))).find((r) => r.crew.length > 1).id)
      await p.waitForSelector(pill)
      await p.fill('.composer textarea', 'One more thing')
      const row = await p.$eval('.cbar', (e) => [e.scrollWidth - e.clientWidth, e.clientWidth])
      assert.ok(row[0] <= 0, `the buttons fit at ${w}: ${row}`)
      // The row gives up words only when it must: one step less, and it would run over. Nothing is hidden by a width rule.
      const used = await p.$eval('.cbar', (e) => { const t = Number(e.dataset.tight), words = (e.querySelector('.pill.split') ? getComputedStyle(e.querySelector('.pill.split')).fontSize : '13px'); if (!t) return { t, words, needed: true }; e.dataset.tight = String(t - 1); const over = e.scrollWidth > e.clientWidth + 1; e.dataset.tight = String(t); return { t, words, needed: over } })
      assert.ok(used.needed, `the box gave up words with room to spare at ${w}: ${JSON.stringify(used)}`)
      assert.ok(used.t > 0 || used.words !== '0px', `the box hides its words at ${w} without a step`)
      // A receipt's values stay whole: no value of the line under an answer wraps, and the line does not run over.
      const tools = await p.$$eval('.msgtools', (rows) => rows.filter((r) => r.offsetParent).map((r) => ({ over: r.scrollWidth - r.clientWidth, wrapped: [...r.querySelectorAll(':scope>span:not(.spacer)')].filter((s) => s.getClientRects().length && s.getBoundingClientRect().height > 20).map((s) => s.textContent) })))
      assert.ok(tools.length, `no receipt line at ${w}`)
      for (const t of tools) assert.deepEqual([t.over <= 0, t.wrapped], [true, []], `the receipt breaks at ${w}: ${JSON.stringify(t)}`)
      await shot(`9-bar-${w}`)
      for (const open of [async () => { await p.click(pill); await p.waitForSelector('.thinkmenu .levels'); await settle(p, 200) }, models]) {
        await open()
        assert.ok((await menu()).inside, `the menu stays inside ${w} x ${h}`)
        await shot(`9-${open === models ? 'models' : 'menu'}-${w}`)
        await p.keyboard.press('Escape')
      }
      await p.fill('.composer textarea', '')
    }
  }

  // Claude Code is started with the level, and with none when it is left to the tool.
  await size(1440, 900, 1)
  await levels(five)
  for (const [effort, want] of [['max', ['max']], ['', []]]) {
    await set({ effort: { claude: effort } })
    const m = await p.evaluate((work) => window.lb.call('room:create', { name: 'Level', crew: ['claude'], workspace: work }), lab.work)
    writeFileSync(join(lab.temp, 'calls.jsonl'), '')
    await p.evaluate((id) => window.lb.call('room:send', id, 'Say hello', 'plan', false), m.id)
    const runs = () => readFileSync(join(lab.temp, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.name === 'claude' && c.args)
    await until('Claude Code never started', async () => runs().length > 0)
    const { args } = runs()[0]
    assert.deepEqual(args.filter((_, i) => args[i - 1] === '--effort'), want)
  }
  assert.deepEqual(lab.errors ?? [], [])
  console.log('thinking ok')
}
