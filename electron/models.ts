import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentInfo, ModelEntry, ModelNews } from '../shared/types'

// New models. The tools get them without a word, so Wolfpack reads each one's own list from time
// to time and remembers what stood there.

const DAY = 864e5
// How long a model counts as new.
const FRESH = 14 * DAY
const EVERY = 4 * 3600e3
// The first look waits until the app has opened and the agents have been found.
const FIRST = 25e3
// A list this long is a shop window, where another entry is only news when it costs nothing.
const SHOP = 60

// seen: every id that ever stood in a list, by the list it stood in. A model that goes and comes
// back is not new again.
export type Book = { seen: Record<string, string[]>; news: ModelNews[] }

// Writes down what an agent's list holds, and gives what is new in it. The first time a list is
// read, everything in it is new to Wolfpack and little of it to the person: only what its maker
// dates to the last two weeks is told then.
// many: the agent sells many makers' models and the person keeps it to free ones; 'all': it does and
// they allow paid ones, so a paid model is news there too, however long its list.
export function read(book: Book, agent: string, list: ModelEntry[], many: boolean | 'all', now = Date.now()): ModelNews[] {
  const sets = new Map<string, ModelEntry[]>()
  for (const m of list) { const key = m.set ? `${agent} ${m.set}` : agent; sets.set(key, [...(sets.get(key) ?? []), m]) }
  const out: ModelNews[] = []
  for (const [key, all] of sets) {
    const had = book.seen[key]
    const seen = new Set(had)
    const more = all.filter((m) => !seen.has(m.id))
    book.seen[key] = [...seen, ...more.map((m) => m.id)].slice(-4000)
    // Most of a list new at once is a list that is written another way now.
    if (had && more.length > 4 && more.length > all.length / 2) continue
    for (const m of more) {
      if (!had && !(m.released && now - Date.parse(m.released) < FRESH)) continue
      if (many !== 'all' && (many || all.length > SHOP) && !m.free) continue
      // The same model again under the day it was made.
      const plain = m.id.replace(/-\d{4}-?\d\d-?\d\d(?=$|:)/, '')
      if (plain !== m.id && all.some((x) => x.id === plain)) continue
      const { set: _set, ...rest } = m
      out.push({ ...rest, agent, at: now })
    }
  }
  book.news = [...out, ...book.news.filter((n) => now - n.at < FRESH && !out.some((m) => m.id === n.id && m.agent === n.agent))]
  return out
}

type Deps = {
  dir: string
  agents: () => AgentInfo[]
  // An agent's own list. A tool that has to be started for it is started in the folder given.
  list: (id: string, folder: string) => Promise<ModelEntry[]>
  many: (id: string) => boolean | 'all'
  on: () => boolean
  tell: (news: ModelNews[]) => void
}

export class NewModels {
  private book: Book = { seen: {}, news: [] }
  private timers: NodeJS.Timeout[] = []
  private looking: Promise<number> | null = null

  constructor(private d: Deps) {
    try {
      const b = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Book>
      if (b.seen && typeof b.seen === 'object' && Array.isArray(b.news)) this.book = { seen: b.seen, news: b.news }
    } catch {}
  }
  private get file() { return join(this.d.dir, 'seen.json') }

  start() {
    const go = () => { if (this.d.on()) void this.look() }
    this.timers = [setTimeout(go, FIRST), setInterval(go, EVERY)]
  }
  stop() { for (const t of this.timers) clearTimeout(t) }

  list() { return this.book.news.filter((n) => Date.now() - n.at < FRESH) }

  // Asks every agent, one after the other, since most of them have to be started for it. How many
  // are new since the last time.
  look() {
    return (this.looking ??= (async () => {
      let found = 0
      const asked = new Set<string>()
      for (const a of this.d.agents()) {
        const kind = a.kin ?? a.id
        if (asked.has(kind)) continue
        asked.add(kind)
        const list = await this.d.list(a.id, this.d.dir).catch(() => [])
        // One that could not say is asked again next time, not taken for one that has none.
        if (list.length) found += read(this.book, kind, list, this.d.many(a.id)).length
      }
      this.save()
      if (found) this.d.tell(this.list())
      return found
    })().finally(() => { this.looking = null }))
  }

  told(which: { agent: string; id: string }[]) {
    for (const n of this.book.news) if (which.some((w) => w.agent === n.agent && w.id === n.id)) n.told = true
    this.save()
    this.d.tell(this.list())
  }

  private save() {
    try {
      mkdirSync(this.d.dir, { recursive: true })
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.book))
      renameSync(`${this.file}.tmp`, this.file)
    } catch {}
  }
}
