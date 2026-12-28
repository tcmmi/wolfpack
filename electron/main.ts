import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFile, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerSaveBlocker, protocol, safeStorage, screen, shell, Tray, type Rectangle } from 'electron'
import type { Access, ChatSource, Connector, Flow, Report, RoomSummary, Settings, Skill } from '../shared/types'
import { Count } from './count'
import { placeAttachments } from './attachments'
import { agyDoor, agyState, def, effortsFor, fromOutside, installed, kindOf, listedFor, listenPlan, offeredFor, sellsMany, testConnector, useAccounts, useAntigravity, useConnectors } from './agents'
import { doorOf, FACTS } from './agents/facts'
import { heldByFormer, hold } from './home'
import { accountId, accountsRoot, forget, HOME_VAR, loginStamp, mainHome, SignIns, usualDoor } from './accounts'
import { FORMER } from '../shared/former'
import { installLine } from '../shared/makers'
import { fallbackMessage, installFor, neatMessage, type CopyInfo } from '../shared/git'
import { gitBranch, gitCommit, gitDiff, gitDiscard, gitInit, gitPr, gitPull, gitPush, gitStatus, hideDrawer, stopGit } from './git'
import { Runs, wireTerminal } from './runs'
import { Terminals } from './terminal'
import { bringBack, checkCopy, copyAhead, makeCopy, removeCopy } from './copies'
import type { Account, AccountKind } from '../shared/types'
import { limitAccounts } from './limits'
import { crewOf } from '../shared/logins'
import { recount } from './recount'
import { setBase } from './agents/http'
import { markdown, replay } from './export'
import { Flows } from './flows'
import { fetchPack, importPack, loadPacks, packJson, removePack } from './packs'
import { Hands } from './hands'
import { Remote } from './remote'
import { wireFiles } from './files'
import { PhoneAccess, wirePhone } from './phone'
import { wireBox } from './box'
import { pageFiles } from './phone/page'
import type { Page } from './phone/server'
import { Engine } from './room/engine'
import { Farewell } from './farewell'
import { Taskbar } from './taskbar'
import { quietNow, reachesPhone, saysAloud } from '../shared/hush'
import { Awake } from './awake'
import { exit } from './leaving'
import { wireClosing } from './closing'
import { answer, kill, type Answer } from './shell'
import { env as loginEnv, finishStops, loginPath, resetPath, terminal, which } from './system'
import { newer, Updates } from './updates'
import { toolBusy, wireToolVersions } from './toolversions'
import { catchErrors, diagnostics, flush, logError, logTo, send } from './report'
import { Drafts, ErrorLog, logFile, Revive } from './keep'
import { Snapshots } from './snap'
import { acknowledged, onTrouble, snapshot } from './trouble'
import { Browser, type Device } from './browser'
import { Toolbox } from './tools'
import { Sandbox } from './sandbox'
import { Store, type Cipher } from './store'
import { cancelPull, pull, start } from './local'
import { Limits } from './limits'
import { NewModels } from './models'
import { allowed, claudeDir, found, read, resumes, room as roomFrom } from './import'
import { STANDARD } from './live'
import { Workshop } from './workshop'
import { commands, expand, reread } from './commands'
import { SkillHub } from './skillhub'
import { Setups } from './setup'
import { pictures } from './pictures'
import { SCHEME, Served, shapeOf } from './media'
import { isModel, isShown, isVideo } from '../shared/pictures'
import { Pc } from './pc'
import { makeCanvas, wireCanvas } from './canvas'
import { Windows } from './pc/driver'
import { Glow } from './pc/stage'
import { wireComfort } from './comfort'

// start.ts named the app and opened the person's own build from the Workshop, or only tries one out,
// unseen and with an empty profile. What agents start from here has nothing to do with that.
const mine = !!process.env.WOLFPACK_WORKSHOP, trial = !!process.env.WOLFPACK_TRIAL
for (const k of ['WOLFPACK_WORKSHOP', 'WOLFPACK_STANDARD', 'WOLFPACK_TRIAL', 'WOLFPACK_USER_DATA']) delete process.env[k]
// Electron exposes FedCM but has no browser side for it, so "Continue with Google" buttons fail
// without a word. With it off, Google falls back to its sign-in popup, which the browser opens.
app.commandLine.appendSwitch('disable-blink-features', 'FedCm')

const mac = process.platform === 'darwin'
// Windows picks the size it needs out of the .ico, where the small ones are drawn for it.
const ICON = join(__dirname, process.platform === 'win32' ? '../build/icon.ico' : '../build/icon-1024.png')
// Files a room shows and plays, for the app's own windows alone: the agent browser and every page
// Expert looks at run in sessions of their own, where this address does not exist.
const served = new Served()
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }])
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }
// One process holds every room, so one app runs as many windows as the person wants. What the
// main process sends goes to all of them: two windows on the same room show the same thing.
const wins = new Set<BrowserWindow>()
let comfort: ReturnType<typeof wireComfort> | undefined
let last: BrowserWindow | null = null
// The window in front, or the one that was.
const front = () => (last && !last.isDestroyed() ? last : [...wins].at(-1) ?? null)
const anyFocused = () => [...wins].some((w) => w.isFocused())
const emit = (channel: string, value: unknown) => { for (const w of wins) if (!w.isDestroyed()) w.webContents.send(channel, value); phone?.tell(channel, value); if (channel === 'rooms') { taskbar.rooms(value as RoomSummary[]); awake.work((value as RoomSummary[]).some((r) => r.busy && !r.waiting)) } }
let phone: PhoneAccess | undefined
// The terminal drawer's shells end with the app and with their room (before-quit, room:remove).
let terminals: Terminals | undefined
let runs: Runs | undefined
let signins: SignIns | undefined
let stamps: string | undefined
// Further Claude Code and Codex logins become agents, and their plans are read from their folders.
function useAccountList() {
  const list = store.settings.accounts ?? []
  useAccounts(list)
  limitAccounts(list)
}
// The room each window has open, so a notification can bring up the window already on it.
const taskbar = new Taskbar({ windows: () => [...wins], focused: () => anyFocused(), quiet: () => quietNow(store?.settings.quiet) })
const showing = new Map<BrowserWindow, string>()
const looking = (room: string) => [...showing].some(([w, r]) => r === room && !w.isDestroyed() && w.isFocused())
// A room open in a window that has focus counts as looked at, which is what takes its Done away.
const lookNow = () => { for (const [w, r] of showing) if (!w.isDestroyed() && w.isFocused()) engine?.look(r) }
// The window the browser's pages are drawn in: the last one that opened the Browser page.
let webHost: BrowserWindow | null = null

// Keys are sealed with the OS keychain where there is one. Some Linux desktops have none, and
// there the key is only encoded, which the Settings page says out loud.
const cipher: Cipher = {
  seal: (t) => (safeStorage.isEncryptionAvailable() ? 'v1:' + safeStorage.encryptString(t).toString('base64') : 'v0:' + Buffer.from(t).toString('base64')),
  open: (s) => (s.startsWith('v1:') ? safeStorage.decryptString(Buffer.from(s.slice(3), 'base64')) : Buffer.from(s.slice(3), 'base64').toString()),
}

let store: Store
let engine: Engine
let limits: Limits
let models: NewModels
let flows: Flows
let count: Count
let remote: Remote
let pc: Pc | undefined
let canvas: ReturnType<typeof makeCanvas> | undefined
let browser: Browser
let toolbox: Toolbox
// Where the scripts agents write to work connected tools run.
let sandbox: Sandbox | undefined
let skillhub: SkillHub
let updates: Updates | undefined
// Drafts of the message boxes, kept here too, and the windows whose page was brought back after it died.
let drafts: Drafts | undefined
let cameFrom: string | undefined
let errorLog: ErrorLog | undefined
const revive = new Revive()
const revived = new Map<number, string>()
let workshop: Workshop
const packs = () => loadPacks(store.packFiles())
const name = (id: string) => engine.agents.find((a) => a.id === id)?.short ?? id
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'room'

async function saveAs(title: string, file: string, ext: string, contents: string | Buffer) {
  const win = front()
  if (!win) return null
  const r = await dialog.showSaveDialog(win, { title, defaultPath: join(app.getPath('downloads'), file), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
  if (r.canceled || !r.filePath) return null
  writeFileSync(r.filePath, contents)
  return r.filePath
}

function defaults() {
  const ready = engine.agents.filter((a) => !engine.why(a.id)).map((a) => a.id)
  const preferred = crewOf(store.settings.defaultCrew, engine.agents).filter((id) => ready.includes(id))
  return { crew: preferred.length ? preferred : ready.slice(0, 3), workspace: workspace() }
}
// Where the agents keep their own chats. Tests point this at a folder of made-up sessions.
const chatHome = () => process.env.LB_IMPORT_HOME || homedir()
const workspace = () => process.env.LB_WORKSPACE || join(app.getPath('documents'), 'Wolfpack')

// A room without a chosen folder gets its own, named after what it is for:
// ~/Documents/Wolfpack/fix-the-signup-form. Tests set LB_FOLDER=shared to stage files in one place.
function roomFolder(about: string) {
  if (process.env.LB_FOLDER === 'shared') return workspace()
  const slug = about.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s-]/g, '').trim().split(/\s+/).filter(Boolean).slice(0, 5).join('-').slice(0, 48) || 'room'
  let dir = join(workspace(), slug)
  for (let n = 2; existsSync(dir); n++) dir = join(workspace(), `${slug}-${n}`)
  return dir
}

