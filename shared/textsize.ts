// The text size is the window's zoom, in percent, picked from a short list so that Ctrl+= and
// Ctrl+- always land on a size the Settings control can show too.
export const SIZES = [80, 90, 100, 110, 125, 150, 175, 200] as const
export const NORMAL = 100

// Anything saved that is not one of the sizes (an old or hand edited file) counts as normal.
export function sizeOf(v: unknown): number {
  return typeof v === 'number' && (SIZES as readonly number[]).includes(v) ? v : NORMAL
}

// One step up or down from a size, stopping at the ends. 0 goes back to normal.
export function step(from: unknown, by: -1 | 0 | 1): number {
  if (by === 0) return NORMAL
  const i = SIZES.indexOf(sizeOf(from) as typeof SIZES[number])
  return SIZES[Math.max(0, Math.min(SIZES.length - 1, i + by))]
}

export const factor = (percent: unknown) => sizeOf(percent) / 100
