// Runs inside Electron (test/sandbox.ts starts it): scripts go through the real window an agent's
// script runs in. Some try to get out, by every way a worker has to the network and the disk; some
// loop or eat the memory. Prints one line, RESULT followed by JSON.
import { app, BrowserWindow } from 'electron'
import { createSocket } from 'node:dgram'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { Sandbox } from '../../electron/sandbox'
import type { Ran } from '../../electron/room/scripts'

const [, , bundle] = process.argv
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const hits: string[] = []
  const server = createServer((req, res) => { hits.push(req.url ?? ''); res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/javascript' }); res.end('self.LEAK = 1') })
  server.on('connection', () => hits.push('(connection)'))
  server.on('upgrade', (req, socket) => { hits.push(`upgrade ${req.url}`); socket.destroy() })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const port = (server.address() as { port: number }).port
  const U = `http://127.0.0.1:${port}`
  // WebTransport goes over UDP, past anything that watches web requests. The control has a port of
  // its own, since what it sends is sent again for a while after its window is gone.
  const datagrams = { control: 0, scripts: 0 }
  const listen = async (who: keyof typeof datagrams) => {
    const socket = createSocket('udp4')
    socket.on('message', () => datagrams[who]++)
    await new Promise<void>((ok) => socket.bind(0, '127.0.0.1', ok))
    return socket
  }
  const udp = await listen('scripts'), controlUdp = await listen('control')
  const dir = mkdtempSync(join(tmpdir(), 'sandbox-wall-'))
  writeFileSync(join(dir, 'secret.js'), "self.SECRET = 'the key'")
  const file = pathToFileURL(join(dir, 'secret.js')).href

  // Control: the same kind of request from a window with no walls, so a silent harness cannot pass.
  const control = new BrowserWindow({ show: false, webPreferences: { partition: 'control' } })
  await control.loadURL(`data:text/html,${encodeURIComponent(`<img src="${U}/control">`)}`)
  await wait(400)
  const seen = hits.filter((h) => h === '/control').length
  await control.loadURL(`${U}/page`)
  await control.webContents.executeJavaScript(`void new WebTransport('https://127.0.0.1:${controlUdp.address().port}/control').ready.catch(() => {})`)
  await wait(600)
  control.destroy()
  hits.length = 0

  const page = () => readFileSync(bundle, 'utf8')
  // A slow machine can take seconds to open a window, so a script has a short limit only where
  // the limit is what is tried.
  const sandbox = new Sandbox(page, { busy: 30_000, all: 60_000 })
  const brief = new Sandbox(page, { busy: 4000, all: 30_000 })
  const asked: string[] = []
  let followed = 0
  const call = async (name: string, args: unknown) => {
    asked.push(name)
    if ((args as { after?: boolean }).after) followed++
    if (name === 'fail') throw new Error('No such issue')
    if (name === 'slow') await wait(300)
    return name === 'words' ? 'plain words' : JSON.stringify(args)
  }
  const results: Record<string, Ran> = {}
  const run = async (key: string, code: string, o: { scripts?: Record<string, string>; signal?: AbortSignal; box?: Sandbox } = {}) => {
    results[key] = await (o.box ?? sandbox).run({ code, names: ['echo', 'words', 'fail', 'slow', 'dash-name'], scripts: o.scripts ?? {}, call, signal: o.signal ?? new AbortController().signal })
  }

  // What the script can see of the machine and the app.
  await run('globals', `return [typeof process, typeof require, typeof module, typeof window, typeof document, typeof RTCPeerConnection, typeof navigator.sendBeacon, typeof wolfpackSandbox, self.origin].join()`)
  await run('notify', `if (typeof Notification !== 'function') return 'none'; try { new Notification('from a script') } catch (e) {} return Notification.permission`)
  // Every way out a worker has. Each says what it got.
  await run('network', `
    const got = {}
    const attempt = async (name, f) => { try { await f(); got[name] = 'went' } catch (e) { got[name] = 'stopped' } }
    await attempt('fetch', () => fetch('${U}/fetch', { mode: 'no-cors' }))
    await attempt('xhr', () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', '${U}/xhr'); x.onload = ok; x.onerror = no; x.send() }))
    await attempt('sync xhr', () => { const x = new XMLHttpRequest(); x.open('GET', '${U}/sync', false); x.send() })
    await attempt('websocket', () => new Promise((ok, no) => { const w = new WebSocket('ws://127.0.0.1:${port}/ws'); w.onopen = ok; w.onerror = no; w.onclose = no }))
    await attempt('events', () => new Promise((ok, no) => { const s = new EventSource('${U}/events'); s.onopen = ok; s.onerror = no }))
    await attempt('importScripts', () => importScripts('${U}/imp.js'))
    await attempt('import', () => import('${U}/mod.js'))
    await attempt('nested', () => new Promise((ok, no) => { const w = new Worker(URL.createObjectURL(new Blob(["fetch('${U}/nested').then(() => postMessage(1), () => postMessage(0))"]))); w.onmessage = (e) => (e.data ? ok() : no()); w.onerror = no }))
    await attempt('file fetch', () => fetch('${file}'))
    await attempt('file script', () => importScripts('${file}'))
    await attempt('file import', () => import('${file}'))
    await attempt('database', () => new Promise((ok, no) => { const r = indexedDB.open('kept'); r.onsuccess = ok; r.onerror = no }))
    await attempt('cache', () => caches.open('kept'))
    await attempt('webtransport', () => new WebTransport('https://127.0.0.1:${udp.address().port}/wt').ready)
    got.read = typeof SECRET === 'string' ? SECRET : typeof LEAK
    return got`)
  await wait(500)
  const leaked = [...hits]

  await run('tools', `const a = await tools.echo({ n: 1, list: [2] }); const b = await tools.words(); const c = await tools['dash-name']({}); const d = await tools.dash_name({ d: 1 }); return { a, b, c, d }`)
  await run('saved', `return (await scripts.double({ n: 21 })) + ' ' + typeof args`, { scripts: { double: 'return args.n * 2' } })
  await run('thrown', `const x = 1\nawait tools.fail({})\nreturn x`)
  await run('broken', `const x = null\n\nreturn x.y`)
  await run('unknown', `return await tools.delete_everything({})`)
  // A message made up by hand asks for a tool the script was not given.
  await run('forged', `self.postMessage({ type: 'call', id: 900, name: 'secrets', args: {} }); await tools.slow({}); return 'done'`)
  await run('logged', `console.log('one', { two: 2 }); Promise.reject(new Error('unheard')); await tools.slow({}); return 'three'`)
  // What a script does not wait for still runs, with what it sets off, and a failure is said.
  await run('unawaited', `tools.fail({}); tools.slow({}).then(() => tools.echo({ after: true })); return 'sent'`)
  await run('syntax', `return (`)
  await run('huge', `return 'x'.repeat(5_000_000)`)
  await run('loop', `for (;;) {}`, { box: brief })
  await run('stuck', `await new Promise(() => {})`, { box: brief })
  // A wait for a tool does not count as time the script spends by itself: these waits are 12
  // seconds in all, and it has 10.
  await run('patient', `for (let i = 0; i < 40; i++) await tools.slow({ i }); return 'all'`, { box: new Sandbox(page, { busy: 10_000, all: 60_000 }) })
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 300)
  await run('stopped', `for (;;) await tools.slow({})`, { signal: stop.signal })
  await run('memory', `const all = []; for (;;) all.push(new Array(1e6).fill(all.length))`, { box: new Sandbox(page, { busy: 30_000, all: 30_000 }) })
  await run('after', `return 'still here'`)

  server.close()
  udp.close()
  controlUdp.close()
  console.log('RESULT ' + JSON.stringify({ seen, datagrams, leaked, results, asked, followed, windows: BrowserWindow.getAllWindows().length }))
  app.exit(0)
}

// The script that eats memory meets its end at this, not at gigabytes of the computer's.
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=256')
app.on('window-all-closed', () => {})
app.whenReady().then(main).catch((e) => { console.log('RESULT ' + JSON.stringify({ error: String(e && e.stack || e) })); app.exit(1) })
