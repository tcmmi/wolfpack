// The Workshop's page in each of its states, the strip over a Workshop room and the note in the
// corner. The states are made up; test/lab/workshop.mjs runs the real thing.
// node test/lab/probe.mjs test/lab/probes/workshop.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { REPORTS } from '../../../shared/links.ts'
import { display, emit, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export default async function (lab) {
  const { page: p, size, work } = lab
  p.setDefaultTimeout(8000)
  const call = (name, ...args) => p.evaluate(([n, a]) => window.lb.call(n, ...a), [name, args])
  const sha = '3f2a1bc0d4e5f60718293a4b5c6d7e8f90a1b2c3'
  const base = {
    ready: true, dir: work, base: sha, current: sha, version: '1.0.0', mine: false, use: false, fresh: true, needs: { git: true, node: true },
    changes: [{ file: 'src/ui/Sound.tsx', added: 64, removed: 0, fresh: true }, { file: 'src/views/Settings.tsx', added: 9, removed: 1 }, { file: 'electron/main.ts', added: 6, removed: 2 }],
  }
  const at = (s) => Date.now() - s * 1000
  const doing = { job: 'open', step: 'Building it', past: [{ step: 'Checking the types', ms: 1900 }], next: ['Making sure it opens'], log: ['vite v8.3.5 building for production', 'transforming'] }
  const said = ['src/ui/Sound.tsx(41,19): error TS2345: Argument of type \'number\' is not assignable to parameter of type \'string\'.', 'src/views/Settings.tsx(212,7): error TS2322: Type \'boolean | undefined\' is not assignable to type \'boolean\'.']
  const none = { ...base, ready: false, base: undefined, changes: [], fresh: false }
  const states = {
    '1-first': none,
    '2-missing': { ...none, needs: { git: false, node: false } },
    '3-copying': { ...none, waiting: 'A sound when an agent finishes', busy: { job: 'setup', step: 'Copying Wolfpack', past: [], next: ['Installing what it needs'], log: [], at: at(3) } },
    '4-ready': base,
    '5-opening': { ...base, busy: { ...doing, at: at(2) } },
    '6-types': { ...base, busy: { ...doing, step: 'Checking the types', kind: 'check', past: [], next: ['Building it', 'Making sure it opens'], log: said, at: at(4), error: 'Checking the types did not work (exit 2).' } },
    '7-conflict': { ...base, base: 'v0.1.9', busy: { job: 'update', step: 'Moving your changes over', kind: 'conflict', past: [], next: [], log: ['src/views/Settings.tsx'], at: at(4), error: 'x' } },
    '8-behind': { ...base, base: 'v0.1.9', use: true },
    '9-mine': { ...base, mine: true, use: true, fresh: false },
    '10-away': { ...base, changes: [], fresh: false, away: { at: at(400), files: 3 } },
    '11-failed-start': { ...base, failed: 'Nothing appeared in the window of your version.' },
  }
  const bad = async (what) => {
    await p.evaluate(axe)
    const found = await p.evaluate(() => window.axe.run(document.querySelector('.sheet'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag22aa'] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)))
    assert.deepEqual(found, [], what)
  }

  for (const mode of ['dark', 'light']) {
    const { shot } = records(lab, 'peek/workshop', mode)
    await size(1280, 800)
    await display(lab, mode)
    await go(lab, 'workshop')
    const as = async (s) => { await emit(lab, 'workshop', s); await settle(p) }
    for (const [name, s] of Object.entries(states)) {
      await as(s)
      await shot(name)
      await bad(`${mode} ${name}`)
    }

    // Everything there is to know about the change, and what goes with sending it, where it can be sent.
    await as(base)
    await p.click('.ws-built .linkish:text-is("Details")')
    if (REPORTS) await p.click('.ws-note-link')
    await shot('12-details')
    await bad(`${mode} details`)

    // An idea that could not start is in the box again, whatever happens to the rest.
    await as({ ...none, waiting: 'A page for the hall', busy: { job: 'setup', step: 'Copying Wolfpack', past: [], next: [], log: ['fatal: unable to access the source'], at: at(9), error: 'Copying Wolfpack did not work (exit 128).' } })
    await shot('13-no-copy')
    await p.click('.ws-progress.failed button:text-is("Close")').catch(() => {})
    assert.equal(await p.inputValue('.ws-field textarea'), 'A page for the hall')
    await go(lab, 'usage')
    await go(lab, 'workshop')
    assert.equal(await p.inputValue('.ws-field textarea'), 'A page for the hall', 'a draft stays')
    await p.fill('.ws-field textarea', '')

    // Narrow, and at twice the size.
    await size(960, 640, 1.5)
    await as({ ...states['6-types'] })
    await shot('14-narrow-types')
    await as(states['4-ready'])
    await shot('15-narrow-ready')

    // The same news over the conversation of a room that builds it.
    await size(1280, 800)
    const room = await call('room:create', { crew: ['claude', 'codex'], workspace: work, pack: 'workshop', name: 'A sound when an agent finishes' })
    await go(lab, `room:${room.id}`)
    await as({ ...base, changes: [], fresh: false, busy: { job: 'setup', step: 'Installing what it needs', kind: 'free', past: [{ step: 'Copying Wolfpack', ms: 2100 }], next: [], log: [], at: at(5) } })
    await shot('16-room-installing')
    await as(states['6-types'])
    await shot('17-room-types')
    await bad(`${mode} room`)
    await as(base)
    assert.equal(await p.locator('.ws-strip').count(), 0)
    assert.equal(await p.locator('.ws-bar button').first().isEnabled(), true)
    await shot('18-room-ready')
    await call('room:remove', room.id)
  }
  assert.deepEqual(lab.errors, [])
  console.log('workshop pictures: ok')
}
