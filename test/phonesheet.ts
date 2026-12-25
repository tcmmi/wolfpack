import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { INVITE, type PhoneStatus, type Way } from '../shared/phone'
import { qr } from '../shared/qr'
import { answers, drawing, first, fit, fresh, help, lasts, left, newcomer, QUIET, RENEW, roomOf, seen, shown } from '../src/lib/phonesheet'
import { scan } from './lab/qrread.mjs'

// What the desktop shows of Wolfpack on a phone, as far as it can be said without a window: the
// sheet with the code, the list of phones and the line in Settings.

const NOW = new Date(2026, 11, 23, 13, 0, 0).getTime()
const MIN = 60e3, HOUR = 60 * MIN
const home: Way = { id: 'home', url: 'http://192.168.178.20:4269', address: '192.168.178.20', name: 'Wi-Fi' }
const tail: Way = { id: 'tailscale', url: 'http://100.101.102.103:4269', address: '100.101.102.103', name: 'Tailscale' }
const status = (patch: Partial<PhoneStatus> = {}): PhoneStatus => ({ on: true, access: 'workspace', awake: true, ways: [home], others: [], tailscale: 'missing', phones: [], ...patch })
const code = (way: Way = home, ms: number = INVITE.ms, room = '') => ({ way: way.id, url: `${way.url}/#p=abcdefghijk.${'s'.repeat(43)}${room && `&r=${room}`}`, until: NOW + ms })
const phone = (id: string, patch: Partial<PhoneStatus['phones'][number]> = {}) => ({ id, name: `Phone ${id}`, kind: 'Chrome on Android', added: NOW - 9 * HOUR, here: false, ...patch })
const asking = { id: 'ask-1', name: 'Pixel 12', kind: 'Chrome on Android', from: '192.168.178.34', digits: '0417', at: NOW }

test('phone sheet: how long a code is still good for, in whole minutes', () => {
  assert.equal(left(NOW + 5 * MIN, NOW), 5 * MIN)
  assert.equal(left(NOW - 1, NOW), 0, 'never less than nothing')
  assert.equal(lasts(NOW + 5 * MIN, NOW), '5 more minutes')
  assert.equal(lasts(NOW + 5 * MIN + 900, NOW), '5 more minutes', 'a clock read a moment before the code was made')
  assert.equal(lasts(NOW + 4 * MIN + 1, NOW), '5 more minutes')
  assert.equal(lasts(NOW + 4 * MIN, NOW), '4 more minutes')
  assert.equal(lasts(NOW + MIN + 1, NOW), '2 more minutes')
  assert.equal(lasts(NOW + MIN, NOW), '1 more minute')
  assert.equal(lasts(NOW + 1000, NOW), '1 more minute')
})

test('phone sheet: what stands where the code would be, for each status', () => {
  assert.deepEqual(shown(null, 'home', NOW), { is: 'wait' }, 'nothing is known yet')
  assert.deepEqual(shown(status({ on: false, ways: [] }), 'home', NOW), { is: 'off' })
  assert.deepEqual(shown(status(), 'home', NOW), { is: 'wait' }, 'the code is on its way')
  const invite = code()
  assert.deepEqual(shown(status({ invite }), 'home', NOW), { is: 'code', url: invite.url, until: invite.until, at: '192.168.178.20:4269' })
  assert.deepEqual(shown(status({ invite }), 'home', invite.until), { is: 'wait' }, 'a code that has run out is not shown')
  assert.deepEqual(shown(status({ asking }), 'home', NOW), { is: 'asking' })
  assert.deepEqual(shown(status({ invite }), 'home', NOW, { joined: 'Pixel 12' }), { is: 'in', name: 'Pixel 12' }, 'no new code right after a phone was let in')
  assert.deepEqual(shown(status({ asking }), 'home', NOW, { joined: 'Pixel 12' }), { is: 'asking' }, 'the next phone asking comes first')

  const none = shown(status({ ways: [], error: 'This computer is not in a network right now.' }), 'home', NOW)
  assert.deepEqual(none, { is: 'note', tone: 'bad', text: 'This computer is not in a network right now.', fix: 'Connect it to your Wi-Fi or plug in a cable. The code appears by itself.', again: true })
  const stuck = shown(status({ ways: [], others: [{ address: '192.168.178.20', name: 'Wi-Fi' }], error: 'The page for the phone could not start: listen EACCES' }), 'home', NOW)
  assert.deepEqual(stuck, { is: 'note', tone: 'bad', text: 'The page for the phone could not start: listen EACCES', fix: 'Try again, or restart Wolfpack.', again: true })
  const failed = shown(status(), 'home', NOW, { failed: 'The main process did not answer' })
  assert.deepEqual(failed, { is: 'note', tone: 'bad', text: 'No code could be made.', fix: 'The main process did not answer', again: true })
})

