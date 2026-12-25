import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ageOf } from '../../shared/limits'
import { newer, toolFor, type ToolUpdate, type ToolVersion } from '../../shared/versions'
import type { Account, AgentInfo, AgyState, AgyWay, Connector, PlanLimits, PlanWindow, Settings } from '../../shared/types'
import { InstallBox } from '../ui/Install'
import { LocalSetupBox } from '../ui/Local'
import { nameIn, type Offered } from '../lib/modelnames'
import { Picker, Suggest } from '../ui/Picker'
import { hasPerks, Perks, Trouble, when } from '../ui/PlanLimits'
import { Loader, Mark, Meter, Sure } from '../ui/bits'
import { IconCheck, IconClose } from '../ui/icons'
import { APIS } from '../lib/apis'
import { backIn, desk, money, now, reason, reload, tokens, useApp } from '../lib/desk'
import { useNow } from '../lib/now'
import { useModal } from '../lib/modal'
import { namesOf, planOf, standing, takesMany, toolOf, type Now } from '../lib/seats'
import { SignInPanel, useSignIn } from './Accounts'
import { removeConnector } from './Connect'
import { Toggle } from './Flows'

// Escape closes the sheet on top and no other. A control that used the key itself, such as a
// button asking twice, keeps it.
export function useEscape(close: () => void) {
  const box = useRef<HTMLDivElement>(null)
  const leave = useRef(close)
  leave.current = close
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const all = document.querySelectorAll('.scrim:not(.leaving) [role=dialog]')
      if (all[all.length - 1] === box.current) leave.current()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  return box
}

const copyOf = (text: string, done: () => void, say: (t: string) => void) => navigator.clipboard.writeText(text).then(done, (e) => say(reason(e)))

// Paused, the crew hands an agent no work until it is resumed.
export const setPaused = (id: string, paused: boolean) => {
  const others = now().settings.disabled.filter((d) => d !== id)
  return reload.settings({ disabled: paused ? [...others, id] : others })
}

// What taking an agent away means for it, if it can be: an added account, the person's own command
// or API, or a maker's API by its key. A tool installed on this computer stays listed.
export function removes(a: AgentInfo, settings: Pick<Settings, 'accounts' | 'connectors'>): 'account' | 'own' | 'key' | null {
  if (settings.accounts?.some((x) => x.id === a.id)) return 'account'
  if (settings.connectors?.some((c) => c.id === a.id)) return 'own'
  return a.found && APIS.find((p) => p.agent === a.id)?.key ? 'key' : null
}

// Takes it away, and says what happened.
export async function removeAgent(a: AgentInfo, say: (t: string) => void) {
  const { settings } = now()
  const account = settings.accounts?.find((x) => x.id === a.id)
  const key = APIS.find((p) => p.agent === a.id)?.key
  if (account) { await desk.call('accounts:remove', a.id); await reload.agents().catch(() => {}); say(`${account.name} removed and signed out on this computer`) }
  else if (settings.connectors?.some((c) => c.id === a.id)) { await removeConnector(a.id, settings.connectors); say(`${a.name} removed`) }
  else if (key) { await desk.call('keys:set', key, ''); await reload.agents(); say(`${a.name}: key removed`) }
}

