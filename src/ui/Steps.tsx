import { useContext, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import type { Act } from '../../shared/types'
import { didOf, halted, linesOf, searched, stepOf, sumOf, type Did, type Line, type Search } from '../../shared/steps'
import { lasted } from '../../shared/worked'
import { Side } from '../lib/beside'
import { shownSteps, useCalm } from '../lib/calm'
import { useNow } from '../lib/now'
import { isGone } from '../lib/pictures'
import { Loader } from './bits'
import { FileLink } from './FileLink'
import { Cmd } from './Cmd'
import { modelName } from './ModelPicker'
import { Pic } from './Pictures'
import { IconBranches, IconCheck, IconChevron, IconClose, IconCode, IconEdit, IconFile, IconGlobe, IconLibrary, IconList, IconPlus, IconPointer, IconSearch, IconStop, IconTerminal, IconX } from './icons'

// What an agent did between two stretches of text. Each line stands where the step was taken and
// says what it was; several quiet ones in a row share a line, a click away from the whole list.

const ICONS: Record<Did['kind'], () => ReactNode> = { read: IconFile, page: IconGlobe, code: IconSearch, run: IconTerminal, change: IconEdit, web: IconGlobe, x: IconX, find: IconSearch, skill: IconLibrary, hand: IconPlus, agent: IconBranches, pc: IconPointer, use: IconCode }

// pics: the pictures these steps touched that the turn does not show anywhere else.
// loose: from a room older than places in the text, where all of a turn's steps stand together.
export function Steps({ acts: all, pics = [], loose = false, folder = '' }: { acts: Act[]; pics?: string[]; loose?: boolean; folder?: string }) {
  const how = useCalm()
  const acts = useMemo(() => shownSteps(all, how), [all, how])
  const lines = useMemo(() => linesOf(loose ? tidy(acts) : acts), [acts, loose])
  // Work leaves screenshots behind that are cleared away later; those are not worth a place here.
  const shown = pics.filter((p) => !isGone(p))
  if (!lines.length && !shown.length) return null
  let n = 0
  return (
    <div className="trail" data-at={acts[acts.length - 1]?.at}>
      {lines.map((l) => {
        // A line is known by its first step, which stays its first whatever joins it.
        const key = n
        n += l.acts.length
        if (l.t === 'agents') return <Subagents key={key} list={l.acts} />
        const one = l.acts.length === 1 ? l.acts[0] : null
        const q = one && searched(one)
        const posts = q && one.t === 'cmd' ? postsOf(one.out) : null
        if (q && posts?.posts.length) return <Posts key={key} search={q} {...posts} />
        return one ? <Step key={key} d={didOf(one, folder)} act={one} /> : <Several key={key} line={l} folder={folder} />
      })}
      {shown.length > 0 && <Shots list={shown} />}
    </div>
  )
}

// Subagents first and searches after them, the way these rooms have always read.
const tidy = (acts: Act[]) => [...acts.filter((a) => a.t === 'agent'), ...acts.filter((a) => a.t !== 'agent' && searched(a)), ...acts.filter((a) => a.t !== 'agent' && !searched(a))]

// One step, whole: what was done and to what.
function Step({ d, act }: { d: Did; act: Act }) {
  const Icon = ICONS[d.kind]
  return (
    <div className={`did${d.bad ? ' bad' : ''}`}>
      <Icon /><span className="verb">{d.verb}</span>
      {act.t === 'cmd' && d.kind === 'run' ? <Cmd command={act.command} /> : d.text && (d.kind === 'web' || d.kind === 'x' ? <q>{d.text.slice(1, -1)}</q> : d.kind === 'change' && act.t === 'edit' && act.change !== 'delete' ? <FileLink path={act.path}><code title={d.text}>{d.text}</code></FileLink> : d.kind === 'read' && !d.bad ? <FileLink path={d.text}><code title={d.text}>{d.text}</code></FileLink> : <code title={d.text}>{d.text}</code>)}
      {d.tail && <small>{d.tail}</small>}
    </div>
  )
}

function Several({ line, folder }: { line: Line; folder: string }) {
  const [open, setOpen] = useState(false)
  const { text, failed } = useMemo(() => sumOf(line.acts), [line])
  const kinds = new Set(line.acts.map((a) => didOf(a).kind))
  const Icon = kinds.size === 1 ? ICONS[[...kinds][0]] : IconList
  return (
    <div className={`acts${open ? ' open' : ''}`}>
      <button type="button" className="did actsum" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon /><span className="verb">{text}</span>{failed > 0 && <span className="bad">{failed} failed</span>}<IconChevron />
      </button>
      {open && <div className="actlist">{line.acts.map((a, i) => <Step key={i} d={didOf(a, folder)} act={a} />)}</div>}
    </div>
  )
}

// How many pictures a turn's work shows before the rest wait behind a count: one full row.
const FEW = 4
function Shots({ list }: { list: string[] }) {
  const [all, setAll] = useState(false)
  return (
    <div className={`actshots${list.length > 1 ? '' : ' sole'}`}>
      {(all ? list : list.slice(0, FEW)).map((p) => <Pic key={p} path={p} />)}
      {list.length > FEW && !all && <button type="button" className="actmore" data-more={JSON.stringify(list.slice(FEW))} onClick={() => setAll(true)} aria-label={`Show ${list.length - FEW} more pictures`}>+{list.length - FEW}</button>}
    </div>
  )
}

// What a search found, read from the command's own output: one line per post as
// "@handle · text · likes", with the total on the first line.
type Post = { handle: string; text: string; likes: string }
function postsOf(out = ''): { total?: string; posts: Post[] } {
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean)
  const posts = lines.map((l) => l.match(/^@(\S+)\s+·\s+(.+?)\s+·\s+([\d.,]+k?)$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => ({ handle: m[1], text: m[2], likes: m[3] }))
  const total = lines.find((l) => /^\d[\d,]*\s+(posts|results)$/.test(l))
  return { total, posts }
}

// A face for a handle that has none here: a mirrored five by five pattern from the handle itself,
// so the same person always looks the same.
function Ident({ seed }: { seed: string }) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const cells: ReactNode[] = []
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    if (!((h >>> (y * 3 + x)) & 1)) continue
    cells.push(<rect key={`${x}${y}`} x={x * 4 + 2} y={y * 4 + 2} width="3.4" height="3.4" rx=".6" />)
    if (x < 2) cells.push(<rect key={`m${x}${y}`} x={(4 - x) * 4 + 2} y={y * 4 + 2} width="3.4" height="3.4" rx=".6" />)
  }
  return <svg className="ident" viewBox="0 0 24 24" aria-hidden>{cells}</svg>
}

