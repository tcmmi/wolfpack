// A toast says one short thing, and may offer one thing to do about it, such as Undo.
export type ToastAction = { label: string; run: () => void }
export type Tell = (text: string, action?: ToastAction) => void

// Where a toast stands: in a room just above its dock (the message box and the queue, notes and chips on it), so those stay free wherever
// the box is (over the terminal drawer, in a small window). Elsewhere low in the middle of the window,
// unless a message box is there too. Undefined keeps that usual place.
export function toastPlace(toast: HTMLElement | null): { left: number; bottom: number } | undefined {
  const seen = (q: string) => [...document.querySelectorAll<HTMLElement>(q)].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect()).sort((a, b) => b.width - a.width)[0]
  const docked = seen('.dock .composer')
  const box = docked ?? seen('.composer')
  if (!toast || !box) return undefined
  const dock = docked && seen('.dock')
  const t = toast.getBoundingClientRect()
  const usual = innerHeight - 24
  if (!docked && (box.bottom < usual - t.height || box.top > usual)) return undefined
  const half = t.width / 2 + 12
  return { left: Math.round(Math.min(Math.max(box.left + box.width / 2, half), innerWidth - half)), bottom: Math.round(innerHeight - (dock ?? box).top + 4) }
}

// Deleting a room can be taken back for a few seconds, as far as the main process keeps it.
import { desk } from './desk'
export function undoDelete(room: string, say: Tell, open?: (room: string) => void) {
  say('Room deleted', { label: 'Undo', run: () => { void desk.call('room:undo', room).then((back: boolean) => { if (back) open?.(room); else say('Too late, it is gone') }) } })
}