// Everything about one agent: what it runs on and what that has left, what it answers with, what
// it may spend, and the ways to sign in again, pause it or take it away.
export function AgentSheet({ id, renaming, close, add, say }: { id: string; renaming?: boolean; close: () => void; add: (tool: string) => void; say: (t: string) => void }) {
  useModal()
  const box = useEscape(close)
  const agents = useApp((s) => s.agents)
  const settings = useApp((s) => s.settings)
  const limits = useApp((s) => s.limits)
  const ledger = useApp((s) => s.ledger)
  const a = agents.find((x) => x.id === id)
  // Removed, here or in another window: there is nothing left to show.
  useEffect(() => { if (!a) close() }, [a])
  // While this agent is out on a limit, its sheet counts down to when it is back.
  const at = useNow(1000, (ledger?.spent[a?.id ?? '']?.until ?? 0) > Date.now())
  if (!a) return null

  const connectors = settings.connectors ?? []
  const connector = connectors.find((c) => c.id === a.id)
  const account = settings.accounts?.find((x) => x.id === a.id)
  const api = APIS.find((p) => p.agent === a.id)
  const now: Now = { settings, limits, spent: ledger?.spent, today: ledger?.today, at }
  const s = standing(a, now)
  const names = namesOf(a, agents, connectors)
  const l = limits[a.id]
  const off = settings.disabled.includes(a.id)
  const failed = (e: unknown) => say(reason(e))
  const toggle = () => setPaused(a.id, !off).catch(failed)
  const rename = async (name: string) => {
    if (account) { await desk.call('accounts:rename', a.id, name); await reload.agents().catch(() => {}) }
    else if (connector) await reload.settings({ connectors: connectors.map((c) => (c.id === a.id ? { ...c, name } : c)) })
  }
  const remove = async () => {
    try { await removeAgent(a, say); close() } catch (e) { failed(e) }
  }
  const tool = toolOf(a)
  // Claude Code and Codex sign in from here, and so does Antigravity on a Google account. Any
  // other tool signs in by itself, in a terminal.
  const browser = !connector && (takesMany(a.kin ?? a.id) || a.id === 'antigravity')
  const title = `${names.product}${names.own ? `, ${names.own}` : ''}`
  // One that works on its tool's own computers signs in with that tool and is billed to it.
  const host = (a.cloud && agents.find((x) => x.id === a.cloud)?.name) || names.product

  return (
    <div className="scrim center" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} className="sheetcard agentsheet" role="dialog" aria-modal="true" aria-labelledby="agentsheet-title" data-agent={a.id}>
        <header>
          <Mark seed={a.mark} size={28} />
          <div className="grow">
            {names.maker && <p className="by">{names.maker}</p>}
            <Title id="agentsheet-title" text={title} name={account?.name ?? connector?.name} rename={account || connector ? rename : undefined} start={renaming} failed={failed} />
          </div>
          <button className="iconbtn" onClick={close} aria-label="Close"><IconClose /></button>
        </header>

        {s.is !== 'ready' && (
          <section className={`trouble${s.tone ? ` ${s.tone}` : ''}`}>
            <p className="headline">{s.word}</p>
            {s.is === 'off' && <><p className="detail">The room does not hand it work while it is paused.</p><div className="row"><button className="btn small" onClick={toggle}>Resume</button></div></>}
            {s.is === 'missing' && (tool
              ? <InstallBox tool={tool} name={names.product} maker={names.maker} watch={a.bin} />
              : <p className="detail">Wolfpack does not find <code>{connector?.command || a.bin}</code> on this computer. Install it, or change the command below.</p>)}
            {s.is === 'broken' && <><p className="detail">{a.note}</p>{tool && <InstallBox tool={tool} name={names.product} maker={names.maker} />}</>}
            {(s.is === 'old' || (s.is === 'unready' && a.via !== 'local')) && a.note && <p className="detail">{a.note}</p>}
            {s.is === 'unready' && a.setup && <LocalSetupBox a={a} say={say} />}
            {s.is === 'limit' && <>
              <p className="detail">Back at {when(s.until!)} · back in <span className="liveback">{backIn(s.until!, at)}</span>. Until then the room hands its work to the next agent in the crew.</p>
              <div className="row"><button className="btn small quiet" onClick={() => { desk.call('spent:clear', a.id).catch(failed); say(`${a.short} is back in rotation`) }}>Back already? Clear the limit</button></div>
            </>}
            {s.is === 'budget' && <p className="detail">{money(ledger?.today[a.id]?.cost ?? 0)} of {money(settings.budgets[a.id] ?? 0)} used today. Raise the daily budget below, or wait for tomorrow.</p>}
            {s.is === 'out' && a.id !== 'antigravity' && (browser
              ? <Login id={a.id} tool={names.product} second={!!a.kin} say={say} />
              : <Terminal id={a.id} tool={host} say={say} />)}
          </section>
        )}

        {a.via === 'cli' && !connector && a.found && (a.ready || s.is === 'off') && (
          <section>
            {a.ready && (!a.cloud || l?.plan || a.account?.plan) && (
              <KV label="Plan">
                <p className="planline"><b>{planOf(a, now)}</b>{a.account?.email && <span>{a.account.email}</span>}</p>
                {l && <Limits l={l} />}
              </KV>
            )}
            {a.cloud && (
              <KV label="Works on">
                <p className="hint">Its own computer in the cloud, never this one, billed to your {host} account. It takes the room folder’s GitHub repo once GitHub is connected in {host}’s settings, and hands changes back as a pull request. It runs in rooms set to Auto or Full access.</p>
              </KV>
            )}
            {a.id === 'antigravity'
              ? <AgyWays a={a} say={say} />
              : <KV label="Sign in">{browser ? <Login id={a.id} tool={names.product} second={!!a.kin} signed={a.ready} say={say} /> : <Terminal id={a.id} tool={host} say={say} />}</KV>}
            {(a.also ?? []).map((twin) => {
              const acc = settings.accounts?.find((x) => x.id === twin)
              return acc ? <Twin key={twin} acc={acc} a={a} say={say} /> : null
            })}
            {takesMany(a.kin ?? a.id) && <p className="hint">To use two {agents.find((x) => x.id === (a.kin ?? a.id))?.name ?? names.product} accounts at once, <button className="linkbtn" onClick={() => add(a.kin ?? a.id)}>add another one</button>. When one reaches its limit, the next carries the same session on.</p>}
          </section>
        )}
        {a.id === 'antigravity' && s.is === 'out' && <section><AgyWays a={a} say={say} /></section>}

        {connector && <section><ConnectorFields c={connector} connectors={connectors} say={say} /></section>}
        {api?.key && <section><KeyField name={api.key} url={api.keyUrl} hint={api.hint} found={a.found} say={say} /></section>}

        {a.found && (
          <section>
            {a.many && <PaidField a={a} say={say} />}
            {(a.via !== 'local' || a.ready) && <ModelField a={a} say={say} />}
            {a.via === 'local' && <AddressField a={a} say={say} />}
            {a.via === 'local' && a.ready && a.setup && a.id === 'ollama' && <LocalSetupBox a={a} say={say} />}
            {a.via !== 'local' && <BudgetField a={a} say={say} />}
            <Week a={a} />
            <Version a={a} say={say} />
          </section>
        )}

        {(a.found || account || connector) && (
          <footer className="foot">
            {a.found && s.is !== 'off' && <button className="btn small quiet" onClick={toggle}>Pause</button>}
            <span className="grow" />
            {(account || connector || (api?.key && a.found)) && (
              <Sure className="btn small quiet danger" act={remove}>{(sure) => (sure ? (account ? 'Remove and sign out' : api ? 'Remove the key' : 'Remove it') : api ? 'Remove key' : 'Remove')}</Sure>
            )}
          </footer>
        )}
      </div>
    </div>
  )
}

