import type { Event } from '../../shared/types'

// How much of a long room is drawn: its last turns when it opens, earlier ones a page at a time as
// the reader comes near the top, and everything from a turn on when a search or a jump needs it.
// Every row drawn costs time when the room opens and in each frame after.
export const OPEN = 40
export const PAGE = 10
// Idle time draws this many more ahead of the opening ones, a slice at a time, and goes on beyond them
// while the reader is within BUFFER screens of the top of what is drawn.
export const AHEAD = 120
export const SLICE = 10
export const BUFFER = 8

// A turn starts with a message from the person that is not part of another turn's work.
const starts = (e: Event) => e.kind === 'you' && !e.inside

// The first event to draw so that at least the last `count` are drawn, moved back to where its turn
// starts, so that no turn is drawn in part.
export function cut(events: Event[], count: number) {
  let i = Math.max(0, events.length - count)
  while (i > 0 && !starts(events[i])) i--
  return i
}

// The first event to draw so that the one with this id is drawn, from where its turn starts; -1
// when it is not one of the room's events, such as a turn still being written.
export function cutAt(events: Event[], id: string) {
  let i = events.findIndex((e) => e.id === id)
  if (i < 0) return -1
  while (i > 0 && !starts(events[i])) i--
  return i
}
