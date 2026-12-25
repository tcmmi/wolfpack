import type { Connector } from '../../shared/types'

// The APIs a key can be added for, by the real name of whoever runs them. The first five are built
// in: their key is kept under a name of its own and the agent for it is there already. Every other
// one becomes a connector. The addresses and key pages were checked on 23 December 2026.
export type Api = {
  id: string
  maker: string
  mark: string
  kind: 'openai' | 'anthropic'
  base: string
  model?: string
  keyUrl?: string
  hint?: string
  // Built in: the agent that works with the key, and the name the key is saved under.
  agent?: string
  key?: string
  // The person's own address: it is asked for first, and a key only if the server wants one.
  own?: boolean
}

export const APIS: Api[] = [
  { id: 'anthropic', maker: 'Anthropic', mark: 'claude', kind: 'anthropic', base: 'https://api.anthropic.com/v1', keyUrl: 'https://console.anthropic.com/settings/keys', hint: 'sk-ant-…', agent: 'claude-api', key: 'anthropic' },
  { id: 'openai', maker: 'OpenAI', mark: 'openai', kind: 'openai', base: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', hint: 'sk-…', agent: 'openai-api', key: 'openai' },
  { id: 'google', maker: 'Google', mark: 'gemini', kind: 'openai', base: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey', hint: 'AIza…', agent: 'gemini-api', key: 'google' },
  { id: 'xai', maker: 'SpaceXSI (xAI)', mark: 'grok', kind: 'openai', base: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai', hint: 'xai-…', agent: 'grok-api', key: 'xai' },
  { id: 'openrouter', maker: 'OpenRouter', mark: 'openrouter', kind: 'openai', base: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', hint: 'sk-or-…', agent: 'openrouter', key: 'openrouter' },
  { id: 'deepseek', maker: 'DeepSeek', mark: 'deepseek', kind: 'openai', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys' },
  { id: 'mistral', maker: 'Mistral AI', mark: 'mistral', kind: 'openai', base: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'groq', maker: 'Groq', mark: 'groq', kind: 'openai', base: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys', hint: 'gsk_…' },
  { id: 'moonshot', maker: 'Moonshot AI', mark: 'kimi', kind: 'openai', base: 'https://api.moonshot.ai/v1', keyUrl: 'https://platform.moonshot.ai/console/api-keys' },
  { id: 'alibaba', maker: 'Alibaba Cloud', mark: 'qwen', kind: 'openai', base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://www.alibabacloud.com/help/en/model-studio/get-api-key' },
  { id: 'together', maker: 'Together AI', mark: 'together', kind: 'openai', base: 'https://api.together.xyz/v1', keyUrl: 'https://api.together.ai/settings/api-keys' },
  { id: 'fireworks', maker: 'Fireworks AI', mark: 'fireworks', kind: 'openai', base: 'https://api.fireworks.ai/inference/v1', keyUrl: 'https://fireworks.ai/account/api-keys' },
  { id: 'cerebras', maker: 'Cerebras', mark: 'cerebras', kind: 'openai', base: 'https://api.cerebras.ai/v1', keyUrl: 'https://cloud.cerebras.ai' },
  { id: 'nvidia', maker: 'NVIDIA', mark: 'nvidia', kind: 'openai', base: 'https://integrate.api.nvidia.com/v1', keyUrl: 'https://build.nvidia.com', hint: 'nvapi-…' },
  { id: 'deepinfra', maker: 'DeepInfra', mark: 'deepinfra', kind: 'openai', base: 'https://api.deepinfra.com/v1/openai', keyUrl: 'https://deepinfra.com/dash/api_keys' },
  { id: 'perplexity', maker: 'Perplexity', mark: 'perplexity', kind: 'openai', base: 'https://api.perplexity.ai', model: 'sonar', keyUrl: 'https://www.perplexity.ai/settings/api' },
  { id: 'server', maker: 'A server I run', mark: 'server', kind: 'openai', base: 'http://127.0.0.1:8000/v1', own: true },
  { id: 'other', maker: 'Another address', mark: 'server', kind: 'openai', base: '', own: true },
]

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'connector'

// What the person changed under More settings, on top of what the maker's tile brings.
export type Custom = { name?: string; base?: string; model?: string; kind?: 'openai' | 'anthropic' }

// The connector a tile becomes, with an id no other connector has.
export function connectorFor(p: Api, c: Custom, have: Connector[]): Connector {
  const name = c.name?.trim() || (p.own ? (p.id === 'server' ? 'My server' : 'My API') : p.maker)
  const taken = new Set(have.map((x) => x.id))
  // "My server" is my-server, not my-my-server.
  const base = slug(name).replace(/^(?!my-)/, 'my-')
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  const model = (c.model ?? p.model ?? '').trim()
  return { id, name, kind: c.kind ?? p.kind, base: (c.base ?? p.base).trim().replace(/\/+$/, ''), ...(model ? { model } : {}) }
}
