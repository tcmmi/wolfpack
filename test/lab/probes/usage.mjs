// Usage and Savings with the shapes real data takes: a saving below zero, tokens without a price,
// an agent out of its limit, one that reports nothing, and nothing at all.
// node test/lab/probe.mjs test/lab/probes/usage.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { output } from '../isolated.mjs'
import { display, emit, go, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const H = 3600e3

export default async function (lab) {
  const { page: p, size } = lab
  const seen = () => p.locator('.page').innerText()
  const send = async (event, data) => { await emit(lab, event, data); await settle(p, 200) }
  const base = await p.evaluate(() => window.lb.call('ledger'))
  const none = { input: 0, output: 0, cached: 0, cost: 0 }
  const claude = { input: 9_100_000, output: 1_400_000, cached: 512_000_000, cost: 251.77, gross: 2509, premium: 31, saved: 2478, warmed: 0.28, pings: 1.12 }
  const codex = { input: 2_300_000, output: 210_000, cached: 41_000_000, cost: 31.2, gross: 77 }
  const gemini = { input: 420_000, output: 9_000, cached: 0, cost: 0, unpriced: 429_000 }
  const days = base.days.map((d, i, all) => {
    const k = i < all.length - 4 ? 0 : (i - all.length + 5) / 10
    return { ...d, cost: 283 * k, tokens: 566e6 * k, input: 11.8e6 * k, cached: 553e6 * k, output: 1.6e6 * k, unpriced: 0, trimmed: 0, warmed: 0.28 * k, pings: 1.12 * k, saved: 0, gross: 0 }
  })
  const room = Object.keys(base.rooms)[0]
  const real = { ...base, today: { claude: { ...claude, cost: 12.4 }, gemini }, week: { claude, codex, gemini }, days, rooms: { [room]: claude }, spent: { ...base.spent, codex: { until: Date.now() + 2 * H, reason: 'limit' } } }
  const at = Date.now()
  const limits = { claude: { agent: 'claude', at, plan: 'Max 20x', windows: [{ id: '5h', label: '5 hours', used: 0.41, resets: at + 2 * H }, { id: 'week', label: 'Week', used: 0.877, resets: at + 60 * H }] } }
  // Every kind of reading at once: one limit per model, a refused read with numbers of different
  // ages and one from before its window started over, a login that was never read, pay as you go.
  const w = (id, label, used, resets, read) => ({ id, label, used, resets, at: read })
  const every = {
    claude: { agent: 'claude', at, plan: 'Max 5x', stale: true, error: 'Anthropic asked to wait before reading usage again', retry: at + 0.6 * H, extra: { spent: 12.4, cap: 50, currency: 'EUR' }, windows: [w('5h', '5 hours', 0.03, at + 3 * H, at), w('week', 'Week', 0.41, at + 90 * H, at), w('week-fable', 'Week, Fable', 0.9, at + 90 * H, at - 2 * H)] },
    codex: { agent: 'codex', at, plan: 'Plus', credits: { left: 12.5 }, windows: [w('5h', '5 hours', 0.01, at + 4 * H, at), w('week', 'Week', 0.71, at + 100 * H, at), w('5h-gpt-5-3-codex-spark', '5 hours, GPT-5.3-Codex-Spark', 0, undefined, at)] },
    gemini: { agent: 'gemini', at, windows: [], stale: true, error: 'Google asked to wait before reading usage again', retry: at + 0.2 * H },
    grok: { agent: 'grok', at: at - 9 * H, stale: true, error: 'Could not reach xAI', windows: [w('week', 'Week', 0.5, at - 2 * H, at - 9 * H)] },
  }

  for (const mode of ['dark', 'light']) {
    const dir = join(output, 'peek/usage-real', mode)
    mkdirSync(dir, { recursive: true })
    const shot = (name) => p.screenshot({ path: join(dir, name + '.png') })
    const faults = async (what) => {
      await p.evaluate(axe)
      const bad = await p.evaluate(() => window.axe.run(document.querySelector('.page'), { resultTypes: ['violations'] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).slice(0, 3).join(' | ')}`)))
      assert.deepEqual(bad, [], `${mode} ${what}`)
      // Tooltips wait unseen outside their boxes, so they are taken out while this is measured.
      const tips = await p.addStyleTag({ content: '.sv-tip{display:none!important}' })
      const wide = await p.evaluate(() => [...document.querySelectorAll('.page *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0 && !e.closest('.sv-tip,.sv-info,.sv-chart,svg')).map((e) => `${e.className} ${e.textContent.slice(0, 40)}`))
      await tips.evaluate((e) => e.remove())
      assert.deepEqual(wide, [], `${mode} ${what}: text wider than its box`)
    }
    await size(1440, 1700, 1)
    await display(lab, mode)
    await go(lab, 'usage')
    await send('ledger', real); await send('limits', limits)
    let text = await seen()
    for (const has of ['Usage', '97.9%', '12%', 'Claude, week', 'limit not reported', 'Nothing here yet', 'without a price']) assert.ok(text.includes(has), `${has} in\n${text}`)
    assert.ok(!/1060|1070|1120|pool/i.test(text), 'no made up ratings, no Pool')
    assert.match(await p.locator('.allowance', { hasText: 'Codex' }).locator('.state').innerText(), /^Back in \d+h \d{2}m \d{2}s$/, 'an agent out on a limit counts down in its badge')
    await shot('usage'); await faults('usage')
    // Two weeks of spending with a scale, a date under every other bar, and a bar the keyboard reaches that says its day and cost.
    const chart = p.locator('.days .sv-chart')
    assert.equal(await chart.locator('.sv-stack').count(), 14, 'a bar for each of 14 days')
    assert.match(await chart.locator('.sv-grid').innerText(), /\$/, 'the scale is in dollars')
    assert.match(await chart.locator('.sv-bar small').allInnerTexts().then((t) => t.join(' ')), /Today/)
    assert.ok((await chart.locator('.sv-bar small').allInnerTexts()).filter((t) => /\d/.test(t)).length >= 6, 'dates under the bars')
    await chart.locator('.sv-stack').last().focus()
    assert.match(await chart.locator('.sv-stack').last().getAttribute('aria-label'), /^Today: .*\$|^Today: .*¢/, 'the last bar names its cost')
    assert.ok(await chart.locator('.sv-stack').last().locator('.sv-tip').isVisible(), 'focus shows the value')
    assert.deepEqual(await p.locator('.stats > .stat').evaluateAll((l) => l.map((e) => [...e.children].map((c) => c.className.split(' ')[0]).join())), Array(4).fill('stathead,statvalue,statline'), 'Usage figures are the shared figure row')

    await send('ledger', { ...real, spent: {} }); await send('limits', every)
    text = await seen()
    for (const has of ['Claude, Fable week', 'Week, Fable', '10% left', '5 hours, GPT-5.3-Codex-Spark', 'not started', '12.5 credits left', 'Extra usage', '75% left', 'Anthropic asked to wait before reading usage again, next try']) assert.ok(text.includes(has), `${has} in\n${text}`)
    assert.equal(await p.locator('.window', { hasText: 'Fable' }).locator('.wtotal').innerText().then((t) => /^read /.test(t)), true, 'an older number says when it was read')
    if (await p.locator('.allowance', { hasText: 'Grok' }).count()) assert.match(await p.locator('.allowance', { hasText: 'Grok' }).innerText(), /not read[\s\S]*since/, 'nothing is claimed for a window that started over')
    await shot('usage-limits'); await faults('usage with every limit')
    await size(900, 1700, 1); await shot('usage-limits-900'); await faults('every limit at 900'); await size(1440, 1700, 1)
    await go(lab, 'room:' + room); await send('limits', every)
    assert.match(await p.locator('.plansection').innerText(), /Week, Fable[\s\S]*next try/)
    const over = await p.evaluate(() => [...document.querySelectorAll('.planwindows>div')].filter((d) => { const x = [...d.children].map((e) => e.getBoundingClientRect()).filter((r) => r.width); return x.some((r, i) => i && r.left < x[i - 1].right) }).map((d) => d.textContent))
    assert.deepEqual(over, [], 'nothing runs into its neighbour beside the work')
    await size(1440, 1000, 1); await shot('room-limits'); await size(1440, 1700, 1)
    await go(lab, 'usage'); await send('limits', limits)

    await send('ledger', { ...real, arena: { claude: 2, codex: 1 }, ratings: { code: { claude: { r: 1075, n: 3 }, codex: { r: 1055, n: 3 } }, writing: { claude: { r: 1070, n: 1 }, grok: { r: 990, n: 1 } } } })
    text = await seen()
    for (const has of ['+15', '−15', '+10', '−10', 'From the 3 answers']) assert.ok(text.includes(has), `${has} in\n${text}`)
    await shot('usage-picks'); await faults('usage with picks')

    await go(lab, 'savings')
    await send('ledger', real)
    text = await seen()
    for (const has of ['−$0.84', '$0.28 saved, $1.12 spent', 'Keeping rooms warm cost more', 'no price', 'Nothing to shorten']) assert.ok(text.includes(has), `${has} in\n${text}`)
    await shot('savings'); await faults('savings')
    assert.deepEqual(await p.locator('.stats > .stat').evaluateAll((l) => l.map((e) => [...e.children].map((c) => c.className.split(' ')[0]).join().startsWith('stathead,statvalue'))), [true, true, true, true], 'Savings figures are the same row as Usage')
    await size(900, 1700, 1); await shot('savings-900'); await faults('savings at 900')
    await go(lab, 'usage'); await send('ledger', real); await shot('usage-900'); await faults('usage at 900')
    await size(1440, 1700, 1)

    const bare = { ...real, today: {}, week: {}, rooms: {}, spent: {}, days: base.days.map((d) => ({ ...d, ...none, tokens: 0, saved: 0, gross: 0, warmed: 0, trimmed: 0, pings: 0 })) }
    await send('ledger', bare); await send('limits', {})
    assert.match(await seen(), /Nothing used yet/)
    assert.deepEqual(await p.locator('.stat b').allInnerTexts().then((t) => t.slice(2)), ['—\nnot known', '—\nnot known'], 'a figure nobody can give is a dash')
    assert.match(await seen(), /Counted from your first turn[\s\S]*No plan has reported a limit/, 'and its line says why')
    await shot('usage-empty'); await faults('usage empty')
    await go(lab, 'savings'); await send('ledger', bare); await shot('savings-empty'); await faults('savings empty')
  }

  // The shortcut, and a page left open before the update that renamed it.
  await go(lab, 'savings')
  await p.keyboard.press('Control+Shift+U'); await settle(p, 200)
  assert.equal(await p.locator('.page h1').innerText(), 'Usage')
  await p.evaluate(() => localStorage.setItem('lb.resume', JSON.stringify({ name: 'pool' })))
  await p.reload(); await settle(p, 400)
  assert.equal(await p.locator('.page h1').first().innerText(), 'Usage')
  console.log('usage and savings: ok')
}
