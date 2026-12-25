import { createContext, useCallback, useEffect, useMemo, useState, type ComponentType } from 'react'
import type { AgentInfo } from '../../shared/types'
import type { Beside } from './beside'

// The kinds of tile that can stand beside the room's own chat: the subagents' chats, the files, and
// whatever comes next. A kind is one registerKind call; ui/kinds.ts imports the files that make them.

// The room that is open, for what is drawn inside it and has to ask the main process about its folder.
export const Here = createContext('')

// folder: the room's own. working: the agents at work in it, and the files each is changing.
export type Ctx = { room: string; folder: string; agents: AgentInfo[]; beside: Beside; tiles: Tiles; working: { who: string; files: string[] }[] }

export type Kind = {
  id: string
  title: string
  icon: ComponentType
  // Where it stands, from the chat outwards.
  order: number
  // The least width it reads well in, and the one it first comes with, in CSS pixels. A kind that
  // flexes takes what the others leave; the others keep their own saved width.
  least: number
  width: number
  flex?: boolean
  // Ctrl+<key> (⌘ on a Mac) opens and closes it.
  key?: string
  // Whether its button is in the room's top bar. The default: always.
  button?(c: Ctx): boolean
  // Open and close, for a kind that keeps its own state; by default it is the room's list of tiles.
  open?(c: Ctx): boolean
  toggle?(c: Ctx): void
  view: ComponentType<{ c: Ctx; kind: Kind }>
  // Always mounted with the room, also while the tile is closed: for the keys and sheets that open it.
  host?: ComponentType<{ c: Ctx }>
}

const all: Kind[] = []
export const registerKind = (k: Kind) => { all.splice(0, all.length, ...all.filter((x) => x.id !== k.id), k); all.sort((a, b) => a.order - b.order) }
export const kinds = (): readonly Kind[] => all
export const isOpen = (k: Kind, c: Ctx) => (k.open ? k.open(c) : c.tiles.has(k.id))
export const flip = (k: Kind, c: Ctx) => (k.toggle ? k.toggle(c) : c.tiles.toggle(k.id))

// What a tile is asked to show, from code: files open at a path and line, the canvas where an agent drew.
// arg is whatever that kind understands; n counts the asks, so asking for the same again shows too.
export type Asked = { id: string; arg?: unknown; n: number }
export type Tiles = {
  list: Asked[]
  count: number
  has(id: string): boolean
  get(id: string): Asked | undefined
  show(id: string, arg?: unknown): void
  hide(id: string): void
  toggle(id: string): void
}

type Detail = { room: string; id: string; arg?: unknown; hide?: boolean }
// Opens or closes a tile from anywhere in the window, the room it belongs to given.
export const openTile = (room: string, id: string, arg?: unknown) => dispatchEvent(new CustomEvent<Detail>('lb:tile', { detail: { room, id, arg } }))
export const closeTile = (room: string, id: string) => dispatchEvent(new CustomEvent<Detail>('lb:tile', { detail: { room, id, hide: true } }))

// The tiles of one room. What was open stays for the rest of the session, also after another room was in between.
const kept = new Map<string, Asked[]>()

export function useTiles(room: string, replaying = false): Tiles {
  const [list, set] = useState<Asked[]>(() => kept.get(room) ?? [])
  useEffect(() => { set(kept.get(room) ?? []) }, [room])
  const put = useCallback((next: (l: Asked[]) => Asked[]) => {
    set((l) => { const r = next(l); kept.set(room, r); return r })
  }, [room])
  const show = useCallback((id: string, arg?: unknown) => put((l) => {
    const was = l.find((a) => a.id === id)
    return [...l.filter((a) => a.id !== id), { id, arg: arg === undefined ? was?.arg : arg, n: (was?.n ?? 0) + 1 }]
  }), [put])
  const hide = useCallback((id: string) => put((l) => (l.some((a) => a.id === id) ? l.filter((a) => a.id !== id) : l)), [put])
  const toggle = useCallback((id: string) => put((l) => (l.some((a) => a.id === id) ? l.filter((a) => a.id !== id) : [...l, { id, n: 1 }])), [put])
  useEffect(() => {
    const on = (e: globalThis.Event) => {
      const d = (e as CustomEvent<Detail>).detail
      if (d.room !== room) return
      if (d.hide) hide(d.id); else show(d.id, d.arg)
    }
    addEventListener('lb:tile', on)
    return () => removeEventListener('lb:tile', on)
  }, [room, show, hide])
  return useMemo(() => ({
    list: replaying ? [] : list, count: replaying ? 0 : list.length,
    has: (id) => !replaying && list.some((a) => a.id === id), get: (id) => list.find((a) => a.id === id), show, hide, toggle,
  }), [list, replaying, show, hide, toggle])
}

// The key of a kind, wherever the focus is: Ctrl+E for files.
export function useKindKeys(c: Ctx) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.defaultPrevented) return
      const k = all.find((x) => x.key === e.key.toLowerCase())
      if (!k) return
      e.preventDefault()
      flip(k, c)
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  })
}
