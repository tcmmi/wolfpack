// Turns HTML and SVG into picture files, in a second hidden window of the lab. The ground is clear,
// so a picture brings its own, and the page has nothing on it but what it is given.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, root } from './isolated.mjs'

// The face of the app's commands and labels, inside the file, as a picture may load nothing.
export const MONO = `@font-face{font-family:"IBM Plex Mono";src:url(data:font/woff2;base64,${readFileSync(join(root, 'node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2')).toString('base64')}) format("woff2")}`

export async function studio() {
  const lab = await launch()
  const opened = lab.app.waitForEvent('window', { timeout: 10000 })
  await lab.app.evaluate(({ BrowserWindow }) => {
    const win = new BrowserWindow({ show: false, frame: false, width: 1200, height: 800, webPreferences: { partition: 'studio', sandbox: true, contextIsolation: true, nodeIntegration: false } })
    void win.loadURL('about:blank')
  })
  const page = await opened
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const cdp = await page.context().newCDPSession(page)
  // type is png, or webp with a quality from 1 to 100.
  const picture = async (width, height, html, { scale = 1, type = 'png', quality } = {}) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${MONO}*{box-sizing:border-box;margin:0;padding:0}html,body{width:${width}px;height:${height}px;overflow:hidden;background:none}svg{display:block}</style>${html}`)
    await page.evaluate(async () => {
      await document.fonts.load('20px "IBM Plex Mono"')
      await document.fonts.ready
      await Promise.all([...document.images].map((i) => i.decode()))
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
    const { data } = await cdp.send('Page.captureScreenshot', { format: type, ...(quality ? { quality } : {}), clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: true })
    return Buffer.from(data, 'base64')
  }
  return { page, cdp, picture, close: lab.close }
}
