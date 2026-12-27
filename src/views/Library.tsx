import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useModal } from '../lib/modal'
import { createPortal } from 'react-dom'
import { CATALOG, GROUPS, type CatalogTool } from '../../shared/catalog'
import { FIELDS, PLAYBOOKS, fillPlaybook, type Field, type Playbook } from '../../shared/skills'
import { HABITS } from '../../shared/habits'
import type { PcApp, PcSettings } from '../../shared/pc'
import { needsIn } from '../../shared/hunt'
import type { InstalledSkill, Pack } from '../../shared/types'
import { Loader, Mark, Sure } from '../ui/bits'
import { IconClose, IconGrid, IconList, IconSearch, IconShare } from '../ui/icons'
import { keep, saved } from '../lib/preferences'
import { useInstalled, useInstalling, type Place } from '../lib/skills'
import { agentOf, desk, reason, reload, useApp } from '../lib/desk'
import { SkillSheet } from '../ui/SkillSheet'
import type { View } from '../App'
import { Toggle } from './Flows'

type Tab = 'playbooks' | 'tools' | 'packs' | 'habits' | 'skills'
export type ToolState = { id: string; state: 'off' | 'starting' | 'ready' | 'error'; tools: { name: string; description: string }[]; error?: string; missing?: string[] }

const TABS: { id: Tab; name: string }[] = [
  { id: 'playbooks', name: 'Playbooks' },
  { id: 'tools', name: 'Tools' },
  { id: 'packs', name: 'Packs' },
  { id: 'habits', name: 'Habits' },
  { id: 'skills', name: 'Skills' },
]

