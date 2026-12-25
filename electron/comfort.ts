import type { BrowserWindow } from 'electron'
import { factor, sizeOf, step } from '../shared/textsize'

type Hooks = { wins(): Iterable<BrowserWindow>; size(): unknown; save(percent: number): void }

// The text size is the page zoom of every window. A window gets it as its page loads, and all of
// them when it changes, so the one saved size is the same wherever the person looks.
export function wireComfort(h: (channel: string, fn: (...a: any[]) => unknown) => void, k: Hooks) {
  const put = (w: BrowserWindow) => { if (!w.isDestroyed()) w.webContents.setZoomFactor(factor(k.size())) }
  const all = () => { for (const w of k.wins()) put(w) }
  // by: -1 smaller, 1 larger, 0 back to normal. An exact percent from Settings is taken when it is on the list.
  h('size', (by: unknown) => {
    const next = by === -1 || by === 0 || by === 1 ? step(k.size(), by) : sizeOf(by)
    k.save(next)
    all()
    return next
  })
  return { apply: put, all }
}
