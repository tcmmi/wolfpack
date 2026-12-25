import { useEffect, useState } from 'react'
import type { AgentInfo } from '../../shared/types'
import { Menu } from './Access'
import { IconCheck } from './icons'
import { reload, useApp } from '../lib/desk'
import { BARS, barsOf, deepest, levelLine, levelName, levelsOf } from '../lib/levels'

// The level that is really sent: one saved for another model that this one lacks reads as Default.
export function useLevel(a: AgentInfo, model: string) {
  const efforts = useApp((s) => s.settings.effort)
  const [levels, setLevels] = useState<string[]>([])
  useEffect(() => { let on = true; levelsOf(a.id, model).then((l) => on && setLevels(l)); return () => { on = false } }, [a.id, model])
  const saved = efforts?.[a.id] ?? ''
  return { levels, now: levels.includes(saved) ? saved : '', set: (v: string) => reload.settings({ effort: { ...efforts, [a.id]: v } }) }
}

// A plain list: Default first, which leaves the level to the tool, then the levels the model takes.
// Under an agent's models and in the menu beside the crew it is the same one.
export function Levels({ a, levels, now, pick }: { a: AgentInfo; levels: string[]; now: string; pick: (level: string) => void }) {
  // Devin Cloud sets no level of its own for a model it lists level by level: Wolfpack runs the middle one.
  const usual = a.cloud && levels.includes('medium') ? 'Medium, unless you pick another' : `As set up in ${a.name}`
  return (
    <div className="levels" role="group" aria-label={`Thinking level for ${a.short}`}>
      {['', ...levels].map((v) => (
        <button key={v} role="menuitemradio" aria-checked={v === now} data-level={v} className={`item level${v === now ? ' on' : ''}`} onClick={() => pick(v)}>
          <span className="grow"><b className={deepest(v) ? 'deep' : undefined}>{v ? levelName(v) : 'Default'}</b><span>{v ? levelLine(v) : usual}</span></span>
          {v === now && <IconCheck />}
        </button>
      ))}
    </div>
  )
}

const LevelIcon = ({ lit }: { lit: number }) => (
  <svg className="levelicon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    {Array.from({ length: BARS }, (_, i) => <rect key={i} x={1 + i * 3} y={10 - i * 2} width="2" height={4 + i * 2} rx=".5" data-lit={i < lit || undefined} />)}
  </svg>
)

// The main agent's level, one click from the message box. An agent without levels has no such button.
// `deep` hears of a pick, for the light that goes round the box at the two deepest.
export function ThinkingPill({ a, many, deep }: { a: AgentInfo; many: boolean; deep: (level: string) => void }) {
  const model = useApp((s) => s.settings.models)[a.id] ?? ''
  const { levels, now, set } = useLevel(a, model)
  const [picked, setPicked] = useState<string | null>(null)
  if (!levels.length) return null
  const title = `Thinking level${many ? ` for ${a.short}` : ''}`
  return (
    <Menu label={`${title}: ${now ? levelName(now) : 'Default'}`} className="thinkmenu"
      button={<><LevelIcon lit={barsOf(now, levels)} /><span key={now} className={`pilltext${deepest(now) ? ' deep' : ''}${picked === now ? ' just' : ''}`} onAnimationEnd={() => setPicked(null)}>{now ? levelName(now) : 'Thinking'}</span></>}>
      {(close) => (
        <>
          <div className="levelhead">{title}</div>
          <Levels a={a} levels={levels} now={now} pick={(v) => { close(); if (v === now) return; set(v); setPicked(v); deep(v) }} />
        </>
      )}
    </Menu>
  )
}
