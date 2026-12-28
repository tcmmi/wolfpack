// Shapes shared by the main process and the renderer. Rooms are stored as these events, one JSON
// object per line, so anything added here has to stay readable by older builds.

import type { Category, Ratings } from './route'
import type { PcSettings } from './pc'
import type { CopyInfo } from './git'

export type { Category, Ratings }
export type Access = 'plan' | 'ask' | 'workspace' | 'full'
export type Kind = 'read' | 'write' | 'network' | 'outside' | 'danger' | 'blocked'
export type Verdict = { kind: Kind; decision: 'allow' | 'ask' | 'deny'; reason: string }

export type Via = 'cli' | 'api' | 'local'

export type AgentInfo = {
  id: string
  // Sells many makers' models, as OpenCode and OpenRouter do: the person decides free only or paid too.
  many?: boolean
  // The tool an agent is a login of, for a second Claude Code or Codex account: 'claude' for
  // claude-work. Unset for everything else, whose id is the tool.
  kin?: string
  // The tool whose own computers an agent works on: 'devin' for Devin Cloud, which is Devin's tool
  // driving Devin's computers. It is installed and signed in with that tool, listed after it, and
  // never works on this computer.
  cloud?: string
  // An account: the email it is signed in as and its plan, where the tool says.
  account?: { name: string; email?: string; plan?: string }
  // Accounts signed in to this very login as well. They are not listed as agents of their own.
  also?: string[]
  name: string
  short: string
  maker: string
  via: Via
  bin?: string
  version?: string
  found: boolean
  ready: boolean
  tools: boolean
  model?: string
  models?: string[]
  note?: string
  setup?: LocalSetup
  good: string
  alphabet: string
  mark: string
}

// A model as whoever offers it lists it, with what the list says of it: its name, a line from its
// maker, whether it costs nothing, and the day it came out (2026-12-22). as: other names that lead
// to it, '' being no choice at all. set: which list it stands in, where one agent has several.
// free: costs nothing. paid: its list names a price above nothing. Neither: not known, as for a local
// model or one on a plan the person has, and never taken for paid.
export type ModelEntry = { id: string; name?: string; says?: string; free?: boolean; paid?: boolean; released?: string; as?: string[]; set?: string }
// One that turned up for an agent the person has connected. agent is the tool, whichever of its
// accounts was asked. told: the person has seen it.
export type ModelNews = ModelEntry & { agent: string; at: number; told?: boolean }

// cached: input tokens served from a provider's prompt cache. written: tokens stored into it.
// saved: dollars the cache saved where the price is known. kept: shared memory tokens Wolfpack
// did not need to send again because the agent already had them.
// saved is net of the premium paid to write the cache; gross is what the cached reads alone saved.
// v 2 marks a turn counted on its own. Claude Code and Codex rows without it may hold a resumed
// session's running totals, and are corrected when read.
// ttl: seconds the provider said it keeps what this turn cached, where it says.
// premium: what storing the cache cost on top of the input price, in totals, where both the gross
// and the net saving are known.
export type Usage = {
  input: number; output: number; cached: number; cost: number; written?: number; saved?: number; gross?: number; kept?: number; ttl?: number; premium?: number; v?: 2
  // What Wolfpack itself did, in tokens: cut is command output shortened before it reached the
  // context, held is a session read from a cache Wolfpack kept warm past its lifetime, sifted is
  // what connected tools answered that stayed in a script (electron/room/scripts.ts).
  cut?: number
  held?: number
  sifted?: number
  // Tokens of turns that came without a price: an agent that reports no cost, or a model that is
  // not on a price list Wolfpack knows. Worked out when the ledger is read, never stored.
  unpriced?: number
  // Dollars at list price, where the agent has one. trimmed is what the output cut would have cost.
  // warmed is what managing the cache's lifetime saved: writes made at the five minute price where
  // the agent would have paid the hour price, and sessions read from a cache that would otherwise
  // have been written again (held). spared and kept are only in rows from before 23 December 2026:
  // memory Wolfpack did not send twice, which nobody would have sent without Wolfpack.
  spared?: number
  trimmed?: number
  warmed?: number
  scripted?: number
  // Dollars spent keeping caches warm. Already part of cost.
  pings?: number
}

// What a CLI session has reported in total so far: its cost, and token counts per model.
export type Meter = { cost: number; rows: Record<string, number[]> }

