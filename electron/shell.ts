import { AsyncLocalStorage } from 'node:async_hooks'
import type { ChildProcess } from 'node:child_process'
import type { Access, Verdict } from '../shared/types'
import { decide, prefix } from './policy'
import { env, launch, shellFor, stop } from './system'

export type Answer = 'once' | 'always' | 'deny'
export type Ran = { code: number | null; ms: number; how: string; verdict: Verdict; out: string }
type Hooks = { verdict(v: Verdict): void; start(): void; out(text: string): void }

const running = new Map<string, ChildProcess>()
// Killed by the person, so how they ended says nothing about what they ran.
const stopped = new Set<string>()
const waiting = new Map<string, (a: Answer) => void>()

export function answer(id: string, a: Answer) {
  waiting.get(id)?.(a)
  waiting.delete(id)
}

// A question for the person that is not a command: an edit in Ask mode. It is answered the same
// way, by the id of the block that shows it.
export const ask = (id: string) => new Promise<Answer>((done) => {
  waiting.set(id, done)
  const until = heard.getStore()
  if (until?.aborted) answer(id, 'deny')
  else until?.addEventListener('abort', () => answer(id, 'deny'), { once: true })
})

// Every question asked on the way through f stands only as long as somebody waits for its answer:
// when the signal says nobody does, it is gone from the room, and an answer that comes later is none.
const heard = new AsyncLocalStorage<AbortSignal>()
export function askWhile<T>(until: AbortSignal, f: () => T): T {
  const outer = heard.getStore()
  return heard.run(outer ? AbortSignal.any([outer, until]) : until, f)
}

export function kill(id: string) {
  const child = running.get(id)
  if (child) {
    stopped.add(id)
    stop(child)
  }
  answer(id, 'deny')
}

const TAIL = 12000

// git diff, show and log as reads: the repository's own diff tool and text converters stay off.
export const plainGit = (command: string) => command.replace(/\b(git(?:\s+-[cC]\s+\S+)*\s+(?:diff|show|log))\b/g, '$1 --no-ext-diff --no-textconv')

export async function execute(req: { id: string; command: string; cwd: string; root: string; access: Access; memory: Set<string> }, hooks: Hooks): Promise<Ran> {
  const verdict = decide(req.access, req.command, req.cwd, req.root, req.memory)
  hooks.verdict(verdict)
  if (verdict.decision === 'deny') return { code: null, ms: 0, how: 'blocked', verdict, out: '' }
  let how = 'auto'
  if (verdict.decision === 'ask') {
    const a = await ask(req.id)
    if (a === 'deny') return { code: null, ms: 0, how: 'declined', verdict, out: '' }
    // A yes to a dangerous command is for this one alone: remembered, it would cover the same
    // command without the part that made it dangerous.
    const always = a === 'always' && verdict.kind !== 'danger'
    if (always) req.memory.add(prefix(req.command))
    how = always ? 'allowed always' : 'allowed once'
  }
  const t0 = Date.now()
  // A command let through as a read must not start a program the repository's own git config
  // names: its file watcher, its diff tool or a text converter. An empty diff.external would make
  // git try to run a program called "", so diffs are told by flag instead.
  const read = verdict.kind === 'read' && /\bgit\b/.test(req.command)
  const quiet: Record<string, string> = read ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false' } : {}
  const { file, args, raw } = shellFor(read ? plainGit(req.command) : req.command)
  const child = launch(file, args, { windowsVerbatimArguments: raw, cwd: req.cwd, env: await env({ CI: '1', ...quiet }), stdio: ['ignore', 'pipe', 'pipe'] })
  running.set(req.id, child)
  hooks.start()
  let out = ''
  const take = (b: Buffer) => {
    const text = b.toString()
    out = (out + text).slice(-TAIL)
    hooks.out(text)
  }
  child.stdout?.on('data', take)
  child.stderr?.on('data', take)
  const cap = setTimeout(() => stop(child), 15 * 60 * 1000)
  const code = await new Promise<number | null>((done) => {
    child.on('close', done)
    child.on('error', (e) => { take(Buffer.from(String(e))); done(-1) })
  })
  clearTimeout(cap)
  running.delete(req.id)
  if (stopped.delete(req.id)) how = 'stopped'
  return { code, ms: Date.now() - t0, how, verdict, out }
}
