import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir, type NetworkInterfaceInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { PhoneAccess } from '../electron/phone'
import { placeAttachments } from '../electron/attachments'
import { Uploads } from '../electron/phone/calls'
import { homes, near, tailscale } from '../electron/phone/net'
import { pageFiles } from '../electron/phone/page'
import { Invite, Phones } from '../electron/phone/phones'
import { Engine } from '../electron/room/engine'
import { ask as askShell } from '../electron/shell'
import { Store } from '../electron/store'
import { resetPath } from '../electron/system'
import { about, apply, Frames, FROM, INVITE, pack, unpack, use, type Down, type PhoneStatus } from '../shared/phone'
import * as page from '../shared/seal'
import type { Access, Event, Live, PlanLimits, Settings } from '../shared/types'
import { fakeBins } from './lab/environment.mjs'

// The computer's side of Wolfpack on a phone: a real server, on this computer alone, and a phone
// made of the page's own half of the encryption.

const words = (s: string) => new TextEncoder().encode(s)
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until<T>(get: () => T | Promise<T>, what: string): Promise<NonNullable<T>> {
  for (const end = Date.now() + 8000; ;) {
    const v = await get()
    if (v) return v as NonNullable<T>
    assert.ok(Date.now() < end, `waited too long for ${what}`)
    await wait(10)
  }
}
const from64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'))
const cipher = {
  seal: (t: string) => `sealed:${Buffer.from(t).toString('base64')}`,
  open: (t: string) => { if (!t.startsWith('sealed:')) throw new Error('not mine'); return Buffer.from(t.slice(7), 'base64').toString() },
}

class Handset {
  id = ''
  key = new Uint8Array(0)
  session = ''
  n = 0
  heard: Down[] = []
  over = false
  // What a phone knows of the work in the room it follows, put together from what it is sent.
  live: Live | null = null
  private s = new Uint8Array(0)
  private cut?: AbortController
  constructor(readonly url: string) {}

  post(path: string, who: string, body: Uint8Array, headers: Record<string, string> = {}) {
    return fetch(this.url + path, { method: 'POST', headers: { [FROM]: who, ...headers }, body: body as BodyInit })
  }
  async pair(link: string, nonce = randomBytes(16).toString('base64url'), name = 'Pixel 12', secret?: string) {
    const [invite, real] = link.split('#p=')[1].split('&')[0].split('.')
    const key = page.derive(from64(secret ?? real), invite, use.invite)
    const r = await this.post('/pair', invite, page.seal(key, about.pair(invite, 'up'), pack({ nonce, name, kind: 'Chrome on Android' })))
    if (!r.ok) return { status: r.status }
    const { head } = unpack(page.unseal(key, about.pair(invite, 'down'), new Uint8Array(await r.arrayBuffer())))
    if (head.key) { this.id = head.id; this.key = from64(head.key) }
    return { status: 200, nonce, digits: page.digits(from64(real), nonce), ...head }
  }
  async open() {
    const r = randomBytes(8).toString('base64url')
    const a = await this.post('/open', this.id, page.seal(this.key, about.open(this.id, 'up'), pack({ r })))
    if (!a.ok) return a.status
    this.session = unpack(page.unseal(this.key, about.open(this.id, 'down', r), new Uint8Array(await a.arrayBuffer()))).head.s
    this.s = page.derive(this.key, this.session, use.session)
    this.n = 0
    return 200
  }
  sealed(n: number, up: unknown, body?: Uint8Array) { return page.seal(this.s, about.call(this.session, n, 'up'), pack(up, body)) }
  async up(up: unknown, body?: Uint8Array) {
    const n = ++this.n
    const r = await this.post('/call', `${this.session}.${n}`, this.sealed(n, up, body))
    assert.equal(r.status, 200, `the call went through, not ${r.status}`)
    return unpack(page.unseal(this.s, about.call(this.session, n, 'down'), new Uint8Array(await r.arrayBuffer())))
  }
  async call(n: string, ...a: unknown[]) {
    const { head } = await this.up({ n, a, id: randomBytes(8).toString('base64url') })
    if ('e' in head) throw new Error(head.e)
    return head.v
  }
  async follow(head: object = {}) {
    const cut = this.cut = new AbortController()
    this.over = false
    const n = ++this.n, frames = new Frames()
    const r = await fetch(`${this.url}/stream`, { method: 'POST', headers: { [FROM]: `${this.session}.${n}` }, body: this.sealed(n, head) as BodyInit, signal: cut.signal })
    assert.equal(r.status, 200)
    const s = this.s, session = this.session
    void (async () => {
      let i = 0
      try {
        for await (const piece of r.body!) for (const f of frames.take(piece)) {
          const down = unpack(page.unseal(s, about.frame(session, n, i++), f)).head as Down
          if (down.t === 'room') this.live = down.v?.live ?? null
          if (down.t === 'live') this.live = apply(this.live, down.v)
          this.heard.push(down)
        }
      } catch {}
      // A new line ends the one before it.
      if (this.cut === cut) this.over = true
    })()
  }
  hear<T extends Down['t']>(t: T, ok: (d: Extract<Down, { t: T }>) => boolean = () => true) {
    return until(() => this.heard.find((d): d is Extract<Down, { t: T }> => d.t === t && ok(d as Extract<Down, { t: T }>)), `"${t}" on the phone`)
  }
  hang() { this.cut?.abort() }
}

async function desk(t: TestContext, set: Partial<NonNullable<Settings['phone']>> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-phone-'))
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), ['claude', 'codex'])
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
  const store = new Store(join(root, 'data'), cipher)
  store.saveSettings({ phone: { on: true, port: 42690, ...set } })
  let phone: PhoneAccess
  const statuses: PhoneStatus[] = [], asked: string[] = [], tray: boolean[] = [], awake: boolean[] = [], shown: string[] = []
  const engine = new Engine(store, { emit: (c: string, v: unknown) => phone?.tell(c, v), notify: () => {}, packs: () => [] })
  const work = join(root, 'work', 'shop')
  mkdirSync(work, { recursive: true })
  const hooks: ConstructorParameters<typeof PhoneAccess>[0] = {
    store, cipher, loopback: true, emit: (s) => statuses.push(s), tray: (on) => tray.push(on), awake: (on) => awake.push(on), asks: (n) => asked.push(n),
    page: () => new Map([['/phone.html', { type: 'text/html; charset=utf-8', body: Buffer.from('<!doctype html>') }]]),
    host: {
      engine, store, pc: 'DESK', version: '1.2.3', defaults: () => ({ crew: ['claude'], workspace: work }), folder: (what) => join(root, 'work', what.split(' ')[0].toLowerCase()),
      into: (room, files) => placeAttachments(store.room(room)?.workspace, store.dir, files), picture: (path) => { shown.push(path); return { src: `data:image/png;base64,${Buffer.from('small').toString('base64')}` } },
      limits: () => ({ claude: { agent: 'claude', plan: 'Max', windows: [], at: 1, login: 'a-login-mark' } as unknown as PlanLimits }), mark: (r, p) => engine.mark(r, p),
    },
  }
  phone = new PhoneAccess(hooks)
  await engine.refresh()
  await phone.start()
  t.after(async () => { phone.stop(); engine.stopAll(); store.flush(); await wait(20) })
  const url = () => phone.status().ways[0].url
  // Let in the whole way, as a person does it.
  const paired = async (name?: string) => {
    const h = new Handset(url()), link = (await phone.invite('home')).invite!.url
    const first = await h.pair(link, undefined, name)
    phone.let(phone.status().asking!.id, true)
    await h.pair(link, first.nonce, name)
    assert.equal(await h.open(), 200)
    return h
  }
  return { root, store, engine, phone, hooks, work, statuses, asked, tray, awake, shown, url, paired, room: () => engine.create({ crew: ['claude'], workspace: work }) }
}

