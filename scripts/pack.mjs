// The pack in the dark, the picture at the top of the GitHub page and in its link previews: a row
// of wolves, each made of the characters the app draws that agent with (alphabet in electron/agents/index.ts).
// The one in front is the logo, and only the W is lit.
import { CUT, HEAD, NAME, NAME_WIDTH } from '../shared/logo.ts'
import { MONO } from '../test/lab/studio.mjs'

export const GRAPHITE = '#141619', PAPER = '#F2F0EA', ORANGE = '#F4511A', DIM = '#A3A7AE'
export const WIDE = 2560
// A character's cell, and how many shades of paper the characters come in.
const CELL = 14, LINE = 26, SHADES = 7
const LEAD = { x: 1280, h: 800 }
const PACK = [
  { name: 'Grok', set: '.:/\\|X#', x: 306, h: 400, coat: 0.42, eye: 0.85, wakes: 0.25 },
  { name: 'Gemini', set: '.,oO0@', x: 2254, h: 400, coat: 0.42, eye: 0.85, wakes: 0.4 },
  { name: 'Claude Code', short: 'Claude', set: '.:-=+*#%@', x: 720, h: 570, coat: 0.7, eye: 1, wakes: 0.65 },
  { name: 'Codex', set: '.-01', x: 1840, h: 570, coat: 0.7, eye: 1, wakes: 0.8 },
]

// The same spot always gets the same chance, so a picture comes out the same each time.
export const chance = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s) }
const cloud = (x, y) => {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v)
  const top = chance(i, j) + (chance(i + 1, j) - chance(i, j)) * a, low = chance(i, j + 1) + (chance(i + 1, j + 1) - chance(i, j + 1)) * a
  return top + (low - top) * b
}
// A row of characters inside a picture. The spaces are fixed ones, as others run together there.
export const row = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/ /g, '\u00a0')

// Rows of characters down to a line, one text for each shade. light(x, y) is how bright a spot is,
// from 0 to 1, or null where nothing stands.
function rows(light, set, strength, bottom) {
  const shades = Array.from({ length: SHADES }, () => '')
  for (let r = 0; r * LINE < bottom; r++) {
    const line = Array.from({ length: SHADES }, () => '')
    for (let c = 0; c * CELL < WIDE; c++) {
      const v = light(c * CELL + CELL / 2, r * LINE + LINE / 2, c, r)
      const shade = v == null ? -1 : Math.max(0, Math.min(SHADES - 1, Math.floor(v * SHADES)))
      const mark = v == null ? ' ' : set[Math.max(0, Math.min(set.length - 1, Math.floor((v * 0.86 + (chance(c, r) - 0.5) * 0.2 + 0.07) * set.length)))]
      for (let i = 0; i < SHADES; i++) line[i] += i === shade ? mark : ' '
    }
    line.forEach((text, i) => {
      const from = text.search(/\S/), marks = text.trim()
      // As wide as its cells, whatever face it is set in.
      if (marks) shades[i] += `<text x="${from * CELL}" y="${(r * LINE + LINE * 0.74).toFixed(1)}" textLength="${marks.length * CELL}">${row(marks)}</text>`
    })
  }
  return shades.map((t, i) => (t ? `<g fill-opacity="${Math.min(1, strength * (0.3 + 0.7 * ((i + 1) / SHADES))).toFixed(3)}">${t}</g>` : '')).join('')
}

