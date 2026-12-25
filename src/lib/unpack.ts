import * as THREE from 'three'

// glTF files made for the web come packed, with meshopt or with Draco. What unpacks them is a
// program of its own, and the window does not run programs from anywhere but its own scripts, so
// it works in a worker: it is handed bytes, gives bytes back, and can reach nothing else.

export type Job =
  | { how: 'meshopt'; count: number; size: number; bytes: Uint8Array; mode: string; filter?: string }
  | { how: 'draco'; bytes: ArrayBuffer; ids: Record<string, number>; types: Record<string, string> }
export type Shape = { index: Uint32Array | null; parts: { name: string; array: ArrayLike<number>; size: number }[] }

let worker: Worker | null = null
let count = 0
const waiting = new Map<number, { yes: (out: any) => void; no: (e: Error) => void }>()

function ask<T>(job: Job, give: Transferable): Promise<T> {
  worker ??= open()
  const id = ++count
  return new Promise<T>((yes, no) => { waiting.set(id, { yes, no }); worker!.postMessage({ id, job }, [give]) })
}
function open() {
  const w = new Worker(new URL('./unpack.worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = ({ data }) => { const p = waiting.get(data.id); waiting.delete(data.id); if (data.error) p?.no(new Error(data.error)); else p?.yes(data.out) }
  w.onerror = () => { for (const p of waiting.values()) p.no(new Error('It could not be unpacked')); waiting.clear(); w.terminate(); worker = null }
  return w
}

// A glTF loader that can read packed files.
export function unpacking(loader: any) {
  loader.setMeshoptDecoder({
    supported: true,
    ready: Promise.resolve(),
    // Its bytes are a stretch of the whole file, which stays here.
    decodeGltfBufferAsync: (count: number, size: number, source: Uint8Array, mode: string, filter?: string) => { const bytes = source.slice(); return ask<Uint8Array>({ how: 'meshopt', count, size, bytes, mode, filter }, bytes.buffer) },
  })
  loader.setDRACOLoader({
    preload() { return this },
    decodeDracoFile(bytes: ArrayBuffer, done: (g: any) => void, ids: Record<string, number>, types: Record<string, string>, _space: unknown, fail: (e: Error) => void) {
      ask<Shape>({ how: 'draco', bytes, ids, types }, bytes).then((s) => {
        const g = new THREE.BufferGeometry()
        if (s.index) g.setIndex(new THREE.BufferAttribute(s.index, 1))
        for (const p of s.parts) g.setAttribute(p.name, new THREE.BufferAttribute(p.array, p.size))
        done(g)
      }).catch(fail)
    },
  })
  return loader
}
