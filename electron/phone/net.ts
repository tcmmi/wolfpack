import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { Way } from '../../shared/phone'
import { which } from '../system'

// Where a phone can reach this computer, and who may knock at all.
export type Address = { address: string; name: string }

// Networks that only exist inside this computer. A phone cannot get there.
const INSIDE = /vethernet|hyper-v|\bwsl|virtualbox|vmware|vmnet|docker|podman|loopback|bluetooth|npcap|tailscale|^(br-|veth|virbr|utun|awdl|llw|bridge|tun|tap|zt)/i
const USUAL = /wi-?fi|wlan|ethernet|^en\d|^eth|^wl/i

const parts = (a: string) => a.split('.').map(Number)
export const atHome = (a: string) => {
  if (!isIPv4(a)) return false
  const [x, y] = parts(a)
  return x === 10 || (x === 172 && y >= 16 && y < 32) || (x === 192 && y === 168)
}
// Tailscale gives every device in a person's own network an address in 100.64.0.0/10.
export const onTail = (a: string) => isIPv4(a) && parts(a)[0] === 100 && parts(a)[1] >= 64 && parts(a)[1] < 128
const own = (a: string) => a.startsWith('127.')

// A router that hands a port on from the internet, or a second network card, must not make the
// page public: each way only answers callers of its own kind.
export const near = (way: Way['id'], from: string) => own(from) || (way === 'home' ? atHome(from) : onTail(from))

// The addresses on real network cards, the likeliest first: one at home before a company's or a
// VPN's, a card with a usual name before one without.
export function homes(all = networkInterfaces()): Address[] {
  const out: (Address & { rank: number })[] = []
  for (const [name, list] of Object.entries(all)) {
    if (INSIDE.test(name)) continue
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || !atHome(a.address)) continue
      const x = parts(a.address)[0]
      out.push({ address: a.address, name, rank: (x === 192 ? 0 : x === 10 ? 1 : 2) + (USUAL.test(name) ? 0 : 3) })
    }
  }
  return out.sort((a, b) => a.rank - b.rank).map(({ address, name }) => ({ address, name }))
}

const ask = (file: string, args: string[], ms: number, extra: Record<string, string> = {}) => new Promise<string>((ok, no) => {
  execFile(file, args, { timeout: ms, windowsHide: true, maxBuffer: 8 * 2 ** 20, env: { ...process.env, ...extra } }, (e, out) => (e ? no(e) : ok(String(out))))
})

export type Tail = { state: 'missing' | 'off' | 'on'; address?: string }

// Whether Tailscale runs here and what this computer is called in it. Only looked at, never set up
// or switched on from here.
export async function tailscale(find: () => Promise<string | null | undefined> = where): Promise<Tail> {
  const bin = await find().catch(() => null)
  if (!bin) return { state: 'missing' }
  try {
    const s = JSON.parse(await ask(bin, ['status', '--json', '--peers=false'], 3000)) as { BackendState?: string; Self?: { TailscaleIPs?: string[] } }
    const address = s.Self?.TailscaleIPs?.find(onTail)
    return s.BackendState === 'Running' && address ? { state: 'on', address } : { state: 'off' }
  } catch { return { state: 'off' } }
}
async function where() {
  const usual = process.platform === 'win32' ? [`${process.env.ProgramFiles ?? 'C:\\Program Files'}\\Tailscale\\tailscale.exe`]
    : process.platform === 'darwin' ? ['/Applications/Tailscale.app/Contents/MacOS/Tailscale'] : []
  return usual.find((p) => existsSync(p)) ?? await which('tailscale')
}

// Windows asks once whether a program may be reached from the network. A no there stays as a rule
// that blocks it, and nothing asks again, so the page can say what is wrong.
export async function blocked(program = process.execPath): Promise<boolean> {
  if (process.platform !== 'win32') return false
  const look = 'Get-NetFirewallApplicationFilter -Program $env:LB_PROGRAM -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Enabled -eq "True" -and $_.Direction -eq "Inbound" -and $_.Action -eq "Block" } | Select-Object -First 1 -ExpandProperty Name'
  try { return !!(await ask('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', look], 20e3, { LB_PROGRAM: program })).trim() } catch { return false }
}
