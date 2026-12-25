import { randomUUID } from 'node:crypto'
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs'
import { open, stat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, extname, resolve, sep } from 'node:path'
import { isModel, isVideo } from '../shared/pictures'
import { sizeOf, type Size } from './pictures'

// Videos, moving pictures and 3D models in a room. A video is read in pieces, from wherever the
// person jumps to, and a model can be hundreds of megabytes, so neither is handed over as text the
// way a picture is: the app's own windows load them from an address Wolfpack gives out, one file at
// a time.
export const SCHEME = 'wolfpack-file'

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/webm', '.ogv': 'video/ogg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.png': 'image/png',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.stl': 'model/stl', '.obj': 'text/plain', '.ply': 'application/octet-stream', '.fbx': 'application/octet-stream',
}
// What a model can keep in files beside its own: its shapes, its materials and its textures.
const PARTS = /\.(bin|mtl|png|jpe?g|webp|bmp|tga|ktx2)$/i
const typeOf = (path: string) => TYPES[extname(path).toLowerCase()]

const ID = /^[a-f0-9]{32}$/

export class Served {
  private files = new Map<string, string>()
  private ids = new Map<string, string>()

  // Where a window can load this file from, or null when it is none that is shown. The time it was
  // last written is part of it, so a file an agent has written over is loaded again.
  at(path: unknown): { url: string; bytes: number } | null {
    if (typeof path !== 'string' || !typeOf(path)) return null
    const s = statSync(path, { throwIfNoEntry: false })
    if (!s?.isFile()) return null
    let id = this.ids.get(path)
    if (!id) {
      id = randomUUID().replace(/-/g, '')
      this.ids.set(path, id)
      this.files.set(id, path)
    }
    return { url: `${SCHEME}://${id}/${encodeURIComponent(basename(path))}?v=${Math.round(s.mtimeMs)}`, bytes: s.size }
  }

  // Only what was given out, and what lies beside or below a model for it to bring along.
  find(address: string): string | null {
    let id = '', name = ''
    try { const u = new URL(address); id = u.hostname; name = decodeURIComponent(u.pathname.slice(1)) } catch { return null }
    const file = ID.test(id) ? this.files.get(id) : undefined
    if (!file || name === basename(file)) return file ?? null
    if (!isModel(file) || !PARTS.test(name) || name.includes('\0')) return null
    const dir = dirname(file)
    const part = resolve(dir, name)
    return part.startsWith(dir.endsWith(sep) ? dir : dir + sep) ? part : null
  }

