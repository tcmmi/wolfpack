import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentInfo, ModelEntry } from '../../shared/types'
import type { Door, Login } from '../accounts'
import { isWin, probe } from '../system'
import { families, type Option } from './acp'
import { qwenDoor } from './qwen'

// Kimi Code, Devin, Qwen Code and Muse Code: what Wolfpack has to know of each that they do not all
// say in one way. Their logins stay theirs: only whether somebody is signed in is looked at, and
// nothing of a login is kept or used for anything else.
export type Facts = {
  // The versions Wolfpack works with, from min up to below, and what brings the tool up to date.
  min: string
  below?: string
  update: string
  // Where its login lies, and whether what is there is one.
  files(): string[]
  valid(text: string): boolean
  // What it says itself where nothing is on disk.
  asks?: string[]
  // Its own sign in, for a page in the browser, and the line for a terminal.
  door?: () => string[]
  terminal: string
}

const read = (path: string) => { try { return readFileSync(path, 'utf8') } catch { return '' } }
const json = (text: string): any => { try { return JSON.parse(text) } catch { return null } }
const said = (v: unknown) => typeof v === 'string' && !!v.trim()

// Kimi's plans are sold apart in mainland China, and a sign in is for one of the two.
export const kimiRegion = (zone = Intl.DateTimeFormat().resolvedOptions().timeZone) => (/^(?:Asia\/(?:Shanghai|Urumqi|Chongqing|Chungking|Harbin|Kashgar)|PRC)$/.test(zone) ? 'mainland-cn' : 'global')

const kimiHome = () => process.env.KIMI_CODE_HOME || join(homedir(), '.kimi-code')
const qwenHome = () => process.env.QWEN_HOME || join(homedir(), '.qwen')
const qwenPlan = () => join(qwenHome(), 'subscription_credentials.json')

export const FACTS: Record<string, Facts> = {
  kimi: {
    min: '2.10.0', update: 'Run its install line again',
    files() {
      const dir = join(kimiHome(), 'credentials')
      try { return readdirSync(dir).filter((n) => /^kimi-code[\w-]*\.json$/.test(n)).map((n) => join(dir, n)) } catch { return [] }
    },
    valid: (t) => said(json(t)?.access_token),
    door: () => ['login', '--region', kimiRegion()], terminal: 'login',
  },
  devin: {
    min: '3000.17.27', update: 'Run devin update in a terminal',
    files: () => [isWin ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'devin', 'credentials.toml') : join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'devin', 'credentials.toml')],
    valid: (t) => /^\s*[\w.-]*(?:key|token)[\w.-]*\s*=\s*["'][^"'\s]+["']/im.test(t),
    asks: ['auth', 'status'], door: () => ['auth', 'login'], terminal: 'auth login',
  },
  qwen: {
    min: '0.30.8', below: '1.0', update: 'Run its install line again',
    // A plan has a file of its own; a key of the person's stands in the tool's settings.
    files: () => [qwenPlan(), join(qwenHome(), 'settings.json')],
    // Naming a provider only chooses it: a login needs a plan's tokens or a key for it.
    valid: (t) => {
      const o = json(t)
      if (o?.tokens && typeof o.tokens === 'object') return true
      const keyed = said(o?.security?.auth?.apiKey) || (!!o?.env && typeof o.env === 'object' && Object.entries(o.env).some(([k, v]) => /key|token/i.test(k) && said(v))) || /^\s*[\w.-]*(?:key|token)[\w.-]*\s*=\s*\S/im.test(read(join(qwenHome(), '.env')))
      return keyed && /^(?:openai|anthropic|gemini|vertex-ai)$/.test(o?.security?.auth?.selectedType ?? '')
    },
    // It has no command for it: /auth is typed in the tool itself.
    terminal: '',
  },
  muse: {
    min: '1.5.0', update: 'Run muse update in a terminal',
    files: () => [join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'muse', 'auth.json')],
    // A sign in is a record with a kind of login in it; a file of other settings is not one.
    valid: (t) => { const o = json(t); return !!o && typeof o === 'object' && Object.values(o).some((v: any) => !!v && typeof v === 'object' && said(v.type)) },
    door: () => ['login'], terminal: 'login',
  },
}
// Devin Cloud is Devin's own tool and login. It relays to Devin's computers from the first version
// that was seen to, 3000.18.2.
FACTS['devin-cloud'] = { ...FACTS.devin, min: '3000.18.2' }

// Whether Qwen Code runs on its plan, and not on a key from its own settings.
export const qwenOnPlan = () => FACTS.qwen.valid(read(qwenPlan()))

