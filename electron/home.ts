import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { FORMER, NAME } from '../shared/former'

// The folder with the rooms, logins and keys. Whoever used the app under its old name keeps theirs
// where it is: accounts are saved by their full path, two copies of a login sign each other out,
// and this way the old app still opens the same rooms.
export function homeFolder(appData: string, there: (path: string) => boolean = existsSync) {
  const own = join(appData, NAME), former = join(appData, FORMER)
  return there(join(former, 'data')) && !there(join(own, 'data')) ? former : own
}

// On a Mac and on Linux the key that opens the saved API keys lies in the system's keychain under
// the app's name, as it is while the app starts. What the old app sealed opens only under its name,
// so in its folder Wolfpack starts with that and takes its own once it is ready.
export const keyName = (data: string, platform: string = process.platform) => (platform !== 'win32' && basename(data) === FORMER ? FORMER : NAME)

// Only one app may have the folder open. Wolfpack leaves its name in it, so the next one to start
// can tell a second Wolfpack, which only brings the first forward, from the old app, which would.
const file = (data: string) => join(data, 'open.json')
export const hold = (data: string) => { try { writeFileSync(file(data), JSON.stringify({ app: NAME, pid: process.pid })) } catch {} }

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }
export function heldByFormer(data: string, running = alive) {
  if (basename(data) !== FORMER) return false
  try { return !running(JSON.parse(readFileSync(file(data), 'utf8')).pid) } catch { return true }
}