  async serve(req: Request): Promise<Response> {
    const path = this.find(req.url)
    const s = path ? await stat(path).catch(() => null) : null
    // The app's page is a file, which counts as a stranger to any other address.
    const open = { 'Access-Control-Allow-Origin': '*' }
    if (!path || !s?.isFile()) return new Response(null, { status: 404, headers: open })
    const headers = { ...open, 'Content-Type': typeOf(path) ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    const cut = range(req.headers.get('range'), s.size)
    if (cut === 'none') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${s.size}` } })
    const [from, to] = cut ?? [0, s.size - 1]
    return new Response(s.size ? pieces(path, from, to) : null, {
      status: cut ? 206 : 200,
      headers: { ...headers, 'Content-Length': String(to - from + 1), ...(cut ? { 'Content-Range': `bytes ${from}-${to}/${s.size}` } : {}) },
    })
  }
}

// The part of a file a request asks for: its first and last byte, null for all of it, 'none' for a
// part that is not there. More than one part at a time is not asked for by what plays a video.
export function range(header: string | null, size: number): [number, number] | 'none' | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (!m[1] && !m[2])) return null
  if (!m[1]) return Number(m[2]) > 0 && size ? [Math.max(0, size - Number(m[2])), size - 1] : 'none'
  const from = Number(m[1])
  const to = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return from < size && from <= to ? [from, to] : 'none'
}

// Read as fast as it is taken, and closed the moment nobody wants more, which for a video is each
// time the person jumps.
function pieces(path: string, from: number, to: number): ReadableStream<Uint8Array> {
  let file: FileHandle | null = null
  let at = from
  const close = async () => { const f = file; file = null; await f?.close().catch(() => {}) }
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        file ??= await open(path, 'r')
        const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(Math.min(262144, to - at + 1)), 0, undefined, at)
        at += bytesRead
        if (bytesRead) out.enqueue(new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead))
        if (at > to || !bytesRead) { await close(); out.close() }
      } catch (e) { await close(); out.error(e) }
    },
    cancel: close,
  }, { highWaterMark: 1 })
}

// How large a video is, how long it runs, how many frames it shows a second and whether it has
// sound, as its file says it, so a room can keep its place and name its length before loading it.
export type Clip = Size & { ms?: number; fps?: number; sound?: boolean }

export function clipOf(path: string): Clip | null {
  if (!isVideo(path)) return null
  let fd: number | undefined
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const read = (at: number, n: number) => { const b = Buffer.alloc(Math.max(0, Math.min(n, size - at))); readSync(fd!, b, 0, b.length, at); return b }
    const c = read(0, 4).toString('hex') === '1a45dfa3' ? webm(read(0, 1 << 20)) : mp4(read, size)
    return c && c.width > 0 && c.height > 0 && c.width < 100000 && c.height < 100000 ? c : null
  } catch { return null } finally { if (fd !== undefined) closeSync(fd) }
}

// MP4 and QuickTime are boxes in boxes, each with its length and a name of four letters. The one
// that describes the film stands at the start or at the very end.
function mp4(read: (at: number, n: number) => Buffer, size: number): Clip | null {
  for (let at = 0, n = 0; at + 8 <= size && n < 1000; n++) {
    const h = read(at, 16)
    const name = h.toString('latin1', 4, 8)
    let len = h.readUInt32BE(0)
    if (len === 1) len = Number(h.readBigUInt64BE(8))
    if (len === 0) len = size - at
    if (len < 8) return null
    if (name === 'moov') return film(read(at + 8, Math.min(len - 8, 16e6)))
    at += len
  }
  return null
}

function* boxes(b: Buffer): Generator<[string, Buffer]> {
  for (let at = 0; at + 8 <= b.length;) {
    const len = b.readUInt32BE(at) || b.length - at
    if (len < 8) return
    yield [b.toString('latin1', at + 4, at + 8), b.subarray(at + 8, Math.min(b.length, at + len))]
    at += len
  }
}
const inBox = (b: Buffer | undefined, ...path: string[]): Buffer | undefined => {
  for (const name of path) { if (!b) return; b = [...boxes(b)].find(([n]) => n === name)?.[1] }
  return b
}
// How many units a second, and how many units long.
const clock = (b: Buffer) => (b[0] === 1 ? { unit: b.readUInt32BE(20), long: Number(b.readBigUInt64BE(24)) } : { unit: b.readUInt32BE(12), long: b.readUInt32BE(16) })

function film(moov: Buffer): Clip | null {
  const head = inBox(moov, 'mvhd')
  const time = head && clock(head)
  let out: Clip | null = null
  let sound = false
  for (const [name, trak] of boxes(moov)) {
    if (name !== 'trak') continue
    const kind = inBox(trak, 'mdia', 'hdlr')?.toString('latin1', 8, 12)
    if (kind === 'soun') sound = true
    const tkhd = inBox(trak, 'tkhd')
    if (kind !== 'vide' || !tkhd || out) continue
    // Its size is the last thing in the box, and before it how it is turned: filmed with the phone
    // upright, it is stored lying down.
    const end = tkhd.length
    const [width, height] = [tkhd.readUInt32BE(end - 8) / 65536, tkhd.readUInt32BE(end - 4) / 65536].map(Math.round)
    const upright = tkhd.readInt32BE(end - 44) === 0 && tkhd.readInt32BE(end - 28) === 0
    const mdhd = inBox(trak, 'mdia', 'mdhd')
    const stts = inBox(trak, 'mdia', 'minf', 'stbl', 'stts')
    // Runs of frames that each last as long: the longest run says how fast it goes.
    let most = 0, delta = 0
    for (let i = 8; stts && i + 8 <= stts.length && i < 800; i += 8) if (stts.readUInt32BE(i) > most) { most = stts.readUInt32BE(i); delta = stts.readUInt32BE(i + 4) }
    const fps = mdhd && delta ? clock(mdhd).unit / delta : 0
    out = { ...(upright ? { width: height, height: width, turned: true } : { width, height }), ...(fps >= 1 && fps <= 1000 ? { fps: +fps.toFixed(3) } : {}) }
  }
  return out && { ...out, ...(time?.long && time.unit ? { ms: Math.round((time.long / time.unit) * 1000) } : {}), sound }
}

// WebM and Matroska: elements in elements, each with an id and a length that say themselves how
// many bytes they take.
function webm(b: Buffer): Clip | null {
  const number = (at: number, id = false) => {
    let n = 1
    while (n <= 8 && !(b[at] & (0x80 >> (n - 1)))) n++
    if (n > 8 || at + n > b.length) return null
    let v = id ? b[at] : b[at] & (0xff >> n)
    let full = v === 0xff >> n
    for (let i = 1; i < n; i++) { v = v * 256 + b[at + i]; full &&= b[at + i] === 0xff }
    return { v, n, open: !id && full }
  }
  const uint = (at: number, to: number) => { let v = 0; for (; at < to; at++) v = v * 256 + b[at]; return v }
  type Track = { kind?: number; width?: number; height?: number; shown?: [number?, number?]; every?: number }
  let scale = 1e6, long: number | undefined
  const tracks: Track[] = []
  const walk = (at: number, to: number, t?: Track): void => {
    while (at < to) {
      const id = number(at, true)
      const len = id && number(at + id.n)
      if (!id || !len) return
      const from = at + id.n + len.n
      const end = len.open ? to : Math.min(to, from + len.v)
      if (id.v === 0x18538067 || id.v === 0x1549a966 || id.v === 0x1654ae6b || id.v === 0xe0) walk(from, end, t)
      else if (id.v === 0xae) { tracks.push({}); walk(from, end, tracks.at(-1)) }
      else if (id.v === 0x1f43b675) return
      else if (id.v === 0x2ad7b1) scale = uint(from, end)
      else if (id.v === 0x4489) long = end - from === 4 ? b.readFloatBE(from) : b.readDoubleBE(from)
      else if (t && id.v === 0x83) t.kind = uint(from, end)
      else if (t && id.v === 0xb0) t.width = uint(from, end)
      else if (t && id.v === 0xba) t.height = uint(from, end)
      else if (t && id.v === 0x23e383) t.every = uint(from, end)
      at = end
    }
  }
  walk(0, b.length)
  const t = tracks.find((x) => x.width && x.height)
  return t ? { width: t.width!, height: t.height!, ...(long ? { ms: Math.round((long * scale) / 1e6) } : {}), ...(t.every ? { fps: +(1e9 / t.every).toFixed(3) } : {}), sound: tracks.some((x) => x.kind === 2) } : null
}

// What a room asks about each file it shows, to keep its place: null when it is not there. A model
// has no size of its own and stands on a table of one shape.
export function shapeOf(path: string): (Size & Partial<Clip>) | null {
  if (!isVideo(path) && !isModel(path)) return sizeOf(path)
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return null
  return isModel(path) ? { width: 1600, height: 1000 } : clipOf(path) ?? { width: 1600, height: 900 }
}
