import assert from 'node:assert/strict'
import { test } from 'node:test'
import { qr } from '../shared/qr'

// A reader of its own, written from the standard's pictures: it reads the format bits, takes the
// mask off, follows the zigzag, puts the interleaved blocks back together, checks every block's
// Reed-Solomon syndromes with its own field arithmetic, and only then reads the bytes.
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655]
const EC_PER = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24]
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10]
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70]]
const DATA = TOTAL.map((total, v) => total - EC_PER[v] * BLOCKS[v])

// Field multiplication by shifting and folding back where a bit falls off, with no tables.
function mul(a: number, b: number): number {
  let r = 0
  let x = a
  let y = b
  while (y) {
    if (y & 1) r ^= x
    y >>= 1
    const high = x & 0x80
    x = (x << 1) & 0xff
    if (high) x ^= 0x1d
  }
  return r
}
function bch(value: number, valueBits: number, remBits: number, gen: number): number {
  let rem = value
  for (let i = 0; i < remBits; i++) rem <<= 1
  for (let i = valueBits + remBits - 1; i >= remBits; i--) if ((rem >>> i) & 1) rem ^= gen << (i - remBits)
  return rem & ((1 << remBits) - 1)
}
function unmaskedBy(mask: number, x: number, y: number): boolean {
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

function decode(m: boolean[][]): string {
  const size = m.length
  assert.equal((size - 17) % 4, 0)
  const version = (size - 17) / 4
  assert.ok(version >= 1 && version <= 15)
  for (const row of m) assert.equal(row.length, size)
  // The finder patterns are where the corners say, the dark module is dark.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) assert.equal(m[cy + dy][cx + dx], Math.max(Math.abs(dx), Math.abs(dy)) !== 2, `finder at ${cx},${cy}`)
  }
  assert.equal(m[size - 8][8], true)
  const pos = ALIGN[version]
  for (const ay of pos) for (const ax of pos) {
    if ((ax === pos[0] && ay === pos[0]) || (ax === pos[0] && ay === pos[pos.length - 1]) || (ax === pos[pos.length - 1] && ay === pos[0])) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) assert.equal(m[ay + dy][ax + dx], Math.max(Math.abs(dx), Math.abs(dy)) !== 1, `alignment at ${ax},${ay}`)
  }
  // Both copies of the format information agree, are level M, and carry a mask this reader can undo.
  let bits = 0
  let again = 0
  for (let i = 0; i <= 5; i++) if (m[i][8]) bits |= 1 << i
  if (m[7][8]) bits |= 1 << 6
  if (m[8][8]) bits |= 1 << 7
  if (m[8][7]) bits |= 1 << 8
  for (let i = 9; i < 15; i++) if (m[8][14 - i]) bits |= 1 << i
  for (let i = 0; i < 8; i++) if (m[8][size - 1 - i]) again |= 1 << i
  for (let i = 8; i < 15; i++) if (m[size - 15 + i][8]) again |= 1 << i
  assert.equal(again, bits)
  const clean = bits ^ 0x5412
  assert.equal((clean >>> 13) & 3, 0)
  const mask = (clean >>> 10) & 7
  assert.equal(((mask << 10) | bch(mask, 5, 10, 0x537)) ^ 0x5412, bits)
  if (version >= 7) {
    let info = 0
    let across = 0
    for (let i = 0; i < 18; i++) {
      if (m[Math.floor(i / 3)][size - 11 + (i % 3)]) info |= 1 << i
      if (m[size - 11 + (i % 3)][Math.floor(i / 3)]) across |= 1 << i
    }
    assert.equal(across, info)
    assert.equal(info, (version << 12) | bch(version, 6, 12, 0x1f25))
  }
  // Every cell that is not a function pattern, with the mask taken off.
  const fixed: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false))
  const mark = (x: number, y: number) => { if (x >= 0 && x < size && y >= 0 && y < size) fixed[y][x] = true }
  for (let i = 0; i < size; i++) {
    mark(6, i)
    mark(i, 6)
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy)
  for (const ay of pos) for (const ax of pos) {
    if ((ax === pos[0] && ay === pos[0]) || (ax === pos[0] && ay === pos[pos.length - 1]) || (ax === pos[pos.length - 1] && ay === pos[0])) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(ax + dx, ay + dy)
  }
  if (version >= 7) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
    mark(size - 11 + j, i)
    mark(i, size - 11 + j)
  }
  for (let i = 0; i <= 5; i++) mark(8, i)
  mark(8, 7)
  mark(8, 8)
  mark(7, 8)
  for (let i = 9; i < 15; i++) mark(14 - i, 8)
  for (let i = 0; i < 8; i++) mark(size - 1 - i, 8)
  for (let i = 8; i < 15; i++) mark(8, size - 15 + i)
  mark(8, size - 8)
  const plain = m.map((row, y) => row.map((cell, x) => (!fixed[y][x] && unmaskedBy(mask, x, y) ? !cell : cell)))
  const stream: number[] = []
  const picked: boolean[] = []
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((right + 1) & 2) === 0
    for (let step = 0; step < size; step++) for (let j = 0; j < 2; j++) {
      const x = right - j
      const y = upward ? size - 1 - step : step
      if (!fixed[y][x]) picked.push(plain[y][x])
    }
  }
  for (let i = 0; i < TOTAL[version] * 8; i += 8) stream.push(picked.slice(i, i + 8).reduce((a, b) => (a << 1) | (b ? 1 : 0), 0))
  // Undo the interleaving: short blocks first, then the longer ones, a column at a time.
  const shortLen = Math.floor(DATA[version] / BLOCKS[version])
  const lengths = Array.from({ length: BLOCKS[version] }, (_, i) => shortLen + (i >= BLOCKS[version] - (DATA[version] % BLOCKS[version]) ? 1 : 0))
  const blocks: number[][] = lengths.map(() => [])
  const ecs: number[][] = lengths.map(() => [])
  let at = 0
  const longest = Math.max(...lengths)
  for (let col = 0; col < longest; col++) for (let b = 0; b < blocks.length; b++) if (col < lengths[b]) blocks[b].push(stream[at++])
  for (let i = 0; i < EC_PER[version]; i++) for (let b = 0; b < ecs.length; b++) ecs[b].push(stream[at++])
  assert.equal(at, TOTAL[version])
  // A block with no error evaluates to zero at every root of its divisor.
  blocks.forEach((block, b) => {
    let root = 1
    for (let i = 0; i < EC_PER[version]; i++) {
      let value = 0
      for (const codeword of [...block, ...ecs[b]]) value = mul(value, root) ^ codeword
      assert.equal(value, 0, `version ${version} block ${b} syndrome ${i}`)
      root = mul(root, 2)
    }
  })
  const data = blocks.flat()
  const read = (() => {
    let atBit = 0
    return (n: number) => {
      let value = 0
      for (let i = 0; i < n; i++) {
        value = (value << 1) | ((data[Math.floor(atBit / 8)] >>> (7 - (atBit % 8))) & 1)
        atBit++
      }
      return value
    }
  })()
  assert.equal(read(4), 0b0100)
  const len = read(version <= 9 ? 8 : 16)
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) bytes[i] = read(8)
  return new TextDecoder().decode(bytes)
}