function Posts({ search, total, posts }: { search: Search; total?: string; posts: Post[] }) {
  const shown = posts.slice(0, 4)
  return (
    <div className="xsearch">
      <header>
        <span className="src">{search.source === 'X' ? <IconX /> : <IconGlobe />}</span>
        <b>Searched {search.source}</b>{search.query && <><span>for</span><span className="query">“{search.query}”</span></>}
        {search.filters.length > 0 && <span className="meta">{search.filters.join(' · ')}</span>}
      </header>
      <div className="posts">
        {shown.map((p, i) => (
          <article key={p.handle + i} className="post" style={{ '--i': i } as CSSProperties}>
            <div className="by"><Ident seed={p.handle} /><b>@{p.handle}</b><small><IconHeart />{p.likes}</small></div>
            <p>{p.text}</p>
          </article>
        ))}
      </div>
      {total && <footer>Top {shown.length} of {total}</footer>}
    </div>
  )
}

const IconHeart = () => <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.7 4.5c2.1 0 3.6 1.1 4.4 2.5h1.8c.8-1.4 2.3-2.5 4.4-2.5 3.7 0 5.8 3.7 4.3 7.2C19.5 16.4 12 21 12 21z" /></svg>

// Subagents an agent started for parts of its work, one row each: what it was asked, which kind
// and model, what it is doing now, and how long it took. Rows keep their place as they finish, and
// one that a subagent started stands under that one. A row opens the subagent's own chat beside
// this one.
type Sub = Extract<Act, { t: 'agent' }>
// Which kind of subagent on which model. The kind that is for anything says nothing.
export const sortOf = (s: Pick<Sub, 'kind' | 'model'>) => [s.kind === 'general-purpose' ? '' : s.kind, s.model && modelName(s.model).replace(', newest', '')].filter(Boolean).join(' · ')
export const subState = (s: Sub) => (halted(s) ? 'halted' : s.state)
export const SubIcon = ({ s }: { s: Sub }) => { const is = subState(s); return <span className={`subicon ${is}`}>{is === 'running' ? <Loader size={11} /> : is === 'failed' ? <IconClose /> : is === 'halted' ? <IconStop /> : <IconCheck />}</span> }

// How many of the others it stands under.
const below = (s: Sub, list: Sub[]): number => { const i = list.findIndex((x) => x.id === s.up); return i < 0 || i >= list.indexOf(s) ? 0 : 1 + below(list[i], list) }

function Subagents({ list }: { list: Sub[] }) {
  const open = useContext(Side)
  const running = list.filter((s) => s.state === 'running').length
  const now = useNow(1000, running > 0)
  const stopped = list.filter(halted).length
  const failed = list.filter((s) => s.state === 'failed').length - stopped
  const longest = Math.max(...list.map((s) => s.ms ?? now - s.started))
  const many = `${list.length} subagent${list.length > 1 ? 's' : ''}`
  return (
    <div className={`subs${running ? ' live' : ''}`}>
      <header>
        <IconBranches />
        {running ? <span className="shimmer">{many}{running === list.length ? ' at work' : `, ${running} at work`}</span> : <span><b>{many}</b> {stopped === list.length ? 'stopped' : 'finished'}</span>}
        <span className="meta">{failed > 0 && <span className="bad">{failed} failed · </span>}{stopped > 0 && stopped < list.length && `${stopped} stopped · `}{lasted(longest)}</span>
      </header>
      {list.map((s) => {
        const over = list.find((x) => x.id === s.up)
        const step = s.state === 'running' && s.last ? stepOf(s.last) : null
        const row = (
          <>
            <SubIcon s={s} />
            <span className="subwhat">
              <span className="subline"><span className="subtask">{s.task}</span><small>{sortOf(s)}</small></span>
              <span className="subdoing">
                {s.state === 'running' ? <span className="substep">{step ? <>{step.verb}{step.text && <> <code>{step.text}</code></>}</> : s.tools ? 'Thinking' : 'Starting'}</span> : s.note ? <span className="subnote">{s.note}</span> : null}
                <small>{s.tools ? `${s.tools} tool${s.tools > 1 ? 's' : ''} · ` : ''}{lasted(s.ms ?? now - s.started)}</small>
              </span>
            </span>
          </>
        )
        const look = { className: `subrow ${subState(s)}`, style: over && { '--deep': below(s, list) } as CSSProperties }
        const title = `${over ? `Sent off by “${over.task}”. ` : ''}Open its chat beside this one`
        return open ? <button type="button" key={s.id} {...look} onClick={() => open(s.id)} title={title}>{row}<IconChevron /></button> : <div key={s.id} {...look}>{row}</div>
      })}
    </div>
  )
}
