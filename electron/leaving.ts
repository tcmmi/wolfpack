// The one place that decides whether Wolfpack may go away when its last window closes. A part that
// needs it to stay (a Mac, the tray the phone page keeps) says so with keep(); nothing else
// decides it.
export class Leaving {
  private keepers: (() => boolean)[] = []
  private over = false

  keep(reason: () => boolean) {
    this.keepers.push(reason)
  }

  stays() {
    return this.keepers.some((k) => { try { return k() } catch { return false } })
  }

  // Everything that asks is over: the person answered, Windows is shutting down, or an update is
  // being installed.
  settle() {
    this.over = true
  }

  get settled() {
    return this.over
  }
}

export const exit = new Leaving()
