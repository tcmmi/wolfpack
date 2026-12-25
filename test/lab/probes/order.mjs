// Everything a turn holds stands where it happened: searches and other steps between the words
// they came between, help where it was asked for, new text always below. Watched while it runs,
// then again once it is saved and after the room is opened anew.
// node test/lab/probe.mjs test/lab/probes/order.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

// What the chat shows for the newest message of the person, top to bottom: words by their first
// two, steps by their line, help by who gives it.
const look = () => {
  const rows = [...document.querySelectorAll('.transcript .column > *')]
  const from = rows.findLastIndex((r) => r.matches('.mine'))
  const out = []
  for (const row of rows.slice(from + 1)) {
    if (row.matches('.hands')) { out.push(`[${row.querySelector('.name').textContent}]`); continue }
    if (row.matches('.joinline')) { out.push(/stepped out/.test(row.textContent) ? '[out]' : '[in]'); continue }
    for (const el of row.querySelectorAll(':scope > .evbody > .rich > *, :scope > .evbody > .trail > *')) {
      out.push(el.closest('.rich') ? el.textContent.split(' ').slice(0, 2).join(' ') : (el.querySelector('.actsum') ?? el).textContent.replace(/\s+/g, ' ').trim())
    }
  }
  return out
}
const SEARCHES = ['agent skills directory api', 'SKILL.md marketplace without a key', 'where agents keep shared skills'].map((q) => `Searched the web for${q}`)
const FIRST = ['I will', ...SEARCHES, 'Readhttps://example.org/docs/api', 'Three directories', 'Searched the code, read 2 files']
const REST = ['Only one', 'Changed a file, ran 2 commands1 failed', 'Skills from']

