import type { Proof } from './types'

// Agents send whole scripts as one command. This says what such a script really runs, and in one
// line, so the room shows "npm test" and never the forty lines around it. It is for reading and
// for evidence only: what a command may do is decided in electron/policy.ts, on the full text.

// Text a script carries along instead of running it: a file written with a heredoc, a PowerShell
// here-string. The last one may be cut off.
const HEREDOC = /(?<!<)<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?(?:\n[ \t]*\2(?=\s|$|\))|$)/g
const HERESTRING = /@(['"])\r?\n[\s\S]*?(?:\r?\n\1@|$)/g
// A loop over names written out, "for t in unit e2e" or foreach ($t in 'unit','e2e'), runs its
// body once for each.
const SH_LOOP = /\bfor\s+(\w+)\s+in\s+([^;\n]+?)\s*[;\n]\s*do\b([\s\S]*?)(?:[;\n]\s*done\b|$)/g
const PS_LOOP = /\bforeach\s*\(\s*\$(\w+)\s+in\s+@?\(?([^()]+?)\)?\s*\)\s*\{/gi

function unroll(command: string) {
  const each = (all: string, name: string, list: string, body: string) => {
    const items = [...list.matchAll(/'([^']*)'|"([^"]*)"|([^\s,'"]+)/g)].map((m) => m[1] ?? m[2] ?? m[3])
    if (!items.length || items.length > 12 || items.some((x) => /[$*`(){}]/.test(x))) return all
    const used = new RegExp(`\\$(?:${name}\\b|\\{${name}\\})`, 'g')
    return items.map((x) => body.replace(used, () => x)).join('\n')
  }
  const s = command.replace(SH_LOOP, each)
  let out = '', from = 0
  for (const m of s.matchAll(PS_LOOP)) {
    if (m.index < from) continue
    const start = m.index + m[0].length
    let end = start
    for (let open = 1; end < s.length; end++) if (!(open += s[end] === '{' ? 1 : s[end] === '}' ? -1 : 0)) break
    out += `${s.slice(from, m.index)}\n${each(s.slice(m.index, end), m[1], m[2], s.slice(start, end))}\n`
    from = end + 1
  }
  return out + s.slice(from)
}

// piped: fed by the command before it, so it mostly picks from what that one says. or: what runs
// when this one fails, which then decides how the whole thing ends. setup: only prepares. sure: the
// script can only end with exit 0 where this part did.
type Part = { text: string; piped: boolean; or?: boolean; setup?: boolean; sure?: boolean }

// Split where a shell would: a ; or | inside quotes is text, and a # after a space starts a comment.
// The & of &> and >& is part of a redirect.
function split(command: string) {
  const out: (Part & { then: string })[] = []
  let cur = '', quote = '', piped = false
  // then: what joins a part to the next one.
  const end = (then: string) => { out.push({ text: cur.trim(), piped, or: then === '||', then }); cur = ''; piped = then === '|' }
  for (let i = 0; i < command.length; i++) {
    const c = command[i], next = command[i + 1]
    if (quote) {
      if (quote === '"' && ((c === '\\' && (next === '"' || next === '\\')) || (c === '`' && next === '"'))) { cur += c + next; i++; continue }
      if (c === quote) quote = ''
    } else if (c === '\\' && (next === '"' || next === "'")) { cur += c + next; i++; continue }
    else if (c === '"' || c === "'") quote = c
    else if (c === '#' && (!i || /\s/.test(command[i - 1]))) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++
      continue
    } else if (c === '\n' || c === ';' || c === '|' || (c === '&' && next !== '>' && command[i - 1] !== '>' && command[i - 1] !== '<')) {
      if ((c === '|' || c === '&') && next === c) { end(c + c); i++ } else end(c)
      continue
    }
    cur += c
  }
  end('')
  const all = out.filter((s) => s.text)
  // A shell gives back the exit code of the last command it ran, in bash and PowerShell alike: a
  // part passes its own on only where && joins all that follows. Piped into tail, or followed by ;,
  // a new line or ||, it hands over the code of what came after, or leaves it unsaid.
  for (let i = all.length - 1; i >= 0; i--) {
    const { then } = all[i], next = all[i + 1]
    all[i].sure = !next || (then === '&&' && !!next.sure)
  }
  return all
}

// Words as sh reads them, quotes gone. A backslash in a Windows path stays one.
function words(s: string) {
  const out: string[] = []
  for (const m of s.matchAll(/(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^\s'"\\])+/g))
    out.push(m[0].replace(/'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([\s'"\\$;|&()])/g, (_m, a, b, c) => a ?? b?.replace(/\\(["\\$`])/g, '$1') ?? c))
  return out
}

// A shell started with its commands as an argument, the way Codex runs everything on Windows and
// agents reach cmd.exe from PowerShell: what counts is inside.
const SHELL = /^(?:"[^"]*?|'[^']*?|[^\s"']*[\\/])?\b(cmd|(?:ba|z|da|k)?sh|pwsh|powershell)(?:\.exe)?["']?\s/i
function inside(s: string, whole = false) {
  const name = s.match(SHELL)?.[1].toLowerCase()
  if (!name) return null
  const w = words(s)
  const sh = name.endsWith('sh') && name !== 'pwsh'
  const at = w.findIndex((x, i) => i > 0 && (name === 'cmd' ? /^\/[ck]$/i : sh ? /^-[a-z]*c$/ : /^-c(ommand)?$/i).test(x))
  if (at < 1 || !w[at + 1] || (whole && w.length > at + 2)) return null
  return sh ? w[at + 1] : w.slice(at + 1).join(' ')
}

// The script in a command that is nothing but a shell started to run it, else the command itself.
// This is what gets stored, so where anything would be lost it stays as it is.
export const unwrap = (command: string) => (split(command).length === 1 && inside(command.trim(), true)) || command

// Code given to an interpreter on the command line is a program of its own.
const INLINE = /^((?:\S*[\\/])?(?:node|bun|deno|python[\d.]*|ruby|perl|php)(?:\.exe)?(?:\s+-\S+)*?\s+(?:-[a-z]*[cep]|--eval|--print|eval))\s+(?:"[\s\S]*"|'[\s\S]*')/i
const FED = /^((?:\S*[\\/])?(?:node|bun|deno|python[\d.]*|py|ruby|perl|php|(?:ba|z)?sh)(?:\.exe)?)(?:\s+-(?:[a-z]+|X\s+\S+))*(\s+-)?$/i
// Every PowerShell script starts by setting its console up.
const CONSOLE = /^(?:\[Console\]::\w*Encoding|\$(?:OutputEncoding|ErrorActionPreference|ProgressPreference))\s*=/i
// What stands before the command itself, or around it in PowerShell.
const LEAD = /^(?:[({]\s*|\w+=["']?\$\(\s*|env\s+(?:-u\s+\S+\s+|-\S+\s+)+|\w+=(?:"[^"]*"|'[^']*'|[^\s"']*)\s+|(?:time|sudo|nohup|command|exec|nice|env|then|do|else|try)\s+(?=\S)|(?:timeout|gtimeout)\s+(?:-\S+\s+)*[\d.]+[smh]?\s+|(?:if|while|elif)\s+(?![(-])|(?:if|elseif|while)\s*\([^)]*\)\s*\{\s*|(?:else|try|finally|do)\s*\{\s*)/i

export function parts(command: string, depth = 0): Part[] {
  // Out of its wrapping first: a script quoted into one argument is only readable after.
  const plain = unroll((depth < 3 ? unwrap(command) : command).replace(/\r\n/g, '\n').replace(HEREDOC, '$3\n').replace(HERESTRING, "''"))
    .replace(/[\\`]\n\s*/g, ' ')
    // 2>&1 is no second command.
    .replace(/(?<!\d)\d?[<>]&(?:\d+|-)(?=\s|$|[|;&)"'])/g, '')
  return split(plain).flatMap(({ text, piped, or, sure }, i, all) => {
    let s = text
    for (let prev = ''; prev !== s;) { prev = s; s = s.replace(LEAD, '') }
    if (!s || CONSOLE.test(s)) return []
    // "npm test || true" always ends well, whatever the tests said.
    or = or && /^(?:true|:|echo|printf|Write-\w+|exit 0)(?:\s|$)/i.test(all[i + 1]?.text ?? '')
    const inner = depth < 3 && inside(s)
    // A shell started for a script ends with that script's exit code.
    if (inner) return parts(inner, depth + 1).map((p) => ({ ...p, or: p.or || or, sure: p.sure && sure }))
    // An interpreter fed a script, by a heredoc or through a pipe, runs that script.
    const fed = s.match(FED)
    if (fed && (piped || fed[2])) return [{ text: `${fed[1]} …`, piped: false, or, sure }]
    return [{ text: line(s.replace(INLINE, '$1 …')), piped, or, sure, setup: SETUP.test(s) }]
  })
}

// Moving around, setting something and tidying up: never what a script is about.
const SETUP = /^(?:echo|printf|Write-(?:Host|Output|Information)|cd|pushd|popd|export|set|unset|source|\.|true|false|:|mkdir|touch|sleep|wait|exit|return|break|continue|shift|local|declare|trap|done|fi|esac|else|then|do|chmod|Set-Location|Push-Location|Pop-Location|Start-Sleep|New-Item|Out-Null|throw|param|function)(?![\w.\/\\-])|^[\]})]+$|^\$[\w:{}]+(?:\.\w+|\[[^\]]*\])*\s*[-+]?=|^(?:Remove-Item|rm)\b.*\bEnv:|^\w+\(\)|^\w+=(?:"[^"]*"|'[^']*'|[^\s"'])*$|^\.+$|^\$[^\s(]*$|^(["'])(?!.*\.(?:exe|cmd|bat|ps1|sh)\1$).*\1$|^(?:"[^"]*"|'[^']*')\s*(?:-f\b|\+)|^\[/i
// Looking at things, copying them or saying something. It can name a test without running one.
const LOOKS = /^(?:cat|bat|head|tail|less|more|sed|awk|grep|egrep|rg|ag|ls|dir|find|fd|tree|jq|yq|diff|cmp|wc|sort|uniq|cut|tr|tee|xargs|echo|printf|cp|mv|ln|rm|chown|which|where|type|command|env|printenv|pwd|date|stat|file|du|df|git|gh|test|kill|curl|wget|code|open|start|for|foreach|while|case|switch|if|(?:Get|Set|Select|Remove|Copy|Move|Test|Write|Out|Add|Clear|Format|Measure|ForEach|Where|Sort|Group|Compare|ConvertTo|ConvertFrom|Join|Split|Resolve|Start|Stop|Wait)-\w+)(?![\w.\/\\-])/i
// Of those, what takes something away. A short form says so.
const TAKES = /^(?:rm|rmdir|rd|del|mv|kill|pkill|(?:Remove|Move|Stop|Clear)-\w+)(?![\w.\/\\-])|^find\b.*\s-delete\b|^(?:find|xargs)\b.*\s(?:rm|mv)\s/i
// The git command itself, past the options before it: "git stash push" is no push.
const git = (does: string) => new RegExp(`^git(?:\\.exe)?(?:\\s+-[cC]\\s+(?:"[^"]*"|'[^']*'|[^\\s"'])+|\\s+--?[\\w-]+(?:=\\S+)?)*\\s+(?:${does})\\b`, 'i')
const PUSH = git('push'), COMMIT = git('commit'), MOVES = git('commit|push|merge|rebase|tag|reset|checkout|clean|restore|branch\\s+-D')
// Asked about, not run.
const ASKED = /\s--?(?:version|help|dry-run|collect-only|listTests|list)\b/i
// Putting a test runner in place is not running it.
const INSTALLS = /^(?:npm|pnpm|yarn|bun|pip3?|uv|poetry|cargo|gem|brew|apt|apt-get|choco|winget|scoop)(?:\.cmd|\.exe)?\s+(?:i|install|add|remove|uninstall|un|rm|update|upgrade|view|info|search)\b/i

// The commands that settle a claim, by the claim as it is shown. A folder called test or build is
// no test run and no build: "node test/lab/probe.mjs" ran a probe. A script in a test folder counts
// when its own name says it is the tests or runs them.
export const RUNS: Record<string, RegExp> = {
  'the tests pass': /\btests?\b(?![\\/])|\btests?[\\/](?:[\w.-]+[\\/])*(?:(?:run|all|index|main|suite|unit|e2e|integration|smoke)[\w.-]*|test_[\w-]+|[\w-]+_test)\.(?:[cm]?[jt]sx?|py|rb|sh|ps1)\b|\b(unittest|ctest|tox|jest|vitest|mocha|cypress|pytest|rspec|phpunit|ava|tap)\b|cargo test|go test|playwright test/i,
  'the build works': /\bbuild\b(?![\\/])|\btsc\b|\bmake\b|cargo build|go build/i,
  'the types check': /\btsc\b|typecheck|mypy|pyright|vue-tsc/i,
  'lint is clean': /\blint\b|eslint|ruff|flake8|clippy|biome|golangci/i,
  'it is pushed': PUSH,
  'it looks right': /\bscreen(shot|capture)\b|--screenshot|\bplaywright\b.*\bscreenshot\b|\bblender\b.*\s-(f|a|b)\b|\brender\b/i,
  'the Lighthouse score': /lighthouse|lhci/i,
}

export const commits = (command: string) => /\bcommit\b/i.test(command) && parts(command).some((p) => COMMIT.test(p.text))

// The part of a script that settles a claim, as one line, and whether the script's exit code is
// sure to say how that part went. Nothing when no part of it does. A script that runs several is
// only as sure as the least sure of them, unless that one runs again where its code is passed on.
export function evidence(claim: string, command: string): { ran: string; sure: boolean } | undefined {
  const runs = RUNS[claim]
  // Most commands do not even mention it, and a room can hold hundreds.
  if (!(runs === PUSH ? /\bpush\b/i : runs)?.test(command)) return
  const found = parts(command).filter(({ text, or, setup }) => !or && !setup && runs.test(text) && !ASKED.test(text) && !text.startsWith('!') &&
    (runs === PUSH ? !/\s-n\b/.test(text) : !LOOKS.test(text) && !INSTALLS.test(text)))
  const passed = new Set(found.filter((p) => p.sure).map((p) => p.text))
  const open = found.find((p) => !passed.has(p.text))
  const p = open ?? found[0]
  return p && { ran: p.text, sure: !open }
}

// One command as a person would write it: no redirects, no .cmd, no path in front of the program.
const line = (s: string) => s.replace(/\s+/g, ' ')
  .replace(/ \d?&?>>?&?\s*(?:"[^"]*"|'[^']*'|[^\s)}]+)/g, '')
  .replace(/^(["'])(?:[^"']*[\\/])?([^"'\\/]+?)(?:\.cmd|\.exe)?\1(?=\s|$)/i, '$2')
  .replace(/^(?:[^\s"']*[\\/])?([\w.-]+?)(?:\.cmd|\.exe)?(?=\s|$)/i, '$1')
  .replace(/ ?[)}]+$/, (x) => (/[({]/.test(s) ? x : '')).trim()

// What a command does, in one line. A script is told by what it runs; one that only looks around,
// by the first things it looks at.
export function oneLine(command: string, max = 200): string {
  const whole = unwrap(command).trim()
  if (whole.length <= Math.min(80, max) && !whole.includes('\n')) return whole
  const all = parts(command)
  const real = all.filter((p) => (!p.piped || TAKES.test(p.text)) && !p.setup)
  const work = real.filter((p) => !LOOKS.test(p.text) || TAKES.test(p.text) || MOVES.test(p.text))
  const some = work.length ? work : (real.length ? real : all).slice(0, 2)
  const text = [...new Set(some.map((p) => p.text))].filter(Boolean).join('; ') || command.trim().replace(/\s+/g, ' ')
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

// What an evidence line shows: the command that settles the claim, or the reason there is none.
// Lines from before this file held a whole script. Where that script never ran what it was taken
// to prove, there is nothing to show and the line goes.
export function shown(p: Proof): { ran?: string; command?: string; note?: string } | null {
  if (p.text.startsWith('`')) {
    const end = p.text.lastIndexOf('`')
    const command = p.command ?? p.text.slice(1, end)
    const ran = p.ran ?? evidence(p.claim, command)?.ran
    if (p.ok) return ran ? { ran, command } : null
    return { ran: ran ?? oneLine(command), command, note: p.text.slice(end + 1).trim() }
  }
  const look = p.text.match(/^looked at after the last edit: ([\s\S]*)$/)?.[1]
  if (look?.startsWith('`') || (look && p.command)) {
    const command = p.command ?? look.replace(/^`|`$/g, '')
    return { ran: p.ran ?? evidence(p.claim, command)?.ran ?? oneLine(command), command }
  }
  if (look) return { note: looked(look) }
  return { note: p.text.replace(/`/g, '') }
}

// "mcp__wolfpack__expert_look C:\site\index.html" is a look at index.html.
export const looked = (step: string) => {
  const [tool, ...rest] = step.trim().split(' ')
  const what = rest.join(' ').split(/[\\/]/).pop()?.trim()
  return what ? `looked at ${what}` : tool.replace(/^mcp__\w+?__/, '').replace(/_/g, ' ')
}
