// /setup in the real window, on a made-up shop in a repository of its own: from the message box over
// the card with what fits, to things that are set up for the person alone, shared with everyone,
// brought up to date, taken out again and found on disk word for word as the card showed them. npx is
// a stand-in that answers like an MCP server, except for one that cannot be had.
// node test/lab/probe.mjs test/lab/probes/setup.mjs, with MODES=dark or MODES=light for one of the two
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { contrast } from '../contrast.mjs'
import { display, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const win = process.platform === 'win32'

const NPX = `#!/usr/bin/env node
import { createInterface } from 'node:readline'
const pack = process.argv.slice(2).find((a) => !a.startsWith('-')) ?? ''
if (pack.startsWith('shadcn')) {
  process.stderr.write('npm error code E404\\nnpm error 404 Not Found - GET https://registry.example/shadcn - Not found\\nnpm error A complete log of this run can be found in: /tmp/npm-debug.log\\n')
  process.exit(1)
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.id === undefined) return
  const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: pack, version: '1' } }
    : m.method === 'tools/list' ? { tools: [{ name: 'look_up', description: 'Looks something up', inputSchema: { type: 'object', properties: {} } }] } : {}
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n')
})
`
export function seed({ temp, write }) {
  write(join(temp, 'bin', win ? 'npx.mjs' : 'npx'), NPX)
  if (win) write(join(temp, 'bin', 'npx.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0npx.mjs" %*\r\n`)
  else chmodSync(join(temp, 'bin', 'npx'), 0o755)
  // The stand-in for Claude Code is one that starts hooks the way these are written.
  const claude = join(temp, 'bin', win ? 'claude.mjs' : 'claude'), said = readFileSync(claude, 'utf8')
  writeFileSync(claude, said.replace("'1.0.0'", "'2.1.200'"))
}

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Probe', '-c', 'user.email=probe@test.local', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })
function shop(dir) {
  const put = (rel, text) => { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text) }
  put('package.json', JSON.stringify({
    name: 'pier-shop', private: true,
    scripts: { build: 'next build', format: 'prettier --write .', lint: 'eslint .', test: 'vitest run' },
    dependencies: { next: '16.1.0', react: '19.3.1', 'react-dom': '19.3.1', stripe: '^20.0.0', 'next-auth': '^5.0.0', '@supabase/supabase-js': '^3.0.0' },
    devDependencies: { typescript: '^7.0.2', prettier: '^3.8.0', eslint: '^10.0.0', vitest: '^4.0.0', '@playwright/test': '^1.65.0', tailwindcss: '^4.2.0' },
  }, null, 2) + '\n')
  for (const [rel, text] of Object.entries({
    'package-lock.json': '{}\n', '.prettierrc': '{}\n', '.env': 'DATABASE_URL=postgres://localhost/pier\n', '.env.example': 'DATABASE_URL=\n', '.gitignore': 'node_modules\n.env\n', 'tsconfig.json': '{}\n',
    'components.json': '{ "aliases": { "components": "@/components" } }\n', 'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n- First release\n', '.github/workflows/ci.yml': 'on: push\n',
    'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n}\n', 'lib/price.ts': 'export const x = 1\n', 'lib/price.test.ts': 'import {} from "vitest"\n',
  })) put(rel, text)
  for (const c of ['cart-drawer', 'price-tag', 'product-card', 'ui/button']) put(`components/${c}.tsx`, 'export const X = () => null\n')
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'remote', 'add', 'origin', 'https://github.com/north-pier/shop.git')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'First')
}

