import { reduced } from '../lib/still'
import { crewOf } from '../../shared/logins'
import { isLater } from '../../shared/roomstate'
import { setupOf } from '../../shared/setup'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { PLAYBOOKS } from '../../shared/skills'
import type { Skill } from '../../shared/types'
import { Band } from '../ui/Band'
import { Updated } from '../ui/Updated'
import { Loader, Mark } from '../ui/bits'
import { IconFolder, IconFolderPlus } from '../ui/icons'
import { Menu } from '../ui/Access'
import { agentOf, ago, desk, machine, short, tail, unavailable, upcoming, useApp, type Access, reason } from '../lib/desk'
import type { View } from '../App'
import type { Tell } from '../lib/toast'
import { Composer } from './Composer'

const FEATURED = ['feature', 'deep', 'qa', 'launch']

// Below the composer, in order of urgency: decisions waiting, the rooms to pick up with what is scheduled
// beside them, ideas for a message, the person's own skills, and last a few playbooks. On a fresh install only the
// ideas, so the first screen stays a single question.
function Desk({ go, useSkill, ideas }: { go: (v: View) => void; useSkill: (s: Skill) => void; ideas: ReactNode }) {
  const all = useApp((s) => s.rooms)
  const flows = useApp((s) => s.flows)
  const running = useApp((s) => s.running)
  const agents = useApp((s) => s.agents)
  const skills = useApp((s) => s.skills)
  const rooms = all.filter((r) => !r.archived)
  const waiting = rooms.filter((r) => r.waiting).sort((a, b) => b.updated - a.updated)
  const recent = rooms.filter((r) => !r.waiting && !isLater(r, Date.now())).sort((a, b) => Number(b.busy) - Number(a.busy) || Number(b.pinned) - Number(a.pinned) || b.updated - a.updated).slice(0, waiting.length ? 4 : 6)
  const next = flows.filter((f) => f.on && f.next).sort((a, b) => a.next! - b.next!).slice(0, 3)
  const featured = FEATURED.map((id) => PLAYBOOKS.find((p) => p.id === id)!).filter(Boolean)
  if (!rooms.length && !flows.length && !skills.length) return ideas
  const marks = (crew: string[]) => <span className="crewmarks" aria-hidden="true">{crew.slice(0, 3).map((id) => <Mark key={id} seed={agentOf(id, agents).mark} size={12} />)}</span>
  return (
    <div className="desk rise" style={{ '--i': 5 } as CSSProperties}>
      {waiting.length > 0 && (
        <section className="deskcard urgent" aria-labelledby="desk-waiting">
          <header><h2 id="desk-waiting">Needs you</h2><small>{waiting.length}</small>
            {waiting.length > 3 && <button className="linkbtn" onClick={() => go({ name: 'waiting' })}>See all</button>}</header>
          {waiting.slice(0, 3).map((r) => (
            <button key={r.id} className="deskrow" onClick={() => go({ name: 'room', id: r.id })}>
              <i className="waitdot" aria-hidden="true" />
              <span className="grow"><b>{r.name}</b><span>Waiting for your answer · {ago(r.updated)}</span></span>
              <span className="go" aria-hidden="true">Open</span>
            </button>
          ))}
        </section>
      )}
      {recent.length > 0 && (
        <section className="deskcard wide" aria-labelledby="desk-recent">
          <header><h2 id="desk-recent">Pick up where you left off</h2></header>
          {recent.map((r) => (
            <button key={r.id} className="deskrow" onClick={() => go({ name: 'room', id: r.id })}>
              {marks(r.crew)}
              <span className="grow"><b>{r.name}</b>{r.workspace && <span className="mono" title={r.workspace}>{folderName(r.workspace)}</span>}</span>
              {r.busy ? <span className="state"><Loader size={10} />working</span> : <small>{ago(r.updated)}</small>}
            </button>
          ))}
        </section>
      )}
      <section className="deskcard" aria-labelledby="desk-flows">
        <header><h2 id="desk-flows">Flows</h2><button className="linkbtn" onClick={() => go({ name: 'flows' })}>Open</button></header>
        {running.map((r) => {
          const f = flows.find((x) => x.id === r.flow)
          return <button key={r.room} className="deskrow" onClick={() => go({ name: 'room', id: r.room })}><Loader size={10} /><span className="grow"><b>{f?.name}</b><span>Running, step {r.step} of {r.of}</span></span></button>
        })}
        {next.map((f) => <button key={f.id} className="deskrow" onClick={() => go({ name: 'flows', edit: f.id })}><span className="grow"><b>{f.name}</b><span>Next run {upcoming(f.next!)}</span></span></button>)}
        {!next.length && !running.length && <p className="deskempty">Nothing scheduled. A flow runs a task for you every day or week. <button className="linkbtn" onClick={() => go({ name: 'flows' })}>Set one up</button></p>}
      </section>
      {ideas}
      {skills.length > 0 && (
        <section className="deskcard skills" aria-labelledby="desk-skills">
          <header><h2 id="desk-skills">Your skills</h2><button className="linkbtn" onClick={() => go({ name: 'library' })}>All</button></header>
          {skills.slice(0, 4).map((s) => (
            <button key={s.id} className="deskrow" onClick={() => useSkill(s)} title="Put this skill in the message box">
              <span className="grow"><b>{s.name}</b><span>{s.steps.length} step{s.steps.length === 1 ? '' : 's'} · {s.brief}</span></span>
            </button>
          ))}
        </section>
      )}
      <section className="deskcard" aria-labelledby="desk-playbooks">
        <header><h2 id="desk-playbooks">Playbooks</h2><button className="linkbtn" onClick={() => go({ name: 'library' })}>Library</button></header>
        {featured.map((p) => <button key={p.id} className="deskrow" onClick={() => go({ name: 'library' })}><span className="grow"><b>{p.name}</b><span>{p.field}</span></span></button>)}
      </section>
    </div>
  )
}

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

