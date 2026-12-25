// The shape of a folder's git state, and the small pieces of wording around it that both the
// main process and the window need. Everything here is pure: it decides from what it is given,
// so the bar's next button can be checked without a repository.

export type GitFileStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export type GitFile = {
  // Posix path from the repository root, and where a rename came from.
  path: string
  from?: string
  status: GitFileStatus
  staged: boolean
  unstaged: boolean
  // A file git has never seen. Its unstaged side is the file itself.
  untracked?: boolean
  added: number
  removed: number
  binary: boolean
  // Why this file looks like it holds a secret, where it does.
  secret?: string
}

export type GitRemote = { name: string; url: string }

// install: the one command a fresh copy needs to get its packages, where its lock file says so.
export type CopyInfo = {
  source: string
  path: string
  branch: string
  base: string
  at?: number
  install?: string
}

export type GitStatus = {
  repo: boolean
  // Whether a git that really starts is on this computer at all.
  git: boolean
  root?: string
  branch: string | null
  detached: boolean
  hasCommits: boolean
  defaultBranch: string | null
  isDefaultBranch: boolean
  upstream: string | null
  upstreamGone?: boolean
  ahead: number
  behind: number
  aheadOfDefault: number
  remote: GitRemote | null
  dirty: boolean
  conflicted: boolean
  // Lines added and removed since the last commit, untracked files counted at their lines.
  added: number
  removed: number
  files: GitFile[]
  truncated?: boolean
}

export type GitAction = {
  label: 'Commit' | 'Push' | 'Pull' | 'Open pull request' | null
  reason: string
  disabled?: boolean
}

// The one button the bar offers, from the state alone. Committing comes first because everything
// else builds on saved work; a pull request comes last because the branch has to be pushed and
// up to date first. A button that cannot be used says why on the button itself.
export function nextAction(s: Pick<GitStatus, 'repo' | 'branch' | 'detached' | 'hasCommits' | 'defaultBranch' | 'isDefaultBranch' | 'upstream' | 'ahead' | 'behind' | 'aheadOfDefault' | 'remote' | 'dirty'>, busy = false): GitAction {
  const off = (action: GitAction): GitAction => (busy ? { ...action, disabled: true, reason: action.reason || 'Git is working' } : action)
  if (!s.repo) return { label: null, reason: '' }
  if (s.detached || !s.branch) return off({ label: null, reason: 'Detached HEAD. Check out a branch first', disabled: busy || undefined })
  if (s.dirty) return off({ label: 'Commit', reason: '' })
  if (s.ahead > 0 && s.behind > 0) return off({ label: 'Pull', reason: '' })
  if (s.ahead > 0) return off(s.remote ? { label: 'Push', reason: '' } : { label: 'Push', reason: 'Add a remote first', disabled: true })
  if (s.behind > 0) return off({ label: 'Pull', reason: '' })
  if (!s.upstream && s.hasCommits) {
    return off(s.remote ? { label: 'Push', reason: '' } : { label: 'Push', reason: 'Add a remote first', disabled: true })
  }
  if (!s.isDefaultBranch && s.aheadOfDefault > 0 && s.defaultBranch) {
    return off(s.remote ? { label: 'Open pull request', reason: '' } : { label: 'Open pull request', reason: 'Add a remote first', disabled: true })
  }
  return off({ label: null, reason: '' })
}

// A file that looks like it holds a secret starts unticked in the commit sheet. The words are the
// reason, shown beside the tick. Example files (.env.example and the like) are not secrets.
export function secretWhy(path: string): string | undefined {
  const parts = path.split('/').filter(Boolean)
  const base = (parts[parts.length - 1] ?? '').toLowerCase()
  if (parts.some((p) => p.toLowerCase() === '.ssh')) return 'In a folder for sign-in keys'
  if (/^\.env($|\.)/.test(base) && !/^\.env\.(example|sample|template|dist)$/.test(base)) return 'Looks like environment settings, which often hold secrets'
  if (/^(id_rsa|id_ed25519|id_ecdsa|id_dsa)(\..*)?$/.test(base) && !/\.pub$/.test(base)) return 'Looks like a private sign-in key'
  if (/\.(pem|key|p12|pfx|keystore|jks|kdbx)$/.test(base)) return 'Looks like a private key or certificate'
  if (base === '.netrc' || base === '.git-credentials' || base === 'credentials' || base === 'credentials.json' || /^service[-_.]?account.*\.json$/.test(base)) return 'Looks like a secret (sign-in credentials)'
  if (/(password|passwd|secret|token|api[-_]?key|private[-_]?key|credential)/.test(base) && !/\.(example|sample|md|txt)$/.test(base)) return 'The name looks like a secret'
  return undefined
}

const baseName = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path

function names(files: GitFile[]): string {
  const seen = [...new Set(files.map((f) => f.status === 'renamed' && f.from ? `${baseName(f.from)} to ${baseName(f.path)}` : baseName(f.path)))]
  if (!seen.length) return ''
  if (seen.length <= 2) return seen.join(', ')
  return `${seen[0]}, ${seen[1]} and ${seen.length - 2} more file${seen.length - 2 === 1 ? '' : 's'}`
}

// The plain sentence a commit gets when neither the person nor an agent wrote one.
export function fallbackMessage(files: GitFile[]): string {
  if (!files.length) return 'Save changes'
  const verb = files.every((f) => f.status === 'deleted') ? 'Remove' : files.every((f) => f.status === 'added') ? 'Add' : files.some((f) => f.status === 'renamed') && files.length === 1 ? 'Rename' : 'Update'
  const line = `${verb} ${names(files)}`
  return line.length > 72 ? line.slice(0, 72).trimEnd() : line
}

