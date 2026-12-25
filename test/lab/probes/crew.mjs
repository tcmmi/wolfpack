// One agent asking another in the real window: what a crewmate ran shows and counts, a stand-in is
// named, and a reply stopped partway keeps the help it already had.
// node test/lab/probe.mjs test/lab/probes/crew.mjs
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeBins } from '../environment.mjs'
import { display, go, records, settle } from '../navigate.mjs'

export default async function (lab) {
  const { page: p, size } = lab
  p.setDefaultTimeout(8000)
  const t = Date.now()
  writeFileSync(join(lab.rooms, 'hands.jsonl'), [
    { kind: 'you', text: 'Is the entrance step-free?' },
    { kind: 'hands', from: 'claude', to: 'my-opencode', via: 'tool', ask: 'Check the access notes.', answer: 'I will read the notes first.', acts: [], error: 'The provider closed the connection', inside: { turn: 'h', mark: 20 } },
    { kind: 'say', who: 'claude', text: 'I asked for a check. It broke off, so the entrance is unchecked.', acts: [], turn: 'h' },
  ].map((e, i) => JSON.stringify({ id: 'x' + i, at: t - 9e5 + i * 1000, ...e })).join('\n') + '\n')
  const call = (...a) => p.evaluate((a) => window.lb.call(...a), a)
  fakeBins(join(lab.temp, 'bin'), ['opencode'])
  await call('settings:set', { connectors: [{ id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run --auto -m {model}', output: 'text' }] })
  const agents = await call('agents:refresh')
  assert.ok(agents.find((a) => a.id === 'my-opencode')?.ready, 'OpenCode is ready')
  const heard = () => readFileSync(join(lab.temp, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.got !== undefined).map((c) => c.got)
  const until = async (what, ok) => {
    const start = Date.now()
    for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - start < 20000, what); await new Promise((r) => setTimeout(r, 40)) }
  }
  for (const mode of ['dark', 'light']) {
    await size(1440, 900, 1)
    await display(lab, mode)
    const { shot } = records(lab, 'peek/crew', mode)
    const room = async (name, crew, text) => {
      const m = await call('room:create', { name, crew, workspace: lab.work })
      await go(lab, 'room:' + m.id)
      await call('room:send', m.id, text, 'full', false)
      return m.id
    }
    const data = (id) => call('room', id)
    const done = (id) => until('the room never settled', async () => { const d = await data(id); return !d.live.turns.length && d.events.some((e) => e.kind === 'say') && d })

    const a = await room('Do the tests pass', ['claude', 'my-opencode'], 'Consult my-opencode: do the tests pass?')
    await done(a)
    await settle(p, 400)
    await shot('1-opencode')
    assert.match(await p.innerText('.room'), /217 tests pass/)
    assert.match(await p.innerText('.exchange .did'), /^\s*Ran\s+npm test/, 'what OpenCode ran shows like anybody else\'s command')
    await shot('2-opencode-steps')
    const lines = await p.$$eval('.receipt', (els) => els.map((e) => ({ text: e.innerText.replace(/\s+/g, ' '), amount: e.querySelector('.amount').getClientRects()[0].height })))
    assert.ok(lines.some((l) => /OpenCode/.test(l.text)) && lines.every((l) => l.amount < 20), 'one line each: ' + JSON.stringify(lines))
    assert.equal(await p.locator('.cclock').count(), 0, 'no countdown for a cache nobody gave a time for')

    const b = await room('Second opinion', ['claude', 'codex', 'grok'], 'Consult codex: name the weakest points')
    await done(b)
    await settle(p, 400)
    await shot('3-stand-in')
    assert.match(heard().at(-1), /^\[Codex .*, so Grok answered instead\.\]/)

    const c = await room('Stopped partway', ['claude', 'grok'], 'Consult grok: name the weakest points')
    await until('the help never came', async () => (await data(c)).live.turns.some((t) => t.who === 'claude' && t.acts.length))
    await call('room:stop', c)
    await done(c)
    await settle(p, 400)
    await shot('4-stopped')
    const order = await p.evaluate(() => { const t = document.querySelector('.room').innerText; return [t.indexOf('I built the island'), t.indexOf('212 posts')] })
    assert.ok(order[0] >= 0 && order[0] < order[1], 'the help stands after the words that asked for it: ' + order)
    await size(900, 620, 1.8)
    await settle(p, 300)
    await shot('5-stopped-narrow')
    await size(1440, 900, 1)
    await go(lab, 'room:hands')
    await settle(p, 300)
    await shot('6-broke-off')
    assert.match(await p.innerText('.hands'), /I will read the notes first\.\s+Broke off: The provider closed the connection/)
  }
  assert.deepEqual(lab.errors, [])
  console.log('crew ok')
}
