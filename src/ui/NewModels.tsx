import { useEffect, useState } from 'react'
import type { AgentInfo, ModelNews } from '../../shared/types'
import { desk, reload, useApp } from '../lib/desk'
import { useNews } from '../lib/news'
import { Mark } from './bits'
import { modelName } from './ModelPicker'
import { IconCheck, IconClose } from './icons'

const key = (n: ModelNews) => `${n.agent} ${n.id}`
const day = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
// Whether what is picked for an agent comes to this model already.
const leads = (n: ModelNews, pick = '') => pick === n.id || !!n.as?.includes(pick)

// Models that turned up for the agents here, in the corner until the card is closed. It takes
// neither the keyboard nor the room, since it can come up in the middle of a sentence.
export function NewModels() {
  const news = useNews()
  const agents = useApp((s) => s.agents)
  const { models, disabled } = useApp((s) => s.settings)
  // Rows something was done with stay until the card is closed, and what was picked before, by row.
  const [kept, setKept] = useState<string[]>([])
  const [before, setBefore] = useState<Record<string, Record<string, string>>>({})
  const [over, setOver] = useState(false)
  const rows = news.flatMap((n) => {
    const mine = agents.filter((a) => (a.kin ?? a.id) === n.agent && a.ready && !disabled.includes(a.id))
    return mine.length && (!n.told || kept.includes(key(n))) ? [{ n, mine }] : []
  })
  const told = (list: ModelNews[]) => { void desk.call('models:told', list.map(({ agent, id }) => ({ agent, id }))) }
  const close = () => { told(rows.map((r) => r.n)); setKept([]); setBefore({}) }

  // The first login decides, and the others that were on the same model go along with it.
  const use = (n: ModelNews, mine: AgentInfo[]) => {
    const was = models[mine[0].id] ?? ''
    const along = mine.filter((a) => (models[a.id] ?? '') === was).map((a) => a.id)
    setKept((k) => [...k, key(n)])
    setBefore((b) => ({ ...b, [key(n)]: Object.fromEntries(along.map((id) => [id, was])) }))
    void reload.settings({ models: { ...models, ...Object.fromEntries(along.map((id) => [id, n.id])) } })
    told([n])
  }
  const undo = (n: ModelNews) => {
    void reload.settings({ models: { ...models, ...before[key(n)] } })
    setBefore(({ [key(n)]: _gone, ...rest }) => rest)
  }
  // Nothing left to decide: it goes by itself, unless the pointer rests on it.
  const done = rows.length > 0 && rows.every(({ n }) => before[key(n)])
  useEffect(() => {
    if (!done || over) return
    const t = setTimeout(close, 6000)
    return () => clearTimeout(t)
  }, [done, over])

  if (!rows.length) return null
  return (
    <section className="newmodels" role="status" aria-label="New models" onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <header><b>{rows.length > 1 ? `${rows.length} new models` : 'New model'}</b><button className="iconbtn" onClick={close} aria-label="Close" title="Close"><IconClose /></button></header>
      <ul>
        {rows.map(({ n, mine }) => {
          const a = mine[0], used = !!before[key(n)], on = !used && leads(n, models[a.id])
          return (
            <li key={key(n)}>
              <Mark seed={a.mark} size={18} />
              <div className="grow">
                <b title={n.id}>{n.name ?? modelName(n.id)}{n.free && <em className="maintag">Free</em>}</b>
                <span>{used ? `${a.short} answers with it from your next message.` : `${a.short} · ${n.says ?? (n.released ? `came out on ${day(n.released)}` : n.id)}`}</span>
              </div>
              {on ? <span className="innow"><IconCheck />In use</span>
                : <button className={`btn small${used || rows.length > 1 ? ' quiet' : ''}`} onClick={() => (used ? undo(n) : use(n, mine))}>{used ? 'Undo' : 'Use it'}</button>}
            </li>
          )
        })}
      </ul>
      {rows.some(({ n }) => n.free) && <p>Some free models learn from the prompts sent to them.</p>}
    </section>
  )
}
