import { useState } from 'react'
import type { Connector } from '../../shared/types'
import { Loader, Mark } from '../ui/bits'
import { IconBack, IconCheck, IconClose } from '../ui/icons'
import { APIS, connectorFor, type Api, type Custom } from '../lib/apis'
import { desk, now, reason, reload, useApp } from '../lib/desk'
import { useModal } from '../lib/modal'
import { KV, useEscape } from './AgentSheet'
import { Picker, Suggest } from '../ui/Picker'

// OpenCode runs its free models without a key, so it is one click away instead of behind a form.
export const OPENCODE: Connector = { id: 'my-opencode', name: 'OpenCode', kind: 'cli', command: 'opencode', args: 'run {prompt}', output: 'text' }
export const OPENCODE_INSTALL = 'npm install -g opencode-ai'
export const hasOpenCode = (list: Connector[]) => list.some((c) => c.kind === 'cli' && /^opencode(\.cmd|\.exe)?$/i.test((c.command ?? '').trim()))
// Reads the connectors at the moment it runs, so a click on a menu drawn earlier cannot drop one
// added since, and a second click while the first is saving waits for it instead of saving again.
let adding: Promise<string> | null = null
export function addOpenCode(): Promise<string> {
  adding ??= (async () => {
    const list = now().settings.connectors ?? []
    const have = list.find((c) => hasOpenCode([c]))
    if (have) return have.id
    const taken = new Set(list.map((c) => c.id))
    let id = OPENCODE.id
    for (let n = 2; taken.has(id); n++) id = `${OPENCODE.id}-${n}`
    await reload.settings({ connectors: [...list, { ...OPENCODE, id }] })
    return id
  })().finally(() => { adding = null })
  return adding
}
export const openCodeFound = () => desk.call('connector:installed', ['opencode']).then((r: Record<string, boolean>) => !!r.opencode).catch(() => false)

export async function removeConnector(id: string, connectors: Connector[]) {
  await desk.call('keys:set', `conn:${id}`, '')
  await desk.call('keys:set', `conn:${id}:headers`, '')
  await reload.settings({ connectors: connectors.filter((c) => c.id !== id) })
}

type Check = { ok: boolean; note: string; models?: string[] }