// Local servers answer at their usual address unless the person, or Ollama's own OLLAMA_HOST,
// says otherwise.
function useEndpoints() {
  const typed = store.settings.endpoints ?? {}
  for (const id of ['ollama', 'lmstudio', 'llamacpp']) setBase(id, typed[id] || (id === 'ollama' ? process.env.OLLAMA_HOST : '') || '')
}

// Where the last window was, so the next launch opens in the same place. Only where a screen
// still is: a display that was unplugged would leave the window out of reach.
const boundsFile = () => join(app.getPath('userData'), 'window.json')
function remembered(): { bounds?: Rectangle; maximized?: boolean } {
  try {
    const b = JSON.parse(readFileSync(boundsFile(), 'utf8'))
    if (![b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n)) || b.width < 400 || b.height < 300) return {}
    const area = screen.getDisplayMatching(b).workArea
    const seen = Math.min(b.x + b.width, area.x + area.width) - Math.max(b.x, area.x) >= 120 && b.y >= area.y - 10 && b.y < area.y + area.height - 60
    return seen ? { bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, maximized: !!b.maximized } : {}
  } catch {
    return {}
  }
}
let boundsTimer: NodeJS.Timeout | null = null
function remember(w: BrowserWindow) {
  if (boundsTimer) clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => {
    boundsTimer = null
    if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return
    writeFile(boundsFile(), JSON.stringify({ ...w.getNormalBounds(), maximized: w.isMaximized() }), () => {})
  }, 400)
}

// The first window opens where the last one was. One more opens a step down and to the right of
// the window in front, at its size, so it never lands exactly on top of it.
function spot(): { bounds: Partial<Rectangle>; maximized?: boolean } {
  const near = front()
  if (!near) {
    const r = remembered()
    return { bounds: r.bounds ?? { width: 1440, height: 900 }, maximized: r.maximized }
  }
  const b = near.getNormalBounds()
  const area = screen.getDisplayMatching(b).workArea
  const fits = b.x + 28 + b.width <= area.x + area.width && b.y + 28 + b.height <= area.y + area.height
  return { bounds: { x: fits ? b.x + 28 : area.x + 28, y: fits ? b.y + 28 : area.y + 28, width: b.width, height: b.height } }
}

function createWindow(room?: string) {
  const dark = nativeTheme.shouldUseDarkColors
  const at = spot()
  const win = new BrowserWindow({
    ...at.bounds,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: dark ? '#080807' : '#efeee9',
    // Windows draws its own buttons into the header, as tall as the room header so they sit level
    // with it. Linux keeps the desktop's own title bar: each desktop draws overlay buttons in its
    // own size and style, and they never line up.
    ...(mac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 15 } }
      : process.platform === 'win32' ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#f2f0ea' : '#0d0d0c', height: 52 } } : {}),
    // Windows and Linux take the window and taskbar icon from here; macOS from the app bundle.
    ...(mac ? {} : { icon: ICON }),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  wins.add(win)
  last = win
  if (at.maximized) win.maximize()
  win.once('ready-to-show', () => { if (!trial) win.show() })
  win.webContents.on('dom-ready', () => comfort?.apply(win))
  win.on('focus', () => { last = win; lookNow(); taskbar.focus(win) })
  taskbar.paint(win)
  win.on('close', (e) => closing?.window(e))
  // A page that dies is loaded again once, and says so when it is up. Rooms and drafts are kept in the main process.
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || trial) return
    logError('main', `The page stopped: ${d.reason}`)
    if (win.isDestroyed() || !revive.allow(win.id)) return
    revived.set(win.webContents.id, d.reason)
    win.webContents.reload()
  })
  // Windows is shutting down: nothing is asked, and what runs is kept as cut short.
  win.on('query-session-end', () => exit.settle())
  win.on('session-end', () => exit.settle())
  for (const e of ['resize', 'move', 'maximize', 'unmaximize'] as const) win.on(e as 'resize', () => remember(win))
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => { if (!process.env.VITE_URL) e.preventDefault() })
  // A window opened on a room starts in it; any other starts at home.
  if (process.env.VITE_URL) win.loadURL(room ? `${process.env.VITE_URL}?room=${encodeURIComponent(room)}` : process.env.VITE_URL)
  else win.loadFile(join(__dirname, 'renderer/index.html'), room ? { query: { room } } : trial ? { query: { trial: '1' } } : undefined)
  win.on('closed', () => {
    wins.delete(win)
    showing.delete(win)
    if (last === win) last = null
    if (webHost === win) webHost = null
    // The browser's pages move to a window that is still open. With none left they close, as
    // there is nothing to draw them in.
    if (wins.size) browser?.rehome(win)
    else browser?.destroy()
  })
  return win
}

function raise(w: BrowserWindow) {
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
}

// The menu's shortcut and the window's own key handler can both ask for the same new window.
let opened = 0
function newWindow(room?: string) {
  if (Date.now() - opened < 400) return
  opened = Date.now()
  createWindow(room)
}

function menus() {
  const fresh = { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => newWindow() }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    { label: 'File', submenu: [fresh, { type: 'separator' as const }, { role: mac ? 'close' as const : 'quit' as const }] },
    { role: 'editMenu' as const },
    { label: 'View', submenu: [
      { role: 'reload' as const }, { role: 'forceReload' as const }, { role: 'toggleDevTools' as const }, { type: 'separator' as const },
      // The window's own key handler does the zooming and saves it, so the menu only shows the keys.
      { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', registerAccelerator: false, click: () => front()?.webContents.send('size', 0) },
      { label: 'Larger Text', accelerator: 'CmdOrCtrl+=', registerAccelerator: false, click: () => front()?.webContents.send('size', 1) },
      { label: 'Smaller Text', accelerator: 'CmdOrCtrl+-', registerAccelerator: false, click: () => front()?.webContents.send('size', -1) },
      { type: 'separator' as const }, { role: 'togglefullscreen' as const },
    ] },
    { role: 'windowMenu' as const },
  ]))
  if (mac) app.dock?.setMenu(Menu.buildFromTemplate([{ label: 'New Window', click: () => newWindow() }]))
}

// While a phone may come in, closing the last window leaves Wolfpack running in the notification
// area, and says so the first time. A Mac keeps an app without windows anyway, and the test lab
// (which only listens on this computer) puts nothing there.
const lab = process.env.WOLFPACK_PHONE_LOOPBACK === '1'
let tray: Tray | undefined, leaving = false
const bring = () => { const w = front() ?? createWindow(); raise(w); return w }
// The icon for a tray on Linux, without the air around its tile: at 16 pixels the head needs all of it.
function small() {
  const whole = nativeImage.createFromPath(ICON).crop({ x: 100, y: 100, width: 824, height: 824 })
  const icon = nativeImage.createEmpty()
  for (const scaleFactor of [1, 1.25, 1.5, 2, 3]) {
    const size = Math.round(16 * scaleFactor)
    icon.addRepresentation({ scaleFactor, width: size, height: size, buffer: whole.resize({ width: size, height: size, quality: 'best' }).toPNG() })
  }
  return icon
}
function inTray(on: boolean) {
  if (mac || lab || on === !!tray) return
  if (!on) {
    tray?.destroy()
    tray = undefined
    if (!wins.size && !leaving) app.quit()
    return
  }
  tray = new Tray(process.platform === 'win32' ? ICON : small())
  tray.setToolTip('Wolfpack, open for your phone')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Wolfpack', click: () => void bring() },
    { label: 'Phone access', click: () => { const w = bring(); const show = () => w.webContents.send('phone:open', true); if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => setTimeout(show, 600)); else show() } },
    { type: 'separator' },
    { label: 'Quit Wolfpack', click: () => app.quit() },
  ]))
  tray.on('click', () => void bring())
}
let closing: ReturnType<typeof wireClosing> | undefined
exit.keep(() => mac)
exit.keep(() => !!tray)
const farewell = new Farewell({ hide: (id) => engine.hide(id), show: (id) => engine.show(id), log: (e) => logError('main', e) })
// The computer stays awake for the phone page, and while agents work (the switch in Settings).
const awake = new Awake({
  start: () => (lab ? 0 : powerSaveBlocker.start('prevent-app-suspension')),
  stop: (id) => { if (!lab) powerSaveBlocker.stop(id) },
  enabled: () => store?.settings.keepAwake !== false,
})
const stayAwake = (on: boolean) => awake.hold('phone', on)
let phonePage: Page | undefined

