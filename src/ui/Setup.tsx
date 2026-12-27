import { memo, useContext, useId, useMemo, useState } from 'react'
import { inWords } from '../../shared/hunt'
import { has, inside, itemsFor, KINDS, lookFurther, namesFor, writes, type SetupItem, type Written } from '../../shared/setup'
import type { ProjectFacts, SetupRow, SetupScope } from '../../shared/types'
import { agentOf, useApp } from '../lib/desk'
import { Folder } from '../lib/pictures'
import { useChoice, useSetup } from '../lib/setup'
import { Loader, Sure } from './bits'
import { IconCheck, IconMinus } from './icons'

// What fits a project, once /setup has looked through it: hooks, skills, MCP servers, subagents and
// flows, each with what it does, what in the project speaks for it and, word for word, what a click
// writes. The person ticks, says for whom, and sees each one set up. It is taken out again here too.

// Of each kind, before the rest wait behind a count. The last one of three is shown as well.
const FEW = 2
const is = (r: SetupRow) => !!r.me || !!r.everyone
// Whether it can be set up for those who were chosen: not over something else, and not twice.
const free = (i: SetupItem, r: SetupRow, scope: SetupScope) =>
  !r.old && !has(i, r, scope) && (i.kind !== 'mcp' ? !r.there && !r.needs : scope === 'me' ? !r.needs : !r.there)
const go = (view: object) => dispatchEvent(new CustomEvent('lb:go', { detail: view }))

type Props = { facts: ProjectFacts; room: string; id: string; latest: boolean; ask: (text: string, about: string) => void }
export const SetupCard = memo(function SetupCard({ facts, room, id, latest, ask }: Props) {
  const items = useMemo(() => itemsFor(facts), [facts])
  const { state, lost, error, working, apply, remove } = useSetup(room, id, useContext(Folder))
  const [{ ticked, to }, choose] = useChoice(id)
  const scope = state?.only ? 'everyone' : to
  // As they were ticked to begin with, until the person changes it. One that is there for somebody
  // already is ticked apart from that, as having it for others too is another decision.
  const ticks = ticked ?? items.filter((i) => i.pick).map((i) => i.id)
  const row = (i: SetupItem): SetupRow => state?.rows[i.id] ?? {}
  const key = (i: SetupItem) => (is(row(i)) || row(i).there ? `also ${i.id}` : i.id)
  const on = (i: SetupItem) => free(i, row(i), scope) && ticks.includes(key(i))
  const wanted = items.filter(on)
  const done = items.filter((i) => is(row(i))).length
  const seek = facts.stack.filter((s) => !/^(?:TypeScript|Node\.js)$/.test(s)).slice(0, 2)
  // Files for everyone are there or about to be, and git leaves them out.
  const kept = state?.ignored && (scope === 'everyone' || items.some((i) => row(i).everyone && !row(i).me))

  return (
    <section className="subs hunt setup" aria-label="What fits this project">
      <header>
        <span className="hunttitle">{items.length ? <><b>{things(items.length)}</b> {items.length > 1 ? 'fit' : 'fits'} this project{facts.stack.length > 0 && `, made with ${inWords(facts.stack)}`}</> : <><b>Nothing</b> in this project calls for a hook, a skill or a tool yet.{facts.stack.length > 0 && ` It is made with ${inWords(facts.stack)}.`}</>}</span>
        {done > 0 && <span className="meta">{done} set up</span>}
      </header>
      {KINDS.map((k) => {
        const mine = items.filter((i) => i.kind === k.id)
        return mine.length > 0 && (
          <Group key={k.id} name={k.name} note={(scope === 'everyone' && k.shared) || k.note} list={mine} keep={(i) => on(i) || i.pick || is(row(i))} open={mine.some((i, n) => n >= FEW && !i.pick && on(i))}
            row={(i) => <Row key={i.id} i={i} r={row(i)} on={on(i)} scope={scope} facts={facts} locked={!state || !!lost || working}
              toggle={() => choose({ ticked: ticks.includes(key(i)) ? ticks.filter((x) => x !== key(i)) : [...ticks, key(i)] })}
              renew={() => apply([i.id], scope)}
              // Taken out, it is not to come back with the next click on the button below.
              remove={(from) => { choose({ ticked: ticks.filter((x) => x !== i.id && x !== `also ${i.id}`) }); void remove(i.id, from) }} />} />
        )
      })}
      {kept && <p className="huntnote"><code>{state.ignored}</code> leaves some of these files out of git, so the others would not get them.</p>}
      {!!state?.fresh && (
        <div className="huntnote setupfresh">
          <p>{state.fresh.length} {state.fresh.length > 1 ? 'changes are' : 'change is'} not committed yet. The others get {state.fresh.length > 1 ? 'them' : 'it'} once you commit and push.</p>
          <button type="button" className="btn small quiet" onClick={() => dispatchEvent(new CustomEvent('lb:gitcommit', { detail: { room, only: state.fresh } }))}>Commit</button>
        </div>
      )}
      {(lost || error) && <p className="huntnote setupbad" role="alert">{lost || error}</p>}
      {items.length > 0 && !lost && (
        <footer className="huntfoot">
          {state?.only ? <p className="huntelse">This room works in a copy, so they go back to the project with its changes.</p> : <Whom to={to} set={(to) => choose({ to })} />}
          <button type="button" className={`btn${latest ? ' huntgo' : ' quiet'}`} disabled={!wanted.length || working} onClick={() => apply(wanted.map((i) => i.id), scope)}>
            {working ? <><Loader size={11} />Setting up</> : wanted.length === 1 ? `Set up ${wanted[0].name}` : wanted.length ? `Set up ${things(wanted.length)}` : 'Set up'}
          </button>
        </footer>
      )}
      {latest && !lost && (
        <p className="setupelse">
          <button type="button" className="linkbtn" onClick={() => ask(lookFurther(facts), id)}>Have the crew look further</button>
          {seek.length > 0 && <button type="button" className="linkbtn" onClick={() => ask(`/skills ${seek.join(', ')}`, id)}>Find skills for {inWords(seek)}</button>}
        </p>
      )}
    </section>
  )
  // What ask does never changes, only the function it comes in.
}, (a, b) => a.facts === b.facts && a.room === b.room && a.id === b.id && a.latest === b.latest)

