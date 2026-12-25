import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, root } from './isolated.mjs'

const crew = ['claude', 'codex', 'grok']
const lines = arr => arr.map(item => JSON.stringify(item)).join('\n') + '\n'
const you = (text, files) => ({ kind: 'you', text, files })
const say = (text, extra) => ({ kind: 'say', who: 'claude', text, acts: [], ms: 9810, ...extra })
const usage = { v: 2, input: 18600, output: 1743, cost: 0.18, cached: 14200, written: 1231, saved: 0.026, gross: 0.033, kept: 2380, cut: 450, spared: 0.012, trimmed: 0.003, warmed: 0.005, ttl: 3600 }
const plan = '- [x] Read the field notes\n- [x] Compare the two venues\n- [ ] Prepare the final invitation'
const question = 'Help me plan the spring exhibition. We need space for 80 guests and a step-free entrance.'
const intro = 'I found two spaces that fit. **North Pier** has more room for the prints and a loading bay by the entrance.'
const decision = { kind: 'decide', text: 'Which space should I use for the invitation?', options: ['North Pier', 'Paper Hall', 'Compare dates first'].map(label => ({ label, action: { type: 'accept' } })) }
const until = () => Date.now() + 7200000
const acts = [{ t: 'tool', name: 'Read', detail: 'venues.md', ok: true }, { t: 'cmd', command: 'node check.js', out: '6 invitations checked. No missing dates.', exit: 0 }, { t: 'edit', path: 'invite.html', change: 'updated' }]
const hands = { kind: 'hands', from: 'claude', to: 'grok', ask: 'Check the access notes for North Pier.', answer: 'Both entrances are step-free. The lift near the loading bay is 1.4 metres wide.', acts: [], ms: 4130, via: 'tool' }
const table = '| Venue | Capacity | Hire |\n| --- | ---: | ---: |\n| North Pier | 112 | €780 |\n| Paper Hall | 90 | €640 |'
const code = 'Here is the capacity check.\n\n```ts\nexport function seatsLeft(capacity: number, invited: number) {\n  return Math.max(0, capacity - invited)\n}\n```'
const final = 'I updated [the invitation](invite.html) and checked the date in all six versions. The step-free entrance is now on the first line.'
const result = { usage, acts, proof: [{ ok: true, claim: 'All six invitations checked', command: 'node check.js', text: 'Passed after the last edit' }] }
export const palettes = ['wolfpack', 'lagoon', 'cobalt', 'meadow', 'dusk', 'glacier', 'koi']
export const sizes = [[960, 640], [1280, 800], [1440, 900], [1920, 1080], [2560, 1440]]

