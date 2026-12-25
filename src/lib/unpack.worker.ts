import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import DracoDecoderModule from 'three/examples/jsm/libs/draco/gltf/draco_decoder.js'
import type { Job, Shape } from './unpack'

// Unpacks parts of 3D models for lib/unpack.ts, off the window's own thread.

let draco: Promise<any> | null = null

async function run(job: Job): Promise<{ out: Uint8Array | Shape; give: ArrayBufferLike[] }> {
  if (job.how === 'meshopt') {
    await MeshoptDecoder.ready
    const out = new Uint8Array(job.count * job.size)
    MeshoptDecoder.decodeGltfBuffer(out, job.count, job.size, job.bytes, job.mode, job.filter)
    return { out, give: [out.buffer] }
  }
  // It hands itself over in a way that a promise would wait on for ever.
  const { d } = await (draco ??= new Promise((yes) => DracoDecoderModule({ onModuleLoaded: (d: any) => yes({ d }) })))
  const from = new d.Decoder()
  const cloud = from.GetEncodedGeometryType(new Int8Array(job.bytes)) === d.POINT_CLOUD
  const mesh = cloud ? new d.PointCloud() : new d.Mesh()
  try {
    const bytes = new Int8Array(job.bytes)
    const ok = cloud ? from.DecodeArrayToPointCloud(bytes, bytes.length, mesh) : from.DecodeArrayToMesh(bytes, bytes.length, mesh)
    if (!ok.ok() || !mesh.ptr) throw new Error('It could not be unpacked')
    // Room in the decoder's own memory for one list of numbers, and that list taken out of it.
    const taken = <T>(size: number, fill: (at: number) => void, read: (at: number) => T): T => { const at = d._malloc(size); fill(at); const out = read(at); d._free(at); return out }
    const KINDS: Record<string, [any, number]> = {
      Float32Array: [Float32Array, d.DT_FLOAT32], Int8Array: [Int8Array, d.DT_INT8], Int16Array: [Int16Array, d.DT_INT16], Int32Array: [Int32Array, d.DT_INT32],
      Uint8Array: [Uint8Array, d.DT_UINT8], Uint16Array: [Uint16Array, d.DT_UINT16], Uint32Array: [Uint32Array, d.DT_UINT32],
    }
    const parts = Object.entries(job.ids).map(([name, id]) => {
      const attribute = from.GetAttributeByUniqueId(mesh, id)
      const size = attribute.num_components(), n = mesh.num_points() * size
      const [Kind, type] = KINDS[job.types[name]]
      return { name, size, array: taken(n * Kind.BYTES_PER_ELEMENT, (at) => from.GetAttributeDataArrayForAllPoints(mesh, attribute, type, n * Kind.BYTES_PER_ELEMENT, at), (at) => new Kind(d.HEAPF32.buffer, at, n).slice()) }
    })
    const n = cloud ? 0 : mesh.num_faces() * 3
    const index = cloud ? null : taken(n * 4, (at) => from.GetTrianglesUInt32Array(mesh, n * 4, at), (at) => new Uint32Array(d.HEAPF32.buffer, at, n).slice())
    return { out: { index, parts }, give: [...(index ? [index.buffer] : []), ...parts.map((p) => p.array.buffer)] }
  } finally {
    d.destroy(mesh)
    d.destroy(from)
  }
}

onmessage = async ({ data }: MessageEvent<{ id: number; job: Job }>) => {
  try {
    const { out, give } = await run(data.job)
    postMessage({ id: data.id, out }, { transfer: give as Transferable[] })
  } catch (e) { postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) }) }
}
