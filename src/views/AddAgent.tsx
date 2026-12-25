import { useEffect, useRef, useState } from 'react'
import { logoOf } from '../../shared/logos'
import type { Account, AgentInfo, Connector } from '../../shared/types'
import { InstallBox } from '../ui/Install'
import { Loader, Mark, Sure } from '../ui/bits'
import { IconBack, IconCheck, IconChevron, IconClose } from '../ui/icons'
import { desk, now, reason, reload, useApp } from '../lib/desk'
import { useModal } from '../lib/modal'
import { abandoned, nameFor, OTHERS, takesMany, tiles, type Other, type Tile } from '../lib/seats'
import { beginSignIn, isLive, SignInPanel, useSignIn, useSignIns } from './Accounts'
import { useEscape } from './AgentSheet'
import { addOpenCode, hasOpenCode } from './Connect'
import type { View } from '../App'

// Where the sheet opens: on the tiles, on one tool, on a login of it that is there already (an
// account not signed in yet), or on the tools that are not built in. auto: the person pressed
// Sign in on the page, so the sign in starts as the sheet opens.
export type Adding = { tool?: string; account?: string; other?: boolean; auto?: boolean }

const platform = /^Win/.test(navigator.platform) ? 'win32' : /Mac/.test(navigator.platform) ? 'darwin' : 'linux'
const WORD: Record<Tile['state'], string> = { missing: 'Not on this computer', out: 'Not signed in', more: 'Add another account', there: 'Connected' }
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'tool'

// Adding a subscription: pick the tool, get it onto this computer if it is not there, sign in, done.
// Every step says what the next press does, and none of them is the end of the road.
export function AddAgent({ start, close, show, go, say }: { start?: Adding; close: () => void; show: (id: string) => void; go: (v: View) => void; say: (t: string) => void }) {
  useModal()
  const agents = useApp((s) => s.agents)
  const connectors = useApp((s) => s.settings.connectors)
  const signins = useSignIns()
  const [at, setAt] = useState<Adding>(start ?? {})
  // The account this sheet made, so it can be taken away again if nobody signs in to it.
  const made = useRef<Account | null>(null)
  const list = tiles(agents, { connectors }, platform)
  const tile = list.find((t) => t.id === at.tool)

  // Leaving a tool, to the tiles or out of the sheet: an account made here that nobody signed in
  // to goes again, unless its sign in still waits in the browser.
  const settle = async () => {
    const acc = made.current
    made.current = null
    if (!acc || !abandoned(acc.id, signins[acc.id], now().agents)) return
    try { await desk.call('accounts:remove', acc.id); await reload.agents().catch(() => {}); say(`Nobody signed in to ${acc.name}, so it was not kept`) } catch (e) { say(reason(e)) }
  }
  const leave = () => { void settle(); close() }
  const box = useEscape(leave)
  const back = () => { void settle(); setAt({}) }
  const title = tile ? `Add ${tile.name}` : at.other ? 'Another tool' : 'Add account'

  return (
    <div className="scrim center" onMouseDown={(e) => e.target === e.currentTarget && leave()}>
      <div ref={box} className="sheetcard agentsheet toolpick" role="dialog" aria-modal="true" aria-labelledby="addagent-title">
        <header>
          {(tile || at.other) && <button className="iconbtn" onClick={back} aria-label="All tools"><IconBack /></button>}
          {tile && <Mark seed={tile.mark} size={28} />}
          <div className="grow">
            {tile && <p className="by">{tile.maker}</p>}
            <h2 id="addagent-title">{tile ? tile.name : title}</h2>
            {!tile && !at.other && <p className="by">Use a plan you already have. Wolfpack runs the real tool on your own login.</p>}
            {at.other && <p className="by">Command line tools that are not built in. Each one joins the crew like any other.</p>}
          </div>
          <button className="iconbtn" onClick={leave} aria-label="Close"><IconClose /></button>
        </header>

        {!tile && !at.other && (
          <section>
            <div className="tray">
              <ul className="seats" aria-label="Tools">
                {list.map((t) => (
                  <li key={t.id} className="seat slim">
                    <Mark seed={t.mark} size={22} />
                    <div className="grow">
                      <button className="cover" onClick={() => setAt({ tool: t.id })} aria-describedby={`pick-${t.id}`}><span className="by">{t.maker}</span><b>{t.name}</b></button>
                      <p className="detail" id={`pick-${t.id}`}>{WORD[t.state]}</p>
                    </div>
                    <IconChevron />
                  </li>
                ))}
                <li className="seat slim addseat">
                  <div className="grow">
                    <button className="cover" onClick={() => setAt({ other: true })} aria-describedby="pick-other"><b>Another tool</b></button>
                    <p className="detail" id="pick-other">Or a command of your own</p>
                  </div>
                  <IconChevron />
                </li>
              </ul>
            </div>
            <p className="hint">Looking for models that cost nothing? <button className="linkbtn" onClick={() => { close(); go({ name: 'free' }) }}>Free models</button></p>
            {list.some((t) => t.id === 'grok') && <p className="hint">Looking for Cursor? Since November 2026 it is <button className="linkbtn" onClick={() => setAt({ tool: 'grok' })}>Grok Build</button>.</p>}
          </section>
        )}

        {tile && <ToolSteps key={tile.id} tile={tile} account={at.account} auto={at.auto} made={made} another={back} close={leave} show={show} say={say} />}
        {at.other && <Others say={say} />}
      </div>
    </div>
  )
}

