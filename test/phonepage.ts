import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { PhoneAccess } from '../electron/phone'
import { Engine } from '../electron/room/engine'
import { ask as askShell } from '../electron/shell'
import { Store } from '../electron/store'
import { resetPath } from '../electron/system'
import type { Down, PhoneStatus } from '../shared/phone'
import { FILES_ONLY } from '../shared/pictures'
import type { Access, Event, Live, PlanLimits } from '../shared/types'
import { arrival, Link, whoAmI } from '../src/phone/link'
import { arrivals, says, spoken, titled } from '../src/phone/alert'
import { colours } from '../src/phone/look'
import { browserStore, heard, memory, Pc, START, type Env, type State } from '../src/phone/state'
import { asked, carriedBy, fold, forPhone, matching, pieces, planLine, planOf, sections, since, stateOf, talk } from '../src/phone/view'
import { fakeBins } from './lab/environment.mjs'

// The phone's page without its screen: the link and what the page knows, against the computer's
// real server on this machine alone. What is drawn from it is looked at in test/lab/probes/phone.mjs.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

// The phone's style sheet is its own, so a colour the window gets elsewhere can be missing here, and a
// button without its colour is still there, only nobody sees it. --d and --down are set on the parts.
test('every property the page is drawn with has a value, by night and by day', () => {
  const css = readFileSync('src/phone.css', 'utf8'), base = readFileSync('src/styles/base.css', 'utf8')
  const used = new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]))
  const said = new Set([...(css + base).matchAll(/[{;\s](--[\w-]+)\s*:/g)].map((m) => m[1]))
  assert.ok(used.size > 20)
  for (const mode of ['dark', 'light'] as const) {
    const worn = colours(mode)
    assert.deepEqual([...used].filter((name) => !said.has(name) && !worn[name] && name !== '--d' && name !== '--down'), [], mode)
  }
})

async function until<T>(get: () => T | Promise<T>, what: string): Promise<NonNullable<T>> {
  for (const end = Date.now() + 8000; ;) {
    const v = await get()
    if (v) return v as NonNullable<T>
    assert.ok(Date.now() < end, `waited too long for ${what}`)
    await wait(10)
  }
}
const cipher = {
  seal: (t: string) => `sealed:${Buffer.from(t).toString('base64')}`,
  open: (t: string) => { if (!t.startsWith('sealed:')) throw new Error('not mine'); return Buffer.from(t.slice(7), 'base64').toString() },
}
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

// A network between the phone and the computer that a test can cut. lose: the next request gets
// there, and its answer does not come back.
type Net = { down: boolean; lose: number; calls: number; fetch: typeof fetch }
function network(): Net {
  const net: Net = {
    down: false, lose: 0, calls: 0,
    fetch: async (input, init) => {
      if (String(input).endsWith('/call')) net.calls++
      if (net.down) throw new TypeError('fetch failed')
      const r = await fetch(input, init)
      if (net.lose > 0 && String(input).endsWith('/call')) { net.lose--; await r.arrayBuffer(); throw new TypeError('fetch failed') }
      return r
    },
  }
  return net
}

async function desk(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-page-'))
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), ['claude', 'codex', 'grok'])
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
  const store = new Store(join(root, 'data'), cipher)
  store.saveSettings({ phone: { on: true, port: 42790 } })
  let phone: PhoneAccess
  const statuses: PhoneStatus[] = []
  const engine = new Engine(store, { emit: (c: string, v: unknown) => phone?.tell(c, v), notify: () => {}, packs: () => [] })
  const work = join(root, 'work', 'shop')
  mkdirSync(work, { recursive: true })
  const hooks: ConstructorParameters<typeof PhoneAccess>[0] = {
    store, cipher, loopback: true, emit: (s) => statuses.push(s), tray: () => {}, awake: () => {}, asks: () => {},
    page: () => new Map([['/phone.html', { type: 'text/html; charset=utf-8', body: Buffer.from('<!doctype html>') }]]),
    host: {
      engine, store, pc: 'DESK', version: '1.2.3', defaults: () => ({ crew: ['claude'], workspace: work }), folder: (what) => join(root, 'work', what.split(' ')[0].toLowerCase()),
      into: (_room, files) => files, picture: () => null, limits: () => ({ claude: { agent: 'claude', plan: 'Max', windows: [], at: 1 } as PlanLimits }), mark: (r, p) => engine.mark(r, p),
    },
  }
  phone = new PhoneAccess(hooks)
  await engine.refresh()
  await phone.start()
  const pages: Pc[] = []
  t.after(async () => { for (const p of pages) p.end(); phone.stop(); engine.stopAll(); store.flush(); await wait(20) })
  const url = () => phone.status().ways[0].url
  // A page as a phone opens it. Tries come quickly, so a test does not sit through the waits.
  const page = (o: Partial<Env> = {}) => {
    const net = network()
    const env: Env = { base: o.base ?? url(), fetch: net.fetch, kept: memory(), brief: memory(), agent: IPHONE, touches: 5, every: 20, tries: [20, 40], ...o }
    const pc = new Pc(env)
    pages.push(pc)
    return { pc, net, env }
  }
  // Let in the whole way, as a person does it: the code, the digits, the yes.
  const paired = async (o: Partial<Env> = {}) => {
    const p = page(o)
    const link = (await phone.invite('home')).invite!.url
    void p.pc.start(new URL(link).hash)
    const asking = await until(() => phone.status().asking, 'the phone to ask')
    assert.equal(p.pc.state.digits, asking.digits)
    phone.let(asking.id, true)
    await until(() => p.pc.state.told, 'the first word from the computer')
    return p
  }
  return { root, store, engine, phone, hooks, work, statuses, url, page, paired, room: () => engine.create({ crew: ['claude', 'grok'], workspace: work }) }
}

test('phone page: what stands behind the address is the code or the key, and nothing else', async (t) => {
  const d = await desk(t)
  const room = d.room().id
  const link = (await d.phone.invite('home', room)).invite!.url
  const got = arrival(new URL(link).hash)
  assert.ok(got && 'invite' in got)
  // Exactly what the computer put there, read back from its own address.
  assert.equal(`${d.url()}/#p=${got.invite}.${got.secret}&r=${got.room}`, link)
  assert.equal(got.room, room)
  const key = randomBytes(32).toString('base64url')
  assert.equal(arrival(`#k=abcDEF_-123.${key}`), null, 'a key never travels in an address')
  for (const no of ['', '#', '#p=', '#p=abc.def', `#p=${got.invite}`, `#p=${got.invite}.${got.secret}.more`, `#x=${got.invite}.${got.secret}`, '#p=<script>.x']) assert.equal(arrival(no), null, no)
  assert.equal((arrival(`#p=${got.invite}.${got.secret}&r=../../etc`) as { room?: string }).room, undefined)
})