function notify(title: string, body: string, room: string) {
  const fromPhone = store.events(room).findLast((e) => e.kind === 'you')
  if (!anyFocused() || (fromPhone?.kind === 'you' && fromPhone.from === 'phone')) { if (reachesPhone(store.room(room))) remote?.forward(room, body) }
  // Done can wait until the window is looked at again. A question or a command that holds up the
  // work is also said when the person is in Wolfpack but in another room.
  const seen = looking(room)
  if (!store.settings.notify || store.room(room)?.muted || quietNow(store.settings.quiet) || !Notification.isSupported() || (body === 'Done' ? anyFocused() : seen)) return
  const n = new Notification({ title, body, silent: !saysAloud(store.settings, body) })
  n.on('click', () => {
    // The window already on that room comes forward. Otherwise the one in front goes to it.
    const on = [...showing].find(([w, r]) => r === room && !w.isDestroyed())?.[0]
    const w = on ?? front() ?? createWindow(room)
    raise(w)
    if (!on) w.webContents.send('open-room', room)
  })
  n.show()
}

// Two windows on one room each have a message box. The same text for the same room, from two
// windows in the same moment, is one message.
let lately: { room: string; text: string; from: BrowserWindow; at: number } | null = null
function twice(room: string, text: string, from: BrowserWindow) {
  const same = !!lately && lately.room === room && lately.text === text && lately.from !== from && Date.now() - lately.at < 1500
  if (!same) lately = { room, text, from, at: Date.now() }
  return same
}

