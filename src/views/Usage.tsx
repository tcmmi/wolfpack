import type { CSSProperties } from 'react'
import { ageOf, called } from '../../shared/limits'
import { CATEGORIES, picked, type Ratings as Table } from '../../shared/route'
import type { AgentInfo, Day, PlanLimits, PlanWindow, Usage as Used } from '../../shared/types'
import { Mark, Meter } from '../ui/bits'
import { DayChart, Figure } from '../ui/Figures'
import { hasPerks, Perks, Trouble, when } from '../ui/PlanLimits'
import { IconShare } from '../ui/icons'
import { backIn, clock, desk, money, now, reason, tokens, unavailable, useApp } from '../lib/desk'
import { useNow } from '../lib/now'
import type { View } from '../App'

const sum = (r: Record<string, Used> | undefined) =>
  Object.values(r ?? {}).reduce<{ input: number; output: number; cached: number; cost: number; unpriced: number }>((a, u) => ({ input: a.input + u.input, output: a.output + u.output, cached: a.cached + u.cached, cost: a.cost + u.cost, unpriced: a.unpriced + (u.unpriced ?? 0) }), { input: 0, output: 0, cached: 0, cost: 0, unpriced: 0 })
type Sum = ReturnType<typeof sum>
const all = (u: Sum) => u.input + u.cached + u.output

// The page that says what was used and what is left. Every number on it is one an agent or its
// provider reported; dollars are those tokens at list price.
export function Usage({ go, say }: { go: (v: View) => void; say: (t: string) => void }) {
  const agents = useApp((s) => s.agents)
  const ledger = useApp((s) => s.ledger)
  const settings = useApp((s) => s.settings)
  const limits = useApp((s) => s.limits)
  const here = agents.filter((a) => a.found && !settings.disabled.includes(a.id))
  // Further accounts of a tool stand right under it.
  const tools = [...new Set(here.map((a) => a.kin ?? a.id))]
  const present = tools.flatMap((t) => here.filter((a) => (a.kin ?? a.id) === t))
  const today = sum(ledger?.today)
  const week = sum(ledger?.week)
  const read = week.input + week.cached
  const least = tightest(present, limits)
  const picks = Object.values(ledger?.arena ?? {}).reduce((a, b) => a + b, 0)
  // Who used tokens that no price is known for, so the dollars beside it are not taken for everything.
  const bare = Object.entries(ledger?.week ?? {}).filter(([, u]) => (u.unpriced ?? 0) > 0).map(([id]) => agents.find((a) => a.id === id)?.short ?? id)
  const line = (u: Sum) => (all(u) ? `${tokens(all(u))} tokens${u.unpriced ? `, ${tokens(u.unpriced)} without a price` : ''}` : 'Nothing used yet')

  return (
    <div className="page">
      <div className="pagebody wide">
        <header className="pagehead rise">
          <h1>Usage</h1>
          <p>What your agents used in Wolfpack, and what each plan has left. Dollars are API list prices. A subscription is not billed per token, so there they only show how much work it was.</p>
        </header>

        <div className="stats rise" style={{ '--i': 1 } as CSSProperties}>
          <Figure label="Today" value={money(today.cost)} line={line(today)} />
          <Figure label="Last 7 days" value={money(week.cost)} line={line(week)} />
          <Figure label="Served from cache" value={read ? `${((week.cached / read) * 100).toFixed(1)}%` : undefined} line={read ? `${tokens(week.cached)} of ${tokens(read)} read, last 7 days` : 'Counted from your first turn'} open={() => go({ name: 'savings' })} title="Open Savings" />
          <Figure label="Least left" value={least ? `${Math.round(least.left * 100)}%` : undefined} line={least ? `${least.who}, ${called(least.w.label)}${least.w.resets ? `, resets ${when(least.w.resets)}` : ''}` : 'No plan has reported a limit'} />
        </div>
        {bare.length > 0 && <p className="hint rise">Not in the dollars: tokens from {bare.join(', ')}, where no cost is reported or the model’s price is not known.</p>}

        <section className="group rise" style={{ '--i': 2 } as CSSProperties}>
          <h2>Two weeks<span className="quiet">cost per day, at list prices</span></h2>
          <Days days={ledger?.days ?? []} />
        </section>

        <section className="group rise" style={{ '--i': 3 } as CSSProperties}>
          <h2>Allowance<span className="quiet">what each plan has left, from the providers themselves</span></h2>
          <div className="settings">
            {present.map((a) => <Allowance key={a.id} a={a} />)}
            {!present.length && <div className="setting"><span className="grow">No agents yet.</span><button className="btn small quiet" onClick={() => go({ name: 'agents' })}>Connect agents</button></div>}
          </div>
        </section>

        <section className="group rise" style={{ '--i': 4 } as CSSProperties}>
          <h2>
            Whose answers you keep<span className="quiet">points won and lost in your side by sides</span>
          </h2>
          {picks > 0 ? <>
            <Ratings agents={present} ratings={ledger?.ratings ?? {}} />
            <div className="row">
              <span className="hint grow">{picks === 1 ? 'From the one answer' : `From the ${picks} answers`} you kept so far. Beating an agent you usually prefer is worth more points.</span>
              <button className="btn small quiet" onClick={() => shareCard(present, picks, say)}><IconShare />Share card</button>
            </div>
          </> : <div className="daysnone">Nothing here yet. Send one message to several agents with the side by side button in the message box and keep the best answer. It is counted here by kind of work.</div>}
        </section>
      </div>
    </div>
  )
}

