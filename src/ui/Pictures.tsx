import { useContext, useState, type CSSProperties, type ReactNode } from 'react'
import { pastedLines, pasteLabel } from '../lib/pastes'
import { parseTarget } from '../../shared/files'
import { isModel, isPicture, isShown, isVideo, nameOf } from '../../shared/pictures'
import { clock } from '../lib/deck'
import { desk } from '../lib/desk'
import { Here } from '../lib/kinds'
import { Folder, open, sizeFor, toneOf, useFacts, useKnown, useLocate, usePicture } from '../lib/pictures'
import { openFile } from './FileLink'
import { megabytes, Shape } from './Model'
import { Clip, Moving } from './Player'
import { IconClose, IconCube, IconImage, IconPlay } from './icons'

// Anything taller than this against its width is a whole page, shown from its top.
const LONG = 0.42

// What a small picture stands for where it is none itself: a video, with its length, or a model.
export function Sort({ path }: { path: string }) {
  const facts = useFacts(path)
  if (isVideo(path)) return <span className="sortmark" aria-hidden><IconPlay />{!!facts?.ms && clock(facts.ms / 1000)}</span>
  return isModel(path) ? <span className="sortmark" aria-hidden><IconCube /></span> : null
}

// One picture, in its own proportions, and the whole of it a click away. Its place is kept from
// the first frame when its size is known; a field of dots stands there until it lands.
export function Pic({ path, alt, most = 640, className = '', children }: { path: string; alt?: string; most?: number; className?: string; children?: ReactNode }) {
  const { spot, pic, missing } = usePicture<HTMLButtonElement>(path, most)
  const [tone, setTone] = useState<string>()
  const [real, setReal] = useState<{ width: number; height: number }>()
  const name = nameOf(path)
  const size = pic?.width ? pic : real ?? sizeFor(path)
  const ar = size ? size.width / size.height : 1.6
  const long = !!size && ar < LONG
  const style = { '--ar': long ? 0.75 : +ar.toFixed(4), '--w': size?.width ?? 640 } as CSSProperties
  if (missing || pic?.why) return (
    <span className={`pic gone ${className}`} style={{ '--ar': 1.6, '--w': 640 } as CSSProperties} title={pic?.why ? `${name}: ${pic.why}` : path}>
      <span className="picgone"><IconImage /><b>{name}</b><small>{missing ? 'Moved or deleted' : 'Cannot be shown'}</small></span>
    </span>
  )
  return (
    <button ref={spot} type="button" className={`pic${pic ? ' here' : ''}${long ? ' long' : ''} ${className}`} style={style} data-pic={path} data-tone={tone}
      title={name} aria-label={`Open ${alt || name}`} onClick={(e) => open(path, e.currentTarget)}
      onContextMenu={(e) => { e.preventDefault(); dispatchEvent(new CustomEvent('lb:picture-menu', { detail: { path, x: e.clientX, y: e.clientY, from: e.currentTarget } })) }}>
      {pic?.large
        ? <span className="picgone"><IconCube /><b>{name}</b><small>{megabytes(pic.bytes)}</small></span>
        : pic
        ? <img src={pic.src} alt={alt || name} width={size?.width} height={size?.height} draggable={false}
            onLoad={(e) => { const i = e.currentTarget; if (isPicture(path)) setTone(toneOf(i)); if (!pic.width && i.naturalWidth) setReal({ width: i.naturalWidth, height: i.naturalHeight }) }} />
        : <span className="picwait" aria-hidden><i className="dots" /><i className="dots lit" /></span>}
      {!isPicture(path) && !pic?.large && <Sort path={path} />}
      {children}
    </button>
  )
}

type Item = { path: string; alt?: string }

// One by itself, in what its kind asks for: a video plays, a GIF can be held, a model is turned.
function Sole({ path, alt }: Item) {
  const facts = useFacts(path)
  if (isVideo(path)) return <Clip path={path} alt={alt} />
  if (isModel(path)) return <Shape path={path} alt={alt} />
  return facts?.moves ? <Moving path={path} alt={alt} /> : <Pic path={path} alt={alt} most={1280} />
}