const oldest = (v: string, than: string) => v.localeCompare(than, undefined, { numeric: true }) < 0
// Why a version does not do, or nothing. One that does not say what it is gets the benefit.
export function wrongVersion(id: string, name: string, version: string) {
  const f = FACTS[id]
  if (!f || !version) return ''
  if (oldest(version, f.min)) return `Wolfpack works with ${name} ${f.min} or newer, and this is ${version}. ${f.update}, then check again.`
  if (f.below && !oldest(version, f.below)) return `Wolfpack works with ${name} before ${f.below}, and this is ${version}. It speaks another way since then.`
  return ''
}

export async function signedIn(id: string, bin?: string): Promise<Login> {
  const f = FACTS[id]
  if (f.files().some((p) => f.valid(read(p)))) return { signedIn: true }
  if (!f.asks || !bin) return { signedIn: false }
  const { ok, out } = await probe(bin, 10000, f.asks)
  return { signedIn: ok && !!out.trim() && !/not (?:currently )?(?:logged|signed) in|(?:logged|signed) out|no (?:saved )?credentials/i.test(out) }
}

export function doorOf(id: string, bin: string): Door | undefined {
  const f = FACTS[id]
  if (!f) return undefined
  const written = () => Math.max(0, ...f.files().map((p) => { try { return statSync(p).mtimeMs } catch { return 0 } }))
  const rest = { id, written, login: () => signedIn(id, bin) }
  if (id === 'qwen') return qwenDoor(rest)
  const args = f.door?.()
  return args && { ...rest, args }
}

// ---- the models and thinking levels a session lists

// levels: by model, since a session only says those of the model it is on.
export type Learned = { models: ModelEntry[]; usual?: string; levels: Map<string, string[]> }
const LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

// picked: the session was put on a model, so the one it is on is not the tool's own choice.
export function learn(options: Option[], known: Learned = { models: [], levels: new Map() }, picked = false): Learned {
  const model = options.find((o) => o.category === 'model') ?? options.find((o) => o.id === 'model')
  const now = model?.currentValue
  const usual = picked ? known.usual : now ?? known.usual
  const models = (model?.options ?? []).filter((o) => said(o.value)).map((o): ModelEntry => ({
    id: o.value, ...(o.name && o.name !== o.value ? { name: o.name } : {}), ...(o.description ? { says: o.description } : {}), ...(o.value === usual ? { as: [''] } : {}),
  }))
  const levels = new Map(known.levels)
  // On and off alone is no level to pick from.
  const has = (options.find((o) => o.category === 'thought_level')?.options ?? []).map((o) => o.value).filter((v) => LEVELS.includes(v))
  if (now) levels.set(now, has)
  return { models: models.length ? models : known.models, usual, levels }
}

// Devin Cloud's models, one for each model however many levels it is listed with, and those levels.
export function learnCloud(options: Option[], known: Learned = { models: [], levels: new Map() }, picked = false): Learned {
  const option = options.find((o) => o.category === 'model') ?? options.find((o) => o.id === 'devin_version')
  if (!option?.options?.length) return known
  const now = option.currentValue
  const usual = picked ? known.usual : now ?? known.usual
  const { models, levels } = families(option)
  return { models: models.map((m): ModelEntry => (m.id === usual ? { ...m, as: ['', ...(m.as ?? [])] } : m)), usual, levels }
}

// Grok Build names every model with the levels it takes at once, beside the options of the session.
export function learnGrok(made: any): Learned {
  const list = (Array.isArray(made?.models?.availableModels) ? made.models.availableModels : []).filter((m: any) => said(m?.modelId))
  const usual = said(made?.models?.currentModelId) ? String(made.models.currentModelId) : undefined
  // Off counts here: Grok lists it only for a model that can answer without thinking.
  const levels = (m: any): string[] => (Array.isArray(m._meta?.reasoningEfforts) ? m._meta.reasoningEfforts : []).map((l: any) => l?.value).filter((v: unknown) => v === 'none' || LEVELS.includes(v as string))
  return {
    models: list.map((m: any): ModelEntry => ({ id: m.modelId, ...(said(m.name) ? { name: m.name } : {}), ...(said(m.description) ? { says: m.description } : {}), ...(m.modelId === usual ? { as: [''] } : {}) })),
    usual, levels: new Map(list.map((m: any) => [m.modelId, levels(m)])),
  }
}

// Tools that ask the room before a step over the line they are spoken with.
export const ASKING = ['kimi', 'devin', 'qwen', 'muse']
// Their makers allow them for work a person sits in front of, and not for runs on a schedule.
const PRESENT = ['kimi', 'qwen']
export const unattended = (a?: Pick<AgentInfo, 'id' | 'kin'>) => (a && PRESENT.includes(a.kin ?? a.id) ? 'does not run in flows, since its maker only allows work you are there for' : null)
