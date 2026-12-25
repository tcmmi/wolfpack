// The newest of values that come faster than the screen is drawn, handed on once a frame. A hidden
// window draws no frames, so it does no work for them until it is back, and then only for the last.
export function perFrame<T>(apply: (value: T) => void) {
  let next: { value: T } | null = null
  let frame = 0
  const flush = () => {
    frame = 0
    const got = next
    next = null
    if (got) apply(got.value)
  }
  return {
    push(value: T) {
      next = { value }
      if (!frame) frame = requestAnimationFrame(flush)
    },
    cancel() {
      cancelAnimationFrame(frame)
      frame = 0
      next = null
    },
  }
}
