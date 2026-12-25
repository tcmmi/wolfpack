// Questions, claim checks and plan limits in the real window, in both modes.
// node test/lab/probe.mjs test/lab/probes/needs.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { output } from '../isolated.mjs'
import { display, emit, go, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const events = (id) => call('room', id).then((d) => d.events)
  const send = async (t) => { await p.fill('.composer textarea', t); await p.locator('.composer textarea').press('Enter') }
  const idle = async (id) => { for (let i = 0; i < 100; i++) { const { live } = await call('room', id); if (!live.turns.length && !live.runs.length && !live.queued.length && !live.active) return; await wait(100) } throw new Error('never idle') }
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  const day = 86400e3, now = Date.now()
  const limits = {
    claude: { agent: 'claude', plan: 'Max 20x', at: now, page: 'https://claude.ai/settings/usage', bonus: { times: 2, until: now + 12 * day, url: 'https://support.claude.com/' }, resets: { left: 1, until: now + 2.6 * day }, windows: [{ id: '5h', label: '5 hours', used: 0.42, resets: now + 2 * 3600e3 }, { id: 'week', label: 'Week', used: 0.71, resets: now + 3 * day }, { id: 'week-opus', label: 'Week, Opus', used: 0.9, resets: now + 3 * day }] },
    codex: { agent: 'codex', plan: 'Pro', at: now, page: 'https://chatgpt.com/settings/usage', resets: { left: 2, until: now + 20 * day }, windows: [{ id: '5h', label: '5 hours', used: 0.05, resets: now + 4 * 3600e3 }, { id: 'week', label: 'Week', used: 0.3, resets: now + 5 * day }] },
  }
  for (const mode of ['dark', 'light']) {
    const dir = join(output, 'peek/needs', mode)
    mkdirSync(dir, { recursive: true })
    const shot = async (n) => { await settle(p, 250); await p.screenshot({ path: join(dir, n + '.png') }) }
    await size(1440, 900, 1)
    await display(lab, mode)

    // Claude asks in the middle of its turn. The card shows where it asked, and picking answers it.
    await go(lab, 'room:live')
    await emit(lab, 'limits', limits)
    await send('AskMe: build the login')
    await p.waitForSelector('.question.held')
    await shot('1-asked')
    await clean('.question', 'the question')
    assert.match(await p.getAttribute('.composer textarea', 'placeholder'), /Claude is waiting for your answer/)
    assert.match(await p.innerText('.panelhead'), /Waiting for your answer/)
    assert.ok(!/Ask person/.test(await p.innerText('.room')), 'no tool names')
    await p.fill('.composer textarea', 'Redis, we run it already')
    assert.equal(await p.locator('.sendnow').count(), 0)
    await shot('2-typed')
    await p.fill('.composer textarea', '')
    await p.click('.qopts button >> nth=1')
    await idle('live')
    assert.match((await events('live')).findLast((e) => e.kind === 'say').text, /answered: Postgres$/)
    await p.waitForSelector('.question.answered')
    await shot('3-answered')

    // A question from another room, answered on the Needs you page in the person's own words.
    await send('AskMe: and the signup')
    await p.waitForSelector('.question.held')
    await go(lab, 'waiting')
    await p.waitForSelector('.asksrow .question')
    await shot('4-needs-you')
    await clean('.page', 'the Needs you page')
    await p.fill('.asksrow .qown input', 'Ask me again tomorrow')
    await p.click('.asksrow .qown button')
    await idle('live')
    assert.match((await events('live')).findLast((e) => e.kind === 'say').text, /answered: Ask me again tomorrow$/)
    assert.equal(await p.locator('.asksrow .question').count(), 0)

    // An unproved claim is a quiet line with a way to check it, and the room needs nobody.
    await go(lab, 'room:live')
    await send('Look into it')
    await p.waitForSelector('.proof .checkacts')
    await idle('live')
    await shot('5-claim')
    assert.equal((await call('inbox')).some((w) => w.room === 'live'), false)
    await clean('.proof', 'the claim')
    await p.click('.checkacts button:text-is("Dismiss")')
    await p.waitForSelector('.checkacts', { state: 'detached' })

    // The limits beside the work.
    await emit(lab, 'limits', limits)
    await p.waitForSelector('.plansection .resetticket')
    await p.locator('.plansection').scrollIntoViewIfNeeded()
    await shot('6-limits')
    await clean('.plansection', 'the plan limits')
    // Green marks a verified result only: neither the free-reset ticket nor the usage bonus wears it.
    const greens = await p.evaluate(() => { const i = document.createElement('i'); i.style.color = 'var(--okay)'; document.body.append(i); const g = getComputedStyle(i).color; i.remove(); return [...document.querySelectorAll('.plansection .resetticket, .plansection .resetticket *, .plansection .planbonus, .plansection .planbonus *')].filter((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor, getComputedStyle(e).boxShadow].some((c) => c.includes(g.replace(/^rgb\(|\)$/g, '')))).map((e) => e.className || e.tagName) })
    assert.deepEqual(greens, [], `${mode}: green on what is not a verified result`)
    const cut = await p.evaluate(() => [...document.querySelectorAll('.plansection *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).display !== 'contents').map((e) => e.className || e.tagName))
    assert.deepEqual(cut.filter((c) => c !== 'meter'), [], 'nothing is cut off in the panel')
    // The login did not tell, but the bonus comes with a reset: it is offered as something to check.
    await emit(lab, 'limits', { claude: { ...limits.claude, resets: undefined, claim: { until: now + 2.6 * day } } })
    await settle(p, 200)
    assert.match(await p.innerText('.plansection .resetticket'), /A free reset to claim[\s\S]*Check/)
    await emit(lab, 'limits', { claude: { ...limits.claude, resets: { left: 0 }, bonus: undefined, refilled: now - 60e3 } })
    await settle(p, 200)
    assert.equal(await p.locator('.plansection .resetticket').count(), 0)
    assert.match(await p.innerText('.plansection'), /Limits refilled at/)
    await emit(lab, 'limits', limits)
    await go(lab, 'usage')
    await emit(lab, 'limits', limits)
    await shot('7-usage')
    // A room stopped by a limit offers the reset that would let it go on.
    await go(lab, 'room:limit')
    await emit(lab, 'limits', { ...limits, claude: { ...limits.claude, resets: undefined, claim: { until: now + 2.6 * day } } })
    await p.waitForSelector('.stopped.limit .resetticket')
    await shot('9-stopped')
    await size(960, 640, 1)
    await go(lab, 'room:live')
    await send('AskMe: once more')
    await p.waitForSelector('.question.held')
    await shot('8-small')
    await p.locator('.composer .send.stop').click()
    await idle('live')
    assert.equal((await events('live')).findLast((e) => e.kind === 'chose').how, 'stopped')
  }
  assert.deepEqual(lab.errors, [])
  console.log('needs ok')
}