// The plan window with the least left, as its provider reports it.
function tightest(present: AgentInfo[], limits: Record<string, PlanLimits | undefined>) {
  const now = Date.now()
  const list = present.flatMap((a) => (limits[a.id]?.windows ?? []).filter((w) => ageOf(w, limits[a.id]!.at, now) !== 'over').map((w) => ({ who: a.short, w, left: Math.max(0, 1 - w.used) })))
  return list.sort((x, y) => x.left - y.left)[0]
}

// What each day cost at list prices. With no cost at all there is no scale to draw, only the sentence.
function Days({ days }: { days: Day[] }) {
  if (!days.some((d) => d.cost > 0)) return <div className="daysnone">Nothing spent yet. Each day you work gets a bar here.</div>
  return (
    <div className="days">
      <DayChart days={days} scale={dollars} parts={(d) => [['amount', d.cost]]} name={(d) => `${money(d.cost)} at list prices, ${tokens(d.tokens)} tokens`}
        tip={(d) => <><span>List price<em>{money(d.cost)}</em></span><span>Tokens<em>{tokens(d.tokens)}</em></span></>} />
    </div>
  )
}

// A step of the scale in as few characters as its narrow column holds.
const dollars = (n: number) => (n >= 1000 ? `$${+(n / 1000).toFixed(1)}k` : n >= 1 ? `$${+n.toFixed(n < 10 ? 1 : 0)}` : `${+(n * 100).toFixed(n < 0.01 ? 1 : 0)}¢`)

