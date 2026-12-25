import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addressed } from '../shared/address'
import { fit, mention, rank } from '../shared/finder'
import { resetPath } from '../electron/system'
import { fakeBins } from './lab/environment.mjs'
import { needsYou, shownSteps } from '../src/lib/calm'
import { isBig, linesOf, pastedLines, pasteLabel } from '../src/lib/pastes'
import { roomSoFar, asideBrief } from '../electron/aside'
import type { Act, Event } from '../shared/types'

test('finder: names before paths, letters in order, changed first', () => {
  assert.ok(fit('src/views/Room.tsx', 'room') > fit('docs/rooms-and-more/notes.md', 'room'), 'a name beats a folder on the way')
  assert.equal(fit('src/views/Room.tsx', 'zzz'), -1)
  assert.ok(fit('src/views/Composer.tsx', 'cmpsr') > 0, 'letters in order')
  assert.equal(fit('a/b.ts', ''), 0)
  const list = [{ path: 'src/a.ts' }, { path: 'src/b.ts', changed: true }, { path: 'src/c.ts', at: Date.now() - 1000 }]
  assert.deepEqual(rank(list, '', 3).map((f) => f.path), ['src/b.ts', 'src/c.ts', 'src/a.ts'])
  assert.deepEqual(rank(list, 'b', 3), [{ path: 'src/b.ts', changed: true }])
  assert.equal(rank(Array.from({ length: 50 }, (_, i) => ({ path: `f${i}.ts` })), 'f', 8).length, 8)
})

test('finder: a mention is a relative path, quoted when it has spaces', () => {
  assert.equal(mention('src/views/Room.tsx'), '@src/views/Room.tsx')
  assert.equal(mention('my docs\\a b.txt'), '@"my docs/a b.txt"')
  assert.equal(mention('src/'), '@src/')
})

test('a file after @ never addresses an agent', () => {
  const agents = [{ id: 'grok', short: 'Grok' }, { id: 'claude', short: 'Claude' }]
  assert.deepEqual(addressed('@grok.md what is in it', agents), [])
  assert.deepEqual(addressed('@grok/notes.md what is in it', agents), [])
  assert.deepEqual(addressed('@grok look at @src/a.ts', agents), ['grok'])
  assert.deepEqual(addressed('@grok: look at it', agents), ['grok'])
  assert.deepEqual(addressed('@grok, @claude compare', agents), ['grok', 'claude'])
})

test('pastes: what is too long, and what its name says', () => {
  assert.equal(isBig('short'), false)
  assert.equal(isBig('x'.repeat(33 * 1024)), true)
  assert.equal(isBig('line\n'.repeat(401)), true)
  assert.equal(isBig('line\n'.repeat(400)), false)
  assert.equal(linesOf('a\nb\n'), 2)
  assert.equal(linesOf('a\r\nb\r\nc'), 3)
  assert.equal(pastedLines('C:\\w\\.wolfpack\\attachments\\pasted-1240l-2026-12-23-ab12cd34.txt'), 1240)
  assert.equal(pastedLines('/w/.wolfpack/attachments/2026-12-23-12-00-00-pasted-85l-2026-12-23-ab12cd34-ab12.txt'), 85)
  assert.equal(pastedLines('/w/notes.txt'), null)
  assert.equal(pasteLabel(1240), 'Pasted text, 1,240 lines')
})

test('calm steps: what is hidden and what never is', () => {
  const ok: Act[] = [{ t: 'cmd', command: 'npm test', exit: 0 }, { t: 'tool', name: 'Read', detail: 'a', ok: true }, { t: 'edit', path: 'a', change: 'edit' }, { t: 'agent', id: '1', task: 't', state: 'done', tools: 1, started: 1 }]
  const bad: Act[] = [{ t: 'cmd', command: 'npm test', exit: 1 }, { t: 'tool', name: 'Read', detail: 'a', ok: false }, { t: 'tool', name: 'mcp__wolfpack__ask_person', detail: '' }, { t: 'agent', id: '2', task: 't', state: 'running', tools: 0, started: 1 }]
  assert.deepEqual(shownSteps([...ok, ...bad], 'all'), [...ok, ...bad])
  assert.deepEqual(shownSteps([...ok, ...bad], 'quiet'), bad)
  assert.deepEqual(shownSteps([...ok, ...bad], 'none'), bad)
  assert.ok(bad.every(needsYou) && !ok.some(needsYou))
})

