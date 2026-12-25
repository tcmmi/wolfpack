import type { Act, Event } from './types'

// Wolfpack was called Lunchbox until version 0.1.9. What people made then says so on their disk:
// the folder with their rooms, the steps in a room's log, their checkpoints, the notes in a
// project. All of it is still read, and nothing new is written that way. This is the only file
// that knows the old name.
export const NAME = 'Wolfpack'
export const FORMER = 'Lunchbox'

// Whether a folder is the one new rooms get theirs in, as the app has it now or had it then.
export const roomsRoot = (folder: string, root: string) => folder === root || folder === root.replace(new RegExp(`${NAME}$`), FORMER)

// The folder of the app's own inside a project, and a path to an attachment in either.
export const FORMER_DRAWER = '.lunchbox'
export const ATTACHED = /[\\/]\.(?:wolfpack|lunchbox)[\\/]attachments[\\/]/
// Where a folder's checkpoints were pinned in their repository, and the mark of a tidying that broke off.
export const FORMER_PIN = 'refs/lunchbox/'
export const FORMER_PRUNING = 'lunchbox-pruning'

// How an agent marked a theme it designed in a message.
export const FORMER_THEME = 'lunchbox-theme'

// The id of a theme, or of who ran a command.
export const renamed = (id: string) => (id === 'lunchbox' ? 'wolfpack' : id)

// A tool the room lends, as each agent spelled it: mcp__lunchbox__remember, lunchbox.remember.
const tool = (name: string) => name.replace(/^(mcp__?)?lunchbox(?=__?|\.)/, '$1wolfpack')

// The comments around the room's notes in a project's AGENTS.md.
export const marks = (text: string) => text.replace(/<!--(\s*\/?\s*)lunchbox:memory(\s*)-->/gi, '<!--$1wolfpack:memory$2-->')

// Steps and an event of a room's log, with today's names. Only what the app reads names from is
// touched, never what somebody wrote.
export function steps(acts: Act[]) {
  for (const a of acts) {
    if (a.t === 'tool') a.name = tool(a.name)
    else if (a.t === 'agent' && a.last) a.last = tool(a.last)
  }
  return acts
}
export function event(e: Event) {
  if (e.kind === 'run') e.who = renamed(e.who)
  if (e.kind === 'say' || e.kind === 'hands') steps(e.acts ?? [])
  return e
}