// What a local model server needs before it can take work. app is set when there is a desktop
// app to open; suggest is the chat model that fits this computer's memory.
export type LocalSetup = { installed: boolean; running: boolean; app?: boolean; download: string; suggest?: { model: string; size: string } }
export type Pull = { agent: string; model: string; status: string; done: number; total: number; error?: string; finished?: boolean }

// mark: how much of the turn's text came before the step, so the room shows it where it was taken.
// at: when it was over, and ms how long it ran, for agents that say when a step begins.
export type Act = { mark?: number; at?: number; ms?: number } & (
  // background: it was left running, so no exit means not over yet rather than cut off.
  | { t: 'cmd'; command: string; exit: number | null; out?: string; background?: boolean }
  | { t: 'edit'; path: string; change: string }
  // images are the pictures the call touched, as paths; image is the first of them.
  | { t: 'tool'; name: string; detail: string; ok?: boolean; image?: string; images?: string[] }
  // A subagent the agent started for part of its work: what it was asked, which kind and model,
  // how many tools it has used, what it does now, and how it ended. up: the subagent that started
  // it, where another one did. back: the agent went on with its own work meanwhile.
  | { t: 'agent'; id: string; task: string; kind?: string; model?: string; state: 'running' | 'done' | 'failed'; tools: number; last?: string; started: number; ms?: number; note?: string; up?: string; back?: boolean; tokens?: number }
)

// A subagent's own chat: what it was asked, when it was started and by messages since, and what it
// said and did, placed the way a turn is. asks: acts is how many of its steps came before.
// It is kept beside the room's log and not in it, since one can be longer than the whole room.
// cut: how many of the oldest steps of a very long one are gone. now: what it does this moment.
export type SubChat = { id: string; asks: { text: string; mark: number; acts: number }[]; text: string; acts: Act[]; now?: string; nowAt?: number; cut?: number }

// A stretch of work that went into a step of the plan: from and to, the tokens written in it where
// the agent counts them, and how many steps were closed together at its end, where more than one.
export type Span = { from: number; to: number; tokens?: number; of?: number }
// A step of the plan beside the room, as an agent sets it through a tool.
// at: when it was closed. spans: what the turn that set it put into it.
export type PlanStep = { text: string; done: boolean; at?: number; spans?: Span[] }
// A time a turn stood still for the person, open at the end while it still does.
export type Wait = [from: number, to?: number]

// command is everything that was sent, ran the part of it that settled the claim.
export type Proof = { claim: string; ok: boolean; text: string; command?: string; ran?: string }

// What a security service says about a skill, and where it says so.
export type Risk = 'safe' | 'low' | 'medium' | 'high' | 'critical'
export type Audit = { by: string; risk: Risk; url: string }
// Something in a skill's files the person should know before installing it. bad: a known trick, not
// only something to be aware of.
export type SkillFlag = { what: string; file: string; line?: number; quote?: string; bad: boolean }
// A skill as it is where it is published. What nobody publishes about it stays out. id is
// owner/repository and the folder in it; mark is a fingerprint of all its files as they were checked.
export type SkillFacts = {
  id: string; name: string; about: string; repo: string; path: string; url: string; mark: string
  stars?: number; installs?: number; license?: string; updated?: number
  audits?: Audit[]; files: number; scripts: number; bytes: number; flags: SkillFlag[]
}
// A skill opened for reading: its SKILL.md, and its other files with their words where they have any.
export type SkillPage = { facts: SkillFacts; text: string; files: { path: string; size: number; script?: boolean; text?: string }[] }
// need: which of the needs it was found for. why: what the agents who handed it in said. rank: its
// place for that need, 1 the best, missing where it fits less. best: why it is the one to take.
export type FoundSkill = SkillFacts & { need: number; why: { who: string; text: string }[]; rank?: number; best?: string }
// One agent out searching, with a chat of its own under the same id. corner is where it looks, read
// how many skills it opened, doing what it does this moment, note why it failed.
export type Scout = {
  id: string; who: string; model?: string; needs: number[]; corner: 'all' | 'lists' | 'github' | 'makers' | 'web'
  state: 'running' | 'done' | 'failed'; started: number; ms?: number; read: number; found: number; doing?: string; note?: string
}
// One search for skills: what for, who went looking, what they found and who compared it. listed is
// how many different skills the directories showed them, dropped how many handed in did not hold up.
export type Hunt = {
  id: string; needs: string[]; state: 'searching' | 'comparing' | 'done' | 'stopped'; started: number; ms?: number
  scouts: Scout[]; found: FoundSkill[]; listed: number; dropped: number; words?: string; by?: string; error?: string
  inside?: Inside
}
// A skill on this computer. source is where it came from, for one Wolfpack installed. everywhere:
// in the home folder rather than in one project's. dirs: the folders it is in.
export type InstalledSkill = { name: string; command: string; about: string; dirs: string[]; everywhere: boolean; source?: { id: string; repo: string; url: string; at: number } }

