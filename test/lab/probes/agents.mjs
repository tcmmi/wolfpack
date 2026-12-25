// The Agents page from its emptiest to its fullest: nobody connected, then eight subscriptions with
// every state among them, three APIs and a local model; the sheet of one agent; adding a
// subscription from install to signed in; adding an API; and all of it by keyboard. Dark, light,
// 960 x 640 and one column. Nothing is installed and nobody signs in for real: the lab refuses
// both, and the tools are the stand-ins.
// node test/lab/probe.mjs test/lab/probes/agents.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fakeBins } from '../environment.mjs'
import { display, emit, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const H = 3600e3

// What the ledger counted for the APIs, so their compartments have a week to show, and a release
// that is newer than what the stand-in for Claude Code says it is.
export function seed({ data, write }) {
  const t = Date.now()
  const row = (agent, i, cost) => JSON.stringify({ at: t - i * 5 * H, room: 'exhibition', agent, usage: { v: 2, input: 21000 + i * 900, output: 1900, cached: 15000, cost } })
  const rows = [...Array.from({ length: 9 }, (_, i) => row('claude-api', i, 0.42 + i * 0.07)), ...Array.from({ length: 4 }, (_, i) => row('my-deepseek', i, 0.031))]
  const file = join(data, 'ledger.jsonl')
  write(file, readFileSync(file, 'utf8') + rows.join('\n') + '\n')
  write(join(data, 'tool-versions.json'), { claude: { at: t - 60e3, newest: '2.1.360' }, codex: { at: t - 60e3, newest: '1.0.0' } })
}

const claude = (dir, beside, who, tier) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'lab-' + who, subscriptionType: 'max', rateLimitTier: tier } }))
  writeFileSync(join(beside, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: who, organizationUuid: 'org-' + who, emailAddress: `${who}@northpier.studio` } }))
}
const codex = (dir, who, plan) => {
  mkdirSync(dir, { recursive: true })
  const claims = { email: `${who}@northpier.studio`, 'https://api.openai.com/auth': { chatgpt_plan_type: plan, chatgpt_user_id: who, chatgpt_account_id: 'acc-' + who } }
  writeFileSync(join(dir, 'auth.json'), JSON.stringify({ tokens: { access_token: 'lab', account_id: 'acc-' + who, id_token: `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s` } }))
}
const CONNECTORS = [
  { id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run {prompt}', output: 'text' },
  { id: 'my-deepseek', name: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
]

export default async function (lab) {
  const { page: p, size, temp, app } = lab
  p.setDefaultTimeout(8000)
  const call = (name, ...args) => p.evaluate(([n, a]) => window.lb.call(n, ...a), [name, args])
  const until = async (what, ok, ms = 12000) => { for (const t = Date.now(); ; await p.waitForTimeout(60)) { if (await ok()) return; assert.ok(Date.now() - t < ms, `waited in vain: ${what}`) } }
  const bin = join(temp, 'bin')
  const home = (await call('env')).home
  assert.match(home, /wolfpack-lab/, 'only ever the made up home')
  let mode = 'dark', rec = records(lab, 'peek/agents', mode)
  // A picture, with nothing in it outside the window or cut off inside its box.
  const shot = async (id, ms) => {
    await rec.shot(id, ms)
    const m = rec.log.shots[id]
    assert.deepEqual([m.bad, m.clips], [[], []], `${mode} ${id}: outside the window, or clipped`)
  }
  const clean = async (what, scope = '.page') => {
    await p.evaluate(axe + '\n;void 0')
    const bad = await p.evaluate((scope) => window.axe.run(document.querySelector(scope), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.failureSummary}`).slice(0, 3).join(' | ')}`)), scope)
    assert.deepEqual(bad, [], `${mode} ${what}`)
    const wide = await p.evaluate((scope) => [...document.querySelectorAll(`${scope} *`)].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0 && !e.closest('svg,canvas')).map((e) => `${e.className || e.tagName}: ${e.textContent.slice(0, 40)}`), scope)
    assert.deepEqual(wide, [], `${mode} ${what}: wider than its box`)
  }
  const sheet = p.locator('.agentsheet')
  const closed = (what) => until(`${what} does not close`, async () => !(await sheet.count()))
  const seat = (name) => p.locator('.tray article.seat', { has: p.locator('.cover', { hasText: name }) }).first()
  const plan = (name) => seat(name).locator('.seatplan b').innerText()
  const button = (name, exact = true) => sheet.getByRole('button', { name, exact })
  const tools = readdirSync(bin).filter((f) => /^(claude|codex|grok|gemini|agy)(\.cmd)?$/.test(f))
  const hide = (names, on) => { for (const f of tools.filter((f) => names.includes(f.replace(/\.cmd$/, '')))) { const [from, to] = on ? [f, f + '.off'] : [f + '.off', f]; if (existsSync(join(bin, from))) renameSync(join(bin, from), join(bin, to)) } }
  const all = ['claude', 'codex', 'grok', 'gemini', 'agy']

  // ── Nobody connected: no tool on this computer, no key, no local server.
  hide(all, true)
  await call('agents:refresh')
  for (mode of ['dark', 'light']) {
    rec = records(lab, 'peek/agents', mode)
    await size(1440, 900, 1)
    await display(lab, mode, 'agents')
    await settle(p, 500)
    assert.deepEqual(await p.locator('.tray.large .seat .headline').allInnerTexts(), ['Claude Code', 'Codex', 'Grok Build', 'Antigravity', 'Kimi Code', 'Devin', 'Qwen Code', 'Muse Code', 'Another tool'])
    assert.match(await p.locator('.agentspage').innerText(), /Sign in with a plan you already have[\s\S]*Add an API[\s\S]*No local model server was found/)
    await shot('01-empty')
    await clean('empty')
    await size(960, 640, 1)
    await shot('02-empty-small')
    await size(1440, 900, 1)
    // A tool in the tray leads straight to getting it: the makers' own line, to copy or to run.
    await p.locator('.seat.offer .cover', { hasText: 'Claude Code' }).click()
    await sheet.waitFor()
    assert.match(await sheet.innerText(), /Anthropic\s+Claude Code[\s\S]*Install\s+2\s*Sign in\s+3\s*Done[\s\S]*is not on this computer yet[\s\S]*(irm https:\/\/claude\.ai\/install\.ps1 \| iex|curl -fsSL https:\/\/claude\.ai\/install\.sh)/)
    await shot('03-empty-install', 300)
    await clean('install step', '.agentsheet')
    await button('Copy').click()
    await until('the line is not copied', async () => (await p.evaluate(() => navigator.clipboard.readText())).includes('claude.ai/install'))
    await p.keyboard.press('Escape')
    await closed('the install step')
  }
  hide(all, false)

  // ── The fullest case.
  claude(join(home, '.claude'), home, 'mara', 'default_claude_max_20x')
  codex(join(home, '.codex'), 'mara', 'plus')
  const agyKept = join(temp, 'agy.json')
  const signedInToGoogle = () => writeFileSync(agyKept, JSON.stringify({ email: 'mara@northpier.studio' }))
  signedInToGoogle()
  const work = await call('accounts:add', 'claude', 'Work')
  claude(work.dir, work.dir, 'work', 'default_claude_max_5x')
  const side = await call('accounts:add', 'codex', 'Side project')
  // A grok that is there and ends with an error whatever it is asked.
  renameSync(join(bin, 'grok.cmd'), join(bin, 'grok.cmd.kept'))
  writeFileSync(join(bin, 'grok.cmd'), '@exit /b 3\r\n')
  fakeBins(bin, ['opencode', 'devin'])
  // One local server that says what Ollama says, and what an API in OpenAI's form says.
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.url.startsWith('/v1/models')) return res.end(JSON.stringify({ data: [{ id: 'qwen3.5-coder' }, { id: 'gemma-3-27b' }, { id: 'nomic-embed-text' }] }))
    res.end(JSON.stringify(req.url.endsWith('/tags') ? { models: [{ name: 'gemma3:12b' }, { name: 'qwen3.5:9b' }, { name: 'nomic-embed-text' }] } : { version: '0.9.0' }))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const port = server.address().port
  await app.evaluate((_, port) => { global.lab.ports.push(port) }, port)
  try {
    await call('keys:set', 'anthropic', 'sk-ant-lab-0000000000000000')
    await call('keys:set', 'openrouter', 'sk-or-lab-0000000000000000')
    await call('settings:set', { disabled: ['gemini'], endpoints: { ollama: `http://127.0.0.1:${port}` }, models: { 'claude-api': 'claude-sonnet-5-5', 'my-opencode': 'opencode/quillwork-2-free' }, connectors: CONNECTORS })
    await call('agents:refresh')
    const at = Date.now()
    const w = (id, label, used, resets) => ({ id, label, used, resets: at + resets * H })
    const limits = {
      claude: { agent: 'claude', at, plan: 'Max 20x', windows: [w('5h', '5 hours', 0.38, 2.4), w('week', 'Week', 0.91, 61), w('week-fable', 'Week, Fable', 0.52, 61)], resets: { left: 1, until: at + 200 * H }, page: 'https://claude.ai/settings/usage' },
      'claude-work': { agent: 'claude-work', at, plan: 'Max 5x', windows: [w('5h', '5 hours', 0, 5), w('week', 'Week', 0.29, 110)] },
      codex: { agent: 'codex', at, plan: 'Plus', windows: [w('5h', '5 hours', 1, 1.6), w('week', 'Week', 0.56, 80)] },
      antigravity: { agent: 'antigravity', at, plan: 'Google AI Pro', windows: [w('day-gemini', 'Day, Gemini', 0.12, 9), w('day-claude+gpt', 'Day, Claude and GPT', 0.64, 9)] },
    }
    const base = await call('ledger')
    const ledger = { ...base, spent: { ...base.spent, codex: { until: at + 1.6 * H, reason: 'limit' } } }
    const rooms = (await call('rooms')).map((r) => (r.id === 'live' ? { ...r, busy: true, working: ['antigravity'] } : r))
    // What the providers and the rooms would report, which the lab has switched off.
    const full = async () => { await emit(lab, 'limits', limits); await emit(lab, 'ledger', ledger); await emit(lab, 'rooms', rooms); await settle(p, 250) }
    const fresh = async () => {
      for (const acc of (await call('settings')).accounts ?? []) if (![work.id, side.id].includes(acc.id)) await call('accounts:remove', acc.id)
      rmSync(join(side.dir, 'auth.json'), { force: true })
      signedInToGoogle()
      hide(['agy'], false)
      await call('settings:set', { connectors: CONNECTORS })
      await call('agents:refresh')
    }

    for (mode of ['dark', 'light']) {
      rec = records(lab, 'peek/agents', mode)
      await fresh()
      await size(1440, 900, 1)
      await display(lab, mode, 'agents')
      await full()
      const said = await p.locator('.tray.large article.seat').evaluateAll((l) => l.map((e) => [e.querySelector('.cover').innerText.replace(/\s+/g, ' '), e.querySelector('.standing').innerText.replace(/\s+/g, ' ')]))
      assert.deepEqual(said, [
        ['Anthropic Claude Code', 'Max 20x mara@northpier.studio'], ['Anthropic Claude Code Work', 'Max 5x work@northpier.studio'], ['OpenAI Codex', said[2][1]], ['OpenAI Codex Side project', 'Not signed in'],
        ['SpaceXSI Grok Build', 'Does not start, install it again, then check again'], ['Google Antigravity', 'Google AI Pro mara@northpier.studio Working'], ['Cognition Devin', 'On this PC Not signed in'], ['Cognition Devin Cloud', 'In Devin’s cloud, pull requests back Not signed in'], ['Anomaly OpenCode', 'Free models'], ['Google Gemini CLI', 'Paused'],
      ])
      // The same login in two places says where each works. A seat alone in the last row is one line, not a banner, and a button stands under the words above it.
      const geo = await p.locator('.tray.large article.seat').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(), btn = e.querySelector(':scope>.btn')?.getBoundingClientRect(), t = e.querySelector('.standing').getBoundingClientRect(); return { h: r.height, w: r.width, gap: btn && btn.top - t.bottom, side: btn && btn.left >= t.right } }))
      assert.ok(geo.at(-1).h < 90, `a lone last seat is one line, got ${geo.at(-1).h}px high`)
      assert.ok(geo.at(-1).side || geo.at(-1).gap === undefined, 'a lone seat keeps its button at the right')
      for (const g of geo.slice(0, -1).filter((g) => g.gap !== undefined && !g.side)) assert.ok(g.gap >= 8 && g.gap < 40, `Sign in sits under its text, ${g.gap}px`)
      // A reset after midnight is told with its weekday.
      assert.match(said[2][1], /Limit reached, back at (\w{3} )?\d/)
      // ... and how long is left, counting down while the page stands there.
      assert.match(said[2][1], /back in \d+h \d{2}m \d{2}s/)
      const before = (await seat(/Codex$/).locator('.standing').innerText()).match(/back in (\S+(?: \S+){0,2})/)?.[1]
      await p.waitForTimeout(1300)
      const after = (await seat(/Codex$/).locator('.standing').innerText()).match(/back in (\S+(?: \S+){0,2})/)?.[1]
      assert.ok(before && after && before !== after, `the countdown moves: ${before} -> ${after}`)
      // Ready has no badge and no word beside its plan; the two tightest windows stand under it.
      assert.equal((await seat(/^AnthropicClaude Code$/).innerText()).replace(/\s+/g, ' '), 'Anthropic Claude Code Max 20x mara@northpier.studio Week 9% left Week, Fable 48% left')
      assert.match(await seat('Antigravity').innerText(), /Working/)
      assert.deepEqual(await p.locator('.trayset').nth(1).locator('article.seat').evaluateAll((l) => l.map((e) => e.innerText.replace(/\s+/g, ' '))), ['Claude API Sonnet 5.5 $6.30 this week', 'OpenRouter Default model', 'DeepSeek deepseek-chat 12¢ this week'])
      assert.deepEqual(await p.locator('.trayset').nth(2).locator('article.seat').evaluateAll((l) => l.map((e) => e.innerText.replace(/\s+/g, ' '))), ['Ollama gemma3:12b 2 models'])
      await shot('04-full')
      await clean('full')
      await p.locator('.page').evaluate((el) => { el.scrollTop = el.scrollHeight })
      await shot('05-full-below')
      await p.locator('.page').evaluate((el) => { el.scrollTop = 0 })
      await size(1440, 1500, 1)
      await full()
      await shot('06-full-whole')
      await size(960, 640, 1)
      await full()
      await shot('07-full-small')
      await clean('full at 960')
      // The lab cannot make a window narrower than 900 px, so one column is the smallest window at twice the size.
      await size(960, 640, 2)
      await full()
      await shot('08-full-narrow')
      await clean('full, one column')
      await size(1440, 900, 1)
      await full()

      // ── The menu of one agent: what a right click on each kind of card offers.
      const menu = p.locator('.menu.ctx')
      const offered = () => menu.locator('[role=menuitem] b').allInnerTexts()
      const openMenu = async (name) => { await seat(name).scrollIntoViewIfNeeded(); await seat(name).click({ button: 'right' }); await menu.waitFor() }
      const shut = async () => { await p.keyboard.press('Escape'); await until('the menu does not close', async () => !(await menu.count())) }
      const pick = (label) => menu.locator('[role=menuitem]', { has: p.locator('b', { hasText: label }) }).click()
      for (const [name, head, items] of [
        [/^AnthropicClaude Code$/, 'Claude Code · leads new rooms', ['New room with Claude', 'Details', 'Pause', 'Use a free reset', 'Add another account']],
        [/Claude Code Work/, 'Claude Code, Work', ['New room with Claude Work', 'Lead new rooms', 'Details', 'Pause', 'Rename', 'Remove…']],
        [/Codex$/, 'Codex', ['Details', 'Pause', 'Clear the limit', 'Add another account']],
        [/Side project/, 'Codex, Side project', ['Details', 'Pause', 'Sign in', 'Rename', 'Remove…']],
        [/Grok Build/, 'Grok Build', ['Details']],
        [/Gemini CLI/, 'Gemini CLI', ['Details', 'Resume']],
        [/OpenCode/, 'OpenCode', ['New room with OpenCode', 'Lead new rooms', 'Details', 'Pause', 'Rename', 'Remove…']],
        [/Claude API/, 'Claude API', ['New room with Claude API', 'Lead new rooms', 'Details', 'Pause', 'Remove…']],
        [/Ollama/, 'Ollama', ['New room with Ollama', 'Lead new rooms', 'Details', 'Pause']],
      ]) {
        await openMenu(name)
        assert.deepEqual([await menu.locator('.menuhead').innerText(), await offered()], [head, items])
        await shut()
      }
      await openMenu(/Claude Code Work/)
      await shot('08b-menu', 250)
      await clean('menu of an account', '.menu.ctx')

      // Pause says so on the card and can be undone at once; Resume brings one back.
      const settingsNow = () => call('settings')
      const standingOf = (name) => seat(name).locator('.standing').innerText()
      await pick('Pause')
      await until('the pause does not show', async () => /Paused/.test(await standingOf(/Claude Code Work/)))
      assert.ok((await settingsNow()).disabled.includes(work.id))
      await p.locator('.toast .reportbtn', { hasText: 'Undo' }).click()
      await until('Undo does not resume it', async () => !(await settingsNow()).disabled.includes(work.id))
      await openMenu(/Gemini CLI/)
      await pick('Resume')
      await until('it is not resumed', async () => !(await settingsNow()).disabled.includes('gemini'))
      await call('settings:set', { disabled: ['gemini'] })
      // Lead new rooms puts it first in the default crew, and its menu says so.
      await full()
      await openMenu(/Claude Code Work/)
      await pick('Lead new rooms')
      await until('it does not lead', async () => (await settingsNow()).defaultCrew[0] === work.id)
      await openMenu(/Claude Code Work/)
      assert.equal(await menu.locator('.menuhead').innerText(), 'Claude Code, Work · leads new rooms')
      assert.ok(!(await offered()).includes('Lead new rooms'))
      await shut()
      await call('settings:set', { defaultCrew: [] })
      // Details opens its sheet, and closing that returns the keyboard to its card.
      await openMenu(/Claude Code Work/)
      await pick('Details')
      await sheet.waitFor()
      assert.equal(await sheet.getAttribute('data-agent'), work.id)
      await p.keyboard.press('Escape')
      await closed('the sheet from the menu')
      await until('focus does not come back to the card', async () => (await p.evaluate(() => document.activeElement?.closest('article')?.innerText ?? '')).includes('Work'))
      // Rename opens the sheet with the name ready to be typed.
      await openMenu(/Claude Code Work/)
      await pick('Rename')
      await until('the name does not take the keyboard', async () => (await p.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Name')
      assert.equal(await p.evaluate(() => document.activeElement.value), 'Work')
      await p.keyboard.press('Escape')
      await p.keyboard.press('Escape')
      await closed('renaming')
      // A new room with only this one in its crew.
      await openMenu(/Claude Code Work/)
      await pick('New room with Claude Work')
      await until('the new room does not take it alone', async () => (await p.locator('.composer .crewpill').allInnerTexts()).join() === 'Claude Work')
      await display(lab, mode, 'agents')
      await full()
      // Removing takes two presses.
      const spare = await call('accounts:add', 'claude', 'Spare')
      await call('agents:refresh'); await full()
      await openMenu(/Claude Code Spare/)
      await pick('Remove…')
      assert.equal((await offered()).at(-1), 'Yes, sign out and remove')
      assert.ok((await settingsNow()).accounts.some((x) => x.id === spare.id), 'one press removes nothing')
      await pick('Yes, sign out and remove')
      await until('it is not removed', async () => !(await settingsNow()).accounts.some((x) => x.id === spare.id))
      await until('its card stays', async () => !(await seat(/Claude Code Spare/).count()))
      // The button in the corner: hidden until the card is pointed at, and a second press closes.
      await full()
      const more = seat(/^AnthropicClaude Code$/).locator('.seatmore')
      const seen = () => more.evaluate((e) => getComputedStyle(e).opacity)
      await p.mouse.move(2, 2)
      await p.evaluate(() => document.activeElement?.blur())
      await until('the button shows unasked', async () => (await seen()) === '0')
      await seat(/^AnthropicClaude Code$/).hover()
      await until('the button does not show', async () => (await seen()) === '1')
      await more.click()
      await menu.waitFor()
      assert.equal(await more.getAttribute('aria-expanded'), 'true')
      await shot('08c-menu-button', 250)
      await more.click()
      await until('a second press does not close it', async () => !(await menu.count()))
      assert.equal(await more.getAttribute('aria-expanded'), 'false')

      // ── Devin and Devin Cloud share one login. Signed in, the cloud sheet has no Plan row, since it has no plan.
      const login = join(temp, 'roaming', 'devin', 'credentials.toml')
      mkdirSync(join(temp, 'roaming', 'devin'), { recursive: true })
      writeFileSync(login, 'token = "lab"\n')
      await call('agents:refresh'); await full()
      assert.match(await seat('Devin Cloud').locator('.standing').innerText(), /In Devin’s cloud, pull requests back$/)
      assert.match(await seat(/^CognitionDevin$/).locator('.standing').innerText(), /On this PC$/)
      await seat('Devin Cloud').locator('.cover').click()
      await sheet.waitFor()
      await settle(p, 400)
      assert.deepEqual(await sheet.locator('.kv > span').allInnerTexts().then((l) => l.filter((t) => /^(Plan|Works on)$/.test(t))), ['Works on'], 'Devin Cloud says where it works and has no plan row')
      await shot('09b-sheet-devin-cloud')
      await p.keyboard.press('Escape')
      await closed('the sheet of Devin Cloud')
      rmSync(login, { force: true })
      await call('agents:refresh'); await full()

      // ── The sheet of one agent.
      const look = async (name, id, more) => {
        await seat(name).locator('.cover').click()
        await sheet.waitFor()
        await settle(p, 500)
        if (more) await more()
        await shot(id)
        await clean(`sheet of ${name}`, '.agentsheet')
        await p.keyboard.press('Escape')
        await closed(`the sheet of ${name}`)
      }
      await look(/^AnthropicClaude Code$/, '09-sheet-claude', async () => {
        assert.match(await sheet.innerText(), /Max 20x[\s\S]*mara@northpier\.studio[\s\S]*5 hours[\s\S]*62% left[\s\S]*Week, Fable[\s\S]*1 free reset[\s\S]*Sign in again[\s\S]*1\.0\.0[\s\S]*2\.1\.360 is out/)
      })
      // While its update runs, the same line says so.
      await seat(/^AnthropicClaude Code$/).locator('.cover').click()
      await sheet.waitFor()
      await emit(lab, 'tools:update', { id: 'claude', state: 'running' })
      await until('the update does not show', async () => /Updating to 2\.1\.360/.test(await sheet.locator('.versionrow').innerText()))
      await sheet.locator('.versionrow').scrollIntoViewIfNeeded()
      await shot('10-sheet-updating', 200)
      await emit(lab, 'tools:update', { id: 'claude', state: 'failed', error: 'npm could not reach the registry' })
      await until('the failure does not show', async () => /The update did not work: npm could not reach the registry/.test(await sheet.innerText()))
      await p.keyboard.press('Escape')
      await closed('the sheet of Claude Code')
      await look(/Codex$/, '11-sheet-limit', async () => assert.match(await sheet.innerText(), /Limit reached[\s\S]*Back at[\s\S]*Clear the limit/))
      await look(/Grok Build/, '12-sheet-broken', async () => assert.match(await sheet.innerText(), /Does not start[\s\S]*but it does not start/))
      await look(/Antigravity/, '13-sheet-antigravity', async () => assert.equal(await sheet.getByRole('radio', { name: 'Google account' }).getAttribute('aria-checked'), 'true'))
      await look(/OpenCode/, '14-sheet-own-tool')
      await look(/Claude API/, '15-sheet-api')
      // "Add a model" is a row like the others, and its hint fits its field.
      await look(/Ollama/, '16-sheet-local', async () => {
        const add = sheet.locator('.kv', { hasText: 'Add a model' })
        assert.equal(await add.count(), 1)
        const input = add.getByRole('textbox', { name: 'Add a model' })
        assert.ok((await input.getAttribute('placeholder')).length < 28, 'a short placeholder')
        assert.ok(await input.evaluate((e) => e.getBoundingClientRect().width) > 150, 'a field wide enough to type in')
      })

      // ── Adding a subscription. Claude Code is signed in, so a further account gets a name first.
      await p.locator('.addaccount').click()
      await sheet.waitFor()
      assert.deepEqual(await sheet.locator('.seat').evaluateAll((l) => l.map((e) => e.innerText.replace(/\s+/g, ' '))), [
        'Anthropic Claude Code Add another account', 'OpenAI Codex Add another account', 'SpaceXSI Grok Build Not on this computer',
        'Google Antigravity Connected', 'Google Gemini CLI Connected', 'Moonshot AI Kimi Code Not on this computer', 'Cognition Devin Not signed in', 'Alibaba Cloud Qwen Code Not on this computer',
        'Meta Muse Code Not on this computer', 'Another tool Or a command of your own',
      ])
      await shot('17-add-pick', 300)
      await clean('tools to add', '.agentsheet')
      await sheet.locator('.cover', { hasText: 'Claude Code' }).click()
      await sheet.locator('.namefirst input').waitFor()
      assert.equal(await sheet.locator('.namefirst input').inputValue(), 'Account 3')
      await sheet.locator('.namefirst input').fill('Studio')
      assert.match(await sheet.innerText(), /The crew calls it Claude Studio, reachable as @claude-studio/)
      await shot('18-add-name', 200)
      await clean('name for an account', '.agentsheet')
      await button('Add and sign in').click()
      await until('the browser is not said to be open', async () => /Browser tab opened[\s\S]*Waiting for you to approve in the browser/.test(await sheet.innerText()))
      assert.equal(await sheet.locator('.signing [role=status]').getAttribute('aria-live'), 'polite')
      assert.ok(await sheet.getByLabel('The browser gave you a code instead? Paste it here.').count(), 'a field for a code')
      await shot('19-add-waiting', 150)
      await clean('waiting for the browser', '.agentsheet')
      await until('the stand-in does not sign in', async () => /Claude Code is ready/.test(await sheet.innerText()))
      assert.match(await sheet.locator('.finished').innerText(), /Claude Code, Studio\s+Pro/)
      await shot('20-add-done', 200)
      await clean('signed in', '.agentsheet')
      await button('Add another').click()
      await sheet.locator('.cover', { hasText: 'Antigravity' }).waitFor()
      await p.keyboard.press('Escape')
      await closed('the tools to add')
      await full()
      assert.equal(await plan('Studio'), 'Pro')

      // Sign in on a compartment starts at once. Closing while the browser waits lets it go on.
      await seat('Side project').getByRole('button', { name: 'Sign in' }).click()
      await until('the sign in does not start', async () => /Browser tab opened/.test(await sheet.innerText()))
      await p.keyboard.press('Escape')
      await closed('the sign in')
      assert.match(await seat('Side project').innerText(), /Waiting for you in the browser/)
      await until('the sign in does not go on', async () => (await seat('Side project').locator('.seatplan b').allInnerTexts())[0] === 'Ready')
      assert.ok((await call('settings')).accounts.some((a) => a.id === side.id), 'the account stays')

      // One that fails says why, and closing with nothing signed in takes the new account away.
      await app.evaluate(() => { process.env.FAKE_SIGNIN = 'quit' })
      await p.locator('.addaccount').click()
      await sheet.locator('.cover', { hasText: 'Codex' }).click()
      await sheet.locator('.namefirst input').fill('Gone')
      await button('Add and sign in').click()
      await until('the failure does not show', async () => /The sign in did not finish[\s\S]*Sign in was not finished/.test(await sheet.innerText()))
      assert.equal(await sheet.locator('.signing.failed').getAttribute('role'), 'alert')
      await shot('21-add-failed', 150)
      assert.ok((await call('settings')).accounts.some((a) => a.name === 'Gone'))
      await p.keyboard.press('Escape')
      await closed('the failed sign in')
      await until('the account that nobody signed in to stays', async () => !(await call('settings')).accounts.some((a) => a.name === 'Gone'))
      assert.match(await p.locator('.toast').innerText(), /Nobody signed in to Gone, so it was not kept/)

      // One that says nothing, as Devin does: after a while the card says so and offers a terminal,
      // and the login it writes later, while it runs on, still finishes the sign in.
      const go = join(temp, `signin-go-${mode}`)
      await app.evaluate((_, go) => { process.env.FAKE_SIGNIN = 'silent'; process.env.FAKE_SIGNIN_GO = go }, go)
      await p.locator('.addaccount').click()
      await sheet.locator('.cover', { hasText: 'Codex' }).click()
      await sheet.locator('.namefirst input').fill('Hush')
      await button('Add and sign in').click()
      await until('the starting card does not show', async () => /Starting Codex’s sign in/.test(await sheet.innerText()))
      await until('the silence is not said', async () => /Codex has not shown a sign in page yet[\s\S]*behind Wolfpack[\s\S]*sign in in a terminal instead/.test(await sheet.innerText()), 25000)
      assert.deepEqual(await sheet.locator('.signing .row button').allInnerTexts(), ['Use a terminal', 'Cancel sign in'])
      await shot('21b-add-silent', 150)
      await clean('a silent sign in', '.agentsheet')
      writeFileSync(go, 'x')
      await until('the late login does not count', async () => /Codex is ready/.test(await sheet.innerText()))
      await p.keyboard.press('Escape')
      await closed('the silent sign in')
      for (const acc of (await call('settings')).accounts.filter((a) => a.name === 'Hush')) await call('accounts:remove', acc.id)
      await app.evaluate(() => { delete process.env.FAKE_SIGNIN; delete process.env.FAKE_SIGNIN_GO })
      await full()

      // A tool that is not on this computer: its line, a refusal that is said, and on to the sign
      // in by itself once the tool is there.
      rmSync(agyKept, { force: true })
      hide(['agy'], true)
      await call('agents:refresh')
      await full()
      await until('the tray still shows Antigravity', async () => !(await seat('Antigravity').count()))
      await p.locator('.addaccount').click()
      await sheet.locator('.cover', { hasText: 'Antigravity' }).click()
      await until('the install line is not shown', async () => /Install runs this line from Google/.test(await sheet.innerText()))
      await button('Install').click()
      await until('the refusal is not said', async () => /The terminal did not open: Unavailable in the offline test lab/.test(await sheet.innerText()))
      assert.ok((await app.evaluate(() => global.lab.blocked)).includes('agents:install'), 'nothing is installed in the lab')
      hide(['agy'], false)
      await until('it does not go on by itself', async () => /Sign in to Antigravity/.test(await sheet.locator('.toolstep').innerText()))
      assert.deepEqual(await sheet.locator('.stepper li').evaluateAll((l) => l.map((e) => [e.innerText.replace(/\s+/g, ' ').trim(), e.getAttribute('aria-current')])), [['Install (done)', null], ['2 Sign in', 'step'], ['3 Done', null]])
      await shot('22-add-signin', 200)
      await clean('sign in step', '.agentsheet')
      await button('Sign in').click()
      await until('Google is not signed in to', async () => /Antigravity is ready[\s\S]*mara@northpier\.studio/.test(await sheet.innerText()))
      await button('Done').click()
      await closed('the done step')
      await full()

      // Another tool: what is on this computer is one press away, and a command of one's own is tried first.
      fakeBins(bin, ['crush'])
      await p.locator('.addaccount').click()
      await sheet.locator('.cover', { hasText: 'Another tool' }).click()
      await until('the tools are not looked for', async () => /Crush\s+Charm\s+On this computer/.test(await sheet.innerText()))
      assert.match(await sheet.innerText(), /OpenCode\s+Anomaly\s+In your agents[\s\S]*Qoder\s+Alibaba\s+Not installed[\s\S]*runs with your permissions/)
      await shot('23-add-other', 200)
      await clean('other tools', '.agentsheet')
      await button('Add Crush').click()
      await until('Crush is not added', async () => (await call('settings')).connectors.some((c) => c.command === 'crush'))
      await sheet.getByLabel('Name').fill('Notes')
      await sheet.getByLabel('Command').fill('a-command-that-is-not-here')
      await button('Add').click()
      await until('a missing command is not said', async () => /a-command-that-is-not-here was not found on this computer/.test(await sheet.locator('[role=alert]').innerText()))
      assert.ok(!(await call('settings')).connectors.some((c) => c.name === 'Notes'), 'what does not start is not added')
      await p.keyboard.press('Escape')
      await closed('the other tools')
      assert.equal(await plan('Crush'), 'Your own tool')

      // ── Adding an API: whose key, then the key, tried before it is saved.
      await p.locator('.addapi').click()
      await sheet.waitFor()
      assert.deepEqual(await sheet.locator('.provider').evaluateAll((l) => l.map((e) => e.innerText.replace(/\s+/g, ' ').trim())), ['Anthropic Connected', 'OpenAI', 'Google', 'SpaceXSI (xAI)', 'OpenRouter Connected', 'DeepSeek Connected', 'Mistral AI', 'Groq', 'Moonshot AI', 'Alibaba Cloud', 'Together AI', 'Fireworks AI', 'Cerebras', 'NVIDIA', 'DeepInfra', 'Perplexity', 'A server I run', 'Another address'])
      await shot('24-api-pick', 300)
      await clean('makers of APIs', '.agentsheet')
      await sheet.locator('.provider', { hasText: 'Groq' }).click()
      await sheet.getByLabel('API key').fill('gsk_lab_0000000000000000')
      await button('More settings').click()
      assert.equal(await sheet.locator('.labelled').count(), 0, 'the add form has no field style of its own')
      assert.ok(await sheet.locator('.kv').count() >= 1, 'the add form uses the sheet\'s rows')
      await shot('25-api-key', 200)
      await clean('key of an API', '.agentsheet')
      await button('Test and add').click()
      await until('a key that cannot be tried is not said', async () => /Not saved: /.test(await sheet.locator('.foot [role=alert]').innerText()))
      assert.ok(!(await call('settings')).connectors.some((c) => /groq/.test(c.base)), 'nothing is saved before the maker answers')
      assert.equal(await sheet.getByLabel('API key').inputValue(), 'gsk_lab_0000000000000000', 'what was typed stays')
      await shot('26-api-refused', 150)
      await button('All makers').click()
      await sheet.locator('.provider', { hasText: 'A server I run' }).click()
      await sheet.getByLabel('Address').fill(`http://127.0.0.1:${port}/v1`)
      await button('Test and add').click()
      await until('the server is not asked', async () => /Connected, 2 models\. Pick a model, then add\./.test(await sheet.locator('.foot').innerText()))
      await sheet.getByRole('combobox', { name: 'Model' }).click()
      await sheet.getByRole('option', { name: 'qwen3.5-coder' }).click()
      await shot('27-api-model', 150)
      await button('Add').click()
      await closed('the API sheet')
      const mine = (await call('settings')).connectors.find((c) => c.id === 'my-server')
      assert.deepEqual(mine, { id: 'my-server', name: 'My server', kind: 'openai', base: `http://127.0.0.1:${port}/v1`, model: 'qwen3.5-coder' })
      await until('the server has no compartment', async () => (await seat('My server').count()) === 1)
      await look(/My server/, '28-sheet-connector', async () => {
        await until('its models are not listed', async () => {
          const model = sheet.getByRole('combobox', { name: 'Model' })
          if (!(await model.count())) return false
          await model.click()
          const n = await sheet.getByRole('option').count()
          await model.press('Escape')
          return n >= 3
        })
        assert.match(await sheet.innerText(), /Address[\s\S]*API key[\s\S]*Extra headers[\s\S]*Model/)
        // The key and the headers are saved together with one button.
        assert.deepEqual(await sheet.getByRole('button', { name: /^Save/ }).allInnerTexts(), ['Save'])
        await sheet.getByRole('textbox', { name: 'API key' }).fill('sk-lab-connector-0000000000')
        await sheet.getByRole('textbox', { name: 'Extra headers' }).fill('x-plan: go')
        await sheet.getByRole('button', { name: 'Save', exact: true }).click()
        await until('key and headers are not kept', async () => { const k = await call('keys'); return !!k['conn:my-server'] && !!k['conn:my-server:headers'] })
        await until('the saving is not said', async () => /Key and headers saved/.test(await p.locator('.toast').allInnerTexts().then((t) => t.join(' '))))
      })
      await p.locator('.page').evaluate((el) => { el.scrollTop = 0 })
    }

    // ── All of it by keyboard: the order, a ring on each, Escape, and focus back where it was.
    mode = 'dark'
    rec = records(lab, 'peek/agents', mode)
    await fresh()
    await display(lab, mode, 'agents')
    await full()
    const where = () => p.evaluate(() => {
      const e = document.activeElement
      if (!e || e === document.body) return null
      const ring = (pseudo) => { const s = getComputedStyle(e, pseudo); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 }
      const field = e.matches('input,select,textarea,[role=combobox]') && /inset/.test(getComputedStyle(e).boxShadow)
      return { name: (e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').trim(), ring: ring() || ring('::after') || field, page: !!e.closest('.agentspage') && !e.closest('.scrim'), dialog: !!e.closest('[role=dialog]') }
    })
    await p.locator('.agentspage h1').click()
    const order = []
    for (let n = 0; n < 40; n++) {
      await p.keyboard.press('Tab')
      const now = await where()
      if (!now?.page) break
      assert.ok(now.ring, `no ring on ${now.name}`)
      order.push(now.name)
    }
    const card = (name, button, short = name.replace(/^\S+ /, '')) => [name, ...(button ? ['Sign in'] : []), `Actions for ${short}`]
    assert.deepEqual(order, [
      'Check again', 'Add account', ...card('Anthropic Claude Code'), ...card('Anthropic Claude Code Work', false, 'Claude Code, Work'), ...card('OpenAI Codex'), ...card('OpenAI Codex Side project', true, 'Codex, Side project'),
      ...card('SpaceXSI Grok Build'), ...card('Google Antigravity'), ...card('Cognition Devin', true), ...card('Cognition Devin Cloud', true), ...card('Anomaly OpenCode'), ...card('Google Gemini CLI'),
      'Add an API', ...card('Claude API', false, 'Claude API'), ...card('OpenRouter', false, 'OpenRouter'), ...card('DeepSeek', false, 'DeepSeek'), ...card('Ollama', false, 'Ollama'),
    ])
    const tabTo = async (name) => { await p.locator('.agentspage h1').click(); for (let n = 0; n < 40; n++) { await p.keyboard.press('Tab'); if ((await where())?.name === name) return } assert.fail(`Tab never reaches ${name}`) }
    // A compartment: Enter opens its sheet, Tab stays inside it, Escape closes it, and focus is back.
    await tabTo('Anthropic Claude Code')
    await shot('29-focus-seat', 150)
    await p.keyboard.press('Enter')
    await sheet.waitFor()
    const inside = []
    for (let n = 0; n < 14; n++) { await p.keyboard.press('Tab'); const now = await where(); assert.ok(now?.dialog, 'Tab left the sheet'); assert.ok(now.ring, `no ring on ${now.name} in the sheet`); inside.push(now.name) }
    assert.equal(inside[0], 'Close')
    for (const name of ['Sign in again', 'add another one', 'Model', 'Daily budget in US dollars', 'Pause']) assert.ok(inside.includes(name), `${name} is not reached: ${inside.join(' / ')}`)
    assert.ok(inside.indexOf('Close', 1) > 0, `the sheet does not go round: ${inside.join(' / ')}`)
    await shot('30-focus-sheet', 150)
    await p.keyboard.press('Escape')
    await closed('the sheet')
    await until('focus does not come back', async () => (await where())?.name === 'Anthropic Claude Code')
    // The menu from the keyboard: Shift F10 on a card, and the button that follows it in Tab order.
    const menu = p.locator('.menu.ctx')
    await p.keyboard.press('Shift+F10')
    await menu.waitFor()
    assert.match((await where()).name, /^New room with Claude /)
    await p.keyboard.press('ArrowDown')
    assert.match((await where()).name, /^Details /)
    assert.ok((await where()).ring, 'no ring in the menu')
    await p.keyboard.press('Escape')
    await until('focus does not come back from the menu', async () => (await where())?.name === 'Anthropic Claude Code')
    await p.keyboard.press('Tab')
    assert.equal((await where()).name, 'Actions for Claude Code')
    await p.keyboard.press('Enter')
    await menu.waitFor()
    await shot('31-menu-keys', 200)
    await p.keyboard.press('Escape')
    await until('focus does not come back to the button', async () => (await where())?.name === 'Actions for Claude Code')
    // Adding a subscription, down to a tool and out again.
    await tabTo('Add account')
    await p.keyboard.press('Enter')
    await sheet.waitFor()
    await p.keyboard.press('Tab'); await p.keyboard.press('Tab')
    assert.equal((await where()).name, 'Anthropic Claude Code')
    await p.keyboard.press('Enter')
    await until('the name does not take the keyboard', async () => (await p.evaluate(() => document.activeElement?.tagName)) === 'INPUT')
    await p.keyboard.press('Escape')
    await closed('adding')
    await until('focus does not come back', async () => (await where())?.name === 'Add account')
    assert.equal((await call('settings')).accounts.length, 2, 'looking at a name makes no account')
    // Adding an API the same way.
    await tabTo('Add an API')
    await p.keyboard.press('Enter')
    await sheet.waitFor()
    await p.keyboard.press('Tab'); await p.keyboard.press('Tab')
    assert.equal((await where()).name, 'Anthropic Connected')
    await p.keyboard.press('Enter')
    await until('the key does not take the keyboard', async () => (await p.evaluate(() => document.activeElement?.type)) === 'password')
    await p.keyboard.press('Escape')
    await closed('the API sheet')
    await until('focus does not come back', async () => (await where())?.name === 'Add an API')
  } finally { server.close() }
  assert.deepEqual(lab.errors, [])
  console.log('agents: ok')
}
