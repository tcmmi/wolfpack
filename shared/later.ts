// "Later" for a room: the times offered, and how a time is said. Local time throughout, since the
// person thinks in their own morning.

export type Chance = { id: 'hour' | 'tomorrow' | 'monday'; label: string; at: number }

const at9 = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 9, 0, 0, 0).getTime()

export function chances(now: Date): Chance[] {
  // The Monday after today, also when today is a Monday: "next" is never now.
  const toMonday = (8 - now.getDay()) % 7 || 7
  return [
    { id: 'hour', label: 'In an hour', at: now.getTime() + 3600e3 },
    { id: 'tomorrow', label: 'Tomorrow at 9:00', at: at9(now, 1) },
    { id: 'monday', label: 'Next Monday at 9:00', at: at9(now, toMonday) },
  ]
}

const two = (n: number) => String(n).padStart(2, '0')
// As every time in the app is written (en-GB): two digits for the hour too.
const clock = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "14:30", "tomorrow 09:00", "Monday 09:00", or the date when it is further off: "14 Jan 07:05".
export function whenText(at: number, now = new Date()) {
  const d = new Date(at)
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 864e5)
  if (days <= 0) return clock(d)
  if (days === 1) return `tomorrow ${clock(d)}`
  if (days < 7) return `${DAYS[d.getDay()]} ${clock(d)}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${clock(d)}`
}

// The value of a datetime-local field is local time without a zone.
export function fromField(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  const t = new Date(y, mo - 1, d, h, mi, 0, 0)
  return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d ? t.getTime() : null
}

export function toField(at: number) {
  const d = new Date(at)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
}