// How a project sets out its code (shared/codestyle.ts). tab, json: one step in, in code and in JSON.
// gap: blanks inside of { }. step: how much a tab counts. wide: how long a line gets. biome: it is Biome
// that looks at it, which has a rule of its own for the head of a Markdown file.
export type CodeStyle = { tab: string; json: string; quote: string; semi: boolean; gap: boolean; step: number; wide: number; crlf?: boolean; biome?: boolean }

// What /setup read in a project. Everything its card offers follows from this (shared/setup.ts).
// at: its folder, with forward slashes. stack: what it is made with, in words. run: its own commands,
// as they are typed in its folder. signs: what speaks for an offer, each with where it was seen. locks:
// the lock files it has. tests and parts: how it tests and where its components are, each with a file
// to go by. claude: whether Claude Code is on this computer, which is what runs hooks and subagents.
export type ProjectFacts = {
  at: string
  style: CodeStyle
  stack: string[]
  run: { format?: string; lint?: string; types?: string; test?: string; build?: string }
  signs: Record<string, string>
  locks: string[]
  tests?: { with: string; like: string; beside: boolean; one?: string }
  parts?: { dir: string; like: string }
  claude: boolean
}
// Only for the person who sets it up, kept out of git, or in the files everyone on the project shares.
export type SetupScope = 'me' | 'everyone'
// How one offer stands. me, everyone: it is set up, and for whom. old: but not the way the card has it,
// because the project or Wolfpack has changed since. there: something else stands in its place, which is
// left alone. needs: what is missing before it can be, and the tool in the Library where that is put in.
export type SetupRow = { me?: boolean; everyone?: boolean; old?: boolean; there?: string; needs?: string; tool?: string; busy?: boolean; error?: string }
// only: why the choice of whom it is for is not the person's here. ignored: the ignore file that keeps
// these files out of git. fresh: what of the files for everyone is not committed yet, as git names it.
export type SetupState = { rows: Record<string, SetupRow>; only?: 'copy'; ignored?: string; fresh?: string[] }

export type DecideAction =
  | { type: 'run'; command: string; claim: string }
  | { type: 'ask'; who: string; text: string }
  | { type: 'retry'; who: string; tools: string[] }
  | { type: 'accept' }
  | { type: 'flow'; flow: { name: string; steps: FlowStep[]; every?: Every; at?: string; day?: number } }

