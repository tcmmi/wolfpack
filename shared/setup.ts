import { CATALOG, type CatalogTool } from './catalog'
import { inStyle, styleOf } from './codestyle'
import { describe, TEMPLATES, type Template } from './flow'
import { inWords } from './hunt'
import { managerOf, offersFor, type Folder } from './runs'
import type { CodeStyle, ProjectFacts, SetupRow, SetupScope } from './types'

// Project setup: /setup reads the folder of the room and offers what fits it, hooks, skills, MCP
// servers, subagents and flows, each with what in the project speaks for it, and sets up the ones
// the person ticks. This file decides what a project is made with, what that calls for, and word for
// word what is written for it. It touches no disk (electron/setup.ts does), so the card shows exactly
// what a click writes. Words from the project go into a file or to an agent only where they have the
// plain shape of a command or a path.

// The command stands alone. With words behind it, it is a message like any other.
export const setupOf = (text: string) => /^\/setup\s*$/i.test(text)
export const ASKED = 'Set up this project'

// ---- What a project is made with

const DEPS: [RegExp, string][] = [
  [/^next$/, 'Next.js'], [/^react$/, 'React'], [/^vue$/, 'Vue'], [/^svelte$/, 'Svelte'], [/^@angular\/core$/, 'Angular'], [/^astro$/, 'Astro'], [/^electron$/, 'Electron'], [/^react-native$|^expo$/, 'React Native'],
  [/^three$/, 'three.js'], [/^tailwindcss$/, 'Tailwind CSS'], [/^typescript$/, 'TypeScript'], [/^@playwright\/test$|^playwright$/, 'Playwright'], [/^express$|^fastify$|^hono$/, 'Node.js'],
]
const FILES: [RegExp, string][] = [
  [/^(?:pyproject\.toml|requirements\.txt|setup\.py)$/, 'Python'], [/^Cargo\.toml$/, 'Rust'], [/^go\.mod$/, 'Go'], [/^(?:pom\.xml|build\.gradle)$/, 'Java'], [/^build\.gradle\.kts$/, 'Kotlin'], [/\.(?:csproj|slnx?)$/, '.NET'], [/^Gemfile$/, 'Ruby'],
  [/^composer\.json$/, 'PHP'], [/^pubspec\.yaml$/, 'Flutter'], [/\.uproject$/, 'Unreal Engine'], [/^project\.godot$/, 'Godot'], [/^ProjectSettings$/, 'Unity'], [/\.xcodeproj$|^Package\.swift$/, 'Swift'],
]
// In general words, from the names at the top of a folder and the packages it uses.
export const stackFrom = (names: string[], deps: string[]) =>
  [...new Set([...FILES.filter(([re]) => names.some((n) => re.test(n))), ...DEPS.filter(([re]) => deps.some((d) => re.test(d)))].map(([, what]) => what))].slice(0, 6)

export type Seen = {
  at: string
  folder: Folder
  // Its files with forward slashes, those near the top first, without what .gitignore leaves out.
  files: string[]
  // Everything at its top, also what .gitignore leaves out.
  names: string[]
  remote?: { host: string; path: string } | null
  claude: boolean
}

// What each lock file is written by.
const LOCKS: Record<string, string> = {
  'package-lock.json': 'npm install', 'npm-shrinkwrap.json': 'npm install', 'pnpm-lock.yaml': 'pnpm install', 'yarn.lock': 'yarn install', 'bun.lock': 'bun install', 'bun.lockb': 'bun install', 'deno.lock': 'deno install',
  'uv.lock': 'uv lock', 'poetry.lock': 'poetry lock', 'pdm.lock': 'pdm lock', 'Pipfile.lock': 'pipenv lock',
  'Cargo.lock': 'cargo check', 'go.sum': 'go mod tidy', 'composer.lock': 'composer update', 'Gemfile.lock': 'bundle install', 'pubspec.lock': 'dart pub get',
}
const SECRET = /^\.env(?:\..+)?$/i
const EXAMPLE = /\.(?:example|sample|template|dist|defaults?)$/i

