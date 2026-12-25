import { BrowserWindow, session, type WebContents } from 'electron'
import { LIMITS, type Step } from '../../shared/canvas'
import type { Applied, Cleaned } from '../../shared/canvasdom'

// One hidden window of the main process that cleans and edits documents, and a short-lived one that
// draws a document to measure it and take its picture. Both live in sessions of their own where every
// request but data: is cancelled, and neither can open a window or leave its page. A document is only
// ever parsed by the first and drawn, cleaned and without scripts, by the second.
const KEEP = 'canvas'
const STAGE = 'canvas-stage'
// The documents it parses inherit this policy, so inline styles have to be allowed for it to read them back.
const BLANK = `data:text/html;charset=utf-8,${encodeURIComponent('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><body></body>')}`

export type Seen = { outline: string; problems: string[]; looks: Record<string, unknown> | null; png?: Buffer }
type Reply<T> = { ok: true; value: T } | { ok: false; error: string }

// A busy computer can make loading a document fail for no reason of the document's own. It is a
// static page without scripts, so loading it once more changes nothing but the outcome.
async function load(win: BrowserWindow, url: string) {
  try { await win.loadURL(url) } catch (e) {
    if (win.isDestroyed() || !/ERR_(FAILED|ABORTED)/.test(String(e))) throw e
    await win.loadURL(url)
  }
}

export class Page {
  // What the walls turned away, kept to be looked at: requests, windows, navigations.
  turned = { requests: [] as string[], windows: 0, navigations: 0 }
  private brain: BrowserWindow | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private partitions = new Set<string>()

  constructor(private script: () => string) {}

  private walls(partition: string) {
    if (this.partitions.has(partition)) return
    this.partitions.add(partition)
    const s = session.fromPartition(partition)
    s.webRequest.onBeforeRequest((d, done) => {
      const ok = /^(data|blob):/i.test(d.url) || d.url.startsWith('devtools:')
      if (!ok) this.turned.requests.push(d.url.slice(0, 120))
      done({ cancel: !ok })
    })
    s.setPermissionRequestHandler((_w, _p, done) => done(false))
    s.setPermissionCheckHandler(() => false)
  }

  private window(partition: string, width: number, height: number) {
    this.walls(partition)
    const win = new BrowserWindow({ show: false, frame: false, width, height, minWidth: 1, minHeight: 1, enableLargerThanScreen: true, paintWhenInitiallyHidden: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition, backgroundThrottling: false, spellcheck: false } })
    const wc = win.webContents
    wc.setWindowOpenHandler(() => { this.turned.windows++; return { action: 'deny' } })
    const stay = (e: Electron.Event) => { this.turned.navigations++; e.preventDefault() }
    wc.on('will-navigate', stay)
    wc.on('will-redirect', stay)
    wc.on('will-frame-navigate', (e) => { if (e.url.startsWith('data:') || e.url === 'about:srcdoc') return; this.turned.navigations++; e.preventDefault() })
    return win
  }

  private turn<T>(job: () => Promise<T>) {
    const next = this.queue.then(job, job)
    this.queue = next.catch(() => {})
    return next
  }

  private async ready() {
    if (this.brain && !this.brain.isDestroyed()) return this.brain.webContents
    const win = this.window(KEEP, 100, 100)
    this.brain = win
    win.on('closed', () => { if (this.brain === win) this.brain = null })
    try {
      await load(win, BLANK)
      await win.webContents.executeJavaScript(this.script(), true)
    } catch (e) {
      win.destroy()
      this.brain = null
      throw e
    }
    return win.webContents
  }

  private async call<T>(wc: WebContents, code: string): Promise<T> {
    const r = await Promise.race([wc.executeJavaScript(code, true) as Promise<Reply<T>>, new Promise<never>((_, no) => setTimeout(() => no(new Error('The canvas took too long to read this document')), 20000))])
    if (!r.ok) throw new Error(r.error)
    return r.value
  }

  private run<T>(name: string, args: unknown[]) {
    return this.turn(async () => this.call<T>(await this.ready(), `canvasdom.run(${JSON.stringify(name)}, ${JSON.stringify(args)})`))
  }

  clean(html: string, next = 1, keep = false) { return this.run<Cleaned>('clean', [html, next, keep]) }
  apply(html: string, steps: Step[], next: number) { return this.run<Applied>('apply', [html, steps, next]) }

  // The frame as it is drawn: what is in it, what is cut off, and optionally its picture, at most as
  // large as an agent is given.
  see(html: string, width: number, height: number, o: { at?: string; shot?: boolean; scale?: number; full?: boolean } = {}) {
    return this.turn(async (): Promise<Seen> => {
      const k = o.scale ?? 1
      const win = this.window(STAGE, Math.round(width * k), Math.round(Math.min(height, LIMITS.maxH) * k))
      const wc = win.webContents
      try {
        await Promise.race([load(win, `data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`), new Promise<never>((_, no) => setTimeout(() => no(new Error('The document did not finish drawing in 20 seconds')), 20000))])
        if (k !== 1) wc.setZoomFactor(k)
        // A window can come out of the system's own frame a little wider or lower than asked for, and a
        // page laid out in that is not the frame. Asked again until it is the size of the frame.
        for (let i = 0; i < 2; i++) {
          const [iw, ih] = await wc.executeJavaScript('[innerWidth, innerHeight]', true) as number[]
          if (Math.abs(iw - width) <= 1 && Math.abs(ih - Math.min(height, LIMITS.maxH)) <= 1) break
          win.setContentSize(Math.round(width * k), Math.round(Math.min(height, LIMITS.maxH) * k))
          await new Promise((r) => setTimeout(r, 120))
        }
        await wc.insertCSS('::-webkit-scrollbar { display: none !important }')
        await wc.executeJavaScript(this.script(), true)
        await wc.executeJavaScript('(document.fonts ? document.fonts.ready : Promise.resolve()).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))', true)
        const seen = await this.call<Seen>(wc, `canvasdom.see(${JSON.stringify(o.at)}, ${Math.round(width)}, ${Math.round(height)})`)
        if (!o.shot) return seen
        wc.invalidate()
        const shot = await wc.capturePage()
        const { width: w, height: h } = shot.getSize()
        const long = Math.max(w, h)
        const img = !o.full && long > LIMITS.look ? shot.resize(w >= h ? { width: LIMITS.look, quality: 'best' } : { height: LIMITS.look, quality: 'best' }) : shot
        return { ...seen, png: img.toPNG() }
      } finally {
        win.destroy()
      }
    })
  }

  // A frame as one SVG file.
  svg(html: string, width: number, height: number) { return this.run<string>('svg', [html, width, height]) }

  stop() {
    this.brain?.destroy()
    this.brain = null
  }
}
