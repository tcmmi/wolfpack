import { useEffect, useState, type CSSProperties } from 'react'
import { standing } from '../../shared/needs'
import type { Waiting } from '../../shared/types'
import { agentOf, desk, short, useApp, type Access } from '../lib/desk'
import { CmdToAllow } from '../ui/Cmd'
import { QuestionCard } from '../ui/Question'
import type { View } from '../App'

// One place for everything that waits on you: decisions and commands from every room, answered
// here or in their room.
export function WaitingPage({ go, access }: { go: (v: View) => void; access: Access }) {
  const rooms = useApp((s) => s.rooms)
  const agents = useApp((s) => s.agents)
  const [list, setList] = useState<Waiting[] | null>(null)
  const load = () => desk.call('inbox').then((l: Waiting[] | null) => setList(l ?? []), () => setList([]))
  useEffect(() => { load() }, [rooms])
  // An answered row leaves at once, so it cannot be answered twice while the room catches up.
  const answered = (room: string, key: string) => setList((l) => (l ?? []).map((w) => (w.room === room ? { ...w, items: w.items.filter((it) => (it.kind === 'decide' ? it.ref : it.id) !== key) } : w)).filter((w) => w.items.length))
  const act = (room: string, key: string, call: Promise<unknown>) => { answered(room, key); call.catch(() => {}).finally(load) }
  const where = (q: { group?: string; n?: number; of?: number }) => { const at = standing(q); return at && at[0].toUpperCase() + at.slice(1) }
  // Every question still open of those asked together, left to the agent in one go.
  const rest = (w: Waiting, group?: string) => {
    const open = w.items.flatMap((x) => (x.kind === 'decide' && group && x.group === group ? [x] : []))
    if (open.length < 2) return undefined
    return {
      words: `Let ${agentOf(open[0].who!, agents).short} choose ${open.length === open[0].of ? `all ${open.length}` : 'the rest'}`,
      all: () => open.forEach((x) => act(w.room, x.ref, desk.call('room:decide', w.room, x.ref, -1, access))),
    }
  }
  return (
    <div className="page">
      <div className="pagebody">
        <header className="pagehead rise">
          <h1>Needs you</h1>
          <p>Questions from your agents, decisions and commands waiting across your rooms. Answer here, or open the room to see the work around it.</p>
        </header>
        {list && !list.length && <p className="hint rise">Nothing is waiting. Rooms that need you show up here and in the sidebar.</p>}
        {(list ?? []).map((w, i) => (
          <section key={w.room} className="group rise" style={{ '--i': i + 1 } as CSSProperties}>
            <h2>{w.name}<button className="btn small quiet" onClick={() => go({ name: 'room', id: w.room })}>Open room</button></h2>
            <div className="settings">
              {w.items.map((it) => it.kind === 'decide' && it.who ? (
                // Of questions asked together only the first still open shows; the next follows it.
                it.group && w.items.find((x) => x.kind === 'decide' && x.group === it.group) !== it ? null : (
                  <div key={it.ref} className="setting asksrow">
                    <QuestionCard agent={agentOf(it.who, agents)} text={it.text} options={it.options} details={it.details} count={where(it)} rest={rest(w, it.group)} answer={(n, words) => act(w.room, it.ref, desk.call('room:decide', w.room, it.ref, n, access, words))} />
                  </div>
                )
              ) : it.kind === 'decide' ? (
                <div key={it.ref} className="setting inboxrow">
                  <div className="grow"><b>{it.text}</b></div>
                  <div className="row">{it.options.map((o, n) => (
                    <button key={o} className={`btn small${n ? ' quiet' : ''}`} onClick={() => act(w.room, it.ref, desk.call('room:decide', w.room, it.ref, n, access))}>{o}</button>
                  ))}</div>
                </div>
              ) : (
                <div key={it.id} className="setting inboxrow">
                  <div className="grow">{it.edit ? <code className="cmdline">{it.command}</code> : <CmdToAllow command={it.command} />}<span>{it.who && it.who !== 'you' ? `${agentOf(it.who, agents).short} asks` : 'Asks'}{it.reason && ` because it ${it.reason}`}, in <code>{short(it.cwd)}</code></span></div>
                  <div className="row">
                    <button className="btn small" onClick={() => act(w.room, it.id, desk.call('run:answer', it.id, 'once'))}>{it.edit ? 'Allow' : 'Run'}</button>
                    <button className="btn small quiet" onClick={() => act(w.room, it.id, desk.call('run:answer', it.id, 'deny'))}>{it.edit ? 'Don’t allow' : 'Don’t run'}</button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
