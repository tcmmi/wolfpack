import type { Settings } from '../../shared/types'
import { quietWords } from '../../shared/hush'
import { reload } from '../lib/desk'
import { Toggle } from '../views/Flows'
import { TimeField } from './Picker'

// The two notification settings that come after the main switch: the sound, and the hours when
// nothing pings. The list and the badge go on showing what is happening.
export function QuietSettings({ settings }: { settings: Settings }) {
  const q = settings.quiet ?? { on: false, from: '22:00', to: '07:00' }
  const set = (patch: Partial<typeof q>) => reload.settings({ quiet: { ...q, ...patch } })
  return (
    <>
      <div className="setting">
        <div className="grow"><b>Notification sound</b><span>The sound a banner makes when a room needs you or fails. Done is always silent.</span></div>
        <Toggle on={settings.sound !== false} set={(v) => reload.settings({ sound: v })} label="Notification sound" />
      </div>
      <div className="setting">
        <div className="grow"><b>Quiet hours</b><span>{quietWords(q) || 'Between two times of day'}: no banner, sound or flashing icon on this computer. The list and the badge still show every room. The phone is still told.</span></div>
        {q.on && <span className="quiethours">
          <TimeField label="Quiet from" value={q.from} onChange={(from) => set({ from })} />
          <span aria-hidden="true">to</span>
          <TimeField label="Quiet until" value={q.to} onChange={(to) => set({ to })} />
        </span>}
        <Toggle on={q.on} set={(v) => set({ on: v })} label="Quiet hours" />
      </div>
    </>
  )
}
