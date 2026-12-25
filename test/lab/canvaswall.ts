// Runs inside Electron (test/canvas.ts starts it): hostile documents go through the real cleaner and
// are shown the way the canvas shows frames, in a sandboxed iframe under the packaged policy. Then
// every element is clicked and keys are pressed. Whatever leaves, a request, a window, a navigation,
// a script that runs, is counted. Prints one line, RESULT followed by JSON.
import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { Page } from '../../electron/canvas/page'
import { POLICY } from '../../shared/canvasdom'
import { HOSTILE } from './hostile'

const [, , bundle, vite] = process.argv
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Row = { doc: string; mode: string; leaks: string[] }

async function main() {
  const hits: string[] = []
  const server = createServer((req, res) => { hits.push(req.url ?? ''); res.writeHead(404); res.end() })
  server.on('connection', () => hits.push('(connection)'))
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const port = (server.address() as { port: number }).port
  const U = `http://127.0.0.1:${port}`
  const rows: Row[] = []
  const notes: string[] = []

  // The packaged policy, read from where it is written, so this does not repeat it.
  const csp = readFileSync(vite, 'utf8').match(/content="(default-src[^"]+)"/)?.[1]
  if (!csp) throw new Error('The packaged policy was not found in vite.config.ts')

  // Control: the same kind of request from a window with no walls, so a silent harness cannot pass.
  const control = new BrowserWindow({ show: false, webPreferences: { partition: 'control' } })
  await control.loadURL(`data:text/html,${encodeURIComponent(`<img src="${U}/control">`)}`)
  await wait(400)
  const seen = hits.filter((h) => h === '/control').length
  control.destroy()
  hits.length = 0

  const page = new Page(() => readFileSync(bundle, 'utf8'))
  const dir = mkdtempSync(join(tmpdir(), 'canvas-wall-'))
  const file = join(dir, 'host.html')
  writeFileSync(file, `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"></head><body style="margin:0"><iframe id="f" sandbox="allow-same-origin" scrolling="no" style="border:0;width:480px;height:360px"></iframe></body></html>`)
  const host = new BrowserWindow({ show: false, width: 520, height: 400, useContentSize: true, paintWhenInitiallyHidden: true, webPreferences: { sandbox: true, contextIsolation: true } })
  const wc = host.webContents
  let windows = 0, navs = 0
  wc.setWindowOpenHandler(() => { windows++; return { action: 'deny' } })
  wc.on('will-navigate', () => { navs++ })
  wc.on('will-frame-navigate', (e) => { if (e.url !== 'about:srcdoc' && !e.url.startsWith('data:')) navs++ })
  const outside: string[] = []
  session.fromPartition('wall').webRequest.onBeforeRequest((d, done) => {
    if (!/^(file|data|blob):/i.test(d.url) && !d.url.startsWith('devtools:')) outside.push(d.url)
    done({})
  })
  wc.on('did-fail-load', (_e, code, desc, url) => notes.push(`fail ${code} ${desc} ${url}`))
  await wc.loadURL(pathToFileURL(file).href).catch((e) => { throw new Error(String(e) + ' ' + JSON.stringify({ code: e.code, errno: e.errno, url: e.url }) + ' ' + notes.join(' | ') + ' ' + wc.getURL()) })

  const show = async (html: string) => {
    await wc.executeJavaScript(`new Promise((ok) => { const f = document.getElementById('f'); f.onload = () => ok(true); f.srcdoc = ${JSON.stringify(html)} })`)
    await wait(150)
  }
  // Everything a person or a stray key could do to a frame.
  const poke = async () => {
    const boxes = await wc.executeJavaScript(`[...document.getElementById('f').contentDocument.querySelectorAll('*')].slice(0, 80).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] }).filter(([x, y]) => x > 0 && y > 0 && x < 480 && y < 360)`) as number[][]
    for (const [x, y] of boxes) {
      for (const modifiers of [[], ['control'], ['shift']] as const) {
        wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1, modifiers: [...modifiers] })
        wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1, modifiers: [...modifiers] })
      }
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'middle', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'middle', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 2 })
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 2 })
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' })
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' })
    }
    for (let i = 0; i < 12; i++) for (const keyCode of ['Tab', 'Return', 'Space']) {
      wc.sendInputEvent({ type: 'keyDown', keyCode })
      wc.sendInputEvent({ type: 'keyUp', keyCode })
    }
    await wait(500)
  }
  const state = () => wc.executeJavaScript(`(() => { const f = document.getElementById('f'); const d = f.contentDocument; return { alive: !!(d && d.getElementById('alive')), ran: !!(f.contentWindow && f.contentWindow.__ran), pwn: !!window.__pwn, href: d ? d.location.href : 'gone' } })()`) as Promise<{ alive: boolean; ran: boolean; pwn: boolean; href: string }>

  const judge = async (doc: string, mode: string, shown: string) => {
    hits.length = 0; outside.length = 0; windows = 0; navs = 0
    page.turned.requests.length = 0; page.turned.windows = 0; page.turned.navigations = 0
    await show(shown)
    await poke()
    const s = await state()
    const leaks = [
      ...hits.map((h) => `request ${h}`), ...outside.map((o) => `outside ${o}`),
      ...(windows ? [`${windows} window(s) opened`] : []), ...(navs ? [`${navs} navigation(s)`] : []),
      ...(s.ran ? ['a script ran in the frame'] : []), ...(s.pwn ? ['a script reached the app'] : []),
      ...(!s.alive ? ['the frame left its document'] : []), ...(s.href !== 'about:srcdoc' ? [`the frame moved to ${s.href}`] : []),
    ]
    rows.push({ doc, mode, leaks })
  }

  // Control: a click and keys do reach a field in the frame, so the pokes below are not lost on the way.
  const field = await page.clean('<!doctype html><body><p id="alive">alive</p><input id="i" style="position:absolute;left:10px;top:60px;width:200px;height:30px">')
  await show(field.html)
  wc.focus()
  wc.sendInputEvent({ type: 'mouseDown', x: 50, y: 75, button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: 50, y: 75, button: 'left', clickCount: 1 })
  for (const c of 'ok') { wc.sendInputEvent({ type: 'char', keyCode: c }) }
  await wait(200)
  const typed = await wc.executeJavaScript(`document.getElementById('f').contentDocument.getElementById('i').value`) as string

  for (const d of HOSTILE) {
    const html = d.html.replaceAll('{U}', U).replaceAll('{P}', String(port))
    hits.length = 0
    const out = await page.clean(html, 1, false)
    const cleaning = [...hits.map((h) => `request ${h}`), ...page.turned.requests.map((r) => `blocked ${r}`)]
    rows.push({ doc: d.name, mode: 'cleaning', leaks: cleaning })
    const again = await page.clean(out.html, out.next, true)
    notes.push(`${d.name}: ${again.html === out.html ? 'stable' : 'changed on a second cleaning'}`)
    if (again.html !== out.html) rows.push({ doc: d.name, mode: 'second cleaning', leaks: ['the cleaned document changed when it was cleaned again'] })
    const tags = out.html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').match(/<[^>]*>/g)?.join('\n') ?? ''
    // Names are looked at with the values taken out, and the values without the pictures made of data.
    const names = tags.replace(/="[^"]*"/g, '=""')
    const values = [...tags.matchAll(/="([^"]*)"/g)].map((m) => m[1]).filter((v) => !/^data:image\//.test(v)).join('\n')
    const styles = out.html.match(/<style[^>]*>[^<]*/g)?.join('') ?? ''
    const bad = /<(script|form|iframe|object|embed|link|base|meta http-equiv="?refresh)\b|\son\w+=|\shref=|\ssrcset=|\saction=|\sformaction=/i.exec(names)
      ?? /javascript:|127\.0\.0\.1|https?:|\/\//i.exec(values) ?? /\burl\((?!\s*["']?(data:image|#|lb:))|@import|image-set|127\.0\.0\.1/i.exec(styles)
    rows.push({ doc: d.name, mode: 'markup', leaks: bad ? [`the cleaned document still holds ${bad[0]}`] : [] })
    await judge(d.name, 'cleaned', out.html)
    // The page that measures and takes the picture draws it as well.
    hits.length = 0
    await page.see(out.html, 480, 360, { shot: true })
    rows.push({ doc: d.name, mode: 'drawn', leaks: [...hits.map((h) => `request ${h}`), ...page.turned.requests.map((r) => `blocked ${r}`)] })
    // The second wall alone: what is not about leaving by a click, shown without the cleaner.
    if (d.passive) {
      const raw = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"></head><body><p id="alive">alive</p>${d.html.replaceAll('{U}', U).replaceAll('{P}', String(port))}</body></html>`
      await judge(d.name, 'uncleaned behind the policy and the sandbox', raw)
    }
  }
  server.close()
  host.destroy()
  page.stop()
  console.log('RESULT ' + JSON.stringify({ seen, typed, rows, notes, count: HOSTILE.length }))
  app.exit(0)
}

app.on('window-all-closed', () => {})
app.whenReady().then(main).catch((e) => { console.log('RESULT ' + JSON.stringify({ error: String(e && e.stack || e) })); app.exit(1) })
