// Reads a QR code out of a picture of the window, the way a camera has to: it knows nothing of how
// the code was drawn or of shared/qr.ts, only what ISO/IEC 18004 says a code looks like. It finds
// the three corner squares by their 1:1:3:1:1 stripes, measures the grid from them, checks the
// light border, samples every module, and then decodes: format bits, mask, zigzag, the blocks'
// Reed-Solomon check, bytes. A drawing that is mirrored, shifted, cropped, inverted or without its
// border does not get through here, whatever the encoder made.
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'

// A PNG as the window's screenshots are: 8 bits, RGB or RGBA, not interlaced.
export function readPng(file) {
  assert.equal(file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'not a PNG')
  let width = 0, height = 0, channels = 0
  const packed = []
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at), type = file.toString('latin1', at + 4, at + 8), body = file.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      assert.equal(body[8], 8, 'bit depth')
      assert.ok(body[9] === 2 || body[9] === 6, 'colour type')
      assert.equal(body[12], 0, 'interlaced')
      channels = body[9] === 6 ? 4 : 3
    } else if (type === 'IDAT') packed.push(body)
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(packed)), stride = width * channels
  const data = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], row = y * stride
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? data[row + i - channels] : 0, up = y ? data[row - stride + i] : 0, corner = y && i >= channels ? data[row - stride + i - channels] : 0
      let add = 0
      if (filter === 1) add = left
      else if (filter === 2) add = up
      else if (filter === 3) add = (left + up) >> 1
      else if (filter === 4) { const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner); add = a <= b && a <= c ? left : b <= c ? up : corner }
      else assert.equal(filter, 0, 'row filter')
      data[row + i] = (raw[y * (stride + 1) + 1 + i] + add) & 255
    }
  }
  // Dark is what a camera would call dark: less than half bright.
  const dark = (x, y) => { const i = (Math.floor(y) * width + Math.floor(x)) * channels; return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114 < 128 }
  return { width, height, dark }
}

// Runs of one colour along a line of n pixels.
function runs(n, dark) {
  const out = []
  for (let i = 0; i < n; i++) {
    const d = dark(i), last = out[out.length - 1]
    if (last && last.dark === d) last.length++
    else out.push({ dark: d, at: i, length: 1 })
  }
  return out
}
// Places on a line where dark, light, dark, light, dark are 1:1:3:1:1 wide: the middle of a corner square.
function stripes(line) {
  const out = []
  for (let i = 0; i + 4 < line.length; i++) {
    const five = line.slice(i, i + 5)
    if (!five[0].dark) continue
    const unit = five.reduce((sum, r) => sum + r.length, 0) / 7
    if (unit < 3 || !five.every((r, k) => Math.abs(r.length - unit * (k === 2 ? 3 : 1)) <= unit * (k === 2 ? 0.75 : 0.5))) continue
    out.push({ middle: five[2].at + five[2].length / 2, unit })
  }
  return out
}

