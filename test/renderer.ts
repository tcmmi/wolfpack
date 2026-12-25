import assert from 'node:assert/strict'
import { test } from 'node:test'

// The window's own modules, run in node against stand-ins for its storage, its events and the
// bridge to the main process. What the main process is asked is kept, so a test can count it.
const kept = new Map<string, string>()
;(globalThis as any).localStorage = {
  get length() { return kept.size },
  key: (i: number) => [...kept.keys()][i] ?? null,
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => { kept.set(k, String(v)) },
  removeItem: (k: string) => { kept.delete(k) },
}
const calls: unknown[][] = []
const answers: Record<string, (...a: any[]) => unknown> = {}
const listeners = new Map<string, ((v: unknown) => void)[]>()
;(globalThis as any).window = {
  lb: {
    call: async (c: string, ...a: unknown[]) => { calls.push([c, ...a]); return answers[c] ? answers[c](...a) : null },
    on: (c: string, fn: (v: unknown) => void) => { listeners.set(c, [...(listeners.get(c) ?? []), fn]); return () => {} },
  },
}
;(globalThis as any).addEventListener = () => {}
;(globalThis as any).removeEventListener = () => {}
;(globalThis as any).dispatchEvent = () => true
// The main process sends an event to the window.
const tell = (c: string, v?: unknown) => { for (const fn of listeners.get(c) ?? []) fn(v) }
const asked = (c: string) => calls.filter((x) => x[0] === c)
const soon = () => new Promise((ok) => setTimeout(ok, 0))

test('terminal: a drawer left open starts a shell only in the room where the person opened it', async () => {
  // The drawer was open when Wolfpack closed. Its shells ended with the app.
  kept.set('lb.term.open', '1')
  answers['term:list'] = () => []
  answers['runs:list'] = () => []
  answers['term:shells'] = () => [{ id: 'pwsh', name: 'PowerShell' }]
  const term = await import('../src/lib/term')
  await term.loadRoom('b')
  assert.equal(term.termNow().open, true, 'the drawer is still open')
  assert.equal(term.startsIn('b'), false, 'a room the person only opened gets no shell of its own')

  // Ctrl+J or the button in room a: that room gets one, the others still none.
  term.show(false)
  term.show(true, 'a')
  await term.loadRoom('a')
  assert.equal(term.startsIn('a'), true, 'the room the drawer was opened in starts one')
  assert.equal(term.startsIn('b'), false)
  // Left before its shell was asked for: coming back later does not start one either.
  term.leave('a')
  assert.equal(term.startsIn('a'), false)
  assert.equal(asked('term:open').length, 0, 'nothing was started by loading rooms')
})

test('drafts: a room deleted and brought back with Undo keeps its draft, its sent messages and what was put aside', async () => {
  const drafts = await import('../src/lib/drafts')
  const stash = await import('../src/lib/stash')
  // From before this start: a room deleted while no window listened, and one hidden for its Undo
  // while the window was loaded again.
  kept.set('lb.draft.gone', JSON.stringify({ text: 'from a room deleted at the last quit', files: [] }))
  kept.set('lb.sent.gone', JSON.stringify(['sent there']))
  kept.set('lb.draft.hidden', JSON.stringify({ text: 'half a plan', files: [] }))
  answers.rooms = () => [{ id: 'r' }, { id: 's' }]
  answers['rooms:all'] = () => ['r', 's', 'hidden']
  answers.drafts = () => ({})
  const { boot } = await import('../src/lib/desk')
  await boot()
  await soon()

  const draft = { text: 'half-written plan for the migration', files: ['C:/x/spec.pdf'] }
  drafts.saveDraft('r', draft)
  drafts.remember('r', 'earlier message the up arrow brings back')
  stash.put('r', 'a message put aside for later', [])
  const forgotten = () => asked('draft:save').some(([, room, d]) => room === 'r' && d === null)

  // Delete: the room is hidden for Undo, and the list comes without it.
  tell('rooms', [{ id: 's' }])
  assert.deepEqual(drafts.draftOf('r'), draft, 'the draft waits while Undo can bring the room back')
  assert.deepEqual(drafts.sentIn('r'), ['earlier message the up arrow brings back'])
  assert.equal(stash.keptIn('r').length, 1, 'what was put aside still belongs to the room')
  assert.equal(forgotten(), false, 'the main process was not told to drop it')
  // Undo: the room is listed again, with everything.
  tell('rooms', [{ id: 'r' }, { id: 's' }])
  assert.deepEqual(drafts.draftOf('r'), draft)
  assert.ok(kept.has('lb.draft.r') && kept.has('lb.sent.r'), 'and it outlives a restart as before')

  // Deleted for good: the main process says so, and the room's things go.
  tell('room:gone', 'r')
  assert.equal(drafts.draftOf('r'), undefined)
  assert.deepEqual(drafts.sentIn('r'), [])
  assert.ok(!kept.has('lb.draft.r') && !kept.has('lb.sent.r'))
  assert.ok(forgotten(), 'the main process forgets the draft too')
  assert.equal(stash.keptIn('r').length, 0)
  assert.equal(stash.kept().find((k) => k.text === 'a message put aside for later')?.room, '', 'what was put aside joins the overall list')

  // At the start, only rooms that are really gone were cleared; one waiting for its Undo was not.
  assert.equal(drafts.draftOf('gone'), undefined)
  assert.ok(!kept.has('lb.sent.gone'))
  assert.equal(drafts.draftOf('hidden')?.text, 'half a plan')
  assert.equal(drafts.draftOf('s'), undefined)
})

