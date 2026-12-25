import { useSyncExternalStore } from 'react'
import { noteBlock, takesNotes, type Note } from '../../shared/files'
import { keep, saved } from './preferences'

// The notes on lines of files that wait for the next message, one list for each room. They are kept
// for as long as the person does not take them back or send them, also over closing the files and
// changing rooms, and over a restart.

const lists = new Map<string, Note[]>()
const subs = new Set<() => void>()
const key = (room: string) => `notes.${room}`
const list = (room: string): Note[] => {
  let l = lists.get(room)
  if (!l) { l = saved<Note[]>(key(room), []).filter((n) => n && typeof n.path === 'string' && typeof n.note === 'string'); lists.set(room, l) }
  return l
}
const put = (room: string, next: Note[]) => {
  lists.set(room, next)
  keep(key(room), next)
  for (const f of subs) f()
}

export const noteIds = () => crypto.randomUUID()
export const addNote = (room: string, n: Omit<Note, 'id'>) => put(room, [...list(room), { ...n, id: noteIds() }])
export const takeBack = (room: string, id: string) => put(room, list(room).filter((n) => n.id !== id))

export function useNotes(room: string): Note[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => list(room))
}

// The text of a message with the notes that wait for it after it. sent() takes those notes off the
// list, for once the message is on its way: a message that could not be sent keeps them, and so
// does a command, for the next message to an agent.
export function withNotes(room: string, text: string): { text: string; sent(): void } {
  const notes = list(room)
  if (!notes.length || !takesNotes(text)) return { text, sent() {} }
  const block = noteBlock(notes)
  return {
    text: `${text.replace(/\s+$/, '')}\n\nNotes on files:\n\n${block}`,
    sent() { const ids = new Set(notes.map((n) => n.id)); put(room, list(room).filter((n) => !ids.has(n.id))) },
  }
}
