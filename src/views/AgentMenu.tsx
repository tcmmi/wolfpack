import { Fragment, useEffect, type ReactNode } from 'react'
import { crewOf } from '../../shared/logins'
import type { AgentInfo } from '../../shared/types'
import { MenuAt } from '../ui/Access'
import { openPlan } from '../ui/PlanLimits'
import { Sure } from '../ui/bits'
import { desk, reason, reload, unavailable, useApp } from '../lib/desk'
import { leading, mainOf, namesOf, standing, takesMany, type Now } from '../lib/seats'
import type { Tell } from '../lib/toast'
import type { View } from '../App'
import { isLive, useSignIns } from './Accounts'
import { removeAgent, removes, setPaused } from './AgentSheet'

export type Spot = { id: string; x: number; y: number; from: HTMLElement; end?: boolean }

// What can be done with one agent without opening its sheet, on a right click on its card, from the
// button in its corner, or with the menu key or Shift F10. Every item says what it does.
export function AgentMenu({ spot, now, close, details, add, act, go, say }: {
  spot: Spot; now: Now; close: () => void
  details: (a: AgentInfo, renaming?: boolean) => void; add: (tool: string) => void; act: (a: AgentInfo) => void
  go: (v: View) => void; say: Tell
}) {
  const agents = useApp((s) => s.agents)
  const settings = useApp((s) => s.settings)
  const signing = isLive(useSignIns()[spot.id])
  const a = agents.find((x) => x.id === spot.id)
  // Removed, here or in another window: there is nothing left to offer.
  useEffect(() => { if (!a) close() }, [a])
  if (!a) return null

  const s = standing(a, now)
  const names = namesOf(a, agents, settings.connectors)
  const title = names.own ? `${names.product}, ${names.own}` : names.product
  // The order a new room fills its crew in, which makes the first of the default crew its main one.
  const usable = agents.filter((x) => !unavailable(x)).sort((x, y) => Number(y.tools) - Number(x.tools)).map((x) => x.id)
  const crew = crewOf(settings.defaultCrew, agents)
  const ready = usable.includes(a.id)
  const main = ready && mainOf(usable, crew) === a.id
  const taken = removes(a, settings)
  const l = now.limits[a.id]
  const host = l?.page ? new URL(l.page).host.replace(/^www\./, '') : ''
  const resets = l?.resets?.left ?? 0
  const claim = !resets && !!l?.claim && l.claim.until > Date.now()
  const failed = (e: unknown) => say(reason(e))
  // Focus goes back to the card first, so a sheet opened from here returns it there too.
  const done = () => { spot.from.focus(); close() }
  const item = (name: string, line: string, run: () => unknown) => (
    <button key={name} className="item" onClick={() => { done(); run() }}>
      <span className="grow"><b>{name}</b><span>{line}</span></span>
    </button>
  )
  const pause = () => setPaused(a.id, true).then(() => say(`${a.short} is paused`, { label: 'Undo', run: () => { setPaused(a.id, false).catch(failed) } }), failed)
  const resume = () => setPaused(a.id, false).then(() => say(`${a.short} is back in the crew`), failed)

  const groups: ReactNode[][] = [
    [
      ready && item(`New room with ${a.short}`, `Only ${a.short} in its crew to start`, () => go({ name: 'new', crew: [a.id] })),
      ready && !main && item('Lead new rooms', 'It takes your messages first', () => reload.settings({ defaultCrew: leading(a.id, usable, crew) }).then(() => say(`${a.short} leads new rooms`), failed)),
      item('Details', a.via === 'local' ? 'Model and address' : a.via === 'api' ? 'Model, key and budget' : 'Plan, model, budget and sign-in', () => details(a)),
    ],
    [
      s.is === 'off' ? item('Resume', 'The crew can hand it work again', resume) : a.found && item('Pause', 'No new work until you resume it', pause),
      s.is === 'limit' && item('Clear the limit', 'Back already? Give it work again', () => desk.call('spent:clear', a.id).then(() => say(`${a.short} is back in rotation`), failed)),
      resets > 0 || claim
        ? item(claim ? 'Claim a free reset' : 'Use a free reset', `Refills its limits, on ${host}`, () => openPlan(l!.page))
        : !!host && item('Plan and usage', `Opens ${host} in your browser`, () => openPlan(l!.page)),
      s.act && item(signing ? 'Continue signing in' : s.act === 'signin' ? 'Sign in' : 'Install', signing ? 'Waiting for you in the browser' : s.act === 'signin' ? 'Starts its sign in' : 'Get it onto this computer', () => act(a)),
    ],
    [
      a.via === 'cli' && !a.kin && !a.cloud && a.found && takesMany(a.id) && item('Add another account', 'For when this one runs out', () => add(a.id)),
      (taken === 'account' || taken === 'own') && item('Rename', 'The name the crew knows it by', () => details(a, true)),
      taken && (
        <Sure key="remove" className="item danger" act={() => { done(); return removeAgent(a, say).catch(failed) }}>
          {(sure) => (
            <span className="grow">
              <b>{!sure ? 'Remove…' : taken === 'account' ? 'Yes, sign out and remove' : taken === 'key' ? 'Yes, remove the key' : 'Yes, remove it'}</b>
              <span>{taken === 'account' ? 'Signs it out on this computer' : taken === 'key' ? 'Deletes the saved key' : 'Takes it off your list'}</span>
            </span>
          )}
        </Sure>
      ),
    ],
  ]

  return (
    <MenuAt x={spot.x} y={spot.y} end={spot.end} from={spot.from} label={title} close={close}>
      <div className="menuhead">{title}{main && ' · leads new rooms'}</div>
      {groups.map((g) => g.filter(Boolean)).filter((g) => g.length).map((g, i) => (
        <Fragment key={i}>
          {i > 0 && <div className="sep" />}
          {g}
        </Fragment>
      ))}
    </MenuAt>
  )
}
