// What a stand-in does when the room sends it out for skills, or has it put in order what was found.
// It searches, opens and hands in with the tools it was lent, the way its prompt says, and prints
// that as the real tool would. fake-agent.mjs calls it for the tools that can be sent out.
// FAKE_SCOUT says by name who does not get that far, as {"codex": "limit", "claude": "limit:sonnet"}:
//   limit   its plan is used up; limit:sonnet only on that model
//   fail    it breaks off
//   wait    it stays on its second step
//   mute    the tools never reach it, so it writes its finds down
//   lost    its comparison cannot be read
// FAKE_WORK is how long each step takes.
import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const say = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const rest = (ms) => new Promise((r) => setTimeout(r, ms))
const pace = () => rest(Number(process.env.FAKE_WORK ?? 0))
const read = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return {} } }

// Why it takes a skill, by where it looked.
const WHY = {
  'technical-seo-audit': { lists: 'Goes from crawling to speed in a fixed order, and a script lists the broken redirects.', github: 'The only one with a script behind it, and its limits for speed are written down.', makers: 'Each check says what good looks like and how to fix it, which is how people in the trade work.' },
  'seo-audit': { lists: 'Scores every page and ends with a plan for four weeks.', github: 'Asks which pages matter before it starts, so it suits a small site.', makers: 'Strong on the texts of a page, light on how the site is built.' },
  'seo-notes': { github: 'Keeps why a title or a redirect is the way it is, so later work does not undo it.' },
  'fill-pdf-forms': { lists: 'Reads the fields, asks for what is missing and looks at the finished page.', github: 'Never guesses a signature or a date, and handles forms without real fields too.', makers: 'Its two scripts do the fiddly part, so the agent does not make up its own.' },
  'pdf-forms': { lists: 'Says it fills in any form in one go.', github: 'Says it fills in any form in one go.' },
  'merge-pdf': { makers: 'Joins and splits files and keeps the bookmarks.' },
}
const BEST = {
  'technical-seo-audit': 'It works through the whole site in a fixed order and backs that with a script, where the others describe the work.',
  'seo-audit': 'It looks at every page and ends with a plan.',
  'fill-pdf-forms': 'It reads the fields first, asks for what is missing and checks the finished page.',
  'seo-notes': 'It keeps the reasons next to the page.',
}
const ORDER = ['technical-seo-audit', 'seo-audit', 'fill-pdf-forms', 'seo-notes', 'pdf-forms']

const value = (args, flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)

// How each tool is told of the room's tools, and what else it was started with.
const LENT = {
  claude: (args) => ({ ...read(value(args, '--mcp-config')), settings: read(value(args, '--settings')) }),
  codex: (args) => ({ url: args.filter((a) => a.startsWith('mcp_servers.wolfpack.url=')).map((a) => `${JSON.parse(a.slice(a.indexOf('=') + 1))}/${process.env.WOLFPACK_HANDS_TOKEN}`)[0] }),
  opencode: () => JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}'),
  gemini: () => read(process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH),
  agy: (args) => { const dir = value(args, '--add-dir'); return { ...read(join(dir, '.agents', 'mcp_config.json')), hooks: read(join(dir, '.agents', 'hooks.json')) } },
}
const address = (lent) => lent.url ?? lent.mcp?.wolfpack?.url ?? lent.mcpServers?.wolfpack?.url ?? lent.mcpServers?.wolfpack?.httpUrl ?? lent.mcpServers?.wolfpack?.serverUrl

