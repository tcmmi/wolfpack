import { useContext, useEffect, useState, type ReactNode } from 'react'
import { parseTarget } from '../../shared/files'
import { isShown } from '../../shared/pictures'
import { desk } from '../lib/desk'
import { Here, openTile } from '../lib/kinds'
import { open as openPicture } from '../lib/pictures'

// A path in the chat, in a step or in a list of changes, as a way to read that file beside the chat.

export type Open = { path: string; line?: number; end?: number }

// Opens a file of the room beside the chat, at its line where one is named. What is shown as a
// picture, a video or a model opens in the room's viewer, as before.
export function openFile(room: string, path: string, line?: number, end?: number) {
  if (isShown(path)) return void desk.call('files:where', room, path).then((a) => { if (typeof a === 'string') openPicture(a, null) })
  // The tile keeps one name for a file: from the room's folder, with slashes.
  desk.call('files:rel', room, path).then((rel: string | { error: string }) => {
    if (typeof rel === 'string') openTile(room, 'files', { path: rel, line, end } satisfies Open)
  })
}

// Whether a path names a file in the room, asked for in groups so a long reply is one question.
const known = new Map<string, { yes: boolean; at: number }>()
const waiting = new Map<string, Map<string, ((yes: boolean) => void)[]>>()
function exists(room: string, path: string): Promise<boolean> {
  const hit = known.get(`${room}\0${path}`)
  if (hit && (hit.yes || Date.now() - hit.at < 4000)) return Promise.resolve(hit.yes)
  return new Promise((done) => {
    let q = waiting.get(room)
    if (!q) {
      q = new Map()
      waiting.set(room, q)
      setTimeout(() => {
        waiting.delete(room)
        const paths = [...q!.keys()]
        for (let i = 0; i < paths.length; i += 50) {
          const part = paths.slice(i, i + 50)
          desk.call('files:stat', room, part).then((r: unknown) => {
            part.forEach((p, j) => {
              const yes = Array.isArray(r) && !!r[j]
              known.set(`${room}\0${p}`, { yes, at: Date.now() })
              for (const f of q!.get(p) ?? []) f(yes)
            })
          }, () => part.forEach((p) => q!.get(p)?.forEach((f) => f(false))))
        }
      }, 0)
    }
    q.set(path, [...(q.get(path) ?? []), done])
  })
}

const looksLikeFile = (s: string) => !/[*?{}|<>$`"']/.test(s) && (/\.[A-Za-z0-9]{1,8}$/.test(s) || s.includes('/'))

// A path that is in the room, as a button that opens it. Wherever it is not, or there is no room to
// ask, what it wraps stays as it was.
export function FileLink({ path, children, check = false }: { path: string; children: ReactNode; check?: boolean }) {
  const room = useContext(Here)
  const target = room ? parseTarget(path) : null
  const ok = !!target && looksLikeFile(target.path) && !isShown(target.path)
  const [yes, setYes] = useState(!check)
  useEffect(() => {
    if (!ok || !check) return
    let alive = true
    exists(room, target!.path).then((r) => { if (alive) setYes(r) })
    return () => { alive = false }
  }, [room, ok, check, target?.path])
  if (!ok || !yes) return <>{children}</>
  return (
    <button type="button" className="fileref path" title={`Open ${target!.path} beside the chat`} onClick={() => openFile(room, target!.path, target!.line, target!.end)}>{children}</button>
  )
}
