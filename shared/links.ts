import type { Report } from './types'

// Everything of Wolfpack's that lives outside the app. A service left empty does not exist yet,
// and whatever would need it stays out of the app.

// The source, the installers and notices.json.
export const REPO = 'tcmmi/wolfpack'
export const GITHUB = `https://github.com/${REPO}`
// What a shared card, an exported room and a post link to.
export const SITE = GITHUB
// Takes feedback. Without it, feedback opens as an issue on GitHub, which the person posts.
export const REPORTS: string = ''
// Counts installs (stats/). The README says that nothing is counted, so it changes along with this.
export const COUNT: string = ''

// A report as a new issue on GitHub, filled into its forms (.github/ISSUE_TEMPLATE) for the person
// to read and post. It is public, so how to reach them stays out. GitHub refuses an address over
// 8 KB, so what does not fit is cut from the end.
export function issueUrl(r: Report, version: string, platform: string) {
  const title = `${r.kind === 'question' ? 'Question: ' : ''}${r.text.split('\n')[0]}`.trim().slice(0, 80)
  const said = [r.text, r.context && `What the app showed:\n${r.context}`, r.diagnostics && `System details:\n${r.diagnostics}`].filter(Boolean).join('\n\n')
  const os = { darwin: 'macOS', win32: 'Windows' }[platform] ?? 'Linux'
  const at = (text: string) => `${GITHUB}/issues/new?${new URLSearchParams(r.kind === 'bug' ? { template: 'bug.yml', title, what: text, version, os } : { template: 'idea.yml', title, idea: text })}`
  let end = said.length
  while (at(said.slice(0, end)).length > 7500) end = Math.floor(end * 0.9)
  return at(said.slice(0, end))
}