export function KV({ label, children }: { label: string; children: ReactNode }) {
  return <div className="kv"><span>{label}</span><div>{children}</div></div>
}

// The sheet's name. An account and a connector carry a name the person gave, which changes in place.
function Title({ id, text, name, rename, start, failed }: { id: string; text: string; name?: string; rename?: (name: string) => Promise<void>; start?: boolean; failed: (e: unknown) => void }) {
  const [on, setOn] = useState(!!start && !!rename)
  const [value, setValue] = useState(name ?? '')
  if (!on) return (
    <div className="row">
      <h2 id={id}>{text}</h2>
      {rename && <button className="linkbtn" onClick={() => { setValue(name ?? ''); setOn(true) }}>Rename</button>}
    </div>
  )
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); if (value.trim()) rename!(value.trim()).then(() => setOn(false), failed) }}>
      <h2 id={id} className="sr">{text}</h2>
      <input value={value} maxLength={40} autoFocus aria-label="Name" onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setOn(false) } }} />
      <button className="btn small" type="submit" disabled={!value.trim()}>Save</button>
      <button className="btn small quiet" type="button" onClick={() => setOn(false)}>Cancel</button>
    </form>
  )
}

// Every window the provider reports, with what is left and when it starts over, then what the plan
// gives on top. A number that is not from just now says when it was read.
function Limits({ l }: { l: PlanLimits }) {
  const row = (w: PlanWindow) => {
    const age = ageOf(w, l.at)
    const left = Math.max(0, 1 - w.used)
    const low = age !== 'over' && left < 0.15
    return (
      <div key={w.id} className={`limitrow${low ? ' low' : ''}${age === 'now' ? '' : ' stale'}`}>
        <span>{w.label}</span>
        <Meter value={age === 'over' ? 0 : left} cells={20} tone={low ? 'warn' : undefined} />
        <b>{age === 'over' ? 'not read' : `${Math.round(left * 100)}% left`}</b>
        <small>{age === 'over' ? `since ${when(w.resets ?? w.at ?? l.at)}` : age === 'old' ? `read ${when(w.at ?? l.at)}` : w.resets ? `resets ${when(w.resets)}` : w.used === 0 ? 'not started' : ''}</small>
      </div>
    )
  }
  const x = l.extra
  const sum = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: x!.currency })
  return (
    <>
      {l.windows.length > 0 && <div className="meters">{l.windows.map(row)}</div>}
      {x && <p className="detail">Extra usage: {x.cap ? `${sum(x.spent)} of ${sum(x.cap)}` : `${sum(x.spent)} spent, no monthly cap`}</p>}
      {l.credits && <p className="detail">{l.credits.unlimited ? 'Unlimited credits' : `${l.credits.left!.toLocaleString('en-US')} credits left`}</p>}
      <Trouble l={l} className="detail" />
      {hasPerks(l) && <div className="perks"><Perks l={l} /></div>}
    </>
  )
}