test('phone page: readable but full storage keeps this visit usable and forgets older drafts', async (t) => {
  const d = await desk(t), room = d.room().id
  const disk = new Map([['lb.draft.old', 'Old']])
  let full = true
  const kept = browserStore(() => ({
    get length() { return disk.size },
    key: (i) => [...disk.keys()][i] ?? null,
    getItem: (k) => disk.get(k) ?? null,
    setItem(k, v) { if (full) throw new Error('No space'); disk.set(k, v) },
    removeItem: (k) => { disk.delete(k) },
    clear: () => disk.clear(),
  }))
  kept.set('lb.draft.old', 'New')
  assert.equal(kept.get('lb.draft.old'), 'New')
  assert.equal(disk.has('lb.draft.old'), false)
  const { pc } = await d.paired({ kept })
  assert.ok(kept.get('lb.phone'))
  pc.saveDraft(room, 'Read this')
  assert.equal(pc.draft(room), 'Read this')
  full = false
  pc.saveDraft(room, 'Read that')
  assert.equal(pc.draft(room), 'Read that')
  await pc.leave()
  assert.deepEqual(kept.keys(), [])
})

test('phone page: a phone says what it is, from what its browser says', () => {
  // As the browsers themselves send it.
  const said: [string, number, string, string][] = [
    [IPHONE, 5, 'iPhone', 'Safari on iPhone'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1', 5, 'iPhone', 'Chrome on iPhone'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', 5, 'iPad', 'Safari on iPad'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', 0, 'Mac', 'Safari on macOS'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36', 5, 'Android phone', 'Chrome on Android'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240605.024) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.6422.165 Mobile Safari/537.36', 5, 'Pixel 8', 'Chrome on Android'],
    ['Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36', 5, 'SAMSUNG SM-S918B', 'Samsung Internet on Android'],
    ['Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0', 5, 'Android phone', 'Firefox on Android'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0', 0, 'Windows PC', 'Edge on Windows'],
    ['', 0, 'Phone', 'Unknown browser'],
  ]
  for (const [agent, touches, name, kind] of said) assert.deepEqual(whoAmI(agent, touches), { name, kind }, agent)
})

test('phone page: let in by the code and the yes, and the code is kept nowhere', async (t) => {
  const d = await desk(t)
  const p = d.page()
  const link = (await d.phone.invite('home')).invite!.url
  void p.pc.start(new URL(link).hash)
  const asking = await until(() => d.phone.status().asking, 'the phone to ask')
  assert.deepEqual([p.pc.state.stage, p.pc.state.digits, asking.name, asking.kind], ['knock', asking.digits, 'iPhone', 'Safari on iPhone'])
  assert.match(p.pc.state.digits, /^\d{4}$/)
  assert.equal(d.phone.status().phones.length, 0, 'nobody is in before the yes')
  d.phone.let(asking.id, true)
  await until(() => p.pc.state.told, 'the first word from the computer')
  const s = p.pc.state
  assert.deepEqual([s.stage, s.pc, s.version, s.phone.name, s.access, s.reach.on], ['in', 'DESK', '1.2.3', 'iPhone', ['plan', 'ask', 'workspace'], true])
  assert.equal(p.env.brief.get('lb.knock'), null)
  const kept = p.env.kept.get('lb.phone')!
  const secret = new URL(link).hash.split('.')[1]
  assert.ok(!kept.includes(secret) && JSON.parse(kept).id === s.phone.id)
  assert.deepEqual(d.phone.status().phones.map((x) => [x.name, x.here]), [['iPhone', true]])

  // Opened again later: the same phone, without a code.
  const again = d.page({ kept: p.env.kept })
  void again.pc.start('')
  await until(() => again.pc.state.told, 'the second visit')
  assert.equal(again.pc.state.phone.id, s.phone.id)
  // And with a code it would not need: no second yes is asked for.
  const other = d.page({ kept: p.env.kept })
  void other.pc.start(new URL((await d.phone.invite('home')).invite!.url).hash)
  await until(() => other.pc.state.told, 'the visit with a code')
  assert.equal(d.phone.status().asking, undefined)
  assert.equal(d.phone.status().phones.length, 1)
  // A page with nothing at all says how to begin.
  const blank = d.page()
  await blank.pc.start('')
  assert.equal(blank.pc.state.stage, 'hello')
})

test('phone page: a no, a code that has run out, and a page loaded again while it waits', async (t) => {
  const d = await desk(t)
  const first = (await d.phone.invite('home')).invite!.url
  const a = d.page()
  void a.pc.start(new URL(first).hash)
  const asking = await until(() => d.phone.status().asking, 'the phone to ask')
  // Somebody else with the same code is told it is over, not that the person said no.
  const b = d.page()
  await b.pc.start(new URL(first).hash)
  assert.equal(b.pc.state.stage, 'over')
  // The page is loaded again: it is still the phone that asked, with the same digits.
  await until(() => JSON.parse(a.env.brief.get('lb.knock') ?? '{}').waited, 'the wait to be noted')
  a.pc.end()
  const back = d.page({ brief: a.env.brief })
  void back.pc.start('')
  await until(() => back.pc.state.stage === 'knock', 'the page to ask again')
  assert.equal(back.pc.state.digits, asking.digits)
  const waiting = new Map([['lb.knock', back.env.brief.get('lb.knock')!]])
  d.phone.let(asking.id, false)
  await until(() => back.pc.state.stage === 'no', 'the no')
  // Loaded again just as the no came: it hears it once more, and not that the code has run out.
  const twice = d.page({ brief: new Map(waiting) })
  await twice.pc.start('')
  assert.equal(twice.pc.state.stage, 'no')
  assert.equal(back.env.brief.get('lb.knock'), null)
  assert.equal(d.phone.status().phones.length, 0)
  // A code that was replaced by a newer one.
  await d.phone.invite('home')
  const late = d.page()
  await late.pc.start(new URL(first).hash)
  assert.equal(late.pc.state.stage, 'over')
  // While the computer cannot be heard the page says so, and goes on once it can.
  const fresh = (await d.phone.invite('home')).invite!.url
  const far = d.page()
  far.net.down = true
  void far.pc.start(new URL(fresh).hash)
  await until(() => !far.pc.state.there, 'the page to notice')
  assert.equal(d.phone.status().asking, undefined)
  far.net.down = false
  const then = await until(() => d.phone.status().asking, 'the phone to ask')
  await until(() => far.pc.state.there, 'the page to hear the computer')
  d.phone.let(then.id, true)
  await until(() => far.pc.state.stage === 'in', 'the yes')
})

test('phone page: a room comes down whole and follows the work to its end', async (t) => {
  const d = await desk(t), { pc } = await d.paired(), room = d.room().id
  await until(() => pc.state.rooms.some((r) => r.id === room), 'the new room in the list')
  pc.open(room)
  await until(() => pc.state.held[room]?.here === 'yes', 'the room')
  pc.send(room, 'Find out what people think of agent limits')
  await until(() => !pc.state.outbox.length, 'the message to leave')
  await d.engine.idle(room)
  const events = d.store.events(room)
  await until(() => pc.state.held[room].events.length === events.length, 'every event')
  const h = pc.state.held[room]
  assert.deepEqual(h.events.map((e) => e.id), events.map((e) => e.id))
  assert.deepEqual([(events[0] as { from?: string }).from, (events[0] as { text?: string }).text], ['phone', 'Find out what people think of agent limits'])
  // The work in progress comes a few times a second; in the end the phone holds what the computer does.
  const there = () => JSON.parse(JSON.stringify({ ...d.engine.live(room), back: undefined }))
  await until(() => isDeepStrictEqual(pc.state.held[room].live, there()), 'the end of the work')
  assert.deepEqual([pc.state.held[room].live.turns, pc.state.held[room].live.cable?.to], [[], 'grok'])
  // What the screens say of it.
  const rows = talk(h.events, pc.state.held[room].live, pc.state.agents)
  assert.deepEqual(rows.map((r) => r.t), ['you', 'turn', 'hands', 'turn'])
  // A claim nobody proved is no question to the person: nothing stands over the message box.
  assert.ok(h.events.some((e) => e.kind === 'decide'))
  assert.deepEqual([asked(pc.state.held[room]), stateOf(pc.state.held[room], pc.state.agents).words], [[], 'Quiet'])
  assert.deepEqual(planLine(planOf(pc.state.held[room])), { done: 1, of: 2, at: 'Build' })
  // A room that is gone says so and leaves the phone where it is.
  pc.open('nowhere')
  await until(() => pc.state.held.nowhere?.here === 'gone', 'the word that it is gone')
  assert.equal(pc.state.reach.on, true)
  // Going back shows what was there at once, and brings only what is new.
  const before = pc.state.held[room].events[0], had = events.length
  d.store.append(room, { id: 'later', at: Date.now(), kind: 'note', text: 'While you were elsewhere' })
  pc.open(room)
  assert.equal(pc.state.held[room].events.length, had)
  await until(() => pc.state.held[room].events.at(-1)?.id === 'later', 'the note')
  assert.equal(pc.state.held[room].events[0], before, 'what was there is kept, not sent again')
})

test('phone page: the line is cut and comes back, and the room reads on from where it was', async (t) => {
  const d = await desk(t), { pc, net } = await d.paired(), room = d.room().id
  pc.open(room)
  d.store.append(room, { id: 'one', at: 1, kind: 'note', text: 'First' })
  await until(() => pc.state.held[room]?.here === 'yes', 'the room')
  const first = pc.state.held[room].events[0]
  // The computer goes away without a word, as it does when a phone's screen is off.
  net.down = true
  pc.wake()
  await until(() => !pc.state.reach.on && pc.state.reach.next, 'the page to notice')
  assert.ok(pc.state.reach.since > 0)
  assert.equal(pc.state.held[room].events.length, 1, 'what was known stays readable')
  d.store.append(room, { id: 'two', at: 2, kind: 'say', who: 'claude', text: 'Second', acts: [] })
  net.down = false
  await until(() => pc.state.reach.on, 'the line')
  await until(() => pc.state.held[room].events.length === 2, 'what happened meanwhile')
  assert.deepEqual([pc.state.held[room].events[0] === first, pc.state.held[room].events[1].id, pc.state.reach.since], [true, 'two', 0])
  // Phone access is switched off and on again: the app there knows no session, and the page asks anew.
  await d.phone.set({ on: false })
  await until(() => pc.state.reach.why === 'off', 'the goodbye')
  await d.phone.set({ on: true })
  await until(() => pc.state.reach.on, 'the line after that')
  assert.equal(pc.state.reach.why, undefined)
  assert.deepEqual(await pc.search('Second'), [{ room, name: 'New room', event: 'two', text: 'Second' }])
})

test('phone page: a line that says nothing for too long is opened anew', async (t) => {
  const d = await desk(t), { env } = await d.paired(), room = d.room().id
  d.store.append(room, { id: 'one', at: 1, kind: 'note', text: 'First' })
  const key = JSON.parse(env.kept.get('lb.phone')!)
  const got: Down[] = []
  // The computer speaks every twenty seconds at least. A page that waits a twentieth of a second gives up on it again and again.
  const link = new Link({ base: d.url(), phone: { id: key.id, key: new Uint8Array(Buffer.from(key.key, 'base64url')) }, hear: (x) => got.push(x), reach: () => {}, after: () => 'one', quiet: 50, tries: [10] })
  t.after(() => link.stop())
  await link.watch(room)
  link.wake()
  await until(() => got.filter((x) => x.t === 'hello').length >= 3, 'the third line')
  const rooms = got.filter((x) => x.t === 'room')
  assert.ok(rooms.length >= 2 && rooms.every((x) => x.t === 'room' && x.v?.after === 'one' && !x.v.events.length), 'each time it asked only for what is new')
})

test('phone page: a message written without a line waits, and is sent once', async (t) => {
  const d = await desk(t), { pc, net, env } = await d.paired(), room = d.room().id
  pc.open(room)
  await until(() => pc.state.held[room]?.here === 'yes', 'the room')
  const got: [string, Access, string | undefined][] = []
  d.engine.send = ((_id: string, text: string, access: Access, o: { from?: string }) => { got.push([text, access, o.from]) }) as typeof d.engine.send
  net.down = true
  pc.wake()
  await until(() => !pc.state.reach.on, 'the page to notice')
  pc.setMode('ask')
  pc.send(room, 'First, while away')
  pc.send(room, 'Second, while away')
  await wait(60)
  assert.deepEqual([pc.state.outbox.map((p) => p.text), got.length], [['First, while away', 'Second, while away'], 0])
  assert.match(env.kept.get('lb.outbox')!, /First, while away/)
  // Taken back before it left: it is in the room's message box again and never sent.
  pc.unsend(pc.state.outbox[1].id)
  assert.deepEqual([pc.state.back?.room, pc.state.back?.text], [room, 'Second, while away'])
  // The answers to the first tries are lost on the way back: the page sends again, the computer runs it once.
  net.lose = 2
  net.down = false
  await until(() => !pc.state.outbox.length, 'the message to leave')
  assert.deepEqual(got, [['First, while away', 'ask', 'phone']])
  assert.equal(env.kept.get('lb.outbox'), null)
  // The computer says no: the words come back to the box with the reason.
  pc.send(room, '!del /s')
  await until(() => pc.state.note?.bad, 'the reason')
  assert.match(pc.state.note!.text, /Commands run on the computer only/)
  assert.deepEqual([pc.state.back?.text, pc.state.outbox.length, got.length], ['!del /s', 0, 1])
})

test('phone page: an offline draft is still there with its files after changing rooms and reloading', async (t) => {
  const d = await desk(t), room = d.room().id, other = d.room().id
  const { pc, net, env } = await d.paired({ tries: [60000] })
  pc.open(room)
  await until(() => pc.state.held[room]?.here === 'yes', 'the room')
  const file = { id: await pc.put(new Blob(['draft']), 'notes.txt', {}), name: 'notes.txt' }
  net.down = true
  pc.wake()
  await until(() => !pc.state.reach.on && pc.state.reach.next, 'the page to notice')
  const before = net.calls
  pc.send(room, 'Read this', [file])
  pc.open(other)
  pc.unsend(pc.state.outbox[0].id)
  await wait(20)
  assert.equal(net.calls, before, 'a visible waiting message can still be taken back')
  pc.end()
  const back = d.page({ kept: env.kept })
  await back.pc.start('')
  await until(() => back.pc.state.told, 'the reload')
  assert.equal(back.pc.draft(room), 'Read this')
  assert.deepEqual(back.pc.draftFiles(room), [file])
  assert.deepEqual(back.pc.state.outbox, [])
  assert.deepEqual(d.store.events(room), [])
})

test('phone page: only ordinary messages wait after going offline, never Stop, Send now or a decision', async (t) => {
  const d = await desk(t), room = d.room().id, { pc, net } = await d.paired({ tries: [60000] })
  net.down = true
  pc.wake()
  await until(() => !pc.state.reach.on && pc.state.reach.next, 'an interrupted connection')
  const before = net.calls
  await pc.stop(room)
  await pc.sendNow(room, 'q')
  await pc.answer(room, 'run', 'once')
  await pc.decide(room, 'choose', 0)
  assert.equal(pc.send(room, 'Interrupt', [], true), false)
  assert.deepEqual([net.calls, pc.state.done, pc.state.stopping, pc.state.outbox], [before, [], [], []])
  assert.ok(pc.state.note?.bad)
})

test('phone page: a lost answer cannot turn a delivered message back into a draft', async (t) => {
  const d = await desk(t), room = d.room().id, { pc, net } = await d.paired({ tries: [60000] })
  let deliveries = 0
  d.engine.send = () => { deliveries++ }
  net.lose = 1
  pc.send(room, 'This was delivered')
  const id = pc.state.outbox[0].id
  await until(() => deliveries && !net.lose, 'the first delivery and lost answer')
  pc.unsend(id)
  assert.equal(pc.state.outbox.length, 1, 'it may have arrived, so check the same message id')
  assert.equal(pc.draft(room), '')
  pc.wake()
  await until(() => !pc.state.outbox.length, 'the confirmation')
  assert.equal(deliveries, 1)
})

test('phone page: a cut-off reply cannot put a delivered message back in the draft', async (t) => {
  const d = await desk(t), room = d.room().id
  let calls = 0, deliveries = 0
  d.engine.send = () => { deliveries++ }
  const { pc } = await d.paired({ fetch: async (input, init) => {
    const res = await fetch(input, init)
    if (!String(input).endsWith('/call') || ++calls !== 1) return res
    return new Response((await res.arrayBuffer()).slice(0, 4))
  } })
  pc.send(room, 'Please send only once')
  await until(() => !pc.state.outbox.length, 'the second acknowledgement')
  assert.deepEqual([deliveries, calls, pc.draft(room)], [1, 2, ''])
})

test('phone page: returning immediately to the same room refreshes its live work', async (t) => {
  const d = await desk(t), room = d.room().id
  d.engine.live(room).doing = 'Reading files'
  const { pc, net } = await d.paired()
  pc.open(room)
  await until(() => pc.state.held[room]?.here === 'yes', 'the room')
  assert.equal(pc.state.held[room].live.doing, 'Reading files')
  const before = net.calls
  pc.close()
  pc.open(room)
  await wait(40)
  assert.ok(net.calls > before, 'a new snapshot is requested')
  await until(() => pc.state.held[room].live.doing === 'Reading files', 'the work already under way')
})

test('phone page: sleeping loses no events and never competes for the home screen’s stream', async (t) => {
  const d = await desk(t), room = d.room().id
  const { pc, env } = await d.paired()
  pc.open(room)
  await until(() => pc.state.held[room]?.here === 'yes', 'the room')
  const id = pc.state.phone.id
  pc.sleep()
  await until(() => !d.phone.status().phones.find((p) => p.id === id)?.here, 'the paused connection')
  // A second tab of the same browser: the same store, and so the same phone.
  const home = d.page({ kept: env.kept })
  await home.pc.start('')
  await until(() => home.pc.state.told, 'the page on the home screen')
  assert.equal(home.pc.state.phone.id, id)
  assert.ok(home.env.kept.get('lb.phone') && env.kept.get('lb.phone'))
  d.store.append(room, { id: 'later', at: 2, kind: 'note', text: 'While asleep' })
  await wait(100)
  assert.equal(pc.state.reach.on, false)
  assert.equal(home.pc.state.reach.on, true)
  home.pc.end()
  pc.wake()
  pc.wake()
  await until(() => pc.state.held[room].events.length, 'the new event')
  assert.deepEqual(pc.state.held[room].events.map((e) => e.id), ['later'])
})

test('phone page: the most recent room wins even if a watch is late or lost', async (t) => {
  const d = await desk(t), a = d.room().id, b = d.room().id
  let release!: () => void, delayed = false, delivered = false, drop = false
  const gate = new Promise<void>((done) => { release = done })
  const { pc } = await d.paired({ fetch: async (input, init) => {
    if (String(input).endsWith('/call')) {
      if (!delayed) {
        delayed = true
        await gate
        try { return await fetch(input, init) } finally { delivered = true }
      }
      if (drop) { drop = false; throw new TypeError('fetch failed') }
    }
    return fetch(input, init)
  } })
  pc.open(a)
  await until(() => delayed, 'the first request')
  pc.open(b)
  await wait(40)
  release()
  await until(() => delivered && pc.state.held[b]?.here === 'yes', 'both requests to finish')
  const event: Event = { kind: 'note', id: 'in-b', at: 1, text: 'Only in B' }
  d.store.append(b, event)
  d.phone.tell('room:event', { room: b, event })
  await until(() => pc.state.held[b].events.length, 'the new event in B')
  assert.equal(pc.state.held[b].events[0].id, 'in-b')
  drop = true
  pc.open(a)
  await until(() => pc.state.held[a].here === 'yes', 'room A after one lost request')
  assert.equal(pc.state.at, a)
})

test('phone page: a yes to a command goes now or not at all, and a question is answered in place', async (t) => {
  const d = await desk(t), { pc, net } = await d.paired(), room = d.room().id
  pc.open(room)
  await until(() => pc.state.held[room]?.here === 'yes', 'the room')
  const said = askShell('run-1')
  d.engine.live(room).runs.push({ id: 'run-1', who: 'claude', command: 'npm publish', cwd: d.work, state: 'asking', out: '', started: 1, verdict: { kind: 'network', decision: 'ask', reason: 'sends something out' } } as Live['runs'][number])
  d.phone.tell('room:live', { room, live: d.engine.live(room) })
  d.phone.tell('rooms', null)
  await until(() => asked(pc.state.held[room]).length, 'the command to wait on the phone')
  await until(() => pc.state.inbox.length, 'the list of what waits')
  assert.equal(stateOf(pc.state.held[room], pc.state.agents).words, 'Waiting for your OK')
  const waiting = sections(pc.state.rooms, pc.state.inbox)
  assert.deepEqual([waiting.needs.map((n) => [n.room, n.kind === 'run' && n.command]), waiting.rest.length], [[[room, 'npm publish']], 0])
  // Without a line the yes is not kept for later.
  net.down = true
  await pc.answer(room, 'run-1', 'once')
  assert.deepEqual([pc.state.done, pc.state.note?.bad], [[], true])
  net.down = false
  await pc.answer(room, 'run-1', 'once')
  assert.equal(await said, 'once')
  assert.deepEqual(asked(pc.state.held[room], pc.state.done), [], 'it is gone from the screen at once')

  const card = { id: 'card-1', at: 1, kind: 'decide', text: 'Where should sessions be stored?', options: [{ label: 'SQLite', action: { type: 'accept' } }, { label: 'Postgres', action: { type: 'accept' } }], question: { who: 'claude', details: ['One file', undefined] } } as Event
  d.store.append(room, card)
  d.phone.tell('room:event', { room, event: card })
  const open = await until(() => asked(pc.state.held[room], pc.state.done)[0], 'the question')
  assert.deepEqual([open.t, open.id], ['card', 'card-1'])
  await pc.decide(room, 'card-1', 1)
  await until(() => pc.state.held[room].events.some((e) => e.kind === 'chose'), 'the answer in the room')
  const row = talk(pc.state.held[room].events, pc.state.held[room].live, pc.state.agents).find((r) => r.t === 'asked')
  assert.ok(row?.t === 'asked' && row.chose.label === 'Postgres')
  await pc.decide(room, 'card-1', 0)
  assert.equal(pc.state.note?.text, 'That was answered already.')
})

test('phone page: stop gives back what this phone had queued', async (t) => {
  const d = await desk(t), { pc } = await d.paired(), room = d.room().id
  pc.open(room)
  pc.send(room, 'Quiet work: read everything')
  await until(() => pc.state.held[room]?.live.turns.length, 'the work to begin')
  assert.equal(stateOf(pc.state.held[room], pc.state.agents).working, true)
  pc.send(room, 'And then the footer')
  await until(() => pc.state.held[room].live.queued.length === 1, 'the message in the queue')
  assert.equal(pc.state.held[room].live.queued[0].from, 'phone')
  await pc.stop(room)
  await until(() => !pc.state.held[room].live.turns.length && !pc.state.stopping.length, 'the work to stop')
  assert.deepEqual([pc.state.back?.room, pc.state.back?.text, d.engine.live(room).queued.length], [room, 'And then the footer', 0])
  await until(() => pc.state.held[room].events.some((e) => e.kind === 'say' && e.error === 'Stopped'), 'what was written so far')
  const rows = talk(pc.state.held[room].events, pc.state.held[room].live, pc.state.agents)
  const turn = rows.find((r) => r.t === 'turn')
  assert.ok(turn?.t === 'turn' && turn.e)
  // Hundreds of files read are one line on a phone.
  const parts = pieces(turn.e.text, turn.e.acts)
  const steps = parts.find((p) => p.t === 'acts')
  assert.ok(steps?.t === 'acts' && steps.acts.length > 1)
  assert.match(fold(steps.acts).words, /^\d+ steps$/)
})

test('phone page: Stop returns the whole queue in order with the lowest mode and the attached file', async (t) => {
  const d = await desk(t), room = d.room().id, { pc, net } = await d.paired()
  pc.open(room)
  pc.send(room, 'Quiet work: read everything')
  await until(() => pc.state.held[room]?.live.turns.length, 'the work')
  const id = await pc.put(new Blob(['notes']), 'notes.txt', {})
  pc.setMode('plan')
  pc.send(room, 'One', [{ id, name: 'notes.txt' }])
  pc.setMode('workspace')
  pc.send(room, 'Two')
  await until(() => pc.state.held[room].live.queued.length === 2, 'two queued messages')
  const before = net.calls
  await pc.stop(room)
  assert.equal(net.calls - before, 1, 'Stop does not have to wait for each message')
  assert.deepEqual([pc.state.back?.text, pc.state.mode, pc.state.back?.files.length], ['One\n\nTwo', 'plan', 1])
  assert.equal(d.engine.live(room).queued.length, 0)
  let attached: string | undefined
  d.engine.send = ((_r: string, _t: string, _a: Access, o: { files?: string[] }) => { attached = o.files?.[0] }) as typeof d.engine.send
  pc.send(room, 'Use the file', pc.state.back!.files)
  await until(() => attached, 'the returned attachment')
  assert.equal(readFileSync(attached!, 'utf8'), 'notes')
})

test('phone page: Take back recovers a lost reply once, Send now does not duplicate it', async (t) => {
  const d = await desk(t), room = d.room().id, { pc, net } = await d.paired()
  pc.open(room)
  pc.send(room, 'Quiet work: read everything')
  await until(() => pc.state.held[room]?.live.turns.length, 'the work')
  pc.setMode('ask')
  pc.send(room, 'First')
  pc.send(room, 'Second')
  pc.send(room, 'Third')
  await until(() => pc.state.held[room].live.queued.length === 3, 'the queue')
  const [first, second, third] = pc.state.held[room].live.queued
  pc.setMode('workspace')
  net.lose = 1
  await pc.takeBack(room, second.id)
  assert.deepEqual([pc.state.back?.text, pc.state.mode], ['Second', 'ask'])
  await pc.unqueue(room, first.id)
  await pc.sendNow(room, third.id)
  await d.engine.idle(room)
  assert.deepEqual(d.store.events(room).flatMap((e) => e.kind === 'you' ? [e.text] : []), ['Quiet work: read everything', 'Third'])
})

test('phone page: a file goes up in pieces and comes along with its message', async (t) => {
  const d = await desk(t), { pc } = await d.paired(), room = d.room().id
  const bytes = randomBytes(2.5 * 2 ** 20)
  const sent: number[] = []
  const id = await pc.put(new Blob([bytes]), 'Foto 1.png', { sent: (n) => sent.push(n) })
  assert.deepEqual(sent, [2 ** 20, 2 * 2 ** 20, bytes.length])
  let got: { text: string; files?: string[] } = { text: '' }
  d.engine.send = ((_r: string, text: string, _a: Access, o: { files?: string[] }) => { got = { text, files: o.files } }) as typeof d.engine.send
  pc.send(room, '', [{ id, name: 'Foto 1.png' }])
  await until(() => got.files, 'the message')
  assert.equal(got.text, FILES_ONLY)
  assert.deepEqual(readFileSync(got.files![0]), bytes)
  // Stopped half way, nothing of it is attached.
  const cut = new AbortController()
  await assert.rejects(pc.put(new Blob([bytes]), 'half.png', { sent: () => cut.abort(), signal: cut.signal }))
})

test('phone page: a picture named in a message is asked for by the words that named it', async (t) => {
  const d = await desk(t), { pc } = await d.paired(), room = d.room().id
  mkdirSync(join(d.work, 'shots'), { recursive: true })
  writeFileSync(join(d.work, 'shots', 'first try.png'), 'a picture')
  writeFileSync(join(d.work, 'clip.mp4'), 'a video')
  const text = 'Here it is:\n\n![The first try](<shots/first try.png>)\n\nand ![moving](clip.mp4), a model ![m](ship.glb), one from the web ![w](https://example.org/a.png).\n\n```md\n![not this](shots/code.png)\n```\nAnd `![nor this](x.png)`.'
  d.store.append(room, { id: 's', at: 2, kind: 'say', who: 'claude', text, acts: [] })
  const shown = forPhone(text, room)
  const [picture, video] = [...shown.matchAll(/\]\((\/shown\/[^)]+)\)/g)].map((m) => m[1])
  assert.match(shown, /!\[The first try\]\(\/shown\/\d+\/first_try\.png\)/)
  assert.match(shown, /\[Video: moving\]\(\/shown\/\d+\/clip\.mp4\)/)
  assert.match(shown, /`ship\.glb` \(a 3D model, to be seen on your PC\)/)
  assert.ok(shown.includes('![w](https://example.org/a.png)') && shown.includes('![not this](shots/code.png)') && shown.includes('`![nor this](x.png)`'))
  assert.deepEqual([carriedBy(picture), carriedBy(video)], [{ room, ref: 'shots/first try.png' }, { room, ref: 'clip.mp4' }])
  // The computer hands out exactly those, and nothing that was only made up.
  const read = async (ref: string) => Buffer.from(await (await fetch((await pc.picture(room, ref)).url)).arrayBuffer()).toString()
  assert.equal(await read(carriedBy(picture)!.ref), 'a picture')
  assert.equal(await read(carriedBy(video)!.ref), 'a video')
  await assert.rejects(pc.picture(room, 'shots/code.png'), /not part of this room|not there/)
  assert.equal(forPhone('No pictures here.', room), 'No pictures here.')
})

