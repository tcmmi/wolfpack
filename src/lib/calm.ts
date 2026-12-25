import { useEffect, useState } from 'react'
import type { Act } from '../../shared/types'
import { keep, saved } from './preferences'

// How many of an agent's steps the chat shows. Questions, failures and anything that waits for the
// person are always there.
export type Calm = 'all' | 'quiet' | 'none'
export const CALM: { id: Calm; label: string; about: string }[] = [
  { id: 'all', label: 'All steps', about: 'Every file read, command and edit, in the order it happened.' },
  { id: 'quiet', label: 'Only what went wrong', about: 'Steps that went well are left out.' },
  { id: 'none', label: 'No steps', about: 'Only the words, and whatever needs you.' },
]
const ok = (v: unknown): v is Calm => v === 'all' || v === 'quiet' || v === 'none'

export const calm = (): Calm => { const v = saved<unknown>('calm', 'all'); return ok(v) ? v : 'all' }
export function setCalm(v: Calm) {
  keep('calm', v)
  dispatchEvent(new Event('lb:calm'))
}
export function useCalm() {
  const [v, set] = useState(calm)
  useEffect(() => {
    const on = () => set(calm())
    addEventListener('lb:calm', on)
    return () => removeEventListener('lb:calm', on)
  }, [])
  return v
}

// A step the person has to see whatever they chose.
export const needsYou = (a: Act) => a.t === 'cmd' ? a.exit !== 0 && !(a.background && a.exit === null)
  : a.t === 'tool' ? a.ok === false || /ask_person|question|approv|permission/i.test(a.name)
  : a.t === 'agent' ? a.state !== 'done'
  : false
export const shownSteps = (acts: Act[], how: Calm) => (how === 'all' ? acts : acts.filter(needsYou))
