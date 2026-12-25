// What went into the plan, in the real window: resting on a step opens its card beside the panel, by
// pointer and by keyboard, the heading shows the whole plan, and a click goes to where it was done.
// node test/lab/probe.mjs test/lab/probes/stats.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

const MIN = 60e3
const STEPS = ['Keep the chat at the bottom, show every step where it happened', 'PC control: see the screen, click, type, open apps', 'Plan steps show their stats when you hover them', 'PC control: ask first, show it on the screen, Esc stops it', 'Make the thinking picker simple, like Codex, with a max animation', 'Skill researcher: agents swarm out, compare, install', 'Test it, look at it in dark and light', 'Build the new installer']

// A room with a past: three replies, a crewmate's review, one wait for the person, two steps closed
// together, and one left open. Every time in it is made up here and checked against the card.
export function past(end) {
  const at = (m) => end - m * MIN
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  // Work between two moments: commands, edits and reading, with thinking in between.
  const work = (from, to, mark, files) => {
    const out = []
    for (let t = from + 20e3; t < to - 40e3;) {
      const k = rnd()
      const ms = Math.round(k < 0.35 ? 4e3 + rnd() * 70e3 : k < 0.7 ? 8e3 + rnd() * 45e3 : 200 + rnd() * 900)
      t += ms
      if (t > to - 5e3) break
      out.push({ mark, at: Math.round(t), ms, ...(k < 0.35 ? { t: 'cmd', command: ['npm test', 'npx tsc --noEmit', 'npm run build', 'git status --short'][Math.floor(rnd() * 4)], exit: rnd() < 0.12 ? 1 : 0, out: '' } : k < 0.7 ? { t: 'edit', path: files[Math.floor(rnd() * files.length)], change: 'edit' } : { t: 'tool', name: rnd() < 0.5 ? 'Read' : 'Grep', detail: files[Math.floor(rnd() * files.length)], ok: true }) })
      t += rnd() * 40e3
    }
    return out
  }
  const span = (from, to, more = {}) => ({ from: at(from), to: at(to), ...more })
  const first = 'I will start with the empty space under the chat.\n\nFound it: the room keeps its place by the top edge.\n\nThe chat stays at its end now.'
  const m1 = first.indexOf('\n\nFound') , m2 = first.indexOf('\n\nThe chat')
  return [
    { kind: 'you', text: 'I hate when this space appears. Also let Wolfpack control my PC.', at: at(214) },
    { kind: 'hands', from: 'claude', to: 'codex', ask: 'Run the window tests on my change.', answer: 'All 41 pass.', acts: [{ t: 'cmd', command: 'npm test', exit: 0, at: at(172), ms: 3 * MIN }], began: at(178), ms: 7 * MIN, at: at(171), via: 'tool', turn: 'h1', inside: { turn: 't1', mark: m2, acts: 400 } },
    { kind: 'say', who: 'claude', text: first, turn: 't1', began: at(213), ms: 43 * MIN, at: at(170), acts: [...work(at(210), at(190), m1, ['src/views/Room.tsx', 'src/styles.css']), ...work(at(189), at(179), m2, ['src/views/Room.tsx', 'src/lib/glide.ts', 'test/unit.ts']), { t: 'tool', name: 'mcp__wolfpack__ask_crewmate', detail: 'codex', ok: true, at: at(171), ms: 7 * MIN, mark: m2 }],
      steps: STEPS.map((text, i) => (i ? { text, done: false } : { text, done: true, at: at(170.5), spans: [span(212, 170.5, { tokens: 216400 })] })) },
    { kind: 'you', text: 'Go on.', at: at(120) },
    { kind: 'say', who: 'claude', text: 'The PC tools work.\n\nEsc stops them.', turn: 't2', began: at(119), ms: 66 * MIN, at: at(53), waits: [[at(80), at(72)]], acts: [...work(at(118), at(81), 18, ['electron/pc/hands.cs', 'electron/pc/index.ts', 'electron/room/engine.ts', 'test/pc.ts', 'shared/pc.ts']), ...work(at(71), at(54), 18, ['electron/pc/stage.ts', 'electron/pc/hands.cs'])],
      steps: STEPS.map((text, i) => (i === 0 ? { text, done: true } : i === 1 || i === 3 ? { text, done: true, at: at(54), spans: [span(119, 54, { tokens: 402000, of: 2 })] } : { text, done: false })) },
  ].map((e, i) => ({ id: 's' + i, ...e }))
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  writeFileSync(join(lab.rooms, 'hands.jsonl'), past(Date.now()).map((e) => JSON.stringify(e)).join('\n') + '\n')
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const until = async (what, ok) => {
    const start = Date.now()
    for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < 20000, what); await new Promise((r) => setTimeout(r, 40)) }
  }
  const card = () => p.locator('.stepcard')
  const text = async () => (await card().innerText()).replace(/\s+/g, ' ')
  const row = (i) => p.locator(`.planside li[data-step="${i}"]`)
  const inside = async () => {
    const b = await card().boundingBox()
    const [w, h] = await p.evaluate(() => [innerWidth, innerHeight])
    assert.ok(b.x >= 7 && b.y >= 7 && b.x + b.width <= w - 7 && b.y + b.height <= h - 7, `the card is inside the window: ${JSON.stringify(b)} in ${w} by ${h}`)
    return b
  }
  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/stats', mode)
    await go(lab, 'room:hands')
    await settle(p, 700)
    assert.equal(await card().count(), 0)

    await row(0).hover()
    await until('no card came', async () => (await card().count()) === 1)
    await settle(p, 700)
    const one = await text()
    assert.match(one, /^41 min 42% of the work/)
    assert.match(one, /The quickest step so far/)
    assert.match(one, /Crewmates 7 min/)
    assert.match(one, /216k tokens/)
    assert.match(one, /Claude, with help from Codex/)
    const side = await p.locator('.panel').boundingBox()
    const b = await inside()
    assert.ok(b.x + b.width < side.x, 'it stands beside the panel')
    await shot('1-step')

    await row(1).hover()
    await settle(p, 500)
    const two = await text()
    assert.match(two, /^57 min/, 'the eight minutes it waited are not work: ' + two)
    assert.match(two, /The longest step so far Ticked with another step, so this is the time for both The time it waited for you is not counted/)
    assert.match(two, /Waiting for you 8 min/)
    await shot('2-together')
    // The step ticked with it says the same.
    await row(3).hover()
    await settle(p, 500)
    assert.match(await text(), /^57 min/)
    await row(2).hover()
    await settle(p, 500)
    await shot('3-open')
    await row(7).hover()
    await settle(p, 500)
    assert.match(await text(), /^Not started/)
    await inside()

    await p.locator('.planside h2').hover()
    await settle(p, 700)
    const all = await text()
    assert.match(all, /3 of 8 done/)
    assert.match(all, /4 PC control: ask first, show it on the screen, Esc stops it with 2/)
    await inside()
    await shot('4-whole')

    // Off the plan it goes away.
    await p.mouse.move(400, 300)
    await until('the card stayed', async () => (await card().count()) === 0)

    // The keyboard: one stop, then the arrows. Escape puts the card away and the focus stays.
    await p.locator('.planall').focus()
    await p.keyboard.press('Tab')
    await until('no card for the keyboard', async () => (await card().count()) === 1)
    const focused = () => p.evaluate(() => document.activeElement?.closest('[data-step]')?.getAttribute('data-step'))
    const from = Number(await focused())
    await p.keyboard.press('ArrowUp')
    assert.equal(Number(await focused()), from - 1)
    await settle(p, 400)
    assert.equal(await p.evaluate(() => document.activeElement.getAttribute('aria-describedby')), await card().getAttribute('id'))
    await shot('5-keyboard')
    await p.keyboard.press('Escape')
    await until('Escape did nothing', async () => (await card().count()) === 0)
    assert.equal(Number(await focused()), from - 1)

    // A click goes to where the step was done.
    await row(0).click()
    await until('nothing was shown', async () => (await p.locator('.flash').count()) === 1)
    assert.equal(await card().count(), 0)
    await settle(p, 900)
    await shot('6-jumped')

    // A step at work counts on by itself.
    const m = await call('room:create', { name: 'Opening times', crew: ['claude'], workspace: lab.work })
    await go(lab, 'room:' + m.id)
    await call('room:send', m.id, 'PlanWork wait: correct the times', 'full', false)
    await until('the plan never moved', async () => /^1 of 3/i.test((await p.locator('.planside h2 small').count()) ? await p.innerText('.planside h2 small') : ''))
    await settle(p, 2600)
    await row(1).hover()
    await until('no card for the step at work', async () => (await card().count()) === 1)
    const big = () => p.innerText('.peekhead b')
    const was = await big()
    await until('the time stood still', async () => (await big()) !== was)
    assert.match(await text(), /At work on it now/)
    await settle(p, 2500)
    await shot('7-at-work')
    await call('room:stop', m.id)
    await p.mouse.move(400, 300)
    await until('the room never settled', async () => !(await call('room', m.id)).live.turns.length)

    // Where the panel lies over the chat there may be no room beside it.
    await size(620, 760, 1)
    await go(lab, 'room:hands')
    await settle(p, 500)
    if (!(await p.locator('.panel').count())) await p.locator('[aria-label="Room panel"]').click()
    await settle(p, 700)
    await row(1).hover()
    await until('no card in a small window', async () => (await card().count()) === 1)
    await settle(p, 500)
    await inside()
    await shot('8-small')
    await p.mouse.move(100, 500)
  }
  console.log('stats ok')
}
