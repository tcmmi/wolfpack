// Videos, moving pictures and 3D models for the test window, made on the spot: an evening at North
// Pier. None of them is kept in the repository.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

// Recorded in the window itself, from a drawing that moves. It takes as long as it runs.
export async function video(page, { width = 960, height = 540, ms = 3000, sound = true, type = 'video/mp4;codecs=avc1.42E01E' + (sound ? ',mp4a.40.2' : '') } = {}) {
  const text = await page.evaluate(async ({ width, height, ms, sound, type }) => {
    const c = Object.assign(document.createElement('canvas'), { width, height })
    const g = c.getContext('2d')
    const paint = (t) => {
      const sky = g.createLinearGradient(0, 0, 0, height)
      sky.addColorStop(0, '#16223c'); sky.addColorStop(0.62, '#b3613f'); sky.addColorStop(1, '#e9a35b')
      g.fillStyle = sky; g.fillRect(0, 0, width, height)
      g.fillStyle = '#ffe2ae'; g.beginPath(); g.arc(width * 0.68, height * (0.3 + 0.3 * t), height * 0.07, 0, 7); g.fill()
      g.fillStyle = '#132136'; g.fillRect(0, height * 0.66, width, height)
      g.strokeStyle = 'rgb(233 163 91 / .5)'; g.lineWidth = height / 180
      for (let i = 0; i < 9; i++) { g.beginPath(); for (let x = 0; x <= width; x += 12) g.lineTo(x, height * (0.7 + i * 0.034) + Math.sin(x / 40 + i * 2 + t * 20) * height * 0.006); g.stroke() }
      g.fillStyle = '#0a101b'; g.fillRect(0, height * 0.62, width * 0.56, height * 0.022)
      for (let i = 0; i < 6; i++) g.fillRect(width * (0.04 + i * 0.1), height * 0.62, width * 0.008, height * 0.3)
      // The lamps come on one after the other, which tells the moments apart.
      for (let i = 0; i < 6; i++) { g.fillRect(width * (0.04 + i * 0.1), height * 0.5, width * 0.004, height * 0.12); g.fillStyle = t * 7 > i ? '#ffd071' : '#29344a'; g.beginPath(); g.arc(width * (0.042 + i * 0.1), height * 0.49, height * 0.018, 0, 7); g.fill(); g.fillStyle = '#0a101b' }
      g.fillStyle = '#fff4e0'; g.font = `600 ${height * 0.075}px Georgia, serif`; g.fillText('North Pier', width * 0.05, height * 0.16)
      g.font = `${height * 0.04}px Georgia, serif`; g.fillText('Spring exhibition, 18 April', width * 0.05, height * 0.23)
    }
    const stream = c.captureStream(30)
    let audio
    if (sound) {
      audio = new AudioContext()
      const tone = audio.createOscillator(), level = audio.createGain(), to = audio.createMediaStreamDestination()
      level.gain.value = 0.02
      tone.connect(level).connect(to); tone.start()
      stream.addTrack(to.stream.getAudioTracks()[0])
    }
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 3e6 })
    const parts = []
    rec.ondataavailable = (e) => parts.push(e.data)
    paint(0)
    rec.start()
    const t0 = performance.now()
    await new Promise((done) => { const go = () => { const t = (performance.now() - t0) / ms; paint(Math.min(1, t)); if (t < 1) requestAnimationFrame(go); else done() }; go() })
    await new Promise((done) => { rec.onstop = done; rec.stop() })
    audio?.close()
    const url = await new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(new Blob(parts)) })
    return url.slice(url.indexOf(',') + 1)
  }, { width, height, ms, sound, type })
  return Buffer.from(text, 'base64')
}

// A GIF of a lamp that is switched on and off again. on: how many hundredths each frame stays.
export function gif({ width = 480, height = 270, frames = 24, on = 6, loop = true } = {}) {
  const palette = [[19, 33, 54], [10, 16, 27], [22, 34, 60], [255, 208, 113], [41, 52, 74], [179, 97, 63], [233, 163, 91], [255, 244, 224]]
  const out = [...Buffer.from('GIF89a'), width & 255, width >> 8, height & 255, height >> 8, 0xf2, 0, 0, ...palette.flat()]
  if (loop) out.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0)
  for (let f = 0; f < frames; f++) {
    const glow = Math.sin((f / frames) * Math.PI) * height * 0.42
    const px = new Uint8Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const d = Math.hypot(x - width / 2, y - height * 0.4)
      px[y * width + x] = y > height * 0.82 ? 1 : Math.abs(x - width / 2) < 3 && y > height * 0.4 ? 1 : d < height * 0.07 ? (glow > 20 ? 3 : 4) : d < glow * 0.55 ? 6 : d < glow ? 5 : y > height * 0.66 ? 0 : 2
      // Its number, as a row of ticks, so a frame can be told from the next.
      if (y > height * 0.9 && y < height * 0.96 && x > 12 && x < 12 + (f + 1) * 8 && (x - 12) % 8 < 5) px[y * width + x] = 7
    }
    out.push(0x21, 0xf9, 4, 0, on & 255, on >> 8, 0, 0, 0x2c, 0, 0, 0, 0, width & 255, width >> 8, height & 255, height >> 8, 0, 3)
    const data = lzw(3, px)
    for (let i = 0; i < data.length; i += 255) { const part = data.slice(i, i + 255); out.push(part.length, ...part) }
    out.push(0)
  }
  out.push(0x3b)
  return Buffer.from(out)
}