test('phone page: taken off the list on the computer, or forgotten from the phone', async (t) => {
  const d = await desk(t), a = await d.paired(), b = await d.paired()
  const saved = a.env.kept.get('lb.phone')!
  d.phone.remove(a.pc.state.phone.id)
  await until(() => a.pc.state.stage === 'removed', 'the phone to hear it')
  assert.equal(a.env.kept.get('lb.phone'), null)
  // Coming back later with the old key gets the same answer.
  const old = d.page({ kept: memory() })
  old.env.kept.set('lb.phone', saved)
  void old.pc.start('')
  await until(() => old.pc.state.stage === 'removed', 'the old key to be turned down')
  await b.pc.rename('  Kitchen\n tablet ')
  assert.deepEqual([b.pc.state.phone.name, d.phone.status().phones.map((p) => p.name)], ['Kitchen tablet', ['Kitchen tablet']])
  await b.pc.leave()
  assert.deepEqual([b.pc.state.stage, b.env.kept.get('lb.phone')], ['left', null])
  await until(() => !d.phone.status().phones.length, 'the computer to forget it')
})

test('phone page: removed phones cannot replay saved messages or leave private drafts on the next visit', async (t) => {
  const d = await desk(t), room = d.room().id, { pc, env, net } = await d.paired()
  pc.open(room)
  await until(() => pc.state.held[room]?.here === 'yes', 'the open room')
  pc.saveDraft(room, 'Private draft')
  net.down = true
  pc.wake()
  await until(() => !pc.state.reach.on && pc.state.reach.next, 'the page to go offline')
  pc.send(room, 'Do not deliver after removal')
  d.phone.remove(pc.state.phone.id)
  net.down = false
  pc.wake()
  await until(() => pc.state.stage === 'removed', 'removal')
  pc.saveDraft(room, 'On unmount')
  assert.equal(env.kept.get('lb.outbox'), null)
  assert.equal(env.kept.get('lb.phone'), null)
  assert.equal(env.brief.get('lb.at'), null)
  assert.equal(pc.draft(room), '')
  assert.deepEqual(pc.state.held, {})
  const back = await d.paired({ kept: env.kept, brief: env.brief })
  assert.equal(back.pc.state.outbox.length, 0)
  assert.deepEqual(d.store.events(room), [])
})

