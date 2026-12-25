import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { surfacesOf, type Mode, type Theme, type ThemeId } from '../lib/themes'

// A small window in a theme's own colours in the mode that is on: the sidebar with a selected row
// in its block colour, the sheet with a strip of its ASCII ramp, and the message box with the send
// button in its accent.
export function ThemeMini({ t, mode }: { t: Theme; mode: Mode }) {
  const s = surfacesOf(t, mode)
  const tone = t[mode]
  const wolfpack = t.id === 'wolfpack'
  const vars = {
    '--tf': wolfpack ? (mode === 'dark' ? '#0a0b0d' : '#141519') : `color-mix(in oklab,#0b0c0f 80%,${tone.block})`,
    '--ts': s.sheet, '--tw': s.well, '--ti': '#ffffff',
    '--tb': wolfpack ? tone.block : `color-mix(in oklab, ${tone.block} 30%, transparent)`, '--ta': tone.accent,
  } as CSSProperties
  return (
    <span className="tmini" style={vars} aria-hidden="true">
      <span className="tside"><i /><i className="sel" /><i /><i /></span>
      <span className="tsheet">
        <span className="tglyph">{[0, 1, 2, 3, 2, 1, 2, 3, 3, 2, 1, 0].map((g, i) => <span key={i} style={{ background: tone.glyphs[g] }} />)}</span>
        <span className="tbox"><span className="tsend" /></span>
      </span>
    </span>
  )
}

// A row of theme cards: a small window, the name, and the theme's note as its title. The built in
// themes are one even row of seven; the ones a person made sit in their own row under it, with
// edit and delete on the corner.
export function ThemeCards({ themes, value, mode, pick, tools }: {
  themes: Theme[]; value: ThemeId; mode: Mode; pick: (t: ThemeId, e: MouseEvent) => void; tools?: (t: Theme) => ReactNode
}) {
  return (
    <div className="themes" role="radiogroup" aria-label="Theme">
      {themes.map((t) => (
        <div key={t.id} className="themeslot">
          <button role="radio" aria-checked={value === t.id} className={`themecard${value === t.id ? ' on' : ''}`} onClick={(e) => pick(t.id, e)} title={t.note}>
            <ThemeMini t={t} mode={mode} />
            <b>{t.name}</b>
          </button>
          {tools?.(t)}
        </div>
      ))}
    </div>
  )
}
