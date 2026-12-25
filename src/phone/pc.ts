import { useSyncExternalStore } from 'react'
import { nameOf } from '../../shared/pictures'
import { answer } from './stand'
import { browserStore, Pc, type State } from './state'
import { carriedBy } from './view'

// The computer as this page knows it, once for the whole page, and how the screens read it.

export const pc = new Pc({ kept: browserStore(() => localStorage), brief: browserStore(() => sessionStorage), agent: navigator.userAgent, touches: navigator.maxTouchPoints })

export function usePc<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(pc.subscribe, () => pick(pc.state))
}

// As wide as a picture is wanted: what the screen can show, and no wider than was asked for.
export const wide = (most = 1280) => Math.min(most, Math.ceil(Math.min(innerWidth, 900) * Math.min(devicePixelRatio || 1, 3)))

// What the shared parts ask the main process, answered from here. A picture is known to them by
// the path a message carries it under (view.ts); its size is not known before it is loaded, so
// its place is kept in the proportions most screens have.
answer('file:sizes', (paths: string[]) => paths.map((p) => (carriedBy(p) ? { width: 1600, height: 1000 } : null)))
answer('file:picture', async (path: string, most?: number) => {
  const at = carriedBy(path)
  const got = at && await pc.picture(at.room, at.ref, wide(most)).catch(() => null)
  return got ? { src: got.url, width: 0, height: 0, bytes: got.size } : null
})
answer('file:show', (path: string) => { pc.say(`${nameOf(String(path))} is on your PC, in this room’s folder.`) })
