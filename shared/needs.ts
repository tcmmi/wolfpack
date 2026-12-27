import { shown } from './command'
import type { Event, Proof } from './types'

export type Decide = Extract<Event, { kind: 'decide' }>

// What /setup leaves in a room: the asking, the card, and a line for each thing that is set up.
// Wolfpack does all of it by itself, so it is nobody's task, and a room that waits still waits.
export const isSetup = (e: Event): boolean => (e.kind === 'you' || e.kind === 'note') && (!!e.setup || (e.kind === 'note' && !!e.told))
// What the person wrote for the crew.
export const toCrew = (e: Event): e is Extract<Event, { kind: 'you' }> => e.kind === 'you' && !e.setup
// The first of it, which says what the room is for and gives it its name. What a click on a card of
// /setup asks the crew does neither.
export const onCard = (events: Event[], about?: string) => !!about && events.some((e) => e.id === about && e.kind === 'note' && !!e.setup)
export const firstOf = (events: Event[]) => events.find((e): e is Extract<Event, { kind: 'you' }> => toCrew(e) && !onCard(events, e.about))

// What an agent asks the person: the question, and up to five answers to pick from, the one it
// would take first. detail says in a line what picking it means.
export type Question = { question: string; options: { label: string; detail?: string }[] }

// A claim nobody proved, such as "the tests pass" with no test run. It offers a check and stops
// nothing, so it is not something that needs the person. Rooms from before the mark existed are
// told by the wording of the offer.
export const isCheck = (e: Event): boolean =>
  e.kind === 'decide' && (!!e.check || e.options.some((o) => o.action.type === 'ask' && /^@\S+ prove that /.test(o.action.text)))

