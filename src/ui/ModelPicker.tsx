import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { AgentInfo } from '../../shared/types'
import { Mark } from './bits'
import { Levels, useLevel } from './Thinking'
import { IconBack, IconCheck, IconChevron } from './icons'
import { desk, reload, unavailable, useApp } from '../lib/desk'
import { useNow } from '../lib/now'
import { levelName } from '../lib/levels'
import { modelName, nameIn, type Offered } from '../lib/modelnames'
import { useNews } from '../lib/news'

export { modelName }

// An agent's models with the names its tool gives them, asked once while the app runs.
const lists = new Map<string, Promise<Offered[]>>()
desk.on('models:new', () => lists.clear())
// Paid models allowed for an agent or no longer: its list is another one now.
desk.on('settings', () => lists.clear())
export function listOf(a: Pick<AgentInfo, 'id'>) {
  if (!lists.has(a.id)) {
    // A lookup that failed or came back empty is tried again the next time the list opens.
    const forget = () => { lists.delete(a.id); return [] as Offered[] }
    lists.set(a.id, desk.call('agents:models', a.id).then((r: unknown) => (Array.isArray(r) && r.length ? (r as Offered[]) : forget()), forget))
  }
  return lists.get(a.id)!
}

// What a model of an agent is called, its tool's own name once the list is in.
export function useModelName(a: Pick<AgentInfo, 'id'>, id: string) {
  const [list, setList] = useState<Offered[] | null>(null)
  useEffect(() => { let on = true; if (id) listOf(a).then((l) => on && setList(l)); return () => { on = false } }, [a.id, id])
  return nameIn(list, id)
}

// The crew menu: who is in the room, and beside each one the model it uses. The model opens that
// agent's list in place; picking one slides back. The same setting as on the Agents page.
// The first in the crew is the main agent; Make main moves another one to the front.
// With a single usable agent there is nobody to choose, so the menu opens on its models and a pick
// closes it: two clicks instead of three. The agent sits greyed in the corner and still opens the list.
export function CrewMenu({ listed, crew, toggle, promote, footer, close, deep }: { listed: AgentInfo[]; crew: string[]; toggle: (id: string) => void; promote: (id: string) => void; footer: ReactNode; close: () => void; deep?: (level: string) => void }) {
  const models = useApp((s) => s.settings.models)
  const spent = useApp((s) => s.ledger?.spent)
  // While anyone is out on a limit, the menu's rows count down to when they are back.
  const tick = useNow(1000, listed.some((a) => (spent?.[a.id]?.until ?? 0) > Date.now()))
  const [at, setAt] = useState<AgentInfo | null>(null)
  const [came, setCame] = useState(false)
  const [all, setAll] = useState(false)
  const open = (a: AgentInfo) => { setCame(true); setAt(a) }
  const back = () => setAt(null)
  const usable = listed.filter((a) => !unavailable(a, undefined, tick))
  const only = !all && usable.length === 1 && crew.includes(usable[0].id) ? usable[0] : null
  return (
    <Fit>
      {only ? (
        <div key="only"><Choices a={only} value={models[only.id] ?? ''} back={close} alone={() => { setCame(true); setAll(true) }} deep={deep} /></div>
      ) : at ? (
        <div key={at.id} className="slide in"><Choices a={at} value={models[at.id] ?? ''} back={back} deep={deep} /></div>
      ) : (
        <div key="crew" className={`slide${came ? ' returning' : ''}`}>
          {listed.map((a) => {
            const on = crew.includes(a.id)
            const why = unavailable(a, undefined, tick)
            const live = (spent?.[a.id]?.until ?? 0) > tick
            return (
              <div key={a.id} className={`crewrow${on ? ' checked' : ''}${why ? ' off' : ''}`}>
                <button className={`item${on ? ' checked' : ''}`} role="menuitemcheckbox" aria-checked={on} onClick={() => toggle(a.id)}>
                  <Mark seed={a.mark} size={14} />
                  <span className="grow"><b className="crewname"><span>{a.name}</span>{on && crew.length > 1 && (crew[0] === a.id
                    ? <em className="maintag">Main</em>
                    : !why && <em className="maintag make" role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); promote(a.id) }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); promote(a.id) } }}>Make main</em>)}</b><span className={live ? 'liveback' : undefined}>{why ?? a.good}</span></span>
                  <i className="check" />
                </button>
                {on && !why && (
                  <button className="modelchip" onClick={() => open(a)} title={`Model and thinking level for ${a.short}`}>
                    <ChipLabel a={a} model={models[a.id] ?? ''} /><IconChevron />
                  </button>
                )}
              </div>
            )
          })}
          {footer}
        </div>
      )}
    </Fit>
  )
}