test('thinking levels: an empty answer is asked again, a list until the settings or the models change', async () => {
  const { levelsOf } = await import('../src/lib/levels')
  let reply: unknown = []
  answers['agents:efforts'] = () => reply
  const times = () => asked('agents:efforts').length
  // Codex before its first run has no list of its models yet.
  assert.deepEqual(await levelsOf('codex', 'gpt-6'), [])
  reply = ['low', 'medium', 'high']
  assert.deepEqual(await levelsOf('codex', 'gpt-6'), ['low', 'medium', 'high'], 'an empty answer was kept')
  const n = times()
  assert.deepEqual(await levelsOf('codex', 'gpt-6'), ['low', 'medium', 'high'])
  assert.equal(times(), n, 'a list is asked once')

  reply = ['low', 'medium', 'high', 'xhigh']
  tell('models:new', [])
  assert.deepEqual(await levelsOf('codex', 'gpt-6'), ['low', 'medium', 'high', 'xhigh'], 'new models: asked again')
  reply = ['low']
  tell('settings', { models: {}, budgets: {}, disabled: [], notify: true, defaultCrew: [] })
  assert.deepEqual(await levelsOf('codex', 'gpt-6'), ['low'], 'other settings: asked again')

  answers['agents:efforts'] = () => { throw new Error('the tool did not answer') }
  tell('settings', { models: {}, budgets: {}, disabled: [], notify: true, defaultCrew: [] })
  assert.deepEqual(await levelsOf('codex', 'gpt-6'), [])
  answers['agents:efforts'] = () => ['max']
  assert.deepEqual(await levelsOf('codex', 'gpt-6'), ['max'], 'a failed call is not kept')
})

test('announcements: a focused canvas frame or terminal is someone typing, a card is not', async () => {
  const { typingIn } = await import('../src/lib/announce')
  // What the page reports as focused, with the selectors it would match on its way up.
  const el = (tag: string, cls = ''): Element => ({ closest: (sel: string) => sel.split(',').some((s) => s === tag || (cls && s === '.' + cls)) ? ({} as Element) : null }) as unknown as Element
  assert.equal(typingIn(el('textarea')), true)
  assert.equal(typingIn(el('iframe')), true, 'a canvas frame')
  assert.equal(typingIn(el('div', 'xterm')), true, 'a terminal')
  assert.equal(typingIn(el('button')), false, 'a button may be moved from')
  assert.equal(typingIn(null), false)
})

test('room: live and meta heard while the pictures are read go over the loaded room', async () => {
  const { laid } = await import('../src/lib/roomload')
  const loaded = { meta: { id: 'r', unread: true }, events: [{ id: 'e1' }], live: { turns: [{ who: 'claude' }] } } as any
  const late = laid(loaded, { events: [{ id: 'e1' }, { id: 'e2' }] as any, live: { turns: [] } as any, meta: { id: 'r', unread: false } as any })
  assert.deepEqual(late.live.turns, [], 'the turn that ended meanwhile is not shown as working')
  assert.equal(late.meta.unread, false)
  assert.deepEqual(late.events.map((e) => e.id), ['e1', 'e2'])
  const none = laid(loaded, { events: [] })
  assert.equal(none.meta, loaded.meta)
  assert.equal(none.live, loaded.live)
})
