// The keyboard alone: each main sheet opens from its button, takes the first focus inside, keeps Tab
// inside for 20 presses, and Escape closes it and gives focus back to the button. A menu opened by
// keyboard moves focus to its first or checked item. Then the main screens at 480 x 320 CSS pixels
// (960 x 640 at 200% text size) are looked at for sideways scroll and cut buttons.
// node test/lab/probe.mjs test/lab/probes/keyboard.mjs
import assert from 'node:assert/strict'
import { display, go, records, settle, sideways } from '../navigate.mjs'

const DIALOG = '[role=dialog],[aria-modal=true]'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(9000)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const problems = []
  const inside = () => p.evaluate((q) => !!document.activeElement?.closest(q), DIALOG)

  // Opens with Enter from the keyboard, so the click arrives with no pointer behind it.
  const sheet = async (name, selector) => {
    const mark = await p.locator(selector).first().focus({ timeout: 3000 }).then(() => p.evaluate(() => { document.activeElement.setAttribute('data-opener', '1'); return true }), () => false)
    if (!mark) return problems.push(`${name}: the opener ${selector} cannot take focus`)
    await p.keyboard.press('Enter')
    await p.locator(DIALOG).first().waitFor({ timeout: 4000 }).catch(() => {})
    await pause(350)
    if (!(await p.locator(DIALOG).count())) problems.push(`${name}: nothing opened from the keyboard`)
    else {
      if (!(await inside())) problems.push(`${name}: first focus is not inside the sheet`)
      for (let i = 0; i < 20; i++) {
        await p.keyboard.press('Tab')
        if (!(await inside())) { problems.push(`${name}: Tab left the sheet at press ${i + 1}`); break }
      }
      await p.keyboard.press('Escape')
      await p.locator(DIALOG).first().waitFor({ state: 'detached', timeout: 4000 }).catch(() => problems.push(`${name}: Escape did not close it`))
      await pause(250)
      const back = await p.evaluate(() => document.activeElement?.getAttribute('data-opener') === '1')
      if (!back) problems.push(`${name}: focus did not return to the button that opened it`)
    }
    await p.evaluate(() => document.querySelectorAll('[data-opener]').forEach((e) => e.removeAttribute('data-opener')))
  }

  const menu = async (name, selector) => {
    await p.locator(selector).first().focus()
    await p.evaluate(() => document.activeElement.setAttribute('data-opener', '1'))
    await p.keyboard.press('Enter')
    await p.locator('.menu').first().waitFor({ timeout: 4000 })
    await pause(150)
    const at = await p.evaluate(() => { const a = document.activeElement; return { in: !!a?.closest('.menu'), checked: a?.getAttribute('aria-checked') } })
    if (!at.in) problems.push(`${name}: the menu opened by keyboard did not take focus`)
    await p.keyboard.press('Escape')
    await pause(200)
    if (!(await p.evaluate(() => document.activeElement?.getAttribute('data-opener') === '1'))) problems.push(`${name}: Escape did not return focus to the menu button`)
    await p.evaluate(() => document.querySelectorAll('[data-opener]').forEach((e) => e.removeAttribute('data-opener')))
    return at
  }

  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const at = await menu('mode menu', ':is([aria-label^="Mode:"],[title^="Mode:"],[data-tip^="Mode:"])')
    assert.equal(at.checked, 'true', 'the mode menu opened by keyboard should land on the checked mode')
    await sheet('import', '.sbimport')
    await sheet('feedback', '.sbfeedback')
    await go(lab, 'agents')
    await sheet('add account', '.addaccount')
    await sheet('add API agent', '.addseat .cover')
    await sheet('agent', '.seat:not(.addseat) .cover')
    await go(lab, 'settings')
    await sheet('new theme', '.page button:has-text("New theme")')
    await sheet('customise', '.page button:has-text("Customise")')
    await go(lab, 'library')
    await sheet('playbook', '.libbody .card')
    assert.deepEqual(problems, [], `${mode}: ${problems.join('; ')}`)
  }

  // 200% text size in the smallest window: 480 x 320 CSS pixels. The size is set after the page is
  // loaded again, which puts the saved size back.
  const flags = []
  for (const mode of ['dark', 'light']) {
    await size(960, 640, 1)
    await display(lab, mode)
    await p.evaluate(() => window.lb.call('size', 200))
    await settle(p, 200)
    const [w, h] = await p.evaluate(() => [innerWidth, innerHeight])
    assert.ok(Math.abs(w - 480) < 3 && Math.abs(h - 320) < 3, `the smallest window at 200% is 480 x 320 CSS pixels, got ${w} x ${h}`)
    const { shot } = records(lab, 'peek/a11y', mode)
    for (const view of ['new', 'room:exhibition', 'agents', 'settings', 'library', 'usage']) {
      await go(lab, view)
      await settle(p, 200)
      const found = await sideways(p)
      found.push(...await p.evaluate(() => {
        const out = []
        for (const el of document.querySelectorAll('button, [role=button], input, select, textarea, a[href]')) {
          if (!el.checkVisibility() || el.closest('[inert]')) continue
          const r = el.getBoundingClientRect()
          if (!r.width || !r.height) continue
          const name = (el.getAttribute('aria-label') || el.innerText || el.className || el.tagName).toString().trim().slice(0, 30)
          if (r.right > innerWidth + 1 || r.left < -1) { out.push(`${name}: outside the window sideways`); continue }
          // Cut: an ancestor that clips has less room than the control needs, and does not scroll to it.
          // A scroller between the control and a clipping ancestor means the control can be scrolled to.
          let sx = false, sy = false
          for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
            const o = getComputedStyle(a)
            const b = a.getBoundingClientRect()
            const cutX = o.overflowX !== 'visible' && o.overflowX !== 'auto' && o.overflowX !== 'scroll' && !sx && (r.right > b.right + 1 || r.left < b.left - 1)
            const cutY = o.overflowY !== 'visible' && o.overflowY !== 'auto' && o.overflowY !== 'scroll' && !sy && (r.bottom > b.bottom + 1 || r.top < b.top - 1)
            if (cutX || cutY) { out.push(`${name.replace(/\s+/g, ' ')}: cut by ${a.tagName.toLowerCase()}.${[...a.classList].join('.')}`); break }
            if (o.overflowX === 'auto' || o.overflowX === 'scroll') sx = true
            if (o.overflowY === 'auto' || o.overflowY === 'scroll') sy = true
          }
        }
        return out
      }))
      for (const f of found) flags.push(`${mode} ${view}: ${f}`)
      await shot(`zoom-${view.replace(':', '-')}`)
    }
    await p.evaluate(() => window.lb.call('size', 100))
  }
  // Windows high contrast: Chromium drops box-shadow there, so fields and chips need a real outline.
  await size(1440, 900, 1)
  await display(lab, 'dark')
  await p.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  const { shot } = records(lab, 'peek/a11y', 'forced')
  for (const view of ['settings', 'agents', 'room:exhibition']) {
    await go(lab, view)
    const bare = await p.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=hidden]),textarea,select,.input,.select,.tag,.chip,.asciichip,.themecard,.check,.toggle,.composer')]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0 && !e.closest('.search,.pinput,.termfind') && getComputedStyle(e).outlineStyle === 'none' && getComputedStyle(e).borderTopStyle === 'none')
      .map((e) => e.tagName.toLowerCase() + '.' + [...e.classList].join('.')))
    if (bare.length) flags.push(`forced colours ${view}: no edge on ${[...new Set(bare)].join(', ')}`)
    // The chosen theme and ASCII colour wear a ring that is a shadow, which is gone here.
    if (view === 'settings') for (const q of ['.themecard', '.asciichip']) {
      const marked = await p.evaluate((q) => {
        const look = (e) => { const s = getComputedStyle(e); return `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}` }
        const all = [...document.querySelectorAll(q)].filter((e) => e.checkVisibility())
        const on = all.filter((e) => e.getAttribute('aria-checked') === 'true')
        return on.length === 1 && on[0].classList.contains('on') && all.every((e) => e === on[0] || look(e) !== look(on[0]))
      }, q)
      if (!marked) flags.push(`forced colours settings: the chosen ${q.slice(1)} looks like the others`)
    }
    await shot('forced-' + view.replace(':', '-'))
  }
  await p.emulateMedia({ forcedColors: 'none' })
  console.log(flags.length ? `480 x 320 flags:\n  ${flags.join('\n  ')}` : '480 x 320: nothing flagged')
  assert.deepEqual(flags, [], 'nothing scrolls sideways, is cut or loses its edge')
  console.log('keyboard ok')
}
