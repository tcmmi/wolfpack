import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SEARCH_HOST, needsAsking } from '../electron/room/sites'

// What browser_open remembers in Auto: one key per site, or one for every site (engine.gated).
const site = (h: string) => `\u0000site:${h}`
const memory = (...keys: string[]) => new Set(keys)

test('sites: an agent page may go to a site the room has said yes to, and to nothing else', () => {
  const yes = memory(site('example.com'))
  assert.equal(needsAsking('https://example.com/pricing?a=1', yes), undefined)
  assert.equal(needsAsking('http://EXAMPLE.com', yes), undefined)
  assert.equal(needsAsking('https://mail.google.com/mail', yes), 'mail.google.com')
  assert.equal(needsAsking('https://example.com.evil.test/', yes), 'example.com.evil.test')
  assert.equal(needsAsking('https://evil-example.com/', yes), 'evil-example.com')
  assert.equal(needsAsking('https://github.com/settings', memory()), 'github.com')
})

test('sites: example.com and www.example.com are one site, other subdomains are not', () => {
  assert.equal(needsAsking('https://www.example.com/', memory(site('example.com'))), undefined)
  assert.equal(needsAsking('https://example.com/', memory(site('www.example.com'))), undefined)
  assert.equal(needsAsking('https://api.example.com/', memory(site('example.com'))), 'api.example.com')
  assert.equal(needsAsking('https://example.com/', memory(site('api.example.com'))), 'example.com')
  assert.equal(needsAsking('https://www.www.example.com/', memory(site('example.com'))), 'www.www.example.com')
})

test('sites: this computer is never asked about, Always covers every site', () => {
  for (const u of ['http://localhost:3000/x', 'http://127.0.0.1:5173', 'http://[::1]:8080/', 'http://app.localhost/', 'http://0.0.0.0:4000']) assert.equal(needsAsking(u, memory()), undefined, u)
  assert.equal(needsAsking('https://anything.test/', memory('\u0000sites')), undefined)
})

test('sites: a yes for a web search covers the search page itself and no result', () => {
  const yes = memory(site('a web search'))
  assert.equal(needsAsking(`https://${SEARCH_HOST}/?q=cats`, yes), undefined)
  assert.equal(needsAsking('https://cats.example/', yes), 'cats.example')
  assert.equal(needsAsking(`https://${SEARCH_HOST}/?q=cats`, memory()), SEARCH_HOST)
})

test('sites: an address that is not a web address is left to the browser\'s own rules', () => {
  assert.equal(needsAsking('about:blank', memory()), undefined)
  assert.equal(needsAsking('file:///C:/secret.txt', memory()), undefined)
  assert.equal(needsAsking('not a url', memory()), undefined)
})
