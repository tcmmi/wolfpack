// Free or paid models, decided by the person, for an agent that sells many makers' models. In
// OpenCode's sheet: a Paid models switch, off at first; the model list offers only the free model then
// and both with it on; turned off again, a paid model picked meanwhile goes back to the default.
// node test/lab/probe.mjs test/lab/probes/paid.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeBins } from '../environment.mjs'
import { display, go, records, settle } from '../navigate.mjs'

const CONNECTORS = [{ id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run {prompt}', output: 'text' }]
const zen = (id, name, cost) => ({ id, providerID: 'opencode', name, status: 'active', release_date: '2025-10-17', cost: { input: cost, output: cost } })

export default async function (lab) {
  const { page: p, size, temp } = lab
  p.setDefaultTimeout(8000)
  const call = (name, ...args) => p.evaluate(([n, a]) => window.lb.call(n, ...a), [name, args])
  const until = async (what, ok, ms = 12000) => { for (const t = Date.now(); ; await p.waitForTimeout(60)) { if (await ok()) return; assert.ok(Date.now() - t < ms, `waited in vain: ${what}`) } }
  fakeBins(join(temp, 'bin'), ['opencode'])
  writeFileSync(join(temp, 'models.json'), JSON.stringify({ opencode: [zen('big-pickle', 'Big Pickle', 0), zen('sonnet-zen', 'Claude Sonnet', 3)] }))
  await call('settings:set', { connectors: CONNECTORS })
  await call('agents:refresh')
  const sheet = p.locator('.agentsheet')
  const toggle = sheet.getByRole('switch', { name: 'Paid models' })
  const offered = async () => {
    await sheet.getByRole('combobox', { name: 'Model' }).click()
    const list = await p.locator('[role=listbox] [role=option]').allInnerTexts()
    await p.keyboard.press('Escape')
    return list.map((t) => t.trim())
  }

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/paid', mode)
    await go(lab, 'agents')
    await settle(p, 400)
    await p.locator('.tray article.seat', { has: p.locator('.cover', { hasText: 'OpenCode' }) }).first().locator('.cover').click()
    await sheet.waitFor()
    await settle(p, 600)
    // Off at first: only what costs nothing.
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    await until('the free list', async () => { const l = await offered(); return l.some((t) => /Pickle/.test(t)) && !l.some((t) => /Sonnet/.test(t)) })
    await shot('1-free-only')
    // On: the paid model too, and it can be picked.
    await toggle.click()
    await until('the paid model offered', async () => (await offered()).some((t) => /Sonnet/.test(t)))
    await sheet.getByRole('combobox', { name: 'Model' }).click()
    await p.locator('[role=listbox] [role=option]', { hasText: 'Sonnet' }).click()
    await until('the paid model saved', async () => (await call('settings')).models['my-opencode'] === 'opencode/sonnet-zen')
    await shot('2-paid-picked')
    // Off again: the paid pick goes back to the default.
    await toggle.click()
    await until('back to the default', async () => !(await call('settings')).models['my-opencode'])
    assert.equal((await call('settings')).paid['my-opencode'], false)
    await p.keyboard.press('Escape')
  }
  assert.deepEqual(lab.errors, [])
  console.log('paid ok')
}
