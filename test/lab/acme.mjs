// The rooms in the pictures of the GitHub page: one made-up team that builds the site of a company
// called Acme and puts on a hackathon, Build Night. The home folder is the lab's own, so a path
// reads ~/acme-site, and nothing in a picture comes from the computer it is made on.
import { copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fixture, root } from './isolated.mjs'
import { nextRun } from '../../shared/flow.ts'

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR
const lines = (list) => list.map((o) => JSON.stringify(o)).join('\n') + '\n'
const usage = (input, output, cost, kept = 0.4) => ({ v: 2, input, output, cost, cached: Math.round(input * 2.4), written: Math.round(input * 0.21), saved: 0.021, gross: 0.028, kept: Math.round(kept * 5200), cut: 640, spared: 0.017, trimmed: 0.004, warmed: 0.006, ttl: 3600 })
const you = (text, extra) => ({ kind: 'you', text, ...extra })
const say = (who, text, extra) => ({ kind: 'say', who, text, acts: [], ms: 21400, ...extra })
const cmd = (command, out, exit = 0) => ({ t: 'cmd', command, out, exit })
const edit = (path, change = 'updated') => ({ t: 'edit', path, change })
const read = (detail) => ({ t: 'tool', name: 'Read', detail, ok: true })

const POSTS = [
  '773 posts',
  "@mira.codes · One night beats a whole weekend. I can't give up two days anymore. · 2.4k",
  "@jonasbuilds · Real prizes or I'm not coming. Stickers don't pay rent. · 1.9k",
  "@tobi_ships · The best ones I've been to had teams set a week before. · 1.6k",
  '@devnoor · Ship one thing in one night, demo it, go home. That’s the format. · 1.2k',
].join('\n')
const PASSED = '✓ locks the button while a payment is open\n✓ sends the same key when it tries again\n✓ charges once for a double click\n\n42 passed'
const HELD = { kind: 'decide', text: 'Send 2.4.0 to npm now?', question: { who: 'claude', details: ['The notes and the tag are ready', 'Build Night traffic is over by then', undefined] }, options: ['Publish now', 'Wait until Monday', 'Show me the notes'].map((label) => ({ label, action: { type: 'accept' } })) }

