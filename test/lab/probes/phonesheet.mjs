// Wolfpack on a phone as the desktop shows it, in the real window against the lab's own phone
// server (127.0.0.1 only): the sheet off and on, the code read back out of the picture by a reader
// that knows nothing of how it was drawn, Tailscale missing, the help line, the card with its
// digits answered both ways by a phone made of the page's own encryption, the phones, rename,
// remove, Settings, and every way in. Dark, light, 960 x 640 and that window at double size.
// node test/lab/probe.mjs test/lab/probes/phonesheet.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { pause, root } from '../isolated.mjs'
import { display, emit, go, records, settle } from '../navigate.mjs'
import { modules, readPng, scan } from '../qrread.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const DAY = 86400e3
// The way the app keeps a key where there is no keychain (electron/main.ts, cipher).
const sealed = () => 'v0:' + Buffer.from(randomBytes(32).toString('base64url')).toString('base64')

// Two phones that were let in before this run, so the list has some that are not here now.
export function seed(f) {
  f.write(join(f.data, 'phones.json'), { v: 1, phones: [
    { id: 'kitchen-ipad', name: 'iPad in the kitchen', kind: 'Safari on iPad', key: sealed(), added: Date.now() - 40 * DAY, seen: Date.now() - 3 * DAY },
    { id: 'old-galaxy-1', name: 'Old Galaxy', kind: 'Chrome on Android', key: sealed(), added: Date.now() - 90 * DAY, seen: Date.now() - 34 * DAY },
  ] })
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(10000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const status = () => call('phone')
  const until = async (what, ok, ms = 15000) => {
    for (const start = Date.now(); ;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < ms, what); await pause(60) }
  }
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  // Nothing of this part lies outside the window, is cut off by its box, or makes its sheet scroll.
  const fits = async (sel, what, { scrolls = false } = {}) => {
    const found = await p.evaluate(({ sel, scrolls }) => {
      const out = []
      for (const box of document.querySelectorAll(sel)) {
        if (!scrolls && box.scrollHeight > box.clientHeight + 1) out.push(`${box.className} scrolls by ${box.scrollHeight - box.clientHeight}`)
        for (const el of [box, ...box.querySelectorAll('*')]) {
          const r = el.getBoundingClientRect(), css = getComputedStyle(el)
          if (!r.width || !r.height || css.visibility === 'hidden' || el.closest('.sr')) continue
          const name = `${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className)} "${(el.textContent ?? '').slice(0, 30)}"`
          if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || (!scrolls && r.bottom > innerHeight + 1)) out.push(`${name} lies outside the window`)
          if (css.textOverflow !== 'ellipsis' && !['auto', 'scroll'].includes(css.overflowX) && el.scrollWidth > el.clientWidth + 1 && css.display !== 'inline') out.push(`${name} is cut by ${el.scrollWidth - el.clientWidth}`)
        }
      }
      return out
    }, { sel, scrolls })
    assert.deepEqual(found, [], what)
  }
  const sheet = p.locator('.phonesheet'), card = p.locator('.phoneask')
  const shots = { dark: records(lab, 'peek/phonesheet', 'dark'), light: records(lab, 'peek/phonesheet', 'light') }

  // A phone for this run, made of shared/seal.ts as the page will be.
  const made = join(lab.temp, 'handset.mjs')
  await build({ entryPoints: [join(root, 'test', 'lab', 'handset.ts')], outfile: made, bundle: true, platform: 'node', format: 'esm', logLevel: 'warning' })
  const { Handset } = await import(pathToFileURL(made).href)
  const phones = []

  // What a camera reads in the picture just taken has to be the address the status holds.
  const readBack = async (mode, id) => {
    const invite = (await status()).invite
    assert.ok(invite, 'there is a code')
    const picture = readPng(readFileSync(join(shots[mode].dir, id + '.png')))
    const { grid, unit } = modules(picture)
    assert.equal(scan(readFileSync(join(shots[mode].dir, id + '.png'))), invite.url, `${mode} ${id}: the code in the picture is not the address`)
    return { invite, version: (grid.length - 17) / 4, unit }
  }
  const openSheet = async () => { await p.locator('.sbphone').click(); await sheet.waitFor(); await settle(p, 120) }
  const closeSheet = async () => { await p.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' }); await settle(p) }
  const code = () => sheet.locator('.phoneplate.scan svg')
  const asks = async (handset, link) => {
    assert.equal(await handset.pair(link), 'wait', 'the phone waits for an answer')
    await card.waitFor()
    await settle(p, 120)
  }

  for (const mode of ['dark', 'light']) {
    const { shot } = shots[mode]
    await size(1440, 900, 1)
    await call('phone:set', { on: false })
    await display(lab, mode)
    // The dark look takes one of the two off the list, so the light one starts with one.
    const before = (await status()).phones.map((x) => x.name)
    assert.deepEqual(before, mode === 'dark' ? ['iPad in the kitchen', 'Old Galaxy'] : ['iPad in the kitchen'])

    // Off: what it does, what Windows will ask, one button.
    assert.equal(await p.locator('.sbphone i').count(), 0, 'no sign in the sidebar while no phone is here')
    await openSheet()
    assert.match(await sheet.innerText(), /See your rooms on your phone.*nothing goes through a server of ours/s)
    if (process.platform === 'win32') assert.match(await sheet.innerText(), /Windows may ask once/)
    assert.deepEqual(await sheet.locator('button').allInnerTexts(), ['', 'Turn on'], 'one button besides the close')
    await clean('.phonesheet', 'the sheet, off')
    await fits('.phonesheet', 'the sheet, off')
    await shot('01-off')

    // On: the code, and the picture of it read back.
    await sheet.getByRole('button', { name: 'Turn on' }).click()
    await code().waitFor()
    const first = await status()
    assert.deepEqual([first.on, first.ways.map((w) => w.address), first.tailscale], [true, ['127.0.0.1'], 'missing'], 'the lab listens on this computer alone')
    assert.equal(await sheet.getByRole('radio', { name: 'This Wi-Fi' }).getAttribute('aria-checked'), 'true')
    assert.match(await sheet.innerText(), /Scan it with your phone’s camera\. Both have to be in the same Wi-Fi\./)
    assert.match(await sheet.innerText(), /One phone per code\. Good for 5 more minutes, then a new one appears\./)
    assert.match(await sheet.innerText(), /Messages and files are encrypted\. On Wi-Fi you don’t trust, use Tailscale\./)
    assert.match(await code().getAttribute('aria-label'), /^QR code\. .* at 127\.0\.0\.1:\d+\.$/, 'the code says what it is to who cannot see it')
    await clean('.phonesheet', 'the sheet with its code')
    await fits('.phonesheet', 'the sheet with its code')
    await shot('02-on')
    const read = await readBack(mode, '02-on')
    assert.ok(Number.isInteger(read.unit), `every module is ${read.unit} pixels wide, a whole number`)
    assert.equal(await sheet.locator('.phoneat').innerText(), new URL(read.invite.url).host)

    // Tailscale is not on this computer: what it is, where to get it, and no code for a way that is not there.
    await sheet.getByRole('radio', { name: 'Anywhere, with Tailscale' }).click()
    await sheet.getByRole('button', { name: 'tailscale.com/download' }).waitFor()
    assert.match(await sheet.locator('.phoneplate').innerText(), /Tailscale is not on this PC yet\..*private network between your own devices/s)
    assert.equal(await code().count(), 0)
    await until('the code for the other way was not taken back', async () => !(await status()).invite)
    await clean('.phonesheet', 'the sheet without Tailscale')
    await fits('.phonesheet', 'the sheet without Tailscale')
    await shot('03-tailscale-missing')
    // Tailscale itself cannot run in the lab. These two are the sheet given the status the main
    // process would send: installed but signed out, and connected with a code for its address.
    const real = await status()
    await emit(lab, 'phone', { ...real, tailscale: 'off' })
    await sheet.getByText('Tailscale is installed but not connected.').waitFor()
    await fits('.phonesheet', 'the sheet with Tailscale off')
    await shot('04-tailscale-off')
    const over = { id: 'tailscale', url: 'http://100.101.102.103:4269', address: '100.101.102.103', name: 'Tailscale' }
    await emit(lab, 'phone', { ...real, tailscale: 'on', ways: [...real.ways, over], invite: { way: 'tailscale', url: `${over.url}/#p=${randomBytes(8).toString('base64url')}.${randomBytes(32).toString('base64url')}`, until: Date.now() + 5 * 60e3 } })
    await code().waitFor()
    assert.match(await sheet.innerText(), /Works from anywhere, as long as this PC is on\./)
    assert.equal(await sheet.locator('.phoneat').innerText(), '100.101.102.103:4269')
    await clean('.phonesheet', 'the sheet with Tailscale on')
    await fits('.phonesheet', 'the sheet with Tailscale on')
    await shot('05-tailscale-on')
    assert.match(scan(readFileSync(join(shots[mode].dir, '05-tailscale-on.png'))), /^http:\/\/100\.101\.102\.103:4269\/#p=/)
    await emit(lab, 'phone', real)
    await sheet.getByRole('radio', { name: 'This Wi-Fi' }).click()
    await code().waitFor()

    // A minute without a scan. The window's clock is put a minute ahead; nothing else is touched.
    assert.equal(await sheet.locator('.phonehelp').count(), 0, 'no hint before the minute is over')
    await p.evaluate(() => { const real = Date.now; window.labNow = real; Date.now = () => real() + 61e3 })
    await sheet.locator('.phonehelp').waitFor()
    assert.match(await sheet.locator('.phonehelp').innerText(), /^Nothing happens\? Your phone has to be in the same Wi-Fi as this PC/)
    await fits('.phonesheet', 'the sheet with its hint')
    await clean('.phonesheet', 'the sheet with its hint')
    await shot('06-help')
    await p.evaluate(() => { Date.now = window.labNow })
    await sheet.locator('.phonehelp').waitFor({ state: 'detached' })

    // A phone scans the code. The card comes up over the sheet with the digits the phone shows.
    const link = (await status()).invite.url
    const stranger = new Handset(first.ways[0].url, 'Someone’s phone', 'Firefox on Android')
    await asks(stranger, link)
    assert.equal(await card.getAttribute('role'), 'alertdialog')
    assert.equal((await card.locator('.phonedigits').innerText()).replace(/\D/g, ''), stranger.digits, 'both screens show the same four digits')
    assert.match(stranger.digits, /^\d{4}$/)
    assert.match(await card.innerText(), /Let this phone in\?.*Someone’s phone.*Firefox on Android.*Your phone shows the same number\. If it shows another one, choose Not mine\./s)
    assert.equal(await p.evaluate(() => document.activeElement?.className), 'phoneask', 'the card has the focus, not a button')
    // Enter, Space and Escape decide nothing, and reach nothing underneath.
    for (const key of ['Enter', 'Space', 'Escape']) await p.keyboard.press(key)
    await pause(300)
    assert.ok((await status()).asking && await card.count() === 1 && await sheet.count() === 1, 'the card still asks and the sheet under it is still open')
    assert.equal((await status()).phones.length, before.length, 'nobody was let in by a key')
    const focused = () => p.evaluate(() => document.activeElement?.textContent)
    await p.keyboard.press('Tab')
    assert.equal(await focused(), 'Not mine', 'Tab goes to the careful answer first')
    await p.keyboard.press('Tab')
    assert.equal(await focused(), 'Let it in')
    await p.keyboard.press('Tab')
    assert.equal(await focused(), 'Not mine', 'and round again, never out of the card')
    await p.keyboard.press('Shift+Tab')
    assert.equal(await focused(), 'Let it in')
    await p.evaluate(() => document.querySelector('.phonesheet button')?.focus())
    assert.equal(await p.evaluate(() => document.activeElement?.className), 'phoneask', 'what takes the focus away gives it back')
    await clean('.phoneask', 'the card')
    await fits('.phoneask', 'the card')
    await shot('07-card')

    // Not mine: the phone is told no, nobody is added, and the sheet shows a new code.
    await pause(650)
    await card.getByRole('button', { name: 'Not mine' }).click()
    await card.waitFor({ state: 'detached' })
    // Even a phone that missed the last poll can collect its answer after the code changes.
    const next = await until('no new code after Not mine', async () => { const s = await status(); return s.invite && s.invite.url !== link && s })
    await code().waitFor()
    assert.equal(await stranger.pair(link), 'no', 'the phone is told no')
    assert.equal(next.phones.length, before.length)
    assert.match(await sheet.innerText(), /That phone was turned away, and this is a new code\./)
    // For its last minute a code that was turned away still says so to a page loaded again (682cd0c).
    assert.equal(await stranger.pair(link), 'no', 'a page loaded again hears the no, not that the code ran out')
    await shot('08-not-mine')
    await readBack(mode, '08-not-mine')

    // Let it in: the phone gets its key, is on the list as here now, and the sheet says so.
    const again = next.invite.url
    const mine = new Handset(first.ways[0].url)
    phones.push(mine)
    await asks(mine, again)
    assert.equal((await card.locator('.phonedigits').innerText()).replace(/\D/g, ''), mine.digits)
    // A click that was on its way when the card came up counts for nothing.
    await pause(650)
    await card.getByRole('button', { name: 'Let it in' }).click()
    await card.waitFor({ state: 'detached' })
    assert.equal(await mine.pair(again), 'in')
    assert.equal(await mine.follow(), 200)
    await until('the phone is not here now', async () => (await status()).phones.find((x) => x.id === mine.id)?.here)
    await sheet.getByText('Pixel 12 is in').waitFor()
    assert.equal(await code().count(), 0, 'no new code by itself once a phone is in')
    assert.equal((await status()).invite, undefined)
    const rows = () => sheet.locator('.phonerow').allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, ' ').trim()))
    if (mode === 'dark') {
      assert.deepEqual(await rows(), ['iPad in the kitchen Safari on iPad last seen 3 days ago', `Old Galaxy Chrome on Android last seen on ${new Date(Date.now() - 34 * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`, 'Pixel 12 Chrome on Android here now'])
      // Rename in place. Escape leaves the name and the sheet alone, Enter keeps the new one.
      await sheet.getByRole('button', { name: 'Rename Pixel 12' }).click()
      await sheet.locator('.phonename').fill('Nobody')
      await p.keyboard.press('Escape')
      assert.ok(await sheet.count() === 1 && (await rows())[2].startsWith('Pixel 12 '), 'Escape in the field only leaves the field')
      await sheet.getByRole('button', { name: 'Rename Pixel 12' }).click()
      await sheet.locator('.phonename').fill('Pixel in my pocket')
      await fits('.phonesheet', 'the sheet while a phone is renamed')
      await shot('09-rename')
      await p.keyboard.press('Enter')
      await until('the new name was not kept', async () => (await status()).phones.find((x) => x.id === mine.id)?.name === 'Pixel in my pocket')
      await pause(200)
      assert.equal(await p.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.className} ${document.activeElement?.getAttribute('aria-label')}`), 'BUTTON iconbtn Rename Pixel in my pocket', 'the keyboard stays on the row')

      // Remove asks twice, and a phone that is taken off the list is out at once.
      await sheet.getByRole('button', { name: 'Remove Old Galaxy' }).click()
      assert.equal((await status()).phones.length, 3, 'one click removes nothing')
      await fits('.phonesheet', 'the sheet while remove asks again')
      await shot('10-remove')
      await sheet.getByRole('button', { name: 'Click again to remove' }).click()
      await until('the phone was not removed', async () => (await status()).phones.length === 2)
      await call('phone:rename', mine.id, 'Pixel 12')
      await until('the name did not go back', async () => (await rows())[1]?.startsWith('Pixel 12 '))
      await p.mouse.move(8, 8)
    }
    assert.deepEqual(await rows(), ['iPad in the kitchen Safari on iPad last seen 3 days ago', 'Pixel 12 Chrome on Android here now'])
    await clean('.phonesheet', 'the sheet with a phone just let in')
    await fits('.phonesheet', 'the sheet with a phone just let in')
    await shot('11-let-in')

    // Closing gives the keyboard back to where it came from. The sign in the sidebar says a phone is here.
    await sheet.getByRole('button', { name: 'Done' }).click()
    await sheet.waitFor({ state: 'detached' })
    await settle(p)
    assert.match(await p.locator('.sbphone').getAttribute('aria-label'), /^Open on your phone\. Pixel 12 is here now\.$/)
    assert.equal(await p.locator('.sbphone i').count(), 1)
    await clean('.sbwith', 'the button in the sidebar')
    await shot('12-sidebar')

    // Add another phone, and closing takes the code back.
    await openSheet()
    await code().waitFor()
    assert.ok((await status()).invite)
    await closeSheet()
    await until('the code was not taken back when the sheet closed', async () => !(await status()).invite)
    assert.equal(await p.evaluate(() => document.activeElement?.className), 'sbphone', 'focus is back on the button that opened the sheet')

    // Settings: where it answers, the phones, how much they may do, awake, and Telegram below.
    await go(lab, 'settings')
    await p.locator('.setnav a', { hasText: 'Phone' }).click()
    await settle(p, 300)
    const set = p.locator('#set-phone')
    assert.match(await set.innerText(), /Phone access\s+Answers at 127\.0\.0\.1:\d+/)
    assert.match(await set.innerText(), /The most a phone may do.*Keep this PC awake.*Or talk to your rooms from Telegram.*Telegram bot/s)
    assert.equal(await set.locator('.phonerow').count(), 2)
    assert.equal(await set.getByText('Address in your network').count(), 0, 'no choice of address while there is only one')
    await clean('#set-phone', 'Settings, Phone')
    await fits('#set-phone', 'Settings, Phone', { scrolls: true })
    await shot('13-settings')
    await set.getByRole('radio', { name: 'Ask' }).click()
    await until('the most a phone may do was not kept', async () => (await status()).access === 'ask')
    await set.getByRole('switch', { name: 'Keep this PC awake' }).click()
    await until('awake was not kept', async () => (await status()).awake === false)
    await set.getByRole('radio', { name: 'Auto' }).click()
    await set.getByRole('switch', { name: 'Keep this PC awake' }).click()
    await until('the settings did not go back', async () => { const s = await status(); return s.access === 'workspace' && s.awake })
    // Several addresses cannot be had in the lab either: Settings given a status that names two more.
    const now = await status()
    await emit(lab, 'phone', { ...now, ways: [{ id: 'home', url: 'http://192.168.178.20:4269', address: '192.168.178.20', name: 'Wi-Fi' }], others: [{ address: '10.0.0.5', name: 'Ethernet' }, { address: '10.8.0.2', name: 'Corp' }] })
    await set.getByText('Address in your network').waitFor()
    await set.getByRole('combobox', { name: 'Address in your network' }).click()
    assert.deepEqual(await set.getByRole('option').allInnerTexts(), ['192.168.178.20, Wi-Fi', '10.0.0.5, Ethernet', '10.8.0.2, Corp'])
    await p.keyboard.press('Escape')
    await fits('#set-phone', 'Settings, Phone with several addresses', { scrolls: true })
    await clean('#set-phone', 'Settings, Phone with several addresses')
    await shot('14-settings-addresses')
    await emit(lab, 'phone', now)
    await set.getByRole('button', { name: 'Open on your phone' }).click()
    await sheet.waitFor()
    await closeSheet()
    await set.getByRole('switch', { name: 'Phone access' }).click()
    await until('phone access did not turn off', async () => !(await status()).on)
    assert.equal(await set.getByText('The most a phone may do').count(), 0, 'what only counts while it is on is not shown while it is off')
    assert.equal(await set.locator('.phonerow').count(), 2, 'the phones stay, to be taken off the list')
    await shot('15-settings-off')
    await set.getByRole('switch', { name: 'Phone access' }).click()
    await until('phone access did not turn on again', async () => (await status()).on)
    assert.equal(await mine.follow(), 200, 'the same phone is let in again without asking')

    // The other ways in: the palette, a room's menu with the room in the code, the icon next to the clock.
    await p.keyboard.press('Control+k')
    await p.locator('.palette input').fill('open on your phone')
    assert.deepEqual(await p.locator('.plist button').allInnerTexts().then((all) => all.map((t) => t.split('\n')[0])), ['Open on your phone'])
    await p.keyboard.press('Enter')
    await sheet.waitFor()
    await closeSheet()
    await go(lab, 'room:exhibition')
    await p.locator('[aria-label="Room actions"]').click()
    await p.getByRole('menuitem', { name: /Open on your phone/ }).click()
    await code().waitFor()
    await until('the code does not carry the room', async () => (await status()).invite?.url.endsWith('&r=exhibition'))
    await settle(p)
    assert.match(await sheet.innerText(), /It opens in “Spring exhibition”\./)
    await fits('.phonesheet', 'the sheet opened from a room')
    await shot('16-from-room')
    const longer = await readBack(mode, '16-from-room')
    assert.ok(Number.isInteger(longer.unit))
    await closeSheet()
    await emit(lab, 'phone:open', true)
    await sheet.waitFor()
    await closeSheet()

    // The smallest window, and the same at double size, where the sheet has one column and may scroll.
    await size(960, 640, 1)
    await p.locator('[aria-label="Room actions"]').click()
    await p.getByRole('menuitem', { name: /Open on your phone/ }).click()
    await code().waitFor()
    await settle(p, 200)
    await fits('.phonesheet', 'the sheet in the smallest window')
    await clean('.phonesheet', 'the sheet in the smallest window')
    await shot('17-small')
    await readBack(mode, '17-small')
    const late = new Handset(first.ways[0].url, 'Galaxy Tab', 'Samsung Internet on Android')
    await asks(late, (await status()).invite.url)
    await fits('.phoneask', 'the card in the smallest window')
    await shot('18-small-card')
    await size(960, 640, 2)
    await settle(p, 300)
    await fits('.phoneask', 'the card at double size', { scrolls: true })
    await clean('.phoneask', 'the card at double size')
    await shot('19-double-card')
    await pause(650)
    await card.getByRole('button', { name: 'Not mine' }).click()
    await card.waitFor({ state: 'detached' })
    await code().waitFor()
    await settle(p, 300)
    await fits('.phonesheet', 'the sheet at double size', { scrolls: true })
    await clean('.phonesheet', 'the sheet at double size')
    await shot('20-double')
    const doubled = await readBack(mode, '20-double')
    assert.ok(Number.isInteger(doubled.unit), `at double size a module is ${doubled.unit} screen pixels`)
    await closeSheet()
    await size(960, 640, 1)
    await go(lab, 'settings')
    await p.locator('.setnav a', { hasText: 'Phone' }).click()
    await settle(p, 300)
    await fits('#set-phone', 'Settings, Phone in the smallest window', { scrolls: true })
    assert.ok(await p.evaluate(() => document.querySelector('#set-phone .setting').getBoundingClientRect().top >= document.querySelector('.setnav').getBoundingClientRect().bottom), 'Settings navigation covers Phone access')
    assert.equal(await p.locator('.setnav a[aria-current]').innerText(), 'Phone')
    await shot('21-small-settings')

    // The next look starts with the phones that were there before this one.
    mine.hang()
    await call('phone:remove', mine.id)
    assert.deepEqual(lab.errors, [], 'the window reported errors')
  }
  for (const h of phones) h.hang()
  console.log('phonesheet ok')
}
