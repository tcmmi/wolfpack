import { crewOf } from '../../shared/logins'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { REPORTS } from '../../shared/links'
import type { WorkshopState } from '../../shared/types'
import { Loader, Mark, still, Sure } from '../ui/bits'
import { Field, type Scene } from '../ui/Field'
import { IconCheck, IconFolder, IconPlay, IconShare } from '../ui/icons'
import { agentOf, ago, desk, isDesktop, mod, reason, unavailable, useApp } from '../lib/desk'
import { useNow } from '../lib/now'
import { keep, saved } from '../lib/preferences'
import { Menu } from '../ui/Access'
import { CrewMenu } from '../ui/ModelPicker'
import type { View } from '../App'

type Busy = NonNullable<WorkshopState['busy']>
type Say = (t: string) => void

// A release reads as its version, a commit by the start of its id.
const label = (ref = '') => (/^[0-9a-f]{40}$/.test(ref) ? ref.slice(0, 7) : ref.replace(/^v/, ''))
const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`
const secs = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s` }

const JOBS: Record<Busy['job'], string> = {
  setup: 'Setting up your copy', open: 'Opening your Wolfpack', update: 'Bringing your changes along',
  reset: 'Putting your changes away', restore: 'Bringing your changes back',
}
// What went wrong, and why that is no harm yet.
const WRONG: Partial<Record<NonNullable<Busy['kind']>, [string, string]>> = {
  check: ['The type check found a mistake', 'An agent can fix it. Your version may also run as it is.'],
  build: ['Your version does not build', 'An agent can find out why. The Wolfpack you are using has not changed.'],
  open: ['Your version does not open', 'It was started out of sight first, and nothing came up. The Wolfpack you are using has not changed.'],
  conflict: ['Both sides changed the same code', 'An agent can bring your changes over by hand. Until then they stay as they are.'],
}
const wrong = (b: Busy): [string, string] => (b.kind && WRONG[b.kind]) ?? ['That did not finish', b.error ?? '']

// What the Workshop is at, for its page and for every room that builds in it. The last answer is
// kept, so coming back shows it at once. What agents changed is looked at again when they are done.
let known: WorkshopState | null = null
function useWorkshop() {
  const [state, set] = useState(known)
  const show = (s: WorkshopState) => { known = s; set(s) }
  const building = useApp((s) => s.rooms.some((r) => r.pack === 'workshop' && r.busy))
  useEffect(() => {
    let on = true
    desk.call('workshop').then((s: WorkshopState | null) => { if (on && s) show(s) }, () => {})
    return () => { on = false }
  }, [building])
  useEffect(() => desk.on('workshop', (s) => show(s as WorkshopState)), [])
  return { state, show, building }
}

// Opening another build closes this window. The page it was asked from is there again in the new
// one, unless it stays with this one after all.
async function reopen(channel: string, ...args: unknown[]): Promise<WorkshopState | undefined> {
  dispatchEvent(new CustomEvent('lb:restarting'))
  const stay = () => { try { localStorage.removeItem('lb.resume') } catch {} }
  try {
    const s = (await desk.call(channel, ...args)) as WorkshopState | undefined
    if (s && (s.busy?.error || !s.use)) stay()
    return s
  } catch (e) { stay(); throw e }
}

const IDEAS = [
  'A button that copies the whole room as Markdown',
  'A shortcut that opens the room\'s folder in my editor',
  'A page that lists my open GitHub pull requests',
  'A sound when an agent finishes',
]

// The crew the main process starts a Workshop room with: the default crew, or the first three ready.
function useBuilders() {
  const agents = useApp((s) => s.agents)
  const defaults = useApp((s) => s.settings.defaultCrew)
  const ready = agents.filter((a) => !unavailable(a)).map((a) => a.id)
  const preferred = crewOf(defaults, agents).filter((id) => ready.includes(id))
  return (preferred.length ? preferred : ready.slice(0, 3)).map((id) => agentOf(id, agents))
}

