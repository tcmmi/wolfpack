import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { HorizontalBlurShader } from 'three/examples/jsm/shaders/HorizontalBlurShader.js'
import { VerticalBlurShader } from 'three/examples/jsm/shaders/VerticalBlurShader.js'
import { Deck } from './deck'

// 3D models: loaded, lit like a thing standing on a table, and turned by hand. This file brings
// three.js along, so it is only fetched once a room shows a model.

// What a model is made of. size is in metres where its format says what its numbers mean.
export type Facts = { triangles: number; points: number; meshes: number; materials: number; size: [number, number, number]; metres: boolean; clips: string[] }
export type Look = 'real' | 'clay' | 'wire'

type Read = { root: any; clips: any[]; metres?: number }

// Each format has a loader of its own, fetched when it is first needed. metres: how many of them
// one of its units is, where the format says so.
const LOADERS: Record<string, (url: string, files: any) => Promise<Read>> = {
  async glb(url, files) {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
    const { unpacking } = await import('./unpack')
    const g = await unpacking(new GLTFLoader(files)).loadAsync(url)
    return { root: g.scene ?? g.scenes[0], clips: g.animations, metres: 1 }
  },
  async fbx(url, files) {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js')
    const root = await new FBXLoader(files).loadAsync(url)
    return { root, clips: root.animations ?? [], metres: (root.userData.unitScaleFactor ?? 1) / 100 }
  },
  async obj(url, files) {
    const [{ OBJLoader }, { MTLLoader }] = await Promise.all([import('three/examples/jsm/loaders/OBJLoader.js'), import('three/examples/jsm/loaders/MTLLoader.js')])
    const text: string = await new THREE.FileLoader(files).loadAsync(url)
    const loader = new OBJLoader(files)
    // Its colours are in a file it names. Without that file it is still a shape.
    const mtl = text.match(/^mtllib\s+(.+?)\s*$/m)?.[1]
    if (mtl) {
      const base = THREE.LoaderUtils.extractUrlBase(url)
      const set = await new MTLLoader(files).setPath(base).loadAsync(encodeURI(mtl)).catch(() => null)
      if (set) { set.preload(); loader.setMaterials(set) }
    }
    return { root: loader.parse(text), clips: [] }
  },
  async stl(url, files) {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js')
    const root = new THREE.Group()
    const shape = await new STLLoader(files).loadAsync(url)
    // Which way a face looks is often left out, and follows from its corners.
    shape.computeVertexNormals()
    // Made for printers, whose table is flat: up is z there.
    root.add(new THREE.Mesh(shape))
    root.rotation.x = -Math.PI / 2
    return { root, clips: [] }
  },
  async ply(url, files) {
    const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js')
    const shape = await new PLYLoader(files).loadAsync(url)
    const root = new THREE.Group()
    // A scan without surfaces is a cloud of points.
    root.add(shape.index ? new THREE.Mesh(shape) : new THREE.Points(shape, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: !!shape.attributes.color, color: shape.attributes.color ? 0xffffff : 0xc9c5bd })))
    return { root, clips: [] }
  },
}
LOADERS.gltf = LOADERS.glb

const CLAY = { color: 0xa39f97, roughness: 0.78, metalness: 0 }

// Older kinds of material do not take the light of the room around them, and a shape without any
// is given clay. shiny: the number their format calls fully polished.
function material(old: any, shape: any, shiny: number): any {
  const colours = !!shape.attributes.color
  if (!old || (!old.name && !old.map && old.color?.getHex() === 0xffffff && !colours)) return new THREE.MeshStandardMaterial({ ...CLAY, side: THREE.DoubleSide })
  if (!old.isMeshPhongMaterial && !old.isMeshLambertMaterial && !old.isMeshBasicMaterial) return old
  return new THREE.MeshStandardMaterial({
    name: old.name, color: old.color, map: old.map, normalMap: old.normalMap ?? null, bumpMap: old.normalMap ? null : old.bumpMap ?? null, bumpScale: old.bumpScale ?? 1,
    emissive: old.emissive ?? 0, emissiveMap: old.emissiveMap ?? null, alphaMap: old.alphaMap, transparent: old.transparent, opacity: old.opacity, alphaTest: old.alphaTest,
    side: THREE.DoubleSide, vertexColors: colours, metalness: 0, roughness: old.shininess > 0 ? Math.max(0.15, 1 - Math.sqrt(Math.min(shiny, old.shininess) / shiny)) : 0.8,
  })
}

