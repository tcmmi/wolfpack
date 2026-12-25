import { useEffect, useRef, useState } from 'react'
import type { AgentInfo, Event, Live } from '../../shared/types'
import { agentOf } from '../lib/desk'
import { listen, typingIn, type Heard } from '../lib/announce'

// The room's voice for a screen reader: one polite region that says short facts together after a
// short pause, so a burst of events is one sentence, and one assertive region for what waits for
// the person. That one also moves focus to the card, unless the person is typing or in a sheet.
// The transcript itself stays silent (aria-live off), since its text streams.
export function Announcer({ events, live, agents }: { events: Event[]; live: Live | null; agents: AgentInfo[] }) {
  const heard = useRef<Heard>({ events: new Set(), runs: new Set() })
  const since = useRef(Date.now())
  const [polite, setPolite] = useState('')
  const [urgent, setUrgent] = useState('')
  const queue = useRef<string[]>([])
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const clear = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    const said = listen(heard.current, events, live, (id) => agentOf(id, agents).short, since.current)
    if (said.polite.length) {
      queue.current.push(...said.polite)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => { setPolite(queue.current.join('. ')); queue.current = [] }, 700)
    }
    if (said.urgent.length) {
      setUrgent(said.urgent.map((u) => u.text).join('. '))
      const target = said.urgent[0].target
      requestAnimationFrame(() => {
        if (typingIn(document.activeElement)) return
        document.querySelector<HTMLElement>(`[data-needs="${CSS.escape(target)}"]`)?.focus()
      })
    }
    if (said.polite.length || said.urgent.length) {
      // Cleared after a while, so the same sentence later is heard again.
      clearTimeout(clear.current)
      clear.current = setTimeout(() => { setPolite(''); setUrgent('') }, 8000)
    }
  }, [events, live, agents])
  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(clear.current) }, [])

  return (
    <>
      <div className="sr" role="status" aria-live="polite" aria-atomic="true">{polite}</div>
      <div className="sr" role="alert" aria-atomic="true">{urgent}</div>
    </>
  )
}
