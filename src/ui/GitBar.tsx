import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { nextAction, type CopyInfo, type GitStatus } from '../../shared/git'
import type { RoomMeta } from '../../shared/types'
import { desk, reason, useApp } from '../lib/desk'
import { Menu } from './Access'
import { Loader } from './bits'
import { undoDelete, type Tell } from '../lib/toast'
import { IconBranches, IconClose } from './icons'

// The room's git, in the top bar: branch, lines changed since the last commit, and the one
// button for the next useful step. Nothing at all in a folder without git — there, the room menu
// offers to keep versions of the folder instead. The commit sheet is opened by event, so the
// bar stays a bar and the sheet can also be reached from the palette and the keyboard.

// Drafts handed to the crew go in the message box un-sent (git:draft), for the person to check.
type Notice = { text: string; button?: string; draft?: string; id: number }

export function GitBar({ room, workspace, copy, say }: { room: string; workspace: string; copy?: CopyInfo; say: (t: string) => void }) {
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [busy, setBusy] = useState('')
  const [pullBlocked, setPullBlocked] = useState(false)
  const [bringBlocked, setBringBlocked] = useState<string[] | null>(null)
  const [ahead, setAhead] = useState<number | null>(null)

  const load = useCallback(async () => {
    if (!workspace) { setStatus(null); return }
    try { setStatus((await desk.call('git:status', room)) ?? null) } catch { setStatus(null) }
  }, [room, workspace])
  // A folder change (into a copy, or back) must not keep showing the old folder's branch.
  useEffect(() => { setStatus(null); setPullBlocked(false); setBringBlocked(null); setAhead(null); load() }, [room, workspace, load])
  useEffect(() => {
    const t = setInterval(load, 10000)
    addEventListener('focus', load)
    addEventListener('lb:git', load)
    return () => { clearInterval(t); removeEventListener('focus', load); removeEventListener('lb:git', load) }
  }, [load])
  useEffect(() => {
    if (!copy) { setAhead(null); return }
    let on = true
    desk.call('git:copycheck', room).then((c) => { if (on) setAhead(typeof c?.ahead === 'number' ? c.ahead : null) }).catch(() => {})
    return () => { on = false }
  }, [copy, room, status])

  if (!status?.repo) return null

  const notice = (text: string, button: string, draft: string) => dispatchEvent(new CustomEvent('lb:gitnotice', { detail: { room, text, button, draft } }))
  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return
    setBusy(label)
    try { await fn() } catch (e) { say(reason(e)) } finally { setBusy(''); load() }
  }
  const openCommit = () => dispatchEvent(new CustomEvent('lb:gitcommit', { detail: { room } }))
  const doPush = () => run('Push', async () => {
    const r = await desk.call('git:push', room)
    say(r?.ok ? 'Pushed' : r?.error || 'Push failed')
  })
  const doPull = () => run('Pull', async () => {
    const r = await desk.call('git:pull', room)
    if (r?.ok) { setPullBlocked(false); say('Pulled') }
    else {
      setPullBlocked(true)
      say(r?.error || 'Pull failed')
      notice(r?.error || 'Pull failed', 'Let the agents solve it', `Bring this folder up to date with its remote. A plain pull would not fast-forward${r?.error ? ` (${r.error})` : ''}. Look at what has diverged, reconcile the work in this folder without losing anything, and do not push.`)
    }
  })
  const doPr = () => run('Open pull request', async () => {
    const r = await desk.call('git:pr', room)
    say(r?.ok ? 'Pull request page opened' : r?.error || 'Could not open the pull request page')
  })
  const doBring = () => run('Bring it back', async () => {
    const r = await desk.call('git:bringback', room)
    if (r?.ok) say(r.note || `Brought back into ${copy?.base}`)
    else if (r?.conflicts?.length) {
      setBringBlocked(r.conflicts)
      say(r.error)
      notice(r.error, 'Let the agents fix it in this copy', `Bring my copy back: ${copy?.branch} no longer merges cleanly into ${copy?.base} (${r.conflicts.join(', ')}). Reconcile this copy with ${copy?.base} here, fix the conflicts, and leave it ready to bring back. Do not push.`)
    } else say(r?.error || 'Could not bring it back')
  })
  const draftFor = (text: string) => run('Draft', async () => {
    await desk.call('git:draft', room, text)
    say('Draft in the message box — check it, then send it')
  })

  const next = nextAction(status, !!busy)
  const byLabel: Record<string, () => void> = { Commit: openCommit, Push: doPush, Pull: doPull, 'Open pull request': doPr }
  const primary: { label: string; disabled?: boolean; reason?: string; run: () => void } | null = copy
    ? status.dirty
      ? { label: 'Commit', run: openCommit }
      : ahead && ahead > 0
        ? { label: 'Bring it back', run: doBring }
        : null
    : next.label
      ? { label: next.label, disabled: next.disabled, reason: next.reason || undefined, run: byLabel[next.label] }
      : null

  const item = (label: string, line: string, disabled: boolean, runIt: () => void) => (
    <button key={label} className="item" disabled={disabled} onClick={() => runIt()}>
      <span className="grow"><b>{label}</b><span>{line}</span></span>
    </button>
  )
  const files = status.files.length
  const menuItems: ReactNode[] = [
    item('Commit', status.dirty ? `${files} changed file${files === 1 ? '' : 's'}` : 'Nothing to commit', !status.dirty, openCommit),
    item('Push', !status.branch ? 'Check out a branch first' : !status.remote ? 'Add a remote first' : status.ahead && status.behind ? 'Diverged from the remote. Pull first' : status.behind ? 'Behind the remote. Pull first' : !status.upstream ? 'Pushes and sets the upstream' : status.ahead ? `${status.ahead} commit${status.ahead === 1 ? '' : 's'} to push` : 'Nothing new to push', !status.branch || !status.remote || status.behind > 0 || (!!status.upstream && status.ahead === 0), doPush),
    item('Pull', !status.upstream ? 'Push first, so there is an upstream' : status.behind ? `${status.behind} to bring in, fast-forward only` : 'Fetch and fast-forward', !status.upstream, doPull),
    item('Open pull request', !status.branch ? 'Check out a branch first' : status.isDefaultBranch ? `Already on ${status.defaultBranch}` : !status.remote ? 'Add a remote first' : status.aheadOfDefault ? `${status.aheadOfDefault} commit${status.aheadOfDefault === 1 ? '' : 's'} ahead of ${status.defaultBranch}` : `Nothing ahead of ${status.defaultBranch ?? 'the default branch'}`, !status.branch || status.isDefaultBranch || !status.remote || status.aheadOfDefault === 0, doPr),
  ]
  if (copy) menuItems.push(item('Bring it back', status.dirty ? 'Commit in the copy first' : ahead === 0 ? 'Nothing new in the copy' : `Merges ${copy.branch} into ${copy.base}`, status.dirty || ahead !== null && ahead === 0, doBring))
  if (pullBlocked) menuItems.push(item('Let the agents solve the pull', 'Puts a drafted message in the message box, not sent', false, () => draftFor(`Bring this folder up to date with its remote. A plain pull would not fast-forward. Look at what has diverged, reconcile the work in this folder without losing anything, and do not push.`)))
  if (bringBlocked && copy) menuItems.push(item('Let the agents fix it in this copy', 'Puts a drafted message in the message box, not sent', false, () => draftFor(`Bring my copy back: ${copy.branch} no longer merges cleanly into ${copy.base} (${bringBlocked.join(', ')}). Reconcile this copy with ${copy.base} here, fix the conflicts, and leave it ready to bring back. Do not push.`)))

  const branchLabel = status.branch ?? 'detached HEAD'
  return (
    <span className="gitbar">
      {copy && <span className="gittag mono" title={`Working in a copy of ${copy.base} on ${copy.branch}`}>copy · {copy.base}</span>}
      <Menu label={`Git actions on ${branchLabel}`} className="gitmenu" button={
        <span className="gitbranch">
          <IconBranches />
          <span className="gitbranchname mono">{branchLabel}</span>
          {status.dirty && <span className="gitcounts mono" aria-hidden="true">+{status.added} −{status.removed}</span>}
        </span>
      }>
        {(close) => <>{menuItems.map((node, i) => (
          <span key={i} onClick={() => close()}>{node}</span>
        ))}</>}
      </Menu>
      {status.conflicted && <span className="gitconf" role="status">conflicts</span>}
      {primary && (
        <button className="btn small quiet gitprimary" disabled={primary.disabled || !!busy} title={primary.reason} onClick={primary.run}>
          {busy === primary.label && <Loader size={12} />}{primary.label}
        </button>
      )}
    </span>
  )
}

