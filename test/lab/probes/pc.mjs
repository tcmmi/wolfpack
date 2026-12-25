// Agents on this PC, in the real window: the switch, the apps they stay out of, the question before
// the first use and the steps afterwards. Every question is answered with no, so nothing here opens,
// sees or clicks anything on the PC the test runs on.
// node test/lab/probe.mjs test/lab/probes/pc.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  if (!(await call('pc'))) { console.log('pc: this system has no PC control, so there is nothing to look at'); return }
  const until = async (what, ok) => {
    const start = Date.now()
    for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < 20000, what); await new Promise((r) => setTimeout(r, 40)) }
  }
  const act = (name, detail) => ({ t: 'tool', name: `mcp__wolfpack__${name}`, detail, ok: true })
  writeFileSync(join(lab.rooms, 'hands.jsonl'), [
    { kind: 'you', text: 'Put on some late night jazz' },
    { kind: 'say', who: 'claude', text: 'It is playing now: “Blue in Green”, from a late night jazz playlist.', acts: [act('pc_open', 'Spotify'), act('pc_do', 'typed “late night jazz” into “Search”, pressed Enter, clicked “Late Night Jazz”'), act('pc_look', 'Spotify'), act('pc_do', 'clicked “Play”')], usage: { in: 100, out: 20, cached: 0 }, ms: 21000 },
  ].map((e, i) => JSON.stringify({ id: 'x' + i, at: Date.now() - 9e5 + i * 1000, ...e })).join('\n') + '\n')

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/pc', mode)

    // ---- The switch and the list
    await call('settings:set', { pc: undefined })
    await go(lab, 'library')
    await p.click('.tabs button:has-text("Tools")')
    await settle(p, 500)
    const box = p.locator('.group:has(h2:text-is("Built in"))')
    assert.equal(await box.locator('.setting').count(), 3)
    await shot('1-library')
    const add = box.getByLabel('Add an app agents stay out of')
    await add.fill('calculator')
    const offer = box.locator('.offlimits .chip:not(.on)').first()
    await offer.waitFor()
    const name = await offer.innerText()
    await offer.click()
    await until('the app was not kept', async () => (await call('settings')).pc?.never?.some((n) => n.name === name))
    await add.fill('My Diary.exe')
    await box.locator('.offlimits .chip:not(.on)', { hasText: 'My Diary' }).waitFor()
    await add.press('Enter')
    await until('the file was not kept', async () => (await call('settings')).pc?.never?.length === 2)
    assert.deepEqual((await call('settings')).pc.never[1], { exe: 'my diary.exe', name: 'My Diary' })
    await add.fill('zzzz no such app')
    await box.getByText('No other app here is called that.').waitFor()
    await add.fill('')
    await settle(p, 200)
    await shot('2-off-limits')
    await box.getByRole('button', { name: 'Let agents use My Diary again' }).click()
    await until('the file stayed', async () => (await call('settings')).pc?.never?.length === 1)
    await box.getByRole('switch', { name: 'Let agents use this PC' }).click()
    await until('it stayed on', async () => (await call('settings')).pc?.on === false)
    await settle(p, 300)
    assert.equal(await box.locator('.setting').count(), 2)
    assert.equal((await call('settings')).pc.never.length, 1, 'the list outlives the switch')
    await box.getByRole('switch', { name: 'Let agents use this PC' }).click()
    await call('settings:set', { pc: { on: true } })
    await box.getByText('Allowed in every room').waitFor()
    await shot('3-always')
    await box.getByRole('button', { name: 'Ask me again' }).click()
    await until('it still counts everywhere', async () => (await call('settings')).pc?.on === undefined)

    // ---- The question
    const ask = async (access, args, expects) => {
      const m = await call('room:create', { name: 'Music', crew: ['claude'], workspace: lab.work })
      await go(lab, 'room:' + m.id)
      await call('room:send', m.id, `Tools: ${JSON.stringify([args])}`, access, false)
      const card = p.locator('.term.asking')
      await card.waitFor()
      await settle(p, 500)
      assert.match(await card.innerText(), expects)
      await shot(`4-asks-${access}`)
      await card.getByRole('button', { name: 'Don’t allow' }).click()
      await until('the room never settled', async () => { const d = await call('room', m.id); return !d.live.turns.length && d.events.some((e) => e.kind === 'say') })
      const said = (await call('room', m.id)).events.findLast((e) => e.kind === 'say')
      assert.match(said.text, /declined/)
      await settle(p, 500)
      await shot(`5-declined-${access}`)
    }
    await ask('full', { name: 'pc_look', args: {} }, /Use this PC[\s\S]*Claude can then open apps[\s\S]*Esc stops it at any time[\s\S]*Allow in every room/)
    await ask('workspace', { name: 'pc_look', args: {} }, /See which apps are open[\s\S]*Allow every app here/)

    // ---- What it did, in words
    await go(lab, 'room:hands')
    await settle(p, 400)
    const sum = p.locator('.actsum').first()
    assert.match(await sum.innerText(), /Used the PC 4 times/)
    await sum.click()
    await settle(p, 500)
    const words = await p.locator('.room').innerText()
    for (const w of ['Opened Spotify', 'Typed “late night jazz” into “Search”, pressed Enter, clicked “Late Night Jazz”', 'Looked at Spotify', 'Clicked “Play”']) assert.ok(words.replace(/\s+/g, ' ').includes(w), `${w} is missing in: ${words.replace(/\s+/g, ' ').slice(0, 800)}`)
    await shot('6-steps')
  }
  console.log('pc: ok')
}
