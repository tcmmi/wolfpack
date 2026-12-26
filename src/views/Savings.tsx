import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useModal } from '../lib/modal'
import { SITE } from '../../shared/links'
import type { Usage } from '../../shared/types'
import { Mark } from '../ui/bits'
import { desk, money, tokens, useApp } from '../lib/desk'
import { DayChart, Figure, Info } from '../ui/Figures'
import { drawSavingsCard } from '../ui/shareCard'
import { IconClose } from '../ui/icons'
import { cash, own } from '../lib/saved'
import type { View } from '../App'

const zero = (): Required<Pick<Usage, 'input' | 'output' | 'cached' | 'cost' | 'gross' | 'premium' | 'cut' | 'sifted' | 'trimmed' | 'warmed' | 'scripted' | 'pings' | 'unpriced'>> => ({ input: 0, output: 0, cached: 0, cost: 0, gross: 0, premium: 0, cut: 0, sifted: 0, trimmed: 0, warmed: 0, scripted: 0, pings: 0, unpriced: 0 })
const total = (r: Record<string, Usage> | undefined) => Object.values(r ?? {}).reduce((a, u) => {
  for (const k of Object.keys(a) as (keyof typeof a)[]) a[k] += u[k] ?? 0
  return a
}, zero())
type Counts = { input: number; cached: number }
// What an agent read: new to it, or from its provider's cache.
const read = (u: Counts) => u.input + u.cached
const ratio = (u: Counts) => (read(u) ? u.cached / read(u) : 0)
const pct = (n: number) => (n > 0 && n < 0.005 ? '<1%' : `${(n * 100).toFixed(n >= 0.9995 || n === 0 ? 0 : 1)}%`)

