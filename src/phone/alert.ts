import type { Need } from './view'
import { needKey } from './view'

// What tells the person, while the page is open, that something new waits for them: a count in
// the page's title, a short buzz where the phone has one, and a line for screen readers. Nothing of
// this leaves the phone.

export const titled = (count: number) => (count > 0 ? `(${count}) Wolfpack` : 'Wolfpack')

// What a need says of itself: a command waits for an OK, a question for an answer.
export const says = (n: Pick<Need, 'kind'>) => (n.kind === 'run' ? 'needs your OK' : 'has a question for you')

// The needs that were not there the last time, and now are known. The first look only learns
// what is there: what waited before the page was opened is no news.
export function arrivals(seen: { current: Set<string> | null }, needs: Need[]): Need[] {
  const now = new Set(needs.map(needKey))
  const before = seen.current
  seen.current = now
  return before ? needs.filter((n) => !before.has(needKey(n))) : []
}

// The line a screen reader speaks for what just arrived.
export function spoken(fresh: Need[]): string {
  if (!fresh.length) return ''
  const [first] = fresh
  return fresh.length === 1 ? `${first.name} ${says(first)}.` : `${first.name} ${says(first)}, and ${fresh.length - 1} more.`
}
