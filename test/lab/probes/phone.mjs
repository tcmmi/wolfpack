// Two windows of the isolated lab. The phone loads the built page from the real loopback
// server and enters through the QR in the picture. Only the desktop can use the IPC bridge.
// node test/lab/probe.mjs test/lab/probes/phone.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pause } from '../isolated.mjs'
import { display, go, settle } from '../navigate.mjs'
import { handset } from '../phone-window.mjs'
import { scan } from '../qrread.mjs'

const hours = 'Opening hours'
const work = 'Prepare invitations'
const login = 'Guest registration'
const check = 'Guest list checks'
const button = (where, name) => where.getByRole('button', { name, exact: true })
const gone = el => el.waitFor({ state: 'detached' })
const until = async (why, ok, ms = 20000) => {
  for (const start = Date.now(); ;) {
    const value = await ok()
    if (value) return value
    assert.ok(Date.now() - start < ms, why)
    await pause(60)
  }
}

export function seed(f) {
  f.env.LB_LAB_PHONE = '1'
  f.env.LB_PC = 'off'
  f.env.FAKE_WORK = '450'
  const at = Date.now(), h = 3600e3
  f.write(join(f.data, 'state.json'), { limits: {
    claude: { agent: 'claude', plan: 'Max', at, windows: [
      { id: '5h', label: '5 hours', used: 0.31, resets: at + 2 * h },
      { id: 'week', label: 'Week', used: 0.92, resets: at + 48 * h },
    ] },
    codex: { agent: 'codex', plan: 'Pro', at, windows: [
      { id: '5h', label: '5 hours', used: 0.12, resets: at + 3 * h },
      { id: 'week', label: 'Week', used: 0.42, resets: at + 96 * h },
    ] },
  } })
  f.write(join(f.work, 'site/hours.html'), '<h1>North Pier</h1>\n<p>Open daily from 10 am.</p>\n')
  // Sixty visible rooms, one archived. Keep the two real questions apart so answers
  // can be checked against their own rooms after the page catches up.
  const list = f.metas.filter(m => !['proposal', 'decision'].includes(m.id))
  const blank = list.find(m => m.id === 'blank')
  blank.name = hours
  list.push({ ...blank, id: 'login', name: login })
  for (let i = 1; list.length < 61; i++) {
    list.push({ ...blank, id: 'proof' + i, name: 'Print proof ' + i, updated: at - i * 86400e3 })
  }
  f.write(join(f.data, 'rooms.json'), list)
}