test('phone page: the first screen puts what waits first, then the work, then the rest by time', () => {
  const room = (id: string, o: object = {}) => ({ id, name: id, created: 1, updated: 1, crew: ['claude'], folder: 'shop', busy: false, waiting: false, ...o })
  const rooms = [room('old', { updated: 10 }), room('pinned', { updated: 5, pinned: true }), room('new', { updated: 30 }), room('gone', { updated: 99, archived: true }), room('busy', { busy: true, updated: 20, last: 'Claude is reading notes.md' }), room('asks', { busy: true, waiting: true, updated: 40 })]
  const inbox = [{ room: 'asks', name: 'asks', items: [{ kind: 'run' as const, id: 'r1', command: 'npm publish', reason: 'sends something out' }, { kind: 'decide' as const, ref: 'c1', text: 'Which one?', options: ['A', 'B'], who: 'claude' }] }]
  const s = sections(rooms, inbox)
  assert.deepEqual([s.needs.map((n) => n.kind), s.working.map((r) => r.id), s.rest.map((r) => r.id)], [['run', 'decide'], ['busy'], ['pinned', 'new', 'old']])
  // Answered here a moment ago: the card is gone before the computer says so, and its room is back in the list.
  assert.deepEqual(sections(rooms, inbox, ['r1']).needs.map((n) => n.kind), ['decide'])
  assert.deepEqual(sections(rooms, inbox, ['r1', 'c1']).working.map((r) => r.id), ['asks', 'busy'])
  assert.deepEqual(sections([], []), { needs: [], working: [], rest: [] })
  assert.deepEqual(sections(rooms, ['gone', 'deleted'].map((room) => ({ ...inbox[0], room }))).needs, [], 'old inbox frames cannot restore an archived or deleted room')
  assert.deepEqual(matching(rooms, 'reading NOTES').map((r) => r.id), ['busy'])
  assert.deepEqual(matching(rooms, ' '), [])
  assert.deepEqual([since(0, 42_000), since(0, 725_000), since(0, 3_730_000)], ['0:42', '12:05', '1:02:10'])
  assert.equal(planLine([]), null)
  assert.deepEqual(planLine([{ text: 'Read', done: true, who: 'claude' }, { text: 'Remote control', done: false, who: 'claude' }]), { done: 1, of: 2, at: 'Remote control' })
})

