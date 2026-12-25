import { useEffect, useRef } from 'react'
import { along, DAY_FLOOR } from './Band'
import { cells, outline, still } from './bits'

// An agent's mark drawn large, out of the characters it writes in everywhere else: its own
// alphabet, thin where the mark ends and dense inside it. It stands still until it is `awake`,
// while the pointer is on it or its agent works, and then a light passes through it.

const CW = 5.4, CH = 9, COLS = 30, ROWS = 18
export const EMBLEM = { width: COLS * CW, height: ROWS * CH }
const FRAME = 40, REVEAL = 620

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}

// How much of each cell the mark covers, worked out once for each mark.
const masks = new Map<string, Float32Array>()
function cover(seed: string) {
  const known = masks.get(seed)
  if (known) return known
  const S = 4, out = new Float32Array(COLS * ROWS)
  const el = Object.assign(document.createElement('canvas'), { width: COLS * S, height: ROWS * S })
  const ctx = el.getContext('2d', { willReadFrequently: true })
  if (!ctx) return out
  const side = Math.min(EMBLEM.width, EMBLEM.height) - CH
  ctx.scale(S / CW, S / CH)
  ctx.translate((EMBLEM.width - side) / 2, (EMBLEM.height - side) / 2)
  const paths = outline(seed)
  if (paths) {
    ctx.scale(side / 24, side / 24)
    for (const d of paths) ctx.fill(new Path2D(d), 'evenodd')
  } else {
    ctx.scale(side / 7, side / 7)
    for (const [x, y] of cells(seed)) { ctx.beginPath(); ctx.arc(x + 0.5, y + 0.5, 0.46, 0, 7); ctx.fill() }
  }
  const px = ctx.getImageData(0, 0, el.width, el.height).data
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    let sum = 0
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) sum += px[((r * S + y) * el.width + c * S + x) * 4 + 3]
    out[r * COLS + c] = sum / (S * S * 255)
  }
  masks.set(seed, out)
  return out
}

export function Emblem({ seed, alphabet, awake = false, late = 0 }: { seed: string; alphabet: string; awake?: boolean; late?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const on = useRef(awake)
  const wake = useRef<() => void>(() => {})
  on.current = awake

  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')
    if (!ctx) return
    const mask = cover(seed), chars = [...(alphabet || '.:+*#')]
    const dpr = Math.min(2, devicePixelRatio || 1)
    el.width = Math.round(EMBLEM.width * dpr)
    el.height = Math.round(EMBLEM.height * dpr)
    let raf = 0, drawn = 0, light = 0, seen = true
    const from = performance.now() + late
    let ramp: string[] = []

    const colours = () => {
      const css = getComputedStyle(document.documentElement)
      const stops = [1, 2, 3, 4].map((i) => css.getPropertyValue(`--glyph-${i}`).trim())
      const ink = css.getPropertyValue('--ink').trim() || '#ececf1'
      const ground = css.getPropertyValue('--sheet').trim() || '#111216'
      const day = document.documentElement.dataset.theme === 'light'
      // Without a theme's own ramp the mark goes from the page to the ink.
      const own = document.documentElement.hasAttribute('data-glyphs') && stops.every(Boolean)
      const all = own ? stops : [ground, ink]
      ramp = Array.from({ length: 12 }, (_, i) => along(all, (day && own ? DAY_FLOOR : 0) + (1 - (day && own ? DAY_FLOOR : 0)) * (i / 11)))
    }

    const draw = (now: number) => {
      const quiet = still()
      const k = quiet ? 1 : Math.max(0, Math.min(1, (now - from) / REVEAL))
      light += ((on.current && !quiet ? 1 : 0) - light) * 0.12
      const t = now / 1000
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, EMBLEM.width, EMBLEM.height)
      ctx.font = `${CH}px "IBM Plex Mono", ui-monospace, monospace`
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const v = mask[r * COLS + c], h = hash(c, r)
        const shown = Math.max(0, Math.min(1, k * 1.7 - h * 0.7))
        if (!shown) continue
        // Around the mark a thin weave that thins out to nothing before the edge.
        const far = Math.hypot((c + 0.5) / COLS - 0.5, (r + 0.5) / ROWS - 0.5) * 2
        if (v < 0.12) {
          if ((c + r) % 2 || far > 1) continue
          ctx.globalAlpha = 0.5 * (1 - far) * shown
          ctx.fillStyle = ramp[3]
          ctx.fillText('.', (c + 0.5) * CW, (r + 0.5) * CH)
          continue
        }
        const sweep = Math.exp(-(((c + r * 0.8 - ((t * 26) % (COLS + ROWS + 34)) + 12) / 4.5) ** 2))
        const loud = Math.min(1, 0.36 + 0.3 * v + 0.1 * (h - 0.5) + light * (0.12 + 0.4 * sweep))
        const at = Math.min(chars.length - 1, Math.floor(Math.min(0.999, v * 0.92 + (h - 0.5) * 0.24 + 0.04) * chars.length))
        ctx.globalAlpha = shown
        ctx.fillStyle = ramp[Math.round(loud * 11)]
        ctx.fillText(chars[Math.max(0, at)], (c + 0.5) * CW, (r + 0.5) * CH)
      }
      ctx.globalAlpha = 1
      return k < 1 || on.current || light > 0.02
    }

    // Runs while there is something to see: appearing, awake, or the light dying down.
    const loop = (now: number) => {
      raf = 0
      if (!seen || document.hidden) return
      if (now - drawn < FRAME) { raf = requestAnimationFrame(loop); return }
      drawn = now
      if (draw(now) && !still()) raf = requestAnimationFrame(loop)
    }
    wake.current = () => { if (!raf) raf = requestAnimationFrame(loop) }
    colours()
    draw(performance.now())
    wake.current()
    document.fonts?.ready.then(() => wake.current()).catch(() => {})
    const theme = new MutationObserver(() => { colours(); wake.current() })
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-look', 'data-palette', 'data-ascii', 'data-glyphs', 'style'] })
    const sight = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) wake.current() })
    sight.observe(el)
    const back = () => wake.current()
    document.addEventListener('visibilitychange', back)
    return () => { cancelAnimationFrame(raf); theme.disconnect(); sight.disconnect(); document.removeEventListener('visibilitychange', back) }
  }, [seed, alphabet, late])

  useEffect(() => { wake.current() }, [awake])
  return <canvas ref={canvas} className="emblem" style={{ width: EMBLEM.width, height: EMBLEM.height }} aria-hidden="true" />
}