test('side question: the room so far is cut from the front, and the question comes last', () => {
  const name = (id: string) => id
  const events = Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, at: i, kind: 'you', text: `message ${i} ${'x'.repeat(1000)}` })) as Event[]
  const seen = roomSoFar(events, name, 5000)
  assert.match(seen, /earlier messages are left out/)
  assert.ok(seen.includes('message 39') && !seen.includes('message 0 '))
  assert.ok(seen.indexOf('message 38') < seen.indexOf('message 39'), 'oldest first')
  const brief = asideBrief(events.slice(0, 2), name, [{ ask: 'why?', said: 'because' }, { ask: 'and now?' }])
  assert.match(brief, /Person asked: why\?\nYou answered: because/)
  assert.ok(brief.endsWith('Person asks now: and now?'))
})

test('the finder reads a folder that is not a repository, and leaves heavy folders out', async () => {
  const { find } = await import('../electron/box')
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-find-'))
  mkdirSync(join(root, 'src', 'views'), { recursive: true })
  mkdirSync(join(root, 'node_modules', 'x'), { recursive: true })
  writeFileSync(join(root, 'src', 'views', 'Room.tsx'), '')
  writeFileSync(join(root, 'node_modules', 'x', 'Room.js'), '')
  writeFileSync(join(root, 'my notes.md'), '')
  writeFileSync(join(root, '.gitignore'), 'generated-*\n')
  writeFileSync(join(root, 'generated-Room.txt'), '')
  const got = await find(root, 'room')
  assert.deepEqual(got.map((f) => f.path), ['src/views/Room.tsx'])
  const all = (await find(root, '')).map((f) => f.path)
  assert.ok(all.includes('src/') && all.includes('src/views/') && all.includes('my notes.md'))
  assert.ok(!all.some((p) => p.includes('node_modules')))
  const { walk } = await import('../electron/files')
  assert.equal((await walk(root, 1, false)).length, 1, 'a wide directory cannot overrun the lookup limit')
})

test('only a paste the box saved can be read back', async () => {
  const { wireBox } = await import('../electron/box')
  const calls: Record<string, (...a: any[]) => any> = {}
  wireBox((c, f) => { calls[c] = f }, { folder: () => undefined, engine: () => ({}) as never })
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-paste-'))
  const dir = join(root, '.wolfpack', 'attachments')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'pasted-2l-2026-12-23-abcd1234.txt'), 'one\ntwo')
  writeFileSync(join(dir, 'secrets.txt'), 'no')
  writeFileSync(join(root, 'pasted-2l-x.txt'), 'no')
  assert.deepEqual(calls['paste:read'](join(dir, 'pasted-2l-2026-12-23-abcd1234.txt')), { text: 'one\ntwo', cut: false })
  assert.equal(calls['paste:read'](join(dir, 'secrets.txt')), null)
  assert.equal(calls['paste:read'](join(root, 'pasted-2l-x.txt')), null)
  assert.equal(calls['paste:read'](join(dir, 'pasted-9l-missing.txt')), null)
})

const initial = process.env.WOLFPACK_PATH
async function harness(names: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-box-'))
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), names)
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
  process.env.FAKE_LOG = join(root, 'calls.jsonl')
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const store = new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t })
  const sent: { channel: string; value: any }[] = []
  const engine = new Engine(store, { emit: (channel, value) => sent.push({ channel, value }), notify: () => {}, packs: () => [] })
  await engine.refresh()
  // Wolfpack started again on the same data.
  const restart = () => new Engine(new Store(join(root, 'data'), { seal: (t: string) => t, open: (t: string) => t }), { emit: () => {}, notify: () => {}, packs: () => [] })
  return { root, store, engine, sent, restart }
}
const restore = () => { if (initial) process.env.WOLFPACK_PATH = initial; else delete process.env.WOLFPACK_PATH; delete process.env.FAKE_LOG; resetPath() }

