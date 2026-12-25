import { useEffect, useRef, useState } from 'react'
import type { AgentInfo } from '../../shared/types'
import { Mark } from './bits'
import { IconCheck } from './icons'

type Chose = { label: string; how?: string }
type Answer = (index: number, words?: string) => void

// Closed by a stop or by writing on: nothing was picked, so there is no tick.
const missed = (c: Chose) => c.how === 'stopped' || c.how === 'message'
const Said = ({ chose }: { chose: Chose }) => <div className="qsaid">{!missed(chose) && <IconCheck />}<b>{chose.label}</b></div>

// The options as rows with what each one means, a line to write an answer of one's own, and a way
// to hand the choice back.
function Choices({ agent, options, details, answer, rest }: { agent: AgentInfo; options: string[]; details: (string | undefined)[]; answer: Answer; rest?: { words: string; all: () => void } }) {
  const [own, setOwn] = useState('')
  return (
    <>
      {options.length > 0 && (
        <div className="qopts">
          {options.map((o, i) => (
            <button key={o} type="button" onClick={() => answer(i)}>
              <i aria-hidden="true">{i + 1}</i><span><b>{o}</b>{details[i] && <small>{details[i]}</small>}</span>
            </button>
          ))}
        </div>
      )}
      <form className="qown" onSubmit={(e) => { e.preventDefault(); if (own.trim()) answer(-1, own.trim()) }}>
        <input value={own} onChange={(e) => setOwn(e.target.value)} placeholder={options.length ? 'Or write your own answer' : 'Write your answer'} aria-label={`Your own answer to ${agent.short}`} />
        {own.trim() && <button type="submit" className="btn small">Answer</button>}
      </form>
      {!own.trim() && (
        <div className="qlet">
          <button type="button" className="btn small quiet" onClick={() => answer(-1)}>Let {agent.short} choose</button>
          {rest && <button type="button" className="btn small quiet" onClick={rest.all}>{rest.words}</button>}
          <small>{agent.short} takes what it thinks is best and says what it took.</small>
        </div>
      )}
    </>
  )
}

// What an agent asks the person. held says the agent is waiting this moment, so the answer goes
// straight on; otherwise it goes as the next message. count: where it stands among several.
export function QuestionCard({ agent, text, options, details = [], held = false, chose, answer, needs, count, rest }: {
  needs?: string
  agent: AgentInfo; text: string; options: string[]; details?: (string | undefined)[]; held?: boolean
  chose?: Chose; answer: Answer; count?: string; rest?: { words: string; all: () => void }
}) {
  const where = count && <span className="ask-at">{count}</span>
  if (chose) {
    return (
      <div className="question answered">
        <span className="qwho"><Mark seed={agent.mark} size={12} />{agent.short} asked{where}</span>
        <p>{text}</p>
        <Said chose={chose} />
      </div>
    )
  }
  return (
    <section className={`question${held ? ' held' : ''}`} data-needs={needs} tabIndex={needs ? -1 : undefined} aria-label={`${agent.short} asks: ${text}`}>
      <span className="qwho"><Mark seed={agent.mark} size={12} active={held} />{agent.short} asks{held && <small>and waits for you</small>}{where}</span>
      <p>{text}</p>
      <Choices key={text} agent={agent} options={options} details={details} answer={answer} rest={rest} />
    </section>
  )
}

export type Asked = { id: string; text: string; options: string[]; details?: (string | undefined)[]; chose?: Chose }

// Several questions asked together: one card that lists them all, with the first unanswered one
// open. The ones answered keep what was said beside them.
export function QuestionSet({ agent, items, held = false, answer, needs }: {
  agent: AgentInfo; items: Asked[]; held?: boolean; needs?: string
  answer: (id: string, index: number, words?: string) => void
}) {
  const at = items.findIndex((q) => !q.chose)
  const total = items.length
  const box = useRef<HTMLElement>(null)
  // An answer takes its button away with it: the keys go on to the next question.
  const keep = useRef(false)
  useEffect(() => {
    if (keep.current) box.current?.querySelector<HTMLElement>('.now .qopts button, .now input')?.focus()
    keep.current = false
  }, [at])
  if (at < 0) {
    return (
      <div className="question answered">
        <span className="qwho"><Mark seed={agent.mark} size={12} />{agent.short} asked {total} questions</span>
        <ol className="ask-steps">
          {items.map((q, i) => <li key={q.id} data-id={i ? q.id : undefined}><span className="ask-text">{q.text}</span><Said chose={q.chose!} /></li>)}
        </ol>
      </div>
    )
  }
  const open = items.filter((q) => !q.chose)
  return (
    <section ref={box} className={`question${held ? ' held' : ''}`} data-needs={needs} tabIndex={needs ? -1 : undefined} aria-label={`${agent.short} asks ${total} questions. Question ${at + 1}: ${items[at].text}`}>
      <span className="qwho"><Mark seed={agent.mark} size={12} active={held} />{agent.short} asks {total} questions{held && <small>and waits for you</small>}<span className="ask-at">{at + 1} of {total}</span></span>
      <ol className="ask-steps">
        {items.map((q, i) => (i === at ? (
          <li key={q.id} data-id={i ? q.id : undefined} className="now" aria-current="step">
            <span className="ask-n">{i + 1}</span>
            <div className="ask-body">
              <p>{q.text}</p>
              <Choices agent={agent} options={q.options} details={q.details ?? []}
                answer={(n, words) => { keep.current = !!box.current?.contains(document.activeElement); answer(q.id, n, words) }}
                rest={open.length > 1 ? { words: `Let ${agent.short} choose ${open.length === total ? `all ${total}` : 'the rest'}`, all: () => open.forEach((x) => answer(x.id, -1)) } : undefined} />
            </div>
          </li>
        ) : (
          <li key={q.id} data-id={i ? q.id : undefined} className={q.chose ? 'done' : 'next'}>
            <span className="ask-n">{q.chose && !missed(q.chose) ? <IconCheck /> : i + 1}</span>
            <span className="ask-text">{q.text}</span>
            {q.chose && <b>{q.chose.label}</b>}
          </li>
        )))}
      </ol>
    </section>
  )
}