test('phone sheet: Tailscale says what is missing, and shows its own code when it runs', () => {
  const missing = shown(status({ invite: code() }), 'tailscale', NOW)
  assert.equal(missing.is, 'note')
  assert.deepEqual(missing.is === 'note' && [missing.tone, missing.link, missing.again], [undefined, 'https://tailscale.com/download', undefined])
  assert.match(missing.is === 'note' ? `${missing.text} ${missing.fix}` : '', /not on this PC yet.*private network between your own devices/)
  assert.deepEqual(shown(status({ tailscale: 'off' }), 'tailscale', NOW), { is: 'note', text: 'Tailscale is installed but not connected.', fix: 'Open it and sign in.' })
  const invite = code(tail)
  assert.deepEqual(shown(status({ tailscale: 'on', ways: [home, tail], invite }), 'tailscale', NOW), { is: 'code', url: invite.url, until: invite.until, at: '100.101.102.103:4269' })
  assert.deepEqual(shown(status({ tailscale: 'on', ways: [home, tail], invite }), 'home', NOW), { is: 'wait' }, 'a code for the other way is not this way’s code')
  // It runs, but Wolfpack could not listen on its address.
  const shut = shown(status({ tailscale: 'on' }), 'tailscale', NOW)
  assert.deepEqual(shut.is === 'note' && [shut.tone, shut.again], ['bad', true])
  // Only Tailscale, no home network: the Wi-Fi way says so and points to the other.
  const away = shown(status({ tailscale: 'on', ways: [tail] }), 'home', NOW)
  assert.deepEqual(away, { is: 'note', text: 'This PC is not in a home network right now.', fix: 'Connect it to your Wi-Fi, or use Tailscale.' })
})

test('phone sheet: a new code is asked for when there is none and shortly before one runs out', () => {
  assert.equal(fresh(status(), 'home', NOW), true, 'the sheet has just opened')
  assert.equal(fresh(status({ invite: code() }), 'home', NOW), false)
  assert.equal(fresh(status({ invite: code(home, RENEW + 1) }), 'home', NOW), false)
  assert.equal(fresh(status({ invite: code(home, RENEW) }), 'home', NOW), true)
  assert.equal(fresh(status({ invite: code(home, -5) }), 'home', NOW), true)
  assert.equal(fresh(status({ asking }), 'home', NOW), false, 'never while a phone is asking')
  assert.equal(fresh(status(), 'home', NOW, { joined: 'Pixel 12' }), false, 'not by itself after a phone was let in')
  assert.equal(fresh(status(), 'home', NOW, { making: true }), false, 'one is being made')
  assert.equal(fresh(status(), 'home', NOW, { failed: 'no' }), false, 'a failure is not tried again by itself')
  assert.equal(fresh(status(), 'tailscale', NOW), false, 'there is no such way')
  assert.equal(fresh(status({ tailscale: 'on', ways: [home, tail] }), 'tailscale', NOW), true)
  assert.equal(fresh(status({ on: false, ways: [] }), 'home', NOW), false)
  assert.equal(fresh(null, 'home', NOW), false)
})

test('phone sheet: the phone that was let in is the one that was not there before', () => {
  const a = phone('a'), b = phone('b')
  assert.equal(newcomer(['a'], [a, b]), b)
  assert.equal(newcomer(['a', 'b'], [a, b]), undefined, 'the answer was no')
  assert.equal(newcomer([], []), undefined)
})

test('phone sheet: a phone is here now, or was last seen some time ago', () => {
  assert.equal(seen(phone('a', { here: true, seen: NOW - 5 * HOUR }), NOW), 'here now')
  assert.equal(seen(phone('a'), NOW), 'not opened yet')
  assert.equal(seen(phone('a', { seen: NOW - 20e3 }), NOW), 'last seen just now')
  assert.equal(seen(phone('a', { seen: NOW + 5e3 }), NOW), 'last seen just now', 'a clock that is a little ahead')
  assert.equal(seen(phone('a', { seen: NOW - 12 * MIN }), NOW), 'last seen 12 minutes ago')
  assert.equal(seen(phone('a', { seen: NOW - 61 * MIN }), NOW), 'last seen 1 hour ago')
  assert.equal(seen(phone('a', { seen: NOW - 5 * HOUR }), NOW), 'last seen 5 hours ago')
  // Two hours ago is two hours ago, also when midnight lies between.
  const night = new Date(2026, 11, 23, 1, 0, 0).getTime()
  assert.equal(seen(phone('a', { seen: night - 2 * HOUR }), night), 'last seen 2 hours ago')
  assert.equal(seen(phone('a', { seen: new Date(2026, 11, 22, 9, 0, 0).getTime() }), NOW), 'last seen yesterday')
  assert.equal(seen(phone('a', { seen: new Date(2026, 11, 20, 22, 0, 0).getTime() }), NOW), 'last seen 3 days ago')
  assert.match(seen(phone('a', { seen: new Date(2026, 10, 2, 9, 0, 0).getTime() }), NOW), /^last seen on .*2/)
})