// Adding an API: whose it is, then the key. The key is tried before anything is saved, so a wrong
// one never ends up in the crew; the address, the model and extra headers wait under More settings.
export function ApiSheet({ start, close, say }: { start?: string; close: () => void; say: (t: string) => void }) {
  useModal()
  const box = useEscape(close)
  const agents = useApp((s) => s.agents)
  const connectors = useApp((s) => s.settings.connectors) ?? []
  const [p, setP] = useState<Api | undefined>(APIS.find((x) => x.id === start))
  const has = (x: Api) => (x.agent ? !!agents.find((a) => a.id === x.agent)?.found : !x.own && connectors.some((c) => (c.base ?? '').replace(/\/+$/, '') === x.base))
  return (
    <div className="scrim center" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} className="sheetcard agentsheet" role="dialog" aria-modal="true" aria-labelledby="addapi-title">
        <header>
          {p && <button className="iconbtn" onClick={() => setP(undefined)} aria-label="All makers"><IconBack /></button>}
          {p && <Mark seed={p.mark} size={28} />}
          <div className="grow">
            <h2 id="addapi-title">{p ? (p.own ? p.maker : `${p.maker} API`) : 'Add an API'}</h2>
            <p className="by">{p ? (has(p) ? (p.agent ? 'A key is saved. A new one replaces it.' : 'One is in your agents already. This adds another.') : p.own ? 'On this computer, in your network, or anywhere it can be reached.' : 'Paid per token, on a key of your own.') : 'Whose key do you have? It is paid per token, and sealed with the system keychain.'}</p>
          </div>
          <button className="iconbtn" onClick={close} aria-label="Close"><IconClose /></button>
        </header>
        {!p ? (
          <section>
            <div className="tray">
              <ul className="seats apigrid" aria-label="Makers">
                {APIS.map((x) => (
                  <li key={x.id}>
                    <button className="provider" onClick={() => setP(x)}>
                      <Mark seed={x.mark} size={18} />
                      <span className="grow">{x.maker}</span>
                      {has(x) && <span className="ok"><IconCheck /><span className="sr">Connected</span></span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : <KeyStep key={p.id} p={p} connectors={connectors} close={close} say={say} />}
      </div>
    </div>
  )
}

function KeyStep({ p, connectors, close, say }: { p: Api; connectors: Connector[]; close: () => void; say: (t: string) => void }) {
  const models = useApp((s) => s.settings.models)
  const [key, setKey] = useState('')
  const [c, setC] = useState<Custom>(p.own ? { base: p.base } : {})
  const [headers, setHeaders] = useState('')
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState<'test' | 'save' | ''>('')
  const [check, setCheck] = useState<Check | null>(null)
  const put = (patch: Custom) => { setC((x) => ({ ...x, ...patch })); setCheck(null) }
  const made = connectorFor(p, c, connectors)
  const built = !!p.agent
  const ready = (built || /^https?:\/\/.+/.test(made.base ?? '')) && (!!key.trim() || !!p.own)
  // A maker with many models and none named in advance: the person says which one answers.
  const listed = check?.ok ? check.models ?? [] : []
  const choose = !built && listed.length > 1 && !(made.model && listed.includes(made.model))

  const save = async () => {
    setBusy('save')
    try {
      if (built) {
        await desk.call('keys:set', p.key, key.trim())
        if (c.model?.trim()) await reload.settings({ models: { ...models, [p.agent!]: c.model.trim() } })
        await reload.agents()
        say(`${p.maker} key saved`)
      } else {
        if (key.trim()) await desk.call('keys:set', `conn:${made.id}`, key.trim())
        if (headers.trim()) await desk.call('keys:set', `conn:${made.id}:headers`, headers.trim())
        await reload.settings({ connectors: [...(now().settings.connectors ?? []), made] })
        say(`${made.name} added to your agents`)
      }
      close()
    } catch (e) { setCheck({ ok: false, note: reason(e) }); setBusy('') }
  }
  const test = async (then?: boolean) => {
    setBusy('test')
    const tried: Check = await desk.call('connector:test', { ...made, id: '' }, key.trim(), built ? '' : headers).catch((e: unknown) => ({ ok: false, note: reason(e) }))
    setCheck(tried)
    setBusy('')
    const many = !built && (tried.models?.length ?? 0) > 1 && !(made.model && tried.models!.includes(made.model))
    if (tried.ok && then && !many) await save()
  }
  const site = p.keyUrl?.replace(/^https:\/\/(www\.)?/, '')
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!ready || busy) return; if (check?.ok) void save(); else void test(true) }}>
      <section>
        {p.own && (
          <KV label="Address">
            <input aria-label="Address" value={c.base ?? ''} autoFocus placeholder="https://api.example.com/v1" spellCheck={false} onChange={(e) => put({ base: e.target.value })} />
          </KV>
        )}
        <KV label="API key">
          <input type="password" aria-label="API key" autoFocus={!p.own} autoComplete="off" spellCheck={false} value={key} placeholder={p.own ? 'Leave empty if the server needs none' : p.hint ?? 'Paste the key'} onChange={(e) => { setKey(e.target.value); setCheck(null) }} />
          <p className="hint">{site && <>Get one at <a href={p.keyUrl} target="_blank" rel="noreferrer">{site}</a>. </>}It is tried first, and saved only when {p.own ? 'the server' : p.maker} answers.</p>
        </KV>
        {choose && (
          <KV label="Model">
            <Picker label="Model" autoFocus value={made.model ?? ''} choices={[{ value: '', label: 'Pick the model it answers with' }, ...listed.map((m) => ({ value: m, label: m }))]} onChange={(model) => setC((x) => ({ ...x, model }))} />
          </KV>
        )}
        <button type="button" className="linkbtn" aria-expanded={more} onClick={() => setMore((x) => !x)}>{more ? 'Fewer settings' : 'More settings'}</button>
        {more && (
          <>
            {!built && <KV label="Name"><input aria-label="Name" value={c.name ?? ''} placeholder={made.name} onChange={(e) => put({ name: e.target.value })} /></KV>}
            {!built && !p.own && <KV label="Address"><input aria-label="Address" value={c.base ?? p.base} spellCheck={false} onChange={(e) => put({ base: e.target.value })} /></KV>}
            {p.id === 'other' && (
              <KV label="It speaks">
                <div className="seg" role="radiogroup" aria-label="It speaks">
                  {(['openai', 'anthropic'] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={made.kind === k} className={made.kind === k ? 'on' : ''} onClick={() => put({ kind: k })}>{k === 'openai' ? 'OpenAI format' : 'Anthropic format'}</button>)}
                </div>
              </KV>
            )}
            {!choose && (
              <KV label="Model">
                <Suggest label="Model" value={c.model ?? p.model ?? ''} options={listed.slice(0, 400)} placeholder={built ? 'Picked for you' : 'The first one it lists'} onChange={(model) => setC((x) => ({ ...x, model }))} />
              </KV>
            )}
            {!built && (
              <KV label="Extra headers">
                <textarea rows={2} aria-label="Extra headers" value={headers} spellCheck={false} placeholder={'One a line, like x-plan: go'} onChange={(e) => { setHeaders(e.target.value); setCheck(null) }} />
                <p className="hint">Sent with every request. One named like a default, such as Authorization, replaces it. Sealed with the system keychain.</p>
              </KV>
            )}
          </>
        )}
      </section>
      <footer className="foot">
        <button className="btn" type="submit" disabled={!ready || !!busy || (choose && !made.model)}>{busy ? <Loader size={12} /> : check?.ok ? 'Add' : built ? 'Test and save' : 'Test and add'}</button>
        <p className={`hint grow${check && !check.ok ? ' bad' : ''}`} role={check && !check.ok ? 'alert' : 'status'}>
          {busy === 'test' ? `Asking ${p.own ? 'the server' : p.maker}` : busy === 'save' ? 'Saving' : check ? (check.ok ? (choose ? `${check.note}. Pick a model, then add.` : check.note) : `Not saved: ${check.note}`) : ''}
        </p>
        {check && !check.ok && !busy && ready && <button type="button" className="btn quiet" onClick={save}>Save without testing</button>}
      </footer>
    </form>
  )
}
