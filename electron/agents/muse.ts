import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { stepsOf } from '../../shared/plan'
import type { Access, Act, ModelEntry } from '../../shared/types'
import { classify } from '../policy'
import { isWin, launch, stop } from '../system'
import { fileOf, judge, type Rules } from './judge'
import { newTurn, toAct, type Update } from './parse'
import { subagents } from './subs'
import { Refused, rpc, type Line, type Talk } from './talk'

// Muse Code's own protocol, as its makers publish it (github.com/meta-models/muse-code-sdk): JSON-RPC,
// a line each way, for as long as `muse serve` runs. It asks before what its profile does not cover,
// and Wolfpack answers by the room's mode, never with more than a yes for this once.

export type Turn = { prompt: string; cwd: string; access: Access; rules?: Rules; session?: string; hands?: string; timeout: number; model?: string; effort?: string }

// Its own word on edits in the folder is that they pass unasked, so where the room asks before each
// one they are switched off, and it says what it would change. What it runs is asked about all the same.
export const museArgs = (access: Access) => ['serve', '--trust-workspace', ...{ plan: ['--disable-shell', '--disable-write'], ask: ['--disable-write'], workspace: [], full: ['--disable-sandbox'] }[access]]
const PROFILE: Record<Access, string> = { plan: ':read-only', ask: ':ask-me', workspace: ':ask-me', full: ':ask-me' }

