import { useContext, useId, useState, type ReactNode } from 'react'
import { factsOf, forNeed, inWords, scoutName, worrying } from '../../shared/hunt'
import { stepOf } from '../../shared/steps'
import type { AgentInfo, FoundSkill, Hunt, InstalledSkill } from '../../shared/types'
import { lasted } from '../../shared/worked'
import { broughtBy, scoutsOf, Side, type Sub } from '../lib/beside'
import { agentOf } from '../lib/desk'
import { useNow } from '../lib/now'
import { Folder, Foreign } from '../lib/pictures'
import { installedAs, putCommand, takenBy, useInstalled, useInstalling, type Installing, type Place, type Trouble } from '../lib/skills'
import { Loader, Mark } from './bits'
import { IconCheck, IconChevron } from './icons'
import { modelName } from './ModelPicker'
import { Rich } from './Rich'
import { monthOf, SkillSheet, WhereTo } from './SkillSheet'
import { SubIcon, subState } from './Steps'

// One search for skills in the room, the same card from the first agent sent out to the skills to
// choose from. While they look, each has a row that opens its chat. Once they are back the rows
// fold into the head, and below it stands what was found, best first, ready to install.

const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
// Beside the best one, before the rest wait behind a count.
const FEW = 3

export function HuntCard({ hunt, agents, room, latest, ask }: { hunt: Hunt; agents: AgentInfo[]; room: string; latest: boolean; ask: (text: string) => void }) {
  const folder = useContext(Folder)
  const installed = useInstalled(folder)
  const installing = useInstalling(folder, room)
  const [where, setWhere] = useState<Place>('everywhere')
  const [reading, setReading] = useState<FoundSkill | null>(null)
  const live = hunt.state === 'searching' || hunt.state === 'comparing'
  return (
    <section className={`subs hunt${live ? ' live' : ''}`} aria-label={`Skills for ${inWords(hunt.needs)}`}>
      {live ? <Looking hunt={hunt} agents={agents} read={setReading} /> : <Found hunt={hunt} agents={agents} latest={latest} ask={ask} installed={installed} installing={installing} where={where} setWhere={setWhere} read={setReading} folder={folder} />}
      {reading && <SkillSheet id={reading.id} name={reading.name} mark={reading.mark} folder={folder} installed={installed} installing={installing} where={where} setWhere={setWhere} use={putCommand} close={() => setReading(null)} />}
    </section>
  )
}

// While it goes on: who is out, what each is doing, and what has come in so far.
function Looking({ hunt, agents, read }: { hunt: Hunt; agents: AgentInfo[]; read: (s: FoundSkill) => void }) {
  const now = useNow(1000)
  const by = hunt.state === 'comparing' && hunt.by ? agentOf(hunt.by, agents) : null
  const many = new Set(hunt.found.map((s) => s.id)).size
  return (
    <>
      <header>
        {by ? <><Mark seed={by.mark} size={14} active /><span className="shimmer">{by.short} is comparing {count(many, 'skill')}</span></> : <span className="shimmer">The crew is looking for skills</span>}
        <span className="meta">{hunt.listed > 0 && `${count(hunt.listed, 'listing')} · `}{lasted(now - hunt.started)}</span>
      </header>
      <Scouts hunt={hunt} agents={agents} now={now} />
      {many > 0 && (
        <dl className="huntsofar">
          {hunt.needs.map((need, i) => {
            // In the order they came in, so none of them moves while more arrive.
            const mine = hunt.found.filter((s) => s.need === i)
            return mine.length > 0 && <div key={i}><dt>{hunt.needs.length > 1 ? need : 'Found so far'}</dt><dd>{mine.map((s) => <button type="button" key={s.id} onClick={() => read(s)} title={`Read ${s.name} from ${s.repo}`}>{s.name}</button>)}</dd></div>
          })}
        </dl>
      )}
    </>
  )
}

function Scouts({ hunt, agents, now }: { hunt: Hunt; agents: AgentInfo[]; now: number }) {
  const open = useContext(Side)
  return scoutsOf(hunt).map((s) => {
    const a = agentOf(s.who, agents)
    const step = s.last ? stepOf(s.last) : null
    const row = (
      <>
        <SubIcon s={s} />
        <span className="subwhat">
          <span className="subline"><span className="subtask"><Mark seed={a.mark} size={13} />{scoutName(a.short, s.scout!)}</span>{hunt.needs.length > 1 ? <small title={s.task}>{s.task}</small> : s.model && <small>{modelName(s.model).replace(', newest', '')}</small>}</span>
          <span className="subdoing">
            {s.state === 'running' ? <span className="substep">{step ? <>{step.verb}{step.text && <> <code>{step.text}</code></>}</> : s.scout!.read ? 'Thinking' : 'Starting'}</span> : <span className="subnote">{cameOf(s)}</span>}
            <small>{s.scout!.read > 0 && `${s.scout!.read} opened · `}{lasted(s.ms ?? now - s.started)}</small>
          </span>
        </span>
      </>
    )
    const className = `subrow ${subState(s)}`
    return open ? <button type="button" key={s.id} className={className} onClick={() => open(s.id)} title="Open its chat beside this one">{row}<IconChevron /></button> : <div key={s.id} className={className}>{row}</div>
  })
}
const cameOf = (s: Sub) => (s.state === 'failed' ? s.note : broughtBy(s.scout!))

