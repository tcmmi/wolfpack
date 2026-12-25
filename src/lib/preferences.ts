/** Local presentation preferences. A missing or unreadable entry keeps its default. */
export function saved<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem('lb.' + key)
    return raw ? JSON.parse(raw) : fallback
  } catch { return fallback }
}

export function keep(key: string, value: unknown) {
  try { localStorage.setItem('lb.' + key, JSON.stringify(value)) } catch {}
}
