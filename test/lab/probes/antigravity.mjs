// Antigravity on the Agents page: signing in with Google, signed in, on a key, and not installed.
// node test/lab/probe.mjs test/lab/probes/antigravity.mjs
import assert from 'node:assert/strict'
import { renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

export default async function (lab) {
  const { page, size } = lab
  const call = (...a) => page.evaluate((a) => window.lb.call(...a), a)
  const row = page.locator('.agentsheet')
  const seat = page.locator('.seat .cover').filter({ hasText: 'Antigravity' })
  const open = async () => { await seat.click(); await row.waitFor(); await settle(page, 400) }
  const close = async () => { await page.keyboard.press('Escape'); await row.waitFor({ state: 'detached' }) }
  const button = (name) => row.getByRole('button', { name, exact: true })
  const until = async (ask, what) => { for (let n = 0; n < 100; n++) { if (await ask()) return; await page.waitForTimeout(80) } throw new Error(`waited in vain: ${what}`) }
  for (const mode of ['dark', 'light']) {
    const { shot } = records(lab, 'peek/antigravity', mode)
    rmSync(join(lab.temp, 'agy.json'), { force: true })
    await size(1440, 900, 1)
    await display(lab, mode, 'agents')
    await call('settings:set', { antigravity: 'login' })
    await call('agents:refresh').catch(() => {})
    await go(lab, 'agents')
    await open()
    assert.equal(await row.getByRole('radio', { name: 'Google account' }).getAttribute('aria-checked'), 'true')
    await shot('1-not-signed-in')

    // The stand-in signs in by itself after two seconds, as a person would in the browser.
    await button('Sign in with Google').click()
    await until(() => row.locator('.signing').count(), 'the sign in')
    await settle(page, 300)
    await shot('2-signing-in')
    await until(async () => /mara@northpier/.test(await row.innerText()), 'the account')
    await until(() => button('Use another account').count(), 'the button for another account')
    await settle(page, 500)
    assert.equal(await row.locator('.signing').count(), 0)
    await shot('3-signed-in')

    await row.getByRole('radio', { name: 'Gemini API key' }).click()
    await until(() => row.locator('input[type=password]').count(), 'the field for the key')
    await settle(page, 500)
    assert.deepEqual((await call('settings')).antigravity, 'key')
    await shot('4-key')
    await size(960, 640, 1)
    await settle(page, 300)
    await shot('5-key-small')
    await size(1440, 900, 1)
    await close()

    // Not on this computer: it leaves the tray, and the sheet for adding it offers the way there.
    const [from, to] = ['agy.cmd', 'agy.off'].map((f) => join(lab.temp, 'bin', f))
    if (process.platform === 'win32') {
      renameSync(from, to)
      await call('agents:refresh').catch(() => {})
      await settle(page, 500)
      assert.equal(await seat.count(), 0)
      await page.locator('.addaccount').click()
      await row.locator('.cover', { hasText: 'Antigravity' }).click()
      await until(async () => /Antigravity is not on this computer yet/.test(await row.innerText()), 'the way to install it')
      await settle(page, 300)
      await shot('6-not-installed')
      await close()
      renameSync(to, from)
    }
  }
}
