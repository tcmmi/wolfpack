import { useEffect, useReducer } from 'react'
import { desk } from './desk'
import { keep, saved } from './preferences'

// What a room plays: videos, the frames of a moving picture, the movement in a 3D model.

// Where a file is loaded from as of now. An agent may have written over it since, and then its
// address is a new one.
export type Source = { url: string; bytes: number }
export const source = (path: string): Promise<Source | null> => desk.call('file:media', path).catch(() => null)

// One shape for everything that plays, so that all of it answers to the same controls.
export abstract class Deck {
  // In seconds, or in pictures where each one is counted. length is 0 while it is not known.
  at = 0
  length = 0
  playing = false
  speed = 1
  loop = false
  readonly counted: boolean = false
  // null: it has no sound.
  volume: number | null = null
  muted = false

  private heard = new Set<(moved: boolean) => void>()
  // moved: only the place has changed, which happens on every picture, and nothing the controls say.
  listen(fn: (moved: boolean) => void) { this.heard.add(fn); return () => { this.heard.delete(fn) } }
  protected tell(moved = false) { for (const fn of [...this.heard]) fn(moved) }

  abstract play(): void
  abstract pause(): void
  abstract seek(to: number): void
  // So many pictures on or back.
  abstract step(by: number): void
  toggle() { if (this.playing) this.pause(); else this.play() }
  setSpeed(n: number) { this.speed = n; this.tell() }
  setLoop(on: boolean) { this.loop = on; this.tell() }
  setVolume(_: number) {}
  mute(_: boolean) {}
  close() {}
}

// Two videos at a time is one too many: the one started last is heard.
let sounding: VideoDeck | null = null

export class VideoDeck extends Deck {
  // Where to go once the jump under way has landed. Dragging asks for far more than can be shown.
  private want: number | null = null
  private frame = 0
  private offs: (() => void)[] = []
  // A recording that never learnt its length says so once its end has been looked for. starts: it
  // was told to play meanwhile.
  private measuring = false
  private starts = false

  constructor(readonly el: HTMLVideoElement, private fps = 30, sound = true) {
    super()
    this.volume = sound ? saved('volume', 1) : null
    el.volume = this.volume ?? 1
    el.muted = this.muted = saved('muted', false)
    const on = (name: string, fn: () => void) => { el.addEventListener(name, fn); this.offs.push(() => el.removeEventListener(name, fn)) }
    on('play', () => {
      if (sounding !== this) sounding?.pause()
      sounding = this
      this.playing = true
      this.tell()
      this.run()
    })
    on('pause', () => { cancelAnimationFrame(this.frame); this.playing = false; this.place(); this.tell() })
    on('timeupdate', () => { if (!this.playing) this.place() })
    on('seeked', () => {
      const to = this.want
      this.want = null
      if (to !== null) el.currentTime = to
      else this.place()
    })
    on('loadedmetadata', () => { if (el.duration === Infinity) { this.measuring = true; el.currentTime = 1e7 } })
    on('durationchange', () => {
      this.length = Number.isFinite(el.duration) ? el.duration : 0
      if (this.measuring && this.length) {
        this.measuring = false
        el.currentTime = 0
        if (this.starts) this.play()
      }
      this.tell()
    })
  }

