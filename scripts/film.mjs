// Cuts the films of test/page.mjs to the moving picture of the GitHub page: the waits go by quickly,
// and a line above the window says who does what. GitHub plays an animated WebP by itself, without
// a player. npm run build, node test/page.mjs film film-phone, then node scripts/film.mjs [film…]
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { letters } from './letters.mjs'
import { DIM, PAPER } from './pack.mjs'
import { root } from '../test/lab/isolated.mjs'
import { studio } from '../test/lab/studio.mjs'

const only = process.argv.slice(2), to = join(root, '.github/assets/page')
// How wide each is, how much larger than it is shown, how high the window in it is, and how much of
// the window stays out at the top: a bar with no room for itself in one as narrow as a phone. A
// window's own ground is the plate's, as in scripts/page.mjs.
const FILMS = { film: [1660, 2, 1056, 0], 'film-phone': [984, 2.4, 1344, 132] }
const SHEET = '#111216', EDGE = 'rgba(242,240,234,.13)', STEP = 80, QUALITY = 0.74
// What the line says from a moment on, and how many seconds the film takes to the next. A moment
// that is there twice stands still for as long as the first says.
const CUTS = [
  ['typing', 2.5, 'SAY IT ONCE', 'One message, in your own words.'],
  ['sent', 0.8],
  ['leads', 1.7, 'CLAUDE LEADS', 'It splits the work and gives Grok the first question.'],
  ['searches', 1.5, 'GROK SEARCHES', 'It checks X for what people want from a hackathon.'],
  ['found', 2.6],
  ['brief', 1.3],
  ['draws', 2.1, 'CODEX DRAWS', 'Claude asked for a banner, and Codex can make pictures.'],
  ['banner', 1.2],
  ['banner', 0.6],
  ['writes', 2, 'CLAUDE WRITES', 'The announcement, built on what Grok found.'],
  ['tests', 1.6, 'CODEX TESTS', 'The page is up. Now the tests run.'],
  ['passed', 2],
  ['proved', 2.8, 'PROVED', 'The tests passed after the last edit, so the claim counts.'],
  ['end', 2.4],
]

const { page, close } = await studio()
// One picture of the film: the line, the window and the edge. What comes back is only the part that
// changed since the last one, and in it only the blocks that did are seen.
const stage = ({ W, H, TOP, K, SKIP, SHEET, EDGE, PAPER, DIM }) => {
  const c = document.querySelector('canvas'), g = c.getContext('2d', { willReadFrequently: true }), B = 16
  c.width = W; c.height = H
  let last
  const webp = (from, quality) => new Promise((done) => from.toBlob(async (b) => {
    const r = new FileReader()
    r.onload = () => done(r.result.slice(r.result.indexOf(',') + 1))
    r.readAsDataURL(b)
  }, 'image/webp', quality))
  window.picture = async ({ png, d, line, quality, whole }) => {
    const shot = new Image()
    shot.src = 'data:image/png;base64,' + png
    await shot.decode()
    g.clearRect(0, 0, W, H)
    g.save()
    g.beginPath(); g.roundRect(0, 0, W, H, 13.5 * K); g.clip()
    g.fillStyle = SHEET; g.fillRect(0, 0, W, H)
    g.drawImage(shot, 0, SKIP, shot.width, shot.height - SKIP, 0, TOP, W, H - TOP)
    g.fillStyle = EDGE; g.fillRect(0, TOP - 2, W, 2)
    g.restore()
    g.save(); g.translate(20 * K, 20 * K); g.scale(28 * K / 72, 28 * K / 72); g.fillStyle = PAPER; g.fill(new Path2D(d), 'evenodd'); g.restore()
    g.font = `${13 * K}px 'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif`; g.fillStyle = DIM; g.fillText(line, 20 * K, 71.5 * K)
    g.strokeStyle = EDGE; g.lineWidth = 2; g.beginPath(); g.roundRect(1, 1, W - 2, H - 2, 13.5 * K - 1); g.stroke()
    if (whole) return { x: 0, y: 0, w: W, h: H, data: await webp(c, quality) }
    const now = new Uint32Array(g.getImageData(0, 0, W, H).data.buffer), cols = Math.ceil(W / B), changed = new Set()
    if (last) {
      for (let i = 0; i < now.length; i++) if (now[i] !== last[i]) { const x = i % W; changed.add(((i - x) / W >> 4) * cols + (x >> 4)); i += B - 1 - (x % B) }
    } else for (let i = 0; i < cols * Math.ceil(H / B); i++) changed.add(i)
    last = now
    if (!changed.size) return null
    const xs = [...changed].map((i) => i % cols), ys = [...changed].map((i) => Math.floor(i / cols))
    const x = Math.min(...xs) * B, y = Math.min(...ys) * B, w = Math.min(W, (Math.max(...xs) + 1) * B) - x, h = Math.min(H, (Math.max(...ys) + 1) * B) - y
    const canvas = (w, h, alpha) => { const el = Object.assign(document.createElement('canvas'), { width: w, height: h }); return [el, el.getContext('2d', { alpha })] }
    const [small, s] = canvas(Math.ceil(w / B), Math.ceil(h / B), false), [part, p] = canvas(w, h, false), [mask, m] = canvas(w, h, true)
    // Next to the blocks that are seen stands what is really there, as the codec blurs one into the
    // other. Further off it is the average of each block, which costs nothing.
    s.fillStyle = SHEET; s.fillRect(0, 0, w, h)
    s.drawImage(c, x, y, w, h, 0, 0, w / B, h / B)
    p.imageSmoothingEnabled = false
    p.drawImage(small, 0, 0, small.width * B, small.height * B)
    for (const [q, out] of [[p, 1], [m, 0]]) {
      q.beginPath()
      for (const i of changed) q.rect((i % cols - out) * B - x, (Math.floor(i / cols) - out) * B - y, B + 2 * out * B, B + 2 * out * B)
      q.clip()
      q.drawImage(c, x, y, w, h, 0, 0, w, h)
    }
    return { x, y, w, h, data: await webp(part, quality), clear: await webp(mask, 0.1) }
  }
}