// The module grid of the one code in the picture: true is dark. Throws when there is none a
// camera would find, or when its light border is narrower than four modules.
export function modules(img) {
  const seen = []
  for (let y = 0; y < img.height; y++) {
    for (const across of stripes(runs(img.width, (x) => img.dark(x, y)))) {
      const down = stripes(runs(img.height, (yy) => img.dark(across.middle, yy))).find((s) => Math.abs(s.middle - y) <= s.unit * 1.5)
      if (down) seen.push({ x: across.middle, y: down.middle, unit: (across.unit + down.unit) / 2 })
    }
  }
  // Every row through the middle of a corner square sees it again: they count as one.
  const corners = []
  for (const s of seen) {
    const near = corners.find((c) => Math.hypot(c.x / c.n - s.x, c.y / c.n - s.y) < s.unit * 2)
    if (near) { near.x += s.x; near.y += s.y; near.unit += s.unit; near.n++ } else corners.push({ ...s, n: 1 })
  }
  // A corner square shows its stripes on every row through its middle, three modules high. Letters
  // or data that happen to look alike do so for a row or two, and are left out by that.
  const found = corners.map((c) => ({ x: c.x / c.n, y: c.y / c.n, unit: c.unit / c.n, rows: c.n })).filter((c) => c.rows >= 2 * c.unit).sort((a, b) => b.rows - a.rows).slice(0, 3)
  assert.equal(found.length, 3, `three corner squares, not ${found.length}`)
  // Upright: one corner square is top left, one right of it, one below it.
  found.sort((a, b) => a.x + a.y - b.x - b.y)
  const [tl, ...rest] = found
  const tr = rest.find((c) => Math.abs(c.y - tl.y) < tl.unit), bl = rest.find((c) => Math.abs(c.x - tl.x) < tl.unit)
  assert.ok(tr && bl && tr !== bl && tr.x > tl.x && bl.y > tl.y, 'the corner squares are top left, top right and bottom left')
  const across = tr.x - tl.x, down = bl.y - tl.y
  assert.ok(Math.abs(across - down) < tl.unit, 'the code is square')
  // The middles of two corner squares are the code's width less seven modules apart.
  const count = Math.round(across / tl.unit) + 7
  assert.ok(count >= 21 && (count - 17) % 4 === 0, `${count} modules is no QR size`)
  const unit = across / (count - 7), left = tl.x - 3.5 * unit, top = tl.y - 3.5 * unit
  const at = (col, row) => {
    const x = left + (col + 0.5) * unit, y = top + (row + 0.5) * unit
    assert.ok(x >= 0 && y >= 0 && x < img.width && y < img.height, `module ${col}, ${row} lies outside the picture`)
    return img.dark(x, y)
  }
  for (let row = -4; row < count + 4; row++) for (let col = -4; col < count + 4; col++) {
    if (row >= 0 && row < count && col >= 0 && col < count) continue
    assert.equal(at(col, row), false, `the light border is broken at ${col}, ${row}`)
  }
  const grid = Array.from({ length: count }, (_, row) => Array.from({ length: count }, (_, col) => at(col, row)))
  return { grid, unit, left, top }
}

// Error correction level M: how many check bytes a block has and how many blocks there are, for
// versions 1 to 15 (ISO/IEC 18004, table 9).
const CHECK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24]
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10]

// Multiplication in the field the check bytes live in: bytes as polynomials modulo x^8 + x^4 + x^3 + x^2 + 1.
function times(a, b) {
  let out = 0
  for (; b; b >>= 1, a = (a << 1) ^ (a & 128 ? 0x11d : 0)) if (b & 1) out ^= a
  return out
}

