import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { FORMER, NAME } from '../shared/former'
import { homeFolder, keyName } from './home'
import { liveDir, opens, save, saved, source, STANDARD } from './live'
import { exit } from './leaving'

// Runs before anything else and decides which Wolfpack opens: the one that shipped, or the one the
// person built in the Workshop. Theirs runs in this same process, so it needs no Electron of its
// own. Whatever they changed, this file is the one that shipped: when theirs shows nothing it
// notes why and opens the standard one again. Started with --standard, it always does.

app.setName(NAME)
// A new build is tried out unseen, with an empty profile of its own, before it opens for real.
const trial = process.env.WOLFPACK_TRIAL
if (trial && process.env.WOLFPACK_USER_DATA) app.setPath('userData', process.env.WOLFPACK_USER_DATA)
// A folder named on the command line, as the tests do, is the one that counts.
else if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', homeFolder(app.getPath('appData')))
if (trial) app.dock?.hide()
const data = app.getPath('userData')
// The keychain goes by the name the app has until it is ready.
if (keyName(data) === FORMER) { app.setName(FORMER); app.once('ready', () => app.setName(NAME)) }

function again() {
  exit.settle()
  app.relaunch({ args: process.argv.slice(1).filter((a) => a !== STANDARD), ...(process.env.APPIMAGE && { execPath: process.env.APPIMAGE }) })
  // Their way of closing may be what is broken.
  setTimeout(() => app.exit(0), 4000)
  app.quit()
}

// The folder of the person's build, when that is the one to open.
function own() {
  const s = saved(data)
  if (!s.use || !s.live || !opens(s, source(__dirname, app.getVersion()))) return ''
  if (process.argv.includes(STANDARD)) { save(data, { use: false }); return '' }
  // A click on the icon while it runs only brings its window forward.
  if (!app.requestSingleInstanceLock()) return ''
  const dir = liveDir(data, s.live), starts = s.starts ?? 0
  // One that has worked before gets a second go, since it may just have been closed very fast.
  const why = !existsSync(join(dir, 'out', 'main.cjs')) ? 'Your version is no longer in its folder.'
    : starts > (s.shown ? 1 : 0) ? 'Your version closed before anything appeared in its window.' : ''
  save(data, why ? { use: false, starts: 0, failed: why } : { starts: starts + 1 })
  return why ? '' : dir
}

function open(dir: string) {
  process.env.WOLFPACK_WORKSHOP = dir
  const trouble: string[] = []
  let shown = false, broken = false
  const note = (what: unknown) => {
    if (shown) return
    const text = what instanceof Error ? what.stack ?? what.message : String(what)
    trouble.push(text)
    if (trial) console.error(text)
  }
  const fatal = (what: unknown) => { broken = true; note(what) }
  const failed = (why: string) => {
    if (trial) { console.error(why); return app.exit(1) }
    save(data, { use: false, starts: 0, failed: why, log: trouble.join('\n').slice(-4000) })
    again()
  }
  // With a listener of ours, one of theirs that fails before it catches its own errors puts up no
  // system dialog either.
  process.on('uncaughtException', fatal)
  process.on('unhandledRejection', note)
  if (!trial) app.on('second-instance', (_e, argv) => { if (argv.includes(STANDARD)) { save(data, { use: false }); again() } })
  app.on('web-contents-created', (_e, page) => {
    page.on('console-message', (e) => { if (e.level === 'error') (/^Uncaught/.test(e.message) ? fatal : note)(e.message) })
    page.on('preload-error', (_e, _path, error) => fatal(error))
    page.on('did-fail-load', (_e, _code, what, url) => fatal(`${url}: ${what}`))
    page.on('render-process-gone', (_e, d) => fatal(`The page stopped: ${d.reason}`))
  })
  try { require(join(dir, 'out', 'main.cjs')) } catch (e) { note(e); return failed('Your version could not start.') }
  // Seconds it was running, so a computer that slept in between does not use them up. Once it is
  // broken there is little left to wait for.
  let left = trial ? 30 : 45
  const tick = setInterval(() => {
    if (!trial && !saved(data).starts) { shown = true; return clearInterval(tick) }
    left -= broken ? 5 : 1
    if (left > 0) return
    clearInterval(tick)
    failed('Nothing appeared in the window of your version.')
  }, 1000)
}

const dir = trial || own()
delete process.env.WOLFPACK_WORKSHOP
if (dir) open(dir)
else require(join(__dirname, 'main.cjs'))
