// Makes the pictures of the GitHub page: the pack at its top and in the link previews, the
// thumbnails with real parts of the app, and the buttons. All of it is dark, on both of GitHub's
// themes. npm run build, node test/page.mjs for the parts, then node scripts/page.mjs [name…]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { letters } from './letters.mjs'
import { DIM, GRAPHITE, ORANGE, PAPER, WIDE, chance, pack, row } from './pack.mjs'
import { BRANDS } from '../src/ui/brands.ts'
import { root } from '../test/lab/isolated.mjs'
import { MONO, studio } from '../test/lab/studio.mjs'

const only = process.argv.slice(2)
const SHEET = '#111216', EDGE = 'rgba(242,240,234,.13)'
const save = (path, data) => { writeFileSync(join(root, '.github/assets', path), data); console.log(path, Math.round(data.length / 1024) + ' KB') }
const shot = (name) => readFileSync(join(root, 'test/shots/page', name + '.png'))
const src = (name) => `data:image/png;base64,${shot(name).toString('base64')}`

// ---- A plate is three times the size it is shown at: 1230 wide beside another, 2490 alone. So are
// the parts, which is why they stand on it as large as in the app. The app has the same ground, so
// they need no frame, and what is too long runs off.
const HALF = 1230, FULL = 2490
const title = (text, x, y, high = 84) => { const { d, width } = letters(text), k = high / 72; return `<svg style="left:${x}px;top:${y}px" width="${width * k}" height="${high}" viewBox="0 0 ${width} 72"><path fill="${PAPER}" fill-rule="evenodd" d="${d}"/></svg>` }
const part = (name, x, y, { size = 1, more = '' } = {}) => `<img src="${src(name)}" style="left:${x}px;top:${y}px;width:${shot(name).readUInt32BE(16) * size}px;${more}">`
const plate = (wide, high, name, line, body) => `<style>
  .plate{position:relative;overflow:hidden;border-radius:40px;background:${SHEET};font-family:'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif}
  .plate>*,.plate div>*{position:absolute}
  .plate em{font:30px/40px 'IBM Plex Mono';color:${DIM};white-space:nowrap}
  .plate p{left:60px;top:173px;font-size:39px;line-height:54px;color:${DIM};white-space:nowrap}
  .plate>b{inset:0;border-radius:40px;box-shadow:inset 0 0 0 3px ${EDGE}}
</style><div class="plate" style="width:${wide}px;height:${high}px">${body}${title(name, 60, 60)}<p>${line}</p><b></b></div>`

