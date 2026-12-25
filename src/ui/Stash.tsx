import { FILES_ONLY } from '../../shared/pictures'
import { clock, useApp } from '../lib/desk'
import { pastedLines, pasteLabel } from '../lib/pastes'
import { HOME, take, useStash, type Kept } from '../lib/stash'
import { nameOf } from '../../shared/pictures'
import { IconArchive, IconClose } from './icons'
import { Menu } from './Access'

// The messages put aside with Ctrl+S: the ones from this room first, then those from the others.
// The counter says how many wait here.
const gist = (k: Kept) => {
  const words = k.text.replace(/\s+/g, ' ').trim()
  if (words && words !== FILES_ONLY) return words.slice(0, 90)
  const f = k.files[0]
  return f ? (pastedLines(f) ? pasteLabel(pastedLines(f)!) : nameOf(f)) : 'Empty'
}
const when = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? clock(at) : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))

export function StashMenu({ room = HOME, now, bring }: { room?: string; now: boolean; bring: (k: Kept) => void }) {
  const all = useStash()
  const rooms = useApp((s) => s.rooms)
  const here = all.filter((k) => k.room === room)
  if (!all.length) return null
  const other = all.filter((k) => k.room !== room)
  const name = (id: string) => (id === HOME ? 'New room' : id ? rooms.find((r) => r.id === id)?.name ?? 'A room' : 'A deleted room')
  const row = (k: Kept, close: () => void, far: boolean) => (
    <div key={k.id} className="kept">
      <button type="button" className="item" onClick={() => { close(); bring(k) }} title={k.text.slice(0, 600)}>
        <span className="grow"><b>{gist(k)}</b><span>{far ? `${name(k.room)}, ` : ''}{when(k.at)}{k.files.length ? `, ${k.files.length} file${k.files.length > 1 ? 's' : ''}` : ''}</span></span>
      </button>
      <button type="button" className="iconbtn" onClick={() => take(k.id)} aria-label={`Delete “${gist(k).slice(0, 40)}”`} title="Delete"><IconClose /></button>
    </div>
  )
  return (
    <Menu label="Messages put aside" className="stashmenu" button={<><IconArchive /><span className="stashcount" title={`${here.length} put aside here`}>{here.length || all.length}</span></>}>
      {(close) => (
        <div className="stashlist">
          {here.length > 0 && <div className="stashhead">Put aside here</div>}
          {here.map((k) => row(k, close, false))}
          {other.length > 0 && <div className="stashhead">{here.length ? 'In other rooms' : 'Put aside in other rooms'}</div>}
          {other.map((k) => row(k, close, true))}
          <div className="stashnote">{now ? 'What is in the box now is put aside when you bring one back.' : 'Brought back, it leaves this list.'}</div>
        </div>
      )}
    </Menu>
  )
}