function wire() {
  // Only the app's own windows may call in, never a page inside the agent browser, a sign in
  // window it opened, or a frame. hw hands the handler the window that asked.
  const hw = (channel: string, fn: (from: BrowserWindow, ...args: any[]) => unknown) => ipcMain.handle(channel, (e, ...args) => {
    const from = [...wins].find((w) => !w.isDestroyed() && w.webContents === e.sender)
    if (!from || e.senderFrame !== e.sender.mainFrame) throw new Error('Not allowed')
    return fn(from, ...args)
  })
  const h = (channel: string, fn: (...args: any[]) => unknown) => hw(channel, (_from, ...args) => fn(...args))
  closing = wireClosing(h, {
    // The test lab closes its window without a question, except where a probe asks to see it.
    exit, silent: !!trial || (lab && process.env.LB_ASK_CLOSE !== '1'), windows: () => wins.size, window: bring, carry: () => store.settings.carryOn === true,
    working: () => engine.summaries().filter((r) => r.busy).map((r) => ({ id: r.id, name: r.name })),
    unsaved: () => !!snapshot().saving,
  })
  onTrouble((t) => emit('trouble', t))
  h('trouble', () => snapshot())
  h('trouble:retry', () => { store.flush(); return snapshot() })
  h('trouble:ack', () => acknowledged())

  hw('env', (from) => ({ home: homedir(), platform: process.platform, version: app.getVersion(), cwd: workspace(), data: store.dir, window: from.webContents.id, workshop: mine, aside: workshop.aside(), updated: cameFrom ? { from: cameFrom } : undefined }))
  // The page is on the screen, which is all a build that is tried out has to show.
  h('drawn', () => { if (trial) app.exit(0); else workshop.up() })
  hw('window:new', (_from, room?: string) => { newWindow(typeof room === 'string' && store.room(room) ? room : undefined) })
  hw('window:view', (from, room: string | null) => { if (typeof room === 'string') showing.set(from, room); else showing.delete(from); lookNow() })
  comfort = wireComfort(h, { wins: () => wins, size: () => store.settings.textSize, save: (textSize) => { store.saveSettings({ textSize }); emit('settings', store.settings) } })
  wireToolVersions(h, emit, app, { dir: store.dir, agents: () => engine.agents, on: () => !trial && (store.settings.toolUpdates === true || store.settings.toolInstall === true), install: () => !trial && store.settings.toolInstall === true, busy: (id) => toolBusy(id, engine, store, signins), log: (e) => logError('main', e) })
  h('agents', () => engine.agents)
  h('agents:refresh', () => { resetPath(); return engine.refresh() })
  h('limits', () => limits.get())
  h('limits:refresh', () => limits.poll(undefined, true).then(() => limits.get()))
  h('local:start', async (id: string) => {
    const r = await start(id)
    await engine.refresh()
    return r
  })
  h('local:pull', (model: string) => {
    pull(model, (p) => {
      emit('local:pull', p)
      if (p.finished) engine.refresh()
    })
  })
  h('local:cancel', (model: string) => cancelPull(model))
  // Each with the name and line its tool gives it, and the other ids that lead to it.
  h('agents:models', (id: string) => offeredFor(id, store.keys(), !!store.settings.paid?.[id])
    .then((list) => list.map((m) => ({ id: m.id, ...(m.name ? { name: m.name } : {}), ...(m.says ? { says: m.says } : {}), ...(m.as?.some(Boolean) ? { as: m.as.filter(Boolean) } : {}) })))
    .catch((e: Error) => ({ error: e.message })))
  h('models:new', () => models.list())
  h('models:told', (which: { agent: string; id: string }[]) => models.told(Array.isArray(which) ? which : []))
  h('models:look', () => models.look())
  h('agents:agy', () => agyState(store.keys()))
  h('agents:efforts', (id: string, model?: string) => effortsFor(id, typeof model === 'string' && model ? model : undefined).catch(() => []))
  h('rooms', () => engine.summaries())
  h('rooms:all', () => store.list().map((m) => m.id))
  h('room', (id: string) => ({ meta: store.room(id), events: store.events(id), live: engine.live(id) }))
  h('room:sub', (room: string, id: string) => engine.sub(room, id))
  h('room:create', async (opts: { crew: string[]; workspace: string; pack?: string; name?: string; about?: string; studio?: boolean; optimize?: boolean; copy?: boolean; carry?: boolean }) => {
    const folder = opts.workspace || roomFolder(opts.about ?? opts.name ?? '')
    mkdirSync(folder, { recursive: true })
    // In its own copy: the worktree is made first, and the room is born in it. If the copy cannot
    // be made there is no room either, so nothing is left half-created.
    if (opts.copy === true) {
      const made = await makeCopy({ source: folder, root: workspace(), name: opts.name ?? opts.about ?? '', carry: opts.carry === true })
      const meta = engine.create({ ...opts, workspace: made.path })
      const info: CopyInfo = { source: made.source, path: made.path, branch: made.branch, base: made.base, at: made.at, ...(made.install ? { install: made.install } : {}) }
      store.update(meta.id, (m) => { m.copy = info })
      emit('room:meta', store.room(meta.id))
      return store.room(meta.id) ?? meta
    }
    return engine.create({ ...opts, workspace: folder })
  })
  h('room:rename', (id: string, name: string) => engine.rename(id, name))
  const mark = (id: string, patch: { pinned?: boolean; archived?: boolean; unread?: boolean; muted?: boolean }) => { if (patch.archived) browser.closeRoom(id); return engine.mark(id, patch) }
  h('room:mark', mark)
  h('inbox', () => engine.inbox())
  // Chats from the agents' own apps. A session a room already continues is left off the list.
  h('import:list', () => {
    const taken = new Set(store.list().flatMap((m) => Object.values(m.sessions)))
    return found(chatHome(), 150, (id) => taken.has(id))
  })
  h('import:take', async (agent: ChatSource, file: string) => {
    if (!['claude', 'codex', 'gemini', 'grok'].includes(agent) || typeof file !== 'string' || !allowed(file, agent, chatHome())) throw new Error('That chat is no longer there')
    const chat = await read(agent, file, chatHome())
    if (!chat.turns.some((t) => t.you)) throw new Error('That chat has no messages to bring in')
    const there = !!chat.folder && existsSync(chat.folder) && statSync(chat.folder).isDirectory()
    const ready = !engine.why(agent)
    // Claude Code looks a session up under the folder it was started in, so it can only be
    // picked up from there.
    const findable = agent !== 'claude' || basename(dirname(file)) === claudeDir(chat.folder)
    const resumed = there && ready && resumes(agent) && !!chat.id && findable
    const made = roomFrom(chat, { resumed, folderGone: !there, ready })
    const crew = ready ? [agent] : defaults().crew.length ? defaults().crew : [agent]
    const workspace = there ? chat.folder : roomFolder(made.name)
    mkdirSync(workspace, { recursive: true })
    return engine.adopt({ name: made.name, crew, workspace, events: made.events, about: made.about, session: resumed ? { who: agent, id: chat.id } : undefined })
  })
  h('room:remove', (id: string) => { browser.closeRoom(id); runs?.forgetRoom(id); terminals?.closeRoom(id); return engine.remove(id) })
  // Deleting that can be undone for a few seconds; withCopy takes the room's own copy of the folder with it.
  h('room:farewell', (id: string, withCopy: boolean) => {
    const meta = store.room(id)
    if (!meta) return
    if (withCopy && !meta.copy) throw new Error('This room is not in its own copy')
    if (withCopy && engine.summaries().find((r) => r.id === id)?.busy) throw new Error('An agent is still working in this copy. Delete the room when it is done')
    farewell.later(id, async () => { if (withCopy && meta.copy) await removeCopy(meta.copy); browser.closeRoom(id); runs?.forgetRoom(id); terminals?.closeRoom(id); engine.remove(id) })
  })
  h('room:undo', (id: string) => farewell.undo(id))
  h('room:fork', (id: string, at: string) => engine.fork(id, at))
  h('room:crew', (id: string, crew: string[]) => engine.setCrew(id, crew))
  h('room:workspace', (id: string, path: string) => engine.setWorkspace(id, path))
  hw('room:send', (from, id: string, text: string, access: Access, arena: boolean, files?: string[], now?: boolean, about?: string) => { if (!twice(id, text, from)) engine.send(id, text, access, { arena, files: files?.length ? into(id, files) : files, now: now === true, about: typeof about === 'string' ? about : undefined }) })
  h('room:sendnow', (id: string, queued: string) => engine.sendNow(id, queued))
  h('room:continue', (id: string) => engine.continueCut(id))
  h('room:later', (id: string, at: number | null) => engine.later(id, typeof at === 'number' ? at : null))
  h('room:dismisscut', (id: string) => engine.dismissCut(id))
  h('room:keepwaiting', (id: string) => engine.keepWaiting(id))
  // Accounts: another login for Claude Code or Codex, signed in from here.
  h('accounts:add', async (kind: AccountKind, name: string) => {
    if (kind !== 'claude' && kind !== 'codex') throw new Error('Only Claude Code and Codex take more than one account')
    const label = String(name ?? '').trim().slice(0, 40) || 'Second'
    const taken = [...engine.agents.map((a) => a.id), ...(store.settings.accounts ?? []).map((a) => a.id), ...(store.settings.connectors ?? []).map((c) => c.id)]
    const id = accountId(kind, label, taken)
    const account: Account = { id, kind, name: label, dir: join(accountsRoot(store.dir), id), added: Date.now() }
    store.saveSettings({ accounts: [...(store.settings.accounts ?? []), account] })
    useAccountList()
    emit('settings', store.settings)
    await engine.refresh()
    return account
  })
  h('accounts:signin', async (id: string) => {
    if (id === 'antigravity') {
      const found = await which('agy')
      if (!found) throw new Error('Antigravity is not installed on this computer')
      return signins!.open(agyDoor(), found, await loginEnv())
    }
    if (FACTS[id]) {
      const found = await which(def(id)!.bin!)
      if (!found) throw new Error(`${def(id)!.name} is not installed on this computer`)
      const door = doorOf(id, found)
      if (!door) throw new Error(`${def(id)!.name} signs in in a terminal`)
      return signins!.open(door, found, await loginEnv())
    }
    const account = store.settings.accounts?.find((a) => a.id === id)
    const kind = account?.kind ?? (id === 'claude' || id === 'codex' ? id : undefined)
    if (!kind) throw new Error('That account is gone')
    await engine.refresh()
    const found = await which(kind)
    if (!found) throw new Error(`${def(kind)!.name} is not installed on this computer`)
    if (account) signins!.start(account, found, await loginEnv())
    else signins!.open(usualDoor(kind, found), found, await loginEnv())
  })
  h('accounts:code', (id: string, code: string) => signins?.answer(id, String(code ?? '')))
  h('accounts:cancel', (id: string) => signins?.cancel(id))
  h('accounts:rename', async (id: string, name: string) => {
    const label = String(name ?? '').trim().slice(0, 40)
    if (!label) return
    store.saveSettings({ accounts: (store.settings.accounts ?? []).map((a) => (a.id === id ? { ...a, name: label } : a)) })
    useAccountList()
    emit('settings', store.settings)
    await engine.refresh()
  })
  h('accounts:remove', async (id: string) => {
    const account = store.settings.accounts?.find((a) => a.id === id)
    if (!account) return
    signins?.cancel(id, true)
    store.saveSettings({ accounts: (store.settings.accounts ?? []).filter((a) => a.id !== id), defaultCrew: store.settings.defaultCrew.filter((c) => c !== id) })
    useAccountList()
    try { forget(account, store.dir) } catch {}
    emit('settings', store.settings)
    await engine.refresh()
  })
  h('accounts:state', (id: string) => signins?.get(id) ?? null)
  // A terminal with the account's folder set, for anyone who would rather sign in there.
  h('accounts:terminal', async (id: string) => {
    const account = store.settings.accounts?.find((a) => a.id === id)
    const tool = def(account?.kind ?? id)
    if (!tool?.bin || tool.via !== 'cli' || (account && !def(id))) return false
    const bin = await which(tool.bin)
    if (!bin) return false
    const own = account && { name: HOME_VAR[account.kind], dir: account.dir }
    const login = FACTS[tool.id]?.terminal ?? (tool.id === 'claude' ? 'auth login' : 'login')
    // On Windows the folder travels in the environment; a terminal elsewhere starts with its own.
    const line = process.platform === 'win32' ? `"${bin}" ${login}` : `${own ? `${own.name}=${JSON.stringify(own.dir)} ` : ''}${JSON.stringify(bin)} ${login}`
    await terminal('Sign in', line, await loginEnv(own ? { [own.name]: own.dir } : {}))
    return true
  })
  // The makers' own line, from the list that ships with Wolfpack and never from a window, in a
  // terminal where the person sees it run.
  h('agents:install', async (id: string) => {
    const line = installLine(String(id), process.platform)
    if (!line) return false
    await terminal('Install', line, await loginEnv(), true)
    return true
  })
  h('room:unqueue', (id: string, queued: string) => engine.dropQueued(id, queued))
  h('room:project', (id: string, on: boolean) => engine.setProject(id, on))
  h('room:rewind', (id: string, target: { event?: string; ref?: string }) => engine.rewind(id, target))
  h('room:changed', (id: string, event: string) => engine.changedSince(id, event))
  h('room:changes', (id: string, event: string) => engine.changesFor(id, event))
  h('room:show', (id: string, rel: string) => {
    const ws = store.room(id)?.workspace
    if (!ws) return 'missing'
    const abs = resolve(ws, rel)
    if (!abs.startsWith(resolve(ws) + sep) || !existsSync(abs)) return 'missing'
    shell.showItemInFolder(abs)
    return 'ok'
  })
  h('room:export', async (id: string, kind: 'md' | 'html') => {
    const meta = store.room(id)
    if (!meta) return null
    const events = store.events(id)
    return kind === 'md'
      ? saveAs('Export as Markdown', `${slug(meta.name)}.md`, 'md', markdown(meta, events, name))
      : saveAs('Share as a replay', `${slug(meta.name)}.html`, 'html', replay(meta, events, name)).then((file) => { if (file) shell.showItemInFolder(file); return file })
  })
  hw('save:png', (win, dataUrl: string, file: string) => {
    const m = dataUrl.match(/^data:image\/png;base64,(.+)$/)
    if (!m) return null
    return dialog.showSaveDialog(win, { title: 'Save image', defaultPath: join(app.getPath('downloads'), file), filters: [{ name: 'PNG', extensions: ['png'] }] }).then((r) => {
      if (r.canceled || !r.filePath) return null
      writeFileSync(r.filePath, Buffer.from(m[1], 'base64'))
      return r.filePath
    })
  })
  hw('attach', async (win) => {
    const r = await dialog.showOpenDialog(win, { title: 'Attach files', properties: ['openFile', 'multiSelections'] })
    return r.canceled ? [] : r.filePaths
  })
  h('attach:data', (dataUrl: string, ext = 'png', folder?: string, stem?: string) => {
    const m = dataUrl.match(/^data:[\w/+.-]+;base64,(.+)$/)
    if (!m || m[1].length > 30e6) return null
    const dir = folder && existsSync(folder) ? join(folder, '.wolfpack', 'attachments') : join(store.dir, 'attachments')
    mkdirSync(dir, { recursive: true })
    if (folder) hideDrawer(folder)
    const file = join(dir, `${typeof stem === 'string' && /^[\w-]{1,30}$/.test(stem) ? `${stem}-` : ''}${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}.${ext.replace(/\W/g, '') || 'png'}`)
    writeFileSync(file, Buffer.from(m[1], 'base64'))
    return file
  })
  h('flows', () => ({ flows: flows.list(), running: flows.states() }))
  h('flows:put', (f: Partial<Flow> & Pick<Flow, 'name' | 'steps' | 'crew' | 'workspace' | 'access'>) => flows.put(f))
  h('flows:remove', (id: string) => flows.remove(id))
  h('flows:toggle', (id: string, on: boolean) => flows.toggle(id, on))
  h('flows:run', (id: string) => flows.run(id).room)
  h('browser', () => browser.state())
  // The pages are drawn in the window that asked last. A window that is not showing them cannot
  // take them off the one that is.
  hw('browser:place', (from, b: { x: number; y: number; width: number; height: number } | null) => {
    if (b) webHost = from
    else if (webHost && webHost !== from) return
    browser.place(b)
  })
  h('browser:open', (url: string) => browser.open(String(url)))
  h('browser:select', (id: string) => browser.select(String(id)))
  h('browser:close', (id: string) => browser.close(String(id)))
  h('browser:nav', (kind: 'back' | 'forward' | 'reload' | 'stop') => browser.nav(kind))
  h('browser:device', (d: Device) => browser.setDevice(d))
  h('browser:devtools', () => browser.devtools())
  h('browser:local', () => browser.local())
  h('browser:shot', async () => {
    const file = join(app.getPath('downloads'), `wolfpack-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
    await browser.screenshot(file)
    shell.showItemInFolder(file)
    return file
  })
  h('tools', () => toolbox.list())
  h('tools:set', (id: string, patch: { on?: boolean; input?: string; secrets?: Record<string, string> }) => toolbox.configure(id, patch))
  h('tools:secrets', (id: string) => Object.fromEntries(Object.keys(store.keys()).filter((k) => k.startsWith(`tool:${id}:`)).map((k) => [k.split(':')[2], true])))
  h('remote', () => remote.status())
  h('remote:set', (patch: { on?: boolean; access?: Access; token?: string }) => remote.set(patch ?? {}))
  h('remote:unpair', () => { remote.unpair(); return remote.status() })
  h('room:stop', (id: string) => engine.stop(id))
  // Share cards: a PNG made in the window, copied as an image or saved where the person chooses.
  const png = (data: string) => {
    if (typeof data !== 'string' || !data.startsWith('data:image/png;base64,')) throw new Error('Not a PNG')
    return nativeImage.createFromDataURL(data)
  }
  // A key the person just copied from a provider's page, offered to the free models page. Only text
  // shaped like a key comes back; anything else stays on the clipboard unread by the page.
  const KEYS: Record<string, RegExp> = { openrouter: /^sk-or-[\w-]{20,200}$/, gemini: /^AIza[\w-]{30,60}$/, groq: /^gsk_\w{20,200}$/, nvidia: /^nvapi-[\w-]{20,200}$/ }
  h('clipboard:key', async (provider: string) => {
    const shape = KEYS[provider]
    if (!shape) return ''
    const t = (await clipboard.readText().catch(() => '')).trim()
    return shape.test(t) ? t : ''
  })
  h('image:copy', async (data: string) => { await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png(data).toPNG())], { type: 'image/png' }) })]); return true })
  h('image:save', (data: string, name: string) => saveAs('Save the image', `${String(name || 'wolfpack').replace(/[^\w.-]+/g, '-')}.png`, 'png', png(data).toPNG()))
  h('room:studio', (id: string, on: boolean) => engine.setStudio(id, on))
  h('room:optimize', (id: string, on: boolean) => engine.setOptimize(id, on))
  h('room:takeback', (id: string, queued: string) => engine.takeBack(id, queued))
  h('room:took', (id: string, n: number) => engine.took(id, n))
  h('room:decide', (id: string, ref: string, index: number, access: Access, words?: string) => { engine.decide(id, ref, index, access, words) })
  h('room:pick', (id: string, arena: string, who: string) => engine.pick(id, arena, who))
  h('room:pin', (id: string, event: string) => engine.pin(id, event))
  h('room:block', (id: string, block: string, text: string | null) => (text === null ? engine.dropBlock(id, block) : engine.editBlock(id, block, text)))
  h('room:skill', (id: string) => engine.skill(id))
  h('run:answer', (id: string, a: Answer) => answer(id, a))
  h('run:kill', (id: string) => kill(id))
  h('ledger', () => engine.ledger())
  h('settings', () => store.settings)
  h('settings:set', async (patch: Partial<Settings>) => {
    store.saveSettings(patch)
    // Turning the count back on sends today's count straight away.
    if (patch.count === true) void count?.send()
    if (patch.connectors) useConnectors(store.settings.connectors)
    if (patch.accounts) useAccountList()
    if (patch.endpoints) useEndpoints()
    if (patch.antigravity) useAntigravity(store.settings.antigravity)
    if (patch.autoUpdate !== undefined) updates?.setAuto(patch.autoUpdate)
    if (patch.keepAwake !== undefined) awake.refresh()
    if (patch.textSize !== undefined) comfort?.all()
    if (patch.models || patch.disabled || patch.connectors || patch.endpoints || patch.antigravity) await engine.refresh()
    if (patch.budgets) emit('ledger', engine.ledger())
    emit('settings', store.settings)
    return store.settings
  })
  // Whether agents can work this PC at all, and the apps a name could mean, for the list of those
  // they stay out of.
  h('pc', () => !!pc)
  h('pc:find', (what: string) => pc?.find(String(what ?? '')) ?? [])
  h('spent:clear', (id: string) => { delete store.spent[id]; store.saveState(); emit('ledger', engine.ledger()) })
  h('keys', () => Object.fromEntries(Object.entries(store.keys()).filter(([k]) => !k.startsWith('tool:')).map(([k, v]) => [k, v.length >= 20 ? `${v.slice(0, 4)}…${v.slice(-4)}` : '••••••••'])))
  h('keys:set', async (provider: string, key: string) => {
    store.setKey(provider, key.trim())
    return engine.refresh()
  })
  h('keys:secure', () => safeStorage.isEncryptionAvailable())
  h('update', () => updates?.state)
  h('drafts', () => drafts?.list() ?? {})
  h('draft:save', (room: string, d: unknown) => drafts?.set(room, d))
  hw('page:back', (from) => { const why = revived.get(from.webContents.id); revived.delete(from.webContents.id); return why ?? null })
  // The main process's errors, in a file the person can open from Settings.
  h('log:open', async () => {
    const file = errorLog?.file
    if (!file || !existsSync(file)) return false
    if (await shell.openPath(file)) shell.showItemInFolder(file)
    return true
  })
  h('update:check', () => updates?.check())
  // The window hears of a room a moment after it started, so whether one works is asked here again.
  h('update:install', () => {
    if (engine.summaries().some((r) => r.busy)) return 'busy'
    updates?.install()
  })
  h('update:download', () => updates?.download())
  h('notices', () => updates?.shown() ?? [])
  h('notice:dismiss', (id: string) => updates?.dismiss(String(id)))
  h('report:diagnostics', () => diagnostics(engine.agents))
  h('report:send', (r: Report) => send(r, store.dir, Object.values(store.keys())))
  // page: a whole page could not be drawn, so a build that is tried out is not ready.
  h('error:log', (message: string, page?: boolean) => {
    if (trial && page) { console.error(String(message)); return app.exit(1) }
    logError('window', String(message).slice(0, 4000))
  })
  h('connector:test', (c: Connector, key: string, headers?: string) => testConnector(c, key ?? '', typeof headers === 'string' ? headers : ''))
  // An installer may have just added its folder to the shell profile, so the PATH is read again.
  h('connector:installed', (bins: string[]) => { resetPath(); return installed(Array.isArray(bins) ? bins : []) })
  h('packs', () => packs().filter((p) => !p.hidden))
  h('workshop', () => workshop.state())
  h('commands', (folder?: string) => commands(typeof folder === 'string' ? folder : undefined).map(({ body: _body, ...c }) => c))
  h('commands:expand', (folder: string | undefined, agent: string, name: string, args: string, to: string) => {
    const c = commands(typeof folder === 'string' ? folder : undefined).find((x) => x.agent === agent && x.name === name)
    return c ? expand(c, String(args ?? ''), kindOf(String(to ?? ''))) : null
  })
  // Agent skills: one opened for reading, those on this computer, and one put there or taken away.
  // The other logins of an agent share its skills folder, which the first skill may have made.
  const reskilled = () => { reread(); useAccountList(); emit('skill:changed', null) }
  h('skill:page', (id: string) => skillhub.page(String(id)))
  h('skill:installed', (folder?: string) => skillhub.installed(typeof folder === 'string' ? folder : undefined))
  h('skill:install', async (o: { id: string; mark: string; where: string; folder?: string; replace?: boolean; room?: string }) => {
    const r = await skillhub.install({ id: String(o.id), mark: String(o.mark), where: o.where === 'folder' ? 'folder' : 'everywhere', folder: typeof o.folder === 'string' ? o.folder : undefined, replace: o.replace === true })
    if ('done' in r) { reskilled(); if (typeof o.room === 'string') engine.skilled(o.room, r.done) }
    return r
  })
  // What /setup offers for the project of a room: how each stands, and one set up or taken out.
  const setups = new Setups({
    data: store.dir, room: (id) => store.room(id), events: (id) => store.events(id), trash: (path) => shell.trashItem(path),
    tools: { on: (id) => !!store.settings.tools?.[id]?.on, missing: (t) => toolbox.missing(t), set: (id, on) => toolbox.configure(id, { on }) },
    flows, ready: () => engine.agents.filter((a) => !engine.why(a.id)).map((a) => a.id),
    claude: () => ({ home: process.env.LB_COMMANDS_HOME ? join(process.env.LB_COMMANDS_HOME, '.claude') : mainHome('claude'), version: engine.agents.find((a) => a.id === 'claude')?.version }),
    note: (room, text) => engine.fitted(room, text), emit, reread: reskilled,
  })
  h('setup:state', (room: string, ref: string) => setups.state(String(room), String(ref)))
  h('setup:apply', (room: string, ref: string, ids: string[], scope: string) => setups.apply(String(room), String(ref), Array.isArray(ids) ? ids.map(String) : [], scope === 'everyone' ? 'everyone' : 'me'))
  h('setup:remove', (room: string, ref: string, id: string, from: string) => setups.remove(String(room), String(ref), String(id), from === 'everyone' ? 'everyone' : 'me'))
  h('skill:uninstall', async (dirs: string[]) => { const n = await skillhub.remove(Array.isArray(dirs) ? dirs.map(String) : []); reskilled(); return n })
  // The Workshop's rooms, the one used last first.
  const built = () => engine.summaries().filter((r) => r.pack === 'workshop' && r.workspace === workshop.dir).sort((a, b) => b.updated - a.updated)
  // Moving the changes about under an agent that is at work in the copy would lose what it does.
  const still = () => { if (built().some((r) => r.busy)) throw new Error('An agent is still working in your copy. Do this when it is done') }
  const working = () => engine.summaries().some((r) => r.busy)
  // Opening another build quits this one, which would stop agents mid turn.
  const quiet = () => { if (working()) throw new Error('Agents are still working. Do this when they are done') }
  // What went into the copy since it was last tried, for its history.
  const since = () => built().filter((r) => r.updated > workshop.tried).map((r) => r.name)
  let first: (() => void) | undefined
  const prepare = () => workshop.setup(() => { first?.(); first = undefined })
  h('workshop:setup', prepare)
  // Git or Node.js was just installed, so the PATH is read again.
  h('workshop:check', () => { resetPath(); return workshop.state() })
  // An idea starts a Workshop room straight away. The first one starts as soon as the source is
  // there; what it takes to build it arrives while the agent reads.
  h('workshop:idea', (text: string, chosen?: unknown) => {
    const idea = String(text ?? '').trim()
    if (!idea) throw new Error('Say what Wolfpack should do')
    if (workshop.closed) throw new Error('The Workshop is busy. Start it when that is done')
    // The crew picked in the Workshop's own menu, when it names agents Wolfpack knows.
    const known = new Set(engine.agents.filter((a) => !engine.why(a.id)).map((a) => a.id))
    const picked = Array.isArray(chosen) ? chosen.filter((id): id is string => typeof id === 'string' && known.has(id)) : []
    const crew = picked.length ? picked : defaults().crew
    if (!crew.length) throw new Error('Connect an agent first, on the Agents page')
    const start = () => {
      const meta = engine.create({ crew, workspace: workshop.dir, pack: 'workshop', name: idea.split('\n')[0].slice(0, 60) })
      engine.send(meta.id, idea, 'workspace')
      workshop.launched = { room: meta.id, at: Date.now() }
      workshop.waiting = undefined
      return meta.id
    }
    if (workshop.isReady()) return { room: start() }
    workshop.waiting = idea
    first = start
    void prepare()
    return { waiting: true }
  })
  h('workshop:open', (anyway?: boolean) => {
    quiet()
    if (updates?.state.state === 'ready') throw new Error('A new Wolfpack is ready. Restart to install it first, then bring your changes along')
    return workshop.open(since(), anyway === true)
  })
  // Hands what went wrong to the room it was asked from, or the one that built last, or a new one.
  h('workshop:fix', (from?: string) => {
    const text = workshop.trouble()
    if (!text) throw new Error('There is nothing left to fix')
    const { crew } = defaults(), rooms = built()
    const room = (rooms.find((r) => r.id === from) ?? rooms[0])?.id ?? (crew.length ? engine.create({ crew, workspace: workshop.dir, pack: 'workshop', name: 'Fix my Wolfpack' }).id : '')
    if (!room) throw new Error('Connect an agent first, on the Agents page')
    engine.send(room, text, 'workspace')
    void workshop.dismiss()
    return { room }
  })
  h('workshop:back', () => { quiet(); workshop.back() })
  h('workshop:dismiss', () => { first = undefined; return workshop.dismiss() })
  h('workshop:reset', () => { still(); return workshop.reset() })
  h('workshop:restore', () => { still(); return workshop.restore() })
  // Someone who was using their own version goes straight on to it.
  h('workshop:update', async () => {
    still()
    const { use } = await workshop.state()
    const s = await workshop.update()
    return use && !s.busy?.error && !working() ? workshop.open(since()) : s
  })
  h('workshop:folder', () => shell.openPath(workshop.dir))
  // A suggestion is the person's note, or what they asked their agents for, with the whole change
  // attached. It goes the way reports go (report.ts).
  h('workshop:suggest', async (note?: string, contact?: string) => {
    const { stat, diff } = await workshop.patch()
    if (!stat) throw new Error('There are no changes to send yet')
    const asked = built().map((r) => `- ${r.name}`)
    const said = String(note ?? '').trim() || (asked.length ? `What they asked for:\n${asked.join('\n')}` : '(no note)')
    const text = `Workshop suggestion\n\n${said}\n\nFiles:\n${stat}`
    return send({ kind: 'idea', text, contact: contact || undefined, context: diff.slice(0, 4000), patch: diff, diagnostics: diagnostics(engine.agents) }, store.dir, Object.values(store.keys()))
  })
  hw('packs:import', async (win) => {
    const r = await dialog.showOpenDialog(win, { title: 'Import a pack', filters: [{ name: 'Wolfpack pack', extensions: ['json'] }], properties: ['openFile'] })
    if (r.canceled) return null
    const pack = importPack(r.filePaths[0], join(store.dir, 'packs'))
    emit('packs', packs())
    return pack
  })
  h('packs:link', async (url: string) => { const pack = await fetchPack(url, join(store.dir, 'packs')); emit('packs', packs()); return pack })
  h('packs:remove', (id: string) => { const r = removePack(id, join(store.dir, 'packs')); emit('packs', packs()); return r })
  h('packs:export', (id: string) => {
    const p = packs().find((x) => x.id === id)
    return p ? saveAs('Share a pack', `${p.id}.json`, 'json', packJson(p)) : null
  })
  h('skills:export', (id: string) => {
    const s = store.skills.find((x) => x.id === id)
    return s ? saveAs('Share a skill', `${slug(s.name)}.skill.json`, 'json', JSON.stringify({ kind: 'wolfpack-skill', ...s, from: undefined }, null, 2)) : null
  })
  hw('skills:import', async (win) => {
    const r = await dialog.showOpenDialog(win, { title: 'Import a skill', filters: [{ name: 'Wolfpack skill', extensions: ['json'] }], properties: ['openFile'] })
    if (r.canceled) return null
    const s = JSON.parse(readFileSync(r.filePaths[0], 'utf8')) as Partial<Skill>
    if (typeof s.name !== 'string' || typeof s.brief !== 'string' || !Array.isArray(s.steps)) throw new Error('That file is not a Wolfpack skill')
    const skill: Skill = { id: randomUUID().slice(0, 12), name: s.name.slice(0, 80), brief: s.brief, steps: s.steps.filter((x) => typeof x === 'string').slice(0, 20), crew: Array.isArray(s.crew) ? s.crew : [], pack: s.pack, from: '', created: Date.now() }
    store.skills = [skill, ...store.skills]
    store.saveSkills()
    emit('skills', store.skills)
    return skill
  })
  h('skills', () => store.skills)
  h('skills:remove', (id: string) => {
    store.skills = store.skills.filter((s) => s.id !== id)
    store.saveSkills()
    emit('skills', store.skills)
    return store.skills
  })
  h('search', (q: string) => engine.search(q))
  hw('pick', async (win) => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a folder', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  // Opening is for folders and pictures. Anything else is shown in its folder, never started: the
  // path can come from an agent's message, and opening a program or a script would run it.
  h('reveal', (path: string) => {
    if (typeof path !== 'string' || !existsSync(path)) return 'missing'
    // A link is shown, never followed, and an app is a folder that would start if it were opened.
    const s = lstatSync(path)
    const app = /\.(app|appex|bundle|framework|kext|plugin|prefpane|saver|workflow|action|command|tool)$/i.test(path.replace(/[\\/]+$/, ''))
    if (!s.isSymbolicLink() && !app && (s.isDirectory() || IMAGE_TYPES[extname(path).toLowerCase()])) return shell.openPath(path)
    shell.showItemInFolder(path)
    return ''
  })
  // A picture in a room: its size and a copy as wide as it is shown, or the file itself for the viewer.
  const picture = pictures((path, width, jpeg) => {
    const img = nativeImage.createFromPath(path)
    if (img.isEmpty()) return null
    const copy = img.getSize().width > width ? img.resize({ width, quality: 'best' }) : img
    return jpeg ? `data:image/jpeg;base64,${copy.toJPEG(88).toString('base64')}` : copy.toDataURL()
  })
  h('file:picture', (path: string, most?: number) => { try { return picture(String(path), most) } catch { return null } })
  // Wolfpack on a phone: what it may do is in electron/phone/calls.ts.
  // The phone lab can show only its own isolated Wolfpack window. It never requests a desktop capture.
  const testPhone = lab && process.env.LB_LAB_PHONE === '1' && process.env.LB_PC === 'off'
  const screen = testPhone ? async () => {
    const w = front()
    if (!w) throw new Error('No window is open')
    const shot = await w.webContents.capturePage()
    return { type: 'image/png', data: shot.toPNG().toString('base64') }
  } : !lab && pc ? () => pc?.shot() : undefined
  phone = new PhoneAccess({
    store, cipher, loopback: lab, emit: (s) => emit('phone', s), tray: inTray, awake: stayAwake, asks: () => void bring(),
    page: () => (phonePage?.size ? phonePage : phonePage = pageFiles(join(__dirname, 'renderer'))),
    host: {
      engine, store, pc: lab ? 'Studio PC' : hostname(), version: app.getVersion(), defaults, folder: roomFolder, into, mark, limits: () => testPhone ? store.limits : limits.get(),
      picture: (path, wide) => { try { return picture(path, wide) } catch { return null } },
      ...(screen ? { screen: () => (store.settings.pc?.on !== false ? screen() : undefined) } : {}),
    },
  })
  wirePhone(h, phone)
  if (canvas) wireCanvas(h, canvas, () => BrowserWindow.getFocusedWindow() ?? undefined)
  wireBox(h, { folder: (room) => store.room(room)?.workspace, engine: () => engine })
  // Git in the room (electron/git.ts, electron/copies.ts): the person's own git, no shell, and
  // every folder comes from a room here, never from a path the window made up.
  const folderOf = (id: string) => { const ws = store.room(id)?.workspace; if (!ws) throw new Error('That room is gone'); return ws }
  wireFiles(h, folderOf)
  const live = (id: string) => (line: string) => emit('git:live', { room: id, line })
  // The terminal drawer and the project's buttons (electron/terminal.ts, electron/runs.ts). Output goes
  // to the window that holds a tab, never to the phone; the lab starts shells without profile scripts.
  const tell = (channel: string, value: unknown, to?: number) => { for (const w of wins) if (!w.isDestroyed() && (to === undefined || w.webContents.id === to)) w.webContents.send(channel, value) }
  terminals = new Terminals({ emit: tell, path: loginPath, bare: lab })
  runs = new Runs(terminals, (c, v) => tell(c, v))
  wireTerminal(hw, h, terminals, runs, folderOf)
  h('term:link', (url: string) => { if (typeof url === 'string' && /^https:\/\//.test(url)) void shell.openExternal(url) })
  h('git:status', (id: string) => gitStatus(folderOf(id)))
  h('git:folder', (path: string) => gitStatus(typeof path === 'string' ? path : ''))
  h('git:init', async (id: string) => { const ws = folderOf(id); await gitInit(ws); return gitStatus(ws) })
  h('git:diff', (id: string, path: string) => gitDiff(folderOf(id), String(path ?? '')))
  h('git:discard', (id: string, path: string) => gitDiscard(folderOf(id), String(path ?? '')))
  h('git:branch', (id: string, name: string) => gitBranch(folderOf(id), String(name ?? '')))
  h('git:stop', (id: string) => stopGit(folderOf(id)).then(() => true))
  h('git:commit', (id: string, raw: { files?: string[]; message?: string; push?: boolean; branch?: string }) => gitCommit(folderOf(id), {
    files: Array.isArray(raw?.files) ? raw.files.map(String).slice(0, 2000) : [],
    message: String(raw?.message ?? '').slice(0, 4000),
    push: raw?.push === true,
    branch: typeof raw?.branch === 'string' && raw.branch.trim() ? raw.branch : undefined,
  }, live(id)))
  h('git:push', (id: string) => gitPush(folderOf(id), live(id)))
  h('git:pull', (id: string) => gitPull(folderOf(id), live(id)))
  h('git:pr', async (id: string) => { const r = await gitPr(folderOf(id)); if (r.ok && r.url && /^https:\/\//.test(r.url)) void shell.openExternal(r.url); return r })
  h('git:draftmsg', async (id: string, files?: string[]) => {
    const ws = folderOf(id)
    const s = await gitStatus(ws)
    const wanted = Array.isArray(files) ? new Set(files.map(String)) : null
    const chosen = s.files.filter((f) => (wanted ? wanted.has(f.path) : !f.secret))
    if (!chosen.length) return { message: '', by: 'fallback' }
    const summary = chosen.map((f) => `${f.status} ${f.from ? `${f.from} -> ` : ''}${f.path} (+${f.added} -${f.removed})`).join('\n')
    let patch = ''
    for (const f of chosen) {
      if (patch.length >= 40000) break
      try { patch += `\n${(await gitDiff(ws, f.path)).patch}` } catch {}
    }
    // The draft comes from an agent of the room out of sight; what it cannot write falls back to
    // a plain sentence from the file names, here, so the sheet is never left waiting.
    try {
      const message = neatMessage(await engine.commitMessage(id, summary, patch.slice(0, 40000)))
      if (message) return { message, by: 'agent' }
    } catch {}
    return { message: fallbackMessage(chosen), by: 'fallback' }
  })
  h('git:draft', (id: string, text: string) => { engine.draftText(id, String(text ?? '')); return true })
  h('git:install', async (id: string) => {
    const meta = store.room(id)
    if (!meta?.copy) throw new Error('This room is not in its own copy')
    const found = installFor(readdirSync(meta.workspace))
    if (!found) return false
    const line = process.platform === 'win32'
      ? `Set-Location -LiteralPath '${meta.workspace.replace(/'/g, "''")}'; ${found.argv.join(' ')}`
      : `cd '${meta.workspace.replace(/'/g, "'\\''")}' && ${found.argv.join(' ')}`
    await terminal('Install packages', line, await loginEnv(), true)
    return true
  })
  h('git:bringback', async (id: string) => {
    const meta = store.room(id)
    if (!meta?.copy) throw new Error('This room is not in its own copy')
    const r = await bringBack(meta.copy, live(id))
    if (r.ok) {
      engine.setWorkspace(id, r.source)
      store.update(id, (m) => { m.copy = undefined })
      emit('room:meta', store.room(id))
    }
    return r
  })
  h('git:owncopy', async (id: string, raw?: { carry?: boolean }) => {
    const meta = store.room(id)
    if (!meta) throw new Error('That room is gone')
    if (meta.copy) throw new Error('This room is already in its own copy')
    const made = await makeCopy({ source: meta.workspace, root: workspace(), name: meta.name, carry: raw?.carry === true })
    const info: CopyInfo = { source: made.source, path: made.path, branch: made.branch, base: made.base, at: made.at, ...(made.install ? { install: made.install } : {}) }
    store.update(id, (m) => { m.copy = info })
    engine.setWorkspace(id, made.path)
    emit('room:meta', store.room(id))
    return { ...info, carried: made.carried, skipped: made.skipped }
  })
  h('git:copycheck', async (id: string) => {
    const meta = store.room(id)
    if (!meta?.copy) return { copy: false, clean: true, files: [] as string[] }
    return { ...(await checkCopy(meta.copy)), path: meta.copy.path, busy: engine.summaries().find((r) => r.id === id)?.busy ?? false, ahead: await copyAhead(meta.copy) }
  })
  h('git:copyremove', async (id: string) => {
    const meta = store.room(id)
    if (!meta?.copy) throw new Error('This room is not in its own copy')
    if (engine.summaries().find((r) => r.id === id)?.busy) throw new Error('An agent is still working in this copy. Delete the room when it is done')
    return removeCopy(meta.copy)
  })
  // The sizes of every picture in a room at once, so it opens with their places already kept.
  h('file:sizes', (paths: string[]) => (Array.isArray(paths) ? paths : []).slice(0, 600).map((p) => shapeOf(String(p))))
  // Where a video, a moving picture or a 3D model is loaded from.
  h('file:media', (path: string) => { try { return served.at(path) } catch { return null } })
  h('file:show', (path: string) => {
    if (typeof path !== 'string' || !existsSync(path)) return false
    shell.showItemInFolder(path)
    return true
  })
  hw('file:saveas', async (win, path: string) => {
    if (typeof path !== 'string' || !isShown(path) || !existsSync(path)) return null
    const ext = extname(path).slice(1)
    const r = await dialog.showSaveDialog(win, { title: 'Save a copy', defaultPath: join(app.getPath('downloads'), basename(path)), filters: [{ name: isVideo(path) ? 'Video' : isModel(path) ? '3D model' : 'Image', extensions: [ext] }] })
    if (r.canceled || !r.filePath) return null
    if (resolve(r.filePath) !== resolve(path)) copyFileSync(path, r.filePath)
    return r.filePath
  })
  h('theme', (dark: boolean) => {
    if (process.platform === 'win32') for (const w of wins) w.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#f2f0ea' : '#0d0d0c', height: 52 })
  })
}

