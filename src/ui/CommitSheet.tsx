import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fallbackMessage, suggestedBranch, type GitFile, type GitStatus } from '../../shared/git'
import { desk, reason } from '../lib/desk'
import { useModal } from '../lib/modal'
import { LETTER, rows } from '../views/Changes'
import { Loader, Sure } from './bits'
import { IconClose } from './icons'

const WORD = { added: 'added', modified: 'changed', deleted: 'deleted', renamed: 'renamed' } as const
type Diff = { patch: string; cut: boolean; binary: boolean }

const dirOf = (path: string) => {
  const at = path.lastIndexOf('/')
  return at > 0 ? path.slice(0, at) : ''
}
const baseOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

// The commit sheet: ticked files, the chosen file's difference, a message an agent drafts while
// the sheet is already usable, and Commit or Commit and push. What was staged before the sheet
// opened stays as it was for every file that is not ticked — the commit itself (electron/git.ts)
// stages into an index of its own, so the person's index is never the sheet's to rearrange.
// only: the files it is about, when it is not about all of them. The others are there to be ticked too.
export function CommitSheet({ room, only, close, say }: { room: string; only?: string[]; close: () => void; say: (t: string) => void }) {
  useModal()
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [diff, setDiff] = useState<Diff | null>(null)
  const [diffError, setDiffError] = useState('')
  const [message, setMessage] = useState('')
  const [drafting, setDrafting] = useState(false)
  const [branchOn, setBranchOn] = useState(false)
  const [branchName, setBranchName] = useState('')
  const [busy, setBusy] = useState('')
  const [lines, setLines] = useState<string[]>([])
  const [resultError, setResultError] = useState('')
  const typed = useRef(false)
  const branchRef = useRef('')
  branchRef.current = branchName

  const refresh = useCallback(async (first: boolean) => {
    try {
      const s: GitStatus = await desk.call('git:status', room)
      setStatus(s)
      setError('')
      if (!s?.repo) return
      const plain = s.files.filter((f) => !f.secret && (!only || only.includes(f.path)))
      setPicked((prev) => Object.fromEntries(s.files.map((f) => [f.path, first ? plain.includes(f) : prev[f.path] ?? plain.includes(f)])))
      setOpen((prev) => (prev && s.files.some((f) => f.path === prev) ? prev : plain[0]?.path ?? s.files[0]?.path ?? null))
      if (first) {
        setMessage(fallbackMessage(plain))
        setBranchName(suggestedBranch(plain))
        setDrafting(true)
        desk.call('git:draftmsg', room, plain.map((f) => f.path))
          .then((r) => { if (r?.message && !typed.current) setMessage(String(r.message)) })
          .catch(() => {})
          .finally(() => setDrafting(false))
      }
      if (s.branch && s.branch === branchRef.current) setBranchOn(false)
    } catch (e) {
      if (first) setError(reason(e))
    }
  }, [room, only])

  useEffect(() => { void refresh(true) }, [refresh])
  useEffect(() => () => { typed.current = false }, [])

  useEffect(() => desk.on('git:live', (v: { room?: string; line?: string }) => {
    if (v?.room === room && typeof v.line === 'string') setLines((l) => [...l.slice(-59), v.line!])
  }), [room])

  useEffect(() => {
    if (!open) { setDiff(null); setDiffError(''); return }
    let on = true
    setDiff(null)
    setDiffError('')
    desk.call('git:diff', room, open)
      .then((d: Diff) => { if (on) setDiff(d) })
      .catch((e: unknown) => { if (on) setDiffError(reason(e)) })
    return () => { on = false }
  }, [room, open])

  const openFile: GitFile | undefined = status?.files.find((f) => f.path === open)
  const groups = useMemo(() => {
    const map = new Map<string, GitFile[]>()
    for (const f of status?.files ?? []) {
      const dir = dirOf(f.path)
      map.set(dir, [...(map.get(dir) ?? []), f])
    }
    return [...map.entries()]
  }, [status])
  const selected = (status?.files ?? []).filter((f) => picked[f.path])
  const selAdded = selected.reduce((t, f) => t + f.added, 0)
  const selRemoved = selected.reduce((t, f) => t + f.removed, 0)
  const canCommit = selected.length > 0 && !!message.trim() && !busy && !!status?.repo
  const commitReason = !selected.length ? 'Tick at least one file' : !message.trim() ? 'Write a message' : ''

  const commit = async (push: boolean) => {
    if (!canCommit) return
    setBusy(push ? 'Commit and push' : 'Commit')
    setResultError('')
    setLines([])
    try {
      const r = await desk.call('git:commit', room, {
        files: selected.map((f) => f.path),
        message: message.trim(),
        push,
        branch: branchOn && branchName.trim() ? branchName.trim() : undefined,
      })
      if (r?.ok) {
        say(push && r.pushed ? `Committed and pushed on ${r.branch ?? status?.branch ?? ''}`.trim() : push && r.pushError ? `Committed. Push failed: ${r.pushError}` : `Committed on ${r.branch ?? status?.branch ?? ''}`.trim())
        dispatchEvent(new Event('lb:git'))
        close()
        return
      }
      setResultError(r?.error || 'Commit failed')
      if (r?.out) setLines(String(r.out).split('\n').filter(Boolean))
      await refresh(false)
    } catch (e) {
      setResultError(reason(e))
    } finally { setBusy('') }
  }

  const discard = async () => {
    if (!open) return
    try {
      const r = await desk.call('git:discard', room, open)
      if (r?.ok) {
        say(`Undone. The old version is kept in ${r.undo || '.wolfpack/git-undo'}`)
        dispatchEvent(new Event('lb:git'))
        await refresh(false)
      } else say(r?.error || 'Could not undo that file')
    } catch (e) { say(reason(e)) }
  }

  const diffLines = useMemo(() => (diff ? rows(diff.patch) : []), [diff])
  const firstLine = message.split('\n')[0]?.length ?? 0

  return createPortal(
    <div className="scrim center" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close() }}>
      <div className="commitsheet" role="dialog" aria-modal="true" aria-label="Commit changes"
        onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.preventDefault(); e.stopPropagation(); close() } }}>
        <header className="commithead">
          <div className="grow">
            <b>Commit changes</b>
            {status?.repo && <span className="mono" title={status.branch ?? undefined}>{status.branch ?? 'detached HEAD'}</span>}{status?.isDefaultBranch && <span>the default branch</span>}
          </div>
          {!!selected.length && <span className="mono commitcounts"><i className="plus">+{selAdded}</i><i className="minus">−{selRemoved}</i></span>}
          <button className="iconbtn" onClick={() => !busy && close()} disabled={!!busy} aria-label="Close"><IconClose /></button>
        </header>

        {!status && !error && <div className="commitsempty"><Loader size={14} /></div>}
        {!!error && <div className="commitsempty"><b>Could not read this folder's git state</b><span>{error}</span></div>}
        {status && !status.files.length && (
          <div className="commitsempty"><b>Nothing to commit</b><span>The folder matches its last commit.</span></div>
        )}

        {status && status.files.length > 0 && (
          <>
            <div className="commitbody">
              <div className="commitfiles">
                <div className="commitfilebar">
                  <span>{selected.length} of {status.files.length} ticked</span>
                  <span className="spacer" />
                  <button className="ghostbtn" onClick={() => setPicked(Object.fromEntries(status.files.map((f) => [f.path, true])))}>Tick all</button>
                  <button className="ghostbtn" onClick={() => setPicked(Object.fromEntries(status.files.map((f) => [f.path, false])))}>Tick none</button>
                </div>
                {groups.map(([dir, files]) => (
                  <div key={dir || '·'}>
                    <div className={`commitdir${dir ? ' mono' : ''}`}>{dir || 'This folder'}</div>
                    {files.map((f) => (
                      <label key={f.path} className={`commitfile ${f.status}${open === f.path ? ' on' : ''}${picked[f.path] ? '' : ' off'}`} onClick={() => setOpen(f.path)} title={(f.from ? `${f.from} → ${f.path}` : f.path) + (f.secret ? `. ${f.secret}.` : '')}>
                        <input type="checkbox" checked={!!picked[f.path]} aria-label={`Commit ${f.path}`}
                          onChange={(e) => setPicked((p) => ({ ...p, [f.path]: e.target.checked }))} />
                        <i className="letter">{LETTER[f.status]}</i>
                        <span className="grow">
                          <b>{baseOf(f.path)}</b>
                          <small>{f.from ? `${baseOf(f.from)} → ` : ''}{WORD[f.status]}{f.staged && f.unstaged ? ' · staged and changed again' : f.staged ? ' · staged' : ''}{!!f.secret && <> · <span className="secrettag">may hold secrets</span></>}</small>
                        </span>
                        <span className="mono fstat">{f.binary ? 'bin' : <><i className="plus">+{f.added}</i> <i className="minus">−{f.removed}</i></>}</span>
                      </label>
                    ))}
                  </div>
                ))}
                {status.files.some((f) => f.secret) && <p className="hint committrunc">Files that may hold secrets start unticked.</p>}
                {!!status.truncated && <p className="hint committrunc">Showing the first {status.files.length} changed files.</p>}
              </div>

              <div className="commitdiff">
                <div className="patchhead mono">
                  {openFile?.from && <span className="quiet">{openFile.from} → </span>}{open ?? ''}
                  <span className="spacer" />
                  {!!openFile && (
                    <Sure className="ghostbtn" label={`Undo ${openFile.path} — asks twice, old version is kept`} act={discard}>
                      {(sure) => sure ? 'Click again to undo this file' : 'Undo this file'}
                    </Sure>
                  )}
                  {openFile && openFile.status !== 'deleted' && <button className="ghostbtn" onClick={() => desk.call('room:show', room, openFile.path)}>Show in folder</button>}
                </div>
                {!open && <p className="hint pad">Choose a file to see its difference.</p>}
                {!!open && !diff && !diffError && <p className="hint pad"><Loader size={12} /> Reading the difference…</p>}
                {!!diffError && <p className="hint pad">Could not read the difference: {diffError}</p>}
                {diff && diff.binary && <p className="hint pad">A binary file. Open it to see the new version.</p>}
                {diff && !diff.binary && !diffLines.length && <p className="hint pad">{openFile?.status === 'renamed' ? 'Renamed without changes.' : 'No difference to show.'}</p>}
                {diff && !diff.binary && diffLines.length > 0 && (
                  <table className="lines">
                    <tbody>
                      {diffLines.map((l, i) => l.kind === 'hunk'
                        ? <tr key={i} className="hunk"><td colSpan={3}>{l.text || '···'}</td></tr>
                        : (
                          <tr key={i} className={l.kind}>
                            <td className="n">{l.a ?? ''}</td>
                            <td className="n">{l.b ?? ''}</td>
                            <td className="t"><span className="sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>{l.text}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                )}
                {diff?.cut && <p className="hint pad">The rest of this diff is too long to show here.</p>}
              </div>
            </div>

            <div className="commitfoot">
              {status.isDefaultBranch && (
                <label className="commitbranch">
                  <input type="checkbox" checked={branchOn} onChange={(e) => setBranchOn(e.target.checked)} />
                  <span>Start a new branch instead</span>
                  <input className="mono commitbranchname" value={branchName} disabled={!branchOn} aria-label="New branch name"
                    onChange={(e) => setBranchName(e.target.value)} />
                </label>
              )}
              <label className="commitmsgwrap">
                <span className="commitmsglabel">Message{drafting && <span className="commitdrafting"><Loader size={11} /> writing…</span>}</span>
                <textarea value={message} rows={2} aria-label="Commit message" placeholder="Say what this change does"
                  onChange={(e) => { typed.current = true; setMessage(e.target.value) }} />
              </label>
              {firstLine > 72 && <span className="hint">First line is {firstLine} characters — 72 or fewer reads best.</span>}
              {!!resultError && <p className="commiterror" role="alert">{resultError}</p>}
              {!!busy && lines.length > 0 && <pre className="commitlive mono" aria-live="polite">{lines.join('\n')}</pre>}
              <div className="commitbtns">
                <span className="commitreason" role="status">{!canCommit && !busy ? commitReason : ''}</span>
                <span className="spacer" />
                {!!busy && <button className="btn small quiet" onClick={() => { void desk.call('git:stop', room).catch(() => {}) }}>Stop</button>}
                <button className="btn small quiet" disabled={!!busy} onClick={() => !busy && close()}>Cancel</button>
                {!!status.remote && <button className="btn small quiet" disabled={!canCommit} onClick={() => void commit(true)}>Commit and push</button>}
                <button className="btn small" disabled={!canCommit} title={commitReason || undefined} onClick={() => void commit(false)}>
                  {!!busy && <Loader size={12} />}{busy || 'Commit'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
