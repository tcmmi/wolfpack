import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Mark } from '../ui/bits'
import { IconChevron } from '../ui/icons'
import { pc, usePc } from './pc'
import { useShell, write } from './shell'
import { says } from './alert'
import { agentOf } from './view'

// What waits for the person: a command to allow or refuse, a question with its answers. The same
// card stands on the first screen, with the room it belongs to, and in the room over the message
// box. It is answered where it stands.

// place: the room's name when the card is shown outside its room. count: "1 of 2" when more wait.
type Where = { room: string; place?: string; count?: string }

// In the list the card leads with the room and what it needs, as it is spoken: "Guest list checks needs your OK".
function Card({ room, place, count, label, need, children }: Where & { label: string; need: string; children: ReactNode }) {
  const { go } = useShell()
  return (
    <section className="need" aria-label={place !== undefined ? `${place} ${need}: ${label}` : label}>
      {place !== undefined
        ? <button type="button" className="needhead" onClick={() => go(room)}><i aria-hidden="true" /><span className="grow">{place}<span className="sr"> {need}</span></span><IconChevron /></button>
        : <p className="needhead"><i aria-hidden="true" /><span className="grow">Needs you</span>{count && <small>{count}</small>}</p>}
      {children}
    </section>
  )
}

// A command or a change as far as it is shown at first: cut after some lines, and then it says how
// many are left, so a person never allows what they have not been shown the end of.
function Command({ text, label, lines }: { text: string; label: string; lines: number }) {
  const box = useRef<HTMLPreElement>(null)
  const [all, setAll] = useState(false)
  const [left, setLeft] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el || all) return
    const measure = () => {
      const line = parseFloat(getComputedStyle(el).lineHeight) || 20
      const over = el.scrollHeight - el.clientHeight
      setLeft(over > 2 ? Math.ceil((over - 2) / line) : 0)
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [text, all])
  return (
    <>
      <pre ref={box} className={`command${all ? ' all' : ''}`} style={{ '--lines': lines } as CSSProperties} tabIndex={0} aria-label={label}>{text}</pre>
      {(left > 0 || all) && <button type="button" className="textbtn more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all, ${left} more ${left === 1 ? 'line' : 'lines'}`}</button>}
    </>
  )
}

// The whole request, the same in the list and in its room: who asks, what for, where it happens and
// why it asks. command is all of it: the command line, the change to a file (edit), or what a tool
// would do (asks holds the question). A yes from here is for this once.
export function RunCard({ id, who, command, cwd, why, edit, asks, ...where }: Where & { id: string; who?: string; command: string; cwd: string; why?: string; edit?: boolean; asks?: string }) {
  const agents = usePc((s) => s.agents)
  const plan = usePc((s) => s.mode === 'plan')
  const more = usePc((s) => s.access.some((m) => m !== 'plan'))
  const { show } = useShell()
  const a = who && who !== 'you' ? agentOf(who, agents) : undefined
  const what = asks ? 'asks for your OK' : `${a ? 'wants' : 'want'} to ${edit ? 'change a file' : 'run a command'}`
  const title = `${a ? a.short : 'You'} ${what}`
  return (
    <Card {...where} label={title} need={says({ kind: 'run' })}>
      <div className="needbody">
        <p className="needwho">{a && <Mark seed={a.mark} size={14} />}{title}</p>
        <Command text={command} lines={where.place !== undefined ? 3 : 4} label={asks ? 'What it would do' : edit ? 'The change' : 'The command'} />
        <dl className="needfacts">
          <div><dt>Folder</dt><dd>{cwd}</dd></div>
          {why && <div><dt>Asks because</dt><dd>it {why}</dd></div>}
        </dl>
        {plan && <p className="needwhy">Your phone is in Plan, which allows nothing. {more ? <button type="button" className="textbtn" onClick={() => show({ t: 'mode' })}>Change the mode</button> : 'Allow it on your PC.'}</p>}
      </div>
      <div className="needacts">
        <button type="button" className="btn quiet" onClick={() => pc.answer(where.room, id, 'deny')}>{edit ? 'Don’t allow' : 'Don’t run'}</button>
        <button type="button" className="btn" disabled={plan} onClick={() => pc.answer(where.room, id, 'once')}>{edit ? 'Allow' : 'Run'}</button>
      </div>
    </Card>
  )
}

// who: the agent that asks, for a question. Without one it is a decision between the options.
// held: the agent is waiting this moment.
export function AskCard({ id, text, options, details = [], who, held, ...where }: Where & { id: string; text: string; options: string[]; details?: (string | undefined)[]; who?: string; held?: boolean }) {
  const agents = usePc((s) => s.agents)
  const { go } = useShell()
  const a = who ? agentOf(who, agents) : undefined
  // The answer in one's own words is a message to the room, which the agent that asks is given.
  const own = () => {
    if (where.place !== undefined) go(where.room)
    setTimeout(write, where.place !== undefined ? 260 : 0)
  }
  return (
    <Card {...where} label={a ? `${a.short} asks: ${text}` : text} need={says({ kind: 'decide' })}>
      <div className="needbody" tabIndex={where.place === undefined ? 0 : undefined}>
        {a && <p className="needwho"><Mark seed={a.mark} size={14} />{a.short} asks{held ? ' and waits for you' : ''}</p>}
        <p className="asktext">{text}</p>
      </div>
      <div className="opts">
        {options.map((o, i) => (
          <button key={o} type="button" className="opt" onClick={() => pc.decide(where.room, id, i)}>
            <b>{o}</b>{details[i] && <small>{details[i]}</small>}
          </button>
        ))}
        {a && <button type="button" className="opt" onClick={() => pc.decide(where.room, id, -1)}><b>Let {a.short} choose</b><small>{a.short} takes what it thinks is best and says what it took</small></button>}
      </div>
      {a && <button type="button" className="textbtn own" onClick={own}>Or write your own answer</button>}
    </Card>
  )
}
