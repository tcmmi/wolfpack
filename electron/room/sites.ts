// Where an agent's page in the Wolfpack browser may go without a question. In Auto, browser_open
// asks once per site (engine.gated) and the room remembers the yes; the page's own navigations,
// redirects and links are held to the same memory, or a page could carry the agent on to any
// site with the person's logins (the pages share their session).

export const SEARCH_HOST = 'duckduckgo.com'

const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/

// The host that has to be asked about before the page goes to url, or nothing. yeses: the room's
// memory for this folder. example.com and www.example.com count as one site, so a redirect from
// the one to the other does not ask again; any other subdomain is a site of its own, since it
// can hold other logins (mail.google.com against www.google.com).
export function needsAsking(url: string, yeses: { has(key: string): boolean }) {
  let host: string
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return
    host = u.hostname.toLowerCase()
  } catch { return }
  if (!host || LOCAL.test(host) || host.endsWith('.localhost') || yeses.has('\u0000sites')) return
  const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`
  if (yeses.has(`\u0000site:${host}`) || yeses.has(`\u0000site:${twin}`)) return
  if (host === SEARCH_HOST && yeses.has('\u0000site:a web search')) return
  return host
}