export default async function (lab) {
  const { page: p, app, size, temp, work } = lab
  p.setDefaultTimeout(8000)
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  const until = async (what, ok, ms = 20000) => { const start = Date.now(); for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < ms, what); await new Promise((r) => setTimeout(r, 40)) } }
  const box = p.locator('.composer textarea')
  const card = p.locator('.setup').last()
  const row = (name) => card.locator('.huntskill').filter({ has: p.locator('.huntname').getByText(name, { exact: true }) })
  const words = async (l) => (await l.innerText()).replace(/\s+/g, ' ').trim()
  const main = card.locator('.huntfoot .btn')
  const focused = () => p.evaluate(() => { const e = document.activeElement; return (e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.innerText || e.title).trim() })
  const legible = async (where) => assert.deepEqual((await p.evaluate(contrast)).issues.filter((i) => !i.disabled && !i.selector.endsWith('.shimmer')), [], where)
  const clean = async (where) => {
    await p.evaluate(axe + '\n;void 0')
    assert.deepEqual(await p.evaluate(async () => (await window.axe.run('.setup', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', '))), [], where)
  }
  const calls = () => { try { return readFileSync(join(temp, 'calls.jsonl'), 'utf8').trim().split('\n').length } catch { return 0 } }
  const settled = () => until('it was never set up', async () => !(await card.locator('.loader').count()))
  // What of the card reaches past the window, and whether the conversation scrolls sideways for it.
  const wide = () => p.evaluate(() => {
    const seen = (e) => e.getClientRects().length && !e.closest('pre')
    const out = [...document.querySelectorAll('.setup, .setup *')].filter((e) => seen(e) && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className || e.tagName)
    const t = document.querySelector('.transcript')
    return t.scrollWidth > t.clientWidth + 1 ? ['the conversation scrolls sideways', ...out] : out
  })
  const landed = (n) => until('the card never came', async () => (await p.locator('.setup .huntfoot').count()) >= n)

  for (const mode of (process.env.MODES ?? 'dark,light').split(',')) {
    const { shot } = records(lab, 'peek/setup', mode)
    const dir = join(work, 'pier-shop-' + mode)
    mkdirSync(dir, { recursive: true })
    shop(dir)
    const at = (rel) => join(dir, rel), read = (rel) => readFileSync(at(rel), 'utf8')
    const status = () => git(dir, 'status', '--short', '--untracked-files=all').trim().split('\n').filter(Boolean)
    await size(1440, 1000, 1)
    await display(lab, mode, 'new', { access: 'ask' })
    const m = await call('room:create', { name: 'Pier shop', crew: ['claude', 'codex'], workspace: dir })
    await go(lab, 'room:' + m.id)

    // One word in the message box, no agent asked, and the card is read from its start. What was
    // written before is still there.
    const before = calls()
    await box.fill('Then the cart')
    await p.keyboard.press('Home')
    await p.keyboard.type('/set')
    await p.waitForSelector('.suggest')
    assert.match(await words(p.locator('.suggest button').first()), /^\/setup Wolfpack · Looks through this project and offers the hooks, skills and tools that fit it$/)
    await p.keyboard.press('Enter')
    await landed(1)
    await settle(p, 600)
    assert.equal(await box.inputValue(), 'Then the cart')
    await box.fill('')
    assert.equal(await words(p.locator('.mine .bubble')), 'Set up this project')
    const top = await card.evaluate((el) => el.getBoundingClientRect().top - el.closest('.transcript').getBoundingClientRect().top)
    assert.ok(top > 0 && top < 300, `the card starts in sight, at ${top}`)
    assert.match(await words(card.locator('header')), /^\d+ things fit this project, made with Next\.js, React, Tailwind CSS, TypeScript and Playwright$/)
    assert.deepEqual(await card.locator('h4').evaluateAll((l) => l.map((e) => e.firstChild.textContent)), ['Hooks', 'Skills', 'MCP servers', 'Subagents', 'Automations'])
    assert.equal((await call('room', m.id)).meta.blocks.length, 0, 'it is not what the room is for')
    await shot('1-landed')
    await legible('the card')
    await clean('the card')

    // With the keyboard alone, from each thing to what it writes and on to the next.
    await card.getByRole('checkbox', { name: 'Format on edit' }).focus()
    const order = [await focused()]
    for (let i = 0; i < 4; i++) { await p.keyboard.press('Tab'); order.push(await focused()) }
    assert.deepEqual(order, ['Format on edit', 'Show what Format on edit writes', 'Protect files', 'Show what Protect files writes', 'Check before done'])
    await p.keyboard.press('Space')
    assert.ok(await card.getByRole('checkbox', { name: 'Check before done' }).isChecked())
    await p.keyboard.press('Space')

    // What it shows is what it writes, and only what is ticked is written.
    await card.getByRole('button', { name: 'Show what Format on edit writes' }).click()
    await settle(p, 200)
    const shown = await row('Format on edit').locator('.skillfile').evaluateAll((l) => l.map((e) => [e.querySelector('summary code').textContent, e.querySelector('pre').textContent]))
    assert.deepEqual(shown.map(([path]) => path), ['.claude/hooks/format-on-edit.mjs', '.claude/settings.local.json'])
    await shot('2-shown')
    await legible('what it writes')
    await card.getByRole('button', { name: 'Hide what Format on edit writes' }).click()
    for (const name of ['Protect files', '/check-project', '/write-tests', 'Playwright', 'code-reviewer']) await card.getByRole('checkbox', { name }).uncheck()
    assert.deepEqual(await card.locator('.huntbox input:checked').evaluateAll((l) => l.map((e) => e.labels[0].textContent)), ['Format on edit', 'Context7', 'shadcn/ui'])
    assert.equal(await main.innerText(), 'Set up 3 things')
    // Ticks and whom it is for are as they were left, also after a look at another place, and one that
    // is ticked is never behind the count.
    await card.getByRole('button', { name: 'Everyone on this project' }).click()
    assert.equal(await row('Supabase').count(), 0)
    await card.locator('section[aria-label="MCP servers"] .huntmore').click()
    await card.getByRole('checkbox', { name: 'Supabase' }).check()
    await go(lab, 'usage')
    await go(lab, 'room:' + m.id)
    await settle(p, 300)
    assert.equal(await card.getByRole('button', { name: 'Everyone on this project' }).getAttribute('aria-pressed'), 'true')
    assert.ok(await card.getByRole('checkbox', { name: 'Supabase' }).isChecked())
    await card.getByRole('checkbox', { name: 'Supabase' }).uncheck()
    assert.equal(await card.getByRole('checkbox', { name: 'Supabase' }).count(), 1, 'it does not go from under the pointer')
    // The same where it only comes into sight once everyone is chosen, as for one it needs a key first.
    await card.getByRole('checkbox', { name: 'Supabase' }).check()
    await card.getByRole('button', { name: 'Only me' }).click()
    await go(lab, 'usage')
    await go(lab, 'room:' + m.id)
    await settle(p, 300)
    assert.equal(await row('Supabase').count(), 0)
    await card.getByRole('button', { name: 'Everyone on this project' }).click()
    await card.getByRole('checkbox', { name: 'Supabase' }).uncheck()
    assert.equal(await card.getByRole('checkbox', { name: 'Supabase' }).count(), 1)
    await card.getByRole('button', { name: 'Only me' }).click()
    assert.equal(await main.innerText(), 'Set up 3 things')
    await main.click()
    await settled()
    assert.deepEqual(shown.map(([path]) => [path, read(path).trimEnd()]), shown.map(([path, said]) => [path, said.trimEnd()]))
    assert.ok(!existsSync(at('.claude/hooks/protect-files.mjs')) && !existsSync(at('.claude/skills')) && !existsSync(at('.claude/agents')))
    assert.deepEqual(status(), [], 'for one person alone nothing shows in git')
    assert.match(await words(row('Format on edit').locator('.hunthas')), /^Set up for you\. ?Remove$/)
    assert.match(await words(row('Context7').locator('.hunthas')), /^On in the Library, for your agents in every room\. ?Switch off$/)
    assert.match(await words(row('shadcn/ui')), /It was not set up\. Stopped with code 1: npm error 404 Not Found - GET https:\/\/registry\.example\/shadcn - Not found/)
    assert.deepEqual((await call('tools')).filter((t) => t.state !== 'off').map((t) => [t.id, t.state]), [['context7', 'ready']], 'one that does not start is not left on')
    assert.equal(await main.innerText(), 'Set up shadcn/ui')
    await until('the room never heard of it', async () => (await call('room', m.id)).events.at(-1).text === 'Set up for you: the hook Format on edit, and the MCP server Context7.')
    await settle(p, 300)
    await row('shadcn/ui').scrollIntoViewIfNeeded()
    await shot('3-only-me')
    await legible('set up for one')
    await clean('set up for one')

    // The rest of a skill, a subagent and a flow, and then what is shared with everyone.
    for (const name of ['/check-project', 'code-reviewer']) await card.getByRole('checkbox', { name }).check()
    await card.getByRole('checkbox', { name: 'shadcn/ui' }).uncheck()
    await card.locator('section[aria-label="Automations"] .huntbox input').first().check()
    await main.click()
    await settled()
    for (const rel of ['.claude/skills/check-project/SKILL.md', '.agents/skills/check-project/SKILL.md', '.claude/agents/code-reviewer.md']) assert.ok(existsSync(at(rel)), rel)
    assert.deepEqual(status(), [])
    const flow = (await call('flows')).flows.find((f) => f.workspace === dir)
    assert.ok(flow?.on && flow.name === await row(flow.name).locator('.huntname').innerText(), 'the flow is there and on')
    await card.getByRole('button', { name: 'Everyone on this project' }).click()
    assert.ok(await main.isDisabled(), 'sharing is not ticked by itself')
    assert.equal(await row(flow.name).getByRole('checkbox').count(), 0, 'a flow is never for everyone')
    for (const name of ['Format on edit', 'Context7']) await card.getByRole('checkbox', { name }).check()
    await card.getByRole('checkbox', { name: 'Supabase' }).check()
    assert.match(await words(row('Supabase')), /Everyone sets SUPABASE_ACCESS_TOKEN in their own environment\./)
    await main.click()
    await settled()
    assert.deepEqual(status(), ['?? .claude/hooks/format-on-edit.mjs', '?? .claude/settings.json', '?? .mcp.json'])
    assert.ok(!existsSync(at('.claude/settings.local.json')), 'the hook does not run twice')
    assert.deepEqual(Object.keys(JSON.parse(read('.mcp.json')).mcpServers), ['context7', 'supabase'])
    assert.ok(!read('.claude/settings.json').includes('pier-shop'), 'no folder of this computer in it')
    assert.match(await words(row('Format on edit').locator('.hunthas')), /^Set up for everyone\. ?Remove$/)
    assert.deepEqual(await Promise.all((await row('Context7').locator('.hunthas').all()).map(words)), ['On in the Library, for your agents in every room.Switch off', 'Set up for everyone, for Claude Code only.Remove'])

    // What is not committed is said, with the way to commit it and nothing else that is open, and no
    // longer once it is.
    writeFileSync(at('lib/price.ts'), 'export const x = 2\n')
    const fresh = card.locator('.setupfresh')
    await until('it never said what is not committed', () => fresh.count())
    assert.match(await words(fresh), /^3 changes are not committed yet\. The others get them once you commit and push\. ?Commit$/)
    await fresh.scrollIntoViewIfNeeded()
    await settle(p, 200)
    await shot('4-everyone')
    await legible('shared')
    await fresh.getByRole('button', { name: 'Commit' }).click()
    await p.waitForSelector('.commitsheet')
    await until('the sheet never listed them', async () => (await p.locator('.commitfile').count()) === 4 && calls() > before)
    const picked = async () => (await p.locator('.commitfile input:checked').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')))).sort(), three = ['Commit .claude/hooks/format-on-edit.mjs', 'Commit .claude/settings.json', 'Commit .mcp.json']
    assert.deepEqual(await picked(), three)
    // Asked for once more while it is open, it stays as it is.
    await p.keyboard.press('Control+Shift+g')
    await settle(p, 200)
    assert.deepEqual(await picked(), three)
    await p.keyboard.press('Escape')
    await p.waitForSelector('.commitsheet', { state: 'detached' })
    // Also when it is not committed here, but by a command or an agent.
    git(dir, 'add', '-A')
    await call('room:send', m.id, '!git -c user.name=Probe -c user.email=probe@test.local -c commit.gpgsign=false commit -q -m setup', 'full')
    await until('it still says so', async () => !(await fresh.count()))
    assert.deepEqual(status(), [])

    // Taken out again with a second click, and it does not come back with the next thing set up.
    await row('Format on edit').getByRole('button', { name: 'Remove Format on edit' }).click()
    assert.ok(existsSync(at('.claude/hooks/format-on-edit.mjs')), 'once is not enough')
    await row('Format on edit').getByRole('button', { name: /again to remove/ }).click()
    await until('it is still there', () => !existsSync(at('.claude/hooks/format-on-edit.mjs')) && !existsSync(at('.claude/settings.json')))
    await until('it is still listed as set up', async () => !(await row('Format on edit').locator('.hunthas').count()))
    assert.equal(await row('Format on edit').getByRole('checkbox').isChecked(), false)
    assert.ok(existsSync(at('.claude/skills/check-project/SKILL.md')), 'the others stay')
    // Set up for one again, once git has let it go, it is not ticked for everyone from the time before.
    git(dir, 'commit', '-q', '-am', 'Take it out')
    await card.getByRole('button', { name: 'Only me' }).click()
    await card.getByRole('checkbox', { name: 'Format on edit' }).check()
    await main.click()
    await settled()
    assert.match(await words(row('Format on edit').locator('.hunthas')), /^Set up for you\./)
    await card.getByRole('button', { name: 'Everyone on this project' }).click()
    assert.equal(await row('Format on edit').getByRole('checkbox').isChecked(), false)
    await row('Format on edit').getByRole('button', { name: 'Remove Format on edit' }).click()
    await row('Format on edit').getByRole('button', { name: /again to remove/ }).click()
    await until('it is still set up for one', async () => !(await row('Format on edit').locator('.hunthas').count()))

    // A server is in two places, and each has its own way out.
    await card.getByRole('button', { name: 'Switch Context7 off' }).click()
    await until('it is still on', async () => (await call('tools')).every((t) => t.state === 'off'))
    await until('it is still said to be on', async () => (await row('Context7').locator('.hunthas').count()) === 1)
    assert.deepEqual(Object.keys(JSON.parse(read('.mcp.json')).mcpServers), ['context7', 'supabase'])

    // One that needs a key first leads to where it is given.
    await card.getByRole('button', { name: 'Only me' }).click()
    assert.match(await words(row('Supabase')), /Needs .*token/i)
    await row('Supabase').getByRole('button', { name: 'Add it in the Library' }).click()
    await p.waitForSelector('.tool.open')
    await settle(p, 400)
    assert.match(await words(p.locator('.tool.open .toolmain')), /^Supabase/)
    assert.ok(await p.locator('.tool.open').evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.activeElement) && r.top >= 0 && r.top < innerHeight - 100 }), 'its card is in view and has the keyboard')
    await shot('5-library')
    await go(lab, 'room:' + m.id)

    // Asked for again from the menu of the room, after the project went from npm to pnpm: it knows what
    // is there and what of it is no longer right, and the first card is quiet.
    git(dir, 'mv', 'package-lock.json', 'pnpm-lock.yaml')
    git(dir, 'commit', '-q', '-am', 'pnpm')
    await p.getByRole('button', { name: 'Room actions' }).click()
    await p.locator('.menu .item', { hasText: 'Set up this project' }).click()
    await landed(2)
    await settle(p, 600)
    assert.match(await words(row('/check-project').locator('.hunthas')), /^Set up for you, but not up to date\. ?Update ?Remove$/)
    assert.equal(await p.locator('.huntgo').count(), 1, 'one orange button, on the newest card')
    assert.equal(await p.locator('.setupelse').count(), 1)
    await row('/check-project').scrollIntoViewIfNeeded()
    await shot('6-again')
    await legible('out of date')
    await clean('out of date')
    await card.getByRole('button', { name: 'Update /check-project' }).click()
    await until('it is still out of date', async () => /^Set up for you\. ?Remove$/.test(await words(row('/check-project').locator('.hunthas'))))
    assert.match(read('.agents/skills/check-project/SKILL.md'), /pnpm run lint/)
    assert.deepEqual(status(), [])
    // And from anywhere with Ctrl+K.
    await p.keyboard.press('Control+k')
    await p.keyboard.type('set up this')
    await p.keyboard.press('Enter')
    await landed(3)

    // No agent worked for any of it, but for the message the commit sheet drafts.
    assert.equal(calls(), before + 1)

    // While the room works it waits its turn, in the mode that is set, wherever it is asked for.
    await call('room:send', m.id, 'OrderWork wait: go on', 'ask')
    await until('nobody works', async () => (await call('room', m.id)).live.turns.length)
    await p.getByRole('button', { name: 'Room actions' }).click()
    await p.locator('.menu .item', { hasText: 'Set up this project' }).click()
    await p.keyboard.press('Control+k')
    await p.keyboard.type('set up this')
    await p.keyboard.press('Enter')
    await until('they never waited', async () => (await call('room', m.id)).live.queued?.length === 2)
    assert.deepEqual((await call('room', m.id)).live.queued.map((q) => [q.text, q.access]), [['/setup', 'ask'], ['/setup', 'ask']])
    for (const q of (await call('room', m.id)).live.queued) await call('room:unqueue', m.id, q.id)
    await call('room:stop', m.id)
    await until('it still works', async () => !(await call('room', m.id)).live.turns.length)

    // Small windows: nothing sideways, and the button stands in the open.
    await size(960, 640, 2)
    await settle(p, 500)
    await card.locator('header').scrollIntoViewIfNeeded()
    await shot('7-smallest')
    assert.deepEqual(await wide(), [])
    await card.getByRole('checkbox', { name: 'Format on edit' }).check()
    await card.getByRole('button', { name: 'Show what Format on edit writes' }).click()
    await card.getByRole('button', { name: 'Hide what Format on edit writes' }).scrollIntoViewIfNeeded()
    await settle(p, 300)
    await shot('8-smallest-shown')
    assert.deepEqual(await wide(), [])
    await main.scrollIntoViewIfNeeded()
    await settle(p, 300)
    await shot('9-smallest-foot')
    assert.ok(await main.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }), 'the button stands in the open')
    await legible('the smallest window')
    await size(1440, 1000, 1)

    // In a room with a copy of its own there is only one way, and it goes with the changes.
    const c = await call('room:create', { name: 'In a copy', crew: ['claude'], workspace: dir, copy: true })
    await go(lab, 'room:' + c.id)
    // Picked from the list with the caret still within the word, the rest of the word goes with it.
    await box.fill('/setup')
    for (let i = 0; i < 2; i++) await p.keyboard.press('ArrowLeft')
    await p.waitForSelector('.suggest')
    await p.keyboard.press('Enter')
    await landed(1)
    assert.equal(await box.inputValue(), '')
    await settle(p, 400)
    assert.match(await words(card.locator('.huntfoot')), /^This room works in a copy, so they go back to the project with its changes\./)
    assert.equal(await card.getByRole('button', { name: 'Only me' }).count(), 0)
    await shot('10-copy')
    // The room goes on somewhere else: what fits this project is not written into that one.
    mkdirSync(join(work, 'other-' + mode), { recursive: true })
    await call('room:workspace', c.id, join(work, 'other-' + mode))
    await until('it never said so', async () => /^This is for the folder the room worked in before\. Type \/setup to look through the one it works in now/.test(await card.locator('.setupbad').count() ? await words(card.locator('.setupbad')) : ''))
    assert.equal(await card.locator('.huntfoot').count(), 0)
    assert.equal(await card.locator('.setupelse').count(), 0, 'nor is the crew asked to go by it')

    // A command of the person's own with this name is theirs, and stays out of the way of nothing else.
    const own = join(work, 'own-' + mode)
    mkdirSync(join(own, '.claude', 'commands'), { recursive: true })
    writeFileSync(join(own, '.claude', 'commands', 'setup.md'), '---\ndescription: Prepare the stage\n---\nPrepare the stage.')
    const o = await call('room:create', { name: 'With their own', crew: ['claude'], workspace: own })
    await go(lab, 'room:' + o.id)
    await box.fill('/set')
    await until('their command is not listed', async () => (await p.locator('.suggest button').count()) && /Prepare the stage/.test(await words(p.locator('.suggest'))))
    assert.doesNotMatch(await words(p.locator('.suggest')), /Looks through this project/)
    await box.fill('')
    // Nothing in that folder speaks for anything, which the card says without a button that does nothing.
    await call('room:send', o.id, '/setup')
    await until('the card never came', () => p.locator('.setup header').count())
    await settle(p, 400)
    assert.equal(await words(card.locator('header')), 'Nothing in this project calls for a hook, a skill or a tool yet.')
    assert.equal(await card.locator('.huntfoot').count(), 0)
    assert.equal(await card.getByRole('button', { name: 'Have the crew look further' }).count(), 1)
    await shot('11-nothing')

    // Home offers it for the folder that is chosen.
    await p.evaluate((dir) => localStorage.setItem('lb.recentFolders', JSON.stringify(dir)), [dir, own])
    await go(lab, 'new')
    await settle(p, 300)
    assert.equal(await p.getByRole('button', { name: 'Set up this project' }).count(), 0)
    await p.locator('.foldermenu .pill').click()
    await p.locator('.foldermenu .item', { hasText: 'pier-shop-' + mode }).click()
    await p.getByRole('button', { name: 'Set up this project' }).click()
    await landed(1)
    await settle(p, 400)
    assert.match(await words(card.locator('header')), /^\d+ things? fits? this project/)
    assert.equal(await words(p.locator('.roomhead h1, .roomhead .title').first()), 'Set up pier-shop-' + mode)
    await shot('12-from-home')
    // Where none is chosen it asks for the folder first, and nothing comes of it without one.
    await go(lab, 'new')
    await settle(p, 300)
    await p.locator('.foldermenu .pill').click()
    await p.locator('.foldermenu .item', { hasText: 'New folder for this room' }).click()
    const rooms = async () => (await call('rooms')).length
    const had = await rooms()
    await box.fill('/set')
    await p.waitForSelector('.suggest')
    await p.keyboard.press('Enter')
    await settle(p, 400)
    assert.deepEqual([await rooms(), await p.locator('.composer textarea').count()], [had, 1])
    await app.evaluate((_, dir) => { global.lab.dialogs.push({ canceled: false, filePaths: [dir] }) }, dir)
    await box.fill('/set')
    await p.waitForSelector('.suggest')
    await p.keyboard.press('Enter')
    await landed(1)
    assert.match(await words(card.locator('header')), /^\d+ things? fits? this project/)
    // With Ctrl+Enter it starts in the background like any other message, and Home stays.
    await go(lab, 'new')
    await settle(p, 300)
    await p.locator('.foldermenu .pill').click()
    await p.locator('.foldermenu .item', { hasText: 'pier-shop-' + mode }).click()
    const all = await call('rooms')
    await box.fill('/setup')
    await p.waitForSelector('.suggest')
    await p.keyboard.press('Control+Enter')
    const made = await until('no room was made', async () => (await call('rooms')).find((r) => !all.some((x) => x.id === r.id)))
    await until('the card never came there', async () => (await call('room', made.id)).events.at(-1)?.setup)
    assert.deepEqual([await p.locator('.newroom .composer textarea').inputValue(), await p.locator('.setup').count()], ['', 0])
    // One of their own by this name is started as theirs.
    await p.locator('.foldermenu .pill').click()
    await p.locator('.foldermenu .item', { hasText: 'own-' + mode }).click()
    await box.fill('/setup')
    await until('their command is not listed', async () => (await p.locator('.suggest button').count()) && /Prepare the stage/.test(await words(p.locator('.suggest'))))
    for (let i = 0; i < 2; i++) await p.keyboard.press('Control+Enter')
    const theirs = await until('no room was made for theirs', async () => (await call('rooms')).find((r) => r.id !== made.id && !all.some((x) => x.id === r.id)))
    assert.match((await until('nothing was sent', async () => (await call('room', theirs.id)).events.find((e) => e.kind === 'you'))).text, /Prepare the stage\./)
    await call('room:stop', theirs.id)
    await p.locator('.foldermenu .pill').click()
    await p.locator('.foldermenu .item', { hasText: 'pier-shop-' + mode }).click()
    // Without an agent there is no room to be had, so it is not offered.
    const { disabled } = await call('settings')
    await call('settings:set', { disabled: (await call('agents')).map((a) => a.id) })
    await p.waitForSelector('.noagents')
    assert.equal(await p.getByRole('button', { name: 'Set up this project' }).count(), 0)
    await call('settings:set', { disabled })
    await p.getByRole('button', { name: 'Set up this project' }).waitFor()
    for (const t of await call('tools')) if (t.state !== 'off') await call('tools:set', t.id, { on: false })
    await call('flows:remove', flow.id)
  }
  assert.deepEqual(lab.errors, [])
}