// A hands event with via 'cli' is one agent starting another from its own command line, outside
// the room: ask holds the prompt or the command, answer what it printed.
// inside: written while another agent's turn was running, for that turn, and shown within it at
// the point it was asked for: mark is how much of that turn's text came before, acts how many of
// its steps, and since when it was asked for.
export type Inside = { turn: string; mark: number; acts?: number; since?: number }
export type Event = { id: string; at: number; inside?: Inside } & (
  // about: the event the message is about, such as the answer to review.
  // hunt: what the message asks the crew to find skills for. setup: it asks what fits the project.
  // sent: the number a paired phone gave the message, so one it sends again is known.
  | { kind: 'you'; text: string; to?: string[]; arena?: boolean; cat?: Category; lead?: string; files?: string[]; from?: 'flow' | 'phone'; about?: string; hunt?: string[]; setup?: boolean; sent?: string }
  // got: on a reply that was stopped, when help it called for last reached it. What came later was
  // never read by the one who asked.
  // steps: the room's plan as this turn last set it through a tool, where it did.
  // helps: help for another agent that was cut short, so its own checklist is not the room's plan.
  // marks: where the help it called for belongs, by event, when the text kept is not the one that
  // was written live.
  // began: when the turn started. waits: when it stood still for the person.
  | { kind: 'say'; who: string; text: string; acts: Act[]; usage?: Usage; proof?: Proof[]; arena?: string; reply?: string; error?: string; ms?: number; turn?: string; got?: number; steps?: PlanStep[]; helps?: boolean; marks?: Record<string, number>; began?: number; waits?: Wait[] }
  | { kind: 'hands'; from: string; to: string; ask: string; answer: string; acts: Act[]; usage?: Usage; error?: string; ms?: number; via?: 'tool' | 'cli'; turn?: string; began?: number; waits?: Wait[] }
  | { kind: 'image'; by: string; for: string; prompt: string; path: string; size?: string; usage?: Usage }
  // access: the mode the task ran in, kept when nobody could take it, so it carries on in the same one.
  | { kind: 'wall'; from: string; to: string; until?: number; reason: string; arena?: string; access?: Access; held?: boolean }
  // question: an agent asks the person, with a line of detail per option where it gave one.
  // check: a claim nobody proved, which offers a check and waits for nothing.
  // A question's n and of: where it stands among several. group: cards asked in one go.
  | { kind: 'decide'; text: string; options: { label: string; action: DecideAction }[]; question?: { who: string; details: (string | undefined)[]; group?: string; n?: number; of?: number }; check?: string }
  // ask: the question this answers. how: handed to the agent while it waited (live), sent as a
  // message (sent), or closed without a choice: by a message, a stop, or because it was settled.
  // kept: answered after the turn ended, and waiting for the other questions asked with it.
  | { kind: 'chose'; ref: string; label: string; ask?: string; how?: 'live' | 'kept' | 'sent' | 'message' | 'stopped' | 'settled' }
  // checks: the cards of the claims it was run to settle. who is 'wolfpack' where nobody asked.
  | { kind: 'run'; who: string; command: string; cwd: string; verdict: Verdict; code: number | null; ms: number; out: string; how: string; checks?: string[] }
  | { kind: 'pick'; arena: string; who: string }
  // hunt: what a search for skills found. text says the same for builds that do not know it.
  // skill: a skill that was installed, for the agents to know where it is.
  // setup: what /setup read in the project. told: what was set up since, for the agents to know.
  | { kind: 'note'; text: string; tone?: 'bad' | 'warn'; undo?: string; hunt?: Hunt; skill?: string; setup?: ProjectFacts; told?: boolean }
  | { kind: 'crew'; crew: string[] }
  // The brief a free or cheap researcher left for a person's message (for: its event id): the
  // exact files, steps and proof for the crew, so the dear turn does not spend itself looking.
  | { kind: 'opt'; for: string; by: string; model?: string; text: string; free?: boolean; usage?: Usage }
  // A crewmate the main agent brought in for one piece of work, and the moment it stepped out.
  | { kind: 'joined'; who: string; by: string; task: string }
  | { kind: 'left'; who: string }
)

export type Block = { id: string; title: string; text: string; v: number; at: number; by?: string }

