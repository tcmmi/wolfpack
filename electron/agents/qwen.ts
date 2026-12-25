import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { dirname, join } from 'node:path'
import { stepsOf } from '../../shared/plan'
import type { Access, ModelEntry } from '../../shared/types'
import type { Door } from '../accounts'
import { askWhile } from '../shell'
import { isWin, launch, stop } from '../system'
import { judge, type Rules } from './judge'
import { claudeLike, type Update } from './parse'
import type { Line, Talk } from './talk'

// Qwen Code speaks as Claude Code does to a program that drives it: the message goes in as a line of
// JSON, what it does comes out in the same shapes, and it asks before a step on the way.

// It takes ten minutes at most for an answer and counts none as a no. A little before that the room
// says so itself, in words its model can use.
const PATIENCE = 9.5 * 60e3
const LATE = 'Nobody answered in time, so this did not run. Carry on without it, or ask for it again.'
export const QWEN_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

export type Turn = { prompt: string; cwd: string; access: Access; rules?: Rules; effort?: string; patience?: number }

// Its own names for things where they are not Claude Code's. Tools it has not loaded are called
// through one that carries the name of the other.
const NAMES: Record<string, string> = { edit: 'Edit', write_file: 'Write', agent: 'Agent' }
function usual(name: string, input: any): { name: string; input: any } {
  if (name === 'tool_call' && typeof input?.name === 'string') return usual(input.name, input.arguments ?? {})
  return { name: NAMES[name] ?? name, input: input ?? {} }
}
// Its input counts what came from the cache as well.
const counted = (u: any) => (u && typeof u.input_tokens === 'number' ? { ...u, input_tokens: Math.max(0, u.input_tokens - (u.cache_read_input_tokens ?? 0)) } : u)

export function asClaude(o: any): any {
  if (o.type === 'assistant' && Array.isArray(o.message?.content)) return { ...o, message: { ...o.message, usage: counted(o.message.usage), content: o.message.content.map((c: any) => (c.type === 'tool_use' ? { ...c, ...usual(c.name, c.input) } : c)) } }
  if (o.type === 'stream_event') {
    const { event: e } = o
    if (e?.content_block?.type === 'tool_use') return { ...o, event: { ...e, content_block: { ...e.content_block, name: NAMES[e.content_block.name] ?? e.content_block.name } } }
    if (e?.message?.usage) return { ...o, event: { ...e, message: { ...e.message, usage: counted(e.message.usage) } } }
  }
  if (o.type === 'result') {
    const words = o.error?.message ?? (typeof o.error === 'string' ? o.error : '')
    // What was refused was put to the person already, so there is nothing left to allow.
    return { ...o, usage: counted(o.usage), modelUsage: undefined, permission_denials: undefined, ...(o.is_error && words ? { result: words.replace(/^\[API Error: ([\s\S]*)\]$/, '$1') } : {}) }
  }
  return o
}

