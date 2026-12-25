// A QR code for a short text, for a phone to scan: byte mode, error correction level M and the
// smallest version from 1 to 15 that holds it. true is a dark module, and there is no quiet zone.

const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655]
const EC_PER = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24]
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10]
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70]]

// The data codewords of a version at level M, and how many bytes fit in it once the mode and the
// length are in: 8 length bits up to version 9, 16 from version 10 on.
const dataCodewords = (v: number) => TOTAL[v] - EC_PER[v] * BLOCKS[v]
const capacity = (v: number) => Math.floor((dataCodewords(v) * 8 - (v <= 9 ? 12 : 20)) / 8)
// Galois field arithmetic for Reed-Solomon, generator 2 over the polynomial x^8 + x^4 + x^3 + x^2 + 1.
const EXP = new Array(512).fill(0)
const LOG = new Array(256).fill(0)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    EXP[i] = x
    LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0)
// The Reed-Solomon divisor of a degree: the product of (x - a^i) for i from 0, highest power first.
function divisor(degree: number): number[] {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0)
    poly.forEach((c, j) => {
      next[j] ^= c
      next[j + 1] ^= mul(c, EXP[i])
    })
    poly = next
  }
  return poly
}
function remainder(data: number[], gen: number[]): number[] {
  const rem = new Array(gen.length - 1).fill(0) as number[]
  for (const byte of data) {
    const factor = byte ^ rem.shift()!
    rem.push(0)
    for (let i = 0; i < rem.length; i++) rem[i] ^= mul(gen[i + 1], factor)
  }
  return rem
}
// The BCH check bits of a value, as the format and version information carry them.
function bch(value: number, valueBits: number, remBits: number, gen: number): number {
  let rem = value << remBits
  for (let i = valueBits + remBits - 1; i >= remBits; i--) if ((rem >>> i) & 1) rem ^= gen << (i - remBits)
  return rem
}
// Level M is 00 in the two level bits, so the five format data bits are the mask alone.
const formatBits = (mask: number) => (((mask << 10) | bch(mask, 5, 10, 0x537)) ^ 0x5412)
const versionBits = (v: number) => (v << 12) | bch(v, 6, 12, 0x1f25)
function masked(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0
    case 1: return y % 2 === 0
    case 2: return x % 3 === 0
    case 3: return (x + y) % 3 === 0
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0
    case 5: return (x * y) % 2 + (x * y) % 3 === 0
    case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0
    default: return ((x + y) % 2 + (x * y) % 3) % 2 === 0
  }
}
// The four penalty rules of ISO/IEC 18004, to pick the mask that is easiest to read.
function penalty(m: boolean[][]): number {
  const size = m.length
  let score = 0
  const lines = [...m, ...m[0].map((_, x) => m.map((row) => row[x]))]
  for (const line of lines) {
    const runs: { dark: boolean; len: number }[] = []
    for (const cell of line) {
      const last = runs[runs.length - 1]
      if (last && last.dark === cell) last.len++
      else runs.push({ dark: cell, len: 1 })
    }
    for (const run of runs) if (run.len >= 5) score += run.len - 2
    // The symbol ends in light space, so a finder-like pattern at an edge has it there too.
    if (runs[0].dark) runs.unshift({ dark: false, len: size })
    else runs[0].len += size
    if (runs[runs.length - 1].dark) runs.push({ dark: false, len: size })
    else runs[runs.length - 1].len += size
    for (let i = 1; i + 4 < runs.length; i++) {
      if (!runs[i].dark) continue
      const n = runs[i].len
      if (runs[i + 1].len !== n || runs[i + 2].len !== 3 * n || runs[i + 3].len !== n || runs[i + 4].len !== n) continue
      const before = runs[i - 1].len
      const after = i + 5 < runs.length ? runs[i + 5].len : size
      if (before >= 4 * n && after >= n) score += 40
      if (after >= 4 * n && before >= n) score += 40
    }
  }
  for (let y = 0; y + 1 < size; y++) for (let x = 0; x + 1 < size; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3
  let dark = 0
  for (const row of m) for (const cell of row) if (cell) dark++
  const total = size * size
  score += (Math.floor((Math.abs(dark * 20 - total * 10) + total - 1) / total) - 1) * 10
  return score
}
// The text as interleaved data and error codewords: blocks in the standard's grouping, the short
// blocks first, so a reader puts each codeword back where it came from.
function codewords(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = []
  const push = (value: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1) }
  push(0b0100, 4)
  push(bytes.length, version <= 9 ? 8 : 16)
  for (const byte of bytes) push(byte, 8)
  const goal = dataCodewords(version) * 8
  for (let i = Math.min(4, goal - bits.length); i > 0; i--) bits.push(0)
  while (bits.length % 8) bits.push(0)
  for (let pad = 0xec; bits.length < goal; pad ^= 0xec ^ 0x11) push(pad, 8)
  const data: number[] = []
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0))
  const gen = divisor(EC_PER[version])
  const blocks: number[][] = []
  const ecs: number[][] = []
  const short = Math.floor(dataCodewords(version) / BLOCKS[version])
  const long = dataCodewords(version) % BLOCKS[version]
  let at = 0
  for (let i = 0; i < BLOCKS[version]; i++) {
    const len = short + (i >= BLOCKS[version] - long ? 1 : 0)
    blocks.push(data.slice(at, at + len))
    ecs.push(remainder(blocks[i], gen))
    at += len
  }
  const out: number[] = []
  const longest = Math.max(...blocks.map((b) => b.length))
  for (let i = 0; i < longest; i++) for (const block of blocks) if (i < block.length) out.push(block[i])
  for (let i = 0; i < EC_PER[version]; i++) for (const ec of ecs) out.push(ec[i])
  return out
}

