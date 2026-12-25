// The sidebar follows the mode: light by day like the rest of the window, dark at night. Every word
// in it reads at 4.5:1 or more on what lies behind it, and the state dots stand out at 3:1, wide and
// as the narrow rail, with a room filtered and one hovered.
// node test/lab/probe.mjs test/lab/probes/sidebar.mjs
import assert from 'node:assert/strict'
import { display, go, records, settle } from '../navigate.mjs'

// Contrast of every text in the sidebar, against the colours behind it laid over each other.
const measure = () => {
  // Any CSS colour (oklab, color(), color-mix results) as the browser paints it.
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const parse = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = 'rgba(0,0,0,0)'; pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255] }
  const over = (top, under) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) }
  const behind = (el) => {
    const layers = []
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break } }
    return layers.reverse().reduce((acc, c) => over(c, acc), [255, 255, 255, 1])
  }
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const side = document.querySelector('.sidebar')
  const low = []
  for (const el of side.querySelectorAll('*')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    const r = el.getBoundingClientRect()
    if (!own || !r.width || !r.height || el.closest('.sr')) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || +cs.opacity === 0) continue
    const fg = parse(cs.color)
    const bg = behind(el)
    const k = ratio(over(fg, bg), bg)
    if (k < 4.5) low.push(`${el.textContent.trim().slice(0, 24)} ${k.toFixed(2)}`)
  }
  for (const el of side.querySelectorAll('.waitdot, .sbphone i')) {
    const k = ratio(behind(el), behind(el.parentElement))
    if (k < 3) low.push(`dot ${k.toFixed(2)}`)
  }
  return { bg: getComputedStyle(side).backgroundColor, low }
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  for (const mode of ['light', 'dark']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/sidebar', mode)
    await go(lab, 'room:exhibition')
    await settle(p, 400)
    const wide = await p.evaluate(measure)
    const lumOf = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return (r + g + b) / 3 }
    if (mode === 'light') assert.ok(lumOf(wide.bg) > 200, `the sidebar is light by day: ${wide.bg}`)
    else assert.ok(lumOf(wide.bg) < 60, `and dark at night: ${wide.bg}`)
    assert.deepEqual(wide.low, [], `${mode}: words that do not read`)
    await p.locator('.sbroom', { hasText: 'Choose a venue' }).first().hover()
    await settle(p, 200)
    await shot('1-wide')
    // Filtered: the chips and the field.
    const filter = p.locator('.sidebar .sblabel button').first()
    if (await filter.count()) {
      await filter.click()
      await settle(p, 300)
      assert.deepEqual((await p.evaluate(measure)).low, [], `${mode}: the filter reads`)
      await shot('2-filter')
      await p.keyboard.press('Escape')
    }
    // The narrow rail.
    await size(960, 640, 1)
    await settle(p, 400)
    assert.deepEqual((await p.evaluate(measure)).low, [], `${mode}: the rail reads`)
    await shot('3-rail')
  }
  assert.deepEqual(lab.errors, [])
  console.log('sidebar ok')
}
