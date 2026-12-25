import type { Act } from '../../shared/types'
import { planOn, type Step } from '../../shared/plan'
import type { Part } from '../../shared/weave'
import { shownIn, touched } from './pictures'

// A turn ready to be drawn: each stretch of text with the plan as it stood before it, so a list
// posted again shows what it changed, and each run of steps with the pictures it touched. A
// picture is shown once in a turn: in its text, or under the steps that first came to it.
export type Laid<H = never> = { t: 'text'; text: string; prior?: Step[] } | { t: 'acts'; acts: Act[]; loose?: true; pics: string[] } | { t: 'help'; help: H }

const LIST = /^\s*(?:[-*•]|\d+[.)])\s+\[[ xX]\]/m

export function lay<H = never>(parts: Part<H>[], o: { folder: string; sent?: string[]; prior?: Step[]; who?: string }): Laid<H>[] {
  const skip = [...(o.sent ?? []), ...parts.flatMap((p) => (p.t === 'text' ? shownIn(p.text, o.folder) : []))]
  let prior = o.prior
  return parts.map((p) => {
    if (p.t === 'help') return p
    if (p.t === 'acts') {
      const pics = touched(p.acts, o.folder, skip)
      skip.push(...pics)
      return { ...p, pics }
    }
    const before = prior
    if (prior && LIST.test(p.text)) prior = planOn(prior, [{ id: '', at: 0, kind: 'say', who: o.who ?? '', text: p.text, acts: [] }])
    return { ...p, prior: before }
  })
}