test('changing an earlier message takes it and what followed out of the same chat, and Undo puts them back', async () => {
  const { root, store, engine, sent } = await harness(['claude'])
  try {
    const room = engine.create({ crew: ['claude'], workspace: root })
    engine.send(room.id, 'First question', 'workspace')
    await engine.idle(room.id)
    engine.send(room.id, 'Second question', 'workspace')
    await engine.idle(room.id)
    engine.send(room.id, 'Third question', 'workspace')
    await engine.idle(room.id)
    engine.mark(room.id, { pinned: true })
    engine.setProject(room.id, true)
    store.append(room.id, { id: 'card', at: Date.now(), kind: 'decide', text: 'Carry on from here?', options: [{ label: 'Leave it', action: { type: 'accept' } }] })
    const said = store.events(room.id).filter((e) => e.kind === 'say') as Extract<Event, { kind: 'say' }>[]
    engine.pin(room.id, said[0].id)
    engine.pin(room.id, said[1].id)
    const before = [...store.events(room.id)]
    const second = before.filter((e) => e.kind === 'you')[1]
    const cut = before.findIndex((e) => e.id === second.id)
    sent.length = 0

    const r = await engine.redo(room.id, second.id, 'Second question, better put', 'workspace', {})
    await engine.idle(room.id)
    // The same chat: no room more, none archived, and its place and settings kept.
    assert.equal(r.id, room.id)
    assert.deepEqual(engine.summaries().map((x) => [x.id, !!x.archived]), [[room.id, false]])
    const now = store.room(room.id)!
    assert.deepEqual([now.pinned, now.project, now.forkedFrom], [true, true, undefined])
    // From that message on it is gone, and the new one stands there.
    const mine = store.events(room.id).filter((e) => e.kind === 'you').map((e) => (e as Extract<Event, { kind: 'you' }>).text)
    assert.deepEqual(mine, ['First question', 'Second question, better put'])
    // As the file holds them: a field with nothing in it is not written.
    const written = (list: Event[]) => JSON.parse(JSON.stringify(list)) as Event[]
    assert.deepEqual(written(store.events(room.id).slice(0, cut)), written(before.slice(0, cut)))
    assert.equal(store.events(room.id).some((e) => e.id === 'card'), false)
    // The windows are told which rows leave, before the new message arrives.
    const splice = sent.findIndex((x) => x.channel === 'room:splice')
    assert.deepEqual(sent[splice].value.remove, before.slice(cut).map((e) => e.id))
    assert.ok(splice < sent.findIndex((x) => x.channel === 'room:event' && x.value.event.kind === 'you'))
    assert.equal(r.after, before.slice(cut + 1).filter((e) => e.kind === 'you' || e.kind === 'say' || e.kind === 'hands').length)
    // What was pinned from a removed message leaves the memory; what was pinned before stays.
    assert.deepEqual(now.blocks.filter((b) => b.id.startsWith('pin-')).map((b) => b.id), [`pin-${said[0].id}`])
    // The file on disk says the same, so it holds after a restart.
    const file = readFileSync(join(root, 'data', 'rooms', `${room.id}.jsonl`), 'utf8')
    assert.equal(file.includes('Third question'), false)

    assert.equal(await engine.unredo(room.id, 'not it'), false)
    assert.equal(await engine.unredo(room.id, r.undo), true)
    assert.deepEqual(store.events(room.id).map((e) => e.id), before.map((e) => e.id))
    assert.deepEqual(store.room(room.id)!.blocks.filter((b) => b.id.startsWith('pin-')).map((b) => b.id), [`pin-${said[0].id}`, `pin-${said[1].id}`])
    assert.ok(readFileSync(join(root, 'data', 'rooms', `${room.id}.jsonl`), 'utf8').includes('Third question'))
    // Only once.
    assert.equal(await engine.unredo(room.id, r.undo), false)
    await assert.rejects(engine.redo(room.id, 'nope', 'x', 'workspace'), /gone/)
  } finally { restore() }
})

