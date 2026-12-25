// A toast never lies over the message box: in a room it stands just above it, also with the terminal
// drawer open under the box and in a small window. On a page without a box it keeps its usual place.
// node test/lab/probe.mjs test/lab/probes/toasts.mjs
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(9000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const dir = join(lab.work, 'toastprobe')
  mkdirSync(dir, { recursive: true })

  // Where the toast stands against the message box that is on screen.
  const apart = () => p.evaluate(() => {
    const t = document.querySelector('.toast').getBoundingClientRect()
    const boxes = [...document.querySelectorAll('.composer')].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect())
    const b = boxes.sort((x, y) => y.width - x.width)[0]
    // Nothing the room offers just above the box, or in the dock with it, lies under the toast either.
    const hit = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && t.bottom > r.top && t.top < r.bottom && t.right > r.left && t.left < r.right }
    const covered = [...document.querySelectorAll('.dock *, .roomempty *')].filter((e) => e.offsetParent && !e.closest('.composer') && hit(e) && !e.querySelector('*')).map((e) => e.textContent.trim().slice(0, 30))
    return { covered, over: !!b && t.bottom > b.top && t.top < b.bottom && t.right > b.left && t.left < b.right, inside: t.left >= 0 && t.right <= innerWidth && t.top >= 0 && t.bottom <= innerHeight, gap: b ? Math.round((document.querySelector('.dock')?.getBoundingClientRect().top ?? b.top) - t.bottom) : null }
  })
  const toast = async (what) => {
    await p.locator('.toast').waitFor({ state: 'detached', timeout: 12000 }).catch(() => {})
    await p.getByRole('button', { name: 'Room actions' }).click()
    await p.locator('.item', { hasText: /Mark as (un)?read/ }).first().click()
    await p.locator('.toast').waitFor()
    await p.waitForTimeout(350)
    const a = await apart()
    assert.deepEqual(a.covered, [], `${what}: the toast lies over what is above the box ${JSON.stringify(a)}`)
    assert.equal(a.over, false, `${what}: the toast lies over the message box`)
    assert.equal(a.inside, true, `${what}: the toast leaves the window`)
    assert.ok(a.gap >= 2 && a.gap <= 24, `${what}: the toast is not just above the box (${a.gap} px apart)`)
  }

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/toasts', mode)
    const meta = await call('room:create', { name: 'Toast probe ' + mode, crew: ['claude'], workspace: dir })
    await go(lab, 'room:' + meta.id)
    await p.locator('.composer textarea').waitFor()
    await toast('a room')
    // The text is said by a region that was there before it changed, and a toast under the pointer stays.
    const said = await p.evaluate(() => [...document.querySelectorAll('[role=status]')].some((r) => r.textContent && r.textContent === document.querySelector('.toast')?.firstChild?.textContent))
    assert.equal(said, true, 'the toast text is not in a live region')
    await p.locator('.toast').hover()
    await p.waitForTimeout(3600)
    assert.equal(await p.locator('.toast').count(), 1, 'the toast went away under the pointer')
    await p.mouse.move(5, 5)
    await p.locator('.toast').waitFor({ state: 'detached', timeout: 12000 })
    await toast('a room again')
    // Something standing in the dock above the box (the queue, the notes) is kept clear as well.
    await p.evaluate(() => document.querySelector('.dock .composer').insertAdjacentHTML('beforebegin', '<div id="dockfill" style="height:48px"><button>Send now</button></div>'))
    await toast('with something in the dock')
    await p.evaluate(() => document.getElementById('dockfill').remove())
    await shot('1-room')
    // The terminal drawer under the box pushes the box up; the toast goes with it.
    await p.keyboard.press('Control+j')
    await p.locator('.termdrawer .xterm').waitFor()
    await toast('with the terminal open')
    await shot('2-terminal')
    await p.keyboard.press('Control+j')
    await p.locator('.composer textarea').focus()
    await size(640, 600, 1)
    await toast('a small window')
    await shot('3-small')
  }
  console.log('toasts ok')
}
