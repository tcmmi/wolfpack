import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// What a crash or a power cut must not take: the text typed in each room's message box, the
// errors of the main process, and the note that the page was brought back.

export type Draft = { text: string; files: string[] }

const MAX_DRAFT = 20000
const MAX_ROOMS = 200
const valid = (v: unknown): v is Draft => !!v && typeof (v as Draft).text === 'string' && Array.isArray((v as Draft).files) && (v as Draft).files.every((f) => typeof f === 'string')

// The window keeps drafts in its own storage too, but that is written lazily and a dead page loses
// the last seconds. This copy is written from the main process a moment after each change, and at once on quit.
export class Drafts {
  private all = new Map<string, Draft>()
  private timer: NodeJS.Timeout | null = null

  constructor(private file: string, private wait = 600) {
    try {
      const body = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      for (const [room, d] of Object.entries(body)) if (valid(d)) this.all.set(room, d)
    } catch {}
  }

  list() {
    return Object.fromEntries(this.all)
  }

  set(room: string, d: unknown) {
    if (typeof room !== 'string' || !room || room.length > 80) return
    if (valid(d) && (d.text || d.files.length) && d.text.length <= MAX_DRAFT) this.all.set(room, { text: d.text, files: d.files.slice(0, 12) })
    else this.all.delete(room)
    while (this.all.size > MAX_ROOMS) this.all.delete(this.all.keys().next().value as string)
    this.timer ??= setTimeout(() => this.flush(), this.wait).unref()
  }

  flush() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const tmp = `${this.file}.${process.pid}.tmp`
    try {
      if (!this.all.size) rmSync(this.file, { force: true })
      else {
        writeFileSync(tmp, JSON.stringify(this.list()))
        renameSync(tmp, this.file)
      }
    } catch {
      rmSync(tmp, { force: true })
    }
  }
}

const LIMIT = 200 * 1024

// One file of the main process's errors that the person can open. When it is full the old half
// moves aside, so it never grows without end and the last run is still readable.
export class ErrorLog {
  constructor(readonly file: string) {}

  add(where: string, message: string, at = Date.now()) {
    try {
      if (existsSync(this.file) && statSync(this.file).size > LIMIT) {
        rmSync(`${this.file}.old`, { force: true })
        renameSync(this.file, `${this.file}.old`)
      }
      appendFileSync(this.file, `[${new Date(at).toISOString()} ${where}] ${message.replace(/\r?\n/g, '\n  ')}\n`)
    } catch {}
  }
}

// A page that dies is loaded again once. One that dies again within a minute is left, so a page
// that cannot start does not reload in a loop.
export class Revive {
  private last = new Map<number, number>()
  constructor(private gap = 60e3) {}

  allow(window: number, now = Date.now()) {
    const before = this.last.get(window)
    if (before !== undefined && now - before < this.gap) return false
    this.last.set(window, now)
    return true
  }
}

export const logFile = (dir: string) => join(dir, 'errors.log')