test('phone page: a new need is told by the title, once, and what waited before the page opened is no news', () => {
  const run = (id: string, name = 'Guest list checks') => ({ room: id, name, kind: 'run' as const, id, command: 'npm test', reason: 'runs code' })
  const ask = (ref: string, name = 'Opening hours') => ({ room: ref, name, kind: 'decide' as const, ref, text: 'Which one?', options: ['A'], who: 'claude' })
  const seen: { current: Set<string> | null } = { current: null }
  assert.deepEqual(arrivals(seen, [run('r1')]), [], 'the first look only learns')
  assert.deepEqual(arrivals(seen, [run('r1')]), [], 'the same need is not new again')
  assert.deepEqual(arrivals(seen, [run('r1'), ask('c1')]).map((n) => n.room), ['c1'])
  assert.deepEqual(arrivals(seen, [ask('c1')]), [], 'an answered need leaving is no news')
  assert.deepEqual(arrivals(seen, [ask('c1'), run('r1')]).map((n) => n.room), ['r1'], 'one that comes back is new')
  assert.deepEqual([titled(0), titled(2)], ['Wolfpack', '(2) Wolfpack'])
  assert.equal(spoken([]), '')
  assert.equal(spoken([run('r1')]), 'Guest list checks needs your OK.')
  assert.equal(spoken([ask('c1'), run('r2')]), 'Opening hours has a question for you, and 1 more.')
  assert.deepEqual([says({ kind: 'run' }), says({ kind: 'decide' })], ['needs your OK', 'has a question for you'])
})

