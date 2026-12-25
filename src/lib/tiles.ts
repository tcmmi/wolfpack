// How the chats of an agent's subagents share the room with the chat they belong to: where they
// stand, how wide each side is, and how many go side by side. Sizes are in CSS pixels.

// side: next to the chat. top: over it, one above the other, where the room is too narrow for two.
// cover: on top of it, where it is too low for that as well.
export type Way = 'side' | 'top' | 'cover'
export type Split = { way: Way; chat: number; least: number; most: number }
// How much of the room the person gave its own chat, once they have moved the line between the two.
export type Share = { side?: number; top?: number }

const between = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))

// n: how many chats stand beside the room's own. chat: the width of that one, or its height where
// the others are on top. least and most: how far the line between them can be moved.
export function split(w: number, h: number, n: number, share: Share = {}): Split {
  if (w >= 760) {
    const [least, most] = [360, w - 300]
    // One more chat takes as much as the room's own. From there on that one keeps a good width to
    // read in, and the others divide what is left.
    const beside = between(Math.floor(w / 440) - 1, 1, n)
    const fair = Math.max(w / (beside + 1), Math.min(768, w * 0.4))
    return { way: 'side', chat: Math.round(between(share.side ? share.side * w : fair, least, most)), least, most }
  }
  if (h >= 520) {
    const [least, most] = [300, h - 200]
    return { way: 'top', chat: Math.round(between(h * (share.top ?? 0.58), least, most)), least, most }
  }
  return { way: 'cover', chat: h, least: h, most: h }
}

// The least a chat needs to be read, what it is comfortable with, and what is plenty.
const LEAST = { w: 280, h: 200 }
const GOOD = { w: 340, h: 420 }
const PLENTY = { w: 400, h: 560 }
// The line a folded chat takes.
export const ROW = 44

// How many chats go well beside the room's own, none where they would have to lie on top of it.
export function fits(w: number, h: number, share?: Share): number {
  const s = split(w, h, Infinity, share)
  if (s.way === 'cover') return 0
  const [aw, ah] = s.way === 'side' ? [w - s.chat, h] : [w, h - s.chat]
  return Math.max(1, Math.floor(aw / GOOD.w) * Math.max(1, Math.floor(ah / GOOD.h)))
}

// How many chats go side by side and in how many rows: the way each of them comes closest to being
// wide and tall enough. Between two that are as good, the one with fewer rows, then the one whose
// last row is fuller. Where not even the least fits, the area scrolls.
export function tiles(n: number, w: number, h: number): { cols: number; rows: number } {
  let best = { cols: 1, rows: Math.max(1, n) }
  let had = [-1, 0, 0]
  for (let cols = 1; cols <= n && (cols === 1 || w / cols >= LEAST.w); cols++) {
    const rows = Math.ceil(n / cols)
    const good = Math.min(1, w / cols / PLENTY.w) * Math.min(1, Math.max(LEAST.h, h / rows) / PLENTY.h)
    const now = [good, -rows, (n - cols * (rows - 1)) / cols]
    const at = now.findIndex((v, i) => Math.abs(v - had[i]) > 1e-9)
    if (at >= 0 && now[at] > had[at]) { best = { cols, rows }; had = now }
  }
  return best
}

// Which of the chats are folded to a line because there is no room for all of them: those that are
// done, the oldest first. One still at work never is.
export function folded(list: { id: string; busy: boolean }[], w: number, h: number): Set<string> {
  const out = new Set<string>()
  const cols = Math.max(1, Math.floor(w / LEAST.w))
  for (const s of list) {
    const open = list.length - out.size
    if (open <= 1 || Math.ceil(open / cols) * LEAST.h <= h - out.size * ROW) break
    if (!s.busy) out.add(s.id)
  }
  return out
}

// The width of each chat in a grid whose last row is filled as well, as columns to span and how
// many of those there are.
export function spans(n: number, cols: number): { of: number; each: number[] } {
  const last = n % cols || cols
  const of = cols * last / gcd(cols, last)
  return { of, each: Array.from({ length: n }, (_, i) => of / (i < n - last ? cols : last)) }
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