// The card a turn that nobody could finish leaves, asking who takes it over or tries again. It is
// about that turn, so a new message from the person moves on from it. Told by the wording of the
// offer, which also finds the cards already in rooms.
export const isHandOver = (e: Event): boolean =>
  e.kind === 'decide' && e.options.some((o) => o.action.type === 'ask' && /^@\S+ (.+ could not finish \(|The connection failed\.)/.test(o.action.text))

const settled = (events: Event[]) => new Set(events.flatMap((e) => (e.kind === 'chose' ? [e.ref] : [])))

// The cards still waiting for an answer, oldest first: what "Needs you" counts.
export function openNeeds(events: Event[]): Decide[] {
  const done = settled(events)
  return events.filter((e): e is Decide => e.kind === 'decide' && !isCheck(e) && !done.has(e.id))
}
export function openChecks(events: Event[]): Decide[] {
  const done = settled(events)
  return events.filter((e): e is Decide => e.kind === 'decide' && isCheck(e) && !done.has(e.id))
}

type Run = Extract<Event, { kind: 'run' }>

// A check Wolfpack ran by itself that passed: the mark on the message says so, and that is enough.
export const quietRun = (e: Event): boolean => e.kind === 'run' && e.who === 'wolfpack' && e.code === 0
// One that ran to its end and did not pass. A stopped one says nothing either way.
export const failedRun = (r: Run) => r.code !== null && r.code !== 0 && r.how !== 'stopped'

// What became of a claim a message could not prove: the card that offers a check, the run made to
// settle it, the command running for it now, and whether the offer still stands.
export type Checked = { card: Decide; ran?: Run; running?: string; open: boolean }

// By message and claim; a card from before claims were named is kept under ''. Writing on moves
// past an offer, not past what a check of it found: one that then fails is offered again.
export function checksOf(events: Event[], running: { command: string; checks?: string[] }[] = []) {
  const out = new Map<string, Map<string, Checked>>()
  const cards = new Map<string, Checked>()
  const answered = settled(events)
  let said = ''
  for (const e of events) {
    if (toCrew(e) && !e.inside) for (const c of cards.values()) c.open = false
    if (e.kind === 'say') said = e.id
    if (e.kind === 'decide' && isCheck(e) && said) {
      const c: Checked = { card: e, open: true }
      cards.set(e.id, c)
      out.set(said, (out.get(said) ?? new Map<string, Checked>()).set(e.check ?? '', c))
    }
    if (e.kind === 'chose') { const c = cards.get(e.ref); if (c) c.open = false }
    if (e.kind === 'run') for (const id of e.checks ?? []) {
      const c = cards.get(id)
      if (!c) continue
      c.ran = e
      if (failedRun(e) && !answered.has(id)) c.open = true
    }
  }
  for (const r of running) for (const id of r.checks ?? []) { const c = cards.get(id); if (c) c.running = r.command }
  return out
}

export type ClaimMark = { state: 'ok' | 'running' | 'failed' | 'open'; title: string; command?: string; ran?: string; note?: string }

// What the mark for a claim says now: how it was judged when it was made, or how a check of it
// has gone since. command, ran and note are what stands beside it.
export function markOf(p: Proof, c?: Checked): ClaimMark | null {
  const s = shown(p)
  if (!s) return null
  if (p.ok) return { state: 'ok', title: 'Proved', ...s }
  if (c?.running) return { state: 'running', title: 'Checking', command: c.running }
  const r = c?.ran
  if (!r) return { state: 'open', title: 'Not confirmed', ...s }
  if (r.code === 0) return { state: 'ok', title: 'Proved', command: r.command, note: r.who === 'wolfpack' ? 'Wolfpack ran it' : 'you ran it' }
  if (failedRun(r)) return { state: 'failed', title: 'Check failed', command: r.command, note: `exited ${r.code}` }
  return { state: 'open', title: 'Not confirmed', command: r.command, note: r.how }
}
export const claimOf = (checks: Map<string, Checked> | undefined, claim: string) => checks?.get(claim) ?? checks?.get('')

// The buttons under a claim, in the words that fit how it stands.
export const offerOf = (o: Decide['options'][number], state: ClaimMark['state']) =>
  o.label === 'Accept anyway' ? 'Dismiss' : state === 'failed' && o.action.type === 'ask' ? o.label.replace(/ to check$/, ' to fix it') : o.label

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')

// A question as an agent sent it, made safe to show: at most five different answers, each with
// words on it. Models send answers as plain strings about as often as with a detail.
export function questionOf(a: { question?: unknown; options?: unknown }): Question {
  const question = clip(a.question, 600)
  if (!question) throw new Error('question is required')
  const options: Question['options'] = []
  for (const o of Array.isArray(a.options) ? a.options : []) {
    const label = clip(typeof o === 'string' ? o : (o as { label?: unknown })?.label, 90)
    if (!label || options.some((x) => x.label.toLowerCase() === label.toLowerCase())) continue
    options.push({ label, detail: clip((o as { detail?: unknown })?.detail ?? (o as { description?: unknown })?.description, 200) || undefined })
    if (options.length === 5) break
  }
  return { question, options }
}

// What one call of ask_person asks: one question, or up to five answered one after another. of: for
// one of a series asked one at a time, about how many there will be. left: how many were over five.
export type Asking = { list: Question[]; of?: number; left?: number }

export function askingOf(a: { question?: unknown; options?: unknown; questions?: unknown; of?: unknown }): Asking {
  const list: Question[] = []
  for (const x of Array.isArray(a.questions) ? a.questions : []) {
    const q = typeof x === 'string' ? { question: x } : ((x ?? {}) as { question?: unknown; options?: unknown })
    if (!clip(q.question, 600)) continue
    const made = questionOf(q)
    if (!list.some((y) => y.question.toLowerCase() === made.question.toLowerCase())) list.push(made)
  }
  if (list.length) return { list: list.slice(0, 5), left: list.length > 5 ? list.length - 5 : undefined }
  const of = Number(a.of)
  return { list: [questionOf(a)], of: Number.isInteger(of) && of > 1 && of <= 30 ? of : undefined }
}

// How many questions an agent has put to the person since they last wrote something that was not
// an answer to one. It is where an interview, asked one question at a time, has got to.
export function seriesAt(events: Event[], who: string): number {
  const cards = new Set<string>()
  let n = 0
  let answering = false
  for (const e of events) {
    if (isSetup(e)) continue
    if (e.kind === 'decide' && e.question) {
      cards.add(e.id)
      if (e.question.who === who) n++
    }
    if (e.kind === 'you' && !answering) n = 0
    answering = e.kind === 'chose' && cards.has(e.ref) && (e.how === 'sent' || e.how === 'message')
  }
  return n
}

// Where a question stands: "question 2 of 4" among those asked together, "question 3 of about 8"
// in an interview. Nothing for a question on its own.
export const standing = (q?: { group?: string; n?: number; of?: number }): string =>
  q?.n ? `question ${q.n}${q.of ? ` of ${q.group ? '' : 'about '}${q.of}` : ''}` : ''

// What is said of the questions an agent is waiting on: the first of them, and how many there are.
export const asksWords = (name: string, open: Decide[]): string =>
  open.length > 1 ? `${name} asks ${open.length} questions: ${open[0].text}` : `${name} asks: ${open[0].text}`

// The questions still open that were asked together with this card, or only the card itself.
export const askedWith = (open: Decide[], card: Decide): Decide[] =>
  card.question?.group ? open.filter((e) => e.question?.group === card.question!.group) : [card]

// How an agent without the room's tools asks: a line of its own, "@you: Which one? [A | B]".
// Returns the questions and the text without those lines. Inside a code block it is only text.
export function asksPerson(text: string): { questions: Question[]; text: string } {
  const questions: Question[] = []
  const rest: string[] = []
  let fenced = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const said = fenced ? undefined : line.match(/^(?:[-*+>#\s]|\d+[.)])*[*_`]*@you[*_`]*\s*:[*_`\s]*(.+?)[*_\s]*$/i)?.[1]
    if (!said || questions.length === 3) { rest.push(line); continue }
    const list = said.match(/^(.*\S)\s*\[([^\]]+)\]$/)
    questions.push(questionOf({ question: list?.[1] ?? said, options: list?.[2].split('|') }))
  }
  return { questions, text: rest.join('\n').trim() }
}

// The question a reply ends on, for the notification when an agent only wrote it in its text.
export function closing(text: string): string {
  const last = text.trim().split('\n').at(-1)?.replace(/^[\s>*#-]+/, '').replace(/[*_`]/g, '').trim() ?? ''
  const q = last.match(/[^.!?]*\?$/)?.[0].trim() ?? ''
  return q.length >= 12 && q.length <= 220 ? q : ''
}
