import { createRoot } from 'react-dom/client'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import './styles.css'
import './pages.css'
import './pictures.css'
import './phonesheet.css'
import './media.css'
import './beside.css'
import './files.css'
import './canvas.css'
import './ui/kinds'
import './git.css'
import './terminal.css'
import './rooms.css'
import './skills.css'
import './agents.css'
import './look-neyra.css'
import './themes.css'
import './styles/frame.css'
import './styles/home.css'
import './styles/surfaces.css'
import './styles/polish.css'
import './styles/forced.css'
import './styles/use.css'
import './styles/sturdy.css'
import './box.css'
import './find.css'
import './comfort.css'
import { App } from './App'
import './notify.css'
import './controls.css'
import './tips.css'
import { desk } from './lib/desk'
import { watchLeaving } from './lib/leave'
import { watchTips } from './lib/tips'
import { PhoneDesk } from './views/PhoneSheet'

// Errors anywhere in the window are kept for the report sheet, so a report says what went wrong.
addEventListener('error', (e) => { desk.call('error:log', `${e.message} at ${e.filename}:${e.lineno}`).catch(() => {}) })
addEventListener('unhandledrejection', (e) => { desk.call('error:log', String((e.reason as Error)?.stack ?? e.reason)).catch(() => {}) })

watchLeaving()
// Every title shows as the app's own hint, never as the system's tooltip.
watchTips()
// The phone's sheet and card stand beside the app, so they come up over any of its screens.
createRoot(document.getElementById('root')!).render(<><App /><PhoneDesk /></>)