// What one message shows. Pictures that follow each other share rows of equal height; a video or a
// model stands by itself between them.
export function Pics({ list }: { list: Item[] }) {
  const rows: Item[][] = []
  for (const p of list) {
    const row = rows.at(-1)
    if (row && isPicture(p.path) && isPicture(row[0].path)) row.push(p)
    else rows.push([p])
  }
  return rows.map((row, i) => (
    <div key={i} className={`pics${row.length > 1 ? ' many' : ''}`}>
      {row.length > 1 ? row.map((p, n) => <Pic key={p.path + n} path={p.path} alt={p.alt} most={1280} />) : <Sole key={row[0].path} {...row[0]} />}
    </div>
  ))
}

// What an agent put in its answer. One that is not a picture on this computer keeps its words.
export function Shown({ items }: { items: { alt: string; to: string }[] }) {
  const locate = useLocate()
  const list = items.map((x) => ({ ...x, path: locate(x.to) }))
  const pics = list.filter((x): x is typeof x & { path: string } => !!x.path && isShown(x.path))
  const rest = list.filter((x) => !x.path || !isShown(x.path))
  return (
    <>
      {pics.length > 0 && <Pics list={pics} />}
      {rest.map((x, i) => <p key={i}><FileRef to={x.to}>{x.alt || nameOf(x.to)}</FileRef></p>)}
    </>
  )
}

const kind = (path: string) => { const n = nameOf(path); return n.includes('.') ? n.split('.').pop()!.slice(0, 5) : 'file' }

// A file the room does not show: its name, and what kind it is.
export function Doc({ path, children }: { path: string; children?: ReactNode }) {
  const name = nameOf(path)
  const pasted = pastedLines(path)
  const face = <><b>{pasted ? pasteLabel(pasted) : name}</b><small>{pasted ? 'text' : kind(path)}</small></>
  return children
    ? <span className="doc" title={path}>{face}{children}</span>
    : <button type="button" className="doc" title={`Show ${path}`} onClick={() => desk.call('file:show', path)}>{face}</button>
}

// What was sent with a message, above its words: pictures as pictures, everything else as a card.
export function Sent({ files }: { files: string[] }) {
  const pics = files.filter(isShown)
  const docs = files.filter((f) => !isShown(f))
  return (
    <div className="sent">
      {pics.length > 0 && <div className={`sentpics${pics.length > 1 ? ' many' : ''}`}>{pics.length > 1 ? pics.map((p) => <Pic key={p} path={p} />) : <Sole path={pics[0]} />}</div>}
      {docs.length > 0 && <div className="docs">{docs.map((d) => <Doc key={d} path={d} />)}</div>}
    </div>
  )
}

// The files waiting in the message box, each with its own way out.
export function Waiting({ files, drop }: { files: string[]; drop: (path: string) => void }) {
  return (
    <div className="attached" data-pictures>
      {files.map((f) => {
        const out = <button type="button" className="drop" onClick={() => drop(f)} aria-label={`Remove ${nameOf(f)}`} title="Remove"><IconClose /></button>
        return isShown(f) ? <span key={f} className="held"><Pic path={f} />{out}</span> : <Doc key={f} path={f}>{out}</Doc>
      })}
    </div>
  )
}

// A path or a link in a message that leads to a file on this computer. A picture, a video or a
// model opens in the room; any other file is shown in its folder, never started.
export function FileRef({ to, children, code = false }: { to: string; children: ReactNode; code?: boolean }) {
  const path = useLocate()(to)
  const room = useContext(Here)
  const folder = useContext(Folder)
  const picture = !!path && isShown(path)
  const known = useKnown(picture ? path : null)
  const face = code ? <code title={path ?? to}>{children}</code> : <>{children}</>
  if (!path || (picture ? !known : code)) return code ? face : <code title={to}>{children}</code>
  return (
    <button type="button" className={`fileref${code ? ' path' : ''}`} title={picture ? `Open ${path}` : `Show ${path}`}
      onClick={(e) => {
        if (picture) return open(path, e.currentTarget)
        // A file in the room's folder is read beside the chat; any other is shown where it is.
        const inRoom = !!room && !!folder && path.replace(/\\/g, '/').toLowerCase().startsWith(folder.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() + '/')
        if (inRoom) { const t = parseTarget(to); openFile(room, path, t?.line, t?.end) } else desk.call('file:show', path)
      }}>{face}</button>
  )
}

// A picture in the middle of a line, a list or a table cell.
export function InlinePic({ to, alt }: { to: string; alt: string }) {
  const path = useLocate()(to)
  if (path && isShown(path)) return <Pic path={path} alt={alt} className="inline" />
  return <FileRef to={to}>{alt || nameOf(to)}</FileRef>
}