// eyes is the line the W of every wolf stands on, wall the edge they look over, with the name under
// it. The wolves open their eyes once, from the back to the front, and what stays is the picture.
// A phone shows it so small that their names have to be larger, and then only the short ones fit.
export function pack({ height = 1280, eyes = 516, wall = 776, size = 1, more = '', round = 0, names = 36 } = {}) {
  // Smaller wolves stand further apart, so the pack always ends where the name does.
  const apart = (1160 - 41 * ((400 * size) / 88)) / 974
  const at = ({ x, h }) => { const s = (h * size) / 88, middle = 1280 + (x - 1280) * apart; return { s, middle, x: middle - 48 * s, y: eyes - 46 * s } }
  const place = ({ s, x, y }) => `transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${s.toFixed(4)})"`
  let body = rows((x, y, c, r) => {
    const v = cloud(c / 30, r / 8) * 0.7 + cloud(c / 9, r / 2.6) * 0.3
    return v < 0.3 ? null : Math.min(0.99, (v - 0.3) * 0.9 * (0.35 + 0.65 * Math.exp(-(((y - eyes) / 330) ** 2))))
  }, '..::-=+*', 0.24, wall)
  PACK.forEach((w, i) => {
    const p = at(w), t = place(p)
    body += `<clipPath id="w${i}"><path ${t} d="${HEAD}"/></clipPath>`
      + `<path ${t} d="${HEAD}" fill="${GRAPHITE}" stroke="${GRAPHITE}" stroke-width="${(20 / p.s).toFixed(2)}"/>`
      + `<g class="coat" style="animation-delay:${(w.wakes - 0.2).toFixed(2)}s"><path ${t} d="${HEAD}" fill-opacity="${(w.coat * 0.1).toFixed(3)}"/><g clip-path="url(#w${i})">`
      + rows((x, y, c, r) => {
        const X = (x - p.x) / p.s, Y = (y - p.y) / p.s
        if (X < 3 || X > 93 || Y < 1 || Y > 97) return null
        return Math.max(0.02, Math.min(0.999, 0.98 - (Math.abs(X - 48) / 41) * 0.2 - ((Y - 5) / 88) * 0.36 + (cloud(c / 6 + i * 9, r / 3) - 0.5) * 0.34))
      }, w.set, w.coat, wall)
      + `</g></g><g class="eye" style="animation-delay:${w.wakes}s"><path ${t} d="${CUT}" fill="${GRAPHITE}" stroke="${GRAPHITE}" stroke-width="${(12 / p.s).toFixed(2)}"/><path ${t} d="${CUT}" fill="${ORANGE}" fill-opacity="${w.eye}"/></g>`
      + `<text x="${p.middle.toFixed(1)}" y="${(p.y + 5 * p.s - 36).toFixed(1)}" text-anchor="middle" font-size="${names}" fill="${DIM}">${names > 36 ? w.short ?? w.name : w.name}</text>`
  })
  const front = at(LEAD), t = place(front), scale = 2320 / NAME_WIDTH
  body += `<path ${t} d="${HEAD}" fill="${GRAPHITE}" stroke="${GRAPHITE}" stroke-width="${(26 / front.s).toFixed(2)}"/>`
    + `<path class="coat" style="animation-delay:.8s" ${t} d="${HEAD}"/><g class="eye" style="animation-delay:1.1s"><path ${t} d="${CUT}" fill="${ORANGE}"/></g>`
    + `<path d="M0 ${wall}H${WIDE}V${height}H0Z" fill="${GRAPHITE}"/><path transform="translate(120 ${wall + 28}) scale(${scale.toFixed(4)})" fill-rule="evenodd" d="${NAME}"/>${more}`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDE} ${height}" width="${WIDE}" height="${height}" font-family="'IBM Plex Mono',ui-monospace,Consolas,monospace" font-size="${(CELL / 0.6).toFixed(3)}" fill="${PAPER}">`
    + `<style>${MONO}.eye{transform-box:fill-box;transform-origin:50% 62%}@media (prefers-reduced-motion:no-preference){.eye{animation:open .5s cubic-bezier(.2,.8,.2,1) backwards}.coat{animation:wake .7s ease-out backwards}}@keyframes open{from{transform:scaleY(0)}}@keyframes wake{from{opacity:.12}}</style>`
    + `<clipPath id="card"><rect width="${WIDE}" height="${height}" rx="${round}"/></clipPath><g clip-path="url(#card)"><rect width="${WIDE}" height="${height}" fill="${GRAPHITE}"/>${body}</g><rect x="1.5" y="1.5" width="${WIDE - 3}" height="${height - 3}" rx="${round && round - 1.5}" fill="none" stroke="${PAPER}" stroke-opacity="${round ? 0.13 : 0}" stroke-width="3"/></svg>\n`
}
