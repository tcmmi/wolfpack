// Connected tools behind a script: instead of every tool's description on every step and every
// result in the conversation, an agent gets find_tools and run_script. It writes a short program that
// calls the tools, the program runs where it can reach nothing else (electron/sandbox), and only what
// it returns or logs comes back. Scripts that worked can be kept for the folder.
import { createHash, randomInt } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Tool } from '../hands'
import { askWhile } from '../shell'
import { writeJson } from '../store'

// A runner is done with a script once every call it made has been answered, waited for or not.
// missed: one of those it did not wait for failed.
export type Ran = { ok: boolean; value: string; logs: string[]; error?: string; missed?: boolean }
export type Run = {
  code: string
  // The tools the script may call, and the saved scripts it may run.
  names: string[]
  scripts: Record<string, string>
  call(name: string, args: unknown): Promise<string>
  signal: AbortSignal
}
export type Runner = { run(o: Run): Promise<Ran> }

// What a script may send back, and how much of one result a call made directly would have shown.
const OUT = 30_000
const SEEN = 60_000
// No more than this is counted as kept back for one script, about half of what an agent can hold.
const COUNTED = 400_000
const CALLS = 500
const AT_ONCE = 8
// Claude Code cuts a tool's description past a length (4,096 characters, 2,048 before 2.1.296), so
// what the two here say stays under this. Few enough tools fit with their arguments.
const ROOM = 2000
const NAME = /^[a-z][a-z0-9_]{1,39}$/i

// ---- what a tool takes, in TypeScript, which says it in far fewer words than its JSON schema

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[]; const?: unknown; anyOf?: Schema[]; oneOf?: Schema[]; description?: string }

const key = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k))
const short = (s: string, n: number) => { const line = s.replace(/\s+/g, ' ').trim(); return line.length > n ? `${line.slice(0, n - 1)}…` : line }

export function typed(s: Schema | undefined, depth = 0): string {
  if (!s || typeof s !== 'object') return 'any'
  if (Array.isArray(s.enum)) return s.enum.map((v) => JSON.stringify(v)).join(' | ')
  if (s.const !== undefined) return JSON.stringify(s.const)
  const any = s.anyOf ?? s.oneOf
  if (Array.isArray(any)) return [...new Set(any.map((x) => typed(x, depth)))].join(' | ')
  const types = [s.type].flat().filter((t): t is string => !!t)
  if (types.includes('array')) { const item = typed(s.items, depth + 1); return /\|/.test(item) ? `(${item})[]` : `${item}[]` }
  if (types.includes('object') || s.properties) {
    if (!s.properties || depth > 2) return 'object'
    const need = new Set(s.required)
    return `{ ${Object.entries(s.properties).map(([k, v]) => `${key(k)}${need.has(k) ? '' : '?'}: ${typed(v, depth + 1)}`).join('; ')} }`
  }
  return types.map((t) => (t === 'integer' ? 'number' : t)).join(' | ') || 'any'
}

export const alias = (name: string) => name.replace(/-/g, '_')

export function signature(t: Tool) {
  const s = (t.schema ?? { type: 'object', properties: t.input, required: t.required ?? Object.keys(t.input) }) as Schema
  const fields = Object.entries(s.properties ?? {})
  const need = new Set(s.required)
  const args = fields.length
    ? `{\n${fields.map(([k, v]) => `  ${key(k)}${need.has(k) ? '' : '?'}: ${typed(v, 1)}${v?.description ? ` // ${short(v.description, 90)}` : ''}`).join('\n')}\n}`
    : '{}'
  return `// ${short(t.description, 200)}\ntools.${alias(t.name)}(args: ${args})`
}

// ---- finding

export type Script = { about: string; code: string; at: number }

// The names of the connected tools, by the server they come from.
function byServer(tools: Tool[]) {
  const groups = new Map<string, string[]>()
  for (const t of tools) {
    const server = t.server!
    const name = alias(t.name)
    groups.set(server, [...(groups.get(server) ?? []), name.startsWith(`${alias(server)}_`) ? name.slice(server.length + 1) : name])
  }
  return [...groups].map(([server, names]) => `${server}: ${names.join(', ')}`)
}