  private place() {
    if (this.measuring || this.want !== null) return
    this.at = this.el.currentTime
    this.tell(true)
  }
  private run = () => {
    this.place()
    this.frame = requestAnimationFrame(this.run)
  }
  play() {
    if (this.measuring) this.starts = true
    else this.el.play().catch(() => {})
  }
  pause() { this.el.pause() }
  seek(to: number) {
    this.at = Math.max(0, Math.min(this.length || Infinity, to))
    if (this.el.seeking) this.want = this.at
    else this.el.currentTime = this.at
    this.tell(true)
  }
  step(by: number) {
    this.pause()
    // Into the middle of a picture's time, so it is that one whatever the rounding.
    this.seek((Math.floor((this.want ?? this.el.currentTime) * this.fps + 0.01) + by + 0.5) / this.fps)
  }
  override setSpeed(n: number) { this.el.playbackRate = n; super.setSpeed(n) }
  override setLoop(on: boolean) { this.el.loop = on; super.setLoop(on) }
  override setVolume(n: number) {
    this.volume = this.el.volume = n
    if (n && this.muted) this.muted = this.el.muted = false
    keep('volume', n)
    keep('muted', this.muted)
    this.tell()
  }
  override mute(on: boolean) { this.muted = this.el.muted = on; keep('muted', on); this.tell() }
  // The picture on show, as it is in the file.
  shot(most = Infinity): HTMLCanvasElement {
    const { videoWidth: w, videoHeight: h } = this.el
    const c = document.createElement('canvas')
    const k = Math.min(1, most / w)
    c.width = Math.round(w * k)
    c.height = Math.round(h * k)
    c.getContext('2d')!.drawImage(this.el, 0, 0, c.width, c.height)
    return c
  }
  override close() {
    cancelAnimationFrame(this.frame)
    for (const off of this.offs) off()
    if (sounding === this) sounding = null
    this.el.pause()
    // Lets go of the file, which an agent may want to write over.
    this.el.removeAttribute('src')
    this.el.load()
  }
}

// How much of a moving picture is kept drawn, so going back in it is as quick as going on.
const KEPT = 200e6

// A GIF, or a WebP or PNG that moves, picture by picture. The browser can only let one run.
export class FrameDeck extends Deck {
  override readonly counted = true
  private pics: (ImageBitmap | undefined)[] = []
  private stays: number[] = []
  private keeps = true
  private turn = 0
  private since = 0
  private asleep = false
  private pen: CanvasRenderingContext2D

  private constructor(readonly canvas: HTMLCanvasElement, private from: ImageDecoder) {
    super()
    this.pen = canvas.getContext('2d')!
  }

  static async open(url: string, canvas: HTMLCanvasElement): Promise<FrameDeck> {
    const res = await fetch(url)
    if (!res.ok) throw new Error('The file is no longer there')
    const from = new ImageDecoder({ data: await res.arrayBuffer(), type: res.headers.get('content-type')! })
    await from.completed
    await from.tracks.ready
    const track = from.tracks.selectedTrack!
    const deck = new FrameDeck(canvas, from)
    const first = await deck.frame(0)
    canvas.width = first.width
    canvas.height = first.height
    deck.length = track.frameCount
    deck.loop = track.repetitionCount !== 0
    deck.keeps = track.frameCount * first.width * first.height * 4 <= KEPT
    if (!deck.keeps) deck.pics = []
    deck.draw(0, first)
    return deck
  }

  private async frame(i: number): Promise<ImageBitmap> {
    const had = this.pics[i]
    if (had) return had
    const { image } = await this.from.decode({ frameIndex: i })
    this.stays[i] = (image.duration ?? 100000) / 1000
    const pic = await createImageBitmap(image)
    image.close()
    if (this.keeps) this.pics[i] = pic
    return pic
  }
  private draw(i: number, pic: ImageBitmap) {
    this.pen.clearRect(0, 0, this.canvas.width, this.canvas.height)
    this.pen.drawImage(pic, 0, 0)
    if (!this.keeps) pic.close()
    this.at = i
    this.since = performance.now()
    this.tell(true)
  }
  // Each stays as long as the file says; a picture that comes late is not made up for by a rush.
  private async run() {
    const turn = ++this.turn
    const on = () => turn === this.turn && this.playing
    while (on()) {
      const next = this.at + 1 < this.length ? this.at + 1 : this.loop ? 0 : -1
      if (next < 0) { this.playing = false; return this.tell() }
      const stay = this.stays[this.at] ?? 100
      const pic = await this.frame(next).catch(() => null)
      while (on() && (this.asleep || performance.now() - this.since < stay / this.speed - 4)) await new Promise((r) => { if (this.asleep) setTimeout(r, 200); else requestAnimationFrame(r) })
      if (!on()) return
      if (!pic) { this.playing = false; return this.tell() }
      this.draw(next, pic)
    }
  }
  play() {
    if (this.playing) return
    this.playing = true
    if (this.at === this.length - 1 && !this.loop) this.at = -1
    this.tell()
    this.run()
  }
  pause() {
    this.turn++
    this.playing = false
    this.tell()
  }
  // Out of sight it stands still and goes on from there.
  rest(on: boolean) { this.asleep = on }
  private wanted = -1
  seek(to: number) {
    const i = Math.max(0, Math.min(this.length - 1, Math.round(to)))
    const was = this.playing
    this.turn++
    const busy = this.wanted >= 0
    this.wanted = i
    if (busy) return
    const go = async () => {
      for (let i = this.wanted; ; i = this.wanted) {
        const pic = await this.frame(i).catch(() => null)
        if (pic) this.draw(i, pic)
        if (this.wanted === i) break
      }
      this.wanted = -1
      if (this.playing && was) this.run()
    }
    go()
  }
  step(by: number) {
    if (this.playing) this.pause()
    this.seek(((this.wanted < 0 ? this.at : this.wanted) + by + this.length) % this.length)
  }
  override close() {
    this.turn++
    this.playing = false
    this.from.close()
    for (const p of this.pics) p?.close()
    this.pics = []
  }
}

