// Draws every icon and picture of the logo from the lines in shared/logo.ts: the app's icons, the
// phone's and the Store's in build/, and the logo files in .github/assets. scripts/page.mjs makes
// the pictures of the GitHub page and the link previews.
// npm run build, then node scripts/brand.mjs. It draws in the lab's hidden window.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { launch, root } from '../test/lab/isolated.mjs'
import { BOX, CUT, HEAD, MARK, NAME, NAME_AT, NAME_WIDTH } from '../shared/logo.ts'

const GRAPHITE = '#141619', PAPER = '#F2F0EA', ORANGE = '#F4511A'
const save = (path, data) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), data); console.log(path) }

// ---- Files with lines in them, for anyone who needs the logo.
const svg = (box, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(' ')}">${body}</svg>\n`
const name = `<path transform="translate(${NAME_AT.join(' ')})" d="${NAME}"/>`
for (const [ink, colour] of [['ink', GRAPHITE], ['paper', PAPER]]) {
  save(`.github/assets/mark-${ink}.svg`, svg(BOX, `<path fill="${colour}" fill-rule="evenodd" d="${MARK}"/>`))
  save(`.github/assets/name-${ink}.svg`, svg([0, 0, NAME_WIDTH, 72], `<path fill="${colour}" fill-rule="evenodd" d="${NAME}"/>`))
  save(`.github/assets/logo-${ink}.svg`, svg([BOX[0], BOX[1], NAME_AT[0] + NAME_WIDTH - BOX[0], BOX[3]], `<g fill="${colour}" fill-rule="evenodd"><path d="${MARK}"/>${name}</g>`))
}

const s = (824 * 0.68) / 88
save('.github/assets/icon.svg', svg([0, 0, 1024, 1024], `<rect x="100" y="100" width="824" height="824" rx="185" fill="${GRAPHITE}"/><g transform="translate(512 512) scale(${s.toFixed(4)}) translate(-48 -49)"><path fill="${PAPER}" d="${HEAD}"/><path fill="${ORANGE}" d="${CUT}"/></g>`))

// ---- Pictures. A tile is the head on graphite: how far it stands in from the edge, how round its
// corners are and how much of it the head fills, each as a share. macOS wants air around its icons;
// Windows shows them down to 16 pixels, where the head has to fill the tile and its W is cut bolder,
// by so many units of the logo's grid; a phone cuts its own shape out of a full square.
const AIR = { inset: 100 / 1024, round: 0.225, fill: 0.68 }
const FULL = { inset: 0, round: 0.2, fill: 0.78 }
const SMALL = { inset: 0, round: 0.2, fill: 0.86 }
const SQUARE = { inset: 0, round: 0, fill: 0.62 }
const BOLD = { 16: 3.4, 20: 2.6, 24: 2, 32: 1 }
const ICO = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const jobs = [
  ['build/icon-1024.png', 1024, 1024, AIR],
  ['build/phone-192.png', 192, 192, SQUARE],
  ['build/phone-512.png', 512, 512, SQUARE],
  ['build/appx/LargeTile.png', 310, 310, { ...AIR, side: 206 }],
  ['build/appx/SmallTile.png', 71, 71, { ...SMALL, side: 55 }],
  ['build/appx/Square150x150Logo.png', 150, 150, { ...AIR, side: 100 }],
  ['build/appx/Square44x44Logo.png', 44, 44, SMALL],
  ['build/appx/StoreLogo.png', 50, 50, SMALL],
  ['build/appx/Wide310x150Logo.png', 310, 150, { ...AIR, side: 100 }],
  ['.github/assets/icon.png', 256, 256, AIR],
  ...ICO.map((n) => [`ico/${n}`, n, n, { ...(n > 48 ? FULL : SMALL), bold: BOLD[n] }]),
]

const { page, close } = await launch()
try {
  const drawn = await page.evaluate(({ jobs, HEAD, CUT, GRAPHITE, PAPER, ORANGE }) => jobs.map(([, w, h, how]) => {
    // Drawn four times as large and made small afterwards, so both halves of the head come out alike.
    const sheet = (k) => Object.assign(document.createElement('canvas'), { width: w * k, height: h * k })
    const large = sheet(4), g = large.getContext('2d')
    g.scale(4, 4)
    const side = how.side ?? Math.min(w, h) * (1 - 2 * how.inset)
    g.fillStyle = GRAPHITE
    g.beginPath()
    g.roundRect((w - side) / 2, (h - side) / 2, side, side, side * how.round)
    g.fill()
    // The head is 88 of its grid high and its middle is at 48 49.
    const s = (side * how.fill) / 88
    g.translate(w / 2, h / 2)
    g.scale(s, s)
    g.translate(-48, -49)
    g.fillStyle = PAPER
    g.fill(new Path2D(HEAD))
    g.clip(new Path2D(HEAD))
    g.fillStyle = g.strokeStyle = ORANGE
    g.fill(new Path2D(CUT))
    g.lineWidth = how.bold ?? 0
    if (how.bold) g.stroke(new Path2D(CUT))
    const canvas = sheet(1), small = canvas.getContext('2d')
    small.imageSmoothingQuality = 'high'
    small.drawImage(large, 0, 0, w, h)
    return canvas.toDataURL('image/png').split(',')[1]
  }), { jobs, HEAD, CUT, GRAPHITE, PAPER, ORANGE })
  const png = new Map(jobs.map(([path], i) => [path, Buffer.from(drawn[i], 'base64')]))
  for (const [path, data] of png) if (!path.startsWith('ico/')) save(path, data)
  save('build/icon.ico', ico(ICO.map((n) => [n, png.get(`ico/${n}`)])))
} finally { await close() }

// The icon file of Windows: a list of the sizes, then a PNG for each.
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let at = head.length
  images.forEach(([n, data], i) => {
    const e = 6 + 16 * i
    head.writeUInt8(n % 256, e)
    head.writeUInt8(n % 256, e + 1)
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(data.length, e + 8)
    head.writeUInt32LE(at, e + 12)
    at += data.length
  })
  return Buffer.concat([head, ...images.map(([, data]) => data)])
}
