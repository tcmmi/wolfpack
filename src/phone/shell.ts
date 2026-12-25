import { createContext, useContext, useEffect, useRef, useState } from 'react'

// Where the person is in the page: on the list, in a room, and which sheet lies on top. The
// browser's own history carries it, so the back gesture of a phone closes a sheet, then leaves the
// room, as it would in any app.

export type Leaf =
  | { t: 'menu' } | { t: 'limits' } | { t: 'screen' } | { t: 'phone' } | { t: 'home' } | { t: 'new' } | { t: 'mode' }
  | { t: 'queue'; room: string }
  // files: what the agents say they changed in answer to that message.
  | { t: 'changes'; room: string; event: string; files: string[] }
  | { t: 'sub'; room: string; id: string; task: string }
  // A picture or a video, with the others around it to step through. Each is named the way the
  // computer is asked for it.
  | { t: 'picture'; room: string; path: string; list: string[] }

export type Shell = {
  go(room: string): void
  back(): void
  show(leaf: Leaf): void
  hide(): void
  // From a sheet straight into a room, as after starting one.
  enter(room: string): void
}
export const Shell = createContext<Shell>({ go() {}, back() {}, show() {}, hide() {}, enter() {} })
export const useShell = () => useContext(Shell)

// What was on the screen a moment ago, kept while it moves out.
export function useLinger<T>(value: T | null, ms: number): { value: T | null; leaving: boolean } {
  const [kept, setKept] = useState(value)
  useEffect(() => {
    if (value !== null) { setKept(value); return }
    const t = setTimeout(() => setKept(null), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return { value: value ?? kept, leaving: value === null && kept !== null }
}

// The message box of the room on the screen is asked to take the keyboard.
export const write = () => dispatchEvent(new Event('lb:write'))

// The value from the last time for as long as the new one holds the same thing, so that what is
// worked out again with every word an agent writes does not look new to what is drawn from it.
export function useSame<T>(value: T): T {
  const last = useRef(value)
  if (last.current !== value && JSON.stringify(last.current) !== JSON.stringify(value)) last.current = value
  return last.current
}
