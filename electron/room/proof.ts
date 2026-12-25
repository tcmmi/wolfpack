import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { commits, evidence } from '../../shared/command'
import { FORMER_DRAWER } from '../../shared/former'
import type { Event, Proof } from '../../shared/types'

// A claim is settled by a command that exited 0 after the last edit, or for looks by an image
// of the work made after the last edit: a screenshot, a render, or the agent opening one. A push
// is settled by one after the last commit, or by git itself saying nothing is left to push.
type Claim = { id: string; label: string; said: RegExp; looked?: boolean }

// What an agent says against what actually ran. A claim counts as proved only when a matching
// command exited 0 after the last file edit in the room. Which commands match is in
// shared/command.ts: only one that ran counts, never one a script merely mentions, and its exit 0
// only where the shell passed its code on rather than that of tail it was piped into.
export const CLAIMS: Claim[] = [
  { id: 'tests', label: 'the tests pass', said: /\b(all\s+)?(the\s+)?(unit\s+|e2e\s+)?tests?\b[^.\n]{0,40}\b(pass(es|ed|ing)?|green|succeed(s|ed)?)\b|\b\d+\s+(tests?\s+)?passed\b/i },
  { id: 'build', label: 'the build works', said: /\bbuild(s|ing)?\b[^.\n]{0,30}\b(pass(es|ed)?|succeed(s|ed)?|works|is clean|green|fine)\b|\bbuilds\s+(cleanly|fine)\b/i },
  { id: 'types', label: 'the types check', said: /\b(type ?check(s|ing)?|types?)\b[^.\n]{0,30}\b(pass(es)?|clean|no errors)\b/i },
  { id: 'lint', label: 'lint is clean', said: /\blint(s|ing|er)?\b[^.\n]{0,30}\b(pass(es)?|clean|no (errors|warnings))\b/i },
  { id: 'pushed', label: 'it is pushed', said: /\bpushed\b(?![^.\n]{0,20}\b(yet|later|soon)\b)(?=\s*(?:[.!,;:)]|$|(?:and|it|them|everything|all|both)\b|(?:to|on) (?:the |your |my )?(?:\S+\/\S+|(?:\w+ )?(?:x|origin|upstream|remote|github|gitlab|bitbucket|main|master|develop|staging|production|branch|repo|repository|fork)\b)|(?:the|my|this|that|your|a|\d+|two|three) (?:\w+ ){0,2}(?:branch|commits?|changes?|fix(?:es)?|tags?|release|code|repo|update|version)\b|origin\b|upstream\b))|\bis (now )?(on|up on) (github|gitlab|the remote)\b/i },
  { id: 'looks', label: 'it looks right', looked: true, said: /\b(the|this|my)\s+(page|site|website|design|layout|ui|screen|hero|header|footer|landing page|poster|logo|icon|banner|graphic|render|model|scene|deck|slides?)\s+(now\s+)?(looks|is looking)\s+(good|great|right|clean|polished|correct|sharp|perfect|professional|consistent)\b|\bpixel[- ]perfect\b|\bvisually (checked|verified|correct)\b/i },
  { id: 'lighthouse', label: 'the Lighthouse score', said: /\blighthouse\b[^.\n]{0,40}\b(\d{2,3}|perfect|green|pass(es)?)\b/i },
]

type Step = { seq: number; command?: string; exit?: number | null; edit?: boolean; prose?: boolean; look?: string }

// Tools that produce or open an image of the work: Wolfpack's own look and screenshot tools,
// a render, or reading a picture file.
const LOOK_TOOL = /expert_look|screenshot|render/i
const IMAGE = /\.(png|jpe?g|webp|gif|avif)\b/i
// Notes and pictures do not change what a test or a build would say, so touching one after a run
// leaves the run standing.
const PROSE = /\.(md|mdx|txt|rst|adoc|png|jpe?g|webp|gif|avif|pdf)$/i

