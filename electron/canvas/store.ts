import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { wasSetAside } from '../trouble'
import { LIMITS, empty, type Canvas, type Frame, type Remark } from '../../shared/canvas'

// One folder for each room under the app's data, never inside the room's own folder: Plan may not
// write there, and rooms can share a folder. canvas.json says what stands on the board, a document
// is kept under its hash and never rewritten, pictures likewise, and past.jsonl remembers what stood
// there when each message was sent so a rewind or a fork can put it back.
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp' }
const NONE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
const HASH = /^[0-9a-f]{40}$/

// The comments go with the frames they were made on; a line from before they were kept has none.
type Past = { event: string; at: number; frames: Frame[]; remarks?: Remark[] }
type Was = { turn: string; frame: string; was: Frame | null; remarks?: Remark[] }

const sha = (data: string | Buffer) => createHash('sha1').update(data).digest('hex')

export class CanvasStore {
  constructor(readonly root: string) {}

  // The room's id is a folder name here, so only one that is plain is ever used.
  private dir(room: string) {
    if (!/^[\w-]{1,80}$/.test(room)) throw new Error('That is not a room')
    return join(this.root, room)
  }

  read(room: string): Canvas {
    const file = join(this.dir(room), 'canvas.json')
    if (!existsSync(file)) return empty()
    try {
      const c = JSON.parse(readFileSync(file, 'utf8')) as Canvas
      if (c?.v === 1 && Array.isArray(c.frames) && Array.isArray(c.remarks)) return c
    } catch {}
    // What cannot be read is kept beside, never silently replaced by an empty board.
    const moved = `${file}.unreadable-${Date.now()}`
    try { renameSync(file, moved); wasSetAside({ what: 'canvas', moved, restored: 'nothing' }) } catch {}
    return empty()
  }

