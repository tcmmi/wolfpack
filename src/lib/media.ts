import { useMemo, useSyncExternalStore } from 'react'

export function useMedia(query: string) {
  const store = useMemo(() => {
    const list = matchMedia(query)
    return {
      get: () => list.matches,
      subscribe: (change: () => void) => {
        list.addEventListener('change', change)
        return () => list.removeEventListener('change', change)
      },
    }
  }, [query])
  return useSyncExternalStore(store.subscribe, store.get)
}
