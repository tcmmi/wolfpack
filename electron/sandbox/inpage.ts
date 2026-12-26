// Bundled for the hidden window a script runs in (scripts/build.mjs makes out/sandboxpage.js of it)
// and put into it by index.ts, one window per script. The script itself runs in a worker, which has
// no document and can only send messages here. They wait until the app comes to take them: nothing
// in this window can reach the app by itself.

export type Said =
  | { type: 'call'; id: number; name: string; args: unknown }
  | { type: 'done'; ok: boolean; value: string; logs: string[]; error?: string; missed?: boolean }

// The largest message passed on to the app.
const MOST = 4_000_000

// The whole of what a script runs in. It is turned into text and started as a worker, so it uses
// nothing from outside itself.
function work() {
  const scope = self as unknown as {
    postMessage(m: unknown): void
    addEventListener(type: string, f: (e: Event) => void): void
    onmessage: ((e: { data: any }) => void) | null
  }
  const send = scope.postMessage.bind(scope)

  const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<unknown>
  const waiting = new Map<number, { ok(v: unknown): void; no(e: Error): void; at?: string }>()
  const logs: string[] = []
  let calls = 0, logged = 0, missed = false
  // Told when no call is waiting for its answer any more.
  let idle = () => {}

  const show = (v: unknown): string => {
    if (typeof v === 'string') return v
    if (v instanceof Error) return v.message
    try { return JSON.stringify(v) ?? String(v) } catch { return String(v) }
  }
  const log = (...args: unknown[]) => {
    if (logged > 200_000) return
    const line = args.map(show).join(' ').slice(0, 200_000)
    logged += line.length
    logs.push(line)
  }
  const console = { log, info: log, warn: log, error: log, debug: log, table: log }
  // What the script leaves unhandled stays in here and is no error of the app's, and the agent hears
  // of it.
  scope.addEventListener('unhandledrejection', (e) => { e.preventDefault(); missed = true; log(`Unhandled: ${show((e as PromiseRejectionEvent).reason)}`) })
  scope.addEventListener('error', (e) => { e.preventDefault(); log(`Unhandled: ${(e as ErrorEvent).message}`) })

  // A tool answers in text. JSON comes as the object or the list it is; anything else stays text.
  const parsed = (text: string) => {
    if (!/^\s*[[{]/.test(text)) return text
    try { return JSON.parse(text) } catch { return text }
  }
  const call = (name: string, args: unknown) => {
    // Where the script made the call, which is the line an error of it names.
    const at = new Error().stack
    return new Promise((ok, no) => {
      const id = ++calls
      waiting.set(id, { ok, no, at })
      try { send({ type: 'call', id, name, args: args ?? {} }) } catch {
        waiting.delete(id)
        no(new Error(`The arguments for ${name} have to be plain data`))
      }
    })
  }

  scope.onmessage = async (e) => {
    const m = e.data
    if (m.type === 'answer') {
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      if (w) m.ok ? w.ok(parsed(m.value)) : w.no(Object.assign(new Error(m.value), { stack: w.at }))
      if (!waiting.size) idle()
      return
    }
    const known: Record<string, (args?: unknown) => Promise<unknown>> = Object.create(null)
    for (const name of m.names as string[]) known[name] = known[name.replace(/-/g, '_')] = (args) => call(name, args)
    // A tool that is not there says so, rather than "is not a function".
    const tools = new Proxy(known, {
      get: (t, name) => (typeof name === 'string' && !(name in t) && name !== 'then' ? () => Promise.reject(new Error(`There is no tool ${name}. find_tools lists them.`)) : t[name as string]),
    })
    const scripts: Record<string, (args?: unknown) => Promise<unknown>> = Object.create(null)
    for (const [name, code] of Object.entries(m.scripts as Record<string, string>)) scripts[name] = (args) => new AsyncFunction('tools', 'scripts', 'console', 'args', code)(tools, scripts, console, args ?? {})
    try {
      const value = await new AsyncFunction('tools', 'scripts', 'console', 'args', m.code)(tools, scripts, console, {})
      // Calls it did not wait for still run to their end, with whatever they set off. A failure
      // nothing caught is told a turn of the event loop later.
      do {
        if (waiting.size) await new Promise<void>((r) => { idle = r })
        await new Promise((r) => setTimeout(r, 10))
      } while (waiting.size)
      send({ type: 'done', ok: true, value: value === undefined ? '' : show(value), logs, missed })
    } catch (err) {
      // V8 counts two lines of its own before the script's first.
      const at = err instanceof Error ? /<anonymous>:(\d+):\d+/.exec(err.stack ?? '') : null
      const line = at ? Number(at[1]) - 2 : 0
      send({ type: 'done', ok: false, value: '', error: `${err instanceof Error ? `${err.name}: ${err.message}` : show(err)}${line > 0 ? ` (line ${line})` : ''}`, logs })
    }
  }
}

let worker: Worker | null = null
const queue: Said[] = []
const takers: ((m: Said) => void)[] = []
const put = (m: Said) => {
  const take = takers.shift()
  if (take) take(m)
  else queue.push(m)
}

const failed = (error: string): Said => ({ type: 'done', ok: false, value: '', logs: [], error })

const sandbox = {
  start(code: string, names: string[], scripts: Record<string, string>) {
    worker = new Worker(URL.createObjectURL(new Blob([`(${work.toString()})()`], { type: 'text/javascript' })))
    // Only what the app expects goes on, as plain data and not too large.
    worker.onmessage = (e: MessageEvent) => {
      const type = e.data?.type
      if (type !== 'call' && type !== 'done') return
      let text: string
      try { text = JSON.stringify(e.data) } catch { text = '' }
      if (text && text.length <= MOST) return put(JSON.parse(text) as Said)
      if (type === 'call') worker?.postMessage({ type: 'answer', id: e.data.id, ok: false, value: text ? 'The arguments are too large' : 'The arguments have to be JSON' })
      else put(failed('The script returned too much. Return or log only what you need.'))
    }
    worker.onerror = (e: ErrorEvent) => {
      e.preventDefault()
      put(failed(`The script stopped: ${e.message || 'it ran out of memory'}`))
    }
    worker.postMessage({ type: 'run', code, names, scripts })
  },
  take: () => (queue.length ? Promise.resolve(queue.shift()!) : new Promise<Said>((r) => takers.push(r))),
  answer(id: number, ok: boolean, value: string) {
    worker?.postMessage({ type: 'answer', id, ok, value })
  },
}

;(globalThis as unknown as { wolfpackSandbox: typeof sandbox }).wolfpackSandbox = sandbox
export type Page = typeof sandbox