// tool: one the person comes here for, with its card open.
export function Library({ tool, go, say }: { tool?: string; go: (v: View) => void; say: (t: string) => void }) {
  const [tab, setTab] = useState<Tab>(() => { const t = tool ? 'tools' : sessionStorage.getItem('lb.libtab'); return TABS.find((x) => x.id === t)?.id ?? 'playbooks' })
  const [q, setQ] = useState('')
  useEffect(() => { sessionStorage.setItem('lb.libtab', tab) }, [tab])
  const skills = useApp((s) => s.skills)
  const packs = useApp((s) => s.packs)
  const installed = useInstalled()
  const counts: Record<Tab, number> = { playbooks: PLAYBOOKS.length, tools: CATALOG.length, packs: packs.length, habits: HABITS.length, skills: installed.length + skills.length }

  return (
    <div className="page">
      <div className="pagebody wide">
        <header className="pagehead rise">
          <h1>Library</h1>
          <p>Playbooks for work that comes up again and again, tools any agent can use, and packs that set up a room for a field.</p>
        </header>
        <div className="libbar rise" style={{ '--i': 1 } as CSSProperties}>
          <span className="tabs">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.name}<small>{counts[t.id]}</small></button>
            ))}
          </span>
          <label className="search"><IconSearch /><input value={q} aria-label={`Search ${TABS.find((t) => t.id === tab)!.name.toLowerCase()}`} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${TABS.find((t) => t.id === tab)!.name.toLowerCase()}`} /></label>
        </div>
        <div key={tab} className="libbody">
          {tab === 'playbooks' && <Playbooks q={q} go={go} />}
          {tab === 'tools' && <Tools q={q} first={tool} go={go} say={say} />}
          {tab === 'packs' && <Packs q={q} go={go} say={say} />}
          {tab === 'habits' && <Habits q={q} />}
          {tab === 'skills' && <Skills q={q} installed={installed} go={go} say={say} />}
        </div>
      </div>
    </div>
  )
}

// Habits: how the crew works, switched on one by one. Each adds a line to what every agent is told.
function Habits({ q }: { q: string }) {
  const on = useApp((s) => s.settings.habits) ?? []
  const set = (id: string, v: boolean) => reload.settings({ habits: v ? [...on, id] : on.filter((x) => x !== id) })
  return (
    <>
      <p className="hint">Habits change how every agent works in every room. They are off until you turn them on, so the crew only works your way when you ask it to.</p>
      <div className="settings">
        {HABITS.filter((h) => match(q, h.name, h.line)).map((h) => (
          <div key={h.id} className="setting">
            <div className="grow"><b>{h.name}</b><span>{h.line}</span></div>
            <Toggle on={on.includes(h.id)} set={(v) => set(h.id, v)} label={h.name} />
          </div>
        ))}
      </div>
    </>
  )
}

const match = (q: string, ...parts: (string | undefined)[]) => !q.trim() || parts.join(' ').toLowerCase().includes(q.trim().toLowerCase())

function Playbooks({ q, go }: { q: string; go: (v: View) => void }) {
  const [field, setField] = useState<Field | 'All'>('All')
  const [open, setOpen] = useState<Playbook | null>(null)
  const [layout, setLayout] = useState<'grid' | 'list'>(() => saved<string>('libLayout', 'grid') === 'list' ? 'list' : 'grid')
  const choose = (l: 'grid' | 'list') => { setLayout(l); keep('libLayout', l) }
  const shown = PLAYBOOKS.filter((p) => (field === 'All' || p.field === field) && match(q, p.name, p.line, p.field, p.prompt))
  return (
    <>
      <div className="libtools rise" style={{ '--i': 2 } as CSSProperties}>
        <div className="chips" role="group" aria-label="Field">
          {(['All', ...FIELDS] as const).map((f) => (
            <button key={f} className={`chip small${field === f ? ' on' : ''}`} aria-pressed={field === f} onClick={() => setField(f)}>{f}</button>
          ))}
        </div>
        <div className="seg layoutseg" role="group" aria-label="Show playbooks as">
          <button className={layout === 'grid' ? 'on' : ''} aria-pressed={layout === 'grid'} onClick={() => choose('grid')} title="Grid"><IconGrid /><span>Grid</span></button>
          <button className={layout === 'list' ? 'on' : ''} aria-pressed={layout === 'list'} onClick={() => choose('list')} title="List"><IconList /><span>List</span></button>
        </div>
      </div>
      <div className={layout === 'list' ? 'cards rows' : 'cards'}>
        {shown.map((p, i) => (
          <button key={p.id} className="card" style={{ '--i': Math.min(i, 16) } as CSSProperties} onClick={() => setOpen(p)}>
            <small>{p.field}</small>
            <b>{p.name}</b>
            <span>{p.line}</span>
            {(p.crew || p.tools) && (
              <span className="cardfoot">
                {p.crew?.map((id) => <Mark key={id} seed={agentOf(id).mark} size={12} />)}
                {p.tools?.slice(0, 2).map((t) => <i key={t}>{CATALOG.find((c) => c.id === t)?.name}</i>)}
              </span>
            )}
          </button>
        ))}
        {!shown.length && <p className="hint">Nothing matches. Try another word.</p>}
      </div>
      {open && <PlaybookSheet p={open} close={() => setOpen(null)} go={go} />}
    </>
  )
}

function PlaybookSheet({ p, close, go }: { p: Playbook; close: () => void; go: (v: View) => void }) {
  useModal()
  const [input, setInput] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { box.current?.focus() }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [close])
  const start = () => go({ name: 'new', pack: p.pack, text: fillPlaybook(p, input), crew: p.crew })
  const tools = (p.tools ?? []).map((t) => CATALOG.find((c) => c.id === t)).filter((t): t is CatalogTool => !!t)
  return createPortal(
    <div className="scrim center" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sheetcard" role="dialog" aria-label={p.name}>
        <header className="row">
          <div className="grow"><small className="quiet mono">{p.field}</small><h2>{p.name}</h2></div>
          <button className="iconbtn" onClick={close} aria-label="Close"><IconClose /></button>
        </header>
        <p className="dim">{p.line}</p>
        {p.ask && (
          <label className="askfield">
            <span>{p.ask}</span>
            <textarea ref={box} rows={3} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && input.trim()) start() }} />
          </label>
        )}
        <details className="peek">
          <summary>What the crew is told</summary>
          <pre>{fillPlaybook(p, input || '…')}</pre>
        </details>
        {tools.length > 0 && <p className="hint">Works best with {tools.map((t) => t.name).join(', ')} connected under Tools.</p>}
        <footer className="row">
          <span className="spacer" />
          <button className="btn quiet" onClick={close}>Cancel</button>
          <button className="btn" onClick={start} disabled={!!p.ask && !input.trim()}>Set up the room</button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}

// What Wolfpack brings along itself: the PC it runs on, and its own browser.
function BuiltIn({ q, go }: { q: string; go: (v: View) => void }) {
  const settings = useApp((s) => s.settings)
  const [pc, setPc] = useState(false)
  useEffect(() => { desk.call('pc').then((v) => setPc(!!v)) }, [])
  const own = settings.pc ?? {}
  const set = (patch: PcSettings) => reload.settings({ pc: { ...own, ...patch } })
  const showPc = pc && match(q, 'This PC computer apps screen mouse keyboard remote control off limits'), showBrowser = match(q, 'Wolfpack browser web pages')
  if (!showPc && !showBrowser) return null
  return (
    <section className="group rise" style={{ '--i': 2 } as CSSProperties}>
      <h2>Built in</h2>
      <div className="settings">
        {showPc && (
          <div className="setting">
            <div className="grow"><b>This PC</b><span>Agents can open your apps, see them, click and type. They ask you first, a glow around the screen shows when one has the mouse, and Esc stops it.</span></div>
            {own.on !== false && <button className="btn small quiet" onClick={() => go({ name: 'new', text: 'Open the Calculator on my PC, work out 37 × 12 with its buttons and tell me what it shows.' })}>Try it</button>}
            <Toggle on={own.on !== false} set={(on) => set({ on: on ? undefined : false })} label="Let agents use this PC" />
          </div>
        )}
        {showPc && own.on === true && (
          <div className="setting">
            <div className="grow"><b>Allowed in every room</b><span>Agents with full access use the PC without asking first.</span></div>
            <button className="btn small quiet" onClick={() => set({ on: undefined })}>Ask me again</button>
          </div>
        )}
        {showPc && own.on !== false && <OffLimits never={own.never ?? []} set={(never) => set({ never: never.length ? never : undefined })} />}
        {showBrowser && (
          <div className="setting">
            <div className="grow"><b>Wolfpack browser</b><span>Agents open pages in it, and you can watch and take over.</span></div>
            <Toggle on={settings.browser !== false} set={(on) => reload.settings({ browser: on })} label="Let agents use the Wolfpack browser" />
          </div>
        )}
      </div>
    </section>
  )
}

// The apps agents stay out of, whatever they are allowed otherwise.
function OffLimits({ never, set }: { never: PcApp[]; set: (n: PcApp[]) => void }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<PcApp[] | null>(null)
  useEffect(() => {
    const what = q.trim()
    if (what.length < 2) return setFound(null)
    let on = true
    const later = setTimeout(() => desk.call('pc:find', what).then((l: PcApp[] | undefined) => on && setFound(l ?? [])).catch(() => on && setFound([])), 180)
    return () => { on = false; clearTimeout(later) }
  }, [q])
  // An app that is not in the Start menu can be named by its file.
  const file = /^[^\\/:*?"<>|]+\.exe$/i.test(q.trim()) ? [{ exe: q.trim().toLowerCase(), name: q.trim().replace(/\.exe$/i, '') }] : []
  const offers = [...(found ?? []), ...file].filter((a, i, all) => !never.some((n) => n.name === a.name) && all.findIndex((x) => x.name === a.name) === i)
  const add = (a: PcApp) => { set([...never, a]); setQ('') }
  return (
    <div className="setting col">
      <div className="grow"><b>Off limits</b><span>Password managers, crypto wallets and Windows' own security windows always are. Add the apps you want to keep to yourself.</span></div>
      <div className="chips offlimits">
        {never.map((a) => <button key={a.name} className="chip on" onClick={() => set(never.filter((n) => n !== a))} aria-label={`Let agents use ${a.name} again`} title="Remove">{a.name}<IconClose /></button>)}
        <input value={q} aria-label="Add an app agents stay out of" placeholder="Add an app" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && offers[0]) add(offers[0]); if (e.key === 'Escape') setQ('') }} />
        {offers.map((a) => <button key={a.name} className="chip" onClick={() => add(a)}>{a.name}</button>)}
        {found && !offers.length && <span className="hint">No other app here is called that.</span>}
      </div>
    </div>
  )
}

function Tools({ q, first, go, say }: { q: string; first?: string; go: (v: View) => void; say: (t: string) => void }) {
  const [states, setStates] = useState<ToolState[]>([])
  const [open, setOpen] = useState<string | null>(first ?? null)
  useEffect(() => {
    desk.call('tools').then((s) => s && setStates(s))
    return desk.on('tools', setStates)
  }, [])
  const state = (id: string) => states.find((s) => s.id === id)
  const ready = states.filter((s) => s.state === 'ready')
  const count = ready.reduce((n, s) => n + s.tools.length, 0)
  return (
    <>
      <BuiltIn q={q} go={go} />
      <div className="toolnote rise" style={{ '--i': 3 } as CSSProperties}>
        <div className="grow">
          <b>{ready.length ? `${ready.length} connected, ${count} tools in every room` : 'Connect a tool once, every agent can use it'}</b>
          <span>Wolfpack runs these open source MCP servers itself and passes their tools to Claude Code and Codex in every room. Nothing to configure per agent.</span>
        </div>
      </div>
      {GROUPS.map((g) => {
        const list = CATALOG.filter((t) => t.group === g && match(q, t.name, t.line, t.repo))
        if (!list.length) return null
        return (
          <section key={g} className="group">
            <h2>{g}</h2>
            <div className="tools">
              {list.map((t, i) => <ToolCard key={t.id} t={t} i={i} s={state(t.id)} first={first === t.id} open={open === t.id} toggle={() => setOpen(open === t.id ? null : t.id)} say={say} />)}
            </div>
          </section>
        )
      })}
    </>
  )
}

function ToolCard({ t, i, s, first, open, toggle, say }: { t: CatalogTool; i: number; s?: ToolState; first?: boolean; open: boolean; toggle: () => void; say: (t: string) => void }) {
  const card = useRef<HTMLDivElement>(null)
  // The one that was come for is in view, with the keyboard on its name.
  useEffect(() => { if (first) { card.current?.scrollIntoView({ block: 'center' }); card.current?.querySelector('button')?.focus({ preventScroll: true }) } }, [first])
  const conf = useApp((x) => x.settings.tools?.[t.id])
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [have, setHave] = useState<Record<string, boolean>>({})
  const [input, setInput] = useState(conf?.input ?? t.input?.default ?? '')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) desk.call('tools:secrets', t.id).then((h) => h && setHave(h)) }, [open, t.id])
  const on = !!conf?.on
  const state = s?.state ?? 'off'
  const needs = (t.secrets?.some((x) => !x.optional) || t.input) && !on

  const save = async (patch: { on?: boolean }) => {
    setBusy(true)
    try {
      const filled = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v.trim()))
      const r: ToolState | undefined = await desk.call('tools:set', t.id, { ...patch, secrets: filled, ...(t.input ? { input } : {}) })
      setSecrets({})
      await reload.settings({})
      if (r?.state === 'ready') say(`${t.name} connected with ${r.tools.length} tools`)
      else if (r?.state === 'error') say(r.error ?? `${t.name} could not start`)
    } catch (e) { say(reason(e)) } finally { setBusy(false) }
  }
  const flip = (next: boolean) => {
    if (next && needs && !open) return toggle()
    save({ on: next })
  }

  return (
    <div ref={card} className={`tool${open ? ' open' : ''} ${state}`} style={{ '--i': i } as CSSProperties}>
      <div className="toolhead">
        <button className="grow toolmain" onClick={toggle}>
          <b>{t.name}</b>
          <span>{t.line}</span>
        </button>
        <span className={`toolstate ${state}`}>
          {state === 'starting' || busy ? <Loader size={10} /> : state === 'ready' ? `${s!.tools.length} tools` : state === 'error' ? 'Needs a look' : ''}
        </span>
        <Toggle on={on} set={flip} label={`Connect ${t.name}`} />
      </div>
      {open && (
        <div className="toolbody">
          {s?.error && <p className="hint warn">{s.error}</p>}
          {t.secrets?.map((x) => (
            <label key={x.id} className="field">
              <span>{x.label}{x.optional ? ' (optional)' : ''}{x.url && <> · <a href={x.url} target="_blank" rel="noreferrer">get one</a></>}</span>
              <input type="password" value={secrets[x.id] ?? ''} placeholder={have[x.id] ? 'Saved. Type to replace' : x.hint ?? ''} onChange={(e) => setSecrets({ ...secrets, [x.id]: e.target.value })} />
            </label>
          ))}
          {t.input && (
            <label className="field">
              <span>{t.input.label}</span>
              <input value={input} placeholder={t.input.placeholder} onChange={(e) => setInput(e.target.value)} />
            </label>
          )}
          {s?.state === 'ready' && s.tools.length > 0 && (
            <div className="toolnames">{s.tools.slice(0, 24).map((x) => <code key={x.name} title={x.description}>{x.name}</code>)}{s.tools.length > 24 && <code>+{s.tools.length - 24}</code>}</div>
          )}
          <div className="row">
            <a className="hint mono" href={`https://github.com/${t.repo}`} target="_blank" rel="noreferrer">github.com/{t.repo}</a>
            <span className="spacer" />
            <button className="btn small" disabled={busy} onClick={() => save({ on: true })}>{on ? 'Save and restart' : 'Connect'}</button>
          </div>
        </div>
      )}
    </div>
  )
}

