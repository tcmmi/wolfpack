import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { front } from '../../shared/front'
import { factsOf, worrying } from '../../shared/hunt'
import type { InstalledSkill, SkillPage } from '../../shared/types'
import { desk, reason, tail } from '../lib/desk'
import { useModal } from '../lib/modal'
import { Foreign } from '../lib/pictures'
import { installedAs, takenBy, type Installing, type Place } from '../lib/skills'
import { Loader, Sure } from './bits'
import { IconClose } from './icons'
import { megabytes } from './Model'
import { Rich } from './Rich'

// A skill, read before it goes on this computer: what it tells the agents, word for word, what
// Wolfpack noticed in its files, and where it is put.

export const monthOf = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })

export function WhereTo({ where, set, folder }: { where: Place; set: (w: Place) => void; folder: string }) {
  const one = (id: Place, name: string, title: string) => <button type="button" className={where === id ? 'on' : ''} aria-pressed={where === id} title={title} onClick={() => set(id)}>{name}</button>
  return (
    <div className="seg small" role="group" aria-label="Install it for">
      {one('everywhere', 'Every room', 'In your home folder, where your agents find it in every room')}
      {one('folder', 'This folder', `Only in ${tail(folder)}`)}
    </div>
  )
}

// mark: the version the person was shown, where this opens from a search. use: what happens with
// its command once it is installed.
export function SkillSheet({ id, name, mark, folder = '', installed, installing, where, setWhere, use, close }: {
  id: string; name: string; mark?: string; folder?: string; installed: InstalledSkill[]; installing: Installing; where: Place; setWhere: (w: Place) => void; use: (command: string) => void; close: () => void
}) {
  useModal()
  const [page, setPage] = useState<SkillPage | null>(null)
  const [error, setError] = useState('')
  const load = () => { setError(''); desk.call('skill:page', id).then((p) => (p ? setPage(p) : setError('Wolfpack could not read it')), (e) => setError(reason(e))) }
  useEffect(load, [id])
  const trouble = installing.trouble[id]
  // It changed between being read and being installed: this is what it is now.
  useEffect(() => { if (trouble?.changed) setPage(trouble.changed) }, [trouble?.changed])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [close])

  const f = page?.facts
  const has = installedAs(installed, id)
  const busy = installing.busy.includes(id)
  const put = (replace = false) => installing.install([{ id, mark: f!.mark }], where, replace)
  const bad = !!f && worrying(f)
  const files = page?.files.map((x) => (x.path === 'SKILL.md' ? { ...x, text: page.text } : x)) ?? []
  return createPortal(
    <div className="scrim center" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sheetcard skillsheet" role="dialog" aria-label={name}>
        <header className="row">
          <div className="grow"><h2>{name}</h2>{f && <a className="skillrepo" href={f.url} target="_blank" rel="noreferrer" title="Open it on GitHub">{f.repo}{f.path ? `/${f.path}` : ''}</a>}</div>
          <button type="button" className="iconbtn" onClick={close} aria-label="Close"><IconClose /></button>
        </header>
        <div className="skillread" tabIndex={0} role="group" aria-label={`About ${name}`}>
          {!page && !error && <p className="skillwait"><Loader size={12} />Reading it from GitHub</p>}
          {!page && error && <div className="skillwait"><p>{error}</p><button type="button" className="btn small quiet" onClick={load}>Try again</button></div>}
          {f && (
            <>
              {(trouble?.changed || (mark && mark !== f.mark)) && <p className="skillnew">It has changed since the crew looked at it. This is how it is now.</p>}
              <p className="skillabout">{f.about}</p>
              <p className="huntfacts">{factsOf({ ...f, audits: undefined }, monthOf).join(' · ')}</p>
              {f.flags.length > 0 && (
                <section>
                  <h3>What Wolfpack noticed</h3>
                  <ul className="skillflags">
                    {f.flags.map((x, i) => <li key={i} className={x.bad ? 'bad' : undefined}><b>{x.bad && <span>Worrying: </span>}{x.what}</b><small>{x.file}{x.line ? `, line ${x.line}` : ''}</small>{x.quote && <code>{x.quote}</code>}</li>)}
                  </ul>
                </section>
              )}
              {!!f.audits?.length && (
                <section>
                  <h3>Checked by others</h3>
                  <p className="skillaudits">{f.audits.map((a) => <a key={a.by} href={a.url} target="_blank" rel="noreferrer">{a.by}: {a.risk === 'safe' ? 'safe' : `${a.risk} risk`}</a>)}</p>
                </section>
              )}
              <section>
                <h3>What it tells your agents</h3>
                <div className="skilltext"><Foreign.Provider value><Rich text={front(page.text).body} /></Foreign.Provider></div>
              </section>
              <section>
                <h3>Its files, as they are<small>{files.length}</small></h3>
                <div className="skillfiles">
                  {files.map((x) => {
                    const face = <><code>{x.path}</code>{x.script && <i className="maintag">Script</i>}<small>{megabytes(x.size)}</small></>
                    return x.text === undefined ? <div key={x.path} className="skillfile">{face}</div> : <details key={x.path} className="skillfile"><summary>{face}</summary><pre tabIndex={0}>{x.text}</pre></details>
                  })}
                </div>
              </section>
            </>
          )}
        </div>
        {f && (
          <footer>
            {trouble && !busy && !has && !trouble.changed && <p className={trouble.taken ? 'skillnew' : 'err'} role="status">{trouble.taken ? takenBy(trouble.taken) : `It was not installed. ${trouble.error}`}</p>}
            <p className="hint">{has ? `Installed ${has.everywhere ? 'for every room' : 'in this folder'}. Agents use it by themselves when it fits, or when you write ${has.command}.` : 'Wolfpack looks for known tricks in the files of a skill. It cannot promise that one is safe, so read what it tells your agents to do.'}</p>
            <div className="row">
              {!has && folder && <WhereTo where={where} set={setWhere} folder={folder} />}
              <span className="spacer" />
              {has ? <>
                <Sure className="btn quiet danger" act={() => desk.call('skill:uninstall', has.dirs)}>{(sure) => (sure ? 'Click again to remove' : 'Remove')}</Sure>
                <button type="button" className="btn" onClick={() => { close(); use(has.command) }}>Use it</button>
              </> : busy ? <button type="button" className="btn" disabled><Loader size={11} />Installing</button>
                : trouble?.taken ? <button type="button" className="btn" onClick={() => put(true)}>Replace it</button>
                  : bad ? <Sure className="btn quiet danger" act={() => put()}>{(sure) => (sure ? 'Click again to install' : 'Install anyway')}</Sure>
                    : <button type="button" className="btn huntgo" onClick={() => put()}>Install</button>}
            </div>
          </footer>
        )}
      </div>
    </div>,
    document.body,
  )
}