// The tool's own sign in, started and followed from here.
function Login({ id, tool, signed, second, say }: { id: string; tool: string; signed?: boolean; second?: boolean; say: (t: string) => void }) {
  const { s, live, start: begin } = useSignIn(id)
  const terminal = async () => { if (await desk.call('accounts:terminal', id).catch((e: unknown) => { say(reason(e)); return false })) say('A terminal opened for the sign in. Press Check again when you are through.') }
  return (
    <div className="login">
      {s && (live || s.state === 'failed') && <SignInPanel s={s} tool={tool} second={second} retry={begin} terminal={terminal} />}
      {!live && s?.state !== 'failed' && (
        <div className="row">
          <button className={`btn small${signed ? ' quiet' : ''}`} onClick={begin}>{signed ? 'Sign in again' : 'Sign in'}</button>
          {!signed && <button className="btn small quiet" onClick={terminal}>Use a terminal</button>}
        </div>
      )}
    </div>
  )
}

// A tool that signs in by itself: a terminal with its own sign in, and a look afterwards.
function Terminal({ id, tool, say }: { id: string; tool: string; say: (t: string) => void }) {
  const open = async () => {
    try {
      if (await desk.call('accounts:terminal', id)) say(`A terminal opened with ${tool}’s own sign in. Press Check again when you are through.`)
      else say(`${tool} has no sign in that Wolfpack can open. Start it in a terminal once.`)
    } catch (e) { say(reason(e)) }
  }
  return <div className="row"><button className="btn small quiet" onClick={open}>Sign in in a terminal</button></div>
}

// An account signed in to the very login this agent already is. It is one plan and one crewmate,
// so only this one is listed; here is where that is said, with the two ways out.
function Twin({ acc, a, say }: { acc: Account; a: AgentInfo; say: (t: string) => void }) {
  const { s, live, start } = useSignIn(acc.id)
  const remove = async () => {
    try { await desk.call('accounts:remove', acc.id); await reload.agents().catch(() => {}); say(`${acc.name} removed. ${a.name} stays signed in.`) } catch (e) { say(reason(e)) }
  }
  return (
    <div className="twin">
      <p role="status"><b>{acc.name}</b> is the same login as {a.name}{a.account?.email ? ` (${a.account.email})` : ''}, so it counts as one agent and is shown once.</p>
      {s && (live || s.state === 'failed') && <SignInPanel s={s} tool={a.name} second retry={start} />}
      <div className="row">
        {!live && <button className="btn small quiet" onClick={start}>Use another account</button>}
        <Sure className="btn small quiet danger" act={remove}>{(sure) => (sure ? 'Remove it' : 'Remove')}</Sure>
      </div>
    </div>
  )
}

