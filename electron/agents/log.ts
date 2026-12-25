import { createReadStream } from 'node:fs'
import { access, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Meter, Usage } from '../../shared/types'
import { claudeUsage, codexUsage } from './parse'

// What a session used, from the log the CLI keeps of it. A turn that is stopped or runs into a
// limit ends without the CLI saying what it used, but every call it made is in the log.

async function read(file: string, words: string[], take: (o: any) => void) {
  const input = createReadStream(file, 'utf8')
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!words.some((w) => line.includes(w))) continue
      // The last line can be half written while the CLI is being stopped.
      try { take(JSON.parse(line)) } catch {}
    }
  } catch {} finally { input.destroy() }
}

const there = (p: string) => access(p).then(() => true, () => false)

async function under(dir: string, match: (name: string) => boolean): Promise<string[]> {
  const list = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const out = await Promise.all(list.map(async (e) => (e.isDirectory() ? under(join(dir, e.name), match) : match(e.name) ? [join(dir, e.name)] : [])))
  return out.flat()
}

// Per model: input, output, cache reads, cache writes, the hour long share of those. A message is
// written once per block it holds, with the same id, and counts once. Subagents keep files of
// their own beside the session's.
export async function claudeRows(home: string, session: string, since: number): Promise<Record<string, number[]> | null> {
  const root = join(home, 'projects')
  const files: string[] = []
  for (const d of await readdir(root).catch(() => [])) {
    const file = join(root, d, `${session}.jsonl`)
    if (await there(file)) files.push(file, ...(await under(join(root, d, session), (n) => n.endsWith('.jsonl'))))
  }
  const calls = new Map<string, { model: string; u: any }>()
  for (const f of files) await read(f, ['"usage"'], (o) => {
    const m = o?.message
    if (o?.type !== 'assistant' || !m?.usage || m.model === '<synthetic>' || !(Date.parse(o.timestamp) >= since)) return
    calls.set(`${m.id}:${o.requestId ?? ''}`, { model: String(m.model ?? ''), u: m.usage })
  })
  if (!calls.size) return null
  const rows: Record<string, number[]> = {}
  for (const { model, u } of calls.values()) {
    const row = (rows[model] ??= [0, 0, 0, 0, 0])
    const add = [u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens, u.cache_creation?.ephemeral_1h_input_tokens]
    add.forEach((n, k) => { row[k] += Number(n) || 0 })
  }
  return rows
}

// Every turn of a Codex thread: when it ran, on which model, and the thread's running totals of
// input, cached input and output before and after it.
export type CodexTurn = { at: number; end: number; model: string; from: number[]; to: number[] }
export async function codexTurns(home: string, session: string): Promise<CodexTurn[]> {
  const turns: CodexTurn[] = []
  let total = [0, 0, 0]
  let model = ''
  for (const f of await under(join(home, 'sessions'), (n) => n.endsWith(`${session}.jsonl`))) await read(f, ['"task_started"', '"task_complete"', '"turn_aborted"', '"token_count"', '"turn_context"'], (o) => {
    const p = o?.payload
    const at = Date.parse(o?.timestamp)
    if (o?.type === 'turn_context') { model = p?.model ?? model; const t = turns.at(-1); if (t) t.model = model }
    if (p?.type === 'task_started') turns.push({ at, end: at, model, from: total, to: total })
    const u = p?.type === 'token_count' && p.info?.total_token_usage
    if (u) total = [u.input_tokens ?? 0, u.cached_input_tokens ?? 0, u.output_tokens ?? 0]
    const t = turns.at(-1)
    if (t) { t.to = total; if (at > t.end) t.end = at }
  })
  return turns
}

export const codexUsageOf = (t: CodexTurn) => codexUsage(t.model, t.to.map((n, k) => Math.max(0, n - t.from[k])))

// What the turn that began at since used, and for Codex the thread's new totals.
export async function logged(kind: string, home: string, session: string, since: number): Promise<{ usage: Usage; meter?: Meter; model?: string } | null> {
  if (kind === 'claude') {
    const rows = await claudeRows(home, session, since)
    return rows && { usage: claudeUsage(rows).usage }
  }
  if (kind !== 'codex') return null
  const t = (await codexTurns(home, session)).at(-1)
  // The clock of the log and this one are the same; a few seconds cover the start of the CLI.
  if (!t || t.at < since - 5000) return null
  return { usage: codexUsageOf(t), meter: { cost: 0, rows: { [t.model]: t.to } }, model: t.model || undefined }
}
