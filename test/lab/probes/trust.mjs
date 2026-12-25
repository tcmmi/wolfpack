// Errors and trust on screen, in both modes: the line for a missing checkpoint, the Rewind confirmation,
// the question after a failed turn, Cut short with its mode, a live turn's silence, the saving bar,
// the damaged-file notice, rows that point to Agents, list-price costs and a skipped flow run.
// node test/lab/probe.mjs test/lab/probes/trust.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { output } from '../isolated.mjs'
import { display, emit, go, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const now = Date.now()
  for (const [mode, w, h] of [['dark', 1440, 900], ['light', 1440, 900], ['dark', 960, 640]]) {
    const dir = join(output, 'peek/trust', `${mode}-${w}`)
    mkdirSync(dir, { recursive: true })
    const shot = async (n) => { await settle(p, 250); await p.screenshot({ path: join(dir, n + '.png') }) }
    await size(w, h, 1)
    await display(lab, mode)
    await go(lab, 'room:live')
    const { meta, events } = await call('room', 'live')
    const first = events.find((e) => e.kind === 'you')
    const room = (e) => emit(lab, 'room:event', { room: 'live', event: { at: now, ...e } })

    // Finding 1: one message was checkpointed, a second was not.
    await room({ id: 'nm1', kind: 'you', text: 'Now translate the invitation into German.' })
    await emit(lab, 'room:meta', { ...meta, checkpoints: [{ ref: 'abc', event: first.id, at: now }], unsaved: [{ event: 'nm1', why: 'git was not found on this computer' }] })
    await p.waitForSelector('.nocheck')
    assert.match(await p.innerText('.nocheck'), /No checkpoint for this message: git was not found/)
    await shot('1-no-checkpoint')
    await p.hover(`[data-id="${first.id}"]`)
    await p.locator(`[data-id="${first.id}"] .rewind button`, { hasText: 'Rewind' }).first().click()
    await settle(p, 250)
    assert.match(await p.innerText(`[data-id="${first.id}"] .rewind`), /Stops the running agent/)
    await shot('2-rewind-confirm')
    await p.mouse.move(5, 5)

    // Finding 4: Claude lost its connection; nobody outside the room was called.
    await room({ id: 'w1', kind: 'wall', from: 'claude', to: '', reason: 'Error: connect ECONNRESET 160.79.104.10:443', held: true, access: 'workspace' })
    await room({ id: 'd1', kind: 'decide', text: 'Claude lost its connection. Try again, or hand it to someone else? Grok is not in this room. It runs on your API key, paid per token.', options: [
      { label: 'Try again with Claude', action: { type: 'ask', who: 'claude', text: 'x' } },
      { label: 'Let Grok take over', action: { type: 'ask', who: 'grok', text: 'x' } },
      { label: 'Leave it', action: { type: 'accept' } }] })
    await p.waitForSelector('.stopcard')
    assert.match(await p.innerText('.stopcard'), /Nobody else was called/)
    // The choice waits on the person like a question does: the same amber edge and heading as a question card.
    const asks = await p.evaluate(() => {
      const d = document.querySelector('.decide'), q = document.createElement('section')
      q.className = 'question'
      q.innerHTML = '<span class="qwho">Claude asks</span>'
      d.parentElement.append(q)
      const look = (e) => { const s = getComputedStyle(e); return [s.fontSize, s.fontWeight, s.fontFamily, s.color] }
      const out = { edge: [getComputedStyle(d).boxShadow, getComputedStyle(q).boxShadow], head: [look(d.querySelector('.qwho, span')), look(q.firstChild)], words: d.querySelector('span').textContent }
      q.remove()
      return out
    })
    assert.equal(asks.edge[0], asks.edge[1], `${mode}: the decision card has no request edge`)
    assert.deepEqual(asks.head[0], asks.head[1], `${mode}: the decision card's heading does not read as a request`)
    assert.equal(asks.words, 'Needs you')
    await shot('3-fallback-question')

    // Findings 6: stops that are not bugs point to Agents.
    await room({ id: 'w2', kind: 'wall', from: 'grok', to: '', reason: 'Grok is not installed on this computer', access: 'workspace' })
    await room({ id: 'w3', kind: 'wall', from: 'codex', to: 'claude', reason: 'Not logged in · Please run /login' })
    await p.getByRole('button', { name: 'Open Agents' }).waitFor()
    await p.getByRole('button', { name: 'Sign in again' }).waitFor()
    assert.equal(await p.locator('.reportbtn').count(), 0, 'no Report this on either')
    await p.getByRole('button', { name: 'Sign in again' }).scrollIntoViewIfNeeded()
    await shot('4-agents-fix')

    // Finding 5: Cut short names the mode the turn ran in.
    await emit(lab, 'room:meta', { ...meta, cut: { who: 'claude', at: now - 60e3, access: 'full', how: 'crashed' } })
    await p.waitForSelector('.cutshort')
    assert.match(await p.innerText('.cutshort'), /running in Full access/)
    await shot('6-cut-short')
    await emit(lab, 'room:meta', { ...meta, cut: undefined })

    await go(lab, 'room:blank')
    // Finding 3: a live turn that has been quiet.
    const turn = { id: 'lt', who: 'claude', kind: 'say', started: now - 14 * 60e3, heard: now - 6 * 60e3, text: 'Building the invitation now.', acts: [], now: 'npm run build', nowAt: now - 7 * 60e3, silent: true }
    await emit(lab, 'room:live', { room: 'blank', live: { turns: [turn], runs: [], queued: [], waiting: false, active: 'claude', doing: 'Claude is running npm run build', warm: {} } })
    await p.waitForSelector('.stillwait')
    assert.match(await p.innerText('.stillwait'), /Still waiting on Claude/)
    assert.match(await p.innerText('.workline'), /working 14 min, last output 6 min ago/)
    await shot('5-still-waiting')
    await emit(lab, 'room:live', { room: 'blank', live: { turns: [], runs: [], queued: [], waiting: false, active: null, doing: '', warm: {} } })

    // Findings 2 and 9: saving fails; a damaged file was set aside.
    await emit(lab, 'trouble', { saving: { why: 'the disk is full', list: false, rooms: ['live'], files: 1 }, aside: [{ what: 'room list', moved: 'C:\\Users\\sam\\AppData\\Roaming\\Wolfpack\\data\\rooms.json.unreadable-1766500000000', restored: 'backup', backupAt: now - 3600e3, at: now }] })
    await p.waitForSelector('.troublebar')
    assert.match(await p.innerText('.troublebar'), /Retry/)
    assert.match(await p.innerText('.troublebar'), /restored the room list from the backup of \d\d:\d\d/)
    // Work about to be lost reads as a failure, red with its sign and words; the damaged file as a request,
    // amber. The view under the bar gives up the bar's height, so the message box stays in the window.
    const bar = await p.evaluate(() => {
      const tone = (v) => { const i = document.createElement('i'); i.style.color = `var(${v})`; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c }
      const [lost, damaged] = document.querySelectorAll('.troublebar .trouble')
      const edge = (e) => getComputedStyle(e).boxShadow
      return { lost: edge(lost).startsWith(tone('--bad')), sign: !!lost.querySelector('svg') && getComputedStyle(lost.querySelector('svg')).color === tone('--bad'), words: lost.querySelector('b')?.textContent,
        damaged: edge(damaged).startsWith(tone('--warn')), box: document.querySelector('.composer').getBoundingClientRect().bottom <= innerHeight }
    })
    assert.deepEqual(bar, { lost: true, sign: true, words: 'Wolfpack cannot save this room', damaged: true, box: true }, `${mode} ${w}: the saving bar`)
    await p.evaluate(axe + '\n;void 0')
    assert.deepEqual(await p.evaluate(async () => (await window.axe.run('.troublebar', { runOnly: ['wcag2aa'] })).violations.map((v) => v.id)), [], `${mode} ${w}: the saving bar breaks a rule`)
    await shot('7-trouble-bar')
    await emit(lab, 'trouble', { aside: [] })

    // Finding 7: a subscription's figure is list price in words.
    await go(lab, 'room:exhibition')
    await p.waitForSelector('.msgtools')
    assert.match(await p.locator('.msgtools').allInnerTexts().then((t) => t.join(' ')), /worth \d+¢|worth \$[\d.]+ at API prices/)
    await shot('8-list-price')

    // Finding 8: a flow whose run the computer missed.
    const flows = await call('flows')
    await go(lab, 'flows')
    await emit(lab, 'flows', { running: flows.running, flows: flows.flows.map((f, i) => (i ? f : { ...f, runs: [], skipped: [{ at: now - 30 * 3600e3, why: 'the computer was off' }] })) })
    await p.waitForSelector('text=the computer was off')
    await shot('9-flow-skipped')
  }
}