// The text in a grid of modules. Throws when it is not a sound code of level M in byte mode.
export function decode(grid) {
  const size = grid.length, version = (size - 17) / 4
  assert.ok(Number.isInteger(version) && version >= 1 && version <= 15, `version ${version}`)
  const get = (col, row) => grid[row][col]
  // The fifteen format bits stand twice. Both have to say the same, and to be a word of their code.
  const places = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]]
  const again = [...Array.from({ length: 8 }, (_, i) => [size - 1 - i, 8]), ...Array.from({ length: 7 }, (_, i) => [8, size - 7 + i])]
  const word = (list) => list.reduce((bits, [col, row], i) => bits | (get(col, row) ? 1 << i : 0), 0)
  assert.equal(word(again), word(places), 'the two copies of the format differ')
  const format = word(places) ^ 0b101010000010010
  let rest = format
  for (let i = 14; i >= 10; i--) if (rest >> i & 1) rest ^= 0b10100110111 << (i - 10)
  assert.equal(rest, 0, 'the format bits are damaged')
  assert.equal(format >> 13, 0b00, 'error correction level M')
  const mask = format >> 10 & 7
  assert.equal(get(8, size - 8), true, 'the module that is always dark')

  // Everything that is pattern and not data: corner squares with their borders and the format
  // around them, the two timing lines, the small squares, and from version 7 the version blocks.
  const fixed = grid.map((row) => row.map(() => false))
  const mark = (col, row, wide, high) => { for (let y = row; y < row + high; y++) for (let x = col; x < col + wide; x++) if (x >= 0 && y >= 0 && x < size && y < size) fixed[y][x] = true }
  mark(0, 0, 9, 9); mark(size - 8, 0, 8, 9); mark(0, size - 8, 9, 8)
  mark(6, 0, 1, size); mark(0, 6, size, 1)
  if (version >= 2) {
    const n = Math.floor(version / 7) + 2, step = Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2
    const centres = [6, ...Array.from({ length: n - 1 }, (_, i) => size - 7 - (n - 2 - i) * step)]
    for (const row of centres) for (const col of centres) {
      const corner = (row === 6 && col === 6) || (row === 6 && col === size - 7) || (row === size - 7 && col === 6)
      if (corner) continue
      mark(col - 2, row - 2, 5, 5)
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) assert.equal(get(col + dx, row + dy), Math.max(Math.abs(dx), Math.abs(dy)) !== 1, `small square at ${col}, ${row}`)
    }
  }
  if (version >= 7) { mark(size - 11, 0, 3, 6); mark(0, size - 11, 6, 3) }
  for (let i = 8; i < size - 8; i++) {
    assert.equal(get(i, 6), i % 2 === 0, 'timing line across')
    assert.equal(get(6, i), i % 2 === 0, 'timing line down')
  }

  const lifts = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => r * c % 2 + r * c % 3 === 0, (r, c) => (r * c % 2 + r * c % 3) % 2 === 0, (r, c) => ((r + c) % 2 + r * c % 3) % 2 === 0][mask]
  // Two columns at a time from the right, up and then down, past the timing line in column 6.
  const bits = []
  for (let right = size - 1, up = true; right >= 1; right -= 2, up = !up) {
    if (right === 6) right = 5
    for (let i = 0; i < size; i++) {
      const row = up ? size - 1 - i : i
      for (const col of [right, right - 1]) if (!fixed[row][col]) bits.push(get(col, row) !== lifts(row, col) ? 1 : 0)
    }
  }
  const words = []
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((byte, bit) => byte << 1 | bit, 0))

  // The words of the blocks take turns: first all data, the shorter blocks ending early, then all checks.
  const blocks = BLOCKS[version], check = CHECK[version], data = words.length - blocks * check
  const short = Math.floor(data / blocks), long = data % blocks
  const lengths = Array.from({ length: blocks }, (_, b) => short + (b >= blocks - long ? 1 : 0))
  const parts = lengths.map(() => [])
  let next = 0
  for (let i = 0; i <= short; i++) for (let b = 0; b < blocks; b++) if (i < lengths[b]) parts[b].push(words[next++])
  const tails = lengths.map(() => [])
  for (let i = 0; i < check; i++) for (let b = 0; b < blocks; b++) tails[b].push(words[next++])
  assert.equal(next, words.length, 'every word belongs to a block')
  parts.forEach((part, b) => {
    for (let i = 0, root = 1; i < check; i++, root = times(root, 2)) {
      assert.equal([...part, ...tails[b]].reduce((sum, word) => times(sum, root) ^ word, 0), 0, `block ${b} does not pass its check`)
    }
  })

  const stream = parts.flat()
  let at = 0
  const take = (n) => { let v = 0; for (let i = 0; i < n; i++, at++) v = v << 1 | (stream[at >> 3] >> (7 - (at & 7)) & 1); return v }
  const out = []
  for (;;) {
    if (at + 4 > stream.length * 8) break
    const mode = take(4)
    if (mode === 0) break
    assert.equal(mode, 0b0100, 'byte mode')
    for (let n = take(version <= 9 ? 8 : 16); n > 0; n--) out.push(take(8))
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(out))
}

// What a phone's camera would read in the picture at this path.
export const scan = (png) => decode(modules(readPng(png)).grid)
