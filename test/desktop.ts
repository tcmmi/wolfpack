import { test } from 'node:test'
import assert from 'node:assert/strict'
import { destination, filterRooms, navigate, type History } from '../src/lib/navigation'
import type { RoomSummary } from '../shared/types'

test('Navigation never stores or replays one-shot prompts, focus jumps or new-flow forms', () => {
  const home = { name: 'new' } as const
  const room = { name: 'room', id: 'one' } as const
  let h: History = { past: [], view: { ...home, text: 'only once', send: true }, future: [] }
  h = navigate(h, { to: { ...room, focus: 'event' } })
  h = navigate(h, { to: { ...room, focus: 'another' } })
  assert.deepEqual(h.past, [home])
  h = navigate(h, { step: -1 })
  assert.deepEqual(h, { past: [], view: home, future: [room] })
  assert.deepEqual(navigate(h, { step: 1 }), { past: [home], view: room, future: [] })
  assert.deepEqual(navigate(h, { to: { name: 'waiting' } }).future, [])
  assert.deepEqual(destination({ name: 'flows', edit: 'new', template: 'hello' }), { name: 'flows' })
  assert.deepEqual(destination({ name: 'settings', edit: 'theme' }), { name: 'settings' })
})

test('Navigation bounds history and forgets deleted rooms in both directions', () => {
  let h: History = { past: [], view: { name: 'new' }, future: [] }
  for (let i=0;i<100;i++) h=navigate(h,{to:{name:'room',id:String(i)}})
  assert.equal(h.past.length,60)
  h=navigate(h,{step:-1})
  h=navigate(h,{remove:new Set(['97','98','99'])})
  assert.deepEqual(h.view,{name:'new'})
  assert.deepEqual(h.past.at(-1),{name:'room',id:'96'})
  assert.deepEqual(h.future,[])
})

test('Room filters keep pins first, exclude archived rooms and match folders and agents', () => {
  const room: RoomSummary={id:'a',created:1,updated:1,name:'Spring exhibition',workspace:'North Pier',crew:['claude','codex'],busy:false,waiting:true}
  const pin={...room,id:'b',name:'Review',pinned:true,waiting:false,busy:true}
  const archive={...room,id:'c',archived:true}
  const rooms=[room,pin,archive]
  assert.deepEqual(filterRooms(rooms,'all',''),[pin,room])
  assert.deepEqual(filterRooms(rooms,'all',' CODES '),[])
  assert.deepEqual(filterRooms(rooms,'all',' piEr   exhibition Codex'),[room])
  assert.deepEqual(filterRooms(rooms,'working',''),[pin])
  assert.deepEqual(filterRooms(rooms,'pinned',''),[pin])
  assert.deepEqual(filterRooms(rooms,'waiting',''),[room])
  assert.deepEqual(filterRooms(rooms,'archived','Pier'),[archive])
})

test('themes: words on a filled accent button read at 4.5 to 1 in every theme, mode and reach', async () => {
  const { THEMES, tokens } = await import('../src/lib/themes')
  const { contrast, fillFor } = await import('../src/lib/custom')
  for (const t of THEMES) for (const mode of ['dark', 'light'] as const) for (const reach of ['quiet', 'balanced', 'rich'] as const) {
    const set = tokens(t, mode, reach)
    assert.ok(contrast(set['--on-accent'], set['--accent-fill']) >= 4.5, `${t.id} ${mode} ${reach}`)
  }
  // An accent that already reads is left as it is.
  assert.equal(fillFor('#ff8a52', '#221913'), '#ff8a52')
})