// What was really saved and by whom. Every count here comes from the agents or from what Wolfpack
// did itself; nothing is compared with a way of working nobody uses, such as agents without a cache.
export function Savings({ go }: { go: (v: View) => void }) {
  const ledger = useApp((s) => s.ledger)
  const agents = useApp((s) => s.agents)
  const rooms = useApp((s) => s.rooms)
  const saving = useApp((s) => s.settings.saving) ?? {}
  const week = total(ledger?.week)
  const days = ledger?.days ?? []
  const last7 = days.slice(-7)
  const [card, setCard] = useState<string | null>(null)
  const mine = own(week)
  const gained = week.trimmed + week.scripted + week.warmed

  const crew = Object.entries(ledger?.week ?? {})
    .map(([id, u]) => ({ a: agents.find((x) => x.id === id), id, u }))
    .filter((x) => read(x.u) > 0)
    .sort((x, y) => read(y.u) - read(x.u))
  const top = Object.entries(ledger?.rooms ?? {})
    .map(([id, u]) => ({ room: rooms.find((r) => r.id === id), id, u }))
    .filter((x) => x.room && read(x.u) > 0)
    .sort((x, y) => read(y.u) - read(x.u))
    .slice(0, 6)
  const cost = (u: Usage, local = false) => (u.cost > 0 ? cash(u.cost) : <em>{local ? 'free' : 'no price'}</em>)

  return (
    <div className="page">
      <div className="pagebody wide savings">
        <header className="pagehead row rise">
          <div className="grow">
            <h1>Savings</h1>
            <p>What Wolfpack saved, what that cost, and how much your agents read from their cache. Dollars are API list prices. A subscription is not billed per token, so there a saving means your plan lasts longer.</p>
          </div>
          <div className="sv-actions">
          <span className="sv-range">Last 7 days</span>
          {week.cached > 0 && <button className="btn small quiet" onClick={async () => {
            setCard(await drawSavingsCard({
              headline: pct(ratio(week)),
              line: 'of what my agents read came from cache',
              stats: [
                { value: tokens(read(week)), label: 'tokens read' },
                { value: cash(week.cost), label: 'at list prices' },
                { value: String(crew.length), label: crew.length === 1 ? 'agent' : 'agents in the crew' },
              ],
              series: last7.map(read),
              range: 'Last 7 days',
            }))
          }}>Share</button>}
          </div>
        </header>
        {card && <ShareCard image={card} close={() => setCard(null)} />}

        <div className="stats rise" style={{ '--i': 1 } as CSSProperties}>
          <Figure label="Saved by Wolfpack" value={cash(mine)} series={last7.some((d) => own(d) < 0) ? undefined : last7.map(own)}
            line={week.pings > 0 ? `${cash(gained)} saved, ${cash(week.pings)} spent` : undefined}
            info="Command output Wolfpack shortened, tool results that stayed in scripts, and cache time it managed, with what that cost taken off. It can go below zero. Your agents' own caching is not in it: they do that with or without Wolfpack." />
          <Figure label="Used, at list prices" value={cash(week.cost)} series={last7.map((d) => d.cost)}
            line={week.unpriced > 0 ? `plus ${tokens(week.unpriced)} tokens without a price` : undefined}
            info="What the tokens your agents used would cost at API list prices. Claude Code reports this itself. Codex tokens are priced with OpenAI's rate card." />
          <Figure label="Served from cache" value={read(week) ? pct(ratio(week)) : undefined} series={last7.map(ratio)} unit
            line={read(week) ? undefined : 'Nothing read in the last 7 days'}
            info="The share of everything your agents read that came from their provider's cache instead of being read as new. The providers report both numbers." />
          <Figure label="Read from cache" value={tokens(week.cached)} series={last7.map((d) => d.cached)}
            info="These tokens are not free. A cached read costs a fraction of a new one: a tenth to a fortieth on Claude, a tenth to a twentieth on Codex, depending on the model." />
        </div>

        <Card title="What Wolfpack did" info="Last 7 days. Only what would not have happened without Wolfpack." className="rise sv-did" style={{ '--i': 2 } as CSSProperties}>
          <div className="sv-table">
            <div className="sv-thead"><span>What</span><span>Saved</span><span>Cost</span><span>Left</span></div>
            <div className="sv-row">
              <span className="sv-how"><b>Shortened command output</b><small>{week.cut > 0 ? `About ${tokens(week.cut)} tokens of long test, build and install output cut before Claude Code read them` : saving.trim === false ? 'Turned off in Settings' : 'Nothing to shorten in the last 7 days'}</small></span>
              <span className="sv-num">{cash(week.trimmed)}</span><span className="sv-num sv-dim">$0.00</span><span className="sv-num">{cash(week.trimmed)}</span>
            </div>
            <div className="sv-row">
              <span className="sv-how"><b>Scripts over connected tools</b><small>{week.sifted > 0 ? `About ${tokens(week.sifted)} tokens of tool results stayed in scripts instead of reaching your agents` : saving.code === false ? 'Turned off in Settings' : 'Nothing kept back by a script in the last 7 days'}</small></span>
              <span className="sv-num">{cash(week.scripted)}</span><span className="sv-num sv-dim">$0.00</span><span className="sv-num">{cash(week.scripted)}</span>
            </div>
            <div className="sv-row">
              <span className="sv-how"><b>Managed cache time</b><small>{saving.warm === false ? 'Turned off in Settings' : 'Rooms read again just before their cache ran out, and shorter caches for flows and crewmates'}</small></span>
              <span className="sv-num">{cash(week.warmed)}</span><span className="sv-num sv-dim">{cash(week.pings)}</span><span className="sv-num">{cash(week.warmed - week.pings)}</span>
            </div>
          </div>
          {saving.warm !== false && week.pings > week.warmed + 0.005 && <p className="hint">Keeping rooms warm cost more than it brought back. If you rarely come back within an hour or two, <button className="linkbtn" onClick={() => go({ name: 'settings' })}>turn off Cache lifetime in Settings</button>.</p>}
        </Card>

        <Card title="Tokens per day" info="Each bar is one day: what your agents read as new, what they read from cache, and what they wrote." className="rise" style={{ '--i': 3 } as CSSProperties}
          right={<Legend items={[['reuse', 'From cache'], ['fresh', 'New'], ['lean', 'Written']]} />}>
          {days.some((d) => read(d) > 0) ? (
            <DayChart days={days} scale={tokens} parts={(d) => [['reuse', d.cached], ['fresh', d.input], ['lean', d.output ?? 0]]}
              name={(d) => `${tokens(d.cached)} from cache, ${tokens(d.input)} new, ${tokens(d.output ?? 0)} written${d.cost > 0 ? `, list price ${money(d.cost)}` : ''}`}
              tip={(d) => <>
                <span><i className="sv-reuse" />From cache<em>{tokens(d.cached)}</em></span>
                <span><i className="sv-fresh" />New<em>{tokens(d.input)}</em></span>
                <span><i className="sv-lean" />Written<em>{tokens(d.output ?? 0)}</em></span>
                {d.cost > 0 && <span className="sv-saved">List price<em>{money(d.cost)}</em></span>}
              </>} />
          ) : <div className="sv-empty"><span>No tokens yet. Each day you work gets a bar here.</span></div>}
        </Card>

        <Card title="By agent" info="Last 7 days, as each agent reported it." className="rise sv-split" style={{ '--i': 4 } as CSSProperties}>
          {crew.length ? (
            <Table head={['Agent', 'New', 'From cache', 'Served from cache', 'List price']}>
              {crew.map(({ a, id, u }) => (
                <div className="sv-row" key={id}>
                  <span className="sv-who">{a ? <Mark seed={a.mark} size={16} /> : <i className="sv-gap" />}<span className="sv-how"><b>{a?.name ?? id}</b><small>{tokens(u.output)} tokens written</small></span></span>
                  <span className="sv-num">{tokens(u.input)}</span>
                  <span className="sv-num sv-dim">{tokens(u.cached)}</span>
                  <span className="sv-ratio"><i style={{ '--w': ratio(u) } as CSSProperties} /><b>{pct(ratio(u))}</b></span>
                  <span className="sv-num">{cost(u, a?.via === 'local')}</span>
                </div>
              ))}
            </Table>
          ) : <Empty go={go} />}
        </Card>

        {top.length > 0 && (
          <Card title="By room" info="The rooms that read the most in the last 7 days. Every step of a turn reads the room again, so long rooms read more." className="rise sv-split" style={{ '--i': 5 } as CSSProperties}>
            <Table head={['Room', 'New', 'From cache', 'Served from cache', 'List price']}>
              {top.map(({ room, id, u }) => (
                <button className="sv-row sv-link" key={id} onClick={() => go({ name: 'room', id })}>
                  <span className="sv-who"><span className="sv-how"><b>{room!.name}</b>{room!.flow && <small>Flow</small>}</span></span>
                  <span className="sv-num">{tokens(u.input)}</span>
                  <span className="sv-num sv-dim">{tokens(u.cached)}</span>
                  <span className="sv-ratio"><i style={{ '--w': ratio(u) } as CSSProperties} /><b>{pct(ratio(u))}</b></span>
                  <span className="sv-num">{cost(u)}</span>
                </button>
              ))}
            </Table>
          </Card>
        )}

        <Card title="Where the numbers come from" info="The source of every number on this page." className="rise sv-notes" style={{ '--i': 6 } as CSSProperties}>
          <dl>
            <dt>Tokens</dt>
            <dd>Reported by each agent for each turn. For a turn that was stopped or ran into a limit, they are read from the log Claude Code or Codex keeps of it.</dd>
            <dt>Claude’s cost</dt>
            <dd>Reported by Claude Code itself. The few turns read from its log are priced at Anthropic’s list prices.</dd>
            <dt>Codex’s cost</dt>
            <dd>Its tokens at OpenAI’s Codex rate card, where 1,000 credits are $40, the same as the API price. Fast mode costs more and is not reported, so it is not in it.</dd>
            <dt>Other agents</dt>
            <dd>Only what they report. An agent or a model without a known price shows its tokens and no dollars.</dd>
            <dt>Shortened output and scripts</dt>
            <dd>The estimates here: what was cut, and the tool results a script kept back, are counted in characters, at about four to a token, and priced as new input.</dd>
            <dt>Your agents’ own caching</dt>
            <dd>Not counted as saved. Claude Code and Codex always cache.{week.gross > 0 && ` For scale: read as new, this week’s cached tokens would have cost ${cash(week.gross)} more${week.premium > 0 ? `, and storing them cost ${cash(week.premium)}` : ''}.`}</dd>
            <dt>Not included</dt>
            <dd>What you use outside Wolfpack. The limits on the Usage page do include it, since the provider reports those for the whole plan.</dd>
          </dl>
        </Card>
      </div>
    </div>
  )
}