test('phone: a code lets one phone in, and only after a yes on the computer', async (t) => {
  const d = await desk(t)
  const link = (await d.phone.invite('home')).invite!.url
  assert.match(link, /^http:\/\/127\.0\.0\.1:\d+\/#p=[\w-]{11}\.[\w-]{43}$/)
  const mine = new Handset(d.url()), other = new Handset(d.url())
  const first = await mine.pair(link, undefined, 'My\u202e phone\n')
  assert.equal(first.wait, true)
  const asking = d.phone.status().asking!
  assert.deepEqual([asking.name, asking.kind, asking.digits, d.asked], ['My phone', 'Chrome on Android', first.digits, ['My phone']])
  assert.equal(d.phone.status().invite, undefined, 'the code is not shown once a phone has it')
  // Someone who saw the code too, while mine waits: refused, and mine still waits.
  assert.equal((await other.pair(link)).no, true)
  assert.equal((await mine.pair(link, first.nonce)).wait, true)
  assert.equal(mine.id, '')
  d.phone.let('something else', true)
  assert.equal(d.phone.status().phones.length, 0)
  d.phone.let(asking.id, true)
  assert.equal((await mine.pair(link, first.nonce)).pc, 'DESK')
  assert.equal((await other.pair(link)).no, true)
  assert.equal(await mine.open(), 200)
  assert.deepEqual(d.phone.status().phones.map((p) => [p.name, p.here]), [['My phone', false]])

  // A no, and a code that was replaced by a newer one.
  const again = (await d.phone.invite('home')).invite!.url, last = new Handset(d.url())
  const asked = await last.pair(again)
  d.phone.let(d.phone.status().asking!.id, false)
  assert.equal((await last.pair(again, asked.nonce)).no, true)
  assert.equal((await last.pair(link)).status, 403)
  assert.equal(d.phone.status().phones.length, 1)
})

test('phone: a code ends after five wrong tries and after five minutes', async (t) => {
  const d = await desk(t)
  const link = (await d.phone.invite('home')).invite!.url
  const wrong = randomBytes(32).toString('base64url')
  for (let i = 0; i < 5; i++) assert.equal((await new Handset(d.url()).pair(link, undefined, 'x', wrong)).status, 403)
  assert.equal((await new Handset(d.url()).pair(link)).status, 403, 'the right secret comes too late')
  assert.equal(d.phone.status().invite, undefined)

  let now = 1e12
  const invite = new Invite('DESK', () => {}, () => now)
  const key = page.derive(from64(invite.secret), invite.id, use.invite)
  now += INVITE.ms + 1
  const told = invite.ask(page.seal(key, about.pair(invite.id, 'up'), pack({ nonce: 'n'.repeat(20), name: 'a', kind: 'b' })), '192.168.1.9')
  assert.equal(unpack(page.unseal(key, about.pair(invite.id, 'down'), new Uint8Array(told!))).head.no, true)
  assert.equal(invite.asking, undefined)
})

test('phone: a phone nobody answered in time is not asked about any more', async (t) => {
  const d = await desk(t)
  // The code keeps its own clock from the moment it is made, so the clock is set before that.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const link = (await d.phone.invite('home')).invite!.url
  const late = new Handset(d.url())
  const first = await late.pair(link)
  const asking = d.phone.status().asking!
  assert.equal(asking.digits, first.digits)
  // Still within the minute a phone has to fetch its answer: the person may say yes.
  t.mock.timers.tick(INVITE.ms + 30e3)
  assert.equal(d.phone.status().asking?.id, asking.id)
  assert.equal((await late.pair(link, first.nonce)).wait, true, 'the phone waits as long as the card does')
  t.mock.timers.tick(30e3 + 1)
  assert.equal((await late.pair(link, first.nonce)).status, 403, 'the phone is turned away by now')
  assert.equal(d.phone.status().asking, undefined, 'so the computer stops asking')
  d.phone.let(asking.id, true)
  assert.equal(d.phone.status().phones.length, 0, 'and a yes that comes too late lets in nobody')
})

test('phone: another window cannot replace a pending approval or turn access back on', async (t) => {
  const d = await desk(t), mine = new Handset(d.url())
  const link = (await d.phone.invite('home')).invite!.url
  const first = await mine.pair(link)
  const id = d.phone.status().asking!.id
  assert.equal((await d.phone.invite('home')).asking?.id, id)
  assert.equal((await mine.pair(link, first.nonce)).wait, true)
  const wrong = randomBytes(32).toString('base64url')
  for (let i = 0; i < INVITE.tries; i++) await mine.pair(link, undefined, 'x', wrong)
  assert.equal(d.phone.status().asking, undefined)
  d.phone.let(id, true)
  assert.equal(d.phone.status().phones.length, 0)
  await d.phone.set({ on: false })
  assert.equal((await d.phone.invite('home')).on, false, 'a late refresh cannot undo Turn off')
})

test('phone: the answer reaches the right phone even when a new code is already on screen', async (t) => {
  const d = await desk(t), mine = new Handset(d.url())
  const one = (await d.phone.invite('home')).invite!.url
  const first = await mine.pair(one)
  d.phone.let(d.phone.status().asking!.id, false)
  const two = (await d.phone.invite('home')).invite!.url
  assert.equal((await mine.pair(one, first.nonce)).no, true)
  assert.equal((await mine.pair(one)).no, true, 'a page loaded again hears the no, not that the code ran out')
  const second = await mine.pair(two)
  d.phone.let(d.phone.status().asking!.id, true)
  const three = (await d.phone.invite('home')).invite!.url
  assert.equal((await mine.pair(two, second.nonce)).pc, 'DESK')
  assert.equal(await mine.open(), 200)
  assert.equal((await mine.pair(two, second.nonce)).status, 403, 'the key has been collected')
  d.phone.uninvite(two)
  assert.equal(d.phone.status().invite?.url, three, 'an earlier window cannot close a different code')
  d.phone.uninvite(three)
  assert.equal(d.phone.status().invite, undefined)
})

test('phone: mode and name changes arrive on the current line', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  await h.follow({ room })
  await h.hear('room')
  await d.phone.set({ access: 'plan' })
  d.phone.rename(h.id, 'Pocket')
  const { v } = await h.hear('hello', (x) => x.v.phone.name === 'Pocket')
  assert.deepEqual(v.access, ['plan'])
  assert.equal(h.over, false)
})

