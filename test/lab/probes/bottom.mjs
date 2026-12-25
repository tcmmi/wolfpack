// The end of a chat sits right above the message box, whatever happens above it: a list opened and
// closed again while an agent works, a turn that ends, a message box that grows, a room with two
// lines in it. Space under the last line is never held open.
// node test/lab/probe.mjs test/lab/probes/bottom.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records } from '../navigate.mjs'

// How far the last thing said ends above the message box's edge of the chat, and how far the view
// is from the end.
const end = () => {
  const box = document.querySelector('.transcript'), rows = [...document.querySelectorAll('.column > :not(.tail)')]
  const b = box.getBoundingClientRect(), last = rows.at(-1).getBoundingClientRect()
  return { space: Math.round(b.bottom - last.bottom), left: Math.round(box.scrollHeight - box.clientHeight - box.scrollTop), pad: Math.round(parseFloat(getComputedStyle(box).paddingBottom)) }
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok) => { const s = Date.now(); for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - s < 20000, what); await pause(40) } }
  const t = Date.now()
  // A turn with a long list of steps, in a room for each mode.
  for (const id of ['exhibition', 'code']) writeFileSync(join(lab.rooms, id + '.jsonl'), [
    { kind: 'you', text: 'Go through the site.' },
    { kind: 'say', who: 'claude', text: 'I went through every page.\n\nTwo links were broken.', acts: Array.from({ length: 43 }, (_, i) => ({ t: 'cmd', command: `node check.js page-${i}`, exit: 0, out: 'ok' })) },
  ].map((e, i) => JSON.stringify({ id: 'x' + i, at: t - 9e5 + i * 1000, ...e })).join('\n') + '\n')
  const atEnd = async (what) => {
    const e = await p.evaluate(end)
    assert.ok(Math.abs(e.space - e.pad) <= 2, `${what}: ${e.space} px under the last line, not ${e.pad}`)
    assert.ok(e.left <= 1, `${what}: ${e.left} px from the end`)
  }
  await size(1440, 900, 1)
  for (const mode of ['dark', 'light']) {
    const id = mode === 'dark' ? 'exhibition' : 'code'
    await display(lab, mode, 'new')
    const { shot } = records(lab, 'peek/bottom', mode)
    // Motion on, as people have it.
    await p.emulateMedia({ reducedMotion: 'no-preference', colorScheme: mode })
    await go(lab, 'room:' + id)
    await pause(500)
    await atEnd('a short room')
    await shot('1-short')

    await call('room:send', id, `OrderWork wait: go on ${mode}`, 'full', false)
    await until('the turn never reached its last step', async () => (await call('room', id)).live.turns[0]?.acts.length >= 9)
    await pause(900)
    await atEnd('while an agent works')
    // Opened at the end of the chat, a list is read from its start: the line that opens it stays.
    const list = p.locator('.actsum').first()
    await list.click()
    await pause(900)
    const line = await list.evaluate((el) => el.getBoundingClientRect().top - document.querySelector('.transcript').getBoundingClientRect().top)
    assert.ok(line >= 24 && line < 400, `the line that opened the list is ${line} px from the top`)
    await shot('2-open')
    // Closed again, what is above comes down to the end without a jump and without a gap that stays.
    const path = await p.evaluate(async () => {
      const el = document.querySelector('.actsum'), box = document.querySelector('.transcript').getBoundingClientRect(), out = []
      el.click()
      const start = performance.now()
      while (performance.now() - start < 900) { await new Promise((r) => requestAnimationFrame(r)); out.push(Math.round(box.bottom - [...document.querySelectorAll('.column > :not(.tail)')].at(-1).getBoundingClientRect().bottom)) }
      return out
    })
    await atEnd('after a list was opened and closed')
    const steps = path.slice(1).map((n, i) => Math.abs(n - path[i]))
    assert.ok(Math.max(...steps) < 320, 'the end travelled to its place: ' + path.slice(0, 30).join(' '))
    await shot('3-closed')
    // A message box that grows pushes the end up with it, in the same frame.
    await p.locator('.composer textarea').fill('One line\nand another\nand a third\nand a fourth')
    await pause(60)
    await atEnd('while a longer message is written')
    await p.locator('.composer textarea').fill('')
    await pause(60)
    await atEnd('with the message box small again')
    // Someone reading further up is left where they are.
    await p.evaluate(() => { document.querySelector('.actsum').click() })
    await pause(700)
    await p.evaluate(() => { document.querySelector('.transcript').scrollTop = 0 })
    await pause(120)
    const place = () => p.evaluate(() => Math.round(document.querySelector('.mine').getBoundingClientRect().top))
    const before = await place()
    await call('room:stop', id)
    await pause(900)
    assert.equal(await place(), before, 'the reader was moved')
    assert.ok(await p.locator('.tolatest').isVisible(), 'with a way back to the end')
    await p.locator('.tolatest').click()
    await pause(900)
    await atEnd('after going back to the latest')
    await shot('4-ended')
  }
  assert.deepEqual(lab.errors, [])
  console.log('bottom ok')
}
