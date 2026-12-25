import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { extname } from 'node:path'

export const TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
}
export const typeOf = (path: unknown) => (typeof path === 'string' ? TYPES[extname(path).toLowerCase()] : undefined)

// moves: it has more than one frame.
export type Size = { width: number; height: number; turned?: boolean; moves?: boolean }

// How large a picture is, read from the start of its file, so a room can keep the space for it
// before any of it is decoded. Null when the format does not say, or says something impossible.
export function sizeOf(path: string): Size | null {
  if (!typeOf(path) || !existsSync(path)) return null
  let head: Buffer
  try {
    const fd = openSync(path, 'r')
    try {
      // A photo carries its camera's notes and a small copy of itself before its size.
      head = Buffer.alloc(Math.min(statSync(path).size, 262144))
      readSync(fd, head, 0, head.length, 0)
    } finally { closeSync(fd) }
    const s = measure(head)
    return s && s.width > 0 && s.height > 0 && s.width < 100000 && s.height < 100000 ? { ...s, ...(moves(head) ? { moves: true } : {}) } : null
  } catch { return null }
}

export function measure(b: Buffer): Size | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  const start = b.toString('latin1', 0, 12)
  if (start.startsWith('GIF8')) return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
  if (start.startsWith('BM')) return { width: b.readInt32LE(18), height: Math.abs(b.readInt32LE(22)) }
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) {
    const kind = b.toString('latin1', 12, 16)
    if (kind === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) }
    if (kind === 'VP8L') { const n = b.readUInt32LE(21); return { width: 1 + (n & 0x3fff), height: 1 + ((n >>> 14) & 0x3fff) } }
    if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
    return null
  }
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b)
  if (/<svg[\s>]/i.test(b.toString('utf8', 0, Math.min(b.length, 4096)))) return svg(b.toString('utf8', 0, Math.min(b.length, 4096)))
  return null
}

// Whether the start of a file says that more than one picture is in it.
export function moves(b: Buffer): boolean {
  const start = b.toString('latin1', 0, 12)
  if (start.startsWith('GIF8')) {
    // Each frame is announced with how long it stays. A long first one can hide the second, and
    // then the note that the whole of it repeats says as much.
    const text = b.toString('latin1')
    return /NETSCAPE2\.0|ANIMEXTS1\.0/.test(text) || (text.match(/\x21\xf9\x04[\s\S]{4}\x00[\x21\x2c]/g)?.length ?? 0) > 1
  }
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return b.toString('latin1', 12, 16) === 'VP8X' && !!(b[20] & 2)
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) { const at = b.indexOf('acTL', 8, 'latin1'), data = b.indexOf('IDAT', 8, 'latin1'); return at > 0 && (data < 0 || at < data) && b.length > at + 8 && b.readUInt32BE(at + 4) > 1 }
  return false
}

// A JPEG is a row of marked pieces; one of them holds the size, and the camera's notes say
// whether the picture is lying on its side.
function jpeg(b: Buffer): Size | null {
  let side = 1
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null
    const mark = b[i + 1]
    if (mark === 0xff) { i++; continue }
    const size = b.readUInt16BE(i + 2)
    if (mark === 0xe1 && b.toString('latin1', i + 4, i + 8) === 'Exif') side = lying(b.subarray(i + 10, i + 2 + size)) ?? side
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      const height = b.readUInt16BE(i + 5), width = b.readUInt16BE(i + 7)
      return side > 4 ? { width: height, height: width, turned: true } : { width, height, ...(side > 1 ? { turned: true } : {}) }
    }
    i += 2 + size
  }
  return null
}

function lying(t: Buffer): number | undefined {
  try {
    const little = t.toString('latin1', 0, 2) === 'II'
    const u16 = (at: number) => (little ? t.readUInt16LE(at) : t.readUInt16BE(at))
    const at = little ? t.readUInt32LE(4) : t.readUInt32BE(4)
    for (let i = 0; i < u16(at); i++) if (u16(at + 2 + i * 12) === 0x0112) return u16(at + 2 + i * 12 + 8)
  } catch {}
}

function svg(text: string): Size | null {
  const tag = text.match(/<svg[^>]*>/i)?.[0] ?? ''
  const read = (name: string) => Number(tag.match(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i'))?.[1])
  const width = read('width'), height = read('height')
  if (width > 0 && height > 0) return { width, height }
  const box = tag.match(/\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i)
  return box ? { width: Number(box[1]), height: Number(box[2]) } : null
}

export type Picture = { src: string; width: number; height: number; bytes: number }
// What the platform does to make a smaller copy. Given in, so this file runs without a window.
export type Shrink = (path: string, width: number, jpeg: boolean) => string | null

const LARGEST = 60e6
const WHOLE = 24e6

// A picture for the room, at most `most` pixels wide when that saves anything. Without `most` it
// is the file itself. Copies are kept, and made again when the file has changed.
export function pictures(shrink: Shrink) {
  const kept = new Map<string, Picture>()
  let held = 0
  return (path: string, most?: number): Picture | null => {
    const type = typeOf(path)
    if (!type || !existsSync(path)) return null
    const stat = statSync(path)
    if (!stat.isFile() || stat.size > LARGEST) return null
    const key = `${path}:${stat.mtimeMs}:${stat.size}:${most ?? ''}`
    const had = kept.get(key)
    if (had) { kept.delete(key); kept.set(key, had); return had }
    const size = sizeOf(path)
    const whole = () => (stat.size > WHOLE ? null : `data:${type};base64,${readFileSync(path).toString('base64')}`)
    // Making a copy drops a photo's note that it lies on its side, and stops one that moves.
    const can = /png|jpeg/.test(type) && !size?.turned && !size?.moves
    const small = most && size ? size.width <= most : false
    const src = !can || small ? whole() : most ? shrink(path, most, type === 'image/jpeg') ?? whole() : whole() ?? shrink(path, 4096, type === 'image/jpeg')
    if (!src) return null
    const out = { src, width: size?.width ?? 0, height: size?.height ?? 0, bytes: stat.size }
    if (most) {
      kept.set(key, out)
      held += src.length
      for (const [k, v] of kept) { if (held < 80e6 && kept.size <= 300) break; kept.delete(k); held -= v.src.length }
    }
    return out
  }
}
