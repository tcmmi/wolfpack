// A second, sandboxed window of the isolated app. It has its own in-memory browser store,
// no preload and only the loopback port of this lab's server.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { contrast } from './contrast.mjs'
import { output } from './isolated.mjs'
import { settle } from './navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const sizes = [[390, 844], [360, 640], [1024, 768]]
const looks = ['dark', 'light']
const root = join(output, 'peek/phone')

export async function handset(lab, base) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
  const pending = lab.app.waitForEvent('window', { timeout: 10000 })
  await lab.app.evaluate(({ BrowserWindow }, port) => {
    if (!global.lab?.verified || process.env.WOLFPACK_PHONE_LOOPBACK !== '1' || process.env.LB_PC !== 'off') throw Error('A phone probe needs the offline lab')
    global.lab.ports.push(port)
    const w = new BrowserWindow({
      show: false, frame: false, width: 390, height: 844,
      webPreferences: { partition: 'phone', sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36')
    void w.loadURL('about:blank')
  }, Number(new URL(base).port))
  const p = await pending
  assert.equal((await lab.verify()).windows.length, 2)
  p.setDefaultTimeout(10000)
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  p.on('request', r => {
    if (!r.url().startsWith(base + '/') && !/^(?:blob|data|about):/.test(r.url())) errors.push('The phone tried to leave the lab')
  })
  // The page supplies a small stand-in for shared text controls. No desktop bridge exists
  // before the script runs or becomes available through that stand-in.
  await p.addInitScript(() => { window.hadPreload = !!window.lb || typeof require !== 'undefined' })
  const visit = async url => {
    assert.ok(url.startsWith(base + '/'))
    await p.goto('about:blank')
    // Keep invite secrets and keys out of a navigation error's log.
    await p.evaluate(url => location.replace(url), url)
    await p.waitForSelector('#root > *')
    assert.ok(await p.evaluate(async () => !window.hadPreload && !(await window.lb?.call('env')) && !location.hash))
  }
  const session = await p.context().newCDPSession(p)
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  const size = async ([width, height]) => {
    await session.send('Emulation.setDeviceMetricsOverride', { width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 1, mobile: true })
  }
  await size(sizes[0])

  // PHONE_ONLY=390-dark walks the same flow with just one set of pictures.
  const only = process.env.PHONE_ONLY
  const combinations = sizes.flatMap(d => looks.map(mode => ({ d, mode, label: d[0] + '-' + mode }))).filter(v => !only || v.label === only)
  assert.ok(combinations.length, 'Use PHONE_ONLY=390-dark, 360-light or another size and look')
  const seen = {}
  const faults = []
  const take = async (page, id, label, scope, dims) => {
    await settle(page, 0)
    const dir = join(root, label)
    mkdirSync(dir, { recursive: true })
    const png = await page.screenshot({ path: join(dir, id + '.png'), animations: 'disabled' })
    if (dims) assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], dims, 'The picture is the whole viewport')
    if (!await page.evaluate(() => !!window.axe)) await page.evaluate(axe + '\n;void 0')
    const result = await page.evaluate(check, { scope, dims })
    if (dims) {
      const colors = await page.evaluate(contrast)
      result.minimum = colors.min
      for (const c of colors.issues) if (!c.disabled) result.problems.push(c.selector + ' contrast ' + c.ratio)
    }
    const key = label + '/' + id
    seen[key] = result
    if (result.problems.length) {
      const bad = key + ' ' + [...new Set(result.problems)].slice(0, 10).join(', ')
      faults.push(bad)
      console.error(bad)
    }
    return png
  }

  const shot = async id => {
    for (const { d, mode, label } of combinations) {
      await size(d)
      await p.emulateMedia({ colorScheme: mode, reducedMotion: 'reduce' })
      await p.waitForFunction(mode => document.documentElement.dataset.theme === mode, mode)
      await take(p, id, label, null, d)
    }
    await size(combinations[0].d)
    await settle(p, 0)
    console.log('phone', id, combinations.length)
  }
  const desktop = async (id, scope) => {
    const images = []
    for (const mode of looks) {
      // The same change of appearance the window hears when switched in another window.
      await lab.page.evaluate(mode => {
        localStorage.setItem('lb.theme', JSON.stringify(mode))
        dispatchEvent(new StorageEvent('storage', { key: 'lb.theme' }))
      }, mode)
      await lab.page.waitForFunction(mode => document.documentElement.dataset.theme === mode, mode)
      images.push(await take(lab.page, id, 'desktop-' + mode, scope))
    }
    return images
  }
  const finish = () => {
    writeFileSync(join(root, 'checks.json'), JSON.stringify(seen, null, 2))
    assert.deepEqual([...lab.errors, ...errors], [], 'No renderer errors or outside requests')
    assert.deepEqual(faults, [], 'Each active view meets the layout and accessibility checks')
    console.log('phone ok,', Object.keys(seen).length, 'pictures')
  }
  return { p, session, visit, shot, desktop, finish }
}

// Run in the real renderer. A command or a patch may scroll locally. A page may not.
async function check({ scope, dims }) {
  const box = scope ? document.querySelector(scope) : document.querySelector('[role=dialog],.arrive,.screens:not([inert])')
  const problems = []
  if (!box) throw Error('No active surface to measure')
  const audit = await window.axe.run(box, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    resultTypes: ['violations'],
  })
  for (const issue of audit.violations) {
    for (const node of issue.nodes.slice(0, 3)) problems.push(issue.id + ' ' + node.target.join(' ') + ' ' + node.failureSummary)
  }
  if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight + 1) problems.push('The page scrolls')
  if (dims && (innerWidth !== dims[0] || innerHeight !== dims[1] || !navigator.maxTouchPoints)) problems.push('Incorrect phone viewport or no touch')
  let controls = 0
  for (const el of [box, ...box.querySelectorAll('*')]) {
    if (el.closest('[inert], .sr, svg, [hidden]') || !el.checkVisibility({ visibilityProperty: true })) continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const name = el.localName + (el.classList.length ? '.' + [...el.classList].join('.') : '')
    const css = getComputedStyle(el)
    if (dims && el.matches('button, input, textarea, select, a[href], [role=button]')) {
      controls++
      if (r.height < 43.9 || r.width < 43.9) problems.push(name + ' target ' + Math.round(r.width) + 'x' + Math.round(r.height))
      if (el.matches('input, textarea, select') && parseFloat(css.fontSize) < 16) problems.push(name + ' text ' + css.fontSize)
    }
    if (el.closest('.lines, .rich pre, .clamped') !== null && !el.matches('.lines, .rich pre, .clamped')) continue
    if (r.left < -1 || r.right > innerWidth + 1) problems.push(name + ' outside the viewport')
    if (!['auto', 'scroll'].includes(css.overflowX) && css.display !== 'inline' && css.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1) problems.push(name + ' clipped by ' + (el.scrollWidth - el.clientWidth))
    if (el.matches('.topbar, .box, .needacts, .foot, .leaf > header, .leaf > footer, .leaf, .phonesheet, .phoneask') && (r.top < -1 || r.bottom > innerHeight + 1) && !el.closest('.list')) problems.push(name + ' out of reach')
  }
  return { controls, problems }
}