function lzw(min, px) {
  const out = [], clear = 1 << min, end = clear + 1
  let hold = 0, bits = 0, size = min + 1, next = end + 1, table = new Map()
  const put = (code) => { hold |= code << bits; bits += size; while (bits >= 8) { out.push(hold & 255); hold >>>= 8; bits -= 8 } }
  put(clear)
  let w = px[0]
  for (let i = 1; i < px.length; i++) {
    const key = w * 256 + px[i], had = table.get(key)
    if (had !== undefined) { w = had; continue }
    put(w)
    if (next < 4096) { table.set(key, next); if (next++ === 1 << size) size++ }
    else { put(clear); table = new Map(); next = end + 1; size = min + 1 }
    w = px[i]
  }
  put(w); put(end)
  if (bits) out.push(hold & 255)
  return out
}

// The lamp of the pier as a GLB, 3.1 metres tall. swings: its lantern moves in the wind.
export function lamp({ swings = false } = {}) {
  const chunks = [], views = [], accessors = [], meshes = [], nodes = []
  let at = 0
  const add = (arr, type, target, comp, extra = {}) => {
    const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength), pad = Buffer.alloc((4 - (b.length % 4)) % 4)
    views.push({ buffer: 0, byteOffset: at, byteLength: b.length, ...(target ? { target } : {}) })
    chunks.push(b, pad); at += b.length + pad.length
    accessors.push({ bufferView: views.length - 1, componentType: comp, count: arr.length / { SCALAR: 1, VEC3: 3, VEC4: 4 }[type], type, ...extra })
    return accessors.length - 1
  }
  // Round things: a line of [radius, height] turned about the middle, with an edge at every corner.
  const turned = (line, material, sides = 28) => {
    const pos = [], nor = [], idx = []
    for (let k = 0; k + 1 < line.length; k++) {
      const [[r0, y0], [r1, y1]] = [line[k], line[k + 1]], len = Math.hypot(r1 - r0, y1 - y0) || 1, base = pos.length / 3
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2, [c, s] = [Math.cos(a), Math.sin(a)], [n, ny] = [(y1 - y0) / len, (r0 - r1) / len]
        pos.push(r0 * c, y0, r0 * s, r1 * c, y1, r1 * s); nor.push(n * c, ny, n * s, n * c, ny, n * s)
        if (i < sides) { const o = base + i * 2; idx.push(o, o + 1, o + 3, o, o + 3, o + 2) }
      }
    }
    const p = new Float32Array(pos), box = [0, 1, 2].map((k) => { const v = pos.filter((_, i) => i % 3 === k); return [Math.min(...v), Math.max(...v)] })
    const attributes = { POSITION: add(p, 'VEC3', 34962, 5126, { min: box.map((b) => b[0]), max: box.map((b) => b[1]) }), NORMAL: add(new Float32Array(nor), 'VEC3', 34962, 5126) }
    meshes.push({ primitives: [{ attributes, indices: add(new Uint16Array(idx), 'SCALAR', 34963, 5123), material }] })
    return meshes.length - 1
  }
  const post = turned([[0, 0], [0.32, 0], [0.32, 0.08], [0.2, 0.14], [0.2, 0.34], [0.09, 0.42], [0.06, 2.3], [0.09, 2.34], [0.09, 2.4], [0, 2.4]], 0)
  const glass = turned([[0, 0], [0.13, 0], [0.2, 0.4], [0, 0.4]], 1)
  const roof = turned([[0, 0.4], [0.27, 0.4], [0.27, 0.43], [0.06, 0.62], [0.05, 0.68], [0, 0.7]], 0)
  const foot = turned([[0, -0.05], [0.15, -0.05], [0.15, 0], [0, 0]], 2)
  nodes.push({ name: 'post', mesh: post }, { name: 'lantern', translation: [0, 2.44, 0], children: [2, 3, 4] }, { mesh: glass }, { mesh: roof }, { mesh: foot })
  let animations
  if (swings) {
    const n = 25, times = new Float32Array(n).map((_, i) => (i / (n - 1)) * 2), q = new Float32Array(n * 4)
    const lean = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) { const a = Math.sin((i / (n - 1)) * Math.PI * 2) * 0.22; q.set([0, 0, Math.sin(a / 2), Math.cos(a / 2)], i * 4); const b = (i / (n - 1)) * Math.PI * 2; lean.set([0, Math.sin(b / 2), 0, Math.cos(b / 2)], i * 4) }
    const input = add(times, 'SCALAR', 0, 5126, { min: [0], max: [2] })
    animations = [['In the wind', q], ['Turned round', lean]].map(([name, v]) => ({ name, samplers: [{ input, output: add(v, 'VEC4', 0, 5126) }], channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }] }))
  }
  const bin = Buffer.concat(chunks)
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes, meshes, accessors, bufferViews: views, buffers: [{ byteLength: bin.length }], ...(animations ? { animations } : {}),
    materials: [
      { name: 'Iron', pbrMetallicRoughness: { baseColorFactor: [0.05, 0.1, 0.09, 1], metallicFactor: 0.7, roughnessFactor: 0.42 } },
      { name: 'Glass', pbrMetallicRoughness: { baseColorFactor: [1, 0.86, 0.6, 1], metallicFactor: 0, roughnessFactor: 0.2 }, emissiveFactor: [0.55, 0.36, 0.12] },
      { name: 'Brass', pbrMetallicRoughness: { baseColorFactor: [0.72, 0.47, 0.18, 1], metallicFactor: 1, roughnessFactor: 0.3 } },
    ],
  }
  return glb(doc, bin)
}

