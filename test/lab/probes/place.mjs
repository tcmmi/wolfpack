// Coming back to a chat: one left at its end opens at its end, and one left further up opens on the
// same words, however far back, after another chat or another page, and after new messages came.
// A place asked for, such as a search result, still wins. In dark and light.
// node test/lab/probe.mjs test/lab/probes/place.mjs
import assert from 'node:assert/strict'
import { display, emit, go, records } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(15000)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const gap = () => p.evaluate(() => { const b = document.querySelector('.transcript'); return Math.round(b.scrollHeight - b.clientHeight - b.scrollTop) })
  // The first message that starts inside the view, and where it stands in it.
  const top = () => p.evaluate(() => {
    const b = document.querySelector('.transcript').getBoundingClientRect()
    const row = [...document.querySelectorAll('.transcript .column > [data-id]')].find((r) => r.getBoundingClientRect().top >= b.top)
    return { id: row.dataset.id, at: Math.round(row.getBoundingClientRect().top - b.top) }
  })
  const where = (id) => p.evaluate((id) => {
    const el = document.querySelector(`.transcript [data-id="${id}"]`)
    return el ? Math.round(el.getBoundingClientRect().top - document.querySelector('.transcript').getBoundingClientRect().top) : null
  }, id)
  // The reader's own scrolling, a step at a time, as far back as asked.
  const up = async (px) => {
    for (let left = px; left > 0; left -= 2500) {
      await p.evaluate((by) => { document.querySelector('.transcript').scrollTop -= by }, Math.min(left, 2500))
      await pause(120)
    }
    await pause(700)
  }
  const end = async () => { await p.getByRole('button', { name: /Latest|Follow/ }).click({ timeout: 2000 }).catch(() => {}); await p.evaluate(() => { const b = document.querySelector('.transcript'); b.scrollTop = b.scrollHeight }); await pause(600) }
  const away = { 'another chat': () => go(lab, 'room:exhibition'), 'another page': () => go(lab, 'agents') }
  const back = async () => { await go(lab, 'room:long'); await pause(1300) }
  const faults = []
  const atEnd = async (what) => { const g = await gap(); if (g > 1) faults.push(`${what}: ${g} px short of the end`) }
  const same = async (what, left) => { const now = await where(left.id); if (now === null || Math.abs(now - left.at) > 2) faults.push(`${what}: ${left.id} was ${left.at} px down the view, now ${now === null ? 'not drawn' : now + ' px'}`) }

  for (const mode of ['dark', 'light']) {
    await size(1280, 800, 1)
    await display(lab, mode, 'new')
    await p.emulateMedia({ reducedMotion: 'no-preference', colorScheme: mode })
    const rec = records(lab, 'peek/place', mode)
    await go(lab, 'room:long')
    await pause(900)
    for (const [how, leave] of Object.entries(away)) {
      await leave()
      await go(lab, 'room:long')
      for (const after of [100, 1200]) { await pause(after); await atEnd(`${mode}, left at the end, after ${how}, ${after} ms in`) }
      await up(2600)
      const left = await top()
      await leave()
      await back()
      await same(`${mode}, after ${how}`, left)
      await end()
    }

    // Far back, in turns that are not drawn when a room opens.
    await up(40000)
    const far = await top()
    await away['another chat']()
    await back()
    await same(`${mode}, far back`, far)
    await p.waitForSelector('.tolatest:not(.leaving)')
    await rec.shot('far-back', 200)
    await end()

    // A few lines up is a place too, though the follower would take hold that close on a move down.
    await up(60)
    const near = await top()
    await away['another page']()
    await back()
    await same(`${mode}, a few lines up`, near)
    await end()

    // New messages while away: a room left at its end opens at the new end, one left further up stays.
    for (const [from, check] of [[0, () => atEnd(`${mode}, a reply came while away`)], [1800, null]]) {
      if (from) await up(from)
      const left = from ? await top() : null
      await away['another chat']()
      const had = (await call('room', 'long')).events.length
      await call('room:send', 'long', 'Count the chairs once more', 'plan', false)
      const t = Date.now()
      while ((await call('room', 'long')).events.length < had + 2) { assert.ok(Date.now() - t < 20000, 'no reply came'); await pause(200) }
      await back()
      await (check ? check() : same(`${mode}, a reply came while reading`, left))
    }

    // Asked to open at a message, it goes there, not to the place it was left at.
    await away['another chat']()
    await p.evaluate(() => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'room', id: 'long', focus: 'e1150' } })))
    await pause(1500)
    const asked = await where('e1150')
    if (asked === null || asked < 0 || asked > 800) faults.push(`${mode}, opened at a message: it stands ${asked} px down the view`)
    await end()

    // A turn that is being written while the room is opened is followed to its end.
    await away['another chat']()
    const live = { turns: [{ id: 'writing', who: 'claude', kind: 'say', started: Date.now(), text: '', acts: [] }], runs: [], queued: [], waiting: false, active: 'claude', doing: 'Writing' }
    await emit(lab, 'room:live', { room: 'long', live })
    await go(lab, 'room:long')
    for (let i = 0; i < 25; i++) {
      live.turns[0].text += `Line ${i + 1} of an answer that keeps coming while the room is opened.\n\n`
      await emit(lab, 'room:live', { room: 'long', live })
      await pause(60)
    }
    await pause(900)
    await atEnd(`${mode}, a turn being written`)
    const quiet = { turns: [], runs: [], queued: [], waiting: false, active: null, doing: '' }
    await emit(lab, 'room:live', { room: 'long', live: quiet })
    await pause(400)

    // While the follower is catching up with a lot at once, the reader's own small moves still count.
    // A tall block lands at the end, and the move is made between the follower's move and the next
    // frame, as a wheel's are.
    const lots = (n) => Array.from({ length: n }, (_, i) => `Line ${i + 1} of a long stretch.`).join('\n\n')
    const grow = async (move) => {
      await end()
      await p.evaluate((by) => new Promise((done, fail) => {
        const box = document.querySelector('.transcript')
        const last = [...box.querySelectorAll('.column > [data-id]')].at(-1)
        last.style.minHeight = `${last.offsetHeight + 1600}px`
        const t = performance.now()
        const wait = () => {
          const behind = box.scrollHeight - box.clientHeight - box.scrollTop
          // Well under way, so what it moves in one frame is more than the reader does.
          if (behind > 400 && behind < 1500) return setTimeout(() => { box.scrollTop += by; done() })
          if (performance.now() - t > 5000) return fail(new Error(`the follower was never behind: ${behind}`))
          requestAnimationFrame(wait)
        }
        requestAnimationFrame(wait)
      }), move)
      await pause(1500)
    }
    const shrink = () => p.evaluate(() => { for (const r of document.querySelectorAll('.transcript .column > [data-id]')) r.style.minHeight = '' })
    await grow(-12)
    if ((await gap()) < 100) faults.push(`${mode}: a small move up while the follower caught up was undone, ${await gap()} px from the end`)
    await shrink()
    await grow(12)
    await atEnd(`${mode}, a small move down while it caught up`)
    if (await p.locator('.tolatest:not(.leaving)').count()) faults.push(`${mode}: the way down still shows at the end`)
    await shrink()

    // A place that no longer lies above the end, as when what stood under it is gone, is the end:
    // what comes next is followed.
    live.turns[0].text = lots(8)
    await emit(lab, 'room:live', { room: 'long', live })
    await pause(900)
    await end()
    await up(60)
    await away['another chat']()
    await emit(lab, 'room:live', { room: 'long', live: quiet })
    await back()
    await atEnd(`${mode}, what stood under the place went`)
    live.turns[0].text = lots(20)
    await emit(lab, 'room:live', { room: 'long', live })
    await pause(1500)
    await atEnd(`${mode}, and what came after it`)
    await emit(lab, 'room:live', { room: 'long', live: quiet })
    await pause(400)

    // Something above the place taking its height late, after all has been still, does not move it.
    await end()
    await up(700)
    const held = await top()
    await away['another chat']()
    // Opened without waiting for the page to be still, so that the growth comes while it is held.
    await p.evaluate(() => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'room', id: 'long' } })))
    // Past the last of the idle drawing, and still within the hold.
    await pause(1100)
    // Two rows above the one looked at is above the one kept, which may start just out of view.
    // The browser's own anchoring is taken away: a row being carried takes it away too, and the
    // place then has to be held from here.
    await p.evaluate((id) => {
      document.querySelector('.transcript').style.overflowAnchor = 'none'
      document.querySelector(`.transcript [data-id="${id}"]`).previousElementSibling.previousElementSibling.style.paddingBottom = '90px'
    }, held.id)
    await pause(900)
    await same(`${mode}, something above it grew late`, held)
    await end()
  }
  console.log(faults.join('\n') || 'every chat came back where it was left')
  assert.deepEqual(faults, [])
}
