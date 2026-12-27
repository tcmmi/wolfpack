import type { RoomSummary, Skill } from '../../shared/types'
import { isLater } from '../../shared/roomstate'

export type View =
  | { name: 'room'; id: string; focus?: string }
  | { name: 'new'; skill?: Skill; pack?: string; text?: string; send?: boolean; crew?: string[] }
  | { name: 'agents'; add?: boolean; id?: string } | { name: 'free' } | { name: 'settings'; edit?: string } | { name: 'usage' } | { name: 'savings' }
  | { name: 'library'; tool?: string } | { name: 'browser' } | { name: 'waiting' } | { name: 'workshop' }
  | { name: 'flows'; edit?: string; template?: string }

export const titles: Record<View['name'], string> = {
  new: 'Home', room: 'Rooms', agents: 'Agents', free: 'Free models', settings: 'Settings',
  usage: 'Usage', savings: 'Savings', library: 'Library', browser: 'Browser', waiting: 'Needs you',
  flows: 'Flows', workshop: 'Workshop',
}

export type History = { past: View[]; view: View; future: View[] }
export type Move = { to: View } | { step: -1 | 1 } | { remove: Set<string> }
const limit = 60

// Only destinations go into navigation history. A trip back to Home must never
// replay a one-shot action, resend a prompt, or keep a copy of the user's text.
export function destination(v: View): View {
  // Usage was called Pool until December 2026, and an update reopens the page it left.
  if ((v.name as string) === 'pool') return { name: 'usage' }
  if (v.name === 'room' && typeof v.id === 'string') return { name: 'room', id: v.id }
  if (v.name === 'flows' && v.edit && v.edit !== 'new') return { name: 'flows', edit: v.edit }
  if (v.name !== 'room' && Object.hasOwn(titles, v.name)) return { name: v.name }
  return { name: 'new' }
}

const same = (a: View, b: View) => a.name === b.name &&
  (a.name !== 'room' || (b.name === 'room' && a.id === b.id)) &&
  (a.name !== 'flows' || (b.name === 'flows' && a.edit === b.edit))

export function navigate(state: History, move: Move): History {
  const { past, view, future } = state
  const here = destination(view)
  if ('remove' in move) {
    const kept = (v: View) => v.name !== 'room' || !move.remove.has(v.id)
    return { past: past.filter(kept), view: kept(view) ? view : { name: 'new' }, future: future.filter(kept) }
  }
  if ('to' in move) {
    if (same(here, destination(move.to))) return { ...state, view: move.to }
    return { past: [...past, here].slice(-limit), view: move.to, future: [] }
  }
  if (move.step === -1) return past.length
    ? { past: past.slice(0, -1), view: past.at(-1)!, future: [here, ...future] }
    : state
  return future.length ? { past: [...past, here], view: future[0], future: future.slice(1) } : state
}

export type RoomFilter = 'all' | 'pinned' | 'working' | 'waiting' | 'archived'

export function filterRooms(all: RoomSummary[], filter: RoomFilter, query: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const keep = (r: RoomSummary) => {
    if (filter === 'archived' ? !r.archived : r.archived) return false
    // Put off rooms stay out of the list, but a search still finds them.
    if (filter !== 'archived' && !words.length && isLater(r, Date.now())) return false
    if (filter === 'pinned' && !r.pinned) return false
    if (filter === 'working' && !r.busy) return false
    if (filter === 'waiting' && !r.waiting) return false
    if (!words.length) return true
    const text = [r.name, r.workspace, r.pack, ...r.crew].join(' ').toLowerCase()
    return words.every(w => text.includes(w))
  }
  const picked = all.filter(keep)
  return [...picked.filter(r => r.pinned), ...picked.filter(r => !r.pinned)]
}