export function qr(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text)
  let version = 1
  while (version <= 15 && bytes.length > capacity(version)) version++
  if (version > 15) throw new Error('Too long for a code')
  const size = version * 4 + 17
  const modules: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false))
  const fixed: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false))
  const put = (x: number, y: number, dark: boolean) => { if (x >= 0 && x < size && y >= 0 && y < size) { modules[y][x] = dark; fixed[y][x] = true } }
  // Timing first, so the finder and alignment patterns drawn over it keep their shape.
  for (let i = 0; i < size; i++) {
    put(6, i, i % 2 === 0)
    put(i, 6, i % 2 === 0)
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy))
      put(cx + dx, cy + dy, dist !== 2 && dist !== 4)
    }
  }
  const pos = ALIGN[version]
  for (const ay of pos) for (const ax of pos) {
    if ((ax === pos[0] && ay === pos[0]) || (ax === pos[0] && ay === pos[pos.length - 1]) || (ax === pos[pos.length - 1] && ay === pos[0])) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) put(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  }
  if (version >= 7) {
    const bits = versionBits(version)
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1
      put(size - 11 + (i % 3), Math.floor(i / 3), dark)
      put(Math.floor(i / 3), size - 11 + (i % 3), dark)
    }
  }
  // The format cells and the dark module are drawn last for a mask, and held aside until then.
  const formatCells: [number, number][] = []
  for (let i = 0; i <= 5; i++) formatCells.push([8, i])
  formatCells.push([8, 7], [8, 8], [7, 8])
  for (let i = 9; i < 15; i++) formatCells.push([14 - i, 8])
  for (let i = 0; i < 8; i++) formatCells.push([size - 1 - i, 8])
  for (let i = 8; i < 15; i++) formatCells.push([8, size - 15 + i])
  formatCells.push([8, size - 8])
  for (const [x, y] of formatCells) put(x, y, false)
  const stream = codewords(bytes, version)
  let bitAt = 0
  const bit = () => {
    const byte = stream[Math.floor(bitAt / 8)] ?? 0
    const dark = ((byte >>> (7 - (bitAt % 8))) & 1) === 1
    bitAt++
    return dark
  }
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((right + 1) & 2) === 0
    for (let step = 0; step < size; step++) for (let j = 0; j < 2; j++) {
      const x = right - j
      const y = upward ? size - 1 - step : step
      if (!fixed[y][x]) modules[y][x] = bit()
    }
  }
  let best: boolean[][] | undefined
  let bestScore = Infinity
  for (let mask = 0; mask < 8; mask++) {
    const copy = modules.map((row) => row.slice())
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && masked(mask, x, y)) copy[y][x] = !copy[y][x]
    const bits = formatBits(mask)
    const fbit = (i: number) => ((bits >>> i) & 1) === 1
    for (let i = 0; i <= 5; i++) copy[i][8] = fbit(i)
    copy[7][8] = fbit(6)
    copy[8][8] = fbit(7)
    copy[8][7] = fbit(8)
    for (let i = 9; i < 15; i++) copy[8][14 - i] = fbit(i)
    for (let i = 0; i < 8; i++) copy[8][size - 1 - i] = fbit(i)
    for (let i = 8; i < 15; i++) copy[size - 15 + i][8] = fbit(i)
    copy[size - 8][8] = true
    const score = penalty(copy)
    if (score < bestScore) {
      bestScore = score
      best = copy
    }
  }
  return best!
}