// Nor does an agent's own scratch, in a tool's folder or the temp folder: no test or build reads
// it. A room that is itself inside such a folder, a worktree say, still counts its own files.
const OWN = new RegExp(`(^|[\\\\/])\\.(wt|wolfpack|${FORMER_DRAWER.slice(1)}|claude|codex|agents)[\\\\/]`, 'i')
function scratch(path: string, root: string) {
  if (!path || !root) return false
  const full = resolve(root, path)
  const within = (dir: string) => { const r = relative(dir, full); return r.startsWith('..') || isAbsolute(r) ? '' : r }
  const inside = within(root)
  return inside ? OWN.test(inside) : OWN.test(full) || !!within(tmpdir())
}

export function history(events: Event[], root = '') {
  const steps: Step[] = []
  let seq = 0
  for (const e of events) {
    if (e.kind === 'run') steps.push({ seq: seq++, command: e.command, exit: e.how === 'stopped' ? null : e.code })
    if (e.kind === 'say' || e.kind === 'hands') {
      for (const a of e.acts) {
        if (a.t === 'cmd') steps.push({ seq: seq++, command: a.command, exit: a.exit })
        if (a.t === 'edit' && !scratch(a.path, root)) steps.push({ seq: seq++, edit: true, prose: PROSE.test(a.path) })
        if (a.t === 'tool' && a.ok !== false && (LOOK_TOOL.test(a.name) || (/^(read|view|image)/i.test(a.name.replace(/^mcp__\w+__/, '')) && IMAGE.test(a.detail)))) steps.push({ seq: seq++, look: `${a.name} ${a.detail}`.trim() })
      }
    }
  }
  return steps
}