const LOW = 1170
const PLATES = {
  'prove-it': [HALF, LOW, 'PROVE IT', '“All tests pass” only counts after a run that passed.', () => part('proof', 60, 300) + part('proof-run', 138, 752)],
  'keeps-going': [HALF, LOW, 'KEEPS GOING', 'Claude hits its limit. Codex carries on with the same memory.', () => part('relay', 60, 300)],
  'short-leash': [HALF, LOW, 'SHORT LEASH', 'In Auto, agents work in your folder and ask about the rest.', () => part('leash-say', 60, 300) + part('leash', 138, 578, { more: 'border-radius:36px' })],
  rewind: [HALF, LOW, 'REWIND', 'The folder is saved before each message, so you can go back.', () => part('rewind', 376, 294) + part('changes', 60, 564, { more: 'border-radius:42px' })],
  'night-shift': [HALF, LOW, 'NIGHT SHIFT', 'Flows run on a schedule, each in a room of its own.', () => part('flows', 60, 300, { size: 0.88 })],
  'limits-in-sight': [HALF, LOW, 'LIMITS IN SIGHT', 'What each plan has left, and when it starts over.', () => part('limits', -18, 216)],
  'pocket-pack': [HALF, LOW, 'POCKET PACK', 'Your rooms on your phone: read along, answer, approve.', () => ['phone-rooms', 'phone-room'].map((n, i) => part(n, 60 + i * 960, 306, { size: 0.782, more: `border-radius:60px;box-shadow:0 0 0 3px ${EDGE}` })).join('')],
  'make-it-yours': [HALF, LOW, 'MAKE IT YOURS', 'Say what the app should do, and an agent builds it in.', () => part('workshop-ask', 60, 300) + part('workshop', 60, 666)],
  'hand-it-over': [FULL, 1686, 'HAND IT OVER', 'Claude hands Grok the search and Codex the banner.', () => part('handover-ask', FULL - 60 - 1245, 60) + part('handover-grok', 60, 408, { size: 0.97 }) + part('handover-claude', 1320, 408, { size: 0.97 }) + part('handover-codex', 1320, 756, { size: 0.97 })],
  'side-by-side': [FULL, 1050, 'SIDE BY SIDE', 'One message to the whole crew. Keep the answer you like.', () => part('side-ask', FULL - 60 - 841, 76) + part('side', 60, 294)],
  'drawing-board': [FULL, 1440, 'DRAWING BOARD', 'The crew draws on a canvas, and you comment on it.', () => part('board', -145, -121, { size: 0.746 })],
  'the-library': [FULL, 1347, 'THE LIBRARY', 'Start from a playbook, switch on a tool, open a ready room.', () => shelf(60, 304, 'Playbooks 64', ['fix', 0], ['research', 480]) + shelf(868, 304, 'Tools 21', ['tools', 0]) + shelf(1677, 304, 'Packs 10', ['software', 0], ['writing', 451])],
  'seven-coats': [FULL, 1230, 'SEVEN COATS', 'Seven themes, each with a night and a day.', () => coats(['Wolfpack', 'Lagoon', 'Cobalt', 'Meadow', 'Dusk', 'Glacier', 'Koi'], FULL, 328, 846, 0.88)],
}
// A phone shows the wide ones at less than half their size, so it gets them as narrow as the others.
const PHONE = {
  'hand-it-over': [2310, () => part('handover-ask-narrow', HALF - 60 - 978, 300, { size: 0.97 }) + part('handover-grok', 60, 690, { size: 0.97 }) + part('handover-claude', 60, 1974, { size: 0.97 })],
  'side-by-side': [1420, () => part('side-ask-narrow', HALF - 60 - 750, 300) + part('side-narrow', 60, 480)],
  'drawing-board': [1650, () => `<div style="left:0;top:270px;width:${HALF}px;height:1380px;overflow:hidden;box-shadow:inset 0 3px 0 ${EDGE}">${part('board', -1548, -240, { size: 0.8 })}</div>`],
  'the-library': [2232, () => shelf(60, 304, 'Playbooks 64', ['fix-narrow', 0]) + shelf(60, 867, 'Tools 21', ['tools-narrow', 0]) + shelf(60, 1694, 'Packs 10', ['software-narrow', 0])],
  'seven-coats': [1254, () => coats(['Wolfpack', 'Lagoon', 'Cobalt', 'Meadow'], HALF, 296, 402, 0.75) + coats(['Dusk', 'Glacier', 'Koi'], HALF, 796, 402, 0.75)],
}

// How many the Library has of a kind, and under that a few of them.
function shelf(x, y, label, ...parts) {
  return `<em style="left:${x}px;top:${y}px">${label}</em>` + parts.map(([name, down]) => part('library-' + name, x, y + 68 + down)).join('')
}

// The same strip of the bar at the side in every theme, from the button down.
function coats(themes, wide, y, high, size) {
  const each = wide / themes.length
  return themes.map((name, i) => `<div style="left:${i * each}px;top:${y + 56}px;width:${each + 1}px;height:${high}px;overflow:hidden">${part('theme-' + name.toLowerCase(), -24 * size, -168 * size, { size })}</div>`
    + `<em style="left:${i * each + (i ? 26 : 60)}px;top:${y}px">${name}</em>`).join('')
}