// Animates its height to whatever it holds, so the menu grows and shrinks instead of jumping.
function Fit({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [h, setH] = useState<number | undefined>(undefined)
  useLayoutEffect(() => {
    const el = inner.current!
    const ro = new ResizeObserver(() => setH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return <div className="fit" style={{ height: h }}><div ref={inner}>{children}</div></div>
}

// An agent's models, and under them its thinking level: the same setting as the tool's own effort.
function Choices({ a, value, back, alone, deep }: { a: AgentInfo; value: string; back: () => void; alone?: () => void; deep?: (level: string) => void }) {
  const models = useApp((s) => s.settings.models)
  const { levels, now, set } = useLevel(a, value)
  const news = useNews()
  const [list, setList] = useState<Offered[] | null>(null)
  const [find, setFind] = useState('')
  const [other, setOther] = useState(false)
  useEffect(() => { let on = true; listOf(a).then((l) => on && setList(l)); return () => { on = false } }, [a])
  const pick = (m: string) => { reload.settings({ models: { ...models, [a.id]: m } }); back() }
  const name = (m: string) => nameIn(list, m)
  const ids = (list ?? []).map((m) => m.id)
  const shown = ids.filter((m) => !find || m.toLowerCase().includes(find.toLowerCase()) || name(m).toLowerCase().includes(find.toLowerCase()))
  const fallback = a.via === 'cli' ? 'as set up in the tool' : a.model ? `now ${name(a.model)}` : 'picked for you'
  const row = (m: string) => (
    <button key={m} role="menuitemradio" aria-checked={value === m} className={`item modelrow${value === m ? ' on' : ''}`} onClick={() => pick(m)}>
      <span className="grow">{name(m)}</span>{news.some((n) => n.agent === (a.kin ?? a.id) && n.id === m) && <em className="maintag">New</em>}{name(m) !== m && <code>{m}</code>}{value === m && <IconCheck />}
    </button>
  )
  return (
    <div className="modelset" style={{ '--levels': levels.length && levels.length + 1 } as CSSProperties}>
      {alone ? (
        <div className="modelhead alone">
          <b>Model</b>
          <button role="menuitem" className="soleagent" onClick={alone} title={`${a.name} is the only agent set up. Open the agent list`}><Mark seed={a.mark} size={12} />{a.short}</button>
        </div>
      ) : (
        <button role="menuitem" className="modelhead" onClick={back}><IconBack /><Mark seed={a.mark} size={12} /><b>{a.short}</b><span>model</span></button>
      )}
      {(list?.length ?? 0) > 12 && <input className="modelfind" placeholder={`Find among ${list!.length}`} value={find} onChange={(e) => setFind(e.target.value)} autoFocus />}
      <div className="modellist">
        <button role="menuitemradio" aria-checked={!value} className={`item modelrow${!value ? ' on' : ''}`} onClick={() => pick('')}>
          <span className="grow">Default</span><span className="modelnow">{fallback}</span>{!value && <IconCheck />}
        </button>
        {list === null && <div className="menunote">Looking up models</div>}
        {shown.slice(0, 80).map(row)}
        {value && list && !ids.includes(value) && row(value)}
      </div>
      {other ? (
        <input className="modelfind" autoFocus placeholder="Model id, then Enter" onKeyDown={(e) => { const v = e.currentTarget.value.trim(); if (e.key === 'Enter' && v) pick(v) }} />
      ) : (
        <button role="menuitem" className="item modelrow quiet" onClick={() => setOther(true)}><span className="grow">Another model by name</span></button>
      )}
      {levels.length > 0 && (
        <>
          <div className="levelhead">Thinking level</div>
          <Levels a={a} levels={levels} now={now} pick={(v) => { if (v === now) return; set(v); deep?.(v) }} />
        </>
      )}
    </div>
  )
}

// What the crew row shows beside an agent: its model, and its thinking level when one is picked.
function ChipLabel({ a, model }: { a: AgentInfo; model: string }) {
  const { now } = useLevel(a, model)
  const name = useModelName(a, model)
  return <><span className="chipmodel">{model ? name : now ? 'Default' : 'Default model'}</span>{now && <span className="chiplevel">{levelName(now)}</span>}</>
}
