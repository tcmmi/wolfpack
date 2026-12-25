import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NAME } from '../shared/former'
import { GITHUB } from '../shared/links'

// Which Wolfpack opens, the one that shipped or the person's own from the Workshop. This is read
// before the rest of the app is loaded, so it holds nothing but that.

const repo = () => process.env.LB_WORKSHOP_REPO || `${GITHUB}.git`
// Wolfpack started with this opens the one that shipped, whatever was chosen before.
export const STANDARD = '--standard'

// app: whose source their copy holds; one made under the old name does not say.
// base: the source their copy started from. live: the build of theirs that opens, in a folder of
// its own that nothing agents build next can change. shown: it has drawn its window before.
// starts: how often in a row it started without doing so. tried, opened: when one was last built,
// and from which commit. away: work taken out by Undo.
export type Saved = {
  app?: string; base?: string; use?: boolean; live?: string; shown?: boolean; starts?: number
  failed?: string; log?: string; tried?: number; opened?: string; away?: { at: number; files: number; base: string }
}
const file = (data: string) => join(data, 'workshop.json')
export function saved(data: string): Saved {
  try { return JSON.parse(readFileSync(file(data), 'utf8')) ?? {} } catch { return {} }
}
// The start and the app both write it, so each changes only what it names. Never half a file:
// without base nobody could say what the copy started from.
export function save(data: string, patch: Partial<Saved>) {
  const to = file(data)
  writeFileSync(`${to}.tmp`, JSON.stringify({ ...saved(data), ...patch }, null, 2))
  renameSync(`${to}.tmp`, to)
}

export const workshopDir = (data: string) => process.env.LB_WORKSHOP_DIR || join(data, 'workshop')
export const LIVE = '.live'
export const liveDir = (data: string, name: string) => join(workshopDir(data), LIVE, name)

// Where this app's own source is. A release is its tag. A build made on a computer names the folder
// and the commit it was made from, because no tag holds what is in it.
// lost: that folder is not on this computer, so there is nothing to copy.
export type Source = { ref: string; from: string; tag: boolean; lost?: boolean }
export function source(out: string, version: string): Source {
  const tag = { ref: `v${version}`, from: repo(), tag: true }
  if (process.env.LB_WORKSHOP_REF) return { ...tag, ref: process.env.LB_WORKSHOP_REF, tag: false }
  try {
    const { commit, from } = JSON.parse(readFileSync(join(out, 'source.json'), 'utf8'))
    return /^[0-9a-f]{40}$/.test(commit) ? { ref: commit, from, tag: false, lost: !existsSync(join(from, '.git')) } : tag
  } catch { return tag }
}

// Whether the build of theirs that is kept can open here. One made under the old name cannot: it does
// not know what this app tells it at the start. Nor can one from another version's source.
export const opens = (s: Saved, from: Source) => s.app === NAME && s.base === from.ref