// Antigravity runs on the person's Google account or on a Gemini API key, the one Gemini API uses.
// Google allows both; the login stays with Antigravity, which signs in and out by itself.
const WAYS: { id: AgyWay; name: string }[] = [{ id: 'login', name: 'Google account' }, { id: 'key', name: 'Gemini API key' }]
function AgyWays({ a, say }: { a: AgentInfo; say: (t: string) => void }) {
  const chosen = useApp((s) => s.settings.antigravity)
  const [state, setState] = useState<AgyState | null>(null)
  const { s, live, start: begin } = useSignIn(a.id)
  const [busy, setBusy] = useState(false)
  useEffect(() => { desk.call('agents:agy').then(setState, (e) => say(reason(e))) }, [a.ready, a.account?.email, chosen, s?.state])
  const way = chosen ?? state?.way ?? 'login'
  if (!state) return null
  const pick = async (antigravity: AgyWay) => {
    setBusy(true)
    try { await reload.settings({ antigravity }); await reload.agents() } catch (e) { say(reason(e)) } finally { setBusy(false) }
  }
  const terminal = async () => { if (await desk.call('accounts:terminal', a.id).catch((e: unknown) => { say(reason(e)); return false })) say('A terminal opened for the sign in. Press Check again when you are through.') }
  return (
    <>
      <KV label="Runs on">
        <div className="seg" role="radiogroup" aria-label="Runs on">
          {WAYS.map((w) => <button key={w.id} type="button" role="radio" aria-checked={way === w.id} className={way === w.id ? 'on' : ''} disabled={busy} onClick={() => { if (way !== w.id || !chosen) pick(w.id) }}>{w.name}</button>)}
        </div>
        <p className="hint">{way === 'key' ? 'Pays per token, with a free allowance. It is the same key Gemini API uses.' : state.signedIn ? `Signed in${state.email ? ` as ${state.email}` : ''}. Uses the plan of that account, the free one too.` : 'Uses the plan of your Google account, the free one too.'} Google allows apps to run Antigravity either way: <a href="https://antigravity.google/terms" target="_blank" rel="noreferrer">its terms, section{'\u00a0'}6</a>.</p>
      </KV>
      {way === 'key' && <KeyField name="google" url="https://aistudio.google.com/apikey" hint="AIza…" found={state.key} say={say} />}
      {way === 'login' && (
        <KV label="Sign in">
          <div className="login">
            {s && (live || s.state === 'failed') && <SignInPanel s={s} tool={a.name} retry={begin} terminal={terminal} />}
            {!live && s?.state !== 'failed' && (
              <div className="row">
                <button className={`btn small${state.signedIn ? ' quiet' : ''}`} onClick={begin}>{state.signedIn ? 'Use another account' : 'Sign in with Google'}</button>
                {!state.signedIn && <button className="btn small quiet" onClick={terminal}>Use a terminal</button>}
              </div>
            )}
          </div>
        </KV>
      )}
    </>
  )
}

// A key in the keychain: never shown again, only that one is there, and replaced or removed.
export function KeyField({ name, url, hint, found, say }: { name: string; url?: string; hint?: string; found?: boolean; say: (t: string) => void }) {
  const [value, setValue] = useState('')
  const [masked, setMasked] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => { desk.call('keys').then((k: Record<string, string>) => setMasked(k?.[name] ?? ''), (e) => say(reason(e))) }, [name, found])
  const save = async (key: string) => {
    setSaving(true)
    try {
      await desk.call('keys:set', name, key)
      setValue('')
      setMasked(key ? '••••••••' : '')
      say(key ? 'Key saved' : 'Key removed')
      await reload.agents()
    } catch (e) { say(reason(e)) } finally { setSaving(false) }
  }
  return (
    <KV label="API key">
      <form className="keyrow" onSubmit={(e) => { e.preventDefault(); if (value.trim()) save(value) }}>
        <input className="grow" type="password" aria-label="API key" autoComplete="off" spellCheck={false} placeholder={masked ? `Saved (${masked}), type to replace` : hint ?? 'Paste the key'} value={value} onChange={(e) => setValue(e.target.value)} />
        <button className="btn small" type="submit" disabled={!value.trim() || saving}>{saving ? <Loader size={10} /> : 'Save'}</button>
      </form>
      <p className="hint">{url && <>Get one at <a href={url} target="_blank" rel="noreferrer">{url.replace('https://', '')}</a>. </>}Sealed with the system keychain.</p>
    </KV>
  )
}