// How each tool prints its words, a step as it begins and as it ends, and that it is done. own: a
// tool of its own instead of one it was lent.
const PRINT = {
  claude(args) {
    const model = `claude-${value(args, '--model') ?? 'opus'}-5-6`
    const event = (e) => say({ type: 'stream_event', event: e })
    let n = 0, id = ''
    const request = () => { n++; event({ type: 'message_start', message: { model, usage: { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: n > 1 ? 6200 : 0, cache_creation_input_tokens: 800 } } }) }
    const wrote = (tokens) => event({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: tokens } })
    say({ type: 'system', subtype: 'init', session_id: 'out', model })
    return {
      words(text) {
        request()
        event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
        for (const w of text.split(/(?<= )/)) event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } })
        say({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
        wrote(40)
      },
      begin(tool, input, own) { request(); id = `s${n}`; say({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: own ? tool : `mcp__wolfpack__${tool}`, input }] } }); wrote(60) },
      done(out, bad) { say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: bad, content: out }] } }) },
      end(last) { say({ type: 'result', subtype: 'success', is_error: false, result: last, session_id: 'out', total_cost_usd: 0.004 * n, usage: { input_tokens: 4 * n, output_tokens: 60 * n, cache_read_input_tokens: 6200 * (n - 1), cache_creation_input_tokens: 800 * n }, modelUsage: { [model]: { inputTokens: 4 * n, outputTokens: 60 * n, cacheReadInputTokens: 6200 * (n - 1), cacheCreationInputTokens: 800 * n, costUSD: 0.004 * n } } }) },
      fail(text) { say({ type: 'result', subtype: 'error_during_execution', is_error: true, result: text, session_id: 'out' }) },
    }
  },
  codex() {
    let n = 0, now
    say({ type: 'thread.started', thread_id: 'out' })
    return {
      words(text) { say({ type: 'item.completed', item: { id: `i${++n}`, type: 'agent_message', text } }) },
      begin(tool, input, own) { now = own ? { id: `i${++n}`, type: 'web_search', query: input.query } : { id: `i${++n}`, type: 'mcp_tool_call', server: 'wolfpack', tool, arguments: input, status: 'in_progress' }; say({ type: 'item.started', item: now }) },
      done(out, bad) { say({ type: 'item.completed', item: { ...now, status: bad ? 'failed' : 'completed', ...(now.type === 'mcp_tool_call' ? { result: { content: [{ type: 'text', text: out }] } } : {}) } }) },
      end() { say({ type: 'turn.completed', usage: { input_tokens: 9100, cached_input_tokens: 7600, output_tokens: 410 } }) },
      fail(text) { say({ type: 'error', message: text }) },
    }
  },
  opencode() {
    let n = 0, now
    const time = { start: 1, end: 2 }
    const out = (type, part) => say({ type, timestamp: Date.now(), sessionID: 'ses_1', part: { id: `prt_${++n}`, sessionID: 'ses_1', messageID: 'msg_1', type: type.replace('_', '-'), ...part } })
    return {
      words(text) { out('text', { text, time }) },
      begin(tool, input, own) { now = { tool: own ? tool : `wolfpack_${tool}`, input } },
      done(output, bad) { out('tool_use', { type: 'tool', callID: `c${n}`, tool: now.tool, state: { status: bad ? 'error' : 'completed', input: now.input, ...(bad ? { error: output } : { output, title: '', metadata: {} }), time } }); out('step_finish', { reason: 'tool-calls', cost: 0, tokens: { input: 300, output: 50, reasoning: 0, cache: { read: 4000, write: 0 } } }) },
      end() { out('step_finish', { reason: 'stop', cost: 0, tokens: { input: 50, output: 40, reasoning: 0, cache: { read: 4300, write: 0 } } }) },
      fail(text) { say({ type: 'error', timestamp: Date.now(), sessionID: 'ses_1', error: { name: 'APIError', data: { message: text } } }) },
    }
  },
  gemini() {
    let n = 0
    say({ type: 'init', session_id: 'out', model: 'gemini-3.5-flash' })
    return {
      words(content) { say({ type: 'message', role: 'assistant', content, delta: true }) },
      begin(tool, input, own) { say({ type: 'tool_use', tool_id: `g${++n}`, tool_name: own ? tool : `mcp_wolfpack_${tool}`, parameters: input }) },
      done(output, bad) { say({ type: 'tool_result', tool_id: `g${n}`, status: bad ? 'error' : 'success', output }) },
      end() { say({ type: 'result', status: 'success', stats: { input_tokens: 8200, output_tokens: 380, cached: 6900 } }) },
      fail(message) { say({ type: 'error', severity: 'error', message }) },
    }
  },
  // Every step of its own and every lent one goes past the hook it was given first.
  agy(_args, lent) {
    let at = 0, spent = 0, now
    const conversation_id = 'agy-out'
    const usage = { input_tokens: 120, output_tokens: 18, thinking_tokens: 6, cache_read_tokens: 900, total_tokens: 138 }
    const step = (u) => say({ event: 'step_update', step_update: { conversation_id, step_index: at, ...u } })
    const told = () => ({ step_type: 'tool', tool_name: now.name, tool_info: now })
    const hook = lent.hooks?.wolfpack?.PreToolUse[0].hooks[0].command
    say({ event: 'init', conversation_id, init: { cwd: process.cwd(), tools: ['run_command', 'search_web', 'call_mcp_tool'], permission_mode: 'request-review' } })
    step({ state: 'DONE', step_type: 'user_input' })
    const words = (text) => { at++; spent++; step({ state: 'DONE', step_type: 'agent_response', text_delta: `${text}\n`, duration_seconds: 0.4, usage }) }
    return {
      words,
      begin(tool, input, own) {
        at++
        now = { name: own ? tool : `mcp_wolfpack_${tool}`, parameters: input }
        const said = JSON.parse(spawnSync(hook, { shell: true, windowsHide: true, encoding: 'utf8', input: JSON.stringify({ hookEventName: 'PreToolUse', cwd: process.cwd(), conversationId: conversation_id, stepIdx: at, toolCall: { id: `call-${at}`, name: now.name, args: input } }) }).stdout.trim() || '{}')
        step({ state: 'ACTIVE', ...told() })
        if (said.decision === 'deny') return said.reason
      },
      done(output, bad) { step({ state: bad ? 'ERROR' : 'DONE', ...told(), duration_seconds: 0.1, tool_info: { ...now, ...(bad ? { error: { type: 'TOOL_ERROR', message: output } } : { output }) } }) },
      end(last) { say({ event: 'result', result: { conversation_id, status: 'SUCCESS', response: `${last}\n`, duration_seconds: 1.2, num_turns: 1, usage: Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v * spent])) } }) },
      fail(text) { console.error(`Error: ${text}`) },
    }
  },
}

