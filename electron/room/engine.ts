import { createHash, randomUUID } from 'node:crypto'
import { addressed } from '../../shared/address'
import { oneLine } from '../../shared/command'
import { phoneAccess } from '../../shared/phone'
import { sentence, STOPPED } from '../../shared/steps'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import type { Access, Act, AgentInfo, Block, DecideAction, Event, Flow, Hit, Hunt, Inside, InstalledSkill, Live, LiveRun, LiveTurn, ModelEntry, Pack, PlanStep, Queued, RoomMeta, RoomSummary, Skill, Span, SubChat, Usage, Wait, Waiting } from '../../shared/types'
import { asks, plan, ticked, worked } from '../../shared/plan'
import { classify } from '../../shared/route'
import { clean, tidy } from '../../shared/clean'
import { placer } from '../../shared/weave'
import { isNetwork, wallWhy } from '../../shared/wall'
import { askedWith, asksPerson, asksWords, closing, failedRun, firstOf, isCheck, isHandOver, onCard, openChecks, openNeeds, quietRun, seriesAt, toCrew, type Asking, type Decide, type Question } from '../../shared/needs'
import { DESIGN_SOURCES, DIRECTION, directionGist, spark, studioChecks } from '../../shared/studio'
import { describe as schedule } from '../../shared/flow'
import { asked, careful, firstOrder, huntOf, outcome, told } from '../../shared/hunt'
import { ASKED, outcome as fits, setupOf } from '../../shared/setup'
import { detect, fitModel, goesOut, homeOf, kindOf, knowPrices, listedFor, run, sellsMany, sweepTurns, type Result, type Running } from '../agents'
import { briefOf, optPrompt, rankOptimizers, tierOf, worthResearch, OPT_SYSTEM, type OptCandidate, type OptPick } from '../../shared/promptopt'
import { agyGate, agyOnly, type AgyRoom } from '../agents/agy'
import { ASKING, unattended } from '../agents/facts'
import { logged } from '../agents/log'
import { MODEL_FALLBACK, MODEL_LABEL, plain, type Update } from '../agents/parse'
import type { Guard, Hands, Tool, Watch } from '../hands'
import type { PcTurn } from '../pc'
import { rates } from '../../shared/prices'
import { openaiImage, target } from '../images'
import { kit, type Host } from './kit'
import { savedScripts, scripted, Vault, type Runner } from './scripts'
import { carry } from '../accounts'
import { clearMemory, writeMemory } from './project'
import { answer as answerRun, ask, askWhile, execute, kill, type Answer, type Ran } from '../shell'
import { decide, prefix } from '../policy'
import type { Verdict } from '../../shared/types'
import type { Bench } from '../agents/bench'
import type { Snapshots } from '../snap'
import { addUsage, type Store } from '../store'
import { crewOf, loginOf } from '../../shared/logins'
import { neatMessage } from '../../shared/git'
import { briefing, line, prompt, protocol } from './context'
import { Asides } from '../aside'
import { research, stackOf, type Job, type Out, type Trip } from './hunt'
import { lookThrough, projectOf } from '../setup'
import { check, PUSHED, pushState, suggest } from './proof'
import { binsOf, instead, reach, refusals, REFUSED, shims, type Reach } from './reach'
import type { By as CanvasBy } from '../canvas/tools'
import { needsAsking } from './sites'

type Hooks = {
  emit(channel: string, payload: unknown): void
  turned?(agent: string, usage: Usage): void
  notify(title: string, body: string, room: string): void
  // Whether the room is open in a window that has focus right now, so a result the person is
  // watching arrive is not kept as news.
  looking?(room: string): boolean
  packs(): Pack[]
  // Tools from outside the room: the built-in browser and any MCP servers the person connected.
  tools?(who: string, workspace: string, access: Access, room: string): Tool[]
  // Runs the scripts agents write to work connected tools, where they can reach nothing else.
  scripts?: Runner
  // Tools that work the person's PC, held to the room's mode through the turn they are given, and
  // the room giving the PC back.
  pc?: { tools(t: PcTurn): Tool[]; leave(room: string): void }
  // The room's canvas: the tools to draw on it, and what follows the room when it is forked, deleted or rewound.
  canvas?: { tools(t: CanvasBy, readOnly: boolean): Tool[]; mark(room: string, event: string): void; fork(from: string, to: string, next?: string): void; remove(room: string): void; back(room: string, event: string): Promise<string> }
  // Where skills are looked up and checked when the crew searches for some.
  skills?: Trip['hub']
  // Whether a phone is still let in, so its work kept over a restart may run.
  paired?(phone: string): boolean
  // Creates a flow the person accepted from a card in a room. Set once the app's flows exist.
  flow?(f: Pick<Flow, 'name' | 'steps' | 'crew' | 'workspace' | 'access' | 'every' | 'at' | 'day' | 'pack'>): Flow | undefined
}

const INTERRUPTED = 'Wolfpack was closed, or the computer stopped, while you were working on this. Check what is already done in the files and in this room, then carry on from there.'

// What a room's own turns left on it stays behind in a copy: nothing there is running, cut short,
// waiting, unread or put off, and it is in the list even when the room it came from is archived.
const LEFT_BEHIND = { running: undefined, cut: undefined, queue: undefined, autos: undefined, cutoff: undefined, ended: undefined, looked: undefined, unread: undefined, later: undefined, archived: undefined }

// cut carries what an agent wrote before a usage limit stopped it, for whoever takes the task over.
// now: the person's message a reply answers. Messages answered or queued while it waited may have
// come after it; without one it is the latest.
type Task = (
  | { kind: 'reply'; now?: string }
  | { kind: 'answer'; from: string; ask: string; via?: 'tool'; quiet?: boolean; label?: string; size?: string }
  | { kind: 'continue'; skipped?: { to: string; ask: string }[]; alone?: string }
  | { kind: 'retry'; tools: string[] }
  | { kind: 'job'; from: string; job: string; context?: string }
) & { cut?: { who: string; text: string } }

// tried holds who already failed on this message, so a failure everyone shares is not handed round in circles.
// main is who follows the conversation for this message: the room's main agent, or its stand-in.
// Everyone else who takes part gets a briefing instead of the log.
// host: the turn that called for help, so what the helpers write is shown inside it.
// out: who could not take the request, and why, for whoever is waiting for the answer.
type Ctx = { out?: string[]; gen: number; hops: { n: number }; arena?: string; allow?: string[]; depth?: number; models?: Record<string, string>; tried?: Set<string>; main?: string; phone?: string; host?: { turn: string; at(): Omit<Inside, 'turn'> } }
// claude-opus-5-5 and opus are both opus.
const family = (model: string) => model.toLowerCase().replace(/^claude-/, '').split('-')[0]
// Why an agent could not take something, with when it is back where that is known.
const outage = (name: string, reason: string, until?: number) => wallWhy(name, reason).slice(0, 300).replace(/[.\s]+$/, '') + (until ? ` (back ${new Date(until).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '')})` : '')
const within = (ctx: Ctx): { inside?: Inside } => (ctx.host ? { inside: { turn: ctx.host.turn, ...ctx.host.at() } } : {})
// Help belongs where it was called for, however far the turn that called for it has come once it
// is there.
const pinned = (ctx: Ctx): Ctx => {
  if (!ctx.host) return ctx
  const { turn, at } = ctx.host
  const { mark, acts } = at()
  return { ...ctx, host: { turn, at: () => ({ mark, acts, since: Date.now() }) } }
}
// The mark a reply carries so the help it called for is shown inside it, and is known to have been
// read by the one who wrote it, also when the reply was cut short. Help is itself inside another.
const hosted = (lt: LiveTurn) => ({
  ...(lt.kind === 'say' && !lt.arena ? { turn: lt.id, ...(lt.got ? { got: lt.got } : {}) } : {}),
  ...(lt.inside ? { inside: lt.inside } : {}), ...(lt.helps ? { helps: true } : {}), ...ran(lt), ...planned(lt),
})
// When a turn ran, and when it stood still for the person, which is not time it worked.
const ran = (lt: LiveTurn) => ({ began: lt.started, ...(lt.waits?.length ? { waits: lt.waits.map(([from, to]): Wait => [from, to ?? Date.now()]) } : {}) })
// A turn cut short that had written or done something. An image in the making leaves nothing.
const begun = (lt: LiveTurn) => !!lt.text.trim() || (!lt.image && (!!lt.steps || lt.acts.length > 0))
// What a turn did since its plan last moved.
const lately = (lt: LiveTurn): Span => {
  const tokens = (lt.tokens ?? 0) - (lt.wrote ?? 0)
  return { from: lt.since ?? lt.started, to: Date.now(), ...(tokens > 0 ? { tokens } : {}) }
}
// The plan the turn set through its tool, kept with whatever it leaves in the room: with the steps
// its words tick, and the work since the plan last moved given to the step that was open.
const planned = (lt: LiveTurn) => (lt.steps ? { steps: worked(lt.steps, ticked(lt.steps, lt.text), lately(lt)) } : {})
// A subagent nobody waited for was never heard from again.
const unheard = (a: Act): Act => {
  if (a.t !== 'agent' || a.state !== 'running') return a
  const { last: _, ...s } = a
  return { ...s, state: 'failed', ms: Date.now() - a.started, note: STOPPED }
}
type Said = { error?: string; who: string; text: string; asks: { to: string; ask: string }[] }

