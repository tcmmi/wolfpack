import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { output, pause } from './isolated.mjs'

export async function settle(page, time = 75) {
  await page.evaluate(async () => {
    await document.fonts.ready
    for (const a of document.getAnimations()) {
      if (a.effect?.getTiming().iterations !== Infinity) try { a.finish() } catch {}
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  if (time) await pause(time)
}

export async function display(lab, mode, view = 'new', prefs = {}) {
  const { page, work } = lab
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: mode })
  await page.evaluate(options => {
    for (const [k,v] of Object.entries(options)) localStorage.setItem('lb.' + k, JSON.stringify(v))
    sessionStorage.removeItem('lb.libtab')
  }, { ready: view !== 'onboard', theme: mode, palette: 'wolfpack', workspace: work, panel: true, look: 'wolfpack',
    resume: typeof view === 'object' ? view : { name: view }, ...prefs })
  await page.reload()
  await page.waitForSelector(view === 'onboard' ? '.onboard' : '.app')
  if (!lab.bare && view === 'new') await page.waitForSelector('.composer textarea')
  await lab.verify()
  await settle(page)
}

export async function go(lab, name, extra = {}) {
  const { page } = lab
  const room = name.startsWith('room:')
  const view = room ? { name: 'room', id: name.slice(5) } : { name, ...extra }
  await page.evaluate(view => window.dispatchEvent(new CustomEvent('lb:go', { detail: view })), view)
  if (room && view.id !== 'absent') await page.waitForSelector('.room .composer')
  await settle(page)
}

// Every box that scrolls sideways, named with what sticks out furthest: the innermost element that
// reaches furthest past its right edge, outside any box in between that clips or scrolls by itself.
// The root never scrolls (the body hides its overflow), so a row too wide for a small window shows
// up only here, as a bar under the page. Code and terminals scroll sideways by design.
export const sideways = (page, allowed = 'pre, code, .xterm, [role=application]') => page.evaluate((allowed) => {
  const name = (e) => e.tagName.toLowerCase() + [...e.classList].map((c) => '.' + c).join('')
  const out = []
  for (const el of [document.scrollingElement, ...document.querySelectorAll('body *')]) {
    if (!el || el.scrollWidth <= el.clientWidth + 1 || el.closest(allowed) || !el.getClientRects().length) continue
    const o = getComputedStyle(el).overflowX
    if (el !== document.scrollingElement && o !== 'auto' && o !== 'scroll') continue
    const edge = el === document.scrollingElement ? innerWidth : el.getBoundingClientRect().left + el.clientLeft + el.clientWidth
    const free = (d) => { for (let a = d.parentElement; a && a !== el; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return false; return true }
    let at = el, most = edge + 1
    for (const d of el.querySelectorAll('*')) {
      if (!d.getClientRects().length) continue
      const right = d.getBoundingClientRect().right
      if (right >= most - 0.5 && free(d)) { at = d; most = Math.max(most, right) }
    }
    const text = (at.innerText || at.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40)
    out.push(`${name(el)} scrolls ${el.scrollWidth - el.clientWidth}px sideways: ${at === el ? 'its own content' : name(at)}${text ? ` "${text}"` : ''}`)
  }
  return out
}, allowed)

export const emit = (lab, channel, value) => lab.app.evaluate(({ BrowserWindow }, { channel, value }) => {
  BrowserWindow.getAllWindows().at(-1).webContents.send(channel, value)
}, { channel, value })

export async function controls(page, scope = '.sheet') {
  return page.evaluate(scope => Array.from(document.querySelectorAll(scope)).flatMap(p =>
    [...p.querySelectorAll('button, input, select, textarea, [role=button], [role=tab], [role=switch]')].filter(el => el.getClientRects().length)
      .map(el => [el.tagName.toLowerCase(), el.className, el.getAttribute('aria-label') || el.title || el.placeholder || el.innerText?.trim().replace(/\s+/g,' ').slice(0, 60)].filter(Boolean).join(' '))), scope)
}

export function records(lab, phase, mode) {
  const { page } = lab
  const dir = join(output, phase, mode)
  mkdirSync(dir, { recursive: true })
  const log = { shots: {}, errors: [], renderer: lab.errors }
  const save = () => writeFileSync(join(dir, 'index.json'), JSON.stringify(log, null, 2))
  const shot = async (id, ms = 65) => {
    await settle(page, ms)
    const metrics = await page.evaluate(() => {
      const bad = [], clips = []
      const text = el => (el.getAttribute('aria-label') || el.innerText || el.title || el.className || '').toString().slice(0, 50)
      for (const el of document.querySelectorAll('button, input, textarea, select, a, [tabindex], h1, h2, p, pre, table, .composer, .room, .page, .column, .panel, .app, .sheet, .cbar, .sidebar, .menu, [role=dialog]')) {
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || getComputedStyle(el).visibility === 'hidden') continue
        if (r.x < -2 || r.right > innerWidth + 2) bad.push([el.className || el.tagName, text(el), Math.round(r.x), Math.round(r.right)])
        // An application area such as the canvas shows a part of what it holds by design, and pans to the rest.
        if (el.scrollWidth > el.clientWidth + 3 && !['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.getAttribute('role') !== 'application') clips.push([el.className || el.tagName, text(el), el.scrollWidth - el.clientWidth])
      }
      return { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, palette: localStorage.getItem('lb.palette'), theme: localStorage.getItem('lb.theme'), bad, clips, title: document.querySelector('.sheet h1, .obpage h1')?.innerText }
    })
    if (metrics.dpr !== 1 || id.startsWith('browser-')) {
      // Playwright's emulated viewport clip omits part of the window at native zoom.
      const window = await lab.app.browserWindow(page)
      try {
        const { frame, tab } = await window.evaluate(async w => {
          const frame = (await w.capturePage(undefined,{stayHidden:true})).toDataURL()
          const view = w.contentView.children.find(v => v.webContents?.getURL()?.startsWith('http://127.0.0.1:') && v.getVisible())
          // The native WebContentsView draws in a separate layer. Record it at its
          // measured screen coordinates. Keep the two captures for inspection too.
          if (!view) return { frame }
          const image = (await view.webContents.capturePage()).toDataURL()
          return {frame,tab:{image,bounds:view.getBounds()}}
        })
        let url = frame
        if(tab) {
          const layers = join(dir,'layers')
          mkdirSync(layers,{recursive:true})
          for(const [name,data] of Object.entries({frame,tab:tab.image})) writeFileSync(join(layers,id+'-'+name+'.png'),Buffer.from(data.split(',')[1],'base64'))
          metrics.tab = tab.bounds
          url = await page.evaluate(async ({frame,tab})=>{
            const base = new Image(), overlay = new Image(), c=document.createElement('canvas')
            base.src = frame
            overlay.src = tab.image
            await Promise.all([base.decode(),overlay.decode()])
            c.width = base.width
            c.height = base.height
            const ctx = c.getContext('2d')
            ctx.drawImage(base,0,0)
            const {x,y,width,height}=tab.bounds
            ctx.drawImage(overlay,x,y,width,height)
            return c.toDataURL()
          },{frame,tab})
        }
        const png = Buffer.from(url.split(',')[1],'base64')
        metrics.pixels = [png.readUInt32BE(16),png.readUInt32BE(20)]
        if (Math.abs(metrics.pixels[0] - metrics.w * metrics.dpr) > 3) throw Error('Capture width mismatch '+metrics.pixels)
        writeFileSync(join(dir,id+'.png'),png)
      } finally { await window.dispose() }
    } else await page.screenshot({ path: join(dir, id + '.png'), animations: 'disabled', timeout: 8000 })
    log.shots[id] = metrics
    save()
    console.log(mode, id, metrics.w, metrics.h, metrics.bad.length, metrics.clips.length)
  }
  const attempt = async (id, fn) => {
    try { await fn() } catch(e) {
      const err = [id, String(e).slice(0, 550)]
      log.errors.push(err)
      console.error(...err)
      save()
      await page.screenshot({ path: join(dir, '_failed-' + id + '.png') }).catch(() => {})
      await page.keyboard.press('Escape').catch(() => {})
    }
  }
  return { dir, shot, attempt, save, log }
}