test('phone: a call counts once, in any order, and nothing opens without the key', async (t) => {
  const d = await desk(t), h = await d.paired()
  const up = { n: 'search', a: ['x'] }
  const at = (n: number, body = h.sealed(n, up)) => h.post('/call', `${h.session}.${n}`, body).then((r) => r.status)
  assert.equal(await at(5), 200)
  assert.equal(await at(3), 200, 'one that was overtaken')
  assert.equal(await at(5), 403, 'caught and sent again')
  assert.equal(await at(6, h.sealed(5, up)), 403, 'a number that is not its own')
  assert.equal(await at(2000), 200)
  assert.equal(await at(900), 403, 'too long ago')
  assert.equal(await at(Number.NaN), 403)
  assert.equal((await h.post('/call', 'nobody.1', h.sealed(1, up))).status, 409, 'the app was started again')
  const stranger = new Handset(d.url())
  Object.assign(stranger, { id: h.id, key: new Uint8Array(randomBytes(32)) })
  assert.equal(await stranger.open(), 403)
  stranger.id = 'someone'
  assert.equal(await stranger.open(), 401)
  // Taken off the list: told so, and out at once.
  h.n = 3000
  await h.follow()
  await h.hear('hello')
  assert.equal(d.phone.status().phones[0].here, true)
  d.phone.remove(h.id)
  await h.hear('bye', (b) => b.why === 'removed')
  await until(() => h.over, 'the line to end')
  assert.equal(await at(3100), 409)
  assert.equal(await h.open(), 401)
})

test('phone: only its own page and this address are answered', async (t) => {
  const d = await desk(t), { port } = new URL(d.url())
  const ask = (o: { method?: string; path?: string; headers?: Record<string, string>; body?: string }) => new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((ok, no) => {
    const r = request({ host: '127.0.0.1', port, method: o.method ?? 'GET', path: o.path ?? '/', headers: { ...o.headers }, agent: false }, (res) => {
      let body = ''
      res.on('data', (b) => { body += b })
      res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, body }))
    })
    r.on('error', no)
    r.end(o.body)
  })
  const home = await ask({})
  assert.deepEqual([home.status, home.body], [200, '<!doctype html>'])
  assert.match(String(home.headers['content-security-policy']), /default-src 'none'.*frame-ancestors 'none'/)
  assert.equal(home.headers['cache-control'], 'no-store')
  for (const path of ['/index.html', '/../main.cjs', '/%2e%2e/main.cjs', '/assets/nothing.js', '/phones.json']) assert.equal((await ask({ path })).status, 404, path)
  assert.equal((await ask({ headers: { host: `evil.example:${port}` } })).status, 421)
  assert.equal((await ask({ method: 'POST', path: '/open', headers: { origin: 'http://evil.example' } })).status, 403)
  assert.equal((await ask({ method: 'POST', path: '/open', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
  assert.equal((await ask({ method: 'POST', path: '/open' })).status, 400)
  assert.equal((await ask({ method: 'OPTIONS', path: '/call' })).status, 405)
  assert.equal((await ask({ method: 'PUT', path: '/' })).status, 405)
  assert.equal((await ask({ method: 'POST', path: '/anything' })).status, 404)
  assert.equal((await ask({ method: 'POST', path: '/open', headers: { [FROM]: 'x' }, body: 'x'.repeat(5000) })).status, 413)
  // Who keeps missing has to wait.
  let status = 0
  for (let i = 0; i < 31; i++) status = (await ask({ method: 'POST', path: '/open', headers: { [FROM]: 'x' }, body: 'y' })).status
  assert.equal(status, 429)
})

test('phone: what is not in the table does not exist, and modes and approvals stay below the computer', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id, other = d.room().id
  for (const n of ['keys', 'settings:set', 'room:workspace', 'accounts:add', '__proto__', 'constructor', 'toString', '']) await assert.rejects(h.call(n, room), /A phone cannot do that/, n)
  for (const bad of [null, 7, {}, '..', '../data', 'nope', 'x'.repeat(200)]) await assert.rejects(h.call('stop', bad), /room is gone/)
  await assert.rejects(h.call('send', room, '  !del /s'), /Commands run on the computer only/)
  await assert.rejects(h.call('send', room, ' '), /empty/)
  await assert.rejects(h.call('send', room, 'x', { access: 'god' }), /mode/)
  await assert.rejects(h.call('send', room, 'x', { files: ['C:\\Windows\\win.ini'] }))

  const got: unknown[] = []
  const send = d.engine.send.bind(d.engine)
  d.engine.send = ((_id: string, text: string, access: Access, o: object) => { got.push([text, access, (o as { from?: string }).from]) }) as typeof send
  await h.call('send', room, 'a', { access: 'full' })
  await h.call('send', room, 'b', { access: 'plan' })
  await h.call('send', room, 'c')
  await d.phone.set({ access: 'ask' })
  await h.call('send', room, 'd', { access: 'workspace' })
  // A settings file that says more than the app ever offers.
  d.store.saveSettings({ phone: { ...d.store.settings.phone!, access: 'full' as 'ask' } })
  await h.call('send', room, 'e', { access: 'full' })
  d.engine.send = send
  assert.deepEqual(got, [['a', 'workspace', 'phone'], ['b', 'plan', 'phone'], ['c', 'workspace', 'phone'], ['d', 'ask', 'phone'], ['e', 'workspace', 'phone']])

  // A command that waits is answered for once, by its own room, and never for good.
  const said = askShell('run-1')
  d.engine.live(room).runs.push({ id: 'run-1', who: 'claude', command: 'npm publish', cwd: d.work, state: 'asking', out: '', started: 1 } as Live['runs'][number])
  assert.equal(await h.call('answer', other, 'run-1', 'once'), false)
  assert.equal(await h.call('answer', room, 'run-1', 'always'), false)
  assert.equal(await h.call('answer', room, 'run-1', 'once'), true)
  assert.equal(await said, 'once')

  const card = { id: 'card-1', at: 1, kind: 'decide', text: 'Which one?', options: [{ label: 'Left', action: { type: 'none' } }, { label: 'Right', action: { type: 'none' } }] } as unknown as Event
  d.store.append(room, card)
  assert.equal(await h.call('decide', other, 'card-1', 0), false)
  for (const n of [-1, 2, 0.5, 'x']) assert.equal(await h.call('decide', room, 'card-1', n), false)
  assert.equal(await h.call('decide', room, 'card-1', 1), true)
  assert.equal(await h.call('decide', room, 'card-1', 0), false, 'it was answered')
  assert.ok(d.store.events(room).some((e) => e.kind === 'chose' && e.label === 'Right'))
})

test('phone: nothing of a login, a key or a path leaves the computer', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  d.store.setKey('openrouter', 'sk-very-secret')
  d.store.update(room, (m) => { m.sessions = { claude: 'session-of-claude' } })
  await h.follow({ room })
  const { v } = await h.hear('hello')
  await h.hear('room')
  d.phone.tell('limits', {})
  await h.hear('limits')
  assert.deepEqual([v.pc, v.version, v.phone.id, v.access, v.screen], ['DESK', '1.2.3', h.id, ['plan', 'ask', 'workspace'], false])
  assert.deepEqual([v.rooms.map((r) => r.folder), v.limits.claude.plan], [['shop'], 'Max'])
  const all = JSON.stringify(h.heard)
  for (const no of ['a-login-mark', 'sk-very-secret', 'session-of-claude', JSON.stringify(d.root).slice(1, -1), Buffer.from(h.key).toString('base64url')]) assert.ok(!all.includes(no), no)
  // And the phone's key lies on the disk only sealed.
  const kept = readFileSync(join(d.store.dir, 'phones.json'), 'utf8')
  assert.ok(!kept.includes(Buffer.from(h.key).toString('base64url')) && kept.includes('sealed:'))
  const later = new Phones(join(d.store.dir, 'phones.json'), cipher)
  assert.deepEqual(later.get(h.id)?.key, h.key)
  assert.equal(new Phones(join(d.store.dir, 'phones.json'), { ...cipher, open: () => { throw new Error('another computer') } }).list().length, 0)
})