const things = (n: number) => `${n} thing${n > 1 ? 's' : ''}`

function Whom({ to, set }: { to: SetupScope; set: (s: SetupScope) => void }) {
  const one = (id: SetupScope, name: string, title: string) => <button type="button" className={to === id ? 'on' : ''} aria-pressed={to === id} title={title} onClick={() => set(id)}>{name}</button>
  return (
    <div className="seg small" role="group" aria-label="Set up for">
      {one('me', 'Only me', 'Kept out of git, so nobody else gets it')}
      {one('everyone', 'Everyone on this project', 'In files you commit, so everyone who has the project gets it')}
    </div>
  )
}

// open: whether all of them are shown by now, as when the person ticked one of the rest before. They stay
// where they are when it is ticked off again.
function Group({ name, note, list, keep, open, row }: { name: string; note: string; list: SetupItem[]; keep: (i: SetupItem) => boolean; open: boolean; row: (i: SetupItem) => React.ReactNode }) {
  const [all, setAll] = useState(open)
  if (open && !all) setAll(true)
  // One that is ticked or set up is never out of sight.
  const shown = all || list.length <= FEW + 1 ? list : list.filter((i, n) => n < FEW || keep(i))
  const rest = list.length - shown.length
  return (
    <section className="huntneed" aria-label={name}>
      <h4>{name}<small>{note}</small></h4>
      <ul>{shown.map(row)}</ul>
      {rest > 0 && <button type="button" className="huntmore" onClick={() => setAll(true)}>Show {rest} more</button>}
    </section>
  )
}

