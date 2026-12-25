// Anthropic list prices in dollars per million tokens: input, a cache read, and output.
// Writes cost 1.25 times the input price for a five minute entry and twice for an hour.
// Haiku 5.5 doubles to $0.50 / $2.50 when a prompt runs past 100K tokens.
// Only prices we know go in here; anything else is counted in tokens, never guessed in dollars.
const CLAUDE: [RegExp, number, number, number][] = [
  [/(fable|mythos)-5-2/, 8, 0.2, 40],
  [/(fable|mythos)-5-1/, 10, 0.25, 50],
  [/(fable|mythos)-5/, 10, 1, 50],
  // Opus 5.6 and Sonnet 5.6 (December 2026) keep the 5.5 prices, cache reads included.
  [/opus-5-6/, 4, 0.2, 20],
  [/opus-5-5/, 4, 0.2, 20],
  [/opus-(5|4-[5-8])/, 5, 0.5, 25],
  // Sonnet 5.5 keeps Sonnet 5's prices except a cache read, which is half: $0.10.
  [/sonnet-5-6/, 2, 0.1, 10],
  [/sonnet-5-5/, 2, 0.1, 10],
  [/sonnet-5/, 2, 0.2, 10],
  [/sonnet-4/, 3, 0.3, 15],
  [/haiku-5-5/, 0.1, 0.01, 0.5],
  [/haiku-4-5/, 1, 0.1, 5],
]

export type Price = { input: number; read: number; output: number }

export function claudePrice(model: string, prompt = 0): Price | null {
  const hit = CLAUDE.find(([re]) => re.test(model))
  if (!hit) return null
  const long = /haiku-5-5/.test(model) && prompt > 100_000 ? 5 : 1
  return { input: hit[1] * long, read: hit[2] * long, output: hit[3] * long }
}

// Cache entries written on one call, by how long they live.
export type Writes = { short: number; hour?: number }

// What caching saved on one call: reads billed at the cached rate instead of the full one,
// minus the premium paid to write the entries. Can be negative on a first, cold call.
export function cacheSaving(model: string, read: number, writes: number | Writes, prompt = 0): number | null {
  const p = claudePrice(model, prompt)
  if (!p) return null
  const w = typeof writes === 'number' ? { short: writes, hour: 0 } : writes
  return (read * (p.input - p.read) - w.short * p.input * 0.25 - (w.hour ?? 0) * p.input) / 1e6
}

// What the cached reads of one call saved on their own, before the write premium. Positive from
// the first cache hit, so a room shows its saving before the writes have paid off.
export function readSaving(model: string, read: number, prompt = 0): number | null {
  const p = claudePrice(model, prompt)
  return p ? (read * (p.input - p.read)) / 1e6 : null
}

// The bill for one call at list price, for API keys that do not report a cost themselves.
export function claudeCost(model: string, u: { input: number; read: number; output: number } & Writes, prompt = u.input + u.read + u.short + (u.hour ?? 0)): number | null {
  const p = claudePrice(model, prompt)
  if (!p) return null
  return (u.input * p.input + u.short * p.input * 1.25 + (u.hour ?? 0) * p.input * 2 + u.read * p.read + u.output * p.output) / 1e6
}

// Codex credits per million tokens, input / cached input / output, from OpenAI's Codex rate card
// (learn.chatgpt.com/docs/pricing, read 22 December 2026). A model that is not on it has no price
// here, and its tokens are shown without one.
const CODEX: [RegExp, number, number, number][] = [
  [/gpt-6\.[23]-astra/, 200, 10, 1000],
  [/gpt-6-astra/, 250, 25, 1250],
  [/gpt-6\.[12]-sol/, 50, 2.5, 250],
  [/gpt-6\.1-terra/, 25, 1.25, 125],
  [/gpt-6-sol/, 50, 5, 250],
  [/gpt-6-luna/, 2.5, 0.25, 12.5],
  [/gpt-5\.6-sol/, 125, 12.5, 750],
  [/gpt-5\.6-terra/, 50, 5, 300],
  [/gpt-5\.6-luna/, 5, 0.5, 30],
]
// The same models at API prices come to $0.04 a credit: GPT-6.3 Astra is 200 credits or $8.
const CREDIT = 0.04

export function codexPrice(model: string): Price | null {
  const hit = CODEX.find(([re]) => re.test(model))
  return hit ? { input: hit[1] * CREDIT, read: hit[2] * CREDIT, output: hit[3] * CREDIT } : null
}

// What a Codex turn comes to at list price. Codex has no charge for storing the cache, and its
// output count has the thinking in it already.
export function codexCost(model: string, u: { input: number; cached: number; output: number }): number | null {
  const p = codexPrice(model)
  return p && (u.input * p.input + u.cached * p.read + u.output * p.output) / 1e6
}

// Dollars per token at list price, for pricing what Wolfpack itself kept out of a request: a fresh
// read, a cached read, and a write to the cache for the lifetime given in seconds. Null for an
// agent or a model with no price here, which is then counted in tokens only.
export function rates(agent: string, model: string, ttl = 300): { input: number; read: number; write: number } | null {
  if (agent === 'codex') {
    const c = codexPrice(model)
    return c && { input: c.input / 1e6, read: c.read / 1e6, write: c.input / 1e6 }
  }
  const p = agent === 'claude' || agent === 'claude-api' ? claudePrice(model) : null
  return p && { input: p.input / 1e6, read: p.read / 1e6, write: (p.input * (ttl >= 3600 ? 2 : 1.25)) / 1e6 }
}