test('phone page: the list stays dim until the computer has spoken after the page woke', async (t) => {
  const d = await desk(t), room = d.room().id
  const { pc } = await d.paired()
  await until(() => pc.state.told, 'the first frame')
  assert.equal(pc.state.checking, false)
  pc.sleep()
  assert.equal(pc.state.checking, true, 'old state the moment the page is hidden')
  pc.wake()
  assert.equal(pc.state.checking, true, 'and still while no answer has come')
  assert.equal(pc.state.reach.on, false)
  await until(() => !pc.state.checking, 'the first fresh frame')
  assert.equal(pc.state.reach.on, true)
  assert.ok(room)
})

test('phone page: the page follows the visual viewport and the phone has a manifest', () => {
  const css = readFileSync('src/phone.css', 'utf8'), html = readFileSync('phone.html', 'utf8')
  // What an iPhone does with the keyboard cannot be run here; this only keeps the rule from being lost.
  assert.match(css, /#root\{[^}]*top:var\(--down/)
  assert.match(css, /\.scrim\{[^}]*top:var\(--down/)
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/)
  assert.deepEqual([...css.matchAll(/font-size:([\d.]+)px/g)].map((m) => m[1]), [], 'sizes of what is read are in rem')
  for (const m of css.matchAll(/font-size:([\d.]+)rem/g)) assert.ok(Number(m[1]) * 16 >= 13, `${m[0]} is under 13 px`)
})

test('phone page: what comes down the line changes only the room on the screen', () => {
  const live: Live = { turns: [], runs: [], doing: '', active: null, waiting: false, queued: [] }
  const meta = { id: 'a', name: 'A', created: 1, updated: 1, crew: ['claude'], folder: 'shop' }
  const note = (id: string): Event => ({ id, at: 1, kind: 'note', text: id })
  let s: State = { ...START, at: 'a', held: { a: { id: 'a', events: [], more: false, live, subs: {}, here: 'loading' } } }
  s = heard(s, { t: 'room', v: { meta, events: [note('1'), note('2')], more: true, live } })
  assert.deepEqual([s.held.a.here, s.held.a.more, s.held.a.events.length], ['yes', true, 2])
  s = heard(s, { t: 'event', room: 'a', v: note('3') })
  s = heard(s, { t: 'event', room: 'a', v: note('3') })
  s = heard(s, { t: 'event', room: 'b', v: note('9') })
  assert.deepEqual(s.held.a.events.map((e) => e.id), ['1', '2', '3'])
  // Since the last event the phone has: behind it. From another place in the room: in its stead.
  s = heard(s, { t: 'room', v: { meta, events: [note('3'), note('4')], more: true, live, after: '3' } })
  assert.deepEqual(s.held.a.events.map((e) => e.id), ['1', '2', '3', '4'])
  s = heard(s, { t: 'room', v: { meta, events: [note('7')], more: false, live, after: '2' } })
  assert.deepEqual([s.held.a.events.map((e) => e.id), s.held.a.more], [['7'], false])
  s = heard(s, { t: 'room', v: { meta: { ...meta, id: 'b' }, events: [note('8')], more: false, live } })
  assert.equal(s.held.b, undefined)
  s = heard(s, { t: 'room', v: null })
  assert.equal(s.held.a.here, 'gone')
  // The modes a phone may use can shrink while it is open.
  s = heard({ ...s, mode: 'workspace' }, { t: 'hello', v: { pc: 'DESK', version: '1', phone: { id: 'p', name: 'P' }, access: ['plan', 'ask'], screen: false, agents: [], crew: [], rooms: [], inbox: [], folders: [], limits: {} } })
  assert.deepEqual([s.mode, s.told], ['ask', true])
})

// A question an agent put to the person and ended its turn with.
const question = (d: Awaited<ReturnType<typeof desk>>, room: string, id: string, text: string) => d.store.append(room, { id, at: Date.now(), kind: 'decide', text, question: { who: 'claude', details: [undefined, undefined] }, options: ['Red', 'Blue'].map((label) => ({ label, action: { type: 'ask' as const, who: 'claude', text: label } })) })

test('phone page: an answer in one\'s own words goes to the question it was written for, or stays in the box', async (t) => {
  const d = await desk(t), room = d.room().id, { pc, net } = await d.paired({ tries: [60000] })
  const sent: string[] = []
  d.engine.send = (_r, text) => { sent.push(text) }
  question(d, room, 'first', 'Which colour?')
  question(d, room, 'second', 'Which size?')
  assert.equal(await pc.reply(room, 'second', 'Large, please'), true)
  const answers = () => d.store.events(room).filter((e) => e.kind === 'chose') as { ref: string; label: string }[]
  assert.deepEqual(answers().map((e) => [e.ref, e.label]), [['second', 'Large, please']])
  net.down = true
  pc.wake()
  await until(() => !pc.state.reach.on && pc.state.reach.next, 'an interrupted connection')
  assert.equal(await pc.reply(room, 'first', 'Green'), false, 'nothing is answered later, when nobody looks')
  assert.deepEqual(pc.state.outbox, [])
  // A colleague answers at the computer meanwhile.
  d.engine.decide(room, 'first', 0, 'ask')
  net.down = false
  pc.wake()
  await until(() => pc.state.reach.on, 'the line')
  assert.equal(await pc.reply(room, 'first', 'Green'), false)
  assert.match(pc.state.note?.text ?? '', /answered already/)
  assert.equal(answers().length, 2)
  assert.deepEqual(sent, [], 'and it never becomes an instruction')
  await d.engine.idle(room)
})

test('phone page: a message that waited for the line never answers a question asked meanwhile', async (t) => {
  const d = await desk(t), room = d.room().id, { pc } = await d.paired()
  question(d, room, 'later', 'Which colour?')
  pc.send(room, 'Then the README')
  await until(() => !pc.state.outbox.length, 'the message')
  await d.engine.idle(room)
  assert.equal(d.store.events(room).filter((e) => e.kind === 'chose').length, 0)
  assert.ok(d.store.events(room).some((e) => e.kind === 'you' && e.text === 'Then the README'))
})

test('phone page: a message the computer has already is not run again after the computer started anew', async (t) => {
  const d = await desk(t), room = d.room().id, { pc, net, env } = await d.paired({ tries: [60000] })
  net.lose = 1
  pc.send(room, 'Send this once')
  await until(() => !net.lose, 'the delivery whose answer got lost')
  await d.engine.idle(room)
  pc.end()
  // The same rooms and phones under a new app.
  const next = new PhoneAccess({ ...d.hooks, host: d.hooks.host })
  d.phone.stop()
  await next.start()
  t.after(() => next.stop())
  const back = d.page({ kept: env.kept, base: next.status().ways[0].url })
  assert.equal(back.pc.state.outbox.length, 1)
  await back.pc.start('')
  await until(() => !back.pc.state.outbox.length, 'the check of the same message')
  await d.engine.idle(room)
  assert.equal(d.store.events(room).filter((e) => e.kind === 'you' && e.text === 'Send this once').length, 1)
})

test('phone page: the app on the home screen is let in by a code of its own and a yes, never by this phone\'s key', async (t) => {
  const d = await desk(t), { pc, env } = await d.paired()
  const key = JSON.parse(env.kept.get('lb.phone')!)
  const code = await pc.code()
  assert.ok(arrival(code) && !code.includes(key.key) && !code.includes(key.id))
  assert.equal(d.phone.status().invite, undefined, 'the computer shows no code that was not asked for there')
  const app = d.page()
  void app.pc.start(code)
  const asking = await until(() => d.phone.status().asking, 'the question on the computer')
  await assert.rejects(pc.code(), /another phone/)
  assert.equal(app.pc.state.told, false)
  d.phone.let(asking.id, true)
  await until(() => app.pc.state.told, 'the app')
  assert.notEqual(app.pc.state.phone.id, pc.state.phone.id)
  // The address of the app keeps the used code. Opened again with the computer away, it is still in.
  app.pc.end()
  app.net.down = true
  const again = d.page({ kept: app.env.kept, fetch: app.net.fetch })
  await again.pc.start(code)
  assert.equal(again.pc.state.stage, 'in')
  // A code the computer shows for somebody else is left alone.
  const shown = (await d.phone.invite('home')).invite!.url
  await assert.rejects(pc.code(), /another phone/)
  assert.equal(d.phone.status().invite?.url, shown)
})