const each = (root: any, fn: (mesh: any) => void) => root.traverse((o: any) => { if (o.isMesh || o.isPoints || o.isLine) fn(o) })
const list = <T,>(x: T | T[]): T[] => (Array.isArray(x) ? x : [x])

// Its movements answer to the controls a video has.
export class Moves extends Deck {
  private mixer: any
  private action: any
  clip = 0
  constructor(root: any, private clips: any[], private moved: () => void) {
    super()
    this.mixer = new THREE.AnimationMixer(root)
    this.loop = true
    this.choose(0)
  }
  choose(i: number) {
    this.clip = i
    this.mixer.stopAllAction()
    this.action = this.mixer.clipAction(this.clips[i])
    this.action.play()
    this.length = this.clips[i].duration
    this.seek(0)
    this.tell()
  }
  play() {
    if (this.at >= this.length - 0.001) this.seek(0)
    this.playing = true
    this.tell()
    this.moved()
  }
  pause() { this.playing = false; this.tell() }
  seek(to: number) {
    this.at = Math.max(0, Math.min(this.length, to))
    // Its very end is its start again to three.js.
    this.mixer.setTime(Math.min(this.at, this.length - 1e-4))
    this.tell(true)
    this.moved()
  }
  step(by: number) { if (this.playing) this.pause(); this.seek(this.at + by / 30) }
  // Time passes: dt seconds.
  on(dt: number) {
    const to = this.at + dt * this.speed
    if (to < this.length) return this.seek(to)
    if (this.loop) return this.seek(to % this.length)
    this.seek(this.length)
    this.pause()
  }
}

const FOV = 28 // what a 50 mm lens takes in
const FRONT = new THREE.Vector3(0.82, 0.46, 1).normalize()

