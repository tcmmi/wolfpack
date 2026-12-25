// Deleting a room is undone for a few seconds: the room leaves the list at once and goes for real
// only after that, or when the app closes. Nothing is written about it until then, so a crash in
// between leaves the room where it was.
export const UNDO_MS = 6500

type Waiting = { timer: ReturnType<typeof setTimeout>; run: () => Promise<unknown> | unknown }

export class Farewell {
  private waiting = new Map<string, Waiting>()
  constructor(private o: { hide(id: string): void; show(id: string): void; log(e: Error): void; after?: number }) {}

  get size() { return this.waiting.size }

  later(id: string, run: Waiting['run']) {
    if (this.waiting.has(id)) return
    this.o.hide(id)
    const timer = setTimeout(() => void this.finish(id), this.o.after ?? UNDO_MS)
    timer.unref?.()
    this.waiting.set(id, { timer, run })
  }

  // False when it was too late: the room is already gone.
  undo(id: string) {
    const w = this.waiting.get(id)
    if (!w) return false
    clearTimeout(w.timer)
    this.waiting.delete(id)
    this.o.show(id)
    return true
  }

  // A deletion that fails brings the room back, so nobody believes it is gone while it is not.
  private async finish(id: string) {
    const w = this.waiting.get(id)
    if (!w) return
    clearTimeout(w.timer)
    this.waiting.delete(id)
    try { await w.run() } catch (e) {
      this.o.show(id)
      this.o.log(e instanceof Error ? e : new Error(String(e)))
    }
  }

  async finishAll() {
    await Promise.all([...this.waiting.keys()].map((id) => this.finish(id)))
  }
}
