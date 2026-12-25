import type { Event, Live, RoomMeta } from '../../shared/types'

// What a room's window heard while it was still loading: events the loaded ones may already hold,
// and the newest live and meta, which are newer than what was loaded and go over it.
export type Heard = { events: Event[]; live?: Live; meta?: RoomMeta }
export type Loaded = { meta: RoomMeta; events: Event[]; live: Live }

export function laid(d: Loaded, heard: Heard): Loaded {
  const seen = new Set(d.events.map((e) => e.id))
  return { events: [...d.events, ...heard.events.filter((e) => !seen.has(e.id))], meta: heard.meta ?? d.meta, live: heard.live ?? d.live }
}
