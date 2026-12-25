// Subagents in the room's side panel, in the real window: while they work their chats stay shut,
// the panel lists each with what it was asked, who sent it, what it does now and how long it has
// run, and a click on one opens its chat beside the room's.
// node test/lab/probe.mjs test/lab/probes/subside.mjs
import assert from 'node:assert/strict'
import { display, go, records, settle } from '../navigate.mjs'

const TASKS = ['Check the six translations', 'Find two print shops near the pier', 'Try the invitation on a phone']

export default async function (lab) {
  const { page: p, size, app } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const env = (vars) => app.evaluate((_, vars) => { for (const [k, v] of Object.entries(vars)) if (v === null) delete process.env[k]; else process.env[k] = v }, vars)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok) => { const start = Date.now(); for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < 30000, what); await pause(40) } }
  const working = async (id) => (await call('room', id)).live.turns.length > 0
  const rows = p.locator('.panel .subside .subsrow')

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    // As a person who never changed the setting.
    await p.evaluate(() => { for (const k of ['lb.beside', 'lb.subagentChats', 'lb.subagentChatsOpen']) localStorage.removeItem(k) })
    const { shot } = records(lab, 'peek/subside', mode)
    await env({ FAKE_WORK: '420' })
    const m = await call('room:create', { name: 'Spring exhibition', crew: ['claude', 'codex'], workspace: lab.work })
    await go(lab, 'room:' + m.id)
    await p.evaluate(() => {
      window.__most = 0
      const look = () => { window.__most = Math.max(window.__most, document.querySelectorAll('.talk').length); window.__watch = requestAnimationFrame(look) }
      look()
    })
    await call('room:send', m.id, 'SendOff 3: check the invitation from every side before it goes to print', 'full', false)

    // At work: listed in the panel, and no chat opened by itself.
    await until('the panel never listed them', async () => (await rows.count()) === 3)
    await until('none of them got to work', async () => (await p.locator('.panel .subside .subsrow.running').count()) > 0)
    await settle(p, 1200)
    assert.equal(await p.locator('.talk').count(), 0, 'no chat opened by itself')
    assert.equal(await p.locator('.panel').count(), 1, 'the panel stays')
    const texts = await rows.allInnerTexts()
    for (const task of TASKS) assert.ok(texts.some((t) => t.includes(task)), `${task} in ${JSON.stringify(texts)}`)
    for (const t of texts) assert.match(t, /\d+\s?s|\d+:\d\d|\d+ ?m/, `a time in ${JSON.stringify(t)}`)
    assert.match(texts.join('\n'), /Claude/, 'who sent them')
    assert.match(await p.locator('.panel .subside h2').innerText(), /at work/)
    await shot('1-at-work')

    // Done: still shut, and each row says how it ended.
    await until('they never finished', async () => !(await working(m.id)))
    await settle(p, 900)
    assert.equal(await p.evaluate(() => { cancelAnimationFrame(window.__watch); return window.__most }), 0, 'no chat opened by itself at any moment')
    assert.equal(await p.locator('.panel .subside .subsrow.running').count(), 0)
    await shot('2-done')

    // A click opens that one's chat beside the room's, and the row says it is open.
    const second = rows.filter({ hasText: TASKS[1] })
    await second.click()
    await until('its chat never opened', async () => (await p.locator('.talk').count()) === 1)
    assert.match(await p.locator('.talk .talkhead').first().innerText(), new RegExp(TASKS[1]))
    // What it said and did, kept from while it worked.
    await until('its chat stayed empty', async () => /Harbour Print/.test(await p.locator('.talk').first().innerText()))
    // Done before it was opened: its entries are there at once, none of them comes in as if new.
    assert.equal(await p.locator('.talk .talkflow .ev:not(.settled)').count(), 0, 'every entry of a finished chat is settled')
    await settle(p, 600)
    // Opening a chat may lay the panel over the conversation; where it is still there, the row is marked.
    if (await p.locator('.panel .subside').count()) assert.equal(await second.getAttribute('aria-pressed'), 'true')
    await shot('3-one-opened')
    await p.keyboard.press('Escape')
    await env({ FAKE_WORK: null })
  }

  // Turned on in Settings, they open by themselves as before.
  await p.evaluate(() => localStorage.setItem('lb.subagentChatsOpen', 'true'))
  await env({ FAKE_WORK: '420' })
  const m = await call('room:create', { name: 'Opt in', crew: ['claude', 'codex'], workspace: lab.work })
  await go(lab, 'room:' + m.id)
  await call('room:send', m.id, 'SendOff 3: check the invitation from every side before it goes to print', 'full', false)
  await until('with the setting on, the chats never opened', async () => (await p.locator('.talk').count()) === 3)
  await until('they never finished', async () => !(await working(m.id)))
  await env({ FAKE_WORK: null })
  await p.evaluate(() => localStorage.removeItem('lb.subagentChatsOpen'))

  assert.deepEqual(lab.errors, [])
  console.log('subside ok')
}
