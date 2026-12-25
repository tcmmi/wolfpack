// The chats of subagents beside the room's own, in the real window, with them set to open by themselves
// (Settings; off unless turned on, see subside.mjs for that): they open together while they
// work, each keeps to its end, one can have all the room, the line between the two sides moves,
// what the person closed stays closed, and small windows find a place for them as well.
// node test/lab/probe.mjs test/lab/probes/beside.mjs
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, emit, go, records, settle } from '../navigate.mjs'

const TASKS = ['Check the six translations', 'Find two print shops near the pier', 'Try the invitation on a phone', 'Count the guests who need a seat', 'Read the hire contract']

export default async function (lab) {
  const { page: p, size, app } = lab
  p.setDefaultTimeout(8000)
  const t = Date.now()
  // A room from before these chats were kept: all there is of them is their rows.
  writeFileSync(join(lab.rooms, 'code.jsonl'), [
    { kind: 'you', text: 'Is the invitation ready?' },
    { kind: 'say', who: 'claude', text: 'Two things were looked at on the side.\n\nIt is ready.', acts: [
      { t: 'agent', id: 'old1', task: 'Proofread the copy', kind: 'Explore', model: 'haiku', state: 'done', tools: 6, started: t - 9e5, ms: 42000, note: 'No typos. The date is right in all six versions.', mark: 38 },
      { t: 'agent', id: 'old2', task: 'Check the address', state: 'failed', tools: 1, started: t - 9e5, ms: 3000, note: 'Stopped before it finished', mark: 38 }] },
  ].map((e, i) => JSON.stringify({ id: 'o' + i, at: t - 9e5 + i * 1000, ...e })).join('\n') + '\n')
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const env = (vars) => app.evaluate((_, vars) => { for (const [k, v] of Object.entries(vars)) if (v === null) delete process.env[k]; else process.env[k] = v }, vars)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok) => { const start = Date.now(); for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < 30000, what); await pause(40) } }
  const names = () => p.$$eval('.talk .talkhead b', (els) => els.map((e) => e.textContent))
  const box = async (sel) => { const b = await p.locator(sel).first().boundingBox(); return b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.x + b.width), bottom: Math.round(b.y + b.height) } }
  const working = async (id) => (await call('room', id)).live.turns.length > 0
  const hidden = async () => (await p.locator('.talks').count()) === 0
  // Each chat stands at its end, with its last line in sight.
  const atEnd = () => p.$$eval('.talkflow', (els) => els.map((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop)))
  const button = p.locator('.subsbtn')

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    await p.evaluate(() => { localStorage.removeItem('lb.beside'); localStorage.removeItem('lb.subagentChats'); localStorage.setItem('lb.subagentChatsOpen', 'true') })
    const { shot } = records(lab, 'peek/beside', mode)
    const room = async (name, text) => {
      const m = await call('room:create', { name, crew: ['claude', 'codex'], workspace: lab.work })
      await go(lab, 'room:' + m.id)
      if (text) await call('room:send', m.id, text, 'full', false)
      return m.id
    }

    // Three at once: they open together, beside a chat that stays in full view.
    await env({ FAKE_WORK: '420' })
    const a = await room('Spring exhibition', 'SendOff 3: check the invitation from every side before it goes to print')
    assert.equal(await p.locator('.panel').count(), 1, 'the room panel is there at first')
    await p.evaluate(() => {
      window.__seen = []
      const look = () => {
        const n = document.querySelectorAll('.talk').length
        if (window.__seen.at(-1) !== n) window.__seen.push(n)
        window.__watch = requestAnimationFrame(look)
      }
      look()
    })
    await until('no chats opened', () => p.locator('.talk').count())
    assert.deepEqual(await names(), TASKS.slice(0, 3))
    const [chat, side] = [await box('.convo'), await box('.talks')]
    assert.ok(chat.right <= side.x + 1 && chat.w >= 500 && side.w >= 500, `side by side: ${JSON.stringify([chat, side])}`)
    assert.equal(await p.locator('.panel').count(), 0, 'the panel makes way where both would get too narrow')
    // What each says comes in while it works.
    const words = () => p.$$eval('.talkflow', (els) => els.map((e) => e.innerText.length))
    const before = await words()
    await until('nothing came in', async () => (await words()).every((n, i) => n > before[i]))
    assert.ok(await working(a), 'while the turn still runs')
    assert.equal(await button.innerText(), '3')
    await shot('1-three-at-work')
    await until('they never finished', async () => !(await working(a)))
    await settle(p, 900)
    assert.deepEqual(await p.evaluate(() => { cancelAnimationFrame(window.__watch); return window.__seen }), [0, 3], 'all three in one go')
    assert.deepEqual(await p.$$eval('.talkend', (els) => els.map((e) => e.textContent.replace(/ · .*/, ''))), Array(3).fill('Reported back to Claude'))
    assert.ok((await atEnd()).every((n) => Math.abs(n) <= 2), String(await atEnd()))
    assert.match(await p.locator('.talk').nth(1).innerText(), /Harbour Print/)
    await shot('2-three-done')

    // Closed one by one the others take the place, and the panel comes back with the last of them.
    await p.locator('.talk').nth(1).getByRole('button', { name: 'Close this chat' }).click()
    await settle(p, 400)
    assert.deepEqual(await names(), [TASKS[0], TASKS[2]])
    await button.click()
    await settle(p, 400)
    assert.ok(await hidden())
    assert.equal(await p.locator('.panel').count(), 1)
    // A row in the chat opens its own, and the keyboard goes there with it.
    await p.locator('.subrow').nth(1).click()
    await settle(p, 400)
    assert.deepEqual(await names(), [TASKS[1]])
    assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), `Subagent, done: ${TASKS[1]}`)
    assert.equal(await p.locator('.talk').getByRole('button', { name: /all the room/ }).count(), 0, 'one alone has all the room as it is')
    await shot('3-one-opened-again')
    // The button brings back all of the last round.
    await button.click()
    await button.click()
    await settle(p, 400)
    assert.deepEqual(await names(), TASKS.slice(0, 3))

    // Opened anew nothing is open, and the chats are still there, read from disk.
    await go(lab, 'room:exhibition')
    await go(lab, 'room:' + a)
    await settle(p, 500)
    assert.ok(await hidden(), 'a room with nobody at work opens as it is')
    await p.locator('.subrow').first().click()
    await until('the kept chat never came', async () => /Five of the six/.test(await p.locator('.talk').innerText()))
    assert.match(await p.locator('.talk .mine').innerText(), /Compare the invitation in all six languages/)

    // Five of them, left in the middle of their work.
    const b = await room('Five at once', 'SendOff 5 wait: check the invitation from every side before it goes to print')
    await until('the five never opened', async () => (await names()).length === 5)
    await until('they never got to it', async () => (await p.locator('.talkflow .workline').allInnerTexts()).filter((s) => /Finding files|Reading|Editing|locked/.test(s)).length >= 3)
    await settle(p, 600)
    await shot('4-five')
    const tops = await p.$$eval('.talk', (els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))
    assert.equal(new Set(tops).size, 3, `two, two and one: ${tops}`)
    // One with all the room: the others are a line each. Another line takes over, Esc brings them
    // all back, and none of it stops the turn.
    await p.locator('.talk').nth(2).getByRole('button', { name: /all the room/ }).click()
    await settle(p, 400)
    assert.equal(await p.locator('.talk.folded').count(), 4)
    await shot('5-one-in-full')
    await p.locator('.talk.folded .talkopen').first().click()
    await settle(p, 400)
    assert.deepEqual(await p.$$eval('.talk', (els) => els.map((e) => e.classList.contains('folded'))), [false, true, true, true, true])
    await p.keyboard.press('Escape')
    await settle(p, 400)
    assert.equal(await p.locator('.talk.folded').count(), 0)
    assert.ok(await working(b), 'Esc only closed what was open')

    // The line between the two sides: by keys, by pointer, remembered, and back to its own place.
    const edge = p.getByRole('separator', { name: 'Width of the chat' })
    const own = (await box('.convo')).w
    await edge.focus()
    await p.keyboard.press('ArrowLeft')
    await p.keyboard.press('ArrowLeft')
    await settle(p, 300)
    assert.ok(Math.abs((await box('.convo')).w - (own - 48)) <= 2, `${own} to ${(await box('.convo')).w}`)
    const at = await box('.talkedge')
    await p.mouse.move(at.x + at.w / 2, 420)
    await p.mouse.down()
    await p.mouse.move(at.x - 60, 430, { steps: 6 })
    await p.mouse.move(700, 430, { steps: 6 })
    await p.mouse.up()
    await settle(p, 300)
    const put = (await box('.convo')).right
    assert.ok(Math.abs(put - 700) <= 5, `under the pointer: ${put}`)
    assert.ok((await atEnd()).every((n) => Math.abs(n) <= 2), 'every chat is still at its end')
    await shot('6-moved')
    await go(lab, 'room:exhibition')
    await go(lab, 'room:' + b)
    const still = (await call('room', b)).live.turns[0].acts.filter((x) => x.state === 'running').map((x) => x.task)
    assert.ok(still.length >= 3 && still.length < 5, String(still))
    await until('those at work did not open with the room', async () => (await names()).join() === still.join())
    await settle(p, 500)
    assert.ok(Math.abs((await box('.convo')).right - put) <= 2, 'where it was left')
    await edge.dblclick()
    await settle(p, 300)
    assert.ok(Math.abs((await box('.convo')).w - own) <= 2, 'and back')

    // Read further up, a long chat stays there, also while more comes in, and offers the way back.
    const first = p.locator('.talkflow').first()
    const long = await call('room:sub', b, 'toolu_0')
    const grown = (n) => ({ ...long, text: long.text + Array.from({ length: n }, (_, i) => `\n\nVersion ${i + 1} has the date, the address and the way in without steps.`).join('') })
    await emit(lab, 'room:sub', { room: b, chats: [grown(12)] })
    await until('it did not go along', async () => (await first.innerText()).includes('Version 12') && Math.abs((await atEnd())[0]) <= 2)
    await first.hover()
    await p.mouse.wheel(0, -400)
    await until('no way back', () => p.locator('.talk .tolatest').count())
    await settle(p, 300)
    const where = await first.evaluate((el) => el.scrollTop)
    await emit(lab, 'room:sub', { room: b, chats: [grown(14)] })
    await until('nothing more came', async () => (await first.innerText()).includes('Version 14'))
    await settle(p, 300)
    assert.ok(Math.abs(await first.evaluate((el) => el.scrollTop) - where) <= 2, 'the place being read stays')
    await p.locator('.talk .tolatest').click()
    await until('it never went back', async () => Math.abs((await atEnd())[0]) <= 2)

    // The panel comes over them when it is asked for, and goes with Esc.
    await p.keyboard.press('Control+\\')
    await settle(p, 400)
    assert.equal(await p.locator('.room.peeking .panel').count(), 1)
    await shot('7-panel-over')
    await p.locator('.panel').click({ position: { x: 20, y: 20 } })
    await p.locator('.panelveil').click({ position: { x: 20, y: 300 } })
    await settle(p, 300)
    assert.equal(await p.locator('.panel').count(), 0)

    // Closed while they work, they stay closed, also when the same turn sends off one more.
    await button.click()
    assert.ok(await hidden())
    const live = (await call('room', b)).live
    const more = (id, up) => ({ t: 'agent', id, task: up ? 'Look up the street name' : 'Read the guest book', kind: 'Explore', model: 'claude-haiku-5-5', state: 'running', tools: 1, last: 'Read guests.csv', started: Date.now(), mark: 400, ...(up ? { up } : {}) })
    await emit(lab, 'room:live', { room: b, live: { ...live, turns: live.turns.map((x) => ({ ...x, acts: [...x.acts, more('late')] })) } })
    await until('the new row never came', async () => (await p.locator('.subrow').count()) === 6)
    await pause(900)
    assert.ok(await hidden(), 'closed is closed')

    // One that a subagent started has its row in that one's chat, and opens from there. In the
    // agent's own chat it stands under the one that sent it off.
    await p.locator('.subrow', { hasText: TASKS[0] }).click()
    await settle(p, 300)
    await emit(lab, 'room:live', { room: b, live: { ...live, turns: live.turns.map((x) => ({ ...x, acts: [...x.acts, more('inner', 'toolu_0')] })) } })
    const kept = await call('room:sub', b, 'toolu_0')
    await emit(lab, 'room:sub', { room: b, chats: [{ ...kept, acts: [...kept.acts, { ...more('inner', 'toolu_0'), mark: kept.text.length }] }, { id: 'inner', asks: [{ text: 'Which street is the pier on?', mark: 0, acts: 0 }, { text: 'And the house number, please.', mark: 20, acts: 1 }], text: 'It is on Quay Road.\n\nNumber 4.', acts: [{ t: 'tool', name: 'Read', detail: 'guests.csv', ok: true, mark: 0, at: Date.now() }], cut: 3, now: 'Read guests.csv' }] })
    // What is being written reaches the room once a frame, so the new row is waited for.
    await until('the row it sent off never came', async () => (await p.locator('.convo .subrow', { hasText: 'Look up the street name' }).count()) === 1)
    const rows = await p.$$eval('.convo .subrow', (els) => els.map((e) => [e.querySelector('.subtask').textContent, e.querySelector('.subicon').getBoundingClientRect().left]))
    assert.deepEqual(rows.map((r) => r[0]), [TASKS[0], 'Look up the street name', ...TASKS.slice(1)])
    assert.deepEqual(rows.map((r) => r[1] - rows[0][1]), [0, 24, 0, 0, 0, 0], 'set in under it')
    await p.locator('.talk .subrow').click()
    await settle(p, 400)
    assert.deepEqual(await names(), [TASKS[0], 'Look up the street name'])
    const inner = await p.locator('.talk').nth(1).locator('.talkcolumn').innerText()
    assert.match(inner.replace(/\s+/g, ' '), /Which street is the pier on\? The 3 steps before this are no longer kept\. Read guests\.csv It is on Quay Road\. Claude And the house number, please\. Number 4\./)
    await shot('8-one-of-its-own')
    await call('room:stop', b)
    await until('it never stopped', async () => !(await working(b)))
    await settle(p, 500)
    assert.match(await p.locator('.subs header').first().innerText(), /4 stopped|5 subagents/)
    await button.click()

    // Turned off in Settings they wait for a click.
    await go(lab, 'settings')
    await p.getByRole('switch', { name: 'Open subagents’ chats by themselves' }).click()
    const c = await room('Off', 'SendOff 2 wait: get the invitation ready')
    await until('the rows never came', async () => (await p.locator('.subrow').count()) === 2)
    await pause(1200)
    assert.ok(await hidden(), 'switched off')
    await p.locator('.subrow').first().click()
    assert.deepEqual(await names(), [TASKS[0]])
    await call('room:stop', c)
    await until('it never stopped', async () => !(await working(c)))
    await go(lab, 'settings')
    await p.getByRole('switch', { name: 'Open subagents’ chats by themselves' }).click()

    // An older room says what it knows of them.
    await go(lab, 'room:code')
    await settle(p, 400)
    await p.locator('.subrow').first().click()
    await settle(p, 400)
    await p.locator('.subrow').nth(1).click()
    await settle(p, 400)
    assert.match(await p.locator('.talks').innerText(), /did not keep this chat\. All there is of it is how it ended:\s+No typos\./)
    await shot('9-older-room')

    // A wide screen: the panel stays, and the chats stand in one row.
    await size(2560, 1300, 1)
    const d = await room('Wide', 'SendOff 3 wait: check the invitation from every side before it goes to print')
    await until('they never opened', async () => (await names()).length === 3)
    await until('they never got to it', async () => (await p.locator('.talkflow .workline').allInnerTexts()).every((s) => /Finding files|Reading|Editing/.test(s)))
    await settle(p, 600)
    assert.equal(await p.locator('.panel').count(), 1)
    assert.equal(new Set(await p.$$eval('.talk', (els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))).size, 1)
    await shot('10-wide')
    // Zoomed in until the room is too narrow for two: one over the other, and at last on top.
    await size(1000, 940, 1.5)
    await settle(p, 500)
    assert.equal(await p.locator('.room').getAttribute('data-talks'), 'top')
    const [over, under] = [await box('.talks'), await box('.convo')]
    assert.ok(over.bottom <= under.y + 1 && under.h >= 290, JSON.stringify([over, under]))
    assert.equal(await p.getByRole('separator', { name: 'Height of the chat' }).count(), 1)
    await shot('11-narrow')
    await size(960, 640, 1.5)
    await settle(p, 500)
    assert.equal(await p.locator('.room').getAttribute('data-talks'), 'cover')
    await shot('12-low')
    assert.equal(await p.evaluate(() => { document.querySelector('.composer textarea, .composer [contenteditable]')?.focus(); return !!document.activeElement?.closest('.convo') }), false, 'nothing under them takes the keyboard')
    await p.keyboard.press('Escape')
    await settle(p, 300)
    assert.ok(await hidden(), 'Esc closes what lies over the chat')
    assert.ok(await working(d), 'and leaves the turn alone')
    await call('room:stop', d)
    await until('it never stopped', async () => !(await working(d)))
    await env({ FAKE_WORK: null })
  }
  assert.deepEqual(lab.errors, [])
  console.log('beside ok')
}
