// Quiet hours and the sound of a notice. Pure, so the main process and its tests read them alike.

export type Quiet = { on: boolean; from: string; to: string }

function minutes(t: string) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t)
  if (!m || +m[1] > 23 || +m[2] > 59) return -1
  return +m[1] * 60 + +m[2]
}

// Quiet from one time to another, across midnight when the end is the earlier one. A start equal to
// the end, or a time that cannot be read, is never quiet: a mistake must not silence the app for good.
export function quietNow(q: Quiet | undefined, now = new Date()) {
  if (!q?.on) return false
  const from = minutes(q.from)
  const to = minutes(q.to)
  if (from < 0 || to < 0 || from === to) return false
  const t = now.getHours() * 60 + now.getMinutes()
  return from < to ? t >= from && t < to : t >= from || t < to
}

export function quietWords(q: Quiet | undefined) {
  return q?.on ? `Quiet from ${q.from} to ${q.to}` : ''
}

// Done never makes a sound; the others do unless the person turned the sound off.
export function saysAloud(s: { sound?: boolean } | undefined, body: string) {
  return body !== 'Done' && s?.sound !== false
}

// Mute means leave the person alone about the room, also on the phone. Quiet hours are for the PC
// only, so an approval can still reach the phone at night.
export const reachesPhone = (room: { muted?: boolean } | undefined) => !room?.muted
