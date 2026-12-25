// Loaded only by the lab. Keep the actual built main, preload, sandbox and renderer.
const { app, shell, dialog, clipboard, Notification, ipcMain } = require('electron')
const { realpathSync, rmSync, writeFileSync } = require('node:fs')
const { join, basename } = require('node:path')
const { tmpdir } = require('node:os')
const expected = process.env.LB_LAB_PROFILE
if (!expected || !/^wolfpack-lab-[\w-]+$/.test(basename(realpathSync(tmpdir()))) ||
    expected !== join(realpathSync(tmpdir()), 'profile') ||
    realpathSync(app.getPath('userData')) !== expected ||
    Object.keys(process.env).some(k => /^WOLFPACK_(USER_DATA|STANDARD|WORKSHOP)$/i.test(k))) {
  console.error('Refusing to start outside the isolated lab profile')
  app.exit(1)
} else {
  const lab = global.lab = { verified: true, dialogs: [], clipboard: {}, requests: [], ports: [], delays: {}, blocked: [] }
  // A phone can only knock from this computer, so no firewall asks the person about a test.
  process.env.WOLFPACK_PHONE_LOOPBACK = '1'
  const register = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (name, handler) => register(name, async (...args) => {
    if (/^(workshop:suggest|report|update:|remote:set|agents:install|accounts:terminal)/.test(name) || (/^workshop:/.test(name) && process.env.LB_LAB_WORKSHOP !== '1')) {
      lab.blocked.push(name)
      throw new Error('Unavailable in the offline test lab')
    }
    const delay = lab.delays[name]
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    return handler(...args)
  })
  // No focus, taskbar flash, clipboard writes, native dialogs, external opens or notifications.
  app.on('browser-window-created', (_, w) => {
    w.once('ready-to-show', () => { lab.readyMs ??= process.uptime() * 1000 })
    w.setFocusable(false)
    w.setSkipTaskbar(true)
    if (process.platform === 'win32') {
      // DWM throttles a hidden window to one frame per second. Submit frames off
      // screen, fully transparent and unable to receive mouse or keyboard focus.
      w.setIgnoreMouseEvents(true)
      w.setOpacity(0)
      w.setPosition(-30000, -30000)
      const render = w.showInactive.bind(w)
      w.once('ready-to-show', () => {
        if (!w.isFocusable() && w.getOpacity() === 0 && w.getBounds().x < -10000) render()
      })
    }
    w.webContents.setBackgroundThrottling(false)
    w.show = w.showInactive = w.focus = () => {}
  })
  Notification.isSupported = () => false
  // The next one is started by the test, which has to be able to look into it.
  app.relaunch = (options = {}) => writeFileSync(join(expected, 'relaunched.json'), JSON.stringify(options))
  shell.openExternal = shell.openPath = async () => ''
  shell.showItemInFolder = () => {}
  // Nothing of the lab ends up in the person's recycle bin.
  shell.trashItem = async path => { if (!realpathSync(path).startsWith(realpathSync(tmpdir()))) throw new Error('Outside the lab'); rmSync(path, { recursive: true, force: true }) }
  dialog.showOpenDialog = dialog.showSaveDialog = async () => lab.dialogs.shift() ?? { canceled: true, filePaths: [] }
  for (const type of ['Text', 'Image', 'HTML', 'Buffer']) {
    clipboard['write' + type] = value => { lab.clipboard[type] = value }
    clipboard['read' + type] = () => lab.clipboard[type] ?? ''
  }
  clipboard.write = async value => { lab.clipboard.items = value }
  clipboard.read = async () => lab.clipboard.items ?? []
  app.setPath('downloads', process.env.LB_WORKSPACE)
  const permitted = url => {
    const u = new URL(url)
    return ['file:', 'wolfpack-file:', 'data:', 'blob:', 'about:', 'devtools:', 'chrome:'].includes(u.protocol) ||
      (u.hostname === '127.0.0.1' && lab.ports.includes(Number(u.port)))
  }
  app.on('session-created', s => s.webRequest.onBeforeRequest((d, done) => done({ cancel: !permitted(d.url) })))
  const fetch = global.fetch
  global.fetch = async (input, ...args) => {
    const url = input.url || String(input)
    if (!permitted(url)) throw new Error('Offline lab')
    return fetch(input, ...args)
  }
  require(join(__dirname, process.env.LB_LAB_BASELINE === '1' ? '../shots/redesign/reference/out/main.cjs' : '../../out/start.cjs'))
}
