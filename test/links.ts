import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { COUNT, GITHUB, issueUrl, REPO, REPORTS } from '../shared/links'

// Feedback without a service of its own opens as an issue on GitHub, filled into the forms there.
const read = (url: string) => { const u = new URL(url); return { at: u.origin + u.pathname, ...Object.fromEntries(u.searchParams) } as Record<string, string> }
const fields = (form: string) => [...readFileSync(`.github/ISSUE_TEMPLATE/${form}`, 'utf8').matchAll(/^\s+id: (\w+)$/gm)].map((m) => m[1])

test('feedback: a bug fills the bug form, with the version and the system', () => {
  const q = read(issueUrl({ kind: 'bug', text: 'The list jumps\nwhen I scroll & type', context: 'Cannot read x', diagnostics: 'Wolfpack 1.0.0 on win32' }, '1.0.0', 'win32'))
  assert.equal(q.at, `${GITHUB}/issues/new`)
  assert.deepEqual([q.template, q.title, q.version, q.os], ['bug.yml', 'The list jumps', '1.0.0', 'Windows'])
  assert.equal(q.what, 'The list jumps\nwhen I scroll & type\n\nWhat the app showed:\nCannot read x\n\nSystem details:\nWolfpack 1.0.0 on win32')
  // GitHub drops what it finds no field for, without a word.
  for (const id of ['what', 'version', 'os']) assert.ok(fields('bug.yml').includes(id), `${id} is a field of the form`)
  assert.ok(readFileSync('.github/ISSUE_TEMPLATE/bug.yml', 'utf8').includes('options: [macOS, Windows, Linux]'))
})

test('feedback: an idea or a question goes into the other form, and an address to reply to never travels', () => {
  const idea = issueUrl({ kind: 'idea', text: 'A sound at the end', contact: 'sam@example.org' }, '1.0.0', 'linux')
  assert.deepEqual([read(idea).template, read(idea).idea], ['idea.yml', 'A sound at the end'])
  assert.ok(fields('idea.yml').includes('idea'))
  assert.ok(!decodeURIComponent(idea).includes('sam@example.org'), 'an issue is public')
  assert.equal(read(issueUrl({ kind: 'question', text: 'Where are my rooms?' }, '1.0.0', 'darwin')).title, 'Question: Where are my rooms?')
})

test('feedback: a long one is cut to what GitHub takes in an address', () => {
  for (const text of ['a'.repeat(20000), 'ü'.repeat(8000), '🐺'.repeat(4000)]) {
    const url = issueUrl({ kind: 'bug', text, diagnostics: 'd'.repeat(6000) }, '1.0.0', 'win32')
    assert.ok(url.length <= 7500 && url.length > 6000, `${url.length} characters`)
    assert.doesNotThrow(() => new URL(url))
  }
})

test('addresses: updates, the source and the manifest name one repository, and nothing goes anywhere that is not set up', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.deepEqual([`${pkg.build.publish[0].owner}/${pkg.build.publish[0].repo}`, pkg.repository], [REPO, `github:${REPO}`])
  for (const url of [REPORTS, COUNT]) assert.ok(url === '' || url.startsWith('https://'))
  const readme = readFileSync('README.md', 'utf8')
  assert.equal(/does not count you/.test(readme), COUNT === '', 'the README says whether installs are counted')
})
