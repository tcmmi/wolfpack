// The small number on the taskbar icon, drawn by hand because the overlay icon wants a picture and
// the main process has no canvas. RGBA, square, a filled amber disc with the count in near black.

const GLYPHS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000'],
}

export const BADGE = 32
const AMBER = [255, 202, 105, 255]
const INK = [24, 20, 12, 255]

// What the badge says: the count, and 9+ from ten rooms on, because two digits do not stay legible
// at the size Windows draws it.
export const badgeText = (n: number) => (n > 9 ? '9+' : String(Math.max(0, Math.floor(n))))

export function badge(n: number, size = BADGE) {
  const px = new Uint8Array(size * size * 4)
  const c = (size - 1) / 2
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - c, y - c)
    // One pixel of soft edge, so the disc is not jagged at 16 px.
    const cover = Math.max(0, Math.min(1, size / 2 - d))
    px.set([AMBER[0], AMBER[1], AMBER[2], Math.round(255 * cover)], (y * size + x) * 4)
  }
  const text = badgeText(n)
  const scale = Math.max(1, Math.min(Math.floor((size * 0.78) / (text.length * 3 + (text.length - 1))), Math.floor((size * 0.62) / 5)))
  const width = (text.length * 3 + (text.length - 1)) * scale
  const left = Math.round((size - width) / 2)
  const top = Math.round((size - 5 * scale) / 2)
  ;[...text].forEach((ch, i) => {
    GLYPHS[ch].forEach((row, gy) => [...row].forEach((on, gx) => {
      if (on !== '1') return
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        px.set(INK, ((top + gy * scale + dy) * size + left + (i * 4 + gx) * scale + dx) * 4)
      }
    }))
  })
  return { size, rgba: px }
}

// Windows keeps pictures in memory as blue, green, red, alpha.
export function bgra(rgba: Uint8Array) {
  const out = new Uint8Array(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) out.set([rgba[i + 2], rgba[i + 1], rgba[i], rgba[i + 3]], i)
  return out
}
