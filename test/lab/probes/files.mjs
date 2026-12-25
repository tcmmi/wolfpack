// The room's files beside the chat in the real window: the tile with its tree and tabs, a file
// of 50,000 lines scrolled, typing that loses nothing (while it is saved, with undo, with CRLF and no
// last newline, with the file changing on disk), finding, and what may not be read or written.
// node test/lab/probe.mjs test/lab/probes/files.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { display, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' } })
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
}

const APP = Array.from({ length: 140 }, (_, i) => (i % 17 === 0 ? `// Section ${i / 17 + 1}: what the invitation needs` : i % 5 === 0 ? `export function step${i}(name: string) {\n  return \`Dear \${name}, please come on the ${i}th\`\n}` : `const guest${i} = { seat: ${i}, diet: 'none', note: "plus one" } // ${i}`)).join('\n') + '\n'
const long = () => Array.from({ length: 50000 }, (_, i) => `export const value${i} = compute(${i}, "text ${i}") // line ${i + 1}`).join('\n') + '\n'

function setup(dir) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'src', 'lib'), { recursive: true })
  mkdirSync(join(dir, 'docs'), { recursive: true })
  mkdirSync(join(dir, 'dist'), { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'Files Probe')
  git(dir, 'config', 'user.email', 'probe@test.local')
  git(dir, 'config', 'commit.gpgsign', 'false')
  git(dir, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(dir, 'src', 'app.ts'), APP)
  writeFileSync(join(dir, 'src', 'lib', 'seats.ts'), 'export const seats = 12\n')
  writeFileSync(join(dir, 'src', 'long.ts'), long())
  writeFileSync(join(dir, 'docs', 'README.md'), '# North Pier\n\nA **short** note about the evening.\n\n- Doors at six\n- Music at eight\n')
  writeFileSync(join(dir, 'crlf.txt'), 'one\r\ntwo\r\nthree\r\n')
  writeFileSync(join(dir, 'nonl.txt'), 'first\nlast without a newline')
  writeFileSync(join(dir, 'pic.png'), Buffer.from([137, 80, 78, 71]))
  writeFileSync(join(dir, 'blob.bin'), Buffer.from([1, 2, 0, 3, 0, 5]))
  writeFileSync(join(dir, 'dist', 'bundle.js'), 'ignored')
  writeFileSync(join(dir, '.gitignore'), 'dist/\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'Seed')
  writeFileSync(join(dir, 'src', 'app.ts'), APP.replace('guest1 ', 'guestOne '))
  writeFileSync(join(dir, 'docs', 'notes.md'), 'New notes\n')
}

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(10000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok, ms = 15000) => {
    const start = Date.now()
    for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < ms, what); await pause(50) }
  }
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  const text = () => p.locator('.filetile .fvtext').inputValue()
  const tile = p.locator('.filetile')

  // The chat's own text is read from a room's file once, so these are written before the window shows any.
  for (const [mode, name] of [['dark', 'Guest list checks'], ['light', 'Brochure copy']]) {
    const dir = join(lab.work, 'filesprobe-' + mode)
    const at = Date.now()
    const id = lab.metas.find((r) => r.name === name).id
    writeFileSync(join(lab.rooms, id + '.jsonl'), [
      { kind: 'you', text: 'What did you change?' },
      { kind: 'say', who: 'claude', text: 'I changed `src/app.ts:42` and read `src/lib/seats.ts`. Nothing in `Array.map` or `missing/none.ts`, and [the notes](docs/notes.md) are new.',
        acts: [{ t: 'edit', path: join(dir, 'src', 'app.ts'), change: 'edit' }, { t: 'tool', name: 'Read', detail: join(dir, 'src', 'lib', 'seats.ts'), ok: true }] },
    ].map((e, i) => JSON.stringify({ id: 'p' + i, at: at - 9e5 + i * 1000, ...e })).join('\n') + '\n')
  }

  // An editor that is found at its usual place, so the menu offers it; it is never started here.
  const editor = join(dirname(lab.work), 'local', 'Programs', 'Microsoft VS Code')
  mkdirSync(editor, { recursive: true })
  writeFileSync(join(editor, 'Code.exe'), '')

  for (const mode of ['dark', 'light']) {
    await size(1800, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/files', mode)
    const dir = join(lab.work, 'filesprobe-' + mode)
    setup(dir)
    const meta = await call('room:create', { name: 'Files probe ' + mode, crew: ['claude'], workspace: dir })
    const room = meta.id
    await go(lab, 'room:' + room)

    // The button, the key, and a tile that proposes one next step.
    const button = p.locator('.roomhead button[aria-label$="files"]')
    await button.click()
    await tile.waitFor()
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    await until('the changed files were not offered', async () => (await p.locator('.fempty li').count()) >= 2)
    assert.match(await p.locator('.fempty').innerText(), /Ctrl\+P|⌘P/)
    await shot('1-empty')
    await p.keyboard.press('Control+e')
    await tile.waitFor({ state: 'detached' })
    await p.keyboard.press('Control+e')
    await tile.waitFor()

    // Ctrl+P finds by a few letters, ignored files stay out.
    await p.keyboard.press('Control+p')
    await p.locator('.finder').waitFor()
    await p.locator('.finder input').fill('app')
    await until('app.ts was not found: ' + await p.locator('.finder').innerText(), async () => (await p.locator('.finder li').first().innerText().catch(() => '')).includes('app.ts'))
    await shot('2-finder')
    assert.equal(await p.locator('.finder li', { hasText: 'bundle.js' }).count(), 0)
    await p.keyboard.press('Enter')
    await p.locator('.ftab.on', { hasText: 'app.ts' }).waitFor()
    await p.locator('.fvtext').waitFor()
    await until('the text never showed', async () => (await text()).startsWith('// Section 1'))
    assert.equal(await text(), readFileSync(join(dir, 'src', 'app.ts'), 'utf8'))
    await p.locator('.ftree .trow', { hasText: 'src' }).first().waitFor().catch(async (e) => { throw new Error('tree: ' + (await p.locator('.ftree').innerText()) + e.message) })
    await shot('3-read')
    await clean('.filetile', 'the tile has accessibility problems')

    // Folding the tree away, opening from the tree, tabs, a changed mark.
    await p.locator('.ftree .trow', { hasText: 'docs' }).click()
    await p.locator('.ftree .trow', { hasText: 'README.md' }).click()
    await p.locator('.ftab.on', { hasText: 'README.md' }).waitFor()
    assert.ok(await p.locator('.ftab', { hasText: 'app.ts' }).locator('.tchanged').count(), 'a changed file has no mark')
    assert.equal(await p.locator('.ftree .trow', { hasText: 'bundle.js' }).count(), 0)
    await p.locator('.fpath .fbtn', { hasText: 'More' }).click()
    await p.locator('.fmenu').waitFor()
    await shot('4-menu')
    await p.keyboard.press('Escape')
    await p.locator('.fhead button[aria-label="Hide the folders"]').click()
    assert.equal(await p.locator('.ftree').count(), 0)
    await p.locator('.fhead button[aria-label="Show the folders"]').click()

    // Binary and large things say so.
    await p.locator('.ftree .trow', { hasText: 'blob.bin' }).click()
    await p.locator('.fnone', { hasText: 'not text' }).waitFor()
    await shot('5-binary')
    await p.locator('.ftab', { hasText: 'blob.bin' }).locator('.fx').click()

    // A very long file: only the visible lines are drawn, and scrolling does not stutter.
    await p.locator('.ftree .trow', { hasText: 'src' }).first().click()
    await p.locator('.ftree .trow', { hasText: 'long.ts' }).click()
    await until('the long file never showed', async () => (await p.locator('.fvtext').inputValue().catch(() => '')).length > 2000000)
    const drawn = await p.locator('.fvlines .ln').count()
    assert.ok(drawn > 20 && drawn < 400, `${drawn} lines drawn for 50,000`)
    const frames = await p.evaluate(() => new Promise((done) => {
      const ta = document.querySelector('.fvtext')
      const times = []
      let last = performance.now()
      let n = 0
      const tick = (now) => {
        times.push(now - last)
        last = now
        ta.scrollTop += n < 120 ? 900 : -400
        if (++n < 240) requestAnimationFrame(tick)
        else done({ times, top: ta.scrollTop, drawn: document.querySelectorAll('.fvlines .ln').length })
      }
      requestAnimationFrame(tick)
    }))
    const sorted = [...frames.times].sort((x, y) => x - y)
    const p95 = sorted[Math.floor(sorted.length * 0.95)]
    const worst = sorted.at(-1)
    console.log(`  long file: p95 frame ${p95.toFixed(1)} ms, worst ${worst.toFixed(1)} ms, ${frames.drawn} lines drawn`)
    assert.ok(p95 < 34, `scrolling the long file is not smooth: p95 ${p95} ms`)
    assert.ok(frames.drawn < 400)
    // The end of it, coloured and numbered correctly.
    await p.evaluate(() => { const ta = document.querySelector('.fvtext'); ta.scrollTop = ta.scrollHeight })
    await until('the end was not drawn', async () => (await p.locator('.fvlines .ln').last().getAttribute('data-n')) === '50001')
    assert.match(await p.locator('.fvn').innerText(), /50000/)
    await p.evaluate(() => { document.querySelector('.fvtext').scrollTop = 20000 * 20 })
    await until('the middle was not drawn', async () => (await p.locator('.fvlines .ln').first().getAttribute('data-n')) !== '1')
    assert.ok(await p.locator('.fvlines .k').count() > 5, 'the keywords were not coloured')
    await shot('6-long')
    await p.locator('.ftab', { hasText: 'long.ts' }).locator('.fx').click()

    // Find in the file.
    await p.locator('.ftab', { hasText: 'app.ts' }).click()
    await p.locator('.fvtext').click()
    await p.keyboard.press('Control+f')
    await p.locator('.fvfind input').fill('guest1')
    await until('no count', async () => /of \d+/.test(await p.locator('.fvcount').innerText()))
    assert.ok(await p.locator('.fv .hit, .fv .now').count() > 0, 'matches are not marked')
    await shot('7-find')
    await p.keyboard.press('Escape')
    await p.locator('.fvfind').waitFor({ state: 'detached' })

    // Typing loses nothing while it is saved: chunks with pauses in between so the saves land in the middle.
    const app = join(dir, 'src', 'app.ts')
    const before = readFileSync(app, 'utf8')
    await p.locator('.fpath .fbtn', { hasText: 'Edit' }).click()
    await p.locator('.fvtext').click()
    await p.keyboard.press('Control+Home')
    const typed = 'HELLO world, 12345 {braces} "quotes" é\n  indented\n'
    for (const chunk of typed.match(/.{1,9}|\n/gs)) {
      await p.keyboard.type(chunk, { delay: 0 })
      await pause(chunk.length % 2 ? 120 : 340)
    }
    // The last new line follows the indent of the line before it, which is the editor doing its job.
    const want = typed + '  ' + before
    assert.equal(await text(), want, 'the text area lost or changed a character')
    await until('the typed text was not saved', () => readFileSync(app, 'utf8') === want, 6000)
    await until('the status never went quiet', async () => (await p.locator('.fstate').count()) === 0)
    await shot('8-edited')
    // Undo goes back through what was typed, and what is saved follows.
    for (let i = 0; i < 30; i++) await p.keyboard.press('Control+z')
    await until('undo did not return the file; text now: ' + JSON.stringify((await text()).slice(0, 120)), () => readFileSync(app, 'utf8') === before, 6000)
    assert.equal(await text(), before)
    await p.keyboard.press('Control+y')
    await until('redo was not saved', () => readFileSync(app, 'utf8') !== before, 6000)
    for (let i = 0; i < 30; i++) await p.keyboard.press('Control+z')
    await until('undo again', () => readFileSync(app, 'utf8') === before, 6000)

    // Tab and Shift+Tab, a new line that keeps the indent.
    await p.keyboard.press('Control+Home')
    await p.keyboard.press('Tab')
    assert.ok((await text()).startsWith('  // Section 1'), 'Tab did not indent')
    await p.keyboard.press('Shift+Tab')
    assert.equal(await text(), before, 'Shift+Tab did not take the indent back')
    await p.keyboard.press('Control+z')
    await p.keyboard.press('Control+z')
    await p.keyboard.press('Control+End')
    await p.keyboard.press('Control+s')
    await until('saved', async () => (await p.locator('.fstate').count()) === 0).catch(async (e) => { throw new Error(e.message + ' ' + (await p.locator('.fpath').innerText()) + ' ' + (await p.locator('.fvtext').inputValue()).slice(-60) + ' DISK ' + readFileSync(app, 'utf8').length + ' TEXT ' + (await text()).length + ' ' + (readFileSync(app, 'utf8') === await text())) })
    assert.equal(readFileSync(app, 'utf8'), await text())

    // A file that ends in no newline, and one with CRLF, keep their ends.
    const edit = async (name, append, expect) => {
      await p.locator('.ftree .trow', { hasText: name }).click()
      await p.locator('.ftab.on', { hasText: name }).waitFor()
      const f = join(dir, name)
      await until(name + ' not shown', async () => (await text()).length > 3)
      if (!(await p.locator('.fpath .fbtn', { hasText: 'Done' }).count())) await p.locator('.fpath .fbtn', { hasText: 'Edit' }).click()
      await p.locator('.fvtext').click()
      await p.keyboard.press('Control+End')
      await p.keyboard.type(append)
      await until(name + ' not saved', () => readFileSync(f, 'utf8') === expect, 6000)
    }
    await edit('nonl.txt', '!', 'first\nlast without a newline!')
    await edit('crlf.txt', 'four\nfive', 'one\r\ntwo\r\nthree\r\nfour\r\nfive')

    // Many quick keys with saves landing between them and while they are typed: not one is lost.
    await p.locator('.ftree .trow', { hasText: 'nonl.txt' }).click()
    await p.locator('.ftab.on', { hasText: 'nonl.txt' }).waitFor()
    await p.locator('.fvtext').click()
    await p.keyboard.press('Control+End')
    let expected = readFileSync(join(dir, 'nonl.txt'), 'utf8')
    for (let k = 0; k < 8; k++) {
      const burst = Array.from({ length: 70 }, (_, i) => 'abcdefghijÄÖü{}[]\n'[(i * 7 + k * 3) % 18]).join('')
      expected += burst
      await p.keyboard.type(burst, { delay: 2 })
      await pause(k % 2 ? 530 : 90)
    }
    await until('the burst was not saved whole', () => readFileSync(join(dir, 'nonl.txt'), 'utf8') === expected, 8000)
    assert.equal(await text(), expected, 'the text area differs from what was typed')

    // The file changes on disk while it is open and not being edited: it follows, and shows what is new.
    await p.locator('.ftab', { hasText: 'app.ts' }).click()
    await p.locator('.fpath .fbtn', { hasText: 'Done' }).click()
    await p.locator('.fvtext').evaluate((t) => { t.scrollTop = 0 })
    const current = readFileSync(app, 'utf8')
    const lines = current.split('\n')
    lines.splice(3, 0, '// written by an agent', '// and a second line')
    writeFileSync(app, lines.join('\n'))
    await until('the new text never showed', async () => (await text()).includes('// written by an agent'), 8000)
    await p.locator('.fvtext').evaluate((t) => { t.scrollTop = 0 })
    await until('the new lines were not marked: ' + await p.locator('.ln.lnnew').count(), async () => (await p.locator('.ln.lnnew').count()) === 2, 3000)
    await shot('9-new-lines')

    // While it is being edited it is never overwritten: the choice is offered.
    await p.locator('.fpath .fbtn', { hasText: 'Edit' }).click()
    await p.locator('.fvtext').click()
    await p.keyboard.press('Control+End')
    const theirs = readFileSync(app, 'utf8') + '// theirs\n'
    writeFileSync(app, theirs)
    await p.keyboard.type('MINE')
    await p.locator('.fbanner', { hasText: 'changed on disk while you were editing' }).waitFor({ timeout: 8000 })
    assert.equal(readFileSync(app, 'utf8'), theirs, 'the file on disk was overwritten')
    assert.ok((await text()).endsWith('MINE'), 'what was typed was lost')
    await shot('10-conflict')
    // Closing the tab now would lose what was typed: it stays, and says so.
    await p.locator('.ftab.on .fx').click()
    await p.locator('.fbanner', { hasText: 'stays open until you choose' }).waitFor()
    assert.ok((await text()).endsWith('MINE'), 'closing lost what was typed')
    await p.locator('.fbanner .btn', { hasText: 'Review changes' }).click()
    await p.locator('.freview tr.add', { hasText: 'MINE' }).waitFor()
    await p.locator('.freview tr.del', { hasText: '// theirs' }).waitFor()
    await clean('.freview', 'the comparison has accessibility problems')
    await shot('10b-review')
    await p.keyboard.press('Escape')
    await p.locator('.freview').waitFor({ state: 'detached' })
    assert.ok((await text()).endsWith('MINE'), 'looking at the comparison lost what was typed')
    await p.locator('.fbanner .btn', { hasText: 'Review changes' }).click()
    // The close that was asked for happens with the choice.
    await p.locator('.freview').getByRole('button', { name: 'Discard my edits' }).click()
    await until('the tab did not close after the choice', async () => (await p.locator('.ftab', { hasText: 'app.ts' }).count()) === 0)
    assert.equal(readFileSync(app, 'utf8'), theirs, 'discarding wrote to the file')
    await p.keyboard.press('Control+p')
    await p.locator('.finder input').fill('app.ts')
    await until('app.ts was not found again', async () => (await p.locator('.finder li').first().innerText().catch(() => '')).includes('app.ts'))
    await p.keyboard.press('Enter')
    await p.locator('.fpath .fbtn', { hasText: 'Edit' }).click()
    await until('theirs was not loaded', async () => (await text()) === theirs)
    await p.locator('.fvtext').click()
    await p.keyboard.press('Control+End')
    await p.keyboard.type('X')
    await until('typing after loading theirs was not saved', () => readFileSync(app, 'utf8') === theirs + 'X', 6000)
    writeFileSync(app, theirs + 'X' + '// again\n')
    await p.keyboard.type('Y')
    await p.locator('.fbanner').waitFor({ timeout: 8000 })
    await p.locator('.fbanner .btn', { hasText: 'Review changes' }).click()
    await p.locator('.freview').getByRole('button', { name: 'Replace disk copy' }).click()
    await until('keeping mine was not saved', () => readFileSync(app, 'utf8') === theirs + 'XY', 6000)
    await p.locator('.fpath .fbtn', { hasText: 'Done' }).click()

    // Nothing outside the folder, however it is asked for.
    const outside = join(lab.work, 'outside-' + mode + '.txt')
    writeFileSync(outside, 'secret')
    const bad = ['../outside-' + mode + '.txt', outside, '..\\..\\x', '\\\\localhost\\c$\\Windows\\win.ini', 'src/app.ts:stream', 'NUL', 'src/CON.txt', '.git/config', '.wolfpack/x', '/etc/passwd', 'C:\\Windows\\win.ini', '']
    for (const path of bad) {
      const r = await call('files:read', room, path)
      assert.ok(r && typeof r.error === 'string', `reading ${JSON.stringify(path)} was not refused: ${JSON.stringify(r).slice(0, 80)}`)
      const w = await call('files:write', room, path, 'x', { eol: 'lf', coding: 'utf8', bom: false, mixed: false }, 'h').catch((e) => ({ error: String(e) }))
      assert.ok(w && typeof w.error === 'string', `writing ${JSON.stringify(path)} was not refused`)
    }
    assert.equal(readFileSync(outside, 'utf8'), 'secret')
    // Opening in an editor is as strict as reading: nothing outside the folder, and no editor that is not there.
    assert.deepEqual((await call('files:editors')).map((e) => e.id), ['code'])
    for (const [path, id] of [['../outside-' + mode + '.txt', 'code'], [outside, 'code'], ['src/app.ts', 'nothing']]) {
      assert.ok((await call('files:openin', room, path, 1, id)).length > 5, `opening ${path} in ${id} was not refused`)
    }

    // The arrow keys, Home and End move between tabs and the focus goes with the shown file.
    const tabs = p.locator('.ftab .ftabgo')
    assert.ok((await tabs.count()) >= 2, 'the keys need two tabs')
    for (const [key, at] of [['Home', 0], ['End', (await tabs.count()) - 1], ['ArrowLeft', (await tabs.count()) - 2], ['ArrowRight', (await tabs.count()) - 1]]) {
      await tabs.evaluateAll((all) => (all.find((t) => t.getAttribute('aria-current') === 'true') ?? all[0]).focus())
      await p.keyboard.press(key)
      await until(`${key} did not move the focus to the shown tab`, async () => (await tabs.nth(at).evaluate((t) => document.activeElement === t && t.getAttribute('aria-current') === 'true')))
    }

    // Notes on lines: select, comment, a chip above the message box, and it goes with the next message.
    await p.locator('.ftab', { hasText: 'app.ts' }).locator('.ftabgo').click()
    await p.locator('.fvtext').click()
    await p.locator('.fvtext').evaluate((t) => { t.focus(); t.scrollTop = 0; t.setSelectionRange(0, t.value.indexOf('\n', t.value.indexOf('\n') + 1)) })
    await p.locator('.fvcomment').waitFor().catch(async (e) => { throw new Error(JSON.stringify(await p.evaluate(() => { const t = document.querySelector('.fvtext'); return [t.selectionStart, t.selectionEnd, document.activeElement.className, document.querySelectorAll('.fvanchor').length, t.readOnly] }))) })
    // Selected code is read on its own ground, whatever the theme makes of it.
    const read = await p.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const rgb = (v) => { c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data] }
      const lum = ([r, g, b]) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      const s = getComputedStyle(document.querySelector('.fvtext'), '::selection'), [a, b] = [rgb(s.backgroundColor), rgb(s.webkitTextFillColor)]
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
      return { solid: a[3] === 255 && b[3] === 255, contrast: (x + 0.05) / (y + 0.05) }
    })
    assert.ok(read.solid && read.contrast >= 4.5, `${mode}: selected code ${JSON.stringify(read)}`)
    await p.locator('.fvcomment').click()
    await p.locator('.noteform textarea').fill('Is this seat number right?')
    await shot('14-note')
    await clean('.noteform', 'the note field has accessibility problems')
    await p.keyboard.press('Enter')
    await p.locator('.notechip').waitFor()
    assert.match(await p.locator('.notechip').innerText(), /app\.ts:1-2[\s\S]*Is this seat/)
    await until('the noted lines were not marked', async () => (await p.locator('.ln.noted').count()) === 2)
    await shot('15-chip')
    // Closing the files and changing rooms keeps it; the chip takes it back.
    await p.locator('.fhead button[aria-label="Close the files"]').click()
    await go(lab, 'room:' + room)
    assert.equal(await p.locator('.notechip').count(), 1, 'the note did not stay')
    await p.locator('.composer textarea').fill('Please look at it.')
    await p.locator('.composer textarea').press('Enter')
    await until('the notes did not go with the message', async () => {
      const ev = (await call('room', room)).events.filter((e) => e.kind === 'you')
      return ev.some((e) => /Please look at it\.\n\nNotes on files:\n\nNote on src\/app\.ts, lines 1-2:\n(> .+\n)+Is this seat number right\?/.test(e.text))
    })
    await until('the chip stayed after it was sent', async () => (await p.locator('.notechip').count()) === 0)
    // The same in the difference view of the changes since a message.
    const mine = p.locator('.mine').filter({ hasText: 'Please look at it.' }).first()
    await mine.hover()
    // The checkpoint is recorded a moment after the message lands; what changes after it shows in the view.
    await mine.locator('.rewind button', { hasText: 'Rewind' }).first().waitFor()
    writeFileSync(join(dir, 'src', 'lib', 'seats.ts'), 'export const seats = 14\nexport const tables = 3\n')
    await p.locator('.rewind button', { hasText: /Changes|changed since/ }).first().click()
    await p.locator('.patchhead').waitFor().catch(async (e) => { throw new Error((await p.locator('body').innerText()).slice(-700) + e.message) })
    await p.locator('table.lines tr.add').first().waitFor()
    await p.locator('table.lines tr.add').first().evaluate((tr) => { const r = document.createRange(); r.selectNodeContents(tr); const s = getSelection(); s.removeAllRanges(); s.addRange(r); tr.closest('table').dispatchEvent(new MouseEvent('mouseup', { bubbles: true })) })
    await p.locator('.patchhead button', { hasText: /^Comment on/ }).click()
    await p.locator('.diffnote textarea').fill('Why 14 seats?')
    await shot('16-diff-note')
    await p.keyboard.press('Enter')
    await p.locator('.notechip').waitFor()
    assert.match(await p.locator('.notechip').innerText(), /seats\.ts:\d+[\s\S]*Why 14/)
    await p.keyboard.press('Escape')
    await p.locator('.notechip .notex').click()
    assert.equal(await p.locator('.notechip').count(), 0, 'the chip did not go when taken back')
    await p.locator('.roomhead button[aria-label$="files"]').click()
    await tile.waitFor()

    // A path in the chat, in a step and in the list of changes opens the file beside the chat, at its line.
    // One of the lab's own rooms, not opened yet, since a room's text is read from its file once.
    const said = (await call('rooms')).find((r) => r.name === (mode === 'dark' ? 'Guest list checks' : 'Brochure copy')).id
    await call('room:workspace', said, dir)
    await display(lab, mode)
    await go(lab, 'room:' + said)
    await p.locator('.fileref.path', { hasText: 'src/app.ts:42' }).waitFor().catch(async (e) => { throw new Error((await p.locator('.convo').innerText()) + '\n' + (await p.locator('.convo').innerHTML()).slice(0, 1500) + e.message) })
    await until('only real files are links', async () => (await p.locator('.fileref.path').count()) === 2)
    assert.equal(await p.locator('.fileref.path', { hasText: 'Array.map' }).count(), 0, 'a name that is no file is a link')
    assert.equal(await p.locator('.fileref.path', { hasText: 'none.ts' }).count(), 0, 'a file that is not there is a link')
    await shot('12-chat-paths')
    await p.locator('.fileref.path', { hasText: 'src/app.ts:42' }).click()
    await tile.waitFor()
    await p.locator('.ftab.on', { hasText: 'app.ts' }).waitFor()
    await p.locator('.fvlines .ln.target').first().waitFor()
    assert.equal(await p.locator('.fvlines .ln.target').first().getAttribute('data-n'), '42')
    const top = await p.locator('.fvtext').evaluate((t) => t.scrollTop)
    assert.ok(top > 400 && top < 42 * 20, 'the line was not brought into view: ' + top)
    await shot('13-at-line')
    await p.locator('.fhead button[aria-label="Close the files"]').click()
    await tile.waitFor({ state: 'detached' })
    await p.locator('.fileref', { hasText: 'the notes' }).click()
    await p.locator('.ftab.on', { hasText: 'notes.md' }).waitFor()
    await p.locator('.actsum').first().click()
    await p.locator('.actlist .fileref.path').first().click()
    await p.locator('.ftab.on', { hasText: /app\.ts|seats\.ts/ }).waitFor()
    await p.locator('.fhead button[aria-label="Close the files"]').click()

    // Pictures keep opening in the viewer; the tile does not take them.
    const hit = await call('files:find', room, 'pic', 5)
    assert.deepEqual(hit.map((h) => h.path), ['pic.png'])
    const found = (await call('files:find', room, '', 50)).map((f) => f.path)
    assert.ok(!found.some((f) => f.startsWith('dist/')), 'an ignored file was found')
    assert.equal((await call('files:find', room, '', 50))[0].changed, true, 'changed files do not come first')
  }

  // The same in the sizes the owner will meet, in both looks: a note with its chip, the menu with the
  // editors found on this computer, and the choice when the file changed on disk during editing.
  for (const mode of ['dark', 'light']) for (const [w, h, name] of [[960, 640, 'small'], [1440, 900, 'medium'], [2200, 1000, 'wide']]) {
    await size(w, h, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/files', mode)
    const dir = join(lab.work, 'filesprobe-' + mode)
    const meta = await call('room:create', { name: `Files ${name} ${mode}`, crew: ['claude'], workspace: dir })
    await go(lab, 'room:' + meta.id)
    await p.locator('.roomhead button[aria-label$="files"]').click()
    await tile.waitFor()
    await until('the finder did not open', async () => { await p.keyboard.press('Control+p'); return p.locator('.finder input').waitFor({ timeout: 700 }).then(() => true, () => false) })
    await p.locator('.finder input').fill('app.ts')
    await p.keyboard.press('Enter')
    await p.locator('.fvtext').waitFor()
    await until('text', async () => (await text()).length > 100).catch(async (e) => { throw new Error(e.message + ' ' + (await tile.innerText()).slice(0, 300) + ' ' + readFileSync(join(dir, 'src', 'app.ts'), 'utf8').length) })
    await settle(p, 400)
    await shot(name + '-1-read')
    await clean('.filetile', name + ': the tile has accessibility problems')

    await p.locator('.fvtext').evaluate((t) => { t.focus(); t.scrollTop = 0; t.setSelectionRange(0, t.value.indexOf('\n', t.value.indexOf('\n') + 1)) })
    await p.locator('.fvcomment').waitFor()
    await shot(name + '-2-comment-button')
    await p.keyboard.press('Control+Shift+C')
    await p.locator('.noteform textarea').fill('Is this seat number right?')
    await p.keyboard.press('Enter')
    await p.locator('.notechip').waitFor()
    await shot(name + '-3-chip')
    await clean('.dock', name + ': the chip has accessibility problems')

    await p.locator('.fpath .fbtn', { hasText: 'More' }).click()
    await p.locator('.fmenu').waitFor()
    await p.locator('.fmenu button', { hasText: 'Open in VS Code' }).waitFor()
    await shot(name + '-4-menu')
    await clean('.fmenu', name + ': the menu has accessibility problems')
    await p.keyboard.press('Escape')

    const app = join(dir, 'src', 'app.ts')
    await p.locator('.fpath .fbtn', { hasText: 'Edit' }).click()
    await p.locator('.fvtext').click()
    await p.keyboard.press('Control+End')
    const theirs = readFileSync(app, 'utf8') + '// theirs ' + name + '\n'
    writeFileSync(app, theirs)
    await p.keyboard.type('MINE')
    await p.locator('.fbanner', { hasText: 'changed on disk while you were editing' }).waitFor({ timeout: 8000 })
    await shot(name + '-5-conflict')
    await clean('.filetile', name + ': the choice has accessibility problems')
    await p.locator('.fbanner .btn', { hasText: 'Review changes' }).click()
    await p.locator('.freview tr.add').first().waitFor()
    await shot(name + '-6-review')
    await clean('.filetile', name + ': the comparison has accessibility problems')
    await p.locator('.freview').getByRole('button', { name: 'Discard my edits' }).click()
    await p.locator('.fpath .fbtn', { hasText: 'Done' }).click()
    await p.locator('.notechip .notex').click()
  }
}