function Card({ title, info, right, children, className = '', style }: { title: string; info: string; right?: ReactNode; children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <section className={`sv-card ${className}`} style={style}>
      <header><h2>{title}</h2><Info text={info} /><span className="grow" />{right}</header>
      {children}
    </section>
  )
}

function Legend({ items }: { items: [string, string][] }) {
  return <span className="sv-legend">{items.map(([k, label]) => <span key={k}><i className={`sv-${k}`} />{label}</span>)}</span>
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="sv-table">
      <div className="sv-thead">{head.map((h) => <span key={h}>{h}</span>)}</div>
      {children}
    </div>
  )
}

function Empty({ go }: { go: (v: View) => void }) {
  return (
    <div className="sv-empty">
      <span>No turns in the last 7 days.</span>
      <button className="btn small quiet" onClick={() => go({ name: 'new' })}>Start a room</button>
    </div>
  )
}

// The card, shown before it goes anywhere. Copy and save keep the image; Post on X copies it first,
// so it is one paste away in the composer X opens.
function ShareCard({ image, close }: { image: string; close: () => void }) {
  useModal()
  const [said, setSaid] = useState('')
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [close])
  const copy = async () => { try { await desk.call('image:copy', image); setSaid('Copied') } catch { setSaid('Could not copy. Save it instead') } }
  const post = async () => {
    try { await desk.call('image:copy', image); setSaid('Copied. Paste it into your post') } catch { setSaid('Save the image, then attach it to your post') }
    window.open(`https://x.com/intent/post?text=${encodeURIComponent(`My AI agents this week, working together in one app.\n\n${SITE}`)}`, '_blank')
  }
  return (
    <div className="scrim center" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="ncard sharecard" role="dialog" aria-label="Share your week">
        <img src={image} alt="What your agents read in the last 7 days" width={1200} height={675} />
        <div className="nbody">
          <div className="row">
            <button className="iconbtn" onClick={close} aria-label="Close"><IconClose /></button>
            <span className="grow sharesaid">{said}</span>
            <button className="btn small quiet" onClick={async () => { try { if (await desk.call('image:save', image, 'wolfpack-savings')) setSaid('Saved') } catch { setSaid('Could not save') } }}>Save</button>
            <button className="btn small quiet" onClick={copy}>Copy image</button>
            <button className="btn small" onClick={post}>Post on X</button>
          </div>
        </div>
      </div>
    </div>
  )
}
