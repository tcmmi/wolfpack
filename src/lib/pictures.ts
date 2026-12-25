import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Act, Event } from '../../shared/types'
import { isModel, isPicture, isShown, isVideo, locate, nameOf, samePath } from '../../shared/pictures'
import { source, stillOf } from './deck'
import { desk } from './desk'
import type { Facts } from './stage'

// about: what a 3D model is made of. why: the file is there, and why nothing of it can be shown.
// large: it can, but is only opened once it is asked for. url: where the file itself comes from.
export type Picture = { src: string; width: number; height: number; bytes: number; about?: Facts; why?: string; large?: boolean; url?: string }
// What a file says of itself before it is opened. moves: it has more than one frame. ms, fps and
// sound are a video's.
export type Size = { width: number; height: number; moves?: boolean; ms?: number; fps?: number; sound?: boolean }

// The folder a message's relative paths start from.
export const Folder = createContext('')
// Around a text by strangers, such as a skill's: what it names on this computer stays a name, so
// nothing in it shows, opens or looks for a file here.
export const Foreign = createContext(false)
export function useLocate() {
  const folder = useContext(Folder)
  const foreign = useContext(Foreign)
  return (ref: string) => (foreign ? null : locate(ref, folder))
}
// Files the person attached in this room. They are shown where they were sent, so an agent that
// opens one does not show it a second time.
export const Attached = createContext<string[]>([])

// What is known about each file: its size, or null when there is no picture there.
const sizes = new Map<string, Size | null>()
export const sizeFor = (path: string) => sizes.get(path) ?? undefined
// Asked about and not there. A file nobody has asked about yet may still turn up.
export const isGone = (path: string) => sizes.get(path) === null

// Asked for together: every row of a room that mounts in one frame is one question.
let asking: { paths: Set<string>; answer: Promise<void> } | null = null
export function learn(paths: string[], again = false): Promise<void> {
  const fresh = paths.filter((p) => again || !sizes.has(p))
  if (!fresh.length) return Promise.resolve()
  if (!asking) {
    const set = new Set<string>()
    asking = {
      paths: set,
      answer: Promise.resolve().then(async () => {
        asking = null
        const list = [...set]
        const found = (await desk.call('file:sizes', list).catch(() => null)) as (Size | null)[] | null
        list.forEach((p, i) => sizes.set(p, found?.[i] ?? null))
      }),
    }
  }
  for (const p of fresh) asking.paths.add(p)
  return asking.answer
}

// Whether a file named in a message is one the room shows, and is there to be opened.
export function useKnown(path: string | null) {
  const [known, setKnown] = useState(() => !!path && !!sizes.get(path))
  useEffect(() => {
    if (!path) return setKnown(false)
    let alive = true
    learn([path]).then(() => { if (alive) setKnown(!!sizes.get(path)) })
    return () => { alive = false }
  }, [path])
  return known
}

// What a file says of itself: undefined until it has been asked, null when it is not there.
export function useFacts(path: string) {
  const [facts, setFacts] = useState(() => sizes.get(path))
  useEffect(() => {
    let alive = true
    learn([path]).then(() => { if (alive) setFacts(sizes.get(path)) })
    return () => { alive = false }
  }, [path])
  return facts
}

const kept = new Map<string, Picture>()
const LIMIT = 120
function keep(key: string, pic: Picture) {
  kept.delete(key)
  kept.set(key, pic)
  if (kept.size > LIMIT) kept.delete(kept.keys().next().value!)
}
// Any copy of a picture already here, the widest first, to stand in while the file itself loads.
export const standIn = (path: string) => [...kept].filter(([k]) => k.startsWith(`${path}|`)).map(([, p]) => p).sort((a, b) => b.src.length - a.src.length)[0]

export const load = async (path: string, most?: number): Promise<Picture | null> => {
  if (!isPicture(path)) return still(path, most ?? 1280)
  const pic = (await desk.call('file:picture', path, most).catch(() => null)) as Picture | null
  if (!pic?.src) return null
  if (pic.width) sizes.set(path, { ...sizes.get(path), width: pic.width, height: pic.height })
  if (most) keep(`${path}|${most}`, pic)
  return pic
}

// One picture to stand for a video or a 3D model, made once for as long as its file stays the same.
const made = new Map<string, { url: string; pic: Promise<Picture> }>()
async function still(path: string, most: number): Promise<Picture | null> {
  const from = await source(path)
  if (!from) { sizes.set(path, null); return null }
  const { url, bytes } = from
  if (isModel(path) && bytes > (/\.(glb|stl)$/i.test(path) ? 120e6 : 25e6)) return { src: '', width: 1600, height: 1000, bytes, url, large: true }
  const key = `${path}|${most}`
  const had = made.get(key)
  if (had?.url === url) return had.pic
  const pic = (isVideo(path) ? stillOf(url, most) : import('./stage').then((s) => s.stillOf(url, nameOf(path), most)))
    .then((p): Picture => ({ ...p, bytes, url }), (e): Picture => ({ src: '', width: 0, height: 0, bytes, url, why: whyNot(e) }))
    .then((p) => { if (p.width && isVideo(path)) sizes.set(path, { ...sizes.get(path), width: p.width, height: p.height }); keep(key, p); return p })
  made.set(key, { url, pic })
  if (made.size > LIMIT) made.delete(made.keys().next().value!)
  return pic
}