export type RoomMeta = {
  id: string
  // What the room list needs without opening a log. The time and file size catch older writes.
  log?: { at: number; bytes: number; open: boolean; wall?: boolean; undos?: string[] }
  name: string
  created: number
  updated: number
  crew: string[]
  workspace: string
  // This room works in its own copy of the folder (a git worktree on its own branch, shared/git.ts).
  // workspace then points at the copy; source is the folder it came from.
  copy?: CopyInfo
  pack?: string
  // Studio: agents decide a direction, look at what they make and refine it before handing over.
  studio?: boolean
  // Prompt optimization: a free or cheap model researches each message first and leaves a brief.
  optimize?: boolean
  // The project's own design files, found once when Studio is switched on, so the instructions stay
  // the same turn to turn and files an agent creates later are never taken for the person's taste.
  design?: string[]
  // Expert's random starting points for this room, and what recent Expert rooms settled on, both
  // fixed when Expert is switched on so the instructions stay the same turn to turn.
  sparks?: string[]
  lately?: string[]
  sessions: Record<string, string>
  // Each agent's session totals as of its last turn, so the next turn can be counted on its own.
  meters?: Record<string, Meter & { session: string }>
  // A mark of the protocol each agent's session was last sent.
  protos?: Record<string, string>
  // Tokens each agent reads from cache at the start of a brand new session: the part every
  // session shares. A session picked up cold reads this much and writes the rest again.
  bases?: Record<string, number>
  // Sessions that cache for five minutes by the room's choice, by agent.
  quick?: Record<string, string>
  // Sessions kept after a turn was stopped partway, by agent. They usually pick up again; one that
  // fails to is started fresh instead of failing the turn.
  cutoff?: Record<string, string>
  seen: Record<string, Record<string, number>>
  heard: Record<string, number>
  blocks: Block[]
  saved: { full: number; sent: number }
  // What turns used that left no message to show it on, stopped ones and those that hit a limit,
  // and what keeping the room's cache warm cost.
  aside?: Record<string, { cost: number; tokens: number }>
  // edit: the room took that one's place when a message in it was changed and sent again.
  forkedFrom?: { room: string; event: string; edit?: boolean }
  checkpoints?: Checkpoint[]
  // Messages that got no checkpoint, with the reason, so the room can say so under them.
  unsaved?: { event: string; why: string }[]
  project?: boolean
  flow?: string
  pinned?: boolean
  archived?: boolean
  // How the room last ended, when the person last had it open (not seen, which is what the agents were told),
  // whether they marked it unread, and until when it is put off.
  ended?: { at: number; failed: boolean }
  looked?: number
  unread?: boolean
  later?: number
  // No banner, sound, flash or badge for this room; the list still shows its state.
  muted?: boolean
  // The turn that is running (kept so a crash or a power cut leaves a trace), what it was cut by
  // when Wolfpack closed or died under it, and the messages that were still waiting in the queue.
  // phone: the paired phone it came from, which is written down only here and told to no phone.
  running?: { who: string; at: number; access: Access; phone?: string }
  cut?: { who: string; at: number; access: Access; how: 'closed' | 'crashed'; phone?: string }
  queue?: (Queued & { phone?: string })[]
  // How many times in a row a cut turn carried on by itself without one ending properly.
  autos?: number
}

// The folder as it was just before a message was handled, kept in a shadow git repository.
// A file that was damaged and set aside (moved: where it went) and what stood in for it: its
// backup, nothing, or for the room list, a list made again from the rooms' logs.
export type SetAside = { what: string; moved: string; restored: 'backup' | 'nothing' | 'logs'; backupAt?: number; at: number }
// What the window should tell about the app's own files: damaged ones set aside, and saving that keeps failing.
export type Trouble = { aside: SetAside[]; saving?: { why: string; list: boolean; rooms: string[]; files: number } }

export type Checkpoint = { ref: string; event: string; at: number; files?: number }

// working: the agents with a turn running in it.
export type RoomSummary = Pick<RoomMeta, 'id' | 'name' | 'created' | 'updated' | 'crew' | 'workspace' | 'pack' | 'flow' | 'pinned' | 'archived' | 'ended' | 'looked' | 'unread' | 'later' | 'muted'> & { busy: boolean; waiting: boolean; working?: string[] }

// Everything across the rooms that is waiting for a person: decisions and commands to approve.
export type Waiting = { room: string; name: string; items: ({ kind: 'decide'; ref: string; text: string; options: string[]; who?: string; details?: (string | undefined)[]; group?: string; n?: number; of?: number }| { kind: 'run'; id: string; command: string; cwd: string; reason: string; who?: string; edit?: boolean; asks?: string })[] }

export type LiveTurn = {
  id: string
  who: string
  kind: 'say' | 'hands'
  from?: string
  ask?: string
  arena?: string
  text: string
  acts: Act[]
  started: number
  // When the process last gave any sign of work, and whether it has been silent so long that the
  // person is asked. patient: when they said to keep waiting. Both measured by the app.
  heard?: number
  silent?: boolean
  patient?: number
  // When help it called for last came back to it.
  got?: number
  // The room's plan as this turn set it through a tool.
  steps?: PlanStep[]
  // Set while the turn is help for another agent, whose plan it does not replace.
  helps?: boolean
  // Set while the turn researches a message before the crew reads it: it leaves a brief, not a reply.
  brief?: boolean
  // The turn this one helps, and where in it the help was asked for.
  inside?: Inside
  // What the agent is doing this moment, such as a command it is running, and since when.
  now?: string
  nowAt?: number
  // Tokens written so far this turn, thinking included, for agents that report them as they go.
  tokens?: number
  // When the plan last moved in this turn, and the tokens written by then. What came after went
  // into the step now open.
  since?: number
  wrote?: number
  // When it stood still for the person.
  waits?: Wait[]
  // Set when the turn is drawing an image for a crewmate; label is the image's description.
  image?: boolean
  label?: string
  size?: string
}

