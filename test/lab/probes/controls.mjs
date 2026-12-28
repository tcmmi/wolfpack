// Every control in the app's own look. Walks the pages and sheets that have controls, in dark and
// light: Home, a room with its menu (also at 960 x 640) and Later, every Settings section with the
// theme editor and fine tune, the Agents sheets, Flows, the canvas inspector, Usage, Savings,
// Library, Workshop, the phone sheet, the leave question and the phone page with its mode, its name
// and a file on its way. It fails on a select, datalist, date or time field the browser draws, on
// any control whose font, corners, height or colours are not the app's, on a summary with the
// browser's triangle and on a scrollbar that is the system's. The picker is driven by its keys and
// read the way a screen reader reads it. Pictures of each family of controls, scrollbars included:
// test/shots/redesign/peek/controls/<mode>/.
// node test/lab/probe.mjs test/lab/probes/controls.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { output, pause } from '../isolated.mjs'
import { display, emit, go, settle } from '../navigate.mjs'
import { handset } from '../phone-window.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export function seed(f) {
  f.env.LB_LAB_PHONE = '1'
  f.env.LB_PC = 'off'
  // Grok lists more models than a picker holds, so its sheet has the field with suggestions.
  const many = Array.from({ length: 60 }, (_, i) => `  - grok-5-mini-${String(i + 1).padStart(2, '0')}`).join('\n')
  f.write(f.env.FAKE_MODELS, { grok: `Default model: grok-5\n\nAvailable models:\n  * grok-5 (default)\n  - grok-5-fast\n${many}` })
}

