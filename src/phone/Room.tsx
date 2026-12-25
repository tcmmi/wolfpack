import { useEffect, useMemo, useRef, useState } from 'react'
import { standing } from '../../shared/needs'
import type { Step } from '../../shared/plan'
import { Loader } from '../ui/bits'
import { IconBack, IconCheck, IconChevron } from '../ui/icons'
import { Inline } from '../ui/Rich'
import { Box } from './Box'
import { AskCard, RunCard } from './Needs'
import { Reach } from './Phone'
import { usePc } from './pc'
import { useSame, useShell } from './shell'
import { Talk } from './Talk'
import { agentOf, asked, planLine, planOf, stateOf } from './view'

// One room: its name and state, the plan in a line, the conversation, what waits for the person,
// and the message box. leaving: it is on its way off the screen.
export function Room({ id, leaving }: { id: string; leaving: boolean }) {
  const held = usePc((s) => s.held[id])
  const listed = usePc((s) => s.rooms.find((r) => r.id === id))
  const agents = usePc((s) => s.agents)
  const done = usePc((s) => s.done)
  const stopping = usePc((s) => s.stopping.includes(id))
  const { back } = useShell()
  const title = useRef<HTMLHeadingElement>(null)
  // Whoever reads the screen with their ears is told where they are now.
  useEffect(() => { title.current?.focus({ preventScroll: true }) }, [])
  const crew = useMemo(() => (held?.meta?.crew ?? []).map((c) => agentOf(c, agents)), [held?.meta?.crew, agents])
  const plan = useSame(useMemo(() => (held ? planOf(held, crew) : []), [held?.events, held?.live, crew]))
  const state = stateOf(held, agents, { done, stopping, busy: listed?.busy, last: listed?.last })
  const waits = held ? asked(held, done) : []
  const first = waits[0]
  // A question says where it stands among those asked with it; other cards how many wait.
  const count = (first?.t === 'card' && standing(first.card.question)) || (waits.length > 1 ? `1 of ${waits.length}` : undefined)
  const name = held?.meta?.name ?? listed?.name ?? ''
  return (
    <section className={`screen room${leaving ? ' leaving' : ''}`} aria-label={name || 'Room'}>
      <header className="topbar">
        <button type="button" className="iconbtn" aria-label="Back to your rooms" onClick={back}><IconBack /></button>
        <div className="grow">
          <h1 ref={title} tabIndex={-1}>{name}</h1>
          {state.words && <small className={state.needs ? 'asks' : undefined}>{state.working && <Loader size={10} />}{state.words}</small>}
        </div>
      </header>
      <Reach />
      <Plank steps={plan} />
      {held?.here === 'gone' ? (
        <div className="lone">
          <p>This room is gone. It may have been deleted on your PC.</p>
          <button type="button" className="btn quiet" onClick={back}>Back to your rooms</button>
        </div>
      ) : held && (
        <>
          <Talk held={held} plan={plan} />
          {first && (
            <div className="asked">
              {first.t === 'run'
                ? <RunCard key={first.id} room={id} count={count} id={first.id} who={first.run.who} command={first.run.command} cwd={first.run.cwd} why={first.run.verdict?.reason} edit={first.run.edit} asks={first.run.asks?.text} />
                : <AskCard key={first.id} room={id} count={count} id={first.id} text={first.card.text} options={first.card.options.map((o) => o.label)} details={first.card.question?.details} who={first.card.question?.who} held={first.held} />}
            </div>
          )}
          <Box room={id} held={held} answering={first?.t === 'card' && first.card.question ? { card: first.id, who: agentOf(first.card.question.who, agents).short } : undefined} />
        </>
      )}
    </section>
  )
}

// The plan in one line, how far it is and the step it is at, which opens to all of it.
function Plank({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false)
  const line = planLine(steps)
  if (!line) return null
  const at = steps.findIndex((s) => !s.done)
  return (
    <div className={`plank${open ? ' open' : ''}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="sr">Plan: </span><span className="count">{line.done} of {line.of}</span><span className="grow"><Inline text={line.at} /></span><IconChevron />
      </button>
      {open && (
        <ol>
          {steps.map((s, i) => (
            <li key={i} className={s.done ? 'done' : i === at ? 'now' : undefined}>
              {s.done ? <IconCheck /> : <i aria-hidden="true" />}
              <span>{s.done && <span className="sr">Done: </span>}{i === at && <span className="sr">Now: </span>}<Inline text={s.text} /></span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