test('phone sheet: the line in Settings says where it answers, or why not', () => {
  assert.deepEqual(answers(null), { tone: 'wait', text: '' })
  assert.deepEqual(answers(status({ on: false, ways: [] })), { tone: 'off', text: 'Off. Turn it on to see your rooms on your phone, answer what agents ask and send them work.' })
  assert.deepEqual(answers(status()), { tone: 'on', text: 'Answers at', home: '192.168.178.20:4269' })
  assert.deepEqual(answers(status({ tailscale: 'on', ways: [home, tail] })), { tone: 'on', text: 'Answers at', home: '192.168.178.20:4269', tailscale: '100.101.102.103:4269' })
  assert.deepEqual(answers(status({ tailscale: 'on', ways: [tail] })), { tone: 'on', text: 'Answers at', tailscale: '100.101.102.103:4269' })
  assert.deepEqual(answers(status({ ways: [], error: 'This computer is not in a network right now.' })), { tone: 'bad', text: 'This computer is not in a network right now.' })
  assert.deepEqual(answers(status({ ways: [] })), { tone: 'wait', text: '' }, 'it is starting')
})

// Read back the way SVG reads a path: M moves to a column and a row, h draws along the row.
function painted(d: string, n: number): boolean[][] {
  const m = Array.from({ length: n }, () => new Array<boolean>(n).fill(false))
  const runs = [...d.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)]
  assert.equal(runs.map((r) => r[0]).join(''), d, 'nothing but runs of dark modules, each one module high')
  for (const [, x, y, w, back] of runs) {
    assert.equal(w, back)
    for (let i = 0; i < Number(w); i++) {
      assert.equal(m[Number(y)][Number(x) + i], false, 'no module is drawn twice')
      m[Number(y)][Number(x) + i] = true
    }
  }
  return m
}

test('phone sheet: the drawing is the code, module for module, inside a light border of four', () => {
  for (const text of ['http://192.168.178.20:4269/#p=abcdefghijk.' + 's'.repeat(43), code(tail, 0, 'a1b2c3d4e5f6a7').url, 'abc']) {
    const m = qr(text), { n, d } = drawing(text)
    assert.equal(QUIET, 4)
    assert.equal(n, m.length + 8)
    const p = painted(d, n)
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const inside = x >= 4 && y >= 4 && x < n - 4 && y < n - 4
      assert.equal(p[y][x], inside ? m[y - 4][x - 4] : false, `${text.length} characters: column ${x}, row ${y}`)
    }
  }
})

test('phone sheet: every module is a whole number of screen pixels, at any scaling', () => {
  for (const n of [29, 45, 49, 53, 57, 69]) for (const plate of [200, 272]) for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.5, 3]) {
    const side = fit(n, plate, dpr), module = side * dpr / n
    assert.ok(Math.abs(module - Math.round(module)) < 1e-9 && module >= 1, `${n} modules on ${plate} px at ${dpr}: ${module}`)
    assert.ok(side <= plate + 1e-9, 'never larger than its plate')
    assert.ok(side > plate - n / dpr, 'and as large as whole pixels allow')
  }
  assert.equal(fit(49, 272, 1), 245)
  assert.equal(fit(45, 272, 1), 270)
  assert.equal(fit(49, 272, 0), 245, 'a window that does not say its scaling counts as 1')
})

test('phone sheet: the hint after a minute names the likeliest reason, and only one', () => {
  assert.match(help('home', false).text, /same Wi-Fi/)
  assert.equal(help('home', false).tone, undefined)
  assert.deepEqual(help('home', null), help('home', false), 'the firewall has not been looked at yet')
  assert.match(help('tailscale', false).text, /Tailscale .* on your phone/)
  // A firewall that blocks the app is the reason, whatever else may be true.
  assert.match(help('home', true).text, /^Windows’ firewall blocks Wolfpack\..*Allow an app/)
  assert.equal(help('home', true).tone, 'bad')
  assert.deepEqual(help('tailscale', true), help('home', true))
})

