import { useEffect, useLayoutEffect } from 'react'
import { desk, useApp } from '../lib/desk'

// Ctrl+= and Ctrl+- change the text size, Ctrl+0 puts it back; the main process zooms every window
// and saves the size. The same component puts the Reduce motion setting on the page.
export function Comfort() {
  const still = useApp((s) => s.settings.still === true)
  useLayoutEffect(() => {
    if (still) document.documentElement.dataset.still = '1'
    else delete document.documentElement.dataset.still
  }, [still])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return
      const by = e.key === '=' || e.key === '+' ? 1 : e.key === '-' || e.key === '_' ? -1 : e.key === '0' ? 0 : null
      if (by === null) return
      e.preventDefault()
      void desk.call('size', by)
    }
    addEventListener('keydown', key)
    const off = desk.on('size', (by) => { void desk.call('size', by) })
    return () => { removeEventListener('keydown', key); off() }
  }, [])
  return null
}
