import { ageOf, called, covers } from '../../shared/limits'
import type { PlanLimits } from '../../shared/types'

// The agent about to answer, when one of its plan windows is nearly used up, said before the
// message goes rather than after it stops. Who would take over is in the hint.
// A window for one model only counts when that model is the one it runs.
const WINDOW: Record<string, string> = { '5 hours': 'five hour window' }

export function lowOn(ready: string[], limits: Record<string, PlanLimits>, name: (id: string) => string, models: Record<string, string> = {}) {
  const main = ready[0]
  const l = main ? limits[main] : undefined
  if (!l || l.reached) return null
  const w = l.windows.filter((x) => x.used >= 0.9 && x.used < 1 && ageOf(x, l.at) === 'now' && covers(x, models[main])).sort((a, b) => b.used - a.used)[0]
  if (!w) return null
  const left = Math.max(1, Math.round((1 - w.used) * 100))
  return { text: `${name(main)}: ${left}% of its ${called(w.label, WINDOW)} left`, next: ready[1] ? name(ready[1]) : null }
}