test('writing on after a change keeps it: Undo would take the new message with it', async () => {
  const { root, store, engine } = await harness(['claude'])
  try {
    const room = engine.create({ crew: ['claude'], workspace: root })
    engine.send(room.id, 'First question', 'workspace')
    await engine.idle(room.id)
    const first = store.events(room.id).find((e) => e.kind === 'you')!
    const r = await engine.redo(room.id, first.id, 'First question, better put', 'workspace', {})
    await engine.idle(room.id)
    // The first message changed: the room is named after the new one, not the old.
    assert.equal(store.room(room.id)!.name, 'First question, better put')
    engine.send(room.id, 'And this too', 'workspace')
    await engine.idle(room.id)
    assert.equal(await engine.unredo(room.id, r.undo), false)
    assert.ok(store.events(room.id).some((e) => e.kind === 'you' && e.text === 'And this too'))
  } finally { restore() }
})

test('a change leaves what was running, cut short or waiting behind, and no session that remembers the removed turns', async () => {
  const { root, store, engine } = await harness(['claude'])
  try {
    const room = engine.create({ crew: ['claude'], workspace: root })
    engine.send(room.id, 'First question', 'workspace')
    await engine.idle(room.id)
    // As a turn Wolfpack stopped under leaves it, with another still running.
    store.update(room.id, (m) => {
      m.cut = { who: 'claude', at: 1, access: 'full', how: 'crashed' }
      m.running = { who: 'claude', at: 2, access: 'full' }
      m.queue = [{ id: 'q', text: 'Waiting', access: 'full', at: 3 }]
      m.autos = 1
      m.sessions = { claude: 'old' }
      m.heard = { claude: 9 }
    })
    const left = () => { const m = store.room(room.id)!; return [m.cut, m.running, m.queue, m.autos] }
    const first = store.events(room.id).find((e) => e.kind === 'you')!
    const going = engine.redo(room.id, first.id, 'First question, better put', 'workspace', {})
    // Sent while the change is being made: it goes after it, not before and not back to the box.
    engine.send(room.id, 'And one more thing', 'workspace')
    // From a phone that has been removed by the time the change is in: not sent.
    engine.send(room.id, 'From a removed phone', 'workspace', { from: 'phone', phone: 'removed' })
    // Handed back a moment ago and not yet taken by a window: nothing below may lose it.
    engine.live(room.id).back = { text: 'Stopped just now', files: [], n: 1, merge: true }
    await going
    await engine.idle(room.id)
    // The written queue follows the room's own a moment later.
    await new Promise((r) => setTimeout(r, 80))
    assert.deepEqual(left(), Array(4).fill(undefined))
    assert.deepEqual(store.events(room.id).flatMap((e) => (e.kind === 'you' ? [e.text] : [])), ['First question, better put', 'And one more thing'])
    // What waited since before Wolfpack closed is in the box again, not gone with the turn it waited behind.
    assert.equal(engine.live(room.id).back?.text, 'From a removed phone\n\nWaiting\n\nStopped just now')
    assert.notEqual(store.room(room.id)!.sessions.claude, 'old')
    // A card that only offered to send what waited does not come back with Undo, once that is in the box.
    store.update(room.id, (m) => { m.cut = { who: '', at: 1, access: 'ask', how: 'closed' }; m.queue = [{ id: 'r', text: 'Still waiting', access: 'ask', at: 2 }] })
    const again = await engine.redo(room.id, store.events(room.id).find((e) => e.kind === 'you')!.id, 'First question, put again', 'workspace', {})
    await engine.idle(room.id)
    assert.equal(await engine.unredo(room.id, again.undo), true)
    assert.equal(store.room(room.id)!.cut, undefined)
    // A fork is still a copy of its own, without any of it either.
    store.update(room.id, (m) => { m.cut = { who: 'claude', at: 1, access: 'full', how: 'crashed' }; m.later = Date.now() + 3600e3; m.unread = true })
    const copy = engine.fork(room.id, '')!
    assert.deepEqual([copy.cut, copy.later, copy.unread, copy.archived], Array(4).fill(undefined))
  } finally { restore() }
})

