import './stand'
import { createRoot } from 'react-dom/client'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '../phone.css'
import '../phonefields.css'
import touchIcon from '../../build/phone-192.png'
import { fit, wear } from './look'
import { pc } from './pc'
import { Phone } from './Phone'
import { reason } from './state'

// What stands behind # is the code that was scanned, or this phone's key. It leaves the address
// at once, before anything else can find it there.
const came = location.hash
if (came) history.replaceState(null, '', location.pathname + location.search)

// The server hands out only the files this page names, so the icon travels as one of them.
document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.setAttribute('href', touchIcon)

wear()
fit()

// A line that slept with the phone looks open and is dead: a new one whenever the page is looked
// at again, the network is back, or the browser brings the page back as it was.
const wake = () => { if (document.visibilityState === 'visible') pc.wake() }
document.addEventListener('visibilitychange', () => document.hidden ? pc.sleep() : wake())
addEventListener('online', wake)
addEventListener('pageshow', (e) => { if (e.persisted) wake() })

pc.start(came).catch((e) => pc.say(reason(e), true))
createRoot(document.getElementById('root')!).render(<Phone />)
