import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { marks } from '../../shared/former'
import type { Block, RoomMeta } from '../../shared/types'

const START = '<!-- wolfpack:memory -->'
const END = '<!-- /wolfpack:memory -->'
const FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']
const KEEP = 1600

// Room text holding one of the markers would end the section early on the next merge and leave
// the rest of it behind in the file, so the markers are taken out of anything the room says.
const MARKER = /<!--\s*\/?\s*wolfpack:memory\s*-->/gi
const clean = (text: string) => marks(text).replace(MARKER, '')

const rank = (b: Block) => (b.id === 'brief' ? 0 : b.id === 'decisions' ? 1 : b.id.startsWith('pin-') || b.id.startsWith('note-') ? 2 : b.id === 'files' ? 4 : 3)

export function section(meta: RoomMeta) {
  const blocks = [...meta.blocks].sort((a, b) => rank(a) - rank(b) || b.at - a.at).slice(0, 12)
  const body = blocks.map((b) => {
    const all = clean(b.text)
    const text = all.length > KEEP ? all.slice(0, KEEP).replace(/\s+\S*$/, '') + ' …' : all
    return `### ${clean(b.title)}\n\n${text.trim()}`
  })
  return [
    START,
    `## What the Wolfpack room "${clean(meta.name)}" knows`,
    '',
    'Kept up to date by Wolfpack from the room\'s shared memory. Edit the room, not this section; it is rewritten on every change.',
    '',
    body.join('\n\n'),
    END,
  ].join('\n')
}

// Replaces our section in place and leaves everything else in the file alone. One from before the
// new name counts as ours, also where there is a new one already.
export function merge(existing: string, block: string) {
  const text = marks(existing)
  const a = text.indexOf(START)
  const b = text.indexOf(END, a)
  if (a >= 0 && b > a) {
    const rest = text.slice(b + END.length)
    return text.slice(0, a) + block + (rest.includes(START) ? `\n\n${strip(rest)}` : rest)
  }
  if (!existing.trim()) return block + '\n'
  return existing.replace(/\s*$/, '\n\n') + block + '\n'
}

export function strip(existing: string): string {
  const text = marks(existing)
  const a = text.indexOf(START)
  const b = text.indexOf(END, a)
  if (a < 0 || b < a) return existing
  const head = text.slice(0, a).replace(/\s*$/, '')
  const tail = text.slice(b + END.length).replace(/^\s*/, '')
  const rest = [head, tail].filter(Boolean).join('\n\n')
  return rest ? strip(rest + '\n') : ''
}

// AGENTS.md always (Codex, Grok and most other tools read it); CLAUDE.md and GEMINI.md only
// when the project already has them, so the folder does not fill up with files.
export function writeMemory(meta: RoomMeta) {
  const block = section(meta)
  const written: string[] = []
  for (const name of FILES) {
    const file = join(meta.workspace, name)
    if (name !== 'AGENTS.md' && !existsSync(file)) continue
    const before = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const after = merge(before, block)
    if (after !== before) writeFileSync(file, after)
    written.push(name)
  }
  return written
}

export function clearMemory(workspace: string) {
  for (const name of FILES) {
    const file = join(workspace, name)
    if (!existsSync(file)) continue
    const before = readFileSync(file, 'utf8')
    const after = strip(before)
    // A file that held nothing but the room's memory goes away with it.
    if (!after.trim()) rmSync(file, { force: true })
    else if (after !== before) writeFileSync(file, after)
  }
}
