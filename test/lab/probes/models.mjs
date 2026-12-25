// Models that turn up: a card in the corner that does not get in the way, one click to use one and
// one to take that back, what a short name already leads to, and the word beside it in the list.
// node test/lab/probe.mjs test/lab/probes/models.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fakeBins } from '../environment.mjs'
import { display, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const crew = ':is([aria-label="Agents in this room"],[title="Agents in this room"],[data-tip="Agents in this room"])'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)

export default async function (lab) {
  const { page: p, size, temp } = lab
  p.setDefaultTimeout(8000)
  const call = (name, ...args) => p.evaluate(([n, a]) => window.lb.call(n, ...a), [name, args])
  const until = async (what, ok, ms = 6000) => { for (const t = Date.now(); ; await wait(30)) { if (await ok()) return; assert.ok(Date.now() - t < ms, what) } }
  const picked = async () => (await call('settings')).models
  const codex = join(temp, 'home', '.codex')
  mkdirSync(codex, { recursive: true })
  const row = (slug, description, priority) => ({ slug, display_name: slug, description, visibility: 'list', priority, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }] })
  const sol = row('gpt-6.2-sol', 'Fast, go-to model for coding and everyday work.', 2), astra = row('gpt-6.3-astra', 'Our most capable and intuitive model.', 1)
  const zen = (id, name, release_date, cost = 0) => ({ id, providerID: 'opencode', name, status: 'active', release_date, cost: { input: cost, output: cost } })
  const opus = (v) => [{ value: 'default', resolvedModel: `claude-opus-5-${v}`, description: 'The default' }, { value: 'opus', resolvedModel: `claude-opus-5-${v}`, displayName: 'Opus', description: `Opus 5.${v} · Most capable for complex work` }]
  const have = (o) => {
    if (o.codex) writeFileSync(join(codex, 'models_cache.json'), JSON.stringify({ models: o.codex }))
    writeFileSync(join(temp, 'models.json'), JSON.stringify({ claude: o.claude, opencode: o.opencode }))
  }
  const card = p.locator('.newmodels'), rows = card.locator('li')
  // All of it in the window, and none of it over the message box.
  const place = () => p.evaluate(() => {
    const r = document.querySelector('.newmodels').getBoundingClientRect(), c = document.querySelector('.composer').getBoundingClientRect()
    return { inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, clear: r.bottom <= c.top || r.top >= c.bottom || r.left >= c.right || r.right <= c.left }
  })

  fakeBins(join(temp, 'bin'), ['opencode'])
  let n = 0
  for (const mode of ['dark', 'light']) {
    const { shot } = records(lab, 'peek/models', mode)
    await size(1440, 900, 1)
    await display(lab, mode)
    await call('settings:set', { models: { codex: 'gpt-6.2-sol' }, connectors: [{ id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run {prompt}', output: 'text' }] })
    await call('agents:refresh')

    // The first look is about learning: nothing in it is new, unless its maker dates it to these days.
    const v = 6 + n * 3, free = n ? `zen-${n}-free` : 'zen-free'
    if (!n) {
      have({ codex: [sol], claude: opus(v), opencode: [zen('big-pickle', 'Big Pickle', '2025-10-17')] })
      assert.equal(await call('models:look'), 0)
      await settle(p)
      assert.equal(await card.count(), 0)
    }

    // Then three at once. A paid one in OpenCode is not told.
    const name = `gpt-6.${3 + n}-astra`
    await p.locator('.composer textarea').first().fill('Draft the invi')
    await p.locator('.composer textarea').first().focus()
    have({ codex: [{ ...astra, slug: name }, sol], claude: opus(v + 1), opencode: [zen('big-pickle', 'Big Pickle', '2025-10-17'), zen(free, 'Quillwork 2 Free', ago(3)), zen(`paid-${n}`, 'Paid', ago(2), 3)] })
    assert.equal(await call('models:look'), 3)
    await card.waitFor()
    assert.equal(await card.locator('header b').innerText(), '3 new models')
    assert.equal(await rows.count(), 3)
    const words = await rows.allInnerTexts()
    assert.ok(words.some((w) => w.includes(`GPT-6.${3 + n} Astra`) && w.includes('Codex · Our most capable and intuitive model.')), words.join('|'))
    assert.ok(words.some((w) => w.includes('Quillwork 2') && /Free/.test(w) && /OpenCode · came out on \d+ \w+/.test(w)), words.join('|'))
    assert.ok(words.some((w) => w.includes(`Opus 5.${v + 1}`) && /In use/.test(w)), 'nothing picked is already the newest Opus')
    assert.match(await card.locator('p').innerText(), /learn from the prompts/)
    assert.equal(await p.evaluate(() => document.activeElement?.tagName), 'TEXTAREA', 'it does not take the keyboard')
    await p.keyboard.type('tation')
    assert.equal(await p.locator('.composer textarea').first().inputValue(), 'Draft the invitation')
    await shot('1-three', 400)
    for (const [w, h, zoom] of [[960, 640, 1], [1440, 900, 1]]) {
      await size(w, h, zoom)
      await settle(p, 200)
      assert.deepEqual(await place(), { inside: true, clear: true }, `three on the start page at ${w} × ${h}`)
      if (w === 960) await shot('1-three-small')
    }
    await p.evaluate(axe + '\n;void 0')
    assert.deepEqual(await p.evaluate(async () => (await window.axe.run('.newmodels', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((x) => x.id + ': ' + x.nodes.map((y) => y.target.join(' ') + ' ' + y.failureSummary).join(', '))), [])

    // One click uses it, the same button takes it back.
    const line = rows.filter({ hasText: 'Astra' })
    await line.locator('button').click()
    await until('Codex does not use it', async () => (await picked()).codex === name)
    assert.match(await line.innerText(), /Codex answers with it from your next message\./)
    assert.equal(await p.evaluate(() => document.activeElement?.textContent), 'Undo', 'the keyboard stays on the button')
    await shot('2-used')
    await line.locator('button').click()
    await until('Undo does not take it back', async () => (await picked()).codex === 'gpt-6.2-sol')
    assert.equal(await line.locator('button').innerText(), 'Use it')
    await line.locator('button').click()

    // In the list to pick from, it is marked, and stays so once the card is closed.
    await card.locator('header button').click()
    await until('the card does not close', async () => !(await card.count()))
    await p.locator(crew).first().click()
    await p.locator('.crewrow').filter({ hasText: 'Codex' }).locator('.modelchip').click()
    await p.locator('.modellist .modelrow', { hasText: 'Astra' }).first().waitFor()
    await settle(p, 300)
    assert.match(await p.locator('.modellist .modelrow', { hasText: `GPT-6.${3 + n} Astra` }).innerText(), /New/)
    await shot('3-picker')
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
    await p.reload()
    await p.waitForSelector('.composer textarea')
    await settle(p, 300)
    assert.equal(await card.count(), 0, 'what was closed comes back')

    // One alone, in a small window and with large type, and gone by itself once it is in use.
    have({ codex: [{ ...astra, slug: `gpt-7${n || ''}` }, { ...astra, slug: name }, sol], claude: opus(v + 1), opencode: [zen('big-pickle', 'Big Pickle', '2025-10-17')] })
    assert.equal(await call('models:look'), 1)
    await card.waitFor()
    assert.equal(await card.locator('header b').innerText(), 'New model')
    await shot('4-one', 400)
    for (const [w, h, zoom, id] of [[960, 640, 1, '5-small'], [1280, 900, 1.5, '6-zoomed']]) {
      await size(w, h, zoom)
      await go(lab, 'room:live')
      await settle(p, 200)
      assert.deepEqual(await place(), { inside: true, clear: true }, `at ${w} × ${h}`)
      await shot(id)
    }
    await size(1440, 900, 1)
    await go(lab, 'new')
    await card.locator('li button').click()
    await p.mouse.move(300, 500)
    await until('it stays although nothing is left to decide', async () => !(await card.count()), 9000)

    // Off in Settings, and asked for by hand.
    await go(lab, 'settings')
    const setting = p.locator('.setting', { has: p.locator('b', { hasText: /^New models$/ }) })
    await setting.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await setting.getByRole('button', { name: 'Look now' }).click()
    await until('it does not say that nothing is new', async () => /No new models/.test(await p.locator('body').innerText()))
    await shot('7-settings', 300)
    await setting.getByRole('switch').click()
    await until('the switch does not turn it off', async () => (await call('settings')).newModels === false)
    assert.equal(await setting.getByRole('button', { name: 'Look now' }).count(), 0)
    await setting.getByRole('switch').click()
    await until('the switch does not turn it on', async () => (await call('settings')).newModels === true)
    n++
  }
  assert.deepEqual(lab.errors, [])
  console.log('models ok')
}