// What a connector the person added is made of. An API has an address, a key and headers, kept in
// the keychain where they may hold a secret; a command of their own has what starts it.
function ConnectorFields({ c, connectors, say }: { c: Connector; connectors: Connector[]; say: (t: string) => void }) {
  const [headers, setHeaders] = useState('')
  const [key, setKey] = useState('')
  const [kept, setKept] = useState(false)
  const [keyKept, setKeyKept] = useState(false)
  const [saving, setSaving] = useState(false)
  const put = (patch: Partial<Connector>) => reload.settings({ connectors: connectors.map((x) => (x.id === c.id ? { ...x, ...patch } : x)) }).catch((e) => say(reason(e)))
  useEffect(() => { if (c.kind !== 'cli') desk.call('keys').then((k: Record<string, string>) => { setKept(!!k?.[`conn:${c.id}:headers`]); setKeyKept(!!k?.[`conn:${c.id}`]) }, () => {}) }, [c.id, c.kind])
  // The key and the headers are both sealed in the keychain, so one Save keeps whichever was typed.
  const saveSecrets = async () => {
    setSaving(true)
    try {
      if (key.trim()) { await desk.call('keys:set', `conn:${c.id}`, key.trim()); setKeyKept(true); setKey('') }
      if (headers.trim()) { await desk.call('keys:set', `conn:${c.id}:headers`, headers.trim()); setKept(true); setHeaders('') }
      say(key.trim() && headers.trim() ? 'Key and headers saved' : key.trim() ? 'Key saved' : 'Headers saved')
      await reload.agents()
    } catch (e) { say(reason(e)) } finally { setSaving(false) }
  }
  const text = (label: string, key: 'base' | 'command' | 'args', placeholder: string, hint?: ReactNode) => (
    <KV label={label}>
      <input key={c[key]} aria-label={label} defaultValue={c[key] ?? ''} placeholder={placeholder} spellCheck={false}
        onBlur={(e) => { const v = e.target.value.trim(); if (v !== (c[key] ?? '')) put({ [key]: v }) }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      {hint && <p className="hint">{hint}</p>}
    </KV>
  )
  if (c.kind === 'cli') return (
    <>
      {text('Command', 'command', 'aider, or /path/to/tool')}
      {text('Arguments', 'args', '--message {prompt}', <>{'{prompt}'} is the request, {'{file}'} a file holding it, {'{model}'}, {'{effort}'} and {'{cwd}'} as named. Without them the request goes to standard input.</>)}
      <KV label="It answers in">
        <div className="seg" role="radiogroup" aria-label="It answers in">
          <button type="button" role="radio" aria-checked={c.output !== 'stream-json'} className={c.output !== 'stream-json' ? 'on' : ''} onClick={() => put({ output: 'text' })}>Plain text</button>
          <button type="button" role="radio" aria-checked={c.output === 'stream-json'} className={c.output === 'stream-json' ? 'on' : ''} onClick={() => put({ output: 'stream-json' })}>Claude style JSON</button>
        </div>
        <p className="hint">A command of your own runs with your permissions. The access mode in the message box cannot limit it, so use tools you trust.</p>
      </KV>
    </>
  )
  return (
    <>
      {text('Address', 'base', 'https://api.example.com/v1')}
      <KV label="API key">
        <input type="password" aria-label="API key" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)}
          placeholder={keyKept ? 'Saved in the keychain, type to replace' : 'Leave empty if the server needs none'} />
      </KV>
      <KV label="Extra headers">
        <textarea rows={2} aria-label="Extra headers" spellCheck={false} value={headers} onChange={(e) => setHeaders(e.target.value)}
          placeholder={kept ? 'Saved in the keychain, type to replace' : 'One a line, like x-plan: go'} />
        <p className="hint">Sealed with the system keychain.</p>
        <div className="row">
          <button className="btn small" disabled={(!key.trim() && !headers.trim()) || saving} onClick={saveSecrets}>{saving ? <Loader size={10} /> : 'Save'}</button>
          {kept && <button className="btn small quiet" onClick={() => { setHeaders(''); desk.call('keys:set', `conn:${c.id}:headers`, '').then(() => { setKept(false); say('Headers removed') }, (e) => say(reason(e))) }}>Remove headers</button>}
        </div>
      </KV>
    </>
  )
}