  write(room: string, c: Canvas) {
    const dir = this.dir(room)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'canvas.json')
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(c))
    renameSync(tmp, file)
  }

  has(room: string) {
    try { return this.read(room).frames.length > 0 } catch { return false }
  }

  putDoc(room: string, html: string) {
    const hash = sha(html)
    const dir = join(this.dir(room), 'docs')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${hash}.html`)
    if (!existsSync(file)) writeFileSync(file, html)
    return hash
  }

  doc(room: string, hash: string) {
    if (!HASH.test(hash)) return undefined
    try { return readFileSync(join(this.dir(room), 'docs', `${hash}.html`), 'utf8') } catch { return undefined }
  }

  putPic(room: string, bytes: Buffer, ext: string) {
    const type = TYPES[ext.toLowerCase()]
    if (!type) throw new Error(`A picture is png, jpg, gif, webp, avif, svg or bmp, not .${ext}`)
    if (bytes.length > LIMITS.pic) throw new Error(`A picture holds ${LIMITS.pic / 1024 / 1024} MB at most; this one has ${(bytes.length / 1024 / 1024).toFixed(1)} MB`)
    const hash = sha(bytes)
    const dir = join(this.dir(room), 'pics')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${hash}.${ext.toLowerCase()}`)
    if (!existsSync(file)) writeFileSync(file, bytes)
    return hash
  }

  private pic(room: string, hash: string, memo: Map<string, string | undefined>) {
    if (memo.has(hash)) return memo.get(hash)
    const got = this.load(room, hash)
    memo.set(hash, got)
    return got
  }

  private load(room: string, hash: string) {
    try {
      const dir = join(this.dir(room), 'pics')
      const name = readdirSync(dir).find((f) => f.startsWith(`${hash}.`))
      if (!name) return undefined
      return `data:${TYPES[name.split('.').pop()!] ?? 'application/octet-stream'};base64,${readFileSync(join(dir, name)).toString('base64')}`
    } catch { return undefined }
  }

  // The document as it is drawn: its pictures are named by hash on disk and become data: addresses here.
  // Each picture is read once however often it is used, and a document that would grow past what a frame
  // may hold shows the rest as blanks.
  show(room: string, html: string, memo = new Map<string, string | undefined>()) {
    let left = LIMITS.shown
    return html.replace(/lb:([0-9a-f]{40})/g, (_m, hash: string) => {
      const got = this.pic(room, hash, memo)
      if (!got || got.length > left) return NONE
      left -= got.length
      return got
    })
  }

  private lines(room: string) {
    try {
      return readFileSync(join(this.dir(room), 'past.jsonl'), 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as Past | Was] } catch { return [] } })
    } catch { return [] }
  }

  private save(room: string, lines: (Past | Was)[]) {
    const dir = this.dir(room)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'past.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + (lines.length ? '\n' : ''))
  }

  // What stood on the board when a message was sent. Nothing is written for a room without a canvas.
  mark(room: string, event: string) {
    const c = this.read(room)
    const lines = this.lines(room)
    if (!c.frames.length && !lines.length) return
    const past = lines.filter((l): l is Past => 'event' in l)
    if (past.at(-1)?.event === event) return
    const keep = [...past, { event, at: Date.now(), frames: c.frames, remarks: c.remarks }].slice(-LIMITS.past)
    this.save(room, [...lines.filter((l): l is Was => 'turn' in l).slice(-400), ...keep])
  }

  // The frame as it was before a turn first changed it, kept once for each turn.
  touch(room: string, turn: string, frame: string, was: Frame | null) {
    const lines = this.lines(room)
    if (lines.some((l) => 'turn' in l && l.turn === turn && l.frame === frame)) return
    this.save(room, [...lines, { turn, frame, was, remarks: this.read(room).remarks.filter((r) => r.frame === frame) }])
  }

  turn(room: string, turn: string) {
    return this.lines(room).filter((l): l is Was => 'turn' in l && l.turn === turn)
  }

  // The board as it was when that message was sent, with the comments it had then.
  at(room: string, event: string): { frames: Frame[]; remarks: Remark[] } | undefined {
    const l = this.lines(room).find((l): l is Past => 'event' in l && l.event === event)
    return l && { frames: l.frames, remarks: l.remarks ?? this.read(room).remarks.filter((r) => l.frames.some((f) => f.id === r.frame)) }
  }

  // The documents a list of frames names must still be there when they are put back.
  private kept(room: string) {
    const names = new Set<string>()
    for (const f of this.read(room).frames) names.add(f.doc)
    for (const l of this.lines(room)) for (const f of 'event' in l ? l.frames : l.was ? [l.was] : []) names.add(f.doc)
    return names
  }

  // Documents no frame, past or turn names any more.
  sweep(room: string) {
    const dir = join(this.dir(room), 'docs')
    if (!existsSync(dir)) return
    const keep = this.kept(room)
    for (const f of readdirSync(dir)) if (!keep.has(f.replace(/\.html$/, ''))) rmSync(join(dir, f), { force: true })
  }

  // A new room's board as the old one stood when the cut was made: what stood when the next message
  // was sent, or the board as it is now when no message came after.
  fork(from: string, to: string, next?: string) {
    const src = this.dir(from)
    if (!existsSync(src)) return
    const { frames, remarks } = (next && this.at(from, next)) || this.read(from)
    const dir = this.dir(to)
    for (const sub of ['docs', 'pics']) mkdirSync(join(dir, sub), { recursive: true })
    // Only what these frames show goes along, not what was drawn and thrown away in the old room.
    const pics = existsSync(join(src, 'pics')) ? readdirSync(join(src, 'pics')) : []
    for (const doc of new Set(frames.map((f) => f.doc))) {
      const html = this.doc(from, doc)
      if (html === undefined) continue
      copyFileSync(join(src, 'docs', `${doc}.html`), join(dir, 'docs', `${doc}.html`))
      for (const [, hash] of html.matchAll(/lb:([0-9a-f]{40})/g)) for (const p of pics) if (p.startsWith(`${hash}.`)) copyFileSync(join(src, 'pics', p), join(dir, 'pics', p))
    }
    this.write(to, { v: 1, frames, remarks })
  }

  remove(room: string) {
    rmSync(this.dir(room), { recursive: true, force: true })
  }
}
