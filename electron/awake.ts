// Keeps the computer from sleeping while there is a reason to: the phone page being open, and
// agents at work, until a while after the last turn so a short gap between two does not let it go.
// Windows, a lid or a button can still put it to sleep; this only stops the idle timer.
type Deps = {
  start(): number
  stop(id: number): void
  // The person's switch for the agents' part.
  enabled(): boolean
  // How long after the last turn the agents' part lets go.
  grace?: number
}

export class Awake {
  private held = new Set<string>()
  private working = false
  private blocker: number | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  constructor(private o: Deps) {}

  get on() { return this.blocker !== undefined }

  // Another part's reason, such as the phone page.
  hold(reason: string, on: boolean) {
    if (on) this.held.add(reason)
    else this.held.delete(reason)
    this.apply()
  }

  // Agents at work somewhere. Going quiet is only believed after the grace time.
  work(active: boolean) {
    if (active) {
      clearTimeout(this.timer)
      this.timer = undefined
      this.working = true
    } else if (this.working && !this.timer) {
      this.timer = setTimeout(() => { this.timer = undefined; this.working = false; this.apply() }, this.o.grace ?? 60_000)
      this.timer.unref?.()
    }
    this.apply()
  }

  // The switch was turned.
  refresh() {
    this.apply()
  }

  stop() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.working = false
    this.held.clear()
    this.apply()
  }

  private apply() {
    const want = this.held.size > 0 || (this.working && this.o.enabled())
    if (want && this.blocker === undefined) this.blocker = this.o.start()
    else if (!want && this.blocker !== undefined) {
      this.o.stop(this.blocker)
      this.blocker = undefined
    }
  }
}
