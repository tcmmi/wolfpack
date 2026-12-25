import { app, nativeImage, type BrowserWindow } from 'electron'
import { badge, bgra } from '../shared/badge'
import { attention, startedNeeding } from '../shared/roomstate'
import type { RoomSummary } from '../shared/types'

type Deps = { windows(): BrowserWindow[]; focused(): boolean; quiet?(): boolean; platform?: NodeJS.Platform }

// The number of rooms that want the person on the taskbar icon (the dock or launcher elsewhere),
// and one flash of the icon when a room starts to need them while no window has focus. Looking at
// the rooms takes both away: the number is worked out from what is still unseen.
export class Taskbar {
  private had = new Set<string>()
  private shown = -1
  constructor(private o: Deps) {}

  rooms(list: RoomSummary[]) {
    const n = attention(list)
    if (n !== this.shown) { this.shown = n; this.paint() }
    const fresh = startedNeeding(this.had, list)
    this.had = new Set(list.filter((r) => r.waiting).map((r) => r.id))
    if (fresh.length && !this.o.focused() && !this.o.quiet?.()) this.flash()
  }

  // A window opened after the number changed has to show it too.
  paint(only?: BrowserWindow) {
    const n = Math.max(0, this.shown)
    if ((this.o.platform ?? process.platform) !== 'win32') { try { app.setBadgeCount(n) } catch { /* a desktop without badges */ } return }
    const { size, rgba } = badge(n)
    const icon = n ? nativeImage.createFromBitmap(Buffer.from(bgra(rgba)), { width: size, height: size, scaleFactor: 2 }) : null
    for (const w of only ? [only] : this.o.windows()) {
      if (!w.isDestroyed()) w.setOverlayIcon(icon, n ? `${n} room${n === 1 ? '' : 's'} want${n === 1 ? 's' : ''} you` : '')
    }
  }

  flash() {
    if ((this.o.platform ?? process.platform) === 'darwin') { app.dock?.bounce('informational'); return }
    const w = this.o.windows().find((x) => !x.isDestroyed())
    w?.flashFrame(true)
  }

  // Flashing goes on until the window is looked at, so looking is what stops it.
  focus(w: BrowserWindow) {
    if (!w.isDestroyed()) w.flashFrame(false)
  }
}
