import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Page } from './server'

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
}

// The web app manifest: what a phone needs to keep the page as an app on its home screen. The icons
// are the ones the page names (their file names carry a hash), so it is made here, not written down.
// They fill their square, so a phone may cut any shape out of them.
function manifest(page: string, files: Page): Buffer {
  const icons = [...page.matchAll(/<link\b[^>]*>/g)].flatMap(([tag]) => {
    const name = /\brel="icon"/.test(tag) ? /\bhref="(?:[^"]*\/)?([\w.-]+\.png)"/.exec(tag)?.[1] : undefined
    const sizes = /\bsizes="(\d+x\d+)"/.exec(tag)?.[1]
    return name && sizes && files.has(`/assets/${name}`) ? [{ src: `/assets/${name}`, sizes, type: 'image/png', purpose: 'any maskable' }] : []
  })
  return Buffer.from(JSON.stringify({ name: 'Wolfpack', short_name: 'Wolfpack', description: 'Your rooms and agents, from your phone.', start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait', background_color: '#111216', theme_color: '#111216', icons }))
}

// The page a phone gets, and of the app's own files only those it names, followed from one to the
// next. They are read once and handed out from memory, so no request ever becomes a path.
export function pageFiles(dir: string): Page {
  const out: Page = new Map()
  const read = (name: string) => { try { return readFileSync(join(dir, name)) } catch { return null } }
  const html = read('phone.html')
  if (!html) return out
  const there = new Set((() => { try { return readdirSync(join(dir, 'assets')) } catch { return [] } })())
  const add = (path: string, type: string, body: Buffer) => { out.set(path, { type, body, ...(/^(text|image\/svg|application)/.test(type) && body.length > 1400 ? { gz: gzipSync(body) } : {}) }) }
  const follow = (text: string) => {
    for (const [name] of text.matchAll(/[\w.-]+\.(?:js|css|woff2?|png|svg|webmanifest)\b/g)) {
      const path = `/assets/${name}`, body = there.has(name) && !out.has(path) ? read(join('assets', name)) : null
      if (!body) continue
      add(path, TYPES[extname(name)], body)
      if (/\.(js|css|webmanifest)$/.test(name)) follow(body.toString('utf8'))
    }
  }
  add('/phone.html', 'text/html; charset=utf-8', html)
  follow(html.toString('utf8'))
  const page = html.toString('utf8')
  if (/rel="manifest"/.test(page)) add('/manifest.webmanifest', TYPES['.webmanifest'], manifest(page, out))
  return out
}