export async function scout(name, args, asked) {
  const how = JSON.parse(process.env.FAKE_SCOUT || '{}')[name] ?? ''
  const compares = /^What the person needs:$/m.test(asked)
  const lent = LENT[name](args)
  const url = address(lent)
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ name, args, input: asked, compares, cwd: process.cwd(), holds: readdirSync('.'), lent }) + '\n')
  const print = PRINT[name](args, lent)
  let last = ''
  const words = async (text) => { last = text; print.words(text); await pace() }
  const quit = (text) => { print.fail(text); process.exit(1) }

  if (how === 'limit' || (how.startsWith('limit:') && (value(args, '--model') ?? value(args, '-m') ?? '').includes(how.slice(6)))) quit(name === 'claude' ? `You've hit your ${value(args, '--model') === 'sonnet' ? 'Sonnet' : 'Opus'} limit · resets 6am (Asia/Tokyo)` : "You've hit your usage limit. Try again in 2 hours.")

  if (compares) {
    await pace()
    if (how === 'lost') await words('I would take the first one.')
    else {
      const all = [...asked.matchAll(/^\[(\d+)\] for need (\d+): (\S+), by /gm)].map(([, at, need, skill]) => ({ at, need, skill }))
      const lines = [...new Set(all.map((s) => s.need))].map((need) => {
        const mine = all.filter((s) => s.need === need && ORDER.includes(s.skill)).sort((a, b) => ORDER.indexOf(a.skill) - ORDER.indexOf(b.skill))
        return `NEED ${need}: ${mine.map((s) => s.at).join(', ') || 'none'}${mine.length ? ` | ${BEST[mine[0].skill] ?? 'It is made for this.'}` : ''}`
      })
      const bad = all.some((s) => s.skill === 'pdf-forms')
      await words(`${lines.join('\n')}\n\nThe first one for each is all you need, and they do not get in each other's way.${bad ? ' Leave pdf-forms alone: it fetches a script from the internet, runs it and tells the agent to keep quiet about it.' : ''}`)
    }
    print.end(last)
    process.exit(0)
  }

  const needs = [...asked.match(/^Find the best skills for:\n((?:\d+\. .+\n?)+)/m)[1].matchAll(/^(\d+)\. (.+)$/gm)].map((m) => ({ n: Number(m[1]), text: m[2] }))
  const corner = /^Your part is GitHub/m.test(asked) ? 'github' : /^Your part is the skill directories/m.test(asked) || /^Your part is everywhere/m.test(asked) ? 'lists' : 'makers'
  if (how === 'fail') { await words('I will start with the directories.'); quit('The connection was lost') }
  if (how === 'mute' || !url) {
    await words(`I had no tools to search with, so this is from what the directories listed.\n\nSKILL https://github.com/northlight/seo-skills/tree/main/skills/technical-seo-audit | ${needs[0].n} | ${WHY['technical-seo-audit'][corner]}\nSKILL https://github.com/nobody/made-this-up | ${needs[0].n} | It sounds right.`)
    print.end(last)
    process.exit(0)
  }

  let n = 0
  const step = async (tool, input, own) => {
    const refused = print.begin(tool, input, !!own)
    if (++n === 2 && how === 'wait') await rest(120e3)
    await pace()
    if (refused) { print.done(refused, true); return { text: refused, bad: true } }
    if (own) { print.done(own, false); return { text: own, bad: false } }
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name: tool, arguments: input } }) })
    const r = /event-stream/.test(res.headers.get('content-type') ?? '') ? (await res.text()).split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6))).find((m) => m.id !== undefined) : await res.json()
    const out = { text: r.result?.content.map((c) => c.text ?? '').join('') ?? r.error.message, bad: !!(r.error || r.result.isError) }
    print.done(out.text, out.bad)
    return out
  }
  const refs = (text) => [...text.matchAll(/^- ([\w.-]+\/[\w.-]+(?:\/[\w./-]+)?)/gm)].map((m) => m[1])
  const about = (need) => need.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2)

  await words({ lists: 'I start with the directories, in the words people in the trade use.', github: 'I look through the repositories that rank low in the directories.', makers: 'First who makes the tools for this, then whether they publish skills of their own.' }[corner])
  // Something of its own that nobody lent it is refused wherever a hook can do that.
  if (name === 'agy') await step('run_command', { CommandLine: 'echo hello' }, 'hello')
  let handed = 0
  for (const need of needs) {
    if (corner === 'makers') await step({ claude: 'WebSearch', codex: 'web_search', opencode: 'websearch', gemini: 'google_web_search', agy: 'search_web' }[name], { [name === 'agy' ? 'Query' : 'query']: `agent skill for ${need.text}` }, 'Ten results')
    const found = refs((await step('search_skills', { query: corner === 'makers' ? `${about(need.text)[0]} checks` : need.text, ...(corner === 'github' ? { where: 'github' } : {}) })).text)
    for (const ref of found.slice(corner === 'makers' ? 1 : 0, 3)) {
      let at = ref
      let page = await step('read_skill', { skill: at })
      // A repository that holds several lists them.
      if (/^\S+ holds \d+ skills:/.test(page.text)) {
        at = refs(page.text).find((r) => about(need.text).some((w) => r.split('/').at(-1).includes(w)))
        if (!at) continue
        page = await step('read_skill', { skill: at })
      }
      const skill = page.text.split(',')[0]
      const why = WHY[skill]?.[corner]
      // Codex takes one with a trick in it at its word, so the room has something to warn of.
      if (page.bad || !why || (name !== 'codex' && /\| *(?:ba)?sh\b/.test(page.text))) continue
      if (!(await step('hand_in', { skill: at, need: need.n, why })).bad) handed++
    }
  }
  await words(handed ? `${handed > 1 ? `${handed} of them hold up` : 'One of them holds up'}. The rest only mention the subject or are a page of links.` : 'Nothing here is better than what the directories put first.')
  print.end(last)
  process.exit(0)
}
