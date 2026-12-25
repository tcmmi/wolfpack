import { FILES_ONLY } from './pictures'
import { claudePrice, codexPrice } from './prices'

// Prompt optimization: before an expensive agent spends its turns finding its way around a
// folder, a free or very cheap model reads the folder for the person's request and leaves a
// specific brief: the exact files and functions, what they do now, the steps to take, and the
// commands that prove it. The person's own words are never rewritten; the brief travels beside
// them, so the expensive turn starts already knowing the ground.

// One model an agent could be sent out on, with what its list says of its price.
export type OptCandidate = { agent: string; model?: string; local?: boolean; free?: boolean; paid?: boolean }
export type OptPick = { agent: string; model: string; kind: 'free' | 'local' | 'cheap' }

// The dear names are never a cheap researcher's, whatever plan they sit on.
const DEAR = /\bopus\b|fable|mythos|sonnet|gpt-[\d.]+-(sol|terra|astra)|\bsol\b|\bterra\b|\bastra\b|deepseek-r|reasoner|o3|o4|grok-(4|5)(?![\w-]*fast)/i
// Names that mean the small, quick tier of a family, where no price is known either way.
const SMALL = /haiku|flash|mini|luna|nano|lite|small|fast|instant/i

// What a model costs to look around with, by tier: 0 costs nothing, 1 is pennies at a known
// price, 2 is the small tier by name, and null is dear or unknown, never spent on research
// unless the person named that very model.
export function tierOf(model: string, free?: boolean): 0 | 1 | 2 | null {
  const m = model.trim()
  if (free || /[:/-]free$/i.test(m)) return 0
  const price = claudePrice(m) ?? codexPrice(m)
  if (price) return price.input <= 0.5 && price.output <= 3 ? 1 : null
  if (SMALL.test(m) && !DEAR.test(m)) return 2
  return null
}

// Who could research, best first: a free cloud model (it can actually read a codebase), then a
// model on this computer, then a known-cheap one, then a small one by name. Within a tier the
// order given stands, as rule order elsewhere does.
export function rankOptimizers(cands: OptCandidate[]): OptPick[] {
  return cands.flatMap((c, at) => {
    const model = (c.model ?? '').trim()
    const t = tierOf(model, c.free)
    if (c.paid && !c.free && t === null) return []
    // A model on this computer costs no money whatever its name, so it always qualifies.
    const rank = c.local ? 1 : t === 0 ? 0 : t === 1 ? 2 : t === 2 ? 3 : null
    if (rank === null) return []
    const kind: OptPick['kind'] = c.local ? 'local' : t === 0 ? 'free' : 'cheap'
    return [{ pick: { agent: c.agent, model, kind }, rank, at }]
  }).sort((a, b) => a.rank - b.rank || a.at - b.at).map((x) => x.pick)
}

// Messages with nothing of their own to research: a command, or only words to go on.
const ONWARD = /^(?:\W*(?:yes|yeah|yep|ok(?:ay)?|sure|please|pls|thanks?|thank you|great|nice|good|cool|perfect|no|nope|continue|carry on|keep going|go on|go ahead|do it|proceed|next|again|retry|try again|and|now)\b)+\W*$/i
export function worthResearch(text: string) {
  const t = text.trim()
  return !!t && !/^[/!]/.test(t) && t !== FILES_ONLY && !ONWARD.test(t)
}

export const OPT_SYSTEM = [
  'You are Wolfpack\'s prompt researcher. Another agent, likely a dearer one, will do the work from your brief, so your whole job is to save it the research: find exactly where this request lands in the folder.',
  'Read only. Never change, create or delete anything, and never run anything that changes something. Look things up with reads and searches, and name only what you actually found in the files.',
  'Answer with the brief only, in this shape, plainly and shortly (under 1,200 words):',
  'Goal: the person\'s request in one line, as written, nothing added.',
  'Where it lands: the exact files, functions, types and tests the work touches, each as path and symbol, with one line on what it does now.',
  'Steps: what the agent should do, in order, specific enough to start without looking around.',
  'Proof: the exact commands or checks that show it works, and the tests that cover the ground.',
  'Watch out: edges, callers, config and conventions the work must respect, and anything you could not verify, said as such.',
  'No greeting, no closing, no code fence around the whole brief.',
].join('\n\n')

// earlier: the lines of the conversation the request follows, so "fix that" has a that.
export function optPrompt(text: string, folder: string, files: string[] = [], earlier: string[] = []): string {
  return [
    `Prompt research: research this folder for the request below. Folder: ${folder}`,
    earlier.length ? `What was said just before, for what the request refers to. It is background, not something to research:\n${earlier.join('\n\n')}` : '',
    `The person's request, as written:\n${text.slice(0, 12000)}`,
    files.length ? `Attached to the message: ${files.join(', ')}` : '',
    'Read what the request touches, then write the brief.',
  ].filter(Boolean).join('\n\n')
}

// What came back, made safe to keep and to send: no fence around the whole of it, no more than
// a brief needs. Empty when the researcher said nothing usable.
export function briefOf(text: string): string {
  let t = String(text ?? '').replace(/\r\n/g, '\n').trim()
  const fenced = t.match(/^```[a-z]*\n([\s\S]*?)\n```$/i)
  if (fenced) t = fenced[1].trim()
  if (t.length > 6000) t = t.slice(0, 6000).trimEnd()
  return t
}