// Another room at work in this one's folder, and the way out of it. Two rooms that merely share a
// folder are nothing to say.
export function useShared(room: string, meta: RoomMeta, say: (t: string) => void) {
  const [busy, setBusy] = useState(false)
  const works = useApp((a) => { const mine = a.rooms.find((r) => r.id === room); return !!mine && a.rooms.some((r) => r.id !== room && r.busy && r.workspace === mine.workspace) }) && !meta.copy
  const own = async () => {
    if (busy) return
    setBusy(true)
    try {
      const r = await desk.call('git:owncopy', room, { carry: true })
      say(`This room now works in its own copy on ${r.branch}${r.carried ? ' — uncommitted work came along' : ''}`)
    } catch (e) { say(reason(e)) } finally { setBusy(false) }
  }
  return { works, own, busy }
}

// One quiet line where git has something to say that is not the bar's business: a pull or a
// merge that needs the agents, another room in the same folder, or a copy that needs its packages.
export function GitStrip({ room, meta, say }: { room: string; meta: RoomMeta; say: (t: string) => void }) {
  const shared = useShared(room, meta, say)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ room?: string; text?: string; button?: string; draft?: string }>).detail
      if (d?.room === room) setNotice({ text: String(d.text ?? ''), button: d.button, draft: d.draft, id: Date.now() })
    }
    addEventListener('lb:gitnotice', on)
    return () => removeEventListener('lb:gitnotice', on)
  }, [room])

  const install = meta.copy?.install
  // A room that was cut short says it where it asks whether to carry on.
  const folder = shared.works && !meta.cut
  if (!notice && !folder && !install) return null

  const runInstall = async () => {
    if (busy) return
    setBusy(true)
    try { say((await desk.call('git:install', room)) ? 'Package install opened in a terminal' : 'No install command belongs to this copy') }
    catch (e) { say(reason(e)) } finally { setBusy(false) }
  }
  const sendDraft = async () => {
    if (!notice?.draft || busy) return
    setBusy(true)
    try {
      await desk.call('git:draft', room, notice.draft)
      say('Draft in the message box — check it, then send it')
      setNotice(null)
    } catch (e) { say(reason(e)) } finally { setBusy(false) }
  }

  return (
    <div className="gitstrip" role="region" aria-label="Git in this room">
      {notice && (
        <span className="gitstripline" key={notice.id}>
          <span className="grow">{notice.text}</span>
          {notice.draft && <button className="btn small quiet" disabled={busy} onClick={sendDraft}>{notice.button ?? 'Let the agents solve it'}</button>}
          <button className="iconbtn" onClick={() => setNotice(null)} aria-label="Dismiss"><IconClose /></button>
        </span>
      )}
      {folder && (
        <span className="gitstripline">
          <span className="grow">Another room is working in this folder right now.</span>
          <button className="btn small quiet" disabled={shared.busy} onClick={shared.own}>Give this room its own copy</button>
        </span>
      )}
      {!!install && (
        <span className="gitstripline">
          <span className="grow">This copy needs its packages: <b className="mono">{install}</b></span>
          <button className="btn small quiet" disabled={busy} onClick={runInstall}>Run {install}</button>
        </span>
      )}
    </div>
  )
}

