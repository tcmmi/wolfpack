// The plan beside the room in the real window: set through a tool it opens the panel, moves while
// the agent works, stays as it stood after a stop, and is full when the work is done.
// node test/lab/probe.mjs test/lab/probes/plan.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  // Codex only got to plan before its limit; Claude carried the plan on.
  const steps = (n) => ['Read the access notes', 'Measure the ramp', 'Update the page'].map((text, i) => ({ text, done: i < n }))
  writeFileSync(join(lab.rooms, 'hands.jsonl'), [
    { kind: 'you', text: 'Is the entrance step-free?' },
    { kind: 'say', who: 'codex', text: '', acts: [], steps: steps(0) },
    { kind: 'wall', from: 'codex', to: 'claude', reason: 'hit its limit' },
    { kind: 'say', who: 'claude', text: 'The notes say yes, but the ramp is not measured yet.', acts: [{ t: 'tool', name: 'mcp__wolfpack__update_plan', detail: '', ok: true }], steps: steps(1) },
  ].map((e, i) => JSON.stringify({ id: 'x' + i, at: Date.now() - 9e5 + i * 1000, ...e })).join('\n') + '\n')
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const rows = () => p.$$eval('.planside .planrow', (els) => els.map((e) => ({ text: e.querySelector('.planstep').innerText, done: e.classList.contains('done') })))
  const count = async () => ((await p.locator('.planside h2 small').count()) ? (await p.innerText('.planside h2 small')).toLowerCase() : '')
  const until = async (what, ok) => {
    const start = Date.now()
    for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < 20000, what); await new Promise((r) => setTimeout(r, 40)) }
  }
  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/plan', mode)
    const room = async (name, text) => {
      const m = await call('room:create', { name, crew: ['claude'], workspace: lab.work })
      await go(lab, 'room:' + m.id)
      await call('room:send', m.id, text, 'full', false)
      return m.id
    }
    const idle = (id) => until('the room never settled', async () => { const d = await call('room', id); return !d.live.turns.length && d.events.some((e) => e.kind === 'say') })

    // Stopped at the second step: the panel holds what was done, and the chat is not littered.
    const a = await room('Opening times', 'PlanWork wait: correct the times')
    await until('the plan never moved', async () => (await count()) === '1 of 3')
    await settle(p, 2600)
    assert.deepEqual((await rows()).map((r) => r.done), [true, false, false])
    assert.match(await p.innerText('.workstep'), /2\/3\s*Correct the opening times/)
    await shot('1-working')
    await call('room:stop', a)
    await idle(a)
    await settle(p, 500)
    assert.equal(await count(), '1 of 3')
    await shot('2-stopped')
    await call('room:send', a, 'PlanWork: go on', 'full', false)
    await until('the plan was never finished', async () => (await count()) === '3 of 3')
    await until('the room never settled', async () => !(await call('room', a)).live.turns.length)
    await settle(p, 1200)
    assert.deepEqual((await rows()).map((r) => r.done), [true, true, true])
    assert.doesNotMatch(await p.innerText('.room'), /update_plan/)
    await shot('3-done')
    // Opened again, it is read from what the room saved.
    await go(lab, 'new')
    await go(lab, 'room:' + a)
    await settle(p, 500)
    assert.equal(await count(), '3 of 3')

    await go(lab, 'room:hands')
    await settle(p, 500)
    assert.equal(await count(), '1 of 3')
    assert.match(await p.innerText('.room'), /set a plan of 3 steps/)
    assert.equal(await p.locator('.actsum').count(), 0, 'keeping the plan is not listed as work')
    await shot('4-taken-over')
  }
  console.log('plan ok')
}
