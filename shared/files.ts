import { FORMER_DRAWER } from './former'

// The pure parts of the room's files beside the chat: which paths are allowed at all, how a path
// typed in a message is read, how names are matched and ranked, how a file's text goes in and out
// of an editor without changing what the person did not touch, and how a note on some lines reads
// to an agent. electron/files.ts does the reading and writing and uses these checks first.

// ---- Paths ----

// Names Windows treats as devices, also with an extension (con.txt is still the console).
const DEVICE = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$)(\..*)?$/i
const META = /^\$(mft|mftmirr|logfile|volume|attrdef|bitmap|boot|badclus|secure|upcase|extend|recycle\.bin)$/i
// Where git and Wolfpack keep their own: never shown, read or written from here, in the room's folder
// or in any below it (a repository inside another, a worktree's .git file).
export const HIDDEN = new Set(['.git', '.wolfpack', FORMER_DRAWER])
export const hidden = (path: string) => path.split(/[\\/]/).some((p) => HIDDEN.has(p.toLowerCase()))
export const MAX_PATH = 1024

export type Rel = { ok: true; rel: string; parts: string[] } | { ok: false; why: string }

// A path inside the room's folder as it comes from the window: relative, no way out of the folder,
// and nothing Windows would read as something else (a device, a stream, a network path). win: the
// rules of Windows, where the separator is both slashes and a colon starts a stream.
export function checkRel(raw: unknown, win: boolean): Rel {
  const no = (why: string): Rel => ({ ok: false, why })
  if (typeof raw !== 'string' || !raw) return no('There is no file named')
  if (raw.length > MAX_PATH) return no('That path is too long')
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return no('That path has characters a file cannot have')
  const text = win ? raw.replace(/\\/g, '/') : raw
  if (text.startsWith('/')) return no('That path is not inside the folder')
  if (win && /^[a-z]:/i.test(text)) return no('That path is not inside the folder')
  const parts = text.split('/').filter((p) => p && p !== '.')
  if (!parts.length) return no('There is no file named')
  for (const p of parts) {
    if (p === '..') return no('That path leaves the folder')
    if (win) {
      if (/[<>:"|?*]/.test(p)) return no('That name has characters Windows does not allow, or names a stream')
      if (/[. ]$/.test(p)) return no('Windows does not allow a name that ends in a dot or a space')
      if (DEVICE.test(p) || META.test(p)) return no('That name is one Windows keeps for itself')
    }
  }
  if (parts.some((p) => HIDDEN.has(p.toLowerCase()))) return no('That belongs to git or Wolfpack itself')
  return { ok: true, rel: parts.join('/'), parts }
}

// ---- A path as written in a message ----

export type Target = { path: string; line?: number; end?: number; col?: number }

// What an agent or the person writes: src/app.ts:42, src/app.ts:42:7, src/app.ts:10-20, app.ts#L12,
// app.ts#L12-L20, a Windows path with a drive. Not a link and not a sentence.
export function parseTarget(text: string): Target | null {
  const s = text.trim().replace(/^[`'"(<\[]+|[`'")>\],.;]+$/g, '')
  if (!s || s.length > MAX_PATH || /\s/.test(s) || /^[a-z][a-z0-9+.-]+:\/\//i.test(s)) return null
  const hash = /^(.*)#L(\d+)(?:C\d+)?(?:-L?(\d+))?$/i.exec(s)
  if (hash) return span(hash[1], hash[2], hash[3])
  const range = /^(.*?[^:\d]|[a-z]:[^:]*?):(\d+)(?::(\d+))?(?:-(\d+))?$/i.exec(s)
  if (range && range[1]) {
    const t = span(range[1], range[2], range[4])
    if (t && range[3] && !range[4]) t.col = Number(range[3])
    return t
  }
  return /[\\/.]/.test(s) ? { path: s } : null
}
function span(path: string, a: string, b?: string): Target | null {
  if (!path || !/[\\/.]/.test(path)) return null
  const line = Number(a)
  const end = b ? Number(b) : undefined
  if (!line) return { path }
  return { path, line, ...(end && end >= line ? { end } : {}) }
}

// ---- Finding by name ----

export type Found = { path: string; changed?: boolean }

// How well a word matches a path, or -1: every letter in order. Better for letters that follow each
// other, that start a word or the name, and for a match in the file's own name rather than its folders.
function score(word: string, low: string, nameAt: number): number {
  let at = -1
  let best = 0
  let run = 0
  for (let i = 0; i < word.length; i++) {
    const next = low.indexOf(word[i], at + 1)
    if (next < 0) return -1
    const prev = low.charCodeAt(next - 1)
    const start = next === 0 || prev === 47 || prev === 45 || prev === 95 || prev === 46 || prev === 32
    run = next === at + 1 && i > 0 ? run + 1 : 0
    best += 1 + run * 3 + (start ? 6 : 0) + (next >= nameAt ? 2 : 0)
    at = next
  }
  // A whole word in the name counts most.
  const whole = low.indexOf(word, nameAt)
  return best + (whole >= 0 ? 16 + (whole === nameAt ? 12 : 0) : 0)
}

export type Lists = { all: string[]; lower?: string[]; changed?: Set<string>; recent?: string[] }

// The best matches for what was typed, the files changed meanwhile and the ones opened lately first
// where it makes no difference. No words: those, then the rest, shallow ones before deep ones.
export function rank(list: Lists, words: string, max = 50): Found[] {
  const ws = words.toLowerCase().split(/[\s]+/).filter(Boolean).map((w) => w.replace(/\\/g, '/'))
  const low = list.lower ?? list.all.map((p) => p.toLowerCase())
  const changed = list.changed ?? new Set<string>()
  const recent = new Map((list.recent ?? []).map((p, i) => [p, i]))
  const top: { path: string; s: number }[] = []
  const worst = () => (top.length < max ? -Infinity : top[top.length - 1].s)
  for (let i = 0; i < list.all.length; i++) {
    const p = list.all[i]
    const l = low[i]
    const nameAt = l.lastIndexOf('/') + 1
    let s = 0
    for (const w of ws) {
      const one = score(w, l, nameAt)
      if (one < 0) { s = -1; break }
      s += one
    }
    if (s < 0) continue
    // Less depth and a shorter name are a tie-breaker, never more than a letter of match.
    s = s * 4 - Math.min(l.length, 120) / 30 - (l.split('/').length - 1) * 0.2
    const r = recent.get(p)
    if (r !== undefined) s += ws.length ? 6 : 1000 - r
    if (changed.has(p)) s += ws.length ? 5 : 500
    if (s <= worst()) continue
    let at = top.length
    while (at > 0 && top[at - 1].s < s) at--
    top.splice(at, 0, { path: p, s })
    if (top.length > max) top.pop()
  }
  return top.map((t) => (changed.has(t.path) ? { path: t.path, changed: true } : { path: t.path }))
}

// ---- Ignore rules, for a folder that git does not know ----

// The rules of one .gitignore: comments, !, a trailing / for folders, a leading / for the top,
// *, ** and ?. Enough to keep build output out of the list where there is no git to ask.
export function ignores(text: string): (rel: string, dir: boolean) => boolean {
  const rules = text.split(/\r?\n/).map((l) => l.replace(/(?<!\\)\s+$/, '')).filter((l) => l && !l.startsWith('#')).map((l) => {
    const not = l.startsWith('!')
    let g = not ? l.slice(1) : l
    const only = g.endsWith('/')
    if (only) g = g.slice(0, -1)
    const anchored = g.includes('/')
    g = g.replace(/^\//, '')
    const body = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(?:.*/)?')
    return { not, only, re: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}$`) }
  })
  return (rel, dir) => {
    let out = false
    for (const r of rules) if ((!r.only || dir) && r.re.test(rel)) out = !r.not
    return out
  }
}

// Folders nobody reads on purpose: where a program keeps what it fetched or built.
export const SKIP = new Set(['node_modules', '.git', '.wolfpack', FORMER_DRAWER, '.hg', '.svn', '__pycache__', '.next', '.nuxt', '.venv', 'venv', 'target', 'dist', 'build', 'out', '.cache', '.gradle', '.idea', '.vs', 'bower_components', 'Pods', '.turbo', '.parcel-cache'])

// ---- Text in and out of an editor ----

export type Eol = 'lf' | 'crlf' | 'cr'
export type Coding = 'utf8' | 'utf16le' | 'latin1'
export type Shape = { eol: Eol; coding: Coding; bom: boolean; mixed: boolean }

const EOL: Record<Eol, string> = { lf: '\n', crlf: '\r\n', cr: '\r' }

// What a file's bytes say about how it is written, and its text with every line end a plain \n,
// which is all an editor can hold. Null for bytes that are not text.
// A file that mixes line ends also gives them one by one (n: \n, w: \r\n, c: \r), so a save can leave the ones nobody touched.
export function readText(bytes: Uint8Array): { text: string; shape: Shape; ends?: string } | null {
  let bom = false
  let coding: Coding = 'utf8'
  let from = 0
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) { bom = true; from = 3 }
  else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) { bom = true; coding = 'utf16le'; from = 2 }
  else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return null
  if (coding === 'utf8') {
    const head = Math.min(bytes.length, 8000)
    for (let i = from; i < head; i++) if (bytes[i] === 0) return null
  }
  let text: string
  try {
    text = new TextDecoder(coding === 'utf16le' ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes.subarray(from))
  } catch {
    if (coding !== 'utf8') return null
    coding = 'latin1'
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  let lf = 0
  let crlf = 0
  let cr = 0
  let ends = ''
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 13) { if (text.charCodeAt(i + 1) === 10) { crlf++; i++; ends += 'w' } else { cr++; ends += 'c' } }
    else if (c === 10) { lf++; ends += 'n' }
  }
  const eol: Eol = crlf > lf && crlf >= cr ? 'crlf' : cr > lf ? 'cr' : 'lf'
  const kinds = (lf ? 1 : 0) + (crlf ? 1 : 0) + (cr ? 1 : 0)
  const plain = crlf || cr ? text.replace(/\r\n?/g, '\n') : text
  return { text: plain, shape: { eol, coding, bom, mixed: kinds > 1 }, ...(kinds > 1 ? { ends } : {}) }
}

// The line ends of an edited text: the file's usual one, and for a file that mixes them the very ones
// the lines that were not touched had, found from the lines the edit left at the start and the end.
function lineEnds(text: string, shape: Shape, was?: { text: string; ends: string }): string {
  const usual = EOL[shape.eol]
  if (!was?.ends) return shape.eol === 'lf' ? text : text.replace(/\n/g, usual)
  const now = text.split('\n'), before = was.text.split('\n')
  let head = 0
  while (head < now.length && head < before.length && now[head] === before[head]) head++
  let tail = 0
  while (tail < now.length - head && tail < before.length - head && now[now.length - 1 - tail] === before[before.length - 1 - tail]) tail++
  // The lines between what both keep are matched by a longest common run, as far as that is cheap enough.
  const from = new Map<number, number>()
  const a = now.slice(head, now.length - tail), b = before.slice(head, before.length - tail)
  const pairs: number[][] = [[-1, -1]]
  if (a.length * b.length <= 4_000_000) {
    const w = b.length + 1, table = new Uint32Array((a.length + 1) * w)
    for (let x = a.length - 1; x >= 0; x--) for (let y = b.length - 1; y >= 0; y--) table[x * w + y] = a[x] === b[y] ? table[(x + 1) * w + y + 1] + 1 : Math.max(table[(x + 1) * w + y], table[x * w + y + 1])
    for (let x = 0, y = 0; x < a.length && y < b.length;) {
      if (a[x] === b[y]) { pairs.push([x, y]); x++; y++ } else if (table[(x + 1) * w + y] >= table[x * w + y + 1]) x++; else y++
    }
  }
  pairs.push([a.length, b.length])
  // Between two lines that are kept, as many lines as were there are the same lines, changed.
  for (let k = 1; k < pairs.length; k++) {
    const [x1, y1] = pairs[k - 1], [x2, y2] = pairs[k]
    if (x2 - x1 === y2 - y1) for (let d = 0; d < x2 - x1; d++) if (x1 + d >= 0 && x1 + d < a.length) from.set(head + x1 + d, head + y1 + d)
  }
  const word = { n: '\n', w: '\r\n', c: '\r' } as const
  let out = ''
  for (let i = 0; i < now.length; i++) {
    out += now[i]
    if (i === now.length - 1) break
    const old = i < head ? i : i >= now.length - tail ? i - (now.length - before.length) : from.get(i) ?? -1
    const kind = old >= 0 && old < was.ends.length ? was.ends[old] as keyof typeof word : undefined
    out += kind ? word[kind] : usual
  }
  return out
}

// The bytes to write for an edited text: its line ends and encoding as they were. was: the file as it
// is on disk now, when the ends of a file that mixes them are to be kept.
export function writeText(text: string, shape: Shape, was?: { text: string; ends: string }): Uint8Array {
  const body = lineEnds(text, shape, was)
  if (shape.coding === 'utf16le') {
    const out = new Uint8Array((body.length + (shape.bom ? 1 : 0)) * 2)
    let at = 0
    if (shape.bom) { out[0] = 0xff; out[1] = 0xfe; at = 2 }
    for (let i = 0; i < body.length; i++, at += 2) { const c = body.charCodeAt(i); out[at] = c & 255; out[at + 1] = c >> 8 }
    return out
  }
  if (shape.coding === 'latin1') {
    // Characters the old encoding cannot hold would be lost silently: they are refused instead.
    const out = new Uint8Array(body.length)
    for (let i = 0; i < body.length; i++) {
      const c = body.charCodeAt(i)
      const b = c < 128 || (c > 159 && c < 256) ? c : WIN1252.get(c)
      if (b === undefined) throw new Error(`This file is not Unicode and cannot hold ${JSON.stringify(body[i])}`)
      out[i] = b
    }
    return out
  }
  const utf8 = new TextEncoder().encode(body)
  if (!shape.bom) return utf8
  const out = new Uint8Array(utf8.length + 3)
  out.set([0xef, 0xbb, 0xbf])
  out.set(utf8, 3)
  return out
}
// The characters Windows-1252 puts where Latin-1 has control codes.
const WIN1252 = new Map<number, number>()
for (let b = 128; b < 160; b++) WIN1252.set(new TextDecoder('windows-1252').decode(new Uint8Array([b])).charCodeAt(0), b)

// Which lines of the new text are not in the old one, 1-based: what an agent just wrote.
export function newLines(before: string, after: string): number[] {
  const a = before.split('\n')
  const b = after.split('\n')
  let lo = 0
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++
  let ea = a.length
  let eb = b.length
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb-- }
  const had = new Map<string, number>()
  for (let i = lo; i < ea; i++) had.set(a[i], (had.get(a[i]) ?? 0) + 1)
  const out: number[] = []
  for (let i = lo; i < eb; i++) {
    const n = had.get(b[i]) ?? 0
    if (n > 0) had.set(b[i], n - 1)
    else out.push(i + 1)
  }
  return out
}

export type Line = { kind: 'same' | 'add' | 'del' | 'gap'; a?: number; b?: number; text: string }

// What two texts have in common and what only one of them has, with a few lines around each change.
// Where so much differs that lining it up would take long, all of the middle is one change.
export function between(before: string, after: string, around = 3): Line[] {
  const a = before.split('\n'), b = after.split('\n')
  let lo = 0
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++
  let ea = a.length, eb = b.length
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb-- }
  const n = ea - lo, m = eb - lo
  const all: Line[] = []
  const same = (i: number, j: number) => all.push({ kind: 'same', a: i + 1, b: j + 1, text: a[i] })
  const del = (i: number) => all.push({ kind: 'del', a: i + 1, text: a[i] })
  const add = (j: number) => all.push({ kind: 'add', b: j + 1, text: b[j] })
  for (let i = 0; i < lo; i++) same(i, i)
  if (n * m > 4e6) {
    for (let i = lo; i < ea; i++) del(i)
    for (let j = lo; j < eb; j++) add(j)
  } else {
    // How long a run of common lines is left from each pair on.
    const w = m + 1, left = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) left[i * w + j] = a[lo + i] === b[lo + j] ? left[(i + 1) * w + j + 1] + 1 : Math.max(left[(i + 1) * w + j], left[i * w + j + 1])
    let i = 0, j = 0
    while (i < n || j < m) {
      if (i < n && j < m && a[lo + i] === b[lo + j]) same(lo + i++, lo + j++)
      else if (i < n && (j >= m || left[(i + 1) * w + j] >= left[i * w + j + 1])) del(lo + i++)
      else add(lo + j++)
    }
  }
  for (let i = ea, j = eb; i < a.length; i++, j++) same(i, j)
  const near = new Uint8Array(all.length)
  all.forEach((l, i) => { if (l.kind !== 'same') near.fill(1, Math.max(0, i - around), i + around + 1) })
  const out: Line[] = []
  let skipped = 0
  for (let i = 0; i <= all.length; i++) {
    if (i < all.length && !near[i]) { skipped++; continue }
    if (skipped) out.push({ kind: 'gap', text: `${skipped} unchanged line${skipped === 1 ? '' : 's'}` })
    skipped = 0
    if (i < all.length) out.push(all[i])
  }
  return out
}

// ---- Notes on lines ----

export type Note = { id: string; path: string; from: number; to: number; quote: string; note: string }

export const lines = (n: { from: number; to: number }) => (n.from === n.to ? `line ${n.from}` : `lines ${n.from}-${n.to}`)

// What goes with the next message, in a form an agent reads the same way each time.
export function noteBlock(notes: Note[]): string {
  if (!notes.length) return ''
  return notes.map((n) => {
    const quote = n.quote.replace(/\s+$/, '').split('\n').slice(0, 40).map((l) => `> ${l}`).join('\n')
    return `Note on ${n.path}, ${lines(n)}:\n${quote}\n${n.note.trim()}`
  }).join('\n\n')
}

// Whether a message takes the notes that wait. A line that starts with ! runs as a command and one
// with / is a command of the box: the quoted lines of a note would become part of either.
export const takesNotes = (text: string) => !/^\s*[!/]/.test(text)

// A short name for a chip: the file's name and where in it.
export const chipName = (n: Note) => `${n.path.split('/').pop()}:${n.from}${n.to > n.from ? `-${n.to}` : ''}`
