import { useEffect, useRef, useState } from 'react'
import { desk, reason, reload } from '../lib/desk'
import { INSTALL } from '../lib/install'

// How a command line tool gets onto this computer: the line its makers publish, to copy or to run
// in a terminal the person can watch. Nothing is installed out of sight.
// watch: the command to look for every few seconds, so the page moves on by itself once it is there,
// whether the line ran from here or in a terminal of the person's own.
export function InstallBox({ tool, name, maker, watch, found }: { tool: string; name: string; maker?: string; watch?: string; found?: () => void }) {
  const how = INSTALL[tool]
  const [copied, setCopied] = useState(false)
  const [opened, setOpened] = useState(false)
  const [error, setError] = useState('')
  const then = useRef(found)
  then.current = found
  useEffect(() => {
    if (!watch) return
    let on = true
    const t = setInterval(async () => {
      const there: Record<string, boolean> = await desk.call('connector:installed', [watch]).catch(() => ({}))
      if (!on || !there?.[watch]) return
      clearInterval(t)
      await reload.agents().catch(() => {})
      if (on) then.current?.()
    }, 3000)
    return () => { on = false; clearInterval(t) }
  }, [watch])
  const copy = () => { navigator.clipboard.writeText(how!.cmd!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600) }, (e) => setError(reason(e))) }
  const install = async () => {
    setError('')
    try {
      if (await desk.call('agents:install', tool)) setOpened(true)
      else setError(`There is no install line for ${name} on this system.`)
    } catch (e) { setError(`The terminal did not open: ${reason(e)}. Copy the line and run it in a terminal of your own.`) }
  }
  const site = how?.url.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')
  return (
    <div className="installing">
      {how?.cmd ? (
        <>
          <p>Install runs this line{maker ? ` from ${maker}` : ''} in a terminal you can watch.</p>
          <div className="installline">
            <code>{how.cmd}</code>
            <button className="btn small quiet" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <div className="row">
            <button className="btn small" onClick={install}>Install</button>
            <a className="hint" href={how.url} target="_blank" rel="noreferrer">{site}</a>
          </div>
        </>
      ) : how ? <p>{name} has no install line for this system. Get it at <a href={how.url} target="_blank" rel="noreferrer">{site}</a>.</p>
        : <p>Install {name} the way its makers describe, then come back.</p>}
      {watch && <p className="hint" role="status">{opened ? 'A terminal opened. ' : ''}Wolfpack looks for {name} every few seconds and carries on when it is there.</p>}
      {error && <p className="hint bad" role="alert">{error}</p>}
    </div>
  )
}
