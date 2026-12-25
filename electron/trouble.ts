import { basename, dirname } from 'node:path'
import type { SetAside, Trouble } from '../shared/types'

// What went wrong with the person's files, kept for the window to show: files that were set aside
// because they were damaged (told once), and writes that keep failing (told while they do).
const aside: SetAside[] = []
let listener: ((t: Trouble) => void) | undefined

export const wasSetAside = (a: Omit<SetAside, 'at'>) => { aside.push({ ...a, at: Date.now() }); listener?.(snapshot()) }
export const acknowledged = () => { aside.length = 0; listener?.(snapshot()) }
export const onTrouble = (fn: (t: Trouble) => void) => { listener = fn }

// A writer reports its own state here: what could not be written and since when it keeps failing.
const failing = new Map<string, { n: number; why: string }>()

export function failed(file: string, e: unknown) {
  const was = failing.get(file)
  failing.set(file, { n: (was?.n ?? 0) + 1, why: plainWhy(e) })
  if ((was?.n ?? 0) + 1 === 2) listener?.(snapshot())
}

export function wrote(file: string) {
  if (failing.delete(file)) listener?.(snapshot())
}

export function plainWhy(e: unknown) {
  const code = (e as NodeJS.ErrnoException)?.code
  if (code === 'ENOSPC') return 'the disk is full'
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return 'the file is locked or not allowed to be written'
  if (code === 'EROFS') return 'the disk is read only'
  return (e as Error)?.message?.split('\n')[0] ?? 'an unknown error'
}

export function snapshot(): Trouble {
  const bad = [...failing].filter(([, f]) => f.n >= 2)
  return {
    aside: [...aside],
    ...(bad.length ? { saving: { why: bad[0][1].why, list: bad.some(([f]) => basename(f) === 'rooms.json'), rooms: [...new Set(bad.filter(([f]) => basename(dirname(f)) === 'rooms' && f.endsWith('.jsonl')).map(([f]) => basename(f).slice(0, -6)))], files: bad.length } } : {}),
  }
}
