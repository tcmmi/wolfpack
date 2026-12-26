import type { Usage } from '../../shared/types'

type Parts = Pick<Usage, 'trimmed' | 'warmed' | 'scripted' | 'pings'>

const two = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const cash = (n: number) => (n <= -0.005 ? `−$${two(-n)}` : n >= 0.01 ? `$${two(n)}` : n > 0 ? '<$0.01' : '$0.00')

// What Wolfpack itself saved at list prices, after what keeping rooms warm cost. It goes below
// zero when rooms were kept warm that nobody came back to, and is shown as it is. Prompt caching
// is not in it: the agents do that by themselves, with or without Wolfpack.
export const own = (u: Parts) => (u.trimmed ?? 0) + (u.warmed ?? 0) + (u.scripted ?? 0) - (u.pings ?? 0)
