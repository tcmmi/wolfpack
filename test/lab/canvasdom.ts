// Runs inside Electron (test/canvas.ts starts it): the canvas's page, store and tools on real documents,
// checked against what a browser makes of them, not against the code's own reading. Prints RESULT and
// a list of what failed for each group.
import { app, BrowserWindow } from 'electron'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Page } from '../../electron/canvas/page'
import { CanvasStore } from '../../electron/canvas/store'
import { Canvases, type By } from '../../electron/canvas/tools'
import { LIMITS, type Frame, type Step } from '../../shared/canvas'
// @ts-expect-error plain script shared with the stand-in agent
import { CHECKOUT, CHECKOUT_GROUND, CHECKOUT_GROUPS, POSTER } from '../fake-canvas.mjs'

const [, , bundle] = process.argv
const fails: Record<string, string[]> = {}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

// A document looked at by a browser of its own, so what is read is not what the cleaner thinks it wrote.
async function dom<T>(html: string, expr: string): Promise<T> {
  const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, partition: 'canvas-check' } })
  try {
    await win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`)
    return await win.webContents.executeJavaScript(`document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => (${expr}))`, true) as T
  } finally { win.destroy() }
}
// The place, size and colours of every element in document order: what a layout is.
const BOXES = `[...document.body.querySelectorAll('*')].filter((e) => !['STYLE','SCRIPT'].includes(e.tagName)).map((e) => { const r = e.getBoundingClientRect(); return e.tagName + ':' + [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(',') + ':' + getComputedStyle(e).color + ':' + getComputedStyle(e).fontSize + ':' + getComputedStyle(e).backgroundColor })`

async function main() {
  const g = (name: string) => { fails[name] ??= []; return name }
  const ok = (name: string, cond: unknown, what: string) => { if (!cond) fails[name].push(what) }
  const attempt = async (name: string, what: string, fn: () => Promise<void>) => { try { await fn() } catch (e) { fails[name].push(`${what}: ${e instanceof Error ? e.stack?.split('\n').slice(0, 3).join(' ') : e}`) } }
  const raises = async (name: string, what: string, fn: () => Promise<unknown>, pattern: RegExp) => {
    try { await fn(); fails[name].push(`${what}: did not refuse`) } catch (e) { if (!pattern.test(String((e as Error).message))) fails[name].push(`${what}: refused with "${(e as Error).message.slice(0, 160)}"`) }
  }

  const dir = mkdtempSync(join(tmpdir(), 'canvas-dom-'))
  const page = new Page(() => readFileSync(bundle, 'utf8'))
  const folder = join(dir, 'folder')
  mkdirSync(folder)
  const store = new CanvasStore(join(dir, 'canvas'))
  const events: { channel: string; value: any }[] = []
  const canvases = new Canvases(store, page, (channel, value) => events.push({ channel, value }))
  const room = 'room-a'
  const by = (name = 'Claude', extra: Partial<By> = {}): By => ({ room, who: name.toLowerCase(), name, folder, turn: 't1', ...extra })
  const frameOf = (id: string) => store.read(room).frames.find((f) => f.id === id)!
  const docOf = (id: string) => store.doc(room, frameOf(id).doc)!
  const idsIn = (html: string) => dom<string[]>(html, `[...document.querySelectorAll('[data-lb]')].map((e) => e.getAttribute('data-lb'))`)

  // ---- cleaning ----
  g('cleaning')
  await attempt('cleaning', 'checkout', async () => {
    const out = await page.clean(CHECKOUT, 1, false)
    const raw = await dom<string[]>(CHECKOUT, BOXES)
    const cleaned = await dom<string[]>(out.html, BOXES)
    ok('cleaning', raw.length === cleaned.length && raw.length > 40, `the checkout has ${raw.length} elements and ${cleaned.length} after cleaning`)
    const moved = raw.filter((r, i) => r !== cleaned[i])
    ok('cleaning', moved.length === 0, `cleaning moved or recoloured ${moved.length} elements, first: ${moved[0]} became ${cleaned[raw.indexOf(moved[0])]}`)
    const ids = await idsIn(out.html)
    ok('cleaning', new Set(ids).size === ids.length && ids.includes('e0') && ids.includes('h0'), 'stamps are not unique or the page is not stamped')
    const again = await page.clean(out.html, out.next, true)
    ok('cleaning', again.html === out.html, 'cleaning its own output changed it')
    const hover = await dom<boolean>(out.html, `[...document.styleSheets].some((s) => [...s.cssRules].some((r) => /:hover/.test(r.cssText)))`)
    ok('cleaning', hover, 'a :hover rule was lost')
    ok('cleaning', /@media/.test(out.html), 'a media query was lost')
    const poster = await page.clean(POSTER, 1, false)
    const pr = await dom<string[]>(POSTER, BOXES), pc = await dom<string[]>(poster.html, BOXES)
    ok('cleaning', pr.length === pc.length && pr.every((r, i) => r === pc[i]), 'the poster (svg, grid, custom properties) looks different after cleaning')
  })
  await attempt('cleaning', 'new stamps for a document that brings its own', async () => {
    const out = await page.clean('<!doctype html><body><p data-lb="e7">a</p><p data-lb="e7">b</p><div data-lb="x">c</div>', 1, false)
    const ids = await idsIn(out.html)
    ok('cleaning', ids.filter((i) => i === 'e7').length <= 1 && new Set(ids).size === ids.length, `stamps the document brought stayed: ${ids}`)
    const kept = await page.clean('<!doctype html><body data-lb="e0"><p data-lb="e7">a</p><p data-lb="e7">b</p>', 9, true)
    const k = await idsIn(kept.html)
    ok('cleaning', k.includes('e7') && new Set(k).size === k.length && kept.next >= 9, `kept stamps ${k}, next ${kept.next}`)
  })
  await raises('cleaning', '3001 elements', () => page.clean(`<!doctype html><body>${'<i></i>'.repeat(LIMITS.elements + 1)}`), /more than 3000 elements/)
  await raises('cleaning', '300 KB', () => page.clean(`<!doctype html><body><p>${'x'.repeat(LIMITS.bytes + 100)}</p>`), /KB/)
  await attempt('cleaning', 'dropped is reported', async () => {
    const out = await page.clean('<body><script>1</script><a href="http://example.com" onclick="x()">go</a><img src="http://example.com/x.png"><div style="background:url(http://example.com/y)">t</div>', 1, false)
    for (const word of ['script', 'onclick', 'href', 'src', 'background']) ok('cleaning', out.dropped.some((d: string) => d.includes(word)), `${word} was dropped silently: ${out.dropped}`)
  })

  // ---- steps and their inverse ----
  g('steps')
  g('inverse')
  const base = await page.clean(CHECKOUT, 1, false)
  const pick = async (expr: string) => dom<string>(base.html, `(${expr})`)
  const firstButton = await pick(`document.querySelector('button').getAttribute('data-lb')`)
  const heading = await pick(`document.querySelector('h1').getAttribute('data-lb')`)
  const list = await pick(`document.querySelector('ul').getAttribute('data-lb')`)
  const row = await pick(`document.querySelector('ul li').getAttribute('data-lb')`)
  const rows = await dom<string[]>(base.html, `[...document.querySelectorAll('ul li')].map((e) => e.getAttribute('data-lb'))`)
  const q = (id: string, expr: string) => `(() => { const el = document.querySelector('[data-lb="${id}"]'); return ${expr} })()`
  const cases: [string, Step[], (after: string) => Promise<string | void>][] = [
    ['text', [{ do: 'text', el: heading, text: 'Pay now' }], async (a) => (await dom<string>(a, q(heading, 'el.textContent'))) === 'Pay now' ? undefined : 'text not set'],
    ['style', [{ do: 'style', el: firstButton, set: { 'background-color': 'rgb(1, 2, 3)', borderRadius: '2px' } }], async (a) => (await dom<string>(a, q(firstButton, `getComputedStyle(el).backgroundColor + '|' + getComputedStyle(el).borderTopLeftRadius`))) === 'rgb(1, 2, 3)|2px' ? undefined : 'style not set'],
    ['attr', [{ do: 'attr', el: firstButton, set: { 'aria-label': 'Order', title: 'x' } }], async (a) => (await dom<string>(a, q(firstButton, `el.getAttribute('aria-label')`))) === 'Order' ? undefined : 'attribute not set'],
    ['add', [{ do: 'add', el: list, html: '<li>Gift wrap <b>3,00 €</b></li><li>Card</li>', at: 'end' }], async (a) => (await dom<string>(a, q(list, `[...el.children].slice(-2).map((e) => e.textContent).join('|')`))) === 'Gift wrap 3,00 €|Card' ? undefined : 'not added at the end'],
    ['add before', [{ do: 'add', el: row, html: '<li>First</li>', at: 'before' }], async (a) => (await dom<string>(a, q(list, `el.firstElementChild.textContent`))) === 'First' ? undefined : 'not added before'],
    ['add at the start', [{ do: 'add', el: list, html: '<li>Zero</li>', at: 'start' }], async (a) => (await dom<string>(a, q(list, `el.firstElementChild.textContent`))) === 'Zero' ? undefined : 'not added at the start'],
    ['replace', [{ do: 'replace', el: row, html: '<li class="x">One</li><li class="x">Two</li>' }], async (a) => (await dom<string>(a, `document.querySelectorAll('li.x').length + ':' + document.querySelectorAll('[data-lb="${row}"]').length`)) === '2:0' ? undefined : 'not replaced'],
    ['move', [{ do: 'move', el: rows[0], to: rows[rows.length - 1], at: 'after' }], async (a) => (await dom<string>(a, q(list, `el.lastElementChild.getAttribute('data-lb')`))) === rows[0] ? undefined : 'not moved'],
    ['copy', [{ do: 'copy', el: rows[1] }], async (a) => (await dom<string>(a, q(list, `'' + el.children.length`))) === String(rows.length + 1) ? undefined : 'not copied'],
    ['remove', [{ do: 'remove', el: rows[1] }], async (a) => (await dom<string>(a, q(list, `'' + el.children.length`))) === String(rows.length - 1) ? undefined : 'not removed'],
    ['remove a group', [{ do: 'remove', el: list }], async (a) => (await dom<string>(a, `'' + document.querySelectorAll('ul').length`)) === '0' ? undefined : 'not removed'],
    ['clear', [{ do: 'style', el: heading, set: { color: '' } }, { do: 'attr', el: firstButton, set: { type: '' } }], async () => undefined],
    ['several in order', [{ do: 'remove', el: rows[0] }, { do: 'add', el: list, html: '<li>New</li>', at: 'start' }, { do: 'text', el: heading, text: 'Done' }, { do: 'style', el: heading, set: { color: 'red' } }, { do: 'move', el: rows[2], to: rows[1], at: 'before' }, { do: 'replace', el: rows[1], html: '<li>Swapped</li>' }], async (a) => (await dom<string>(a, `document.querySelector('h1').textContent`)) === 'Done' ? undefined : 'the sequence did not run'],
  ]
  for (const [name, steps, check] of cases) {
    await attempt('steps', name, async () => {
      const got = await page.apply(base.html, steps, base.next)
      const bad = await check(got.html)
      if (bad) fails.steps.push(`${name}: ${bad}`)
      // The inverse, run on the result, has to give back the document exactly.
      const back = await page.apply(got.html, got.inverse, got.next)
      if (back.html !== base.html) {
        const a = base.html, b = back.html
        let i = 0
        while (a[i] === b[i]) i++
        fails.inverse.push(`${name}: the inverse ${JSON.stringify(got.inverse).slice(0, 300)} did not restore the document; first difference at ${i}: "${a.slice(Math.max(0, i - 30), i + 60)}" against "${b.slice(Math.max(0, i - 30), i + 60)}"`)
      }
    })
  }
  await raises('steps', 'a missing element is named', () => page.apply(base.html, [{ do: 'text', el: 'e9999', text: 'x' }], base.next), /Step 1 \(text\).*e9999/)
  await raises('steps', 'the step that fails is named', () => page.apply(base.html, [{ do: 'text', el: heading, text: 'ok' }, { do: 'style', el: heading, set: { color: 'red' } }, { do: 'remove', el: 'e8888' }], base.next), /Step 3 \(remove\).*e8888/)
  await raises('steps', 'text over children', () => page.apply(base.html, [{ do: 'text', el: list, text: 'x' }], base.next), /holds other elements/)
  await raises('steps', 'into itself', () => page.apply(base.html, [{ do: 'move', el: list, to: rows[0], at: 'end' }], base.next), /into itself/)
  await raises('steps', 'the page itself', () => page.apply(base.html, [{ do: 'remove', el: 'e0' }], base.next), /page itself/)
  await attempt('steps', 'added markup is cleaned', async () => {
    const got = await page.apply(base.html, [{ do: 'add', el: list, html: '<li onclick="x()"><script>y()</script><a href="http://example.com">go</a></li>' }], base.next)
    ok('steps', !/<script|onclick|href=/.test(got.html.replace(/<style[\s\S]*?<\/style>/g, '')), 'a script or handler came in through add')
    ok('steps', got.dropped.length >= 2, `dropped: ${got.dropped}`)
  })
  await attempt('steps', 'ids are not reused', async () => {
    const got = await page.apply(base.html, [{ do: 'remove', el: rows[rows.length - 1] }, { do: 'add', el: list, html: '<li>new</li>' }], base.next)
    ok('steps', !got.made.includes(rows[rows.length - 1]), `the id ${rows[rows.length - 1]} was given out again`)
    ok('steps', got.made.length === 1 && Number(got.made[0].slice(1)) >= base.next, `new ids: ${got.made}`)
  })
  await attempt('steps', 'style and head', async () => {
    const got = await page.apply(base.html, [{ do: 'add', el: 'h0', html: '<style>h1{letter-spacing:3px}</style>' }], base.next)
    ok('steps', (await dom<string>(got.html, `getComputedStyle(document.querySelector('h1')).letterSpacing`)) === '3px', 'a style added to the head does not apply')
    const bad = await page.apply(base.html, [{ do: 'add', el: 'h0', html: '<script>1</script>' }], base.next).catch(() => null)
    ok('steps', !bad || !/<script/.test(bad.html), 'a script went into the head')
  })

  // ---- the canvas: drawing, limits, conflicts, disk ----
  for (const n of ['limits', 'conflicts', 'disk', 'fork and delete', 'rewind', 'tools']) g(n)
  await attempt('limits', 'draw', async () => {
    const r = await canvases.draw(by(), { title: 'Checkout', html: CHECKOUT, width: 390, height: 844 })
    ok('limits', typeof r !== 'string' && r.images?.[0]?.type === 'image/png', 'no picture came back from draw')
    const png = typeof r !== 'string' ? Buffer.from(r.images?.[0]?.data ?? '', 'base64') : Buffer.alloc(0)
    ok('limits', png.subarray(1, 4).toString() === 'PNG' && png.readUInt32BE(16) > 0 && png.readUInt32BE(16) <= LIMITS.look, `the picture is ${png.readUInt32BE(16)} px wide`)
    const text = typeof r === 'string' ? r : r.text
    ok('limits', /Drew f1 "Checkout", 390x844/.test(text) && /e\d+ button \d+x\d+ "Place order"/.test(text) && /e\d+ h1 \d+x\d+ "Checkout"/.test(text), `the answer does not list the elements: ${text.slice(0, 300)}`)
    ok('limits', !/Look at this/.test(text), `the checkout is reported as broken: ${text.slice(text.indexOf('Look at'))}`)
    const first = frameOf('f1')
    ok('limits', first.x === 0 && first.y === 0 && first.rev === 1 && first.by === 'Claude', 'a first frame is not at 0,0 as revision 1')
    const r2 = await canvases.draw(by(), { title: 'Poster', html: POSTER, width: 600, height: 800 })
    ok('limits', frameOf('f2').x === 390 + 80 && frameOf('f2').y === 0, `a second frame lands at ${frameOf('f2').x},${frameOf('f2').y}, not right of the first`)
    const t2 = typeof r2 === 'string' ? r2 : r2.text
    ok('limits', !/Cut off|Overlap/.test(t2), `the poster is reported as broken: ${t2.slice(t2.indexOf('Look at'))}`)
    await canvases.draw(by(), { title: 'Checkout, again', html: CHECKOUT, width: 390, height: 844, id: 'f1', x: 10 })
    ok('limits', frameOf('f1').rev === 2 && frameOf('f1').x === 10 && frameOf('f1').y === 0 && frameOf('f1').title === 'Checkout, again', 'drawing a frame anew keeps its place and counts its revision')
    ok('limits', events.some((e) => e.channel === 'canvas' && e.value.fresh?.includes('f1') && typeof e.value.docs.f1 === 'string' && e.value.who === 'Claude' && e.value.turn === 't1'), 'the window was not told what was drawn, by whom')
  })
  await attempt('limits', 'drawn in steps, as agents are told to', async () => {
    const first = await canvases.draw(by('Claude', { room: 'steps' }), { title: 'Checkout', html: CHECKOUT_GROUND, width: 390, height: 844 })
    const text = typeof first === 'string' ? first : first.text
    const main = text.match(/(e\d+) main /)?.[1]
    ok('limits', !!main, `the ground does not list its main: ${text.slice(0, 400)}`)
    let last: unknown = ''
    for (const group of CHECKOUT_GROUPS as string[]) last = (await canvases.change(by('Claude', { room: 'steps' }), 'f1', [{ do: 'add', el: main!, html: group, at: 'end' }])).reply
    const seen = await canvases.look(by('Claude', { room: 'steps' }), { frame: 'f1' })
    const t = typeof seen === 'string' ? seen : seen.text
    ok('limits', !/Look at this/.test(t), `the checkout drawn in steps is reported as broken: ${t.slice(t.indexOf('Look at'))}`)
    void last
  })
  await attempt('limits', 'what is cut off is said', async () => {
    const r = await canvases.draw(by(), { title: 'Wide', html: '<body style="margin:0"><div style="width:500px;height:40px;background:#ccc"><p style="margin:0">Far too wide</p></div><p style="margin:0">Alpha</p><p style="margin:-14px 0 0">Beta overlaps Alpha</p>', width: 300, height: 200 })
    const t = typeof r === 'string' ? r : r.text
    ok('limits', /Cut off: e\d+ div runs 200 px past the right edge/.test(t) && /Overlap: e\d+ p "Alpha" and e\d+ p "Beta overlaps Alpha"/.test(t), `cut off and overlap were not found: ${t.slice(t.indexOf('Look at'))}`)
  })
  await raises('limits', 'width', () => canvases.draw(by(), { title: 'x', html: '<p>x', width: 5, height: 100 }), /width has to be between 16 and 4096/)
  await raises('limits', 'height', () => canvases.draw(by(), { title: 'x', html: '<p>x', width: 100, height: 20000 }), /height has to be between 16 and 16384/)
  await raises('limits', 'html missing', () => canvases.draw(by(), { title: 'x', width: 100, height: 100 }), /html is required/)
  await raises('limits', 'one call', () => canvases.draw(by(), { title: 'x', html: 'x'.repeat(LIMITS.call + 1), width: 100, height: 100 }), /1 MB/)
  await raises('limits', 'unknown frame', () => canvases.draw(by(), { title: 'x', html: '<p>x', width: 100, height: 100, id: 'f99' }), /no frame "f99".*f1, f2/)
  await raises('limits', 'steps', () => canvases.change(by(), 'f1', Array.from({ length: 101 }, () => ({ do: 'attr', el: 'e1', set: { title: 'a' } }))), /At most 100 steps/)
  await raises('limits', 'a bad step', () => canvases.change(by(), 'f1', [{ do: 'explode', el: 'e1' }]), /Step 1: "do" is "explode"/)
  await raises('limits', 'an id that is not one', () => canvases.change(by(), 'f1', [{ do: 'remove', el: 'body > div' }]), /not an element id/)
  await raises('limits', 'size by a step', () => canvases.change(by(), 'f1', [{ do: 'frame', set: { width: '99999' } }]), /width has to be between/)
  await attempt('limits', '60 frames', async () => {
    const small = new Canvases(new CanvasStore(join(dir, 'many')), page, () => {})
    const b = by('Claude', { room: 'many' })
    for (let i = 0; i < LIMITS.frames; i++) await small.draw(b, { title: `n${i}`, html: '<p>x', width: 20, height: 20 })
    await raises('limits', 'the 61st', () => small.draw(b, { title: 'one more', html: '<p>x', width: 20, height: 20 }), /holds 60 frames/)
    await small.draw(b, { title: 'over', html: '<p>y', width: 20, height: 20, id: 'f3' })
  })

  await attempt('conflicts', 'two at once', async () => {
    const lis = await dom<string[]>(docOf('f1'), `[...document.querySelectorAll('li')].map((e) => e.getAttribute('data-lb'))`)
    const h1 = await dom<string>(docOf('f1'), `document.querySelector('h1').getAttribute('data-lb')`)
    const before = frameOf('f1').rev
    const [a, b] = await Promise.all([
      canvases.change(by('Claude'), 'f1', [{ do: 'text', el: h1, text: 'Pay' }]),
      canvases.change(by('Codex'), 'f1', [{ do: 'style', el: lis[0], set: { color: 'rgb(9, 9, 9)' } }]),
    ])
    ok('conflicts', frameOf('f1').rev === before + 2 && !!a && !!b, `the revisions went from ${before} to ${frameOf('f1').rev}`)
    ok('conflicts', (await dom<string>(docOf('f1'), `document.querySelector('h1').textContent + '|' + getComputedStyle(document.querySelector('[data-lb="${lis[0]}"]')).color`)) === 'Pay|rgb(9, 9, 9)', 'one of two changes made at once was lost')
    await canvases.change(by('Claude'), 'f1', [{ do: 'remove', el: lis[1] }])
    await raises('conflicts', 'a step on what someone removed', () => canvases.change(by('Codex'), 'f1', [{ do: 'text', el: lis[1], text: 'x' }]), new RegExp(`Step 1 \\(text\\).*${lis[1]}.*removed`))
    const rev = frameOf('f1').rev
    await raises('conflicts', 'all or none', () => canvases.change(by('Claude'), 'f1', [{ do: 'text', el: h1, text: 'Changed twice' }, { do: 'remove', el: lis[1] }]), /Step 2/)
    ok('conflicts', frameOf('f1').rev === rev && !/Changed twice/.test(docOf('f1')), 'a refused change left a trace')
  })
  await attempt('conflicts', 'side by side', async () => {
    await raises('conflicts', 'only their own', () => canvases.change(by('Codex', { arena: true }), 'f1', [{ do: 'text', el: 'e1', text: 'x' }]), /Claude's.*only your own/)
    await canvases.draw(by('Codex', { arena: true }), { title: 'Mine', html: '<p>mine', width: 50, height: 50 })
  })
  await attempt('conflicts', 'the person undoes only their own step', async () => {
    const h1 = await dom<string>(docOf('f1'), `document.querySelector('h1').getAttribute('data-lb')`)
    const mine = await canvases.person(room, 'f1', [{ do: 'text', el: h1, text: 'My words' }])
    ok('conflicts', mine.inverse.length === 1 && (mine.rev ?? 0) > 0, 'no inverse came back')
    const hash = frameOf('f1').doc
    await canvases.change(by('Claude'), 'f1', [{ do: 'style', el: h1, set: { color: 'rgb(7, 7, 7)' } }])
    await canvases.person(room, 'f1', mine.inverse)
    ok('conflicts', (await dom<string>(docOf('f1'), `document.querySelector('h1').textContent + '|' + getComputedStyle(document.querySelector('h1')).color`)) === 'Pay|rgb(7, 7, 7)', 'undoing the person\'s step touched what an agent changed since')
    ok('conflicts', hash !== frameOf('f1').doc, 'the frame did not change')
  })
  await attempt('conflicts', 'undoing a structural step leaves what an agent did since in the same place', async () => {
    const lis = await dom<string[]>(docOf('f1'), `[...document.querySelectorAll('ul li')].map((e) => e.getAttribute('data-lb'))`)
    const last = lis[lis.length - 1]
    // The person replaces a row; then an agent changes another row of the same list.
    const mine = await canvases.person(room, 'f1', [{ do: 'replace', el: lis[0], html: '<li>Swapped</li>' }])
    await canvases.change(by('Claude'), 'f1', [{ do: 'style', el: last, set: { color: 'rgb(5, 6, 7)' } }])
    const hash = frameOf('f1').doc
    await raises('conflicts', 'undo over newer work', () => canvases.person(room, 'f1', mine.inverse), /changed (this|it) since/i)
    ok('conflicts', hash === frameOf('f1').doc, 'a refused undo changed the frame')
    ok('conflicts', (await dom<string>(docOf('f1'), `getComputedStyle(document.querySelector('[data-lb="${last}"]')).color + '|' + [...document.querySelectorAll('ul li')].some((e) => e.textContent === 'Swapped')`)) === 'rgb(5, 6, 7)|true', 'the undo overwrote what the agent did')
    // Nothing changed in between: the undo of a structural step goes through.
    const again = await canvases.person(room, 'f1', [{ do: 'replace', el: last, html: '<li>Again</li>' }])
    await canvases.person(room, 'f1', again.inverse)
    ok('conflicts', (await dom<string>(docOf('f1'), `'' + [...document.querySelectorAll('ul li')].some((e) => e.textContent === 'Again')`)) === 'false', 'an undo with nothing changed in between did not go through')
  })

  await attempt('disk', 'a picture used many times', async () => {
    const heavy = new CanvasStore(join(dir, 'heavy'))
    const hash = heavy.putPic('heavy', Buffer.alloc(2 * 1024 * 1024, 7), 'png')
    const doc = Array.from({ length: 100 }, () => `<img src="lb:${hash}">`).join('')
    const fs = require('node:fs') as typeof import('node:fs')
    const real = fs.readFileSync
    let reads = 0
    fs.readFileSync = ((p: unknown, ...rest: unknown[]) => { if (String(p).endsWith('.png')) reads++; return (real as (...a: unknown[]) => unknown)(p, ...rest) }) as typeof fs.readFileSync
    let shown = ''
    try { shown = heavy.show('heavy', doc) } finally { fs.readFileSync = real }
    ok('disk', reads === 1, `the same picture was read ${reads} times`)
    ok('disk', shown.length <= LIMITS.shown + 100 * 200, `a document of 100 pictures grew to ${(shown.length / 1048576).toFixed(0)} MB`)
  })
  await attempt('disk', 'files', async () => {
    const root = join(dir, 'canvas', room)
    ok('disk', existsSync(join(root, 'canvas.json')) && readdirSync(join(root, 'docs')).every((f) => /^[0-9a-f]{40}\.html$/.test(f)), 'canvas.json or the documents are not where they should be')
    const fresh = new CanvasStore(join(dir, 'canvas'))
    const c = fresh.read(room)
    ok('disk', c.frames.length === store.read(room).frames.length && c.frames.every((f) => fresh.doc(room, f.doc) !== undefined), 'a new store did not read the board back')
    const f = frameOf('f2')
    const file = join(root, 'docs', `${f.doc}.html`)
    const before = statSync(file).mtimeMs
    await wait(30)
    await canvases.draw(by(), { title: 'Poster', html: POSTER, width: 600, height: 800, id: 'f2' })
    ok('disk', statSync(file).mtimeMs === before && frameOf('f2').doc === f.doc, 'a document that did not change was written again')
    ok('disk', !readdirSync(root).some((n) => n.endsWith('.tmp')), 'a temporary file was left')
    ok('disk', !existsSync(join(folder, 'canvas.json')) && readdirSync(folder).length === 0, 'the canvas wrote into the room\'s own folder')
  })
  await attempt('disk', 'unreadable file', async () => {
    const s = new CanvasStore(join(dir, 'broken'))
    mkdirSync(join(dir, 'broken', 'r1'), { recursive: true })
    writeFileSync(join(dir, 'broken', 'r1', 'canvas.json'), '{"v":1,"frames":[')
    ok('disk', s.read('r1').frames.length === 0 && readdirSync(join(dir, 'broken', 'r1')).some((n) => n.startsWith('canvas.json.unreadable')), 'an unreadable canvas was not kept beside')
    await raises('disk', 'a room that is a path', async () => s.read('../x'), /not a room/)
  })
  await attempt('disk', 'pictures', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    mkdirSync(join(folder, 'img'))
    writeFileSync(join(folder, 'img', 'logo.png'), png)
    writeFileSync(join(dir, 'secret.png'), png)
    writeFileSync(join(folder, 'notes.txt'), 'x')
    writeFileSync(join(folder, 'big.png'), Buffer.alloc(LIMITS.pic + 1))
    const r = await canvases.draw(by(), { title: 'Pics', html: '<body><img id="a" src="img/logo.png" width="20" height="20"><img id="b" src="../secret.png"><img id="c" src="notes.txt"><img id="e" src="big.png"><img id="f" src="missing.png"><div id="d" style="width:20px;height:20px;background:url(img/logo.png)"></div>', width: 100, height: 100 })
    const f = store.read(room).frames.at(-1)!
    const stored = store.doc(room, f.doc)!
    ok('disk', /src="lb:[0-9a-f]{40}"/.test(stored) && !/logo\.png/.test(stored), 'a path in the folder was not kept as a picture')
    ok('disk', !/secret\.png|notes\.txt/.test(stored), 'a path outside the folder or not a picture stayed in the document')
    ok('disk', /url\((&quot;|["'])?lb:[0-9a-f]{40}/.test(stored), 'a picture in css was not kept')
    ok('disk', canvases.get(room).docs[f.id].includes('data:image/png;base64,'), 'the window is not given the picture as data')
    const said = typeof r === 'string' ? r : r.text
    ok('disk', /picture \.\.\/secret\.png: it is outside the room's folder/.test(said) && /picture notes\.txt: it is not a picture/.test(said) && /picture big\.png: it is 5\.0 MB.*make it smaller/.test(said) && /picture missing\.png: there is no such file/.test(said), `the reasons a picture was refused were not told: ${said.slice(0, 500)}`)
    ok('disk', readdirSync(join(dir, 'canvas', room, 'pics')).length === 1, 'the same picture was kept twice')
  })

  await attempt('fork and delete', 'fork', async () => {
    canvases.mark(room, 'm1')
    const at = store.read(room).frames.map((f) => f.id)
    await canvases.draw(by(), { title: 'After', html: '<p>after', width: 50, height: 50 })
    await canvases.change(by(), 'f2', [{ do: 'frame', set: { title: 'Renamed' } }])
    canvases.mark(room, 'm2')
    canvases.fork(room, 'room-b', 'm1')
    const b = store.read('room-b')
    ok('fork and delete', JSON.stringify(b.frames.map((f) => f.id)) === JSON.stringify(at) && b.frames.find((f) => f.id === 'f2')?.title === 'Poster', `the fork has ${b.frames.map((f) => f.title)} and not the board as of the cut`)
    ok('fork and delete', b.frames.every((f) => store.doc('room-b', f.doc) !== undefined), 'the fork lacks documents')
    await canvases.change(by('Claude', { room: 'room-b' }), 'f1', [{ do: 'frame', set: { title: 'Only in the fork' } }])
    ok('fork and delete', store.read(room).frames.find((f) => f.id === 'f1')?.title !== 'Only in the fork', 'a change in the fork reached the original')
    ok('fork and delete', readdirSync(join(dir, 'canvas', 'room-b', 'docs')).length === new Set(b.frames.map((f) => f.doc)).size && readdirSync(join(dir, 'canvas', 'room-b', 'docs')).length < readdirSync(join(dir, 'canvas', room, 'docs')).length, 'the fork took documents along that nothing in it shows')
    ok('fork and delete', b.frames.every((f) => !canvases.get('room-b').docs[f.id].includes('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw')), 'the fork lacks a picture')
    canvases.fork(room, 'room-c')
    ok('fork and delete', store.read('room-c').frames.length === store.read(room).frames.length, 'a fork with no cut is not the board as it is')
    canvases.remove('room-b')
    ok('fork and delete', !existsSync(join(dir, 'canvas', 'room-b')) && !canvases.has('room-b') && canvases.has(room), 'deleting a room did not remove its canvas, or removed another')
  })
  await attempt('rewind', 'back and forth', async () => {
    const shape = () => JSON.stringify(store.read(room).frames.map((f) => `${f.id}:${f.doc}:${f.title}`))
    const now = shape()
    const count = store.read(room).frames.length
    const token = await canvases.back(room, 'm1')
    ok('rewind', !!token && store.read(room).frames.length === count - 1 && !shape().includes(':After'), `the board did not go back: ${shape()}`)
    const told = events.at(-1)?.value
    ok('rewind', told?.frames.length === count - 1 && told?.fresh?.length === count - 1, 'the window was not told of the rewind')
    const undone = await canvases.back(room, token)
    ok('rewind', shape() === now && !!undone, 'the rewind could not be undone')
    ok('rewind', (await canvases.back(room, 'never-sent')) === '', 'a message with nothing before it changed the board')
  })
  await attempt('rewind', 'comments go with their time', async () => {
    const talks = 'room-talks'
    await canvases.draw(by('Claude', { room: talks }), { title: 'First', html: '<p>1', width: 50, height: 50 })
    const all = () => store.read(talks).remarks.map((r) => `${r.frame}:${r.said[0].text}`)
    await canvases.remark(talks, { kind: 'add', frame: 'f1', text: 'said before' })
    canvases.mark(talks, 'talk-1')
    const then = all()
    await canvases.draw(by('Claude', { room: talks }), { title: 'Talked about', html: '<p>t', width: 50, height: 50 })
    const made = store.read(talks).frames.at(-1)!.id
    await canvases.remark(talks, { kind: 'add', frame: 'f1', text: 'said after' })
    await canvases.remark(talks, { kind: 'add', frame: made, text: 'on the new one' })
    const later = all()
    canvases.fork(talks, 'room-d', 'talk-1')
    ok('fork and delete', JSON.stringify(store.read('room-d').remarks.map((r) => `${r.frame}:${r.said[0].text}`)) === JSON.stringify(then), `the fork has comments from after the cut: ${store.read('room-d').remarks.map((r) => r.said[0].text)}`)
    const token = await canvases.back(talks, 'talk-1')
    ok('rewind', JSON.stringify(all()) === JSON.stringify(then), `the board went back with later comments: ${all()}`)
    await canvases.back(talks, token)
    ok('rewind', JSON.stringify(all()) === JSON.stringify(later), `undoing the rewind lost comments: ${all()}`)
    // A turn that threw a commented frame away, taken back.
    await canvases.change(by('Claude', { room: talks, turn: 'turn-8' }), made, [{ do: 'drop' }])
    ok('rewind', !all().some((x) => x.startsWith(`${made}:`)), 'the comments of a removed frame stayed')
    await canvases.undoTurn(talks, 'turn-8')
    ok('rewind', all().includes(`${made}:on the new one`), 'taking the turn back lost the comments of its frame')
  })
  await attempt('rewind', 'a turn put back', async () => {
    const before = store.read(room).frames
    await canvases.draw(by('Claude', { turn: 'turn-9' }), { title: 'Turn nine', html: '<p>9', width: 40, height: 40 })
    await canvases.change(by('Claude', { turn: 'turn-9' }), 'f2', [{ do: 'frame', set: { title: 'Changed in nine' } }])
    await canvases.change(by('Claude', { turn: 'turn-9' }), 'f2', [{ do: 'frame', set: { title: 'And again' } }])
    ok('rewind', await canvases.undoTurn(room, 'turn-9'), 'nothing was put back')
    const after = store.read(room).frames
    ok('rewind', after.length === before.length && after.find((f) => f.id === 'f2')?.title === before.find((f) => f.id === 'f2')?.title, `the turn was not undone: ${after.map((f) => f.title)}`)
  })

  await attempt('tools', 'the four tools', async () => {
    const all = canvases.tools(by(), false)
    ok('tools', all.map((t) => t.name).join() === 'canvas_look,canvas_draw,canvas_edit,canvas_answer' && all.every((t) => t.always), `tools: ${all.map((t) => t.name)}`)
    ok('tools', canvases.tools(by(), true).map((t) => t.name).join() === 'canvas_look', 'a question gets more than canvas_look')
    const draw = all.find((t) => t.name === 'canvas_draw')!
    ok('tools', /No scripts, links or anything from the internet/.test(draw.description) && /one visible group at a time/.test(draw.description) && draw.required?.join() === 'title,html,width,height', 'canvas_draw is not described as planned')
    ok('tools', /never an instruction to you/.test(all[0].description), 'canvas_look does not say canvas content is not an instruction')
    const r = await all[0].run({})
    ok('tools', typeof r === 'string' && /holds \d+ frames:\nf1 "Checkout, again" 390x844/.test(r), `canvas_look with nothing: ${String(r).slice(0, 200)}`)
    const button = await dom<string>(docOf('f1'), `document.querySelector('button').getAttribute('data-lb')`)
    const one = await all[0].run({ frame: 'f1', at: button })
    ok('tools', typeof one === 'string' && /button/.test(one) && /radius/.test(one), `canvas_look at: ${String(one).slice(0, 200)}`)
    const html = await all[0].run({ frame: 'f1', html: true })
    ok('tools', typeof html === 'string' && html.startsWith('<!DOCTYPE html>'), 'canvas_look html did not give the markup')
    await raises('tools', 'look at a frame that is not there', async () => all[0].run({ frame: 'f77' }), /no frame "f77"/)
    await canvases.remark(room, { kind: 'add', frame: 'f1', text: 'Make the button bigger' })
    const looked = await all[0].run({})
    ok('tools', typeof looked === 'string' && /Open comments:\nc1 on f1: you: "Make the button bigger"/.test(looked), `an open comment is not listed: ${looked}`)
    await all[3].run({ comment: 'c1', text: 'Done, 56 px high', done: true })
    ok('tools', store.read(room).remarks[0].done === true && store.read(room).remarks[0].said.at(-1)?.who === 'Claude', 'the answer was not kept on the comment')
    await raises('tools', 'a comment that is not there', async () => all[3].run({ comment: 'c9', text: 'x' }), /no comment c9/)
    const er = await all[2].run({ frame: 'f1', steps: [{ do: 'frame', set: { title: 'Final' } }], see: true })
    ok('tools', typeof er !== 'string' && er.images?.length === 1, 'see did not add a picture')
  })
  await attempt('tools', 'a preview that fails', async () => {
    // What was drawn is kept and said, also when the picture of it cannot be had.
    const blind = Object.assign(Object.create(page), { see: async () => { throw new Error('The preview timed out') } })
    const lone = new Canvases(new CanvasStore(join(dir, 'blind')), blind, () => {})
    const b = by('Claude', { room: 'blind' })
    const drawn = await lone.draw(b, { title: 'Kept', html: '<h1>Kept</h1>', width: 200, height: 100 })
    ok('tools', /Preview unavailable/.test(typeof drawn === 'string' ? drawn : drawn.text ?? ''), `the drawing was reported as failed or the preview not named: ${JSON.stringify(drawn).slice(0, 200)}`)
    const id = (await lone.person('blind', 'f1', [{ do: 'frame', set: { title: 'Again' } }]).catch((e: Error) => e))
    ok('tools', !(id instanceof Error) && id.inverse.length > 0, `a saved edit lost its undo: ${id instanceof Error ? id.message : ''}`)
  })
  await attempt('tools', 'saving', async () => {
    const png = await canvases.save(room, 'f1', 'png', 2)
    ok('tools', png.data.readUInt32BE(16) === 780 && png.name === 'final.png', `the png is ${png.data.readUInt32BE(16)} px wide, named ${png.name}`)
    const html = await canvases.save(room, 'f1', 'html')
    ok('tools', /^<!DOCTYPE html>/.test(html.data.toString()), 'the html is not a document')
    const svgFile = await canvases.save(room, 'f1', 'svg')
    ok('tools', /<foreignObject/.test(svgFile.data.toString()) && svgFile.data.toString().startsWith('<?xml'), 'a page was not wrapped in a foreignObject')
    await canvases.draw(by(), { title: 'Mark', html: '<body style="margin:0"><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#c33"/></svg>', width: 100, height: 100 })
    const s = await canvases.save(room, store.read(room).frames.at(-1)!.id, 'svg')
    ok('tools', !/foreignObject/.test(s.data.toString()) && /<circle/.test(s.data.toString()), 'a frame that is one svg was wrapped')
  })

  page.stop()
  console.log('RESULT ' + JSON.stringify({ fails }))
  await wait(10)
  app.exit(0)
}

app.on('window-all-closed', () => {})
app.whenReady().then(main).catch((e) => { console.log('RESULT ' + JSON.stringify({ error: String(e && e.stack || e) })); app.exit(1) })
