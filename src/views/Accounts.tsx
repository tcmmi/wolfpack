import { useEffect, useState, useSyncExternalStore } from 'react'
import { Loader } from '../ui/bits'
import { desk, reason } from '../lib/desk'

// The state of a sign in running in the main process, as it reports it.
export type SignIn = { account: string; state: 'starting' | 'waiting' | 'done' | 'failed' | 'cancelled'; url?: string; code?: string; asks?: boolean; error?: string; email?: string; plan?: string; log: string[]; quiet?: boolean }

// Sign ins as they happen, for every login at once. They are kept outside the page, so one that was
// started in a sheet is still known when the sheet is closed and the page shows it.
let all: Record<string, SignIn> = {}
const watchers = new Set<() => void>()
const put = (s: SignIn) => { all = { ...all, [s.account]: s }; watchers.forEach((w) => w()) }
desk.on('signin', (s: SignIn) => put(s))
export const useSignIns = () => useSyncExternalStore((w) => { watchers.add(w); return () => watchers.delete(w) }, () => all)
export const isLive = (s?: SignIn) => s?.state === 'starting' || s?.state === 'waiting'

// Starts the tool's own sign in for a login. It shows as starting at once, and a start that fails
// is a sign in that failed, with the reason.
export async function beginSignIn(id: string) {
  put({ account: id, state: 'starting', log: [] })
  try { await desk.call('accounts:signin', id) } catch (e) { put({ account: id, state: 'failed', error: reason(e), log: [] }) }
}

// One login's sign in: the tool's own, started from here and followed until it is written. id is
// an account, or the tool itself for the login it uses in a terminal too.
export function useSignIn(id: string) {
  const s: SignIn | undefined = useSignIns()[id]
  // One that is still going when the person comes back to it.
  useEffect(() => { desk.call('accounts:state', id).then((now: SignIn | null) => { if (now) put(now) }, () => {}) }, [id])
  return { s, live: isLive(s), start: () => beginSignIn(id) }
}

// What the person sees while signing in: that the page opened in their browser, a way to open it
// again, a device code to type there, and a field for a code the page hands back instead.
// second: for a further account, where the browser may still be signed in to the first.
export function SignInPanel({ s, tool, second, retry, terminal }: { s: SignIn; tool: string; second?: boolean; retry?: () => void; terminal?: () => void }) {
  const [code, setCode] = useState('')
  if (s.state === 'failed') return (
    <div className="signing failed" role="alert">
      <b>The sign in did not finish</b>
      <p>{s.error ?? 'No reason was given'}.</p>
      {(retry || terminal) && <div className="row">
        {retry && <button className="btn small" onClick={retry}>Try again</button>}
        {terminal && <button className="btn small quiet" onClick={terminal}>Use a terminal</button>}
      </div>}
    </div>
  )
  if (s.state !== 'starting' && s.state !== 'waiting') return null
  const opened = s.state === 'waiting' && !!s.url
  // A tool that has said nothing for a while, as Devin does: its page may be behind this window, or
  // it waits for a terminal. Wolfpack keeps watching, so a login written later still counts. The
  // terminal gets the sign in to itself, or two would wait for the same page.
  if (s.state === 'starting' && s.quiet) return (
    <div className="signing">
      <div role="status" aria-live="polite">
        <b><Loader size={12} />{tool} has not shown a sign in page yet</b>
        <p>It may have opened one in a browser window behind Wolfpack. If you see none, {terminal ? 'sign in in a terminal instead' : 'cancel and try again'}.</p>
      </div>
      <div className="row">
        {terminal && <button className="btn small" onClick={async () => { await desk.call('accounts:cancel', s.account).catch(() => {}); terminal() }}>Use a terminal</button>}
        <button className="btn small quiet" onClick={() => desk.call('accounts:cancel', s.account)}>Cancel sign in</button>
      </div>
    </div>
  )
  return (
    <div className="signing">
      <div role="status" aria-live="polite">
        <b><Loader size={12} />{opened ? 'Browser tab opened' : `Starting ${tool}’s sign in`}</b>
        <p>{opened ? 'Waiting for you to approve in the browser.' : 'The sign in page opens in your browser in a moment.'}{second && opened ? ' If the browser is still signed in with your other account, switch accounts there first.' : ''}</p>
        {s.code && <p className="signcode">Code to enter on the page: <code>{s.code}</code></p>}
      </div>
      {opened && (
        <form className="keyrow" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { desk.call('accounts:code', s.account, code); setCode('') } }}>
          <label className="grow">
            <span>The browser gave you a code instead? Paste it here.</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} autoComplete="off" />
          </label>
          <button className="btn small quiet" type="submit" disabled={!code.trim()}>Send code</button>
        </form>
      )}
      <div className="row">
        {s.url && <button className="btn small quiet" onClick={() => window.open(s.url, '_blank')}>Open the page again</button>}
        <button className="btn small quiet" onClick={() => desk.call('accounts:cancel', s.account)}>Cancel sign in</button>
      </div>
    </div>
  )
}
