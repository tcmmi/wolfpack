import { useCallback, useEffect, useRef, useState } from 'react'
import type { Event, SetupScope, SetupState } from '../../shared/types'
import { desk, reason } from './desk'

// How the offers on a card of /setup stand in the project. The disk is asked again whenever something
// that counts may have changed, as files there come and go without Wolfpack too.

// As it was when it was last looked at, so a room opened again shows it from the start.
const known = new Map<string, SetupState>()
export const seenCard = (ref: string) => known.has(ref)

// What the person ticked on a card and for whom, which is still so when they come back to the room.
// ticked: nothing while it is as it was to begin with.
export type Choice = { ticked?: string[]; to: SetupScope }
const choices = new Map<string, Choice>()
export function useChoice(ref: string) {
  const [choice, set] = useState<Choice>(() => choices.get(ref) ?? { to: 'me' })
  const choose = (c: Partial<Choice>) => set((was) => { const now = { ...was, ...c }; choices.set(ref, now); return now })
  return [choice, choose] as const
}

// folder: where the room works now, which decides what the card can still do.
export function useSetup(room: string, ref: string, folder: string) {
  const [state, setState] = useState(() => known.get(ref))
  // Why the project cannot be looked at, and what went wrong with the last click.
  const [lost, setLost] = useState('')
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(false)
  // The looks so far, and the one that is shown: an answer that a later one has overtaken is old.
  const asked = useRef(0), shown = useRef(0)
  const look = useCallback(async () => {
    const n = ++asked.current
    const [s, why] = await desk.call('setup:state', room, ref).then((s: SetupState | undefined) => [s, ''] as const, (e) => [undefined, reason(e)] as const)
    if (n < shown.current || (!s && !why)) return
    shown.current = n
    if (s) { known.set(ref, s); setState(s) }
    setLost(why)
  }, [room, ref, folder])
  useEffect(() => {
    look()
    const offs = ['setup:changed', 'skill:changed', 'tools', 'flows'].map((c) => desk.on(c, look))
    // An agent that has finished, a command that ran and a rewind may have changed or committed them.
    offs.push(desk.on('room:event', (e: { room: string; event: Event }) => { if (e.room === room && /^(?:say|run|note)$/.test(e.event.kind)) void look() }))
    addEventListener('focus', look)
    addEventListener('lb:git', look)
    return () => { for (const off of offs) off(); removeEventListener('focus', look); removeEventListener('lb:git', look) }
  }, [look])
  const run = useCallback(async (channel: string, ...args: unknown[]) => {
    setAsking(true)
    setError('')
    await desk.call(channel, room, ref, ...args).catch((e) => setError(reason(e)))
    // The button is free again once the rows say how it went, not before.
    await look()
    setAsking(false)
  }, [room, ref, look])
  // It may have been asked for in another window, or here before the person looked at another room.
  const working = asking || Object.values(state?.rows ?? {}).some((r) => r.busy)
  return { state, lost, error, working, apply: (ids: string[], scope: SetupScope) => run('setup:apply', ids, scope), remove: (id: string, from: SetupScope) => run('setup:remove', id, from) }
}
