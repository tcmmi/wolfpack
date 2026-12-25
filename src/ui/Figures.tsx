import type { CSSProperties, ReactNode } from 'react'
import type { Day } from '../../shared/types'
import { place } from '../lib/fit'

// The figures and the chart of days that Usage and Savings share, so the two pages read one way.
// Their classes are the sv- ones of Savings (pages.css).

// A tip near the top or side of the page turns to where there is room before it shows.
export const fitTip = (e: { currentTarget: HTMLElement }) => {
  const tip = e.currentTarget.querySelector<HTMLElement>('.sv-tip')
  if (tip) place(tip, e.currentTarget, { centered: true })
}

export function Info({ text }: { text: string }) {
  return <button type="button" className="sv-info" aria-label={text} onPointerEnter={fitTip} onFocus={fitTip}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 7.25v3.75" strokeLinecap="round" /><circle cx="8" cy="5.1" r=".2" strokeWidth="1.4" /></svg><span className="sv-tip" role="tooltip">{text}</span></button>
}

// One figure of a row (`.stats`): its name, the number, and a line under it. A number nobody can
// give is a dash, and the line says why. A week that is all zero draws no line beside it.
export function Figure({ label, value, line, info, series, unit = false, open, title }: {
  label: string; value?: string; line?: string; info?: string; series?: number[]; unit?: boolean; open?: () => void; title?: string
}) {
  const body = <>
    <span className="stathead"><small>{label}</small>{info && <Info text={info} />}</span>
    <span className="statvalue">
      {value === undefined ? <b><span aria-hidden="true">—</span><span className="sr">not known</span></b> : <b>{value}</b>}
      {series && series.some((v) => v !== 0) && <Spark values={series} max={unit ? 1 : undefined} />}
    </span>
    {line && <span className="statline">{line}</span>}
  </>
  return open ? <button className="stat link" onClick={open} title={title}>{body}</button> : <div className="stat">{body}</div>
}

// A week as a line, scaled to its own largest day.
function Spark({ values, max }: { values: number[]; max?: number }) {
  const W = 96, H = 34
  const top = max ?? Math.max(...values, 0)
  if (values.length < 2) return null
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * W).toFixed(1)} ${(H - 2 - (top ? (v / top) * (H - 6) : 0)).toFixed(1)}`).join(' ')
  return (
    <svg className="sv-spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

const long = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

// Days as bars on a light grid, with its scale at the left. A bar is made of parts, given from the
// bottom up, each drawn in its `sv-` class. Every bar takes the keyboard, says its day and values,
// and shows them in a tip; the days under the bars are named every other one back from today.
export function DayChart({ days, parts, scale, name, tip }: {
  days: Day[]; parts: (d: Day) => [string, number][]; scale: (n: number) => string; name: (d: Day) => string; tip: (d: Day) => ReactNode
}) {
  const max = Math.max(...days.map((d) => parts(d).reduce((a, [, n]) => a + n, 0)), 0)
  const step = nice(max / 2)
  const top = step * 2
  return (
    <div className="sv-chart">
      <div className="sv-grid" aria-hidden="true">
        {[2, 1, 0].map((k) => <div key={k}><span>{k ? scale(step * k) : '0'}</span><i /></div>)}
      </div>
      <div className="sv-bars">
        {days.map((d, i) => {
          const date = new Date(d.day + 'T12:00:00')
          const today = i === days.length - 1
          return (
            <div key={d.day} className="sv-bar" style={{ '--i': i } as CSSProperties}>
              <div className="sv-stack" tabIndex={0} role="img" aria-label={`${today ? 'Today' : long(date)}: ${name(d)}`} onPointerEnter={fitTip} onFocus={fitTip}>
                {[...parts(d)].reverse().map(([part, n]) => <i key={part} className={`sv-${part}`} style={{ height: `${(n / top) * 100}%` }} />)}
                <span className="sv-tip" role="tooltip"><b>{today ? `Today, ${long(date)}` : long(date)}</b>{tip(d)}</span>
              </div>
              <small>{today ? 'Today' : (days.length - 1 - i) % 2 ? '' : date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</small>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function nice(n: number) {
  if (n <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(n))
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= n)!
}
