import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isModel, isPicture, isShown, isVideo, locate } from '../shared/pictures'
import { clipOf, range, Served, shapeOf } from '../electron/media'
import { moves, pictures, sizeOf } from '../electron/pictures'

const folder = () => mkdtempSync(join(tmpdir(), 'lb-media-'))

// Files put together by hand, so a test says exactly what is in them.
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b }
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b }
const box = (name: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(name, 'latin1'), body]) }
const full = (name: string, ...parts: Buffer[]) => box(name, u32(0), ...parts)
const UPRIGHT = [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000]
const FLAT = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]
const track = (kind: string, o: { w?: number; h?: number; matrix?: number[]; unit?: number; runs?: [number, number][] } = {}) => box('trak',
  full('tkhd', u32(0), u32(0), u32(1), u32(0), u32(0), Buffer.alloc(8), u16(0), u16(0), u16(0), u16(0), ...(o.matrix ?? FLAT).map(u32), u32((o.w ?? 0) * 65536), u32((o.h ?? 0) * 65536)),
  box('mdia', full('mdhd', u32(0), u32(0), u32(o.unit ?? 30000), u32(0), u32(0)), full('hdlr', u32(0), Buffer.from(kind, 'latin1'), Buffer.alloc(13)),
    box('minf', box('stbl', full('stts', u32(o.runs?.length ?? 0), ...(o.runs ?? []).flatMap(([n, d]) => [u32(n), u32(d)]))))))
const mp4 = (tracks: Buffer[], ms = 12500, last = false) => {
  const moov = box('moov', full('mvhd', u32(0), u32(0), u32(1000), u32(ms), Buffer.alloc(80)), ...tracks)
  const head = box('ftyp', Buffer.from('isom', 'latin1'), u32(512)), data = box('mdat', Buffer.alloc(5000, 7))
  return Buffer.concat(last ? [head, data, moov] : [head, moov, data])
}
// An element of a WebM: its id, its length in eight bytes, and what is in it.
const el = (id: number[], body: Buffer | number) => { const b = typeof body === 'number' ? u32(body) : body; const len = Buffer.alloc(8); len.writeUInt32BE(b.length, 4); len[0] = 1; return Buffer.concat([Buffer.from(id), len, b]) }
const f64 = (n: number) => { const b = Buffer.alloc(8); b.writeDoubleBE(n); return b }
const webm = (o: { long?: number; every?: number; sound?: boolean; open?: boolean } = {}) => {
  const inner = Buffer.concat([
    el([0x15, 0x49, 0xa9, 0x66], Buffer.concat([el([0x2a, 0xd7, 0xb1], 1000000), ...(o.long ? [el([0x44, 0x89], f64(o.long))] : [])])),
    el([0x16, 0x54, 0xae, 0x6b], Buffer.concat([
      ...(o.sound ? [el([0xae], Buffer.concat([el([0x83], 2), el([0x23, 0xe3, 0x83], 20000000)]))] : []),
      el([0xae], Buffer.concat([el([0x83], 1), ...(o.every ? [el([0x23, 0xe3, 0x83], o.every)] : []), el([0xe0], Buffer.concat([el([0xb0], 854), el([0xba], 480)]))]))])),
    el([0x1f, 0x43, 0xb6, 0x75], Buffer.alloc(300, 0xb0)),
  ])
  // Recorded live, the length of the whole was not known when it was written.
  const segment = o.open ? Buffer.concat([Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), inner]) : el([0x18, 0x53, 0x80, 0x67], inner)
  return Buffer.concat([el([0x1a, 0x45, 0xdf, 0xa3], Buffer.alloc(20)), segment])
}

test('media: which files a room shows, and where one an agent names is', () => {
  for (const f of ['a.mp4', 'b.MOV', 'c.webm', 'd.mkv', 'e.m4v', 'f.ogv']) assert.ok(isVideo(f) && isShown(f) && !isPicture(f) && !isModel(f), f)
  for (const f of ['a.glb', 'b.gltf', 'c.OBJ', 'd.stl', 'e.ply', 'f.fbx']) assert.ok(isModel(f) && isShown(f) && !isPicture(f) && !isVideo(f), f)
  for (const f of ['a.mp3', 'a.ts', 'a.mp4.txt', 'glb', 'readme.md', 'a.objc']) assert.ok(!isShown(f), f)
  const at = (ref: string) => locate(ref, 'C:\\work')
  assert.equal(at('renders/turn #2.mp4'), 'C:\\work\\renders\\turn #2.mp4', 'a name with a # in it is a name')
  assert.equal(at('renders/turn.mp4#t=4'), 'C:\\work\\renders\\turn.mp4')
  assert.equal(at('<models/pier lamp.glb>'), 'C:\\work\\models\\pier lamp.glb')
  assert.equal(at('\\\\evil.example\\s\\a.glb'), null, 'nor does a model open a stranger’s server')
})