// Every agent Wolfpack knows, as the app draws it: its logo out of the characters it writes in. Under
// them the makers whose API keys work too. All of it is type and outlines, so it is an SVG.
const AGENTS = [
  ['Claude Code', 'claude', '.:-=+*#%@'], ['Codex', 'codex', '.-01'], ['Grok Build', 'grok', '.:/\\|X#'], ['Antigravity', 'antigravity', '.,oO0@'], ['Gemini CLI', 'gemini', '.,oO0@'], ['Kimi Code', 'kimi', '.:oO@'],
  ['Qwen Code', 'qwen', '.:+xX#'], ['Devin', 'devin', '.-+=#'], ['Muse Code', 'muse', '.~:=%M'], ['OpenCode', 'opencode', '.:+*#'], ['Qoder', 'qoder', '.:+*#'], ['Crush', 'crush', '.:+*#'],
  ['Aider', 'aider', '.:+*#'], ['Goose', 'goose', '.:+*#'], ['Amp', 'amp', '.:+*#'], ['Ollama', 'ollama', '.:;il!IH#'], ['LM Studio', 'lmstudio', '.-=≡#'], ['llama.cpp', 'llamacpp', '.,:;+*'],
]
const KEYS = ['claude', 'openai', 'gemini', 'grok', 'openrouter', 'deepseek', 'mistral', 'groq', 'kimi', 'qwen', 'together', 'fireworks', 'cerebras', 'nvidia', 'deepinfra', 'perplexity']
async function roster(phone) {
  // Three rows of six, or for a phone five of four with the makers in what the last one has left.
  const [wide, high, across, CW, top, step] = phone ? [HALF, 2010, 4, 8, 296, 344] : [FULL, 1770, 6, 10.4, 316, 424]
  const COLS = 30, ROWS = 18, CH = CW / 0.6, side = COLS * CW, column = (wide - 120 - side) / (across - 1)
  const logos = await page.evaluate(({ marks, COLS, ROWS }) => marks.map((paths) => {
    // How much of each cell the logo covers.
    const S = 6, c = Object.assign(document.createElement('canvas'), { width: COLS * S, height: ROWS * S }), g = c.getContext('2d', { willReadFrequently: true }), room = ROWS - 1
    g.scale((COLS * S) / ROWS, S)
    g.translate((ROWS - room) / 2, (ROWS - room) / 2)
    g.scale(room / 24, room / 24)
    for (const d of paths) g.fill(new Path2D(d), 'evenodd')
    const { data } = g.getImageData(0, 0, c.width, c.height)
    return Array.from({ length: COLS * ROWS }, (_, i) => {
      let sum = 0
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) sum += data[((Math.floor(i / COLS) * S + y) * c.width + (i % COLS) * S + x) * 4 + 3]
      return sum / (S * S * 255)
    })
  }), { marks: AGENTS.map(([, id]) => BRANDS[id]), COLS, ROWS })
  const agents = AGENTS.map(([name, , set], n) => {
    // Two shades: the edge of a logo and what it covers.
    const shades = [[0.12, 0.6, 0.55], [0.6, 2, 0.94]].map(([low, high, tone]) => `<g fill-opacity="${tone}">${Array.from({ length: ROWS }, (_, r) => {
      const text = Array.from({ length: COLS }, (_, c) => {
        const v = logos[n][r * COLS + c]
        return v >= low && v < high ? set[Math.max(0, Math.min(set.length - 1, Math.floor((v * 0.92 + (chance(c, r) - 0.5) * 0.24 + 0.04) * set.length)))] : ' '
      }).join(''), marks = text.trim()
      return marks && `<text x="${(text.search(/\S/) * CW).toFixed(1)}" y="${((r + 0.74) * CH).toFixed(1)}" textLength="${(marks.length * CW).toFixed(1)}">${row(marks)}</text>`
    }).join('')}</g>`).join('')
    return `<g transform="translate(${(60 + (n % across) * column).toFixed(1)} ${top + Math.floor(n / across) * step})">${shades}<text y="${side + 50}" font-size="36">${name}</text></g>`
  }).join('')
  const words = 'API keys of 16 makers', at = phone ? [640, 1722] : [60, 1681]
  const keys = KEYS.map((id, i) => `<path transform="translate(${phone ? `${640 + (i % 8) * 68} ${1770 + Math.floor(i / 8) * 92}` : `${640 + i * 112} 1636`}) scale(${phone ? 2.25 : 2.75})" d="${BRANDS[id].join('')}"/>`).join('')
  const { d } = letters('THE PACK')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${wide} ${high}" width="${wide}" height="${high}" font-family="'IBM Plex Mono',ui-monospace,Consolas,monospace" font-size="${CH.toFixed(3)}" fill="${PAPER}"><style>${MONO}</style>`
    + `<rect x="1.5" y="1.5" width="${wide - 3}" height="${high - 3}" rx="38.5" fill="${SHEET}" stroke="${PAPER}" stroke-opacity=".13" stroke-width="3"/><path transform="translate(60 60) scale(${(84 / 72).toFixed(5)})" fill-rule="evenodd" d="${d}"/>`
    + `<text x="60" y="213" font-family="'Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,sans-serif" font-size="39" fill="${DIM}">Bring the ones you have. Each keeps its own login and plan.</text>${agents}`
    + `${phone ? '' : `<path d="M60 1591.5H${FULL - 60}" stroke="${PAPER}" stroke-opacity=".13" stroke-width="3"/>`}<text x="${at[0]}" y="${at[1]}" font-size="36" fill="${DIM}">${words}</text><g fill="${DIM}" fill-rule="evenodd">${keys}</g></svg>\n`
}

