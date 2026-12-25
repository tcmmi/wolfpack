import { useState, type ReactNode } from 'react'
import type { PhonePatch } from '../../shared/phone'
import { ACCESS, reason, useApp } from '../lib/desk'
import { useNow } from '../lib/now'
import { openPhone, phone, usePhone } from '../lib/phone'
import { answers } from '../lib/phonesheet'
import { Loader } from '../ui/bits'
import { Phones } from '../ui/Phones'
import { Toggle } from './Flows'
import { Picker } from '../ui/Picker'

// Settings, Phone: whether a phone may come in at all and where it then finds this computer, who
// was let in, and how much they may do. children: the second way to the rooms, through Telegram.
export function PhoneSettings({ children }: { children?: ReactNode }) {
  const { status, error } = usePhone()
  const platform = useApp((s) => s.env.platform)
  const now = useNow(30e3)
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState('')
  const set = async (patch: PhonePatch) => {
    setBusy(true)
    setTrouble('')
    try { await phone.set(patch) } catch (e) { setTrouble(reason(e)) } finally { setBusy(false) }
  }
  const line = answers(status)
  const failed = trouble || (!status && error) || ''
  // The address in use, and the others this computer has in a home network.
  const address = status?.ways.find((w) => w.id === 'home')
  return (
    <section className="group" id="set-phone">
      <h2>Phone<span className="quiet">your rooms on your phone</span></h2>
      <div className="settings">
        <div className="setting">
          <div className="grow">
            <b>Phone access</b>
            {failed ? <span className="phonebad" role="alert">{failed}</span>
              : line.tone === 'on' ? <span>{line.text} {line.home && <code>{line.home}</code>}{line.home && line.tailscale && ' and, over Tailscale, at '}{line.tailscale && <code>{line.tailscale}</code>}</span>
              : <span className={line.tone === 'bad' ? 'phonebad' : undefined}>{line.text || '\u00a0'}{line.tone === 'off' && platform === 'win32' && ' Windows may ask once whether Wolfpack may be reached in the network.'}</span>}
          </div>
          {busy && <Loader size={12} />}
          {status?.on && <button className="btn small" onClick={() => openPhone()}>Open on your phone</button>}
          {status && <Toggle on={status.on} set={(on) => void set({ on })} label="Phone access" />}
        </div>
        {!!status?.phones.length && (
          <div className="setting col">
            <Phones phones={status.phones} now={now} />
          </div>
        )}
        {status?.on && (
          <>
            <div className="setting">
              <div className="grow"><b>The most a phone may do</b><span>{ACCESS.find((a) => a.id === status.access)?.line}</span></div>
              <div className="seg" role="radiogroup" aria-label="The most a phone may do">
                {ACCESS.filter((a) => a.id !== 'full').map((a) => <button key={a.id} role="radio" aria-checked={a.id === status.access} className={a.id === status.access ? 'on' : ''} onClick={() => void set({ access: a.id as PhonePatch['access'] })}>{a.name}</button>)}
              </div>
            </div>
            <div className="setting">
              <div className="grow"><b>Let phones see the screen</b><span>A phone you let in can then ask for a picture of this PC’s whole screen, whatever is on it.</span></div>
              <Toggle on={status.screen} set={(screen) => void set({ screen })} label="Let phones see the screen" />
            </div>
            {(status.tailscale === 'on' || !status.home) && (
              <div className="setting">
                <div className="grow"><b>Answer in your home network</b><span>Turned off, phones reach this PC over Tailscale only.</span></div>
                <Toggle on={status.home} set={(home) => void set({ home })} label="Answer in your home network" />
              </div>
            )}
            <div className="setting">
              <div className="grow"><b>Keep this PC awake</b><span>While phone access is on, this PC does not go to sleep, so your phone always finds it. The screen may still turn off.</span></div>
              <Toggle on={status.awake} set={(awake) => void set({ awake })} label="Keep this PC awake" />
            </div>
            {address && status.others.length > 0 && (
              <div className="setting">
                <div className="grow"><b>Address in your network</b><span>This PC has more than one. Pick the one in the Wi-Fi your phone uses. Phones you let in before have to scan a code again.</span></div>
                <Picker label="Address in your network" mono value={address.address} choices={[{ address: address.address, name: address.name }, ...status.others].map((a) => ({ value: a.address, label: `${a.address}, ${a.name}` }))} onChange={(a) => void set({ address: a })} />
              </div>
            )}
          </>
        )}
      </div>
      {children}
    </section>
  )
}