test('media: a video says its size, length, frames and sound before it is loaded', () => {
  const dir = folder()
  const put = (name: string, b: Buffer) => { const p = join(dir, name); writeFileSync(p, b); return p }
  const picture = track('vide', { w: 1920, h: 1080, unit: 30000, runs: [[374, 1001]] })
  assert.deepEqual(clipOf(put('a.mp4', mp4([picture, track('soun')]))), { width: 1920, height: 1080, fps: 29.97, ms: 12500, sound: true })
  // Not made for the web, its description stands behind everything else.
  assert.deepEqual(clipOf(put('b.mov', mp4([track('soun'), picture], 800, true))), { width: 1920, height: 1080, fps: 29.97, ms: 800, sound: true })
  assert.deepEqual(clipOf(put('phone.mp4', mp4([track('vide', { w: 1920, h: 1080, matrix: UPRIGHT, unit: 600, runs: [[1, 40], [90, 20]] })]))), { width: 1080, height: 1920, turned: true, fps: 30, ms: 12500, sound: false })
  assert.deepEqual(clipOf(put('live.mp4', mp4([track('vide', { w: 640, h: 360 })], 0))), { width: 640, height: 360, sound: false }, 'a recording that never learnt its length says none')
  assert.deepEqual(clipOf(put('c.webm', webm({ long: 4200, every: 40000000, sound: true }))), { width: 854, height: 480, ms: 4200, fps: 25, sound: true })
  assert.deepEqual(clipOf(put('d.webm', webm({ open: true }))), { width: 854, height: 480, sound: false })
  for (const b of [Buffer.alloc(0), Buffer.from('not a film'), mp4([track('soun')]), mp4([picture]).subarray(0, 60), Buffer.alloc(64, 0xff)]) assert.equal(clipOf(put('bad.mp4', b)), null)
  assert.equal(clipOf(join(dir, 'gone.mp4')), null)

  // What a room asks: a place for each that is there, whatever it is.
  assert.deepEqual(shapeOf(join(dir, 'bad.mp4')), { width: 1600, height: 900 }, 'one that does not say keeps a place as well')
  assert.equal(shapeOf(join(dir, 'gone.mp4')), null)
  assert.deepEqual(shapeOf(put('lamp.glb', Buffer.from('glTF'))), { width: 1600, height: 1000 })
  assert.equal(shapeOf(join(dir, 'gone.glb')), null)
  mkdirSync(join(dir, 'folder.glb'))
  assert.equal(shapeOf(join(dir, 'folder.glb')), null)
})

test('media: which pictures move, and none of them stops when it is made smaller', () => {
  const frame = Buffer.concat([Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c]), Buffer.alloc(9), Buffer.from([2, 1, 0x44, 0])])
  const gif = (n: number, loop = false) => Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([64, 0, 32, 0, 0, 0, 0]), ...(loop ? [Buffer.from('\x21\xff\x0bNETSCAPE2.0\x03\x01\0\0\0', 'latin1')] : []), ...Array(n).fill(frame), Buffer.from([0x3b])])
  assert.deepEqual([gif(1), gif(3), gif(1, true)].map(moves), [false, true, true])
  const webp = (flags: number) => { const b = Buffer.alloc(40); b.write('RIFF', 0, 'latin1'); b.write('WEBPVP8X', 8, 'latin1'); b[20] = flags; b.writeUIntLE(63, 24, 3); b.writeUIntLE(31, 27, 3); return b }
  assert.deepEqual([webp(2), webp(16)].map(moves), [true, false])
  const png = (n: number) => { const b = Buffer.alloc(80); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(64, 16); b.writeUInt32BE(32, 20); if (n) { b.write('acTL', 37, 'latin1'); b.writeUInt32BE(n, 41) } b.write('IDAT', 60, 'latin1'); return b }
  assert.deepEqual([png(0), png(1), png(8)].map(moves), [false, false, true])
  const dir = folder()
  const at = join(dir, 'loop.png'), still = join(dir, 'still.png')
  writeFileSync(at, png(8)); writeFileSync(still, png(0))
  assert.deepEqual(sizeOf(at), { width: 64, height: 32, moves: true })
  const get = pictures(() => 'data:small')
  assert.match(get(at, 32)!.src, /^data:image\/png;base64,/)
  assert.equal(get(still, 32)!.src, 'data:small')
})

