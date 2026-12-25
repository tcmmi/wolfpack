// The terminal drawer and the project's Run button in the real window: two shells with coloured
// output, a run of a script that prints a local address (with Open and Stop), a run that fails, a
// shell that ended with its code, the first-time question, the keys, a room without a shell while the
// drawer is open, in dark and light, at 1440 x 900 and 960 x 640. Shells start without profile
// scripts in the lab; the programs here are small ones written into the lab's own folder.
// node test/lab/probe.mjs test/lab/probes/terminal.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { display, go, records } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

const FILES = {
  'package.json': JSON.stringify({ name: 'probe-site', scripts: { dev: 'node serve.mjs', test: 'node fail.mjs', build: 'node ok.mjs', lint: 'node ok.mjs', docs: 'node ok.mjs' } }, null, 2),
  'package-lock.json': '{}',
  'serve.mjs': 'import{createServer}from"node:http";const s=createServer((q,r)=>r.end("<title>Probe site</title>hello")).listen(0,"127.0.0.1",()=>{console.log("\\n  \\u001b[32mVITE ready\\u001b[0m\\n\\n  Local:   http://localhost:"+s.address().port+"/\\n  Network: use --host to expose")})',
  'fail.mjs': 'console.log("\\u001b[31mFAIL\\u001b[0m  checks/menu.test.js");console.log("  expected 3 items, got 2");process.exit(1)',
  'ok.mjs': 'console.log("done")',
  'colors.mjs': 'const c=[31,32,33,34,35,36];console.log(c.map(n=>"\\u001b["+n+"m"+"color "+n+"\\u001b[0m").join("  "));console.log("\\u001b[1mbold\\u001b[0m \\u001b[2mdim\\u001b[0m \\u001b[4munderline\\u001b[0m  caf\\u00e9 \\u2713 \\u2014 http://localhost:4000/docs");for(let i=1;i<=6;i++)console.log("line "+i+" of the output")',
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(12000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const until = async (what, ok, ms = 25000) => {
    const t = Date.now()
    for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - t < ms, `never happened: ${what}`); await p.waitForTimeout(80) }
  }
  let mode = 'dark', rec
  const shot = async (id) => {
    await rec.shot(id, 200)
    const m = rec.log.shots[id]
    assert.deepEqual([m.bad, m.clips], [[], []], `${mode} ${id}: outside the window, or clipped`)
  }
  const clean = async (what, scope) => {
    await p.evaluate(axe + '\n;void 0')
    const bad = await p.evaluate((scope) => window.axe.run(document.querySelector(scope), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.failureSummary}`).slice(0, 3).join(' | ')}`)), scope)
    assert.deepEqual(bad, [], `${mode} ${what}`)
  }
  // What the first screen of the active shell shows, as text.
  const screen = () => p.evaluate(() => [...document.querySelectorAll('.termhost .xterm-rows > div')].map((r) => r.textContent).join('\n'))
  const typed = async (line) => { await p.keyboard.type(line); await p.keyboard.press('Enter') }
  const drawerHeight = () => p.locator('.termdrawer').evaluate((e) => e.getBoundingClientRect().height)

  for (mode of ['dark', 'light']) {
    rec = records(lab, 'peek/terminal', mode)
    await size(1440, 900, 1)
    await display(lab, mode, 'new', { 'term.open': 0 })
    const dir = join(lab.work, 'termprobe-' + mode)
    mkdirSync(dir, { recursive: true })
    for (const [name, text] of Object.entries(FILES)) writeFileSync(join(dir, name), text)
    const meta = await call('room:create', { name: 'Probe site ' + mode, crew: ['claude'], workspace: dir })
    await go(lab, 'room:' + meta.id)

    // The top bar: the terminal's button and Run, nothing running yet.
    const button = p.getByRole('button', { name: 'Terminal', exact: true })
    await button.waitFor()
    await p.locator('.runbar .pill').waitFor()
    assert.equal(await p.locator('.termdrawer').count(), 0, 'the drawer starts closed')
    await shot('1-room')

    // Ctrl+J opens it with a shell in the room's folder and the keys go to the shell.
    await p.keyboard.press('Control+j')
    await p.locator('.termdrawer .termhost .xterm').waitFor()
    await until('a prompt', async () => /[>$#]\s*$/m.test((await screen()).trimEnd()) || (await screen()).trim().length > 0)
    await p.waitForTimeout(600)
    await typed('node colors.mjs')
    await until('the coloured output', async () => (await screen()).includes('line 6 of the output'))
    assert.match(await screen(), /caf\u00e9 \u2713/, 'UTF-8 arrives whole')
    await p.keyboard.type('cd')
    await until('the keys went to the shell', async () => (await screen()).includes('cd'))
    await p.keyboard.press('Escape')
    await p.waitForTimeout(150)

    // A second shell; tabs are named after what runs.
    await p.getByRole('button', { name: 'New shell', exact: true }).click()
    await until('two tabs', async () => (await p.locator('.termtab').count()) === 2)
    await p.waitForTimeout(700)
    await typed('node ok.mjs')
    await until('output in the second shell', async () => (await screen()).includes('done'))
    await clean('the drawer', '.termdrawer')
    await shot('2-two-shells')

    // Selected output into the message box, as a quoted block with its command.
    await p.getByRole('button', { name: /^Close node colors|^Close/ }).first().waitFor()
    await p.locator('.termname').first().click()
    await p.waitForTimeout(300)
    await p.locator('.termhost .xterm-screen').click({ clickCount: 3, position: { x: 60, y: 8 } })
    await p.locator('.termsend').waitFor()
    await p.keyboard.press('Control+Shift+Enter')
    await until('the quote in the message box', async () => /^```text\n\$ node colors\.mjs/.test(await p.locator('.composer textarea').inputValue()))
    await p.locator('.composer textarea').fill('')

    // Find.
    await p.locator('.termhost .xterm-helper-textarea').focus()
    await p.keyboard.press('Control+f')
    await p.getByRole('textbox', { name: 'Find in output' }).fill('color 3')
    await p.waitForTimeout(250)
    assert.equal(await p.getByPlaceholder('Find in this room').count(), 0, 'Ctrl+F in the shell must not open the room find')
    await shot('3-find')
    await p.keyboard.press('Escape')
    await p.locator('.termfind').waitFor({ state: 'detached' })

    // Several lines pasted are asked about first.
    await p.evaluate(() => navigator.clipboard.writeText('echo one\necho two\necho three').catch(() => {}))
    await p.locator('.termhost .xterm-helper-textarea').focus()
    await p.evaluate(() => {
      const t = document.querySelector('.termhost .xterm-helper-textarea'), d = new DataTransfer()
      d.setData('text/plain', 'echo one\necho two\necho three')
      t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
    })
    await p.locator('.termpaste').waitFor()
    assert.match(await p.locator('.termpaste pre').innerText(), /echo one\necho two\necho three/, 'all of it is shown')
    assert.match(await p.locator('.termpaste').innerText(), /Paste 3 lines into \S/)
    assert.ok(await p.evaluate(() => document.activeElement?.textContent === 'Cancel'), 'Enter must not paste')
    await clean('the paste question', '.termpaste')
    await shot('4-paste')
    // The question belongs to its shell: in another tab it is gone.
    await p.locator('.termname').nth(1).click()
    await p.locator('.termpaste').waitFor({ state: 'detached' })
    await p.locator('.termname').first().click()
    await p.waitForTimeout(200)
    // One copied line: its line break does not press Enter.
    await p.evaluate(() => {
      const t = document.querySelector('.termhost .xterm-helper-textarea'), d = new DataTransfer()
      d.setData('text/plain', 'node ok.mjs\n')
      t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
    })
    await until('the line is at the prompt', async () => /node ok\.mjs\s*$/.test((await screen()).trimEnd()))
    await p.waitForTimeout(400)
    assert.ok(/node ok\.mjs\s*$/.test((await screen()).trimEnd()), 'the pasted line ran by itself')
    assert.equal(await p.locator('.termpaste').count(), 0)
    await p.locator('.termhost .xterm-helper-textarea').focus()
    await p.keyboard.press('Escape')

    // Resizing keeps its height; the whole height and back.
    const h0 = await drawerHeight()
    const grip = await p.locator('.termgrip').boundingBox()
    await p.mouse.move(grip.x + 40, grip.y + 3)
    await p.mouse.down()
    await p.mouse.move(grip.x + 40, grip.y - 90, { steps: 4 })
    await p.mouse.up()
    await until('the handle makes it taller', async () => (await drawerHeight()) > h0 + 60, 5000)
    await p.reload()
    await p.waitForSelector('.app')
    await go(lab, 'room:' + meta.id)
    await p.waitForSelector('.termdrawer .xterm')
    assert.ok((await drawerHeight()) > h0 + 60, 'the height was not kept')
    assert.equal(await p.locator('.termtab').count(), 2, 'the shells kept running across a reload')

    // Another room while the drawer stays open: one line, no shell of its own, the keys where they were.
    const other = await call('room:create', { name: 'Quiet room ' + mode, crew: ['claude'], workspace: dir })
    await go(lab, 'room:' + other.id)
    await p.locator('.termdrawer.termidle').waitFor()
    await p.waitForTimeout(1500)
    assert.equal((await call('term:list', other.id)).length, 0, 'opening a room started a shell in it')
    assert.ok(await p.evaluate(() => document.activeElement?.matches('.composer textarea')), 'the keys went to the terminal')
    assert.match(await p.locator('.termidle').innerText(), /No shell in this room/)
    assert.ok((await drawerHeight()) < 48, 'the drawer without a shell is more than one line')
    await clean('the drawer without a shell', '.termdrawer')
    await shot('2b-no-shell')
    // Asked for, it starts and takes the keys.
    await p.getByRole('button', { name: 'Start a terminal', exact: true }).click()
    await until('the shell asked for', async () => (await call('term:list', other.id)).length === 1)
    await until('the shell has the keys', () => p.evaluate(() => document.activeElement?.matches('.xterm-helper-textarea')))
    await go(lab, 'room:' + meta.id)
    await call('room:remove', other.id)
    await p.waitForSelector('.termdrawer .xterm')

    // Ctrl+J from inside goes back to the message box, and again to the shell.
    await p.locator('.termhost .xterm-helper-textarea').focus()
    await p.keyboard.press('Control+j')
    await until('the message box has focus', () => p.evaluate(() => document.activeElement?.matches('.composer textarea')))
    await p.keyboard.press('Control+j')
    await until('the shell has focus', () => p.evaluate(() => document.activeElement?.matches('.xterm-helper-textarea')))

    // Run: the first time the command is shown, then it runs, prints its address, offers Open.
    await p.locator('.runbar .pill').click()
    await p.locator('.runmenu .menu').waitFor()
    assert.deepEqual(await p.locator('.runmenu .item b').allInnerTexts(), ['dev', 'test', 'build', 'lint', 'docs'])
    await clean('the run menu', '.runmenu')
    await shot('5-run-menu')
    await p.locator('.runmenu .item', { hasText: 'dev' }).first().click()
    await p.locator('.runask').waitFor()
    assert.match(await p.locator('.runask code').first().innerText(), /^npm run dev$/)
    assert.match(await p.locator('.runask .runline').first().innerText(), /^dev: node /, 'the script itself is shown')
    assert.ok(await p.evaluate(() => document.activeElement?.textContent === 'Cancel'), 'Enter must not run it')
    assert.equal(await p.locator('.termtab').count(), 2, 'nothing ran before the question was answered')
    await clean('the question', '.runask')
    await shot('6-run-ask')
    await p.locator('.runask').getByRole('button', { name: 'Run', exact: true }).click()
    await p.getByRole('button', { name: 'Open', exact: true }).waitFor()
    await until('the run is shown as running', async () => /running/.test(await p.locator('.runface').innerText()))
    await clean('the running button', '.runbar')
    await shot('7-running')

    // Open puts the address in Wolfpack's own browser.
    await p.getByRole('button', { name: 'Open', exact: true }).click()
    await until('the browser page', async () => (await call('browser')).tabs.some((t) => /^http:\/\/localhost:\d+\//.test(t.url ?? '')))
    await p.locator('.workspacebar .where', { hasText: 'Browser' }).waitFor()
    await go(lab, 'room:' + meta.id)
    await p.getByRole('button', { name: 'Stop', exact: true }).click()
    await until('stopped', async () => /stopped/.test(await p.locator('.runface').innerText()))
    assert.equal(await p.getByRole('button', { name: 'Open', exact: true }).count(), 0)

    // Second run, which fails, in a tab of its own, and says so with its code.
    await p.locator('.runbar .pill').click()
    await p.locator('.runmenu .item', { hasText: 'test' }).first().click()
    await p.locator('.runask').getByRole('button', { name: 'Run', exact: true }).click()
    await until('the failure', async () => /failed, code 1/.test(await p.locator('.runface').innerText()))
    await until('the failure is in the tab', async () => /failed, code 1/.test(await p.locator('.termtab', { hasText: 'test' }).innerText()))
    await clean('the failed run', '.termdrawer')
    const rerun = await p.evaluate(() => { const b = document.querySelector('.termagain'), n = b?.closest('.termtab')?.querySelector('.termnote')?.getBoundingClientRect(), r = b?.getBoundingClientRect(); return b && n && { text: b.textContent, apart: Math.round(r.left - n.right) } })
    assert.ok(rerun && rerun.text === 'Run again' && rerun.apart >= 0 && rerun.apart <= 120, `Run again is not beside the tab's note: ${JSON.stringify(rerun)}`)
    await shot('8-failed')

    // A shell that ended says so, with its code, and Enter starts it again.
    await p.locator('.termname').first().click()
    await p.waitForTimeout(300)
    await p.locator('.termhost .xterm-helper-textarea').focus()
    await typed('exit 3')
    await until('ended in the tab', async () => /ended, code 3/.test(await p.locator('.termtab').first().innerText()))
    assert.match(await screen(), /Shell ended with code 3/)
    // The button that starts it again stands in the tab beside what it answers, not in the drawer's far corner.
    const again = await p.evaluate(() => { const b = document.querySelector('.termagain'), bar = document.querySelector('.termbar').getBoundingClientRect(), n = b?.closest('.termtab')?.querySelector('.termnote')?.getBoundingClientRect(), r = b?.getBoundingClientRect(); return b && n && { text: b.textContent, apart: Math.round(r.left - n.right), inBar: r.top >= bar.top && r.bottom <= bar.bottom } })
    assert.ok(again && again.text === 'Start again' && again.apart >= 0 && again.apart <= 120 && again.inBar, `the button is not beside the tab's note: ${JSON.stringify(again)}`)
    await shot('9-ended')
    await p.keyboard.press('Enter')
    await until('started again', async () => !/ended/.test(await p.locator('.termtab').first().innerText()))

    // The same walk's end in a small window.
    await size(960, 640, 1)
    await p.waitForTimeout(500)
    assert.ok((await drawerHeight()) <= 640 - 160, 'the drawer leaves room for the chat')
    await clean('the drawer in a small window', '.termdrawer')
    await shot('10-small')
    await p.locator('.runbar .pill').click()
    await p.locator('.runmenu .menu').waitFor()
    await shot('11-small-menu')
    await p.keyboard.press('Escape')
    await p.getByRole('button', { name: 'Use the whole height', exact: true }).click()
    await p.waitForTimeout(300)
    await shot('12-small-whole')
    await p.getByRole('button', { name: 'Give the chat its room back', exact: true }).click()

    // A second window on the room: the shell stays where it is used, and is taken on purpose.
    const [q] = await Promise.all([lab.app.waitForEvent('window'), call('window:new', meta.id)])
    await q.locator('.termdrawer .termaway').waitFor()
    assert.match(await q.locator('.termaway').innerText(), /in use in another window/)
    assert.equal(await p.locator('.termaway').count(), 0, 'the first window lost its shell to one that only looked')
    await q.getByRole('button', { name: 'Use it here', exact: true }).click()
    await p.locator('.termaway').waitFor()
    assert.equal(await q.locator('.termaway').count(), 0)
    await clean('the shell that is used elsewhere', '.termdrawer')
    await shot('13-taken')
    await q.close()
    await p.locator('.termaway').waitFor({ state: 'detached' })

    // Closing the drawer leaves the shells running; deleting the room ends them.
    await p.getByRole('button', { name: 'Hide terminal', exact: true }).click()
    await p.locator('.termdrawer').waitFor({ state: 'detached' })
    assert.equal((await call('term:list', meta.id)).length, 4)
    await call('room:remove', meta.id)
    await until('the shells ended with the room', async () => (await call('term:list', meta.id).catch(() => [])).length === 0)
    // Closing the last shell leaves none behind: the drawer does not open another one.
    const lone = await call('room:create', { name: 'Lone shell ' + mode, crew: ['claude'], workspace: dir })
    await go(lab, 'room:' + lone.id)
    await button.click()
    await until('the first shell', async () => (await call('term:list', lone.id)).length === 1)
    await p.locator('.termtab .termx').click()
    await p.waitForTimeout(1500)
    assert.equal((await call('term:list', lone.id)).length, 0, 'closing the last shell opened another')
    await call('room:remove', lone.id)
    assert.deepEqual(rec.log.renderer.filter((e) => !/net::|DevTools/.test(String(e))), [], `${mode}: errors in the window`)
  }
}