function Packs({ q, go, say }: { q: string; go: (v: View) => void; say: (t: string) => void }) {
  const packs = useApp((s) => s.packs)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const shown = packs.filter((p) => match(q, p.name, p.line, p.brief))
  const add = async () => {
    setBusy(true)
    try {
      const p: Pack = await desk.call('packs:link', link)
      await reload.packs()
      setLink('')
      say(`Added the ${p.name} pack`)
    } catch (e) { say(reason(e)) } finally { setBusy(false) }
  }
  const importFile = async () => {
    try { const p = await desk.call('packs:import'); if (p) { await reload.packs(); say(`Added the ${p.name} pack`) } } catch (e) { say(reason(e)) }
  }
  const remove = async (p: Pack) => { await desk.call('packs:remove', p.id); await reload.packs(); say(`Removed ${p.name}`) }
  return (
    <>
      <div className="cards">
        {shown.map((p, i) => (
          <div key={p.id} className="card static" style={{ '--i': i } as CSSProperties}>
            <small>{p.source === 'user' ? 'Added by you' : 'Built in'}</small>
            <b>{p.name}</b>
            <span>{p.line}</span>
            <span className="cardfoot">
              <button className="btn small quiet" onClick={() => go({ name: 'new', pack: p.id })}>New room</button>
              <span className="spacer" />
              <button className="iconbtn" title="Share as a file" aria-label="Share" onClick={() => desk.call('packs:export', p.id).then((f: string | null) => f && say('Pack saved'))}><IconShare /></button>
              {p.source === 'user' && <Sure className="iconbtn" label="Remove" act={() => remove(p)}>{(sure) => (sure ? 'Click again to remove' : <IconClose />)}</Sure>}
            </span>
          </div>
        ))}
      </div>
      <section className="group">
        <h2>Add a pack<span className="quiet">from a link someone shared, or a file</span></h2>
        <div className="row">
          <label className="search grow"><input value={link} aria-label="Link to a pack" onChange={(e) => setLink(e.target.value)} placeholder="https://gist.github.com/… or a raw GitHub file" onKeyDown={(e) => e.key === 'Enter' && link.trim() && !busy && add()} /></label>
          <button className="btn small" disabled={!link || busy} onClick={add}>{busy ? <Loader size={10} /> : 'Add'}</button>
          <button className="btn small quiet" onClick={importFile}>From a file</button>
        </div>
        <p className="hint">A pack is a small JSON file: a name, a brief for the crew, a few ideas and optional checks. Share yours as a gist.</p>
      </section>
    </>
  )
}

