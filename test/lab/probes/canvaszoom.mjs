// Zooming a canvas of thirty frames of 300 elements each: the time of every frame while ctrl+wheel steps
// arrive, measured in the real window. node test/lab/probe.mjs test/lab/probes/canvaszoom.mjs
import assert from 'node:assert/strict'
import { display, go, settle } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(20000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  await size(1440, 900, 1)
  await display(lab, 'dark')
  const m = await call('room:create', { name: 'Zoom', crew: ['claude'], workspace: lab.work })
  await go(lab, 'room:' + m.id)
  const rows = Array.from({ length: 60 }, (_, i) => `<div style="display:flex;gap:6px;padding:2px 8px"><span style="width:60px;color:#667">item ${i}</span><b style="flex:1">Row ${i} of the list</b><i style="width:50px">€${i}.00</i><u>a</u><u>b</u></div>`).join('')
  for (let i = 0; i < 30; i++) {
    const r = await call('canvas:frame', m.id, { kind: 'add', w: 390, h: 844, title: `Frame ${i + 1}` })
    await call('canvas:edit', m.id, r.fresh[0], [{ do: 'add', el: 'e0', html: rows }])
  }
  await p.locator('.roomhead button[aria-label$="canvas"]').click()
  await p.locator('.cvstage').waitFor()
  await p.waitForFunction(() => document.querySelectorAll('.cframe iframe').length === 30)
  await settle(p, 800)
  const elements = await p.evaluate(() => [...document.querySelectorAll('.cframe iframe')].reduce((n, f) => n + f.contentDocument.querySelectorAll('*').length, 0))
  const times = await p.evaluate(async () => {
    const stage = document.querySelector('.cvstage')
    const r = stage.getBoundingClientRect()
    const out = []
    let last = performance.now()
    for (let i = 0; i < 60; i++) {
      stage.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: i < 30 ? -40 : 40, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }))
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)))
      const now = performance.now()
      out.push(now - last)
      last = now
    }
    return out
  })
  times.sort((a, b) => a - b)
  const mean = times.reduce((a, b) => a + b, 0) / times.length
  console.log(`30 frames, ${elements} elements: a zoom step takes ${mean.toFixed(1)} ms on average (two frames drawn each), 95th percentile ${times[Math.floor(times.length * 0.95)].toFixed(1)} ms, worst ${times.at(-1).toFixed(1)} ms`)
  assert.ok(mean < 60, 'zooming is not smooth')
}