function defaultCrew(ids: string[], preferred: string[]) {
  const fromSettings = preferred.filter((id) => ids.includes(id))
  if (fromSettings.length) return fromSettings
  return ids.slice(0, 3)
}

// The page is centred, so anything that changes its height, a longer message or a second row of
// ideas, moves all of it. It travels to its new place instead of jumping there. A window being
// resized moves it every frame and takes its places.
function useSettle() {
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    let top = el.offsetTop
    let win = `${innerWidth} ${innerHeight}`
    const born = performance.now()
    const ro = new ResizeObserver(() => {
      const was = top + new DOMMatrix(getComputedStyle(el).transform).m42
      const same = win === `${innerWidth} ${innerHeight}`
      top = el.offsetTop
      win = `${innerWidth} ${innerHeight}`
      // The first second belongs to the page rising in.
      if (!same || Math.abs(was - top) < 1 || performance.now() - born < 1000 || reduced()) return
      for (const a of el.getAnimations()) if (a.id === 'settle') a.cancel()
      el.animate([{ transform: `translateY(${was - top}px)` }, { transform: 'none' }], { id: 'settle', duration: 260, easing: 'cubic-bezier(.23,1,.32,1)' })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return body
}

const skillText = (s: Skill) => `${s.brief}\n\nSteps that worked last time:\n${s.steps.map((x) => `- ${x}`).join('\n')}`

export function NewRoom({ onCreated, go, say, access, setAccess, workspace, setWorkspace, skill, pack: startPack, text, send, suggested }: {
  say: Tell
  onCreated: (id: string) => void; go: (v: View) => void; access: Access; setAccess: (a: Access) => void; workspace: string; setWorkspace: (w: string) => void; skill?: Skill; pack?: string; text?: string; send?: boolean; suggested?: string[]
}) {
  const agents = useApp((s) => s.agents)
  const packs = useApp((s) => s.packs)
  const settings = useApp((s) => s.settings)
  const env = useApp((s) => s.env)
  const usable = agents.filter((a) => !unavailable(a)).sort((a, b) => Number(b.tools) - Number(a.tools)).map((a) => a.id)
  // A playbook's crew is taken as far as those agents are set up here; with none of them, the usual crew.
  const [chosen, setChosen] = useState<string[] | null>(() => {
    if (skill && skill.crew.every((c) => usable.includes(c))) return skill.crew
    const ready = (suggested ?? []).filter((c) => usable.includes(c))
    return ready.length ? ready : null
  })
  const crew = chosen ?? defaultCrew(usable, crewOf(settings.defaultCrew, agents))
  const [pack, setPack] = useState<string | undefined>(skill?.pack ?? startPack)
  const [draft, setDraft] = useState<{ text: string; files?: string[]; n: number } | undefined>(() => (skill ? { text: skillText(skill), n: 1 } : text ? { text, n: 1 } : undefined))
  const useSkill = (s: Skill) => {
    if (s.crew.every((c) => usable.includes(c))) setChosen(s.crew)
    if (s.pack) setPack(s.pack)
    setDraft({ text: skillText(s), n: Date.now() })
  }
  const [arena, setArena] = useState(false)
  // Studio carries over from the last room started, so someone who works that way keeps it on.
  // Expert costs more turns, so every new room starts without it and it is switched on per room.
  const [studio, setStudio] = useState(false)
  const [optimize, setOptimize] = useState(false)
  const [starting, setStarting] = useState(false)
  // A git folder can be worked in itself, or in its own copy (a worktree on a new branch).
  const [ownCopy, setOwnCopy] = useState(false)
  const [carry, setCarry] = useState(true)
  const [folderGit, setFolderGit] = useState<{ repo: boolean; dirty?: boolean; branch?: string | null } | null>(null)
  useEffect(() => {
    if (!workspace) { setFolderGit(null); setOwnCopy(false); return }
    let on = true
    setFolderGit(null)
    desk.call('git:folder', workspace)
      .then((s) => { if (on) { setFolderGit(s?.repo ? s : null); if (!s?.repo) setOwnCopy(false) } })
      .catch(() => { if (on) setFolderGit(null) })
    return () => { on = false }
  }, [workspace])
  const made = useRef<{ id: string } | null>(null)
  // The room Ctrl+Enter started: said on a line of this page for as long as it works or waits, not in a toast over the box.
  const [aside, setAside] = useState<{ id: string; name: string; at: number } | null>(null)
  const started = useApp((s) => s.rooms.find((r) => r.id === aside?.id))
  const began = useRef('')
  const going = !!started && (started.busy || started.waiting)
  useEffect(() => {
    if (!aside) return
    if (going) { began.current = aside.id; return }
    // It was seen at work and has stopped, or never got going: the line is no longer true.
    if (began.current === aside.id) { setAside(null); return }
    const t = setTimeout(() => setAside((a) => (a?.id === aside.id && began.current !== aside.id ? null : a)), 4000)
    return () => clearTimeout(t)
  }, [aside, going, started])
  const current = packs.find((p) => p.id === pack)
  const ideas = current?.ideas ?? ['Review this folder and tell me what to fix first', 'Research a topic with sources', 'Build a small tool and test it']

  // /setup looks through a project, so it asks for the folder where none is chosen yet.
  const placed = async (text: string) => {
    if (workspace || !setupOf(text)) return workspace
    const folder: string | null = await desk.call('pick')
    if (folder) setWorkspace(folder)
    return folder || undefined
  }
  const start = async (text: string, files?: string[]) => {
    if (!crew.length || starting) return
    const workspace = await placed(text)
    if (workspace === undefined) return
    setStarting(true)
    // If the room can't be made, the person keeps what they wrote and hears why.
    try {
      // A room made by an earlier try whose message failed is used again, not left empty beside a new one.
      const meta = made.current ?? await desk.call('room:create', { crew, workspace, pack, about: text, studio, optimize: optimize || undefined, ...(ownCopy && folderGit?.repo ? { copy: true, carry } : {}) })
      if (!meta) throw new Error('The room could not be created. Check that the folder can be written to.')
      made.current = meta
      if (workspace) remember(workspace)
      await desk.call('room:send', meta.id, text, access, arena, files)
      onCreated(meta.id)
    } catch (e) {
      setStarting(false)
      // What was in the box while /setup was clicked is still in it.
      if (!setupOf(text)) setDraft({ text, files, n: Date.now() })
      say(reason(e))
    }
  }
  // Ctrl+Enter: the room starts and works while the person stays here with an empty box.
  const startAside = async (text: string, files?: string[]) => {
    if (!crew.length || starting) return false
    const workspace = await placed(text)
    if (workspace === undefined) return false
    try {
      const meta = await desk.call('room:create', { crew, workspace, pack, about: text, studio, optimize: optimize || undefined, ...(ownCopy && folderGit?.repo ? { copy: true, carry } : {}) })
      if (!meta) throw new Error('The room could not be created. Check that the folder can be written to.')
      if (workspace) remember(workspace)
      await desk.call('room:send', meta.id, text, access, arena, files)
      setAside({ id: meta.id, name: text.replace(/\s+/g, ' ').trim().slice(0, 48) || 'a room', at: Date.now() })
      return true
    } catch (e) { say(reason(e)); return false }
  }
  // A room opened to send a message straight away, such as making a theme with an agent, sends it
  // the moment the crew is known.
  const sent = useRef(false)
  useEffect(() => {
    if (!send || !text || sent.current || !crew.length) return
    sent.current = true
    start(text)
  })
  const pick = async () => { const p = await desk.call('pick'); if (p) setWorkspace(p) }
  const recent = recents().filter((r) => r !== workspace)
  const body = useSettle()
  const label = crew.length ? crew.map((id) => agentOf(id, agents).bin ?? agentOf(id, agents).short.toLowerCase()).join(' + ') : 'no agents yet'

  // The desk below the fold and the band beside the heading come a frame after the composer, so the
  // first frame of the window is the part the person starts with.
  const [later, setLater] = useState(false)
  useEffect(() => { const id = requestAnimationFrame(() => setLater(true)); return () => cancelAnimationFrame(id) }, [])
  const names = crew.map((id) => agentOf(id, agents).short)
  const together = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  const suggestions = (
    <div className="ideas rise" style={{ '--i': 4 } as CSSProperties}>
      {ideas.map((i) => <button key={i} onClick={() => setDraft({ text: i, n: Date.now() })}>{i}</button>)}
      {!current && <button onClick={() => setDraft({ text: '/skills ', n: Date.now() })}>Find agent skills for a job</button>}
      {!current && workspace && crew.length > 0 && <button onClick={() => start('/setup')} title={`Looks through ${folderName(workspace)} and offers the hooks, skills and tools that fit it`}>Set up this project</button>}
    </div>
  )
  return (
    <div className={`newroom${starting ? ' starting' : ''}`}>
      <div className="newbody" ref={body}>
        <div className="hero">
          <div className="herotext rise" style={{ '--i': 1 } as CSSProperties}>
            <h1>What are we working on?</h1>
            <p>{crew.length ? <>{together} {crew.length === 1 ? 'is' : 'are'} ready. Say what you want in your own words, the crew plans it and checks each other’s work.</> : 'Set up one agent and you are ready to start.'}</p>
          </div>
          <div className="heroband" aria-hidden="true">{later && <Band rows={7} label={label} busy={starting} patterned />}</div>
        </div>
        <div className="rise" style={{ '--i': 2 } as CSSProperties}>
          {crew.length ? (
            <Composer crew={crew} setCrew={setChosen} onSend={start} onBackground={startAside} access={access} setAccess={setAccess} draft={draft} arena={arena} setArena={setArena} studio={studio} setStudio={setStudio} opt={optimize} setOpt={setOptimize} pack={pack} folder={workspace} onSetup={() => start('/setup')}
              placeholder="Describe the goal, for example: Review this folder and tell me what to fix first" />
          ) : (
            <div className="noagents">
              <b>No agent is ready yet.</b>
              <span>Install Claude Code, Codex, Grok or Antigravity, or add an API key or a local model. Wolfpack picks them up on its own.</span>
              <button className="btn small" onClick={() => go({ name: 'agents' })}>Set up an agent</button>
            </div>
          )}
        </div>
        <div className="newmeta rise" style={{ '--i': 3 } as CSSProperties}>
          <Menu label="Where the room works" className="foldermenu" button={<><IconFolder />{workspace ? <span className="mono" title={short(workspace)}>{tail(workspace)}</span> : 'New folder for this room'}</>}>
            {(close) => (
              <>
                <button className={`item${!workspace ? ' on' : ''}`} onClick={() => { setWorkspace(''); close() }}>
                  <IconFolderPlus />
                  <span className="grow"><b>New folder for this room</b><span>Inside {short(env.cwd)}, named after what you ask</span></span>
                </button>
                {workspace && (
                  <button className="item on" onClick={close}>
                    <IconFolder />
                    <span className="grow"><b>{folderName(workspace)}</b><span className="mono wholepath">{short(workspace)}</span></span>
                  </button>
                )}
                {recent.slice(0, 4).map((r) => (
                  <button key={r} className="item" onClick={() => { setWorkspace(r); close() }}>
                    <IconFolder />
                    <span className="grow"><b>{folderName(r)}</b><span className="mono" title={short(r)}>{short(r)}</span></span>
                  </button>
                ))}
                <button className="item" onClick={() => { close(); pick() }}>
                  <IconFolder />
                  <span className="grow"><b>Choose a folder…</b><span>An existing project on {machine()}</span></span>
                </button>
              </>
            )}
          </Menu>
          {packs.length > 0 && (
            <Menu label="Kind of work" className={`packmenu${current ? ' on' : ''}`} button={<span className="pilltext">{current?.name ?? 'General'}</span>}>
              {(close) => [{ id: undefined, name: 'General', line: 'Any kind of work' }, ...packs].map((p) => (
                <button key={p.id ?? 'general'} role="menuitemradio" aria-checked={current?.id === p.id} className={`item${current?.id === p.id ? ' on' : ''}`} onClick={() => { setPack(p.id); close() }}>
                  <span className="grow"><b>{p.name}</b><span>{p.line}</span></span>
                </button>
              ))}
            </Menu>
          )}
        </div>
        {!!crew.length && (
          <div className="asidenote" role="status">
            {aside && (
              <>
                <span className="asidestate">{started?.waiting ? 'Waiting for you' : going ? 'Working' : 'Started'}</span>
                <span className="asidename">“{aside.name}” in the background</span>
                <button type="button" className="linkbtn" onClick={() => { const id = aside.id; setAside(null); onCreated(id) }}>Open</button>
              </>
            )}
          </div>
        )}
        {!!folderGit?.repo && (
          <div className="copychoice rise" style={{ '--i': 3 } as CSSProperties} role="radiogroup" aria-label="Where this room works">
            <button className={`chip${!ownCopy ? ' on' : ''}`} role="radio" aria-checked={!ownCopy} onClick={() => setOwnCopy(false)}>In this folder</button>
            <button className={`chip${ownCopy ? ' on' : ''}`} role="radio" aria-checked={ownCopy} onClick={() => setOwnCopy(true)}>In its own copy</button>
            <span className="copychoicehint">{ownCopy ? 'A worktree on a new branch, beside your other rooms. Bring it back when it is done.' : 'The crew works in the folder itself.'}</span>
            {ownCopy && !!folderGit.dirty && (
              <label className="copycarry">
                <input type="checkbox" checked={carry} onChange={(e) => setCarry(e.target.checked)} />
                Bring uncommitted work along
              </label>
            )}
          </div>
        )}
        <Updated />
        {later && <Desk go={go} useSkill={useSkill} ideas={suggestions} />}
      </div>
    </div>
  )
}

// Folders you picked before, newest first. A convenience kept on this machine only.
function recents(): string[] {
  try { const list = JSON.parse(localStorage.getItem('lb.recentFolders') ?? '[]'); return Array.isArray(list) ? list.filter((f) => typeof f === 'string') : [] } catch { return [] }
}
function remember(folder: string) {
  try { localStorage.setItem('lb.recentFolders', JSON.stringify([folder, ...recents().filter((f) => f !== folder)].slice(0, 6))) } catch {}
}
