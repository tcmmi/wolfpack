// The login of the terminal added again as an account, for Claude Code and Codex, beside a real
// second one: each login shows once in Usage, the crew menu and Settings, and Agents says why.
// node test/lab/probe.mjs test/lab/probes/twins.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { display, emit, go, records, settle } from '../navigate.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const claude = (dir, beside, id) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'lab-' + dir, subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x' } }))
  writeFileSync(join(beside, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: id, organizationUuid: 'org-' + id, emailAddress: `${id}@example.com` } }))
}
const codex = (dir, id) => {
  mkdirSync(dir, { recursive: true })
  const claims = { email: `${id}@example.com`, 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus', chatgpt_user_id: id, chatgpt_account_id: 'acc-' + id } }
  writeFileSync(join(dir, 'auth.json'), JSON.stringify({ tokens: { access_token: 'lab', account_id: 'acc-' + id, id_token: `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s` } }))
}

export default async function (lab) {
  const { page: p, size } = lab
  const call = (name, ...args) => p.evaluate(([n, ...a]) => window.lb.call(n, ...a), [name, ...args])
  // Opens the sheet of an agent by the last words of its compartment.
  const sheet = async (name) => { await p.locator('.seat .cover').filter({ hasText: new RegExp(`${name}$`) }).first().click(); await p.locator('.agentsheet').waitFor(); await settle(p, 300) }
  await size(1440, 1100, 1)
  await display(lab, 'dark', 'agents')
  const home = (await call('env')).home
  assert.match(home, /wolfpack-lab/, 'only ever the made up home')
  claude(join(home, '.claude'), home, 'me')
  codex(join(home, '.codex'), 'me')
  const main = await call('accounts:add', 'claude', 'Main'), alt = await call('accounts:add', 'claude', 'alt'), other = await call('accounts:add', 'codex', 'Main')
  claude(main.dir, main.dir, 'me'); claude(alt.dir, alt.dir, 'alt'); codex(other.dir, 'me')
  await call('agents:refresh')
  const ids = (await call('agents')).map((a) => a.id)
  assert.deepEqual(ids.filter((i) => /^(claude|codex)(-(?!api)|$)/.test(i)), ['claude', 'codex', 'claude-alt'])
  // A room made while they still counted as two.
  await call('room:crew', 'exhibition', ['claude', 'claude-main', 'codex', 'codex-main', 'grok'])

  for (const mode of ['dark', 'light']) {
    const { shot } = records(lab, 'peek/twins', mode)
    const clean = async (what) => {
      await p.evaluate(axe)
      const bad = await p.evaluate(() => window.axe.run(document.querySelector('.page'), { resultTypes: ['violations'] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).slice(0, 3).join(' | ')}`)))
      assert.deepEqual(bad, [], `${mode} ${what}`)
    }
    await display(lab, mode)
    await go(lab, 'usage')
    const at = Date.now(), w = (used, week) => [{ id: '5h', label: '5 hours', used, resets: at + 3 * 3600e3 }, { id: 'week', label: 'Week', used: week, resets: at + 90 * 3600e3 }]
    await emit(lab, 'limits', { claude: { agent: 'claude', at, plan: 'Max 5x', windows: w(0.13, 0.02) }, codex: { agent: 'codex', at, plan: 'Plus', windows: w(0.01, 0.71) }, 'claude-alt': { agent: 'claude-alt', at, plan: 'Pro', windows: w(0, 0) } })
    const base = await call('ledger')
    await emit(lab, 'ledger', { ...base, spent: { ...base.spent, codex: { until: Date.now() + 2.4 * 3600e3, reason: 'limit' } } })
    await settle(p, 200)
    const names = await p.locator('.allowance .grow>b').allInnerTexts()
    assert.deepEqual(names.filter((n) => /Claude|Codex/.test(n)), ['Claude Code', 'Claude Code · alt', 'Codex'])
    await shot('usage'); await clean('usage')

    await go(lab, 'agents')
    // Each login has one compartment, and its sheet says which account is the same one.
    const seats = await p.locator('.seat .cover').allInnerTexts()
    assert.deepEqual(seats.map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => /Claude Code|Codex/.test(x)), ['Anthropic Claude Code', 'Anthropic Claude Code alt', 'OpenAI Codex'])
    await shot('agents'); await clean('agents')
    for (const [name, line] of [['Claude Code', 'Main is the same login as Claude Code (me@example.com), so it counts as one agent and is shown once.'], ['Codex', 'Main is the same login as Codex (me@example.com), so it counts as one agent and is shown once.']]) {
      await sheet(name)
      assert.deepEqual(await p.locator('.twin p').allInnerTexts(), [line])
      await shot(`sheet-${name}`); await p.keyboard.press('Escape'); await settle(p, 200)
    }

    await go(lab, 'room:exhibition')
    // An agent out on a limit counts down to when it is back, in the panel and in the crew menu.
    assert.match(await p.locator('.panel').innerText(), /Back in \d+h \d{2}m \d{2}s · \d{2}:\d{2}/)
    const crew = await p.locator('.crew:is([data-tip],[title]:not([title=""]))').evaluateAll((l) => l.map((e) => e.dataset.tip || e.title))
    assert.deepEqual(crew, ['Claude Code', 'Codex', 'Grok Build'])
    await p.locator(':is([aria-label="Agents in this room"],[title="Agents in this room"],[data-tip="Agents in this room"])').first().click(); await settle(p, 200)
    // The menu marks who leads with the word Main as well, so the names are read, not the word.
    const listed = await p.locator('.crewrow').allInnerTexts()
    assert.match(listed.find((x) => /Codex/.test(x)) ?? '', /Back in \d+h \d{2}m \d{2}s · \d{2}:\d{2}/, listed.join(' / '))
    await p.waitForTimeout(1300)
    const counted = await p.locator('.crewrow').allInnerTexts()
    assert.notEqual(counted.find((x) => /Codex/.test(x)), listed.find((x) => /Codex/.test(x)), 'the crew menu countdown moves')
    assert.equal(listed.filter((x) => /Claude|Codex/.test(x)).length, 3, listed.join(' / '))
    assert.ok(!listed.some((x) => /(Claude|Codex)( Code)?( ·)? Main/.test(x)), listed.join(' / '))
    await shot('room'); await p.keyboard.press('Escape')
  }
  await size(620, 900, 1); await go(lab, 'agents'); await sheet('Claude Code')
  const { shot } = records(lab, 'peek/twins', 'light')
  await shot('agents-620'); await p.keyboard.press('Escape')
  await size(1440, 1100, 1)

  // Removing the copy leaves the login where it was.
  await go(lab, 'agents')
  await sheet('Claude Code')
  const line = p.locator('.twin')
  await line.getByRole('button', { name: 'Remove' }).click(); await line.getByRole('button', { name: 'Remove it' }).click()
  await line.waitFor({ state: 'detached' })
  await p.keyboard.press('Escape'); await settle(p, 200)
  assert.ok((await call('agents')).find((a) => a.id === 'claude').ready)
  // Signed in elsewhere, the other is an agent of its own again.
  codex(other.dir, 'someone'); await call('agents:refresh'); await settle(p, 300)
  await sheet('Codex')
  assert.equal(await p.locator('.twin').count(), 0)
  await p.keyboard.press('Escape')
  assert.ok((await call('agents')).some((a) => a.id === 'codex-main' && a.ready))
  console.log('twins: ok')
}