test('phone: it gets the files a room shows and no others', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  const put = (path: string, body = 'x') => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, body); return path }
  const made = put(join(d.work, 'made.png')), hidden = put(join(d.root, 'private.png')), text = put(join(d.work, '.env'), 'SECRET=1')
  put(join(d.work, 'clip.mp4'), 'a video')
  put(join(d.work, 'talk.png'))
  put(join(d.work, 'code.png'))
  d.store.append(room, { id: 'i', at: 1, kind: 'image', by: 'claude', for: 'claude', prompt: 'p', path: made })
  d.store.append(room, { id: 's', at: 2, kind: 'say', who: 'claude', text: 'Here: ![the clip](clip.mp4), ![](.env) and ![](\\\\server\\share\\a.png). `![](code.png)` is how one writes it, and talk.png is only talked about.', acts: [] })
  // Naming a file in a message of one's own is no way to get it.
  d.store.append(room, { id: 'y', at: 3, kind: 'you', text: `show ${hidden}` })
  const file = async (path: unknown, wide?: number) => { const r = await h.up({ n: 'file', a: [room, path, wide] }); return r.head.e ? String(r.head.e) : [r.head.v.name, r.head.v.type, Buffer.from(r.body).toString()] }
  const mark = ((await h.call('event', room, 'i')) as { path: string }).path
  assert.match(mark, /^\/shown\/[\da-f]{16}-[\da-z]+\/made\.png$/)
  assert.deepEqual(await file(mark), ['made.png', 'image/png', 'x'])
  // The same file written again is another picture to a phone that kept the first one.
  writeFileSync(made, 'newer file')
  utimesSync(made, new Date(Date.now() + 5000), new Date(Date.now() + 5000))
  const again = ((await h.call('event', room, 'i')) as { path: string }).path
  assert.notEqual(again, mark, 'the mark did not change with the file')
  assert.deepEqual(await file(again), ['made.png', 'image/png', 'newer file'])
  writeFileSync(made, 'x')
  assert.deepEqual(await file(mark), ['made.png', 'image/png', 'x'])
  assert.deepEqual(await file(mark, 800), ['made.png', 'image/png', 'small'])
  assert.deepEqual(await file('clip.mp4'), ['clip.mp4', 'video/mp4', 'a video'])
  for (const no of [hidden, made, text, 'talk.png', 'code.png', '/shown/0123456789abcdef/private.png', '.env', '\\\\server\\share\\a.png', '../../private.png', '', 7, null, 'a\0b.png']) assert.match(String(await file(no)), /not part of this room/, String(no))
  assert.deepEqual(d.shown, [made])
})

test('attachments: Home pastes move once, selected files and unsuccessful transfers stay put', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-attach-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const data = join(root, 'data'), stage = join(data, 'attachments'), work = join(root, 'work')
  mkdirSync(stage, { recursive: true })
  mkdirSync(join(work, '.git', 'info'), { recursive: true })
  const paste = join(stage, 'pasted-140l-2026-12-24-1234abcd.txt'), image = join(stage, '2026-12-24-f00cdafe.png')
  const own = join(root, '2026-12-24-1234abcd.png'), other = join(stage, 'family.jpg')
  for (const f of [paste, image, own, other]) writeFileSync(f, f)
  const [a, b, c, d] = placeAttachments(work, data, [paste, image, own, other])
  for (const [file, contents] of [[a, paste], [b, image], [c, own], [d, other]]) {
    assert.equal(dirname(file), join(work, '.wolfpack', 'attachments'))
    assert.equal(readFileSync(file, 'utf8'), contents)
  }
  assert.deepEqual(readdirSync(stage), ['family.jpg'])
  assert.equal(readFileSync(own, 'utf8'), own)
  assert.deepEqual(placeAttachments(work, data, [a, b]), [a, b])
  assert.equal(readFileSync(join(work, '.git', 'info', 'exclude'), 'utf8').trim(), '.wolfpack/')
  writeFileSync(paste, 'still needed')
  assert.deepEqual(placeAttachments(own, data, [paste]), [paste], 'the destination is a file')
  const linked = join(root, 'linked')
  mkdirSync(linked)
  fs.symlinkSync(work, join(linked, '.wolfpack'), 'junction')
  assert.deepEqual(placeAttachments(linked, data, [paste]), [paste], 'a junction cannot redirect the transfer')
  assert.equal(readFileSync(paste, 'utf8'), 'still needed')

  // Simulate a room on another volume with a source that is initially locked.
  const rename = fs.renameSync, unlink = fs.unlinkSync
  try {
    fs.renameSync = () => { throw Object.assign(new Error('Different drives'), { code: 'EXDEV' }) }
    fs.unlinkSync = (f) => { if (f === paste) throw new Error('Locked'); unlink(f) }
    const before = readdirSync(dirname(a))
    assert.deepEqual(placeAttachments(work, data, [paste]), [paste])
    assert.deepEqual(readdirSync(dirname(a)), before)
    fs.unlinkSync = unlink
    const [across, same] = placeAttachments(work, data, [paste, paste])
    assert.equal(across, same)
    assert.equal(readFileSync(across, 'utf8'), 'still needed')
    assert.ok(!fs.existsSync(paste))
  } finally { fs.renameSync = rename; fs.unlinkSync = unlink }
})