// For an agent that sells many makers' models, as OpenCode and OpenRouter do: whether only free ones
// are offered and run, or paid ones too. Back to free only, a paid model picked before goes back to
// the default.
function PaidField({ a, say }: { a: AgentInfo; say: (t: string) => void }) {
  const paid = useApp((s) => !!s.settings.paid?.[a.id])
  const set = async (on: boolean) => {
    try {
      // Always from the settings as they are now: another agent's pick may have changed meanwhile.
      await reload.settings({ paid: { ...(now().settings.paid ?? {}), [a.id]: on } })
      const was = now().settings.models[a.id]
      if (on || !was) return
      const offered: unknown = await desk.call('agents:models', a.id)
      // Switched on again while it looked, the list came back empty, or the pick is still offered: kept.
      const s = now().settings
      if (s.paid?.[a.id] || s.models[a.id] !== was || !Array.isArray(offered) || !offered.length || (offered as Offered[]).some((m) => m.id === was)) return
      await reload.settings({ models: { ...s.models, [a.id]: '' } })
    } catch (e) { say(reason(e)) }
  }
  return (
    <KV label="Paid models">
      <Toggle on={paid} set={(on) => void set(on)} label="Paid models" />
      <p className="hint">{paid ? 'Paid models are offered and run too, billed to the key or account this agent uses.' : 'Only models that cost nothing are offered and run.'}</p>
    </KV>
  )
}

const OTHER = '__other'
// The model an agent answers with. A short list is a plain select; a long one, as OpenRouter's, a
// field with suggestions. Another model by name is always possible.
function ModelField({ a, say }: { a: AgentInfo; say: (t: string) => void }) {
  const models = useApp((s) => s.settings.models)
  // Read again when paid models are allowed or no longer are: the list follows that.
  const paid = useApp((s) => !!s.settings.paid?.[a.id])
  const [offered, setOffered] = useState<Offered[]>((a.models ?? []).map((id) => ({ id })))
  const [error, setError] = useState('')
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    let on = true
    desk.call('agents:models', a.id).then((r: Offered[] | { error: string }) => { if (on) Array.isArray(r) ? setOffered(r) : setError(r?.error ?? '') }, (e) => { if (on) setError(reason(e)) })
    return () => { on = false }
  }, [a.id, a.found, a.ready, paid])
  const list = offered.map((m) => m.id)
  const name = (m: string) => nameIn(offered, m)
  const value = models[a.id] ?? ''
  const save = (m: string) => { if (m !== value) reload.settings({ models: { ...models, [a.id]: m } }).catch((e) => say(reason(e))) }
  const usual = a.via === 'cli' ? 'Default, as set up in the tool' : a.model && !value ? `Default, now ${name(a.model)}` : a.via === 'local' ? 'Default' : 'Default, picked for you'
  const few = list.length > 0 && list.length <= 40 && !typing
  return (
    <KV label="Model">
      {few ? (
        <Picker label="Model" value={value} onChange={(m) => (m === OTHER ? setTyping(true) : save(m))}
          choices={[{ value: '', label: usual }, ...list.map((m) => ({ value: m, label: name(m) })), ...(value && !list.includes(value) ? [{ value, label: name(value) }] : []), { value: OTHER, label: 'Another model by name…' }]} />
      ) : (
        <>
          <Suggest label="Model" value={value} options={list.slice(0, 400)} placeholder={usual} autoFocus={typing}
            done={(m) => { save(m.trim()); if (typing && list.length <= 40) setTyping(false) }} />
          {list.length > 40 && <p className="hint">{list.length} to choose from. Leave it empty for the default.</p>}
        </>
      )}
      {error && <p className="hint bad" role="alert">The list of models could not be read: {error}</p>}
    </KV>
  )
}

