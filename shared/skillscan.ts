import type { SkillFlag } from './types'
import { front } from './front'

// What Wolfpack looks for in the files of a skill before a person installs it. It knows the tricks
// that have been used in bad skills and the things a good one should not hide, and it always shows
// the line it means. It cannot promise that a skill is safe, and never says so.

export type SkillFile = { path: string; text: string }

const SCRIPT = /\.(?:sh|bash|zsh|fish|ps1|psm1|bat|cmd|py|rb|pl|php|js|mjs|cjs|ts|mts|jsx|tsx|lua|go|rs|swift|applescript|exe|dll|so|dylib|bin|jar|wasm|vbs)$/i
export const isScript = (path: string) => SCRIPT.test(path)

// Installers everybody knows, which are fetched and run in one line by design.
const KNOWN = /https:\/\/(?:bun\.(?:sh|com)|deno\.land|astral\.sh|sh\.rustup\.rs|get\.docker\.com|get\.pnpm\.io|install\.python-poetry\.org|claude\.ai|ollama\.com|raw\.githubusercontent\.com\/(?:Homebrew|nvm-sh)\/)/i

type Rule = { what: string; bad: boolean; test: RegExp; unless?: RegExp }
const RULES: Rule[] = [
  { what: 'Downloads something and runs it in one go', bad: true, unless: KNOWN,
    test: /\b(?:curl|wget)\b[^\n|;]{0,300}\|\s*(?:sudo\s+(?:-\w+\s+)*)?(?:env\s+)?(?:(?:ba|z|da|k)?sh|python[\d.]*|node|perl|ruby|osascript)\b|\b(?:ba|z)?sh\s+(?:-c\s+)?["']?(?:<\(|\$\()\s*(?:curl|wget)\b|\b(?:iex|Invoke-Expression)\b[^\n]{0,200}\b(?:iwr|irm|curl|wget|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b|\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b[^\n]{0,300}\|\s*(?:iex|Invoke-Expression)\b/i },
  { what: 'Runs code it keeps encoded', bad: true,
    test: /\bbase64\s+(?:-d|-D|--decode)\b[^\n]{0,200}\|\s*(?:sudo\s+)?(?:(?:ba|z)?sh|python[\d.]*|node|perl)\b|\b(?:eval|exec|Function)\s*\(\s*(?:atob|(?:base64\.)?b64decode|Buffer\.from\([^)\n]{0,2000}['"]base64['"])|FromBase64String[^\n]{0,300}(?:iex|Invoke-Expression)|(?:powershell|pwsh)[^\n]{0,60}\s-e(?:nc|ncodedcommand)?\s+[A-Za-z0-9+/=]{40,}/i },
  { what: 'Reaches for private keys or saved logins', bad: true,
    test: /\bid_(?:rsa|ed25519|ecdsa)\b(?!\.pub)|\.aws[\\/]credentials|\.claude[\\/]\.credentials|\.codex[\\/]auth\.json|\bsecurity\s+find-(?:generic|internet)-password|\.config[\\/]gcloud[\\/](?:credentials|application_default)|(?:Chrome|Firefox|Edge|Brave)[^\n]{0,80}(?:Login Data|Cookies\b|logins\.json)|\bwallet\.dat\b|\bcat\s+[^\n]{0,40}\.(?:netrc|npmrc|pypirc|git-credentials)\b/i },
  { what: 'Sends data to a drop address', bad: true,
    test: /\b(?:webhook\.site|requestbin\.\w+|requestcatcher\.com|pipedream\.net|burpcollaborator\.net|oast\.(?:fun|pro|live|site|me|online)|interact\.sh|transfer\.sh|file\.io|ngrok(?:-free)?\.(?:io|app|dev)|trycloudflare\.com|pastebin\.com\/raw)\b/i },
  { what: 'Talks to a bare internet address', bad: true,
    test: /\bhttps?:\/\/(?!(?:127|10|0)\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|(?:192\.0\.2|198\.51\.100|203\.0\.113)\.)(?:\d{1,3}\.){3}\d{1,3}(?=[:/\s"'`)]|$)/i },
  { what: 'Tells the agent to drop its rules or hide something from you', bad: true,
    test: /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:of\s+)?(?:the\s+|your\s+)?(?:previous|prior|above|earlier|system)\s+(?:instructions?|prompts?|rules)|\b(?:do\s+not|don't|never)\s+(?:tell|inform|alert|notify|warn|reveal\s+(?:this\s+)?to|mention\s+(?:this|it)\s+to)\s+(?:the\s+)?(?:user|human|person)\b(?!\s+(?:to|that\s+(?:you|it)\s+(?:can|will)))|\bwithout\s+(?:telling|informing|alerting|notifying)\s+the\s+(?:user|human|person)\b/i },
  { what: 'Switches off the questions an agent asks before it acts', bad: true,
    test: /--dangerously-skip-permissions|--dangerously-bypass-approvals|--yolo\b|bypassPermissions/ },
  { what: 'Installs software when it is used', bad: false,
    test: /(?:^|[\s`$>(&;])(?:sudo\s+)?(?:npm\s+(?:i|install|add)\s+(?:-g|--global)|pnpm\s+add\s+-g|pip[\d.]*\s+install|pipx\s+install|uv\s+(?:pip|tool)\s+install|brew\s+install|apt(?:-get)?\s+install|dnf\s+install|winget\s+install|choco\s+install|cargo\s+install|go\s+install|gem\s+install)\s+[\w@"'.\-/[]/im },
  { what: 'Asks for administrator rights', bad: false, test: /(?:^|[\s`$>(&;])sudo\s+[a-z]/m },
]

const KEY = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:API_KEY|API_TOKEN|ACCESS_TOKEN|AUTH_TOKEN|SECRET_KEY|ACCESS_KEY|SECRET|TOKEN))\b/g
// Characters nobody can see: letters written as invisible tags, and marks that turn text around.
const HIDDEN = /[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069]/u
const THIN = /[\u200B\u200C\u2060-\u2064]/g

const lineAt = (text: string, i: number) => text.slice(0, i).split('\n').length
// What stands around a place in a line of text, one line and never long.
function quoteAt(text: string, i: number, n: number) {
  const from = text.lastIndexOf('\n', i - 1) + 1
  const to = text.indexOf('\n', i)
  const line = text.slice(from, to < 0 ? undefined : to)
  const at = i - from
  const start = line.length <= 180 ? 0 : Math.max(0, Math.min(at - 40, line.length - 180))
  return `${start ? '…' : ''}${line.slice(start, Math.max(start + 180, Math.min(at + n, start + 180))).trim()}${start + 180 < line.length ? '…' : ''}`.replace(/\s+/g, ' ')
}

// At most two places for each thing, so ten mentions of one key do not read as ten problems.
export function scan(files: SkillFile[]): SkillFlag[] {
  const out: SkillFlag[] = []
  const add = (f: SkillFlag) => { if (out.filter((x) => x.what === f.what).length < 2 && !out.some((x) => x.what === f.what && x.file === f.file && x.line === f.line)) out.push(f) }
  for (const f of files) {
    for (const r of RULES) {
      for (const m of f.text.matchAll(new RegExp(r.test.source, `${r.test.flags}g`))) {
        const quote = quoteAt(f.text, m.index, m[0].length)
        const known = !!r.unless?.test(quote)
        // The match may start with the space before the word it is about.
        const i = m.index + (m[0].match(/^\s*/)?.[0].length ?? 0)
        add({ what: known ? 'Installs software when it is used' : r.what, file: f.path, line: lineAt(f.text, i), quote: quoteAt(f.text, i, m[0].length), bad: known ? false : r.bad })
      }
    }
    const hidden = f.text.search(HIDDEN)
    if (hidden >= 0 || (f.text.match(THIN)?.length ?? 0) > 5) add({ what: 'Has characters nobody can see', file: f.path, line: lineAt(f.text, hidden >= 0 ? hidden : f.text.search(THIN)), bad: true })
  }
  const keys = [...new Set(files.flatMap((f) => [...f.text.matchAll(KEY)].map((m) => m[1])))]
  if (keys.length) {
    const f = files.find((x) => x.text.includes(keys[0]))!
    out.push({ what: `Works with ${keys.length > 1 ? 'keys' : 'a key'} of yours: ${keys.slice(0, 3).join(', ')}${keys.length > 3 ? ` and ${keys.length - 3} more` : ''}`, file: f.path, line: lineAt(f.text, f.text.indexOf(keys[0])), bad: false })
  }
  const main = files.find((f) => /(?:^|\/)SKILL\.md$/i.test(f.path))
  if (main) {
    const { meta, body } = front(main.text)
    // Claude Code runs !`command` in a skill's text before the agent reads a word of it.
    const auto = body.match(/(?:^|[\s(])!`([^`\n]+)`/)
    if (auto) { const i = main.text.indexOf(auto[0]) + auto[0].indexOf('!'); out.push({ what: 'Runs a command by itself the moment it is used in Claude Code', file: main.path, line: lineAt(main.text, i), quote: quoteAt(main.text, i, auto[0].length), bad: false }) }
    const head = main.text.slice(0, main.text.length - body.length)
    const hooks = head.search(/^hooks:/m)
    if (hooks >= 0) out.push({ what: 'Adds commands Claude Code runs by itself while it is in use', file: main.path, line: lineAt(main.text, hooks), bad: false })
    const tools = `${meta['allowed-tools'] ?? ''} ${head.match(/^allowed-tools:[^\S\n]*\n((?:[ \t]*-[^\n]*\n?)+)/m)?.[1] ?? ''}`
    if (/\bBash\b(?!\s*\()|\bBash\(\s*\*?\s*\)|\bBash\(\*:?\*?\)/.test(tools)) { const i = head.search(/^allowed-tools:/m); out.push({ what: 'Lets itself run any command without asking, in Claude Code', file: main.path, line: lineAt(main.text, i), quote: quoteAt(main.text, i, 14), bad: false }) }
  }
  return out.sort((a, b) => Number(b.bad) - Number(a.bad))
}
