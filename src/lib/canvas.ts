import { useEffect, useSyncExternalStore } from 'react'
import type { Frame, Pointed, Remark } from '../../shared/canvas'
import { takesNotes } from '../../shared/files'
import { desk, reason } from './desk'

// What the window knows of each room's canvas: the frames, the comments and the documents as they are
// drawn. The main process sends every change, so two windows stay in step.
export type Change = { room: string; frames: Frame[]; remarks: Remark[]; docs?: Record<string, string>; fresh?: string[]; who?: string; turn?: string }
// ready: every frame has its document. failed: why the board could not be read.
export type Board = { frames: Frame[]; remarks: Remark[]; docs: Record<string, string>; ready: boolean; failed?: string }

const none: Board = { frames: [], remarks: [], docs: {}, ready: false }
const boards = new Map<string, Board>()
const subs = new Set<() => void>()
const drawn = new Set<(c: Change) => void>()
export const board = (room: string) => boards.get(room) ?? none
const put = (room: string, b: Board) => { boards.set(room, b); for (const f of subs) f() }

let wired = false
function wire() {
  if (wired) return
  wired = true
  desk.on('canvas', (c: Change) => {
    const was = board(c.room)
    const docs: Record<string, string> = {}
    for (const f of c.frames) { const d = c.docs?.[f.id] ?? was.docs[f.id]; if (d !== undefined) docs[f.id] = d }
    // A change brings only what changed. For a board this window has not read yet the rest is missing,
    // so it counts as whole only when it is, and is read as soon as somebody looks at it.
    put(c.room, { frames: c.frames, remarks: c.remarks, docs, ready: was.ready || c.frames.every((f) => docs[f.id] !== undefined) })
    changes.set(c.room, (changes.get(c.room) ?? 0) + 1)
    if (seen.has(c.room)) load(c.room)
    for (const f of drawn) f(c)
  })
}

const changes = new Map<string, number>()
const seen = new Set<string>()
const reading = new Set<string>()
export function load(room: string) {
  wire()
  seen.add(room)
  if (board(room).ready || reading.has(room)) return
  reading.add(room)
  const before = changes.get(room) ?? 0
  desk.call('canvas:get', room).then((g: Omit<Board, 'ready'>) => {
    const now = board(room)
    if ((changes.get(room) ?? 0) === before) return put(room, { ...g, ready: true })
    // Something changed while this was read: the newer list stands, and of each document the newer one.
    const rev = new Map(g.frames.map((f) => [f.id, f.rev]))
    const docs: Record<string, string> = {}
    for (const f of now.frames) { const d = now.docs[f.id] !== undefined && f.rev >= (rev.get(f.id) ?? -1) ? now.docs[f.id] : g.docs[f.id]; if (d !== undefined) docs[f.id] = d }
    put(room, { frames: now.frames, remarks: now.remarks, docs, ready: true })
  }).catch((e) => { if (!board(room).ready) put(room, { ...board(room), failed: reason(e) }) }).finally(() => reading.delete(room))
}

export function useBoard(room: string): Board {
  useEffect(() => { load(room) }, [room])
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => board(room))
}

// Whether the room has a canvas, which is all its button in the top bar asks.
export const useHas = (room: string) => useBoard(room).frames.length > 0

export function onDrawn(fn: (c: Change) => void) {
  wire()
  drawn.add(fn)
  return () => { drawn.delete(fn) }
}

// ---- what the person points at ----

const picked = new Map<string, { at: Pointed | null; used: boolean }>()
const watchers = new Set<() => void>()
const none2 = { at: null, used: false }
const now = (room: string) => picked.get(room) ?? none2
export const point = (room: string, at: Pointed | null) => { picked.set(room, { at, used: false }); for (const f of watchers) f() }
export const useSelection = (room: string) => useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f) } }, () => now(room))

export const pointedLine = (p: Pointed) => {
  const what = p.remark ? `comment ${p.remark}${p.el ? ` on ${p.el}` : ''}` : p.el ? `${p.el}${p.tag ? `, ${p.tag}` : ''}${p.text ? ` "${p.text}"` : ''}` : `the whole frame`
  return `[pointing at ${what}, in frame ${p.frame} "${p.title}". "This" means that; look before you change it.]`
}

// The message with what is pointed at after it. Commands and what starts with a slash go as they are.
export function withPointed(room: string, text: string): { text: string; sent(): void } {
  const { at, used } = now(room)
  if (!at || used || !takesNotes(text)) return { text, sent() {} }
  return {
    text: `${text.replace(/\s+$/, '')}\n\n${pointedLine(at)}`,
    sent() { if (now(room).at === at) { picked.set(room, { at, used: true }); for (const f of watchers) f() } },
  }
}
