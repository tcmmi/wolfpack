import type { Update } from './parse'

// Some tools are spoken with for the whole of a turn instead of being handed one message: they ask
// before a step, and the answer goes back over the same line. A parser reads what they say as it
// does for the others; this is the other direction.

export type Line = {
  // One message to the tool, as one line of JSON.
  send(o: unknown): void
  // Something for the room that came up between two of the tool's own lines.
  tell(u: Update): void
  // The turn is done. The tool gets a moment to go by itself and is ended after that.
  over(): void
  // What a command the tool hands over runs with, the same the tool itself was started with.
  env: Record<string, string | undefined>
}

export type Talk = {
  open(line: Line): void
  // Asks the tool to leave its work. It is ended a moment later, whatever it does.
  stop(): void
  // The tool is gone, by itself or not: nothing that was started for it goes on.
  gone(): void
}

// What a tool refused, or could not do, in its own words.
export class Refused extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) { super(message) }
}

type Handler = (params: any) => unknown | Promise<unknown>

// JSON-RPC as these tools speak it: a message a line, both sides may ask. on: what the tool may ask
// of Wolfpack, by method. Anything else is told that it is not known, or the tool would wait for an
// answer for good. heard: its notifications.
export function rpc(on: Record<string, Handler>, heard: (method: string, params: any) => void) {
  let send: (o: unknown) => void = () => {}
  let next = 0
  const waiting = new Map<number, { yes: (v: any) => void; no: (e: Error) => void }>()

  function ask(method: string, params: unknown): Promise<any> {
    const id = ++next
    return new Promise((yes, no) => {
      waiting.set(id, { yes, no })
      send({ jsonrpc: '2.0', id, method, params })
    })
  }

  async function answer(m: any) {
    const reply = (o: object) => send({ jsonrpc: '2.0', id: m.id, ...o })
    const f = Object.hasOwn(on, m.method) ? on[m.method] : undefined
    if (!f) return reply({ error: { code: -32601, message: `Wolfpack does not know ${m.method}` } })
    try { reply({ result: (await f(m.params ?? {})) ?? null }) } catch (e) {
      reply({ error: { code: e instanceof Refused ? e.code : -32603, message: e instanceof Error ? e.message : String(e) } })
    }
  }

  return {
    connect(to: typeof send) { send = to },
    ask,
    note: (method: string, params: unknown) => send({ jsonrpc: '2.0', method, params }),
    take(m: any) {
      if (typeof m?.method === 'string') {
        if (m.id === undefined || m.id === null) heard(m.method, m.params ?? {})
        else void answer(m)
        return
      }
      const w = waiting.get(m?.id)
      if (!w) return
      waiting.delete(m.id)
      if (m.error) w.no(new Refused(Number(m.error.code) || 0, String(m.error.message ?? 'It gave no reason'), m.error.data))
      else w.yes(m.result)
    },
  }
}
