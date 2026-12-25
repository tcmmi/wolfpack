import type { Access } from './types'

// What the box starts in after the app was closed: the mode the person chose last, Full access
// included (the owner's choice on 23 Dec 2026, after a day of every restart falling back to Auto).
// Anything that is not a mode starts in Auto.
export function startAccess(saved: unknown): Access {
  return saved === 'plan' || saved === 'ask' || saved === 'workspace' || saved === 'full' ? saved : 'workspace'
}

// What is written down for the next start: every mode, as chosen.
export const keepAccess = (a: Access): Access | null => a