export type LiveRun = {
  id: string
  // A question that is neither a command nor an edit: its own wording, and what Always covers.
  asks?: { text: string; always: string }
  who: string
  command: string
  cwd: string
  state: 'checking' | 'asking' | 'running'
  // A change to a file waiting for a yes, where command holds what the change is.
  edit?: boolean
  verdict?: Verdict
  out: string
  // What the command printed, before colour codes and redrawn lines were taken out.
  raw?: string
  started: number
  // The cards of the claims it runs to settle.
  checks?: string[]
}

export type Live = {
  turns: LiveTurn[]
  runs: LiveRun[]
  doing: string
  active: string | null
  waiting: boolean
  cable?: { from: string; to: string; at: number }
  // Messages sent while the room was busy, in the order they will run. Each runs in the mode and
  // with the side by side choice it was sent with; from says it came from a flow or a phone.
  queued: Queued[]
  // Questions an agent is holding its turn for, by the id of their card.
  asking?: string[]
  // The search for skills that is going on.
  hunt?: Hunt
  // Queued text handed back to the message box, after a stop or when taken back. n changes each time.
  back?: { text: string; files?: string[]; n: number; merge: true }
  // When the room last read each agent's session to keep its cache from running out.
  warm?: Record<string, number>
}

export type Queued = { id: string; text: string; files?: string[]; access?: Access; arena?: boolean; from?: 'flow' | 'phone'; about?: string; at?: number; sent?: string; opt?: boolean }

export type Spent = { until: number; reason: string }

// One limit window of a plan as its provider reports it. used is 0 to 1.
export type PlanWindow = {
  id: string; label: string; used: number; resets?: number; start?: number
  // When the number was read, where that was not with the rest.
  at?: number
  // How many requests the window holds, where the provider publishes a count. No provider says how
  // many tokens a plan has, so none is shown.
  total?: number; unit?: 'requests'
  // Grok's pool is shared with Grok's other products; this is Grok Build's part of what is used.
  share?: number
}
// resets: free resets saved to the account, how many are left and when the first runs out.
// bonus: extra usage the provider gives everyone on the plan for a while. claim: a free reset that
// comes with it and may be waiting on the provider's page, where the login does not say how many.
// page: where the person sees and uses a reset. refilled: when one was seen to be used.
// stale: the last try to read failed, error says why and retry when it is tried again; the numbers
// are the last ones read. extra: pay as you go on top of the plan, when it is on. credits: what is
// left of credits bought with OpenAI.
export type PlanLimits = {
  agent: string; plan?: string; windows: PlanWindow[]; at: number; error?: string; reached?: boolean; stale?: boolean
  resets?: { left: number; until?: number }
  bonus?: { times: number; until: number; url: string }
  claim?: { until: number }
  page?: string
  refilled?: number
  retry?: number
  extra?: { spent: number; cap?: number; currency: string }
  credits?: { left?: number; unlimited?: boolean }
}

export type Pack = {
  id: string
  name: string
  line: string
  brief: string
  ideas: string[]
  crew?: string[]
  checks?: { label: string; command: string }[]
  source?: 'builtin' | 'user'
  // Kept out of the pack lists: used by one place in the app, such as the Workshop.
  hidden?: boolean
}

export type Skill = {
  id: string
  name: string
  brief: string
  steps: string[]
  crew: string[]
  pack?: string
  from: string
  created: number
}

// Limits that stop an agent part way. Each is off unless the person sets a number.
export type Limits = { toolCalls?: number; handoffs?: number; failures?: number; minutes?: number }

