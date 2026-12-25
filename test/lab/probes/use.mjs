// Setup offers the Agents page's own install and sign in for each tool that is missing or signed out.
// node test/lab/probe.mjs test/lab/probes/use.mjs
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { output } from '../isolated.mjs'
import { display, settle } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  for (const mode of ['dark', 'light']) {
    const dir = join(output, 'peek/use', mode)
    mkdirSync(dir, { recursive: true })
    const shot = async (n) => { await settle(p, 250); await p.screenshot({ path: join(dir, n + '.png') }) }
    await size(1440, 900, 1)
    await display(lab, mode, 'onboard')
    await p.click('.obpage .btn.big')
    await p.waitForSelector('.obpage .btn.big:enabled')
    await shot('1-agents')
    const text = await p.innerText('.obpage')
    assert.doesNotMatch(text, /\$ (curl|npm|irm|iwr)/, 'no command to copy is offered')
    const act = p.locator('.obpage .agentlist .btn.small', { hasText: /^(Install|Sign in)$/ })
    assert.ok(await act.count(), 'a tool that is missing or signed out has a button')
    await act.first().click()
    await p.waitForSelector('.agentsheet[role=dialog]')
    await shot('2-sheet')
    await p.keyboard.press('Escape')
    await p.waitForSelector('.agentsheet[role=dialog]', { state: 'detached' })
    assert.ok(await p.locator('.obpage .btn.big:enabled').count(), 'Continue is still there')
  }
  assert.deepEqual(lab.errors, [])
  console.log('use: ok')
}
