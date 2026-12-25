import { useId, useMemo, useState } from 'react'
import { oneLine, unwrap } from '../../shared/command'
import { IconChevron } from './icons'

// Any command the app prints. It takes one line, however long the script behind it is, and opens
// on a click. short: the part that matters here, when that is known.
export function Cmd({ command, short }: { command: string; short?: string }) {
  const full = useMemo(() => unwrap(command).trim(), [command])
  const line = useMemo(() => short ?? oneLine(command), [command, short])
  const [open, setOpen] = useState(false)
  const id = useId()
  // Room for this much is there even in the narrowest window.
  if (line === full && line.length <= 36) return <code className="cmdline">{line}</code>
  return (
    <>
      <button type="button" className="cmdline" aria-expanded={open} aria-controls={open ? id : undefined} title={open ? 'Hide the full command' : 'Show the full command'} onClick={() => setOpen(!open)}><code>{line}</code><IconChevron /></button>
      {open && <pre id={id} className="cmdfull" tabIndex={0} aria-label="Full command">{full}</pre>}
    </>
  )
}

// A command the person is asked to allow: exactly what would run, all of it, never a summary. A
// long one scrolls, so its size is said first.
export function CmdToAllow({ command }: { command: string }) {
  const lines = command.split('\n').length
  if (lines <= 8 && command.length <= 600) return <code className="cmdask">{command}</code>
  return (
    <>
      <span className="cmdsize">{lines > 1 ? `Script, ${lines} lines` : `One command, ${command.length} characters`}</span>
      <code className="cmdask long" tabIndex={0}>{command}</code>
    </>
  )
}
