import { BrowserWindow, globalShortcut, powerSaveBlocker, screen } from 'electron'
import type { Stage } from './index'

const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// The glow around the screen and the pill at its top, drawn over everything and out of the way of
// every click. main: only the main screen has the pill.
export const glowPage = (who: string, main: boolean, esc: boolean) => `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent;font:500 13px/1 "Segoe UI Variable Text","Segoe UI",sans-serif;color:#ececf1;cursor:default}
.edge{position:fixed;inset:0;box-shadow:inset 0 0 0 2px #9db8ffcc,inset 0 0 36px #9db8ff5c;animation:in .28s cubic-bezier(.23,1,.32,1)}
.pill{position:fixed;left:50%;top:14px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;height:36px;padding:0 14px;border-radius:18px;background:#111216f2;box-shadow:0 0 0 1px #ffffff26,0 8px 28px #0006;white-space:nowrap;animation:drop .32s cubic-bezier(.23,1,.32,1)}
.dot{width:8px;height:8px;border-radius:50%;background:#9db8ff;animation:breathe 1.8s ease-in-out infinite}
.end{display:flex;align-items:center;gap:7px;color:#b9bac3;font-weight:400;padding-left:10px;border-left:1px solid #ffffff24}
kbd{font:500 12px/1 "Segoe UI Variable Text","Segoe UI",sans-serif;color:#ececf1;padding:4px 7px;border-radius:5px;background:#ffffff1f}
.ring{position:fixed;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;box-shadow:inset 0 0 0 2px #9db8ff,0 0 14px #9db8ff88;animation:ring .55s cubic-bezier(.23,1,.32,1) forwards}
.off .edge,.off .pill{opacity:0;transition:opacity .2s}
.waiting .edge{opacity:.45;transition:opacity .2s}
.waiting .dot{animation:none;opacity:.5}
@keyframes in{from{opacity:0}}
@keyframes drop{from{opacity:0;transform:translate(-50%,-14px)}}
@keyframes breathe{50%{opacity:.35}}
@keyframes ring{from{transform:scale(.3);opacity:1}to{transform:scale(1.25);opacity:0}}
@media (prefers-reduced-motion:reduce){.edge,.pill,.dot{animation:none}.ring{animation-duration:.01s;opacity:0}}
</style>
<body><div class="edge"></div>${main ? `<div class="pill"><span class="dot"></span><span id="say">${safe(who)} is using your PC</span><span class="end">${esc ? '<kbd>Esc</kbd> stops it' : 'Stop it in Wolfpack'}</span></div>` : ''}
<script>
const say=document.getElementById('say'),text=say&&say.textContent
function wait(on){document.body.classList.toggle('waiting',on);if(say)say.textContent=on?${JSON.stringify(`${who} waits until you let go of the mouse`).replace(/</g, '\\u003c')}:text}
function mark(x,y){const r=document.createElement('div');r.className='ring';r.style.left=x+'px';r.style.top=y+'px';document.body.append(r);setTimeout(()=>r.remove(),600)}
function off(){document.body.classList.add('off')}
</script></body>`

// What the person sees while an agent has the mouse and the keyboard, and the key that takes them
// back: Esc works from every app for as long as the glow is there.
export class Glow implements Stage {
  private wins: { win: BrowserWindow; at: Electron.Rectangle }[] = []
  private blocker: number | null = null
  private stop: (() => void) | null = null

  // own: Wolfpack's own windows, which stay out of pictures of the screen.
  constructor(private own: () => BrowserWindow[]) {}

  begin(who: string, stop: () => void) {
    this.end()
    this.stop = stop
    const esc = this.arm()
    this.blocker = powerSaveBlocker.start('prevent-display-sleep')
    const main = screen.getPrimaryDisplay().id
    for (const d of screen.getAllDisplays()) {
      const win = new BrowserWindow({
        ...d.bounds, show: false, frame: false, transparent: true, hasShadow: false, focusable: false, skipTaskbar: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      })
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setIgnoreMouseEvents(true)
      // It is for the person's eyes, not part of what an agent looks at.
      win.setContentProtection(true)
      win.once('ready-to-show', () => { if (!win.isDestroyed()) { win.setBounds(d.bounds); win.showInactive() } })
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(glowPage(who, d.id === main, esc))}`).catch(() => {})
      this.wins.push({ win, at: d.bounds })
    }
  }

  private busy = () => this.stop !== null
  private arm() {
    try { return globalShortcut.register('Escape', () => { const f = this.stop; this.end(); f?.() }) } catch { return false }
  }
  private tell(w: BrowserWindow, code: string) { if (!w.isDestroyed()) w.webContents.executeJavaScript(code).catch(() => {}) }

  wait(on: boolean) { for (const { win } of this.wins) this.tell(win, `wait(${on})`) }

  mark(x: number, y: number) {
    // The helper counts the pixels of the screen, a window here those of its display's scale.
    const p = process.platform === 'win32' ? screen.screenToDipPoint({ x, y }) : { x, y }
    for (const { win, at } of this.wins) if (p.x >= at.x && p.x < at.x + at.width && p.y >= at.y && p.y < at.y + at.height) this.tell(win, `mark(${Math.round(p.x - at.x)},${Math.round(p.y - at.y)})`)
  }

  end() {
    if (this.stop) try { globalShortcut.unregister('Escape') } catch {}
    this.stop = null
    if (this.blocker !== null) powerSaveBlocker.stop(this.blocker)
    this.blocker = null
    const gone = this.wins
    this.wins = []
    for (const { win } of gone) {
      this.tell(win, 'off()')
      setTimeout(() => win.destroy(), 220)
    }
  }

  async letEsc<T>(f: () => Promise<T>): Promise<T> {
    if (!this.stop) return f()
    globalShortcut.unregister('Escape')
    try { return await f() } finally {
      // The key is on its way for a moment after it was sent.
      await new Promise((ok) => setTimeout(ok, 60))
      if (this.busy()) this.arm()
    }
  }

  async apart<T>(f: () => Promise<T>): Promise<T> {
    const own = this.own().filter((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized())
    for (const w of own) w.setContentProtection(true)
    try {
      if (own.length) await new Promise((ok) => setTimeout(ok, 90))
      return await f()
    } finally { for (const w of own) if (!w.isDestroyed()) w.setContentProtection(false) }
  }
}