test('side questions are still there when Wolfpack starts again, and one cut short says so', async () => {
  const { root, engine, restart } = await harness(['claude'])
  try {
    const room = engine.create({ crew: ['claude'], workspace: root })
    const id = engine.asides.ask(room.id, 'What is left to do?')
    const start = Date.now()
    while (engine.asides.list(room.id)[0].state === 'running') { assert.ok(Date.now() - start < 15000, 'the side question never ended'); await new Promise((r) => setTimeout(r, 20)) }
    const said = engine.sub(room.id, id)!.text
    assert.ok(said.length > 0)
    // Another is still being answered when the app goes.
    const cut = engine.asides.ask(room.id, 'And after that?')
    const again = restart()
    const back = again.asides.list(room.id)
    assert.deepEqual(back.map((r) => r.id), [id, cut])
    assert.equal(back[0].state, 'done')
    assert.equal(again.sub(room.id, id)?.text, said)
    assert.equal(back[1].state, 'failed')
    assert.match(back[1].note ?? '', /cut short/i)
    // The first run of the app is gone by now; its answer still running is stopped here.
    engine.asides.close(room.id, cut)
    // Closing one is for good, also after a start.
    again.asides.close(room.id, id)
    assert.deepEqual(restart().asides.list(room.id).map((r) => r.id), [cut])
    again.asides.close(room.id, cut)
    assert.deepEqual(restart().asides.list(room.id), [])
    // A room that goes takes its side questions along, also those not opened since the start.
    const kept = engine.asides.ask(room.id, 'One more?')
    engine.asides.close(room.id, kept)
    const other = engine.asides.ask(room.id, 'And this?')
    while (engine.asides.list(room.id)[0]?.state === 'running') await new Promise((r) => setTimeout(r, 20))
    restart().asides.drop(room.id)
    assert.deepEqual(restart().asides.list(room.id), [], `${other} is still kept after its room went`)
  } finally { restore() }
})

test('a side question is answered apart from the room and its history', async () => {
  const { root, store, engine, sent } = await harness(['claude'])
  try {
    const room = engine.create({ crew: ['claude'], workspace: root })
    engine.send(room.id, 'What is in here?', 'workspace')
    await engine.idle(room.id)
    const before = store.events(room.id)
    const id = engine.asides.ask(room.id, 'And what about the tests?')
    assert.equal(engine.asides.list(room.id)[0].state, 'running')
    const start = Date.now()
    while (engine.asides.list(room.id)[0].state === 'running') { assert.ok(Date.now() - start < 15000, 'the side question never ended'); await new Promise((r) => setTimeout(r, 20)) }
    assert.equal(engine.asides.list(room.id)[0].state, 'done')
    const chat = engine.sub(room.id, id)!
    assert.ok(chat.text.length > 0)
    assert.equal(chat.asks[0].text, 'And what about the tests?')
    assert.deepEqual(store.events(room.id), before, 'nothing entered the room')
    const calls = readFileSync(process.env.FAKE_LOG!, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const asked = calls.at(-1)
    assert.match(asked.input, /side question/)
    assert.match(asked.input, /What is in here\?/)
    assert.ok(asked.args.includes('plan') || !asked.args.includes('bypassPermissions'), 'it may not change anything')
    assert.ok(sent.some((s) => s.channel === 'room:aside'))
    engine.asides.close(room.id, id)
    assert.deepEqual(engine.asides.list(room.id), [])
  } finally { restore() }
})
