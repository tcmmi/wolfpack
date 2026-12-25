import { useSyncExternalStore } from 'react'
import type { ModelNews } from '../../shared/types'
import { desk } from './desk'

// Models that turned up in the last two weeks, for the card that tells of them and for the word
// beside them where a model is picked.
let news: ModelNews[] = []
const subs = new Set<() => void>()
const put = (list: ModelNews[] | null) => { news = list ?? []; for (const fn of subs) fn() }
desk.call('models:new').then(put).catch(() => {})
desk.on('models:new', put)

const listen = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn) } }
export const useNews = () => useSyncExternalStore(listen, () => news, () => news)
