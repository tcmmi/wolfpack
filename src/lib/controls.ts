// The keys of the app's own fields, with the browser's select as the model: arrows pass over what
// cannot be chosen and stop at the ends, and typing finds the next choice that starts so. Times are
// typed as people write them and kept as 24 hour HH:MM, whatever the system's clock shows.

export type Item = { label: string; disabled?: boolean }

// The choice `by` steps from `at` (Home and End are 0 steps from the first and the last), or the
// nearest one that can be chosen. -1 when none can.
export function move(items: Item[], at: number, by: number) {
  const n = items.length
  const ok = (i: number) => !items[i].disabled
  const from = Math.max(0, Math.min(n - 1, at + by))
  const dir = by < 0 ? -1 : 1
  for (let i = from; i >= 0 && i < n; i += dir) if (ok(i)) return i
  for (let i = from; i >= 0 && i < n; i -= dir) if (ok(i)) return i
  return -1
}

// Where typing `text` lands: one letter goes on to the next choice that starts with it, a word stays
// on a choice that already fits it. The same letter pressed again counts as that letter once.
export function seek(items: Item[], at: number, text: string) {
  const n = items.length
  const q = text.toLowerCase()
  const again = [...q].every((c) => c === q[0])
  const want = again ? q[0] : q
  const start = again ? at + 1 : Math.max(0, at)
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n
    if (!items[i].disabled && items[i].label.toLowerCase().startsWith(want)) return i
  }
  return -1
}

// The labels a field keeps room for, so it is as wide as its longest choice and does not change
// width with the choice: every label of a short list, and of a long one the few longest, as the
// widest is nearly always among them.
export function widest(labels: string[]) {
  if (labels.length <= 40) return labels
  return [...new Set(labels)].sort((a, b) => b.length - a.length).slice(0, 6)
}

const two = (n: number) => String(n).padStart(2, '0')

// "7", "730", "7:30", "7.30" and "19 45" are all times; anything else is not.
export function clockOf(text: string): string | null {
  const m = /^\s*(\d{1,2})(?:[:. ]?(\d{2}))?\s*$/.exec(text)
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2] ?? 0)
  return h < 24 && min < 60 ? `${two(h)}:${two(min)}` : null
}

export function stepClock(value: string, part: 'hour' | 'minute', by: number) {
  const [h, m] = (clockOf(value) ?? '00:00').split(':').map(Number)
  const t = (((h * 60 + m + by * (part === 'hour' ? 60 : 1)) % 1440) + 1440) % 1440
  return `${two(Math.floor(t / 60))}:${two(t % 60)}`
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Calendar days from today on, as the date part of a datetime-local value and in words.
export function days(now: Date, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)
    // Day first and the month in words, as every date in the app is written (en-GB).
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
    return { value: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, label }
  })
}