export function scenes({ baseline = false, bare = false, empty = false, scale = 1, many = 0, script } = {}) {
  const f = fixture({ settings: { route: 'order', defaultCrew: crew, budgets: { claude: 18 } }, agents: bare ? [] : ['claude', 'codex', 'grok', 'gemini', 'agy'], scale, script })
  f.baseline = baseline
  if (bare || empty) return f
  const { work, data, write, rooms, env } = f
  const file = (path, name) => { const dst = join(work, name); copyFileSync(join(root, path), dst); return dst }
  const cover = file('test/fixtures/showcase-banner.png', 'Opening night.png')
  const night = file('.github/assets/room-dark.png', 'Night.png')
  const day = file('.github/assets/room-light.png', 'Day.png')
  const icon = file('build/icon-1024.png', 'Seal.png')
  const md = join(work, 'venues.md'), missing = join(work, 'Lost proof.png')
  write(md, '# North Pier\n112 people, step-free.\n')
  write(join(work, 'invite.html'), '<h1>April at North Pier</h1>\n')
  write(join(work, 'check.js'), "console.log('6 invitations checked. No missing dates.')\n")
  write(join(work, '.claude', 'commands', 'venue.md'), '---\ndescription: Check a venue\n---\nCheck the venue $ARGUMENTS')
  const grouped = [cover, night, day, icon, md]
  f.files = { cover, night, day, icon, md, missing, grouped }
  const t = Date.now()
  const date = t - 8 * 60000
  const blocks = [{ id: 'brief', title: 'Brief', text: question, v: 1, at: date }, { id: 'constraints', title: 'Venue requirements', text: 'Use plain English. Never send invitations without approval.', at: date, v: 1 }]
  const metas = []
  const room = (id, name, events, extra = {}) => {
    const meta = { id, name, workspace: work, created: date, updated: t - metas.length * 80000, crew, blocks, saved: { full: 23017, sent: 12143 }, sessions: {}, seen: {}, heard: {}, ...extra }
    metas.push(meta)
    write(join(rooms, id + '.jsonl'), lines(events.map((e, i) => ({ id: 'e' + (i + 1), at: t - 30000 - 14000 * (events.length - i), ...e }))))
  }
  const start = [you(question), say(plan), hands, say(intro, { usage })]
  room('exhibition', 'Spring exhibition', [...start, you('Go with North Pier. Put the entrance first.'), say(final, result)], { pinned: true })
  room('decision', 'Choose a venue', [you(question), say(intro + '\n\n' + table), decision])
  room('live', 'Prepare invitations', [you(question), say(plan)])
  room('photos', 'Opening night artwork', [you('Can you check this banner?', [cover]), say('I checked the contrast and the crop. Both hold up at phone size.', { acts: [{ t: 'tool', name: 'expert_look', detail: 'Compare two versions', ok: true, images: [day, night] }] })])
  room('code', 'Guest list checks', [you('Make sure we have enough space.'), say(table + '\n\n' + code, { acts, usage })])
  room('blank', 'Brochure copy', [], { blocks: [] })
  room('hands', 'A second opinion', [you(question), { kind: 'joined', who: 'codex', by: 'claude', task: 'Check the invitation template' }, say('The dates agree in each translation.', { who: 'codex', acts }), { kind: 'left', who: 'codex' }, hands, say('North Pier fits the brief.')])
  room('side', 'Two opening lines', [you('Give me two ideas for the invitation.'), say('**Come in from the water.**\n\nJoin us on the pier for a new season of printmaking.', { arena: 'ab', usage }), say('**An evening in print**\n\nSix new artists, one night on the harbour.', { who: 'grok', arena: 'ab', usage })])
  room('error', 'Check the build', [you('Check the invitation before printing.'), say('The check stopped at the address field.', { error: 'The connection was interrupted.', acts: [{ t: 'cmd', command: 'node check.js', exit: 1, out: 'Missing address in invite.html:36' }], proof: [{ ok: false, claim: 'Tests pass', text: 'No passing test run after the latest edit.' }] })])
  room('limit', 'Export invitations', [you(question), say('I compared the prices.'), { kind: 'wall', from: 'claude', to: '', until: until(), reason: 'usage limit reached', access: 'ask' }])
  room('handover', 'Compare prices', [you(question), { kind: 'wall', from: 'codex', to: 'claude', reason: 'usage limit reached', until: until() }, say(intro)])
  room('stopped', 'Draft captions', [you(question), say('I checked both venues.'), { kind: 'note', text: 'Stopped.' }])
  room('missing', 'Missing artwork', [you('Can you read these files?', [missing, md]), say('Only the notes are here. Please attach the original image.', { acts: [{ t: 'tool', name: 'Read', detail: missing, ok: false, images: [missing] }] })])
  room('gallery', 'Compare versions', [you('Check the final artwork.'), say('The two exports and the logo.\n\n![Day](Day.png)\n\n![Night](Night.png)\n\n![Seal](Seal.png)\n\n[Notes](venues.md)')])
  room('image', 'Print cover', [you('Make a first draft.'), { kind: 'image', by: 'codex', for: 'claude', prompt: 'An evening on the pier', path: cover, size: '1536 × 864' }])
  room('run', 'Terminal check', [you('!node check.js'), { kind: 'run', who: 'you', cwd: work, command: 'node check.js', verdict: { kind: 'read', reason: 'reads a file' }, code: 0, ms: 260, out: '6 invitations checked. No missing dates.', how: 'auto' }])
  room('proposal', 'Weekly print review', [you('Check on my proofs every week.'), { kind: 'decide', text: 'Schedule a weekly print review?', options: [{ label: 'Create flow', action: { type: 'flow', flow: { name: 'Weekly review', steps: [{ text: 'Review print proofs' }], every: 'week', at: '10:00', day: 2 } } }, { label: 'Skip', action: { type: 'accept' } }] }])
  room('stress', 'Spring exhibition · window graphics, large print, mobile layout and guest list for the North Pier exhibition in April', [...start, you('Compare all of these.', grouped), say(table + '\n\n' + code, result)], { studio: true })
  room('long', 'A year in the studio', Array.from({ length: 1200 }, (_, i) => i % 2 ? say('Review ' + i + '. ' + intro + '\n\n' + (i % 5 === 0 ? code : table), { usage, acts }) : you('Week ' + (i / 2 + 1) + '. ' + question)))
  room('huge', 'Large paste', [you(('Site notes 2026. ' + question + '\n').repeat(400)), say(('VeryLongNameWithoutBreaks'.repeat(10) + '\n\n' + table + '\n\n').repeat(18), { acts })])
  room('archive', 'Autumn programme', [you('Find a print shop.')], { archived: true })
  for (let i = 0; i < many; i++) room('back' + i, 'Review archive, ' + String(i + 1).padStart(4, '0'), [you(question), say(intro)])
  write(join(data, 'rooms.json'), metas)
  write(join(data, 'skills.json'), [{ id: 'proof', name: 'Review print proofs', brief: 'Check dates and typography before sending to print.', steps: ['Check type sizes', 'Check date and address'], crew, from: 'exhibition', created: date }])
  write(join(data, 'flows.json'), [{ id: 'reports', name: 'Weekly studio notes', crew, steps: [{ text: 'Summarize the week' }, { text: 'List open questions', to: 'grok' }], access: 'plan', workspace: work, created: date, every: 'week', at: '09:30', day: 1, on: false, runs: [{ at: date, room: 'live', ok: true, ms: 17000 }] }])
  write(join(data, 'ledger.jsonl'), lines(Array.from({ length: 119 }, (_, i) => ({ at: t - (i * 3.04 + i % 3) * 3600000, room: metas[i % 4].id, agent: crew[i % 3], usage: { ...usage, input: usage.input + (i % 5) * 1900, saved: 0.024 * (1 + i % 5), cost: 0.09 * (1 + i % 6) } }))))
  const imported = readFileSync(join(root, 'test/fixtures/import/claude-session.jsonl'), 'utf8').replaceAll('/Users/sam/recipe-site', JSON.stringify(work).slice(1, -1))
  write(join(env.LB_IMPORT_HOME, '.claude/projects/studio/room.jsonl'), imported)
  f.metas = metas
  return f
}