export class Stage {
  readonly canvas: HTMLCanvasElement = document.createElement('canvas')
  facts: Facts | null = null
  // What stands on it, by its address.
  loaded = ''
  moves: Moves | null = null
  private r: any
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 100)
  private controls: any
  // The model stands in here, brought to one size, on the ground and in the middle.
  private table = new THREE.Group()
  private ground: Ground
  private clay = new THREE.MeshStandardMaterial({ ...CLAY, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
  private wire = new THREE.MeshBasicMaterial({ color: 0x0b0c10, wireframe: true, transparent: true, opacity: 0.42 })
  private look: Look = 'real'
  private frame = 0
  private then = 0
  private dirty = true
  private tall = 1
  private loading = 0
  // Told when the person has begun to turn it.
  grabbed?: () => void

  constructor() {
    this.r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.r.toneMapping = THREE.NeutralToneMapping
    this.r.toneMappingExposure = 0.92
    this.r.shadowMap.enabled = true
    this.r.shadowMap.type = THREE.PCFSoftShadowMap
    this.r.autoClear = false
    const pmrem = new THREE.PMREMGenerator(this.r)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environmentIntensity = 0.42
    pmrem.dispose()
    // One clear light from the front, the room to fill, and one from behind for the edge.
    const key = new THREE.DirectionalLight(0xfff3e4, 2.1)
    key.position.set(2.6, 4.2, 2.8)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.radius = 5
    key.shadow.bias = -0.0004
    key.shadow.normalBias = 0.012
    Object.assign(key.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 1, far: 10 })
    const rim = new THREE.DirectionalLight(0xdce8ff, 1.7)
    rim.position.set(-3, 2.6, -3.4)
    this.ground = new Ground(this.r)
    this.scene.add(this.table, key, key.target, rim, this.ground.plane)
    this.key = key
    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.09
    this.controls.zoomToCursor = true
    this.controls.autoRotateSpeed = 3.2
    this.controls.addEventListener('change', () => { this.dirty = true })
    this.controls.addEventListener('start', () => { this.controls.autoRotate = this.still = false; this.grabbed?.() })
  }
  private key: any

  // Turned in a chat, a wheel goes on scrolling the chat; on the light table it brings it closer.
  free(on: boolean) { this.controls.enableZoom = this.controls.enablePan = on }

  async load(url: string, name: string): Promise<Facts> {
    const turn = ++this.loading
    const kind = name.split('.').pop()!.toLowerCase()
    const files = new THREE.LoadingManager()
    const base = THREE.LoaderUtils.extractUrlBase(url)
    // Textures are often named the way they lay on the maker's own disk.
    files.setURLModifier((u: string) => (u.startsWith(base) && u !== url ? base + u.slice(base.length).replace(/\\/g, '/').replace(/^(?:\.\.?\/)+/, '') : u))
    // Its textures can come after its shape: it is shown once they are in, or known not to be there.
    let busy = false, wake = () => {}
    files.onStart = () => { busy = true }
    files.onLoad = () => { busy = false; wake() }
    const read = await LOADERS[kind](url, files)
    for (const late = performance.now() + 15000; busy && performance.now() < late;) await new Promise<void>((r) => { wake = r; setTimeout(r, 500) })
    if (turn !== this.loading) { drop(read.root); throw new Error('superseded') }
    this.clear()

    const { root, clips } = read
    const mats = new Set<any>()
    const facts: Facts = { triangles: 0, points: 0, meshes: 0, materials: 0, size: [0, 0, 0], metres: !!read.metres, clips: clips.map((c, i) => c.name || `Movement ${i + 1}`) }
    const lights: any[] = []
    root.traverse((o: any) => { if (o.isLight || o.isCamera) lights.push(o) })
    // It is lit the same as every other one.
    for (const l of lights) if (l !== root) l.removeFromParent()
    each(root, (o) => {
      const shape = o.geometry
      const n = shape.index ? shape.index.count : shape.attributes.position?.count ?? 0
      const times = o.isInstancedMesh ? o.count : 1
      if (o.isPoints) { facts.points += n; return }
      if (!o.isMesh) return
      facts.meshes++
      facts.triangles += Math.round(n / 3) * times
      if (!shape.attributes.normal) shape.computeVertexNormals()
      const made = list(o.material).map((m) => (/^gl/.test(kind) ? m : material(m, shape, kind === 'obj' ? 1000 : 100)))
      for (const m of made) {
        for (const k of Object.keys(m)) if (m[k]?.isTexture) { if (!m[k].image && !m[k].isCompressedTexture) m[k] = null; else m[k].anisotropy = 8 }
        mats.add(m)
      }
      o.material = Array.isArray(o.material) ? made : made[0]
      // Glass lets light through; its shadow would be that of a wall.
      o.castShadow = !made.some((m) => m.transparent || m.transmission > 0)
      o.receiveShadow = true
      if (o.isSkinnedMesh) o.frustumCulled = false
    })
    facts.materials = mats.size
    if (!facts.triangles && !facts.points) { drop(root); throw new Error('There is no shape in this file') }

    // A figure that moves stands the way its first movement begins, not with its arms out.
    if (clips.length) this.moves = new Moves(root, clips, () => { this.dirty = true; this.ground.stale = true })
    root.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(root, true)
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3())
    facts.size = size.toArray().map((n: number) => n * (read.metres ?? 1)) as Facts['size']
    const reach = size.length() / 2 || 1
    this.table.scale.setScalar(1 / reach)
    this.table.position.set(-mid.x / reach, -box.min.y / reach, -mid.z / reach)
    this.table.add(root)
    this.tall = size.y / reach
    this.half = size.clone().divideScalar(2 * reach)
    this.key.target.position.set(0, this.tall / 2, 0)
    this.key.position.set(2.6, 4.2 + this.tall / 2, 2.8)
    this.ground.fit(Math.max(size.x, size.z) / reach, this.tall)
    this.facts = facts
    this.loaded = url
    this.home()
    return facts
  }
  private half = new THREE.Vector3(1, 1, 1)

  size(w: number, h: number, ratio = Math.min(2, devicePixelRatio)) {
    this.r.setPixelRatio(ratio)
    this.r.setSize(w, h, false)
    const was = this.camera.aspect
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    // One that has not been moved is fitted anew.
    if (was !== this.camera.aspect && this.still) this.home()
    this.dirty = true
  }

  private still = true
  // The whole of it in view, from the front and a little above.
  home() {
    const v = FRONT, mid = new THREE.Vector3(0, this.tall / 2, 0)
    const right = new THREE.Vector3(0, 1, 0).cross(v).normalize(), up = v.clone().cross(right)
    const [ty, tx] = [Math.tan(THREE.MathUtils.degToRad(FOV / 2)), Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * this.camera.aspect]
    let far = 0
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      const p = this.half.clone().multiply(new THREE.Vector3(x, y, z))
      far = Math.max(far, p.dot(v) + Math.max(Math.abs(p.dot(right)) / tx, Math.abs(p.dot(up)) / ty) / 0.8)
    }
    this.controls.target.copy(mid)
    this.camera.position.copy(mid).addScaledVector(v, far)
    this.controls.minDistance = 0.08
    this.controls.maxDistance = far * 5
    this.controls.update()
    this.still = true
    this.dirty = true
  }

  // By hand: round it and over it, in degrees; closer with a number under 1.
  turn(x: number, y: number) {
    this.controls.autoRotate = false
    const at = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target))
    at.theta -= THREE.MathUtils.degToRad(x)
    at.phi = Math.max(0.05, Math.min(Math.PI - 0.05, at.phi - THREE.MathUtils.degToRad(y)))
    this.camera.position.setFromSpherical(at).add(this.controls.target)
    this.controls.update()
    this.still = false
  }
  near(by: number) {
    const to = this.camera.position.clone().sub(this.controls.target)
    to.setLength(Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, to.length() * by)))
    this.camera.position.copy(this.controls.target).add(to)
    this.controls.update()
    this.still = false
  }
  // Where it is looked at from, to come back to.
  get eye(): number[] { return [...this.camera.position.toArray(), ...this.controls.target.toArray()] }
  set eye(at: number[]) {
    this.camera.position.fromArray(at, 0)
    this.controls.target.fromArray(at, 3)
    this.controls.update()
    this.still = false
    this.dirty = true
  }
  get turning() { return this.controls.autoRotate as boolean }
  spin(on: boolean) { this.controls.autoRotate = on; if (on) this.still = false; this.dirty = true }
  show(look: Look) { this.look = look; this.dirty = true }

  draw() {
    const { r, scene, camera } = this
    const far = camera.position.distanceTo(this.controls.target)
    camera.near = Math.max(0.004, far - 3)
    camera.far = far + 8
    camera.updateProjectionMatrix()
    if (this.ground.stale) this.ground.cast(scene, this.table)
    r.clear()
    if (this.look === 'real' || !this.facts?.triangles) return r.render(scene, camera)
    // The ground first, then the shape over it in one material, then its edges.
    this.table.visible = false
    r.render(scene, camera)
    this.table.visible = true
    this.ground.plane.visible = false
    scene.overrideMaterial = this.clay
    r.render(scene, camera)
    if (this.look === 'wire') { scene.overrideMaterial = this.wire; r.render(scene, camera) }
    scene.overrideMaterial = null
    this.ground.plane.visible = true
  }

  // Drawn only when something has moved.
  start() {
    cancelAnimationFrame(this.frame)
    this.then = performance.now()
    const go = () => {
      this.frame = requestAnimationFrame(go)
      const now = performance.now()
      const dt = Math.min(0.1, (now - this.then) / 1000)
      this.then = now
      if (this.moves?.playing) this.moves.on(dt)
      this.controls.update(dt)
      if (!this.dirty) return
      this.dirty = false
      this.draw()
    }
    go()
  }
  stop() { cancelAnimationFrame(this.frame) }

  // The view as a picture. ground: what it stands on, for apps that show see-through as black.
  shot(ground?: string): HTMLCanvasElement {
    this.draw()
    const c = document.createElement('canvas')
    c.width = this.canvas.width
    c.height = this.canvas.height
    const pen = c.getContext('2d')!
    if (ground) { pen.fillStyle = ground; pen.fillRect(0, 0, c.width, c.height) }
    pen.drawImage(this.canvas, 0, 0)
    return c
  }

  private clear() {
    this.moves?.pause()
    this.moves = null
    this.facts = null
    this.loaded = ''
    for (const root of [...this.table.children]) { root.removeFromParent(); drop(root) }
    this.controls.autoRotate = false
    this.look = 'real'
  }
  close() {
    this.stop()
    this.loading++
    this.clear()
    this.controls.dispose()
    this.ground.close()
    this.scene.environment?.dispose()
    this.r.dispose()
    // The browser only lets a page have a few of these at a time.
    this.r.forceContextLoss()
    this.canvas.remove()
  }
}

