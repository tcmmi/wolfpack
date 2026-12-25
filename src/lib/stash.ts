import { useEffect, useState } from 'react'

// Messages put aside with their attachments, to be brought back later: per room, and all of them
// together. They outlive a restart. Each is kept whole, so nothing typed is lost to the box being
// cleared.
export type Kept = { id: string; room: string; text: string; files: string[]; at: number }

const KEY = 'lb.stash'
const MOST = 60
// The box with no room yet, on Home.
export const HOME = 'new'

const isKept = (v: unknown): v is Kept => !!v && typeof (v as Kept).id === 'string' && typeof (v as Kept).room === 'string' && typeof (v as Kept).text === 'string'
  && Array.isArray((v as Kept).files) && (v as Kept).files.every((f) => typeof f === 'string') && typeof (v as Kept).at === 'number'

let list: Kept[] | null = null
let failed = false
const read = (): Kept[] => {
  if (list) return list
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    list = Array.isArray(v) ? v.filter(isKept).slice(0, MOST) : []
  } catch { list = [] }
  return list
}
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(list)); failed = false } catch { failed = true }
  dispatchEvent(new Event('lb:stash'))
}

// Newest first.
export const kept = () => read()
export const keptIn = (room: string) => read().filter((k) => k.room === room)
// Whether the last save could not be written, so the list lives only until the app closes.
export const unsaved = () => failed

export function put(room: string, text: string, files: string[]): Kept | null {
  if (!text.trim() && !files.length) return null
  const k: Kept = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, room, text, files, at: Date.now() }
  list = [k, ...read()].slice(0, MOST)
  save()
  return k
}

export function take(id: string): Kept | undefined {
  const k = read().find((x) => x.id === id)
  if (k) { list = read().filter((x) => x !== k); save() }
  return k
}

// What belonged to a room that was deleted is still worth having: it moves to the overall list.
export function release(rooms: string[]) {
  const known = new Set([...rooms, HOME])
  let moved = false
  list = read().map((k) => (k.room && !known.has(k.room) ? (moved = true, { ...k, room: '' }) : k))
  if (moved) save()
}

export function releaseRoom(room: string) {
  if (!read().some((k) => k.room === room)) return
  list = read().map((k) => (k.room === room ? { ...k, room: '' } : k))
  save()
}

export function useStash() {
  const [, set] = useState(0)
  useEffect(() => {
    const on = () => set((n) => n + 1)
    addEventListener('lb:stash', on)
    addEventListener('storage', on)
    return () => { removeEventListener('lb:stash', on); removeEventListener('storage', on) }
  }, [])
  return read()
}