function glb(doc, bin) {
  const text = Buffer.from(JSON.stringify(doc)), json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)])
  const head = (n, kind) => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.write(kind, 4, 'latin1'); return b }
  const top = Buffer.alloc(12)
  top.write('glTF', 0, 'latin1'); top.writeUInt32LE(2, 4); top.writeUInt32LE(28 + json.length + bin.length, 8)
  return Buffer.concat([top, head(json.length, 'JSON'), json, head(bin.length, 'BIN\0'), bin])
}

// A buoy whose shape is packed with Draco, the way models for the web often come.
export function buoy() {
  const code = readFileSync(createRequire(import.meta.url).resolve('three/examples/jsm/libs/draco/draco_encoder.js'), 'utf8')
  const d = new Function('module', 'exports', code + '\nreturn module.exports')({ exports: {} }, {})()
  const around = 32, up = 16, pos = [], nor = [], idx = []
  for (let j = 0; j <= up; j++) for (let i = 0; i <= around; i++) {
    const a = (i / around) * Math.PI * 2, b = (j / up) * Math.PI, n = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)]
    pos.push(n[0] * 0.5, n[1] * 0.38 + 0.38, n[2] * 0.5); nor.push(...n)
    const o = j * (around + 1) + i
    if (i < around && j < up) idx.push(o, o + 1, o + around + 1, o + 1, o + around + 2, o + around + 1)
  }
  const n = pos.length / 3, by = new d.MeshBuilder(), mesh = new d.Mesh(), encoder = new d.Encoder(), out = new d.DracoInt8Array()
  by.AddFacesToMesh(mesh, idx.length / 3, new Uint32Array(idx))
  const attributes = { POSITION: by.AddFloatAttributeToMesh(mesh, d.POSITION, n, 3, new Float32Array(pos)), NORMAL: by.AddFloatAttributeToMesh(mesh, d.NORMAL, n, 3, new Float32Array(nor)) }
  const length = encoder.EncodeMeshToDracoBuffer(mesh, out)
  const bin = Buffer.alloc(length + ((4 - (length % 4)) % 4))
  for (let i = 0; i < length; i++) bin[i] = out.GetValue(i)
  return glb({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes } } }] }],
    accessors: [{ componentType: 5126, count: n, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 0.76, 0.5] }, { componentType: 5126, count: n, type: 'VEC3' }, { componentType: 5125, count: idx.length, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: length }], buffers: [{ byteLength: bin.length }],
    materials: [{ name: 'Paint', pbrMetallicRoughness: { baseColorFactor: [0.72, 0.2, 0.08, 1], metallicFactor: 0, roughnessFactor: 0.5 } }],
  }, bin)
}

// The same lamp's outline as text formats, for the loaders that read those.
export const block = {
  obj: 'mtllib Bench.mtl\no bench\nv 0 0 0\nv 1.6 0 0\nv 1.6 0.45 0\nv 0 0.45 0\nv 0 0 -0.5\nv 1.6 0 -0.5\nv 1.6 0.45 -0.5\nv 0 0.45 -0.5\nusemtl Oak\nf 1 2 3 4\nf 6 5 8 7\nf 4 3 7 8\nf 5 6 2 1\nf 2 6 7 3\nf 5 1 4 8\n',
  mtl: 'newmtl Oak\nKd 0.52 0.33 0.17\nNs 40\n',
  stl: 'solid step\n' + [[[0, 0, 0], [1, 0, 0], [1, 1, 0]], [[0, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 0, 0], [0, 0, 1], [1, 0, 0]], [[1, 0, 0], [0, 0, 1], [1, 0, 1]], [[0, 0, 0], [0, 1, 0], [0, 0, 1]]].map((t) => `facet normal 0 0 0\nouter loop\n${t.map((v) => 'vertex ' + v.join(' ')).join('\n')}\nendloop\nendfacet`).join('\n') + '\nendsolid step\n',
  ply: 'ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 4\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0.5 0 0.9\n0.5 0.8 0.3\n3 0 2 1\n3 0 1 3\n3 1 2 3\n3 2 0 3\n',
}