test('phone: files arrive in pieces and belong to the phone that sent them', async (t) => {
  const d = await desk(t), h = await d.paired(), two = await d.paired('Second'), room = d.room().id
  const put = (who: Handset, f: object, body: string) => who.up({ n: 'put', a: [f], id: randomBytes(8).toString('hex') }, words(body)).then((r) => r.head)
  const f = { id: 'file-one-1', name: '../../evil:name.PNG', size: 6 }
  assert.deepEqual((await put(h, { ...f, at: 0 }, 'abc')).v, { got: 3 })
  assert.deepEqual((await put(h, { ...f, at: 0 }, 'abc')).v, { got: 3 }, 'sent twice')
  assert.match((await put(h, { ...f, at: 5 }, 'f')).e, /sent again/)
  await assert.rejects(h.call('send', room, 'look', { files: [f.id] }), /did not arrive whole/)
  assert.deepEqual((await put(h, { ...f, at: 3 }, 'def')).v, { got: 6, file: f.id })
  assert.match((await put(h, { id: 'big', name: 'b', size: 26 * 2 ** 20, at: 0 }, 'x')).e, /25 MB/)
  await assert.rejects(two.call('send', room, 'look', { files: [f.id] }), /did not arrive whole/)
  let files: string[] = []
  d.engine.send = ((_r: string, _t: string, _a: Access, o: { files?: string[] }) => { files = o.files ?? [] }) as typeof d.engine.send
  await h.call('send', room, 'look', { files: [f.id] })
  assert.equal(readFileSync(files[0], 'utf8'), 'abcdef')
  const sent = files[0]
  assert.equal(dirname(sent), join(d.store.room(room)!.workspace, '.wolfpack', 'attachments'))
  assert.match(sent, /\.PNG$/)
  assert.deepEqual(readdirSync(join(d.store.dir, 'attachments')), ['from-phone'], 'no other copy in the data folder')
  await h.call('send', room, 'again', { files: [f.id] })
  assert.deepEqual(files, [sent], 'the upload id now points to the file in the room')
  // Taken off the message again, it goes from the computer too, and one that was sent stays.
  const waiting = () => readdirSync(join(d.store.dir, 'attachments', 'from-phone'))
  assert.deepEqual((await put(h, { id: 'file-two-2', name: 'b.png', size: 3, at: 0 }, 'abc')).v, { got: 3, file: 'file-two-2' })
  assert.equal(waiting().length, 1)
  await h.call('drop', [f.id, 'file-two-2'])
  assert.deepEqual([waiting(), readFileSync(files[0], 'utf8')], [[], 'abcdef'])
  await assert.rejects(h.call('send', room, 'look', { files: ['file-two-2'] }), /did not arrive whole/)
})

test('phone: a new room goes to a folder the computer knows, with agents that are ready', async (t) => {
  const d = await desk(t), h = await d.paired()
  d.room()
  await h.follow()
  const { v } = await h.hear('hello')
  assert.deepEqual(v.folders.map((f) => f.name), ['shop'])
  d.engine.send = (() => {}) as typeof d.engine.send
  const there = await h.call('create', 'Fix the cart', { folder: v.folders[0].id, crew: ['codex', 'nobody'] })
  assert.deepEqual([d.store.room(there)!.workspace, d.store.room(there)!.crew], [d.work, ['codex']])
  const fresh = await h.call('create', 'Logo for the shop')
  assert.deepEqual([d.store.room(fresh)!.workspace, d.store.room(fresh)!.crew], [join(d.root, 'work', 'logo'), ['claude']])
  await assert.rejects(h.call('create', 'x', { folder: d.root }), /folder is not there/)
  await assert.rejects(h.call('create', 'x', { crew: ['nobody'] }), /No agent is ready/)
  await assert.rejects(h.call('create', '!whoami'), /computer only/)
})

test('phone: a message sent twice because its answer got lost runs once', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  let n = 0
  d.engine.send = (() => { n++ }) as typeof d.engine.send
  const up = { n: 'send', a: [room, 'once'], id: 'same-id-1234' }
  await h.up(up)
  assert.equal(await h.open(), 200)
  await h.up(up)
  assert.equal(n, 1)
  await d.phone.set({ on: false })
  await wait(50)
  await d.phone.set({ on: true })
  const resumed = Object.assign(new Handset(d.url()), { id: h.id, key: h.key })
  assert.equal(await resumed.open(), 200)
  await resumed.up(up)
  assert.equal(n, 1, 'a lost reply and an access toggle must not run a task twice')
  await resumed.up({ ...up, id: 'other-id-1234' })
  assert.equal(n, 2)
  assert.match((await resumed.up({ n: 'send', a: [room, 'x'] })).head.e, /cannot do that/, 'a change without an id')
})

test('phone: the room comes down the stream whole and in order while an agent works', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  await h.follow({ room })
  await h.hear('room')
  assert.equal(h.heard[0].t, 'hello')
  await h.call('send', room, 'Find out what people think of agent limits', { access: 'workspace' })
  await d.engine.idle(room)
  const events = d.store.events(room)
  const last = events.at(-1)!
  await h.hear('event', (e) => e.v.id === last.id)
  assert.deepEqual(h.heard.flatMap((x) => (x.t === 'event' ? [x.v.id] : [])), events.map((e) => e.id))
  assert.equal((events[0] as { from?: string }).from, 'phone')
  await until(() => h.live && !h.live.active && !h.live.turns.length, 'the end of the work')
  // Away for a while, and only what is new when it is back.
  h.hang()
  await until(() => !d.phone.status().phones[0].here, 'the phone to be gone')
  d.store.append(room, { id: 'later', at: Date.now(), kind: 'note', text: 'While you were away' })
  h.heard = []
  await h.follow({ room, after: last.id })
  const back = await h.hear('room')
  assert.deepEqual([back.v!.after, back.v!.events.map((e) => e.id)], [last.id, ['later']])
  // A room that is gone by then says so and leaves the line up.
  h.heard = []
  await h.follow({ room: 'gone' })
  assert.equal((await h.hear('room')).v, null)
  assert.equal(h.over, false)
})