export function qwen(t: Turn, resumed = false): { parser: { turn: ReturnType<typeof claudeLike>['turn']; line: (o: any) => Update | null }; talk: Talk } {
  const like = claudeLike(undefined, resumed)
  const room = judge(t.rules)
  let line: Line
  let through = false, halted = false
  let greeting = '', moding = ''
  const mode = t.access === 'plan' ? 'plan' : 'default'
  const ask = (request: object) => {
    const request_id = randomUUID()
    line.send({ type: 'control_request', request_id, request })
    return request_id
  }
  const finish = () => { if (!through) { through = true; line.over() } }

  async function verdict(r: any): Promise<string | null> {
    const { name, input } = usual(String(r.tool_name ?? ''), r.input)
    if (name === 'exit_plan_mode') {
      const plan = String(input.plan ?? '').trim()
      if (plan && !like.turn.text.includes(plan)) {
        const gap = like.turn.text.trim() ? '\n\n' : ''
        like.turn.text += gap + plan
        line.tell({ delta: gap + plan })
      }
      return 'The person has your plan and decides when the work starts. End your answer here.'
    }
    if (name === 'Agent') return 'Subagents of Qwen Code do not run in a Wolfpack room, where nobody would see their steps. Do the work yourself.'
    return room.step(name, input, t.cwd)
  }
  // What it is waiting for right now, by the id of its request.
  const open = new Map<string, AbortController>()
  async function permission(m: any) {
    const until = new AbortController()
    open.set(m.request_id, until)
    let late: ReturnType<typeof setTimeout> | undefined
    const no = await Promise.race([askWhile(until.signal, () => verdict(m.request)), new Promise<string>((ok) => { late = setTimeout(() => ok(LATE), t.patience ?? PATIENCE) })]).finally(() => clearTimeout(late))
    const taken = !open.delete(m.request_id)
    // Nobody waits for the question in the room any more, whatever ended it.
    until.abort()
    if (taken) return
    line.send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: no === null ? { behavior: 'allow' } : { behavior: 'deny', message: no } } })
  }

  return {
    parser: {
      turn: like.turn,
      line(o) {
        if (o.type === 'control_request') {
          if (o.request?.subtype === 'can_use_tool') void permission(o)
          else line.send({ type: 'control_response', response: { subtype: 'error', request_id: o.request_id, error: `Wolfpack does not know ${o.request?.subtype}` } })
          return null
        }
        // It took a question back: the tool that wanted it was cancelled.
        if (o.type === 'control_cancel_request') {
          const until = open.get(o.request_id)
          open.delete(o.request_id)
          until?.abort()
          return null
        }
        if (o.type === 'control_response') {
          // Without a greeting it would never ask, and in another mode it might not, so the message
          // goes only after it has taken the one and is in the other.
          const id = o.response?.request_id
          if (!id || (id !== greeting && id !== moding)) return null
          if (o.response.subtype === 'error') {
            like.turn.error = id === moding ? `Qwen Code did not go into the mode this room is in, so it did not start (${o.response.error})` : o.response.error || 'Qwen Code did not start'
            greeting = moding = ''
            finish()
            return null
          }
          if (id === greeting) {
            greeting = ''
            moding = ask({ subtype: 'set_permission_mode', mode })
            return null
          }
          moding = ''
          const is = o.response.response?.mode
          if (is && is !== mode) {
            like.turn.error = `Qwen Code is in its mode ${is} and not the one this room is in, so it did not start`
            finish()
            return null
          }
          // Stopped while it was starting: the message never goes out.
          if (halted) { finish(); return null }
          // One that begins with a slash would be taken for a command of the tool's own.
          line.send({ type: 'user', session_id: '', message: { role: 'user', content: t.prompt.startsWith('/') ? `The message:\n${t.prompt}` : t.prompt }, parent_tool_use_id: null })
          return { working: '~Thinking' }
        }
        const said = asClaude(o)
        // Its list of steps comes whole, by a tool of its own, and is shown as the plan.
        const list = o.type === 'assistant' && !o.parent_tool_use_id && said.message.content.find((c: any) => c.type === 'tool_use' && c.name === 'todo_write')
        if (list) said.message.content = said.message.content.filter((c: any) => c !== list)
        const steps = stepsOf(list?.input?.todos)
        const heard = like.line(said)
        const u = steps.length ? { ...heard, steps } : heard
        // It says in which mode it runs. One in which it would not ask is not worked in.
        if (o.type === 'system' && o.subtype === 'init' && o.permission_mode && !/^(?:plan|default)$/.test(o.permission_mode)) {
          like.turn.error = 'Qwen Code runs in a mode of its own in which it does not ask, so Wolfpack stopped it'
          ask({ subtype: 'interrupt' })
          finish()
        }
        if (o.type === 'result') {
          if (/credentials are no longer valid|run \/auth/i.test(like.turn.error ?? '')) like.turn.error = 'Qwen Code is not signed in any more. Sign in again on the Agents page.'
          finish()
        }
        return u
      },
    },
    talk: {
      open(l) {
        line = l
        greeting = ask({ subtype: 'initialize', ...(t.effort ? { effort: t.effort } : {}), timeout: { canUseTool: 600_000 } })
      },
      stop() { halted = true; ask({ subtype: 'interrupt' }) },
      gone() {
        through = true
        for (const until of open.values()) until.abort()
        open.clear()
      },
    },
  }
}

