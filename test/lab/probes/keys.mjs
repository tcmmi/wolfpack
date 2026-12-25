// One key, one meaning: keys that two parts of a room both know reach only the one in focus.
// Ctrl+S in the file editor saves the file and leaves the message box and its draft alone.
// node test/lab/probe.mjs test/lab/probes/keys.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, go } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(9000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok, ms = 15000) => { const s = Date.now(); for (;;) { if (await ok()) return; assert.ok(Date.now() - s < ms, what); await pause(50) } }

  await size(1440, 900, 1)
  await display(lab, 'dark')
  const dir = join(lab.work, 'keysprobe')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'notes.txt')
  writeFileSync(file, 'first line\n')
  const meta = await call('room:create', { name: 'Keys probe', crew: ['claude'], workspace: dir })
  await go(lab, 'room:' + meta.id)

  const box = p.locator('.composer textarea')
  await box.click()
  await box.fill('A draft the person is still writing')

  // The file, in the editor, changed and saved with Ctrl+S.
  await p.locator('.roomhead button[aria-label$="files"]').click()
  await p.locator('.ftree .trow', { hasText: 'notes.txt' }).click()
  await p.locator('.fpath .fbtn', { hasText: 'Edit' }).click()
  await p.locator('.fvtext').click()
  await p.keyboard.press('Control+End')
  await p.keyboard.type('second line')
  await p.keyboard.press('Control+s')
  await until('the file was not saved', async () => readFileSync(file, 'utf8').includes('second line'))
  await pause(300)

  assert.equal(await box.inputValue(), 'A draft the person is still writing', 'Ctrl+S in the file editor also put the message draft aside')
  assert.equal(await p.locator('.stashcount').count() ? (await p.locator('.stashcount').innerText()).trim() : '0', '0', 'a draft was put aside')
  console.log('keys ok')
}
