// Prompt optimization in the real window: off in Settings and no pill; switched on there, the pill
// shows in a room, off until pressed. A message is then researched first by OpenCode's free model,
// shown as work that can be stopped, and leaves a brief. node test/lab/probe.mjs test/lab/probes/optimize.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeBins } from '../environment.mjs'
import { display, go, records, settle, sideways } from '../navigate.mjs'

const CONNECTORS = [{ id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run --auto -m {model}', output: 'text' }]
export const seed = (f) => { f.env.FAKE_SCRIPT = 'research-slow' }

export default async function (lab) {
  const { page: p, size, temp, work } = lab
  p.setDefaultTimeout(10000)
  const call = (name, ...args) => p.evaluate(([n, a]) => window.lb.call(n, ...a), [name, args])
  fakeBins(join(temp, 'bin'), ['opencode'])
  writeFileSync(join(temp, 'models.json'), JSON.stringify({ opencode: [{ id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle', status: 'active', release_date: '2025-10-17', cost: { input: 0, output: 0 } }] }))
  await call('settings:set', { connectors: CONNECTORS })
  await call('agents:refresh')

  for (const mode of ['dark', 'light']) {
    const { shot } = records(lab, 'peek/optimize', mode)
    await size(1440, 900, 1)
    await display(lab, mode)
    await call('settings:set', { promptOpt: { on: false } })
    const room = (await call('room:create', { crew: ['claude', 'my-opencode'], workspace: work })).id
    await go(lab, `room:${room}`)
    assert.equal(await p.locator('.composer .pill.optimize').count(), 0, 'off in Settings: no pill')

    await go(lab, 'settings')
    const toggle = p.getByRole('switch', { name: 'Prompt optimization' })
    await toggle.scrollIntoViewIfNeeded()
    assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'off unless turned on')
    await toggle.click()
    await settle(p, 200)
    await shot('1-settings')

    await go(lab, `room:${room}`)
    const pill = p.locator('.composer .pill.optimize')
    assert.equal(await pill.getAttribute('aria-pressed'), 'false', 'off for each room until pressed')
    await pill.click()
    await p.waitForSelector('.composer .pill.optimize[aria-pressed="true"]')
    await p.fill('.composer textarea', 'Fix the login redirect')
    await p.locator('.composer textarea').press('Enter')
    await p.getByText('is researching your message first').first().waitFor()
    await p.waitForSelector('.composer .send.stop')
    await shot('2-researching')
    await p.locator('.optbrief').waitFor({ timeout: 20000 })
    await p.getByText('redirectAfterLogin').first().waitFor()
    await settle(p, 800)
    await shot('3-brief')
    await size(960, 640, 1)
    await settle(p, 300)
    assert.deepEqual(await sideways(p), [], 'nothing scrolls sideways in a small window')
    await shot('4-brief-small')
    await call('room:stop', room)
  }
  assert.deepEqual(lab.errors, [])
  console.log('optimize ok')
}