// Handoffs per message and failures of one command in one turn are only limited when the person
// sets a limit in Settings; otherwise agents work until they are done or stopped.
const FLOW_ASK = 15 * 60e3
// Grok Build only loads MCP servers from config files, which the room does not touch.
const BORROWS = new Set(['claude', 'codex', 'gemini', 'antigravity', ...ASKING])
// These keep the plan with a tool of their own, which their output carries.
const PLANS = new Set(['codex', 'antigravity'])
const LOST_SESSION = /(session|conversation|thread|rollout)[^\n]{0,60}(not found|no such|invalid|expired|unknown|missing|does not exist|could not be (found|loaded|resumed))|no (conversation|session|thread|rollout) found|(could not|cannot|can't|failed to|unable to) (find|load|resume)[^\n]{0,40}(session|conversation|thread|rollout)|--resume|unexpected[^\n]{0,30}(session|resume)/i
// The site an address for the browser leads to, or nothing for this computer. Words with no
// address in them are a web search.
export function siteOf(url: string) {
  const u = url.trim()
  if (/^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(u)) return ''
  if (!/^https?:\/\//i.test(u) && (/\s/.test(u) || !u.includes('.'))) return 'a web search'
  try {
    const host = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.toLowerCase()
    return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/.test(host) || host.endsWith('.localhost') ? '' : host
  } catch { return 'a web search' }
}

// What "always" remembers for edits in Ask mode, in the place command prefixes are kept.
const EDITS = '\u0000edits'
const uid = () => randomUUID().replace(/-/g, '').slice(0, 14)

// Whole command outputs, kept beside the shortened ones the agents were shown.
const OUTPUTS = join(tmpdir(), 'wolfpack-output')
const outputs = (room: string) => join(OUTPUTS, room)

// Keeping a session's cache from running out. A ping reads the whole session at the cached
// price, which is a fraction of writing it again, so a few are worth it against the chance the
// person comes back: at most this share of what a cold start would cost goes on pings.
const PING = 'Wolfpack sent this to keep the session cached. The person did not write it. Reply with the single word: ok'
const PING_SHARE = 0.2
// A session smaller than this costs too little to pick up cold for a ping to matter.
const WARM_MIN = 30000
const SOON = (ttl: number) => (ttl >= 3600 ? 300e3 : 45e3)
type Warmth = {
  session: string; model?: string; access: Access; tools: Tool[]
  // When the last real turn ended, how long its cache lives, and how big the session was.
  at: number; ttl: number; size: number
  // The session caches for five minutes by the room's choice, so a ping has to ask for the same.
  short: boolean
  pinged?: number; pings: number; timer?: NodeJS.Timeout
}
type Draft<E = Event> = E extends Event ? Omit<E, 'id' | 'at'> : never
// What changing an earlier message took out of a room, for Undo: where its log was cut, the lines and
// subagent chats that stood after that, the folder as it was, and the parts of the summary that went.
type Trim = { from: number; lines: string[]; subs: string[]; folder?: string; was: Partial<RoomMeta> }

// The design files a project carries, each listed once even on a disk that ignores case.
function designFiles(workspace: string) {
  const seen = new Set<string>()
  return DESIGN_SOURCES.filter((f) => existsSync(join(workspace, f)) && !seen.has(f.toLowerCase()) && !!seen.add(f.toLowerCase()))
}

export class Engine {
  agents: AgentInfo[] = []
  private lives = new Map<string, Live>()
  private procs = new Map<string, Set<{ stop(closing?: boolean): void; done: Promise<unknown> }>>()
  private queues = new Map<string, Promise<unknown>>()
  // Jobs waiting or running per room. A message sent while this is above zero is queued.
  private pending = new Map<string, number>()
  // Ownership stays on the computer, off the live queue sent to every window. Telegram has no paired id.
  private senders = new WeakMap<Queued, string>()
  private gens = new Map<string, number>()
  private flushed = new Set<string>()
  private allowed = new Map<string, Set<string>>()
  private liveTimers = new Map<string, NodeJS.Timeout>()
  private listTimer: NodeJS.Timeout | null = null
  private projectTimers = new Map<string, NodeJS.Timeout>()
  private warmth = new Map<string, Warmth>()
  // What the placeholders in each room's scripts stand for, while Wolfpack runs.
  private vaults = new Map<string, Vault>()
  // The turns under way in each room, so that Stop ends what their scripts are doing at once, not
  // only when their program has gone.
  private underway = new Map<string, Set<AbortController>>()
  // Rooms stopped by a limit, waiting for the moment someone can carry on.
  private retries = new Map<string, { timer: NodeJS.Timeout; at: number }>()
  // Claims nobody proved, by room, checked without being asked once the work is over.
  private due = new Map<string, { card: string; claim: string; command: string }[]>()
  // A folder of stand-ins for the agents' commands, first on the PATH of every agent a room starts.
  private front = ''
  private shimmed = ''
  private merged = ''

  constructor(private store: Store, private hooks: Hooks, private hands?: Hands, private snaps?: Snapshots) {
    store.keep((id) => {
      const live = this.lives.get(id)
      return !!(this.pending.get(id) || this.procs.get(id)?.size || live?.turns.length || live?.runs.length || live?.hunt)
    })
  }

  // Questions asked beside a room with /btw: answered apart from the room and its history.
  readonly asides = new Asides({
    meta: (room) => this.store.room(room), events: (room) => this.store.events(room), lead: (meta) => this.main(meta), agent: (id) => this.agent(id), why: (id) => this.why(id), name: (id) => this.name(id),
    keys: () => this.store.keys(), settings: () => this.store.settings, spent: (who, room, usage) => this.store.record(who, room, usage), emit: (channel, value) => this.hooks.emit(channel, value),
    dir: () => join(this.store.dir, 'asides'),
  })

  // Several looks at the tools may be under way at once. One that began earlier and took longer
  // knows less than one that is through already, so it changes nothing.
  private looks = 0
  private seen = 0
  async refresh() {
    const look = ++this.looks
    const found = await detect(this.store.keys(), this.store.settings.models, this.store.health, this.store.settings.disabled)
    if (look < this.seen) return this.agents
    this.seen = look
    this.agents = found
    const bins = [...binsOf(this.agents).keys()]
    if (bins.join() !== this.shimmed) { this.shimmed = bins.join(); this.front = shims(join(this.store.dir, 'shims'), bins) }
    this.hooks.emit('agents', this.agents)
    // Two accounts may have turned out to be one login, or to be two again.
    const merged = this.agents.map((a) => a.also?.join() ?? '').join('|')
    if (merged !== this.merged) { this.merged = merged; this.hooks.emit('ledger', this.ledger()); this.list() }
    return this.agents
  }

  // The agent an id stands for: an account that is the same login as another agent is that agent.
  canon = (id: string) => loginOf(id, this.agents)
  private crew = (meta: RoomMeta) => crewOf(meta.crew, this.agents)
  private agent = (id: string) => { const real = this.canon(id); return this.agents.find((a) => a.id === real) }
  private name = (id: string) => this.agent(id)?.short ?? id

  why(id: string): string | null {
    id = this.canon(id)
    const a = this.agent(id)
    if (!a) return 'is not set up'
    if (this.store.settings.disabled.includes(id)) return 'is paused'
    if (!a.ready) return a.note ?? 'is not ready'
    const spent = this.store.spent[id]
    if (spent && spent.until > Date.now()) return 'is out until it resets'
    const budget = this.store.settings.budgets[id]
    if (budget > 0 && (this.totals().today[id]?.cost ?? 0) >= budget) return 'is over today\'s budget'
    return null
  }

  // The same for one room: a flow runs with nobody there, which not every maker allows.
  private out = (meta: RoomMeta, id: string) => this.why(id) ?? (meta.flow ? unattended(this.agent(id)) : null)

  // The next crewmate who can take the work, in crew order, preferring one with the same hands.
  // The next one in the crew who can take the work. When the whole crew is out, anyone else that
  // is set up and ready takes it, so a wall never ends the task. The asker never answers itself.
  // Another account of the same tool comes first, in the crew or not: it is the same agent on
  // another plan, and it carries on in the very same session.
  // By default only inside the room: another account of the same tool and the crew, never an agent
  // the person did not put here, and never one paid per token unless the failing one was too.
  // anyone: also those, for offering them to the person.
  private fallback(meta: RoomMeta, from: string, asker?: string, tried?: Set<string>, anyone = false) {
    const needTools = this.agent(from)?.tools
    const kind = kindOf(from)
    const twins = this.agents.filter((a) => a.id !== from && kindOf(a.id) === kind && a.ready && (a.kin || a.id === kind)).map((a) => a.id)
    const crew = this.crew(meta)
    const order = [...crew.slice(crew.indexOf(from) + 1), ...crew.slice(0, Math.max(0, crew.indexOf(from)))]
    const outside = this.agents.filter((a) => !crew.includes(a.id) && a.ready).map((a) => a.id)
    const billed = (id: string) => this.agent(id)?.via === 'api' && this.agent(from)?.via !== 'api'
    const pool = anyone ? [...twins, ...order, ...outside] : [...twins, ...order].filter((id) => !billed(id))
    const ok = [...new Set(pool)].filter((id) => id !== from && id !== asker && !tried?.has(id) && !this.out(meta, id))
    return ok.find((id) => !needTools || this.agent(id)?.tools) ?? ok[0] ?? null
  }

  // A task moving to another account of the same tool takes its session along: the file is copied
  // into that account's folder and the room counts it as heard there, so the work goes on with
  // everything in mind instead of from a briefing.
  private carryOver(room: string, from: string, to: string) {
    const meta = this.store.room(room)
    const session = meta?.sessions[from]
    const kind = kindOf(from)
    if (!meta || !session || kind !== kindOf(to) || (kind !== 'claude' && kind !== 'codex') || meta.sessions[to] === session) return
    if (!carry(kind, homeOf(from), homeOf(to), session, meta.workspace)) return
    this.store.update(room, (m) => {
      m.sessions[to] = session
      m.heard[to] = m.heard[from] ?? 0
      m.seen[to] = { ...(m.seen[from] ?? {}) }
      // A session picked up after a stop or a limit may not resume cleanly; then it starts fresh.
      ;(m.cutoff ??= {})[to] = session
    })
  }

  live(room: string): Live {
    let l = this.lives.get(room)
    if (!l) this.lives.set(room, (l = { turns: [], runs: [], doing: '', active: null, waiting: false, queued: [] }))
    return l
  }

  // What the subagents of the turns that are running were asked, said and did, by room. It goes to
  // a file of its own as their turn lands, and stays out of the room's live state, which is sent
  // whole many times a second.
  private subs = new Map<string, Map<string, SubChat>>()
  private subsMoved = new Map<string, Set<string>>()

  // One subagent's chat, as it is now or as it was kept.
  sub(room: string, id: string): SubChat | null {
    return this.asides.chat(room, id) ?? this.subs.get(room)?.get(id) ?? this.store.sub(room, id)
  }

  private subsChanged(room: string, chats: SubChat[]) {
    const all = this.subs.get(room) ?? new Map<string, SubChat>()
    this.subs.set(room, all)
    for (const c of chats) all.set(c.id, c)
    const moved = this.subsMoved.get(room)
    if (moved) return chats.forEach((c) => moved.add(c.id))
    this.subsMoved.set(room, new Set(chats.map((c) => c.id)))
    setTimeout(() => {
      const ids = this.subsMoved.get(room)
      this.subsMoved.delete(room)
      const list = [...(ids ?? [])].flatMap((id) => all.get(id) ?? [])
      if (list.length) this.hooks.emit('room:sub', { room, chats: list })
    }, 80)
  }

  // Their turn is over, or was stopped: what they wrote is kept, and nothing in it goes on.
  private keepSubs(room: string, ids?: Iterable<string>) {
    const all = this.subs.get(room)
    if (!all) return
    const chats = [...(ids ?? all.keys())].flatMap((id) => {
      const c = all.get(id)
      all.delete(id)
      if (!c) return []
      const { now: _, nowAt: __, ...kept } = c
      return [{ ...kept, acts: c.acts.map(unheard) }]
    })
    this.store.keepSubs(room, chats)
    if (chats.length) this.hooks.emit('room:sub', { room, chats })
  }

  private changed(room: string) {
    if (this.liveTimers.has(room)) return
    this.liveTimers.set(room, setTimeout(() => {
      this.liveTimers.delete(room)
      const live = this.live(room)
      live.waiting = this.waiting(room)
      if (live.waiting && this.store.room(room)?.later) this.later(room, null)
      this.keepQueue(room, live)
      this.hooks.emit('room:live', { room, live })
    }, 40))
    this.list()
  }

  // The queue is written down as it changes, so a crash or a power cut does not take the messages
  // behind the running one. Until a cut turn is dealt with the written queue is left as it is.
  private keepQueue(room: string, live: Live) {
    const m = this.store.room(room)
    const now = this.written(live)
    if (!m || m.cut || this.closing || JSON.stringify(m.queue ?? []) === JSON.stringify(now)) return
    this.store.update(room, (x) => { x.queue = now.length ? now : undefined })
  }

  // A phone's message is written down with the phone it came from, which decides after a restart
  // whether it may still run.
  private written(live: Live) {
    return (live.queued ?? []).map((q) => ({ ...q, phone: this.senders.get(q) }))
  }

  private list() {
    this.listTimer ??= setTimeout(() => {
      this.listTimer = null
      this.hooks.emit('rooms', this.summaries())
    }, 120)
  }

  private waiting(room: string) {
    if (this.live(room).runs.some((r) => r.state === 'asking')) return true
    const meta = this.store.room(room)
    // Archiving puts a room away with its old cards. Only an agent still holding its turn there for
    // an answer keeps it asking.
    if (meta?.archived && ![...this.asking.values()].some((q) => q.room === room)) return false
    return meta?.log?.open ?? openNeeds(this.store.peek(room)).length > 0
  }

  // The person's limits on handoffs per message; with none set, the crew hands on until it is done.
  // A limit also bounds how many rounds of @handle questions one message may have.
  private maxHops() { return this.store.settings.limits?.handoffs || Infinity }
  private maxRounds() { const h = this.store.settings.limits?.handoffs; return h ? Math.max(1, Math.ceil(h / 8)) : Infinity }

  // Rooms whose deletion can still be undone. They are out of every list, and the work in them stops.
  private hidden = new Set<string>()
  hide(room: string) {
    this.hidden.add(room)
    this.stop(room)
    this.list()
  }

  show(room: string) {
    this.hidden.delete(room)
    this.list()
  }

  summaries(): RoomSummary[] {
    return this.store.list().filter((m) => !this.hidden.has(m.id)).map((m) => {
      const l = this.live(m.id)
      const working = [...new Set(l.turns.map((t) => t.who))]
      return { id: m.id, name: m.name, created: m.created, updated: m.updated, crew: this.crew(m), workspace: m.workspace, pack: m.pack, flow: m.flow, pinned: m.pinned, archived: m.archived, ended: m.ended, looked: m.looked, unread: m.unread, later: m.later, muted: m.muted, busy: l.turns.length + l.runs.length > 0 || !!l.hunt, waiting: this.waiting(m.id), ...(working.length ? { working } : {}) }
    })
  }

  private add(room: string, draft: Draft): Event {
    const event = { ...draft, id: uid(), at: Date.now() } as Event
    this.store.append(room, event)
    if (event.kind === 'you') this.forgetTrim(room)
    if (event.kind === 'decide' && this.store.room(room)?.later) this.later(room, null)
    this.hooks.emit('room:event', { room, event })
    this.list()
    return event
  }

  private block(room: string, id: string, title: string, text: string, by?: string) {
    this.store.update(room, (m) => {
      const b = m.blocks.find((x) => x.id === id)
      if (b) {
        if (b.text === text && b.title === title) return
        Object.assign(b, { title, text, v: b.v + 1, at: Date.now(), by })
      } else m.blocks.push({ id, title, text, v: 1, at: Date.now(), by } satisfies Block)
    })
    this.hooks.emit('room:meta', this.store.room(room))
    this.syncProject(room)
  }

  // The room's memory, mirrored into AGENTS.md (and CLAUDE.md / GEMINI.md when the project has
  // them) so the same agents opened outside Wolfpack know what the room decided.
  private syncProject(room: string) {
    if (!this.store.room(room)?.project) return
    clearTimeout(this.projectTimers.get(room))
    this.projectTimers.set(room, setTimeout(() => {
      this.projectTimers.delete(room)
      const meta = this.store.room(room)
      if (meta?.project) try { writeMemory(meta) } catch (e) { this.add(room, { kind: 'note', text: `Could not update AGENTS.md: ${(e as Error).message}`, tone: 'warn' }) }
    }, 600))
  }

  setProject(room: string, on: boolean) {
    const meta = this.store.room(room)
    if (!meta || !!meta.project === on) return []
    this.store.update(room, (m) => { m.project = on || undefined })
    this.hooks.emit('room:meta', this.store.room(room))
    if (!on) { clearMemory(meta.workspace); return [] }
    return writeMemory(meta)
  }

  // Between restoring the files and writing the Undo message the canvas can still be rewinding.
  private rewinding = new Map<string, { count: number; sweep?: boolean }>()

  private prune(folder: string, unused = false) {
    return this.snaps?.prune(folder, () => {
      const hold = this.rewinding.get(resolve(folder))
      if (!hold) {
        // What Undo could still bring back keeps its checkpoints.
        const refs = this.store.checkpointRefs()
        return refs && [...refs, ...[...this.trims.values()].flatMap((t) => (t.was.checkpoints ?? []).map((c) => c.ref))]
      }
      hold.sweep ||= unused
      return null
    }, unused)
  }

  private async checkpoint(room: string, event: string, access: Access) {
    const meta = this.store.room(room)
    if (!meta || !this.snaps || access === 'plan' || this.store.settings.snapshots === false) return
    const live = this.live(room)
    live.doing = 'Saving a checkpoint of the folder'
    this.changed(room)
    const text = this.store.events(room).find((e) => e.id === event)
    const folder = meta.workspace
    const snap = await this.snaps.attempt(folder, `Before: ${text?.kind === 'you' ? text.text.slice(0, 120) : event}`)
    if (!('ref' in snap)) {
      this.store.update(room, (m) => { m.unsaved = [...(m.unsaved ?? []), { event, why: snap.why }].slice(-60) })
      this.hooks.emit('room:meta', this.store.room(room))
      return
    }
    const expired = (meta.checkpoints?.length ?? 0) >= 60
    this.store.update(room, (m) => { m.checkpoints = [...(m.checkpoints ?? []), { ref: snap.ref, event, at: Date.now() }].slice(-60) })
    this.hooks.emit('room:meta', this.store.room(room))
    // The turn does not wait for the tidying; the next checkpoint of the folder does.
    if (expired) void this.prune(folder)
  }

  async changedSince(room: string, event: string) {
    const meta = this.store.room(room)
    const cp = meta?.checkpoints?.find((c) => c.event === event)
    if (!meta || !cp || !this.snaps) return []
    return this.snaps.changed(meta.workspace, cp.ref)
  }

  // What the crew changed in answer to one message: from its checkpoint to the next message's,
  // or to the folder as it is now when it is the latest.
  async changesFor(room: string, event: string) {
    const meta = this.store.room(room)
    const list = meta?.checkpoints ?? []
    const i = list.findIndex((c) => c.event === event)
    if (!meta || i < 0 || !this.snaps) return []
    return this.snaps.diff(meta.workspace, list[i].ref, list[i + 1]?.ref)
  }

  async rewind(room: string, target: { event?: string; ref?: string }) {
    const meta = this.store.room(room)
    if (!meta || !this.snaps) throw new Error('Checkpoints are not available')
    const ref = target.ref ?? meta.checkpoints?.find((c) => c.event === target.event)?.ref
    if (!ref) throw new Error('There is no checkpoint for that message')
    await this.stopAndWait(room)
    const folder = resolve(meta.workspace)
    const hold = this.rewinding.get(folder) ?? { count: 0 }
    this.rewinding.set(folder, hold)
    hold.count++
    try {
      const r = await this.snaps.restore(folder, ref)
      const board = target.event ? await this.hooks.canvas?.back(room, target.event).catch(() => '') : ''
      const said = this.store.events(room).find((e) => e.id === target.event)
      const what = said?.kind === 'you' ? `before “${title(said.text)}”` : 'where it was before the rewind'
      this.add(room, { kind: 'note', text: `Put the folder back ${what}${board ? ', and the canvas' : ''}.${r.removed ? ` ${r.removed} new file${r.removed > 1 ? 's were' : ' was'} removed.` : ''}`, undo: r.undo })
      return r
    } finally {
      if (--hold.count === 0) {
        this.rewinding.delete(folder)
        if (hold.sweep !== undefined) void this.prune(folder, hold.sweep)
      }
    }
  }

  // Stops what runs in the room and waits until it has: a killed agent or command can still write for
  // a moment, to the folder or the chat. Given a while to exit, but never hanging on one.
  private async stopAndWait(room: string) {
    const busy = [...(this.procs.get(room) ?? [])].map((p) => p.done)
    this.stop(room)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([Promise.allSettled([...busy, this.idle(room)]), new Promise((ok) => { timer = setTimeout(ok, 10000) })])
    clearTimeout(timer)
  }

  private enqueue(room: string, job: (gen: number) => Promise<unknown>) {
    const gen = this.gens.get(room) ?? 0
    this.pending.set(room, (this.pending.get(room) ?? 0) + 1)
    const done = () => this.pending.set(room, (this.pending.get(room) ?? 1) - 1)
    const next = (this.queues.get(room) ?? Promise.resolve()).then(() => ((this.gens.get(room) ?? 0) === gen ? job(gen) : null)).finally(done).catch((e) => {
      this.add(room, { kind: 'note', text: `Something broke: ${e instanceof Error ? e.message : String(e)}`, tone: 'bad' })
      // The job never reached settle, so the room would keep saying someone is working.
      const live = this.live(room)
      if (!live.turns.length) {
        live.active = null
        live.doing = ''
        this.changed(room)
      }
    })
    this.queues.set(room, next)
    return next
  }

  idle(room: string) {
    return this.queues.get(room) ?? Promise.resolve()
  }

  create(opts: { crew: string[]; workspace: string; pack?: string; name?: string; flow?: string; studio?: boolean; optimize?: boolean }): RoomMeta {
    const meta: RoomMeta = {
      id: uid(), name: opts.name || 'New room', created: Date.now(), updated: Date.now(), crew: opts.crew, workspace: opts.workspace, pack: opts.pack, flow: opts.flow, studio: opts.studio || undefined, optimize: opts.optimize || undefined, design: opts.studio ? designFiles(opts.workspace) : undefined,
      sessions: {}, seen: {}, heard: {}, blocks: [], saved: { full: 0, sent: 0 },
    }
    if (opts.studio) Object.assign(meta, this.inspire(meta.id))
    this.store.create(meta)
    this.list()
    return meta
  }

  // A chat held in an agent's own app, brought in as a room. An agent handed its old session picks
  // it up there, so it is marked as having heard everything already in the room.
  adopt(opts: { name: string; crew: string[]; workspace: string; events: Event[]; about: string; session?: { who: string; id: string } }): RoomMeta {
    const s = opts.session
    const meta: RoomMeta = {
      id: uid(), name: opts.name, created: Date.now(), updated: Date.now(), crew: opts.crew, workspace: opts.workspace,
      sessions: s ? { [s.who]: s.id } : {}, seen: s ? { [s.who]: { imported: 1 } } : {}, heard: s ? { [s.who]: opts.events.length } : {},
      blocks: [{ id: 'imported', title: 'Imported chat', text: opts.about, v: 1, at: Date.now() }], saved: { full: 0, sent: 0 },
    }
    this.store.create(meta, opts.events)
    this.list()
    return meta
  }

  // Expert's starting points for a room: three drawn at random, and the gist of the directions the
  // last few Expert rooms wrote, so a new room looks somewhere else.
  private inspire(room: string) {
    const lately: string[] = []
    for (const m of this.store.list()) {
      if (lately.length >= 3) break
      if (m.id === room || !m.studio) continue
      try {
        const gist = directionGist(readFileSync(join(m.workspace, DIRECTION), 'utf8'))
        if (gist && !lately.includes(gist)) lately.push(gist)
      } catch { /* that room never wrote a direction */ }
    }
    return { sparks: spark(), lately }
  }

  // Prompt optimization on or off for this room: each message is researched first by a free or
  // cheap model, whose brief rides beside the person's words.
  setOptimize(room: string, on: boolean) {
    this.store.update(room, (m) => { m.optimize = on || undefined })
    this.hooks.emit('room:meta', this.store.room(room))
  }

  // Switching Studio on reads the project's own design files once and keeps the list with the room.
  setStudio(room: string, on: boolean) {
    this.store.update(room, (m) => {
      m.studio = on || undefined
      m.design = on ? designFiles(m.workspace) : undefined
      if (on && !m.sparks) Object.assign(m, this.inspire(room))
    })
    this.hooks.emit('room:meta', this.store.room(room))
  }

  mark(room: string, patch: { pinned?: boolean; archived?: boolean; unread?: boolean; muted?: boolean }) {
    this.store.update(room, (m) => {
      if (patch.unread !== undefined) { m.unread = patch.unread || undefined; if (!patch.unread) m.looked = Date.now() }
      if (patch.pinned !== undefined) m.pinned = patch.pinned || undefined
      if (patch.muted !== undefined) m.muted = patch.muted || undefined
      // An archived room leaves the list; pinning it again would only hide it twice.
      if (patch.archived !== undefined) { m.archived = patch.archived || undefined; if (patch.archived) m.pinned = undefined }
    })
    this.metaChanged(room)
    this.list()
  }

  // Puts a room off until a time, or brings it back now (null). It also comes back by itself when
  // an agent asks the person something in it, since that is what the list is for.
  private laters = new Map<string, ReturnType<typeof setTimeout>>()
  later(room: string, at: number | null) {
    if (!this.store.room(room)) return
    clearTimeout(this.laters.get(room))
    this.laters.delete(room)
    const when = at !== null && Number.isFinite(at) && at > Date.now() ? Math.floor(at) : undefined
    this.store.update(room, (m) => { m.later = when })
    if (when) this.armLater(room, when)
    this.metaChanged(room)
    this.list()
  }

  private armLater(room: string, when: number) {
    // A timer holds at most 24.8 days; a longer wait is looked at again then.
    const timer = setTimeout(() => {
      this.laters.delete(room)
      const m = this.store.room(room)
      if (m?.later && m.later > Date.now() + 1000) return this.armLater(room, m.later)
      this.later(room, null)
    }, Math.min(Math.max(when - Date.now(), 0), 2 ** 31 - 1))
    timer.unref?.()
    this.laters.set(room, timer)
  }

  // At the start: rooms put off are waited for again, and those whose time passed meanwhile are back.
  recoverLaters() {
    for (const m of this.store.list()) if (m.later) m.later > Date.now() ? this.armLater(m.id, m.later) : this.later(m.id, null)
  }

  // The room is open in a window that has focus: what it said since is no longer news.
  look(room: string) {
    const m = this.store.room(room)
    if (!m || (!m.unread && (m.looked ?? 0) >= (m.ended?.at ?? 0))) return
    this.store.update(room, (x) => { x.looked = Date.now(); x.unread = undefined })
    this.metaChanged(room)
    this.list()
  }

  // A room open in any window follows its meta, not the room list, so a change that shows in the
  // room itself (its name, pinned, archived) goes out as meta too, to every window.
  private metaChanged(room: string) {
    const meta = this.store.room(room)
    if (meta) this.hooks.emit('room:meta', meta)
  }

  // Every decision and command waiting for a person, across all rooms, newest room first.
  inbox(): Waiting[] {
    return this.store.list().flatMap((m) => {
      // Read only rooms with something open, without keeping the whole log.
      if (!this.waiting(m.id)) return []
      const items: Waiting['items'] = [
        ...openNeeds(this.store.peek(m.id)).map((e) => ({ kind: 'decide' as const, ref: e.id, text: e.text, options: e.options.map((o) => o.label), who: e.question?.who, details: e.question?.details, group: e.question?.group, n: e.question?.n, of: e.question?.of })),
        ...this.live(m.id).runs.filter((r) => r.state === 'asking').map((r) => ({ kind: 'run' as const, id: r.id, command: r.command, cwd: r.cwd, reason: r.verdict?.reason ?? '', who: r.who, edit: r.edit, asks: r.asks?.text })),
      ]
      return items.length ? [{ room: m.id, name: m.name, items }] : []
    })
  }

  rename(room: string, name: string) {
    this.store.update(room, (m) => { m.name = name.trim() || m.name })
    this.metaChanged(room)
    this.list()
  }

  remove(room: string) {
    // The id is the name of the folder deleted below, so only one that is a room gets that far.
    const folder = this.store.room(room)?.workspace
    if (folder === undefined) return
    this.stop(room)
    this.forgetTrim(room)
    this.asides.drop(room)
    this.cool(room)
    this.vaults.delete(room)
    try { rmSync(outputs(room), { recursive: true, force: true }) } catch {}
    this.store.remove(room)
    this.hooks.canvas?.remove(room)
    this.hidden.delete(room)
    clearTimeout(this.laters.get(room))
    this.laters.delete(room)
    // Checkpoints hold copies of the folder's files; they go with the last room that used it.
    if (folder && this.snaps) void this.prune(folder, !this.store.list().some((m) => m.workspace && resolve(m.workspace) === resolve(folder)))
    this.lives.delete(room)
    this.hooks.emit('room:gone', room)
    this.list()
  }

  setCrew(room: string, crew: string[]) {
    const meta = this.store.room(room)
    if (!meta || !crew.length || crew.join() === meta.crew.join()) return
    this.store.update(room, (m) => { m.crew = crew })
    this.add(room, { kind: 'crew', crew })
    this.hooks.emit('room:meta', this.store.room(room))
  }

  setWorkspace(room: string, workspace: string) {
    // With Expert on, the new folder's own design files lead from now on.
    this.cool(room)
    this.store.update(room, (m) => {
      // A name that only says which project was set up does not hold for another one.
      const named = m.name === settingUp(m) && !firstOf(this.store.events(room))
      m.workspace = workspace
      if (named && m.name !== settingUp(m)) m.name = 'New room'
      m.sessions = {}
      if (m.studio) m.design = designFiles(workspace)
    })
    this.hooks.emit('room:meta', this.store.room(room))
    this.list()
  }

  fork(room: string, at: string) {
    const meta = this.store.room(room)
    if (!meta) return null
    const events = this.store.events(room)
    const cut = events.findIndex((e) => e.id === at)
    const kept = events.slice(0, cut < 0 ? events.length : cut + 1)
    const copy: RoomMeta = {
      // A room that so far only set a project up is named by its first message, and so is its fork.
      ...structuredClone(meta), ...LEFT_BEHIND, id: uid(), name: meta.name === settingUp(meta) && !firstOf(events) ? meta.name : `${meta.name}, fork`, created: Date.now(), updated: Date.now(),
      sessions: {}, seen: {}, heard: {}, forkedFrom: { room, event: at }, project: undefined, flow: undefined,
    }
    if (!firstOf(kept)) copy.blocks = copy.blocks.filter((b) => b.id !== 'brief')
    this.store.create(copy, kept)
    this.store.copySubs(room, copy.id)
    this.hooks.canvas?.fork(room, copy.id, cut < 0 ? undefined : events.slice(cut + 1).find(toCrew)?.id)
    this.list()
    return copy
  }

  private closing = false

  // What the last change of an earlier message took out of each room, so that Undo can bring it back
  // until the next message. was: the parts of the room's summary that went with it.
  private trims = new Map<string, Trim & { token: string; timer: NodeJS.Timeout }>()
  // Rooms whose chat is being changed or put back, with what is sent to each meanwhile: it goes after.
  private redoing = new Map<string, Parameters<Engine['send']>[]>()
  // When a room's history was last taken out: a turn begun before then leaves nothing more in it.
  private trimmedAt = new Map<string, number>()

  private forgetTrim(room: string) {
    clearTimeout(this.trims.get(room)?.timer)
    this.trims.delete(room)
  }

  // The message at event is changed and sent again in the same chat: it and everything after it
  // leave the log, with what the crew keeps of them, and the new message takes its place. With
  // restore, the folder is put back the way it was before the message first, as a rewind does.
  async redo(room: string, event: string, text: string, access: Access, o: { files?: string[]; arena?: boolean; restore?: boolean } = {}) {
    if (!this.store.room(room) || !this.store.events(room).some((e) => e.id === event && e.kind === 'you')) throw new Error('That message is gone')
    if (this.redoing.has(room)) throw new Error('Still sending the last change')
    const later: Parameters<Engine['send']>[] = []
    this.redoing.set(room, later)
    let trim: Trim
    let after = 0
    try {
      if (o.restore) await this.rewind(room, { event })
      else await this.stopAndWait(room)
      const events = this.store.events(room)
      const from = events.findIndex((e) => e.id === event)
      const meta = this.store.room(room)
      if (!meta || from < 0) throw new Error('That message is gone')
      const removed = events.slice(from)
      // The rewind's own note stays: its Undo belongs to the chat that goes on.
      const note = o.restore ? removed.findLast((e): e is Extract<Event, { kind: 'note' }> => e.kind === 'note' && !!e.undo) : undefined
      after = removed.slice(1).filter((e) => e.kind === 'you' || e.kind === 'say' || e.kind === 'hands').length
      const ids = new Set(removed.map((e) => e.id))
      const lead = firstOf(events), goes = !!lead && removed.includes(lead)
      const was = structuredClone({ name: meta.name, sessions: meta.sessions, seen: meta.seen, heard: meta.heard, blocks: meta.blocks, checkpoints: meta.checkpoints, unsaved: meta.unsaved, running: meta.running, cut: meta.cut, cutoff: meta.cutoff, queue: meta.queue, autos: meta.autos, ended: meta.ended })
      const forgotten = this.forgotten(events, removed)
      const chats = chatsOf(removed, events.slice(0, from))
      // Messages still waiting from before Wolfpack closed go back to the box, not out with the turn.
      const waited = meta.cut ? meta.queue ?? [] : []
      was.queue = undefined
      // A card that offered nothing but to send them does not come back without them.
      if (!was.cut?.who) was.cut = undefined
      this.trimmedAt.set(room, Date.now())
      this.cool(room)
      // Nothing above has changed anything: should the file not take the cut, the room is as it was.
      const lines = this.store.splice(room, from, [])
      // Should their file not take it they stay there, where nothing shows them.
      let subs: string[] = []
      try { subs = this.store.cutSubs(room, chats) } catch {}
      this.store.update(room, (m) => {
        m.sessions = {}; m.seen = {}; m.heard = {}
        m.running = m.cut = m.cutoff = m.queue = m.autos = m.ended = undefined
        m.checkpoints = m.checkpoints?.filter((c) => !ids.has(c.event))
        m.unsaved = m.unsaved?.filter((c) => !ids.has(c.event))
        m.blocks = forgotten(m.blocks)
        // What the room is for and its name came from a message that goes: the new one says both.
        if (goes) m.blocks = m.blocks.filter((b) => b.id !== 'brief')
        if (goes && m.name === title(lead.text)) m.name = 'New room'
      })
      this.hooks.emit('room:splice', { room, remove: [...ids], add: [] })
      this.hooks.emit('room:meta', this.store.room(room))
      this.syncProject(room)
      // Without the id and time it had: it is told anew, after the cut.
      if (note) { const { id: _, at: __, ...draft } = note; this.add(room, draft) }
      trim = { from, lines: lines.filter((l) => !note || !l.includes(`"id":"${note.id}"`)), subs, folder: note?.undo, was }
      this.giveBack(room, waited, true)
      this.redoing.delete(room)
      this.send(room, text, access, { arena: o.arena, files: o.files })
      this.forgetTrim(room)
      const token = uid()
      const timer = setTimeout(() => this.forgetTrim(room), 5 * 60e3)
      timer.unref?.()
      this.trims.set(room, { ...trim, token, timer })
      return { id: room, after, undo: token }
    } finally {
      this.redoing.delete(room)
      this.release(room, later)
    }
  }

  // Undo of the last change: the new message and what came of it leave, and what was there stands
  // again, with the folder as it was before the change where the change put it back.
  async unredo(room: string, token: string) {
    const t = this.trims.get(room)
    if (!t || t.token !== token || this.redoing.has(room)) return false
    const later: Parameters<Engine['send']>[] = []
    this.redoing.set(room, later)
    try {
      // The folder first, as a rewind, which keeps what is there now: should it fail, the chat is as
      // it was and Undo can be tried again.
      if (t.folder) await this.rewind(room, { ref: t.folder })
      else await this.stopAndWait(room)
      const meta = this.store.room(room)
      if (!meta) return false
      const tail = this.store.events(room).slice(t.from)
      const note = t.folder ? tail.findLast((e): e is Extract<Event, { kind: 'note' }> => e.kind === 'note' && !!e.undo) : undefined
      this.trimmedAt.set(room, Date.now())
      this.cool(room)
      this.store.splice(room, t.from, t.lines)
      this.forgetTrim(room)
      this.store.putSubs(room, t.subs)
      this.store.update(room, (m) => { Object.assign(m, t.was) })
      this.hooks.emit('room:splice', { room, remove: tail.map((e) => e.id), add: this.store.events(room).slice(t.from) })
      this.hooks.emit('room:meta', this.store.room(room))
      if (note) { const { id: _, at: __, ...draft } = note; this.add(room, draft) }
      this.syncProject(room)
      this.changed(room)
      this.list()
      return true
    } finally {
      this.redoing.delete(room)
      this.release(room, later)
    }
  }

  // Sends what arrived while a chat was being changed. What a phone may no longer ask for goes back
  // to the message box instead, as when a queue is carried on after a restart.
  private release(room: string, later: Parameters<Engine['send']>[]) {
    const held = later.splice(0).map((args) => ({ args, o: (typeof args[3] === 'object' ? args[3] : {}) as { phone?: string; files?: string[] } }))
    const barred = held.filter((h) => h.o.phone && !this.may(h.o.phone))
    this.giveBack(room, barred.map((h) => ({ text: h.args[1], files: h.o.files })), true)
    for (const h of held) if (!barred.includes(h)) this.send(...h.args)
  }

  // The room's memory without what came of the removed events: what was pinned or noted from them,
  // a crewmate's answer among them, and the decisions they recorded.
  private forgotten(all: Event[], removed: Event[]) {
    const ids = new Set(removed.map((e) => e.id))
    const since = removed[0].at
    const lines = removed.flatMap((e) => {
      if (e.kind === 'pick') return [`- Picked ${this.name(e.who)}'s answer in a side by side`]
      if (e.kind !== 'chose' || e.how === 'message' || e.how === 'stopped' || e.how === 'settled') return []
      const card = all.find((x) => x.id === e.ref)
      if (card?.kind !== 'decide' || isCheck(card)) return []
      return card.question ? (e.label === 'You decide' ? [] : [`- ${card.text} ${e.label}`]) : [`- ${card.text} Chose: ${e.label}`]
    })
    return (blocks: Block[]) => blocks.flatMap((b): Block[] => {
      const from = b.id.match(/^(?:answer|pin)-(.+)$/)?.[1]
      if (from && ids.has(from)) return []
      if (b.id.startsWith('note-') && b.at >= since && b.by !== 'you') return []
      if (b.id !== 'decisions' || !lines.length) return [b]
      let text = b.text
      for (const line of lines) {
        const at = text.lastIndexOf(line)
        if (at >= 0) text = `${text.slice(0, at).replace(/\n$/, '')}${text.slice(at + line.length)}`
      }
      text = text.replace(/^\n+/, '')
      return text === b.text ? [b] : text ? [{ ...b, text, v: b.v + 1, at: Date.now() }] : []
    })
  }

  // Counts the room's stops, so work begun earlier can tell that the person has stopped it since.
  generation(room: string) {
    return this.gens.get(room) ?? 0
  }

  // Quitting the app stops every agent and command, so nothing keeps editing files afterwards.
  stopAll() {
    this.closing = true
    for (const [room, live] of this.lives) {
      // What was running is marked as cut short, and what waited in the queue is kept for later,
      // so closing the window loses neither the turn nor the messages behind it.
      this.store.update(room, (m) => {
        if (m.running) { m.cut = { ...m.running, how: 'closed' }; m.running = undefined }
        m.queue = live.queued?.length ? this.written(live) : m.queue
      })
      this.stop(room)
    }
    for (const w of this.warmth.values()) clearTimeout(w.timer)
    this.warmth.clear()
  }

  // Outputs from rooms nobody has worked in for a few days are of no use to anyone.
  async sweep() {
    try {
      for (const name of readdirSync(OUTPUTS)) {
        const dir = join(OUTPUTS, name)
        if (Date.now() - statSync(dir).mtimeMs > 3 * 86400e3) rmSync(dir, { recursive: true, force: true })
      }
    } catch {}
    await sweepTurns()
    // One background job at a time after the window opens. Even a folder with no checkpoints
    // yields to the window while its private repository is looked up.
    if (!this.snaps) return
    for (const folder of new Set(this.store.list().map((m) => m.workspace))) {
      if (this.closing) return
      if (folder) await this.prune(folder)
    }
  }

  private cool(room: string, who?: string) {
    for (const [key, w] of this.warmth) {
      if (key !== `${room}:${who}` && !(who === undefined && key.startsWith(`${room}:`))) continue
      clearTimeout(w.timer)
      this.warmth.delete(key)
      const live = this.lives.get(room)
      const agent = key.slice(room.length + 1)
      if (live?.warm?.[agent]) { delete live.warm[agent]; this.changed(room) }
    }
  }

  // After a turn, the room waits until the session's cache is about to run out and reads it once
  // more, in a copy of the session that is thrown away, so the next message finds it cached.
  private keepWarm(room: string, who: string, w: Omit<Warmth, 'pings' | 'timer'>) {
    this.cool(room, who)
    if (w.size < WARM_MIN) return
    const state: Warmth = { ...w, pings: 0 }
    this.warmth.set(`${room}:${who}`, state)
    this.wait(room, who, state)
  }

  private wait(room: string, who: string, w: Warmth) {
    const p = rates(kindOf(who), w.model ?? '', w.ttl)
    const most = Math.max(1, Math.min(w.ttl >= 3600 ? 2 : 6, p ? Math.floor(PING_SHARE / (p.read / p.write)) : 2))
    if (w.pings >= most) return
    const due = (w.pinged ?? w.at) + w.ttl * 1000 - SOON(w.ttl)
    w.timer = setTimeout(() => { this.ping(room, who, w).catch(() => {}) }, Math.max(0, due - Date.now()))
    w.timer.unref()
  }

  private async ping(room: string, who: string, w: Warmth) {
    const meta = this.store.room(room)
    const lapses = (w.pinged ?? w.at) + w.ttl * 1000
    // A timer that fires late, after the computer slept, finds the cache gone: a ping would then
    // pay to write it all again for nobody.
    const gone = !meta || meta.archived || meta.sessions[who] !== w.session || this.store.settings.saving?.warm === false || Date.now() > lapses - 5000
    if (gone || this.why(who)) return this.cool(room, who)
    const saving = this.store.settings.saving ?? {}
    const grant = this.hands?.grant(w.tools, { kind: 'refuse' })
    const running = run(who, {
      prompt: PING, system: '', fresh: false, cwd: meta.workspace, access: w.access, model: w.model, session: w.session, fork: true,
      hands: grant?.url || undefined, hook: grant?.hook || undefined, guarded: true, outputs: saving.trim !== false ? outputs(room) : undefined,
      effort: this.store.settings.effort?.[who], lean: saving.lean, short: w.short,
    }, this.store.keys(), () => {})
    const procs = this.procs.get(room) ?? new Set()
    this.procs.set(room, procs)
    procs.add(running)
    let r: Result
    try { r = await running.done } finally { grant?.revoke(); procs.delete(running) }
    if (r.usage.cost > 0 || r.usage.cached > 0) {
      // A ping counts toward cost and nothing else, so the tokens it read never show up as saved.
      this.store.record(who, room, { input: 0, output: 0, cached: 0, cost: r.usage.cost, pings: r.usage.cost, v: 2 })
      this.aside(room, who, { ...r.usage, input: 0, output: 0, cached: 0 })
      this.hooks.emit('ledger', this.ledger())
      this.hooks.turned?.(who, r.usage)
    }
    // The agent's own turn began meanwhile, and that turn sets a timer of its own when it ends.
    if (this.warmth.get(`${room}:${who}`) !== w) return
    // It only kept the cache alive if it found it alive.
    if (r.error || !r.first || r.first.written > r.first.read) return this.cool(room, who)
    w.pinged = Date.now()
    w.pings++
    const live = this.live(room)
    live.warm = { ...live.warm, [who]: w.pinged }
    this.changed(room)
    this.wait(room, who, w)
  }

  // Whether a paired phone's message is here already: said, or waiting for its turn.
  sent(room: string, call: string) {
    const held = this.redoing.get(room)?.flatMap(([, , , o]) => (typeof o === 'object' ? [o] : [])) ?? []
    return [...this.live(room).queued, ...this.store.room(room)?.queue ?? [], ...held, ...this.store.events(room).filter((e) => e.kind === 'you')].some((x) => x.sent === call)
  }

  queuedBy(q: Queued, phone: string) {
    return this.senders.get(q) === phone
  }

  private pullPhone(live: Live, phone?: string) {
    const mine = (q: Queued) => phone === undefined ? this.senders.has(q) : this.queuedBy(q, phone)
    const pulled = live.queued.filter(mine)
    if (pulled.length) live.queued = live.queued.filter((q) => !mine(q))
    return pulled
  }

  // Stop returns only this phone's drafts to it. The desktop gets the rest, as for a local Stop.
  stopPhone(room: string, phone: string) {
    const drafts = this.pullPhone(this.live(room), phone)
    this.stop(room)
    return drafts
  }

  // A removed phone cannot leave work behind for later. Turning access off removes every phone's.
  revokePhone(phone?: string) {
    for (const [room, live] of this.lives) this.giveBack(room, this.pullPhone(live, phone))
  }

  // Stopping is instant from the user's side: what each agent wrote so far lands in the room now
  // and the live turns clear, while the processes are killed and exit in their own time.
  stop(room: string, why?: string) {
    this.gens.set(room, (this.gens.get(room) ?? 0) + 1)
    clearTimeout(this.retries.get(room)?.timer)
    this.retries.delete(room)
    this.due.delete(room)
    // What a turn waits on ends before its program does: a script calls no more tools, and a
    // question it has open goes.
    for (const turn of this.underway.get(room) ?? []) turn.abort()
    for (const p of this.procs.get(room) ?? []) p.stop(this.closing)
    this.procs.get(room)?.clear()
    this.hooks.pc?.leave(room)
    const live = this.live(room)
    // Commands too: a running one is killed and one waiting for approval is refused, so the
    // room's queue never hangs on a question nobody will answer.
    for (const r of live.runs) kill(r.id)
    for (const id of this.quiet.get(room) ?? []) kill(id)
    this.landHunt(room)
    // Help first, as when it is done, so the turn that called for it knows where it belongs. A
    // research turn leaves nothing: it was not an answer.
    for (const lt of live.turns.filter((t) => !t.brief).sort((a, b) => Number(!!b.inside) - Number(!!a.inside))) {
      this.flushed.add(lt.id)
      const text = clean(lt.text).trim()
      if (begun(lt)) this.add(room, { kind: 'say', who: lt.who, text, error: this.closing ? 'Cut short' : 'Stopped', ...this.placed(room, lt, text, lt.acts), ...hosted(lt) })
    }
    this.keepSubs(room)
    // A question the stopped agent was waiting on goes with it: nobody is left to hear the answer.
    for (const [id, q] of this.asking) if (q.room === room) { this.asking.delete(id); this.close(room, id, 'Stopped before you answered', 'stopped'); q.done(null) }
    live.asking = []
    live.turns = []
    live.doing = ''
    live.active = null
    const queued = live.queued ?? []
    live.queued = []
    // A stop with a reason is Wolfpack's own, for work that went wrong, such as a flow step that hung.
    if (why) {
      this.add(room, { kind: 'note', text: why, tone: 'warn' })
      this.store.update(room, (m) => { m.ended = { at: Date.now(), failed: true } })
      if (this.hooks.looking?.(room)) this.look(room)
      else this.metaChanged(room)
    }
    if (!this.closing) this.giveBack(room, queued)
    this.hooks.emit('room:live', { room, live })
    this.list()
  }

  pin(room: string, eventId: string) {
    const e = this.store.events(room).find((x) => x.id === eventId)
    if (!e) return
    const text = e.kind === 'say' ? e.text : e.kind === 'hands' ? e.answer : e.kind === 'you' ? e.text : e.kind === 'run' ? `${e.command}\n${e.out}` : ''
    const by = e.kind === 'say' ? e.who : e.kind === 'hands' ? e.to : 'you'
    if (text) this.block(room, `pin-${e.id}`, `Pinned from ${by === 'you' ? 'you' : this.name(by)}`, text, by)
  }

  editBlock(room: string, id: string, text: string) {
    const b = this.store.room(room)?.blocks.find((x) => x.id === id)
    if (b) this.block(room, id, b.title, text, 'you')
  }

  dropBlock(room: string, id: string) {
    this.store.update(room, (m) => { m.blocks = m.blocks.filter((b) => b.id !== id) })
    this.hooks.emit('room:meta', this.store.room(room))
  }

  // now: the person pressed Send now. While the room is busy that stops what runs and sends this
  // message first; the rest of the queue keeps its order behind it.
  send(room: string, text: string, access: Access, opts: boolean | { arena?: boolean; files?: string[]; from?: 'flow' | 'phone'; phone?: string; now?: boolean; about?: string; sent?: string; opt?: boolean } = {}) {
    const { arena = false, files, from, phone, now = false, about, sent } = typeof opts === 'boolean' ? { arena: opts } : opts
    const meta = this.store.room(room)
    if (!meta || (!text.trim() && !files?.length)) return
    const later = this.redoing.get(room)
    if (later) { later.push([room, text, access, opts]); return }
    // Off in Settings means off everywhere: the room's toggle at send time (kept with a queued
    // message if the room switches it off later) only counts while the person enabled it there.
    const opt = this.store.settings.promptOpt?.on === true && ((typeof opts === 'boolean' ? undefined : opts.opt) ?? meta.optimize ?? false)
    // An agent holding its turn for an answer gets what the person types next, unless that is a
    // command, is for someone else, or was sent with Send now, which stops the agent instead. What a
    // button on something else in the room asks waits its turn. A paired phone answers through the
    // card, since its message can be older than the question.
    const needs = huntOf(text), fit = setupOf(text)
    const open = [...this.asking].find(([, q]) => q.room === room)
    if (open && !now && !phone && from !== 'flow' && !about && !text.startsWith('!') && !needs && !fit) {
      const to = addressed(text, this.agents.filter((a) => a.ready))
      if (!to.length || to.includes(open[1].who)) return this.answered(room, open[0], [text.trim(), files?.length ? `Attached: ${files.join(', ')}` : ''].filter(Boolean).join('\n'), access, phone)
    }
    // While anything runs in the room, a message, a command included, waits under the live work
    // and joins the room only when its turn comes, so the transcript keeps the order things were
    // answered in and two turns never run over each other.
    if ((this.pending.get(room) ?? 0) > 0) {
      const q: Queued = { id: uid(), text, files: files?.length ? files : undefined, access, arena: arena || undefined, from, about, at: Date.now(), sent, opt: opt || undefined }
      const live = this.live(room)
      if (phone) this.senders.set(q, phone)
      live.queued = [...(live.queued ?? []), q]
      if (now) return this.sendNow(room, q.id)
      this.hooks.emit('room:live', { room, live })
      return this.enqueue(room, (gen) => this.drain(room, gen))
    }
    if (text.startsWith('!')) {
      const command = text.slice(1).trim()
      if (command) this.enqueue(room, () => this.shell(room, 'you', command, access))
      return
    }
    if (needs) return this.seek(room, meta, needs, { from, about, sent })
    if (fit) return this.fit(room, meta, { from, sent })
    const m = this.record(room, meta, { text, arena, files, from, about, sent })
    return this.enqueue(room, (gen) => this.answer(room, m.said, { ...m, access, arena, gen, phone, opt }))
  }

  // The person's message joins the room: who it goes to, the brief and the room's name on the
  // first one. An agent is reached by @ or by name, any that is set up; one from outside the crew
  // joins it. The main agent, first in the crew, takes every message not addressed to someone.
  private record(room: string, meta: RoomMeta, m: { text: string; arena: boolean; files?: string[]; from?: 'flow' | 'phone'; about?: string; at?: number; hunt?: string[]; setup?: boolean; sent?: string }) {
    const { text, arena, files, from, about, at = Date.now(), hunt, setup, sent } = m
    // What Wolfpack does itself is for no agent.
    const own = !!hunt || !!setup
    const mentioned = own ? [] : addressed(text, this.agents.filter((a) => a.ready))
    const crew = this.crew(meta)
    // A room whose list was lost before anybody spoke in it has nobody yet, and gets those who are ready.
    const joining = crew.length || mentioned.length ? mentioned.filter((id) => !crew.includes(id)) : this.agents.filter((a) => !this.why(a.id)).slice(0, 3).map((a) => a.id)
    if (joining.length) this.setCrew(room, [...crew, ...joining])
    const main = this.main(meta)
    const lead = mentioned[0] ?? main
    const first = !onCard(this.store.events(room), about) && !firstOf(this.store.events(room))
    // Writing on is an answer too: a question left open is behind them, and so is a card asking who
    // takes over a turn that failed. Not one that was asked after a queued message was written, which
    // the person may not have seen yet, nor by a paired phone, which answers on the card itself.
    if (from !== 'flow' && !sent && !own) for (const e of openNeeds(this.store.events(room))) if ((e.question || isHandOver(e)) && e.at <= at) this.close(room, e.id, e.question ? 'Answered in a message' : 'Left for your next message', 'message')
    const said = this.add(room, { kind: 'you', text, to: mentioned.length ? mentioned : undefined, arena: arena || undefined, cat: classify(text), lead: arena || own ? undefined : lead, files: files?.length ? files : undefined, from, about, hunt, setup, sent })
    if (first) {
      // Setting the project up is not what the room is for: the first message after it says that.
      if (!setup) this.block(room, 'brief', 'Brief', text, 'you')
      if (meta.name === 'New room' || (!setup && meta.name === settingUp(meta))) this.rename(room, setup ? settingUp(meta) : title(text))
    }
    return { said, mentioned, main, lead }
  }

  // Runs the first message waiting in the queue. Every queued message adds one of these jobs and
  // each takes whatever is first when it starts, so after an Edit, a Remove or a Send now the
  // queue still runs in the order the room shows.
  private async drain(room: string, gen: number) {
    const q = this.live(room).queued?.[0]
    if (!q || !this.unqueue(room, q.id)) return
    const meta = this.store.room(room)
    if (!meta) return
    const requested = q.access ?? 'workspace'
    const access = this.senders.has(q) ? phoneAccess(requested, this.store.settings.phone?.access) : requested
    const command = q.text.startsWith('!') ? q.text.slice(1).trim() : null
    const needs = command === null ? huntOf(q.text) : null
    const fit = command === null && setupOf(q.text)
    if (command !== null || needs || fit) {
      if (command) await this.shell(room, 'you', command, access)
      else if (needs) await this.seek(room, meta, needs, q, gen)
      else if (fit) await this.fit(room, meta, q, gen)
      // A check that waited for this message still runs after it.
      if (this.due.get(room)?.length) await this.finish(room, gen, access)
      return
    }
    const m = this.record(room, meta, { text: q.text, arena: !!q.arena, files: q.files, from: q.from, about: q.about, at: q.at, sent: q.sent })
    await this.answer(room, m.said, { ...m, access, arena: !!q.arena, gen, phone: this.senders.get(q), opt: q.opt })
  }

  // Send now: the message goes to the front of the queue and what runs is stopped, as Stop would,
  // except that the queue stays where it is instead of going back to the message box. What the
  // agent wrote and did so far stays in the room, and its session is kept, so it picks up with
  // all of it in mind.
  sendNow(room: string, id: string) {
    const live = this.live(room)
    const q = live.queued?.find((x) => x.id === id)
    if (!q) return
    const keep = [q, ...live.queued.filter((x) => x !== q)]
    live.queued = []
    this.stop(room)
    live.queued = keep
    // Stopping dropped the jobs waiting behind the work; the queue gets one again for each message.
    for (let i = 0; i < keep.length; i++) this.enqueue(room, (gen) => this.drain(room, gen))
    this.hooks.emit('room:live', { room, live })
  }

  // Remove: a queued message the person no longer wants, gone without a trace.
  dropQueued(room: string, id: string) {
    this.unqueue(room, id)
  }

  private async answer(room: string, said: Event, o: { access: Access; arena: boolean; mentioned: string[]; main: string; lead: string; gen: number; phone?: string; opt?: boolean }) {
    const { access, arena, mentioned, main, lead, gen, phone } = o
    const meta = this.store.room(room)
    if (!meta) return
    this.hooks.canvas?.mark(room, said.id)
    await this.checkpoint(room, said.id, access)
    // The cheap first look: its brief joins the room before anyone dear reads the message, and
    // a stopped room stops here too, as it would at the turn itself.
    if (o.opt && this.store.settings.promptOpt?.on === true) await this.optimize(room, said, { gen, access, lead, phone })
    if ((this.gens.get(room) ?? 0) !== gen) return this.settle(room, gen)
    const ctx: Ctx = { gen, hops: { n: 0 }, main, phone }
    if (arena) {
      const id = uid()
      const crew = this.crew(meta).filter((c) => !this.why(c))
      if (!crew.length) this.add(room, { kind: 'note', tone: 'warn', text: 'Nobody in the crew can answer right now. Each agent is out, paused or over its budget; see Usage for when they are back.' })
      await Promise.all(crew.map((who) => this.turn(room, who, { kind: 'reply', now: said.id }, access, { ...ctx, arena: id })))
    } else {
      await this.conversation(room, lead, { kind: 'reply', now: said.id }, access, ctx)
      // Everyone else named at the start answers in turn, each seeing what came before.
      for (const who of mentioned.slice(1)) {
        if ((this.gens.get(room) ?? 0) !== gen) break
        await this.conversation(room, who, { kind: 'reply', now: said.id }, access, ctx)
      }
    }
    await this.finish(room, gen, access)
  }

  // A message that asks for skills is for the whole crew. gen: the job it already runs in.
  private seek(room: string, meta: RoomMeta, needs: string[], m: { from?: 'flow' | 'phone'; about?: string; at?: number; sent?: string }, gen?: number) {
    if (!needs.length) return void this.add(room, { kind: 'note', text: 'Say what the skills are for, one or several at once, such as: /skills SEO audits, PDF forms' })
    this.record(room, meta, { text: asked(needs), arena: false, from: m.from, about: m.about, at: m.at, hunt: needs, sent: m.sent })
    const go = async (gen: number) => {
      const hunt = await this.hunting(room, needs, { gen, hops: { n: 0 } })
      this.settle(room, gen, outcome(hunt))
    }
    return gen === undefined ? this.enqueue(room, go) : go(gen)
  }

  // /setup looks through the folder and puts a card with what fits it in the room. No agent is asked.
  // gen: the job it already runs in.
  private fit(room: string, meta: RoomMeta, m: { from?: 'flow' | 'phone'; at?: number; sent?: string }, gen?: number) {
    this.record(room, meta, { text: ASKED, arena: false, from: m.from, at: m.at, setup: true, sent: m.sent })
    const go = async (gen: number) => {
      this.live(room).doing = 'Looking through the project'
      this.changed(room)
      const found = await lookThrough(meta.workspace, this.agents.some((a) => a.found && kindOf(a.id) === 'claude'), projectOf(meta)).catch((e) => `The project could not be looked through: ${e instanceof Error ? e.message : String(e)}`)
      if ((this.gens.get(room) ?? 0) === gen) this.add(room, typeof found === 'string' ? { kind: 'note', text: found, told: true } : { kind: 'note', text: fits(found), setup: found })
      this.settle(room, gen, typeof found === 'string' ? found : 'Looked through the project. See what fits it')
    }
    return gen === undefined ? this.enqueue(room, go) : go(gen)
  }

  // What the person set up or took out on a card in the room, which its agents hear of with the next message.
  fitted(room: string, text: string) {
    if (this.store.room(room)) this.add(room, { kind: 'note', text, told: true })
  }

  // Who can be sent out: the crew, or another who is ready when nobody in it can. A model on this
  // computer answers one request at a time, so it goes alone and only when there is nobody else.
  private scouts(meta: RoomMeta) {
    const can = (id: string) => { const a = this.agent(id); return !!a && !this.why(id) && goesOut(a) && (a.via !== 'cli' || !!this.hands) }
    const near = (id: string) => this.agent(id)?.via === 'local'
    const crew = this.crew(meta)
    const all = [...crew, ...this.agents.map((a) => a.id).filter((id) => !crew.includes(id))].filter(can)
    const far = all.filter((id) => !near(id))
    const mine = far.filter((id) => crew.includes(id))
    const go = mine.length ? mine : (far.length ? far : all).slice(0, 1)
    return {
      crew: go, most: go.length && !far.length ? 1 : undefined,
      judges: [...new Set([this.main(meta), ...go])].filter(can),
      none: go.length ? undefined : crew.map((id) => `${this.name(id)} ${this.why(id) ?? 'cannot be sent out alone'}`).join(', '),
    }
  }

  // The crew looks for skills, everyone at the same time, and the room gets a card with the best.
  private async hunting(room: string, needs: string[], ctx: Ctx): Promise<Hunt> {
    const meta = this.store.room(room)
    const live = this.live(room)
    if (!meta || !this.hooks.skills) throw new Error('Skills cannot be searched for here.')
    if (live.hunt) throw new Error('A search for skills is going on in this room already. Wait for it, and put everything into one call next time.')
    const hunt: Hunt = { id: uid(), needs, state: 'searching', started: Date.now(), scouts: [], found: [], listed: 0, dropped: 0, ...within(ctx) }
    const over = () => (this.gens.get(room) ?? 0) !== ctx.gen
    live.hunt = hunt
    live.doing = 'The crew is looking for skills'
    this.changed(room)
    try {
      await research(hunt, {
        hub: this.hooks.skills, ...this.scouts(meta), name: this.name, stack: stackOf(meta.workspace), over,
        changed: () => { if (!over()) this.changed(room) },
        go: (who, job, scout) => {
          const chat: SubChat | undefined = scout && { id: scout.id, asks: [{ text: job.ask ?? '', mark: 0, acts: 0 }], text: '', acts: [] }
          if (chat) this.subsChanged(room, [chat])
          return this.errand(room, who, job, ctx.gen, (u, model) => {
            if (!chat || over()) return
            scout!.model = model || undefined
            if (u.delta) chat.text += u.delta
            if (u.acts) {
              for (const a of u.acts) { a.mark ??= chat.text.length; a.at ??= Date.now() }
              chat.acts.push(...u.acts)
            }
            const now = u.acts || u.working === '' ? undefined : u.working?.slice(0, 160) ?? chat.now
            if (now !== chat.now) chat.nowAt = Date.now()
            scout!.doing = chat.now = now
            this.subsChanged(room, [chat])
            this.changed(room)
          })
        },
      })
    } catch (e) {
      hunt.error = e instanceof Error ? e.message : String(e)
    }
    if (over()) return hunt
    hunt.state = 'done'
    this.landHunt(room)
    return hunt
  }

  // A search that is over joins the room as a note, and so does one that was stopped, with what was
  // found by then.
  private landHunt(room: string) {
    const live = this.live(room)
    const hunt = live.hunt
    if (!hunt) return
    live.hunt = undefined
    if (hunt.state !== 'done') {
      hunt.state = 'stopped'
      // Whoever was comparing them did not get to the end of it.
      delete hunt.by
      firstOrder(hunt)
      careful(hunt)
    }
    hunt.ms = Date.now() - hunt.started
    for (const s of hunt.scouts) if (s.state === 'running') { s.state = 'failed'; s.note = STOPPED; s.ms = Date.now() - s.started; delete s.doing }
    this.keepSubs(room, hunt.scouts.map((s) => s.id))
    this.add(room, { kind: 'note', text: outcome(hunt), hunt: structuredClone(hunt), ...(hunt.inside ? { inside: hunt.inside } : {}) })
    this.changed(room)
  }

  // The person installed a skill from a card in the room, which its agents hear of with the next message.
  skilled(room: string, s: InstalledSkill) {
    if (this.store.room(room)) this.add(room, { kind: 'note', text: `Installed the skill ${s.name}${s.everywhere ? '' : ' in this folder'}. Use it with ${s.command}`, skill: s.source?.id ?? s.name })
  }

  // One agent sent out by Wolfpack itself, on its own plan but not into the room: it starts in an
  // empty folder with only what it is lent, so nothing a stranger's text may talk it into is within
  // its reach. What it uses counts like any other work.
  private errand(room: string, who: string, job: Job, gen: number, seen: (u: Update, model: string) => void): Out {
    const kind = kindOf(who)
    const cli = this.agent(who)?.via === 'cli'
    let running: Running | undefined
    let stopped = false
    const once = async (model: string): Promise<Result> => {
      const dir = mkdtempSync(join(tmpdir(), 'wolfpack-out-'))
      const names = job.tools.map((t) => t.name)
      const grant = cli && this.hands ? this.hands.grant(job.tools, undefined, undefined, undefined, kind === 'antigravity' ? agyOnly(names, job.web) : undefined) : null
      const procs = this.procs.get(room) ?? new Set()
      this.procs.set(room, procs)
      const set = this.store.settings.effort?.[who]
      try {
        running = run(who, {
          prompt: job.prompt, system: job.system, cwd: dir, access: 'ask', only: job.web ? 'web' : 'words', cacheKey: `${room}:${uid()}`,
          model: model || undefined, effort: kind === 'claude' || kind === 'codex' || kind === 'antigravity' ? (set === 'low' || set === 'minimal' ? set : 'medium') : undefined,
          hands: grant?.url || undefined, hook: grant?.hook || undefined, always: names, unload: this.store.settings.unload,
          bench: !cli && names.length ? { root: dir, access: 'plan', bare: true, more: job.tools, run: async () => ({ code: null, out: '', how: '', reason: '' }), confirm: async () => false } : undefined,
        }, this.store.keys(), (u) => seen(u, model))
        procs.add(running)
        if (stopped) running.stop()
        return await running.done
      } finally {
        if (running) procs.delete(running)
        grant?.revoke()
        try { rmSync(dir, { recursive: true, force: true }) } catch { /* still held by a process on its way out */ }
      }
    }
    const done = async () => {
      const own = await this.heldModel(room, who, this.store.settings.models[who] || this.agent(who)?.model || '')
      const free = (model: string) => !((this.store.modelLimits[who]?.[model] ?? 0) > Date.now())
      // Looking around is many small steps, which Claude's middle model takes as well and faster.
      let model = kind === 'claude' && job.web && !/sonnet|haiku/i.test(own) && free('sonnet') ? 'sonnet' : own
      for (;;) {
        const r = await once(model)
        if (r.usage.input + r.usage.output + r.usage.cached > 0) {
          this.store.record(who, room, r.usage)
          this.aside(room, who, r.usage)
          this.hooks.emit('ledger', this.ledger())
          this.hooks.turned?.(who, r.usage)
        }
        if (stopped || (this.gens.get(room) ?? 0) !== gen || !r.error) return { text: clean(r.text), error: stopped ? 'Stopped' : r.error }
        if (!r.limit) return { text: clean(r.text), error: plain(r.error).slice(0, 240) }
        if (kind === 'claude') {
          this.outModel(who, model, r.limit)
          if (model !== own && free(own)) { model = own; continue }
        } else {
          this.store.spent[who] = { until: r.limit.until, reason: 'limit' }
          this.store.saveState()
        }
        this.hooks.emit('ledger', this.ledger())
        return { text: clean(r.text), error: outage('', 'hit its limit', r.limit.until).trim().replace(/^h/, 'H') }
      }
    }
    return { done: done().catch((e: Error) => ({ text: '', error: e.message })), stop: () => { stopped = true; running?.stop() } }
  }

  // One commit message, drafted by an agent of the room out of sight: the errand runs in an
  // empty folder with no tools, so nothing but the words can leave this computer. The caller
  // has already capped the summary and the patch. Throws when nobody can write it.
  async commitMessage(room: string, summary: string, patch: string): Promise<string> {
    const meta = this.store.room(room)
    if (!meta) throw new Error('That room is gone')
    const who = [this.main(meta), ...this.crew(meta)].find((id) => !!this.agent(id) && !this.why(id))
    if (!who) throw new Error('No agent in this room can write the message right now')
    const job: Job = {
      system: 'You write short git commit messages in plain English. Answer with the message only, nothing else.',
      prompt: `Write a git commit message for these changes. First line in the imperative, at most 72 characters. Plain English, no quotes, no markdown, no code fence. A short second paragraph only where it helps.\n\nChanged files:\n${summary.slice(0, 8000)}\n\nDiff:\n${patch.slice(0, 40000)}`,
      tools: [], web: false,
    }
    const out = await this.errand(room, who, job, this.gens.get(room) ?? 0, () => {}).done
    if (out.error) throw new Error(out.error)
    const text = neatMessage(out.text)
    if (!text) throw new Error('The agent wrote no message')
    return text
  }

  // Who can research a message for prompt optimization, best first: whoever the person named for
  // it in Settings, then free models, then one on this computer, then very cheap ones, the room's
  // crew first among equals. Only a tool that can be held to reading gets the job, only free
  // models where paid ones are not allowed, and never a model no list prices and no name marks
  // small.
  private async researchers(meta: RoomMeta): Promise<OptPick[]> {
    // Antigravity has nothing that holds it to reading only.
    const can = (a: AgentInfo | undefined): a is AgentInfo => !!a && a.ready && a.tools && !a.cloud && goesOut(a) && kindOf(a.id) !== 'antigravity' && !this.out(meta, a.id)
    const crew = this.crew(meta)
    const ordered = [...crew.map((id) => this.agent(id)), ...this.agents.filter((a) => !crew.includes(a.id))]
    const cands: OptCandidate[] = (await Promise.all(ordered.filter(can).map(async (a) => {
      const paid = !!this.store.settings.paid?.[a.id]
      const models = new Set([this.store.settings.models[a.id], a.model, ...(a.models ?? [])].filter((m): m is string => !!m))
      // Nothing known here is free or cheap by name, or what costs money has to be told apart:
      // ask the tool's own list, briefly, rather than guess at its prices.
      let entries: ModelEntry[] = []
      if ((sellsMany(a.id) && !paid) || ![...models].some((m) => tierOf(m) !== null)) {
        entries = await Promise.race([
          listedFor(a.id, this.store.keys()).catch(() => []),
          new Promise<ModelEntry[]>((done) => setTimeout(() => done([]), 8000)),
        ])
      }
      const known = new Map(entries.map((e) => [e.id, e]))
      for (const e of entries) models.add(e.id)
      return [...models]
        .filter((m) => !fitModel(a.id, m, paid).instead && !this.modelOut(a.id, m))
        .map((model) => ({ agent: a.id, model, local: a.via === 'local', free: known.get(model)?.free, paid: known.get(model)?.paid }))
    }))).flat()
    const picks = rankOptimizers(cands)
    const named = this.store.settings.promptOpt
    const a = named?.agent ? this.agent(named.agent) : undefined
    if (can(a)) {
      const paid = !!this.store.settings.paid?.[a.id]
      if (!paid) await knowPrices(a.id, this.store.keys())
      const { model } = fitModel(a.id, named!.model || this.store.settings.models[a.id] || a.model || '', paid)
      if (!this.modelOut(a.id, model)) picks.unshift({ agent: a.id, model, kind: a.via === 'local' ? 'local' : tierOf(model) === 0 ? 'free' : 'cheap' })
    }
    return picks
  }

  private modelOut(who: string, model: string) { return (this.store.modelLimits[who]?.[model] ?? 0) > Date.now() }

  // One message researched before the crew reads it: read-only, in the room's folder, on the
  // cheapest model that can. It shows as a turn of its own, with Stop and the queue as for any
  // other, and leaves a brief beside the person's words, never a rewrite of them. A second model
  // is tried where the first fails, and then the message goes as written, with a note saying why.
  private async optimize(room: string, said: Event, o: { gen: number; access: Access; lead: string; phone?: string }) {
    const meta = this.store.room(room)
    if (!meta || said.kind !== 'you' || !worthResearch(said.text)) return
    const stale = () => this.closing || (this.gens.get(room) ?? 0) !== o.gen
    const picks = await this.researchers(meta).catch(() => [])
    if (stale()) return
    if (!picks.length) {
      this.add(room, { kind: 'note', tone: 'warn', text: 'Prompt optimization found no free or very cheap model that can read this folder, so your message was sent as written. It needs a free model, such as one of OpenCode\'s, or a very cheap one, such as Claude Haiku.' })
      return
    }
    const failed: string[] = []
    for (const pick of picks) {
      // What the try before hit may have taken this one out as well.
      if (this.why(pick.agent) || this.modelOut(pick.agent, pick.model)) continue
      const got = await this.lookAround(room, meta, said, pick, o)
      if (stale()) return
      if (got.brief) {
        const u = got.usage
        this.add(room, { kind: 'opt', for: said.id, by: pick.agent, model: got.model || undefined, text: got.brief, free: pick.kind !== 'cheap' || undefined, usage: u && (u.input + u.output + u.cached > 0 || u.cost > 0) ? u : undefined })
        return
      }
      failed.push(`${this.name(pick.agent)} ${got.why.replace(/[.\s]+$/, '')}`)
      if (got.expired || failed.length >= 2) break
    }
    if (failed.length) this.add(room, { kind: 'note', tone: 'warn', text: `Prompt optimization did not finish, so your message was sent as written: ${failed.join('; ')}.` })
  }

  // One try at it: the brief, or why there is none. What it used counts either way.
  private async lookAround(room: string, meta: RoomMeta, said: Extract<Event, { kind: 'you' }>, pick: OptPick, o: { gen: number; access: Access; lead: string; phone?: string }): Promise<{ brief: string; why: string; model?: string; usage?: Usage; expired?: boolean }> {
    const me = this.agent(pick.agent)!
    const kind = kindOf(pick.agent)
    const cli = me.via === 'cli'
    const live = this.live(room)
    const lt: LiveTurn = { id: uid(), who: pick.agent, kind: 'say', brief: true, text: '', acts: [], started: Date.now() }
    const doing = `${me.short} is researching your message first`
    live.turns.push(lt)
    live.active = pick.agent
    live.doing = doing
    // Closing Wolfpack halfway leaves the message with the agent meant to answer it.
    this.store.update(room, (m) => { m.running = { who: o.lead, at: lt.started, access: o.access, phone: o.phone } })
    this.changed(room)
    // The last of the conversation, so words such as "fix that" still say what to look for.
    const events = this.store.events(room)
    const earlier = events.slice(0, events.findIndex((e) => e.id === said.id)).filter((e) => toCrew(e) || e.kind === 'say').slice(-2).flatMap((e) => line(e, this.name)?.slice(0, 1500) ?? [])
    const bench = cli ? undefined : { ...this.bench(room, pick.agent, 'plan', { gen: o.gen, hops: { n: 0 }, main: this.main(meta) }), ask: undefined }
    const running = run(pick.agent, {
      prompt: optPrompt(said.text, meta.workspace, said.files, earlier),
      system: OPT_SYSTEM, cwd: meta.workspace, access: cli ? 'ask' : 'plan', only: cli ? 'read' : undefined, bench, cacheKey: `${room}:opt`,
      model: pick.model || undefined, fresh: true, unload: this.store.settings.unload, limits: this.store.settings.limits,
      effort: kind === 'claude' || kind === 'codex' ? 'low' : undefined,
      env: cli ? refusals(me, this.agents, this.crew(meta), [], false) : undefined, front: this.front || undefined,
    }, this.store.keys(), (u) => {
      if ((this.gens.get(room) ?? 0) !== o.gen) return
      lt.heard = Date.now()
      if (u.acts) {
        for (const a of u.acts) { a.mark ??= 0; a.at ??= Date.now() }
        lt.acts.push(...u.acts)
        lt.now = undefined
        live.doing = doing
      }
      if (u.tokens) lt.tokens = u.tokens
      if (u.working) {
        const now = u.working.split('/private' + meta.workspace + '/').join('').split(meta.workspace + '/').join('')
        live.doing = sentence(me.short, now)
        if (lt.now !== now.slice(0, 120)) lt.nowAt = Date.now()
        lt.now = now.slice(0, 120)
      } else if (u.working === '') { lt.now = undefined; live.doing = doing }
      this.changed(room)
    })
    const procs = this.procs.get(room) ?? new Set()
    this.procs.set(room, procs)
    procs.add(running)
    // A researcher that never finishes must not hold the turn it is for.
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<null>((done) => { timer = setTimeout(() => { running.stop(); done(null) }, this.researchFor) })
    let r: Result | null
    try {
      r = await Promise.race([running.done, late])
    } finally {
      clearTimeout(timer)
      procs.delete(running)
      live.turns = live.turns.filter((t) => t !== lt)
      if (live.active === pick.agent) live.active = live.turns[live.turns.length - 1]?.who ?? null
      if (live.doing === doing || lt.now) live.doing = ''
      if (!this.closing) this.store.update(room, (m) => { if (m.running?.at === lt.started) m.running = undefined })
      this.changed(room)
    }
    if (!r) return { brief: '', why: 'took too long', expired: true }
    if (r.usage.input + r.usage.output + r.usage.cached > 0 || r.usage.cost > 0) {
      this.store.record(pick.agent, room, r.usage)
      this.aside(room, pick.agent, r.usage)
      this.hooks.emit('ledger', this.ledger())
      this.hooks.turned?.(pick.agent, r.usage)
    }
    if (r.limit) {
      if (kind === 'claude') this.outModel(pick.agent, r.model || pick.model, r.limit)
      else { this.store.spent[pick.agent] = { until: r.limit.until, reason: 'limit' }; this.store.saveState() }
      this.hooks.emit('ledger', this.ledger())
    }
    const brief = r.error ? '' : briefOf(clean(r.text))
    const why = r.error ? `said: ${plain(r.error).slice(0, 160)}` : 'wrote no brief'
    return { brief, why, model: r.model || pick.model, usage: r.usage }
  }

  // How long one researcher may take before the message goes on without it.
  researchFor = 6 * 60e3

  private unqueue(room: string, id: string) {
    const live = this.live(room)
    const q = live.queued?.find((x) => x.id === id)
    if (!q) return null
    live.queued = live.queued.filter((x) => x.id !== id)
    this.hooks.emit('room:live', { room, live })
    return q
  }

  // A drafted message goes into the person's message box, un-sent, for them to read and send:
  // how a refused pull or a copy that will not merge back gets handed to the crew.
  draftText(room: string, text: string) {
    const trimmed = String(text ?? '').trim()
    if (!trimmed || !this.store.room(room)) return
    this.giveBack(room, [{ text: trimmed }])
  }

  // A queued message the person wants back goes into the message box to be edited and sent again.
  takeBack(room: string, id: string) {
    const q = this.unqueue(room, id)
    if (q) this.giveBack(room, [q])
  }

  // A window put what was handed back into its message box: it is not offered again to one opened
  // or loaded later.
  took(room: string, n: number) {
    const live = this.lives.get(room)
    if (!live?.back || typeof n !== 'number' || live.back.n > n) return
    live.back = undefined
    this.hooks.emit('room:live', { room, live })
  }

  private backN = 0
  // A change of an earlier message that failed after its view was left: back into the message box.
  toBox(room: string, text: string, files?: string[]) {
    if (this.store.room(room)) this.giveBack(room, [{ text, files }], true)
  }

  // too: with what no window has taken yet, which would otherwise be lost.
  private giveBack(room: string, list: { text: string; files?: string[] }[], too = false) {
    if (!list.length) return
    const live = this.live(room)
    if (too && live.back) list = [...list, live.back]
    live.back = { text: list.map((q) => q.text).join('\n\n'), files: list.flatMap((q) => q.files ?? []), n: (this.backN = Math.max(Date.now(), this.backN + 1)), merge: true }
    this.hooks.emit('room:live', { room, live })
  }

  // The first crewmate that is still set up; a removed connector does not keep the role.
  private main(meta: RoomMeta): string
  private main(meta: RoomMeta | undefined): string | undefined
  private main(meta: RoomMeta | undefined) {
    if (!meta) return undefined
    const crew = this.crew(meta)
    return crew.find((id) => this.agent(id)) ?? crew[0]
  }

  pick(room: string, arena: string, who: string) {
    const events = this.store.events(room)
    if (events.some((e) => e.kind === 'pick' && e.arena === arena)) return
    const answers = events.filter((e) => e.kind === 'say' && e.arena === arena)
    const first = events.indexOf(answers[0])
    const asked = events.slice(0, first).findLast((e) => e.kind === 'you')
    const cat = (asked?.kind === 'you' && asked.cat) || classify(asked?.kind === 'you' ? asked.text : '')
    this.add(room, { kind: 'pick', arena, who })
    this.store.win(who, cat, answers.map((e) => (e as { who: string }).who))
    this.decision(room, `Picked ${this.name(who)}'s answer in a side by side`)
    this.hooks.emit('ledger', this.ledger())
  }

  private decision(room: string, line: string) {
    const prev = this.store.room(room)?.blocks.find((b) => b.id === 'decisions')?.text
    this.block(room, 'decisions', 'Decisions', [prev, `- ${line}`].filter(Boolean).join('\n'), 'you')
  }

  // words: an answer the person wrote themselves. A question also takes neither, which leaves the
  // choice to the agent.
  decide(room: string, ref: string, index: number, access: Access, words?: string, phone?: string) {
    const events = this.store.events(room)
    const e = events.find((x) => x.id === ref)
    if (!e || e.kind !== 'decide' || events.some((x) => x.kind === 'chose' && x.ref === ref)) return
    const opt = e.options[index]
    if (e.question) return this.answered(room, ref, (typeof words === 'string' ? words.trim().slice(0, 8000) : '') || opt?.label || '', access, phone)
    if (!opt) return
    this.add(room, { kind: 'chose', ref, label: opt.label })
    // What was done about a claim is not a decision about the work, so memory does not carry it.
    if (!isCheck(e)) this.decision(room, `${e.text} Chose: ${opt.label}`)
    const a = opt.action
    if (a.type === 'run') {
      this.enqueue(room, async () => {
        const ran = await this.shell(room, 'you', a.command, access, { checks: [ref] })
        const ok = ran.code === 0
        this.add(room, { kind: 'note', text: ok ? `Proved: ${a.claim}. \`${a.command}\` exited 0.` : `Still not proved: \`${a.command}\` ${ran.code === null || ran.how === 'stopped' ? ran.how : `exited ${ran.code}`}.`, tone: ok ? undefined : 'bad' })
      })
    } else if (a.type === 'ask') {
      // Where Wolfpack's own check of the claim failed, the agent is told what failed.
      const ran = e.check ? events.findLast((x): x is Extract<Event, { kind: 'run' }> => x.kind === 'run' && !!x.checks?.includes(ref)) : undefined
      const text = ran && failedRun(ran) ? `@${a.who} \`${ran.command}\` failed with exit ${ran.code} when Wolfpack checked that ${e.check}. Fix what broke, then run it and show the result.` : a.text
      const message = this.add(room, { kind: 'you', text, to: [a.who] })
      this.enqueue(room, async (gen) => { await this.conversation(room, a.who, { kind: 'reply', now: message.id }, access, { gen, hops: { n: 0 }, main: this.main(this.store.room(room)) }); await this.finish(room, gen, access) })
    } else if (a.type === 'flow') {
      const meta = this.store.room(room)
      let made: Flow | undefined
      let why = ''
      try { made = meta && this.hooks.flow?.({ ...a.flow, crew: this.crew(meta), workspace: meta.workspace, access: access === 'full' ? 'workspace' : access, pack: meta.pack }) } catch (e) { why = e instanceof Error ? e.message : String(e) }
      this.add(room, made
        ? { kind: 'note', text: `Created the flow "${made.name}". It is in Flows, where you can change it or turn it off.` }
        : { kind: 'note', text: `The flow could not be created${why ? `: ${why}` : ''}.`, tone: 'bad' })
    } else if (a.type === 'retry') {
      this.enqueue(room, async (gen) => { await this.conversation(room, a.who, { kind: 'retry', tools: a.tools }, access, { gen, hops: { n: 0 }, allow: a.tools, main: this.main(this.store.room(room)) }); await this.finish(room, gen, access) })
    }
    this.changed(room)
  }

  // Questions an agent is holding its turn for, by the id of their card.
  private asking = new Map<string, { room: string; who: string; access: Access; done(answer: string | null | undefined): void }>()
  // How long a turn waits for an answer. Under the five minutes a short cache lives and the time
  // an agent's own tool call may take; after it the question stays and the answer goes as a message.
  askWait = 4 * 60e3
  // How long a command line agent may say nothing before the room asks whether to wait on.
  silentAfter = 10 * 60e3
  silentTick = 15e3

  // The person chose to wait on an agent that has been silent: the next question comes a full spell later.
  keepWaiting(room: string) {
    for (const t of this.live(room).turns) if (t.silent) { t.silent = undefined; t.patient = Date.now() }
    this.changed(room)
  }

  private close(room: string, ref: string, label: string, how: 'message' | 'stopped' | 'settled') {
    this.add(room, { kind: 'chose', ref, label, how })
  }

  private async askPerson(room: string, who: string, asked: Asking, ctx: Ctx, access: Access): Promise<string> {
    const mine = openNeeds(this.store.events(room)).filter((e) => e.question?.who === who)
    const list = asked.list.filter((q) => !mine.some((e) => e.text === q.question))
    if (!list.length) return 'That question is already on the person\'s screen. Do not ask it again.'
    // Three cards at most on their screen; questions asked together are one.
    if (new Set(mine.map((e) => e.question!.group ?? e.id)).size >= 3) return 'Three of your questions are already open. Carry on with what does not depend on them.'
    const cards = this.cards(room, who, { ...asked, list }, within(ctx))
    const live = this.live(room)
    live.asking = [...(live.asking ?? []), ...cards.map((e) => e.id)]
    live.doing = `${this.name(who)} is waiting for your answer`
    this.changed(room)
    this.hooks.notify(this.store.room(room)!.name, asksWords(this.name(who), cards), room)
    const on = this.halt(room, who)
    const said = new Map<string, string>()
    let timer: NodeJS.Timeout | undefined
    // The turn goes on when the last is in, or with what there is once it has waited long enough.
    const end = await new Promise<'all' | 'stopped' | 'late'>((done) => {
      for (const e of cards) this.asking.set(e.id, { room, who, access, done: (answer) => {
        live.asking = live.asking?.filter((id) => id !== e.id)
        if (typeof answer !== 'string') return done(answer === null ? 'stopped' : 'late')
        said.set(e.id, answer)
        if (said.size === cards.length) done('all')
        else this.changed(room)
      } })
      timer = setTimeout(() => done('late'), this.askWait)
    })
    clearTimeout(timer)
    on()
    for (const e of cards) this.asking.delete(e.id)
    live.asking = live.asking?.filter((id) => !cards.some((e) => e.id === id))
    this.changed(room)
    if (end === 'stopped') return 'The person stopped this turn before answering.'
    const over = asked.left ? `\nOnly five go together: ask the other ${asked.left} after these.` : ''
    if (end === 'late' && !said.size) return (cards.length > 1 ? 'No answer yet. The questions stay on their screen, and the answers will come as your next message.' : 'No answer yet. The question stays on their screen, and the answer will come as your next message.') + ' Finish what does not depend on it, then end your turn and say what you are waiting for.' + over
    if (cards.length === 1) {
      const answer = said.get(cards[0].id)
      return (answer ? `The person answered: ${answer}` : 'The person leaves this to you. Take what you think is best, say in one line what you took, and carry on.') + over
    }
    const lines = cards.map((e, i) => `${i + 1}. ${e.text} → ${!said.has(e.id) ? 'not answered yet' : said.get(e.id) || 'left to you'}`).join('\n')
    const yours = [...said.values()].includes('') ? '\nWhere it is left to you, take what you think is best and say in one line what you took.' : ''
    const rest = end === 'late' ? '\nThe rest stays on their screen and will come as your next message. Finish what does not depend on it, then end your turn and say what you are waiting for.' : ''
    return `The person answered:\n${lines}${yours}${rest}${over}`
  }

  // The cards for what an agent asked: several asked together are one set, answered one after
  // another. A single one says where an interview has got to, from the second question on.
  private cards(room: string, who: string, asked: Asking, at: object = {}): Decide[] {
    const group = asked.list.length > 1 ? uid() : undefined
    const n = group ? 0 : seriesAt(this.store.events(room), who) + 1
    const of = asked.of && asked.of >= n ? asked.of : undefined
    return asked.list.map((q, i) => this.add(room, this.question(who, q, at, group ? { group, n: i + 1, of: asked.list.length } : of || n > 1 ? { n, of } : {})) as Decide)
  }

  // An agent's turn stands still until the person has answered. Gives back what ends that.
  private halt(room: string, who: string) {
    const wait: Wait = [Date.now()]
    const lt = this.live(room).turns.findLast((t) => t.who === who)
    if (lt) (lt.waits ??= []).push(wait)
    return () => { wait[1] ??= Date.now() }
  }

  private question(who: string, q: Question, at: object = {}, place: { group?: string; n?: number; of?: number } = {}): Omit<Decide, 'id' | 'at'> {
    return {
      kind: 'decide', text: q.question, question: { who, details: q.options.map((o) => o.detail), ...place }, ...at,
      options: q.options.map((o) => ({ label: o.label, action: { type: 'ask' as const, who, text: `Answer to “${q.question}”: ${o.label}` } })),
    }
  }

  // The person's answer to a question: to the agent still waiting for it, or as a message to one
  // that has ended its turn. An empty answer leaves the choice to the agent.
  private answered(room: string, ref: string, said: string, access: Access, phone?: string) {
    const e = this.store.events(room).find((x) => x.id === ref)
    if (e?.kind !== 'decide' || !e.question) return
    const { who } = e.question
    // "2" typed in the message box or on the phone is the second option.
    const n = /^([1-5])[.)]?$/.exec(said)
    if (n) said = e.options[Number(n[1]) - 1]?.label ?? said
    const label = said || 'You decide'
    const held = this.asking.get(ref)
    // An answer to a waiting agent continues that same turn with all its existing permissions.
    if (phone && held && phoneAccess(held.access, access) !== held.access) throw new Error('Answer on the computer. This turn has more access.')
    this.asking.delete(ref)
    // Asked together and answered after the turn ended, they go back in one go, once the last is in.
    // The ones before it are in the history the agent reads.
    const more = !held && askedWith(openNeeds(this.store.events(room)), e).some((x) => x.id !== ref)
    this.add(room, { kind: 'chose', ref, label, ask: e.text, how: held ? 'live' : more ? 'kept' : 'sent', ...(held && e.inside ? { inside: e.inside } : {}) })
    if (said) this.decision(room, `${e.text} ${said}`)
    if (held) held.done(said)
    else if (!more) {
      const message = this.add(room, { kind: 'you', text: `Answer to “${e.text}”: ${said || 'you decide. Take what you think is best and say what you took.'}`, to: [who] })
      this.enqueue(room, async (gen) => { await this.conversation(room, who, { kind: 'reply', now: message.id }, access, { gen, hops: { n: 0 }, main: this.main(this.store.room(room)) }); await this.finish(room, gen, access) })
    }
    this.changed(room)
  }

  // The end of a job: what it claimed and nobody proved is checked before the room says it is done.
  private async finish(room: string, gen: number, access: Access) {
    this.settle(room, gen, await this.prove(room, gen, access))
  }

  // Runs what would settle each claim nobody proved, where the mode lets that run without asking.
  // A message waiting its turn goes first and what is left is checked after it. Stop ends a check
  // like any command. Gives back what to tell when one failed.
  private async prove(room: string, gen: number, access: Access) {
    const failed: string[] = []
    while (this.due.get(room)?.length && !this.closing && (this.gens.get(room) ?? 0) === gen && !this.live(room).queued?.length) {
      const meta = this.store.room(room)
      if (!meta) break
      const due = this.due.get(room)!
      const { command, claim } = due[0]
      this.due.set(room, due.filter((d) => d.command !== command))
      const open = openChecks(this.store.events(room))
      const mine = due.filter((d) => d.command === command && open.some((e) => e.id === d.card))
      if (!mine.length) continue
      if (decide(access, command, meta.workspace, meta.workspace, this.allowed.get(meta.workspace) ?? new Set()).decision !== 'allow') continue
      const live = this.live(room)
      live.active = null
      live.doing = `Checking that ${claim}`
      const ran = await this.shell(room, 'wolfpack', command, access, { checks: mine.map((d) => d.card) })
      if (ran.code === 0) for (const e of openChecks(this.store.events(room))) if (mine.some((d) => d.claim === e.check)) this.close(room, e.id, 'Proved', 'settled')
      if (ran.code && ran.how !== 'stopped') failed.push(`\`${command}\` failed`)
    }
    return failed.join(', ')
  }

  // news: what came of it, where that is not the last thing an agent said. gen: the job's own. One
  // that was stopped, by Stop, Send now or closing Wolfpack, did not fail and has nothing to tell:
  // Stop has cleared the room already, which goes back to how it rested.
  private settle(room: string, gen: number, news = '') {
    if (this.closing || (this.gens.get(room) ?? 0) !== gen) return
    this.hooks.pc?.leave(room)
    const live = this.live(room)
    live.active = null
    live.doing = ''
    this.changed(room)
    const meta = this.store.room(room)
    if (!meta) return
    const events = this.store.events(room)
    const needs = openNeeds(events), open = needs.at(-1)
    const last = events.findLast((e) => e.kind === 'say' || e.kind === 'wall' || toCrew(e))
    // One that was stopped or cut short before /setup looked at the project did not fail.
    this.store.update(room, (m) => { m.ended = { at: Date.now(), failed: last?.kind === 'wall' || (last?.kind === 'say' && !!last.error && !['Stopped', 'Cut short'].includes(last.error)) } })
    if (this.hooks.looking?.(room)) this.look(room)
    else this.metaChanged(room)
    this.list()
    if (this.waiting(room)) this.hooks.notify(meta.name, open?.question ? asksWords(this.name(open.question.who), askedWith(needs, open)) : 'Needs you', room)
    // A flow says once when it is finished, not after every step. An agent that only wrote its
    // question into its reply is still heard: the notification carries it.
    else if (news) this.hooks.notify(meta.name, news, room)
    else if (!meta.flow) {
      const said = events.findLast((e) => e.kind === 'say')
      const q = said?.kind === 'say' && !said.error ? closing(said.text) : ''
      this.hooks.notify(meta.name, q && said?.kind === 'say' ? `${this.name(said.who)} asks: ${q}` : 'Done', room)
    }
  }

  private async conversation(room: string, who: string, task: Task, access: Access, ctx: Ctx) {
    let res = await this.turn(room, who, task, access, ctx)
    let rounds = 0
    // Asks over the limits are not sent, but they are said out loud so nobody waits on an answer.
    const skipped: { to: string; ask: string }[] = []
    let alone = ''
    while (res && res.asks.length) {
      if (alone || ctx.hops.n >= this.maxHops() || ++rounds > this.maxRounds()) { skipped.push(...res.asks); break }
      const asker = res.who
      const now: { to: string; ask: string }[] = []
      let answered = 0
      ctx.out = []
      for (const [i, a] of res.asks.entries()) {
        if (i >= 2 || ctx.hops.n >= this.maxHops()) { now.push(a); continue }
        ctx.hops.n++
        const said = await this.turn(room, a.to, { kind: 'answer', from: asker, ask: a.ask }, access, ctx)
        if (said?.text) answered++
        else if (said) ctx.out.push(`${this.name(said.who)} ended without an answer`)
      }
      skipped.push(...now)
      // Nobody could answer: the asker hears why and finishes without it, once, rather than
      // leaving its work where it stood.
      if (!answered) alone = ctx.out.join('. ')
      if (!answered && !alone) break
      ctx.hops.n++
      res = await this.turn(room, asker, { kind: 'continue', skipped: now.length ? now : undefined, alone: alone || undefined }, access, ctx)
    }
    if (skipped.length && (this.gens.get(room) ?? 0) === ctx.gen) {
      this.add(room, { kind: 'note', tone: 'warn', text: `Not asked, to keep one message from running on: ${skipped.map((a) => `${this.name(a.to)} (“${title(a.ask)}”)`).join(', ')}. Ask again if it still matters.` })
    }
  }

  // inView: the reply that was cut off is among the room's lines the agent reads, so it is not
  // quoted a second time.
  private task(t: Task, inView = false) {
    if (!t.cut) return this.what(t)
    const so = t.cut.text.length > 2000 ? `…${t.cut.text.slice(-2000)}` : t.cut.text
    const got = inView ? 'hit its usage limit partway; its reply so far is above.' : `hit its usage limit partway. It got this far:\n${so}`
    return [this.what(t), `${this.name(t.cut.who)} started on this and ${got}\n\nCarry on from there. Do not redo what is already done.`].filter(Boolean).join('\n\n')
  }

  private what(t: Task) {
    switch (t.kind) {
      // The words for a reply come with the person's message itself, from context.ts.
      case 'reply': return ''
      case 'answer': return `${this.name(t.from)} asks you: ${t.ask}\n\nAnswer ${this.name(t.from)} directly and completely. Your answer goes straight back to them, so do not ask anyone else.`
      case 'continue': return `${t.alone ? `Nobody could answer that: ${t.alone}. Do not ask again in this reply. Finish without it, say what is left unchecked,` : 'Your crewmates answered above. Carry on with the work'} and reply to the person.${t.skipped ? ` These asks were not sent, to keep the message from running on, so do that part yourself: ${t.skipped.map((a) => `@${a.to} ${title(a.ask)}`).join('; ')}.` : ''}`
      case 'retry': return `You now have permission for: ${t.tools.join(', ')}. Carry on where you stopped.`
      case 'job': return `${this.name(t.from)} brought you in for this: ${t.job}${t.context ? `\n\nWhat ${this.name(t.from)} passed you:\n${t.context}` : ''}\n\nDo it, then end with a few lines on what you did and anything ${this.name(t.from)} needs to know. Your reply goes back to ${this.name(t.from)}, so do not ask anyone else.`
    }
  }

  private host(room: string, me: AgentInfo, crew: AgentInfo[], access: Access, ctx: Ctx): Host {
    return {
      me,
      crew,
      ready: this.agents.filter((a) => !this.why(a.id)),
      nested: (ctx.depth ?? 0) > 0,
      canWrite: access === 'workspace' || access === 'full',
      consult: (to, ask) => this.consult(room, me.id, to, ask, access, ctx),
      bring: (to, job, context) => this.bring(room, me.id, to, job, context, access, ctx),
      image: (prompt, file, size) => this.image(room, me.id, prompt, access, ctx, file, size, crew.some((a) => a.id === 'openai-api')),
      memory: () => this.store.room(room)?.blocks ?? [],
      remember: (title, text) => this.block(room, `note-${uid()}`, title, text, me.id),
      offerFlow: (flow, why) => this.offerFlow(room, me.id, flow, why, ctx),
      // Only the agent leading the room offers flows, never in a room that is itself a flow's run.
      // Side by side keeps the tool too, so the lead's instructions do not change between the two.
      lead: me.id === ctx.main && !this.store.room(room)?.flow,
      hunt: this.hooks.skills && me.id === ctx.main ? async (needs) => told(await this.hunting(room, needs, pinned(ctx))) : undefined,
      ask: this.store.room(room)?.flow ? undefined : (q) => this.askPerson(room, me.id, q, ctx, access),
    }
  }

  // A flow an agent thinks the person would want, shown as a card with Create flow and Not now.
  // One offer per room: a second is refused, so suggestions never pile up.
  private offerFlow(room: string, who: string, flow: Extract<DecideAction, { type: 'flow' }>['flow'], why: string, ctx: Ctx) {
    const events = this.store.events(room)
    if (events.some((e) => e.kind === 'decide' && e.options.some((o) => o.action.type === 'flow'))) {
      return 'A flow was already offered in this room. Do not offer another; carry on with the work.'
    }
    const steps = flow.steps.map((s, i) => `${i + 1}. ${s.text}`).join(' ')
    const when = flow.every ? schedule(flow).toLowerCase() : 'when you run it'
    this.add(room, {
      kind: 'decide',
      text: `${this.name(who)} suggests a flow: "${flow.name}", running ${when}. ${steps}${why ? ` Why: ${why}` : ''}`,
      options: [{ label: 'Create flow', action: { type: 'flow', flow } }, { label: 'Not now', action: { type: 'accept' } }],
      ...within(ctx),
    })
    return 'Offered. The person sees a card and can create the flow with one click; do not ask again.'
  }

  private async consult(room: string, from: string, to: string, ask: string, access: Access, ctx: Ctx) {
    const { r, out } = await this.askOne(room, from, to, ask, access, ctx)
    return this.handBack(to, r, out)
  }

  private async askOne(room: string, from: string, to: string, ask: string, access: Access, ctx: Ctx, models?: Record<string, string>, quiet = false, label?: string, size?: string) {
    if (++ctx.hops.n > this.maxHops()) throw new Error('This message has used the handoffs your limit in Settings allows. Finish with what you have.')
    const out: string[] = []
    const r = await this.turn(room, to, { kind: 'answer', from, ask, via: 'tool', quiet, label, size }, access, { ...pinned(ctx), arena: undefined, depth: (ctx.depth ?? 0) + 1, models, out })
    return { r, out }
  }

  // What the agent that asked is given: the answer, with a line in front when it came from someone
  // else than the one it asked or broke off, or why there is none.
  private handBack(to: string, r: Said | null, out: string[]) {
    if (!r?.text) throw new Error(`No answer: ${out.join('. ') || `${this.name(to)} ended without an answer`}. ${out.length ? 'Nobody else here can take it now. ' : ''}Carry on without it, and say so.`)
    const notes = [
      r.who === this.canon(to) ? '' : `${out.join('. ') || `${this.name(to)} was out`}, so ${this.name(r.who)} answered instead.`,
      r.error ? `${this.name(r.who)} broke off before it was done: ${r.error.replace(/[.\s]+$/, '')}. This is as far as it got.` : '',
    ].filter(Boolean)
    return notes.length ? `[${notes.join(' ')}]\n\n${r.text}` : r.text
  }

  // A crewmate joins for one piece of work: a line says so, it works in the room as itself, and it
  // steps out when done. Its report goes back to the agent that brought it in.
  private async bring(room: string, from: string, to: string, job: string, context: string | undefined, access: Access, ctx: Ctx) {
    if (++ctx.hops.n > this.maxHops()) throw new Error('This message has used the handoffs your limit in Settings allows. Finish with what you have.')
    ctx = pinned(ctx)
    this.add(room, { kind: 'joined', who: to, by: from, task: job.slice(0, 200), ...within(ctx) })
    const out: string[] = []
    const r = await this.turn(room, to, { kind: 'job', from, job, context }, access, { ...ctx, arena: undefined, depth: (ctx.depth ?? 0) + 1, out })
    this.add(room, { kind: 'left', who: r?.who ?? to, ...within(ctx) })
    return this.handBack(to, r, out)
  }

  private async image(room: string, from: string, prompt: string, access: Access, ctx: Ctx, file?: string, size?: string, api = false) {
    const meta = this.store.room(room)
    if (!meta) throw new Error('The room is gone')
    ctx = pinned(ctx)
    const path = target(meta.workspace, prompt, file)
    const key = this.store.keys().openai
    let by = 'codex'
    let usage: Usage | undefined
    // The OpenAI key draws only when it is in the room; otherwise Codex, the crewmate, does.
    if (api && key && !this.why('openai-api')) {
      by = 'openai-api'
      const live = this.live(room)
      live.doing = `Making an image for ${this.name(from)}`
      this.changed(room)
      // The request is one of the room's running jobs, so Stop calls it off as it stops an agent.
      // One asked for after a Stop is not sent at all.
      if ((this.gens.get(room) ?? 0) !== ctx.gen) throw new Error('Stopped')
      const call = new AbortController()
      const making = openaiImage(key, prompt, path, size, call.signal)
      const job = { stop: () => call.abort(), done: making.catch(() => {}) }
      const procs = this.procs.get(room) ?? new Set()
      this.procs.set(room, procs)
      procs.add(job)
      try { usage = await making } finally { procs.delete(job) }
      this.store.record(by, room, usage)
      this.hooks.emit('ledger', this.ledger())
    } else {
      const ask = `Generate this image with your image tool and save it as ${path}${size ? ` at ${size}` : ''}. Reply with the path only.\n\nImage: ${prompt}`
      // Quiet: the image itself is what the room shows, not the instruction that produced it.
      // The person's own Codex model draws the image unless they picked one for images.
      const { r, out } = await this.askOne(room, from, 'codex', ask, access, ctx, this.store.settings.imageModel ? { codex: this.store.settings.imageModel } : undefined, true, prompt, size)
      if (!existsSync(path)) throw new Error(`The image was not saved. ${(r?.text || out.join('. ')).slice(0, 300)}`)
      if (r) by = r.who
    }
    this.add(room, { kind: 'image', by, for: from, prompt, path, size, usage, ...within(ctx) })
    return `Saved ${relative(meta.workspace, path)}`
  }

  private outside(room: string, who: string, r: Reach, a: Extract<Act, { t: 'cmd' }>, where: { inside?: Inside }) {
    if (!this.agent(r.id)) return
    this.add(room, {
      kind: 'hands', from: who, to: r.id, via: 'cli', ask: (r.ask || oneLine(a.command)).slice(0, 2000), answer: clean(a.out ?? '').trim(), acts: [],
      ...(a.exit ? { error: `The command ended with exit code ${a.exit}.` } : {}), ...where,
    })
  }

  // What a turn leaves in the room beside its words: every step at its place in the text the room
  // keeps, which can be shorter than what was written live, and where the help it called for
  // belongs in that text.
  private placed(room: string, lt: LiveTurn, text: string, acts: Act[]) {
    const place = placer(lt.text, text)
    const marks: Record<string, number> = {}
    for (const e of this.store.events(room)) if (e.inside?.turn === lt.id && place(e.inside.mark) !== e.inside.mark) marks[e.id] = place(e.inside.mark)
    return {
      acts: acts.map((a): Act => {
        const mark = a.mark === undefined ? {} : { mark: place(a.mark) }
        return { ...unheard(a), ...mark }
      }),
      ...(Object.keys(marks).length ? { marks } : {}),
    }
  }

  // Adds what a turn used to the room's receipt when no message carries it.
  private aside(room: string, who: string, u: Usage) {
    const tokens = u.input + u.output + u.cached
    if (!tokens && !(u.cost > 0)) return
    this.store.update(room, (m) => {
      const s = ((m.aside ??= {})[who] ??= { cost: 0, tokens: 0 })
      s.cost += u.cost
      s.tokens += tokens
    })
    this.metaChanged(room)
  }

  private keep(room: string, who: string, r: Result) {
    this.store.update(room, (m) => {
      m.sessions[who] = r.session!
      if (r.meter) (m.meters ??= {})[who] = { ...r.meter, session: r.session! }
    })
  }

  // The next model of the same kind, short name or pinned, that is not out on its own limit.
  private nextModel(cur: string, out: Record<string, number>) {
    const name = cur.toLowerCase()
    const lane = name.startsWith('claude-') ? MODEL_FALLBACK.specific : MODEL_FALLBACK.alias
    let at = lane.indexOf(name)
    if (at < 0 && name) at = lane.findIndex((id) => family(id) === family(name))
    return [...lane.slice(at + 1), ...lane.slice(0, Math.max(0, at))].find((id) => !(out[id] > Date.now())) ?? null
  }

  // A Claude model hit its own limit while the account may still have room on the others: that
  // family is out until the reset.
  private outModel(who: string, cur: string, limit: { until: number; model?: string }) {
    const until = Math.max(limit.until, Date.now() + 60e3)
    const out = (this.store.modelLimits[who] ??= {})
    const hit = (limit.model || cur).toLowerCase()
    const marked = [...MODEL_FALLBACK.alias, ...MODEL_FALLBACK.specific].filter((id) => id === hit || (hit && family(id) === family(hit)))
    // No model named and none picked: Claude Code ran its own default, the first in line.
    if (!marked.length) marked.push((cur.toLowerCase().startsWith('claude-') ? MODEL_FALLBACK.specific : MODEL_FALLBACK.alias)[0])
    for (const id of marked) out[id] = Math.max(out[id] ?? 0, until)
    this.store.saveState()
    return { hit, out }
  }

  // The agent moves to its next model, the room says so, and the task runs on.
  // first: what to leave in the room before it says so.
  private switchModel(room: string, who: string, cur: string, limit: { until: number; model?: string }, ctx: Ctx, first?: () => void) {
    const { hit, out } = this.outModel(who, cur, limit)
    const next = this.nextModel(hit, out)
    if (!next) return null
    first?.()
    const before = this.store.settings.models[who]
    if (ctx.models) ctx.models = { ...ctx.models, [who]: next }
    delete this.store.health[who]
    if (next !== before) {
      this.store.saveSettings({ models: { ...this.store.settings.models, [who]: next } })
      this.hooks.emit('settings', this.store.settings)
      const name = MODEL_LABEL[hit] ?? MODEL_LABEL[family(hit)] ?? MODEL_LABEL[before ?? '']
      this.add(room, { kind: 'note', text: `${this.name(who)} ${name ? `hit the ${name} limit` : 'hit its model limit'}, so Wolfpack switched it to ${MODEL_LABEL[next] ?? next} and carries on.`, ...within(ctx) })
    }
    this.hooks.emit('ledger', this.ledger())
    this.refresh()
    return next
  }

  private modelOf(who: string, ctx: Ctx) { return ctx.models?.[who] || this.store.settings.models[who] || this.agent(who)?.model || '' }

  // The model a turn runs on, held to the person's choice for an agent that sells many makers' models:
  // free ones only, unless paid ones are allowed for it in Agents. A paid model swapped for a free one
  // is said once in the room.
  private told = new Set<string>()
  private async heldModel(room: string, who: string, model: string) {
    const paid = !!this.store.settings.paid?.[who]
    if (!paid) await knowPrices(who, this.store.keys())
    const r = fitModel(who, model, paid)
    const key = `${room} ${who} ${r.instead}`
    if (r.instead && !this.told.has(key)) {
      this.told.add(key)
      this.add(room, { kind: 'note', text: `${this.name(who)} runs free models only, as set in Agents. ${r.instead} costs money, so it ran on ${r.model || 'its own default'} instead.`, tone: 'warn' })
    }
    return r.model
  }

  private async turn(room: string, who: string, task: Task, access: Access, ctx: Ctx): Promise<Said | null> {
    const meta = this.store.room(room)
    if (!meta || this.closing || (this.gens.get(room) ?? 0) !== ctx.gen) return null
    who = this.canon(who)
    // What the same login said here under another id is its own session: it goes on from there.
    if (!meta.sessions[who]) for (const id of this.agent(who)?.also ?? []) if (meta.sessions[id]) { this.carryOver(room, id, who); break }
    if (kindOf(who) === 'claude' && !ctx.arena) {
      const cur = this.modelOf(who, ctx)
      const until = this.store.modelLimits[who]?.[cur] ?? 0
      if (until > Date.now()) this.switchModel(room, who, cur, { model: cur, until }, ctx)
    }
    const blocked = this.out(meta, who)
    if (blocked) {
      const asker = task.kind === 'answer' || task.kind === 'job' ? task.from : undefined
      const next = ctx.arena ? null : this.fallback(meta, who, asker, ctx.tried)
      if (next && ctx.main === who) ctx.main = next
      const until = this.store.spent[who]?.until
      ctx.out?.push(outage(this.name(who), blocked, until && until > Date.now() ? until : undefined))
      const offer = !next && !ctx.arena && !meta.flow ? this.offer(who, asker, ctx, meta, false) : null
      this.add(room, { kind: 'wall', from: who, to: next ?? '', arena: ctx.arena, reason: blocked, until, ...(next ? {} : { access }), ...(offer ? { held: true } : {}), ...within(ctx) })
      if (!next && !ctx.arena) this.armResume(room)
      if (offer) this.add(room, this.handOver(who, blocked, offer))
      if (!next || ++ctx.hops.n > this.maxHops()) return null
      this.carryOver(room, who, next)
      return this.turn(room, next, task, access, ctx)
    }
    const me = this.agent(who)!
    const ids = this.crew(meta)
    const crew = ids.map((id) => this.agent(id)).filter((a): a is AgentInfo => !!a)
    if (!crew.some((a) => a.id === who)) crew.unshift(me)
    // Rooms that had Expert on before starting points existed get theirs on their next turn.
    if (meta.studio && !meta.sparks) this.store.update(room, (m) => Object.assign(m, this.inspire(room)))
    const pack = this.hooks.packs().find((p) => p.id === meta.pack)
    const session = meta.sessions[who]
    // Only the CLIs Wolfpack knows how to resume get a delta; a connector always gets the whole room.
    // One on its own computer goes on in its session there.
    const resumed = !!session && (['claude', 'codex', 'grok', 'antigravity', ...ASKING].includes(kindOf(who)) || !!me.cloud)
    const events = this.store.events(room)
    // The log is live and grows while the agent works; only what it was sent counts as heard.
    const upto = events.length
    // Crewmates who are out right now are named in the request, not the protocol, so the cached
    // protocol stays the same when someone hits a limit and comes back.
    const out = ids.filter((id) => id !== who && this.out(meta, id)).map(this.name)
    // The checklist goes with the person's message once: not again on a continue or a retry of it.
    const asked = meta.studio && task.kind !== 'continue' && task.kind !== 'retry' ? (task.kind === 'reply' && task.now ? events.find((e) => e.id === task.now) : events.findLast(toCrew)) : undefined
    const checks = asked?.kind === 'you' ? studioChecks(task.kind === 'answer' || task.kind === 'job' ? `${asked.text}\n${task.kind === 'answer' ? task.ask : task.job}` : asked.text) : ''
    // Only the agent following the conversation reads it. Anyone joining for a task, a question
    // or because the person named them gets a briefing, which costs a fraction of the log.
    const briefed = !ctx.arena && !!ctx.main && who !== ctx.main
    // The person's message a reply answers. It is sent once, last, with the task, and not again as
    // a line of the conversation or the room's last lines.
    const now = task.kind === 'reply' ? task.now ?? events.findLast(toCrew)?.id ?? '' : undefined
    // Someone the person named, or who is carrying on after crewmates answered, also gets the last
    // few lines of the room, so a follow-up makes sense; a job or a question does not need them.
    const recent = briefed && (task.kind === 'reply' || task.kind === 'continue') ? events.slice(-12).filter((e) => e.id !== now).flatMap((e) => { const l = line(e, this.name); return l ? [{ id: e.id, l }] : [] }).slice(-8) : []
    // A reply cut off by a limit is quoted for the agent carrying on, unless it reads it already.
    const partial = task.cut ? events.findLast((e) => e.kind === 'say' && e.who === task.cut!.who) : undefined
    const inView = !!partial && (!briefed || recent.some((r) => r.id === partial.id))
    // Stop or Send now cut this agent's last reply short: it learns that once, with the message
    // that follows, so it neither redoes nor trusts work it may not have finished.
    const prior = task.kind === 'reply' ? events.findLast((e) => e.kind === 'say' && e.who === who) : undefined
    const halted = prior?.kind === 'say' && prior.error === 'Stopped' ? 'The person stopped your last reply before it finished. Whatever it had done is still in the folder: check it before you build on it, and follow their latest message.' : ''
    // A plan with steps left open goes to whoever carries the room on, whole, as nothing else may
    // hold it: so none stays open that is done, and a plan for other work does not stay up.
    const leads = task.kind !== 'answer' && task.kind !== 'job' && !ctx.arena
    const steps = leads ? plan(events, crew) : []
    const closed = steps.filter((s) => s.done).length
    const open = closed < steps.length ? `The plan beside the room, ${closed} of ${steps.length} done:\n${steps.map((s) => `- [${s.done ? 'x' : ' '}] ${s.text}`).join('\n')}\nClose what is done, and set a new plan if this is other work.` : ''
    const ask = [this.task(task, inView), halted, open, out.length ? `(Out right now, so do not ask them: ${out.join(', ')}.)` : '', checks].filter(Boolean).join('\n\n')
    const packet = (ask: string) => (briefed ? briefing(meta, events, who, ask, resumed, recent.map((r) => r.l), { now, shown: recent.map((r) => r.id) }) : prompt(meta, events, who, ask, this.name, resumed, now))
    let p = packet(ask)
    // A review of an answer further up than what this agent is sent, or has read, takes it along.
    const topic = now ? events.find((e) => e.id === now) : undefined
    const about = topic?.kind === 'you' && topic.about ? events.findIndex((e) => e.id === topic.about) : -1
    const answer = about >= 0 && (briefed || !resumed || about >= (meta.heard[who] ?? 0)) ? line(events[about], this.name) : null
    if (answer && !p.text.includes(answer)) p = packet([`The answer this is about:\n\n${answer}`, ask].filter(Boolean).join('\n\n'))

    const live = this.live(room)
    const lt: LiveTurn = { id: uid(), who, kind: task.kind === 'answer' ? 'hands' : 'say', from: task.kind === 'answer' ? task.from : undefined, ask: task.kind === 'answer' ? task.ask : undefined, arena: ctx.arena, text: '', acts: [], started: Date.now(), image: task.kind === 'answer' && task.quiet ? true : undefined, label: task.kind === 'answer' ? task.label : undefined, size: task.kind === 'answer' ? task.size : undefined, helps: task.kind === 'answer' || task.kind === 'job' || undefined, ...within(ctx) }
    live.turns.push(lt)
    live.active = who
    // A crewmate answering on a line of its own works for the agent that asked, whose turn carries on
    // with the answer: that is whom a cut has to go back to.
    if (!lt.inside) this.store.update(room, (m) => { m.running = { who: (task.kind === 'answer' || task.kind === 'job') && this.agent(task.from) ? this.canon(task.from) : who, at: lt.started, access, phone: ctx.phone } })
    live.doing = task.kind === 'answer' ? `${me.short} is answering ${this.name(task.from)}` : task.kind === 'continue' ? `${me.short} is reading the answers` : `${me.short} is working`
    if (task.kind === 'answer') live.cable = { from: task.from, to: who, at: Date.now() }
    this.changed(room)

    // Help this turn calls for is shown inside it, where it was asked for, not above it.
    const inner: Ctx = !ctx.host && !ctx.arena && lt.kind === 'say' ? { ...ctx, host: { turn: lt.id, at: () => ({ mark: lt.text.length, acts: lt.acts.length, since: Date.now() }) } } : ctx
    // Help called for through the tools. It is part of this turn until it is done, also when the
    // agent that wanted it crashed or stopped waiting.
    const help = new Set<Promise<unknown>>()
    const lent = (h: Host): Host => {
      const kept = <A extends unknown[]>(f: (...a: A) => Promise<string>) => (...a: A) => {
        // A step the crewmate ticks was closed after this turn last set the plan.
        const p = f(...a).then((got) => { if (lt.steps) move(ticked(lt.steps, got)); return got }).finally(() => { back = Date.now() })
        help.add(p)
        return p
      }
      return { ...h, consult: kept(h.consult), bring: kept(h.bring), image: kept(h.image), hunt: h.hunt && kept(h.hunt), plan: PLANS.has(kindOf(who)) ? undefined : setPlan }
    }
    let back = 0
    // The plan moves on, and the work since it last did goes to the steps it went into.
    const stood = steps.map(({ text, done }) => ({ text, done }))
    const move = (next: PlanStep[]) => {
      const work = lately(lt)
      lt.steps = worked(lt.steps ?? stood, next, work)
      lt.since = work.to
      lt.wrote = lt.tokens
    }
    const setPlan = (steps: PlanStep[]) => {
      if (!leads) return ctx.arena ? 'Side by side shows no plan. Carry on without one.' : `The plan is kept by the agent you are helping. Carry on without one.`
      move(steps)
      this.changed(room)
      const next = steps.find((s) => !s.done)
      if (!steps.length) return 'The plan is gone from the room.'
      return next ? `Shown beside the room: ${steps.filter((s) => s.done).length} of ${steps.length} done. Next: “${next.text}”.` : `Shown beside the room: all ${steps.length} done.`
    }
    // Answers side by side come at the same time, and there is one mouse.
    const pc = ctx.arena ? [] : this.hooks.pc?.tools(this.onPc(room, me, access, ctx)) ?? []
    // The canvas touches nothing in the folder, so it is lent in every mode. A crewmate that was only asked a question may look.
    const canvas = this.hooks.canvas?.tools({ room, who, name: me.short, folder: meta.workspace, turn: lt.id, arena: !!ctx.arena }, task.kind === 'answer') ?? []
    const saving = this.store.settings.saving ?? {}
    // A question about a step goes with the turn it was for: a tool that crashed takes no answer.
    // A script still running when the turn ends is stopped.
    const over = new AbortController()
    const lends = !!this.hands && me.via === 'cli' && BORROWS.has(kindOf(who))
    const external = lends ? this.gated(room, who, access, (this.hooks.tools?.(who, meta.workspace, access, room) ?? []).filter((t) => meta.studio || !t.name.startsWith('expert_'))) : []
    // Connected tools are worked through run_script, unless that is switched off, so their results
    // stay in the script. sifted counts the characters that did.
    const runner = saving.code === false ? undefined : this.hooks.scripts
    const behind = runner ? [...new Set(external.flatMap((t) => (t.server ? [t.server] : [])))] : []
    const vault = behind.length && saving.hide ? this.vaults.get(room) ?? new Vault() : undefined
    if (vault) this.vaults.set(room, vault)
    let sifted = 0
    const tools = lends
      ? [...kit(lent(this.host(room, me, crew, access, inner))), ...pc, ...canvas, ...(runner ? scripted(external, { runner, saved: savedScripts(this.store.dir, meta.workspace), signal: over.signal, hide: vault, one: access === 'ask', kept: (n) => { sifted += n } }) : external)]
      : []
    const http = me.via !== 'cli'
    // A model behind an API has no file tools of its own, so the room gives it some.
    const bench = http ? { ...this.bench(room, who, access, inner), more: [...pc, ...canvas] } : undefined
    const fails = new Map<string, number>()
    const loop = this.store.settings.limits?.failures || 0
    let looped = ''
    const system = protocol(meta, me, crew, access, pack, (http ? [...pc, ...canvas] : tools).map((t) => t.name), this.store.settings.habits, ctx.main ?? this.main(meta), meta.studio ? meta.design ?? [] : null, !!lt.helps, behind)
    // A resumed session already has the protocol; it goes again only when it changed. The mark
    // is kept with the room, so restarting Wolfpack does not send every session its rules twice.
    const sent = createHash('sha1').update(system).digest('hex').slice(0, 16)
    // Long test, build and install output is shortened on its way to Claude Code. Only where
    // commands already run without asking: the person is never shown a command they did not see.
    let cut = 0
    const shorten = kindOf(who) === 'claude' && saving.trim !== false
    const watch: Watch | undefined = shorten && (access === 'workspace' || access === 'full') ? { kind: 'shorten', dir: outputs(room), cut: (n) => { cut += n } } : undefined
    // Whether this turn finds its session cached only because the room kept it so.
    const warm = this.warmth.get(`${room}:${who}`)
    const warmed = !!warm?.pinged && warm.session === session && Date.now() > warm.at + warm.ttl * 1000 && Date.now() < warm.pinged + warm.ttl * 1000
    // Claude Code on a subscription caches for an hour, and writing an hour entry costs twice
    // the input price against 1.25 times for five minutes. The hour pays for itself when a person
    // may take a while to answer. Work nobody is waiting on, a flow or a crewmate called for one
    // job, has its next step seconds away, so its session caches for five minutes. That is
    // decided when a session starts and kept for its life: a request asking for one lifetime does
    // not find entries written for the other, and would write the whole session again.
    const natural = this.store.lifetimes[who]
    const unattended = !!meta.flow || task.kind === 'answer' || task.kind === 'job'
    const short = kindOf(who) === 'claude' && (resumed ? meta.quick?.[who] === session : unattended && saving.warm !== false)
    this.cool(room, who)
    // A message the person sends while this turn runs waits in the queue until the room is done,
    // and is never slipped into the turn: a queued task is the next task, not a change to this
    // one. Send now is the way to reach the agent at once.
    // In Auto, Claude Code runs commands without asking anyone. The room's mode is put in front
    // of each one: inside the folder they run as before, and one that reaches the internet,
    // leaves the folder or is dangerous waits for a yes in the room, like any other command.
    // In every mode, a command that would start another agent, or a second copy of this one, is
    // turned down with the way to reach that agent that shows in the room.
    // Antigravity asks about each of its steps, in every mode, so its commands always come here, and
    // so do those of the tools that ask over the line they are spoken with.
    const bins = binsOf(this.agents)
    const nested = (ctx.depth ?? 0) > 0
    const held = tools.map((t) => t.name)
    const agy = kindOf(who) === 'antigravity'
    const each = agy || ASKING.includes(kindOf(who))
    const vet: Guard = async (command, cwd) => {
      const r = reach(command, bins)
      const target = r && this.agent(r.id)
      if (target) return instead(me, target, { inCrew: ids.includes(target.id), tools: held, nested })
      if (access !== 'workspace' && !each) return null
      const root = meta.workspace
      const memory = this.allowed.get(root) ?? new Set<string>()
      this.allowed.set(root, memory)
      // Claude reports its real folder, so a workspace reached through a link is resolved too.
      const real = (p: string) => { try { return realpathSync(p) } catch { return p } }
      const v = decide(access, command, real(cwd || root), real(root), memory)
      if (v.decision === 'allow') return null
      if (v.decision === 'deny') return `Wolfpack did not run this: it ${v.reason}.`
      const a = await this.permit(room, who, command, v, false, undefined, cwd)
      if (a === 'always' && v.kind !== 'danger') memory.add(prefix(command))
      return a === 'deny' ? 'The person declined this command. Carry on without it, or ask them what to do instead.' : null
    }
    const heard = <A extends unknown[], T>(f: (...a: A) => T) => (...a: A) => askWhile(over.signal, () => f(...a))
    const guard = kindOf(who) === 'claude' ? heard(vet) : undefined
    const yes = this.consent(room, who, each)
    const rules: AgyRoom | undefined = each ? {
      access, root: meta.workspace, held, command: heard(vet), confirm: heard(this.bench(room, who, access, inner).confirm), connected: heard((tool) => this.connected(yes, tool)),
      outside: heard((what, path) => yes(`\u0000edit:${path}`, `\u0000edits:${dirname(path)}`, what, { kind: 'outside', decision: 'ask', reason: 'changes a file outside the folder' }, { text: 'This file is outside the room\'s folder. Allow the change?', always: 'Allow every change in that folder' })),
    } : undefined
    const gate = agy && rules ? agyGate(rules) : undefined
    // The subagents this turn sent off.
    const chats = new Set<string>()
    const model = await this.heldModel(room, who, ctx.models?.[who] || this.store.settings.models[who] || me.model || '')
    // Stopped while the prices were read, which can take seconds: Stop has taken the turn out of the
    // room already, and it never starts.
    if ((this.gens.get(room) ?? 0) !== ctx.gen) {
      this.flushed.delete(lt.id)
      if (!lt.inside && !this.closing) this.store.update(room, (m) => { if (m.running?.at === lt.started) m.running = undefined })
      return null
    }
    // Granted last, with nothing between it and the turn that could fail and leave it open.
    const grant = this.hands && (tools.length || watch || guard || gate) ? this.hands.grant(tools, watch, undefined, guard, gate) : null
    const running = run(who, {
      prompt: http ? p.tail : p.text, history: http ? p.history : undefined, cacheKey: `${room}:${who}`, system, fresh: !resumed || meta.protos?.[who] !== sent, cwd: meta.workspace, access,
      model, session: resumed ? session : undefined, // A session that was cut off may start its running totals anywhere, so its count is not used.
      meter: resumed && meta.cutoff?.[who] !== session && meta.meters?.[who]?.session === session ? meta.meters[who] : undefined, allow: ctx.allow, hands: grant?.url || undefined, always: tools.filter((t) => t.always || /^(?:browser|expert|pc)_/.test(t.name)).map((t) => t.name), bench,
      rules, hook: grant?.hook || undefined, outputs: shorten ? outputs(room) : undefined, effort: this.store.settings.effort?.[who], lean: saving.lean, short,
      unload: this.store.settings.unload, ownBrowser: held.includes('browser_open'), limits: this.store.settings.limits,
      env: me.via === 'cli' ? refusals(me, this.agents, ids, held, nested) : undefined, front: this.front || undefined,
    }, this.store.keys(), (u) => {
      lt.heard = Date.now()
      lt.silent = undefined
      if (u.delta) lt.text += u.delta
      if (u.acts) {
        for (const a of u.acts) { a.mark ??= lt.text.length; a.at ??= Date.now() }
        lt.acts.push(...u.acts)
        lt.now = undefined
        live.doing = `${me.short} is thinking`
        // The agent has the result of its call, so whatever came back by now has reached it.
        if (back && u.acts.some((a) => a.t === 'tool' && /wolfpack/.test(a.name))) lt.got = back
        // The loop guard: the same command failing three times means the agent is going round in
        // circles, spending the plan. Stop the turn and let the person decide.
        for (const a of u.acts) {
          // An edit in between means the agent is fixing, not looping; a pass clears the count.
          if (a.t === 'edit') { fails.clear(); continue }
          // An agent that got to another one through its own shell anyway: the room shows what
          // came back, so the person never has only "I checked with Grok" to go on.
          const r = a.t === 'cmd' && !(a.out ?? '').includes(REFUSED) ? reach(a.command, bins) : null
          if (r && a.t === 'cmd') this.outside(room, who, r, a, inner.host?.turn === lt.id ? { inside: { turn: lt.id, mark: a.mark!, acts: lt.acts.indexOf(a) + 1, since: Date.now() } } : lt.inside ? { inside: lt.inside } : {})
          if (a.t !== 'cmd' || a.exit === null) continue
          if (a.exit === 0) { fails.delete(a.command); continue }
          const n = (fails.get(a.command) ?? 0) + 1
          fails.set(a.command, n)
          if (loop && n >= loop && !looped) { looped = a.command; running.stop() }
        }
      }
      for (const s of u.agents ?? []) {
        const at = lt.acts.findIndex((a) => a.t === 'agent' && a.id === s.id)
        if (at >= 0) lt.acts[at] = s
        else lt.acts.push(s)
      }
      // A turn that was stopped has landed already, and its process may still say a word or two.
      if (u.chats && (this.gens.get(room) ?? 0) === ctx.gen) {
        this.subsChanged(room, u.chats)
        for (const c of u.chats) chats.add(c.id)
      }
      if (u.tokens) lt.tokens = u.tokens
      if (u.steps && leads) move(u.steps)
      if (u.working) {
        // Paths inside the room's folder read from the folder down.
        const now = u.working.split('/private' + meta.workspace + '/').join('').split(meta.workspace + '/').join('')
        live.doing = sentence(me.short, now)
        if (lt.now !== now.slice(0, 120)) lt.nowAt = Date.now()
        lt.now = now.slice(0, 120)
      }
      else if (u.working === '') { lt.now = undefined; live.doing = `${me.short} is writing` }
      this.changed(room)
    })
    const procs = this.procs.get(room) ?? new Set()
    this.procs.set(room, procs)
    procs.add(running)
    const under = this.underway.get(room) ?? new Set<AbortController>()
    this.underway.set(room, under.add(over))
    // A command line agent has no timeout of its own: after a long silence the person is asked, but
    // not while the turn is waiting for them.
    const quiet = me.via === 'cli' ? setInterval(() => {
      if (lt.silent || (this.gens.get(room) ?? 0) !== ctx.gen || live.asking?.length || live.runs.some((x) => x.state === 'asking')) return
      if (Date.now() - Math.max(lt.heard ?? lt.started, lt.patient ?? 0) >= this.silentAfter) { lt.silent = true; this.changed(room) }
    }, this.silentTick) : undefined
    quiet?.unref()
    let r: Result
    // A launch can throw, a full disk while writing the prompt file say. The turn still ends here,
    // and the room's queue reports what broke.
    try {
      r = await running.done
      // Whatever a tool or model leaves in its output that was never meant to be read goes here,
      // before the reply is shown, stored, remembered or handed to another agent.
      r = { ...r, text: clean(r.text) }
    } finally {
      clearInterval(quiet)
      over.abort()
      under.delete(over)
      // Not after a stop: that ends the help too, and the next message should not wait for it.
      if ((this.gens.get(room) ?? 0) === ctx.gen) await Promise.allSettled(help)
      grant?.revoke()
      procs.delete(running)
      // A turn that ended while its question was open leaves the question to be answered later.
      for (const [id, q] of this.asking) if (q.room === room && q.who === who) { this.asking.delete(id); q.done(undefined) }
      live.turns = live.turns.filter((t) => t !== lt)
      if (live.active === who) live.active = live.turns[live.turns.length - 1]?.who ?? null
      if (!lt.inside && !this.closing) this.store.update(room, (m) => { if (m.running?.at === lt.started) { m.running = undefined; if ((this.gens.get(room) ?? 0) === ctx.gen) m.autos = undefined } })
      this.keepSubs(room, chats)
      this.changed(room)
    }
    // A CLI only says what a turn used when it ends by itself. One that was stopped, ran into a
    // limit or lost count has it in its own log.
    const bare = !(r.usage.input + r.usage.output + r.usage.cached)
    if (me.via === 'cli' && r.session && (bare || r.unsure)) {
      const l = await logged(kindOf(who), homeOf(who), r.session, lt.started).catch(() => null)
      if (l) r = { ...r, usage: { ...l.usage, ttl: r.usage.ttl }, meter: l.meter ?? r.meter, model: r.model ?? l.model }
    }
    if (looped) {
      this.store.record(who, room, r.usage)
      this.hooks.emit('ledger', this.ledger())
      if (r.session && me.via === 'cli') this.keep(room, who, r)
      this.flushed.delete(lt.id)
      ctx.out?.push(`${me.short} was paused: ${oneLine(looped)} failed ${loop} times in a row`)
      const text = clean(lt.text).trim()
      this.add(room, { kind: 'say', who, text, usage: r.usage, ms: r.ms, ...this.placed(room, lt, text, r.acts.length ? r.acts : lt.acts), ...hosted(lt) })
      const other = this.fallback(meta, who)
      this.add(room, {
        kind: 'decide',
        text: `${me.short} ran \`${oneLine(looped)}\` ${loop} times and it failed each time, so Wolfpack paused it, as your limit in Settings says.`,
        options: [
          { label: 'Try another way', action: { type: 'ask', who, text: `@${who} \`${oneLine(looped)}\` failed ${loop} times. Step back, find the cause first, and try a different approach. Say what you changed.` } },
          ...(other ? [{ label: `Hand it to ${this.name(other)}`, action: { type: 'ask' as const, who: other, text: `@${other} ${me.short} got stuck: \`${oneLine(looped)}\` failed ${loop} times. Look at why and fix it.` } }] : []),
          { label: 'Leave it', action: { type: 'accept' } },
        ],
      })
      return null
    }

    if (r.usage.input + r.usage.output + r.usage.cached > 0) {
      // Command output Wolfpack shortened, in tokens at about four characters each. Without it the
      // agent would have read all of it. Memory that is not sent twice is not counted: without
      // Wolfpack there would be none to send. Tool results that stayed in a script are counted the
      // same way.
      const lean: Partial<Usage> = { cut: Math.round(cut / 4), sifted: Math.round(sifted / 4) }
      // A session the room kept cached past its lifetime: what it read beyond the part every
      // session shares would have been written again.
      // The shared part is taken at the most any new session has read of it, so this counts low.
      const base = meta.bases?.[who]
      if (warmed && r.first && base !== undefined && r.first.read > r.first.written) lean.held = Math.max(0, r.first.read - Math.max(base, this.store.shared[who] ?? 0))
      const price = rates(kindOf(who), r.model ?? '', warm?.ttl)
      if (price) {
        lean.trimmed = (lean.cut ?? 0) * price.input
        lean.scripted = (lean.sifted ?? 0) * price.input
        lean.warmed = (lean.held ?? 0) * (price.write - price.read)
      }
      // Only where Claude Code is known to ask for the hour when left alone.
      if (short && natural === 3600 && r.quick) lean.warmed = (lean.warmed ?? 0) + r.quick
      for (const k of ['cut', 'held', 'trimmed', 'warmed', 'sifted', 'scripted'] as const) if (!lean[k]) delete lean[k]
      Object.assign(r.usage, lean)
      this.store.record(who, room, r.usage)
      this.hooks.emit('ledger', this.ledger())
      this.hooks.turned?.(who, r.usage)
    }
    // Only a failure to pick the session up again: an error that merely says "invalid" or "not
    // found", a bad key or a missing model, used to throw the session away and run the turn twice.
    // A session kept after a stop that will not pick up again is started fresh the same way.
    const stopped = (this.gens.get(room) ?? 0) !== ctx.gen || r.error === 'Stopped'
    // Claude Code reports a failed request as its result, so the text can be the error itself.
    const answered = !!r.text && r.text.trim() !== r.error?.trim()
    if (resumed && !stopped && r.error && !answered && !r.limit && (LOST_SESSION.test(r.error) || meta.cutoff?.[who] === session)) {
      this.store.update(room, (m) => { delete m.sessions[who]; if (m.cutoff) delete m.cutoff[who] })
      this.aside(room, who, r.usage)
      return this.turn(room, who, task, access, ctx)
    }
    if (stopped) {
      const already = this.flushed.delete(lt.id)
      // Its chat was cut while it was still ending: neither its words nor its session, which
      // remembers what left, go back in.
      if ((this.trimmedAt.get(room) ?? 0) >= lt.started) { this.aside(room, who, r.usage); return null }
      const text = clean(lt.text).trim()
      if (begun(lt) && !already) this.add(room, { kind: 'say', who, text, usage: r.usage, error: 'Stopped', ...this.placed(room, lt, text, r.acts.length ? r.acts : lt.acts), ...hosted(lt) })
      else this.aside(room, who, r.usage)
      // The session already holds what it was sent and what it did before the stop. Keeping it
      // means the next message, a Send now above all, reads that from cache instead of writing the
      // room into a new session. Only once it has done something, which shows the CLI recorded the
      // request; a session cut off before that may not hold it.
      if (r.session && me.via === 'cli' && !ctx.arena && (lt.text.trim() || r.acts.length || lt.acts.length)) {
        this.keep(room, who, r)
        this.store.update(room, (m) => {
          if (!briefed) m.heard[who] = upto
          m.seen[who] = briefed ? { ...m.seen[who], ...p.seen } : p.seen
          ;(m.protos ??= {})[who] = sent
          ;(m.cutoff ??= {})[who] = r.session!
        })
      }
      return null
    }
    if (r.session && me.via === 'cli') this.keep(room, who, r)
    // A new session's first request reads the shared part from cache. Where even that had run
    // out, everything it sent counts as shared, so a later saving can only be counted low.
    if (kindOf(who) === 'claude' && r.session && r.first && !resumed) {
      const shared = r.first.read || r.first.written
      this.store.update(room, (m) => { (m.bases ??= {})[who] = shared })
      if (r.first.read > (this.store.shared[who] ?? 0)) {
        this.store.shared[who] = r.first.read
        this.store.saveState()
      }
    }
    const ttl = r.usage.ttl ?? warm?.ttl
    if (kindOf(who) === 'claude' && !short && r.usage.ttl && r.usage.ttl !== natural) {
      this.store.lifetimes[who] = r.usage.ttl
      this.store.saveState()
    }
    if (short && !resumed && r.session) this.store.update(room, (m) => { (m.quick ??= {})[who] = r.session! })
    // Only a session the person is talking to is worth keeping warm for them.
    if (kindOf(who) === 'claude' && r.session && r.last && ttl && !r.error && !r.limit && saving.warm !== false && !unattended) {
      this.keepWarm(room, who, { session: r.session, model: r.model, access, tools, at: Date.now(), ttl, size: r.last.read + r.last.written, short })
    }

    // Steps from before a turn failed stay on the record, so whoever takes over and the proof check
    // know about them.
    const leaveSteps = () => {
      if (r.acts.length || lt.steps) this.add(room, { kind: 'say', who, text: '', usage: r.usage, arena: ctx.arena, ms: r.ms, ...this.placed(room, lt, '', r.acts), ...hosted(lt) })
      else this.aside(room, who, r.usage)
    }
    if (r.limit && kindOf(who) === 'claude' && !ctx.arena && this.switchModel(room, who, this.modelOf(who, ctx), r.limit, ctx, leaveSteps)) return this.turn(room, who, task, access, ctx)
    // A reply that got partway before the limit is kept, and the limit still counts.
    if (r.text && r.limit) {
      this.store.spent[who] = { until: r.limit.until, reason: 'limit' }
      this.store.saveState()
      this.hooks.emit('ledger', this.ledger())
    }
    if (!r.text && (r.limit || r.error)) {
      if (r.error) r.error = plain(r.error)
      if (r.limit) this.store.spent[who] = { until: r.limit.until, reason: r.error ?? 'limit' }
      else this.store.health[who] = r.error!
      this.store.saveState()
      if (r.limit) this.hooks.emit('ledger', this.ledger())
      else this.refresh()
      leaveSteps()
      return this.handOn(room, meta, who, task, access, ctx, r.limit ? 'hit its limit' : r.error!, r.limit?.until)
    }
    if (this.store.health[who]) {
      delete this.store.health[who]
      this.store.saveState()
      this.refresh()
    }

    const handles = crew.filter((a) => a.id !== who).map((a) => a.id)
    const own = task.kind !== 'answer' && task.kind !== 'job' && !ctx.arena
    const put = own && !meta.flow ? asksPerson(r.text) : { questions: [], text: r.text }
    const parsed = own ? asks(put.text, handles) : { asks: [], text: r.text }
    let event: Event
    if (task.kind === 'answer') {
      const hands = { kind: 'hands' as const, from: task.from, to: who, ask: task.ask, answer: r.text, acts: this.placed(room, lt, r.text, r.acts).acts, usage: r.usage, ms: r.ms, via: task.via, ...(r.error && !r.limit ? { error: plain(r.error) } : {}), turn: lt.id, ...(lt.inside ? { inside: lt.inside } : {}), ...ran(lt) }
      if (task.quiet) event = { ...hands, id: uid(), at: Date.now() }
      else {
        event = this.add(room, hands)
        this.block(room, `answer-${event.id}`, `${me.short} for ${this.name(task.from)}: ${task.ask.slice(0, 60)}`, r.text, who)
      }
    } else {
      const text = parsed.text || (parsed.asks.length ? `Asking ${parsed.asks.map((a) => this.name(a.to)).join(' and ')}.` : put.questions.length > 1 ? 'I have some questions for you.' : put.questions.length ? 'I have a question for you.' : r.text)
      const draft = { kind: 'say' as const, who, text, usage: r.usage, arena: ctx.arena, ms: r.ms, ...this.placed(room, lt, text, r.acts), ...hosted(lt),
        // A CLI can fail after writing part of its answer: the text is kept and the failure shown under it.
        ...(r.error && !r.limit ? { error: plain(r.error) } : {}) }
      const proof = check(draft.text, [...events, { ...draft, id: '', at: 0 }], !!meta.studio && tools.length > 0, meta.workspace)
      // A push made some other way still shows in git, so git is asked before anyone is.
      for (const p of proof) if (p.claim === PUSHED && !p.ok) { const s = await pushState(meta.workspace); if (s) Object.assign(p, s) }
      // What an earlier message claimed and this one proved is settled.
      for (const e of openChecks(this.store.events(room))) if (proof.some((p) => p.ok && p.claim === e.check)) this.close(room, e.id, 'Proved since', 'settled')
      event = this.add(room, proof.length ? { ...draft, proof } : draft)
      if (put.questions.length) this.cards(room, who, { list: put.questions })
      // An unproved claim is a mark on the message with a way to check it. It waits for nothing,
      // so it never counts as needing the person. An unproved look is only the mark. Where the
      // project says how to check one, that also runs by itself once the work is over.
      const bad = proof.filter((x) => !x.ok && x.claim !== 'it looks right').map((x) => ({ ...x, cmd: suggest(x.claim, meta.workspace) }))
      for (const [i, { claim, text: why, cmd }] of bad.entries()) {
        // One with nothing to run gets a card only where it is the first: asking once is enough.
        if (!cmd && i) continue
        const card = this.add(room, {
          kind: 'decide',
          check: claim,
          text: `${me.short} says ${claim}, but ${why.replace(/`/g, '')}.`,
          options: [
            ...(cmd ? [{ label: `Run ${cmd}`, action: { type: 'run' as const, command: cmd, claim } }] : []),
            { label: `Ask ${me.short} to check`, action: { type: 'ask' as const, who, text: `@${who} prove that ${claim}: run the check and show the result.` } },
            { label: 'Dismiss', action: { type: 'accept' as const } },
          ],
        })
        if (cmd && !ctx.arena) this.due.set(room, [...(this.due.get(room) ?? []), { card: card.id, claim, command: cmd }])
      }
    }
    // Only a turn that happened counts as delivered: memory and savings move on success.
    this.store.update(room, (m) => {
      // A briefing is not the log: heard stays put, so an agent that later follows the room gets
      // what it missed, and seen only counts the memory it was actually sent.
      if (!briefed) m.heard[who] = upto
      m.seen[who] = briefed ? { ...m.seen[who], ...p.seen } : p.seen
      m.saved.full += p.full
      m.saved.sent += p.sent
      if (me.via === 'cli') (m.protos ??= {})[who] = sent
      if (m.cutoff?.[who]) delete m.cutoff[who]
    })

    const edited = r.acts.filter((a) => a.t === 'edit').map((a) => (a as { path: string }).path)
    if (edited.length) {
      const prev = meta.blocks.find((b) => b.id === 'files')?.text.split('\n').filter(Boolean) ?? []
      const all = [...new Set([...prev, ...edited])].sort()
      if (all.length !== prev.length) this.block(room, 'files', 'Changed files', all.join('\n'), who)
    }
    if (access === 'ask' && r.denied.length) {
      this.add(room, {
        kind: 'decide',
        text: `${me.short} was not allowed to use ${r.denied.join(', ')}.`,
        options: [{ label: 'Allow and carry on', action: { type: 'retry', who, tools: r.denied } }, { label: 'Keep it read only', action: { type: 'accept' } }],
      })
    }
    // A reply cut off by a limit is kept above, and the task carries on with someone else.
    if (r.limit && !ctx.arena) return this.handOn(room, meta, who, { ...task, cut: { who, text: r.text } }, access, ctx, 'hit its limit', r.limit.until)
    return { who, text: r.text, asks: parsed.asks, ...(r.error ? { error: plain(r.error) } : {}) }
  }

  // Passes a task on after its agent stopped: to the next one in line, or to the person once the
  // crew has handed it round too often.
  private handOn(room: string, meta: RoomMeta, who: string, task: Task, access: Access, ctx: Ctx, reason: string, until?: number): Promise<Said | null> | null {
    // In side by side everyone is already answering, so a failed slot stays empty and says why.
    ctx.tried = (ctx.tried ?? new Set()).add(who)
    const asker = task.kind === 'answer' || task.kind === 'job' ? task.from : undefined
    // A dropped connection is most likely to work the second time: the person is asked before anyone else is called.
    const net = !until && !ctx.arena && !meta.flow && isNetwork(reason)
    const next = ctx.arena || net ? null : this.fallback(meta, who, asker, ctx.tried)
    if (next && ctx.main === who) ctx.main = next
    ctx.out?.push(outage(this.name(who), reason, until))
    const offer = !next && !ctx.arena && !meta.flow ? this.offer(who, asker, ctx, meta, net) : null
    this.add(room, { kind: 'wall', from: who, to: next ?? '', arena: ctx.arena, until, reason, ...(next ? {} : { access }), ...(offer ? { held: true } : {}), ...within(ctx) })
    if (offer) this.add(room, this.handOver(who, reason, offer))
    if (next && ++ctx.hops.n <= this.maxHops()) { this.carryOver(room, who, next); return this.turn(room, next, task, access, ctx) }
    if (next) this.add(room, { kind: 'decide', text: `The crew handed this on ${this.maxHops()} times in one go, the limit set in Settings, so Wolfpack paused it here.`, options: [{ label: 'Keep going', action: { type: 'ask', who: next, text: `@${next} carry on from where the crew left off.` } }, { label: 'Leave it', action: { type: 'accept' } }] })
    if (!next && !ctx.arena) this.armResume(room)
    return null
  }

  // Whom a failed turn could go to if the person agrees: the crew first, then anyone else set up.
  private offer(who: string, asker: string | undefined, ctx: Ctx, meta: RoomMeta, retry: boolean) {
    const crew = this.fallback(meta, who, asker, ctx.tried)
    const other = this.fallback(meta, who, asker, ctx.tried, true)
    const away = other !== crew ? other : null
    return retry || other ? { retry, crew, other: away, outside: !!away && !this.crew(meta).includes(away) } : null
  }

  // The question a failed turn leaves: it never calls an agent the person did not put in the room,
  // or one that bills per token, without being told.
  private handOver(who: string, reason: string, o: { retry: boolean; crew: string | null; other: string | null; outside: boolean }): Omit<Decide, 'id' | 'at'> {
    const go = (to: string) => ({ type: 'ask' as const, who: to, text: `@${to} ${this.name(who)} could not finish (${oneLine(reason)}). Carry on with the last request.` })
    // What the person should know before agreeing goes in the text, so the button stays short.
    const facts = o.other ? `${o.outside ? ` ${this.name(o.other)} is not in this room.` : ''}${this.agent(o.other)?.via === 'api' ? ' It runs on your API key, paid per token.' : ''}` : ''
    return {
      kind: 'decide',
      text: o.retry ? `${this.name(who)} lost its connection. Try again, or hand it to someone else?${facts}` : `${wallWhy(this.name(who), reason)}, and nobody in the room can take over.${facts} Let ${this.name(o.other!)} take over?`,
      options: [
        ...(o.retry ? [{ label: `Try again with ${this.name(who)}`, action: { type: 'ask' as const, who, text: `@${who} The connection failed. Carry on where you stopped.` } }] : []),
        ...(o.crew ? [{ label: `Hand it to ${this.name(o.crew)}`, action: go(o.crew) }] : []),
        ...(o.other ? [{ label: `Let ${this.name(o.other)} take over`, action: go(o.other) }] : []),
        { label: 'Leave it', action: { type: 'accept' as const } },
      ],
    }
  }

  // The wall a task stopped at because everyone who could take it was out, while it is still the
  // last word in the room. Anything said since means the person has moved on.
  private stuck(room: string) {
    const meta = this.store.room(room)
    const last = this.store.lastWall(room)
    return meta && !meta.archived && last?.kind === 'wall' && !last.arena && !last.to && last.access ? { meta, wall: last, access: last.access } : null
  }

  // Wakes a stuck room when the first agent's limit resets. Only limits are waited for: an agent
  // that failed for another reason would fail again, over and over, with nobody watching.
  private armResume(room: string, soonest = 0) {
    const s = this.stuck(room)
    if (!s) return
    const at = this.nextWake(s.meta) ?? (s.wall.until ? Math.max(s.wall.until, Date.now()) : null)
    if (at === null) return
    const when = Math.max(at, soonest)
    const cur = this.retries.get(room)
    if (cur && cur.at <= when) return
    clearTimeout(cur?.timer)
    // A timer holds at most 24.8 days; a longer wait is looked at again then.
    const timer = setTimeout(() => {
      this.retries.delete(room)
      this.resumeRoom(room)
    }, Math.min(when - Date.now() + 1500, 2 ** 31 - 1))
    timer.unref?.()
    this.retries.set(room, { timer, at: when })
  }

  // The soonest reset among the agents that could take the task and are out.
  private nextWake(meta: RoomMeta) {
    const ids = new Set([...this.crew(meta), ...this.agents.filter((a) => a.ready).map((a) => a.id)])
    const times = [...ids].filter((id) => !this.store.settings.disabled.includes(id)).map((id) => this.store.spent[id]?.until ?? 0).filter((t) => t > Date.now())
    return times.length ? Math.min(...times) : null
  }

  private resumeRoom(room: string) {
    const s = this.stuck(room)
    if (!s) return
    if ((this.pending.get(room) ?? 0) > 0) return this.armResume(room, Date.now() + 2000)
    const free = [this.main(s.meta), ...this.crew(s.meta)].filter((id) => !this.out(s.meta, id))
    const who = free.find((id) => this.store.spent[id]) ?? free[0]
    if (!who) { if (this.nextWake(s.meta) !== null) this.armResume(room); return }
    this.add(room, { kind: 'note', text: `${this.name(who)} is back after its limit reset and carries on.` })
    this.enqueue(room, async (gen) => { await this.conversation(room, who, { kind: 'reply' }, s.access, { gen, hops: { n: 0 }, main: who }); await this.finish(room, gen, s.access) })
  }

  // At the start: a turn still marked as running was cut by a crash or a power cut, and queued
  // messages that were kept show up the same way. With the person's tick they carry on by
  // themselves, but never more than twice in a row without a turn ending properly, so a turn that
  // brings the app down does not do it again for ever.
  recoverCuts() {
    for (const m of this.store.list()) {
      if (m.running && !m.cut) this.store.update(m.id, (x) => { x.cut = { ...x.running!, how: 'crashed' } })
      if (m.running) this.store.update(m.id, (x) => { x.running = undefined })
      if (!m.cut && m.queue?.length) this.store.update(m.id, (x) => { x.cut = { who: '', at: Date.now(), access: 'ask', how: 'closed' } })
      if (!m.cut) continue
      this.metaChanged(m.id)
      // Work of a phone that may no longer ask for it waits for the person.
      const barred = [m.cut, ...m.queue ?? []].some((x) => x.phone && !this.may(x.phone, x === m.cut ? x.access : undefined))
      if (this.store.settings.carryOn && !barred && !m.archived && (m.autos ?? 0) < 2) this.continueCut(m.id, true)
    }
  }

  // Whether a phone is still let in and, where access is given, may still ask for that much.
  private may(phone: string, access?: Access) {
    return !!this.hooks.paired?.(phone) && (!access || phoneAccess(access, this.store.settings.phone?.access) === access)
  }

  // Carries on where the room was cut short: the same agent in the same session says what it was
  // told, and the messages that waited are sent again in their order. Those of a phone that was
  // removed go to the message box, and the others run in no more than their phone may now.
  continueCut(room: string, auto = false) {
    const m = this.store.room(room)
    const cut = m?.cut
    if (!m || !cut) return
    const queue = m.queue ?? []
    this.store.update(room, (x) => { x.cut = undefined; x.queue = undefined; x.autos = auto ? (x.autos ?? 0) + 1 : undefined })
    this.metaChanged(room)
    const who = [cut.who, this.main(m)].find((id) => id && !this.why(id))
    if (cut.who && who) {
      const message = this.add(room, { kind: 'you', text: INTERRUPTED, to: [who] })
      this.enqueue(room, async (gen) => { await this.conversation(room, who, { kind: 'reply', now: message.id }, cut.access, { gen, hops: { n: 0 }, main: this.main(this.store.room(room)) }); await this.finish(room, gen, cut.access) })
    } else if (cut.who) this.add(room, { kind: 'note', text: `${this.name(cut.who)} is not available to carry on.`, tone: 'warn' })
    this.giveBack(room, queue.filter((q) => q.phone && !this.may(q.phone)))
    for (const q of queue) {
      const { phone, access = cut.access } = q
      if (!phone || this.may(phone)) this.send(room, q.text, phone ? phoneAccess(access, this.store.settings.phone?.access) : access, { arena: q.arena, files: q.files, from: q.from, phone, about: q.about, sent: q.sent })
    }
    this.list()
  }

  // Not carrying on: the messages that waited go back into the message box.
  dismissCut(room: string) {
    const m = this.store.room(room)
    if (!m?.cut) return
    const queue = m.queue ?? []
    this.store.update(room, (x) => { x.cut = undefined; x.queue = undefined })
    this.giveBack(room, queue)
    this.metaChanged(room)
  }

  // After a restart, or when the limits are read again: rooms still stuck wait for their reset.
  recoverResumes() {
    for (const m of this.store.list()) this.armResume(m.id)
  }

  // An agent whose limit was lifted early, by a free reset the person used: rooms that stopped
  // over it carry on now instead of at the reset they were waiting for.
  refilled(agent: string) {
    for (const m of this.store.list()) {
      const s = this.stuck(m.id)
      if (s && (this.canon(s.wall.from) === agent || this.crew(m).includes(agent))) this.resumeRoom(m.id)
    }
  }

  // The room's folder for an agent that talks over HTTP, held to the room's mode: a command the
  // mode allows runs straight away and shows as a step of the turn, one that needs a yes is put
  // to the person in the room like any other, and an edit in Ask mode waits for the same yes.
  private quiet = new Map<string, Set<string>>()
  private bench(room: string, who: string, access: Access, ctx: Ctx): Bench {
    const meta = this.store.room(room)!
    const root = meta.workspace
    const memory = this.allowed.get(root) ?? new Set<string>()
    this.allowed.set(root, memory)
    return {
      root, access,
      run: async (command) => {
        if (decide(access, command, root, root, memory).decision === 'ask') {
          const ran = await this.shell(room, who, command, access, within(ctx))
          return { code: ran.code, out: ran.out, how: ran.how, reason: ran.verdict.reason }
        }
        const id = uid()
        const ids = this.quiet.get(room) ?? new Set<string>()
        this.quiet.set(room, ids)
        ids.add(id)
        try {
          const ran = await execute({ id, command, cwd: root, root, access, memory }, { verdict() {}, start() {}, out() {} })
          return { code: ran.code, out: ran.out, how: ran.how, reason: ran.verdict.reason }
        } finally { ids.delete(id) }
      },
      confirm: async (what) => {
        if (memory.has(EDITS)) return true
        const a = await this.permit(room, who, what, { kind: 'write', decision: 'ask', reason: 'changes a file in the folder' }, true)
        if (a === 'always') memory.add(EDITS)
        return a !== 'deny'
      },
      ask: meta.flow || (ctx.depth ?? 0) > 0 ? undefined : (q) => this.askPerson(room, who, q, ctx, access),
    }
  }

  // A phone can approve one action. Even a connected tool must ask again next time.
  private fromPhone = new WeakSet<LiveRun>()

  answerPhone(run: LiveRun, say: 'once' | 'deny') {
    if (say === 'once') this.fromPhone.add(run)
    answerRun(run.id, say)
  }

  // A question for the person about something an agent is about to do by itself: a command of
  // its own, an edit, a connected tool. It shows in the room like a command waiting for a yes.
  private async permit(room: string, who: string, what: string, verdict: Verdict, edit = false, asks?: LiveRun['asks'], cwd?: string): Promise<Answer | 'phone'> {
    const meta = this.store.room(room)!
    const live = this.live(room)
    const lr: LiveRun = { id: uid(), who, command: what, cwd: cwd ? resolve(meta.workspace, cwd) : meta.workspace, state: 'asking', edit: edit || undefined, asks, out: '', started: Date.now(), verdict }
    live.runs.push(lr)
    this.hooks.notify(meta.name, edit ? `Allow ${this.name(who)} to ${what[0].toLowerCase()}${what.slice(1)}?` : `Allow \`${what}\`?`, room)
    // A flow often runs with nobody at the computer: the question counts as a no after a while.
    if (meta.flow) setTimeout(() => { if (live.runs.includes(lr)) kill(lr.id) }, FLOW_ASK).unref()
    const on = this.halt(room, who)
    this.changed(room)
    const a = await ask(lr.id)
    on()
    live.runs = live.runs.filter((x) => x !== lr)
    this.changed(room)
    return a === 'once' && this.fromPhone.has(lr) ? 'phone' : a
  }

  // A yes the room asks for once and then remembers for its folder: key is what was asked about, all
  // what Always covers. each: a yes for once is for once, and only Always is remembered.
  private consent(room: string, who: string, each = false) {
    const meta = this.store.room(room)!
    const memory = this.allowed.get(meta.workspace) ?? new Set<string>()
    this.allowed.set(meta.workspace, memory)
    return async (key: string, all: string, what: string, verdict: Verdict, asks: LiveRun['asks']) => {
      if (memory.has(key) || memory.has(all)) return 'had' as const
      const a = await this.permit(room, who, what, verdict, true, asks)
      if (a === 'deny') throw new Error('The person declined this. Carry on without it, or ask them what to do instead.')
      if (a === 'phone' || (each && a !== 'always')) return 'once' as const
      memory.add(a === 'always' ? all : key)
      return a
    }
  }

  // This turn as the PC tools see it: the mode, the yeses given in this folder, and the way to the
  // person.
  private onPc(room: string, me: AgentInfo, access: Access, ctx: Ctx): PcTurn {
    const meta = this.store.room(room)!
    const yes = this.consent(room, me.id)
    const memory = this.allowed.get(meta.workspace)!
    return {
      room, who: me.id, name: me.short, folder: meta.workspace, access, maker: me.maker || me.name, local: me.via === 'local',
      yeses: () => memory, grant: (key) => { memory.add(key) },
      yes: (key, all, what, reason, asks) => yes(key, all, what, { kind: 'outside', decision: 'ask', reason }, asks),
      gone: () => (this.gens.get(room) ?? 0) !== ctx.gen,
    }
  }

  // In Ask, a connected tool can write anywhere, so each one waits for a yes the first time.
  private connected(yes: ReturnType<Engine['consent']>, tool: string) {
    return yes(`\u0000tool:${tool}`, '\u0000tools', `Use the tool ${tool.replace(/^mcp__/, '').replace(/__/g, ': ').replace(/_/g, ' ')}`, { kind: 'outside', decision: 'ask', reason: 'uses a tool you connected, which can reach outside the folder' }, { text: 'Ask mode checks with you before a tool you connected is used. Allow this one?', always: 'Allow every connected tool here' })
  }

  // For the browser's pages in Auto: the site an agent's page may not go to yet, as browser_open asks.
  siteToAsk(room: string, url: string) {
    const meta = this.store.room(room)
    return meta ? needsAsking(url, this.allowed.get(meta.workspace) ?? new Set<string>()) : 'a room that is gone'
  }

  // Tools from outside the room, held to its mode. In Auto, the browser opens a site outside this
  // computer only after a yes for that site, or for every site with Always.
  private gated(room: string, who: string, access: Access, tools: Tool[]): Tool[] {
    if (access !== 'ask' && access !== 'workspace') return tools
    const yes = this.consent(room, who)
    return tools.map((t) => {
      if (access === 'ask') return { ...t, run: async (args, whole) => { await this.connected(yes, t.name); return t.run(args, whole) } }
      if (t.name !== 'browser_open') return t
      return { ...t, run: async (args, whole) => {
        const host = siteOf(String(args.url ?? ''))
        if (host) await yes(`\u0000site:${host}`, '\u0000sites', `Open ${host} in the browser`, { kind: 'network', decision: 'ask', reason: 'opens a site on the internet' }, { text: 'Auto asks the first time the browser opens a site outside this computer. Allow this one?', always: 'Allow every site here' })
        return t.run(args, whole)
      } }
    })
  }

  // where: the turn it runs in, for a command an agent asked for, or the claims it is run to settle.
  shell(room: string, who: string, command: string, access: Access, where: { inside?: Inside; checks?: string[] } = {}): Promise<Ran> {
    const meta = this.store.room(room)!
    const live = this.live(room)
    const lr: LiveRun = { id: uid(), who, command, cwd: meta.workspace, state: 'checking', out: '', started: Date.now(), ...(where.checks ? { checks: where.checks } : {}) }
    live.runs.push(lr)
    this.changed(room)
    const memory = this.allowed.get(meta.workspace) ?? new Set<string>()
    this.allowed.set(meta.workspace, memory)
    let on = () => {}
    return execute({ id: lr.id, command, cwd: meta.workspace, root: meta.workspace, access, memory }, {
      verdict: (v) => {
        lr.verdict = v
        lr.state = v.decision === 'ask' ? 'asking' : 'running'
        if (v.decision === 'ask') on = this.halt(room, who)
        // The start of the command as it is, not what it comes down to: this asks for a yes.
        const start = command.trim().replace(/\s+/g, ' ')
        if (v.decision === 'ask') this.hooks.notify(meta.name, `Allow \`${start.length > 120 ? `${start.slice(0, 119)}…` : start}\`?`, room)
        // A flow often runs with nobody at the computer. The question stays open for a while in
        // case someone is, then counts as a no, so the flow carries on instead of waiting forever.
        if (v.decision === 'ask' && meta.flow) setTimeout(() => { if (lr.state === 'asking') kill(lr.id) }, FLOW_ASK).unref()
        this.changed(room)
      },
      start: () => { on(); lr.state = 'running'; this.changed(room) },
      out: (t) => { lr.raw = ((lr.raw ?? '') + t).slice(-20000); lr.out = tidy(lr.raw); this.changed(room) },
    }).then((ran) => {
      if ((this.trimmedAt.get(room) ?? 0) < lr.started) this.add(room, { kind: 'run', who, command, cwd: meta.workspace, verdict: ran.verdict, code: ran.code, ms: ran.ms, out: tidy(ran.out).slice(-6000), how: ran.how, ...where })
      return ran
    }).finally(() => {
      // Also when the command could not be judged or started, or the room would stay busy.
      on()
      live.runs = live.runs.filter((x) => x !== lr)
      this.changed(room)
    })
  }

  ledger() {
    return { ...this.totals(), spent: this.store.spent, budgets: this.store.settings.budgets }
  }

  // What one login used counts once, under one name, whichever of its ids did the work.
  private totals() {
    const t = this.store.totals()
    for (const a of this.agents) for (const id of a.also ?? []) {
      for (const by of [t.today, t.week]) if (by[id]) { by[a.id] = by[a.id] ? addUsage(by[a.id], by[id]) : by[id]; delete by[id] }
      if (t.arena[id]) { t.arena[a.id] = (t.arena[a.id] ?? 0) + t.arena[id]; delete t.arena[id] }
    }
    return t
  }

  skill(room: string): Skill | null {
    const meta = this.store.room(room)
    if (!meta) return null
    const events = this.store.events(room)
    const brief = firstOf(events)
    if (!brief) return null
    const steps = plan(events).map((s) => s.text)
    if (!steps.length) {
      for (const e of events) {
        if (e.kind === 'hands') steps.push(`Ask ${this.name(e.to)}: ${e.ask}`)
        if (e.kind === 'say') for (const a of e.acts) if (a.t === 'cmd' && a.exit === 0) { const ran = oneLine(a.command); if (/test|build|lint|check|deploy/i.test(ran)) steps.push(`Run \`${ran}\``) }
      }
    }
    const skill: Skill = { id: uid(), name: meta.name, brief: brief.text, steps: [...new Set(steps)].slice(0, 12), crew: this.crew(meta), pack: meta.pack, from: room, created: Date.now() }
    this.store.skills = [skill, ...this.store.skills.filter((s) => s.name !== skill.name)]
    this.store.saveSkills()
    this.hooks.emit('skills', this.store.skills)
    return skill
  }

  async search(q: string): Promise<Hit[]> {
    const needle = q.trim().toLowerCase()
    if (needle.length < 2) return []
    const hits: Hit[] = []
    for (const m of this.store.list()) {
      const events = await this.store.scan(m.id)
      if (this.store.room(m.id) !== m || this.hidden.has(m.id)) continue
      if (m.name.toLowerCase().includes(needle)) hits.push({ room: m.id, roomName: m.name, text: m.name })
      if (hits.length >= 40) return hits
      for (const e of events) {
        const text = toCrew(e) || e.kind === 'say' ? e.text : e.kind === 'hands' ? `${e.ask} ${e.answer}` : e.kind === 'run' && !quietRun(e) ? e.command : ''
        const at = text.toLowerCase().indexOf(needle)
        if (at < 0) continue
        hits.push({ room: m.id, roomName: m.name, event: e.id, text: (at > 40 ? '…' : '') + text.slice(Math.max(0, at - 40), at + 100).replace(/\s+/g, ' ') })
        if (hits.length >= 40) return hits
      }
    }
    return hits
  }
}

// The subagents that only the removed events told of.
function chatsOf(removed: Event[], kept: Event[]) {
  const ids = (list: Event[]) => new Set(list.flatMap((e) => (e.kind === 'say' || e.kind === 'hands' ? e.acts.flatMap((a) => (a.t === 'agent' ? [a.id] : [])) : [])))
  const stay = ids(kept)
  return new Set([...ids(removed)].filter((id) => !stay.has(id)))
}

function title(text: string) {
  const first = text.split('\n')[0].replace(/^[!@]\S*\s*/, '').replace(/[.?!:;,]+$/, '').trim()
  if (first.length <= 48) return first || 'New room'
  return first.slice(0, 48).replace(/\s+\S*$/, '') + '…'
}
// A room that so far only set a project up goes by the project.
const settingUp = (m: RoomMeta) => title(`Set up ${basename(projectOf(m))}`)