catchErrors()

function into(room: string, files: string[]) {
  return placeAttachments(store.room(room)?.workspace, store.dir, files)
}

// One Wolfpack per profile: two would write the same rooms and settings over each other. The one
// that is running does the work of a second: on a Mac a second launch can only be asked for on
// purpose (open -n), so it gets a window of its own. Elsewhere a second launch is what clicking
// the icon again does, so it brings the window forward, unless it was started with --new-window.
const first = app.requestSingleInstanceLock()
if (first) hold(app.getPath('userData'))
else {
  // Without a word it would look as if Wolfpack only ever opened the old app.
  if (heldByFormer(app.getPath('userData'))) dialog.showErrorBox(`${FORMER} is still open`, `Wolfpack works in the same rooms as ${FORMER}, so only one of the two can be open. Quit ${FORMER}, also next to the clock if it is there, then open Wolfpack again.`)
  app.quit()
}
app.on('second-instance', (_e, argv) => {
  if (!store) return
  const w = front()
  if (!w || mac || argv.includes('--new-window')) return void raise(createWindow())
  raise(w)
})

app.whenReady().then(async () => {
  if (!first) return
  workshop = new Workshop({
    version: app.getVersion(), out: __dirname, data: app.getPath('userData'), mine, emit: (s) => emit('workshop', s),
    trial: (dir, profile, log) => spawn(process.env.APPIMAGE || process.execPath, app.isPackaged ? [] : [join(__dirname, 'start.cjs')], {
      env: { ...process.env, WOLFPACK_TRIAL: dir, WOLFPACK_USER_DATA: profile }, stdio: ['ignore', log, log], windowsHide: true,
    }),
    again: () => {
      // An update that waits for the app to close would replace its files under the new one's feet.
      if (updates?.state.state === 'ready') return updates.install()
      exit.settle()
      app.relaunch({ args: process.argv.slice(1).filter((a) => a !== STANDARD), ...(process.env.APPIMAGE && { execPath: process.env.APPIMAGE }) })
      app.quit()
    },
  })
  // The Wolfpack folder exists from the first launch, so the first room has somewhere to go.
  try { mkdirSync(workspace(), { recursive: true }) } catch {}
  protocol.handle(SCHEME, (req) => served.serve(req))
  store = new Store(join(app.getPath('userData'), 'data'), cipher, workspace())
  store.keep((id) => [...showing.values()].includes(id))
  errorLog = new ErrorLog(logFile(app.getPath('userData')))
  logTo(errorLog)
  drafts = new Drafts(join(store.dir, 'drafts.json'))
  // A new version since the last run is told once, on Home. The first run ever has nothing to compare with.
  const was = store.settings.seenVersion
  if (was && was !== app.getVersion() && newer(app.getVersion(), was)) cameFrom = was
  // Damaged settings were set aside as the store read them. One that could not be is not written
  // over, and that must not keep the app from opening.
  if (was !== app.getVersion()) try { store.saveSettings({ seenVersion: app.getVersion() }) } catch (e) { logError('main', e) }
  const hands = new Hands()
  await Promise.all([store.indexRooms(), hands.start().catch(() => {})])
  browser = new Browser(() => (webHost && !webHost.isDestroyed() ? webHost : front()), emit)
  toolbox = new Toolbox(store, emit)
  const tools = (who: string, folder: string, access: Access, room: string) => [
    // The browser reaches the internet and signed in pages, so it waits for Auto or Full; Plan
    // only reads, and a connected tool can write anywhere.
    ...(store.settings.browser !== false && (access === 'workspace' || access === 'full') ? browser.tools(who, folder, room, access === 'workspace' ? (url) => engine.siteToAsk(room, url) : undefined) : []),
    ...(access === 'plan' ? [] : toolbox.tools()),
  ]
  limits = new Limits(store, (l) => { emit('limits', l); emit('ledger', engine.ledger()); engine.recoverResumes() }, () => {
    // Signed in to another account in a terminal: which logins are the same is looked at again.
    const stamp = loginStamp(store.settings.accounts ?? [])
    if (stamps !== undefined && stamps !== stamp) void engine.refresh().catch(() => {})
    stamps = stamp
    return engine.agents.filter((a) => a.found && a.via === 'cli').map((a) => a.id)
  }, (id) => engine.refilled(id))
  // Agents on this PC. Windows only, for now.
  if (process.platform === 'win32' && process.env.LB_PC !== 'off') {
    pc = new Pc(new Windows(), new Glow(() => [...wins]), {
      settings: () => store.settings.pc, stop: (room) => engine.stop(room), pid: process.pid,
      always: () => { store.saveSettings({ pc: { ...store.settings.pc, on: true } }); emit('settings', store.settings) },
    })
  }
  skillhub = new SkillHub({
    data: store.dir, trash: (path) => shell.trashItem(path), claude: () => mainHome('claude'),
    agents: () => engine.agents.filter((a) => a.found && a.via === 'cli').map((a) => kindOf(a.id)),
  })
  canvas = makeCanvas(store.dir, __dirname, emit)
  sandbox = new Sandbox(() => readFileSync(join(__dirname, 'sandboxpage.js'), 'utf8'))
  engine = new Engine(store, { emit, notify, looking, packs, tools, scripts: sandbox, pc, canvas: { tools: (by, readOnly) => canvas!.tools(by, readOnly), mark: (r, e) => canvas!.mark(r, e), fork: (a, b, n) => canvas!.fork(a, b, n), remove: (r) => canvas!.remove(r), back: (r, e) => canvas!.back(r, e) }, skills: skillhub, turned: (who, u) => limits.turned(who, u), flow: (f) => flows?.put(f), paired: (id) => !!phone?.knows(id) }, hands, new Snapshots(join(app.getPath('userData'), 'checkpoints')))
  listenPlan((id, windows) => limits.heard(engine.canon(id), windows))
  flows = new Flows(store, engine, { emit, notify })
  // A build of the person's own is not an install of Wolfpack.
  count = new Count(store)
  if (!mine) count.start()
  models = new NewModels({
    // Where hundreds are offered, a paid model is news only to someone who allows paid ones there.
    dir: join(store.dir, 'models'), many: (id) => (sellsMany(id) ? (store.settings.paid?.[id] ? 'all' : true) : false), tell: (l) => emit('models:new', l),
    agents: () => engine.agents.filter((a) => a.ready && fromOutside(a.id) && !store.settings.disabled.includes(a.id)),
    list: (id, folder) => listedFor(id, store.keys(), folder),
    on: () => store.settings.newModels !== false && process.env.LB_NEW_MODELS !== 'off',
  })
  remote = new Remote(store, engine, { emit, defaults, screen: () => (pc && store.settings.pc?.on !== false ? pc.shot() : undefined) })
  wire()
  const icon = join(__dirname, '../build/icon-1024.png')
  if (mac && existsSync(icon)) app.dock?.setIcon(icon)
  useConnectors(store.settings.connectors)
  useAccountList()
  useAntigravity(store.settings.antigravity)
  signins = new SignIns((s) => emit('signin', s), (url) => { if (/^https:\/\//.test(url)) shell.openExternal(url) }, async (id) => {
    // Signed in to Google for it: that is what it runs on from here.
    if (id === 'antigravity') { store.saveSettings({ antigravity: 'login' }); useAntigravity('login'); emit('settings', store.settings) }
    await engine.refresh()
    limits.poll(engine.canon(id), true)
  })
  useEndpoints()
  menus()
  createWindow()
  if (trial) return
  updates = new Updates(store, emit)
  updates.start()
  flush(store.dir).catch(() => {})
  engine.sweep()
  await engine.refresh()
  recount(store, engine.agents).then((n) => { if (n) emit('ledger', engine.ledger()) }, () => {})
  engine.recoverResumes()
  engine.recoverCuts()
  engine.recoverLaters()
  taskbar.rooms(engine.summaries())
  limits.start()
  models.start()
  flows.start()
  remote.start()
  phone?.start().catch((e: Error) => logError('main', e))
  toolbox.startAll()
})
app.on('before-quit', (e) => {
  if (closing?.quit(e)) return
  if (farewell.size) { e.preventDefault(); void farewell.finishAll().finally(() => app.quit()); return }
  leaving = true; drafts?.flush(); terminals?.stopAll(); awake.stop(); phone?.stop(); signins?.stopAll(); workshop?.stop(); engine?.stopAll(); limits?.stop(); models?.stop(); flows?.stop(); remote?.stop(); pc?.stop(); canvas?.stop(); sandbox?.stop(); toolbox?.stopAll(); store?.flush()
})
app.on('will-quit', finishStops)
app.on('window-all-closed', () => {
  if (mac) return
  if (!exit.stays()) return app.quit()
  if (store.settings.phone?.told || !Notification.isSupported()) return
  store.saveSettings({ phone: { ...store.settings.phone!, told: true } })
  const n = new Notification({ title: 'Wolfpack stays open for your phone', body: 'Quit it from its icon next to the clock.' })
  n.on('click', () => void bring())
  n.show()
})
app.on('activate', () => { if (!wins.size && store) createWindow() })