// A button is lettered like the name. The orange one is the only one of its kind on the page.
const button = (text, ground, ink, edge) => {
  const { d, width } = letters(text), k = 21 / 72, w = Math.round(width * k + 56), h = 56
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="9.5" fill="${ground}"${edge ? ` stroke="${edge}"` : ''}/><path transform="translate(28 17.5) scale(${k.toFixed(5)})" fill="${ink}" fill-rule="evenodd" d="${d}"/></svg>\n`
}

const { page, picture, close } = await studio()
const jobs = {
  hero: async () => {
    save('page/hero.svg', pack({ round: 41 }))
    save('page/hero-phone.svg', pack({ round: 41, names: 78 }))
  },
  // What GitHub and other sites show for a link. The line under the name is as wide as the name.
  social: async () => {
    for (const [file, w, h] of [['social-github', 1280, 640], ['social-web', 1200, 630]]) {
      const height = Math.round((WIDE * h) / w), down = (height - 1280) / 2
      const line = `<text x="120" y="${1160 + down}" textLength="2320" lengthAdjust="spacingAndGlyphs" font-family="'Segoe UI Variable Display','Segoe UI',system-ui,sans-serif" font-size="78" fill="${DIM}">The AI tools you already pay for, working together in one room.</text>`
      const svg = pack({ height, eyes: 436 + down, wall: 664 + down, size: 0.875, more: line })
      for (const scale of [1, 2]) save(`${file}${scale > 1 ? '@2x' : ''}.png`, await picture(w, h, svg.replace(/width="2560" height="\d+"/, `width="${w}" height="${h}"`), { scale }))
    }
  },
  buttons: async () => {
    save('page/download.svg', button('DOWNLOAD', ORANGE, GRAPHITE))
    save('page/set-up.svg', button('SET IT UP', SHEET, PAPER, '#3a3b41'))
    save('page/made-by.svg', button('MADE BY TCMMI', SHEET, PAPER, '#3a3b41'))
  },
  ...Object.fromEntries(Object.entries(PLATES).map(([file, [w, h, name, line, body]]) => [file, async () => {
    for (const [to, wide, high, draw] of [[file, w, h, body], ...(PHONE[file] ? [[file + '-phone', HALF, ...PHONE[file]]] : [])]) save(`page/${to}.webp`, await picture(wide, high, plate(wide, high, name, line, draw()), { type: 'webp', quality: 92 }))
  }])),
  'the-pack': async () => {
    save('page/the-pack.svg', await roster())
    save('page/the-pack-phone.svg', await roster(true))
  },
  // Whole windows. The bar at the top has no room in one as narrow as a phone, so it stays out.
  windows: async () => {
    const frame = async (name, wide, high, up, round) => save(`page/window-${name}.webp`, await picture(wide, high, `<style>div{position:relative;width:${wide}px;height:${high}px;border-radius:${round}px;overflow:hidden}img{width:100%;display:block;margin-top:-${up}px}b{position:absolute;inset:0;border-radius:${round}px;box-shadow:inset 0 0 0 ${round / 12}px ${EDGE}}</style><div><img src="${src('window-' + name)}"><b></b></div>`, { type: 'webp', quality: 90 }))
    for (const name of ['home', 'room', 'agents', 'library', 'flows', 'usage']) await frame(name, 2880, 1800, 0, 48)
    await frame('home-phone', HALF, 2181, 157, 40)
  },
}

mkdirSync(join(root, '.github/assets/page'), { recursive: true })
try {
  for (const [name, make] of Object.entries(jobs)) if (!only.length || only.includes(name)) await make()
} finally { await close() }
