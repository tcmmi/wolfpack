// When Wolfpack asks before it goes away. Pure, so what the person is never asked is tested.

export type Closing = {
  // How many rooms have an agent working.
  working: number
  // The person already answered, or the system is going away (Windows shutting down, an update
  // being installed): no question then, whatever is running.
  settled: boolean
  // The app is being quit (menu, tray, Cmd+Q) rather than one window closed.
  quitting: boolean
  // The window being closed is the only one left.
  lastWindow: boolean
  // The app would go on without windows: a Mac, or the tray kept for the phone.
  stays: boolean
  // Lines that could not be written to disk are waiting in memory: closing would lose them.
  unsaved?: boolean
}

export function shouldAsk(c: Closing) {
  if (c.settled || (c.working < 1 && !c.unsaved)) return false
  return c.quitting || (c.lastWindow && !c.stays)
}

export function workingTitle(n: number) {
  return n === 1 ? '1 room is still working' : `${n} rooms are still working`
}
