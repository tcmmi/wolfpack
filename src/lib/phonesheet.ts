import { INVITE, type PhoneStatus, type Way } from '../../shared/phone'
import { qr } from '../../shared/qr'

// What the desktop shows of Wolfpack on a phone, worked out from the status alone: what stands
// where the code would be, when a new code is due, and the words for a phone and for Settings.
// Nothing here knows of a window, so every case has a test.

export type WayId = Way['id']
type Phone = PhoneStatus['phones'][number]

// A new code is asked for this long before the one on the screen runs out. Someone who has looked
// at a code for a minute without a phone asking gets a hint.
export const RENEW = 20e3
export const HELP = 60e3
export const TAILSCALE = 'https://tailscale.com/download'

export const left = (until: number, now: number) => Math.max(0, until - now)

// In whole minutes, so the line stands still while someone points a camera at the code. Never
// more than a code lives: the window's clock is read once a second and can be that much behind.
export function lasts(until: number, now: number): string {
  const n = Math.max(1, Math.ceil(Math.min(left(until, now), INVITE.ms) / 60e3))
  return n === 1 ? '1 more minute' : `${n} more minutes`
}

// text says what is, fix what to do about it. again: trying once more can help.
export type Note = { tone?: 'bad'; text: string; fix: string; again?: true; link?: string }
export type Shown =
  | { is: 'wait' }
  | { is: 'off' }
  | { is: 'asking' }
  | { is: 'in'; name: string }
  | ({ is: 'note' } & Note)
  | { is: 'code'; url: string; until: number; at: string }

// What one opening of the sheet remembers: the phone that was just let in, why the last code
// could not be made, and that one is being made right now.
export type Held = { joined?: string; failed?: string; making?: boolean }

const at = (way: Way) => way.url.replace(/^https?:\/\//, '')

export function shown(status: PhoneStatus | null, way: WayId, now: number, held: Held = {}): Shown {
  if (!status) return { is: 'wait' }
  if (!status.on) return { is: 'off' }
  if (status.asking) return { is: 'asking' }
  if (held.joined) return { is: 'in', name: held.joined }
  if (way === 'tailscale' && status.tailscale === 'missing') return { is: 'note', text: 'Tailscale is not on this PC yet.', fix: 'It is a private network between your own devices, wherever they are. Install it here and on your phone.', link: TAILSCALE }
  if (way === 'tailscale' && status.tailscale === 'off') return { is: 'note', text: 'Tailscale is installed but not connected.', fix: 'Open it and sign in.' }
  // No address at all means no network; an address nothing could listen on is the app's trouble.
  if (status.error) return { is: 'note', tone: 'bad', text: status.error, fix: status.others.length ? 'Try again, or restart Wolfpack.' : 'Connect it to your Wi-Fi or plug in a cable. The code appears by itself.', again: true }
  const there = status.ways.find((w) => w.id === way)
  if (!there) {
    return way === 'home'
      ? { is: 'note', text: 'This PC is not in a home network right now.', fix: 'Connect it to your Wi-Fi, or use Tailscale.' }
      : { is: 'note', tone: 'bad', text: 'Wolfpack could not open on Tailscale’s address.', fix: 'Try again in a moment.', again: true }
  }
  if (held.failed) return { is: 'note', tone: 'bad', text: 'No code could be made.', fix: held.failed, again: true }
  const i = status.invite
  return i && i.way === way && left(i.until, now) > 0 ? { is: 'code', url: i.url, until: i.until, at: at(there) } : { is: 'wait' }
}

// Whether the sheet asks for a code now. Never while a phone is asking, since a new code ends the
// old one and would turn that phone away.
export function fresh(status: PhoneStatus | null, way: WayId, now: number, held: Held = {}): boolean {
  if (!status?.on || status.asking || held.joined || held.failed || held.making) return false
  if (!status.ways.some((w) => w.id === way)) return false
  return !status.invite || left(status.invite.until, now) <= RENEW
}

export const newcomer = (known: readonly string[], phones: readonly Phone[]) => phones.find((p) => !known.includes(p.id))

const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)

export function seen(p: Pick<Phone, 'here' | 'seen'>, now: number): string {
  if (p.here) return 'here now'
  if (!p.seen) return 'not opened yet'
  const s = (now - p.seen) / 1000
  if (s < 90) return 'last seen just now'
  if (s < 3600) return `last seen ${Math.round(s / 60)} minutes ago`
  const days = Math.round((midnight(now) - midnight(p.seen)) / 86400e3)
  if (days === 0 || s < 12 * 3600) { const h = Math.round(s / 3600); return `last seen ${h} hour${h === 1 ? '' : 's'} ago` }
  if (days === 1) return 'last seen yesterday'
  if (days < 7) return `last seen ${days} days ago`
  return `last seen on ${new Date(p.seen).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
}

// The line under the switch in Settings: where it answers, or why not.
export type Answers = { tone: 'wait' | 'off' | 'bad' | 'on'; text: string; home?: string; tailscale?: string }
export function answers(status: PhoneStatus | null): Answers {
  if (!status) return { tone: 'wait', text: '' }
  if (!status.on) return { tone: 'off', text: 'Off. Turn it on to see your rooms on your phone, answer what agents ask and send them work.' }
  if (status.error) return { tone: 'bad', text: status.error }
  if (!status.ways.length) return { tone: 'wait', text: '' }
  const out: Answers = { tone: 'on', text: 'Answers at' }
  for (const w of status.ways) out[w.id] = at(w)
  return out
}

// The code as one SVG path on a grid of n by n: its dark modules as runs along each row, inside
// the light border of four modules a camera needs to find it.
export const QUIET = 4
export function drawing(text: string): { n: number; d: string } {
  const m = qr(text)
  let d = ''
  m.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue
      let w = 1
      while (row[x + w]) w++
      d += `M${x + QUIET} ${y + QUIET}h${w}v1h-${w}z`
      x += w
    }
  })
  return { n: m.length + 2 * QUIET, d }
}

// The side of the drawn code in CSS pixels: as large as its plate allows with every module a whole
// number of screen pixels, so no edge falls between two pixels and blurs.
export function fit(n: number, plate: number, dpr: number): number {
  const scale = dpr > 0 ? dpr : 1
  return n * Math.max(1, Math.floor(plate * scale / n)) / scale
}

// The one line of help for a code nobody scans. blocked: what the look at Windows' firewall said,
// null while it has not answered. A firewall that blocks the app is the reason whatever else holds.
export function help(way: WayId, blocked: boolean | null): { tone?: 'bad'; text: string } {
  if (blocked) return { tone: 'bad', text: 'Windows’ firewall blocks Wolfpack. Open Windows Security, Firewall & network protection, “Allow an app through firewall”, and tick Wolfpack for private networks.' }
  return { text: way === 'home'
    ? 'Nothing happens? Your phone has to be in the same Wi-Fi as this PC, not in a guest network or on mobile data.'
    : 'Nothing happens? Tailscale has to run on your phone too, signed in to the same account.' }
}

// The way the sheet opens on: the one used last when it is there, else the one that is.
export function first(status: PhoneStatus | null, last: unknown): WayId {
  const there = (id: WayId) => !!status?.ways.some((w) => w.id === id)
  if (last === 'tailscale' && there('tailscale')) return 'tailscale'
  return !there('home') && there('tailscale') ? 'tailscale' : 'home'
}

// The room a code leads to, when it was made from a room's menu. Only what stands behind the #
// counts: that is the part the phone's page reads.
export const roomOf = (url: string): string | undefined => /(?:^|&)r=([\w-]+)/.exec(url.split('#')[1] ?? '')?.[1]