// In the room menu, for a folder git has never kept: one quiet item that turns versions on.
export function InitGitItem({ room, workspace, say, done }: { room: string; workspace: string; say: (t: string) => void; done: () => void }) {
  const [show, setShow] = useState(false)
  useEffect(() => {
    let on = true
    desk.call('git:folder', workspace).then((s) => { if (on) setShow(!!s?.git && !s?.repo) }).catch(() => {})
    return () => { on = false }
  }, [workspace])
  if (!show) return null
  return (
    <button className="item" onClick={async () => {
      done()
      try {
        await desk.call('git:init', room)
        say('Versions on for this folder. Nothing is committed yet')
        dispatchEvent(new Event('lb:git'))
      } catch (e) { say(reason(e)) }
    }}>
      <span className="grow"><b>Keep versions of this folder</b><span>Turns this folder into a git repository. No first commit</span></span>
    </button>
  )
}

// Deleting a room that works in its own copy: the copy goes too only when nothing in it would be
// lost; otherwise the room goes and the copy stays, and the item says what is in it.
export function DeleteRoomItem({ room, done, say, open }: { room: string; done: () => void; say: Tell; open?: (room: string) => void }) {
  const [stage, setStage] = useState<'sure' | 'confirm' | 'ask' | 'dirty'>('sure')
  const [check, setCheck] = useState<{ clean?: boolean; files?: string[]; path?: string; busy?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const gone = async (deleteCopy: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      await desk.call('room:farewell', room, deleteCopy)
      undoDelete(room, say, open)
      done()
    } catch (e) { say(reason(e)); setBusy(false) }
  }
  const second = async () => {
    setBusy(true)
    try {
      const c = await desk.call('git:copycheck', room)
      setCheck(c)
      if (!c?.copy) { await desk.call('room:farewell', room, false); undoDelete(room, say, open); done(); return }
      setStage(c.clean && !c.busy ? 'ask' : 'dirty')
    } catch { await desk.call('room:farewell', room, false).catch(() => {}); undoDelete(room, say, open); done() } finally { setBusy(false) }
  }
  if (stage === 'ask') return (
    <div className="gitdelchoice" role="group" aria-label="Delete this room and its copy?">
      <p>This room works in its own copy. The copy can go with the room — its branch stays in the repository either way.</p>
      <div className="gitdelbtns">
        <button className="btn small quiet" disabled={busy} onClick={() => void gone(false)}>Delete room only</button>
        <button className="btn small quiet danger" disabled={busy} onClick={() => void gone(true)}>Delete room and copy</button>
      </div>
    </div>
  )
  if (stage === 'dirty') return (
    <div className="gitdelchoice" role="group" aria-label="This copy has work that would be lost">
      <p>{check?.busy ? 'An agent is still working in this copy.' : `This copy has uncommitted work (${(check?.files ?? []).slice(0, 3).join(', ')}${(check?.files?.length ?? 0) > 3 ? '…' : ''}), so deleting it would lose that.`} Delete the room only; the copy stays{check?.path ? <> at <span className="mono">{check.path}</span></> : ''}.</p>
      <button className="btn small quiet" disabled={busy} onClick={() => void gone(false)}>Delete room, keep copy</button>
    </div>
  )
  return (
    <button className={`item danger${stage === 'confirm' ? ' sure' : ''}`} disabled={busy}
      onClick={() => { if (stage === 'sure') setStage('confirm'); else void second() }}
      onMouseLeave={() => { if (stage === 'confirm') setStage('sure') }}>
      <span className="grow"><b>{stage === 'confirm' ? 'Click again to delete' : 'Delete room'}</b><span>The folder and its files stay where they are</span></span>
    </button>
  )
}