test('phone sheet: it opens on the way used last, as long as that way is there', () => {
  const both = status({ tailscale: 'on', ways: [home, tail] })
  assert.equal(first(both, 'tailscale'), 'tailscale')
  assert.equal(first(both, 'home'), 'home')
  assert.equal(first(both, 'nonsense'), 'home')
  assert.equal(first(status(), 'tailscale'), 'home', 'Tailscale is gone since then')
  assert.equal(first(status({ tailscale: 'on', ways: [tail] }), 'home'), 'tailscale', 'no home network, but Tailscale')
  assert.equal(first(status({ ways: [] }), 'tailscale'), 'home')
  assert.equal(first(null, 'tailscale'), 'home')
})

test('phone sheet: a code made from a room says which room', () => {
  assert.equal(roomOf(code(home, INVITE.ms, 'a1b2c3d4e5f6a7').url), 'a1b2c3d4e5f6a7')
  assert.equal(roomOf(code().url), undefined)
  assert.equal(roomOf('http://192.168.178.20:4269/?r=nope#p=a.b'), undefined, 'only what stands behind the #')
  assert.equal(roomOf(''), undefined)
})

// A picture of a code as a window shows it: `px` pixels to a module, on a white plate with a light
// border of `quiet` modules, set into a dark page, as a PNG.
function picture(m: boolean[][], o: { px?: number; quiet?: number; pad?: number; mirror?: boolean; invert?: boolean } = {}): Buffer {
  const { px = 5, quiet = 4, pad = 37 } = o
  const n = m.length + 2 * quiet, side = n * px + 2 * pad
  const rows: Buffer[] = []
  for (let y = 0; y < side; y++) {
    const row = Buffer.alloc(1 + side * 3)
    for (let x = 0; x < side; x++) {
      const col = Math.floor((x - pad) / px) - quiet, line = Math.floor((y - pad) / px) - quiet
      const plate = x >= pad && y >= pad && x < side - pad && y < side - pad
      const dark = plate ? !!m[line]?.[o.mirror ? m.length - 1 - col : col] : true
      row.fill((o.invert ? !dark : dark) ? 12 : 255, 1 + x * 3, 4 + x * 3)
    }
    rows.push(row)
  }
  const chunk = (type: string, body: Buffer) => {
    const out = Buffer.alloc(12 + body.length)
    out.writeUInt32BE(body.length, 0)
    out.write(type, 4, 'latin1')
    body.copy(out, 8)
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(side, 0)
  head.writeUInt32BE(side, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}

// The probe reads the code back out of a picture of the window with test/lab/qrread.mjs. That
// reader has to find what a camera finds, and nothing a camera would not.
test('phone sheet: the lab’s reader reads a code out of a picture, at any size and version', () => {
  const texts = ['abc', 'http://127.0.0.1:4269/#p=abcdefghijk.' + 's'.repeat(43), code(tail, 0, 'a1b2c3d4e5f6a7').url, 'Grüße 👋 '.repeat(9), 'x'.repeat(300), 'y'.repeat(412)]
  for (const text of texts) for (const px of [4, 5, 6, 11]) assert.equal(scan(picture(qr(text), { px })), text, `${text.length} characters at ${px} pixels`)
  assert.equal(scan(picture(qr(texts[1]), { quiet: 9, pad: 3 })), texts[1], 'more light around it does no harm')
})

test('phone sheet: the lab’s reader finds nothing a camera would not', () => {
  const m = qr('http://127.0.0.1:4269/#p=abcdefghijk.' + 's'.repeat(43))
  assert.throws(() => scan(picture(m, { mirror: true })), /top left, top right and bottom left/)
  assert.throws(() => scan(picture(m, { quiet: 3 })), /light border/)
  assert.throws(() => scan(picture(m, { quiet: 0 })), /corner squares|light border/)
  assert.throws(() => scan(picture(m, { quiet: 4, pad: 0 }).subarray(0, 400)), Error, 'half a file')
  assert.throws(() => scan(picture(m, { invert: true })), /corner squares|light border/)
  // One module wrong in the data, and the block's own check says so.
  const wrong = m.map((row) => row.slice())
  wrong[20][20] = !wrong[20][20]
  assert.throws(() => scan(picture(wrong)), /does not pass its check/)
  // Turned on its diagonal, the corner squares stand where they should and the format does not.
  const turned = m.map((_, y) => m.map((row) => row[y]))
  assert.throws(() => scan(picture(turned)), /format|check/)
})