// The names people give the scripts for each check.
const NAMED: [keyof ProjectFacts['run'], RegExp][] = [
  ['format', /^(?:format|fmt|prettier|format:write|format:fix)$/i],
  ['types', /^(?:typecheck|type-check|types|types:check|check-types|check:types|ts:check|tsc|mypy|pyright)$/i],
  ['lint', /^(?:lint|eslint|lint:check|lint:js|lint:ts|clippy|vet)$/i],
  ['test', /^(?:test|tests|test:unit|unit|unit-test|check:test)$/i],
  ['build', /^build$/i],
]
// What stands before a Python tool, so that it runs in the environment the lock file is for.
const inEnvOf = (has: (lock: string) => boolean) => (has('uv.lock') ? 'uv run ' : has('poetry.lock') ? 'poetry run ' : has('pdm.lock') ? 'pdm run ' : '')
// What a tool is asked with where the project has no script of its own for it.
const USUAL: { file: RegExp; says?: RegExp; run: ProjectFacts['run'] }[] = [
  { file: /^go\.mod$/, run: { lint: 'go vet ./...' } },
  { file: /^Cargo\.toml$/, run: { types: 'cargo check' } },
  { file: /^mvnw$/, run: { test: './mvnw test' } },
  { file: /^pom\.xml$/, run: { test: 'mvn test' } },
  { file: /^gradlew$/, run: { test: './gradlew test' } },
  { file: /\.(?:slnx?|csproj)$/, run: { test: 'dotnet test', build: 'dotnet build' } },
  { file: /^Gemfile$/, says: /["']rspec/, run: { test: 'bundle exec rspec' } },
  { file: /^Gemfile$/, says: /["']rails["']/, run: { test: 'bin/rails test' } },
  { file: /^composer\.json$/, says: /"pestphp\/pest"/, run: { test: 'vendor/bin/pest' } },
  { file: /^composer\.json$/, says: /"phpunit\/phpunit"/, run: { test: 'vendor/bin/phpunit' } },
  { file: /^pubspec\.yaml$/, says: /sdk:\s*flutter/, run: { test: 'flutter test', types: 'flutter analyze' } },
  { file: /^pubspec\.yaml$/, run: { test: 'dart test', types: 'dart analyze' } },
  { file: /^Package\.swift$/, run: { test: 'swift test', build: 'swift build' } },
  { file: /^deno\.jsonc?$/, run: { test: 'deno test', lint: 'deno lint', types: 'deno check .' } },
]

const obj = (v: unknown): Record<string, any> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : undefined)
const json = (text: string | undefined) => { try { return obj(JSON.parse((text ?? '').replace(/^\uFEFF/, ''))) } catch { return undefined } }

// A path that may stand in a file for agents: letters, numbers and what paths are made of, no blanks.
const PLAIN = /^[\w@.()[\]+-]+(?:\/[\w@.()[\]+-]+)*$/
const plain = (p: string | undefined) => (p && p.length < 160 && PLAIN.test(p) ? p : undefined)
const depth = (p: string) => p.split('/').length
const shortest = (l: string[]) => [...l].sort((a, b) => depth(a) - depth(b) || a.length - b.length || (a < b ? -1 : 1))[0]
const folderOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')))
// What most of a list have in common.
function most<T>(list: T[], key: (x: T) => string): T[] {
  const by = new Map<string, T[]>()
  for (const x of list) by.set(key(x), [...(by.get(key(x)) ?? []), x])
  return [...by.values()].sort((a, b) => b.length - a.length)[0] ?? []
}

export function factsOf(s: Seen): ProjectFacts {
  const { folder, files, names } = s
  const read = (f: string) => folder.read(f) ?? ''
  const top = (re: RegExp) => names.find((n) => re.test(n))
  const any = (re: RegExp) => files.find((f) => re.test(f))

  // Every package.json there is, so a repository of several packages is seen as a whole.
  const deps = new Map<string, string>()
  for (const file of files.filter((f) => /(?:^|\/)package\.json$/.test(f)).slice(0, 40)) {
    const j = json(read(file))
    for (const name of Object.keys({ ...obj(j?.dependencies), ...obj(j?.devDependencies) })) if (!deps.has(name)) deps.set(name, file)
  }
  const dep = (re: RegExp) => { const n = [...deps.keys()].find((d) => re.test(d)); return n && `${n} in ${deps.get(n)}` }
  // The same for Python, where the packages stand in one of several files. A package has a version
  // behind it or nothing, a word in a description has more words.
  const lists = names.filter((n) => /^(?:pyproject\.toml|requirements[\w.-]*\.txt|setup\.(?:py|cfg)|Pipfile|environment\.ya?ml)$/.test(n))
  const pip = (what: string) => {
    for (const f of lists) { const m = new RegExp(`(?:^[ \\t-]*|["'])(${what})(?:\\[[^\\]\\n]*\\])?[ \\t]*(?=[<>=!~;,@#"']|$)`, 'im').exec(read(f)); if (m) return `${m[1]} in ${f}` }
    return undefined
  }
  const said = (re: RegExp, where: string[]) => where.find((f) => re.test(read(f)))

  const run: ProjectFacts['run'] = {}
  const { offers } = offersFor(folder)
  const pkg = json(read('package.json'))
  const manager = managerOf(folder, pkg)
  const x = manager === 'npm' ? 'npx' : manager === 'pnpm' ? 'pnpm exec' : manager === 'yarn' ? 'yarn' : 'bunx'
  const inEnv = inEnvOf(folder.has)
  // npm writes a test script that only says there is none, and what builds containers checks no code.
  const real = offers.filter((o) => !o.runs.some((r) => /no test specified/.test(r)) && !/compose\.ya?ml$/.test(o.source))
  // Deno keeps its own in a file of its own.
  const tasks = Object.keys(obj(json(read('deno.json'))?.tasks) ?? {})
  for (const [what, re] of NAMED) { const t = tasks.find((n) => re.test(n)); run[what] = real.find((o) => re.test(o.label))?.command ?? (t && `deno task ${t}`) }
  // A script called check may be anything, so what it runs tells.
  run.types ??= real.find((o) => /^check$/i.test(o.label) && o.runs.some((r) => /\b(?:svelte-check|vue-tsc|astro check|tsc)\b/.test(r)))?.command
  const pyproject = read('pyproject.toml')
  // In a repository of several packages the settings at the top are often only what the others build on.
  const several = !!pkg?.workspaces || folder.has('pnpm-workspace.yaml')
  // tsc passes over components that stand in files of their own kind.
  const checker = dep(/^vue-tsc$/) ? 'vue-tsc --noEmit' : dep(/^svelte-check$/) ? 'svelte-check' : dep(/^@astrojs\/check$/) ? 'astro check' : dep(/^typescript$/) && !dep(/^(?:vue|svelte|astro)$/) ? 'tsc --noEmit' : ''
  if (!run.types && checker && !several && folder.has('tsconfig.json') && !/"references"\s*:/.test(read('tsconfig.json'))) run.types = `${x} ${checker}`
  if (!run.types && lists.length) run.types = top(/^\.?mypy\.ini$/) || /^\[tool\.mypy/m.test(pyproject) ? `${inEnv}mypy .` : top(/^pyrightconfig\.json$/) || /^\[tool\.pyright/m.test(pyproject) ? `${inEnv}pyright` : undefined
  if (!run.lint && (top(/^\.?ruff\.toml$/) || pip('ruff') || /^\[tool\.ruff/m.test(pyproject))) run.lint = `${inEnv}ruff check .`
  if (!run.test && (pip('pytest(?:-[\\w-]+)?') || top(/^(?:pytest\.ini|conftest\.py)$/) || /^\[tool\.pytest/m.test(pyproject))) run.test = `${inEnv}pytest`
  if (!run.test && top(/^manage\.py$/)) run.test = `${inEnv}python manage.py test`
  for (const u of USUAL) {
    const file = top(u.file)
    if (file && (!u.says || u.says.test(read(file)))) for (const [k, v] of Object.entries(u.run)) run[k as keyof typeof run] ??= v
  }
  for (const k of Object.keys(run) as (keyof typeof run)[]) if (!run[k]) delete run[k]

  // A formatter counts where the project uses it to format, not only because it could.
  const formats = said(/ruff[ -]format\b|^\[tool\.ruff\.format\]|^\[format\]/m, ['pyproject.toml', 'ruff.toml', '.ruff.toml', '.pre-commit-config.yaml', 'Makefile', 'justfile'].filter(folder.has))
  const biome = top(/^biome\.jsonc?$/), prettier = top(/^\.prettierrc(?:\..+)?$|^prettier\.config\.[cm]?[jt]s$/)
  // Yarn can keep packages where a hook does not find them.
  const packed = folder.has('.pnp.cjs')
  const signs: Record<string, string | undefined | false> = {
    biome: !packed && dep(/^@biomejs\/biome$/) && !/"formatter"\s*:\s*\{[^{}]*"enabled"\s*:\s*false/.test(biome ? read(biome) : '') && (biome ?? dep(/^@biomejs\/biome$/)),
    prettier: !packed && dep(/^prettier$/) && (prettier ?? dep(/^prettier$/)),
    black: pip('black') ?? (/^\[tool\.black\]/m.test(pyproject) && 'pyproject.toml'),
    ruff: formats,
    gofmt: top(/^go\.mod$/),
    rustfmt: top(/^\.?rustfmt\.toml$/) ?? top(/^Cargo\.toml$/),
    secrets: names.find((n) => SECRET.test(n) && !EXAMPLE.test(n)) ?? top(SECRET),
    web: dep(/^(?:react-dom|next|nuxt|vue|svelte|astro|@angular\/core|solid-js|preact|gatsby|@remix-run\/react)$/),
    e2e: dep(/^(?:@playwright\/test|cypress)$/),
    logins: dep(/^(?:next-auth|@auth\/.+|better-auth|passport(?:-.+)?|jsonwebtoken|jose|bcrypt(?:js)?|argon2|lucia|iron-session|express-session|@clerk\/.+|@auth0\/.+|@supabase\/auth-.+)$/) ?? pip('django|flask-login|fastapi-users|python-jose|pyjwt|passlib|authlib'),
    payments: dep(/^(?:stripe|@stripe\/.+|@paddle\/.+|@lemonsqueezy\/.+|braintree|@paypal\/.+)$/) ?? pip('stripe|braintree'),
    docs: dep(/^(?:next|react|vue|svelte|@angular\/core|astro|nuxt|electron|expo|react-native|three|tailwindcss|express|fastify|hono|prisma|drizzle-orm|zod|@tanstack\/.+|langchain|@langchain\/.+|openai|ai|@anthropic-ai\/sdk)$/) ?? pip('django|flask|fastapi|pydantic|sqlalchemy|langchain|openai|anthropic|pandas|numpy|torch') ?? top(/^(?:go\.mod|Cargo\.toml|pubspec\.yaml|Gemfile|composer\.json)$/),
    shadcn: /"aliases"\s*:/.test(read('components.json')) && 'components.json',
    supabase: dep(/^@supabase\//) ?? any(/^supabase\/config\.toml$/) ?? pip('supabase'),
    notion: dep(/^@notionhq\/client$/) ?? pip('notion-client'),
    prisma: any(/(?:^|\/)schema\.prisma$/),
    drizzle: any(/(?:^|\/)drizzle\.config\.[cm]?[jt]s$/),
    supabasemigrations: any(/^supabase\/migrations\//),
    alembic: any(/(?:^|\/)alembic\.ini$/),
    django: pip('django') && any(/(?:^|\/)manage\.py$/),
    rails: top(/^Gemfile$/) && any(/^db\/migrate\//),
    knex: any(/(?:^|\/)knexfile\.[cm]?[jt]s$/),
    github: s.remote?.host === 'github.com' && s.remote.path,
    ci: any(/^\.github\/workflows\/.+\.ya?ml$/) && '.github/workflows',
    changelog: plain(any(/^(?:CHANGELOG|HISTORY)(?:\.\w+)?$/i)),
    // Settings and what a package manager keeps for itself begin with a dot.
    code: any(/(?:^|\/)[^./][^/]*\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|go|rs|rb|php|java|kt|cs|cpp|cc|c|swift|dart|gd|lua|ex|exs|scala)$/i),
  }

  const shown = files.filter((f) => /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/.test(f) && !/\.(?:config|min|d)\./.test(f)).slice(0, 12)
  return {
    at: s.at, stack: stackFrom(names, [...deps.keys()]), run,
    style: styleOf({
      biome: signs.biome ? read(biome ?? '') : undefined, prettier: prettier ? read(prettier) : dep(/^prettier$/) && JSON.stringify(pkg?.prettier ?? ''),
      editor: read('.editorconfig'), json: read('package.json'), code: shown.map((f) => read(f).slice(0, 20_000)).join('\n'),
    }),
    signs: Object.fromEntries(Object.entries(signs).filter((e): e is [string, string] => !!e[1]).map(([k, v]) => [k, v.slice(0, 120)])),
    locks: Object.keys(LOCKS).filter((l) => names.includes(l)),
    tests: testsOf(files, { deps: [...deps.keys()], script: offers.find((o) => o.command === run.test)?.runs.join('\n') ?? '', x, inEnv, pytest: /pytest$/.test(run.test ?? ''), dart: /sdk:\s*flutter/.test(read('pubspec.yaml')) ? 'flutter' : 'dart' }),
    parts: partsOf(files),
    claude: s.claude,
  }
}

// How it tests, and one of its tests to go by: of the kind most of them are, the one nearest the top.
function testsOf(files: string[], o: { deps: string[]; script: string; x: string; inEnv: string; pytest: boolean; dart: string }): ProjectFacts['tests'] {
  const has = (d: string) => o.deps.includes(d)
  const js = (one: string) => (f: string) => `${o.x} ${one} ${f}`
  const runner = has('vitest') ? { with: 'Vitest', one: js('vitest run') } : has('jest') || has('ts-jest') ? { with: 'Jest', one: js('jest') } : has('mocha') ? { with: 'Mocha', one: js('mocha') } : has('ava') ? { with: 'AVA', one: js('ava') }
    : has('@playwright/test') ? { with: 'Playwright', one: js('playwright test') } : /\bbun test\b/.test(o.script) ? { with: 'Bun', one: (f: string) => `bun test ${f}` } : { with: '' }
  const kinds: { is: RegExp; with: string; one?: (f: string) => string; bare?: RegExp }[] = [
    { is: /(?:^|\/)[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/, bare: /\.(?:test|spec)(?=\.[cm]?[jt]sx?$)/, ...runner },
    { is: /(?:^|\/)(?:test_[^/]+|[^/]+_test)\.py$/, with: o.pytest ? 'pytest' : 'unittest', one: o.pytest ? (f) => `${o.inEnv}pytest ${f}` : undefined },
    { is: /_test\.go$/, bare: /_test(?=\.go$)/, with: "Go's own testing package", one: (f) => `go test ./${folderOf(f)}` },
    { is: /_spec\.rb$/, with: 'RSpec', one: (f) => `bundle exec rspec ${f}` },
    { is: /_test\.dart$/, with: o.dart === 'flutter' ? 'package:flutter_test' : 'package:test', one: (f) => `${o.dart} test ${f}` },
    { is: /Test\.php$/, with: 'PHPUnit', one: (f) => `vendor/bin/phpunit ${f}` },
    { is: /Tests?\.(?:cs|java|kt)$/, with: '' },
    // Tests that only their folder gives away.
    { is: /(?:^|\/)(?:tests?|__tests__)\/[^/]+\.[cm]?[jt]sx?$/, with: runner.with },
  ]
  for (const k of kinds) {
    // Tests that drive a browser are written another way than the rest, so they are not the example.
    const mine = files.filter((f) => k.is.test(f) && plain(f))
    const unit = mine.filter((f) => !/(?:^|\/)(?:e2e|playwright|cypress)\//i.test(f))
    const like = shortest(most(unit.length ? unit : mine, (f) => `${folderOf(f).split('/')[0]} ${/\.(?:test|spec)\./.exec(f)?.[0] ?? ''}`))
    if (!like) continue
    const beside = !!k.bare && files.includes(like.replace(k.bare, ''))
    return { with: k.with, like, beside, ...(k.one ? { one: k.one(like) } : {}) }
  }
  return undefined
}

// Where its components are, and one to go by. A few files called components are no way of building them.
function partsOf(files: string[]): ProjectFacts['parts'] {
  const all = files.filter((f) => /(?:^|\/)components\/(?:.+\/)?[A-Za-z][\w-]*\.(?:tsx|jsx|vue|svelte|astro)$/.test(f) && !/\.(?:test|spec|stories)\.|(?:^|\/)index\./.test(f) && plain(f))
  const mine = most(all, (f) => f.slice(0, f.indexOf('components/') + 10))
  if (mine.length < 3) return undefined
  // Copies of a library's own components say little about how the project writes its own.
  const own = mine.filter((f) => !/components\/ui\//.test(f))
  return { dir: mine[0].slice(0, mine[0].indexOf('components/') + 10), like: shortest(own.length ? own : mine) }
}

// ---- What that calls for

export type SetupKind = 'hook' | 'skill' | 'mcp' | 'agent' | 'flow'
// shared: what is to be known where it is set up for everyone, if that is something else.
export const KINDS: { id: SetupKind; name: string; one: string; note: string; shared?: string }[] = [
  { id: 'hook', name: 'Hooks', one: 'hook', note: 'Claude Code runs them by itself' },
  { id: 'skill', name: 'Skills', one: 'skill', note: 'For every agent, with / and the name' },
  { id: 'mcp', name: 'MCP servers', one: 'MCP server', note: 'More tools for your agents, in every room', shared: 'More tools for Claude Code, in this project' },
  { id: 'agent', name: 'Subagents', one: 'subagent', note: 'Claude Code calls them in by itself' },
  { id: 'flow', name: 'Automations', one: 'flow', note: 'Only yours, on a schedule while Wolfpack is open' },
]

type HookOn = { event: 'PreToolUse' | 'PostToolUse' | 'Stop'; matcher?: string; timeout: number }
// pick: ticked to begin with. like: how another hook of the project that does the same gives itself away.
type Item = { id: string; name: string; about: string; why: string; pick: boolean }
export type SetupItem = Item & (
  | { kind: 'hook'; text: string; on: HookOn[]; like: RegExp }
  | { kind: 'skill'; text: string }
  | { kind: 'agent'; text: string }
  | { kind: 'mcp'; tool: CatalogTool }
  | { kind: 'flow'; flow: Template }
)

const code = (s: string) => `\`${s}\``
const list = (l: (string | undefined | false)[]) => l.filter((s): s is string => !!s)
const order = (f: ProjectFacts) => list([f.run.types, f.run.lint, f.run.test, f.run.build])
const EDITS = 'Edit|MultiEdit|Write'

// The formatters of a project, one for each kind of file.
const FORMATTERS: [string, string][] = [['biome', 'Biome'], ['prettier', 'Prettier'], ['black', 'Black'], ['ruff', 'Ruff'], ['gofmt', 'gofmt'], ['rustfmt', 'rustfmt']]
const formattersOf = (f: ProjectFacts) => FORMATTERS.filter(([id]) => f.signs[id] && !(id === 'prettier' && f.signs.biome) && !(id === 'ruff' && f.signs.black))

// Only servers somebody still looks after. Those for GitHub, Postgres, Stripe and Slack are given up,
// as npm says, so they are offered to nobody who has not asked for them.
const SERVERS = ['context7:docs', 'shadcn:shadcn', 'playwright:e2e', 'supabase:supabase', 'notion:notion']

// Everything that fits, in the order it is shown: by kind, and the best of each kind first.
export function itemsFor(f: ProjectFacts): SetupItem[] {
  const { signs, run, tests, parts } = f
  const out: SetupItem[] = []
  if (f.claude) {
    const formatters = formattersOf(f)
    if (formatters.length) out.push({
      kind: 'hook', id: 'format-on-edit', name: 'Format on edit', about: `${inWords(formatters.map(([, name]) => name))} ${formatters.length > 1 ? 'go' : 'goes'} over a file as soon as Claude Code has edited it.`,
      why: formatters.map(([id]) => signs[id]).join(', '), pick: formatters.some(([id]) => id !== 'rustfmt') || /rustfmt/.test(signs.rustfmt), text: script(formatHook(formatters.map(([id]) => id)), f.style),
      on: [{ event: 'PostToolUse', matcher: EDITS, timeout: 60 }], like: /prettier|biome|ruff|\bblack\b|gofmt|rustfmt|cargo fmt|\bformat\b/i,
    })
    if (signs.secrets || f.locks.length) out.push({
      kind: 'hook', id: 'protect-files', name: 'Protect files', about: `Claude Code cannot edit .env files, keys${f.locks.length ? ' and lock files' : ''} by hand. It is told why, and what to do instead.`,
      why: list([signs.secrets, ...f.locks]).join(', '), pick: true, text: script(protectHook(f.locks), f.style),
      on: [{ event: 'PreToolUse', matcher: `${EDITS}|NotebookEdit`, timeout: 10 }], like: /\.env|protect|secret|\block/i,
    })
    const checks = list([run.types, run.lint])
    if (checks.length) out.push({
      kind: 'hook', id: 'check-when-done', name: 'Check before done', about: `When Claude Code has edited code and says it is done, ${inWords(checks)} ${checks.length > 1 ? 'run' : 'runs'} once, and what fails goes back to it. Each turn takes that much longer.`,
      why: checks.join(', '), pick: false, text: script(checkHook(checks), f.style),
      on: [{ event: 'PostToolUse', matcher: EDITS, timeout: 10 }, { event: 'Stop', timeout: 600 }], like: /tsc|type-?check|lint|mypy|pyright/i,
    })
  }

  const all = order(f)
  if (all.length > 1) out.push({ kind: 'skill', id: 'check-project', name: '/check-project', about: `Runs ${inWords(list([run.types && 'types', run.lint && 'lint', run.test && 'tests', run.build && 'the build']))} in the right order and puts right what fails, without hiding it.`, why: all.join(', '), pick: true, text: page(checkSkill(f), f.style) })
  if (run.test && tests) out.push({ kind: 'skill', id: 'write-tests', name: '/write-tests', about: `Writes tests the way ${tests.like} does, and shows that each one can fail.`, why: list([tests.with, run.test]).join(', '), pick: true, text: page(testSkill(f), f.style) })
  if (parts) out.push({ kind: 'skill', id: 'new-component', name: '/new-component', about: `Adds a component the way the others in ${parts.dir}/ are built.`, why: parts.like, pick: false, text: page(partSkill(f), f.style) })
  const base = DATABASES.find((d) => signs[d.sign])
  if (base) out.push({ kind: 'skill', id: 'create-migration', name: '/create-migration', about: `Changes the database with ${base.name}: the SQL is read before it runs, and only ever on the local one.`, why: signs[base.sign], pick: false, text: page(baseSkill(f, base), f.style) })
  if (signs.changelog) out.push({ kind: 'skill', id: 'release-notes', name: '/release-notes', about: `Writes what changed since the last release into ${signs.changelog}, for the people who use it.`, why: signs.changelog, pick: false, text: page(notesSkill(signs.changelog), f.style) })

  for (const [id, sign] of SERVERS.map((s) => s.split(':'))) {
    const tool = CATALOG.find((t) => t.id === id)
    if (tool && signs[sign]) out.push({ kind: 'mcp', id, name: tool.name, about: tool.line, why: signs[sign], pick: !keyed(tool), tool })
  }

  if (f.claude && signs.code) {
    out.push({ kind: 'agent', id: 'code-reviewer', name: 'code-reviewer', about: 'Reads each change with fresh eyes before it is called done, and says what is wrong with it.', why: f.stack.join(', ') || signs.code, pick: true, text: page(codeReviewer(f), f.style) })
    if (signs.logins || signs.payments) out.push({ kind: 'agent', id: 'security-reviewer', name: 'security-reviewer', about: `Looks at ${inWords(list([signs.logins && 'logins', signs.payments && 'payments', 'input from outside']))} the way an attacker would.`, why: list([signs.logins, signs.payments]).join(', '), pick: false, text: page(securityReviewer(f), f.style) })
    if (signs.web) out.push({ kind: 'agent', id: 'ui-reviewer', name: 'ui-reviewer', about: 'Checks a screen with the keyboard, in a narrow window and in the states nobody looks at.', why: signs.web, pick: false, text: page(screenReviewer(), f.style) })
  }

  const flow = (id: string, why: string | undefined | false) => {
    const t = why && TEMPLATES.find((x) => x.id === id)
    if (t) out.push({ kind: 'flow', id, name: t.name, about: `${t.line}.`, why: `${describe(t)} · ${why}`, pick: false, flow: t })
  }
  flow('nightly-check', list([run.test, run.types, run.lint]).join(', '))
  flow('ci-health', signs.github && signs.ci)
  flow('deps', f.locks[0])
  flow('pr-queue', signs.github)
  // It writes into a file of this very name.
  flow('changelog', signs.changelog === 'CHANGELOG.md' && signs.changelog)
  return out
}

// A tool that asks for a key before it runs.
const keyed = (t: CatalogTool) => !!t.secrets?.some((s) => !s.optional)

// ---- What is written

// The words of each file, as lines. What is written ends with a line that says so and holds a sum of
// the words above it. By that line a file is known again when the project or Wolfpack has changed
// since, and by the sum whether somebody has made it their own.
const lines = (...l: (string | false | undefined)[]) => l.filter((x) => x !== false && x !== undefined).join('\n') + '\n'

// A formatter may have gone over a file since. It changes blanks, quotes, brackets around one argument
// and the marks of a list, but no words.
const bare = (t: string) => t.replace(/^[ \t]*[-*+] /gm, '').replace(/[\s;,'"`()\uFEFF]/g, '')
export const same = (a: string, b: string) => bare(a) === bare(b)
const sum = (t: string) => { let h = 0x811c9dc5; for (const c of bare(t)) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193); return (h >>> 0).toString(16).padStart(8, '0') }
const SIGNED = /(?:\/\/|<!--) Written by Wolfpack ([\da-f]{8})(?: -->)?\s*$/
// Whether a file was written here at all, and whether nobody has changed it since.
export const ours = (t: string) => SIGNED.test(t)
export const untouched = (t: string) => { const m = SIGNED.exec(t); return !!m && sum(t.slice(0, m.index)) === m[1] }

const script = (t: string, s: CodeStyle) => inStyle(`${t}\n// Written by Wolfpack ${sum(t)}\n`, s)
function page(t: string, s: CodeStyle) {
  const all = `${s.biome ? t.replace(/^---\n/, '---\n\n') : t}\n<!-- Written by Wolfpack ${sum(t)} -->\n`
  return s.crlf ? all.replace(/\n/g, '\r\n') : all
}

// The code of the hooks is written so that no setting of a formatter sets it out another way, and no
// ESLint that looks at the layout does: each statement on one short line, brackets around every branch,
// nothing spread over several lines, no else, and no function with its name behind the word.
const INPUT = ['let text = "";', 'for await (const part of process.stdin.setEncoding("utf8")) {', '  text += part;', '}']

function formatHook(ids: string[]) {
  const npm = ids.find((id) => id === 'prettier' || id === 'biome')
  const python = ids.find((id) => id === 'black' || id === 'ruff')
  const rust = ids.includes('rustfmt')
  const names = FORMATTERS.filter(([id]) => ids.includes(id)).map(([, n]) => n)
  const fs = list([(npm || python || rust) && 'existsSync', (npm || rust) && 'readFileSync', rust && 'writeFileSync'])
  const path = list([(npm || rust) && 'dirname', (npm || python || rust) && 'join'])
  return lines(
    `// Formats a file as soon as Claude Code has edited it, with ${inWords(names)}.`,
    '// It never gets in the way: a file that cannot be formatted stays as it is.',
    'import { spawnSync } from "node:child_process";',
    fs.length > 0 && `import { ${fs.join(', ')} } from "node:fs";`,
    path.length > 0 && `import { ${path.join(', ')} } from "node:path";`,
    'import process from "node:process";',
    '', ...INPUT,
    'const file = JSON.parse(text).tool_input?.file_path ?? "";',
    'const quiet = { windowsHide: true, timeout: 20_000 };',
    ...(npm ? ['',
      `// The nearest ${npm === 'biome' ? 'Biome' : 'Prettier'}, looked for from the file's own folder upwards.`,
      'let dir = file && dirname(file);',
      'while (dir) {',
      `  const home = join(dir, "node_modules", ${npm === 'biome' ? '"@biomejs", "biome"' : '"prettier"'});`,
      '  const about = join(home, "package.json");',
      '  if (existsSync(about)) {',
      '    const { bin } = JSON.parse(readFileSync(about, "utf8"));',
      `    const how = [join(home, bin.${npm} ?? bin)];`,
      ...(npm === 'biome' ? ['    how.push("format", "--write", "--files-ignore-unknown=true");', '    how.push("--no-errors-on-unmatched", file);'] : ['    how.push("--write", "--ignore-unknown", file);']),
      '    spawnSync(process.execPath, how, { ...quiet, cwd: dir });',
      '    break;',
      '  }',
      '  const up = dirname(dir);',
      '  dir = up === dir ? "" : up;',
      '}'] : []),
    ...(python ? ['',
      `// ${python === 'black' ? 'Black' : 'Ruff'} from the project's own environment, else the one on this computer.`,
      'if (/\\.pyi?$/.test(file)) {',
      '  const cwd = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();',
      `  let tool = "${python}";`,
      '  for (const env of ["venv", ".venv"]) {',
      `    for (const place of ["bin/${python}", "Scripts/${python}.exe"]) {`,
      '      const path = join(cwd, env, place);',
      '      tool = existsSync(path) ? path : tool;',
      '    }',
      '  }',
      `  const how = [${python === 'black' ? '"--quiet"' : '"format", "--force-exclude"'}, file];`,
      '  spawnSync(tool, how, { ...quiet, cwd });',
      '}'] : []),
    ...(ids.includes('gofmt') ? ['', 'if (file.endsWith(".go")) {', '  spawnSync("gofmt", ["-w", file], quiet);', '}'] : []),
    ...(rust ? ['',
      '// Given as text, so only this file is formatted and not the modules below it.',
      'if (file.endsWith(".rs")) {',
      '  // In the edition of its crate, which may stand in the workspace above it.',
      '  const how = [];',
      '  let at = dirname(file);',
      '  while (at && !how.length) {',
      '    const toml = join(at, "Cargo.toml");',
      '    const says = existsSync(toml) ? readFileSync(toml, "utf8") : "";',
      '    const found = /^\\s*edition\\s*=\\s*.(\\d{4})/m.exec(says);',
      '    if (found) {',
      '      how.push("--edition", found[1]);',
      '    }',
      '    const up = dirname(at);',
      '    at = up === at ? "" : up;',
      '  }',
      '  const input = readFileSync(file);',
      '  const given = { ...quiet, input, cwd: dirname(file) };',
      '  const { status, stdout } = spawnSync("rustfmt", how, given);',
      '  if (status === 0 && stdout.length && !input.equals(stdout)) {',
      '    writeFileSync(file, stdout);',
      '  }',
      '}'] : []),
  )
}

function protectHook(locks: string[]) {
  return lines(
    `// Keeps Claude Code from editing files by hand that are not for it: secrets${locks.length ? ', keys' : ' and'}`,
    `// ${locks.length ? 'and lock files. It is told why, so it asks you or takes the right way instead.' : 'keys. It is told why, so it asks you instead.'}`,
    'import { basename } from "node:path";',
    'import process from "node:process";',
    '',
    ...(locks.length ? ['// What each lock file is written by.', 'const LOCKS = new Map();', ...locks.map((l) => `LOCKS.set("${l}", "${LOCKS[l]}");`)] : []),
    'const EXAMPLE = /\\.(?:example|sample|template|dist|defaults?)$/i;',
    'const KEY = /\\.(?:pem|key|p12|pfx|jks|keystore)$|^id_(?:rsa|ecdsa|ed25519)$/i;',
    '', ...INPUT,
    'const { tool_input: input = {} } = JSON.parse(text);',
    'const name = basename(input.file_path ?? input.notebook_path ?? "");',
    '',
    'let why = "";',
    'if (/^\\.env(?:\\..+)?$/i.test(name) && !EXAMPLE.test(name)) {',
    '  why = `${name} holds secrets. Tell the user which line to change.`;',
    '}',
    'if (KEY.test(name)) {',
    '  why = `${name} is a key. Only the user changes it.`;',
    ...(locks.length ? ['}', 'if (LOCKS.has(name)) {', '  why = `${name} is not written by hand. Run ${LOCKS.get(name)} instead.`;'] : []),
    '}',
    '',
    '// Exit code 2 stops the edit and hands the reason to Claude.',
    'if (why) {',
    '  process.stderr.write(why);',
    '  process.exitCode = 2;',
    '}',
  )
}

function checkHook(checks: string[]) {
  return lines(
    '// When Claude Code has edited code and says it is done, the checks below run once,',
    '// and what fails goes back to it, so it is put right before you look.',
    'import { spawn, spawnSync } from "node:child_process";',
    'import { once } from "node:events";',
    'import { existsSync, rmSync, writeFileSync } from "node:fs";',
    'import { tmpdir } from "node:os";',
    'import { join } from "node:path";',
    'import process from "node:process";',
    'import { clearTimeout, setTimeout } from "node:timers";',
    '', ...INPUT,
    'const now = JSON.parse(text);',
    '// Remembers between the two events that code was edited in this conversation.',
    'const id = String(now.session_id).replace(/\\W/g, "");',
    'const edited = join(tmpdir(), `claude-edited-${id}`);',
    'const NOTES = /\\.(?:mdx?|txt|rst)$/i;',
    'const LAST = "Put right what you broke. Name what was broken before.";',
    'const failed = [];',
    '',
    '// Runs one of them for up to 4 minutes, and keeps the end of what it says.',
    'const run = async function (check) {',
    '  const windows = process.platform === "win32";',
    '  const cwd = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();',
    '  // Nobody is there to answer what it asks.',
    '  const stdio = ["ignore", "pipe", "pipe"];',
    '  // Outside Windows it is a group of its own, so all it started can be stopped.',
    '  const how = { cwd, stdio, shell: true, detached: !windows };',
    '  const child = spawn(check, { ...how, windowsHide: true });',
    '  let said = "";',
    '  let late = false;',
    '  const keep = function (part) {',
    '    said = (said + part).slice(-4000);',
    '  };',
    '  const end = function () {',
    '    child.stdout.destroy();',
    '    child.stderr.destroy();',
    '  };',
    '  const stop = function () {',
    '    late = true;',
    '    if (windows) {',
    '      const all = ["/pid", String(child.pid), "/t", "/f"];',
    '      spawnSync("taskkill", all, { windowsHide: true });',
    '    }',
    '    if (!windows) {',
    '      process.kill(-child.pid, "SIGKILL");',
    '    }',
    '    end();',
    '  };',
    '  child.stdout.setEncoding("utf8").on("data", keep);',
    '  child.stderr.setEncoding("utf8").on("data", keep);',
    '  let timer = setTimeout(stop, 240_000);',
    '  // A program it leaves running does not hold up the end.',
    '  const left = function () {',
    '    clearTimeout(timer);',
    '    timer = setTimeout(end, 2000);',
    '  };',
    '  child.on("exit", left);',
    '  const [code] = await once(child, "close");',
    '  clearTimeout(timer);',
    '  if (late) {',
    '    failed.push(`${check} did not finish in 4 minutes.`);',
    '  }',
    '  if (!late && code !== 0) {',
    '    failed.push(`${check} fails:\\n${said.trim()}`);',
    '  }',
    '};',
    '',
    'const after = now.hook_event_name === "PostToolUse";',
    'if (after && !NOTES.test(now.tool_input?.file_path ?? "")) {',
    '  writeFileSync(edited, "");',
    '}',
    'if (!after && existsSync(edited)) {',
    '  rmSync(edited, { force: true });',
    '  // It was sent back once already: what is still wrong is for you to see.',
    '  if (!now.stop_hook_active) {',
    ...checks.map((c) => `    await run(${JSON.stringify(c)});`),
    '  }',
    '  if (failed.length) {',
    '    const reason = failed.concat(LAST).join("\\n\\n");',
    '    const answer = { decision: "block", reason };',
    '    process.stdout.write(JSON.stringify(answer));',
    '  }',
    '}',
  )
}

const head = (name: string, description: string, more: string[] = []) => ['---', `name: ${name}`, `description: ${description}`, ...more, '---', '']

function checkSkill(f: ProjectFacts) {
  const steps = [f.run.types && ['Types', f.run.types], f.run.lint && ['Lint', f.run.lint], f.run.test && ['Tests', f.run.test], f.run.build && ['Build', f.run.build]].filter((s): s is string[] => !!s)
  return lines(
    ...head('check-project', 'Runs the checks of this project in the right order and puts right what fails. Use it before a change is called done, before a commit, and when the user asks whether everything still works.'),
    '# Check the project', '',
    'Run these in the folder of the project, one after the other. Stop at the first that fails and put it right before you go on.', '',
    ...steps.map(([what, command], i) => `${i + 1}. ${what}: ${code(command)}`), '',
    '## When one fails', '',
    '- Read the first error before the last. Later ones often follow from it.',
    '- Look at `git diff` to see whether the change at hand caused it. If it failed before, say so and ask before you go into it.',
    '- Fix the cause. Do not skip or loosen a test, cast a type away or switch a rule off to get past it. If that looks like the only way, stop and ask.',
    '- Run the same check again, then carry on with the next.', '',
    '## What to say at the end', '',
    'Each command with how it ended, and for the tests how many ran. Name what did not run and why.',
  )
}

function testSkill(f: ProjectFacts) {
  const t = f.tests!
  const where = folderOf(t.like)
  return lines(
    ...head('write-tests', 'Writes tests the way this project does. Use it when the user asks for tests, after a bug was fixed, and for new code that has none.'),
    '# Write tests', '',
    `${t.with ? `This project tests with ${t.with}. ` : ''}${code(t.like)} shows what a test looks like here. Read it before you write one, and follow its imports, its names and the way it sets things up.`, '',
    '1. Read the code under test and write down what it promises: the usual case, the edges, and what it does with input that is wrong.',
    `2. Put the test ${t.beside ? 'beside the file it covers' : where ? `where the others are, in ${code(where)}` : 'beside the others'}, named the way the others are.`,
    '3. Give each promise a test of its own, named after what should happen. Check what comes out, not how the code gets there.',
    t.one ? `4. Run only the file you are working on, for example ${code(t.one)}.` : '4. Run the tests and read what they print.',
    '5. Break the code on purpose for a moment and see the test fail, then put it back. A test that cannot fail proves nothing.',
    `6. Run all of them: ${code(f.run.test!)}.`, '',
    'If a test shows a real bug, say so and leave the test as it is. Do not bend the test until it passes.',
  )
}

function partSkill(f: ProjectFacts) {
  const { dir, like } = f.parts!
  const checks = list([f.run.types, f.run.lint])
  return lines(
    ...head('new-component', 'Adds a component to the interface the way this project builds them. Use it when the user asks for a new component, or when a part of a screen is worth one of its own.'),
    '# Add a component', '',
    `The components are in ${code(dir)}. ${code(like)} shows how one looks here. Read it and one more before you write.`, '',
    '1. Look for one that does this already, or nearly. Adding to it is better than a second one.',
    '2. Name it after what it is, not after where it is used, and put it beside the others with the files the others have, such as styles, stories or tests.',
    '3. Take props, types, styles and exports from the others. Bring in no library and no way of styling that is not used here yet.',
    '4. Draw every state it can be in: loading, empty, an error, switched off, one entry, hundreds of them, a very long name.',
    '5. Make it work without a mouse: a real button or link, a label for every field and icon, and a focus that can be seen.',
    '6. Use it in the place it was asked for, and look at it in a narrow and in a wide window.',
    checks.length > 0 && `7. Run ${inWords(checks.map(code))}.`,
  )
}

type Base = { sign: string; name: string; make: string; apply: string; python?: boolean }
const DATABASES: Base[] = [
  { sign: 'prisma', name: 'Prisma', make: 'npx prisma migrate dev --create-only --name what_changes', apply: 'npx prisma migrate dev' },
  { sign: 'drizzle', name: 'Drizzle', make: 'npx drizzle-kit generate --name what_changes', apply: 'npx drizzle-kit migrate' },
  { sign: 'supabasemigrations', name: 'Supabase', make: 'npx supabase migration new what_changes', apply: 'npx supabase migration up' },
  { sign: 'alembic', name: 'Alembic', python: true, make: 'alembic revision --autogenerate -m "what changes"', apply: 'alembic upgrade head' },
  { sign: 'django', name: 'Django', python: true, make: 'python manage.py makemigrations', apply: 'python manage.py migrate' },
  { sign: 'rails', name: 'Rails', make: 'bin/rails generate migration WhatChanges', apply: 'bin/rails db:migrate' },
  { sign: 'knex', name: 'Knex', make: 'npx knex migrate:make what_changes', apply: 'npx knex migrate:latest' },
]

function baseSkill(f: ProjectFacts, b: Base) {
  const at = plain(f.signs[b.sign])
  const checks = order(f), run = (command: string) => code((b.python ? inEnvOf((l) => f.locks.includes(l)) : '') + command)
  return lines(
    ...head('create-migration', 'Changes the structure of the database with a migration. Use it when a table, a column or an index has to be added, changed or taken away.'),
    '# Change the database', '',
    `This project uses ${b.name}${at ? `, set up in ${code(b.sign === 'supabasemigrations' ? 'supabase/migrations' : b.sign === 'rails' ? 'db/migrate' : at)}` : ''}.`, '',
    '1. Say what changes, and what happens to the rows that are there. A new column that may not be empty needs a default or a step that fills it. A renamed column must not turn into one that is dropped and one that is added.',
    `2. Change the schema or the models first where the project has them, then make the migration: ${run(b.make)}, with a name that says what it does.`,
    '3. Read what it wrote line by line. Look for tables or columns that are dropped, for locks on large tables, and for new foreign keys without an index.',
    `4. Run it on the local database: ${run(b.apply)}. Look at the address in the settings first. A shared or live database is for the user, never for you.`,
    '5. Put right what reads and writes those tables.',
    checks.length > 0 && `6. Run ${inWords(checks.map(code))}.`, '',
    'Never change or delete a migration that others may have run. Write another one.',
  )
}

const notesSkill = (file: string) => lines(
  ...head('release-notes', 'Writes what changed since the last release for the people who use this project. Use it when a release is prepared or the user asks what is new.'),
  '# Write the release notes', '',
  `1. Read the newest entries in ${code(file)} for their form, and find the last release there or with \`git describe --tags --abbrev=0\`.`,
  '2. Read what came after it: `git log --no-merges <last release>..HEAD`, and the diff wherever a message does not say enough.',
  '3. Keep what somebody who uses it will notice. Leave out clean-ups, tests and work on the build.',
  '4. Write one line for each, in the words of the people who use it: what they can do now, or what no longer goes wrong. No commit hashes, no names of functions.',
  '5. Put what breaks for them first, with what to do about it.',
  `6. Add the entry at the top of ${code(file)} in the form of the others, and leave it uncommitted for the user to read.`,
)

const reviewer = (name: string, description: string) => head(name, description, ['tools: Read, Grep, Glob, Bash', 'model: inherit'])

function codeReviewer(f: ProjectFacts) {
  const checks = list([f.run.types, f.run.lint, f.run.test])
  return lines(
    ...reviewer('code-reviewer', 'Reads a change with fresh eyes before it is called done. Use it after code was written or changed, before a commit and before a pull request.'),
    `You review one change in this project${f.stack.length ? `, which is made with ${inWords(f.stack)}` : ''}. Somebody else wrote it. You do not edit files: you find what is wrong and say where.`, '',
    '1. Run `git status --short` and `git diff HEAD` to see the change. Read the changed files around it, and the code that calls them.',
    '2. Say what the change is meant to do. If it does more than that, or less, that is a finding.',
    '3. Look for these, in this order: wrong results and crashes with input that really occurs, errors nobody hears of, two things that happen at the same time, input from outside that is not checked, callers for whom something changed without anyone looking, tests that are missing or cannot fail.',
    '4. Follow each suspicion through the code until you can name the input that goes wrong and what happens then. Drop it if you cannot.',
    checks.length > 0 && `5. Run ${inWords(checks.map(code))} and quote what fails.`, '',
    'Report what you found, the worst first: the file and line, the input and what goes wrong, and the smallest fix. Leave out style and taste. If you found nothing, say so in one line and name what you looked at.',
  )
}

function securityReviewer(f: ProjectFacts) {
  return lines(
    ...reviewer('security-reviewer', 'Looks at a change the way an attacker would. Use it when code for logins, permissions, payments, uploads, webhooks or other input from outside was written or changed.'),
    'You look for ways to misuse this project. You do not edit files, you send nothing to a live system, and you never repeat a secret you come across: name the file and line.', '',
    '1. Run `git diff HEAD` and find where input from outside comes in: routes, forms, webhooks, files, messages.',
    '2. Follow it to where it is used. Look for a missing check of who is asking and whether it is theirs, and for SQL, shell commands, paths, HTML, addresses and redirects that are put together from it.',
    '3. Look at what guards it: how passwords are hashed, whether tokens end, how cookies are set, whether trying again and again is stopped.',
    f.signs.payments && '4. For payments, look at whether amount and currency come from the server, whether webhooks are checked for their signature, and what happens when one arrives twice.',
    `${f.signs.payments ? 5 : 4}. Look for keys, tokens and passwords in the code, in logs, in error messages and in what the browser gets.`, '',
    'Report only what you can show a way to misuse, the worst first: the file and line, the steps an attacker takes, what they get out of it, and the smallest fix. Put what you could not follow to the end in a list of its own.',
  )
}

const screenReviewer = () => lines(
  ...reviewer('ui-reviewer', 'Checks a screen for what people run into. Use it after a page or a component was added or changed.'),
  'You check the screens a change touches. You do not edit files: you say what goes wrong for whom.', '',
  '1. Run `git diff HEAD` to see which pages and components changed, and read them with their styles.',
  '2. Keyboard: whatever can be clicked is a real button or link, Tab reaches it in an order that makes sense, the focus can be seen, and Escape closes what opened on top.',
  '3. Screen reader: fields and icon buttons have a label, headings are in order, pictures say what they show, and what changes by itself is announced.',
  '4. States: loading, empty, an error, switched off, one entry, a thousand entries, a very long name.',
  '5. Space: nothing is cut off or overlaps at 320 pixels wide and with text at twice its size.',
  '6. Colour: text has a contrast of at least 4.5 to 1 with what is behind it in every theme, and nothing is said by colour alone.',
  '7. Motion: what moves stands still for people who asked for less of it.', '',
  'Report what you found, the worst first: the file and line, who runs into it and how, and the smallest fix.',
)

// ---- Where it goes

export const SETTINGS: Record<SetupScope, string> = { me: '.claude/settings.local.json', everyone: '.claude/settings.json' }
export const SERVERS_FILE = '.mcp.json'
// Claude Code reads skills from its own folder, the other agents from the one they share.
export const SKILL_ROOTS = ['.claude/skills', '.agents/skills']
// The first Claude Code that starts a hook without a shell, as these are written.
export const CLAUDE_MIN = '2.1.139'
export const hookFile = (id: string) => `.claude/hooks/${id}.mjs`
export const agentFile = (id: string) => `.claude/agents/${id}.md`
export const skillFile = (root: string, id: string) => `${root}/${id}/SKILL.md`
// Whether those it is for have it already. A server is in two places, and each has its own.
export const has = (i: SetupItem, r: SetupRow, scope: SetupScope) => (i.kind === 'mcp' ? !!r[scope] : !!r.everyone || (!!r.me && (scope === 'me' || i.kind === 'flow')))
// The files that are an offer's alone.
export const filesOf = (i: SetupItem) => (i.kind === 'hook' ? [hookFile(i.id)] : i.kind === 'skill' ? SKILL_ROOTS.map((r) => skillFile(r, i.id)) : i.kind === 'agent' ? [agentFile(i.id)] : [])
// How the settings name the project. A person's own do it by its whole path: in a worktree Claude Code
// reads those of the main folder, while the variable stands for the worktree, which has no such file.
export const placeOf = (f: ProjectFacts, scope: SetupScope) => (scope === 'me' ? f.at : '${CLAUDE_PROJECT_DIR}')

type Json = Record<string, any>
const handler = (id: string, on: HookOn, at: string) => ({ ...(on.matcher ? { matcher: on.matcher } : {}), hooks: [{ type: 'command', command: 'node', args: [`${at}/${hookFile(id)}`], timeout: on.timeout }] })
const hooksOf = (i: { id: string; on: HookOn[] }, at: string) => ({ hooks: Object.fromEntries(i.on.map((on) => [on.event, [handler(i.id, on, at)]])) })

// A server as the project's own list has it. A key is named, never written down: everybody has their
// own in the environment. Without one, only that server fails and the others still start.
export function serverOf(t: CatalogTool) {
  const mine = (t.secrets ?? []).filter((s) => !s.optional && s.env)
  return {
    command: t.run,
    args: t.args,
    ...(mine.length ? { env: Object.fromEntries(mine.map((s) => [s.env!, `\${${s.env}:-}`])) } : {}),
  }
}
// The names everybody has to have in their environment for it.
export const namesFor = (t: CatalogTool) => (t.secrets ?? []).flatMap((s) => (!s.optional && s.env ? [s.env] : []))

// What a click writes, to be read before it: files of their own, and what is added to one that may
// be there already. Nothing for what goes into Wolfpack itself, which about says in words.
export type Written = { path: string; text: string; added?: boolean }
export function writes(i: SetupItem, scope: SetupScope, f: ProjectFacts): Written[] {
  if (i.kind === 'mcp') return scope === 'everyone' ? [{ path: SERVERS_FILE, text: tidy({ mcpServers: { [i.id]: serverOf(i.tool) } }, f.style), added: true }] : []
  if (i.kind === 'flow') return []
  const own: Written[] = filesOf(i).map((path) => ({ path, text: i.text }))
  return i.kind === 'hook' ? [...own, { path: SETTINGS[scope], text: tidy(hooksOf(i, placeOf(f, scope)), f.style), added: true }] : own
}
// The same in words, for what is no file.
export const inside = (i: SetupItem, scope: SetupScope, name: (agent: string) => string): string | undefined =>
  i.kind === 'mcp' && scope === 'me' ? `Switched on under Tools in the Library, for your agents in every room: ${[i.tool.run, ...i.tool.args].join(' ')}`
    : i.kind === 'flow' ? i.flow.steps.map((s, n) => `${i.flow.steps.length > 1 ? `${n + 1}. ` : ''}${s.to ? `${name(s.to)}: ` : ''}${s.text}`).join('\n\n') : undefined

// ---- Files that are there already

// JSON the way Prettier and Biome write it: a list of plain values on one line where it fits. lead and
// after: what stands before it on its line and behind it.
export function tidy(v: unknown, s: Pick<CodeStyle, 'json' | 'wide' | 'step'>, at = '', lead = 0, after = 0): string {
  if (!v || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  const rows = Array.isArray(v) ? v.map((x) => ({ key: '', x })) : Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => ({ key: `${JSON.stringify(k)}: `, x }))
  const [open, close] = Array.isArray(v) ? '[]' : '{}'
  if (!rows.length) return open + close
  if (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object')) {
    const one = `[${v.map((x) => JSON.stringify(x)).join(', ')}]`
    if (lead + one.length + after <= s.wide) return one
  }
  const deeper = at + s.json, wide = deeper.replace(/\t/g, ' '.repeat(s.step)).length
  return `${open}\n${rows.map(({ key, x }, n) => deeper + key + tidy(x, s, deeper, wide + key.length, n < rows.length - 1 ? 1 : 0)).join(',\n')}\n${at}${close}`
}

// Changes a JSON file and keeps everything else it holds, how far it goes in and how its lines end.
// A new one is set out as the project's style has it. Nothing comes back when nothing is left in it.
// Throws where it cannot be read.
export function changed(text: string | undefined, change: (data: Json) => void, style: CodeStyle): string | undefined {
  const body = (text ?? '').replace(/^\uFEFF/, '')
  const parsed: unknown = body.trim() ? JSON.parse(body) : {}
  const data = obj(parsed)
  if (!data) throw new Error('not an object')
  const flat = body.replace(/\r\n/g, '\n').trim()
  const tab = /^[ \t]+(?=")/m.exec(flat)?.[0] ?? style.json
  const plainly = (v: unknown) => JSON.stringify(v, null, tab)
  const write = flat && plainly(data) === flat ? plainly : (v: unknown) => tidy(v, { ...style, json: tab })
  change(data)
  if (!Object.keys(data).length) return undefined
  const out = write(data) + (!flat || body.slice(body.trimEnd().length).includes('\n') ? '\n' : '')
  return (text?.startsWith('\uFEFF') ? '\uFEFF' : '') + ((flat ? /\r\n/.test(body) : style.crlf) ? out.replace(/\n/g, '\r\n') : out)
}

const words = (h: any): string => [h?.command, ...(Array.isArray(h?.args) ? h.args : [])].filter((x) => typeof x === 'string').join(' ').replace(/\\/g, '/')
const groups = (data: Json, event: string): any[] => (Array.isArray(data.hooks?.[event]) ? data.hooks[event] : [])
const handlers = (data: Json, event: string) => groups(data, event).flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks : []))
// One that is started the way it is written here, whatever its time limit. A person's own of the same name
// is started in a way of its own.
const runs = (id: string) => (h: any) => h?.command === 'node' && Array.isArray(h.args) && h.args.length === 1 && words(h).endsWith(`/${hookFile(id)}`)

const events = (data: Json) => Object.keys(obj(data.hooks) ?? {})

// Whether these settings start a hook at all, and whether they do so for everything it listens to and
// from where its file is.
export const starts = (data: Json, i: { id: string }) => events(data).some((e) => handlers(data, e).some(runs(i.id)))
export const hooked = (data: Json, i: { id: string; on: HookOn[] }, at: string) => i.on.every((on) => handlers(data, on.event).some((h) => runs(i.id)(h) && h.args[0] === `${at}/${hookFile(i.id)}`))
// Whether one of its entries is word for word what is written here, wherever the project was then.
export const asWritten = (data: Json, i: { id: string; on: HookOn[] }) => i.on.some((on) => groups(data, on.event).some((g) => {
  const at = String(g?.hooks?.[0]?.args?.[0]).slice(0, -hookFile(i.id).length - 1)
  return JSON.stringify(g) === JSON.stringify(handler(i.id, on, at))
}))
// Whether another one there does the same already, or starts the same file in a way of its own.
export const alike = (data: Json, i: { id: string; on: HookOn[]; like: RegExp }) => handlers(data, i.on.at(-1)!.event).some((h) => !runs(i.id)(h) && (i.like.test(words(h)) || words(h).includes(hookFile(i.id))))

export function hookIn(data: Json, i: { id: string; on: HookOn[] }, at: string) {
  // One that is started for all it listens to stays as it is, with a time limit the person has set.
  if (hooked(data, i, at)) return
  hookOut(data, i)
  if (data.hooks !== undefined && !obj(data.hooks)) throw new Error('hooks is not what it should be')
  const hooks: Json = (data.hooks ??= {})
  for (const on of i.on) {
    if (hooks[on.event] !== undefined && !Array.isArray(hooks[on.event])) throw new Error(`hooks.${on.event} is not a list`)
    hooks[on.event] = [...(hooks[on.event] ?? []), handler(i.id, on, at)]
  }
}

// Takes one out again, and the lists that were only there for it.
export function hookOut(data: Json, i: { id: string }) {
  const hooks = obj(data.hooks)
  if (!hooks) return
  for (const event of Object.keys(hooks)) {
    if (!Array.isArray(hooks[event]) || !handlers(data, event).some(runs(i.id))) continue
    hooks[event] = hooks[event].map((g: any) => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter((h: unknown) => !runs(i.id)(h)) } : g)).filter((g: any) => !Array.isArray(g?.hooks) || g.hooks.length)
    if (!hooks[event].length) delete hooks[event]
  }
  if (!Object.keys(hooks).length) delete data.hooks
}

// The same server under any name: the package it starts is what tells it.
export function servedBy(data: Json, t: CatalogTool): { name: string; ours: boolean } | undefined {
  const pack = (args: unknown) => (Array.isArray(args) ? args.filter((a) => typeof a === 'string').map((a: string) => a.replace(/(?<=.)@[\w.^~-]+$/, '')) : [])
  const key = pack(t.args).find((a) => a !== '-y' && !a.startsWith('--'))
  for (const [name, s] of Object.entries(obj(data.mcpServers) ?? {})) {
    if (name === t.id && JSON.stringify(s) === JSON.stringify(serverOf(t))) return { name, ours: true }
    if (name === t.id || (key && pack(obj(s)?.args).includes(key)) || String(obj(s)?.url ?? '').includes(t.id)) return { name, ours: false }
  }
  return undefined
}
export function serverIn(data: Json, t: CatalogTool) {
  if (data.mcpServers !== undefined && !obj(data.mcpServers)) throw new Error('mcpServers is not what it should be')
  data.mcpServers = { ...data.mcpServers, [t.id]: serverOf(t) }
}
export function serverOut(data: Json, t: CatalogTool) {
  if (!obj(data.mcpServers)) return
  delete data.mcpServers[t.id]
  if (!Object.keys(data.mcpServers).length) delete data.mcpServers
}

// What of these settings was put there from here, in a form that can be compared.
const HOOKS = ['format-on-edit', 'protect-files', 'check-when-done']
export const placed = (data: Json) => JSON.stringify([
  events(data).flatMap((e) => handlers(data, e).filter((h) => HOOKS.some((id) => runs(id)(h))).map((h) => [e, h])), CATALOG.filter((t) => servedBy(data, t)?.ours).map((t) => t.id),
])

// ---- What is said about it

const byKind = (items: SetupItem[]) => KINDS.flatMap((k) => { const mine = items.filter((i) => i.kind === k.id); return mine.length ? [{ ...k, mine }] : [] })
const madeWith = (f: ProjectFacts) => (f.stack.length ? ` It is made with ${inWords(f.stack)}.` : '')

const findings = (f: ProjectFacts) => {
  const all = byKind(itemsFor(f))
  if (!all.length) return `${madeWith(f)} Nothing in it calls for a hook, a skill or a tool yet.`
  return `${madeWith(f)} What fits it: ${all.map((k) => `${k.name}: ${k.mine.map((i) => i.name).join(', ')}`).join('. ')}.`
}
// For the room of an older Wolfpack, exports and a phone.
export const outcome = (f: ProjectFacts) => `Looked through the project.${findings(f)}`

// And where there is no card to click on, as on a phone.
export const afar = (e: { text: string; setup?: ProjectFacts }) => `${e.text}${e.setup && itemsFor(e.setup).length ? ' You can set it up in this room on the computer.' : ''}`

// The same for the agents in the room, who may be asked about it and are not asked to do it.
export const told = (f: ProjectFacts) => `[The person had Wolfpack look through this project.${findings(f)}${itemsFor(f).length ? ' Some of it may be set up already, which .claude/ and .mcp.json show. The person sees them on a card with what each would write, and sets up the ones they want with a click. A line in the room says so for each that is.' : ''}]`

// "the hooks Format on edit and Protect files, and the skill /check-project"
export const named = (items: SetupItem[]) => {
  const parts = byKind(items).map((k) => `the ${k.one}${k.mine.length > 1 ? 's' : ''} ${inWords(k.mine.map((i) => i.name))}`)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}` : parts[0] ?? ''
}
// git: whether the project is in git, so that there is something to commit.
export const done = (items: SetupItem[], scope: SetupScope, git: boolean) => {
  const mine = items.filter((i) => scope === 'me' || i.kind === 'flow'), shared = items.filter((i) => !mine.includes(i))
  return list([
    shared.length > 0 && `Set up for everyone on this project: ${named(shared)}. The files are in the project${git ? ' and not committed yet' : ''}.`,
    mine.length > 0 && `Set up for you: ${named(mine)}.`,
  ]).join(' ')
}

// For the crew, when what a look at the files finds is not enough.
export const lookFurther = (f: ProjectFacts) => {
  const has = itemsFor(f).map((i) => i.name)
  return `Go through this project and tell me what else would help agents here: hooks, skills, MCP servers, subagents or work that should run on a schedule.${has.length ? ` Wolfpack has offered these already, so leave them out: ${has.join(', ')}.` : ''} Look for what is done again and again, what goes wrong often, and what only this project has. Name at most two of each kind, each with the place in the code or the history that speaks for it and what it would take. Change nothing yet. I will say which ones to set up.`
}