// One tool from not being there to being signed in. The three steps stand at the top, and the one
// that is open says in words what happens next.
function ToolSteps({ tile, account, auto, made, another, close, show, say }: { tile: Tile; account?: string; auto?: boolean; made: { current: Account | null }; another: () => void; close: () => void; show: (id: string) => void; say: (t: string) => void }) {
  const agents = useApp((s) => s.agents)
  const accounts = useApp((s) => s.settings.accounts) ?? []
  const [mine, setMine] = useState<Account | null>(null)
  const [name, setName] = useState(() => (takesMany(tile.id) ? nameFor(tile.id, accounts) : ''))
  const [adding, setAdding] = useState(false)
  const [opened, setOpened] = useState(false)
  const [finished, setFinished] = useState(false)
  // The login this sheet signs in: an account that is there already, the one just made, or the
  // tool's own. A tool that is signed in and takes more wants a name for the new account first.
  const naming = tile.state === 'more' && !account && !mine
  const subject = account ?? mine?.id ?? tile.id
  const { s, live, start } = useSignIn(subject)
  const acc = accounts.find((x) => x.id === subject)
  const agent = agents.find((x) => x.id === subject)
  const twin = agents.find((x) => x.also?.includes(subject))
  const phase = tile.state === 'missing' ? 'install' : finished ? 'done' : 'signin'
  const began = useRef(false)
  useEffect(() => { if (s?.state === 'done' && began.current) setFinished(true) }, [s?.state])
  const begin = () => { began.current = true; setFinished(false); void start() }
  // Pressed on the page already: the sign in opens with the sheet, once.
  useEffect(() => { if (auto && phase === 'signin' && !naming && tile.door === 'browser' && !began.current && !isLive(s)) begin() }, [auto, phase])

  const add = async () => {
    if (!takesMany(tile.id) || !name.trim()) return
    setAdding(true)
    try {
      const account: Account = await desk.call('accounts:add', tile.id, name.trim())
      made.current = account
      setMine(account)
      await reload.agents().catch(() => {})
      began.current = true
      await beginSignIn(account.id)
    } catch (e) { say(reason(e)) } finally { setAdding(false) }
  }
  const terminal = async () => {
    try {
      if (await desk.call('accounts:terminal', subject)) setOpened(true)
      else say(`${tile.name} has no sign in that Wolfpack can open. Start it in a terminal once.`)
    } catch (e) { say(reason(e)) }
  }
  const check = async () => {
    try { const list: AgentInfo[] = await desk.call('agents:refresh'); if (list.find((x) => x.id === subject)?.ready) setFinished(true); else say(`${tile.name} is not ready yet`) } catch (e) { say(reason(e)) }
  }
  const removeTwin = async () => {
    try { await desk.call('accounts:remove', subject); made.current = null; await reload.agents().catch(() => {}); say(`${acc?.name ?? 'It'} removed. ${twin?.name ?? tile.name} stays signed in.`); close() } catch (e) { say(reason(e)) }
  }

  const steps = ['Install', 'Sign in', 'Done']
  const on = phase === 'install' ? 0 : phase === 'signin' ? 1 : 2
  const what = [acc ? `${tile.name}, ${acc.name}` : tile.name, s?.plan ?? agent?.account?.plan ?? twin?.account?.plan, s?.email ?? agent?.account?.email ?? twin?.account?.email]
  return (
    <>
      <ol className="stepper" aria-label="Steps">
        {steps.map((label, i) => <li key={label} className={i < on ? 'past' : i === on ? 'now' : ''} aria-current={i === on ? 'step' : undefined}><i>{i < on ? <IconCheck /> : i + 1}</i>{label}{i < on && <span className="sr"> (done)</span>}</li>)}
      </ol>
      <section className="toolstep">
        {phase === 'install' && (
          <>
            <h3>{tile.name} is not on this computer yet</h3>
            <InstallBox tool={tile.id} name={tile.name} maker={tile.maker} watch={tile.bin} />
            <p className="hint">Next: sign in{tile.plan ? ` with ${tile.plan}` : ''}.</p>
          </>
        )}

        {phase === 'signin' && naming && (
          <form className="namefirst" onSubmit={(e) => { e.preventDefault(); void add() }}>
            <h3>A name for the new account</h3>
            <p className="detail">You are signed in to {tile.name} already. A further account is a crewmate of its own on its own plan, and when one reaches its limit the next carries the same session on. Your instructions, settings and skills come along.</p>
            <div className="keyrow">
              <label className="grow">
                <span>Name</span>
                <input value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
              </label>
              <button className="btn" type="submit" disabled={!name.trim() || adding}>{adding ? <Loader size={12} /> : 'Add and sign in'}</button>
            </div>
            <p className="hint">The crew calls it {tile.name.replace(/ Code$/, '')} {name.trim() || '…'}, reachable as @{tile.id}-{slug(name.trim() || 'account')}. Next: your browser opens {tile.maker}’s sign in page.</p>
          </form>
        )}

        {phase === 'signin' && !naming && tile.door === 'browser' && (
          <>
            {s && (live || s.state === 'failed') ? <SignInPanel s={s} tool={tile.name} second={!!acc} retry={begin} terminal={terminal} /> : (
              <>
                <h3>{tile.state === 'there' || agent?.ready ? `Sign in to ${tile.name} with another account` : `Sign in to ${tile.name}`}</h3>
                <p className="detail">Your browser opens {tile.maker}’s sign in page{tile.plan ? `, where you sign in with ${tile.plan}` : ''}. Wolfpack carries on the moment the tool has written the login, and never sees your password.</p>
                <div className="row">
                  <button className="btn" onClick={begin}>Sign in</button>
                  <button className="btn quiet" onClick={terminal}>Use a terminal</button>
                </div>
                {tile.id === 'antigravity' && <p className="hint">Antigravity also runs on a Gemini API key. <button className="linkbtn" onClick={() => show('antigravity')}>Use a key</button></p>}
              </>
            )}
            {opened && <Waiting tile={tile} check={check} />}
          </>
        )}

        {phase === 'signin' && !naming && tile.door === 'terminal' && (
          <>
            <h3>Sign in to {tile.name}</h3>
            <p className="detail">{tile.name} signs in by itself{tile.plan ? `, with ${tile.plan}` : ''}. Wolfpack opens a terminal with its own sign in and waits for you there.</p>
            {!opened && <div className="row"><button className="btn" onClick={terminal}>Open a terminal</button><button className="btn quiet" onClick={check}>I am signed in already</button></div>}
            {opened && <Waiting tile={tile} check={check} />}
          </>
        )}

        {phase === 'done' && (
          <div className="finished">
            <p className="ok" role="status"><IconCheck />{twin ? 'Signed in' : `${tile.name} is ready`}</p>
            <h3>{what[0]}</h3>
            {(what[1] || what[2]) && <p className="detail">{[what[1], what[2]].filter(Boolean).join(', ')}</p>}
            {twin && acc && (
              <>
                <p className="detail"><b>{acc.name}</b> is the same login as {twin.name}{twin.account?.email ? ` (${twin.account.email})` : ''}, so it counts as one agent and is shown once. Sign in with the other account to have two.</p>
                <div className="row">
                  <button className="btn small quiet" onClick={begin}>Use another account</button>
                  <Sure className="btn small quiet danger" act={removeTwin}>{(sure) => (sure ? 'Remove it' : 'Remove')}</Sure>
                </div>
              </>
            )}
            <div className="row">
              <button className="btn" onClick={close}>Done</button>
              <button className="btn quiet" onClick={another}>Add another</button>
            </div>
          </div>
        )}
      </section>
    </>
  )
}

