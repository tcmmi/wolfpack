import { useEffect, useState } from 'react'

// The time now, again and again while it is asked for, and not while the window is hidden: a room
// left open behind other windows wakes nothing. Back in sight it is right at once. from: the steps
// fall on whole `every`s after it, so a count of seconds since then changes once a second, on time.
export function useNow(every: number, on = true, from?: number) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!on) return
    let t: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      clearTimeout(t)
      if (document.hidden) return
      const n = Date.now()
      setNow(n)
      t = setTimeout(tick, from === undefined ? every : every - (((n - from) % every) + every) % every + 4)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', tick) }
  }, [every, on, from])
  return now
}