type FoundProps = {
  hunt: Hunt; agents: AgentInfo[]; latest: boolean; ask: (text: string) => void; read: (s: FoundSkill) => void; folder: string
  installed: InstalledSkill[]; installing: Installing; where: Place; setWhere: (w: Place) => void
}

// Once it is over: the agents folded into the head, the words of the one that compared, and the
// skills for each need with the best one ticked.
function Found({ hunt, agents, latest, ask, read, folder, installed, installing, where, setWhere }: FoundProps) {
  const [open, setOpen] = useState(false)
  // Skills by id, as one can be the answer to two needs. null: as they were ticked to begin with.
  const [ticked, setTicked] = useState<string[] | null>(null)
  const out = useId()
  const { needs, found, scouts } = hunt
  const n = new Set(found.map((s) => s.id)).size
  const stopped = hunt.state === 'stopped'
  const went = [...new Set(scouts.map((s) => s.who))].map((id) => agentOf(id, agents))
  const judge = hunt.by ? agentOf(hunt.by, agents) : null
  const lists = needs.map((_, i) => forNeed(hunt, i))
  const free = (s: FoundSkill) => !worrying(s) && !installedAs(installed, s.id)
  const first = lists.flatMap((l) => (l[0] && l[0].rank && free(l[0]) ? [l[0].id] : []))
  const on = ticked ?? first
  const toggle = (id: string) => setTicked(on.includes(id) ? on.filter((x) => x !== id) : [...on, id])
  // One that waits for an answer in its row is not asked for again down here.
  const asks = (id: string) => !!(installing.trouble[id]?.taken || installing.trouble[id]?.changed)
  const wanted = [...new Map(found.filter((s) => on.includes(s.id) && free(s) && !asks(s.id)).map((s) => [s.id, s])).values()]
  const working = installing.busy.length > 0
  const what = inWords(needs)
  // One without a word on why it leads would leave the person to think an agent had put it there.
  // What came from the directories alone says so already.
  const compared = !!judge || !lists.some((l) => l.length > 1 && l.some((s) => s.why.length))

  return (
    <>
      <header className="huntover">
        <button type="button" className="huntfold" aria-expanded={open} aria-controls={out} onClick={() => setOpen(!open)} title={open ? 'Hide who looked' : `Show who looked: ${inWords(went.map((a) => a.short))}`}>
          <span className="hunttitle">{n ? <>{stopped && 'Stopped early. '}<b>{count(n, 'skill')}</b> {stopped ? 'so far' : ''} for {what}</> : stopped ? <><b>Stopped</b> before a skill for {what} was found</> : <><b>No skill</b> for {what} holds up</>}</span>
          <span className="meta"><span className="huntwent">{went.map((a) => <Mark key={a.id} seed={a.mark} size={12} />)}</span>{hunt.ms !== undefined && lasted(hunt.ms)}<IconChevron /></span>
        </button>
      </header>
      {open && (
        <div id={out} className="huntout">
          <Scouts hunt={hunt} agents={agents} now={0} />
          <p className="huntnote">{[hunt.listed > 0 && `The searches turned up ${count(hunt.listed, 'listing')}.`, hunt.dropped > 0 && `${count(hunt.dropped, 'skill')} handed in did not hold up when Wolfpack checked ${hunt.dropped > 1 ? 'them' : 'it'}.`, 'Wolfpack read every skill below at its source.'].filter(Boolean).join(' ')}</p>
        </div>
      )}
      {hunt.error && <p className="huntnote">{hunt.error}</p>}
      {hunt.words && <div className="huntwords">{judge && <span title={`${judge.short} compared them`}><Mark seed={judge.mark} size={14} /></span>}<Foreign.Provider value><Rich text={hunt.words} /></Foreign.Provider></div>}
      {!compared && <p className="huntnote">No agent compared them. The order goes by how many chose each one and how much it is used.</p>}
      {n > 0 && lists.map((mine, i) => (
        <Need key={i} need={needs[i]} many={needs.length > 1} list={mine} judged={!!judge} write={() => ask(writeOne([needs[i]]))}
          row={(s, best) => <SkillRow key={s.id} s={s} best={best} on={on.includes(s.id)} toggle={() => toggle(s.id)} has={installedAs(installed, s.id)} busy={installing.busy.includes(s.id)} locked={working}
            trouble={installing.trouble[s.id]} replace={() => installing.install([s], where, true)} read={() => read(s)} />} />
      ))}
      {!n && (
        <footer className="huntfoot">
          {!stopped && !hunt.error && <p className="huntelse">Try other words, or get {needs.length > 1 ? 'them' : 'one'} made for this folder.</p>}
          {(stopped || hunt.error) && <button type="button" className="btn small quiet" onClick={() => ask(`/skills ${needs.join(', ')}`)}>Search again</button>}
          {!stopped && <button type="button" className="btn small quiet" onClick={() => ask(writeOne(needs))}>Have the crew write {needs.length > 1 ? 'them' : 'one'}</button>}
        </footer>
      )}
      {found.some(free) && (
        <footer className="huntfoot">
          {folder && <WhereTo where={where} set={setWhere} folder={folder} />}
          <button type="button" className={`btn${latest ? ' huntgo' : ' quiet'}`} disabled={!wanted.length || working} onClick={() => installing.install(wanted, where)}>
            {working ? <><Loader size={11} />Installing</> : wanted.length === 1 && wanted[0].name.length < 32 ? `Install ${wanted[0].name}` : wanted.length ? `Install ${count(wanted.length, 'skill')}` : 'Install'}
          </button>
        </footer>
      )}
    </>
  )
}

