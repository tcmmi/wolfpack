// The rooms the person went to most lately, newest first. The switcher and the palette both read it.
export const RECENT_MAX = 24

export function touch(list: string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, RECENT_MAX)
}

// Newest first, only rooms that still exist, each once, and the room the person is in leads, so
// that one step from it is always the room they were in before.
export function order(list: string[], exists: (id: string) => boolean, current?: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of [...(current ? [current] : []), ...list]) {
    if (seen.has(id) || !exists(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

// Where a press of Tab (or Shift Tab) lands: it wraps round the list.
export function step(at: number, size: number, dir: 1 | -1): number {
  return size < 1 ? 0 : (((at + dir) % size) + size) % size
}

// Words the palette matches a typed prefix against: ">" asks for actions, "#" for rooms.
export type Scope = 'all' | 'actions' | 'rooms'
export function scope(q: string): { scope: Scope; text: string } {
  const t = q.trimStart()
  if (t.startsWith('>')) return { scope: 'actions', text: t.slice(1) }
  if (t.startsWith('#')) return { scope: 'rooms', text: t.slice(1) }
  return { scope: 'all', text: q }
}