export type Settings = {
  // The window's text size in percent, one of shared/textsize.ts. Unset is 100.
  textSize?: number
  // Motion is off in the app whatever the system says. Unset follows the system.
  still?: boolean
  // Rooms cut short by closing carry on by themselves when Wolfpack is opened again.
  carryOn?: boolean
  // The computer does not fall asleep while an agent works. On unless this is false.
  keepAwake?: boolean
  limits?: Limits
  // Local models are freed from memory as soon as they answer.
  unload?: boolean
  models: Record<string, string>
  // Agents that sell many makers' models (OpenCode, OpenRouter) for which the person allows paid ones.
  // Unset, or false: free ones only.
  paid?: Record<string, boolean>
  budgets: Record<string, number>
  disabled: string[]
  notify: boolean
  // The notification sound, on unless false. quiet: no banner, sound or flash between two times of day.
  sound?: boolean
  quiet?: { on: boolean; from: string; to: string }
  // Told when a connected agent has a new model, unless set to false.
  newModels?: boolean
  // Check for new command line tool releases once a day, only when asked.
  toolUpdates?: boolean
  // Install a newer release by itself, while the tool is not at work. Off unless turned on.
  toolInstall?: boolean
  defaultCrew: string[]
  imageModel?: string
  route?: 'best' | 'order'
  snapshots?: boolean
  tools?: Record<string, { on: boolean; input?: string }>
  browser?: boolean
  // Agents on this PC. on: unset asks the first time, true is a yes for every room with full
  // access, false takes the tools away. never: apps the person keeps from them.
  pc?: PcSettings
  remote?: { on: boolean; chat?: number; name?: string; access?: Access }
  // Wolfpack on a phone (shared/phone.ts). access: the most a phone may ask for, never full.
  // told: the person knows that the app stays open without a window for it.
  phone?: { on: boolean; port?: number; address?: string; access?: 'plan' | 'ask' | 'workspace'; awake?: boolean; told?: boolean; screen?: boolean; home?: boolean }
  planLimits?: boolean
  connectors?: Connector[]
  accounts?: Account[]
  // Where a built in local server answers when it is not the usual address on this computer.
  endpoints?: Record<string, string>
  habits?: string[]
  dismissed?: string[]
  autoUpdate?: boolean
  // Saving, each on unless set to false, except lean and hide which are off unless set: trim
  // shortens long command output, warm keeps a room's cache from running out, lean starts Claude
  // Code with the room's own tools only, leaving out the MCP servers set up outside Wolfpack, code
  // has agents work connected tools with scripts, and hide shows them emails and phone numbers in
  // what scripts return as placeholders.
  saving?: { trim?: boolean; warm?: boolean; lean?: boolean; code?: boolean; hide?: boolean }
  // How hard each agent thinks, for the CLIs that take it. Unset leaves the agent's own default.
  effort?: Record<string, string>
  // Prompt optimization, off by default: `on` alone switches it on (Settings), and only then
  // does the per-room Optimize pill appear. `agent`/`model` name the researcher where the person
  // picked one. Unset: the cheapest free or known-cheap model Wolfpack can find, and none at
  // all where there is none.
  promptOpt?: { on?: boolean; agent?: string; model?: string }
  // What Antigravity runs on. Unset follows its own settings.
  antigravity?: AgyWay
  feedIssued?: number
  // The version that last ran, to tell the person once when it has changed.
  seenVersion?: string
  // The anonymous install count, on unless turned off in Settings. countId is a random ID made on
  // this computer; countDay is the last day it was sent.
  count?: boolean
  countId?: string
  countDay?: string
}

// Another login for Claude Code or Codex. Its config folder (CLAUDE_CONFIG_DIR, CODEX_HOME) is
// its own, inside Wolfpack's data, so its sign in, sessions and plan limits are separate.
export type AccountKind = 'claude' | 'codex'
export type Account = { id: string; kind: AccountKind; name: string; dir: string; added: number }

// Antigravity runs on a person's Google account or on a Gemini API key. way: what it runs on now,
// missing while neither is there. key: whether one is saved.
export type AgyWay = 'login' | 'key'
export type AgyState = { way?: AgyWay; chosen?: AgyWay; signedIn: boolean; email?: string; key: boolean }

// Anything not built in: an API that speaks the OpenAI or Anthropic format, or a command-line
// agent run with a prompt. Keys live in the keychain under `conn:<id>`, never in settings.
export type Connector = {
  id: string
  name: string
  kind: 'openai' | 'anthropic' | 'cli'
  base?: string
  model?: string
  command?: string
  args?: string
  output?: 'text' | 'stream-json'
  good?: string
}

export type FlowStep = { text: string; to?: string }
export type Every = 'hour' | 'day' | 'weekday' | 'week'

export type Flow = {
  id: string
  name: string
  steps: FlowStep[]
  crew: string[]
  workspace: string
  pack?: string
  access: Access
  every?: Every
  at?: string
  day?: number
  on: boolean
  created: number
  next?: number
  runs: { at: number; room: string; ok: boolean; ms: number }[]
  // Runs that did not happen, newest first, so the list can say why there was none.
  skipped?: { at: number; why: string }[]
}

export type FlowState = { flow: string; room: string; step: number; of: number }