// Its Windows installer puts a script on the PATH that calls a second one, which takes long arguments
// apart. The program both of them start lies next to them.
export function qwenProgram(path: string): { path: string; args: string[] } {
  const home = join(dirname(path), '..', 'qwen-code')
  const node = join(home, 'node', 'node.exe'), entry = join(home, 'lib', 'cli-entry.js')
  return isWin && /\.cmd$/i.test(path) && existsSync(node) && existsSync(entry) ? { path: node, args: [entry] } : { path, args: [] }
}

// The models it has, from one started only to be asked. Nothing is sent to a model.
export async function qwenModels(path: string, args: string[], cwd: string, env: Record<string, string | undefined>): Promise<ModelEntry[]> {
  const it = qwenProgram(path)
  const child = launch(it.path, [...it.args, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] })
  const send = (id: string, subtype: string) => child.stdin?.write(`${JSON.stringify({ type: 'control_request', request_id: id, request: { subtype } })}\n`)
  const rows = await new Promise<any>((done) => {
    const late = setTimeout(() => done(null), 30_000)
    const end = (v: unknown) => { clearTimeout(late); done(v) }
    child.on('error', () => end(null))
    child.on('close', () => end(null))
    child.stdin?.on('error', () => {})
    createInterface({ input: child.stdout! }).on('line', (raw) => {
      if (!raw.includes('control_response')) return
      let r: any
      try { r = JSON.parse(raw).response } catch { return }
      if (r?.request_id === 'hello') send('models', 'get_available_models')
      if (r?.request_id === 'models') end(r.response?.models)
    })
    send('hello', 'initialize')
  })
  stop(child)
  return (Array.isArray(rows) ? rows : []).filter((m) => typeof m?.id === 'string' && m.id).map((m) => ({ id: m.id, ...(m.label && m.label !== m.id ? { name: String(m.label) } : {}) }))
}

// It has no command to sign in with a plan, only a page of its own server. That server is started for
// the sign in, on this computer and under a key made up for it, and ended with it.
export function qwenDoor(rest: Pick<Door, 'id' | 'written' | 'login'>): Door {
  const key = randomUUID()
  const at = async (origin: string, path: string, method = 'GET'): Promise<any> => {
    const r = await fetch(`${origin}${path}`, { method, headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(`The sign in of Qwen Code answered ${r.status}`)
    return r.json()
  }
  let begun = false
  return {
    ...rest, args: ['serve', '--port', '0', '--no-web', '--require-auth'], env: { QWEN_SERVER_TOKEN: key },
    drive(said, to) {
      const origin = said.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1]
      if (!origin || begun) return
      begun = true
      const follow = async () => {
        const { id } = await at(origin, '/auth/subscription/flows?paywallScene=cli', 'POST')
        let shown = false
        while (to.going()) {
          const f = await at(origin, `/auth/subscription/flows/${encodeURIComponent(id)}`)
          if (f.authorizationUrl && !shown) { shown = true; to.say(`Sign in at ${f.authorizationUrl}`) }
          if (f.status === 'ready') return
          if (f.status === 'error') throw new Error(`Qwen did not finish the sign in${f.errorCode ? ` (${String(f.errorCode).replace(/_/g, ' ')})` : ''}`)
          await new Promise((r) => setTimeout(r, 1000))
        }
      }
      follow().catch((e: Error) => { if (to.going()) to.fail(e.message) })
    },
  }
}