test('qr: texts of many lengths come back exactly, in the smallest version that holds them', () => {
  const cases: [number, number][] = [[1, 1], [14, 1], [15, 2], [26, 2], [27, 3], [60, 4], [100, 6], [180, 9], [280, 12], [410, 15]]
  for (const [n, version] of cases) {
    const text = 'a'.repeat(n)
    const code = qr(text)
    assert.equal(code.length, version * 4 + 17, `${n} bytes`)
    assert.equal(decode(code), text)
  }
})

test('qr: umlauts, emoji and a pairing address come back exactly', () => {
  for (const text of ['Grüße aus München: ÄÖÜ äöü ß', 'Hallo 👋🏽 🚀📱', 'http://192.168.178.20:4269/pair?s=Grüße-kerngesund-42']) {
    assert.equal(decode(qr(text)), text)
  }
})

test('qr: the byte limits of level M are right at every version up to 15', () => {
  const limits: [number, number][] = [[1, 14], [2, 26], [3, 42], [4, 62], [5, 84], [6, 106], [7, 122], [8, 152], [9, 180], [10, 213], [11, 251], [12, 287], [13, 331], [14, 362], [15, 412]]
  for (const [version, limit] of limits) {
    const text = 'b'.repeat(limit)
    const code = qr(text)
    assert.equal(code.length, version * 4 + 17, `version ${version} at ${limit} bytes`)
    assert.equal(decode(code), text)
    if (version < 15) assert.equal(qr('b'.repeat(limit + 1)).length, (version + 1) * 4 + 17)
  }
})

test('qr: one byte more than version 15 holds is refused', () => {
  assert.throws(() => qr('c'.repeat(413)), /^Error: Too long for a code$/)
  assert.equal(decode(qr('c'.repeat(412))).length, 412)
})

// The reader above knows where things belong, so it finds the text even where a camera would find
// no code at all. These two hold what jsQR, a reader that knows nothing of this file, could read.
test('qr: the three corner squares stand in a light border, which is how a camera finds them', () => {
  for (const text of ['abc', 'x'.repeat(86), 'x'.repeat(400)]) {
    const m = qr(text), last = m.length - 1
    for (let i = 0; i < 8; i++) {
      for (const [x, y] of [[7, i], [i, 7], [last - 7, i], [last - i, 7], [7, last - i], [i, last - 7]]) assert.equal(m[y][x], false, `${text.length} characters: ${x}, ${y}`)
    }
  }
})

test('qr: a code another reader has read stays as it is', () => {
  const rows = '18n0f mw5d wtb1 wrj1 wrx9 my4h 18prz 4qo xfuk 14bet btcy 1j9q dt7k 3dx 18mu2 myif wsyc wt6w wr4w muh4 18rae'
  assert.equal(qr('abc').map((r) => parseInt(r.map(Number).join(''), 2).toString(36)).join(' '), rows)
})
