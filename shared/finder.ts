// Finding a file or folder of the room by a few letters, for the @ in the message box. Words are
// matched against the name first and the whole path after it, in order but not next to each other.
// Changed files and those touched lately come first.

export type Found = { path: string; changed?: boolean; folder?: boolean }

// How well one path fits the words, or -1. Higher is better.
export function fit(path: string, words: string): number {
  const q = words.toLowerCase().replace(/\\/g, '/').trim()
  if (!q) return 0
  const p = path.toLowerCase()
  const name = p.replace(/\/$/, '').split('/').pop() ?? p
  if (name === q) return 1000
  if (name.startsWith(q)) return 800 - name.length
  const at = name.indexOf(q)
  if (at >= 0) return 600 - at * 4 - name.length
  const whole = p.indexOf(q)
  if (whole >= 0) return 400 - whole - p.length / 4
  // Letters in order: the tighter they sit, the better.
  let from = 0, first = -1, last = -1
  for (const c of q) {
    const i = p.indexOf(c, from)
    if (i < 0) return -1
    if (first < 0) first = i
    last = i
    from = i + 1
  }
  const span = last - first + 1
  const inName = p.length - name.length <= first
  return 200 - (span - q.length) * 6 - first / 4 + (inName ? 60 : 0)
}

// day: files touched within the last day are lifted a little; changed ones a lot.
export function rank(list: { path: string; changed?: boolean; folder?: boolean; at?: number }[], words: string, max = 8, now = Date.now()): Found[] {
  const scored: { f: Found; score: number }[] = []
  for (const f of list) {
    const base = fit(f.path, words)
    if (base < 0) continue
    const fresh = f.at ? Math.max(0, 1 - (now - f.at) / 864e5) * 40 : 0
    scored.push({ f: { path: f.path, ...(f.changed ? { changed: true } : {}), ...(f.folder ? { folder: true } : {}) }, score: base + (f.changed ? 120 : 0) + fresh - (f.folder ? 5 : 0) - f.path.length / 100 })
  }
  return scored.sort((a, b) => b.score - a.score || a.f.path.localeCompare(b.f.path)).slice(0, max).map((s) => s.f)
}

// What the message says for a file: the path from the room's folder, quoted when it has spaces.
export function mention(path: string): string {
  const p = path.replace(/\\/g, '/')
  return /\s/.test(p) ? `@"${p}"` : `@${p}`
}