// Run in the window or on the phone: what the browser draws itself, and every control whose font,
// corners, height or colours are not the ones the app's own tokens give.
function audit() {
  const out = []
  const probe = document.createElement('i')
  probe.style.display = 'none'
  document.body.append(probe)
  const tone = (v) => { probe.style.color = ''; probe.style.color = v; return probe.style.color ? getComputedStyle(probe).color : null }
  const clear = (c) => /^rgba\(0, 0, 0, 0\)$|\/ 0\)$/.test(c)
  const cache = new Map()
  // The colours a control may wear: the tokens it inherits, also the ones a part of the app sets for itself.
  const allowed = (cs) => {
    const set = new Set(['rgba(0, 0, 0, 0)'])
    for (let i = 0; i < cs.length; i++) {
      const name = cs[i]
      if (!name.startsWith('--')) continue
      const raw = cs.getPropertyValue(name).trim()
      if (!/^(#|rgb|hsl|color|oklab|oklch|lab|lch|transparent|white|black)/i.test(raw)) continue
      if (!cache.has(raw)) cache.set(raw, tone(raw))
      if (cache.get(raw)) set.add(cache.get(raw))
    }
    return set
  }
  const fonts = new Set(['--sans', '--mono', '--title'].map((n) => { probe.style.fontFamily = `var(${n})`; return getComputedStyle(probe).fontFamily }))
  const RADII = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14]
  const HEIGHTS = [24, 26, 28, 30, 32, 34, 36, 38, 40, 44, 48, 52]
  const said = (el) => (el.getAttribute('aria-label') || el.placeholder || el.innerText || el.className || '').toString().trim().replace(/\s+/g, ' ').slice(0, 40)
  const what = (el) => `${el.tagName.toLowerCase()}${el.tagName === 'INPUT' ? '[' + el.type + ']' : ''}${el.getAttribute('role') ? '[' + el.getAttribute('role') + ']' : ''} "${said(el)}"`
  for (const el of document.querySelectorAll('select, datalist, input[list], input:is([type=date],[type=time],[type=datetime-local],[type=month],[type=week])')) out.push(`the browser's own ${what(el)}`)
  // The whole page, also what is scrolled out of sight: a control looks the same there.
  for (const el of document.querySelectorAll('button[role=combobox], input:not([type=hidden],[type=file]), textarea, [role=switch], summary, progress, [role=listbox], [role=option]')) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('[inert]')) continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const cs = getComputedStyle(el), ok = allowed(cs), name = what(el)
    const type = el.tagName === 'INPUT' ? el.type : ''
    const drawn = ['checkbox', 'radio', 'range', 'color'].includes(type)
    if (drawn && cs.appearance !== 'none') out.push(`${name}: drawn by the browser`)
    if (['number', 'search'].includes(type) && !['none', 'textfield'].includes(cs.appearance)) out.push(`${name}: the browser's ${type === 'number' ? 'spinners' : 'search look'}`)
    if (!drawn && el.tagName !== 'PROGRESS') {
      if (!fonts.has(cs.fontFamily)) out.push(`${name}: font ${cs.fontFamily}`)
      if (parseFloat(cs.fontSize) < 11) out.push(`${name}: ${cs.fontSize} text`)
      if (!ok.has(cs.color)) out.push(`${name}: text in ${cs.color}`)
    }
    if (!clear(cs.backgroundColor) && !ok.has(cs.backgroundColor)) out.push(`${name}: filled with ${cs.backgroundColor}`)
    const edges = cs.boxShadow === 'none' ? [] : cs.boxShadow.split(/,(?![^(]*\))/).filter((s) => /inset/.test(s)).map((s) => s.replace(/inset|-?[\d.]+px/g, '').trim())
    if (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') edges.push(cs.borderTopColor)
    for (const e of edges) if (!ok.has(tone(e))) out.push(`${name}: edge in ${e}`)
    // A control that stands as a box of its own: corners from the app's set, and a field one of its heights.
    const boxed = edges.length > 0 || !clear(cs.backgroundColor)
    const radius = parseFloat(cs.borderTopLeftRadius)
    if (boxed && !RADII.includes(Math.round(radius)) && Math.abs(radius - r.height / 2) > 1 && !(drawn && radius >= r.height / 2)) out.push(`${name}: corners of ${cs.borderTopLeftRadius}`)
    const line = el.matches('button[role=combobox], input:not([type=checkbox],[type=radio],[type=range],[type=color])')
    if (boxed && line && !HEIGHTS.includes(Math.round(r.height))) out.push(`${name}: ${Math.round(r.height)} px high`)
    if (type === 'checkbox' && Math.round(r.height) !== 16) out.push(`${name}: a ${Math.round(r.height)} px box`)
    if (el.tagName === 'SUMMARY' && cs.display === 'list-item' && cs.listStyleType !== 'none') out.push(`${name}: the browser's triangle`)
  }
  // Every box that scrolls has the app's thin bar or none. The system's is 15 px or more, and the
  // standard scrollbar properties would bring it back in place of the app's.
  const box = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el)
    if (!/auto|scroll/.test(cs.overflowX + cs.overflowY) || !el.checkVisibility()) continue
    const sides = cs.scrollbarGutter.includes('both-edges') ? 2 : 1
    const across = (el.offsetWidth - el.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)) / sides
    const down = el.offsetHeight - el.clientHeight - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth)
    if (el !== document.documentElement && el !== document.body && Math.max(across, down) > 10) out.push(`${box(el)}: the system's scrollbar, ${Math.round(Math.max(across, down))} px`)
    if (!['auto', 'none'].includes(cs.scrollbarWidth) || cs.scrollbarColor !== 'auto') out.push(`${box(el)}: scrollbar-width ${cs.scrollbarWidth}, scrollbar-color ${cs.scrollbarColor}`)
  }
  for (const bar of document.querySelectorAll('.xterm-scrollable-element > .scrollbar.vertical')) if (bar.offsetWidth > 8) out.push(`the terminal's scrollbar, ${bar.offsetWidth} px`)
  // A picker says what it is, and while open points at a list and a row that are there.
  for (const el of document.querySelectorAll('[role=combobox]')) {
    if (!el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) out.push(`${what(el)}: no name`)
    if (el.getAttribute('aria-expanded') !== 'true') continue
    const list = document.getElementById(el.getAttribute('aria-controls') ?? '')
    if (list?.getAttribute('role') !== 'listbox' || !list.matches(':popover-open')) out.push(`${what(el)}: open, but its list is not shown`)
    const at = el.getAttribute('aria-activedescendant')
    if (at && document.getElementById(at)?.getAttribute('role') !== 'option') out.push(`${what(el)}: points at a row that is not there`)
  }
  probe.remove()
  return out
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(10000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const until = async (why, ok, ms = 20000) => { for (const start = Date.now(); ;) { const v = await ok(); if (v) return v; assert.ok(Date.now() - start < ms, why); await pause(60) } }
  const problems = []
  let mode = 'dark', dir = ''
  // Read at rest: no transition half way, no pointer over a control.
  const check = async (where, page = p) => {
    await page.mouse.move(2, 2)
    await settle(page, 0)
    for (const f of await page.evaluate(audit)) { problems.push(`${mode} ${where}: ${f}`); console.log('  ' + problems.at(-1)) }
  }
  const clean = async (where, page = p) => {
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axe + '\n;void 0')
    const found = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] })).violations.map((v) => v.id + ': ' + v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join(', ')))
    for (const f of found) { problems.push(`${mode} ${where}: axe ${f}`); console.log('  ' + problems.at(-1)) }
  }
  const shot = async (id, page = p) => { await settle(page, 150); await page.screenshot({ path: join(dir, id + '.png') }) }
  // A picture of just these parts, with a margin, so a family of controls can be looked at closely.
  const clip = (id, ...sel) => clipOn(p, id, ...sel)
  const clipOn = async (p, id, ...sel) => {
    await settle(p, 150)
    const box = await p.evaluate((sel) => {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
      for (const s of sel) for (const el of document.querySelectorAll(s)) {
        if (!el.checkVisibility()) continue
        const r = el.getBoundingClientRect()
        if (!r.width) continue
        x1 = Math.min(x1, r.left); y1 = Math.min(y1, r.top); x2 = Math.max(x2, r.right); y2 = Math.max(y2, r.bottom)
      }
      if (x2 <= x1) return null
      const x = Math.max(0, x1 - 20), y = Math.max(0, y1 - 20)
      return { x, y, width: Math.min(innerWidth, x2 + 20) - x, height: Math.min(innerHeight, y2 + 20) - y }
    }, sel)
    if (box) await p.screenshot({ path: join(dir, id + '.png'), clip: box })
    else problems.push(`${mode} ${id}: nothing to take a picture of (${sel.join(', ')})`)
  }
  const pick = (name, scope = p) => scope.getByRole('combobox', { name, exact: true })
  const option = (name) => p.getByRole('option', { name, exact: true })
  const focused = () => p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName)
  const active = () => p.evaluate(() => { const a = document.activeElement?.getAttribute('aria-activedescendant'); return a ? document.getElementById(a)?.innerText : null })
  const listed = () => p.locator('[role=listbox]:popover-open').count()
  const key = async (k) => { await p.keyboard.press(k); await settle(p, 60) }
  const seat = (name) => p.locator('.tray article.seat', { has: p.locator('.cover', { hasText: name }) }).first()
  const sheet = p.locator('.agentsheet')

  // The phone page first, while the app has its one window: let in once, then in both looks the
  // list, its search, a room's box and a new room.
  mode = 'phone'
  await size(1440, 900, 1)
  await display(lab, 'dark')
  await p.locator('.sbphone').click()
  await p.getByRole('button', { name: 'Turn on', exact: true }).click()
  await p.locator('.phonesheet .phoneplate.scan svg').waitFor()
  const status = () => call('phone')
  const { p: phone, visit } = await handset(lab, (await status()).ways[0].url)
  await visit((await status()).invite.url)
  await p.locator('.phoneask').waitFor()
  await p.locator('.phoneask').getByRole('button', { name: 'Let it in', exact: true }).click()
  await phone.locator('.rooms button.entry').first().waitFor({ timeout: 20000 })
  for (const look of ['dark', 'light']) {
    mode = 'phone ' + look
    dir = join(output, 'peek/controls', look)
    mkdirSync(dir, { recursive: true })
    await phone.emulateMedia({ colorScheme: look, reducedMotion: 'reduce' })
    await phone.waitForFunction((look) => document.documentElement.dataset.theme === look, look)
    await check('the list', phone)
    await shot('26-phone-rooms', phone)
    await phone.getByRole('button', { name: 'Search', exact: true }).click()
    await phone.getByRole('searchbox', { name: 'Search your rooms' }).fill('Spring')
    await check('search', phone)
    await shot('27-phone-search', phone)
    await phone.getByRole('button', { name: 'Close search', exact: true }).click()
    await phone.locator('.rooms button.entry').first().click()
    await phone.locator('.room textarea').waitFor()
    await phone.locator('.room textarea').fill('Is the entrance step-free?')
    await check('a room', phone)
    await shot('28-phone-room', phone)
    // The mode is picked from the phone's own list, a sheet of choices.
    await phone.locator('.modebtn').click()
    await phone.getByRole('radiogroup', { name: 'Mode' }).waitFor()
    await check('the mode sheet', phone)
    await shot('30-phone-mode', phone)
    await phone.getByRole('button', { name: 'Close', exact: true }).click()
    await phone.getByRole('dialog').waitFor({ state: 'detached' })
    // A file on its way shows the app's own bar. The phone's line is slowed down to see it.
    const net = await phone.context().newCDPSession(phone)
    await net.send('Network.enable')
    await net.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 256 * 1024 })
    await phone.locator('.room input[type=file]').setInputFiles({ name: 'floor plan.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(3 * 2 ** 20, 7) })
    const going = phone.locator('.ups progress')
    await until('no part of the file arrived', async () => Number(await going.getAttribute('value').catch(() => 0)) > 0, 40000)
    await check('a file on its way', phone)
    await clipOn(phone, '32-phone-upload', '.room .field')
    await phone.getByRole('button', { name: 'Remove floor plan.pdf', exact: true }).click()
    await net.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await net.detach()
    await phone.getByRole('button', { name: 'Back to your rooms', exact: true }).click()
    // The name of this phone, typed in the phone's own field.
    await phone.getByRole('button', { name: 'Limits, screen and this phone', exact: true }).click()
    await phone.getByRole('dialog').getByText('This phone', { exact: true }).click()
    await until('the sheet before did not leave', async () => (await phone.getByRole('dialog').count()) === 1)
    await phone.locator('#phone-name').focus()
    await check('this phone', phone)
    await shot('31-phone-this', phone)
    await phone.getByRole('button', { name: 'Close', exact: true }).click()
    await phone.getByRole('dialog').waitFor({ state: 'detached' })
    await phone.getByRole('button', { name: 'New room', exact: true }).click()
    await phone.locator('#new-for').waitFor()
    await check('a new room', phone)
    await shot('29-phone-new', phone)
    await phone.getByRole('button', { name: 'Close', exact: true }).click()
    await phone.getByRole('dialog').waitFor({ state: 'detached' })
  }
  await p.keyboard.press('Escape')
  await p.locator('.phonesheet').waitFor({ state: 'detached' })

  for (mode of ['dark', 'light']) {
    dir = join(output, 'peek/controls', mode)
    mkdirSync(dir, { recursive: true })
    await size(1440, 900, 1)
    await display(lab, mode)
    await check('home')
    await shot('01-home')

    // A room: its menu ticks what is on, and Later picks a day from the picker and types a time.
    await go(lab, 'room:exhibition')
    await check('room')
    await p.click('[aria-label="Room actions"]')
    await p.locator('.menu .item.checked').first().waitFor()
    await clip('02-room-menu', '.menu')
    await check('room menu')
    await p.locator('.menu .item', { hasText: 'Later' }).first().click()
    await p.locator('.latersheet .item', { hasText: 'Pick a time' }).click()
    await until('Later did not give its day picker the focus', async () => (await focused()) === 'Day')
    await check('Later')
    const wide = await pick('Day').boundingBox()
    await key('Enter')
    assert.equal(await listed(), 1, 'Enter opens the list of days')
    // The list opens on the day the field holds: today, or tomorrow late at night, when the time it
    // offers is past midnight. Down moves to the next day.
    const first = await active()
    assert.ok(['Today', 'Tomorrow'].includes(first), first)
    await key('ArrowDown')
    const chosen = first === 'Today' ? 'Tomorrow' : await p.evaluate(() => [...document.querySelectorAll('[role=listbox] [role=option]')][2]?.textContent?.trim())
    assert.equal(await active(), chosen)
    await clip('03-later-days', '.latersheet', '[role=listbox]')
    await check('Later, days open')
    if (mode === 'dark') await clean('Later, days open')
    await key('Enter')
    assert.equal(await listed(), 0)
    assert.equal((await pick('Day').innerText()).trim(), chosen)
    // The field keeps its width whatever day it shows, and the button its place on the same line.
    const day = await pick('Day').boundingBox(), put = await p.locator('.laterpick .btn').boundingBox()
    assert.equal(Math.round(day.width), Math.round(wide.width), 'the day field keeps its width')
    assert.ok(Math.abs(put.y + put.height / 2 - (day.y + day.height / 2)) < 2, 'Put off stands on the line of the day and the time')
    // Sixty days scroll with the app's thin bar, shown while the pointer is over the list.
    await pick('Day').click()
    const days = await p.locator('[role=listbox]').boundingBox()
    await p.mouse.move(days.x + days.width - 40, days.y + days.height / 2)
    await clip('03b-later-days-bar', '[role=listbox]')
    await key('Escape')
    assert.equal((await pick('Day').innerText()).trim(), chosen, 'Escape keeps the day')
    const time = p.getByRole('textbox', { name: 'Time', exact: true })
    await time.fill('7.30')
    await time.press('Enter')
    assert.equal(await time.inputValue(), '07:30', 'a time is typed the way people write it')
    await clip('04-later', '.latersheet')
    await p.keyboard.press('Escape')
    await p.locator('.latersheet').waitFor({ state: 'detached' })
    // In a short window the room's menu scrolls, with the same thin bar.
    await size(960, 640, 1)
    await p.click('[aria-label="Room actions"]')
    const menu = await p.locator('.menu').first().boundingBox()
    await p.mouse.move(menu.x + menu.width / 2, menu.y + 60)
    await clip('02b-room-menu-short', '.menu')
    await check('room menu, 960 x 640')
    await key('Escape')
    await size(1440, 900, 1)

    // Settings, section by section.
    await go(lab, 'settings')
    const textSize = pick('Text size')
    await textSize.scrollIntoViewIfNeeded()
    await check('Settings, Appearance')
    if (mode === 'dark') await clean('Settings')
    await clip('05-text-size', '.setting:has([aria-label="Text size"])')
    // The picker by keys: Enter opens on the chosen size, Escape closes and keeps the focus, Space and
    // Alt+Down open it too, a typed number jumps, Enter takes it.
    await textSize.focus()
    await key('Enter')
    assert.equal(await listed(), 1, 'Enter opens the list')
    assert.equal(await textSize.getAttribute('aria-expanded'), 'true')
    assert.equal(await active(), '100% (usual)', 'the list opens on the chosen size')
    await key('ArrowDown')
    assert.equal(await active(), '110%')
    await clip('06-text-size-open', '.setting:has([aria-label="Text size"])', '[role=listbox]')
    await check('Settings, the size list open')
    if (mode === 'dark') await clean('Settings, the size list open')
    await key('Escape')
    assert.equal(await listed(), 0, 'Escape closes the list')
    assert.equal(await focused(), 'Text size', 'and the focus stays on the field')
    assert.notEqual((await call('settings')).textSize, 110, 'Escape changes nothing')
    for (const k of [' ', 'Alt+ArrowDown', 'F4']) {
      await key(k)
      assert.equal(await listed(), 1, `${k} opens the list`)
      await key('Escape')
    }
    await key('1')
    await key('5')
    assert.equal(await active(), '150%', 'typing 15 lands on 150%')
    await key('Home')
    assert.equal(await active(), '80%')
    await key('End')
    assert.equal(await active(), '200%')
    await key('Escape')
    await textSize.click()
    await option('110%').click()
    await until('the size was not taken', async () => (await call('settings')).textSize === 110)
    assert.equal(await listed(), 0)
    await call('size', 100)
    await settle(p, 300)
    if (mode === 'dark') {
      // How a screen reader hears it: a combobox with its name and the chosen size as its value.
      const session = await p.context().newCDPSession(p)
      const { nodes } = await session.send('Accessibility.getFullAXTree')
      const heard = nodes.filter((n) => n.role?.value === 'combobox' && !n.ignored).map((n) => [n.name?.value, n.value?.value])
      assert.deepEqual(heard.find(([name]) => name === 'Text size'), ['Text size', '100% (usual)'], JSON.stringify(heard))
      await session.detach()
    }
    // Theme editor and fine tune: the slider and the colour wells.
    await p.locator('.page button', { hasText: 'New theme' }).click()
    await p.locator('.themeedit').waitFor()
    await check('the theme editor')
    await clip('07-theme-editor', '.themeedit')
    await p.keyboard.press('Escape')
    await p.locator('.themeedit').waitFor({ state: 'detached' })
    await p.locator('.page button', { hasText: 'Customise' }).click()
    await p.locator('.tunesheet').waitFor()
    await check('fine tune')
    await clip('08-tune', '.tunelist')
    await p.keyboard.press('Escape')
    await p.locator('.tunesheet').waitFor({ state: 'detached' })
    // Rooms: quiet hours are typed, steps are picked.
    await p.click('[aria-label="Quiet hours"]')
    const from = p.getByRole('textbox', { name: 'Quiet from', exact: true })
    await from.scrollIntoViewIfNeeded()
    await from.fill('2130')
    await from.press('Enter')
    await until('quiet hours did not take 21:30', async () => (await call('settings')).quiet?.from === '21:30')
    await from.evaluate((el) => el.setSelectionRange(0, 0))
    await from.press('ArrowUp')
    await until('the arrow did not move the hour', async () => (await call('settings')).quiet?.from === '22:30')
    await from.fill('25:00')
    await from.press('Tab')
    assert.equal(await from.inputValue(), '22:30', 'a time that is no time goes back')
    await check('Settings, Rooms')
    await clip('09-quiet', '.setting:has(.quiethours)')
    const steps = pick('Steps in the chat')
    await steps.scrollIntoViewIfNeeded()
    await steps.click()
    await clip('10-steps-open', '.setting:has([aria-label="Steps in the chat"])', '[role=listbox]')
    await check('Settings, the steps list open')
    await key('Escape')
    await from.fill('22:00')
    await from.press('Enter')
    await p.click('[aria-label="Quiet hours"]')
    // Limits: a number field without the browser's spinners.
    const limit = p.locator('[aria-label="Tool calls per turn"]')
    await limit.scrollIntoViewIfNeeded()
    await limit.click()
    await p.locator('.limitnum input').first().waitFor()
    await check('Settings, Limits')
    await clip('11-limit', '.setting:has(.limitnum)')
    await limit.click()
    // Phone: a PC with three addresses picks one, in mono.
    const real = await call('phone')
    await emit(lab, 'phone', { ...real, on: true, ways: [{ id: 'home', url: 'http://192.168.178.20:4269', address: '192.168.178.20', name: 'Wi-Fi' }], others: [{ address: '10.0.0.5', name: 'Ethernet' }, { address: '10.8.0.2', name: 'Corp' }] })
    const address = pick('Address in your network')
    await address.scrollIntoViewIfNeeded()
    await address.click()
    await clip('12-address-open', '.setting:has([aria-label="Address in your network"])', '[role=listbox]')
    await check('Settings, Phone')
    await key('Escape')
    await emit(lab, 'phone', real)
    // Each section once more by the page's own list of them, and the page's bar under the pointer.
    const sections = await p.locator('.setnav a').allInnerTexts()
    assert.deepEqual(sections, ['Appearance', 'Crew', 'Rooms', 'Saving', 'Limits', 'Phone', 'Updates and privacy', 'Data and about'])
    // Who starts a new room is decided in one place, and updates are not among the rooms.
    const rows = (id) => p.locator(`#set-${id} .setting > .grow > b`).allInnerTexts()
    assert.deepEqual(await rows('crew'), ['Default crew', 'Main agent', 'New models', 'Plan limits', 'Unload local models when they finish'])
    assert.deepEqual((await rows('updates')).map((n) => n.replace(/^Wolfpack [\d.]+$/, 'Wolfpack')), ['Wolfpack', 'Install updates automatically', 'Look for tool updates', 'Install tool updates by themselves'])
    for (const section of sections) {
      await p.locator('.setnav a', { hasText: section }).first().click()
      await check(`Settings, ${section}`)
    }
    // A page's thumb shows while the pointer is over the page, and goes when it leaves.
    const bar = async () => p.screenshot({ clip: await p.locator('.page').evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.right - 8, y: b.top, width: 8, height: b.height } }) })
    await p.mouse.move(100, 500)
    await settle(p, 200)
    const away = await bar()
    await p.mouse.move(900, 500)
    await settle(p, 200)
    assert.ok(!away.equals(await bar()), 'the page shows its thumb while the pointer is over it')
    await shot('13-settings-data')
    await p.mouse.move(100, 500)
    await settle(p, 200)
    assert.ok(away.equals(await bar()), 'and hides it when the pointer leaves')

    // Agents: a short list of models is picked, a long one is typed with suggestions.
    await go(lab, 'agents')
    await check('Agents')
    await seat('Claude Code').locator('.cover').click()
    await sheet.waitFor()
    const model = pick('Model', sheet)
    await model.waitFor({ timeout: 20000 })
    await model.scrollIntoViewIfNeeded()
    await check('the sheet of Claude Code')
    await clip('14b-agent-budget', '.agentsheet .kv:has([aria-label="Daily budget in US dollars"])')
    await model.click()
    await clip('14-agent-model-open', '.agentsheet .kv:has([aria-label="Model"])', '[role=listbox]')
    await check('the sheet of Claude Code, models open')
    if (mode === 'dark') await clean('the sheet of Claude Code, models open')
    await key('Escape')
    assert.equal(await sheet.count(), 1, 'Escape closes the list, not the sheet')
    await key('Escape')
    await sheet.waitFor({ state: 'detached' })
    await seat('Grok').locator('.cover').click()
    await sheet.waitFor()
    const typed = sheet.getByRole('combobox', { name: 'Model' })
    await typed.waitFor({ timeout: 20000 })
    assert.equal(await typed.evaluate((el) => el.tagName), 'INPUT', 'a long list is typed')
    await sheet.getByText(/\d+ to choose from/).waitFor({ timeout: 20000 })
    await typed.scrollIntoViewIfNeeded()
    await typed.fill('mini-1')
    await until('no suggestions', async () => (await p.getByRole('option').count()) === 10)
    await key('ArrowDown')
    await clip('15-agent-suggest', '.agentsheet .kv:has([aria-label="Model"])', '[role=listbox]')
    await check('the sheet of Grok, suggestions open')
    if (mode === 'dark') await clean('the sheet of Grok, suggestions open')
    await key('Enter')
    assert.equal(await typed.inputValue(), 'grok-5-mini-10', 'Enter takes the suggestion the keys are on')
    await key('Escape')
    await sheet.waitFor({ state: 'detached' })
    await p.locator('.addseat .cover', { hasText: 'Add an API' }).click()
    await sheet.waitFor()
    await sheet.locator('.provider', { hasText: 'Groq' }).click()
    await sheet.getByRole('button', { name: 'More settings' }).click()
    await check('adding an API')
    await clip('16-api', '.agentsheet')
    await key('Escape')
    await sheet.waitFor({ state: 'detached' })

    // Flows: the day of a weekly flow is picked, its time typed; an hourly one types its minute.
    await go(lab, 'flows')
    await check('Flows')
    await p.locator('.pagehead button', { hasText: 'New flow' }).click()
    await p.locator('.seg button', { hasText: 'Every week' }).click()
    await pick('Day of the week').click()
    await option('Wednesday').click()
    assert.match(await pick('Day of the week').innerText(), /Wednesday/)
    const at = p.getByRole('textbox', { name: 'Time of day', exact: true })
    await at.fill('7')
    await at.press('Tab')
    assert.equal(await at.inputValue(), '07:00')
    await check('a weekly flow')
    await clip('17-flow-week', '.group:has(.seg button.on)')
    const pack = pick('Pack')
    await pack.scrollIntoViewIfNeeded()
    await pack.click()
    await clip('18-flow-pack-open', '.setting:has([aria-label="Pack"])', '[role=listbox]')
    await check('a flow, packs open')
    await key('Escape')
    await p.locator('.seg button', { hasText: 'Every hour' }).click()
    await check('an hourly flow')
    await clip('19-flow-hour', '.group:has(.seg button.on)')

    // The canvas inspector: the weight is picked, the colour sits in a well.
    const m = await call('room:create', { name: 'Controls ' + mode, crew: ['claude'], workspace: lab.work })
    await go(lab, 'room:' + m.id)
    await call('room:send', m.id, 'Canvas: draw the checkout screen and a poster', 'full', false)
    await p.locator('.cvstage').waitFor({ timeout: 30000 })
    await until('the drawing did not finish', async () => (await p.locator('.cframe').count()) === 2 && !(await call('room', m.id)).live.turns.length, 40000)
    await settle(p, 400)
    const spot = await p.evaluate(() => {
      const ifr = document.querySelector('[data-frame="f1"] iframe')
      const el = ifr.contentDocument.querySelector('button.x, .pay button, h1')
      const r = el.getBoundingClientRect(), f = ifr.getBoundingClientRect(), k = f.width / ifr.offsetWidth
      return { x: f.x + (r.x + r.width / 2) * k, y: f.y + (r.y + r.height / 2) * k }
    })
    await p.keyboard.down('Control')
    await p.mouse.click(spot.x, spot.y)
    await p.keyboard.up('Control')
    const weight = pick('Weight')
    await weight.waitFor()
    await check('the canvas inspector')
    await weight.click()
    await clip('20-canvas-weight-open', '.cvinsp', '[role=listbox]')
    await check('the canvas inspector, weights open')
    await key('Escape')
    assert.ok(await p.locator('.cvinsp').count(), 'Escape in the list leaves the inspector open')

    // The terminal draws its own scrollbar, as thin as the others.
    writeFileSync(join(lab.work, 'lines.mjs'), 'for (let i = 1; i <= 80; i++) console.log("line " + i)')
    await key('Escape')
    await p.keyboard.press('Control+j')
    await p.locator('.termdrawer .termhost .xterm').waitFor()
    const screen = () => p.evaluate(() => [...document.querySelectorAll('.termhost .xterm-rows > div')].map((r) => r.textContent).join('\n'))
    await until('the shell did not start', async () => (await screen()).trim().length > 0)
    await pause(600)
    await p.keyboard.type('node lines.mjs')
    await p.keyboard.press('Enter')
    await until('the lines did not come', async () => (await screen()).includes('line 80'))
    const term = await p.locator('.termdrawer .termhost').boundingBox()
    await p.mouse.move(term.x + term.width / 2, term.y + term.height / 2)
    await p.mouse.wheel(0, -200)
    await clip('20b-terminal-bar', '.termdrawer')
    await check('the terminal')
    await p.getByRole('button', { name: 'Hide terminal', exact: true }).click()
    await p.locator('.termdrawer').waitFor({ state: 'detached' })
    await call('room:remove', m.id)

    // Usage, Savings, Library with a playbook's folded part, Workshop.
    for (const view of ['usage', 'savings', 'library', 'workshop']) {
      await go(lab, view)
      await check(view)
      await shot('21-' + view)
    }
    await go(lab, 'library')
    await p.locator('.libbody .card').first().click()
    await p.locator('.peek summary').click()
    await check('a playbook')
    await clip('22-playbook-peek', '.peek')
    await p.keyboard.press('Escape')

    // The phone sheet, and the question before closing with its box to tick.
    await p.locator('.sbphone').click()
    await p.locator('.phonesheet').waitFor()
    await check('the phone sheet')
    await shot('23-phone-sheet')
    await p.keyboard.press('Escape')
    await p.locator('.phonesheet').waitFor({ state: 'detached' })
    await emit(lab, 'leave:ask', { rooms: [{ id: 'live', name: 'Prepare invitations' }], carry: false })
    await p.locator('.leavesheet').waitFor()
    await check('the leave question')
    await clip('24-leave', '.leavecarry')
    await p.locator('.leavecarry input').click()
    await clip('25-leave-ticked', '.leavecarry')
    await p.locator('.leavesheet .btn', { hasText: 'Keep Wolfpack open' }).click()
    await p.locator('.leavesheet').waitFor({ state: 'detached' })
  }

  assert.deepEqual(lab.errors, [], 'no errors in the window')
  assert.deepEqual(problems, [], problems.join('\n'))
  console.log('controls ok')
}