function Allowance({ a }: { a: AgentInfo }) {
  const ledger = useApp((s) => s.ledger)
  const limits = useApp((s) => s.limits[a.id])
  const budget = useApp((s) => s.settings.budgets[a.id] ?? 0)
  const used = ledger?.today[a.id]
  const spent = ledger?.spent[a.id]
  // While this agent is out on a limit, its badge counts down to when it is back.
  const at = useNow(1000, (spent?.until ?? 0) > Date.now())
  const why = unavailable(a, undefined, at)
  const out = spent && spent.until > at
  const windows = limits?.windows ?? []
  // A bar only where something is known: the budget the person set, or a limit that was hit.
  const capped = budget > 0 && !used?.unpriced
  const left = out ? 0 : capped ? Math.max(0, 1 - (used?.cost ?? 0) / budget) : null
  // Antigravity runs on an account or on a key.
  const keyed = a.via === 'api' || (a.id === 'antigravity' && !a.account)
  const via = a.via === 'cli' && !keyed ? (limits?.plan ? `${limits.plan} plan` : 'Your plan') : a.via === 'local' ? 'This computer, free' : 'Your API key'
  const line = why && !out ? why : `${via}${used ? ` · ${tokens(used.input + used.output + used.cached)} tokens today in Wolfpack` : ' · nothing used in Wolfpack today'}`
  return (
    <div className="setting allowance">
      <Mark seed={a.mark} size={20} />
      <div className="grow">
        <b>{a.name}</b>
        <span>{line}</span>
        {budget > 0 && !capped && <span className="limitnote">Its cost is not known, so the daily budget cannot stop it.</span>}
        {limits?.stale ? <Trouble l={limits} className="limitnote" /> : limits?.error && !windows.length && <span className="limitnote">{limits.error}</span>}
        {limits?.credits && <span className="limitnote">{limits.credits.unlimited ? 'Unlimited credits' : `${limits.credits.left!.toLocaleString('en-US')} credits left`}</span>}
        {limits && hasPerks(limits) && <div className="useperks"><Perks l={limits} /></div>}
      </div>
      {windows.length ? (
        <div className="windows">
          {windows.map((w) => <WindowRow key={w.id} w={w} at={limits!.at} />)}
          {limits?.extra && <ExtraRow x={limits.extra} />}
        </div>
      ) : (
        <>
          <span className={`state${why ? out ? ' warn' : ' off' : ''}`} title={out ? `Back at ${clock(spent!.until)}` : undefined}>{out ? `Back in ${backIn(spent!.until, at)}` : why ? 'Unavailable' : 'Ready'}</span>
          {left !== null && !(why && !out) && <Meter value={left} cells={16} tone={left < 0.2 ? 'warn' : undefined} />}
          {(budget > 0 || !why || out) && <span className="mono quiet amount">{budget > 0 ? `${money(budget)}/day` : out ? 'limit reached' : keyed ? 'no budget' : a.via === 'local' ? 'free' : limits?.stale ? 'limit not read yet' : 'limit not reported'}</span>}
        </>
      )}
    </div>
  )
}

// One plan window: what is left and when it starts over. Google publishes how many requests a day
// it allows, so there the number is shown too; nobody says how many tokens a plan holds. A number
// that is not from just now says when it was read, and one from before the window started over is
// not shown at all.
function WindowRow({ w, at }: { w: PlanWindow; at: number }) {
  const age = ageOf(w, at)
  const read = w.at ?? at
  const left = Math.max(0, 1 - w.used)
  const requests = w.unit === 'requests' && w.total ? `${Math.round(w.total * left).toLocaleString('en-US')} of ${Math.round(w.total).toLocaleString('en-US')} requests` : ''
  if (age === 'over') return (
    <div className="window stale">
      <span className="wlabel" title={w.label}>{w.label}</span>
      <Meter value={0} cells={14} />
      <span className="wleft">not read</span>
      <span className="wtotal" />
      <span className="wreset">{w.resets ? `since ${when(w.resets)}` : `since ${when(read)}`}</span>
    </div>
  )
  return (
    <div className={`window${age === 'old' ? ' stale' : ''}`}>
      <span className="wlabel" title={w.label}>{w.label}</span>
      <Meter value={left} cells={14} tone={left < 0.15 ? 'warn' : undefined} />
      <span className="wleft">{Math.round(left * 100)}% left</span>
      <span className="wtotal">{age === 'old' ? `read ${when(read)}` : requests}</span>
      <span className="wreset">{w.resets ? `resets ${when(w.resets)}` : w.used === 0 ? 'not started' : ''}</span>
    </div>
  )
}

// Pay as you go on top of a plan, which only shows while the person has it switched on.
function ExtraRow({ x }: { x: NonNullable<PlanLimits['extra']> }) {
  const sum = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: x.currency })
  const left = x.cap ? Math.max(0, 1 - x.spent / x.cap) : null
  return (
    <div className="window">
      <span className="wlabel">Extra usage</span>
      {left === null ? <span /> : <Meter value={left} cells={14} tone={left < 0.15 ? 'warn' : undefined} />}
      <span className="wleft">{left === null ? '' : `${Math.round(left * 100)}% left`}</span>
      <span className="wtotal">{x.cap ? `${sum(x.spent)} of ${sum(x.cap)}` : `${sum(x.spent)} spent`}</span>
      <span className="wreset">{x.cap ? '' : 'no monthly cap'}</span>
    </div>
  )
}

