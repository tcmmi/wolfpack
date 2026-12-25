import { levelName } from './levels'

// What a model is called. Its tool's own name for it comes first; without one, the id as people say it.

// Model ids as people say them: claude-fable-5-2 is Fable 5.2, gpt-6-sol is GPT-6 Sol.
export function modelName(id: string) {
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)
  // OpenCode names the provider first, as in openai/gpt-6, and some put the maker before that.
  // Both are left out, and what follows a colon says how it is offered: :free.
  if (id.includes('/')) return id.split('/').at(-1)!.split(/[-_]/).map(cap).join(' ').replace(':', ', ')
  // A date on the end, claude-sonnet-4-20250514, is a snapshot and not part of the version.
  const claude = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?=-|$)/)
  if (claude) {
    // What follows the version, as in claude-opus-4-6-thinking, tells two entries in one list apart.
    const rest = id.slice(claude[0].length).split('-').filter((w) => w && !/^\d{6,}$/.test(w))
    return [`${cap(claude[1])} ${claude[2]}${claude[3] ? '.' + claude[3] : ''}`, ...rest.map(cap)].join(' ')
  }
  if (/^(fable|opus|sonnet|haiku)$/.test(id)) return `${cap(id)}, newest`
  const gpt = id.match(/^gpt-([\d.]+)(?:-(.+))?$/)
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ' ' + gpt[2].split('-').map(cap).join(' ') : ''}`
  const oss = id.match(/^gpt-oss-(.+)$/)
  if (oss) return `GPT-OSS ${oss[1].split('-').map((w) => (/^\d+[a-z]$/.test(w) ? w.toUpperCase() : cap(w))).join(' ')}`
  if (/^auto-gemini-/.test(id)) return `Gemini ${id.slice(12)}, auto`
  if (/^(gemini|grok|gemma)-/.test(id)) return id.split('-').map((w, i) => (i === 0 || /^[a-z]/.test(w) ? cap(w) : w)).join(' ')
  return id
}

// A model as an agent's tool lists it: its id, its name and line there, and other ids that lead to
// it. One with thinking levels that the tool lists level by level leads from each of those.
export type Offered = { id: string; name?: string; says?: string; as?: string[] }

// The name of a model in an agent's list. One of the ids that lead to a model with levels, as a
// level picked as a model before, is that model at that level.
export function nameIn(list: Offered[] | null | undefined, id: string) {
  const own = list?.find((m) => m.id === id)
  if (own) return own.name ?? modelName(id)
  const led = id ? list?.find((m) => m.as?.includes(id)) : undefined
  if (!led) return modelName(id)
  const named = led.name ?? modelName(led.id)
  return id.startsWith(`${led.id}-`) ? `${named}, ${levelName(id.slice(led.id.length + 1))}` : named
}