test('phone: off means off, and on again finds the same phones', async (t) => {
  const d = await desk(t), h = await d.paired(), url = d.url()
  assert.deepEqual([d.tray.at(-1), d.awake.at(-1)], [true, true])
  await h.follow()
  await h.hear('hello')
  await d.phone.set({ on: false })
  await h.hear('bye', (b) => b.why === 'off')
  assert.deepEqual([d.phone.status().on, d.phone.status().ways, d.tray.at(-1), d.awake.at(-1)], [false, [], false, false])
  await assert.rejects(fetch(url))
  assert.equal((await d.phone.invite('home')).on, false, 'a late refresh cannot undo Turn off')
  await d.phone.set({ on: true, awake: false })
  assert.equal(d.awake.at(-1), false)
  assert.equal(await Object.assign(new Handset(d.url()), { id: h.id, key: h.key }).open(), 200)
  assert.equal(d.store.settings.phone?.on, true)
})

test('phone: who may knock, and where', async (t) => {
  assert.ok(near('home', '192.168.1.20') && near('home', '10.0.0.7') && near('home', '172.20.1.1') && near('home', '127.0.0.1'))
  assert.ok(!near('home', '100.80.1.2') && !near('home', '8.8.8.8') && !near('home', '172.32.0.1') && !near('home', '') && !near('home', 'fe80::1'))
  assert.ok(near('tailscale', '100.80.1.2') && !near('tailscale', '192.168.1.20') && !near('tailscale', '100.128.0.1'))
  const card = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }] as unknown as NetworkInterfaceInfo[]
  assert.deepEqual(homes({ 'vEthernet (WSL)': card('172.20.0.1'), Loopback: card('127.0.0.1', true), Corp: card('10.8.0.2'), 'Wi-Fi': card('192.168.178.20'), Ethernet: card('10.0.0.5'), Weird: card('8.8.4.4') }).map((a) => a.address), ['192.168.178.20', '10.0.0.5', '10.8.0.2'])
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-tail-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  assert.deepEqual(await tailscale(async () => null), { state: 'missing' })
  assert.deepEqual(await tailscale(async () => join(root, 'not-there.exe')), { state: 'off' })
})

test('phone: of the app only the files its page names are handed out', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-page-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  assert.equal(pageFiles(root).size, 0, 'an app without the page')
  mkdirSync(join(root, 'assets'))
  const put = (name: string, body: string) => writeFileSync(join(root, name), body)
  put('phone.html', '<script type="module" src="./assets/phone-1.js"></script><link rel="stylesheet" href="./assets/phone-2.css">')
  put('assets/phone-1.js', 'import{a}from"./shared-3.js";import("./later-4.js")')
  put('assets/phone-2.css', '@font-face{src:url(./mono-5.woff2)}')
  put('index.html', 'the window')
  for (const name of ['shared-3.js', 'later-4.js', 'mono-5.woff2', 'window-6.js']) put(`assets/${name}`, name)
  const files = pageFiles(root)
  assert.deepEqual([...files.keys()].sort(), ['/assets/later-4.js', '/assets/mono-5.woff2', '/assets/phone-1.js', '/assets/phone-2.css', '/assets/shared-3.js', '/phone.html'])
  assert.equal(files.get('/assets/phone-1.js')!.type, 'text/javascript; charset=utf-8')
})

test('phone: the page has a manifest that names the icons it carries', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-manifest-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'assets'))
  writeFileSync(join(root, 'phone.html'), '<link rel="icon" type="image/png" sizes="150x150" href="./assets/logo-1.png"><link rel="icon" type="image/png" sizes="64x64" href="./assets/gone-2.png"><link rel="manifest" href="/manifest.webmanifest">')
  writeFileSync(join(root, 'assets/logo-1.png'), 'png')
  const files = pageFiles(root)
  const f = files.get('/manifest.webmanifest')!
  assert.equal(f.type, 'application/manifest+json')
  const m = JSON.parse(f.body.toString())
  assert.deepEqual([m.name, m.display, m.start_url], ['Wolfpack', 'standalone', '/'])
  assert.deepEqual(m.icons, [{ src: '/assets/logo-1.png', sizes: '150x150', type: 'image/png', purpose: 'any maskable' }], 'only icons the app has')
  assert.ok(files.has('/assets/logo-1.png'))
})

test('phone access: a reply cannot run inside a turn with more access', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  const ask = (access: Access) => d.engine['bench'](room, 'claude', access, { gen: 0, hops: { n: 0 } }).ask!({ list: [{ question: 'Which colour?', options: [{ label: 'Red' }] }] })
  const waiting = ask('full')
  const card = d.engine.live(room).asking![0]
  await assert.rejects(h.call('decide', room, card, 0, 'full'), /on the computer/)
  await assert.rejects(h.call('decide', room, card, -1, 'workspace', { text: 'Blue' }), /on the computer/)
  assert.equal(d.store.events(room).some((e) => e.kind === 'chose'), false)
  d.engine.decide(room, card, 0, 'full')
  assert.match(await waiting, /Red/)
  const next = ask('ask')
  const id = d.engine.live(room).asking![0]
  await assert.rejects(h.call('decide', room, id, 0, 'plan'), /on the computer/)
  await d.phone.set({ access: 'plan' })
  await assert.rejects(h.call('decide', room, id, -1, 'workspace', { text: 'Blue' }), /on the computer/)
  await d.phone.set({ access: 'ask' })
  assert.equal(await h.call('decide', room, id, 0, 'ask'), true)
  assert.match(await next, /Red/)
})

test('phone access: an approval names the tool and agent, lasts once and respects Plan', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  const [tool] = d.engine['gated'](room, 'claude', 'ask', [{ name: 'read_notes', description: '', input: {}, run: async () => 'ok' }])
  const first = tool.run({})
  await h.follow()
  const run = (await h.hear('hello')).v.inbox[0].items[0]
  assert.ok(run.kind === 'run')
  assert.deepEqual([run.who, run.edit, run.command], ['claude', true, 'Use the tool read notes'])
  assert.match(run.asks!, /tool you connected/)
  await assert.rejects(h.call('answer', room, run.id, 'once', 'plan'), /Plan/)
  assert.equal(await h.call('answer', room, run.id, 'once', 'ask'), true)
  assert.equal(await first, 'ok')
  const again = tool.run({})
  const next = d.engine.live(room).runs[0]
  assert.ok(next, 'the previous yes did not allow the tool forever')
  await d.phone.set({ access: 'plan' })
  await assert.rejects(h.call('answer', room, next.id, 'once', 'workspace'), /Plan/)
  const refused = assert.rejects(again, /declined/)
  assert.equal(await h.call('answer', room, next.id, 'deny'), true)
  await refused
})

// Hold the queue without a clock or a process. It will drain through the ordinary engine path.
function hold(t: TestContext, engine: Engine, room: string) {
  let release!: () => void
  const busy = new Promise<void>((end) => { release = end })
  engine['enqueue'](room, () => busy)
  t.after(() => release())
  return release
}

