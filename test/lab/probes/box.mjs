// The message box and long rooms, in the real window: @ finds files, a long paste is a chip, a
// message put aside comes back, Ctrl+Enter on Home starts a room and stays, a message is changed and
// sent again, /btw answers beside the room, steps can be calmer, and a long room has marks at its edge.
// Every picture is checked for what runs outside the window or is cut off, and the screens for axe.
// node test/lab/probe.mjs test/lab/probes/box.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(9000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok, ms = 20000) => { const s = Date.now(); for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - s < ms, what); await pause(50) } }
  // Not the app's own folder, which the app takes for no folder at all.
  const proj = join(lab.work, 'Pier site')
  for (const f of ['src/views/Room.tsx', 'src/views/Composer.tsx', 'docs/room-notes.md', 'my notes/roadmap q1.md']) { mkdirSync(join(proj, f, '..'), { recursive: true }); writeFileSync(join(proj, f), 'x') }
  const text = p.locator('.composer textarea')
  const paste = (body, shift = false) => p.evaluate(([body, shift]) => {
    const el = document.querySelector('.composer textarea')
    el.focus()
    if (shift) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', ctrlKey: true, shiftKey: true, bubbles: true }))
    const data = new DataTransfer()
    data.setData('text/plain', body)
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    if (shift) el.value = body
  }, [body, shift])

  for (const [w, h] of [[1440, 900], [960, 640]]) for (const mode of ['dark', 'light']) {
    const tag = `${mode}-${w}`
    await size(w, h, 1)
    await display(lab, mode, 'new', { recentFolders: [proj] })
    const rec = records(lab, 'peek/box', tag)
    const shot = async (id) => {
      await rec.shot(id)
      const m = rec.log.shots[id]
      // The plan's heading reaches past its box on purpose, with the area that takes its click.
      assert.deepEqual([m.bad, m.clips.filter(([at, words]) => !(at === 'H2' && words.startsWith('Plan')))], [[], []], `${tag} ${id}: outside the window, or clipped`)
    }
    const clean = async (what, scope) => {
      await p.evaluate(axe + '\n;void 0')
      const bad = await p.evaluate((scope) => window.axe.run(document.querySelector(scope), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.failureSummary}`).slice(0, 2).join(' | ')}`)), scope)
      assert.deepEqual(bad, [], `${tag} ${what}`)
    }

    // 0. What waits comes before ideas for new work; the options are one short row whatever the
    // folder is called, and the whole path is in the menu.
    await p.locator('.deskcard.urgent').waitFor()
    assert.ok(await p.evaluate(() => !!(document.querySelector('.deskcard.urgent').compareDocumentPosition(document.querySelector('.ideas')) & 4)), 'ideas come after what needs the person')
    await p.locator('.foldermenu .pill').click()
    await p.locator('.foldermenu .item', { hasText: 'Pier site' }).first().click()
    assert.match(await p.locator('.foldermenu .pill').innerText(), /Pier site/)
    // Recent work comes before the ideas, and the folder and kind sit close under the box they set, nearer to it than to the card below.
    assert.ok(await p.evaluate(() => !!(document.querySelector('.deskcard.wide').compareDocumentPosition(document.querySelector('.ideas')) & 4)), 'ideas come after recent work')
    // What is scheduled stands beside recent work where both fit, not below it with a gap to the right.
    if (await p.evaluate(() => innerWidth) >= 1200) assert.ok(await p.evaluate(() => Math.abs(document.querySelector('[aria-labelledby=desk-recent]').getBoundingClientRect().top - document.querySelector('[aria-labelledby=desk-flows]').getBoundingClientRect().top) < 2), 'flows stand beside recent work')
    const gaps = await p.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return [r('.newmeta').top - r('.composer').bottom, r('.deskcard.urgent').top - r('.newmeta').bottom] })
    assert.ok(gaps[0] <= 24 && gaps[0] < gaps[1], `the folder and kind float ${gaps[0]} px under the box, ${gaps[1]} above the card`)
    assert.equal(new Set(await p.$$eval('.newmeta > *', (els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))).size, 1, 'the options are one row')
    await shot('0-home')
    await clean('Home', '.newroom')
    // A room put off is not offered to pick up.
    const last = await p.locator('.deskcard.wide .deskrow b').last().innerText()
    const off = (await call('rooms')).find((r) => r.name === last)
    await call('room:later', off.id, Date.now() + 3600e3)
    await p.locator('.deskcard.wide .deskrow', { hasText: last }).waitFor({ state: 'detached' })
    await call('room:later', off.id, null)
    await p.locator('.foldermenu .pill').click()
    assert.match(await p.locator('.foldermenu .wholepath').innerText(), /Studio projects.Pier site$/)
    await shot('0-folder-menu')
    await p.keyboard.press('Escape')
    await p.locator('.packmenu .pill').click()
    await shot('0-kind-menu')
    await p.locator('.packmenu .item', { hasText: 'Software' }).click()
    assert.match(await p.locator('.packmenu .pill').innerText(), /^Software/)
    await p.locator('.packmenu .pill').click()
    await p.locator('.packmenu .item', { hasText: 'General' }).click()

    // 1. @ offers agents, then files and folders of the folder.
    await text.click()
    await text.fill('Look at @room')
    await p.locator('.suggest').waitFor()
    const names = await p.$$eval('.suggest [role=option] b', (els) => els.map((e) => e.textContent))
    assert.ok(names.includes('Room.tsx') && names.includes('room-notes.md'), `files after @: ${names}`)
    await shot('1-at-files')
    await clean('@ list', '.newroom')
    await text.press('Enter')
    assert.match(await text.inputValue(), /^Look at @(src\/views\/Room\.tsx|docs\/room-notes\.md) $/)
    await text.fill('See @roadmap')
    await p.locator('.suggest [role=option]').first().waitFor()
    await text.press('Tab')
    assert.equal(await text.inputValue(), 'See @"my notes/roadmap q1.md" ', 'a path with spaces is quoted')
    await text.fill('')

    // 2. A long paste is one chip; Ctrl+Shift+V keeps it text.
    const long = Array.from({ length: 640 }, (_, i) => `line ${i + 1} of a log that is much too long to read in a box`).join('\n')
    await paste(long)
    const chip = p.locator('.pastechip')
    await chip.waitFor()
    assert.match(await chip.innerText(), /Pasted text, 640 lines/)
    assert.equal(await text.inputValue(), '', 'nothing of it went into the box')
    await chip.click()
    await p.locator('.pastepeek pre').waitFor()
    assert.match(await p.locator('.pastepeek pre').innerText(), /^line 1 of a log/)
    await shot('2-paste')
    await clean('paste chip', '.newroom')
    await p.getByRole('button', { name: 'Put back as text' }).click()
    await until('the text never came back', async () => (await text.inputValue()).split('\n').length === 640)
    assert.equal(await p.locator('.pastechip').count(), 0)
    await text.fill('')
    await paste(long, true)
    await pause(200)
    assert.equal(await p.locator('.pastechip').count(), 0, 'pasted as text, it stays text')
    await text.fill('')

    // 3. Put aside, counted, listed, brought back.
    await text.fill('Draft one: ask about the print run')
    await text.press('Control+s')
    assert.equal(await text.inputValue(), '')
    await text.fill('Draft two')
    await text.press('Control+s')
    assert.equal((await p.locator('.stashcount').innerText()).trim(), '2')
    await p.locator('.stashmenu .pill').click()
    await p.locator('.stashlist .kept').first().waitFor()
    assert.equal(await p.locator('.stashlist .kept').count(), 2)
    await shot('3-put-aside')
    await clean('put aside list', '.newroom')
    await p.locator('.stashlist .kept .item').nth(1).click()
    assert.equal(await text.inputValue(), 'Draft one: ask about the print run')
    assert.equal((await p.locator('.stashcount').innerText()).trim(), '1')
    await p.locator('.stashmenu .pill').click()
    await p.locator('.stashlist .kept .iconbtn').first().click()
    await pause(100)
    assert.equal(await p.locator('.stashmenu').count(), 0, 'nothing left, nothing shown')
    await text.fill('')

    // 4. Ctrl+Enter on Home starts a room and stays.
    const rooms = (await call('rooms')).length
    await text.fill('Count the chairs in the hall')
    await text.press('Control+Enter')
    await until('the line for the room never came', () => p.locator('.asidenote button').count())
    assert.equal(await p.locator('.toast').count(), 0, 'it is said in a toast over the box')
    assert.match(await p.locator('.asidenote').innerText(), /chairs/)
    const slot = await p.evaluate(() => { const n = document.querySelector('.asidenote').getBoundingClientRect(), t = document.querySelector('.newmeta').getBoundingClientRect(); return n.top >= t.bottom - 1 })
    assert.ok(slot, 'the line lies under the folder and kind')
    assert.equal(await text.inputValue(), '')
    assert.ok(await p.locator('.newroom').count(), 'still on Home')
    assert.equal((await call('rooms')).length, rooms + 1)
    await shot('4-background')
    // Removed, so the next size does not find two rooms of one name on Home.
    await call('rooms').then(async (l) => { for (const r of l.filter((r) => /chairs/i.test(r.name))) await call('room:remove', r.id) })

    // Home keeps what was typed while the person looks elsewhere.
    await text.fill('A long task I am still writing')
    await go(lab, 'settings')
    await go(lab, 'new')
    assert.equal(await text.inputValue(), 'A long task I am still writing', 'Home lost its draft')
    await text.fill('')

    // 5. Edit and send again.
    await go(lab, 'room:code')
    await p.locator('.mine').first().hover()
    await p.getByRole('button', { name: 'Edit and send again' }).first().click()
    await p.locator('.redoing').waitFor()
    assert.equal(await text.inputValue(), 'Make sure we have enough space.')
    assert.ok(await p.locator('.mine.replacing').count(), 'the message it replaces is marked')
    await shot('5-edit')
    await clean('edit banner', '.room')
    await text.press('Escape')
    assert.equal(await p.locator('.redoing').count(), 0)
    assert.equal(await text.inputValue(), '', 'leaving it left nothing in the box')

    // Sent again: in the same chat. The message and what came after it drain away, the new one
    // takes their place, the draft that was in the box comes back to it, and Undo puts it all back.
    const before = await call('rooms')
    const was = (await call('room', 'code')).events.map((e) => e.id)
    await p.emulateMedia({ reducedMotion: 'no-preference', colorScheme: mode })
    await text.fill('A draft that stays')
    await p.locator('.mine').first().hover()
    await p.getByRole('button', { name: 'Edit and send again' }).first().click()
    await p.locator('.redoing').waitFor()
    assert.ok(await p.locator('.mine.replacing[data-cut]').count(), 'the line it is cut along is shown')
    await text.fill('Make sure we have enough room.')
    await text.press('Enter')
    await p.locator('.seam').waitFor({ state: 'attached' })
    await until('the draft did not come back', async () => (await text.inputValue()) === 'A draft that stays')
    await until('the old message stayed', async () => !(await p.locator('.mine', { hasText: 'enough space' }).count()))
    await p.locator('.mine', { hasText: 'enough room' }).waitFor()
    assert.equal(await p.locator('.seam').count(), 0, 'the seam went with the rows')
    await p.emulateMedia({ reducedMotion: 'reduce', colorScheme: mode })
    const after = await call('rooms')
    assert.deepEqual([after.length, !!after.find((r) => r.id === 'code').archived], [before.length, false], 'the same chat, and no other')
    await p.locator('.toast', { hasText: 'Message changed' }).waitFor()
    await until('the answer did not finish', async () => !(await call('room', 'code')).live.turns.length)
    // Left and come back to: read from disk again, it is still the chat as it was changed.
    await go(lab, 'settings')
    await go(lab, 'room:code')
    assert.deepEqual([await p.locator('.mine', { hasText: 'enough space' }).count(), await p.locator('.mine', { hasText: 'enough room' }).count()], [0, 1])
    await shot('5-sent-again')
    await p.getByRole('button', { name: 'Undo', exact: true }).click()
    await until('Undo did not bring it back', async () => (await p.locator('.mine', { hasText: 'enough space' }).count()) === 1)
    assert.equal(await p.locator('.mine', { hasText: 'enough room' }).count(), 0)
    assert.deepEqual((await call('room', 'code')).events.map((e) => e.id), was)
    await text.fill('')

    // 6. A side question.
    await text.fill('/btw what is still open?')
    await text.press('Enter')
    await p.locator('.talk').first().waitFor()
    await until('the side answer never came', () => p.locator('.talk .talkend').count())
    assert.equal(await text.inputValue(), '')
    assert.equal((await call('room', 'code')).events.filter((e) => e.kind === 'you').length, 1, 'nothing entered the room')
    await shot('6-btw')
    await clean('side chat', '.room')
    await p.getByRole('button', { name: 'Add to the room' }).click()
    assert.match(await text.inputValue(), /^> Beside the room said:/)
    await text.fill('')
    await p.getByRole('button', { name: 'Close this chat' }).first().click()

    // 7. Steps, calmer.
    const steps = async (how) => { await p.evaluate((how) => { localStorage.setItem('lb.calm', JSON.stringify(how)); dispatchEvent(new Event('lb:calm')) }, how); await settle(p) }
    const did = () => p.locator('.transcript .did').count()
    await steps('all')
    const all = await did()
    assert.ok(all > 0)
    await steps('none')
    assert.equal(await did(), 0, 'no steps')
    await shot('7-no-steps')
    await steps('all')
    await go(lab, 'settings')
    await p.getByRole('combobox', { name: 'Steps in the chat' }).scrollIntoViewIfNeeded()
    await shot('7-settings')
    await clean('settings', '.page')

    // 8. A long room: marks at the edge.
    await go(lab, 'room:long')
    await p.locator('.minimap button').first().waitFor()
    const marks = await p.locator('.minimap button').count()
    assert.ok(marks >= 8, `marks in a long room: ${marks}`)
    await p.locator('.minimap button').nth(2).focus()
    await pause(200)
    await shot('8-marks')
    await p.locator('.minimap button').nth(2).press('Enter')
    await pause(900)
    const there = await p.evaluate(() => { const b = document.querySelector('.transcript').getBoundingClientRect(); return [...document.querySelectorAll('.transcript .mine')].some((m) => { const r = m.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom }) })
    assert.ok(there, 'the mark took the chat to a message of the person')
    await clean('marks', '.room')
    await go(lab, 'room:code')
    assert.equal(await p.locator('.minimap').count(), 0, 'a short room has no marks')
    // Finding still finds everything in a long room, also what is not drawn.
    await go(lab, 'room:long')
    const expected = await p.evaluate(() => 0)
    await p.keyboard.press('Control+f')
    await p.locator('.find input').fill('Week 7 ')
    await pause(600)
    const count = await p.locator('.find').innerText()
    assert.match(count, /\b1\b.*\b11\b|\b11\b/, `Week 7 appears in Week 7, 70-79 style titles: ${count}`)
    await p.keyboard.press('Escape')
    void expected
  }
  assert.deepEqual(lab.errors, [])
  console.log('box ok')
}