// What was won and lost by the person's own picks. An agent that was never up for a kind of work
// has nothing to show there, and neither has a kind of work without a pick.
function table(agents: AgentInfo[], ratings: Table) {
  return CATEGORIES.map((c) => {
    const cells = agents.map((a) => ({ a, ...picked(ratings, c.id, a.id) }))
    const top = Math.max(...cells.map((x) => (x.n ? x.points : 0)), 0)
    return { c, cells: cells.map((x) => ({ ...x, lead: x.n > 0 && x.points > 0 && x.points === top, text: x.n ? `${x.points > 0 ? '+' : x.points < 0 ? '−' : ''}${Math.abs(x.points)}` : '' })) }
  }).filter((r) => r.cells.some((x) => x.n))
}

function Ratings({ agents, ratings }: { agents: AgentInfo[]; ratings: Table }) {
  const rows = table(agents, ratings)
  if (!rows.length) return null
  return (
    <div className="ratings" style={{ '--cols': agents.length } as CSSProperties}>
      <div className="rhead"><span />{agents.map((a) => <span key={a.id} title={a.name}><Mark seed={a.mark} size={14} />{a.short}</span>)}</div>
      {rows.map(({ c, cells }, i) => (
        <div key={c.id} className="rrow" style={{ '--i': i } as CSSProperties}>
          <span>{c.name}</span>
          {cells.map(({ a, n, text, lead }) => <span key={a.id} className={lead ? 'lead' : ''} title={n ? `${n} side by side${n > 1 ? 's' : ''}` : 'Not compared yet'}>{text || '–'}{lead && <i>leads</i>}</span>)}
        </div>
      ))}
    </div>
  )
}

const xml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// A 1200 by 675 card for X: who leads what in your own side by sides. Drawn as SVG, saved as PNG.
async function shareCard(agents: AgentInfo[], games: number, say: (t: string) => void) {
  const list = table(agents, now().ledger?.ratings ?? {})
  const ink = '#f2f0ea', faint = 'rgba(242,240,234,.4)', line = 'rgba(242,240,234,.1)'
  const colW = Math.min(170, 860 / Math.max(1, agents.length))
  const rows = list.map(({ c, cells }, i) => {
    const y = 250 + i * 54
    return `<line x1="80" x2="1120" y1="${y + 18}" y2="${y + 18}" stroke="${line}"/><text x="80" y="${y}" fill="${ink}" font-size="24">${c.name}</text>` +
      cells.map(({ text, lead }, k) => `<text x="${300 + k * colW}" y="${y}" fill="${lead ? ink : faint}" font-size="24" font-family="IBM Plex Mono, Menlo, monospace" ${lead ? 'font-weight="600"' : ''}>${text || '–'}</text>`).join('')
  }).join('')
  const heads = agents.map((a, k) => `<text x="${300 + k * colW}" y="200" fill="${faint}" font-size="20">${xml(a.short)}</text>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" font-family="Helvetica Neue, Helvetica, Arial, sans-serif">
<rect width="1200" height="675" fill="#0d0d0c"/>
<text x="80" y="110" fill="${ink}" font-size="44" font-weight="500" letter-spacing="-1">Whose answers I keep, side by side</text>
<text x="80" y="150" fill="${faint}" font-size="20" font-family="IBM Plex Mono, Menlo, monospace">${games} kept answer${games === 1 ? '' : 's'} · points won and lost</text>
${heads}${rows}
<text x="1120" y="630" fill="${faint}" font-size="18" text-anchor="end" font-family="IBM Plex Mono, Menlo, monospace">wolfpack</text>
</svg>`
  try {
    const img = new Image()
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 2400
    canvas.height = 1350
    const g = canvas.getContext('2d')!
    g.scale(2, 2)
    g.drawImage(img, 0, 0)
    const file = await desk.call('save:png', canvas.toDataURL('image/png'), 'wolfpack-ratings.png')
    if (file) say('Card saved')
  } catch (e) {
    say(reason(e))
  }
}
