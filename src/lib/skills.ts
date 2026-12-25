import { useCallback, useEffect, useState } from 'react'
import type { InstalledSkill, SkillPage } from '../../shared/types'
import { desk, reason } from './desk'

// Agent skills on this computer: which are there, and putting one there.

// For every room, in the home folder, or only for the folder a room works in.
export type Place = 'everywhere' | 'folder'
// What stands in the way of one: another skill of that name, files that are no longer the ones that
// were read, or an error.
export type Trouble = { taken?: { name: string; repo?: string }; changed?: SkillPage; error?: string }
export type Wanted = { id: string; mark: string }
// Said before one is replaced: the person's own, one they changed, or one from somewhere else.
export const takenBy = (t: NonNullable<Trouble['taken']>) => `There is a ${t.name} here already${t.repo ? `, from ${t.repo}` : ''}. Replacing it moves that one to the recycle bin.`

// What was there when a folder was last looked at, so a room opened again shows it from the start.
const known = new Map<string, InstalledSkill[]>()

// The skills installed for every room and in this folder, read again whenever one comes or goes.
export function useInstalled(folder = ''): InstalledSkill[] {
  const [all, setAll] = useState(() => known.get(folder) ?? [])
  useEffect(() => {
    let on = true
    const look = () => desk.call('skill:installed', folder || undefined).then((l) => { known.set(folder, l ?? []); if (on) setAll(l ?? []) }, () => {})
    look()
    const off = desk.on('skill:changed', look)
    return () => { on = false; off() }
  }, [folder])
  return all
}
export const installedAs = (all: InstalledSkill[], id: string) => all.find((s) => s.source?.id === id)

// Installs one after the other, so a second one that needs an answer never hides the first. room:
// where its agents are told of it.
export function useInstalling(folder?: string, room?: string) {
  const [busy, setBusy] = useState<string[]>([])
  const [trouble, setTrouble] = useState<Record<string, Trouble>>({})
  const install = useCallback(async (list: Wanted[], where: Place, replace = false) => {
    setBusy(list.map((s) => s.id))
    for (const s of list) {
      const t: Trouble | null = await desk.call('skill:install', { id: s.id, mark: s.mark, where, folder, replace, room })
        .then((r) => (r?.done ? null : { taken: r?.taken, changed: r?.changed }), (e) => ({ error: reason(e) }))
      setTrouble(({ [s.id]: _was, ...rest }) => (t ? { ...rest, [s.id]: t } : rest))
      setBusy((b) => b.filter((id) => id !== s.id))
    }
  }, [folder, room])
  return { busy, trouble, install }
}
export type Installing = ReturnType<typeof useInstalling>

// Puts a command in front of what stands in the message box.
export const putCommand = (command: string) => { dispatchEvent(new CustomEvent('lb:command', { detail: command })) }
