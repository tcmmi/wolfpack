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

    // The version row: one button for whatever comes next, and it does that.
    const row = p.locator('#set-updates .setting').first(), button = row.locator('.btn')
    assert.equal((await call('update')).state, 'source')
    await emit(lab, 'update', { state: 'source' })
    assert.equal(await button.count(), 0, 'no button that could not do anything')
    // The lab turns these calls down and notes them.
    const asked = () => lab.app.evaluate(() => global.lab.blocked.filter((c) => c.startsWith('update:')))
    const first = (await asked()).length
    await row.scrollIntoViewIfNeeded()
    const rooms = await call('rooms'), work = (busy) => emit(lab, 'rooms', rooms.map((r, i) => ({ ...r, busy: busy && !i })))
    await work(false)
    for (const [name, state, line, label, does] of [
      ['idle', { state: 'idle' }, /whether a new version is out/, 'Check for updates', 'update:check'],
      ['checking', { state: 'checking' }, /Looking/, 'Checking'],
      ['newest', { state: 'none', at: Date.now() }, /newest version\. Checked at \d\d:\d\d\./, 'Check for updates', 'update:check'],
      ['available', { state: 'available', version: '9.9.9' }, /9\.9\.9 is out/, 'Download', 'update:download'],
      ['downloading', { state: 'downloading', version: '9.9.9', progress: 0.4 }, /9\.9\.9, 40%/, 'Downloading'],
      ['manual', { state: 'manual', version: '9.9.9', url: 'https://example.com' }, /could not update itself/, 'Open download page', null],
      ['offline', { state: 'error', error: 'offline' }, /internet connection/, 'Try again', 'update:check'],
      ['failed', { state: 'error', error: 'offline', version: '9.9.9', during: 'download' }, /9\.9\.9 could not be downloaded/, 'Try again', 'update:check'],
    ]) {
      await emit(lab, 'update', state)
      await row.getByRole('button', { name: label, exact: true }).waitFor()
      assert.match(await row.innerText(), line, name)
      assert.ok(await row.evaluate((el) => el.scrollWidth <= el.clientWidth && [...el.children].every((c) => c.getBoundingClientRect().right <= el.getBoundingClientRect().right)), `${name} fits`)
      await shot(`5-update-${name}`)
      if (does === null) continue
      const before = (await asked()).length
      await button.focus(); await p.keyboard.press('Enter')
      await pause(60)
      assert.deepEqual((await asked()).slice(before), does ? [does] : [], name)
    }
    // "Later" is about that version, whatever is looked up in between.
    await emit(lab, 'update', { state: 'available', version: '9.9.8' })
    await p.locator('.nbanner').getByRole('button', { name: 'Later' }).click()
    for (const s of [{ state: 'checking' }, { state: 'available', version: '9.9.8' }]) await emit(lab, 'update', s)
    await settle(p, 100)
    assert.equal(await p.locator('.nbanner').count(), 0, 'not offered again')
    await emit(lab, 'update', { state: 'available', version: '9.9.9' })
    await p.locator('.nbanner').waitFor()
    // Ready while a room works: it waits, and restarts once that is done.
    await work(true)
    await emit(lab, 'update', { state: 'ready', version: '9.9.9' })
    await p.locator('.nupdate').getByRole('button', { name: 'Later' }).click()
    assert.match(await row.innerText(), /9\.9\.9 is ready\. Agents are working/)
    await shot('6-update-ready-busy')
    await button.click()
    await row.getByRole('button', { name: 'Waiting for agents' }).waitFor()
    await shot('7-update-waiting')
    assert.ok(!(await asked()).slice(first).includes('update:install'), 'nobody is stopped')
    await work(false)
    for (const t0 = Date.now(); !(await asked()).slice(first).includes('update:install'); await pause(50)) assert.ok(Date.now() - t0 < 4000, 'it restarts when they are done')
    await p.evaluate(() => localStorage.removeItem('lb.updateCard'))
    await emit(lab, 'update', { state: 'none' })
    await p.reload(); await p.waitForSelector('.app'); await settle(p, 250)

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
