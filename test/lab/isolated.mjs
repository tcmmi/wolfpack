import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { fakeBins, testEnv } from './environment.mjs'

export const root = fileURLToPath(new URL('../..', import.meta.url))
export const output = join(root, 'test', 'shots', 'redesign')
export const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export function fixture({ agents = [], settings = {}, script, scale = 1 } = {}) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'wolfpack-lab-')))
  const dir = (...parts) => { const p = join(temp, ...parts); mkdirSync(p, { recursive: true }); return p }
  const profile = dir('profile'), work = dir('Studio projects'), data = dir('profile', 'data')
  const rooms = dir('profile', 'data', 'rooms')
  const write = (filename, obj) => {
    mkdirSync(dirname(filename), { recursive: true })
    writeFileSync(filename, typeof obj === 'string' ? obj : JSON.stringify(obj))
  }
  write(join(data, 'settings.json'), { ...settings, count: false, planLimits: false, notify: false })
  const env = testEnv(temp)
  if (agents.length) env.WOLFPACK_PATH = fakeBins(dir('bin'), agents)
  if (script) env.FAKE_SCRIPT = script
  env.FAKE_LOG = join(temp, 'calls.jsonl')
  env.FAKE_MODELS = join(temp, 'models.json')
  env.LB_WORKSPACE = work
  env.LB_LAB_PROFILE = profile
  return { temp, dir, profile, work, data, rooms, env, write, scale }
}

export async function launch(f = fixture()) {
  const { profile, env, scale } = f
  if (f.baseline) env.LB_LAB_BASELINE = '1'
  assert.ok(/^wolfpack-lab-[\w-]+[\\/]profile$/.test(relative(realpathSync(tmpdir()), profile)))
  for (const key of Object.keys(env)) assert.doesNotMatch(key, /^WOLFPACK_(USER_DATA|STANDARD|WORKSHOP)$/i)
  const start = performance.now()
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [join(root, 'test', 'lab', 'host.cjs'), '--user-data-dir=' + profile,
      '--disable-background-networking', '--disable-component-update', '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
      '--disable-features=CalculateNativeWinOcclusion', '--force-device-scale-factor=' + scale, ...(f.args ?? [])],
    cwd: root, env, timeout: 30000,
  })
  // Held on to, as Playwright no longer knows it once the app has closed by itself.
  const child = app.process()
  const close = async () => {
    if (child.exitCode != null) return
    const timeout = setTimeout(() => { if (child.pid && child.exitCode == null) child.kill() }, 10000)
    try { await app.close() } finally { clearTimeout(timeout) }
  }
  try {
    const page = await app.firstWindow({ timeout: 18000 })
    const verify = async () => {
      const actual = await app.evaluate(({ app, BrowserWindow }) => ({
        profile: app.getPath('userData'), pid: process.pid, parent: process.ppid,
        windows: BrowserWindow.getAllWindows().map(w => ({ id: w.id, visible: w.isVisible(), opacity: w.getOpacity(), x: w.getBounds().x, focusable: w.isFocusable(), focused: w.isFocused() })),
        guard: globalThis.lab?.verified,
      }))
      assert.equal(realpathSync(actual.profile), profile)
      // Playwright may start the Windows executable through a launcher process.
      assert.ok([actual.pid, actual.parent].includes(app.process().pid), JSON.stringify(actual))
      assert.ok(actual.guard && actual.windows.length && actual.windows.every(w => !w.focusable && !w.focused && (!w.visible || (w.opacity === 0 && w.x < -10000))), JSON.stringify(actual))
      return actual
    }
    const proof = await verify()
    console.log('Isolated Electron', JSON.stringify(proof))
    page.setDefaultTimeout(5000)
    const errors = []
    await page.addInitScript(() => {
      let text = ''
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async t => { text = t }, readText: async () => text, write: async () => {}, read: async () => [],
      } })
    })
    page.on('pageerror', e => { errors.push(String(e)); console.error('Renderer', e.message) })
    const size = async (width, height, zoom = 1) => {
      await app.evaluate(({ BrowserWindow }, { width, height, zoom }) => {
        const win = BrowserWindow.getAllWindows().at(-1)
        win.webContents.setZoomFactor(1)
        if (process.platform === 'win32') {
          // The hidden title bar adds the DWM resize border back to the viewport.
          // Measure the actual content, also at high scaling.
          win.setMinimumSize(900, 600)
          win.setSize(width, height)
          const {width:cw, height:ch} = win.contentView.getBounds()
          if (cw !== width || ch !== height) win.setSize(2 * width - cw, 2 * height - ch)
        }
        else win.setContentSize(width, height)
        win.webContents.setZoomFactor(zoom)
      }, { width, height, zoom })
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    }
    return { ...f, app, child, page, errors, close, verify, size, start }
  } catch (e) { await close(); throw e }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { page, close, size } = await launch()
  try {
    await size(1280, 800)
    await page.waitForSelector('#root > *')
    console.log(await page.evaluate(() => [innerWidth, innerHeight, document.body.innerText.slice(0, 300)]))
    await page.screenshot({ path: join(output, 'smoke.png') })
  } finally { await close() }
}
