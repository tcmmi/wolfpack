import { desk } from './desk'

// How hard an agent thinks before it answers. Which levels a model takes is asked of its tool
// (agents:efforts); here is what they are called and what each one means for the person.
const LEVELS: Record<string, [name: string, line: string]> = {
  none: ['Off', 'No thinking, answers at once'],
  minimal: ['Minimal', 'A glance, then the answer'],
  low: ['Low', 'Fast, for small and clear jobs'],
  medium: ['Medium', 'Balanced, for everyday work'],
  high: ['High', 'Thinks a job through first'],
  xhigh: ['Extra high', 'Takes longer on hard problems'],
  max: ['Max', 'Deepest, slower and uses more'],
  ultra: ['Ultra', 'All it has, uses the most'],
  persistent: ['Persistent', 'Works for hours, uses a lot'],
}

export const levelName = (v: string) => LEVELS[v]?.[0] ?? v.charAt(0).toUpperCase() + v.slice(1)
export const levelLine = (v: string) => LEVELS[v]?.[1] ?? 'A level this model offers'

// The two that cost the most are the two that move.
export const deepest = (v: string) => v === 'max' || v === 'ultra'

// How many of the icon's bars are lit: all of them at the highest level the model takes, none for Default.
export const BARS = 5
export const barsOf = (v: string, levels: string[]) =>
  levels.includes(v) ? Math.max(1, Math.round(((levels.indexOf(v) + 1) / levels.length) * BARS)) : 0

// The levels a model takes, asked once per agent and model while the app runs. An empty answer is
// not kept (a tool before its first run, or signed out, has none yet), and new models or other
// settings make every list stale.
const levelCache = new Map<string, Promise<string[]>>()
desk.on('models:new', () => levelCache.clear())
desk.on('settings', () => levelCache.clear())
export function levelsOf(id: string, model: string) {
  const k = `${id}|${model}`
  if (!levelCache.has(k)) {
    const forget = () => { levelCache.delete(k); return [] as string[] }
    levelCache.set(k, desk.call('agents:efforts', id, model).then((r: unknown) => (Array.isArray(r) && r.length ? (r as string[]) : forget()), forget))
  }
  return levelCache.get(k)!
}