// The builders' alphabets woven together beside the heading, out of the way of the task. It
// quickens while something is being built.
function Weave({ active }: { active: boolean }) {
  const crew = useBuilders()
  const scene = useRef<Scene>({ sources: [], active: -1, cables: [] })
  scene.current.sources = crew.map((a, i) => ({ alphabet: a.alphabet, x: (i + 0.5) / crew.length, y: i % 2 ? 0.66 : 0.34, energy: 0.1 }))
  scene.current.active = active && crew.length ? 0 : -1
  return <div className="ws-weave" aria-hidden="true"><Field scene={scene} height={84} quiet={0.3} fill={0.2} spread={0.21} className="nowfield" /></div>
}

// The three steps, each drawn in box lines: the box you type in, the builders' alphabets running
// together into one part, and the two buttons at the end.
type Run = [string, string?]
// Symbols past ASCII can come from a fallback font of another width, so each sits in a cell of its own.
const cells = (text: string) => [...text].map((c, i) => (c.charCodeAt(0) > 127 ? <i key={i} className="cell">{c}</i> : c))
const line = (runs: Run[], key: number) => <div key={key}>{runs.map(([text, cls], j) => <span key={j} className={cls}>{cells(text)}</span>)}</div>
const repeat = (alphabet: string, n: number) => alphabet.repeat(Math.ceil(n / Math.max(1, alphabet.length))).slice(0, n)

function streams(alphabets: string[]): Run[][] {
  const list = (alphabets.length ? alphabets : ['.:-=+*#']).slice(0, 3)
  const n = list.length
  const join = n === 1 ? ['───▸ '] : n === 2 ? ['─╮   ', '─┴─▸ '] : ['─╮   ', '─┼─▸ ', '─╯   ']
  const at = n === 1 ? 0 : 1
  return list.map((a, i) => [[repeat(a, 9), 'bn-dim'], [' ' + join[i], 'bn-frame'], [i === at ? '▓▓▓▓▓▓' : '', 'bn-ink']])
}

const STEPS: { name: string; line: string; art: (alphabets: string[]) => Run[][] }[] = [
  { name: 'Say what you want', line: 'A button, a page, a provider, an integration. Anything Wolfpack could do.',
    art: () => [
      [['╭' + '─'.repeat(26) + '╮', 'bn-frame']],
      [['│ ', 'bn-frame'], ['a sound when an agent', 'bn-dim'], ['▍', 'bn-ink caretblink'], ['   │', 'bn-frame']],
      [['╰' + '─'.repeat(26) + '╯', 'bn-frame']],
    ] },
  { name: 'An agent builds it', line: 'In your own copy of Wolfpack, the way the rest of the app is made. The first one starts once that copy is made.',
    art: streams },
  REPORTS ? { name: 'Try it, or send it', line: 'It is checked and tried out of sight before it opens. Switch back any time, or send it to us so everyone has it.',
    art: () => [
      [['╭' + '─'.repeat(10) + '╮ ╭' + '─'.repeat(10) + '╮', 'bn-frame']],
      [['│ ', 'bn-frame'], ['▸ Try it', 'bn-ink'], [' │ │ ', 'bn-frame'], ['↑ Send  ', 'bn-dim'], [' │', 'bn-frame']],
      [['╰' + '─'.repeat(10) + '╯ ╰' + '─'.repeat(10) + '╯', 'bn-frame']],
    ] } : { name: 'Try it', line: 'It is checked and tried out of sight before it opens. Switch back any time.',
    art: () => [
      [['╭' + '─'.repeat(10) + '╮', 'bn-frame']],
      [['│ ', 'bn-frame'], ['▸ Try it', 'bn-ink'], [' │', 'bn-frame']],
      [['╰' + '─'.repeat(10) + '╯', 'bn-frame']],
    ] },
]