// Two kinds: agent skills, which the crew finds and an agent uses by itself, and what a room did
// well, kept to be started again.
function Skills({ q, installed, go, say }: { q: string; installed: InstalledSkill[]; go: (v: View) => void; say: (t: string) => void }) {
  const skills = useApp((s) => s.skills)
  const installing = useInstalling()
  const [what, setWhat] = useState('')
  const [reading, setReading] = useState<InstalledSkill | null>(null)
  const [where, setWhere] = useState<Place>('everywhere')
  const there = installed.filter((s) => match(q, s.name, s.about, s.source?.repo))
  const use = (command: string) => go({ name: 'new', text: `${command} ` })
  const remove = async (s: InstalledSkill) => { try { if (await desk.call('skill:uninstall', s.dirs)) say(`Removed ${s.name}`) } catch (e) { say(reason(e)) } }
  const shown = useMemo(() => skills.filter((s) => match(q, s.name, s.brief, ...s.steps)), [skills, q])
  const importOne = async () => {
    try { const s = await desk.call('skills:import'); if (s) say(`Added ${s.name}`) } catch (e) { say(reason(e)) }
  }
  return (
    <>
      <section className="group">
        <h2>Find new ones</h2>
        <form className="row skillfind" onSubmit={(e) => { e.preventDefault(); if (needsIn(what).length) go({ name: 'new', text: `/skills ${what.trim()}`, send: true }) }}>
          <label className="search grow"><IconSearch /><input value={what} aria-label="What the skills are for" onChange={(e) => setWhat(e.target.value)} placeholder="What for? SEO audits, PDF forms, Playwright tests" /></label>
          <button className="btn small" disabled={!needsIn(what).length}>Send the crew</button>
        </form>
        <p className="hint">The Skill researcher takes these words to skill directories, GitHub and the web, checks what your agents bring back and shows you the best for each. A new room opens for it.</p>
      </section>
      <section className="group">
        <h2>Installed for your agents<span className="quiet">in every room</span></h2>
        {!installed.length && <p className="hint">None yet. Skills you install from a search are listed here, and so are those already in your home folder.</p>}
        {installed.length > 0 && !there.length && <p className="hint">Nothing matches. Try another word.</p>}
        {there.length > 0 && (
          <div className="settings">
            {there.map((s) => (
              <div key={s.dirs[0]} className="setting">
                <div className="grow"><b>{s.name}</b><span className="skillline" title={s.about}>{s.about}</span>{s.source && <a className="skillrepo" href={s.source.url} target="_blank" rel="noreferrer">{s.source.repo}</a>}</div>
                <button className="btn small quiet" onClick={() => use(s.command)} aria-label={`Use ${s.name}`}>Use it</button>
                {s.source ? <button className="btn small quiet" onClick={() => setReading(s)} aria-label={`Read ${s.name}`}>Read</button> : <button className="btn small quiet" onClick={() => desk.call('reveal', s.dirs[0])} aria-label={`Open the folder of ${s.name}`}>Open folder</button>}
                {s.source && <Sure className="iconbtn" label={`Remove ${s.name}`} act={() => remove(s)}>{(sure) => (sure ? 'Click again to remove' : <IconClose />)}</Sure>}
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="group">
        <h2>Saved from your rooms</h2>
        {!skills.length && <p className="hint">When a room goes well, open its menu and choose Save as skill. Wolfpack keeps the brief and the steps that worked, ready to start again with /.</p>}
        <div className="cards">
          {shown.map((s, i) => (
            <div key={s.id} className="card static" style={{ '--i': i } as CSSProperties}>
              <small>{s.steps.length} step{s.steps.length === 1 ? '' : 's'}</small>
              <b>{s.name}</b>
              <span>{s.brief.slice(0, 120)}</span>
              <span className="cardfoot">
                <button className="btn small quiet" onClick={() => go({ name: 'new', skill: s })}>Use</button>
                <span className="spacer" />
                <button className="iconbtn" title="Share as a file" aria-label="Share" onClick={() => desk.call('skills:export', s.id).then((f: string | null) => f && say('Skill saved'))}><IconShare /></button>
                <Sure className="iconbtn" label="Delete" act={() => desk.call('skills:remove', s.id)}>{(sure) => (sure ? 'Click again to delete' : <IconClose />)}</Sure>
              </span>
            </div>
          ))}
        </div>
        <div className="row"><button className="btn small quiet" onClick={importOne}>Import a skill file</button></div>
      </section>
      {reading?.source && <SkillSheet id={reading.source.id} name={reading.name} installed={installed} installing={installing} where={where} setWhere={setWhere} use={use} close={() => setReading(null)} />}
    </>
  )
}
