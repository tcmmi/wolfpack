import type { AgentInfo, Usage } from '../shared/types'
import { homeOf, kindOf } from './agents'
import { codexTurns, codexUsageOf } from './agents/log'
import type { Store } from './store'

// Until December 2026 Codex turns that hit a limit or were stopped were recorded as nothing, its
// thinking was counted twice, and models without a price here got one that was made up. Codex
// still has the true numbers in its own logs, so the turns of the rooms are counted again from
// there, once. The ledger as it was is kept beside the new one.
const MARK = 'codex-2026-12'

export async function recount(store: Store, agents: Pick<AgentInfo, 'id'>[]) {
  if (store.recounted === MARK) return 0
  // Turns that start while this runs are recorded by the room itself.
  const now = Date.now()
  const spans: { agent: string; room: string; from: number; to: number }[] = []
  const rows: { at: number; agent: string; room: string; usage: Usage }[] = []
  for (const { id } of agents.filter((a) => kindOf(a.id) === 'codex')) {
    for (const { id: room } of store.list()) {
      const meta = store.room(room)
      const session = meta?.sessions[id]
      if (!meta || !session) continue
      // A room made from a chat held in Codex itself only owns what came after.
      const turns = (await codexTurns(homeOf(id), session)).filter((t) => t.at >= meta.created && t.at < now && t.to.some((n, k) => n > t.from[k]))
      if (!turns.length) continue
      spans.push({ agent: id, room, from: turns[0].at, to: Math.min(now, turns.at(-1)!.end + 2 * 60e3) })
      rows.push(...turns.map((t) => ({ at: t.end, agent: id, room, usage: codexUsageOf(t) })))
    }
  }
  if (rows.length) store.rewriteLedger((r) => spans.some((s) => r.agent === s.agent && r.room === s.room && r.at >= s.from && r.at <= s.to), rows)
  store.recounted = MARK
  store.saveState()
  return rows.length
}