// A terminal is open with the tool's own sign in, which Wolfpack cannot follow from here.
function Waiting({ tile, check }: { tile: Tile; check: () => void }) {
  return (
    <div className="signing" role="status">
      <b>A terminal opened</b>
      <p>Finish {tile.name}’s sign in there, then come back here.</p>
      <div className="row"><button className="btn small" onClick={check}>I am signed in</button></div>
    </div>
  )
}

// Tools that are not built in: the known ones that are on this computer one press away, and a
// command of the person's own. Each becomes a command line connector, as before.
function Others({ say }: { say: (t: string) => void }) {
  const saved = useApp((s) => s.settings.connectors)
  const connectors = saved ?? []
  const [found, setFound] = useState<Record<string, boolean> | null>(null)
  const [busy, setBusy] = useState('')
  const [installing, setInstalling] = useState(false)
  const look = () => desk.call('connector:installed', OTHERS.map((o) => o.command)).then(setFound, (e) => { setFound({}); say(reason(e)) })
  useEffect(() => { void look() }, [])
  const has = (o: Other) => (o.command === 'opencode' ? hasOpenCode(connectors) : connectors.some((c) => c.kind === 'cli' && (c.command ?? '').trim().split(/\s+/)[0] === o.command))
  const add = async (o: Other) => {
    setBusy(o.name)
    try {
      if (o.command === 'opencode') await addOpenCode()
      else {
        const list = now().settings.connectors ?? []
        const taken = new Set(list.map((c) => c.id))
        let id = `my-${slug(o.name)}`
        for (let n = 2; taken.has(id); n++) id = `my-${slug(o.name)}-${n}`
        await reload.settings({ connectors: [...list, { id, name: o.name, kind: 'cli', command: o.command, args: o.args, output: 'text' }] })
      }
      say(`${o.name} added to your agents`)
    } catch (e) { say(reason(e)) } finally { setBusy('') }
  }
  return (
    <>
      <section>
        <ul className="others">
          {OTHERS.map((o) => {
            const there = found?.[o.command]
            return (
              <li key={o.name}>
                <Mark seed={logoOf({ kind: 'cli', command: o.command })} size={20} />
                <div className="grow"><b>{o.name}</b><span className="by">{o.maker}</span></div>
                <span className="detail">{has(o) ? 'In your agents' : found === null ? '' : there ? 'On this computer' : 'Not installed'}</span>
                {has(o) ? <span className="ok"><IconCheck /><span className="sr">Added</span></span>
                  : there ? <button className="btn small quiet" disabled={busy === o.name} onClick={() => add(o)} aria-label={`Add ${o.name}`}>{busy === o.name ? <Loader size={10} /> : 'Add'}</button>
                  : o.command === 'opencode' && found ? <button className="btn small quiet" aria-expanded={installing} onClick={() => setInstalling((x) => !x)}>Install</button>
                  : <span className="gap" />}
              </li>
            )
          })}
        </ul>
        {installing && !found?.opencode && <InstallBox tool="opencode" name="OpenCode" maker="Anomaly" watch="opencode" found={() => { setInstalling(false); void look() }} />}
        {found && OTHERS.some((o) => !found[o.command]) && <p className="hint">One that is missing? Install it the way its makers describe, then <button className="linkbtn" onClick={look}>look again</button>.</p>}
      </section>
      <OwnCommand connectors={connectors} say={say} />
    </>
  )
}

