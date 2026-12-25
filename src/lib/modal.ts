import { useEffect } from 'react'

// Dialogs keep the keyboard: Tab goes round inside the one on top, and closing it puts focus
// back where it was, so the next key lands where the person left off.

const REACH = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

// Where Tab goes from item `at` of `count`, or null to leave it to the browser. at is -1 when
// focus is outside the dialog.
export function round(count: number, at: number, back: boolean): number | null {
  if (!count) return -1
  if (at < 0) return back ? count - 1 : 0
  if (back && at === 0) return count - 1
  if (!back && at === count - 1) return 0
  return null
}

const top = () => {
  const all = document.querySelectorAll<HTMLElement>('aside[role=dialog], .scrim:not(.leaving) [role=dialog]')
  return all[all.length - 1]
}

function tab(e: KeyboardEvent) {
  if (e.key !== 'Tab' || e.defaultPrevented) return
  const box = top()
  if (!box) return
  const items = [...box.querySelectorAll<HTMLElement>(REACH)].filter((el) => el.tabIndex >= 0 && !el.closest('[inert]') && el.checkVisibility())
  const to = round(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey)
  if (to === null) return
  e.preventDefault()
  ;(items[to] ?? box).focus()
}

let listening = false
// What had focus before the focus now: a sheet whose field takes focus on its own (autofocus runs
// before the effect below) would otherwise remember that field, which is gone when the sheet closes,
// instead of the button that opened it.
let now: HTMLElement | null = null
let before: HTMLElement | null = null
if (typeof window !== 'undefined') addEventListener('focusin', (e) => { if (e.target instanceof HTMLElement && e.target !== now) { before = now; now = e.target } })

export function useModal(open = true) {
  useEffect(() => {
    if (!open) return
    if (!listening) { listening = true; addEventListener('keydown', tab) }
    const box = top()
    const at = document.activeElement as HTMLElement | null
    const from = box && at && box.contains(at) ? before : at
    // A field that asks for focus keeps it; otherwise the dialog itself takes it, so no button
    // is pressed by a stray Enter.
    if (box && !box.contains(document.activeElement)) { box.tabIndex = -1; box.focus({ preventScroll: true }) }
    return () => {
      // After the dialog has gone: only if nothing else took focus in the meantime.
      requestAnimationFrame(() => {
        const at = document.activeElement
        if (from?.isConnected && (!at || at === document.body)) from.focus({ preventScroll: true })
      })
    }
  }, [open])
}