function Need({ need, many, list, judged, write, row }: { need: string; many: boolean; list: FoundSkill[]; judged: boolean; write: () => void; row: (s: FoundSkill, best: boolean) => ReactNode }) {
  const [all, setAll] = useState(false)
  const shown = all ? list : list.slice(0, 1 + FEW)
  const rest = list.length - shown.length
  return (
    <section className="huntneed" aria-label={need}>
      {many && <h4>{need}</h4>}
      {list.length > 0 && <ul>{shown.map((s, i) => row(s, !i && judged && list.length > 1 && s.rank === 1 && !worrying(s)))}</ul>}
      {!list.length && <p className="huntnone">Nothing found holds up.<button type="button" className="btn small quiet" onClick={write}>Have the crew write one</button></p>}
      {rest > 0 && <button type="button" className="huntmore" onClick={() => setAll(true)}>Show {rest} more</button>}
    </section>
  )
}

function SkillRow({ s, best, on, toggle, has, busy, locked, trouble, replace, read }: {
  s: FoundSkill; best: boolean; on: boolean; toggle: () => void; has?: InstalledSkill; busy: boolean; locked: boolean; trouble?: Trouble; replace: () => void; read: () => void
}) {
  const box = useId()
  const bad = worrying(s) && !has
  const why = s.best ?? s.why[0]?.text ?? s.about
  return (
    <li className={`huntskill${best ? ' best' : ''}`}>
      <span className="huntbox">
        {busy ? <Loader size={12} /> : has ? <IconCheck /> : bad ? <b aria-hidden>!</b> : <input id={box} type="checkbox" checked={on} disabled={locked} onChange={toggle} />}
      </span>
      <div className="huntwhat">
        <div className="huntname">
          {has || bad ? <b>{s.name}</b> : <label htmlFor={box}>{s.name}</label>}
          {best && <i className="maintag">Best fit</i>}
          <a href={s.url} target="_blank" rel="noreferrer" title={`Open ${s.repo} on GitHub`}>{s.repo}</a>
        </div>
        {bad && <p className="huntbad">{worryOf(s)}</p>}
        {why && <p className="huntwhy">{why}</p>}
        {has ? <p className="hunthas">Installed{has.everywhere ? '' : ' in this folder'} <code>{has.command}</code></p> : <p className="huntfacts">{factsOf(bad ? { ...s, audits: undefined } : s, monthOf, true).join(' · ')}</p>}
        {trouble && !busy && !has && (
          <div className="huntask" role="status">
            {trouble.taken ? <><span>{takenBy(trouble.taken)}</span><button type="button" className="btn small quiet" onClick={replace}>Replace it</button></>
              : trouble.changed ? <><span>It changed since it was checked.</span><button type="button" className="btn small quiet" onClick={read}>Read it again</button></>
                : <span className="bad">It was not installed. {trouble.error}</span>}
          </div>
        )}
      </div>
      <div className="huntacts">
        <button type="button" className="btn small quiet" onClick={read} aria-label={bad ? `Check ${s.name} before installing` : `Read ${s.name}`}>{bad ? 'Check before installing' : 'Read'}</button>
        {has && <button type="button" className="btn small quiet" onClick={() => putCommand(has.command)} aria-label={`Use ${s.name}`}>Use it</button>}
      </div>
    </li>
  )
}

// What is worrying about it, in a line.
function worryOf(s: FoundSkill) {
  const what = [...new Set(s.flags.filter((f) => f.bad).map((f) => f.what))]
  for (const a of s.audits ?? []) if (a.risk === 'high' || a.risk === 'critical') what.push(`${a.by} rates it a ${a.risk} risk`)
  return `${what[0]}${what.length > 1 ? `, and ${count(what.length - 1, 'more thing')}` : ''}`
}

const writeOne = (needs: string[]) => `Write ${needs.length > 1 ? `an agent skill for each of these: ${inWords(needs.map((n) => `“${n}”`))}. Each is a new folder` : `an agent skill for “${needs[0]}”: a new folder`} in .agents/skills/ here, named after the job, with a SKILL.md. Its head says the name and, in one or two sentences, when to use it. Below that come real steps, the checks that show the work is right, and one example. Keep it short enough to read in two minutes.`