function Row({ i, r, on, scope, facts, locked, toggle, renew, remove }: {
  i: SetupItem; r: SetupRow; on: boolean; scope: SetupScope; facts: ProjectFacts; locked: boolean; toggle: () => void; renew: () => void; remove: (from: SetupScope) => void
}) {
  const [open, setOpen] = useState(false)
  const box = useId(), out = useId()
  const can = free(i, r, scope), there = standing(i, r)
  // What it says it writes is what it wrote, once it is there.
  const shown = can || !there.length || has(i, r, scope) && i.kind === 'mcp' ? scope : r.everyone ? 'everyone' : 'me'
  const names = i.kind === 'mcp' && shown === 'everyone' && !r.there ? namesFor(i.tool) : []
  const stuck = !!r.there && !can && !there.length
  return (
    <li className="huntskill">
      <span className={`huntbox${stuck ? ' off' : r.old ? ' old' : ''}`}>
        {r.busy ? <Loader size={12} /> : stuck ? <IconMinus /> : there.length && !can ? <IconCheck /> : <input id={box} type="checkbox" checked={on} disabled={locked || !can} onChange={toggle} />}
      </span>
      <div className="huntwhat">
        <div className="huntname">{r.busy || stuck || (there.length && !can) ? <b>{i.name}</b> : <label htmlFor={box}>{i.name}</label>}</div>
        <p className="huntwhy">{i.about}</p>
        <p className="huntfacts">{i.why}</p>
        {names.length > 0 && <p className="setupwhy">Everyone sets <code>{inWords(names)}</code> in their own environment.</p>}
        {there.map((h) => (
          <p key={h.from} className={`hunthas${r.old ? ' old' : ''}`}>
            {h.words}
            {!locked && r.old && <button type="button" className="linkbtn" aria-label={`Update ${i.name}`} onClick={renew}>Update</button>}
            {!locked && (h.off ? <button type="button" className="linkbtn" aria-label={`Switch ${i.name} off`} onClick={() => remove(h.from)}>Switch off</button>
              : <Sure className="linkbtn" label={`Remove ${i.name}`} act={() => remove(h.from)}>{(sure) => (sure ? 'Click again to remove' : 'Remove')}</Sure>)}
          </p>
        ))}
        {r.there && <p className="setupwhy">{r.there}{can ? ', for Claude Code.' : ', so it stays as it is.'}</p>}
        {r.needs && !can && (i.kind === 'mcp' ? scope === 'me' : !there.length) && <p className="setupwhy">{r.needs}.{r.tool && <button type="button" className="linkbtn" onClick={() => go({ name: 'library', tool: r.tool })}>Add it in the Library</button>}</p>}
        {r.error && !r.busy && <p className="setupwhy setupbad" role="alert">It was not {r.old ? 'brought up to date' : 'set up'}. {r.error}</p>}
      </div>
      <div className="huntacts">
        <button type="button" className="btn small quiet" aria-expanded={open} aria-controls={out} aria-label={`${open ? 'Hide' : 'Show'} what ${i.name} writes`} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button>
      </div>
      {open && <div id={out} className="setupout"><What i={i} scope={shown} facts={facts} mark={r.old ? 'As it would be now' : can || !there.length ? undefined : ''} /></div>}
    </li>
  )
}

// Who has it now, and the way out of each. off: it is only switched off, not taken away. Without git a
// file is there for whoever has the folder, so it is simply set up.
function standing(i: SetupItem, r: SetupRow): { from: SetupScope; words: string; off?: boolean }[] {
  if (i.kind === 'mcp') return [
    ...(r.me ? [{ from: 'me' as const, words: 'On in the Library, for your agents in every room.', off: true }] : []),
    ...(r.everyone ? [{ from: 'everyone' as const, words: 'Set up for everyone, for Claude Code only.' }] : []),
  ]
  if (!is(r)) return []
  const both = i.kind === 'hook' ? 'Set up for you and for everyone, so it runs twice' : 'Set up'
  const words = r.me && r.everyone ? both : r.everyone ? 'Set up for everyone' : 'Set up for you'
  return [{ from: r.everyone ? 'everyone' : 'me', words: r.old && !(r.me && r.everyone && i.kind === 'hook') ? `${words}, but not up to date.` : `${words}.` }]
}

// What a click writes, word for word. mark: said of each file instead of whether it is new.
function What({ i, scope, facts, mark }: { i: SetupItem; scope: SetupScope; facts: ProjectFacts; mark?: string }) {
  const agents = useApp((s) => s.agents)
  const words = inside(i, scope, (id) => agentOf(id, agents).short)
  if (words) return <p className="setupwords">{words}</p>
  // A skill is the same file in the folder of each kind of agent.
  const files = new Map<string, Written[]>()
  for (const w of writes(i, scope, facts)) files.set(w.text, [...(files.get(w.text) ?? []), w])
  return (
    <div className="skillfiles">
      {[...files.values()].map((same, n) => (
        <details key={same[0].path} className="skillfile" open={!n}>
          <summary><span>{same.map((w) => <code key={w.path}>{w.path}</code>)}</span>{mark !== '' && <small>{mark ?? (same[0].added ? 'Added to it' : 'New file')}</small>}</summary>
          <pre tabIndex={0}>{same[0].text}</pre>
        </details>
      ))}
    </div>
  )
}