const STOP = new Set(['src', 'test', 'tests', 'lib', 'spec', '__tests__'])

// A branch name from what changed: the folder and file words, on one slug a person can read.
export function suggestedBranch(files: GitFile[]): string {
  const words: string[] = []
  const push = (text: string) => {
    for (const w of text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
      if (!STOP.has(w) && !words.includes(w)) words.push(w)
    }
  }
  const key = files[0]
  if (key) {
    const parts = key.path.split('/').filter(Boolean)
    const stem = (parts[parts.length - 1] ?? '').replace(/\.[^.]+$/, '')
    // A generically named file takes its folder's name; any other file speaks for itself.
    if (/^(index|main|app|mod|utils?|types?|helpers?)$/.test(stem.toLowerCase()) && parts.length > 2) push(parts[parts.length - 2])
    else push(stem)
  }
  const slug = words.join('-').slice(0, 48).replace(/-+$/, '')
  return `wolfpack/${slug || 'changes'}`
}

// A drafted commit message, tidied: markdown taken off, the first line within 72 characters, and
// no more than three lines of body, so what an agent answers can be used as it stands.
export function neatMessage(raw: string): string {
  const lines = String(raw ?? '')
    .split('\n')
    .map((l) => l.replace(/```.*$/, '').replace(/^\s{0,3}#{1,6}\s*/, '').replace(/^\s*[-*+]\s+/, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]*)`/g, '$1').replace(/\s+/g, ' ').trim())
    .filter((l, i, all) => l && !(i === 0 && all.length > 1 && /^[-=*_]{3,}$/.test(l)))
  if (!lines.length) return ''
  let first = lines[0]
  if (first.length > 72) {
    const cut = first.slice(0, 72)
    first = (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).trimEnd()
  }
  return [first, ...lines.slice(1, 4)].join('\n').slice(0, 600)
}

export type Install = { label: string; argv: string[] }

// The one command that belongs to the lock file in a folder, so a fresh room copy can be made
// ready with one click. The manager is named by its lock file, never guessed.
export function installFor(files: string[]): Install | null {
  const has = (name: string) => files.some((f) => f.split('/').filter(Boolean).at(-1) === name)
  if (has('pnpm-lock.yaml')) return { label: 'pnpm install', argv: ['pnpm', 'install'] }
  if (has('yarn.lock')) return { label: 'yarn install', argv: ['yarn', 'install'] }
  if (has('package-lock.json')) return { label: 'npm install', argv: ['npm', 'install'] }
  if (has('bun.lockb') || has('bun.lock')) return { label: 'bun install', argv: ['bun', 'install'] }
  if (has('requirements.txt')) return { label: 'pip install -r requirements.txt', argv: ['python', '-m', 'pip', 'install', '-r', 'requirements.txt'] }
  if (has('go.mod')) return { label: 'go mod download', argv: ['go', 'mod', 'download'] }
  return null
}

// A remote address read the way a person would write it: host and owner/repository path. Local
// paths and other hosts are not Wolfpack's to open a page on.
export function parseRemote(url: string): { host: string; path: string } | null {
  const text = String(url ?? '').trim()
  if (!text || /^[a-z]:[\\/]/i.test(text) || text.startsWith('/') || text.startsWith('.')) return null
  const scp = /^[^\s/@:]+@([^:/\s]+):(.+)$/.exec(text)
  const plain = /^([a-z][a-z0-9+.-]*):\/\/([^/\s]+)(?:\/|\s|$)(.*)$/i.exec(text)
  const host = (scp ? scp[1] : plain?.[2])?.toLowerCase().replace(/:\d+$/, '').replace(/^[^@]*@/, '') ?? ''
  const rest = (scp ? scp[2] : plain?.[3] ?? '').trim().replace(/\.git\/?$/, '').replace(/^\/+/, '')
  if (!host || !rest || !rest.includes('/')) return null
  return { host, path: rest }
}

const encBranch = (s: string) => encodeURIComponent(s).replace(/%2F/gi, '/')

// The host's own compare page with the title and text filled in, capped so the address stays
// openable. Null where the host is not one Wolfpack knows a page for.
export function prUrl(remoteUrl: string, base: string, branch: string, title: string, body: string): string | null {
  const remote = parseRemote(remoteUrl)
  if (!remote || !base || !branch) return null
  const head = title.trim().slice(0, 120) || branch
  const text = body.slice(0, 3500)
  if (remote.host === 'github.com' || remote.host.endsWith('.ghe.com')) {
    return `https://${remote.host}/${remote.path}/compare/${encBranch(base)}...${encBranch(branch)}?quick_pull=1&title=${encodeURIComponent(head)}&body=${encodeURIComponent(text)}`
  }
  if (remote.host === 'gitlab.com' || remote.host.includes('gitlab')) {
    const q = new URLSearchParams({
      'merge_request[source_branch]': branch,
      'merge_request[target_branch]': base,
      'merge_request[title]': head,
      'merge_request[description]': text,
    })
    return `https://${remote.host}/${remote.path}/-/merge_requests/new?${q.toString()}`
  }
  if (remote.host === 'bitbucket.org' || remote.host.includes('bitbucket')) {
    return `https://${remote.host}/${remote.path}/pull-requests/new?source=${encodeURIComponent(branch)}&dest=${encodeURIComponent(base)}`
  }
  return null
}
