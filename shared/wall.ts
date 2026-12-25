// Why an agent left a turn, in words a person can act on. The engine's reason is the tool's own
// error, already cleaned; this decides how to say it, so a refused key does not read as a crash.
const SIGNED_OUT = /not logged in|please run \/login|\/login\b|not signed in|signed out|sign in again|log in again|oauth token (has )?(expired|been revoked)/i
const NOT_INSTALLED = /is not installed on this computer/i

// What the person can do about a stop that is not a bug: open Agents to install, or to sign in again.
export const wallFix = (reason: string): 'install' | 'signin' | null => (NOT_INSTALLED.test(reason) ? 'install' : SIGNED_OUT.test(reason) ? 'signin' : null)

export function wallWhy(from: string, reason: string) {
  if (SIGNED_OUT.test(reason)) return `${from} is signed out. Sign in again in Agents`
  if (/^(is |hit )/.test(reason)) return `${from} ${reason}`
  // Messages that already name the agent, such as "OpenCode is not installed on this computer".
  if (reason.toLowerCase().startsWith(from.toLowerCase())) return reason
  if (/\b40[13]\b|authentication fail|invalid (api )?key|incorrect api key|unauthori[sz]ed|invalid x-api-key/i.test(reason)) {
    return `${from} refused its API key (${reason.match(/\b40[13]\b/)?.[0] ?? 'not accepted'}). Check the key in Agents`
  }
  if (/usage limit|rate limit|limit reached|quota|too many requests|\b429\b/i.test(reason)) return `${from} reached its usage limit`
  if (/already in use|is port \d+ in use|server process exited/i.test(reason)) {
    return `${from} could not start its background service, often because another copy of it is running. Close it and try again`
  }
  return `${from} stopped with an error: ${reason.replace(/^error:\s*/i, '')}`
}

// A connection that dropped: worth a plain second try before anyone else is called.
export const isNetwork = (reason: string) => /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EPIPE|socket hang up|fetch failed|unable to connect|network (error|is unreachable)|connection (was )?(lost|reset|closed|refused)|timed out/i.test(reason)
