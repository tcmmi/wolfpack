import { useSyncExternalStore } from 'react'
import type { PhonePatch, PhoneStatus } from '../../shared/phone'
import { desk, reason } from './desk'
import type { WayId } from './phonesheet'

// The status of Wolfpack on a phone, kept once for the whole window. The sheet with the code, the
// card that asks, Settings and the button in the sidebar all read this one, and the main process
// says whenever it changes.

type Kept = { status: PhoneStatus | null; error?: string }
let kept: Kept = { status: null }
const subs = new Set<() => void>()
const put = (next: Kept) => { kept = next; subs.forEach((f) => f()) }
const take = (status: PhoneStatus | null | undefined) => {
  if (!status) return null
  put({ status })
  return status
}

let listening = false
function listen() {
  if (listening) return
  listening = true
  desk.on('phone', take)
  desk.call('phone').then((s) => { if (!kept.status) take(s) }, (e) => { if (!kept.status) put({ status: null, error: reason(e) }) })
}
const subscribe = (f: () => void) => {
  listen()
  subs.add(f)
  return () => subs.delete(f)
}

export const usePhone = () => useSyncExternalStore(subscribe, () => kept)

// What the window asks of the main process. Each throws when it did not work, for whoever asked
// to show it where the person is looking.
export const phone = {
  set: async (patch: PhonePatch) => take(await desk.call('phone:set', patch)),
  invite: async (way: WayId, room?: string) => take(await desk.call('phone:invite', way, room)),
  uninvite: (url: string): Promise<void> => desk.call('phone:uninvite', url),
  answer: (id: string, yes: boolean): Promise<void> => desk.call('phone:let', id, yes),
  rename: (id: string, name: string): Promise<void> => desk.call('phone:rename', id, name),
  remove: (id: string): Promise<void> => desk.call('phone:remove', id),
  // Slow: it asks Windows about its firewall.
  check: (): Promise<{ blocked: boolean } | null> => desk.call('phone:check'),
}

// Kept for a report, for what fails where nobody is looking any more.
export const noted = (e: unknown) => { desk.call('error:log', `phone: ${reason(e)}`).catch(() => {}) }

// Opens the sheet with the code from anywhere in the window. room: where the phone should land.
export const openPhone = (room?: string) => { dispatchEvent(new CustomEvent('lb:phone', { detail: room })) }
