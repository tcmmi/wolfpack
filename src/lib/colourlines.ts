import { highlight, knows, type Tok } from './highlight'

// A long file coloured by the part that is on the screen. The scanner in highlight.ts takes the
// text whole, so the file goes through it in pieces of CHUNK lines, each with the CONTEXT lines
// before it to start from (a comment that began further up is the one thing this can get wrong).
// A piece is coloured once for as long as its own text is the same: typing in one place does not
// colour the others again.

const CHUNK = 64
const CONTEXT = 40
const kept = new Map<string, Tok[][]>()

// The language of a file from its name, or '' where none is known.
export function langOf(path: string): string {
  const name = path.split('/').pop()!.toLowerCase()
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name
  if (name === 'dockerfile' || name === 'makefile') return 'sh'
  return knows(ext) ? ext : ''
}

// Tokens cut at line ends: one list of tokens per line.
export function byLine(tokens: Tok[]): Tok[][] {
  const out: Tok[][] = [[]]
  for (const [text, role] of tokens) {
    const parts = text.split('\n')
    parts.forEach((part, i) => {
      if (i) out.push([])
      if (part) out[out.length - 1].push(role ? [part, role] : [part])
    })
  }
  return out
}

function piece(lines: string[], lang: string, c: number): Tok[][] {
  const start = c * CHUNK
  const end = Math.min(lines.length, start + CHUNK)
  const from = Math.max(0, start - CONTEXT)
  const code = lines.slice(from, end).join('\n')
  const key = `${lang}\u0001${start - from}\u0001${code}`
  const had = kept.get(key)
  if (had) return had
  const out = byLine(highlight(code, lang)).slice(start - from, end - from)
  while (out.length < end - start) out.push([])
  if (kept.size >= 400) kept.delete(kept.keys().next().value!)
  kept.set(key, out)
  return out
}

// Lines [from, to) as tokens. Without a known language they are plain text.
export function colourLines(lines: string[], lang: string, from: number, to: number): Tok[][] {
  if (!lang) return lines.slice(from, to).map((l) => (l ? [[l]] : []))
  const out: Tok[][] = []
  for (let c = Math.floor(from / CHUNK); c * CHUNK < to && c * CHUNK < lines.length; c++) {
    const p = piece(lines, lang, c)
    for (let i = 0; i < p.length; i++) {
      const n = c * CHUNK + i
      if (n >= from && n < to) out.push(p[i])
    }
  }
  return out
}

export type Mark = { col: number; len: number; now: boolean }
export type Run = { text: string; role?: string; mark?: 'hit' | 'now' }

// A line's tokens with the places that were found cut out as runs of their own.
export function runs(tokens: Tok[], marks: Mark[] | undefined): Run[] {
  if (!marks?.length) return tokens.map(([text, role]) => ({ text, role }))
  const out: Run[] = []
  let at = 0
  let m = 0
  for (const [text, role] of tokens) {
    let i = 0
    while (i < text.length) {
      while (m < marks.length && marks[m].col + marks[m].len <= at + i) m++
      const mark = marks[m]
      const here = at + i
      if (!mark || mark.col >= at + text.length) { out.push({ text: text.slice(i), role }); i = text.length; break }
      if (mark.col > here) { out.push({ text: text.slice(i, mark.col - at), role }); i = mark.col - at; continue }
      const stop = Math.min(text.length, mark.col + mark.len - at)
      out.push({ text: text.slice(i, stop), role, mark: mark.now ? 'now' : 'hit' })
      i = stop
    }
    at += text.length
  }
  return out
}
