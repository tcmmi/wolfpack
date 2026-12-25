// What a long room costs: 300 long turns, opened, scrolled, typed under and written to. It prints the
// middle of several rounds, so two builds can be put side by side. With BASE=1 it measures the build
// kept in test/shots/redesign/reference/out instead of this one.
// node test/lab/probe.mjs test/lab/probes/long.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, emit, go } from '../navigate.mjs'

const ROUNDS = Number(process.env.ROUNDS || 5)
const TURNS = 300
const median = (list) => { const v = [...list].sort((a, b) => a - b), m = v.length >> 1; return Math.round((v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) * 100) / 100 }

// An answer with every kind of block in it, about as long as an agent's own at the end of its work.
const paragraph = (n) => `The invitation for week ${n} now names the entrance on the first line, and \`invite-${n}.html\` was checked at phone width. **Nothing runs out of the page**, and the address wraps where it should.`
const answer = (n) => [
  `## Week ${n}\n\n${paragraph(n)}`,
  `- The date is right in all six versions\n- \`i18n/fr.html\` line ${n} had no step-free entrance\n- The capacity check runs before the list is sent\n- Two guests with a wheelchair were moved to row ${n % 9}`,
  paragraph(n + 1),
  n % 3 ? '| Venue | Capacity | Hire |\n| --- | ---: | ---: |\n| North Pier | 112 | €780 |\n| Paper Hall | 90 | €640 |\n| Harbour Room | 64 | €410 |' : '```ts\nexport function seatsLeft(capacity: number, invited: number) {\n  // Nobody is turned away at the door.\n  const free = capacity - invited\n  return Math.max(0, free)\n}\n```',
  paragraph(n + 2) + ' ' + paragraph(n + 3),
  `1. Send the proof to the printer\n2. Ask the pier for the ramp\n3. Count the replies on Friday`,
  paragraph(n + 4),
].join('\n\n')
const acts = (n) => [
  ...Array.from({ length: 5 }, (_, i) => ({ t: 'tool', name: 'Read', detail: `i18n/${n}-${i}.html`, ok: true, mark: 0 })),
  { t: 'edit', path: `invite-${n}.html`, change: 'updated', mark: 160 },
  { t: 'cmd', command: `node check.js --week ${n}`, out: '6 invitations checked. No missing dates.', exit: 0, mark: 160 },
  { t: 'cmd', command: 'npm test -- invitation', out: '14 passed', exit: 0, mark: 420 },
]

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(30000)
  const t = Date.now()
  const usage = { v: 2, input: 18600, output: 1743, cost: 0.18, cached: 14200, written: 1231 }
  const events = Array.from({ length: TURNS }, (_, n) => [
    { id: `y${n}`, at: t - (TURNS - n) * 9e5, kind: 'you', text: `Week ${n + 1}. Please go through the invitation once more, check every version and tell me what is still open.` },
    { id: `s${n}`, at: t - (TURNS - n) * 9e5 + 4e5, kind: 'say', who: 'claude', text: answer(n + 1), acts: acts(n + 1), ms: 9810, usage },
  ]).flat()
  writeFileSync(join(lab.rooms, 'long.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n')

  await size(1440, 900, 1)
  await display(lab, 'dark', 'new')
  await p.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'dark' })
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('Performance.enable')
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  // The main thread's own work, in milliseconds, whatever the screen's rhythm is.
  const used = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    const of = (name) => metrics.find((m) => m.name === name).value * 1000
    return { task: of('TaskDuration'), script: of('ScriptDuration'), style: of('RecalcStyleDuration'), layout: of('LayoutDuration') }
  }
  const cost = async (work, per = 1) => {
    const a = await used()
    const got = await work()
    const b = await used()
    return { ...Object.fromEntries(Object.keys(a).map((k) => [k, (b[k] - a[k]) / per])), got }
  }
  const last = `[data-id=s${TURNS - 1}]`
  const rows = {}
  const note = (name, value) => { (rows[name] ??= []).push(value) }

  for (let round = 0; round < ROUNDS; round++) {
    await go(lab, 'new')
    await pause(400)
    const opened = await cost(async () => {
      const ms = await p.evaluate(async (last) => {
        const start = performance.now()
        dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'room', id: 'long' } }))
        for (;;) {
          await new Promise((r) => requestAnimationFrame(r))
          const el = document.querySelector(last), box = document.querySelector('.transcript')?.getBoundingClientRect()
          const r = el?.getBoundingClientRect()
          if (box && r && r.top < box.bottom && r.bottom > box.top) break
          if (performance.now() - start > 30000) throw new Error('The last answer never came into view')
        }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        return performance.now() - start
      }, last)
      await pause(700)
      return ms
    })
    note('open, ms until the last answer is on screen', opened.got)
    note('open, main thread ms', opened.task)
    note('open, of it style and layout ms', opened.style + opened.layout)
    note('elements in the room', await p.evaluate(() => document.querySelectorAll('.transcript *').length))

    // One letter a frame, as fast typing is.
    const words = 'Please compare the venues, then check the schedule and prepare the invitations.'
    const typed = await cost(() => p.evaluate(async (words) => {
      const area = document.querySelector('.composer textarea')
      area.focus()
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      let text = ''
      for (const c of words) {
        text += c
        set.call(area, text)
        area.dispatchEvent(new InputEvent('input', { data: c, inputType: 'insertText', bubbles: true }))
        await new Promise((r) => requestAnimationFrame(r))
      }
      if (area.value !== words) throw new Error('Dropped input')
    }, words), words.length)
    note('a letter typed, main thread ms', typed.task)
    await p.locator('.composer textarea').fill('')

    // Up through the room, a good flick of the wheel in every frame.
    const FRAMES = 150
    const scrolled = await cost(() => p.evaluate(async (frames) => {
      const box = document.querySelector('.transcript'), gaps = []
      let before = await new Promise((r) => requestAnimationFrame(r))
      for (let i = 0; i < frames; i++) {
        box.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }))
        box.scrollTop -= 400
        const now = await new Promise((r) => requestAnimationFrame(r))
        gaps.push(now - before)
        before = now
      }
      return gaps
    }, FRAMES), FRAMES)
    note('a frame of scrolling, main thread ms', scrolled.task)
    note('scrolling, frames over 25 ms of ' + FRAMES, scrolled.got.filter((g) => g > 25).length)
    note('scrolling, longest frame ms', Math.max(...scrolled.got))
    await p.evaluate(() => { const box = document.querySelector('.transcript'); box.scrollTop = box.scrollHeight })
    await pause(500)

    // An answer that comes in, a few words every 40 ms, as the room sends it.
    const full = Array.from({ length: 5 }, (_, i) => answer(500 + i)).join('\n\n')
    const UPDATES = 120
    const live = (n) => ({ runs: [], queued: [], waiting: false, active: 'claude', doing: 'Checking the invitation', turns: [{ id: 'live' + round, who: 'claude', kind: 'say', started: t, text: full.slice(0, Math.round(full.length * n / UPDATES)), acts: acts(1).slice(0, 5), now: '', tokens: n * 12 }] })
    await emit(lab, 'room:live', { room: 'long', live: live(1) })
    await pause(500)
    const watch = p.evaluate(async (ms) => {
      const gaps = []
      let before = performance.now(), end = before + ms
      while (before < end) { const now = await new Promise((r) => requestAnimationFrame(r)); gaps.push(now - before); before = now }
      return gaps
    }, UPDATES * 40)
    const written = await cost(async () => {
      const start = Date.now()
      for (let n = 2; n <= UPDATES; n++) {
        await emit(lab, 'room:live', { room: 'long', live: live(n) })
        await pause(Math.max(0, start + (n - 1) * 40 - Date.now()))
      }
      return watch
    }, UPDATES)
    note('an update of a streaming answer, main thread ms', written.task)
    note('an update, of it script ms', written.script)
    note('an update, of it style and layout ms', written.style + written.layout)
    note('streaming, frames over 25 ms', written.got.filter((g) => g > 25).length + ' of ' + written.got.length)
    note('streaming, longest frame ms', Math.max(...written.got))
    // The last words are still being written out for a moment after they came in.
    await pause(900)
    const end = await p.evaluate(() => { const b = document.querySelector('.transcript'); return Math.round(b.scrollHeight - b.clientHeight - b.scrollTop) })
    assert.ok(end <= 2, `the chat is ${end} px from its end while an answer streams`)
    await emit(lab, 'room:live', { room: 'long', live: { runs: [], queued: [], waiting: false, turns: [] } })
    await pause(300)
  }
  assert.deepEqual(lab.errors, [])
  const out = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, typeof v[0] === 'number' ? median(v) : v]))
  console.log(JSON.stringify(out, null, 2))
  if (process.env.SAVE) writeFileSync(process.env.SAVE, JSON.stringify({ medians: out, rounds: rows }, null, 2))
}