test('media: the part of a file a player asks for', () => {
  const cases: [string | null, number, ReturnType<typeof range>][] = [
    [null, 1000, null], ['bytes=0-', 1000, [0, 999]], ['bytes=200-499', 1000, [200, 499]], ['bytes=900-5000', 1000, [900, 999]], ['bytes=-100', 1000, [900, 999]], ['bytes=-5000', 1000, [0, 999]],
    ['bytes=1000-', 1000, 'none'], ['bytes=5-2', 1000, 'none'], ['bytes=-0', 1000, 'none'], ['bytes=0-', 0, 'none'], ['bytes=0-1,5-6', 1000, null], ['lines=1-2', 1000, null], ['bytes=-', 1000, null],
  ]
  for (const [header, size, want] of cases) assert.deepEqual(range(header, size), want, String(header))
})

test('media: only files that were given out are served, and what a model keeps beside it', async () => {
  const dir = folder()
  const put = (name: string, words: string) => { const p = join(dir, name); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, words); return p }
  const served = new Served()
  const clip = put('site/a clip.mp4', '0123456789'), model = put('site/models/lamp.gltf', '{}')
  put('site/models/lamp.bin', 'shapes'); put('site/models/textures/wood grain.png', 'wood'); put('site/models/notes.txt', 'mine'); put('site/secret.png', 'mine'); put('site/models.bin', 'mine')
  assert.equal(served.at(put('keys.json', '{}')), null, 'nothing a room does not show')
  assert.equal(served.at(join(dir, 'gone.mp4')), null)
  assert.equal(served.at(join(dir, 'site')), null)
  assert.equal(served.at(undefined), null)

  const { url, bytes } = served.at(clip)!
  assert.equal(bytes, 10)
  assert.match(url, /^wolfpack-file:\/\/[a-f0-9]{32}\/a%20clip\.mp4\?v=\d+$/)
  const get = (u: string, part?: string) => served.serve(new Request(u, part ? { headers: { range: part } } : undefined))
  const whole = await get(url)
  assert.deepEqual([whole.status, whole.headers.get('content-type'), whole.headers.get('content-length'), await whole.text()], [200, 'video/mp4', '10', '0123456789'])
  const some = await get(url, 'bytes=3-6')
  assert.deepEqual([some.status, some.headers.get('content-range'), await some.text()], [206, 'bytes 3-6/10', '3456'])
  const past = await get(url, 'bytes=10-')
  assert.deepEqual([past.status, past.headers.get('content-range')], [416, 'bytes */10'])
  // The same file keeps its address until it is written anew.
  assert.equal(served.at(clip)!.url, url)
  utimesSync(clip, new Date(), new Date(Date.now() + 5000))
  assert.notEqual(served.at(clip)!.url, url)

  const base = served.at(model)!.url.replace(/[^/]*$/, '')
  assert.equal(await (await get(base + 'lamp.bin')).text(), 'shapes')
  assert.equal(await (await get(base + 'textures/wood%20grain.png')).text(), 'wood')
  for (const u of [base + 'notes.txt', base + '..%2Fsecret.png', base + '../secret.png', base + 'textures/..%2F..%2Fsecret.png', base + '..%5Csecret.png', base + '..%2Fmodels.bin', base + encodeURIComponent(join(dir, 'site', 'secret.png')), base + 'textures', base + 'a%00.png', base + '%', url.replace(/a%20clip.*/, 'secret.png'), 'wolfpack-file://' + '0'.repeat(32) + '/lamp.gltf', 'wolfpack-file://__proto__/x.png', 'nonsense']) assert.equal(served.find(u) === null || (await get(u)).status === 404, true, u)
})

test('media: a large file is read in pieces, and closed when nobody wants the rest', async () => {
  const dir = folder()
  const path = join(dir, 'long.webm')
  const size = 3 * 262144 + 17
  const all = Buffer.alloc(size, 0).map((_, i) => i % 251)
  writeFileSync(path, all)
  const served = new Served()
  const { url } = served.at(path)!
  const res = await served.serve(new Request(url, { headers: { range: 'bytes=5-' } }))
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(all.subarray(5)))
  // The player jumps: what it no longer wants is let go, and the file is free to be written again.
  const jumped = (await served.serve(new Request(url))).body!.getReader()
  assert.equal((await jumped.read()).value!.length, 262144)
  await jumped.cancel()
  writeFileSync(path, 'new')
  assert.equal(await (await served.serve(new Request(served.at(path)!.url))).text(), 'new')
})
