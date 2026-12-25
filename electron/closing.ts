import { app, powerMonitor, type BrowserWindow } from 'electron'
import { shouldAsk } from '../shared/leaving'
import type { Leaving } from './leaving'

export type Working = { id: string; name: string }

type Deps = {
  exit: Leaving
  working(): Working[]
  // The window to ask in, brought forward, or a new one when none is open.
  window(): BrowserWindow
  windows(): number
  // The test lab and a build that is tried out are closed without a question.
  silent: boolean
  carry(): boolean
  // Whether writes to the data folder keep failing, so lines wait in memory only.
  unsaved?(): boolean
  // How long a window has to say it is showing the question before closing goes on without it.
  patience?: number
}

type H = (channel: string, fn: (...args: any[]) => unknown) => void

// Closing or quitting while agents work asks first, in Wolfpack's own sheet. It is never a dead
// end: a window that does not answer, or a second try to close, lets it go. What was running is
// kept as cut short and carries on later (engine.stopAll), so going on never loses it.
export function wireClosing(h: H, o: Deps) {
  let asking: { timer: ReturnType<typeof setTimeout>; again: ReturnType<typeof setInterval> } | null = null
  const stop = () => { if (asking) { clearTimeout(asking.timer); clearInterval(asking.again) } asking = null }
  const leave = () => { stop(); o.exit.settle(); app.quit() }
  // Windows says so when it is shutting down; the other systems through the power monitor.
  powerMonitor.on('shutdown', () => o.exit.settle())

  function ask(rooms: Working[]) {
    const unsaved = !!o.unsaved?.()
    // Asked a second time while the question is open: the person wants out.
    if (asking) return leave()
    let w: BrowserWindow
    try { w = o.window() } catch { return leave() }
    const send = () => { if (!w.isDestroyed()) w.webContents.send('leave:ask', { rooms, carry: o.carry(), unsaved }) }
    const loading = w.webContents.isLoading()
    send()
    asking = {
      again: setInterval(send, 700),
      timer: setTimeout(() => { if (asking) leave() }, (o.patience ?? 3000) + (loading ? 6000 : 0)),
    }
    // A window with no page to answer with cannot ask anything.
    w.webContents.once('render-process-gone', () => { if (asking) leave() })
  }

  h('leave:shown', () => { if (asking) clearTimeout(asking.timer) })
  h('leave:answer', (stopAll: boolean) => { if (stopAll === true) leave(); else stop() })

  return {
    window(e: { preventDefault(): void }) {
      if (o.silent) return
      const rooms = o.working()
      if (!shouldAsk({ working: rooms.length, settled: o.exit.settled, quitting: false, lastWindow: o.windows() <= 1, stays: o.exit.stays(), unsaved: !!o.unsaved?.() })) return
      e.preventDefault()
      ask(rooms)
    },
    quit(e: { preventDefault(): void }) {
      if (o.silent) return false
      const rooms = o.working()
      if (!shouldAsk({ working: rooms.length, settled: o.exit.settled, quitting: true, lastWindow: true, stays: false, unsaved: !!o.unsaved?.() })) return false
      e.preventDefault()
      ask(rooms)
      return true
    },
    settle: () => o.exit.settle(),
  }
}