export function find(query: string, tools: Tool[], saved: Record<string, Script>) {
  const words = query.toLowerCase().split(/[^\w-]+/).filter(Boolean)
  const exact = new Set(words)
  // A server by its name: all its tools, to pick from.
  const servers = new Set(tools.flatMap((t) => (t.server ? [t.server.toLowerCase()] : [])))
  const whole = words.length > 0 && words.every((w) => servers.has(w))
  const scored = whole ? [] : tools.map((t) => {
    const name = alias(t.name).toLowerCase()
    const about = t.description.toLowerCase()
    const score = exact.has(name) || exact.has(t.name.toLowerCase()) ? 1000 : words.reduce((n, w) => n + (name.includes(alias(w)) ? 3 : 0) + (about.includes(w) ? 1 : 0), 0)
    return { t, score }
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name))
  const named = scored.filter((x) => x.score >= 1000)
  const shown = named.length ? named : scored.slice(0, 8)
  const more = named.length ? [] : scored.slice(8, 40).map((x) => alias(x.t.name))
  const kept = Object.entries(saved).filter(([name, s]) => !words.length || words.some((w) => name.toLowerCase().includes(w) || s.about.toLowerCase().includes(w)))
  const scripts = kept.map(([name, s]) => (exact.has(name.toLowerCase()) ? `// ${s.about || 'Saved script'}\nscripts.${name}, its code:\n${s.code}` : `scripts.${name}: ${s.about || 'no description'}`))
  const listed = tools.filter((t) => t.server && (!whole || exact.has(t.server.toLowerCase())))
  return [
    shown.length ? shown.map((x) => signature(x.t)).join('\n\n') : words.length && !whole ? 'No tool matches those words.' : '',
    more.length ? `Also: ${more.join(', ')}` : '',
    shown.length ? '' : `${whole ? 'Ask for the ones you need by name to get their arguments.' : 'The tools'}, each called as tools.<server>_<name>:\n${byServer(listed).join('\n')}`,
    scripts.length ? `Saved scripts, run with await scripts.<name>(args):\n${scripts.join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
}

// ---- emails and phone numbers as placeholders

// Addresses, but not the name of a picture such as icon@2x.png.
const EMAIL = /(?<![\w.%+-])[\w.%+-]+@(?!\dx\.)(?:[A-Za-z0-9-]+\.)+(?!(?:png|jpe?g|gif|webp|svg|avif|ico|mp4|webm)(?![\w-]))[A-Za-z]{2,}(?![\w-]|\.[A-Za-z0-9])/g
// Numbers written with a country code, or as (555) 123-4567 and 555-123-4567. A bare run of digits
// is more often an id, a date or a count than a phone number.
const PHONE = /(?<![\w+.-])(?:\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,5}|\(\d{3}\) ?\d{3}[ .-]\d{4}|\d{3}([.-])\d{3}\1\d{4})(?![\w-]|\.\d)/g
const HELD = /\[(?:EMAIL|PHONE)_\d+\]/g

// The real values never reach the agent: it sees a placeholder, and a tool it passes that to gets
// the value back. Kept in memory only, one for each room.
export class Vault {
  private holders = new Map<string, string>()
  private values = new Map<string, string>()
  // The numbers start somewhere new each time: one left in a chat from before a restart then stands
  // for nothing, never for someone else's address.
  private count = randomInt(100_000, 900_000)

  private holder(kind: 'EMAIL' | 'PHONE', value: string) {
    let held = this.holders.get(value)
    if (!held) {
      held = `[${kind}_${++this.count}]`
      this.holders.set(value, held)
      this.values.set(held, value)
    }
    return held
  }

  hide(text: string) {
    return text
      .replace(EMAIL, (v) => this.holder('EMAIL', v))
      .replace(PHONE, (v) => { const digits = v.replace(/\D/g, '').length; return digits < 8 || digits > 15 ? v : this.holder('PHONE', v) })
  }

  // The placeholders a script is written with, so that it can compare with the real values.
  fill(code: string) {
    return code.replace(HELD, (p) => this.values.get(p) ?? p)
  }

  show<T>(v: T): T {
    if (typeof v === 'string') return v.replace(HELD, (p) => {
      const real = this.values.get(p)
      if (real === undefined) throw new Error(`${p} stands for nothing here: Wolfpack forgets placeholders when it restarts. Read the data again.`)
      return real
    }) as T
    if (Array.isArray(v)) return v.map((x) => this.show(x)) as T
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [this.show(k), this.show(x)])) as T
    return v
  }
}

// ---- scripts kept for a folder

export function savedScripts(data: string, folder: string) {
  const at = resolve(folder)
  const file = join(data, 'scripts', `${createHash('sha1').update(process.platform === 'win32' ? at.toLowerCase() : at).digest('hex').slice(0, 16)}.json`)
  const read = (): Record<string, Script> => {
    try { return JSON.parse(readFileSync(file, 'utf8')) } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw e
    }
  }
  return {
    all: (): Record<string, Script> => { try { return read() } catch { return {} } },
    // A file that cannot be read is left as it is, and this says why.
    put(name: string, about: string, code: string) {
      const next = Object.entries({ ...read(), [name]: { about, code, at: Date.now() } }).sort((a, b) => b[1].at - a[1].at).slice(0, 50)
      mkdirSync(dirname(file), { recursive: true })
      writeJson(file, Object.fromEntries(next))
    },
  }
}

// ---- the two tools

export type Scripting = {
  runner: Runner
  saved: ReturnType<typeof savedScripts>
  // The turn's end stops what still runs.
  signal: AbortSignal
  // Placeholders for emails and phone numbers, where the person switched that on.
  hide?: Vault
  // One call at a time, where each may ask the person.
  one?: boolean
  // Characters of tool results that stayed in a script.
  kept(chars: number): void
}

function lanes(n: number) {
  let free = n
  const queue: (() => void)[] = []
  return async <T>(f: () => Promise<T>) => {
    if (free) free--
    else await new Promise<void>((go) => queue.push(go))
    try { return await f() } finally {
      const next = queue.shift()
      if (next) next()
      else free++
    }
  }
}

const said = (e: unknown) => (e instanceof Error ? e.message : String(e))
const clip = (s: string) => (s.length > OUT ? `${s.slice(0, OUT)}\n[Cut: ${s.length - OUT} more characters. Return only what you need.]` : s)
const tally = (names: string[]) => [...names.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>())].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(', ')

// The tools an agent is given, with the connected ones behind a script. Without a connected tool
// they are given as they are. The Wolfpack browser stays on the list, and a script can call it too.
export function scripted(tools: Tool[], o: Scripting): Tool[] {
  const connected = tools.filter((t) => t.server).sort((a, b) => a.name.localeCompare(b.name))
  if (!connected.length) return tools
  const browser = tools.filter((t) => /^browser_/.test(t.name))
  const callable = [...connected, ...browser]
  const byName = new Map(callable.map((t) => [t.name, t]))
  const vault = o.hide
  // Placeholders go back to what they stand for before the browser types them.
  const rest = tools.filter((t) => !t.server).map((t) => (vault && browser.includes(t) ? { ...t, run: (a: Record<string, unknown>, whole?: boolean) => t.run(vault.show(a), whole) } : t))
  const also = browser.length ? `and the Wolfpack browser: ${browser.map((t) => t.name).join(', ')}.` : ''
  const ask = 'Ask with names or a few words: the answer gives their arguments as TypeScript, and lists the scripts saved from earlier work in this folder.'
  const listing = (lines: string[]) => ['The connected tools run_script can call, each as tools.<server>_<name>:', ...lines, also, ask].filter(Boolean).join('\n')
  const names = listing(byServer(connected))
  const counts = () => listing([`${[...new Set(connected.map((t) => t.server))].map((s) => `${s} (${connected.filter((t) => t.server === s).length})`).join(', ')}. Ask for a server by its name to see its tools.`])

  const find_tools: Tool = {
    name: 'find_tools',
    always: true,
    description: names.length <= ROOM ? names : counts(),
    input: { query: { type: 'string', description: 'Tool names or a few words. Empty lists everything.' } },
    required: [],
    run: async (a) => {
      // A saved script's code can hold an address too.
      const found = find(typeof a.query === 'string' ? a.query : '', callable, o.saved.all())
      return vault ? vault.hide(found) : found
    },
  }

  const how = [
    'Run a short JavaScript program that calls the connected tools itself, so only what it returns or logs comes back to you. Use it for every connected tool: filter, count or pick fields in the script, loop over items, and pass one result straight into the next call.',
    'The code is the body of an async function. `await tools.<name>(args)` gives the result, parsed when it is JSON, else text, and throws when the tool fails. Return or console.log only what you need. No imports, files or network: the tools are all it can reach.',
    'find_tools gives the arguments of a tool and lists the scripts saved earlier, which run as await scripts.<name>(args). Pass save with a short name to keep a script that works and will be wanted again: what it is called with is in args.',
    vault ? 'Emails and phone numbers in what it returns show as placeholders such as [EMAIL_1]. Pass them on as they are: connected tools and the browser get the real ones.' : '',
  ].filter(Boolean).join('\n')
  const inline = `${how}\nThe connected tools:\n${connected.map(signature).join('\n\n')}`

  const run_script: Tool = {
    name: 'run_script',
    always: true,
    description: inline.length <= ROOM ? inline : how,
    input: {
      code: { type: 'string', description: 'The body of an async function' },
      description: { type: 'string', description: 'What it does, in a few words. The person reads this.' },
      save: { type: 'string', description: 'Optional: keep it under this name once it has worked, such as open_bugs' },
    },
    required: ['code', 'description'],
    run: async (a) => {
      const code = typeof a.code === 'string' ? a.code : ''
      if (!code.trim()) throw new Error('code is required: the body of an async function')
      const save = typeof a.save === 'string' ? a.save.trim() : ''
      if (save && !NAME.test(save)) throw new Error('save takes a short name of letters, digits and _, such as open_bugs')

      const made: string[] = []
      let seen = 0, count = 0
      const turn = lanes(o.one ? 1 : AT_ONCE)
      // Over with the script or the turn, whichever ends first. No tool is called after that, and a
      // question still open for one goes: nobody would get the answer.
      const done = new AbortController()
      const ends = AbortSignal.any([o.signal, done.signal])
      const call = (name: string, args: unknown) => turn(async () => {
        const t = byName.get(name)
        if (!t) throw new Error(`There is no tool ${name}.`)
        if (ends.aborted) throw new Error('The script has ended.')
        if (++count > CALLS) throw new Error(`A script may call tools ${CALLS} times. Ask for less at once.`)
        const given = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {}
        const shown = vault ? vault.show(given) : given
        made.push(name)
        const r = await askWhile(ends, () => t.run(shown, true))
        const text = typeof r === 'string' ? r : r.images?.length ? `${r.text}\n[A picture came with it. Call the tool directly to see it.]` : r.text
        seen += Math.min(text.length, SEEN)
        return text
      })

      const real = (source: string) => (vault ? vault.fill(source) : source)
      const scripts = Object.fromEntries(Object.entries(o.saved.all()).map(([k, s]) => [k, real(s.code)]))
      const r = await o.runner.run({ code: real(code), names: [...byName.keys()], scripts, call, signal: o.signal }).finally(() => done.abort())

      const out = [...r.logs, r.value].filter(Boolean).join('\n')
      const calls = made.length ? `${made.length} call${made.length > 1 ? 's' : ''}: ${tally(made)}` : ''
      const tidy = (s: string) => clip(vault ? vault.hide(s) : s)
      if (!r.ok) throw new Error([tidy([r.error ?? 'The script failed.', out && `Logged before that:\n${out}`].filter(Boolean).join('\n\n')), calls && `[${calls}]`].filter(Boolean).join('\n\n'))

      const answer = tidy(out || 'The script returned nothing. Return or log what you need.')
      o.kept(Math.max(0, Math.min(seen, COUNTED) - answer.length))
      let note = ''
      if (save && r.missed) note = 'Not saved: something it did not wait for failed.'
      else if (save && code.search(HELD) >= 0) note = 'Not saved: it has a placeholder, which means nothing later. Pass what it stands for in args.'
      else if (save) {
        try {
          o.saved.put(save, typeof a.description === 'string' ? short(a.description, 120) : '', code)
          note = `Saved as scripts.${save}.`
        } catch (e) { note = `Not saved: ${said(e)}` }
      }
      const footer = [calls, note].filter(Boolean).join('. ')
      return footer ? `${answer}\n\n[${footer}]` : answer
    },
  }
  return [...rest, find_tools, run_script]
}
