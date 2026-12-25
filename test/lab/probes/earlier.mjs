// A long room opens with its last turns drawn and the rest one step up. Scrolling up draws earlier
// turns before the top is reached, without moving what is being read; the very first message can be
// reached; a search finds it, a jump and a room opened at a message go to old ones; and a letter typed
// lays the page out once. In dark and light, at 1440 x 900 and 960 x 640.
// node test/lab/probe.mjs test/lab/probes/earlier.mjs
import assert from 'node:assert/strict'
import { display, go, records } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(15000)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const rows = () => p.evaluate(() => document.querySelectorAll('.transcript .column > :is(.ev, .mine)').length)
  const inView = (id) => p.evaluate((id) => {
    const el = document.querySelector(`.transcript [data-id="${id}"]`), box = document.querySelector('.transcript')
    if (!el || !box) return false
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect()
    return r.bottom > b.top && r.top < b.bottom
  }, id)
  const until = async (what, ok, ms = 10000) => { const t = Date.now(); for (;;) { if (await ok()) return; assert.ok(Date.now() - t < ms, what); await pause(80) } }
  // Away and back, so the room opens afresh.
  const reopen = async (extra = {}) => {
    await go(lab, 'room:exhibition')
    await p.evaluate((extra) => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'room', id: 'long', ...extra } })), extra)
    await p.waitForSelector('.transcript [data-id="e1200"]')
    await pause(300)
  }
  const shot = async (rec, mode, id) => {
    await rec.shot(id, 200)
    const m = rec.log.shots[id]
    assert.deepEqual([m.bad, m.clips], [[], []], `${mode} ${id}: outside the window, or clipped`)
  }

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode, 'new')
    const rec = records(lab, 'peek/earlier', mode)
    await p.emulateMedia({ reducedMotion: 'no-preference', colorScheme: mode })
    await go(lab, 'room:long')
    await pause(400)
    const opened = await rows()
    // The last 40 events at first, then up to 120 more ahead while the room is idle, never all of them.
    assert.ok(opened >= 30 && opened <= 170, `${mode}: ${opened} rows drawn on opening a room of 1,200 events`)
    assert.ok(await inView('e1200'), `${mode}: the last answer is in view`)
    assert.equal(await p.locator('.olderbtn').count(), 1, `${mode}: the way up is there`)
    await shot(rec, mode, '1-opened')

    // From the keyboard: the focus takes the view to the way up, which waits there for Enter, and Enter
    // draws the turns before without moving what was in view.
    await p.locator('.olderbtn').focus()
    await pause(500)
    assert.equal(await rows(), opened, `${mode}: nothing came by itself while the way up had the focus`)
    await shot(rec, mode, '2-way-up')
    const kept = await p.evaluate(() => { const r = document.querySelector('.olderbtn').nextElementSibling; return { id: r.dataset.id, top: r.getBoundingClientRect().top } })
    await p.keyboard.press('Enter')
    await until(`${mode}: Enter drew the turns before`, async () => (await rows()) > opened)
    await pause(200)
    const now = await p.evaluate((id) => document.querySelector(`.transcript [data-id="${id}"]`).getBoundingClientRect().top, kept.id)
    assert.ok(Math.abs(now - kept.top) <= 2, `${mode}: what was in view moved by ${Math.round(now - kept.top)} px`)
    await p.evaluate(() => document.activeElement?.blur())

    // Up through the room as a reader does: what is in the middle of the view stays where it is
    // while earlier turns go in above it.
    const up = await p.evaluate(async () => {
      const box = document.querySelector('.transcript')
      const count = () => box.querySelectorAll('.column > :is(.ev, .mine)').length
      const frame = () => new Promise((r) => requestAnimationFrame(r))
      const shifts = []
      for (let k = 0; k < 200 && shifts.length < 4; k++) {
        const before = count()
        box.scrollTop -= 700
        const b = box.getBoundingClientRect()
        const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('.column > *')
        const top = el?.getBoundingClientRect().top
        for (let f = 0; f < 4; f++) await frame()
        if (count() > before && el) shifts.push(Math.round(el.getBoundingClientRect().top - top))
      }
      return { shifts, drawn: count() }
    })
    assert.equal(up.shifts.length, 4, `${mode}: earlier turns came as the room was scrolled up`)
    assert.ok(up.shifts.every((d) => Math.abs(d) <= 2), `${mode}: what was being read moved by ${up.shifts.join(', ')} px`)
    await pause(300)
    await shot(rec, mode, '3-earlier')

    // All the way to the first message.
    await p.evaluate(async () => {
      const box = document.querySelector('.transcript')
      for (let k = 0; k < 400 && document.querySelector('.olderbtn'); k++) { box.scrollTop = 0; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))) }
      box.scrollTop = 0
    })
    assert.equal(await p.locator('.olderbtn').count(), 0, `${mode}: the top of the room was reached`)
    await pause(400)
    assert.ok(await inView('e1'), `${mode}: the first message is in view at the top`)
    await shot(rec, mode, '4-top')

    // A search finds the first message of a room opened afresh.
    await reopen()
    await p.locator('.composer textarea').click()
    await p.keyboard.press('Control+f')
    await p.locator('.find input').fill('Week 1.')
    await until(`${mode}: the search took the view to the first message`, () => inView('e1'))
    await shot(rec, mode, '5-found')
    await p.keyboard.press('Escape')

    // A jump to an old message, as a mark or a step of the plan makes, and a room opened at one.
    await reopen()
    await p.evaluate(() => dispatchEvent(new CustomEvent('lb:jump', { detail: { id: 'e3' } })))
    await until(`${mode}: the jump reached an old message`, () => inView('e3'))
    await reopen({ focus: 'e5' })
    await until(`${mode}: the room opened at an old message`, () => inView('e5'))

    // A letter typed at the end of the message box lays the page out once, measured once idle time has
    // drawn what it draws ahead.
    await reopen()
    for (let n = -1, same = 0; same < 4; await pause(200)) { const now = await rows(); same = now === n ? same + 1 : 0; n = now }
    const cdp = await p.context().newCDPSession(p)
    await cdp.send('Performance.enable')
    const layouts = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount').value
    await p.locator('.composer textarea').click()
    const words = 'Please check the dates once more.'
    const before = await layouts()
    await p.evaluate(async (words) => {
      const area = document.querySelector('.composer textarea')
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      let text = ''
      for (const c of words) {
        text += c
        set.call(area, text)
        area.dispatchEvent(new InputEvent('input', { data: c, inputType: 'insertText', bubbles: true }))
        await new Promise((r) => requestAnimationFrame(r))
      }
    }, words)
    const per = ((await layouts()) - before) / words.length
    // Two before; a clock in the panel ticking meanwhile adds a little.
    assert.ok(per <= 1.5, `${mode}: ${per.toFixed(2)} layouts for each letter typed`)
    await p.locator('.composer textarea').fill('')
    await cdp.detach()

    await size(960, 640, 1)
    await reopen()
    await shot(rec, mode, '6-small')
  }
  assert.deepEqual(lab.errors, [])
}