function BudgetField({ a, say }: { a: AgentInfo; say: (t: string) => void }) {
  const budgets = useApp((s) => s.settings.budgets)
  const budget = budgets[a.id] ?? 0
  return (
    <KV label="Daily budget">
      <input key={budget} className="short" type="number" min={0} step={0.5} aria-label="Daily budget in US dollars" placeholder="No limit" defaultValue={budget || ''}
        onBlur={(e) => { const v = Math.max(0, Number(e.target.value) || 0); if (v !== budget) reload.settings({ budgets: { ...budgets, [a.id]: v } }).catch((x) => say(reason(x))) }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      <p className="hint">US dollars at list prices. Over it, the room moves work to the next agent.</p>
    </KV>
  )
}

// A local server on another port, another computer on the network or in a container.
const USUAL: Record<string, string> = { ollama: 'http://127.0.0.1:11434', lmstudio: 'http://127.0.0.1:1234', llamacpp: 'http://127.0.0.1:8080' }
function AddressField({ a, say }: { a: AgentInfo; say: (t: string) => void }) {
  const endpoints = useApp((s) => s.settings.endpoints) ?? {}
  const value = endpoints[a.id] ?? ''
  return (
    <KV label="Address">
      <input key={value} aria-label="Address" placeholder={USUAL[a.id]} defaultValue={value} spellCheck={false}
        onBlur={(e) => { const v = e.target.value.trim(); if (v !== value) reload.settings({ endpoints: { ...endpoints, [a.id]: v } }).catch((x) => say(reason(x))) }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      <p className="hint">Leave empty when {a.short} runs on this computer at its usual port.</p>
    </KV>
  )
}

// What it did in the last seven days, counted from the ledger. Nothing where nothing was used.
function Week({ a }: { a: AgentInfo }) {
  const ledger = useApp((s) => s.ledger)
  const week = ledger?.week[a.id]
  const wins = ledger?.arena[a.id] ?? 0
  const all = week ? week.input + week.output + week.cached : 0
  if (!all && !wins) return null
  const read = week ? week.input + week.cached : 0
  return (
    <KV label="This week">
      <p className="week">
        {all > 0 && <span><b>{tokens(all)}</b> tokens</span>}
        {week && week.cached > 0 && read > 0 && <span><b>{Math.round((week.cached / read) * 100)}%</b> read from cache</span>}
        {week && week.cost > 0 && <span><b>{money(week.cost)}</b> at list prices</span>}
        {wins > 0 && <span><b>{wins}</b> side by side {wins === 1 ? 'win' : 'wins'}</span>}
      </p>
    </KV>
  )
}

// The tool's version, and its update where one is out: what is installed, what is new, the button,
// and how the update goes, all in this one line. Nothing is shown when nothing is known.
function Version({ a, say }: { a: AgentInfo; say: (t: string) => void }) {
  const tool = toolFor(a)
  const [row, setRow] = useState<ToolVersion | null>(null)
  const [job, setJob] = useState<ToolUpdate | undefined>()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!tool) return
    let on = true
    desk.call('tools:versions').then((list: ToolVersion[]) => { if (!on) return; const mine = list.find((x) => x.id === tool) ?? null; setRow(mine); setJob(mine?.update) }, (e) => say(reason(e)))
    return () => { on = false }
  }, [tool, a.version])
  useEffect(() => desk.on('tools:update', (u: ToolUpdate) => { if (u.id === tool) setJob(u) }), [tool])
  const installed = row?.installed ?? a.version
  if (a.via !== 'cli' || !installed) return null
  const out = row && newer(row.newest, installed) ? row.newest : undefined
  const update = () => desk.call('tools:update', tool).catch((e) => say(reason(e)))
  const going = job?.state === 'queued' || job?.state === 'running'
  return (
    <KV label="Version">
      <p className="versionrow" role="status">
        <code>{installed}</code>
        {going ? <><Loader size={11} /><span>{job!.state === 'queued' ? 'Waiting for another update to finish' : `Updating${out ? ` to ${out}` : ''}`}</span><button className="btn small quiet" onClick={() => desk.call('tools:stop', tool).catch((e) => say(reason(e)))}>Stop</button></>
          : job?.state === 'done' && !out ? <span className="ok"><IconCheck />Updated</span>
          : out ? <>
            <span>{out} is out</span>
            {row!.canUpdate ? <button className="btn small" onClick={update}>{job?.state === 'failed' || job?.state === 'stopped' ? 'Try again' : 'Update'}</button>
              : <button className="installline" title="Copy" onClick={() => copyOf(row!.line, () => { setCopied(true); setTimeout(() => setCopied(false), 1600) }, say)}><code>{copied ? 'Copied' : row!.line}</code></button>}
          </> : null}
      </p>
      {!going && job?.state === 'failed' && <p className="hint bad" role="alert">The update did not work: {job.error}</p>}
      {!going && job?.state === 'stopped' && <p className="hint">The update was stopped.</p>}
      {!going && job?.state === 'old' && <p className="hint">{job.version} is installed now, and {row?.newest ?? 'a newer one'} is still newer. Its installer may need another run.</p>}
      {out && !row!.canUpdate && !going && <p className="hint">Wolfpack cannot update this install by itself. Run the line in a terminal.</p>}
    </KV>
  )
}

