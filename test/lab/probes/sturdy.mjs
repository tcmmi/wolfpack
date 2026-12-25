// Sturdiness on screen, in both modes: the line on Home after an update, a failed update download with
// Retry, the error log row in Settings, and a page that dies being loaded again with its draft kept.
// node test/lab/probe.mjs test/lab/probes/sturdy.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { output, pause } from '../isolated.mjs'
import { display, emit, go, settle } from '../navigate.mjs'

// The profile starts as if the last run was an older version.
export function seed(f) {
  const file = join(f.data, 'settings.json')
  f.write(file, { ...JSON.parse(readFileSync(file, 'utf8')), seenVersion: '0.0.1' })
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  for (const [mode, w, h] of [['dark', 1440, 900], ['light', 1440, 900], ['dark', 960, 640]]) {
    const dir = join(output, 'peek/sturdy', `${mode}-${w}`)
    mkdirSync(dir, { recursive: true })
    const shot = async (n) => { await settle(p, 250); await p.screenshot({ path: join(dir, n + '.png') }) }
    await size(w, h, 1)
    await p.evaluate(() => localStorage.removeItem('lb.updated'))
    await display(lab, mode)

    // One quiet line on Home, once, in the last round.
    await p.waitForSelector('.updline')
    assert.match(await p.innerText('.updline'), /^Updated to \S+, from 0\.0\.1\./)
    await shot('1-updated-line')
    if (mode === 'dark' && w === 1440) {
      await p.getByRole('button', { name: 'Dismiss' }).click()
      assert.equal(await p.locator('.updline').count(), 0)
      await p.reload(); await p.waitForSelector('.app'); await settle(p, 250)
      assert.equal(await p.locator('.updline').count(), 0, 'stays dismissed')
    }

    // A download that failed says so and offers Retry.
    await emit(lab, 'update', { state: 'error', error: 'net::ERR_CONNECTION_RESET', version: '9.9.9', during: 'download' })
    await p.getByRole('button', { name: 'Retry' }).waitFor()
    assert.match(await p.innerText('.nbanner'), /Wolfpack 9\.9\.9 could not be downloaded\./)
    await shot('2-download-failed')
    // A check that could not reach anyone stays quiet.
    await emit(lab, 'update', { state: 'error', error: 'offline' })
    await p.waitForSelector('.nbanner', { state: 'detached' })
    await emit(lab, 'update', { state: 'none' })

    // Main-process errors reach a file, and Settings has a row to open it.
    await call('error:log', 'probe: something went wrong in the window')
    const log = join(lab.profile, 'errors.log')
    await go(lab, 'settings')
    await p.getByText('Error log', { exact: true }).waitFor()
    await p.getByText('Error log', { exact: true }).scrollIntoViewIfNeeded()
    await shot('3-error-log-row')

    // The page dies: it comes back by itself, says so, and the draft is where it was left. Playwright
    // loses its page when that one crashes, so this is read from the main process, once, in the last round.
    if (mode === 'dark' && w === 960) {
      await go(lab, 'room:live')
      await p.locator('.composer textarea').first().fill('A half written request that must survive')
      await pause(1500)
      const inPage = (code) => lab.app.evaluate(({ BrowserWindow }, code) => BrowserWindow.getAllWindows().at(-1).webContents.executeJavaScript(code), code)
      await lab.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().at(-1).webContents.forcefullyCrashRenderer())
      let said = false
      for (let i = 0; i < 60 && !said; i++) {
        await pause(500)
        said = await inPage("document.body.innerText.includes('stopped and was reloaded')").catch(() => false)
      }
      assert.ok(said, 'the page says it was reloaded')
      await inPage("dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'room', id: 'live' } }))")
      await pause(1500)
      assert.equal(await inPage("document.querySelector('.composer textarea')?.value"), 'A half written request that must survive')
      await pause(400)
      const png = await lab.app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().at(-1).webContents.capturePage()).toPNG().toString('base64'))
      writeFileSync(join(dir, '4-page-back.png'), Buffer.from(png, 'base64'))
      const text = readFileSync(log, 'utf8')
      assert.ok(/something went wrong/.test(text) && /The page stopped/.test(text), text)
    }
  }
  console.log('sturdy ok', lab.errors.length ? lab.errors : '')
}
