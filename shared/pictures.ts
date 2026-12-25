// Pictures, videos and 3D models in a room: which files are any of them, and where the one an
// agent named is on disk. Agents write a path in many ways: relative to the room's folder,
// absolute, as a file address, with its spaces escaped, or wrapped in angle brackets because of
// them.

const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i
const VIDEO = /\.(mp4|m4v|mov|webm|mkv|ogv)$/i
const MODEL = /\.(glb|gltf|obj|stl|ply|fbx)$/i
export const isPicture = (path: string) => PICTURE.test(path)
export const isVideo = (path: string) => VIDEO.test(path)
export const isModel = (path: string) => MODEL.test(path)
// Whatever the room shows itself, where any other file is only named.
export const isShown = (path: string) => isPicture(path) || isVideo(path) || isModel(path)
export const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

// What a message says when only files were sent, for agents that need words to answer to. The room
// shows the files alone, since the person never typed it.
export const FILES_ONLY = 'Have a look at the attached files.'

// Pictures and videos a message shows in its text: change gets what each looks like as it was
// written, its words and its file, and says what stands there instead. Code is left as it is.
const NAMED = /!\[([^\]\n]*)\]\((<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)/g
export function eachShown(text: string, change: (all: string, alt: string, ref: string) => string): string {
  if (!text.includes('![')) return text
  let fenced = false
  return text.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return line }
    if (fenced || !line.includes('![')) return line
    return line.split(/(`[^`\n]*`)/).map((bit, i) => (i % 2 ? bit : bit.replace(NAMED, (all, alt: string, to: string) => {
      const ref = to.trim().replace(/^<([\s\S]*)>$/, '$1').replace(/\s+(?:"[^"]*"|'[^']*')$/, '').trim()
      // One from the web is a link, as it is in the window.
      return !ref || /^https?:/i.test(ref) ? all : change(all, alt, ref)
    }))).join('')
  }).join('\n')
}

const drive = /^[A-Za-z]:[\\/]/
const share = /^(\\\\|\/\/)/
export const isWhole = (path: string) => drive.test(path) || share.test(path) || path.startsWith('/')

// The file a reference points at, or null when it is not one on this computer. A network share is
// only followed when the room itself is on it: opening one signs in to whoever runs the server,
// and the path can come from a page an agent read.
export function locate(ref: string, folder: string): string | null {
  let p = ref.trim().replace(/^<([\s\S]*)>$/, '$1').replace(/\s+(?:"[^"]*"|'[^']*')$/, '').trim()
  if (!p || p.startsWith('#')) return null
  const address = /^file:\/\//i.test(p)
  if (address) p = p.slice(7).replace(/^localhost(?=\/)/i, '')
  else if (/^[a-z][\w+.-]+:/i.test(p)) return null
  if (address || /%[0-9a-f]{2}/i.test(p)) { try { p = decodeURIComponent(p) } catch {} }
  // /C:/Users/... is how a file address writes a Windows path.
  p = p.replace(/^\/(?=[A-Za-z]:[\\/])/, '')
  if (!isShown(p)) p = p.replace(/[?#].*$/, '').replace(/:\d+(?::\d+)?$/, '')
  if (!p) return null
  const windows = drive.test(folder) || share.test(folder) || drive.test(p)
  if (!isWhole(p)) {
    if (!folder) return null
    p = `${folder.replace(/[\\/]+$/, '')}/${p}`
  }
  const path = tidy(p, windows)
  if (share.test(path) && !inside(path, tidy(folder, windows))) return null
  return path
}

const inside = (path: string, folder: string) => !!folder && path.toLowerCase().startsWith(folder.toLowerCase().replace(/[\\/]+$/, '') + '\\')

// One way to write a path, so the same picture named twice is known to be the same.
function tidy(path: string, windows: boolean) {
  const root = path.match(/^(?:[\\/]{2}|[A-Za-z]:[\\/]|\/)?/)![0]
  const out: string[] = []
  for (const part of path.slice(root.length).split(windows ? /[\\/]+/ : /\/+/)) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return (windows ? root.replace(/\//g, '\\') : root) + out.join(windows ? '\\' : '/')
}

export const samePath = (a: string, b: string) => {
  const flat = (p: string) => (drive.test(p) || share.test(p) ? tidy(p, true).toLowerCase() : p)
  return flat(a) === flat(b)
}