export type Ledger = { today: Record<string, Usage>; week: Record<string, Usage>; arena: Record<string, number>; ratings: Ratings; days: Day[]; rooms: Record<string, Usage> }
export type Day = { day: string; cost: number; tokens: number; input: number; cached: number; saved: number; gross: number; output?: number; unpriced?: number; kept?: number; cut?: number; held?: number; sifted?: number; spared?: number; trimmed?: number; warmed?: number; scripted?: number; pings?: number }

export type Hit = { room: string; roomName: string; event?: string; text: string }

// window: which of the app's windows is asking. workshop: this is the person's own build from the
// Workshop. aside: they chose their own and it is not the one that opened, because it failed or
// because it was built on the Wolfpack before this one. Told once per id.
export type Env = { home: string; platform: string; version: string; cwd: string; data: string; window?: number; workshop?: boolean; aside?: { why: 'failed' | 'behind'; id: string }; updated?: { from: string } }

// A message pushed to every copy of the app from the signed feed, no update needed. A toast sits in
// the corner, a card is a designed pop-up for big news, a banner runs across the top of the page.
export type Notice = {
  id: string
  kind: 'toast' | 'card' | 'banner'
  title: string
  body?: string
  image?: string
  // From 0.1.9: a small label over the title, what is new as a list shown instead of body, and a
  // line under it. Older versions ignore these and show body, so a notice carries both.
  kicker?: string
  points?: string[]
  foot?: string
  action?: { label: string; url: string }
  // Who sees it: versions from and to (inclusive), platforms, and a window in time.
  from?: string
  to?: string
  platforms?: ('darwin' | 'win32' | 'linux')[]
  after?: string
  until?: string
}

export type UpdateState =
  | { state: 'idle' | 'checking' }
  // at: when it was looked up that there is nothing newer.
  | { state: 'none'; at?: number }
  // Never by itself: the Microsoft Store does it, or this runs from its source.
  | { state: 'store' | 'source' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; progress: number }
  | { state: 'ready'; version: string }
  | { state: 'manual'; version: string; url: string }
  // during: the download of a new version failed, as opposed to a check that could not reach anyone.
  | { state: 'error'; error: string; version?: string; during?: 'download' }

// A chat found in another agent's own history on this computer. there: its folder still exists.
export type ChatSource = 'claude' | 'codex' | 'gemini' | 'grok'
export type FoundChat = { agent: ChatSource; id: string; file: string; folder: string; there: boolean; first: string; title?: string; at: number; size: number }

export type Report = { kind: 'bug' | 'idea' | 'question'; text: string; contact?: string; context?: string; diagnostics?: string; patch?: string }

// The person's own copy of Wolfpack's source, where agents add what they want.
export type WorkshopChange = { file: string; added: number; removed: number; fresh?: boolean }
export type WorkshopState = {
  ready: boolean
  dir: string
  // The source the copy is built on, and the one this app was built from: a release's tag, or a
  // commit when the app was built on this computer.
  base?: string
  current: string
  version: string
  // This app was built from a folder that is not there any more, so nothing can be copied.
  lost?: boolean
  // This window belongs to the person's own build.
  mine: boolean
  // Their build opens in place of the standard app.
  use: boolean
  changes: WorkshopChange[]
  // Some of that is not in the version that was opened last.
  fresh: boolean
  // What it takes to copy and build it, and whether it is here.
  needs: { git: boolean; node: boolean }
  // job: the call that does it again. past: the steps behind it and how long each took. next: the
  // ones to come. kind free: ideas can be built meanwhile. The others say what it was that failed.
  busy?: { job: 'setup' | 'open' | 'update' | 'reset' | 'restore'; step: string; kind?: 'free' | 'check' | 'build' | 'open' | 'conflict'; past: { step: string; ms: number }[]; next: string[]; log: string[]; at: number; error?: string }
  failed?: string
  // The idea that starts as soon as the source is there, and the room one started in.
  waiting?: string
  launched?: { room: string; at: number }
  // What Undo took out, until it is brought back.
  away?: { at: number; files: number }
}

// A slash command the person set up in one of their agents. kind prompt is a template of text,
// skill a Claude Code skill. The body stays in the main process; the box gets the rest.
// dir: a skill's own folder, where the files it speaks of are.
export type AgentCommand = { name: string; agent: string; from: string; description: string; body: string; kind: 'prompt' | 'skill'; dir?: string }
