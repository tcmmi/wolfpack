// Send now in the real window: a message queued behind a slow turn is sent at once with the
// button, the turn stops, and the message is answered. node test/lab/probe.mjs test/lab/probes/sendnow.mjs
import assert from 'node:assert/strict'
import { display, go, records, settle } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  await size(1440, 900, 1)
  const { shot } = records(lab, 'peek/sendnow', 'dark')
  await display(lab, 'dark', 'new')
  await go(lab, 'room:live')
  const send = async (t) => { await p.fill('.composer textarea', t); await p.locator('.composer textarea').press('Enter') }
  const live = () => p.evaluate(() => window.lb.call('room', 'live').then((d) => ({ turns: d.live.turns.length, queued: d.live.queued.map((q) => q.text), you: d.events.filter((e) => e.kind === 'you').map((e) => e.text), stopped: d.events.filter((e) => e.kind === 'say' && e.error === 'Stopped').length })))
  await send('Consult: check the latest brief.')
  await p.waitForSelector('.composer .send.stop', { timeout: 8000 })
  await p.fill('.composer textarea', 'Use the north entrance instead.')
  await settle(p, 100)
  await shot('composer-busy-typed')
  // With Stop, Send now and Queue the row is at its fullest: every button stays inside the box, in a
  // wide window, a small one and the smallest at double zoom.
  const inside = () => p.evaluate(() => {
    const box = document.querySelector('.composer').getBoundingClientRect()
    return [...document.querySelectorAll('.composer .cbar button')].filter((b) => b.getClientRects().length).filter((b) => { const r = b.getBoundingClientRect(); return r.right > box.right + 1 || r.left < box.left - 1 }).map((b) => b.getAttribute('aria-label') || b.textContent.trim())
  })
  for (const [w, h, z] of [[1440, 900, 1], [960, 640, 1], [960, 640, 2]]) {
    await size(w, h, z)
    await settle(p, 200)
    assert.deepEqual(await inside(), [], `at ${w} x ${h}, zoom ${z}: these run out of the message box`)
    await shot(`composer-busy-${w}x${z}`)
  }
  await size(1440, 900, 1)
  await settle(p, 200)
  await p.locator('.composer textarea').press('Enter')
  await p.waitForSelector('.qtray .qnow', { timeout: 5000 })
  await shot('queued')
  await p.locator('.qtray .qnow').first().click()
  const start = Date.now()
  let s
  while (Date.now() - start < 20000) {
    s = await live()
    if (!s.turns && !s.queued.length && s.you.includes('Use the north entrance instead.')) break
    await new Promise((r) => setTimeout(r, 200))
  }
  await settle(p, 300)
  await shot('after-send-now')
  console.log('state', JSON.stringify(s))
  assert.ok(s.you.at(-1) === 'Use the north entrance instead.', 'the message was sent')
  assert.ok(s.stopped >= 1, 'the running turn was stopped and kept')
  assert.equal(await p.locator('.qtray').count(), 0, 'the tray is gone')
}
