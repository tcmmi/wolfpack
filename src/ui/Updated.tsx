import { useState } from 'react'
import { keep, saved } from '../lib/preferences'
import { useApp } from '../lib/desk'
import { IconClose } from './icons'

// One quiet line on Home after an update. The app ships no release notes, so it says the version
// and nothing it cannot back up.
export function Updated() {
  const version = useApp((s) => s.env.version)
  const from = useApp((s) => s.env.updated?.from)
  const [gone, setGone] = useState(() => !from || saved('updated', '') === version)
  if (gone) return null
  return (
    <p className="updline" role="status">
      <span className="grow">Updated to {version}, from {from}.</span>
      <button className="iconbtn" onClick={() => { keep('updated', version); setGone(true) }} aria-label="Dismiss"><IconClose /></button>
    </p>
  )
}
