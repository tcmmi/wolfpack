// Commands in the real window: whole scripts, as agents send them, take one line each in a room
// kept from before and in what waits for an answer nothing is cut.
// node test/lab/probe.mjs test/lab/probes/commands.mjs   (BASE=1 only takes the pictures)
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { output } from '../isolated.mjs'
import { display, emit, go, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const edits = Array.from({ length: 30 }, (_, i) => `sub('''row ${i} { color: faint }''', '''row ${i} { color: dim }''') # then npm test`).join('\n')
const WIRE = `cat > "$TEMP/edit_limits4.py" <<'EOF'\nimport pathlib\nroot = pathlib.Path('C:/Studio/invitations')\n${edits}\nEOF\nPYTHONUTF8=1 python "$TEMP/edit_limits4.py"`
const CHECKS = `${WIRE}\nnpm run typecheck 2>&1 | tail -3\nnpm test 2>&1 | tail -20\nnpm run build > "$TEMP/build.log" 2>&1\nnpx eslint src --max-warnings 0`
const CODEX = `"C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command '$ErrorActionPreference='"'Stop'\nnpx.cmd vitest run src/seo/meta.test.ts 2>&1 | Select-Object -Last 5; git diff --stat"`
const ASKED = `node check.js --all-translations --strict ${'--exclude "drafts/old invitation" '.repeat(5)}&& rm -rf build/previews`
const old = (claim, command, ok = true) => ({ claim, ok, command, text: ok ? `\`${command}\` ran after the last edit, exit 0` : `\`${command}\` exited 1` })
const cmd = (command, exit = 0) => ({ t: 'cmd', command, exit, out: '' })

export default async function (lab) {
  const { page: p, size, baseline } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const events = [
    { kind: 'you', text: 'Show every limit on the invitations page.' },
    { kind: 'say', who: 'claude', text: 'Every limit shows now. All tests pass, the build works and the types check.', acts: [cmd(CHECKS), cmd(WIRE), cmd(CODEX), cmd('git status --short'), { t: 'edit', path: 'invite.html', change: 'edit' }, cmd('cat venues.md\ncat invite.html | head -40\ngrep -n "North Pier" -r .', 1)],
      proof: [old('the tests pass', CHECKS), old('the build works', CHECKS), old('the types check', CHECKS), old('lint is clean', CHECKS)] },
    { kind: 'say', who: 'claude', text: 'The edit is in and all tests pass.', acts: [cmd(WIRE)], proof: [old('the tests pass', WIRE)] },
    { kind: 'run', who: 'you', cwd: lab.work, command: CHECKS, verdict: { kind: 'write', reason: 'changes files' }, code: 0, ms: 8200, out: '217 tests passed', how: 'once' },
    { kind: 'say', who: 'codex', text: 'All tests pass and it is pushed.', acts: [], proof: [old('the tests pass', CODEX, false), { claim: 'it is pushed', ok: false, text: 'the last push ran before the latest commit' }] },
    { kind: 'decide', check: 'the tests pass', text: 'Codex says the tests pass, but it exited 1.', options: [{ label: 'Run npm test', action: { type: 'run', command: 'npm test', claim: 'the tests pass' } }, { label: 'Ask Codex to check', action: { type: 'ask', who: 'codex', text: 'check' } }, { label: 'Dismiss', action: { type: 'accept' } }] },
  ]
  const t = Date.now()
  writeFileSync(join(lab.rooms, 'stopped.jsonl'), events.map((e, i) => JSON.stringify({ id: 'c' + i, at: t - 60e3 * (events.length - i), ...e })).join('\n') + '\n')
  const clean = async (sel, what) => {
    await p.evaluate(axe + '\n;void 0')
    const found = await p.evaluate(async (sel) => (await window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', ')), sel)
    assert.deepEqual(found, [], what)
  }
  const boxes = (sel) => p.$$eval(sel, (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { h: r.height, x: r.left, right: r.right, text: e.innerText } }))
  const inside = async (what) => {
    const out = await p.evaluate(() => [...document.querySelectorAll('.proofs, .proof, .how, .did, .termhead, .cmdline, .cmdfull, .cmdask, .status, .inboxrow')].filter((e) => { const r = e.getBoundingClientRect(), box = e.closest('.evbody, .pagebody')?.getBoundingClientRect(); return box && (r.right > box.right + 1 || r.left < box.left - 1) }).map((e) => e.className))
    assert.deepEqual(out, [], what)
  }
  for (const mode of ['dark', 'light']) {
    const dir = join(output, 'peek/commands', baseline ? 'before-' + mode : mode)
    mkdirSync(dir, { recursive: true })
    const shot = async (n) => { await settle(p, 250); await p.screenshot({ path: join(dir, n + '.png') }) }
    await size(1440, 1000, 1)
    await display(lab, mode)
    await go(lab, 'room:stopped')
    await p.waitForSelector('.proof')
    await p.locator('.proof').first().scrollIntoViewIfNeeded()
    await shot('1-evidence')
    if (baseline) { await p.click('.actsum >> nth=0'); await shot('2-steps'); continue }

    // One line for each claim, in two columns, and none for a script that ran no test.
    const rows = await boxes('.proof')
    assert.deepEqual(rows.map((r) => r.text.replace(/\s+/g, ' ')).slice(0, 4), ['Proved: the tests pass npm test', 'Proved: the build works npm run build', 'Proved: the types check npm run typecheck', 'Proved: lint is clean npx eslint src --max-warnings 0'])
    assert.equal(rows.length, 6)
    // The proof carries the check in green, a claim not confirmed does not.
    const marks = await p.evaluate(() => { const i = document.createElement('i'); i.style.color = 'var(--okay)'; document.body.append(i); const g = getComputedStyle(i).color; i.remove(); return [...document.querySelectorAll('.proof')].map((e) => [e.classList.contains('bad'), !!e.querySelector('b>svg') && getComputedStyle(e.querySelector('b>svg')).color === g]) })
    assert.ok(marks.length > 0 && marks.every(([bad, green]) => green === !bad), `green is on proofs only: ${JSON.stringify(marks)}`)
    assert.ok(rows.slice(0, 4).every((r) => r.h <= 24.5), JSON.stringify(rows.map((r) => r.h)))
    const cmds = await boxes('.proofs >> nth=0 >> .cmdline')
    assert.equal(new Set(cmds.map((c) => Math.round(c.x))).size, 1, 'commands start in one column')
    assert.match(rows[4].text.replace(/\s+/g, ' '), /^Not confirmed: the tests pass npx vitest run src\/seo\/meta\.test\.ts exited 1 Run npm test Ask Codex to check Dismiss$/)
    assert.doesNotMatch(await p.innerText('.room'), /pathlib|powershell\.exe/i, 'no script in the room')
    await clean('.proofs', 'the evidence')

    // The whole script opens under its line, with the keyboard too, and closes again.
    await p.locator('.proof .cmdline').first().focus()
    await p.keyboard.press('Enter')
    assert.match(await p.innerText('.proof .cmdfull'), /import pathlib[\s\S]*npm test/)
    assert.ok((await boxes('.proof .cmdfull'))[0].h <= 242)
    await shot('2-opened')
    await clean('.proofs', 'the evidence, opened')
    await inside('opened evidence')
    await p.locator('.proof .cmdline').first().click()
    assert.equal(await p.locator('.cmdfull').count(), 0)

    // The steps and a command of the person's own.
    await p.click('.actsum >> nth=0')
    assert.ok((await boxes('.actlist .did')).every((r) => r.h <= 24.5))
    await p.click('.actlist .cmdline >> nth=2')
    assert.match(await p.innerText('.actlist .cmdfull'), /^\$ErrorActionPreference='Stop'\nnpx\.cmd vitest/, 'out of its wrapping')
    await shot('3-steps')
    await clean('.acts', 'the steps')
    await inside('the steps')
    await p.locator('.term').scrollIntoViewIfNeeded()
    assert.ok((await boxes('.termhead'))[0].h <= 37)
    await p.click('.termhead .cmdline')
    assert.equal(await p.$eval('.termhead', (e) => Math.round(e.querySelector('.cmdline').getBoundingClientRect().top - e.getBoundingClientRect().top)), 6, 'the line stays where it was')
    await shot('4-run')
    await clean('.term', 'the command')
    await inside('the command')

    // What waits for an answer is shown whole.
    const asking = { turns: [], queued: [], waiting: true, active: 'claude', doing: '', warm: {}, runs: [{ id: 'ask', state: 'asking', who: 'claude', started: t, cwd: lab.work, command: CHECKS, verdict: { kind: 'write', reason: 'changes files' }, out: '' }] }
    await emit(lab, 'room:live', { room: 'stopped', live: asking })
    await p.waitForSelector('.term.asking')
    await p.locator('.term.asking').scrollIntoViewIfNeeded()
    assert.equal((await p.locator('.term.asking .cmdask').textContent()), CHECKS)
    await shot('5-asking')
    await clean('.term.asking', 'the question')
    await inside('the question')
    // The same on the Needs you page, for a command that really waits.
    await call('room:send', 'live', '!' + ASKED, 'ask', false)
    await go(lab, 'waiting')
    await p.waitForSelector('.inboxrow .cmdask')
    assert.equal(await p.locator('.inboxrow .cmdask').textContent(), ASKED)
    await shot('8-needs-you')
    await clean('.page', 'the Needs you page')
    await inside('the Needs you page')
    await p.click('.inboxrow .btn.quiet:text-is("Don’t run")')
    await p.waitForSelector('.inboxrow .cmdask', { state: 'detached' })
    await go(lab, 'room:stopped')
    await emit(lab, 'room:live', { room: 'stopped', live: asking })
    await size(900, 620, 1.8)
    await p.locator('.term.asking').scrollIntoViewIfNeeded()
    await shot('6-asking-narrow')
    await inside('the question, narrow')
    await p.locator('.proof').first().scrollIntoViewIfNeeded()
    await p.locator('.proof .cmdline').first().click()
    await shot('7-narrow')
    await inside('narrow')
    await clean('.proofs', 'the evidence, narrow')
  }
  assert.deepEqual(lab.errors, [])
  console.log('commands ok')
}
