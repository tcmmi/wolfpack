import { useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { ageOf } from '../../shared/limits'
import { TOOLS } from '../../shared/makers'
import { logoOf } from '../../shared/logos'
import type { AgentInfo } from '../../shared/types'
import { menuPoint } from '../ui/Access'
import { Emblem } from '../ui/Emblem'
import { LocalSetupBox } from '../ui/Local'
import { modelName } from '../ui/ModelPicker'
import { when } from '../ui/PlanLimits'
import { Loader, Mark, Meter } from '../ui/bits'
import { IconClose, IconMore, IconPlus, IconReload } from '../ui/icons'
import { APIS } from '../lib/apis'
import { backIn, desk, money, reason, reload, useApp } from '../lib/desk'
import { useNow } from '../lib/now'
import { useModal } from '../lib/modal'
import { namesOf, OTHERS, planOf, sections, standing, tightest, type Now } from '../lib/seats'
import type { Tell } from '../lib/toast'
import { isLive, useSignIns } from './Accounts'
import { AddAgent, type Adding } from './AddAgent'
import { AgentMenu, type Spot } from './AgentMenu'
import { AgentSheet, useEscape } from './AgentSheet'
import { ApiSheet } from './Connect'
import type { View } from '../App'

type Open = { sheet: 'agent'; id: string; renaming?: boolean } | { sheet: 'add'; start?: Adding } | { sheet: 'api' } | { sheet: 'local' } | null
// A card's ways to its menu: a right click on it, and the button in its corner.
type Actions = { on: boolean; context: (e: MouseEvent<HTMLElement>) => void; button: (b: HTMLButtonElement) => void }

// The page is a tray: one frame for each kind of agent, and a compartment for each one. A
// compartment says first whose it is and which account, then its plan and login, then in words
// what keeps the agent from working, if anything does.
export function Agents({ add, id, go, say }: { add?: boolean; id?: string; go: (v: View) => void; say: Tell }) {
  const agents = useApp((s) => s.agents)
  const settings = useApp((s) => s.settings)
  const limits = useApp((s) => s.limits)
  const ledger = useApp((s) => s.ledger)
  const rooms = useApp((s) => s.rooms)
  const signins = useSignIns()
  const [open, setOpen] = useState<Open>(null)
  const [menu, setMenu] = useState<Spot | null>(null)
  const [busy, setBusy] = useState(false)
  // Arriving from the crew menu to add someone, or from elsewhere on one agent.
  useEffect(() => { if (add) setOpen({ sheet: 'add' }); else if (id) setOpen({ sheet: 'agent', id }) }, [add, id])

  // While anyone is out on a limit, the seats count down to when they are back.
  const at = useNow(1000, Object.values(ledger?.spent ?? {}).some((s) => s.until > Date.now()))
  const now: Now = { settings, limits, spent: ledger?.spent, today: ledger?.today, at }
  const page = useMemo(() => sections(agents, settings), [agents, settings])
  const working = useMemo(() => new Set(rooms.flatMap((r) => r.working ?? [])), [rooms])
  const atWork = (a: AgentInfo) => working.has(a.id) || !!a.also?.some((x) => working.has(x))
  const check = async () => {
    setBusy(true)
    const failed = (await Promise.allSettled([reload.agents(), desk.call('tools:check'), desk.call('limits:refresh')])).find((r) => r.status === 'rejected')
    setBusy(false)
    say(failed ? reason(failed.reason) : 'Checked again')
  }
  const show = (a: AgentInfo) => setOpen({ sheet: 'agent', id: a.id })
  const adding = (start?: Adding) => setOpen({ sheet: 'add', start })
  // Sign in and Install on a compartment go straight to that step. A command of the person's own
  // is not among the tools to add, so its sheet says what to do.
  const act = (a: AgentInfo) => (settings.connectors?.some((c) => c.id === a.id) ? show(a) : adding({ tool: a.kin ?? a.id, account: a.kin ? a.id : undefined, auto: true }))
  const actions = (a: AgentInfo): Actions => ({
    on: menu?.id === a.id,
    context: (e) => { e.preventDefault(); setMenu({ id: a.id, ...menuPoint(e), from: e.currentTarget.querySelector<HTMLElement>('.cover')! }) },
    button: (b) => { const r = b.getBoundingClientRect(); setMenu({ id: a.id, x: r.right, y: r.bottom + 4, end: true, from: b }) },
  })

  return (
    <div className="page agentspage">
      <header className="pagehead row">
        <div className="grow">
          <h1>Agents</h1>
          <p>Who can work in your rooms: subscriptions, API keys and models on this computer.</p>
        </div>
        <button className="iconbtn" onClick={check} disabled={busy} aria-label="Check again" title="Check again">{busy ? <Loader size={12} /> : <IconReload />}</button>
      </header>

      <section className="trayset" aria-labelledby="tray-subs">
        <header>
          <h2 id="tray-subs">Subscriptions{!page.subs.length && <span>Sign in with a plan you already have</span>}</h2>
          {page.subs.length > 0 && <button className="btn small addaccount" onClick={() => adding()}><IconPlus />Add account</button>}
        </header>
        <div className="tray large">
          <div className="seats">
            {page.subs.map((a) => (
              <Seat key={a.id} a={a} now={now} names={namesOf(a, agents, settings.connectors)} working={atWork(a)} signing={isLive(signins[a.id])} twin={agents.some((x) => x.cloud === a.id)}
                open={() => show(a)} act={() => act(a)} menu={actions(a)} />
            ))}
            {!page.subs.length && page.offered.map((a) => <Offer key={a.id} a={a} open={() => adding({ tool: a.id })} />)}
            {!page.subs.length && (
              <AddSeat title="Another tool" line={`${OTHERS.map((o) => o.name).join(', ')}, or a command of your own.`} open={() => adding({ other: true })} plain
                marks={OTHERS.map((o) => ({ mark: logoOf({ kind: 'cli', command: o.command }), name: o.name }))} />
            )}
          </div>
        </div>
      </section>

      <section className="trayset" aria-labelledby="tray-apis">
        <header>
          <h2 id="tray-apis">API keys<span>Paid per token</span></h2>
          {page.apis.length > 0 && <button className="btn small quiet addapi" onClick={() => setOpen({ sheet: 'api' })}><IconPlus />Add an API</button>}
        </header>
        <div className="tray">
          <div className="seats">
            {page.apis.map((a) => {
              const s = standing(a, now)
              const model = settings.models[a.id] || a.model
              const cost = ledger?.week[a.id]?.cost ?? 0
              return (
                <Key key={a.id} a={a} open={() => show(a)} menu={actions(a)} tone={s.tone} working={atWork(a)} off={s.is === 'off'}
                  model={model ? modelName(model) : 'Default model'} week={cost > 0 ? money(cost) : ''}
                  state={s.is === 'limit' ? `Limit reached, back at ${when(s.until!)} · back in ${backIn(s.until!, at)}` : s.word} />
              )
            })}
            {!page.apis.length && <AddSeat title="Add an API" line="A key from Anthropic, OpenAI, Google, xAI, OpenRouter and others, or a server you run." open={() => setOpen({ sheet: 'api' })}
              marks={APIS.filter((p) => p.agent).map((p) => ({ mark: p.mark, name: p.maker }))} />}
          </div>
        </div>
      </section>

      <section className="trayset" aria-labelledby="tray-local">
        <h2 id="tray-local">On this computer</h2>
        <div className="tray">
          <div className="seats">
            {page.local.map((a) => {
              const s = standing(a, now)
              const count = a.models?.length ?? 0
              return (
                <Slim key={a.id} a={a} open={() => show(a)} menu={actions(a)} tone={s.tone} working={atWork(a)} line={s.word || (a.model ? modelName(a.model) : 'No model picked')}
                  left={a.ready && count > 1 ? <><b>{count}</b><span>models</span></> : null} />
              )
            })}
            {!page.local.length && (
              <div className="seat slim lone">
                <p className="detail grow">No local model server was found. Ollama, LM Studio and llama.cpp run models on this computer, free and private.</p>
                <button className="btn small quiet" onClick={() => setOpen({ sheet: 'local' })}>Set up</button>
              </div>
            )}
          </div>
        </div>
      </section>

      {menu && <AgentMenu key={menu.id + menu.x + menu.y} spot={menu} now={now} close={() => setMenu(null)} go={go} say={say}
        details={(a, renaming) => setOpen({ sheet: 'agent', id: a.id, renaming })} add={(tool) => adding({ tool })} act={act} />}
      {open?.sheet === 'agent' && <AgentSheet key={open.id} id={open.id} renaming={open.renaming} close={() => setOpen(null)} add={(tool) => adding({ tool })} say={say} />}
      {open?.sheet === 'add' && <AddAgent start={open.start} close={() => setOpen(null)} show={(id) => setOpen({ sheet: 'agent', id })} go={go} say={say} />}
      {open?.sheet === 'api' && <ApiSheet close={() => setOpen(null)} say={say} />}
      {open?.sheet === 'local' && <LocalSheet close={() => setOpen(null)} say={say} />}
    </div>
  )
}

// One subscription. The heading holds the button that opens its sheet and covers the whole
// compartment; a button of its own, such as Sign in, stands above that.
function Seat({ a, now, names, working, signing, twin, open, act, menu }: { a: AgentInfo; now: Now; names: ReturnType<typeof namesOf>; working: boolean; signing: boolean; twin: boolean; open: () => void; act: () => void; menu: Actions }) {
  const uid = useId()
  const [hot, setHot] = useState(false)
  const s = standing(a, now)
  const l = now.limits[a.id]
  const windows = tightest(l)
  const budget = now.settings.budgets[a.id] ?? 0
  // A tool that cannot say its plan now may still have said it before.
  const said = ['ready', 'limit', 'budget'].includes(s.is) ? planOf(a, now) : l?.plan ?? a.account?.plan
  // A tool and the cloud that shares its sign in are one login in two places, so each card says where it works.
  const place = a.cloud ? 'In Devin’s cloud, pull requests back' : twin ? 'On this PC' : ''
  const plan = place ? [said && said !== 'Ready' ? said : '', place].filter(Boolean).join(' · ') : said
  const more = s.is === 'limit' ? `back at ${when(s.until!)}, back in ${backIn(s.until!, now.at)}`
    : s.is === 'budget' ? `${money(now.today?.[a.id]?.cost ?? 0)} of ${money(budget)} today`
    : s.is === 'broken' ? 'install it again, then check again' : ''
  const state = signing ? 'Waiting for you in the browser' : [s.word, more].filter(Boolean).join(', ')
  return (
    <article className={`seat${s.is === 'off' ? ' off' : ''}`} aria-labelledby={uid} onContextMenu={menu.context}
      onPointerEnter={() => setHot(true)} onPointerLeave={() => setHot(false)} onFocus={() => setHot(true)} onBlur={() => setHot(false)}>
      <Emblem seed={a.mark} alphabet={a.alphabet} awake={hot || working} />
      <h3 id={uid}>
        <button className="cover" onClick={open} aria-describedby={`${uid}-is`}>
          <span className="by">{names.maker}</span>
          <span className="product">{names.product}{names.own && <> <i className="own">{names.own}</i></>}</span>
        </button>
      </h3>
      <div className="standing" id={`${uid}-is`}>
        {(plan || a.account?.email) && <p className="seatplan">{plan && <b>{plan}</b>} {a.account?.email && <span title={a.account.email}>{a.account.email}</span>}</p>}
        {state ? <p className={`detail${!signing && s.tone ? ` ${s.tone}` : ''}`}>{state}</p>
          : working && <p className="detail atwork"><Loader size={11} />Working</p>}
      </div>
      {s.act ? <button className="btn small quiet" onClick={act}>{signing ? 'Continue' : s.act === 'signin' ? 'Sign in' : 'Install'}</button>
        : windows.length > 0 && (
          <div className="meters">
            {windows.map((w) => {
              const left = Math.max(0, 1 - w.used)
              const old = ageOf(w, l!.at) === 'old'
              return (
                <div key={w.id} className={`limitrow${left < 0.15 ? ' low' : ''}${old ? ' stale' : ''}`}>
                  <span title={old ? `${w.label}, read ${when(w.at ?? l!.at)}` : w.label}>{w.label}</span>
                  <Meter value={left} cells={24} tone={left < 0.15 ? 'warn' : undefined} />
                  <b>{Math.round(left * 100)}% left</b>
                </div>
              )
            })}
          </div>
        )}
      <More name={names.own ? `${names.product}, ${names.own}` : names.product} menu={menu} />
    </article>
  )
}

// What the right click offers, for those who would rather press something.
function More({ name, menu }: { name: string; menu: Actions }) {
  // A press on it while its own menu is open closes that menu, as a press anywhere outside does.
  const was = useRef(false)
  return (
    <button type="button" className="iconbtn seatmore" aria-label={`Actions for ${name}`} title="More actions" aria-haspopup="menu" aria-expanded={menu.on}
      onPointerDown={() => { was.current = menu.on }} onClick={(e) => { if (!was.current || !e.detail) menu.button(e.currentTarget); was.current = false }}><IconMore /></button>
  )
}

// A tool nobody has connected yet, standing in the tray while there are no subscriptions at all.
function Offer({ a, open }: { a: AgentInfo; open: () => void }) {
  const uid = useId()
  const [hot, setHot] = useState(false)
  const plan = TOOLS[a.id]?.plan
  return (
    <article className="seat offer" aria-labelledby={uid} onPointerEnter={() => setHot(true)} onPointerLeave={() => setHot(false)} onFocus={() => setHot(true)} onBlur={() => setHot(false)}>
      <Emblem seed={a.mark} alphabet={a.alphabet} awake={hot} />
      <h3 id={uid}>
        <button className="cover" onClick={open} aria-describedby={`${uid}-is`}>
          <span className="by">{a.maker}</span>
          <span className="headline">{a.name}</span>
        </button>
      </h3>
      <p className="detail" id={`${uid}-is`}>{plan ? `Runs on ${plan}.` : 'Runs on your own login.'}</p>
      <span className="btn small quiet" aria-hidden="true">Set up</span>
    </article>
  )
}

// An API with a key, or a local server: its mark, its name, the model it answers with or what is
// the matter, and one number at the right where there is one.
function Slim({ a, line, tone, working, left, open, menu }: { a: AgentInfo; line: string; tone?: string; working: boolean; left: ReactNode; open: () => void; menu: Actions }) {
  const uid = useId()
  return (
    <article className={`seat slim${tone === 'off' ? ' off' : ''}`} aria-labelledby={uid} onContextMenu={menu.context}>
      <Mark seed={a.mark} size={20} active={working} />
      <div className="grow">
        <h3 id={uid}><button className="cover" onClick={open} aria-describedby={`${uid}-is`}>{a.name}</button></h3>
        <p className={`detail${tone ? ` ${tone}` : ''}`} id={`${uid}-is`}>{working ? 'Working' : line}</p>
      </div>
      {left && <p className="left">{left}</p>}
      <More name={a.name} menu={menu} />
    </article>
  )
}

// An API with a key: laid out like a subscription, the name, then the model and
// what it cost this week where a plan and its windows would stand.
function Key({ a, model, week, state, tone, working, off, open, menu }: { a: AgentInfo; model: string; week: string; state: string; tone?: string; working: boolean; off: boolean; open: () => void; menu: Actions }) {
  const uid = useId()
  return (
    <article className={`seat key${off ? ' off' : ''}`} aria-labelledby={uid} onContextMenu={menu.context}>
      <h3 id={uid}>
        <button className="cover" onClick={open} aria-describedby={`${uid}-is`}>
          <span className="product">{a.name}</span>
        </button>
      </h3>
      <div className="standing" id={`${uid}-is`}>
        <p className="seatplan"><b>{model}</b>{week && <span>{week} this week</span>}</p>
        {working ? <p className="detail atwork"><Loader size={11} />Working</p> : state && <p className={`detail${tone ? ` ${tone}` : ''}`}>{state}</p>}
      </div>
      <More name={a.name} menu={menu} />
    </article>
  )
}

// The last compartment of a tray fills what is left of its row and adds another one.
function AddSeat({ title, line, marks, plain, open }: { title: string; line: string; marks: { mark: string; name: string }[]; plain?: boolean; open: () => void }) {
  const uid = useId()
  return (
    <div className="seat addseat">
      {!plain && <span className="addmark" aria-hidden="true"><IconPlus /></span>}
      <div className="grow">
        <button className="cover" onClick={open} aria-describedby={uid}><span className="headline">{title}</span></button>
        <p className="detail" id={uid}>{line}</p>
      </div>
      {marks.length > 0 && <p className="marks" aria-hidden="true">{marks.map((m) => <span key={m.name} title={m.name}><Mark seed={m.mark} size={18} /></span>)}</p>}
    </div>
  )
}

// With no local server found: the three that Wolfpack knows, and how to get each.
function LocalSheet({ close, say }: { close: () => void; say: (t: string) => void }) {
  useModal()
  const box = useEscape(close)
  const local = useApp((s) => s.agents).filter((a) => a.via === 'local')
  return (
    <div className="scrim center" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} className="sheetcard agentsheet" role="dialog" aria-modal="true" aria-labelledby="local-title">
        <header>
          <div className="grow">
            <h2 id="local-title">Models on this computer</h2>
            <p className="by">Free and private. Nothing leaves the machine.</p>
          </div>
          <button className="iconbtn" onClick={close} aria-label="Close"><IconClose /></button>
        </header>
        {local.map((a) => (
          <section key={a.id}>
            <h3 className="row"><Mark seed={a.mark} size={18} />{a.name}</h3>
            {a.setup && (a.ready ? <p className="detail">{a.name} is running{a.model ? ` with ${modelName(a.model)}` : ''}.</p> : <LocalSetupBox a={a} say={say} />)}
          </section>
        ))}
      </div>
    </div>
  )
}