test('phone access: Stop returns the calling phone’s queue once and the rest to the desktop', async (t) => {
  const d = await desk(t), h = await d.paired(), other = await d.paired(), room = d.room().id
  hold(t, d.engine, room)
  await h.call('send', room, 'One', { access: 'plan' })
  d.engine.send(room, 'Telegram', 'ask', { from: 'phone' })
  await other.call('send', room, 'Other phone')
  d.engine.send(room, 'Desktop', 'workspace')
  await h.call('send', room, 'Two', { access: 'ask' })
  const stop = { n: 'stop', a: [room], id: 'my-stop-once' }
  const first = (await h.up(stop)).head.v
  assert.deepEqual(first, [{ text: 'One', files: [], access: 'plan' }, { text: 'Two', files: [], access: 'ask' }])
  assert.deepEqual((await h.up(stop)).head.v, first)
  assert.equal(d.engine.live(room).back?.text, 'Telegram\n\nOther phone\n\nDesktop')
  assert.deepEqual(d.engine.live(room).queued, [])
})

test('phone access: Send now respects the ceiling and take back cannot lend a different phone’s files', async (t) => {
  const d = await desk(t), h = await d.paired(), other = await d.paired(), room = d.room().id
  hold(t, d.engine, room)
  d.engine.send(room, '!echo test', 'ask')
  d.engine.send(room, 'Desktop only', 'full')
  const item = { id: 'a-file-id', name: 'notes.txt', size: 2, at: 0 }
  await h.up({ n: 'put', a: [item], id: 'my-upload' }, words('hi'))
  await h.call('send', room, 'Read this', { access: 'plan', files: [item.id] })
  const [command, full, file] = d.engine.live(room).queued
  await assert.rejects(h.call('sendnow', room, command.id), /computer only/)
  await assert.rejects(h.call('sendnow', room, full.id), /on the computer/)
  await assert.rejects(other.call('takeback', room, file.id), /attachment/i)
  const back = await h.call('takeback', room, file.id)
  assert.equal(back.access, 'plan')
  assert.equal(back.files.length, 1)
  await h.call('send', room, 'Read it again', { files: [back.files[0].id] })
  assert.deepEqual(d.engine.live(room).queued.map((q) => q.text), ['!echo test', 'Desktop only', 'Read it again'])
})

test('phone access: queued work checks the setting again when it starts', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  const release = hold(t, d.engine, room)
  const log = process.env.FAKE_LOG = join(d.root, 'calls.jsonl')
  t.after(() => { delete process.env.FAKE_LOG })
  await h.call('send', room, 'Read the room', { access: 'workspace' })
  await d.phone.set({ access: 'plan' })
  release()
  await d.engine.idle(room)
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(calls.length, 1)
  assert.ok(calls[0].args.includes('plan'), 'the phone was lowered to Plan before this started')
})

test('phone access: removing a phone only returns its own queue, turning off returns all paired queues', async (t) => {
  const d = await desk(t), h = await d.paired(), other = await d.paired(), room = d.room().id
  hold(t, d.engine, room)
  await h.call('send', room, 'One')
  d.engine.send(room, 'Telegram', 'ask', { from: 'phone' })
  await other.call('send', room, 'Other phone')
  d.engine.send(room, 'Desktop', 'workspace')
  await h.call('send', room, 'Two')
  d.engine.revokePhone(h.id)
  assert.deepEqual(d.engine.live(room).queued.map((q) => q.text), ['Telegram', 'Other phone', 'Desktop'])
  assert.equal(d.engine.live(room).back?.text, 'One\n\nTwo')
  d.engine.revokePhone()
  assert.deepEqual(d.engine.live(room).queued.map((q) => q.text), ['Telegram', 'Desktop'])
  assert.equal(d.engine.live(room).back?.text, 'Other phone')
})

// The computer goes off under a turn with a phone's message behind it, and comes back.
async function afterCut(t: TestContext, change: (d: Awaited<ReturnType<typeof desk>>, phone: string) => unknown, own = false) {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  const log = process.env.FAKE_LOG = join(d.root, 'calls.jsonl')
  process.env.FAKE_DELAY = '300'
  t.after(() => { delete process.env.FAKE_LOG; delete process.env.FAKE_DELAY })
  const calls = () => { try { return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } }
  if (own) await h.call('send', room, 'Fix the login bug', { access: 'workspace' })
  else d.engine.send(room, 'Fix the login bug', 'workspace')
  await until(() => calls().length > 0, 'the first turn')
  if (!own) await h.call('send', room, 'Then the README', { access: 'workspace' })
  // As the app does it when it quits: the phone's page goes first.
  d.phone.stop()
  d.engine.stopAll()
  await wait(50)
  delete process.env.FAKE_DELAY
  await change(d, h.id)
  const before = calls().length
  const next = new Engine(d.store, { emit: () => {}, notify: () => {}, packs: () => [], paired: (p) => d.phone.knows(p) })
  await next.refresh()
  t.after(() => next.stopAll())
  return { ...d, next, room, since: () => calls().slice(before) }
}
const saidIn = (d: { store: Store; room: string }) => d.store.events(d.room).filter((e) => e.kind === 'you').map((e) => (e as { text: string }).text)

test('phone access: a message kept over a restart still belongs to its phone, and runs in no more than the phone may now', async (t) => {
  const d = await afterCut(t, (x) => x.store.saveSettings({ phone: { ...x.store.settings.phone!, access: 'plan' } }))
  assert.deepEqual(d.store.room(d.room)?.queue?.map((q) => q.text), ['Then the README'], 'closing keeps the message')
  d.next.recoverCuts()
  d.next.continueCut(d.room)
  await until(() => d.since().length >= 2, 'the kept message to run')
  await d.next.idle(d.room)
  assert.equal(saidIn(d).at(-1), 'Then the README')
  assert.ok(d.since()[1].args.includes('plan'), 'the phone was lowered to Plan while the computer was off')
  assert.ok(!d.since()[0].args.includes('plan'), 'the turn from the computer keeps its own mode')
})

test('phone access: a message kept over a restart from a phone that was removed comes back to the message box and never runs', async (t) => {
  const d = await afterCut(t, (x, id) => x.phone.remove(id))
  d.next.recoverCuts()
  d.next.continueCut(d.room)
  await until(() => d.since().length >= 1, 'the turn to carry on')
  await d.next.idle(d.room)
  await wait(100)
  assert.equal(d.since().length, 1)
  assert.equal(d.next.live(d.room).back?.text, 'Then the README')
  assert.ok(!saidIn(d).includes('Then the README'))
})

test('phone access: a room does not carry on by itself with work of a phone that may no longer ask for it', async (t) => {
  for (const own of [false, true]) {
    const d = await afterCut(t, (x, id) => { x.store.saveSettings({ carryOn: true }); x.phone.remove(id) }, own)
    d.next.recoverCuts()
    await wait(300)
    assert.equal(d.since().length, 0, own ? 'the turn was the phone\'s' : 'the message was the phone\'s')
    assert.ok(d.store.room(d.room)?.cut, 'the person decides')
  }
})