// "I couldn't get the tests to pass", "haven't pushed yet" and "nothing was pushed" are not claims.
const DENIED = /(\bnot|n['’]t|\bnever|\bwithout|\bcould not|\bcannot|\bunable|\bfail(s|ed)? to|\byet to|\bno longer)\b[^.\n]{0,40}$|\b(nothing|none|no \w+)\s+((of (it|them|this|that)|was|were|is|are|has|have|been|got|gets|ever)\s+){0,3}$/i
// Nor is what would have to be true, or is still to come: "if the tests pass", "I'll make sure the
// build works". A comma ends it, so "after the fix, all tests pass" is one.
const OPEN = /\b(if|whether|once|when|until|unless|before|after|so that|make sure|making sure|ensure|see that|should|will|would|must|let['’]?s|want|wants|need|needs)\b[^.\n;,]{0,40}$/i
const HOPED = /\b(will|would|should|must|might|may|could|needs? to|ha(s|ve) to)\b|(?<!continues? )\bto (pass|succeed|work)\b/i

// What the agent says itself: code, quoted lines and words in quotation marks are someone else's,
// or an example.
const spoken = (t: string) => t.replace(/(```|~~~)[\s\S]*?(\1|$)/g, ' ').replace(/`[^`\n]*`/g, 'x').replace(/^\s*>.*$/gm, ' ').replace(/["“][^"”\n]{0,240}["”]/g, ' ')

// Every place a claim's words appear is read, and the first one that is a claim counts.
function claimed(text: string, c: Claim) {
  for (const m of text.matchAll(new RegExp(c.said.source, 'gi'))) {
    const before = text.slice(Math.max(0, m.index - 80), m.index)
    if (DENIED.test(before) || OPEN.test(before) || HOPED.test(m[0])) continue
    // An agent asking is not telling: "Are the tests passing?"
    if (/^[^.!\n]{0,60}\?/.test(text.slice(m.index + m[0].length))) continue
    return true
  }
  return false
}

// looks is on in Expert rooms where the agent could make an image; elsewhere that claim is not read.
// root is the room's folder: what was written outside the project is told apart by it.
export function check(text: string, events: Event[], looks = false, root = ''): Proof[] {
  const steps = history(events, root)
  const lastEdit = steps.filter((s) => s.edit).pop()?.seq ?? -1
  const lastCode = steps.filter((s) => s.edit && !s.prose).pop()?.seq ?? -1
  const lastCommit = steps.filter((s) => s.command && s.exit === 0 && commits(s.command)).pop()?.seq ?? -1
  const words = spoken(text)
  const out: Proof[] = []
  for (const c of CLAIMS) {
    if (c.looked && !looks) continue
    if (!claimed(words, c)) continue
    if (c.looked) {
      const looks = steps.filter((s) => s.look || (s.command && s.exit === 0 && evidence(c.label, s.command)?.sure))
      const seen = looks.filter((s) => s.seq > lastEdit).pop()
      if (seen) {
        const ran = seen.command && evidence(c.label, seen.command)?.ran
        out.push({ claim: c.label, ok: true, text: `looked at after the last edit: ${(seen.look ?? `\`${ran}\``).slice(0, 120)}`, ...(ran ? { command: seen.command, ran } : {}) })
      }
      else out.push({ claim: c.label, ok: false, text: looks.length ? 'the last screenshot or render was taken before the latest edit' : 'no screenshot or render of it was made in this room' })
      continue
    }
    const runs = steps.flatMap((s) => { const found = s.command && evidence(c.label, s.command); return found ? [{ ...s, ...found }] : [] })
    // A push stands until the next commit, whatever is edited meanwhile. One command can do both.
    const push = c.id === 'pushed'
    const after = runs.filter((s) => (push ? s.seq >= lastCommit : s.seq > lastCode))
    const passed = after.filter((s) => s.exit === 0 && s.sure).pop()
    if (passed) out.push({ claim: c.label, ok: true, text: `\`${passed.ran}\` ran after the last ${push ? 'commit' : 'edit'}, exit 0`, command: passed.command, ran: passed.ran })
    else if (after.length) {
      const last = after[after.length - 1]
      out.push({ claim: c.label, ok: false, text: last.sure && last.exit != null ? `\`${last.ran}\` exited ${last.exit}` : `\`${last.ran}\` ran, result unknown`, command: last.command, ran: last.ran })
    } else if (runs.length) out.push({ claim: c.label, ok: false, text: push ? 'the last push ran before the latest commit' : 'the last matching command ran before the latest edit' })
    else out.push({ claim: c.label, ok: false, text: push ? 'no push has run in this room' : 'no matching command has run in this room' })
  }
  return out
}

export const PUSHED = CLAIMS.find((c) => c.id === 'pushed')!.label

// Whether everything committed is on the remote, asked of git itself. It only reads what git
// noted at the last push or fetch, so nothing goes over the network. Null outside a repository.
export async function pushState(cwd: string): Promise<{ ok: boolean; text: string } | null> {
  const git = (...args: string[]) => new Promise<string | null>((done) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 3000, windowsHide: true }, (e, out) => done(e ? null : String(out).trim()))
  })
  const branch = await git('rev-parse', '--abbrev-ref', 'HEAD')
  if (!branch) return null
  const remote = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}')
  if (!remote) return { ok: false, text: `${branch} has no branch on a remote` }
  const ahead = Number(await git('rev-list', '--count', '@{upstream}..HEAD') ?? NaN)
  if (!Number.isFinite(ahead)) return null
  return ahead ? { ok: false, text: `${ahead} commit${ahead > 1 ? 's' : ''} on ${branch} ${ahead > 1 ? 'are' : 'is'} not on ${remote} yet` } : { ok: true, text: `every commit on ${branch} is on ${remote}` }
}

// The command that would settle a claim in this folder, if the project says how.
export function suggest(claim: string, cwd: string): string | null {
  const id = CLAIMS.find((c) => c.label === claim)?.id
  const has = (f: string) => existsSync(join(cwd, f))
  let scripts: Record<string, string> = {}
  try { scripts = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).scripts ?? {} } catch {}
  const npm = (name: string) => (scripts[name] && !/no test specified/.test(scripts[name]) ? (name === 'test' ? 'npm test' : `npm run ${name}`) : null)
  switch (id) {
    case 'tests': return npm('test') ?? (has('Cargo.toml') ? 'cargo test' : has('go.mod') ? 'go test ./...' : has('pyproject.toml') || has('pytest.ini') ? 'pytest' : null)
    case 'build': return npm('build') ?? (has('Cargo.toml') ? 'cargo build' : has('go.mod') ? 'go build ./...' : has('Makefile') ? 'make' : null)
    case 'types': return npm('typecheck') ?? (has('tsconfig.json') ? 'npx tsc --noEmit' : null)
    case 'lint': return npm('lint')
    default: return null
  }
}