export default async function (lab) {
  const { page: p, size, app } = lab
  p.setDefaultTimeout(8000)
  const t = Date.now()
  // A room from before steps were kept with their place: all of them after the words.
  writeFileSync(join(lab.rooms, 'code.jsonl'), [
    { kind: 'you', text: 'Where do skills come from?' },
    { kind: 'say', who: 'claude', text: 'I looked at the directories.\n\nThree answer without a key.', acts: [
      { t: 'cmd', command: 'npm test', exit: 0, out: 'ok' }, { t: 'tool', name: 'web_search', detail: 'agent skills', ok: true }, { t: 'edit', path: 'src/a.ts', change: 'edit' }, { t: 'tool', name: 'web_search', detail: 'skill audits', ok: true }] },
  ].map((e, i) => JSON.stringify({ id: 'o' + i, at: t - 9e5 + i * 1000, ...e })).join('\n') + '\n')
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const env = (vars) => app.evaluate((_, vars) => { for (const [k, v] of Object.entries(vars)) if (v === null) delete process.env[k]; else process.env[k] = v }, vars)
  const until = async (what, ok) => { const start = Date.now(); for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < 30000, what); await new Promise((r) => setTimeout(r, 40)) } }
  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/order', mode)
    const room = async (name, crew, text, arena = false) => {
      const m = await call('room:create', { name, crew, workspace: lab.work })
      await go(lab, 'room:' + m.id)
      await call('room:send', m.id, text, 'full', arena)
      return m.id
    }
    const done = (id) => until('the room never settled', async () => { const d = await call('room', id); return !d.live.turns.length && d.events.some((e) => e.kind === 'say' && e.who === 'claude') && d })

    // At a pace a person can follow. Whatever is shown stays where it is: the list only ever gets
    // longer at its end, a line only takes in more of its own kind, and nothing is typed twice.
    await env({ FAKE_WORK: '260', FAKE_WORD: '14' })
    await p.evaluate((src) => {
      const look = eval(`(${src})`)
      window.__order = []
      const step = () => {
        const words = [...document.querySelectorAll('.transcript .ev:not(.hands) > .evbody > .rich')].map((el) => el.textContent.length)
        const now = { list: look(), words }
        const last = window.__order.at(-1)
        if (JSON.stringify(last) !== JSON.stringify(now)) window.__order.push(now)
        window.__watching = requestAnimationFrame(step)
      }
      step()
    }, look.toString())
    const a = await room('Order', ['claude', 'grok'], 'OrderWork help: find where skills come from')
    await until('the first search never showed', () => p.evaluate(() => document.querySelectorAll('.did').length >= 2))
    await shot('1-searching')
    assert.equal(await p.evaluate(() => { const rows = [...document.querySelectorAll('.turn.live > .evbody > *')]; return rows.at(-1).className.includes('workpair') }), true, 'what it is doing now stands last')
    await until('Grok never joined', () => p.locator('.hands').count())
    await until('the words after the help never came', () => p.evaluate(() => /Only one/.test(document.querySelector('.transcript').innerText)))
    await shot('2-after-help')
    await done(a)
    await settle(p, 900)
    const seen = await p.evaluate(() => { cancelAnimationFrame(window.__watching); return window.__order })
    const whole = [...FIRST, '[Grok]', ...REST]
    assert.deepEqual(await p.evaluate(look), whole)
    const kind = (s) => (/^\[/.test(s) ? s : /^Searched the web/.test(s) ? 'search' : /^(Read|Searched the code|Changed|Ran)/.test(s) ? 'steps' : 'words')
    let before = []
    for (const { list } of seen.filter((s) => s.list.length)) {
      assert.ok(list.length >= before.length && before.every((x, i) => kind(x) === kind(list[i])), `something moved or went: ${JSON.stringify(before)} -> ${JSON.stringify(list)}`)
      before = list
    }
    for (let i = 1; i < seen.length; i++) {
      const [was, now] = [seen[i - 1].words, seen[i].words]
      if (seen[i - 1].list.length) assert.ok(was.every((n, k) => (now[k] ?? 0) >= n), `text was typed again: ${was} -> ${now}`)
    }
    assert.ok(seen.some((s) => s.list.length === 2 && s.list[1] === SEARCHES[0]), 'the first search showed as soon as it was done')
    await shot('3-done')
    // Opened anew, and with a line of steps open.
    await go(lab, 'room:exhibition')
    await go(lab, 'room:' + a)
    await settle(p, 500)
    assert.deepEqual(await p.evaluate(look), whole, 'the same after it is opened again')
    await p.locator('.actsum').last().click()
    await settle(p, 400)
    assert.deepEqual(await p.$$eval('.actlist .did', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' '))), ['Changedsrc/commands.ts', 'Rannpm test -- commandsexit 1', 'Changedsrc/commands.ts', 'Rannpm test -- commands'])
    await shot('4-steps-open')

    // Stopped at its last command: what it did stays in order.
    const b = await room('Stopped', ['claude'], 'OrderWork wait: skills')
    await until('it never got to the last command', async () => (await call('room', b)).live.turns[0]?.acts.length >= 10)
    await settle(p, 500)
    await shot('5-live')
    await call('room:stop', b)
    await until('it never stopped', async () => !(await call('room', b)).live.turns.length)
    await settle(p, 500)
    assert.deepEqual(await p.evaluate(look), [...FIRST, 'Only one', 'Changed a file, ran a command1 failed'])
    await env({ FAKE_WORK: null, FAKE_WORD: null })

    // Someone brought in: their report stands between joining and stepping out.
    const c = await room('Bring', ['claude', 'grok'], 'Bring: the launch post')
    await done(c)
    await settle(p, 600)
    assert.deepEqual(await p.evaluate(look), ['[in]', 'Done: drafted', '[out]', 'Grok reported:'])
    await shot('6-brought-in')

    const d = await room('Side by side', ['claude', 'grok'], 'OrderWork: skills', true)
    await done(d)
    await settle(p, 600)
    assert.deepEqual(await p.$$eval('.arenacol:first-child > .rich, .arenacol:first-child > .trail', (els) => els.map((e) => e.className)), ['rich', 'trail', 'rich', 'trail', 'rich', 'trail', 'rich'])
    await shot('7-side-by-side')

    await go(lab, 'room:code')
    await settle(p, 500)
    assert.deepEqual(await p.evaluate(look), ['I looked', 'Three answer', 'Searched the web foragent skills', 'Searched the web forskill audits', 'Ran a command, changed a file'], 'an older room reads as it did')
    await shot('8-older-room')
    await size(560, 780, 1)
    await go(lab, 'room:' + a)
    await settle(p, 500)
    assert.equal(await p.evaluate(() => { const c = document.querySelector('.transcript'); return c.scrollWidth <= c.clientWidth + 1 }), true, 'nothing runs out of a narrow window')
    await shot('9-narrow')
  }
  console.log('order ok')
}
