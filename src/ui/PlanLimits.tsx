import { ageOf, trouble } from '../../shared/limits'
import type { AgentInfo, PlanLimits } from '../../shared/types'
import { Mark, Meter } from './bits'
import { IconArrow, IconReload } from './icons'
import { clock, desk, useApp } from '../lib/desk'

export function when(t: number) {
  const d = new Date(t)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return clock(t)
  if (t - Date.now() < 6 * 86400e3) return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${clock(t)}`
  return d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
}
// A deadline is said with its day and its time, however far off it is.
const until = (t: number) => `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${clock(t)}`

export const hasPerks = (l?: PlanLimits, now = Date.now()) =>
  !!l && ((l.resets?.left ?? 0) > 0 || (!!l.claim && l.claim.until > now) || (!!l.bonus && l.bonus.until > now) || (!!l.refilled && now - l.refilled < 6 * 3600e3))

// The provider's own page for a plan, in the browser. Limits are read again when the person is back.
export const openPlan = (page?: string) => {
  addEventListener('focus', () => { desk.call('limits:refresh').catch(() => {}) }, { once: true })
  window.open(page, '_blank')
}

// What a plan gives on top right now: bonus usage, and free resets with the day they run out. A
// reset is used on the provider's own page, since it is one time and cannot be taken back; the
// limits are read again when the person comes back from there.
export function Perks({ l, only }: { l: PlanLimits; only?: 'resets' }) {
  const now = Date.now()
  const left = l.resets?.left ?? 0
  const claim = !left && l.claim && l.claim.until > now ? l.claim : undefined
  const end = left ? l.resets!.until : claim?.until
  const open = () => openPlan(l.page)
  return (
    <>
      {!only && l.bonus && l.bonus.until > now && (
        <button type="button" className="planbonus" onClick={() => window.open(l.bonus!.url, '_blank')} title="Announced by the provider. What you use counts for less, so the percentages climb more slowly. Opens the announcement.">
          <b>{l.bonus.times}×</b><span>usage until {until(l.bonus.until)}</span>
        </button>
      )}
      {(left > 0 || claim) && (
        <button type="button" className={`resetticket${end && end - now < 3 * 86400e3 ? ' soon' : ''}`} onClick={open}
          title={left ? 'Refills your limits once. It is used on the provider’s page, and Wolfpack notices.' : 'Comes with the bonus for plans that started before it. Your login does not say whether you still have it, so look on the provider’s page.'}>
          <IconReload />
          <span className="grow"><b>{left ? `${left} free reset${left > 1 ? 's' : ''}` : 'A free reset to claim'}</b><small>{end ? `Use by ${until(end)}` : 'Saved to your account'}</small></span>
          <em>{left ? 'Use it' : 'Check'}<IconArrow /></em>
        </button>
      )}
      {!only && !!l.refilled && now - l.refilled < 6 * 3600e3 && <p className="refilled">Limits refilled at {clock(l.refilled)}</p>}
    </>
  )
}

// Why numbers are missing or not current, in one line.
export function Trouble({ l, className }: { l?: PlanLimits; className: string }) {
  const t = trouble(l)
  return t ? <span className={className}>{t.text}{t.retry ? `, next try ${clock(t.retry)}` : ''}</span> : null
}

// The plans the room's crew runs on, beside the work: what is left of each window, when it starts
// over, and what the plan gives on top. Agents without a plan are not listed.
export function PlanSection({ crew }: { crew: AgentInfo[] }) {
  const limits = useApp((s) => s.limits)
  const list = crew.flatMap((a) => { const l = limits[a.id]; return l && (l.windows.length || l.stale || hasPerks(l)) ? [{ a, l }] : [] })
  if (!list.length) return null
  return (
    <section className="plansection">
      <h2>Plan limits<button type="button" className="linkbtn" onClick={() => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'usage' } }))}>Usage</button></h2>
      {list.map(({ a, l }) => (
        <div key={a.id} className="planagent">
          <div className="planwhose"><Mark seed={a.mark} size={12} /><b>{a.short}</b>{l.plan && <small>{l.plan}</small>}</div>
          {l.windows.length > 0 && (
            <div className="planwindows">
              {l.windows.map((w) => {
                const age = ageOf(w, l.at)
                const left = Math.max(0, 1 - w.used)
                const low = age !== 'over' && left < 0.15
                return (
                  <div key={w.id} className={`${low ? 'low' : ''}${age === 'now' ? '' : ' stale'}`} title={age === 'now' ? undefined : `Last read ${when(w.at ?? l.at)}${age === 'over' ? ', and it has started over since' : ''}`}>
                    <span title={w.label}>{w.label}</span><Meter value={age === 'over' ? 0 : left} cells={10} tone={low ? 'warn' : undefined} />
                    <b>{age === 'over' ? 'not read' : `${Math.round(left * 100)}% left`}</b><small>{w.resets && age !== 'over' ? when(w.resets) : ''}</small>
                  </div>
                )
              })}
            </div>
          )}
          <Trouble l={l} className="plannote" />
          <Perks l={l} />
        </div>
      ))}
    </section>
  )
}