const u24 = (n) => [n & 255, (n >> 8) & 255, n >> 16]
const chunk = (id, ...body) => { const b = Buffer.concat(body), n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([Buffer.from(id), n, b, Buffer.alloc(b.length & 1)]) }
// The parts of that kind in a still WebP: ALPH is how clear it is where, VP8 the picture.
const parts = (data, kind) => {
  const webp = Buffer.from(data, 'base64'), kept = []
  for (let i = 12, end; i < webp.length; i = end) {
    const size = webp.readUInt32LE(i + 4)
    end = i + 8 + size + (size & 1)
    if (webp.toString('latin1', i, i + 4) === kind) kept.push(webp.subarray(i, end))
  }
  return Buffer.concat(kept)
}

async function cut(name, [W, K, high, SKIP]) {
  const from = join(root, 'test/shots/page', name), TOP = Math.round(96 * K), H = TOP + high
  const { times, marks } = JSON.parse(readFileSync(join(from, 'film.json'), 'utf8'))
  await page.setContent('<!doctype html><canvas></canvas>')
  await page.evaluate(stage, { W, H, TOP, K, SKIP, SHEET, EDGE, PAPER, DIM })
  const first = (at) => Math.max(0, times.findIndex((t) => t >= at))
  const show = async (at, [, , text, line], more) => page.evaluate((o) => window.picture(o), { png: readFileSync(join(from, String(first(at)).padStart(4, '0') + '.png')).toString('base64'), d: letters(text).d, line, ...more })
  const frames = []
  let said, clock = 0, due = 0
  for (const [i, cut] of CUTS.entries()) {
    if (cut[2]) said = cut
    const start = marks[cut[0]], stop = marks[CUTS[i + 1]?.[0]] ?? start
    for (due += cut[1] * 1000; clock < due; clock += STEP) {
      const made = await show(start + (stop - start) * (1 - (due - clock) / (cut[1] * 1000)), said, { quality: QUALITY })
      if (made) frames.push({ ...made, time: STEP })
      else frames.at(-1).time += STEP
    }
  }
  const body = Buffer.concat([
    chunk('VP8X', Buffer.from([0x12, 0, 0, 0, ...u24(W - 1), ...u24(H - 1)])),
    chunk('ANIM', Buffer.alloc(6)),
    ...frames.map(({ x, y, w, h, time, data, clear }) => chunk('ANMF', Buffer.from([...u24(x / 2), ...u24(y / 2), ...u24(w - 1), ...u24(h - 1), ...u24(time), 0]), parts(clear, 'ALPH'), parts(data, 'VP8 '))),
  ])
  const film = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), body])
  film.writeUInt32LE(film.length - 8, 4)
  writeFileSync(join(to, name + '.webp'), film)
  // For everyone who asked their computer for less motion.
  const still = await show(marks.banner, CUTS.find(([moment]) => moment === 'draws'), { quality: 0.9, whole: true })
  writeFileSync(join(to, name + '-still.webp'), Buffer.from(still.data, 'base64'))
  console.log(`page/${name}.webp ${Math.round(film.length / 1024)} KB, ${frames.length} pictures in ${(clock / 1000).toFixed(1)} s, ${W}×${H}`)
}

try {
  for (const [name, how] of Object.entries(FILMS)) if (!only.length || only.includes(name)) await cut(name, how)
} finally { await close() }