export default async function (lab) {
  const d = lab.page
  d.setDefaultTimeout(10000)
  const call = (...a) => d.evaluate(a => window.lb.call(...a), a)
  const status = () => call('phone')
  const room = id => call('room', id)
  const send = (id, text) => call('room:send', id, text, 'ask', false)
  const idle = id => until('Still running in ' + id, async () => {
    const { live } = await room(id)
    return !live.turns.length && !live.runs.length && !live.queued.length && !live.active
  })
  const said = (id, text) => room(id).then(r => r.events.filter(e => e.kind === 'you' && e.text === text))
  const checkOnce = async (id, text) => {
    await until('Message did not arrive in ' + id, async () => (await said(id, text)).length)
    await idle(id)
    const messages = await said(id, text)
    assert.equal(messages.length, 1, 'One copy on the PC')
    return messages[0]
  }

  await lab.size(1440, 900, 1)
  await display(lab, 'dark')
  assert.equal(await call('pc'), false, 'No desktop control in the phone lab')
  await go(lab, 'room:exhibition')
  const sheet = d.locator('.phonesheet'), card = d.locator('.phoneask')
  const qr = sheet.locator('.phoneplate.scan svg')
  await d.locator('.sbphone').click()
  await button(sheet, 'Turn on').click()
  await qr.waitFor()
  const base = (await status()).ways[0].url
  const { p, session, visit, shot, desktop, finish } = await handset(lab, base)
  const list = p.locator('.rooms'), thread = p.locator('.room')
  const box = thread.locator('textarea'), sendButton = thread.locator('.send')
  const dialog = p.getByRole('dialog')
  const ask = list.locator('.need').filter({ hasText: login })
  const run = list.locator('.need').filter({ hasText: check })
  const entry = name => list.locator('button.entry').filter({ has: p.getByText(name, { exact: true }) })
  const open = async name => {
    await entry(name).click()
    await thread.locator('h1').getByText(name, { exact: true }).or(thread.locator('h1').filter({ hasText: name })).first().waitFor()
    await box.waitFor()
  }
  // What failed stays on the screen until it is tapped.
  const dismiss = async () => { for (const n = p.locator('.notes button'); await n.count();) { await n.first().click(); await pause(50) } }
  const back = async () => {
    await button(thread.locator('.topbar'), 'Back to your rooms').click()
    await gone(thread)
  }
  const close = async () => {
    await button(dialog, 'Close').click()
    await gone(dialog)
  }
  const menu = async name => {
    await button(list, 'Limits, screen and this phone').click()
    if (name) await dialog.getByText(name, { exact: true }).click()
  }
  const write = async text => {
    await box.fill(text)
    await sendButton.click()
  }
  const read = async id => {
    await qr.waitFor()
    await settle(d)
    const [dark, light] = await desktop(id, '.phonesheet')
    const link = scan(dark)
    assert.ok(link === scan(light) && link === (await status()).invite?.url, 'Both QR codes match the address')
    return link
  }
  const knock = async link => {
    await visit(link)
    await card.waitFor()
    const digits = (await p.locator('.digits').innerText()).replace(/\D/g, '')
    assert.match(digits, /^\d{4}$/)
    assert.ok(digits === (await card.locator('.phonedigits').innerText()).replace(/\D/g, ''), 'The four digits agree')
  }
  const accept = async () => {
    await button(card, 'Let it in').click()
    await gone(card)
    await list.getByText('Studio PC', { exact: true }).waitFor()
    await until('No connected phone', async () => (await status()).phones.find(f => f.here))
    await button(sheet, 'Done').waitFor()
  }

  // A stale code, a denial, a fresh code and a reload while waiting for the PC.
  await visit(base + '/')
  await p.locator('.arrive h1').waitFor()
  await shot('01-arrival')
  const first = await read('01-qr')
  await knock(first)
  await shot('02-compare')
  await desktop('02-approval', '.phoneask')
  await button(card, 'Not mine').click()
  await p.getByText('Your PC said no.').waitFor()
  await shot('03-denied')
  assert.equal((await status()).phones.length, 0)
  await visit(first)
  await p.getByText('This code has run out.').waitFor()
  await shot('04-expired')
  await knock(await read('03-fresh-code'))
  const waiting = (await status()).asking.id
  await visit(base + '/')
  await p.locator('.digits').waitFor()
  assert.ok((await status()).asking?.id === waiting, 'Reload keeps the same request')
  await accept()
  await desktop('04-connected', '.phonesheet')
  await button(sheet, 'Done').click()
  await gone(sheet)
  await until('The list did not load', async () => await list.locator('button.entry').count() === 60)
  assert.equal(await entry('Autumn programme').count(), 0)
  assert.equal(await list.locator('button.entry b').first().innerText(), 'Spring exhibition')
  await shot('05-rooms')

  // A checkpoint comes from a real turn. Only change files inside this lab's throwaway project.
  await send('blank', 'PlanWork 2: correct the opening hours')
  await until('Missing checkpoint', async () => (await room('blank')).meta.checkpoints?.length)
  await idle('blank')
  lab.write(join(lab.work, 'site/hours.html'), '<h1>North Pier</h1>\n<p>Open daily from 9 am.</p>\n')
  lab.write(join(lab.work, 'venues.md'), '# North Pier\n112 people, step-free.\nOpen from 9 am.\n')

  // Long command from the PC, refused once from the room and allowed once in the list.
  const command = 'node check.js --all-translations --strict ' + '--exclude "drafts/old invitation" '.repeat(9).trim()
  await send('code', '!' + command)
  await run.locator('.command').waitFor()
  assert.equal(await list.locator('.sect').first().innerText(), 'Needs you')
  // A new need counts in the title, and the card says which room needs what before anything else.
  await until('The title did not count the need', async () => (await p.title()) === '(1) Wolfpack')
  assert.equal(await run.getAttribute('aria-label').then(a => a.startsWith(check + ' needs your OK')), true)
  assert.equal(await p.locator('[role=status][aria-live=polite]').last().innerText(), check + ' needs your OK.')
  // In the list a long command is cut to three lines, says how much is left, and keeps both buttons in reach.
  const more = run.locator('.more')
  await more.waitFor()
  assert.match(await more.innerText(), /^Show all, \d+ more lines$/)
  assert.ok((await run.locator('.command').boundingBox()).height < 3 * 21 + 30, 'Three lines at most')
  await button(run, 'Run').scrollIntoViewIfNeeded()
  assert.ok(await button(run, 'Don’t run').isVisible())
  await shot('06-needs-you')
  await more.click()
  assert.equal(await more.innerText(), 'Show less')
  await more.click()
  await run.locator('.needhead').click()
  const approval = thread.locator('.asked .need')
  assert.equal(await approval.locator('.command').textContent(), command)
  assert.deepEqual(await approval.locator('.needacts button').allInnerTexts(), ['Don’t run', 'Run'])
  const tall = await p.evaluate(() => innerHeight)
  assert.ok((await thread.locator('.asked').boundingBox()).height <= tall * 0.45 + 1, 'The card takes at most 45 percent')
  assert.ok(await button(approval, 'Run').isVisible() && await button(approval, 'Don’t run').isVisible())
  const facts = (el) => el.locator('.needwho, .needfacts dd').allInnerTexts()
  const told = await facts(approval)
  assert.equal(told.length, 3, 'Who asks, where and why')
  await shot('07-command')
  // The language tag stands on a strip above the code, never over its first line.
  const tags = await p.evaluate(() => [...document.querySelectorAll('.codewrap[data-lang]')].filter((w) => w.checkVisibility()).map((w) => w.querySelector('.codeblock').getBoundingClientRect().top - w.getBoundingClientRect().top))
  assert.ok(tags.length > 0 && tags.every((t) => t >= 24), `the tag has a strip of its own above the code: ${tags}`)
  // With the keyboard up the card is one line and its two buttons.
  await p.evaluate(() => document.documentElement.classList.add('typing'))
  assert.ok((await approval.locator('.command').isHidden()) && await button(approval, 'Run').isVisible())
  assert.ok((await thread.locator('.asked').boundingBox()).height < 150, 'Folded')
  await shot('07-folded')
  await p.evaluate(() => document.documentElement.classList.remove('typing'))
  await button(approval, 'Don’t run').click()
  await gone(approval)
  await idle('code')
  assert.ok((await room('code')).events.some(e => e.kind === 'run' && e.command === command && e.code !== 0))
  await back()
  await send('code', '!node check.js')
  await run.locator('.command').waitFor()
  assert.deepEqual(await facts(run), told, 'The list says the same as the room')
  await button(run, 'Run').click()
  await gone(run)
  await idle('code')
  const allowed = (await room('code')).events.find(e => e.kind === 'run' && e.command === 'node check.js')
  assert.ok(allowed?.code === 0 && allowed.out.includes('6 invitations checked.'))

  // Both the in-place option and a custom answer resume the waiting agent.
  await send('login', 'AskMe: build the login')
  await ask.getByText('SQLite').waitFor()
  await shot('08-question-in-list')
  await ask.getByText('SQLite').click()
  await gone(ask)
  await idle('login')
  assert.match((await room('login')).events.findLast(e => e.kind === 'say').text, /answered: SQLite/)
  await send('login', 'AskMe: and the signup')
  await button(ask, 'Or write your own answer').click()
  await thread.locator('.asked').getByText(/Let .* choose/).waitFor()
  await box.fill('Use the existing session store.')
  await shot('09-your-answer')
  await sendButton.click()
  await gone(thread.locator('.asked'))
  await idle('login')
  await thread.locator('.reply').filter({ hasText: 'Use the existing session store.' }).waitFor()
  await back()

  // The page wakes while the computer has not yet answered: the list is dim and says so.
  let release
  const gate = new Promise(r => { release = r })
  await p.route('**/stream', async r => { await gate; await r.continue().catch(() => {}) })
  await p.evaluate(() => {
    const say = v => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')) }
    say('hidden')
    say('visible')
  })
  await p.locator('.screens.stale').waitFor()
  await p.locator('.reach').getByText('Checking your PC').waitFor()
  await p.screenshot({ path: 'test/shots/redesign/peek/phone/10-checking.png' })
  release()
  await p.locator('.screens.stale').waitFor({ state: 'detached' })
  await p.unroute('**/stream')

  // Reloading the page while let in comes back on the same key, without a new code.
  await visit(base + '/')
  await until('The list did not load after a reload', async () => await list.locator('button.entry').count() === 60)
  await shot('10-reloaded')

  // A long turn from the phone: the next message queues, Send now interrupts it once,
  // take-back returns a queued message to the box, and Stop ends what is left.
  await open(work)
  await write('Quiet work: read everything')
  await button(thread, 'Stop').waitFor()
  await write('Use the north entrance instead.')
  await until('The message did not queue', async () => (await room('live')).live.queued.some(q => q.text === 'Use the north entrance instead.'))
  assert.equal((await room('live')).live.queued.length, 1)
  await button(thread, '1 queued').waitFor()
  assert.equal((await sendButton.innerText()).trim(), 'Queue', 'A word, not a dim circle')
  await box.fill('Something to say at once.')
  await button(thread, 'Send now, stopping the work first').waitFor()
  assert.equal((await thread.locator('.nowbtn').innerText()), 'Send now')
  await shot('11-queued')
  await box.fill('')
  await button(thread, '1 queued').click()
  await shot('12-queue-sheet')
  await button(dialog, 'Stop and send now').first().click()
  await checkOnce('live', 'Use the north entrance instead.')
  await write('Quiet work: read everything again')
  await button(thread, 'Stop').waitFor()
  await until('The quiet turn is not running', async () => { const l = (await room('live')).live; return l.turns.length && !l.queued.length })
  // Send now is refused while an earlier message waits for the line. The words and the file stay,
  // also when the room is left and opened again.
  await thread.locator('input[type=file]').setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('a plan') })
  const chip = thread.locator('.ups li').filter({ hasText: 'plan.txt' })
  await until('The file did not arrive', async () => await chip.count() && !await chip.locator('progress').count())
  const attached = await chip.count()
  await box.fill('With this plan.')
  await back()
  await open(work)
  assert.deepEqual([attached, await chip.count(), await box.inputValue()], [1, 1, 'With this plan.'], 'A draft keeps its file')
  await p.route('**/call', r => r.abort())
  await sendButton.click()
  await thread.locator('.waitrow').waitFor()
  await box.fill('!ls')
  await sendButton.click()
  // A failure stays until it is tapped.
  const note = p.locator('.notes button')
  await note.waitFor()
  // A toast lies over the plan line by design, so this picture is only looked at, not measured.
  await p.screenshot({ path: 'test/shots/redesign/peek/phone/13-note.png' })
  await pause(3600)
  assert.ok(await note.isVisible(), 'A failure outlasts three seconds')
  await note.click()
  await gone(note)
  await box.fill('Now, please.')
  await sendButton.dispatchEvent('pointerdown')
  await pause(700)
  await sendButton.dispatchEvent('pointerup')
  assert.equal(await box.inputValue(), 'Now, please.', 'A refused Send now keeps the words')
  await p.unroute('**/call')
  await dismiss()
  await until('The waiting message did not go', async () => !await thread.locator('.waitrow').count())
  const early = (await room('live')).live.queued.find(q => q.text === 'With this plan.')
  assert.equal(early?.files?.length, 1)
  await call('room:unqueue', 'live', early.id)
  await write('Hold this one and put it back.')
  await until('The second message did not queue', async () => (await room('live')).live.queued.some(q => q.text === 'Hold this one and put it back.'))
  assert.equal((await room('live')).live.queued.length, 1, 'Queued: ' + JSON.stringify((await room('live')).live.queued.map(q => q.text)))
  await button(thread, '1 queued').click()
  await dialog.getByText('Hold this one and put it back.').waitFor()
  await button(dialog, 'Take back').first().click()
  await until('Taken back into the box', async () => (await box.inputValue()) === 'Hold this one and put it back.')
  await shot('13-back-in-box')
  await box.fill('')
  await button(thread, 'Stop').click()
  await idle('live')
  assert.ok((await room('live')).events.some(e => e.kind === 'say' && e.error === 'Stopped'), 'Stop kept what the agent had written')
  await back()

  // What changed, file by file, from the checkpoint of the turn that made the change.
  await open(hours)
  await thread.locator('.changed').first().waitFor()
  await thread.locator('.changed').first().click()
  await dialog.locator('.pick').first().waitFor()
  await shot('14-changes')
  await dialog.locator('.pick').first().click()
  await shot('15-diff')
  await close()
  await back()

  // Search, the mode sheet, and a picture opened large.
  await button(list, 'Search').click()
  await p.getByPlaceholder('Search your rooms').fill('Spring')
  await entry('Spring exhibition').waitFor()
  await shot('16-search')
  await p.keyboard.press('Escape')
  await entry('Spring exhibition').waitFor()
  await open('Opening night artwork')
  await thread.locator('.shot').first().waitFor()
  await shot('17-pictures')
  await thread.locator('.shot').first().click()
  await shot('18-picture-view')
  await close()
  await button(thread, 'Back to your rooms').click()
  await gone(thread)

  // A new room from the phone, started with its mode sheet closed on the way.
  const before = (await call('rooms')).map(r => r.id)
  await button(list, 'New room').click()
  await shot('19-new-room')
  // A line under an agent's name does not say the name again.
  const twice = await dialog.locator('.picks li').evaluateAll((l) => l.filter((e) => e.querySelector('small').innerText.startsWith(e.querySelector('b').innerText)).map((e) => e.innerText))
  assert.deepEqual(twice, [], 'the name is said once')
  await dialog.locator('textarea').fill('Proof from the phone: check the opening hours.')
  await button(dialog, 'Start').click()
  await until('A new room did not start', async () => (await call('rooms')).some(r => !before.includes(r.id)))
  const made = (await call('rooms')).find(r => !before.includes(r.id))
  await checkOnce(made.id, 'Proof from the phone: check the opening hours.')
  await shot('20-new-room-open')
  await thread.locator('.modebtn').click()
  await shot('21-mode')
  await close()
  await back()

  // The menu sheets: limits, the PC's screen, and this phone.
  await call('phone:set', { screen: true })
  await menu('Limits')
  await shot('22-limits')
  await close()
  await menu('The PC’s screen')
  await dialog.locator('.pcscreen').waitFor()
  await shot('23-screen')
  await close()
  await menu('This phone')
  await shot('24-this-phone')
  await dialog.locator('#phone-name').fill('Kitchen phone')
  await button(dialog, 'Save').click()
  await until('The name did not reach the PC', async () => (await status()).phones.some(f => f.name === 'Kitchen phone'))

  // Forgetting the phone here takes it off the PC's list for good.
  await dialog.getByText('Forget this phone', { exact: true }).click()
  await button(dialog, 'Forget').click()
  await p.getByText('This phone is forgotten.').waitFor()
  await shot('25-forgotten')
  await until('The PC did not forget the phone', async () => !(await status()).phones.length)
  await d.keyboard.press('Escape')
  await gone(sheet)
  finish()
}