function drop(root: any) {
  each(root, (o) => {
    o.geometry.dispose()
    for (const m of list(o.material)) {
      for (const k of Object.keys(m)) if (m[k]?.isTexture) { m[k].image?.close?.(); m[k].dispose() }
      m.dispose()
    }
  })
}

// The soft dark under a thing where it touches the table: its underside seen from below, darker
// the nearer it is, and blurred.
class Ground {
  stale = true
  readonly plane: any
  private from = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private a = new THREE.WebGLRenderTarget(512, 512)
  private b = new THREE.WebGLRenderTarget(512, 512)
  private under = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide })
  private across = new THREE.ShaderMaterial(HorizontalBlurShader)
  private down = new THREE.ShaderMaterial(VerticalBlurShader)
  private sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.across)
  private flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

  constructor(private r: any) {
    this.under.onBeforeCompile = (s: any) => { s.fragmentShader = s.fragmentShader.replace('gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );', 'gl_FragColor = vec4( vec3( 0.0 ), pow( 1.0 - fragCoordZ, 1.6 ) * 0.9 );') }
    this.across.uniforms = THREE.UniformsUtils.clone(HorizontalBlurShader.uniforms)
    this.down.uniforms = THREE.UniformsUtils.clone(VerticalBlurShader.uniforms)
    this.across.depthTest = this.down.depthTest = false
    this.plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.a.texture, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.62 }))
    this.plane.renderOrder = -1
    // Looking up from under the table.
    this.from.rotation.x = Math.PI / 2
  }
  fit(wide: number, tall: number) {
    const half = Math.max(0.3, wide) * 0.95
    Object.assign(this.from, { left: -half, right: half, top: half, bottom: -half, near: 0, far: Math.max(0.12, Math.min(0.9, tall * 0.7)) })
    this.from.updateProjectionMatrix()
    this.plane.scale.set(half * 2, 1, -half * 2)
    this.plane.position.y = -0.002
    this.stale = true
  }
  cast(scene: any, table: any) {
    this.stale = false
    const { r } = this
    const had = { target: r.getRenderTarget(), alpha: r.getClearAlpha(), shadows: r.shadowMap.enabled }
    const others = scene.children.filter((o: any) => o !== table && o.visible)
    for (const o of others) o.visible = false
    r.shadowMap.enabled = false
    r.setClearAlpha(0)
    scene.overrideMaterial = this.under
    r.setRenderTarget(this.a)
    r.clear()
    r.render(scene, this.from)
    scene.overrideMaterial = null
    for (const spread of [3.4, 1.5]) for (const [mat, from, to, key] of [[this.across, this.a, this.b, 'h'], [this.down, this.b, this.a, 'v']] as const) {
      mat.uniforms.tDiffuse.value = from.texture
      mat.uniforms[key].value = spread / 256
      this.sheet.material = mat
      r.setRenderTarget(to)
      r.clear()
      r.render(this.sheet, this.flat)
    }
    r.setRenderTarget(had.target)
    r.setClearAlpha(had.alpha)
    r.shadowMap.enabled = had.shadows
    for (const o of others) o.visible = true
  }
  close() {
    for (const x of [this.a, this.b, this.under, this.across, this.down, this.sheet.geometry, this.plane.geometry, this.plane.material]) x.dispose()
  }
}

// One picture of a model to stand for it, made one after the other on a stage of their own.
let bench: Stage | null = null
let line: Promise<unknown> = Promise.resolve()
let idle: ReturnType<typeof setTimeout> | undefined
export function stillOf(url: string, name: string, most: number): Promise<{ src: string; width: number; height: number; about: Facts }> {
  const next = line.then(async () => {
    clearTimeout(idle)
    bench ??= new Stage()
    try {
      const about = await bench.load(url, name)
      const [width, height] = [Math.min(1280, most), Math.round(Math.min(1280, most) * 0.625)]
      bench.size(width, height, 1)
      return { src: bench.shot().toDataURL('image/webp', 0.9), width: 1600, height: 1000, about }
    } finally {
      idle = setTimeout(() => { bench?.close(); bench = null }, 8000)
    }
  })
  line = next.catch(() => {})
  return next
}