// Any command that takes a request and prints an answer.
function OwnCommand({ connectors, say }: { connectors: Connector[]; say: (t: string) => void }) {
  const [c, setC] = useState({ name: '', command: '', args: '{prompt}', output: 'text' as 'text' | 'stream-json' })
  const [check, setCheck] = useState<{ ok: boolean; note: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const put = (p: Partial<typeof c>) => { setC((x) => ({ ...x, ...p })); setCheck(null) }
  const ready = !!c.name.trim() && !!c.command.trim()
  const made = (): Connector => {
    const taken = new Set(connectors.map((x) => x.id))
    let id = `my-${slug(c.name)}`
    for (let n = 2; taken.has(id); n++) id = `my-${slug(c.name)}-${n}`
    return { id, name: c.name.trim(), kind: 'cli', command: c.command.trim(), args: c.args, output: c.output }
  }
  const add = async () => {
    setBusy(true)
    try {
      const mine = made()
      const tried: { ok: boolean; note: string } = await desk.call('connector:test', mine, '')
      setCheck(tried)
      if (!tried.ok) return
      await reload.settings({ connectors: [...(now().settings.connectors ?? []), mine] })
      say(`${mine.name} added to your agents`)
      setC({ name: '', command: '', args: '{prompt}', output: 'text' })
      setCheck(null)
    } catch (e) { setCheck({ ok: false, note: reason(e) }) } finally { setBusy(false) }
  }
  return (
    <section>
      <h3>A command of your own</h3>
      <form className="owncommand" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void add() }}>
        <div className="keyrow">
          <label><span>Name</span><input value={c.name} placeholder="What the crew calls it" onChange={(e) => put({ name: e.target.value })} /></label>
          <label className="grow"><span>Command</span><input value={c.command} placeholder="aider, or /path/to/tool" spellCheck={false} onChange={(e) => put({ command: e.target.value })} /></label>
        </div>
        <div className="keyrow">
          <label className="grow"><span>Arguments</span><input value={c.args} placeholder="--message {prompt}" spellCheck={false} onChange={(e) => put({ args: e.target.value })} /></label>
          <div className="seg" role="radiogroup" aria-label="It answers in">
            <button type="button" role="radio" aria-checked={c.output === 'text'} className={c.output === 'text' ? 'on' : ''} onClick={() => put({ output: 'text' })}>Plain text</button>
            <button type="button" role="radio" aria-checked={c.output === 'stream-json'} className={c.output === 'stream-json' ? 'on' : ''} onClick={() => put({ output: 'stream-json' })}>Claude style JSON</button>
          </div>
        </div>
        <p className="hint">{'{prompt}'} is the request, {'{file}'} a file holding it, {'{model}'}, {'{effort}'} and {'{cwd}'} as named. Without them the request goes to standard input. A command of your own runs with your permissions: the access mode in the message box cannot limit it, so use tools you trust.</p>
        <div className="row">
          <button className="btn" type="submit" disabled={!ready || busy}>{busy ? <Loader size={12} /> : 'Add'}</button>
          {check && !check.ok && <span className="hint bad" role="alert">{check.note}</span>}
        </div>
      </form>
    </section>
  )
}
