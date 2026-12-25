import type { Via } from './types'

// A dollar figure is real money only on an API key. Every other login is billed per month, not per
// token, so the same figure is what the work would have cost at list prices and is worded so.
// brief: the short form for a narrow column.
export function costWords(amount: string, via: Via | undefined, brief = false) {
  if (via === 'api') return amount
  return brief ? `worth ${amount}` : `worth ${amount} at API prices`
}
