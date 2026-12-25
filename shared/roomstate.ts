// What a room says about itself in the sidebar, and which room F8 goes to. Pure, so the main process
// (taskbar badge) and the window (sidebar, shortcut) read a room the same way.

export type RoomState = 'needs' | 'working' | 'failed' | 'done' | ''

// What a room tells about its last turn: when everything in it stopped, and whether it went wrong.
export type Ended = { at: number; failed: boolean }

export type RoomFacts = {
  id: string
  busy: boolean
  waiting: boolean
  archived?: boolean
  ended?: Ended
  // When the person last had the room open in a window that had focus. Not RoomMeta.seen, which
  // is what each agent has been told.
  looked?: number
  // Set by "Mark as unread"; cleared by looking at the room.
  unread?: boolean
  // Put off until this time.
  later?: number
  // Kept out of the taskbar badge and flash; the list still shows its state.
  muted?: boolean
}

export const stateWords: Record<Exclude<RoomState, ''>, string> = { needs: 'Needs you', working: 'Working', failed: 'Failed', done: 'Done' }

// A result counts as news until the person has looked at the room after it.
export function unseen(r: Pick<RoomFacts, 'ended' | 'looked' | 'unread'>) {
  return !!r.unread || (!!r.ended && r.ended.at > (r.looked ?? 0))
}

export function roomState(r: Omit<RoomFacts, 'id'>): RoomState {
  if (r.archived) return ''
  if (r.waiting) return 'needs'
  if (r.busy) return 'working'
  if (!unseen(r)) return ''
  return r.ended?.failed ? 'failed' : 'done'
}

// Rooms put off are out of the list until their time, unless something in them needs the person.
export function isLater(r: Pick<RoomFacts, 'later' | 'waiting'>, now: number) {
  return !!r.later && r.later > now && !r.waiting
}

// The room F8 goes to from the one open (or none): the next that needs the person, and nothing
// else, so F8 always means a question or an approval. With kind 'result' it is the next that
// finished or failed while the person was away, which the palette offers on its own. The list
// order is the sidebar's, and it wraps. dir -1 is Shift+F8. Never the room already open, so a
// second press does not stand still.
export function nextRoom(rooms: RoomFacts[], from: string | undefined, dir: 1 | -1 = 1, now = Date.now(), kind: 'needs' | 'result' = 'needs'): string | undefined {
  const here = rooms.findIndex((r) => r.id === from)
  const order = rooms.map((_, i) => rooms[(((here < 0 ? (dir === 1 ? -1 : 0) : here) + dir * (i + 1)) % rooms.length + rooms.length) % rooms.length])
  const open = order.filter((r) => r.id !== from && !isLater(r, now))
  const states = new Map(open.map((r) => [r.id, roomState(r)]))
  return open.find((r) => (kind === 'needs' ? states.get(r.id) === 'needs' : states.get(r.id) === 'failed' || states.get(r.id) === 'done'))?.id
}

// How many rooms want the person: those that need them and those with a result not yet looked at.
export function attention(rooms: RoomFacts[], now = Date.now()) {
  return rooms.filter((r) => !r.muted && !isLater(r, now) && ['needs', 'failed', 'done'].includes(roomState(r))).length
}

// Rooms that need the person now and did not before: what makes the taskbar flash once.
export function startedNeeding(before: Iterable<string>, rooms: RoomFacts[], now = Date.now()) {
  const had = new Set(before)
  return rooms.filter((r) => !r.muted && !isLater(r, now) && roomState(r) === 'needs' && !had.has(r.id)).map((r) => r.id)
}