export function acme({ scale = 2, agents = ['claude', 'codex', 'grok', 'gemini', 'agy'], crew = ['claude', 'codex', 'grok'], settings = {}, script } = {}) {
  const f = fixture({ agents, scale, script, settings: { route: 'order', defaultCrew: crew, budgets: { claude: 18, codex: 12 }, ...settings } })
  const { data, rooms, write, env } = f
  write(env.FAKE_AGY, { email: 'team@acme.example' })
  const site = f.work = f.env.LB_WORKSPACE = f.dir('home', 'acme-site')
  const put = (path, text) => write(join(site, path), text)
  put('package.json', { name: 'acme-site', version: '2.4.0', private: true, scripts: { dev: 'vite', test: 'vitest run', build: 'vite build' } })
  put('index.html', '<h1>Acme</h1>\n')
  put('README.md', '# Acme\nThe site and the shop.\n')
  put('src/checkout.ts', "export async function pay(cart: Cart) {\n  return post('/api/pay', cart)\n}\n")
  put('src/checkout.test.ts', "test('charges once for a double click', async () => {})\n")
  put('src/api/limit.ts', 'export const PER_MINUTE = 60\n')
  put('events/build-night.html', '<img src="build-night.png" alt="Build Night">\n<h1>Build Night</h1>\n<p>One night. Real prizes. Stockholm, 29 November.</p>\n')
  copyFileSync(join(root, 'test/fixtures/showcase-banner.png'), join(site, 'events', 'build-night.png'))
  const banner = join(site, 'events', 'build-night.png')
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Acme', '-c', 'user.email=team@acme.example', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: site, stdio: 'ignore', windowsHide: true })
  git('init', '-b', 'main'); git('add', '-A'); git('commit', '-m', 'Acme site')
  put('src/checkout.ts', "let open: Promise<Receipt> | null = null\n\n// One payment at a time, and the same key when it is tried again.\nexport async function pay(cart: Cart) {\n  open ??= post('/api/pay', cart, { key: keyOf(cart) }).finally(() => { open = null })\n  return open\n}\n")

  const now = Date.now(), metas = [], seen = {}
  const room = (id, name, ago, events, extra = {}) => {
    const at = now - ago
    // Everyone in the crew has read what the room remembers.
    const read = Object.fromEntries((extra.blocks ?? []).map((b) => [b.id, b.v]))
    metas.push({ id, name, workspace: site, created: at - HOUR, updated: at, crew, blocks: [], saved: { full: 61240, sent: 22870 }, sessions: {}, seen: Object.fromEntries(crew.map((a) => [a, read])), heard: {}, looked: now, ...extra })
    write(join(rooms, id + '.jsonl'), lines(events.map((e, i) => ({ id: 'e' + (i + 1), at: at - 40e3 * (events.length - i), ...e }))))
    seen[id] = events
  }
  const block = (id, title, text, v = 1) => ({ id, title, text, v, at: now - HOUR })

  // The whole story in one room: who leads, who helps, and the end of it proved.
  room('launch', 'Build Night launch', 2 * MIN, [
    you('Our hackathon Build Night is in three weeks. Find out what people on X want from hackathons, write the announcement, design the banner and put up the event page.'),
    { kind: 'hands', from: 'claude', to: 'grok', ask: 'What do developers on X say makes a hackathon worth going to?', answer: 'Three things come up most: one night instead of a weekend (338 posts), real prizes over swag (271), and teams formed before the night (164).', acts: [cmd('x-search "hackathon" --since 30d --top', POSTS)], ms: 41200, usage: usage(9100, 420, 0.03) },
    say('claude', 'Grok found three clear wants: one night, real prizes, teams set in advance. The announcement leads with all three. Codex, the banner first.', { usage: usage(18600, 640, 0.06) }),
    { kind: 'image', by: 'codex', for: 'claude', prompt: 'Build Night banner: chrome BUILD N1GHT on black, glossy pixel objects', path: banner, size: '1536x1024' },
    say('claude', 'The announcement, built on what Grok found:\n\n**"One night. Real prizes. Teams set before you arrive. Build Night, Stockholm, 29 November."**', { usage: usage(21400, 510, 0.05) }),
    { kind: 'hands', from: 'claude', to: 'codex', ask: 'Build events/build-night.html with the banner and the announcement, then run the tests.', answer: 'events/build-night.html is up with the banner and the announcement. All 18 tests pass.', acts: [edit('events/build-night.html', 'added'), cmd('npm test', '✓ event page renders\n✓ banner loads\n\n18 passed')], ms: 63800, usage: usage(24100, 1240, 0.09) },
    say('claude', 'Build Night is ready to announce. The event page is up with the banner and the announcement, and its tests pass.\n- [x] What people want, from X\n- [x] Announcement\n- [x] Banner\n- [x] Event page', { usage: usage(26800, 390, 0.04), proof: [{ ok: true, claim: 'the tests pass', command: 'npm test', text: 'Passed after the last edit' }] }),
  ], { pinned: true, blocks: [block('brief', 'Brief', 'Announce Build Night: what people want, the text, the banner and the event page.'), block('decisions', 'Decisions', 'Lead with one night, real prizes and teams set in advance.', 2)] })

  // A claim nobody had checked. Wolfpack runs the tests, they fail, and a crewmate puts it right.
  room('proof', 'Double charge at checkout', 14 * MIN, [
    you('A customer paid twice on Friday. Find out why and fix it.'),
    say('claude', 'The pay button waits now. All tests pass.', { ms: 94300, usage: usage(31200, 1830, 0.14), proof: [{ ok: false, claim: 'the tests pass', text: 'No test run after the last edit' }] }),
    { kind: 'decide', text: 'Claude says the tests pass, but no test ran after the last edit.', check: 'the tests pass', options: [{ label: 'Ask Codex to check', action: { type: 'ask', who: 'codex', text: 'Check it' } }, { label: 'Accept anyway', action: { type: 'accept' } }] },
    { kind: 'run', who: 'wolfpack', command: 'npm test', cwd: site, verdict: { kind: 'read', reason: 'runs the tests' }, code: 1, ms: 6400, out: '✗ charges once for a double click\n\n1 failed, 41 passed', how: 'auto', checks: ['e3'] },
    say('codex', 'One test still clicked before the page was ready. It waits now, and all tests pass.', { ms: 38200, acts: [read('src/checkout.test.ts'), edit('src/checkout.test.ts'), cmd('npm test', PASSED)], usage: usage(14900, 610, 0.05), proof: [{ ok: true, claim: 'the tests pass', command: 'npm test', text: 'Passed after the last edit' }] }),
  ], { blocks: [block('brief', 'Brief', 'Find out why a customer paid twice, and fix it.')] })

  // One agent is out for the day. The next one has the same memory.
  room('relay', 'Rate limit for the API', 31 * MIN, [
    you('Give the public API a limit of 60 requests a minute, with tests.'),
    say('claude', 'The limiter is in and counts by key. The tests are next.', { usage: usage(28800, 1410, 0.12) }),
    { kind: 'wall', from: 'claude', to: 'codex', reason: 'usage limit reached', until: now + 3 * HOUR + 12 * MIN },
    say('codex', 'Picking up at the tests. The limit holds at 60 a minute for each key, and all 57 tests pass.', { ms: 71200, usage: usage(17300, 960, 0.07), proof: [{ ok: true, claim: 'the tests pass', command: 'npm test', text: 'Passed after the last edit' }] }),
  ], { blocks: [block('brief', 'Brief', 'A limit of 60 requests a minute for the public API, with tests.')] })

  // The same message to all three.
  room('side', 'Build Night headline', 52 * MIN, [
    you('A headline for the Build Night page.', { arena: true }),
    say('claude', '**One night. Real prizes.**\n\nCome with a team or find one before you arrive, and show what you built at sunrise.', { arena: 'ab', usage: usage(12400, 260, 0.02), ms: 6800 }),
    say('codex', '**Ship it before sunrise**\n\nForty-eight teams, one night in Stockholm, and a demo from every table.', { arena: 'ab', usage: usage(11800, 240, 0.02), ms: 5200 }),
    say('grok', '**Skip the weekend. Win the night.**\n\nTwelve hours, a prize worth staying up for, and your Saturday stays yours.', { arena: 'ab', usage: usage(9100, 230, 0.01), ms: 3900 }),
  ])

  room('release', 'Release notes 2.4', 71 * MIN, [
    you('Write the notes for 2.4 from the commits since 2.3.'),
    say('claude', 'The notes are in `CHANGELOG.md`: the checkout fix first, then the API limit and the event page.', { acts: [cmd('git log v2.3.0..HEAD --oneline', '14 commits'), edit('CHANGELOG.md')], usage: usage(15200, 1120, 0.08) }),
    HELD,
  ])

  room('live', 'Event page on phones', 3 * MIN, [you('Fix the event page on phones, then push it.')])
  room('night', 'Nightly tests, types and lint', 9 * HOUR, [
    you('Run the tests, the type check and the linter. Fix what fails.', { from: 'flow' }),
    say('codex', 'One test failed on a date in the past. It now counts from today, and all 42 tests pass.', { acts: [cmd('npm test', '42 passed')], usage: usage(16700, 720, 0.05), proof: [{ ok: true, claim: 'the tests pass', command: 'npm test', text: 'Passed after the last edit' }] }),
  ], { flow: 'nightly' })
  room('watch', 'What other hackathons do', DAY, [you('What do other hackathons in the Nordics charge and give?'), say('grok', 'Five run this winter. Three are free, two take a deposit.', { usage: usage(8900, 380, 0.03) })])
  // Its drawings are in board.mjs.
  room('poster', 'Poster for the venue', DAY + 3 * HOUR, [
    you('Draw the poster for the door, and the event page the way a phone shows it.'),
    say('claude', 'Both are on the canvas. The poster is a house at night with a window for each of the 48 teams. The page leads with the banner and ends on one button.', { usage: usage(19800, 2140, 0.11) }),
    you('I left a comment on the poster.'),
    say('codex', 'Answered it there. One window is lit for each team that has signed up, 19 of 48 so far.', { ms: 18200, usage: usage(9200, 480, 0.04) }),
  ])

  write(join(data, 'rooms.json'), metas)
  const flow = (id, name, room, ran, extra) => ({ id, name, crew, steps: [{ text: name }, { text: 'Check it', to: 'codex' }], access: 'workspace', workspace: site, created: now - 30 * DAY, on: true, next: nextRun(extra), runs: [{ at: now - ran, room, ok: true, ms: 412e3 }], ...extra })
  write(join(data, 'flows.json'), [
    flow('nightly', 'Nightly tests, types and lint', 'night', 9 * HOUR, { crew: ['codex', 'claude'], every: 'weekday', at: '02:00' }),
    flow('digest', 'Morning X digest', 'watch', 10 * HOUR, { crew: ['grok', 'claude'], every: 'day', at: '07:30' }),
    flow('watch', 'Weekly competitor watch', 'watch', 4 * DAY, { crew: ['grok', 'claude'], every: 'week', at: '08:00', day: 1 }),
  ])
  // Two weeks of work, busier on weekdays than on weekends.
  const who = ['claude', 'claude', 'codex', 'claude', 'codex', 'grok'], price = { claude: 0.17, codex: 0.11, grok: 0.05 }
  const ledger = []
  for (let d = 0; d < 15; d++) {
    const day = new Date(now - d * DAY).getDay(), n = d === 0 ? 9 : day === 0 || day === 6 ? 4 : 11 + ((d * 7) % 6)
    for (let i = 0; i < n; i++) { const a = who[(i + d) % who.length], k = 0.7 + ((i * 37 + d * 13) % 60) / 100; ledger.push({ at: now - d * DAY - i * 41 * MIN, room: metas[(i + d) % 5].id, agent: a, usage: { ...usage(Math.round(24600 * k), Math.round(1300 * k), +(price[a] * 2.1 * k).toFixed(3)), saved: +(0.05 * k).toFixed(3), spared: +(0.031 * k).toFixed(3), cut: Math.round(2100 * k) }, cat: 'coding' }) }
  }
  write(join(data, 'ledger.jsonl'), lines(ledger.filter((l) => l.at > now - 14.5 * DAY).sort((a, b) => a.at - b.at)))
  // What the plans have left.
  const plan = (agent, plan, day, week, back) => [agent, { agent, plan, at: now, windows: [{ id: '5h', label: '5 hours', used: day, resets: now + back }, { id: 'week', label: 'Week', used: week, resets: now + back + 2 * DAY }] }]
  const limits = Object.fromEntries([plan('claude', 'Max', 0.64, 0.58, 72 * MIN), plan('codex', 'Pro', 0.24, 0.37, 3 * HOUR), plan('grok', 'SuperGrok', 0.08, 0.16, 4 * HOUR)])
  write(join(data, 'state.json'), { limits })
  // Letters are scaled with the picture, so their edges are smoothed in grey and not in colours.
  return Object.assign(f, { site, banner, metas, limits, events: seen, args: ['--disable-lcd-text'] })
}
