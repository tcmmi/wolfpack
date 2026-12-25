// A long room left open costs next to nothing: rows that have landed are no layers of their own, the
// panel's cache clock moves its bar only when that can be seen, and every clock stands still while
// the window is hidden and is right again the moment it is back. A new message still lands.
// node test/lab/probe.mjs test/lab/probes/quiet.mjs
import assert from 'node:assert/strict'
import { display, emit, go, records } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(15000)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  await size(1440, 900, 1)
  for (const mode of ['dark', 'light']) {
    await display(lab, mode, 'new')
    const rec = records(lab, 'peek/quiet', mode)
    // Motion on, as people have it.
    await p.emulateMedia({ reducedMotion: 'no-preference', colorScheme: mode })
    await go(lab, 'room:long')
    await pause(1200)
    const cdp = await p.context().newCDPSession(p)

    let layers = []
    cdp.on('LayerTree.layerTreeDidChange', (e) => { if (e.layers) layers = e.layers })
    await cdp.send('LayerTree.enable')
    await pause(800)
    await cdp.send('LayerTree.disable')
    const rows = await p.evaluate(() => document.querySelectorAll('.transcript .column > :is(.ev, .mine)').length)
    assert.ok(layers.length < 100, `${mode}: ${layers.length} layers for ${rows} rows`)

    await cdp.send('Performance.enable')
    const used = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value * 1000
    const before = await used()
    await pause(5000)
    const idle = ((await used()) - before) / 5
    console.log(`${mode}: a quiet room of ${rows} rows, ${layers.length} layers, ${idle.toFixed(1)} ms of main thread a second`)
    // Before this, 1,229 layers and 18 to 30 ms a second; the bound leaves room for a busy machine.
    assert.ok(idle < 12, `${mode}: ${idle.toFixed(1)} ms a second in a quiet room`)

    // Hidden, the clock stands still; back in sight it is right at once. The lab keeps its window
    // visible to the page whatever happens to it, so the page is told by hand, as Windows tells it
    // when the window is minimised or covered.
    const clock = () => p.evaluate(() => document.querySelector('.cclock .mono')?.textContent)
    const shown = await clock()
    assert.match(shown ?? '', /^warm \d+:\d\d$/, `${mode}: the cache clock is in the panel`)
    await p.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const asleep = await clock()
    await pause(2600)
    assert.equal(await clock(), asleep, `${mode}: the clock ticked while the window was hidden`)
    await p.evaluate(() => {
      delete document.hidden
      delete document.visibilityState
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await pause(150)
    assert.notEqual(await clock(), asleep, `${mode}: the clock did not catch up when the window was back`)

    // A message that comes in still lands, and stands once it has.
    const id = 'quiet-' + mode
    await emit(lab, 'room:event', { room: 'long', event: { id, at: Date.now(), kind: 'you', text: 'One more look at the invitation, please.' } })
    const row = p.locator(`.transcript [data-id="${id}"]`)
    await row.waitFor()
    const landing = Number(await row.evaluate((el) => getComputedStyle(el).opacity))
    await pause(700)
    const landed = Number(await row.evaluate((el) => getComputedStyle(el).opacity))
    assert.ok(landing < 1 && landed === 1, `${mode}: the new message went from ${landing} to ${landed}`)
    await rec.shot('1-room', 200)
    const m = rec.log.shots['1-room']
    assert.deepEqual([m.bad, m.clips], [[], []], `${mode}: outside the window, or clipped`)
    await cdp.detach()
  }
  assert.deepEqual(lab.errors, [])
}