// Why a file is not shown, in words for the person who sees its empty place.
export function whyNot(e: unknown) {
  const text = e instanceof Error ? e.message : String(e)
  if (/KTX2|basisu/i.test(text)) return 'Its textures are packed as KTX2, which Wolfpack does not read'
  if (/WebGL/i.test(text)) return 'This computer does not draw 3D here'
  if (/does not play|no shape|unpacked|no longer|too large/i.test(text)) return text
  return 'It could not be read. The file may be damaged or not finished yet'
}

// A picture on its way: asked for once its place comes near the view, and shown at once when it
// has been seen before. It is asked for again each time, since agents write over their own files.
export function usePicture<T extends Element>(path: string, most: number) {
  const spot = useRef<T>(null)
  const key = `${path}|${most}`
  const [pic, setPic] = useState<Picture | null>(() => kept.get(key) ?? null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let alive = true
    setPic(kept.get(key) ?? null)
    setMissing(false)
    const go = () => load(path, most).then((p) => { if (!alive) return; if (p) setPic(p); else { setPic(null); setMissing(true) } })
    const el = spot.current
    if (!el) { go(); return () => { alive = false } }
    // Measured against the transcript itself, so the margin reaches past the edge it is cut at.
    const near = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) { near.disconnect(); go() } }, { root: el.closest('.transcript'), rootMargin: '900px 0px' })
    near.observe(el)
    return () => { alive = false; near.disconnect() }
  }, [key])
  return { spot, pic, missing }
}

// A drawing with see-through parts can vanish on a ground of its own tone: a black logo at night,
// a white one by day. This says which tone it is, and only when it has see-through parts.
export function toneOf(img: HTMLImageElement): 'dark' | 'light' | undefined {
  const n = 24
  const c = document.createElement('canvas')
  c.width = c.height = n
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return
  let d: Uint8ClampedArray
  try { g.drawImage(img, 0, 0, n, n); d = g.getImageData(0, 0, n, n).data } catch { return }
  let solid = 0, dark = 0, light = 0
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255
    if (a < 0.1) continue
    const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255
    solid += a
    if (l < 0.3) dark += a
    if (l > 0.72) light += a
  }
  if (!solid || solid > n * n * 0.94) return
  return dark / solid > 0.6 ? 'dark' : light / solid > 0.6 ? 'light' : undefined
}

// What a message shows in its text, pictures, videos and 3D models, as whole paths.
const SHOWN = /!\[[^\]\n]*\]\((<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)/g
export const shownIn = (text: string, folder: string) => [...text.matchAll(SHOWN)].map((m) => locate(m[1], folder)).filter((p): p is string => !!p && isShown(p))

// The pictures a list of acts touched, each once. Read names its file only in its detail.
export function touched(acts: Act[], folder: string, skip: string[] = []) {
  const out: string[] = []
  for (const a of acts) {
    if (a.t !== 'tool') continue
    const own = a.images ?? (a.image ? [a.image] : [])
    for (const ref of a.name === 'Read' && isPicture(a.detail ?? '') ? [...own, a.detail] : own) {
      const p = locate(ref, folder)
      if (p && ![...out, ...skip].some((x) => samePath(x, p))) out.push(p)
    }
  }
  return out.slice(0, 60)
}

// Every picture a room will show, so their sizes can be asked for before it is drawn.
export function picturesIn(events: Event[], folder: string) {
  const out = new Set<string>()
  for (const e of events) {
    if (e.kind === 'you') for (const f of e.files ?? []) if (isShown(f)) out.add(f)
    if (e.kind === 'image') out.add(e.path)
    if (e.kind !== 'say' && e.kind !== 'hands') continue
    for (const p of shownIn(e.kind === 'say' ? e.text : e.answer, folder)) out.add(p)
    for (const p of touched(e.acts ?? [], folder)) out.add(p)
  }
  return [...out].slice(-600)
}

// at: where in a video to go on, and whether it was playing there.
export type Opened = { path: string; list: string[]; from: HTMLElement | null; at?: { s: number; playing: boolean } }

// Opens a picture over the window with the others around it to step through, in the order they
// stand on screen. A row that folds some away says which in data-more.
export function open(path: string, from: HTMLElement | null, at?: Opened['at']) {
  const list: string[] = []
  for (const el of from?.closest('[data-pictures]')?.querySelectorAll<HTMLElement>('[data-pic],[data-more]') ?? []) {
    for (const p of el.dataset.more ? (JSON.parse(el.dataset.more) as string[]) : [el.dataset.pic!]) if (!list.includes(p) && !isGone(p)) list.push(p)
  }
  if (!list.includes(path)) list.splice(0, list.length, path)
  dispatchEvent(new CustomEvent<Opened>('lb:picture', { detail: { path, list, from, at } }))
}

// The large view of a video was closed: the small one in the chat goes on from there.
export type Left = { path: string; s: number }
export const left = (detail: Left) => dispatchEvent(new CustomEvent<Left>('lb:left', { detail }))

// What the message box is given when a picture in the room is to be sent back with a new message.
export const attach = (path: string) => dispatchEvent(new CustomEvent<string[]>('lb:attach', { detail: [path] }))

// Copied as a PNG, whatever the file was, since that is what other apps can paste.
export const copyCanvas = (c: HTMLCanvasElement) => desk.call('image:copy', c.toDataURL('image/png'))
export async function copyPicture(path: string) {
  const pic = await load(path)
  if (!pic) throw new Error('The file is no longer there')
  const img = new Image()
  img.src = pic.src
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.naturalWidth || pic.width
  c.height = img.naturalHeight || pic.height
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  await copyCanvas(c)
}