// Where the person asks for what Wolfpack is missing. An agent builds it into their own copy of
// the source, they open that version in place of the standard one, and they can send it to us once
// something takes it in (shared/links.ts).
// What waits for them comes first, then the box for the next idea.
export function Workshop({ go, say }: { go: (v: View) => void; say: Say }) {
  const { state, show, building } = useWorkshop()
  const [details, setDetails] = useState(false)
  const [idea, setIdeaText] = useState(() => saved('idea', ''))
  const setIdea = (t: string) => { setIdeaText(t); keep('idea', t) }
  const rooms = useApp((s) => s.rooms)
  const working = rooms.some((r) => r.busy)
  const opened = useRef(Date.now())
  // The first idea's room opens as soon as the source is there.
  useEffect(() => {
    if (state?.launched && state.launched.at > opened.current) go({ name: 'room', id: state.launched.room })
  }, [state?.launched?.at])

  const act = async (channel: string, done?: string, ...args: unknown[]) => {
    try {
      const s = (await (/:(open|back|update)$/.test(channel) ? reopen : desk.call)(channel, ...args)) as WorkshopState | undefined
      if (s && typeof s === 'object' && 'ready' in s) show(s)
      if (done && s && !s.busy?.error) say(done)
    } catch (e) { say(reason(e)) }
  }
  const build = async (text: string, crew: string[]) => {
    try {
      const r = await desk.call('workshop:idea', text, crew)
      setIdea('')
      if (r?.room) go({ name: 'room', id: r.room })
      else show(await desk.call('workshop'))
    } catch (e) { say(reason(e)) }
  }
  const fix = async () => {
    try { go({ name: 'room', id: (await desk.call('workshop:fix')).room }) } catch (e) { say(reason(e)) }
  }
  // An idea that could not start goes back into the box.
  const close = () => { if (state?.waiting) setIdea(state.waiting); void act('workshop:dismiss') }

  const ideas = rooms.filter((r) => r.pack === 'workshop' && !r.archived)
  const builders = useBuilders().map((a) => a.alphabet)
  const b = state?.busy
  const busy = !!b && !b.error
  const missing = !!state && !(state.needs.git && state.needs.node)
  const behind = !!state?.ready && state.base !== state.current
  const nothing = !!state?.lost && (!state.ready || behind)
  const changed = state?.changes.length ?? 0
  const openable = !!state && (!state.mine || state.fresh)
  const unready = !!b?.error && b.job === 'open'
  const back = <button className="btn small quiet" disabled={working} title={working ? 'Waits until your agents are done' : 'Open the Wolfpack that shipped'} onClick={() => act('workshop:back')}>Switch back</button>
  const from = ideas.length ? `, from ${ideas.length} idea${ideas.length === 1 ? '' : 's'}` : ''

  return (
    <div className="page">
      <div className="pagebody wide ws-page">
        <header className="pagehead ws-head rise">
          <div>
            <h1>Workshop</h1>
            <p>Describe what you want Wolfpack to do. An agent builds it into your own Wolfpack, and you try it with one click.</p>
          </div>
          {!still() && <Weave active={busy || building} />}
        </header>

        {!isDesktop && <div className="hint rise">The Workshop works in the desktop app.</div>}

        {state?.mine && !changed && !busy && <Card title="You are using your Wolfpack" text="What makes it yours is no longer in the copy. The next one you open is built from there.">{back}</Card>}

        {missing && (
          <Card title={state.needs.git ? 'Node.js is missing' : state.needs.node ? 'Git is missing' : 'Git and Node.js are missing'}
            text="Git copies the source of Wolfpack and Node.js builds it. Both are free and take a minute to install.">
            {!state.needs.git && <button className="btn small quiet" onClick={() => window.open('https://git-scm.com/downloads', '_blank')}>Get Git</button>}
            {!state.needs.node && <button className="btn small quiet" onClick={() => window.open('https://nodejs.org/en/download', '_blank')}>Get Node.js</button>}
            <button className="btn small" onClick={() => act('workshop:check')}>Check again</button>
          </Card>
        )}
        {nothing && <Card title="The source of this Wolfpack is not here" text="It was built on a computer, from a folder that is gone or was never on this one. Put the folder back, or install a released version, and the Workshop can copy it." />}

        {b && busy && <Progress b={b} waiting={state.waiting} />}
        {b?.error && (
          <Failed title={wrong(b)[0]} text={wrong(b)[1]} log={b.log}>
            {b.kind && <button className="btn small" onClick={fix}>{b.kind === 'conflict' ? 'Let an agent bring them over' : 'Let an agent fix it'}</button>}
            {b.kind === 'check' && <button className="btn small quiet" disabled={working} onClick={() => act('workshop:open', undefined, true)}>Open it anyway</button>}
            <button className={`btn small${b.kind ? ' quiet' : ''}`} onClick={() => act(`workshop:${b.job}`)}>Try again</button>
            {!b.kind && state?.ready && (b.job === 'open' || b.job === 'update') && <button className="btn small quiet" onClick={fix}>Let an agent look at it</button>}
            <button className="btn small quiet" onClick={close}>Close</button>
          </Failed>
        )}
        {state?.failed && !b && (
          <Failed title="Your version did not open" text={`${state.failed} The standard Wolfpack opened instead, and nothing you built is lost.`}>
            <button className="btn small" onClick={fix}>Let an agent fix it</button>
            <button className="btn small quiet" onClick={close}>Close</button>
          </Failed>
        )}

        {behind && !busy && !nothing && (
          <Card title="Wolfpack was updated" text={state.use ? 'What you built is still on the version before. Bring it along, and yours opens again.' : 'What you built is still on the version before.'}>
            <button className="btn" disabled={building} onClick={() => act('workshop:update', 'What you built is on the new version')}>Bring it along</button>
          </Card>
        )}

        {state?.ready && changed > 0 && !behind && (!busy || b.kind === 'free') && (
          <section className="ws-card ws-built rise">
            <div className="grow">
              <b>{building ? 'An agent is still building' : unready ? 'Not ready yet' : !state.mine ? 'Ready to try' : state.fresh ? 'There is more to try' : 'You are using your Wolfpack'}</b>
              <span>{files(changed)} changed{from}. <button className="linkish" onClick={() => setDetails(!details)} aria-expanded={details}>{details ? 'Hide details' : 'Details'}</button></span>
              {working && !building && openable ? <span>It can open once your agents are done.</span>
                : state.mine && !building && <span>{state.fresh ? 'You are using your Wolfpack, without the latest of it.' : 'New versions of Wolfpack install as usual, and you bring this along.'}</span>}
            </div>
            <span className="ws-tally" title="One mark per file. Lit marks are new files.">
              <span className="ws-ticks" aria-hidden>{state.changes.slice(0, 40).map((c) => <i key={c.file} className={c.fresh ? 'new' : ''} />)}</span>
              <span className="ws-count"><i>+{state.changes.reduce((n, c) => n + c.added, 0)}</i><em>−{state.changes.reduce((n, c) => n + c.removed, 0)}</em></span>
            </span>
            {state.mine && back}
            {openable && !unready && <button className="btn" disabled={busy || working} onClick={() => act('workshop:open')}><IconPlay />{state.mine ? 'Restart with it' : 'Try it'}</button>}
            {REPORTS && !unready && <div className="ws-also"><span>Want everyone to have it too?</span><Suggest disabled={building} say={say} /></div>}
            {details && (
              <div className="ws-details">
                <Changes state={state} />
                <div className="ws-actions">
                  <span className="hint grow">Built on Wolfpack {state.version}{label(state.base) !== state.version && <> at <code>{label(state.base)}</code></>}.</span>
                  <button className="btn small quiet" onClick={() => desk.call('workshop:folder')}><IconFolder />Show folder</button>
                  <Sure act={() => act('workshop:reset', 'Put away. You can bring them back here')} className="btn small quiet ws-undo" label="Take every change out of your copy">
                    {(sure) => (sure ? 'Undo everything?' : 'Undo all changes')}
                  </Sure>
                </div>
              </div>
            )}
          </section>
        )}
        {state?.away && !changed && !busy && !b?.error && (
          <Card title="Your changes are put away" text={`${files(state.away.files)}, ${ago(state.away.at)}. Your copy is Wolfpack as it shipped.`}>
            <button className="btn small quiet" disabled={building} onClick={() => act('workshop:restore', 'Your changes are back')}>Bring them back</button>
          </Card>
        )}

        <Ask text={idea} setText={setIdea} disabled={(busy && b.kind !== 'free') || !!state?.waiting || missing || nothing} examples={!ideas.length && !changed} onStart={build} />

        {ideas.length > 0 && (
          <section className="group rise" style={{ '--i': 3 } as CSSProperties}>
            <h2>Your ideas</h2>
            <div className="settings">
              {ideas.map((r) => (
                <button key={r.id} className="setting ws-idea" onClick={() => go({ name: 'room', id: r.id })}>
                  <span className="grow"><b>{r.name}</b></span>
                  {r.waiting ? <><i className="waitdot" aria-hidden /><small>needs you</small></> : r.busy ? <><Loader size={10} /><small>building</small></> : <small>{ago(r.updated)}</small>}
                </button>
              ))}
            </div>
          </section>
        )}

        {state && !state.ready && !b && !ideas.length && (
          <ol className="ws-steps rise" style={{ '--i': 2 } as CSSProperties}>
            {STEPS.map((st, i) => (
              <li key={st.name}>
                <div className="ws-stephead"><code>0{i + 1}</code><i /></div>
                <pre aria-hidden="true">{st.art(builders).map(line)}</pre>
                <b>{st.name}</b>
                <span>{st.line}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}

function Card({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <section className="ws-card rise">
      <div className="grow"><b>{title}</b><span>{text}</span></div>
      {children && <div className="ws-actions">{children}</div>}
    </section>
  )
}

// Every step of the job with the time it took, the one it is at, and the ones to come.
function Progress({ b, waiting }: { b: Busy; waiting?: string }) {
  const now = useNow(1000)
  const time = <code>{secs(now - b.at)}</code>
  const alone = !b.past.length && !b.next.length
  return (
    <section className="ws-progress rise">
      <div className="ws-progresshead"><Loader size={12} /><b className="grow">{JOBS[b.job]}</b>{alone && time}</div>
      <span className="sr" role="status">{b.step}</span>
      {waiting && <p>“{waiting.split('\n')[0].slice(0, 120)}” starts as soon as the copy is there.</p>}
      {!alone && (
        <ol className="ws-run">
          {b.past.map((p) => <li key={p.step} className="done"><IconCheck /><span>{p.step}</span><code>{secs(p.ms)}</code></li>)}
          <li className="on"><i /><span>{b.step}</span>{time}</li>
          {b.next.map((n) => <li key={n}><i /><span>{n}</span></li>)}
        </ol>
      )}
      {b.kind === 'free' && <p>Ideas can start meanwhile. Agents read for a while before they need any of it.</p>}
    </section>
  )
}

function Failed({ title, text, log, children }: { title: string; text: string; log?: string[]; children: ReactNode }) {
  return (
    <section className="ws-progress failed rise" role="alert">
      <div className="ws-progresshead"><span className="ws-bad" aria-hidden /><b className="grow">{title}</b></div>
      <p>{text}</p>
      {!!log?.length && <pre className="ws-log" tabIndex={0} aria-label="What it said">{log.join('\n')}</pre>}
      <div className="ws-actions">{children}</div>
    </section>
  )
}

// In a Workshop room's header: the two things to do once the agents are done.
export function WorkshopBar({ busy, say }: { busy: boolean; say: Say }) {
  const { state } = useWorkshop()
  const [sending, setSending] = useState(false)
  const run = !!state?.busy && !state.busy.error
  const ready = !!state?.changes.length && (!state.mine || state.fresh)
  const openIt = () => { reopen('workshop:open').catch((e) => say(reason(e))) }
  const send = async () => {
    setSending(true)
    try {
      const r = await desk.call('workshop:suggest', '', '')
      say(r?.ok ? 'Sent to the Wolfpack maintainers. Thank you' : r?.queued ? 'Saved, it goes out when you are back online' : 'It could not be sent')
    } catch (e) { say(reason(e)) } finally { setSending(false) }
  }
  const wait = busy ? 'Waits until the agents are done' : state && !state.changes.length ? 'Nothing has changed yet' : undefined
  return (
    <span className="ws-bar">
      <span className="tag ws-tag">Workshop</span>
      <button className="ghostbtn ws-try" disabled={busy || run || !ready} onClick={openIt} title={wait ?? (ready ? 'Check it, build it, and open it in place of this one' : 'You are using it already')}>{run && state.busy?.job === 'open' ? <Loader size={10} /> : <IconPlay />}<span>{state?.mine ? 'Restart with it' : 'Try it'}</span></button>
      {REPORTS && <button className="ghostbtn" disabled={busy || sending || !state?.changes.length} onClick={send} title={wait ?? 'Also send it to the Wolfpack maintainers, so everyone can have it. Your own Wolfpack keeps it either way.'}>{sending ? <Loader size={10} /> : <IconShare />}<span>Send to Wolfpack too</span></button>}
    </span>
  )
}

// Over the conversation in a Workshop room: what the copy is busy with, or what went wrong with it
// and who can put it right.
export function WorkshopStrip({ room, say }: { room: string; say: Say }) {
  const { state } = useWorkshop()
  const b = state?.busy
  const now = useNow(1000, !!b && !b.error)
  if (!b) return null
  const fix = () => { desk.call('workshop:fix', room).catch((e) => say(reason(e))) }
  const see = () => dispatchEvent(new CustomEvent<View>('lb:go', { detail: { name: 'workshop' } }))
  return (
    <div className={`ws-strip${b.error ? ' failed' : ''}`} role="status">
      {b.error ? <span className="ws-bad" aria-hidden /> : <Loader size={10} />}
      <span className="grow">{b.error ? wrong(b)[0] : b.step}</span>
      {!b.error && <code aria-hidden>{b.past.length + 1} of {b.past.length + 1 + b.next.length} · {secs(now - b.at)}</code>}
      {b.error && <button className="btn small quiet" onClick={see}>See why</button>}
      {b.error && state.ready && <button className="btn small" onClick={fix}>Let the agents here fix it</button>}
    </div>
  )
}

// Who builds starts as the default crew and can be changed here, the same menu as a room's.
function Ask({ text, setText, disabled, examples, onStart }: { text: string; setText: (t: string) => void; disabled: boolean; examples: boolean; onStart: (text: string, crew: string[]) => void }) {
  const field = useRef<HTMLTextAreaElement>(null)
  const agents = useApp((s) => s.agents)
  const builders = useBuilders()
  const [picked, setPicked] = useState<string[] | null>(null)
  const crew = (picked ?? builders.map((a) => a.id)).filter((id) => agents.some((a) => a.id === id))
  const names = crew.map((id) => agentOf(id, agents).short)
  const toggle = (id: string) => setPicked(crew.includes(id) ? (crew.length > 1 ? crew.filter((w) => w !== id) : crew) : [...crew, id])
  const listed = [...agents].filter((a) => a.found || crew.includes(a.id)).sort((a, b) => Number(!!unavailable(a)) - Number(!!unavailable(b)))
  const go = () => { if (text.trim() && !disabled && crew.length) { onStart(text.trim(), crew) } }
  return (
    <section className="ws-ask rise" style={{ '--i': 1 } as CSSProperties}>
      <div className="ws-field">
        <textarea ref={field} rows={2} value={text} disabled={disabled} placeholder="What should Wolfpack do that it does not do yet?"
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go() } }} />
        <div className="ws-fieldfoot">
          {crew.length > 0 ? (
            <>
              <Menu label="Who builds it" button={<><span className="stack">{crew.map((id) => <span key={id}><Mark seed={agentOf(id, agents).mark} size={12} /></span>)}</span><span className="crewpill">{crew.length === 1 ? names[0] : `${crew.length} agents`}</span></>}>
                {(close) => <CrewMenu listed={listed} crew={crew} toggle={toggle} close={close} promote={(id) => setPicked([id, ...crew.filter((w) => w !== id)])} footer={null} />}
              </Menu>
              <span className="ws-by">{names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} build it` : `${names[0]} builds it`}, in a room of its own</span>
            </>
          ) : <span className="ws-by">Connect an agent on the Agents page to build it</span>}
          <button className="btn small" disabled={!text.trim() || disabled || !crew.length} onClick={go}>Build it<kbd>↵</kbd></button>
        </div>
      </div>
      {examples && (
        <div className="ws-chips">
          <small>For example</small>
          {IDEAS.map((i) => <button key={i} className="ws-chip" disabled={disabled} onClick={() => { setText(i); field.current?.focus() }}>{i}</button>)}
        </div>
      )}
    </section>
  )
}

function Changes({ state }: { state: WorkshopState }) {
  const [all, setAll] = useState(false)
  const list = all ? state.changes : state.changes.slice(0, 8)
  return (
    <div className="ws-files">
      {list.map((c) => (
        <div key={c.file} className="ws-file">
          <code className="grow">{c.file}</code>
          {c.fresh && <span className="ws-new">new</span>}
          <span className="ws-count"><i>+{c.added}</i>{!c.fresh && <em>−{c.removed}</em>}</span>
        </div>
      ))}
      {state.changes.length > 8 && <button className="linkish" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${state.changes.length}`}</button>}
    </div>
  )
}

// One click sends it, with what was asked of the agents as the note. A note of their own is optional.
function Suggest({ disabled, say }: { disabled: boolean; say: (t: string) => void }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [contact, setContact] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const send = async () => {
    setSending(true)
    try {
      const r = await desk.call('workshop:suggest', note, contact)
      say(r?.ok ? 'Sent to the Wolfpack maintainers. Thank you' : r?.queued ? 'Saved, it goes out when you are back online' : 'It could not be sent')
      if (r?.ok || r?.queued) { setOpen(false); setNote(''); setSent(true) }
    } catch (e) {
      say(reason(e))
    } finally {
      setSending(false)
    }
  }
  if (!open) {
    return (
      <span className="ws-send">
        <button className="btn small quiet" disabled={disabled || sending} onClick={send} title="Sends your change and what you asked for to the Wolfpack maintainers. Your own Wolfpack keeps it either way.">
          {sending ? <Loader size={10} /> : <IconShare />}{sent ? 'Sent, send again' : 'Send it to Wolfpack'}
        </button>
        <button className="linkish ws-note-link" disabled={disabled} onClick={() => setOpen(true)}>Add a note</button>
      </span>
    )
  }
  return (
    <div className="ws-suggest">
      <textarea autoFocus rows={3} value={note} placeholder="What it does and why you wanted it" onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); if (e.key === 'Escape') setOpen(false) }} />
      <input value={contact} placeholder="Email or X handle, if you want a reply" onChange={(e) => setContact(e.target.value)} />
      <div className="ws-actions">
        <span className="hint grow">Your note and the change go to the Wolfpack maintainers. Paths are written as ~ and keys are removed.</span>
        <button className="btn small quiet" onClick={() => setOpen(false)}>Cancel</button>
        <button className="btn small" disabled={sending} onClick={send}>{sending ? <Loader size={10} /> : null}Send<kbd>{mod}↵</kbd></button>
      </div>
    </div>
  )
}