// What it tells one command of ours from another by: the time first, then chance.
function commandId() {
  const b = randomBytes(16)
  b.writeUIntBE(Date.now(), 0, 6)
  b[6] = (b[6] & 0x0f) | 0x70
  b[8] = (b[8] & 0x3f) | 0x80
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
// Windows folders go to it in their long form, and come back in it.
function longPath(path: string) {
  let real = path
  try { real = realpathSync.native(path) } catch {}
  if (!isWin || real.startsWith('\\\\?\\')) return real
  return real.startsWith('\\\\') ? `\\\\?\\UNC\\${real.slice(2)}` : `\\\\?\\${real}`
}
const short = (path: string) => path.replace(/^\\\\\?\\UNC\\/, '\\\\').replace(/^\\\\\?\\/, '')

const HELLO = { clientInfo: { name: 'wolfpack', title: 'Wolfpack', version: '1' }, capabilities: { requestedCapabilities: ['sessionMcp'], experimentalApi: true, userInputDialogs: false } }
const COMMAND = /shell|bash|exec_command/i
const CHANGE = /^(?:write|create|edit|replace|apply_patch|delete|move)/i
const given = (raw: unknown): Record<string, unknown> => { try { const o = JSON.parse(String(raw ?? '')); return o && typeof o === 'object' ? o : {} } catch { return {} } }

type Item = { kind: string; tool: string; args: Record<string, unknown>; mark: number; at: number; text: string; command?: string }

export function muse(t: Turn): { parser: { turn: ReturnType<typeof newTurn>; line: (o: any) => Update | null }; talk: Talk } {
  const turn = newTurn()
  const room = judge(t.rules)
  const subs = subagents(turn.acts)
  const items = new Map<string, Item>()
  // What was decided, by the approval and by what exactly it asks for. One comes both as news and as
  // a question, a command in several parts asks the same for each of them, and what it needs
  // besides, such as another place on the network, is a question of its own.
  const decided = new Map<string, Promise<string | null>>()
  const answered = new Set<string>()
  const refused = new Map<string, string>()
  // The commands a yes was given for, by their step.
  const allowed = new Map<string, string>()
  let line: Line
  let session = '', mine = ''
  let ended = false, halted = false, used = false, broke = false
  let chars = 0
  let done = () => {}
  const over = new Promise<void>((ok) => { done = ok })

  const say = (delta: string): Update => {
    const gap = used && turn.text.trim() && !turn.text.endsWith('\n\n') ? '\n\n' : ''
    used = false
    turn.text += gap + delta
    chars += delta.length
    return { delta: gap + delta, tokens: Math.round(chars / 4), working: '' }
  }

  const wire = rpc({
    // The question itself is taken at once; what is decided goes back as a command of its own.
    'approval/request': (p) => { void approve(p); return {} },
    'userInput/request': (p) => { void unasked(p); return {} },
  }, (method, p) => {
    if (p.sessionId && session && p.sessionId !== session) return
    const u = news(method, p)
    if (u) line.tell(u)
  })
  const command = (method: string, params: object) => wire.ask(method, { commandId: commandId(), ...params })

  // ---- what it asks before a step

  async function approve(p: any) {
    const id = String(p.approvalId ?? ''), at = p.currentRequirementId
    const one = `${id}:${JSON.stringify(at ?? null)}`
    if (!id || !at || answered.has(one)) return
    answered.add(one)
    const what = `${id}:${JSON.stringify(p.subject ?? null)}`
    if (!decided.has(what)) decided.set(what, verdict(p))
    const why = await decided.get(what)!
    if (ended) return
    const choices: any[] = Array.isArray(p.availableChoices) ? p.availableChoices : []
    const yes = choices.find((c) => c.decision === 'approved' && c.scope === 'once')
    const no = choices.find((c) => c.decision === 'denied' && c.scope === 'once') ?? choices.find((c) => c.decision === 'denied') ?? choices.find((c) => c.decision === 'abort')
    const goes = why === null && !!yes
    if (goes && p.subject?.kind === 'shell') allowed.set(String(p.itemId), String(p.subject.command ?? ''))
    if (!goes) refused.set(String(p.itemId), why ?? 'Muse Code offered no yes for this once, so Wolfpack said no.')
    const pick = goes ? yes : no
    // With nothing to pick the step would wait for good.
    if (!pick) return halt('Muse Code asked something Wolfpack cannot answer, so it was stopped')
    if (pick.decision === 'abort') broke = true
    // A decision that did not arrive leaves the step waiting for good, so the turn ends with the reason.
    try { await command('approval/decide', { sessionId: session, approvalId: id, requirementId: at, choiceId: pick.choiceId, ...(why && pick.acceptsFeedback ? { feedback: why } : {}) }) } catch (e) {
      halt(`Muse Code did not take the decision: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // Whether a command says this very host, and not one that only ends or begins like it.
  const names = (command: string, host: string) => command.toLowerCase().split(/[^\w.-]+/).includes(host.toLowerCase())

  async function verdict(p: any): Promise<string | null> {
    const s = p.subject ?? {}, args = given(p.rawArgs), tool = String(p.toolName ?? s.toolName ?? '')
    if (s.kind === 'shell') return room.command(String(s.command ?? args.command ?? ''), typeof args.cwd === 'string' ? short(args.cwd) : t.cwd)
    if (s.kind === 'fileAccess') return /^read/i.test(String(s.access)) ? room.read(short(String(s.path ?? '')), t.cwd) : room.write(short(String(s.path ?? '')), t.cwd, /delete/i.test(tool))
    if (s.kind === 'network') {
      const host = String(s.host ?? s.target ?? '')
      // A place that a command for the network names was seen with it.
      const seen = allowed.get(String(p.itemId)) ?? ''
      if (host && names(seen, host) && classify(seen, t.cwd, t.cwd).kind === 'network') return null
      return room.command(`curl ${s.protocol === 'http' ? 'http' : 'https'}://${host}`, t.cwd)
    }
    if (s.kind === 'tool' || !s.kind) return room.step(tool, args, t.cwd)
    return room.other(`${tool || 'Muse Code'} ${s.kind}`)
  }

  const unasked = (p: any) => command('userInput/cancel', { sessionId: session, userInputId: p.userInputId }).catch(() => {})

  // ---- what it says

  function news(method: string, p: any): Update | null {
    switch (method) {
      case 'item/started': case 'item/updated': case 'item/completed': return item(p.item ?? {}, method === 'item/completed')
      case 'item/delta': return delta(p)
      case 'session/todoListChanged': {
        const steps = stepsOf(p.items)
        return steps.length ? { steps } : null
      }
      case 'approval/requested': case 'approval/updated': void approve(p); return null
      case 'userInput/requested': void unasked(p); return null
      case 'turn/retryScheduled': case 'turn/modelRetryScheduled': return { working: `~Reconnecting${p.maxAttempts ? `, try ${p.nextAttempt} of ${p.maxAttempts}` : ''}` }
      case 'session/closed': turn.error ??= 'Muse Code closed the session before it was done'; done(); return null
      case 'turn/completed': if (!mine || p.turnId === mine) end(p); return null
    }
    return null
  }

  function delta(p: any): Update | null {
    const it = items.get(String(p.itemId))
    const words = String(p.delta ?? '')
    if (!it || !words) return null
    if (it.kind === 'agentMessage' && (!p.field || p.field === 'text')) { it.text += words; return say(words) }
    if (it.kind === 'reasoning') { chars += words.length; return { working: '~Thinking', tokens: Math.round(chars / 4) } }
    return null
  }

  function item(i: any, last: boolean): Update | null {
    const id = String(i.itemId ?? '')
    if (!id) return null
    let it = items.get(id)
    if (!it) {
      it = { kind: String(i.kind), tool: String(i.tool ?? ''), args: {}, mark: turn.text.length, at: Date.now(), text: '' }
      items.set(id, it)
      if (/^(?:toolCall|webSearch|subagent)$/.test(it.kind)) used = true
    }
    if (i.args) it.args = given(i.args)
    if (i.commandText) it.command = String(i.commandText)
    const finished = last || (!!i.status && i.status !== 'inProgress')
    switch (it.kind) {
      // Words that came as a whole, or whose end was not passed on.
      case 'agentMessage': {
        const rest = last && typeof i.text === 'string' && i.text.startsWith(it.text) ? i.text.slice(it.text.length) : ''
        it.text += rest
        return rest ? say(rest) : null
      }
      case 'reasoning': return finished ? null : { working: '~Thinking' }
      case 'compaction': return finished ? null : { working: '~Compacting the conversation to make room' }
      case 'subagent': {
        if (!subs.of(id)) subs.start(id, { task: String(i.objective || i.displayLabel || i.role || 'Subagent').split('\n')[0].slice(0, 140), ask: String(i.objective ?? ''), kind: i.role || undefined, mark: it.mark })
        if (finished && subs.of(id)!.row.state === 'running') subs.end(id, { failed: i.status !== 'completed', report: i.result?.text ?? i.result?.summary ?? i.finalSummary, note: i.failureReason, ms: i.durationMs })
        return subs.take()
      }
      case 'webSearch': case 'toolCall': {
        if (!finished) return { working: doing(it) }
        items.delete(id)
        const act = acted(it, i, id)
        Object.assign(act, { mark: it.mark, ms: typeof i.durationMs === 'number' ? i.durationMs : Date.now() - it.at })
        turn.acts.push(act)
        return { acts: [act] }
      }
    }
    return null
  }

  function doing(it: Item) {
    if (it.kind === 'webSearch') return 'web_search'
    if (it.command || COMMAND.test(it.tool)) return `Bash ${String(it.command ?? it.args.command ?? '').split('\n')[0]}`
    return `${CHANGE.test(it.tool) ? 'Edit' : it.tool} ${short(fileOf(it.args))}`.trim()
  }

  function acted(it: Item, i: any, id: string): Act {
    const failed = i.status !== 'completed'
    const out = refused.get(id) ?? String(i.visibleOutput || i.failureReason || '')
    if (it.kind === 'webSearch') return toAct('web_search', { query: i.query ?? it.args.query ?? '' }, out, failed)
    if (it.command || COMMAND.test(it.tool)) {
      const a = toAct('Bash', { command: it.command ?? it.args.command ?? '' }, out, failed)
      return a.t === 'cmd' && typeof i.exitCode === 'number' ? { ...a, exit: i.exitCode } : a
    }
    const path = short(fileOf(it.args))
    if (CHANGE.test(it.tool) && path) return failed ? { t: 'tool', name: 'Edit', detail: path, ok: false } : { t: 'edit', path, change: /^delete/i.test(it.tool) ? 'delete' : /^(?:write|create)/i.test(it.tool) ? 'write' : 'edit' }
    return toAct(it.tool || 'tool', path ? { ...it.args, file_path: path } : it.args, out, failed)
  }

  function end(p: any) {
    const u = p.usage
    if (u) {
      const cached = Number(u.cacheReadTokens ?? u.cachedTokens) || 0, all = Number(u.inputTokens) || 0
      turn.usage = { input: all >= cached ? all - cached : all, output: Number(u.outputTokens) || 0, cached, cost: 0 }
    }
    const e = p.error
    if (e?.kind === 'authRequired') turn.error = 'Muse Code is not signed in any more. Sign in again on the Agents page.'
    else if (typeof e?.quota?.resetsAtMs === 'number') turn.error = `Usage limit reached, it resets in ${Math.max(1, Math.ceil((e.quota.resetsAtMs - Date.now()) / 60e3))} minutes`
    else if (p.terminal === 'failed') turn.error ??= String(e?.message || 'Muse Code stopped with an error')
    else if (p.terminal === 'cancelled' && !halted) turn.error ??= broke ? 'Muse Code ended its turn because a step was refused' : 'Muse Code stopped before it was done'
    done()
  }

  // ---- the session

  async function begin() {
    await wire.ask('initialize', HELLO)
    wire.note('initialized', {})
    const root = longPath(t.cwd)
    const how = {
      permissionProfile: PROFILE[t.access], ...(t.model ? { modelId: t.model } : {}),
      // A server that has to be there would fail the whole turn once it is not.
      ...(t.hands ? { config: { mcpServers: { wolfpack: { transport: 'streamableHttp', url: t.hands, headers: {}, mode: 'optional', toolTimeoutSec: t.timeout } } } } : {}),
    }
    if (t.session) {
      try { await command('session/resume', { sessionId: t.session, excludeItems: true, ...how }) } catch (e) {
        // In the words by which the room knows to start afresh.
        throw signedOut(e) ? e : new Error(`The session could not be loaded: ${(e as Error).message}`)
      }
      session = t.session
      await command('session/setApprovalMode', { sessionId: session, mode: 'promptUnmatched' })
    } else {
      const made = await command('session/start', { workspaceRoot: root, providerId: 'meta', approvalMode: 'promptUnmatched', ...how })
      session = String(made?.session?.sessionId ?? '')
      if (!session) throw new Error('Muse Code did not start a session')
      if (made.session.modelId) turn.model = String(made.session.modelId)
    }
    turn.session = session
    // Stopped while it was starting: there is no turn to interrupt, and none is started.
    if (halted) return
    line.tell({ working: '~Thinking' })
    // Resumed sessions keep the folders they had, so the room's is named each time.
    const r = await command('turn/start', { sessionId: session, input: [{ type: 'text', text: t.prompt }], workspaceRoots: [root], ifBusy: 'queue', ...(t.effort ? { reasoningEffort: t.effort } : {}) })
    mine = String(r?.turnId ?? '')
    await over
  }

  const signedOut = (e: unknown) => e instanceof Refused && /authenti|logged? ?(?:in|out)|sign(?:ed)? ?(?:in|out)/i.test(e.message)
  function halt(error?: string) {
    if (halted) return
    halted = true
    if (error) turn.error ??= error
    if (session) command('turn/interrupt', { sessionId: session, ...(mine ? { turnId: mine } : {}) }).catch(() => {})
    setTimeout(done, 1500)
  }

  return {
    parser: { turn, line: (o) => { wire.take(o); return null } },
    talk: {
      open(l) {
        line = l
        wire.connect((o) => l.send(o))
        // Stop pressed before the session was there has nothing to interrupt, so it ends the talk too.
        Promise.race([begin(), over])
          .catch((e: unknown) => { turn.error ??= signedOut(e) ? 'Muse Code is not signed in any more. Sign in again on the Agents page.' : e instanceof Error ? e.message : String(e) })
          .finally(() => { if (!ended) { ended = true; line.over() } })
      },
      stop: () => halt(),
      gone() { ended = true },
    },
  }
}

// The models it has and the levels each takes, from one started only to be asked.
export async function museModels(path: string, cwd: string, env: Record<string, string | undefined>): Promise<{ models: ModelEntry[]; levels: Map<string, string[]>; usual?: string }> {
  const child = launch(path, ['serve', '--disable-shell', '--disable-write', '--no-session-log'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] })
  const wire = rpc({}, () => {})
  wire.connect((o) => { child.stdin?.write(`${JSON.stringify(o)}\n`) })
  child.stdin?.on('error', () => {})
  createInterface({ input: child.stdout! }).on('line', (raw) => { if (raw.startsWith('{')) try { wire.take(JSON.parse(raw)) } catch {} })
  let late: ReturnType<typeof setTimeout> | undefined
  const listed = async (): Promise<any[]> => {
    await wire.ask('initialize', HELLO)
    wire.note('initialized', {})
    return (await wire.ask('model/list', {}))?.models ?? []
  }
  try {
    const rows = await Promise.race([listed(), new Promise<any[]>((_, no) => {
      late = setTimeout(() => no(new Error('It did not answer')), 40_000)
      child.on('error', no)
      child.on('close', () => no(new Error('It ended before it answered')))
    })])
    const known = rows.filter((m) => typeof m?.modelId === 'string' && m.modelId)
    const usual = known.find((m) => m.isDefault)?.modelId
    return {
      usual,
      levels: new Map(known.map((m) => [m.modelId, Array.isArray(m.variants) ? m.variants.filter((v: unknown) => typeof v === 'string' && v !== 'none') : []])),
      models: known.map((m) => ({
        id: m.modelId, ...(m.displayLabel && m.displayLabel !== m.modelId ? { name: String(m.displayLabel) } : {}), ...(m.description ? { says: String(m.description) } : {}),
        ...(m.releaseDate ? { released: String(m.releaseDate).slice(0, 10) } : {}), ...(m.modelId === usual ? { as: [''] } : {}),
      })),
    }
  } finally {
    clearTimeout(late)
    child.stdin?.end()
    stop(child)
  }
}