export function running(f, state) {
  const started = Date.now() - 44500
  const live = { turns: [], runs: [], queued: [], waiting: false, active: 'claude', doing: 'Checking the invitation', warm: { claude: started } }
  const turn = { id: 'live', who: 'claude', kind: 'say', started, text: 'I’m checking each translation against the original. The first three have the right date.', acts: acts.slice(0, 1), now: 'Reading invite.html', tokens: 834 }
  if (state !== 'thinking') live.turns.push(turn)
  else live.turns.push({ ...turn, text: '', acts: [], now: '' })
  if (state === 'queue') live.queued = [{ id: 'q1', text: 'Keep the earlier version too.', files: [f.files.icon] }, { id: 'q2', text: 'Export a copy for print.' }]
  if (state === 'subagents') turn.acts = ['Review the copy', 'Check the six translations', 'Test on mobile'].map((task, i) => ({ t: 'agent', id: 'a' + i, task, kind: 'Explore', model: 'sonnet', tools: i + 2, started, state: ['done', 'running', 'failed'][i], last: 'Read invite.html' }))
  if (state === 'search') turn.acts = [{ t: 'tool', name: 'WebSearch', detail: 'North Pier step-free entrance', ok: true }, { t: 'tool', name: 'WebFetch', detail: 'https://example.org/access', ok: true }]
  if (state === 'drawing') Object.assign(turn, { text: '', acts: [], image: true, label: 'Opening night poster', size: '1536x1024' })
  if (['command', 'edit', 'website', 'running', 'checking'].includes(state)) {
    live.waiting = !['running', 'checking'].includes(state)
    live.runs = [{ id: 'ask', state: live.waiting ? 'asking' : state, who: 'claude', started, cwd: f.work, command: state === 'edit' ? 'Update invite.html' : 'node check.js', edit: state === 'edit', verdict: { kind: 'write', reason: 'changes files' }, out: live.waiting ? '' : 'Reading guest list…\nChecking invitation 4/6',
      asks: state === 'website' ? { text: 'Open example.org?', always: 'Allow this site in this room' } : undefined }]
  }
  return live
}
