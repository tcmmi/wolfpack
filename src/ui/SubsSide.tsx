import { useContext, useId, useState } from 'react'
import { stepOf } from '../../shared/steps'
import type { AgentInfo } from '../../shared/types'
import { lasted } from '../../shared/worked'
import { Side, type Sub } from '../lib/beside'
import { agentOf } from '../lib/desk'
import { useNow } from '../lib/now'
import { SubIcon, sortOf, subState } from './Steps'

// How many show before "Show all": the panel has the plan, the crew and the limits to hold as well.
const FEW = 4

// What a subagent is doing now, or how it ended.
function doing(s: Sub) {
  const is = subState(s)
  if (is === 'running') {
    const step = s.last ? stepOf(s.last) : null
    return step ? [step.verb, step.text].filter(Boolean).join(' ') : s.tools ? 'Thinking' : 'Starting'
  }
  const first = s.note?.split('\n').find((l) => l.trim())?.trim()
  return first || (is === 'halted' ? 'Stopped' : is === 'failed' ? 'Failed' : 'Reported back')
}

// The room's subagents in its side panel, the latest turn's first: what each was asked, what it
// does now or how it ended, who sent it off, which kind on which model, how many tools and how
// long. Their chats stay shut until the person opens one here or from its row in the chat.
export function SubsSide({ subs, opened, agents }: { subs: Sub[]; opened: string[]; agents: AgentInfo[] }) {
  const open = useContext(Side)
  const [all, setAll] = useState(false)
  const head = useId()
  const running = subs.filter((s) => s.state === 'running').length
  const now = useNow(1000, running > 0)
  if (!subs.length) return null
  // The latest turn's first, each turn's in the order they were sent off, as in its card in the chat.
  const turns = [...new Set(subs.map((s) => s.turn))].reverse()
  const newest = turns.flatMap((t) => subs.filter((s) => s.turn === t))
  const shown = all ? newest : newest.slice(0, FEW)
  return (
    <section className="subside" aria-labelledby={head}>
      <h2 id={head}>Subagents<small>{running ? `${running} at work` : subs.length}</small></h2>
      <ul>
        {shown.map((s) => {
          const by = s.aside ? 'Side question' : s.scout ? `${agentOf(s.who, agents).short}, looking for skills` : `From ${agentOf(s.who, agents).short}`
          const facts = [by, sortOf(s), s.tools ? `${s.tools} tool${s.tools > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')
          const now_ = doing(s)
          const on = opened.includes(s.id)
          return (
            <li key={s.id}>
              <button type="button" className={`subsrow ${subState(s)}${on ? ' open' : ''}`} aria-pressed={on} onClick={() => open?.(s.id)} title={`${s.task}\n${now_}\n${on ? 'Its chat is open beside the room’s' : 'Open its chat beside the room’s'}`}>
                <SubIcon s={s} />
                <span className="grow">
                  <span className="subsline"><span className="substask">{s.task}</span><time>{lasted(s.ms ?? now - s.started)}</time></span>
                  <span className="subsnow">{now_}</span>
                  <small>{facts}</small>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {newest.length > FEW && <button type="button" className="linkbtn subsmore" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${newest.length}`}</button>}
    </section>
  )
}
