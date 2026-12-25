import type { AgentInfo, Live } from '../../shared/types'
import { spell } from '../../shared/quiet'
import { desk } from '../lib/desk'

// A command line agent has said nothing for a long while. It may be thinking, or the network may
// be gone; the person decides, and Keep waiting asks again after another spell.
export function Silent({ room, live, agents }: { room: string; live: Live; agents: AgentInfo[] }) {
  const t = live.turns.find((x) => x.silent)
  if (!t) return null
  const name = agents.find((a) => a.id === t.who)?.short ?? t.who
  return (
    <div className="stillwait" role="status">
      <span>Still waiting on {name}. Nothing came from it for {spell(Date.now() - Math.max(t.heard ?? t.started, t.patient ?? 0))}.</span>
      <span className="spacer" />
      <button className="btn small quiet" onClick={() => void desk.call('room:stop', room)}>Stop</button>
      <button className="btn small quiet" onClick={() => void desk.call('room:keepwaiting', room)}>Keep waiting</button>
    </div>
  )
}
