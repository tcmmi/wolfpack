import { BrowserWindow, session } from 'electron'
import type { Run, Ran, Runner } from '../room/scripts'
import type { Said } from './inpage'

// Runs the scripts agents write to work connected tools. Each gets a hidden window of its own, gone
// with the script, with a session that cancels every request but blob: and data:, a policy that
// allows no connection at all, and no Node or app API. The script runs in a worker inside it, and
// all it can do is ask for the tools it was given, which the app runs and checks call by call.

const PARTITION = 'sandbox'
// A worker takes the policy of the page that started it. 'unsafe-eval' is what runs the script.
const PAGE = `data:text/html;charset=utf-8,${encodeURIComponent('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-eval\' blob:; worker-src blob:"><body></body>')}`

export type Times = {
  // Time a script may spend without waiting on a tool, and in all.
  busy: number
  all: number
}

export class Sandbox implements Runner {
  private walled = false
  private open = new Set<() => void>()

  constructor(private script: () => string, private times: Times = { busy: 120e3, all: 14 * 60e3 }) {}

  private walls() {
    if (this.walled) return
    this.walled = true
    const s = session.fromPartition(PARTITION)
    s.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(?:blob|data|devtools):/i.test(d.url) }))
    s.setPermissionRequestHandler((_w, _p, done) => done(false))
    s.setPermissionCheckHandler(() => false)
  }

  async run({ code, names, scripts, call, signal }: Run): Promise<Ran> {
    const stopped = (error: string): Ran => ({ ok: false, value: '', logs: [], error })
    if (signal.aborted) return stopped('The turn has ended, so the script did not run.')
    this.walls()

    let end!: (why: Error) => void
    const ended = new Promise<never>((_, no) => { end = no })
    ended.catch(() => {})
    let over = false
    const stop = (why: string) => { over = true; end(new Error(why)) }

    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: PARTITION, backgroundThrottling: false, spellcheck: false } })
    const wc = win.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    for (const e of ['will-navigate', 'will-redirect', 'will-frame-navigate'] as const) wc.on(e as 'will-navigate', (ev) => ev.preventDefault())
    // A script that eats all the memory takes its own window with it, and nothing else.
    wc.on('render-process-gone', () => stop('The script ran out of memory and was stopped.'))
    win.on('closed', () => stop('The script was stopped.'))
    const aborted = () => stop('The turn ended, so the script was stopped.')
    signal.addEventListener('abort', aborted)
    const cancel = () => stop('Wolfpack is closing.')
    this.open.add(cancel)

    // How long it has had by itself, which a tool it waits on does not count towards.
    let waiting = 0, busy = 0
    const started = Date.now()
    let last = started
    const watch = setInterval(() => {
      const now = Date.now()
      if (!waiting) busy += now - last
      last = now
      if (busy > this.times.busy) stop(`The script ran for ${Math.round(this.times.busy / 1000)} seconds by itself and was stopped. Is something looping or waiting for nothing?`)
      else if (now - started > this.times.all) stop(`The script was stopped after ${Math.round(this.times.all / 60e3)} minutes.`)
    }, 200)

    const js = <T>(source: string) => Promise.race([wc.executeJavaScript(source, true) as Promise<T>, ended])
    try {
      await Promise.race([win.loadURL(PAGE), ended])
      await js(this.script())
      await js(`wolfpackSandbox.start(${JSON.stringify(code)}, ${JSON.stringify(names)}, ${JSON.stringify(scripts)})`)
      for (;;) {
        const said = await js<Said>('wolfpackSandbox.take()')
        if (said.type === 'done') return { ok: said.ok, value: said.value, logs: said.logs, error: said.error, missed: said.missed }
        const { id, name, args } = said
        const answer = (ok: boolean, value: string) => {
          if (!over && !win.isDestroyed()) wc.executeJavaScript(`wolfpackSandbox.answer(${Number(id)}, ${ok}, ${JSON.stringify(value)})`, true).catch(() => {})
        }
        // What the page says is not believed: only a tool the script was given runs.
        if (!names.includes(name)) { answer(false, `There is no tool ${String(name)}.`); continue }
        waiting++
        call(name, args).then((v) => answer(true, v), (e) => answer(false, e instanceof Error ? e.message : String(e))).finally(() => { waiting-- })
      }
    } catch (e) {
      // A call into a window whose process has died can fail before the event that says why.
      const why = e instanceof Error ? e.message : String(e)
      return stopped(/Render frame was disposed|Render process gone/i.test(why) ? 'The script ran out of memory and was stopped.' : why)
    } finally {
      over = true
      clearInterval(watch)
      signal.removeEventListener('abort', aborted)
      this.open.delete(cancel)
      if (!win.isDestroyed()) win.destroy()
    }
  }

  stop() {
    for (const cancel of [...this.open]) cancel()
  }
}
