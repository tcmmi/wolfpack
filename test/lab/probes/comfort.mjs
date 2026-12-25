// Comfort: text size from Settings and from the keys (saved), Reduce motion, and small targets in the
// mode and crew menus. Pictures at the largest and smallest size, dark and light, and at 960 x 640.
// node test/lab/probe.mjs test/lab/probes/comfort.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { display, go, records, settle, sideways } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const targets = async () => (await p.evaluate(axe + '\n;void 0'), p).evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'rule', values: ['target-size'] }, resultTypes: ['violations'] })).violations.flatMap((v) => v.nodes.map((n) => n.target.join(' ') + ' ' + n.failureSummary.split('\n').slice(1).join(' '))))
  const problems = []
  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/comfort', mode)
    const m = await call('room:create', { name: 'Check the entrance', crew: ['claude', 'codex', 'grok'], workspace: lab.work })

    // Small targets in the two menus of the composer.
    for (const [w, h, where] of [[1440, 900, 'new'], [960, 640, 'new'], [1440, 900, 'room:' + m.id], [960, 640, 'room:' + m.id]]) {
      await size(w, h, 1)
      await go(lab, where)
      for (const [name, sel] of [['mode', '.composer button.pill:is([title^="Mode:"],[data-tip^="Mode:"])'], ['crew', '.composer button.pill:is([title="Agents in this room"],[data-tip="Agents in this room"])']]) {
        await p.click(sel)
        await settle(p, 200)
        const bad = await targets()
        if (bad.length) problems.push(`${mode} ${w} ${where} ${name} menu: ${bad.join(' | ')}`)
        if (name === 'crew') {
          // The agents' names read as names, like the rows under them, and every row starts its words at one line.
          const rows = await p.evaluate(() => {
            const look = (e) => { const s = getComputedStyle(e); return `${s.fontSize} ${s.fontWeight} ${s.color}` }
            const menu = document.querySelector('.crewrow').closest('.menu')
            const names = [...menu.querySelectorAll('.crewrow:not(.off) .crewname>span')]
            const foot = [...menu.querySelectorAll('.item:not(.crewrow .item)')]
            return { names: [...new Set(names.map(look))], foot: [...new Set(foot.map((e) => look(e.querySelector('b'))))], lefts: [...new Set([...menu.querySelectorAll('.item .grow')].map((g) => Math.round(g.getBoundingClientRect().left)))] }
          })
          if (rows.names.length !== 1 || rows.names[0] !== rows.foot[0]) problems.push(`${mode} ${w} ${where}: agent names look like ${rows.names}, the rows under them like ${rows.foot}`)
          if (rows.lefts.length !== 1) problems.push(`${mode} ${w} ${where}: the crew menu's words start at ${rows.lefts}`)
        }
        await shot(`menu-${name}-${where.slice(0, 3)}-${w}`)
        await p.keyboard.press('Escape')
      }
    }
    await size(1440, 900, 1)

    // The keys change the size and the main process keeps it.
    await call('size', 100)
    await p.keyboard.press('Control+=')
    await settle(p, 200)
    assert.equal((await call('settings')).textSize, 110, 'Ctrl+= goes one step up and is saved')
    await p.keyboard.press('Control+-')
    await p.keyboard.press('Control+-')
    assert.equal((await call('settings')).textSize, 90, 'Ctrl+- goes down')
    await p.keyboard.press('Control+0')
    await settle(p, 200)
    assert.equal((await call('settings')).textSize, 100, 'Ctrl+0 goes back')
    assert.equal(await p.evaluate(() => window.outerWidth > 0 && Math.round(innerWidth * devicePixelRatio)), 1440, 'normal size is 1440 wide')

    // Sizes: the whole window follows, nothing is pushed sideways.
    for (const [px, h, pct] of [[1440, 900, 200], [1440, 900, 80], [960, 640, 200], [960, 640, 80]]) {
      await size(px, h, 1)
      await call('size', pct)
      await settle(p, 300)
      const css = await p.evaluate(() => innerWidth)
      assert.ok(Math.abs(css - px / (pct / 100)) < 3, `${pct}% shows ${px / (pct / 100)} CSS pixels across, got ${css}`)
      for (const [name, view] of [['room', 'room:' + m.id], ['settings', 'settings'], ['new', 'new']]) {
        await go(lab, view)
        for (const s of await sideways(p)) problems.push(`${mode} ${px}x${h} at ${pct}%, ${name}: ${s}`)
        // The composer's row gives up words until it fits; stuck a step too few, the Send button
        // runs past the box while nothing sideways is flagged. Give it a moment to settle, then
        // it must fit as it stands.
        if (name !== 'settings') {
          let over = 1
          for (let i = 0; i < 8 && over > 1; i++) { over = await p.evaluate(() => { const b = document.querySelector('.cbar'); return b ? b.scrollWidth - b.clientWidth : 0 }); if (over > 1) await settle(p, 250) }
          if (over > 1) problems.push(`${mode} ${px}x${h} at ${pct}%, ${name}: the composer's row runs ${over}px past the box`)
        }
        if (px === 960 || pct === 200 || name === 'settings') await shot(`${name}-${px}-${pct}`)
      }
    }
    await call('size', 100)
    await size(1440, 900, 1)

    // Reduce motion from Settings reaches the page and is kept.
    await go(lab, 'settings')
    await p.click('[aria-label="Reduce motion"]')
    await settle(p, 200)
    assert.equal(await p.evaluate(() => document.documentElement.dataset.still), '1')
    assert.equal((await call('settings')).still, true)
    await p.click('[aria-label="Reduce motion"]')
    await settle(p, 200)
    assert.equal(await p.evaluate(() => document.documentElement.dataset.still), undefined)
    await p.getByRole('combobox', { name: 'Text size' }).click()
    await p.getByRole('option', { name: '150%' }).click()
    await settle(p, 300)
    assert.equal((await call('settings')).textSize, 150, 'Settings picks the size')
    await call('size', 100)
  }
  assert.deepEqual(problems, [])
}