// Draws again when what the controls show has changed, not on every picture.
export function useDeck<T extends Deck>(deck: T | null): T | null {
  const [, draw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => deck?.listen((moved) => { if (!moved) draw() }), [deck])
  return deck
}

// 0:07, 12:30, 1:02:03; with hundredths where single pictures matter.
export function clock(s: number, fine = false) {
  const t = Math.max(0, fine ? Math.round(s * 100) / 100 : Math.floor(s + 0.001))
  const [h, m, sec] = [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
  const two = (n: number) => String(n).padStart(2, '0')
  return `${h ? `${h}:${two(m)}` : m}:${fine ? sec.toFixed(2).padStart(5, '0') : two(sec)}`
}

export const PLAYS_NOT = 'This video does not play here'

// One picture of a video, to stand for it: a moment in, and further on where that one is black.
export async function stillOf(url: string, most: number): Promise<{ src: string; width: number; height: number }> {
  const el = document.createElement('video')
  el.muted = true
  el.preload = 'auto'
  el.crossOrigin = 'anonymous'
  const once = (name: string) => new Promise<void>((yes, no) => {
    const late = setTimeout(() => no(new Error(PLAYS_NOT)), 10000)
    el.addEventListener(name, () => { clearTimeout(late); yes() }, { once: true })
    el.addEventListener('error', () => { clearTimeout(late); no(new Error(PLAYS_NOT)) }, { once: true })
  })
  try {
    const ready = once('loadeddata')
    el.src = url
    await ready
    const { videoWidth: width, videoHeight: height } = el
    if (!width) throw new Error(PLAYS_NOT)
    const long = Number.isFinite(el.duration) ? el.duration : 0
    const c = document.createElement('canvas')
    const k = Math.min(1, most / width)
    c.width = Math.max(1, Math.round(width * k))
    c.height = Math.max(1, Math.round(height * k))
    const pen = c.getContext('2d', { willReadFrequently: true })!
    for (const at of long ? [Math.min(1, long * 0.1), long * 0.3, long * 0.6] : [0]) {
      if (at > 0.02) { const there = once('seeked'); el.currentTime = at; await there }
      pen.drawImage(el, 0, 0, c.width, c.height)
      if (!black(pen, c.width, c.height)) break
    }
    return { src: c.toDataURL('image/webp', 0.88), width, height }
  } finally {
    el.removeAttribute('src')
    el.load()
  }
}

function black(pen: CanvasRenderingContext2D, w: number, h: number) {
  const { data } = pen.getImageData(0, 0, w, h)
  let light = 0, n = 0
  for (let i = 0; i < data.length; i += 4 * 97) { light = Math.max(light, data[i] + data[i + 1] + data[i + 2]); n++ }
  return n > 0 && light < 60
}