test('phone: a file nobody sent is gone after a day, also over a restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wolfpack-uploads-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let now = Date.now()
  const phone = { id: 'phone-one', name: 'P', kind: 'K', key: new Uint8Array(32), added: 0 }
  const up = new Uploads(dir, () => now), waiting = join(dir, 'from-phone')
  up.put(phone, { id: 'one-file', name: 'a.png', size: 1, at: 0 }, words('a'))
  up.put(phone, { id: 'two-file', name: 'b.png', size: 1, at: 0 }, words('b'))
  const [sent] = up.take(phone, ['one-file'])
  now += 25 * 3600e3
  up.sweep()
  assert.deepEqual([readdirSync(waiting), readFileSync(sent, 'utf8')], [[], 'a'])
  up.put(phone, { id: 'three-file', name: 'c.png', size: 1, at: 0 }, words('c'))
  const old = join(waiting, readdirSync(waiting)[0])
  new Uploads(dir)
  assert.equal(readdirSync(waiting).length, 1)
  utimesSync(old, new Date(Date.now() - 25 * 3600e3), new Date(Date.now() - 25 * 3600e3))
  new Uploads(dir)
  assert.equal(readdirSync(waiting).length, 0)
})

test('phone: a short write to the disk is written on, and counts only what reached it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wolfpack-uploads-'))
  const real = fs.writeSync
  t.after(() => { fs.writeSync = real; rmSync(dir, { recursive: true, force: true }) })
  const phone = { id: 'phone-one', name: 'P', kind: 'K', key: new Uint8Array(32), added: 0 }
  const up = new Uploads(dir)
  // The disk takes three bytes at a time.
  fs.writeSync = ((fd: number, b: Uint8Array, at = 0, n = b.length - at) => (real as (...a: unknown[]) => number)(fd, b, at, Math.min(3, n))) as typeof fs.writeSync
  const r = up.put(phone, { id: 'short-file', name: 'a.txt', size: 10, at: 0 }, words('0123456789'))
  fs.writeSync = real
  assert.equal(r.got, 10)
  const [sent] = up.take(phone, ['short-file'])
  assert.equal(readFileSync(sent, 'utf8'), '0123456789')
})

test('phone: where things are on the computer stays there, for work past, present and waiting', async (t) => {
  const d = await desk(t), h = await d.paired(), room = d.room().id
  const deep = join(d.work, 'packages', 'api'), out = join(d.root, 'elsewhere')
  const verdict = { kind: 'write' as const, decision: 'ask' as const, reason: 'changes things' }
  d.store.append(room, { id: 'y', at: 1, kind: 'you', text: 'Look', files: [join(out, 'photo.png')] })
  d.store.append(room, { id: 'r', at: 2, kind: 'run', who: 'claude', command: 'npm test', cwd: deep, verdict, code: 0, ms: 1, out: 'x'.repeat(3000), how: 'ran' })
  d.store.append(room, { id: 's', at: 3, kind: 'say', who: 'claude', text: 'Done', acts: [
    { t: 'edit', path: join(deep, 'a.ts'), change: 'edit' }, { t: 'edit', path: join(out, 'b.ts'), change: 'edit' }, { t: 'tool', name: 'Read', detail: join(deep, 'c.ts') }, { t: 'tool', name: 'Read', detail: 'shot', image: join(out, 'shot.png') },
  ] })
  // Two packages with a task of the same name: the card says in which of them it runs.
  const waits = [deep, out].map((cwd) => d.engine['permit'](room, 'claude', 'npm run build', verdict, false, undefined, cwd))
  await h.follow({ room })
  const hello = (await h.hear('hello')).v, seen = (await h.hear('room')).v!
  const run = await h.call('event', room, 'r') as Extract<Event, { kind: 'run' }>
  await h.call('earlier', room, 's')
  const all = JSON.stringify([h.heard, run, await h.call('event', room, 's'), await h.call('event', room, 'y')])
  assert.ok(!all.includes(JSON.stringify(d.root).slice(1, -1)) && !all.includes(d.root.split('\\').join('/')))
  assert.deepEqual([run.cwd, run.out.length], ['shop/packages/api', 3000])
  assert.deepEqual((seen.events.find((e) => e.id === 's') as Extract<Event, { kind: 'say' }>).acts.map((a) => (a.t === 'edit' ? a.path : a.t === 'tool' ? a.detail : '')), ['packages/api/a.ts', 'b.ts', join('packages', 'api', 'c.ts'), 'shot'])
  const places = ['shop/packages/api', 'elsewhere, outside the room’s folder']
  assert.deepEqual(seen.live.runs.map((r) => r.cwd), places)
  assert.deepEqual(hello.inbox[0].items.map((i) => i.kind === 'run' && [i.who, i.command, i.cwd]), places.map((p) => ['claude', 'npm run build', p]))
  assert.deepEqual(d.engine.live(room).runs.map((r) => r.cwd), [deep, out], 'the window shows the whole path')
  for (const r of [...d.engine.live(room).runs]) d.engine.answerPhone(r, 'deny')
  await Promise.all(waits)
})

test('phone: the screen is only for phones the person lets see it', async (t) => {
  const d = await desk(t), h = await d.paired()
  let asked = 0
  d.hooks.host.screen = () => { asked++; return Promise.resolve({ type: 'image/png', data: Buffer.from('all of it').toString('base64') }) }
  const phone = new PhoneAccess(d.hooks)
  d.phone.stop()
  await phone.start()
  t.after(() => phone.stop())
  const two = new Handset(phone.status().ways[0].url)
  two.id = h.id
  two.key = h.key
  // The line to the server that was there before is only now known to be cut.
  await until(async () => await two.open().catch(() => 0) === 200, 'the new server')
  await two.follow()
  assert.deepEqual([(await two.hear('hello')).v.screen, phone.status().screen], [false, false])
  await assert.rejects(two.call('screen'), /Settings, Phone/)
  assert.equal(asked, 0)
  await phone.set({ screen: true })
  await two.hear('hello', (x) => x.v.screen)
  assert.equal(Buffer.from((await two.up({ n: 'screen', a: [] })).body).toString(), 'all of it')
})

test('phone: turned off for the home network, it answers over Tailscale alone, whatever network comes', async (t) => {
  const d = await desk(t)
  const phone = new PhoneAccess({ ...d.hooks, loopback: false, tail: async () => ({ state: 'on', address: '127.0.0.1' }) })
  d.phone.stop()
  d.store.saveSettings({ phone: { ...d.store.settings.phone!, home: false } })
  t.after(() => phone.stop())
  await phone.start()
  assert.deepEqual(phone.status().ways.map((w) => [w.id, w.address]), [['tailscale', '127.0.0.1']])
  await phone.set({})
  assert.deepEqual(phone.status().ways.map((w) => w.id), ['tailscale'])
})
