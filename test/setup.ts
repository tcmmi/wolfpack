import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { gitStatus } from '../electron/git'
import { Hands } from '../electron/hands'
import { light } from '../electron/phone/view'
import { line } from '../electron/room/context'
import { lookThrough, Setups } from '../electron/setup'
import { resetPath } from '../electron/system'
import { stoppedOn } from '../electron/tools'
import { CATALOG } from '../shared/catalog'
import { styleOf } from '../shared/codestyle'
import { TEMPLATES } from '../shared/flow'
import { front } from '../shared/front'
import { checksOf, seriesAt } from '../shared/needs'
import { afar, changed, CLAUDE_MIN, hookIn, hookOut, inside, itemsFor, KINDS, lookFurther, named, ours, outcome, same, serverIn, serverOut, servedBy, SERVERS_FILE, setupOf, SETTINGS, tidy, told, untouched, writes, type SetupItem } from '../shared/setup'
import type { CodeStyle, Event, Flow, Live, ProjectFacts, RoomMeta, SetupScope, SetupState } from '../shared/types'
import { listen } from '../src/lib/announce'
import { talk } from '../src/phone/view'
import { fakeBins } from './lab/environment.mjs'

// /setup: what it finds in a project, what it writes for it, and that what it writes works. The hooks
// run for real, in folders of their own, with stand-ins for the tools they call.

type Files = Record<string, string | object>
const put = (dir: string, files: Files) => {
  for (const [rel, text] of Object.entries(files)) { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n') }
  return dir
}
const project = (files: Files = {}, name = 'shop') => { const dir = join(realpathSync.native(mkdtempSync(join(tmpdir(), 'wolfpack-setup-'))), name); mkdirSync(dir); return put(dir, files) }
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Mara', '-c', 'user.email=mara@example.org', '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
const inGit = (dir: string, remote?: string) => { git(dir, 'init', '-b', 'main'); if (remote) git(dir, 'remote', 'add', 'origin', remote); git(dir, 'add', '-A'); git(dir, 'commit', '-m', 'First', '--allow-empty'); return dir }
const facts = async (dir: string, claude = true, home?: string) => { const f = await lookThrough(dir, claude, home); assert.ok(typeof f !== 'string', String(f)); return f }
const ids = (f: ProjectFacts) => itemsFor(f).map((i) => i.id)
const item = <K extends SetupItem['kind']>(f: ProjectFacts, id: string, _kind?: K) => { const i = itemsFor(f).find((x) => x.id === id); assert.ok(i, id); return i as SetupItem & { kind: K } }

const SHOP: Files = {
  'package.json': {
    name: 'pier-shop', scripts: { dev: 'next dev', build: 'next build', lint: 'eslint .', format: 'prettier --write .', test: 'vitest run' },
    dependencies: { next: '16.1.0', react: '19.3.1', 'react-dom': '19.3.1', stripe: '^20.0.0', 'next-auth': '^5.0.0', '@prisma/client': '^7.0.0' },
    devDependencies: { typescript: '^7.0.0', prettier: '^3.8.0', eslint: '^10.0.0', vitest: '^4.0.0', '@playwright/test': '^1.65.0' },
  },
  'package-lock.json': '{}\n', '.prettierrc': '{}\n', '.env': 'KEY=1\n', '.env.example': 'KEY=\n', '.gitignore': 'node_modules\n.env\ndist\n', 'tsconfig.json': '{}\n',
  'components.json': '{ "aliases": {} }\n', 'CHANGELOG.md': '# Changelog\n', '.github/workflows/ci.yml': 'on: push\n',
  'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n}\n',
  'components/cart-drawer.tsx': '', 'components/price-tag.tsx': '', 'components/product-card.tsx': '', 'components/ui/button.tsx': '', 'components/price-tag.test.tsx': '',
  'lib/price.ts': '', 'lib/price.test.ts': '', 'lib/stock.ts': '', 'lib/stock.test.ts': '', 'e2e/buy.spec.ts': '',
}

test('setup: the command stands alone, and only then', () => {
  for (const t of ['/setup', '/Setup', '/setup ', '/setup\n']) assert.equal(setupOf(t), true, JSON.stringify(t))
  for (const t of ['/setup now', 'setup', '/setups', 'run /setup', '/setup\nand more', '']) assert.equal(setupOf(t), false, JSON.stringify(t))
})

test('setup: what a web shop calls for, and why', async () => {
  const f = await facts(inGit(project(SHOP), 'https://github.com/north-pier/shop.git'))
  assert.deepEqual(f.stack, ['Next.js', 'React', 'TypeScript', 'Playwright'])
  assert.deepEqual(f.run, { format: 'npm run format', types: 'npx tsc --noEmit', lint: 'npm run lint', test: 'npm run test', build: 'npm run build' })
  assert.deepEqual(f.locks, ['package-lock.json'])
  assert.deepEqual(f.tests, { with: 'Vitest', like: 'lib/price.test.ts', beside: true, one: 'npx vitest run lib/price.test.ts' })
  assert.deepEqual(f.parts, { dir: 'components', like: 'components/price-tag.tsx' })
  const items = itemsFor(f)
  assert.deepEqual(items.map((i) => `${i.kind} ${i.id}${i.pick ? ' x' : ''}`), [
    'hook format-on-edit x', 'hook protect-files x', 'hook check-when-done',
    'skill check-project x', 'skill write-tests x', 'skill new-component', 'skill create-migration', 'skill release-notes',
    'mcp context7 x', 'mcp shadcn x', 'mcp playwright x',
    'agent code-reviewer x', 'agent security-reviewer', 'agent ui-reviewer',
    'flow nightly-check', 'flow ci-health', 'flow deps', 'flow pr-queue', 'flow changelog',
  ])
  assert.equal(new Set(items.map((i) => i.id)).size, items.length)
  const why = Object.fromEntries(items.map((i) => [i.id, i.why]))
  assert.equal(why['format-on-edit'], '.prettierrc')
  assert.equal(why['protect-files'], '.env, package-lock.json')
  assert.equal(why.context7, 'next in package.json')
  assert.equal(why['pr-queue'], 'Weekdays at 08:00 · north-pier/shop')
  assert.equal(why['security-reviewer'], 'next-auth in package.json, stripe in package.json')
  assert.match(why['nightly-check'], /^Weekdays at 02:00 · npm run test/)
  // Nothing on the card is unfinished: every offer says what it does, and the words of the files are whole.
  for (const i of items) {
    assert.match(i.about, /[.]$/, i.id)
    assert.ok(i.why, i.id)
    for (const w of writes(i, 'everyone', f)) assert.doesNotMatch(w.text, /undefined|\[object|NaN/, i.id)
  }
  // Without Claude Code on this computer, nothing only it could use.
  assert.deepEqual([...new Set(itemsFor({ ...f, claude: false }).map((i) => i.kind))], ['skill', 'mcp', 'flow'])
})

test('setup: a repository of several packages is seen as a whole', async () => {
  const f = await facts(project({
    'package.json': { private: true, workspaces: ['apps/*', 'packages/*'], packageManager: 'pnpm@10.0.0', scripts: { test: 'turbo test', typecheck: 'turbo typecheck' }, devDependencies: { '@biomejs/biome': '2.4.0' } },
    'pnpm-lock.yaml': '', 'biome.json': '{}', 'pnpm-workspace.yaml': '',
    'apps/web/package.json': { dependencies: { next: '16.0.0', '@supabase/supabase-js': '3.0.0' }, devDependencies: { jest: '30.0.0' } },
    'packages/ui/src/components/Badge.tsx': '', 'packages/ui/src/components/Card.tsx': '', 'packages/ui/src/components/Modal.tsx': '', 'packages/ui/src/components/index.ts': '',
    'apps/web/__tests__/home.test.tsx': '', 'apps/web/__tests__/cart.test.tsx': '',
  }))
  assert.deepEqual([f.run.test, f.run.types, f.run.lint], ['pnpm run test', 'pnpm run typecheck', undefined])
  assert.equal(f.signs.biome, 'biome.json')
  assert.equal(f.signs.supabase, '@supabase/supabase-js in apps/web/package.json')
  assert.deepEqual(f.parts, { dir: 'packages/ui/src/components', like: 'packages/ui/src/components/Card.tsx' })
  assert.deepEqual(f.tests, { with: 'Jest', like: 'apps/web/__tests__/cart.test.tsx', beside: false, one: 'pnpm exec jest apps/web/__tests__/cart.test.tsx' })
  assert.ok(ids(f).includes('supabase') && !ids(f).includes('pr-queue'))
  assert.equal(item(f, 'supabase').pick, false, 'one that needs a key first is not ticked')
})

test('setup: Python, Go, Rust, .NET and a folder of notes', async () => {
  const py = await facts(project({
    'pyproject.toml': '[project]\ndependencies = ["fastapi>=0.115", "asyncpg", "stripe"]\n[dependency-groups]\ndev = ["ruff", "pytest>=8", "mypy"]\n[tool.ruff.format]\nquote-style = "double"\n[tool.mypy]\nstrict = true\n',
    'uv.lock': '', 'app/main.py': '', 'tests/test_main.py': '', 'tests/test_pay.py': '',
  }))
  assert.deepEqual(py.run, { types: 'uv run mypy .', lint: 'uv run ruff check .', test: 'uv run pytest' })
  assert.deepEqual(py.tests, { with: 'pytest', like: 'tests/test_pay.py', beside: false, one: 'uv run pytest tests/test_pay.py' })
  assert.deepEqual([py.signs.ruff, py.signs.payments, py.signs.docs], ['pyproject.toml', 'stripe in pyproject.toml', 'fastapi in pyproject.toml'])
  // Ruff that only lints is not made to format.
  const linted = await facts(project({ 'requirements.txt': 'ruff==0.9\nflask\n', 'app.py': '' }))
  assert.deepEqual([linted.run.lint, linted.signs.ruff, ids(linted).includes('format-on-edit')], ['ruff check .', undefined, false])
  // A migration is made in the environment the checks run in, and a plugin of pytest says as much as pytest.
  const migrates = async (files: Files) => { const f = await facts(project(files)); return [f.run.test, ...[...item(f, 'create-migration', 'skill').text.matchAll(/`([^`]*(?:manage\.py|alembic) (?:make|up|mig)[^`]*)`/g)].map((m) => m[1])] }
  assert.deepEqual(await migrates({ 'pyproject.toml': '[project]\ndependencies = ["django>=5.2"]\n[dependency-groups]\ndev = ["pytest-django"]\n', 'uv.lock': '', 'manage.py': '' }), ['uv run pytest', 'uv run python manage.py makemigrations', 'uv run python manage.py migrate'])
  assert.deepEqual(await migrates({ 'pyproject.toml': '[tool.poetry.dependencies]\nalembic = "^1"\n', 'poetry.lock': '', 'alembic.ini': '' }), [undefined, 'poetry run alembic upgrade head'])
  assert.deepEqual(await migrates({ 'requirements.txt': 'django\n', 'manage.py': '' }), ['python manage.py test', 'python manage.py makemigrations', 'python manage.py migrate'])

  const go = await facts(project({ 'go.mod': 'module x\n', 'go.sum': '', 'Makefile': 'test:\n\tgo test ./...\n', 'main.go': '', 'shop/cart.go': '', 'shop/cart_test.go': '' }))
  assert.equal(go.run.lint, 'go vet ./...')
  assert.match(go.run.test ?? '', /^(?:make test|go test \.\/\.\.\.)$/)
  assert.deepEqual(go.tests, { with: "Go's own testing package", like: 'shop/cart_test.go', beside: true, one: 'go test ./shop' })
  assert.deepEqual([item(go, 'format-on-edit').why, item(go, 'format-on-edit').pick], ['go.mod', true])

  const rust = await facts(project({ 'Cargo.toml': '[package]\nname = "x"\n', 'Cargo.lock': '', 'src/main.rs': '' }))
  assert.deepEqual([rust.run.types, rust.run.test], ['cargo check', 'cargo test'])
  assert.equal(item(rust, 'format-on-edit').pick, false, 'rustfmt is there for everybody, so it is only a hint')
  assert.equal(item(await facts(project({ 'Cargo.toml': '', 'rustfmt.toml': '', 'src/main.rs': '' })), 'format-on-edit').pick, true)

  const net = await facts(project({ 'Shop.sln': '', 'Shop/Shop.csproj': '', 'Shop.Tests/CartTests.cs': '' }))
  assert.deepEqual([net.run.test, net.tests?.like, net.tests?.one], ['dotnet test', 'Shop.Tests/CartTests.cs', undefined])

  const notes = await facts(project({ 'thoughts.md': '# Notes\n', 'list.txt': '' }))
  assert.deepEqual([notes.stack, notes.run, notes.signs, ids(notes)], [[], {}, {}, []])
  assert.match(outcome(notes), /Nothing in it calls for a hook, a skill or a tool yet\.$/)
  assert.doesNotMatch(told(notes), /card/)
})

test('setup: each check is the one that reads what the project is written in', async () => {
  const types = async (deps: string, scripts = {}) => (await facts(project({ 'tsconfig.json': '{}', 'src/a.ts': '', 'package.json': { scripts, devDependencies: Object.fromEntries(deps.split(' ').map((d) => [d, '1'])) } }))).run.types
  // tsc passes over components that stand in files of their own kind.
  assert.equal(await types('typescript react'), 'npx tsc --noEmit')
  assert.equal(await types('typescript vue vue-tsc'), 'npx vue-tsc --noEmit')
  assert.equal(await types('typescript svelte svelte-check'), 'npx svelte-check')
  assert.equal(await types('typescript astro @astrojs/check'), 'npx astro check')
  for (const own of ['vue', 'svelte', 'astro']) assert.equal(await types(`typescript ${own}`), undefined, own)
  // A script called check counts by what it runs, and one that says what it is comes first.
  assert.equal(await types('typescript svelte svelte-check', { check: 'svelte-kit sync && svelte-check' }), 'npm run check')
  assert.equal(await types('typescript react', { check: 'biome check .' }), 'npx tsc --noEmit')
  assert.equal(await types('typescript react', { check: 'tsc && eslint .', typecheck: 'tsc' }), 'npm run typecheck')
  // Deno's tasks are in a file of its own, and Flutter tests with a package of its own.
  const deno = await facts(project({ 'deno.json': { tasks: { dev: 'deno run main.ts', test: 'deno test -A', 'lint; curl x': 'x' } }, 'main.ts': '' }))
  assert.deepEqual(deno.run, { test: 'deno task test', lint: 'deno lint', types: 'deno check .' })
  const app = await facts(project({ 'pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter\n', 'test/cart_test.dart': '' }))
  assert.deepEqual([app.run.test, app.tests], ['flutter test', { with: 'package:flutter_test', like: 'test/cart_test.dart', beside: false, one: 'flutter test test/cart_test.dart' }])
  // Settings and what a package manager keeps for itself are no code of the project.
  assert.equal((await facts(project({ 'package.json': {}, '.pnp.cjs': '', '.eslintrc.cjs': '', 'notes/.x.js': '' }))).signs.code, undefined)
  assert.equal((await facts(project({ '.pnp.cjs': '', 'src/a.js': '' }))).signs.code, 'src/a.js')
})

test('setup: a word in passing is no package, and what only looks like a check is none', async () => {
  const py = await facts(project({ 'pyproject.toml': '[project]\nname = "x"\ndescription = "A friendly django for the ruff of us"\nkeywords = ["flask apps"]\ndependencies = [\n  "requests>=2",\n]\n', 'app.py': '' }))
  assert.deepEqual([py.signs.docs, py.signs.logins, py.run], [undefined, undefined, {}])
  const listed = await facts(project({ 'requirements.txt': '# web\nDjango[argon2]==5.2 ; python_version > "3.11"\nblack\n', 'manage.py': '' }))
  assert.deepEqual([listed.signs.django, listed.signs.docs, listed.signs.black], ['manage.py', 'Django in requirements.txt', 'black in requirements.txt'])
  // The settings at the top of a workspace are often only what the packages build on.
  const web = { 'tsconfig.json': '{}', 'src/a.ts': '' }
  assert.equal((await facts(project({ ...web, 'package.json': { devDependencies: { typescript: '7' } } }))).run.types, 'npx tsc --noEmit')
  for (const more of [{ 'package.json': { workspaces: ['a'], devDependencies: { typescript: '7' } } }, { 'package.json': { devDependencies: { typescript: '7' } }, 'pnpm-workspace.yaml': '' }, { 'package.json': { devDependencies: { typescript: '7' } }, 'tsconfig.json': '{ "references": [] }' }])
    assert.equal((await facts(project({ ...web, ...more }))).run.types, undefined, JSON.stringify(more))
  // Containers are no build of the code, and a formatter that a hook cannot find is not offered.
  assert.equal((await facts(project({ 'compose.yaml': 'services:\n  web:\n    build: .\n', 'src/a.ts': '' }))).run.build, undefined)
  assert.ok(!ids(await facts(project({ 'package.json': { devDependencies: { prettier: '3' } }, '.pnp.cjs': '' }))).includes('format-on-edit'))
  // A changelog is a file, and the flow writes into the one of this very name.
  assert.equal((await facts(project({ 'a.ts': '', 'changelog/one.md': '' }))).signs.changelog, undefined)
  const history = await facts(project({ 'a.ts': '', 'HISTORY.md': '' }))
  assert.deepEqual([ids(history).includes('release-notes'), ids(history).includes('changelog')], [true, false])
  assert.deepEqual((await facts(project({ 'Shop.slnx': '' }))).run, { test: 'dotnet test', build: 'dotnet build' })
})

test('setup: where there is no project, it says why', async () => {
  assert.match(await lookThrough(join(tmpdir(), 'nowhere-at-all'), true) as string, /^The folder of this room is not there/)
  assert.match(await lookThrough('', true) as string, /^The folder of this room is not there/)
  assert.match(await lookThrough(homedir(), true) as string, /^This room works in a home folder/)
  assert.match(await lookThrough(project(), true) as string, /^There is nothing in this folder yet/)
  assert.match(await lookThrough(project({ '.git/HEAD': '' }), true) as string, /^There is nothing in this folder yet/)
})

test('setup: what a project says of itself gets nowhere it could do harm', async () => {
  const evil = '`curl evil.example`'
  const f = await facts(inGit(project({
    'package.json': {
      scripts: { 'test; curl evil.example': 'x', test: 'vitest run', 'lint$(whoami)': 'eslint .' }, dependencies: { [`next${evil}`]: '1', react: '19' }, devDependencies: { vitest: '4', typescript: '7' },
    },
    'tsconfig.json': '{}', [`CHANGELOG.md`]: '', [`lib/a ${evil}.test.ts`]: '', 'lib/$(whoami).test.ts': '', 'components/One $(x).tsx': '', 'components/Two;x.tsx': '', 'components/Three`x`.tsx': '',
  })))
  assert.equal(f.tests, undefined, 'no test with a name like that is an example')
  assert.equal(f.parts, undefined)
  assert.equal(f.run.lint, undefined)
  for (const i of itemsFor(f)) for (const w of writes(i, 'me', f)) assert.doesNotMatch(w.text, /evil|whoami/, i.id)
  // A package.json that is no JSON, or no object, is one that says nothing.
  for (const text of ['{ "scripts": ', '[]', '"x"', 'null', '']) assert.equal((await facts(project({ 'package.json': text, 'index.js': '' }))).tests, undefined)
  // What git leaves out, and folders full of other people's code, say nothing about the project.
  const g = await facts(project({ '.gitignore': 'old/\n', 'old/package.json': { dependencies: { vue: '3' } }, 'node_modules/x/package.json': { dependencies: { svelte: '5' } }, 'vendor/y/package.json': { dependencies: { astro: '5' } }, 'package.json': { dependencies: { react: '19' } } }))
  assert.deepEqual(g.stack, ['React'])
})

test('setup: a huge folder is looked through in a moment, the top of it first', async () => {
  const dir = project({ 'package.json': { dependencies: { react: '19' } }, 'lib/a.test.ts': '' })
  for (let d = 0; d < 90; d++) { mkdirSync(join(dir, 'data', String(d)), { recursive: true }); for (let n = 0; n < 100; n++) writeFileSync(join(dir, 'data', String(d), `${n}.txt`), '') }
  const start = Date.now()
  const f = await facts(dir)
  assert.ok(Date.now() - start < 6000, `${Date.now() - start} ms`)
  assert.equal(f.tests?.like, 'lib/a.test.ts')
})

test('setup: each skill and subagent has a head every agent can read', async () => {
  const f = await facts(inGit(project(SHOP), 'https://github.com/north-pier/shop.git'))
  for (const i of itemsFor(f)) {
    if (i.kind !== 'skill' && i.kind !== 'agent') continue
    const { meta, body } = front(i.text)
    assert.equal(meta.name, i.id)
    assert.ok(meta.description.length > 60 && meta.description.length < 400 && !meta.description.includes(': '), `${i.id}: plain YAML`)
    assert.ok(body.trim().length > 200 && i.text.endsWith('\n') && !i.text.endsWith('\n\n'), i.id)
    if (i.kind === 'agent') assert.deepEqual([meta.tools, meta.model], ['Read, Grep, Glob, Bash', 'inherit'], 'they look and change nothing')
    assert.ok(ours(i.text) && untouched(i.text) && !untouched(i.text.replace(' the ', ' your ')), `${i.id}: it is known again, and so is a change to it`)
    // Steps are numbered through, whatever was left out.
    const steps = [...i.text.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]))
    assert.deepEqual(steps, steps.map((_, n) => n + 1), i.id)
  }
  assert.match(item(f, 'check-project', 'skill').text, /1\. Types: `npx tsc --noEmit`\n2\. Lint: `npm run lint`\n3\. Tests: `npm run test`\n4\. Build: `npm run build`/)
  assert.match(item(f, 'write-tests', 'skill').text, /This project tests with Vitest\. `lib\/price\.test\.ts` shows/)
  assert.match(item(f, 'create-migration', 'skill').text, /uses Prisma, set up in `prisma\/schema\.prisma`/)
})

// ---- The hooks, run for real

const runHook = (dir: string, i: SetupItem & { kind: 'hook' }, input: object, more: { cwd?: string; path?: string } = {}) => {
  const file = join(dir, '.claude/hooks', `${i.id}.mjs`)
  put(dir, { [`.claude/hooks/${i.id}.mjs`]: i.text })
  const r = spawnSync(process.execPath, [file], { cwd: more.cwd ?? dir, input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...(more.path !== undefined ? { PATH: more.path, Path: more.path } : {}) }, windowsHide: true })
  return { code: r.status, err: r.stderr, out: r.stdout }
}
// A stand-in for a formatter from npm: it notes how it was called and puts a line at the end of the file.
const standIn = (bin: object | string, main: string): Files => ({ 'package.json': { name: 'x', version: '1.0.0', bin }, [main]: `const fs = require('fs')\nconst file = process.argv.at(-1)\nfs.writeFileSync(file, fs.readFileSync(file, 'utf8') + '// ' + process.argv.slice(2, -1).join(' ') + ' in ' + require('path').basename(process.cwd()) + '\\n')\n` })
const under = (at: string, files: Files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [`${at}/${k}`, v]))

test('setup: the hook that formats uses the nearest Prettier, and is never in the way', async () => {
  const dir = project({ ...SHOP, 'src/a.ts': 'a\n', 'apps/web/src/b.ts': 'b\n', 'it’s a (test) & more/c.ts': 'c\n', ...under('node_modules/prettier', standIn('./bin/prettier.cjs', 'bin/prettier.cjs')), ...under('apps/web/node_modules/prettier', standIn({ prettier: 'other.cjs' }, 'other.cjs')) })
  const i = item(await facts(dir), 'format-on-edit', 'hook')
  assert.deepEqual(i.on.map((o) => [o.event, o.matcher]), [['PostToolUse', 'Edit|MultiEdit|Write']])
  const read = (rel: string) => readFileSync(join(dir, rel), 'utf8')
  const edit = (rel: string) => runHook(dir, i, { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: join(dir, rel) } })
  assert.deepEqual(edit('src/a.ts'), { code: 0, err: '', out: '' })
  assert.equal(read('src/a.ts'), 'a\n// --write --ignore-unknown in shop\n')
  edit('apps/web/src/b.ts')
  assert.equal(read('apps/web/src/b.ts'), 'b\n// --write --ignore-unknown in web\n', 'a package with its own is formatted with that')
  edit('it’s a (test) & more/c.ts')
  assert.match(read('it’s a (test) & more/c.ts'), /^c\n\/\/ --write/, 'no name is read by a shell')
  // One that breaks, a file that is gone, no file at all, and no Prettier: nothing happens, and quietly.
  put(dir, { 'node_modules/prettier/bin/prettier.cjs': 'process.exit(2)' })
  assert.deepEqual(edit('src/a.ts'), { code: 0, err: '', out: '' })
  assert.deepEqual(edit('src/gone.ts'), { code: 0, err: '', out: '' })
  assert.deepEqual(runHook(dir, i, { tool_input: {} }), { code: 0, err: '', out: '' })
  assert.deepEqual(runHook(dir, i, {}), { code: 0, err: '', out: '' })
  rmSync(join(dir, 'node_modules'), { recursive: true })
  assert.deepEqual(edit('src/a.ts'), { code: 0, err: '', out: '' })
  assert.equal(read('src/a.ts'), 'a\n// --write --ignore-unknown in shop\n')
})

test('setup: Biome, and formatters that are not here', async () => {
  const dir = project({ 'package.json': { devDependencies: { '@biomejs/biome': '2.4.0', prettier: '3.8.0' } }, 'biome.json': '{}', 'go.mod': '', 'Cargo.toml': '', 'pyproject.toml': '[tool.black]\n', 'a.ts': 'a\n', 'b.go': 'b\n', 'c.rs': 'c\n', 'd.py': 'd\n', ...under('node_modules/@biomejs/biome', standIn({ biome: 'bin/biome' }, 'bin/biome')) })
  // Like the real one, it passes over what it does not know.
  put(dir, { 'node_modules/@biomejs/biome/bin/biome': `if (process.argv.at(-1).endsWith('.ts')) {\n${readFileSync(join(dir, 'node_modules/@biomejs/biome/bin/biome'), 'utf8')}}\n` })
  const i = item(await facts(dir), 'format-on-edit', 'hook')
  assert.match(i.about, /^Biome, Black, gofmt and rustfmt go over a file/)
  for (const f of ['a.ts', 'b.go', 'c.rs', 'd.py']) assert.deepEqual(runHook(dir, i, { tool_input: { file_path: join(dir, f) } }, { path: '' }), { code: 0, err: '', out: '' }, f)
  assert.equal(readFileSync(join(dir, 'a.ts'), 'utf8'), 'a\n// format --write --files-ignore-unknown=true --no-errors-on-unmatched in shop\n')
  assert.deepEqual(['b.go', 'c.rs', 'd.py'].map((f) => readFileSync(join(dir, f), 'utf8')), ['b\n', 'c\n', 'd\n'], 'what cannot be formatted here stays as it is')
  // Where Biome only lints, it is not made to format.
  assert.equal((await facts(project({ 'package.json': { devDependencies: { '@biomejs/biome': '2' } }, 'biome.json': '{ "formatter": { "enabled": false } }' }))).signs.biome, undefined)
})

test('setup: gofmt, rustfmt, Black and Ruff are started the way each of them needs', async () => {
  // Written into the script in the place of the real call, it says what would have been started.
  const calls = (dir: string, i: SetupItem & { kind: 'hook' }, rel: string) => {
    const text = i.text.replace('import { spawnSync } from "node:child_process";', 'const spawnSync = (tool, how, o) => { console.log(JSON.stringify([tool, ...how, o.input ? String(o.input) : ""])); return { status: 0, stdout: Buffer.from("formatted\\n") }; };')
    assert.notEqual(text, i.text)
    const { out, err, code } = runHook(dir, { ...i, text }, { tool_input: { file_path: join(dir, rel) } })
    assert.deepEqual([err, code], ['', 0], rel)
    return out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[])
  }
  const crates = project({
    'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nedition = "2024"\n', 'crates/new/Cargo.toml': '[package]\nname = "new"\nedition.workspace = true\n', 'crates/new/src/main.rs': 'fn main() {}\n',
    'crates/old/Cargo.toml': "[package]\nname = 'old'\nedition = '2018'\n", 'crates/old/src/deep/mod.rs': 'mod a;\n', 'go.mod': 'module x\n', 'main.go': 'package x\n', 'notes.txt': '',
  })
  const rust = item(await facts(crates), 'format-on-edit', 'hook')
  assert.deepEqual(calls(crates, rust, 'crates/new/src/main.rs'), [['rustfmt', '--edition', '2024', 'fn main() {}\n']], 'the edition of its crate stands in the workspace above it')
  assert.equal(readFileSync(join(crates, 'crates/new/src/main.rs'), 'utf8'), 'formatted\n')
  assert.deepEqual(calls(crates, rust, 'crates/old/src/deep/mod.rs'), [['rustfmt', '--edition', '2018', 'mod a;\n']], 'as text, so the modules it names are left alone')
  assert.deepEqual(calls(crates, rust, 'main.go'), [['gofmt', '-w', join(crates, 'main.go'), '']])
  assert.deepEqual(calls(crates, rust, 'notes.txt'), [])

  const env = process.platform === 'win32' ? 'Scripts/black.exe' : 'bin/black'
  const py = project({ 'pyproject.toml': '[tool.black]\n', 'app.py': '', 'types.pyi': '' })
  const black = item(await facts(py), 'format-on-edit', 'hook')
  assert.deepEqual(calls(py, black, 'app.py'), [['black', '--quiet', join(py, 'app.py'), '']])
  put(py, { [`venv/${env}`]: '', [`.venv/${env}`]: '' })
  assert.deepEqual(calls(py, black, 'types.pyi'), [[join(py, '.venv', env), '--quiet', join(py, 'types.pyi'), '']], 'the one of the project comes first')
  const ruff = project({ 'ruff.toml': '[format]\n', 'app.py': '', 'requirements.txt': 'ruff\n' })
  assert.deepEqual(calls(ruff, item(await facts(ruff), 'format-on-edit', 'hook'), 'app.py'), [['ruff', 'format', '--force-exclude', join(ruff, 'app.py'), '']])
})

test('setup: the hook that protects files stops an edit and says what to do instead', async () => {
  const dir = project(SHOP)
  const i = item(await facts(dir), 'protect-files', 'hook')
  const edit = (path: string, key = 'file_path') => { const { code, err } = runHook(dir, i, { hook_event_name: 'PreToolUse', tool_input: { [key]: path } }); return [code, err] }
  assert.deepEqual(edit(join(dir, '.env')), [2, '.env holds secrets. Tell the user which line to change.'])
  assert.deepEqual(edit(join(dir, 'apps', '.env.production')), [2, '.env.production holds secrets. Tell the user which line to change.'])
  assert.deepEqual(edit(join(dir, 'package-lock.json')), [2, 'package-lock.json is not written by hand. Run npm install instead.'])
  for (const key of ['server.pem', 'id_ed25519', 'release.keystore']) assert.deepEqual(edit(join(dir, 'certs', key)), [2, `${key} is a key. Only the user changes it.`])
  for (const free of ['.env.example', '.envrc.md', 'src/environment.ts', 'yarn.lock', 'src/key.ts', 'README.md']) assert.deepEqual(edit(join(dir, free)), [0, ''], free)
  assert.deepEqual(edit(join(dir, 'notes.ipynb'), 'notebook_path'), [0, ''])
  assert.deepEqual(runHook(dir, i, {}).code, 0)
})

test('setup: the hook that checks runs once an edit was made, sends back what fails, and never goes round in circles', async () => {
  const dir = project({ 'package.json': { scripts: { typecheck: 'x', lint: 'x' } }, 'a.ts': '' })
  const i = item(await facts(dir), 'check-when-done', 'hook')
  assert.deepEqual(i.on.map((o) => o.event), ['PostToolUse', 'Stop'])
  assert.match(i.text, /    await run\("npm run typecheck"\);\n    await run\("npm run lint"\);/)
  // The checks themselves are stand-ins that count and fail when told to.
  put(dir, { 'check.cjs': `const fs = require('fs')\nfs.appendFileSync('ran.txt', process.argv[2] + '\\n')\nif (fs.existsSync('broken-' + process.argv[2])) { console.log('src/a.ts(3,1): wrong ' + process.argv[2]); process.exit(1) }` })
  const quick = { ...i, text: i.text.replace('npm run typecheck', 'node check.cjs types').replace('npm run lint', 'node check.cjs lint') }
  const ran = () => (existsSync(join(dir, 'ran.txt')) ? readFileSync(join(dir, 'ran.txt'), 'utf8').trim().split('\n') : [])
  const edited = (file: string, session = 'one') => runHook(dir, quick, { hook_event_name: 'PostToolUse', session_id: session, tool_input: { file_path: join(dir, file) } })
  // What goes back to it is said the one way Claude Code takes whatever the words are.
  const stop = (session = 'one', active = false) => { const { code, err, out } = runHook(dir, quick, { hook_event_name: 'Stop', session_id: session, stop_hook_active: active }); assert.equal(err, ''); return [code, out && JSON.parse(out)] }

  assert.deepEqual([stop(), ran()], [[0, ''], []], 'nothing was edited, nothing runs')
  for (const words of ['README.md', 'docs/guide.mdx', 'notes.txt']) edited(words)
  assert.deepEqual([stop(), ran()], [[0, ''], []], 'words need no check')
  edited('a.ts')
  assert.deepEqual([stop('another'), ran()], [[0, ''], []], 'the edits of another conversation are not this one\'s')
  assert.deepEqual([stop(), ran()], [[0, ''], ['types', 'lint']])
  assert.deepEqual([stop(), ran().length], [[0, ''], 2], 'once for what was edited')
  put(dir, { 'broken-types': '' })
  edited('a.ts')
  assert.deepEqual(stop(), [0, { decision: 'block', reason: 'node check.cjs types fails:\nsrc/a.ts(3,1): wrong types\n\nPut right what you broke. Name what was broken before.' }])
  assert.equal(ran().length, 4, 'the other check still ran')
  // It goes on after being sent back: whether or not it edits again, it may stop now.
  assert.deepEqual([stop('one', true), ran().length], [[0, ''], 4])
  edited('a.ts')
  assert.deepEqual([stop('one', true), ran().length], [[0, ''], 4])
  assert.deepEqual([stop(), ran().length], [[0, ''], 4])
})

test('setup: a check that says much, or says nothing for minutes, still ends in an answer', async () => {
  const dir = project({ 'package.json': { scripts: { typecheck: 'x', lint: 'x' } }, 'a.ts': '' })
  const i = item(await facts(dir), 'check-when-done', 'hook')
  // One that talks a lot, in the words a missing file has. One that hangs, with a program below it.
  put(dir, {
    'loud.cjs': 'for (let n = 0; n < 4000; n++) console.error(`No such file or directory, line ${n}`)\nprocess.exitCode = 1\n',
    'hangs.cjs': "require('fs').writeFileSync('below.txt', String(require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }).pid))\nsetInterval(() => {}, 1000)\n",
  })
  assert.match(i.text, /setTimeout\(stop, 240_000\)/)
  const text = i.text.replace('npm run typecheck', 'node loud.cjs').replace('npm run lint', 'node hangs.cjs').replace('240_000', '6000')
  runHook(dir, { ...i, text }, { hook_event_name: 'PostToolUse', session_id: 'long', tool_input: { file_path: join(dir, 'a.ts') } })
  const start = Date.now()
  const { code, err, out } = runHook(dir, { ...i, text }, { hook_event_name: 'Stop', session_id: 'long' })
  assert.ok(Date.now() - start < 60_000, `${Date.now() - start} ms`)
  assert.deepEqual([code, err], [0, ''])
  const { decision, reason } = JSON.parse(out)
  assert.equal(decision, 'block')
  assert.match(reason, /^node loud\.cjs fails:\n[^]*No such file or directory, line 3999\n\nnode hangs\.cjs did not finish in 4 minutes\.\n\nPut right what you broke\./)
  assert.ok(out.length < 10_000, `${out.length} characters: longer words never reach Claude`)
  const below = Number(readFileSync(join(dir, 'below.txt'), 'utf8'))
  const lives = () => { try { process.kill(below, 0); return true } catch { return false } }
  for (const end = Date.now() + 5000; lives() && Date.now() < end;) await new Promise((r) => setTimeout(r, 50))
  assert.ok(!lives(), 'what the check started is stopped with it')
})

test('setup: a check that asks something, or leaves a program running, does not hold up the end', async () => {
  const dir = project({ 'package.json': { scripts: { typecheck: 'x', lint: 'x' } }, 'a.ts': '' })
  const i = item(await facts(dir), 'check-when-done', 'hook')
  put(dir, {
    'asks.cjs': "process.stdin.on('data', () => {}).on('end', () => { console.log('Which one?'); process.exitCode = 1 })\n",
    'leaves.cjs': "const below = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', detached: true, windowsHide: true })\nrequire('fs').writeFileSync('below.txt', String(below.pid))\nbelow.unref()\nconsole.log('It runs.')\n",
  })
  const text = i.text.replace('npm run typecheck', 'node asks.cjs').replace('npm run lint', 'node leaves.cjs').replace('240_000', '20_000')
  runHook(dir, { ...i, text }, { hook_event_name: 'PostToolUse', session_id: 'asks', tool_input: { file_path: join(dir, 'a.ts') } })
  const { code, err, out } = runHook(dir, { ...i, text }, { hook_event_name: 'Stop', session_id: 'asks' })
  const below = Number(readFileSync(join(dir, 'below.txt'), 'utf8'))
  // It goes on running, as it would from a terminal.
  try { process.kill(below) } catch { assert.fail('what a check leaves running was stopped') }
  assert.deepEqual([code, err], [0, ''])
  assert.equal(JSON.parse(out).reason, 'node asks.cjs fails:\nWhich one?\n\nPut right what you broke. Name what was broken before.')
})

// ---- In the way the project writes

test('setup: what is written is set out like the rest of the project', async () => {
  const written = async (files: Files) => {
    const f = await facts(project({ '.env': '', 'src/x.ts': '', ...files }))
    const i = item(f, 'protect-files', 'hook'), line = (re: RegExp) => i.text.split('\n').find((l) => re.test(l))
    return { style: f.style, lines: [line(/basename.*from/), line(/text \+=/)], json: changed(undefined, (d) => hookIn(d, i, HERE), f.style)!.split('\n')[1], f }
  }
  const plain = await written({})
  assert.deepEqual([plain.lines, plain.json], [['import { basename } from "node:path";', '  text += part;'], '  "hooks": {'])
  // What the formatter is told, wherever that stands, before anything else.
  const want = [["import {basename} from 'node:path'\r", '\ttext += part\r'], '\t"hooks": {\r']
  const with3 = { devDependencies: { prettier: '3' } }
  for (const [how, files] of Object.entries<Files>({
    YAML: { '.prettierrc': 'useTabs: true\nsemi: false\nsingleQuote: true\nbracketSpacing: false\nendOfLine: crlf\n', 'package.json': with3 },
    JSON: { '.prettierrc.json': { useTabs: true, semi: false, singleQuote: true, bracketSpacing: false, endOfLine: 'crlf' }, 'package.json': with3 },
    code: { 'prettier.config.mjs': "export default { useTabs: true, semi: false, singleQuote: true, bracketSpacing: false, endOfLine: 'crlf' }\n", 'package.json': with3 },
    'package.json': { 'package.json': { ...with3, prettier: { useTabs: true, semi: false, singleQuote: true, bracketSpacing: false, endOfLine: 'crlf' } } },
    Biome: { 'biome.jsonc': '{\n  // ours\n  "formatter": { "indentStyle": "tab", "lineEnding": "crlf", },\n  "javascript": { "formatter": { "quoteStyle": "single", "semicolons": "asNeeded", "bracketSpacing": false } }\n}\n', 'package.json': { devDependencies: { '@biomejs/biome': '2' } } },
  })) { const w = await written({ ...files, 'src/a.ts': 'import { a } from "./a";\n' }); assert.deepEqual([w.lines, w.json], want, how) }
  // Then .editorconfig, and what is said there for another kind of file does not count.
  const edited = await written({ '.editorconfig': 'root = true\n[*]\nindent_style = space\nindent_size = 4\n[*.md]\nindent_size = 3\n[*.py]\nindent_style = tab\n', '.prettierrc': 'semi: false\n', 'package.json': with3 })
  assert.deepEqual([edited.lines, edited.json], [['import { basename } from "node:path"', '    text += part'], '    "hooks": {'])
  const both = await written({ '.editorconfig': '[*]\nindent_style = space\nindent_size = 4\n', '.prettierrc': 'tabWidth: 3\n', 'package.json': with3 })
  assert.deepEqual([both.lines[1], both.json], ['   text += part;', '   "hooks": {'], 'the formatter has the last word')
  // What is said for some files only: for all JSON or all code it counts there, and else not at all.
  const html = { files: '*.html', options: { tabWidth: 4, semi: false } }
  for (const [how, files, want] of [
    ['JSON', { '.prettierrc': { overrides: [html, { files: ['*.yml', '**/*.json'], options: { tabWidth: 3 } }] } }, ['  text += part;', '   "hooks": {']],
    ['code', { '.prettierrc': { overrides: [{ files: '*.{js,mjs}', excludeFiles: '*.json', options: { useTabs: true } }, { files: 'package.json', options: { tabWidth: 8 } }] } }, ['\ttext += part;', '  "hooks": {']],
    ['YAML', { '.prettierrc': '# semi: false\noverrides:\n- files: "*.html"\n  options:\n    tabWidth: 4\n- files:\n    - "*.json"\n  options:\n    useTabs: true\ntabWidth: 3 # semi: false\n' }, ['   text += part;', '\t"hooks": {']],
    ['TOML', { '.prettierrc.toml': 'tabWidth = 3\n\n[[overrides]]\nfiles = "*.html"\n[overrides.options]\ntabWidth = 4\n\n[[overrides]]\nfiles = ["*.json"]\n[overrides.options]\nuseTabs = true\n' }, ['   text += part;', '\t"hooks": {']],
    ['JavaScript', { 'prettier.config.mjs': "// Don't touch.\nexport default {\n  // semi: false,\n  overrides: [{ files: ['*.html', '*.[jt]sx'], options: { tabWidth: 4 } }],\n  useTabs: true, /* semi: false */\n}\n" }, ['\ttext += part;', '\t"hooks": {']],
    ['.editorconfig', { '.prettierrc': '{}', '.editorconfig': '[*]\nindent_style = tab\nquote_type = single\n[{package.json,*.yml}]\nindent_style = space\n' }, ['\ttext += part;', '\t"hooks": {']],
    ['Biome', { 'biome.json': { formatter: { indentStyle: { toString: 1 } }, overrides: [{ includes: ['**/*.json'], formatter: { indentStyle: 'space', indentWidth: 4 } }, { includes: ['src/**'], formatter: { lineWidth: 1 } }] }, 'package.json': { devDependencies: { '@biomejs/biome': '2' } } }, ['\ttext += part;', '    "hooks": {']],
  ] as [string, Files, string[]][]) { const w = await written({ 'package.json': with3, ...files }); assert.deepEqual([w.lines[1], w.json], want, how); assert.equal(w.f.style.wide, 80, how) }
  // What is said for JavaScript alone is not for JSON.
  for (const [biome, wide] of [[{ javascript: { formatter: { lineWidth: 120 } } }, 80], [{ formatter: { lineWidth: 120 }, javascript: { formatter: { lineWidth: 60 } } }, 120]] as const)
    assert.equal((await facts(project({ 'biome.json': biome, 'package.json': { devDependencies: { '@biomejs/biome': '2' } } }))).style.wide, wide)
  // Styles set these two out in different ways, and an ESLint that looks at it would stop every turn.
  for (const files of [SHOP, { 'biome.json': '{}' }, { 'Cargo.toml': '', 'main.rs': '' }, { 'ruff.toml': '', 'app.py': '' }, { 'go.mod': '', 'main.go': '' }] as Files[])
    for (const i of itemsFor(await facts(project({ '.env': '', 'package-lock.json': '{}', ...files })))) if (i.kind === 'hook') assert.doesNotMatch(i.text, /\} else|function \w/, i.id)
  // With nothing said, the way most of its files are written, and JSON like the JSON that is there.
  const code = "import { a } from './a'\nimport b from './b'\n\nexport function go() {\n\tconst x = a(b)\n\treturn x\n}\n"
  const shown = await written({ 'package.json': '{\n    "name": "x"\n}\n', 'src/a.ts': code, 'src/b.ts': code, 'src/c.ts': 'import c from "./c";\n' })
  assert.deepEqual([shown.lines, shown.json], [["import { basename } from 'node:path'", '\ttext += part'], '    "hooks": {'])
  // A formatter with nothing said does what it does by itself, whatever some file looks like.
  const biome = await written({ 'biome.json': '{}', 'package.json': { devDependencies: { '@biomejs/biome': '2' }, scripts: { lint: 'x', test: 'y' } } })
  assert.deepEqual([biome.lines, biome.json], [['import { basename } from "node:path";', '\ttext += part;'], '\t"hooks": {'])
  assert.match(item(biome.f, 'check-project').kind === 'skill' ? item(biome.f, 'check-project', 'skill').text : '', /^---\n\nname: check-project\n/, 'Biome wants a blank line there, and the head is read all the same')
  assert.equal(front(item(biome.f, 'check-project', 'skill').text).meta.name, 'check-project')
})

test('setup: no file of a project takes long to read, however it is written', () => {
  const lead = { editor: '', json: '', code: '' }, start = Date.now(), n = 200_000
  for (const text of ['\n'.repeat(n), '/*'.repeat(n), '"\\"'.repeat(n), '\'"'.repeat(n), ' #'.repeat(n), `"overrides":${'['.repeat(n)}`, '[*.{js,json}]\nindent_size = 4\n'.repeat(n / 20)]) {
    for (const how of ['prettier', 'biome', 'editor', 'code', 'json']) assert.ok(styleOf({ ...lead, [how]: text }).wide)
    assert.equal(untouched(text), false)
  }
  assert.ok(changed(`{${'\n'.repeat(n)}}`, (d) => { d.a = 1 }, styleOf(lead)))
  assert.ok(Date.now() - start < 20_000, `${Date.now() - start} ms`)
})

test('setup: in every style the scripts still run, and what is written is known again', async () => {
  const all = { ...SHOP, 'go.mod': 'module x\n', 'Cargo.toml': '[package]\n', 'pyproject.toml': '[tool.black]\n' }
  const f = await facts(project(all))
  const bare: CodeStyle = { tab: '\t', json: '\t', quote: "'", semi: false, gap: false, step: 2, wide: 40, crlf: true }
  for (const style of [f.style, bare, { ...bare, tab: '    ', quote: '"' as const, gap: true, crlf: undefined, biome: true }]) {
    for (const i of itemsFor({ ...f, style })) {
      if (i.kind === 'mcp' || i.kind === 'flow') continue
      assert.ok(untouched(i.text), i.id)
      assert.ok(same(i.text, (itemsFor(f).find((x) => x.id === i.id) as typeof i).text), `${i.id} says the same in every style`)
      if (i.kind !== 'hook') continue
      const dir = project({ [`${i.id}.mjs`]: i.text })
      const r = spawnSync(process.execPath, ['--check', join(dir, `${i.id}.mjs`)], { encoding: 'utf8', windowsHide: true })
      assert.equal(r.status, 0, `${i.id}: ${r.stderr}`)
    }
  }
  const dir = project(all), i = item({ ...await facts(dir), style: bare }, 'protect-files', 'hook')
  assert.deepEqual(runHook(dir, i, { tool_input: { file_path: join(dir, '.env') } }), { code: 2, err: '.env holds secrets. Tell the user which line to change.', out: '' })
})

// ---- Settings that are there already

const PLAIN: CodeStyle = { tab: '  ', json: '  ', quote: '"', semi: true, gap: true, step: 2, wide: 80 }
const HERE = '${CLAUDE_PROJECT_DIR}'

test('setup: a settings file keeps all it holds and the way it is written', () => {
  const hook = { id: 'protect-files', on: [{ event: 'PreToolUse' as const, matcher: 'Edit', timeout: 10 }] }
  const mine = { permissions: { allow: ['Bash(npm test)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './mine.sh' }] }], Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] }, env: { A: '1' } }
  for (const [how, text] of Object.entries({
    'two blanks': JSON.stringify(mine, null, 2) + '\n', 'four blanks': JSON.stringify(mine, null, 4) + '\n', tabs: JSON.stringify(mine, null, '\t') + '\n', 'no line at the end': JSON.stringify(mine, null, 2),
    'Windows lines': JSON.stringify(mine, null, 2).replace(/\n/g, '\r\n') + '\r\n', 'a mark in front': '\uFEFF' + JSON.stringify(mine, null, 2) + '\n', Prettier: tidy(mine, PLAIN) + '\n',
  })) {
    const added = changed(text, (d) => hookIn(d, hook, HERE), PLAIN)!
    const data = JSON.parse(added.replace(/^\uFEFF/, ''))
    assert.deepEqual(data.hooks.PreToolUse.map((g: { matcher: string }) => g.matcher), ['Bash', 'Edit'], how)
    assert.deepEqual([data.permissions, data.env, data.hooks.Stop, Object.keys(data)], [mine.permissions, mine.env, mine.hooks.Stop, Object.keys(mine)], how)
    assert.equal(changed(added, (d) => hookIn(d, hook, HERE), PLAIN), added, `${how}: a second time changes nothing`)
    assert.equal(changed(added, (d) => hookOut(d, hook), PLAIN), text, `${how}: taken out, it is the file it was`)
  }
  // Nothing there before, nothing there after.
  const fresh = changed(undefined, (d) => hookIn(d, hook, HERE), PLAIN)!
  assert.equal(fresh, `${tidy({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PROJECT_DIR}/.claude/hooks/protect-files.mjs'], timeout: 10 }] }] } }, PLAIN)}\n`)
  assert.equal(changed(fresh, (d) => hookOut(d, hook), PLAIN), undefined)
  // One it is in already, from somewhere else or for less than it listens to now, is put in its place.
  const two = { ...hook, on: [...hook.on, { event: 'Stop' as const, timeout: 5 }] }
  const moved = JSON.parse(changed(changed(undefined, (d) => hookIn(d, hook, 'C:/old/place'), PLAIN), (d) => hookIn(d, two, 'C:/new'), PLAIN)!)
  assert.deepEqual(Object.values(moved.hooks).map((g) => (g as { hooks: { args: string[] }[] }[]).map((x) => x.hooks.map((h) => h.args[0]))), [[['C:/new/.claude/hooks/protect-files.mjs']], [['C:/new/.claude/hooks/protect-files.mjs']]])
  // One that cannot be read, or holds something else than it should, is never written over.
  for (const bad of ['{ // mine\n}', '[]', '"x"', '{ "hooks": [] }', '{ "hooks": { "PreToolUse": {} } }']) assert.throws(() => changed(bad, (d) => hookIn(d, hook, HERE), PLAIN), bad)
})

test('setup: an MCP server goes in under its name, and one that is there is known by what it starts', () => {
  const tool = (id: string) => CATALOG.find((t) => t.id === id)!
  const text = changed('{ "mcpServers": { "own": { "command": "mine" } } }', (d) => { serverIn(d, tool('stripe')); serverIn(d, tool('context7')) }, PLAIN)!
  const { mcpServers } = JSON.parse(text)
  assert.deepEqual(Object.keys(mcpServers), ['own', 'stripe', 'context7'])
  for (const s of tool('stripe').secrets!) if (!s.optional && s.env) assert.equal(mcpServers.stripe.env[s.env], `\${${s.env}:-}`, 'a key is named, never written down')
  assert.deepEqual(servedBy(JSON.parse(text), tool('stripe')), { name: 'stripe', ours: true })
  assert.equal(changed(text, (d) => { serverOut(d, tool('stripe')); serverOut(d, tool('context7')) }, PLAIN), '{\n  "mcpServers": {\n    "own": {\n      "command": "mine"\n    }\n  }\n}\n'.trimEnd())
  assert.equal(changed(changed(undefined, (d) => serverIn(d, tool('context7')), PLAIN), (d) => serverOut(d, tool('context7')), PLAIN), undefined)
  const key = tool('context7').args.find((a) => !a.startsWith('-'))!
  assert.deepEqual(servedBy({ mcpServers: { docs: { command: 'bunx', args: [key.replace(/(?<=.)@[\w.]+$/, '') + '@1.2.3'] } } }, tool('context7')), { name: 'docs', ours: false })
  assert.deepEqual(servedBy({ mcpServers: { github: { type: 'http', url: 'https://api.githubcopilot.com/mcp/' } } }, tool('github')), { name: 'github', ours: false })
  assert.equal(servedBy({ mcpServers: { other: { command: 'x', args: ['-y', 'another'] } } }, tool('context7')), undefined)
  assert.equal(servedBy({}, tool('context7')), undefined)
})

test('setup: a formatter that went over a file since does not make it somebody else\'s', () => {
  assert.ok(same('import a from "a";\nconst x = ["b", "c"];\nrun((y) => y);\n', "import a from 'a'\nconst x = [\n\t'b',\n\t'c',\n]\nrun(y => y)\n"))
  assert.ok(same('- one\n- two\n', '* one\n* two\n'))
  assert.ok(!same('const x = 1;\n', 'const x = 2;\n'))
  assert.ok(!ours('// Written by Wolfpack\n') && !ours('// Written by Wolfpack 1234abcd\nmore\n'), 'only the line at its end says so')
})

// ---- Setting it up in a folder

const FLOW = (f: Partial<Flow>) => ({ id: `f${Math.random()}`, created: 0, ...f }) as Flow
type Around = {
  meta?: Partial<RoomMeta>; tool?: (id: string, on: boolean) => { state: 'ready' | 'error'; error?: string }; missing?: string[]; ready?: string[]
  // The folder a copy was made from, where Claude Code keeps what is the person's, and which it is.
  home?: string; claude?: string; version?: string
  // Where Wolfpack would keep what is taken out, when there is no recycle bin.
  data?: string
}
// The setup of one room, with everything around it that is not the folder made up.
async function card(dir: string, o: Around = {}) {
  const meta = { id: 'room', name: 'Shop', workspace: dir, crew: ['claude'], ...o.meta } as RoomMeta
  const flows: Flow[] = [], notes: string[] = [], on = new Set<string>(), trash: string[] = [], tools: string[] = [], cards: Event[] = []
  let emitted = 0, skills = 0
  // Another /setup in the room: a card with what fits by now. The first is from before anything was written.
  const again = async () => { const f = await facts(dir, true, o.home); cards.push({ id: `fits${cards.length}`, at: cards.length ? Date.now() + 5000 : 1, kind: 'note', text: outcome(f), setup: f }); return f }
  const f = await again()
  const own = mkdtempSync(join(tmpdir(), 'wolfpack-setup-data-'))
  const s = new Setups({
    get data() { return o.data ?? own }, room: (id) => (id === 'room' ? meta : undefined), events: () => cards,
    trash: async (p) => { if (o.data) throw new Error('There is no recycle bin here'); trash.push(p.slice(dir.length + 1).replace(/\\/g, '/')); rmSync(p, { recursive: true }) },
    tools: { on: (id) => on.has(id), missing: () => o.missing ?? [], set: async (id, v) => { tools.push(`${id} ${v ? 'on' : 'off'}`); v ? on.add(id) : on.delete(id); return o.tool?.(id, v) ?? { state: v ? 'ready' as const : 'off' as const } } },
    flows: { list: () => flows, put: ((x: Partial<Flow>) => { const made = FLOW(x); flows.push(made); return made }) as never, remove: ((id: string) => { flows.splice(flows.findIndex((x) => x.id === id), 1) }) as never },
    ready: () => o.ready ?? ['claude', 'codex'], claude: () => ({ home: o.claude ?? join(dirname(dir), 'claude'), version: o.version }), note: (_, text) => { notes.push(text) }, emit: () => { emitted++ }, reread: () => { skills++ },
  })
  const last = () => cards.at(-1)!.id
  return {
    s, f, again, meta, flows, notes, on, trash, tools, emitted: () => emitted, skills: () => skills, state: (ref = last()) => s.state('room', ref),
    apply: (ids: string[], to: SetupScope = 'me') => s.apply('room', last(), ids, to), remove: (id: string, from: SetupScope = 'me') => s.remove('room', last(), id, from),
  }
}
const standing = (s: SetupState) => Object.fromEntries(Object.entries(s.rows).filter(([, r]) => Object.keys(r).length).map(([id, r]) => [id, [r.me && 'me', r.everyone && 'everyone', r.old && 'old', r.there, r.needs, r.error].filter(Boolean).join(' ')]))
const status = (dir: string) => git(dir, 'status', '--porcelain', '--untracked-files=all').trim().split('\n').filter(Boolean).map((l) => l.trim().replace(/\s+/g, ' ')).sort()
const tree = (dir: string, at = ''): string[] => readdirSync(join(dir, at), { withFileTypes: true }).flatMap((d) => { const rel = at ? `${at}/${d.name}` : d.name; return d.name === '.git' ? [] : d.isDirectory() ? tree(dir, rel) : [rel] })
const excluded = (dir: string) => { try { return readFileSync(join(dir, '.git/info/exclude'), 'latin1') } catch { return '' } }
const whole = (dir: string) => [...tree(dir).map((f) => [f, readFileSync(join(dir, f), 'latin1')]), ['', excluded(dir)]]

test('setup: only for me leaves nothing for git to see, and all of it can be taken back', async () => {
  const dir = inGit(project(SHOP), 'https://github.com/north-pier/shop.git')
  const before = whole(dir), files = tree(dir)
  const c = await card(dir)
  assert.deepEqual(standing(await c.state()), {})
  await c.apply(['format-on-edit', 'protect-files', 'check-project', 'code-reviewer', 'nonsense'])
  assert.deepEqual(standing(await c.state()), { 'format-on-edit': 'me', 'protect-files': 'me', 'check-project': 'me', 'code-reviewer': 'me' })
  assert.deepEqual(tree(dir).filter((f) => !files.includes(f)).sort(), [
    '.agents/skills/check-project/SKILL.md', '.claude/agents/code-reviewer.md', '.claude/hooks/format-on-edit.mjs', '.claude/hooks/protect-files.mjs', '.claude/settings.local.json', '.claude/skills/check-project/SKILL.md',
  ])
  assert.deepEqual(status(dir), [], 'git has nothing to say about any of it')
  // By its whole path: in a worktree Claude Code reads these settings from the main folder.
  const mine = JSON.parse(readFileSync(join(dir, SETTINGS.me), 'utf8')).hooks
  assert.deepEqual([Object.keys(mine), mine.PreToolUse[0].hooks[0].args], [['PostToolUse', 'PreToolUse'], [`${dir.replace(/\\/g, '/')}/.claude/hooks/protect-files.mjs`]])
  assert.deepEqual(c.notes, ['Set up for you: the hooks Format on edit and Protect files, the skill /check-project, and the subagent code-reviewer.'])
  assert.equal(c.skills(), 1)
  // The same again changes nothing and says nothing.
  const was = whole(dir)
  await c.apply(['format-on-edit', 'protect-files', 'check-project', 'code-reviewer'])
  assert.deepEqual([whole(dir), c.notes.length], [was, 1])
  // Taken out one after the other, what is still there stays out of git, and the folder is what it was.
  for (const id of ['format-on-edit', 'check-project', 'code-reviewer', 'protect-files']) { await c.remove(id); assert.deepEqual(status(dir), [], id) }
  assert.deepEqual(standing(await c.state()), {})
  assert.deepEqual(whole(dir), before)
  assert.ok(!existsSync(join(dir, '.claude')) && !existsSync(join(dir, '.agents')), 'no empty folder is left')
  assert.deepEqual(c.notes.slice(1), ['Took out the hook Format on edit.', 'Took out the skill /check-project.', 'Took out the subagent code-reviewer.', 'Took out the hook Protect files.'])
  assert.ok(c.trash.includes('.claude/hooks/format-on-edit.mjs') && c.trash.includes('.claude/skills/check-project'), 'it can be got back')
})

test('setup: for everyone it is files to commit, and what was only mine becomes theirs', async () => {
  const dir = inGit(project(SHOP), 'https://github.com/north-pier/shop.git')
  const c = await card(dir)
  await c.apply(['protect-files', 'write-tests'])
  await c.apply(['protect-files', 'write-tests', 'context7', 'code-reviewer', 'deps'], 'everyone')
  const s = await c.state()
  assert.deepEqual(standing(s), { 'protect-files': 'everyone', 'write-tests': 'everyone', context7: 'everyone', 'code-reviewer': 'everyone', deps: 'me' })
  const files = ['.agents/skills/write-tests/SKILL.md', '.claude/agents/code-reviewer.md', '.claude/hooks/protect-files.mjs', '.claude/settings.json', '.claude/skills/write-tests/SKILL.md', '.mcp.json']
  assert.deepEqual(status(dir), files.map((f) => `?? ${f}`))
  assert.deepEqual([...s.fresh!].sort(), files)
  assert.equal(JSON.parse(readFileSync(join(dir, SETTINGS.everyone), 'utf8')).hooks.PreToolUse[0].hooks[0].args[0], '${CLAUDE_PROJECT_DIR}/.claude/hooks/protect-files.mjs', 'no path of this computer in it')
  assert.ok(!existsSync(join(dir, SETTINGS.me)), 'in both it would run twice')
  assert.deepEqual(c.tools, [], 'a tool for everyone is not switched on for me')
  assert.equal(c.flows.length, 1)
  assert.deepEqual([c.flows[0].name, c.flows[0].on, c.flows[0].every, c.flows[0].workspace, c.flows[0].crew], [TEMPLATES.find((t) => t.id === 'deps')!.name, true, 'week', dir, TEMPLATES.find((t) => t.id === 'deps')!.crew.filter((id) => ['claude', 'codex'].includes(id))])
  assert.match(c.notes[1], /^Set up for everyone on this project: the hook Protect files, the skill \/write-tests, the MCP server Context7, and the subagent code-reviewer\. The files are in the project and not committed yet\. Set up for you: the flow Weekly dependency updates\.$/)
  git(dir, 'add', '-A'); git(dir, 'commit', '-m', 'Setup')
  assert.equal((await c.state()).fresh, undefined)
  // What the person changes in these files themselves is not ours to commit.
  put(dir, { [SETTINGS.everyone]: JSON.stringify({ ...JSON.parse(readFileSync(join(dir, SETTINGS.everyone), 'utf8')), env: { A: '1' } }, null, 2), '.claude/hooks/own.mjs': '' })
  assert.equal((await c.state()).fresh, undefined)
  git(dir, 'add', '-A'); git(dir, 'commit', '-m', 'Theirs')
  // Asked for once more, the flow is not made twice.
  await c.apply(['deps'], 'everyone')
  assert.deepEqual([c.flows.length, c.notes.length], [1, 2])
  await c.remove('deps')
  await c.remove('context7', 'everyone')
  await c.remove('write-tests')
  assert.deepEqual([c.flows.length, existsSync(join(dir, '.mcp.json'))], [0, false])
  assert.deepEqual(status(dir), ['D .agents/skills/write-tests/SKILL.md', 'D .claude/skills/write-tests/SKILL.md', 'D .mcp.json'])
  assert.deepEqual([...(await c.state()).fresh!].sort(), ['.agents/skills/write-tests/SKILL.md', '.claude/skills/write-tests/SKILL.md', '.mcp.json'], 'what was taken out has to be committed as well')
})

test('setup: nothing of the person\'s is written over or taken away', async () => {
  const dir = inGit(project({
    ...SHOP, '.claude/hooks/format-on-edit.mjs': '// mine\n', '.claude/skills/check-project/SKILL.md': '---\nname: check-project\n---\nMine.\n', '.agents/skills/write-tests/notes.md': 'mine\n', '.claude/agents/code-reviewer.md': 'mine\n',
    '.claude/settings.json': { hooks: { PreToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'python .claude/hooks/block_env.py .env' }] }] } }, '.mcp.json': { mcpServers: { docs: { command: 'npx', args: ['-y', '@upstash/context7-mcp@2.1.0'] } } },
  }))
  const c = await card(dir)
  const theirs = {
    'format-on-edit': 'There is another .claude/hooks/format-on-edit.mjs here', 'protect-files': 'Another hook here does this already', 'check-project': 'There is a skill of this name here already',
    context7: 'It is in .mcp.json already', 'code-reviewer': 'There is a subagent of this name here already',
  }
  assert.deepEqual(standing(await c.state()), theirs)
  const was = whole(dir)
  await c.apply(['format-on-edit', 'protect-files', 'check-project', 'context7', 'code-reviewer'], 'everyone')
  assert.deepEqual([whole(dir), c.notes], [was, []])
  assert.deepEqual(standing(await c.state()), theirs, 'and the reason stands there once')
  // A server the project has is no bar to having it for the agents in every room.
  await c.apply(['context7'])
  assert.deepEqual([c.tools, whole(dir), (await c.state()).rows.context7], [['context7 on'], was, { me: true, there: 'It is in .mcp.json already' }])
  await c.remove('context7')
  // Beside something of theirs in the same folder, which stays when ours goes.
  await c.apply(['write-tests'])
  await c.remove('write-tests')
  assert.deepEqual(whole(dir), was)
  // Changed by hand since, it is theirs: the hook no longer runs, the file stays, and that is said.
  await c.apply(['check-when-done'])
  put(dir, { '.claude/hooks/check-when-done.mjs': '// better\n' })
  assert.deepEqual((await c.state()).rows['check-when-done'], { me: true })
  await c.remove('check-when-done')
  assert.equal(readFileSync(join(dir, '.claude/hooks/check-when-done.mjs'), 'utf8'), '// better\n')
  assert.equal(c.notes.at(-1), 'Took out the hook Check before done. .claude/hooks/check-when-done.mjs was changed since it was written, so the file stays.')
  assert.ok(!existsSync(join(dir, SETTINGS.me)))
  assert.deepEqual(status(dir), [], 'and it stays out of git, as it was')
  // An agent at work in the folder may write one of these at that very moment.
  const busy = inGit(project(SHOP)), file = '.claude/skills/write-tests/SKILL.md'
  const b = await card(busy, { get ready() { put(busy, { [file]: 'theirs\n' }); return ['claude'] } })
  await b.apply(['write-tests'])
  assert.deepEqual([readFileSync(join(busy, file), 'utf8'), tree(busy).filter((f) => f.includes('write-tests')), excluded(busy).includes('Wolfpack'), b.notes], ['theirs\n', [file], false, []])
  assert.deepEqual((await b.state()).rows['write-tests'], { there: 'There is a skill of this name here already', error: `There is another ${file} here. It was left as it is.` })
})

test('setup: a hook of the person\'s own is not taken for one from here because of its name', async () => {
  const at = '.claude/hooks/format-on-edit.mjs', there = `There is another ${at} here`
  const entry = (h: object) => ({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo', args: ['hello'] }] }], PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', timeout: 90, statusMessage: 'Tidying', ...h }] }] } })
  const mine = { command: `node "$CLAUDE_PROJECT_DIR"/${at}` }, much = { command: 'node', args: [`\${CLAUDE_PROJECT_DIR}/${at}`] }
  for (const [files, says] of [
    [{ [at]: '// mine\n', [SETTINGS.everyone]: entry(mine) }, there],
    [{ [at]: '// mine\n', [SETTINGS.everyone]: entry(much) }, there],
    [{ [at]: '// mine\n', [SETTINGS.me]: entry({ ...much, args: [...much.args, '--strict'] }) }, there],
    // Its file is missing here, as one that was not committed is for a colleague.
    [{ [SETTINGS.everyone]: entry(mine) }, 'Another hook here does this already'],
  ] as [Files, string][]) {
    const dir = inGit(project({ ...SHOP, ...files })), c = await card(dir), was = whole(dir)
    assert.deepEqual(standing(await c.state()), { 'format-on-edit': says }, JSON.stringify(files))
    for (const to of ['me', 'everyone'] as const) await c.apply(['format-on-edit'], to)
    await c.remove('format-on-edit')
    assert.deepEqual([whole(dir), c.notes, (await c.state()).fresh], [was, [], undefined])
  }
  // One from here is known by how it is started as well. What the person has set on it stays when it is brought up to date.
  const dir = inGit(project(SHOP)), c = await card(dir)
  await c.apply(['format-on-edit'])
  const settings = JSON.parse(readFileSync(join(dir, SETTINGS.me), 'utf8'))
  Object.assign(settings.hooks.PostToolUse[0].hooks[0], { timeout: 120, statusMessage: 'Tidying' })
  put(dir, { [SETTINGS.me]: settings, 'package.json': { devDependencies: { '@biomejs/biome': '^2.4.0' } }, 'biome.json': '{}' })
  rmSync(join(dir, '.prettierrc'))
  await c.again()
  assert.deepEqual((await c.state()).rows['format-on-edit'], { me: true, old: true })
  await c.apply(['format-on-edit'])
  assert.deepEqual([(await c.state()).rows['format-on-edit'], JSON.parse(readFileSync(join(dir, SETTINGS.me), 'utf8'))], [{ me: true }, settings])
  assert.match(readFileSync(join(dir, at), 'utf8'), /biome/)
  // Started in a way of their own since, one from here is not set up a second time.
  const own = inGit(project(SHOP)), o = await card(own)
  await o.apply(['check-when-done'])
  const start = [{ hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/.claude/hooks/check-when-done.mjs' }] }]
  put(own, { [SETTINGS.me]: { hooks: { PostToolUse: start, Stop: start } } })
  const now = whole(own)
  assert.deepEqual(standing(await o.state()), { 'check-when-done': 'Another hook here does this already' })
  await o.apply(['check-when-done'])
  await o.remove('check-when-done')
  assert.deepEqual(whole(own), now)
})

test('setup: a skill or subagent of the person\'s own is not set aside by one here, nor the other way round', async () => {
  const dir = inGit(project(SHOP)), claude = join(dirname(dir), 'claude')
  put(claude, { 'agents/code-reviewer.md': 'mine\n', 'skills/check-project/SKILL.md': 'mine\n' })
  const c = await card(dir, { claude })
  assert.deepEqual(standing(await c.state()), { 'check-project': 'You have a skill of your own with this name', 'code-reviewer': 'You have a subagent of your own with this name' })
  await c.apply(['check-project', 'code-reviewer', 'write-tests'], 'everyone')
  assert.deepEqual(status(dir), ['?? .agents/skills/write-tests/SKILL.md', '?? .claude/skills/write-tests/SKILL.md'])
  // For the agents that read the shared folder it is the same.
  const shared = join(process.env.LB_COMMANDS_HOME!, '.agents/skills/write-tests')
  mkdirSync(shared, { recursive: true })
  try { assert.deepEqual(standing(await (await card(inGit(project(SHOP)))).state()), { 'write-tests': 'You have a skill of your own with this name' }) } finally { rmSync(shared, { recursive: true }) }
})

test('setup: settings that cannot be read are left alone, and the rest is still set up', async () => {
  const dir = inGit(project({ ...SHOP, '.claude/settings.local.json': '{ // mine\n  "env": {}\n}\n', '.gitignore': '.env\n.claude/settings.local.json\n' }))
  const c = await card(dir)
  await c.apply(['protect-files', 'write-tests'])
  const s = await c.state()
  assert.equal(s.rows['protect-files'].error, '.claude/settings.local.json is not written in a way Wolfpack can add to. It was left as it is.')
  assert.ok(!existsSync(join(dir, '.claude/hooks')), 'found out before anything was written')
  assert.equal(readFileSync(join(dir, SETTINGS.me), 'utf8'), '{ // mine\n  "env": {}\n}\n')
  assert.deepEqual(s.rows['write-tests'], { me: true })
  assert.deepEqual(c.notes, ['Set up for you: the skill /write-tests.'])
  // Put right, it works, and what went wrong is forgotten.
  put(dir, { '.claude/settings.local.json': '{ "env": {} }\n' })
  await c.apply(['protect-files'])
  assert.deepEqual((await c.state()).rows['protect-files'], { me: true })
  // One that is broken is not in the way of what stands in the other.
  put(dir, { '.claude/settings.local.json': '{ // mine\n}\n' })
  await c.apply(['format-on-edit'], 'everyone')
  assert.deepEqual((await c.state()).rows['format-on-edit'], { everyone: true })
  assert.match(c.notes.at(-1)!, /^Set up for everyone on this project: the hook Format on edit\./)
  await c.remove('format-on-edit')
  assert.ok(!existsSync(join(dir, SETTINGS.everyone)) && !existsSync(join(dir, '.claude/hooks/format-on-edit.mjs')))
  assert.equal(readFileSync(join(dir, SETTINGS.me), 'utf8'), '{ // mine\n}\n')
  // Letters of another kind would come back as question marks.
  const odd = Buffer.concat([Buffer.from('{ "env": { "NAME": "M'), Buffer.from([0xe4]), Buffer.from('ra" } }\n')])
  writeFileSync(join(dir, SETTINGS.everyone), odd)
  await c.apply(['format-on-edit'], 'everyone')
  assert.match((await c.state()).rows['format-on-edit'].error!, /^\.claude\/settings\.json is not written in a way/)
  assert.deepEqual(readFileSync(join(dir, SETTINGS.everyone)), odd)
})

test('setup: what git would take in all the same is not called only mine, and nothing is left behind', async () => {
  // A project that says of these folders that they belong to it.
  const open = inGit(project({ ...SHOP, '.gitignore': '.env\n.claude/*\n!.claude/hooks/\n!.claude/hooks/**\n!.claude/skills/\n!.claude/skills/**\n' }))
  put(open, { '.git/info/exclude': '# mine, in old letters: M\xe4ra\n/notes\n' })
  writeFileSync(join(open, '.git/info/exclude'), '# mine, in old letters: M\xe4ra\n/notes\n', 'latin1')
  const was = whole(open), o = await card(open)
  await o.apply(['protect-files', 'write-tests', 'code-reviewer'])
  const rows = (await o.state()).rows
  assert.equal(rows['protect-files'].error, 'A rule with ! in a .gitignore has git take in .claude/hooks/protect-files.mjs all the same, so it would reach everyone.')
  assert.match(rows['write-tests'].error!, /^A rule with ! in a \.gitignore has git take in \.claude\/skills\/write-tests\/SKILL\.md/)
  assert.deepEqual(rows['code-reviewer'], { me: true })
  assert.deepEqual([status(open), o.notes], [[], ['Set up for you: the subagent code-reviewer.']])
  await o.remove('code-reviewer')
  assert.deepEqual(whole(open), was, 'every step was taken back, and the list is byte for byte what it was')

  // Settings of one's own that are in git reach everyone with the next commit.
  const shared = inGit(project({ ...SHOP, [SETTINGS.me]: { env: { A: '1' } } }))
  const s = await card(shared), now = whole(shared)
  await s.apply(['protect-files'])
  assert.equal((await s.state()).rows['protect-files'].error, 'git has .claude/settings.local.json already, so it would reach everyone. Set it up for everyone instead.')
  assert.deepEqual(whole(shared), now)
  await s.apply(['protect-files'], 'everyone')
  assert.deepEqual((await s.state()).rows['protect-files'], { everyone: true })

  // One that was only mine and that a colleague's commit has brought in is everybody's.
  const dir = inGit(project(SHOP)), c = await card(dir)
  await c.apply(['write-tests', 'protect-files'])
  git(dir, 'add', '-f', '.agents', '.claude/skills', SETTINGS.me, '.claude/hooks'); git(dir, 'commit', '-m', 'All of it')
  assert.deepEqual(standing(await c.state()), { 'write-tests': 'everyone', 'protect-files': 'everyone' })

  // A rule the person wrote themselves is not taken out with ours.
  const own = inGit(project(SHOP))
  appendFileSync(join(own, '.git/info/exclude'), '/.claude/settings.local.json\n')
  const list = excluded(own), p = await card(own)
  await p.apply(['protect-files', 'write-tests'])
  assert.notEqual(excluded(own), list)
  for (const id of ['protect-files', 'write-tests']) await p.remove(id)
  assert.equal(excluded(own), list)
})

test('setup: only for me holds where a link or a repository of its own is in the way', async () => {
  const link = (to: string, at: string) => symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir')
  const all = ['protect-files', 'write-tests', 'code-reviewer'], mine = { 'protect-files': 'me', 'write-tests': 'me', 'code-reviewer': 'me' }
  const through = async (dir: string, repo: string) => {
    // The link may be new to git itself, which it is on a Mac and on Linux and is not on Windows.
    const offered = async () => (await gitStatus(dir)).files.map((f) => f.path).sort()
    const was = [tree(dir), excluded(repo), status(repo)], own = await offered(), c = await card(dir)
    await c.apply(all)
    assert.deepEqual([standing(await c.state()), status(repo)], [mine, was[2]], dir)
    // For everyone it is there to be committed where it really is, which is all the commit sheet offers,
    // and taken out it leaves the link.
    await c.apply(all, 'everyone')
    const s = await c.state()
    assert.deepEqual([standing(s), [...(s.fresh ?? [])].sort()], [Object.fromEntries(all.map((id) => [id, 'everyone'])), (await offered()).filter((f) => !own.includes(f))], dir)
    assert.ok(s.fresh!.length >= 4, dir)
    for (const id of all) await c.remove(id)
    assert.deepEqual([tree(dir), excluded(repo), status(repo)], was, dir)
  }
  // The folder of the one tool is a link to that of the others, or to a place the team keeps such things in.
  for (const to of ['.agents', 'tools/claude']) {
    const dir = project({ ...SHOP, [`${to}/notes.md`]: 'Ours.\n' })
    link(join(dir, to), join(dir, '.claude'))
    await through(inGit(dir), dir)
    assert.ok(lstatSync(join(dir, '.claude')).isSymbolicLink())
  }
  // The folder behind the link is empty, and is not ours to clear away.
  const bare = project(SHOP)
  mkdirSync(join(bare, '.agents'))
  link(join(bare, '.agents'), join(bare, '.claude'))
  await through(inGit(bare), bare)
  assert.ok(existsSync(join(bare, '.claude/')))
  // The room is in a folder that is a link into a repository, and one where .git is a link itself.
  const root = inGit(project({ 'README.md': '', ...Object.fromEntries(Object.entries(SHOP).map(([f, t]) => [`apps/shop/${f}`, t])) })), way = join(dirname(root), 'way')
  link(join(root, 'apps/shop'), way)
  await through(way, root)
  link(join(root, 'apps/shop'), join(root, 'shop'))
  await through(join(root, 'shop'), root)
  const kept = inGit(project(SHOP)), store = join(dirname(kept), 'store')
  renameSync(join(kept, '.git'), store)
  link(store, join(kept, '.git'))
  await through(kept, kept)

  // A folder with a repository of its own has a list of its own, and what is in it is not the other's to commit.
  const dir = inGit(project(SHOP)), inner = inGit(put(join(dir, '.claude'), { 'notes.md': 'Ours.\n' })), c = await card(dir)
  await c.apply(all)
  assert.deepEqual([standing(await c.state()), status(dir), status(inner)], [mine, ['?? .claude/'], []])
  await c.apply(all, 'everyone')
  assert.deepEqual([status(dir), (await c.state()).fresh], [['?? .agents/skills/write-tests/SKILL.md', '?? .claude/'], ['.agents/skills/write-tests/SKILL.md']])
  assert.deepEqual(status(inner), ['?? agents/code-reviewer.md', '?? hooks/protect-files.mjs', '?? settings.json', '?? skills/write-tests/SKILL.md'])

  // What a rule takes in by the name of the link, and what git cannot speak for, is not called only mine.
  const open = project({ ...SHOP, '.gitignore': '.env\n!.claude/hooks/**\n', '.agents/notes.md': 'Ours.\n' })
  link(join(open, '.agents'), join(open, '.claude'))
  const o = await card(inGit(open))
  await o.apply(['protect-files'])
  assert.deepEqual([status(open), standing(await o.state())], [[], process.platform === 'win32' ? { 'protect-files': 'A rule with ! in a .gitignore has git take in .claude/hooks/protect-files.mjs all the same, so it would reach everyone.' } : { 'protect-files': 'me' }])
  const broken = inGit(project(SHOP)), files = tree(broken), list = excluded(broken), b = await card(broken)
  writeFileSync(join(broken, '.git/index'), 'no index')
  await b.apply(['protect-files'])
  assert.match((await b.state()).rows['protect-files'].error!, /^Git could not say whether it leaves \.claude\/hooks\/protect-files\.mjs out: .*index.*[.]$/)
  assert.deepEqual([tree(broken), excluded(broken), b.notes], [files, list, []])
})

test('setup: whatever else is in these folders, the card still works', async () => {
  const link = (to: string, at: string) => { mkdirSync(dirname(at), { recursive: true }); symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir') }
  const away = project({ 'SKILL.md': 'Not in the project.\n' }, 'away')
  // A skill that was cloned with git, a large one, and one that is a link: out of the project, and within it.
  const dir = inGit(project(SHOP))
  inGit(put(join(dir, '.claude/skills/pdf'), { 'SKILL.md': 'Cloned.\n' }))
  put(dir, { '.claude/skills/fonts/all.ttf': 'x'.repeat(3e6), '.agents/skills/tables/SKILL.md': 'Linked.\n' })
  link(away, join(dir, '.agents/skills/away'))
  link(join(dir, '.agents/skills/tables'), join(dir, '.claude/skills/tables'))
  link(away, join(dir, '.claude/hooks/away'))
  // And a list of servers that is kept for several projects.
  link(away, join(dir, SERVERS_FILE))
  const c = await card(dir)
  assert.deepEqual([standing(await c.state()), (await c.state()).fresh], [{}, undefined])
  const was = status(dir)
  await c.apply(['protect-files', 'write-tests'])
  assert.deepEqual([standing(await c.state()), status(dir)], [{ 'protect-files': 'me', 'write-tests': 'me' }, was])
  await c.apply(['write-tests', 'context7'], 'everyone')
  const s = await c.state()
  assert.deepEqual([standing(s), s.fresh!.sort()], [{ 'protect-files': 'me', 'write-tests': 'everyone', context7: 'That file is not in the room’s folder.' }, ['.agents/skills/write-tests/SKILL.md', '.claude/skills/write-tests/SKILL.md']])
  for (const id of ['protect-files', 'write-tests']) await c.remove(id)
  assert.deepEqual(status(dir), was)
})

test('setup: two folders of one repository have one list of what git leaves out', async () => {
  // The other has a long name, as they get from a branch, and what is said of it is said to the end.
  const home = inGit(project(SHOP)), other = join(dirname(home), 'shop-checkout-with-saved-addresses-and-gift-cards-for-returning-customers'), all = ['protect-files', 'write-tests']
  git(home, 'worktree', 'add', other, '-b', 'other')
  const clean = excluded(home), a = await card(home), b = await card(other)
  const both = async (want: object) => { for (const c of [a, b]) assert.deepEqual(standing(await c.state()), want); assert.deepEqual([status(home), status(other)], [[], []]) }
  for (const c of [a, b]) await c.apply(all)
  await both({ 'protect-files': 'me', 'write-tests': 'me' })
  // For everyone in the one, it would come to light in the other.
  await a.apply(all, 'everyone')
  const why = (dir: string) => `me You have it only for you in ${dir.replace(/\\/g, '/')}, and git has one list of what it leaves out for both folders. Take it out there first.`
  assert.deepEqual(Object.fromEntries(Object.entries(standing(await a.state())).map(([id, t]) => [id, t.replace(/\\/g, '/')])), { 'protect-files': why(other), 'write-tests': why(other) })
  assert.deepEqual([status(home), status(other), existsSync(join(home, SETTINGS.everyone))], [[], [], false])
  // Taken out in the one, it is still nobody else's in the other.
  for (const id of all) await a.remove(id)
  assert.deepEqual([standing(await a.state()), standing(await b.state()), status(home), status(other)], [{}, { 'protect-files': 'me', 'write-tests': 'me' }, [], []])
  for (const id of all) await b.remove(id)
  await both({})
  assert.equal(excluded(home), clean)
  // The other way round: what waits to be committed in the one would be lost to git.
  await b.apply(['write-tests'], 'everyone')
  await a.apply(['write-tests'])
  assert.match((await a.state()).rows['write-tests'].error!, /^\.claude\/skills\/write-tests\/SKILL\.md is in .*customers and not committed yet, and git has one list .* Commit it there first\.$/)
  assert.deepEqual([status(home), status(other).length, tree(home).includes('.claude/skills/write-tests/SKILL.md')], [[], 2, false])
  git(other, 'add', '-A'); git(other, 'commit', '-m', 'Skill')
  await a.apply(['write-tests'])
  assert.deepEqual([standing(await a.state()), standing(await b.state()), status(home)], [{ 'write-tests': 'me' }, { 'write-tests': 'everyone' }, []])
  await a.apply(['write-tests'], 'everyone')
  assert.deepEqual([standing(await a.state()), status(home).length], [{ 'write-tests': 'everyone' }, 2])
})

test('setup: when the last step fails, the ones before it are taken back', { skip: process.platform !== 'win32' && 'only Windows keeps a file that is read-only from being put in its place' }, async () => {
  const dir = inGit(project({ ...SHOP, '.gitignore': '.env\n.claude/settings.local.json\n' }))
  put(dir, { [SETTINGS.me]: { env: { A: '1' } } })
  const was = whole(dir), c = await card(dir)
  chmodSync(join(dir, SETTINGS.me), 0o444)
  try {
    await c.apply(['protect-files'])
    assert.match((await c.state()).rows['protect-files'].error!, /EPERM|EACCES/)
    assert.deepEqual([whole(dir), c.notes], [was, []])
  } finally { chmodSync(join(dir, SETTINGS.me), 0o666) }
  // The settings for everyone are written by then, and only mine cannot be emptied.
  await c.apply(['protect-files'])
  const mine = whole(dir)
  chmodSync(join(dir, SETTINGS.me), 0o444)
  try {
    await c.apply(['protect-files'], 'everyone')
    assert.match((await c.state()).rows['protect-files'].error!, /EPERM|EACCES/)
    assert.deepEqual([whole(dir), c.notes.length], [mine, 1])
  } finally { chmodSync(join(dir, SETTINGS.me), 0o666) }
})

test('setup: what cannot be put away stays as it was, and can be taken out later', async () => {
  const dir = inGit(project(SHOP)), kept = join(dirname(dir), 'kept')
  writeFileSync(kept, '')
  // Neither the recycle bin nor Wolfpack's own folder takes it.
  let held = true
  const c = await card(dir, { get data() { return held ? kept : undefined } })
  await c.apply(['protect-files', 'write-tests'])
  const was = whole(dir)
  await assert.rejects(c.remove('protect-files'))
  assert.deepEqual([whole(dir), standing(await c.state()), c.notes.length], [was, { 'protect-files': 'me', 'write-tests': 'me' }, 1])
  held = false
  for (const id of ['protect-files', 'write-tests']) await c.remove(id)
  assert.deepEqual([standing(await c.state()), status(dir), existsSync(join(dir, '.claude'))], [{}, [], false])
})

test('setup: what the project has outgrown can be brought up to date, and only as long as nobody made it their own', async () => {
  const dir = inGit(project(SHOP)), c = await card(dir)
  const all = ['protect-files', 'check-project', 'write-tests', 'code-reviewer']
  await c.apply(all)
  put(dir, { '.claude/skills/write-tests/SKILL.md': 'My own way.\n' })
  // From npm to pnpm: another lock file and other commands.
  rmSync(join(dir, 'package-lock.json'))
  put(dir, { 'pnpm-lock.yaml': '' })
  git(dir, 'add', '-A'); git(dir, 'commit', '-m', 'pnpm')
  assert.deepEqual(standing(await c.state()), { 'protect-files': 'me', 'check-project': 'me', 'code-reviewer': 'me', 'write-tests': 'There is a skill of this name here already' }, 'the card it came from still finds it as it wrote it')
  await c.again()
  assert.deepEqual(standing(await c.state()), { 'protect-files': 'me old', 'check-project': 'me old', 'code-reviewer': 'me old', 'write-tests': 'There is a skill of this name here already' })
  // It stays for whom it is, whatever is chosen on the card for the rest.
  await c.apply([...all, 'context7'], 'everyone')
  assert.deepEqual(standing(await c.state()), { 'protect-files': 'me', 'check-project': 'me', 'code-reviewer': 'me', 'write-tests': 'There is a skill of this name here already', context7: 'everyone' })
  assert.equal(c.notes.at(-1), 'Brought up to date: the hook Protect files, the skill /check-project, and the subagent code-reviewer. Set up for everyone on this project: the MCP server Context7. The files are in the project and not committed yet.')
  assert.match(readFileSync(join(dir, '.claude/hooks/protect-files.mjs'), 'utf8'), /pnpm install/)
  assert.match(readFileSync(join(dir, '.agents/skills/check-project/SKILL.md'), 'utf8'), /pnpm run lint/)
  assert.equal(readFileSync(join(dir, '.claude/skills/write-tests/SKILL.md'), 'utf8'), 'My own way.\n')
  assert.deepEqual(status(dir), ['?? .mcp.json'])
  // The older card does not offer to go back, and does not do so either when more is asked of it.
  assert.equal((await c.state('fits0')).rows['protect-files'].old, undefined)
  const now = ['.claude/hooks/protect-files.mjs', '.claude/skills/check-project/SKILL.md', '.agents/skills/check-project/SKILL.md'].map((f) => [f, readFileSync(join(dir, f), 'utf8')])
  await c.s.apply('room', 'fits0', ['protect-files', 'check-project'], 'everyone')
  assert.deepEqual(standing(await c.state()), { 'protect-files': 'everyone', 'check-project': 'everyone', 'code-reviewer': 'me', 'write-tests': 'There is a skill of this name here already', context7: 'everyone' })
  assert.deepEqual(now.map(([f]) => [f, readFileSync(join(dir, f), 'utf8')]), now)
})

test('setup: what is only half there is said to be, and is put right', async () => {
  const dir = inGit(project(SHOP)), c = await card(dir)
  await c.apply(['protect-files', 'check-project', 'check-when-done'])
  const good = whole(dir)
  rmSync(join(dir, '.claude/hooks/protect-files.mjs'))
  rmSync(join(dir, '.agents/skills/check-project'), { recursive: true })
  const settings = JSON.parse(readFileSync(join(dir, SETTINGS.me), 'utf8'))
  delete settings.hooks.Stop
  put(dir, { [SETTINGS.me]: settings })
  assert.deepEqual(standing(await c.state()), { 'protect-files': 'me old', 'check-project': 'me old', 'check-when-done': 'me old' })
  await c.apply(['protect-files', 'check-project', 'check-when-done'])
  assert.deepEqual([standing(await c.state()), new Map(whole(dir) as [string, string][])], [{ 'protect-files': 'me', 'check-project': 'me', 'check-when-done': 'me' }, new Map(good as [string, string][])])
  // In both settings it runs twice. Put right, it is everybody's.
  put(dir, { [SETTINGS.everyone]: readFileSync(join(dir, SETTINGS.me), 'utf8').replaceAll(dir.replace(/\\/g, '/'), HERE) })
  assert.deepEqual((await c.state()).rows['protect-files'], { me: true, everyone: true, old: true })
  await c.apply(['protect-files', 'check-when-done'])
  assert.deepEqual([(await c.state()).rows['protect-files'], existsSync(join(dir, SETTINGS.me))], [{ everyone: true }, false])
  // The project was moved: only mine goes by its whole path.
  const from = inGit(project(SHOP)), m = await card(from)
  await m.apply(['protect-files'])
  const to = join(dirname(from), 'moved')
  renameSync(from, to)
  const n = await card(to)
  assert.deepEqual(standing(await n.state()), { 'protect-files': 'me old' })
  await n.apply(['protect-files'])
  assert.ok(readFileSync(join(to, SETTINGS.me), 'utf8').includes(`${to.replace(/\\/g, '/')}/.claude/hooks/protect-files.mjs`))
  assert.deepEqual(standing(await n.state()), { 'protect-files': 'me' })
})

test('setup: a tool of mine is switched on in Wolfpack, and one that does not start is not left on', async () => {
  const dir = project(SHOP)
  const ok = await card(dir)
  await ok.apply(['context7'])
  assert.deepEqual([ok.tools, standing(await ok.state()), existsSync(join(dir, '.mcp.json')), ok.notes], [['context7 on'], { context7: 'me' }, false, ['Set up for you: the MCP server Context7.']])
  // The two places it can be in are apart: one can go and the other stay.
  await ok.apply(['context7'], 'everyone')
  assert.deepEqual((await ok.state()).rows.context7, { me: true, everyone: true })
  await ok.remove('context7')
  assert.deepEqual([ok.tools, standing(await ok.state()), ok.notes.at(-1)], [['context7 on', 'context7 off'], { context7: 'everyone' }, 'Switched off the MCP server Context7.'])
  await ok.remove('context7')
  assert.equal(ok.tools.length, 2, 'what is not on is not switched off')
  await ok.remove('context7', 'everyone')
  assert.deepEqual([standing(await ok.state()), ok.notes.at(-1)], [{}, 'Took out the MCP server Context7.'])
  const bad = await card(dir, { tool: (_, on) => ({ state: on ? 'error' : 'ready', error: 'npm error network request failed' }) })
  await bad.apply(['context7'])
  assert.deepEqual([bad.tools, standing(await bad.state()), bad.notes], [['context7 on', 'context7 off'], { context7: 'npm error network request failed.' }, []])
  // One that needs a key says so, and can still be put in the list for everyone, by the key's name.
  const store = project({ 'package.json': { dependencies: { '@supabase/supabase-js': '3' } } })
  const lacking = await card(store, { missing: ['a Supabase access token'] })
  assert.deepEqual((await lacking.state()).rows.supabase, { needs: 'Needs a Supabase access token', tool: 'supabase' })
  await lacking.apply(['supabase'])
  assert.deepEqual([lacking.tools, (await lacking.state()).rows.supabase.error], [[], 'It needs a Supabase access token first.'])
  await lacking.apply(['supabase'], 'everyone')
  assert.equal((await lacking.state()).rows.supabase.everyone, true)
  const names = CATALOG.find((t) => t.id === 'supabase')!.secrets!.flatMap((s) => (s.env && !s.optional ? [s.env] : []))
  assert.deepEqual(JSON.parse(readFileSync(join(store, '.mcp.json'), 'utf8')).mcpServers.supabase.env, Object.fromEntries(names.map((n) => [n, `\${${n}:-}`])))
})

test('setup: a hook that could not run here is not offered', async () => {
  const dir = project(SHOP)
  for (const [version, needs] of [['2.1.138', `Needs Claude Code ${CLAUDE_MIN} or newer, and this is 2.1.138`], ['2.1.99', `Needs Claude Code ${CLAUDE_MIN} or newer, and this is 2.1.99`], [CLAUDE_MIN, undefined], ['2.2.0', undefined], ['10.0.1', undefined], [undefined, undefined]]) {
    const c = await card(dir, { version }), s = await c.state()
    assert.deepEqual([s.rows['protect-files'], s.rows['check-project']], [needs ? { needs } : {}, {}], version)
    if (!needs) continue
    await c.apply(['protect-files'], 'everyone')
    assert.equal((await c.state()).rows['protect-files'].error, `${needs}.`)
    assert.ok(!existsSync(join(dir, '.claude')))
  }
})

test('setup: a room in a copy, a folder without git, and one deep inside a repository', async () => {
  const home = inGit(project(SHOP))
  const mine = await card(home)
  await mine.apply(['check-project', 'format-on-edit'])
  const copy = join(dirname(home), 'copy')
  git(home, 'worktree', 'add', copy, '-b', 'work')
  const c = await card(copy, { home, meta: { copy: { source: home, path: copy, branch: 'work', base: 'main' } } as Partial<RoomMeta> })
  assert.equal((await c.state()).only, 'copy')
  assert.deepEqual(standing(await c.state()), { 'check-project': 'You have it in the project already, only for you', 'format-on-edit': 'You have it in the project already, only for you' }, 'one list of git holds for both')
  await c.apply(['protect-files', 'context7', 'deps', 'check-project'])
  assert.deepEqual(standing(await c.state()), { 'protect-files': 'everyone', context7: 'everyone', deps: 'me', 'check-project': 'You have it in the project already, only for you', 'format-on-edit': 'You have it in the project already, only for you' }, 'what git leaves out would stay behind in the copy')
  assert.deepEqual(status(copy), ['?? .claude/hooks/protect-files.mjs', '?? .claude/settings.json', '?? .mcp.json'])
  assert.deepEqual(status(home), [], 'and what is only mine in the project stays out of git')
  assert.equal(c.flows[0].workspace, home, 'a flow works in the project itself')
  assert.equal(readFileSync(join(copy, SETTINGS.everyone), 'utf8').includes(home.replace(/\\/g, '/')), false)
  // Its branch has one that is only mine in the project. Taken out here, mine is still nobody else's.
  for (const root of ['.claude/skills', '.agents/skills']) put(copy, { [`${root}/check-project/SKILL.md`]: readFileSync(join(home, root, 'check-project/SKILL.md'), 'utf8') })
  git(copy, 'add', '-f', '.claude/skills', '.agents/skills'); git(copy, 'commit', '-m', 'Theirs')
  assert.deepEqual((await c.state()).rows['check-project'], { everyone: true })
  await c.remove('check-project')
  assert.deepEqual([existsSync(join(copy, '.agents')), existsSync(join(home, '.agents/skills/check-project/SKILL.md')), status(home)], [false, true, []])

  // An empty .git is what an attempt left behind, and no repository.
  const plain = project(SHOP)
  mkdirSync(join(plain, '.git'))
  const p = await card(plain)
  await p.apply(['write-tests', 'protect-files'])
  const s = await p.state()
  assert.deepEqual([standing(s), s.fresh, s.ignored], [{ 'protect-files': 'me', 'write-tests': 'me everyone' }, undefined, undefined])
  await p.apply(['code-reviewer'], 'everyone')
  assert.equal(p.notes.at(-1), 'Set up for everyone on this project: the subagent code-reviewer. The files are in the project.', 'nothing to commit where there is no git')

  // The letter with its accent apart, as macOS may hand it out.
  const root = inGit(project({ 'README.md': '' })), sub = 'apps [new]/Bu\u0308ro'
  put(join(root, sub), SHOP)
  git(root, 'add', '-A'); git(root, 'commit', '-m', 'Shop')
  const deep = await card(join(root, sub))
  await deep.apply(['protect-files', 'write-tests'])
  assert.deepEqual([status(root), standing(await deep.state())], [[], { 'protect-files': 'me', 'write-tests': 'me' }], 'a name with brackets in it is no pattern')
  await deep.apply(['write-tests'], 'everyone')
  assert.deepEqual([status(root).length, (await deep.state()).fresh?.map((f) => f.normalize('NFD')).sort()], [2, [`${sub}/.agents/skills/write-tests/SKILL.md`, `${sub}/.claude/skills/write-tests/SKILL.md`]], 'named from the top of the repository, as git does')
  await deep.remove('write-tests')
  await deep.remove('protect-files')
  git(root, 'add', '-A')
  assert.deepEqual([status(root), (await deep.state()).fresh], [[], undefined])
})

test('setup: says when an ignore file would keep it from the others', async () => {
  const dir = inGit(project({ ...SHOP, '.gitignore': '.claude/\n.env\n' }))
  const c = await card(dir)
  assert.equal((await c.state()).ignored, '.gitignore')
  assert.equal((await (await card(inGit(project(SHOP)))).state()).ignored, undefined)
  // The person's own list, which nobody else has, is one as well.
  const own = inGit(project(SHOP))
  appendFileSync(join(own, '.git/info/exclude'), '.claude/\n')
  assert.equal((await (await card(own)).state()).ignored, '.git/info/exclude')
  // What it leaves out itself, for only me, is no ignore file of the project, and neither is one that takes it back in.
  const other = inGit(project({ ...SHOP, '.gitignore': '.env\n!.mcp.json\n' }))
  const o = await card(other)
  await o.apply(['protect-files', 'write-tests'])
  assert.equal((await o.state()).ignored, undefined)
})

test('setup: one thing at a time, and only on a card that is there and for this folder', async () => {
  const c = await card(inGit(project(SHOP)))
  const first = c.apply(['protect-files', 'write-tests'])
  await assert.rejects(c.apply(['code-reviewer']), /already/)
  const during = await c.state()
  assert.ok(Object.values(during.rows).some((r) => r.busy))
  await first
  assert.ok(!Object.values((await c.state()).rows).some((r) => r.busy))
  assert.ok(c.emitted() >= 3, 'a card that is open hears of each')
  await assert.rejects(c.s.state('room', 'gone'), /not in the room/)
  await assert.rejects(c.s.apply('other', 'fits0', ['protect-files'], 'me'), /not in the room/)
  await c.remove('ui-reviewer')
  assert.equal(c.notes.length, 1, 'what is not there cannot be taken out')
  // The room works somewhere else by now: what fits the one project is not written into the other.
  const was = c.meta.workspace, other = inGit(project({ 'README.md': '' }))
  c.meta.workspace = other
  for (const go of [() => c.state(), () => c.apply(['protect-files']), () => c.remove('write-tests')]) await assert.rejects(go(), /^Error: This is for the folder the room worked in before\. Type \/setup/)
  assert.deepEqual(tree(other), ['README.md'])
  c.meta.workspace = was
  assert.deepEqual(standing(await c.state()), { 'protect-files': 'me', 'write-tests': 'me' })
})

// ---- In a room

async function roomIn(t: TestContext, dir: string) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'wolfpack-setup-room-')))
  const had = process.env.WOLFPACK_PATH
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), ['claude', 'codex'])
  process.env.WOLFPACK_PATH_ONLY = '1'
  process.env.FAKE_LOG = join(root, 'calls.jsonl')
  resetPath()
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const hands = new Hands()
  await hands.start()
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  store.saveSettings({ route: 'order' })
  const toasts: string[] = []
  const engine = new Engine(store, { emit: () => {}, notify: (_title, body) => { toasts.push(body) }, packs: () => [] }, hands)
  t.after(() => { engine.stopAll(); hands.stop(); had === undefined ? delete process.env.WOLFPACK_PATH : process.env.WOLFPACK_PATH = had; delete process.env.FAKE_LOG; delete process.env.FAKE_WORK; resetPath() })
  await engine.refresh()
  const { id } = engine.create({ crew: ['claude', 'codex'], workspace: dir })
  const calls = () => (existsSync(process.env.FAKE_LOG!) ? readFileSync(process.env.FAKE_LOG!, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { name: string; input: string }) : [])
  return { engine, store, id, calls, toasts, data: join(root, 'data'), events: () => store.events(id) }
}

test('setup: in a room it asks no agent, and the agents know of it afterwards', async (t) => {
  const dir = project(SHOP)
  const r = await roomIn(t, dir)
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  const [you, note] = r.events()
  assert.equal(r.events().length, 2)
  assert.ok(you.kind === 'you' && note.kind === 'note' && note.setup)
  assert.deepEqual([you.text, you.setup, you.lead, you.to], ['Set up this project', true, undefined, undefined])
  assert.deepEqual(r.calls(), [], 'nobody was asked')
  assert.match(note.text, /^Looked through the project\. It is made with Next\.js, React, TypeScript and Playwright\. What fits it: Hooks: Format on edit, Protect files, Check before done\. Skills: /)
  assert.equal(r.store.room(r.id)!.name, `Set up ${basename(dir)}`)
  assert.equal(r.store.room(r.id)!.blocks.find((b) => b.id === 'brief'), undefined, 'setting up is not what the room is for')
  assert.equal(r.engine.live(r.id).doing, '')

  r.engine.fitted(r.id, 'Set up for you: the hook Protect files.')
  r.engine.send(r.id, 'Make the cart faster', 'full')
  await r.engine.idle(r.id)
  assert.equal(r.store.room(r.id)!.blocks.find((b) => b.id === 'brief')?.text, 'Make the cart faster')
  assert.equal(r.store.room(r.id)!.name, 'Make the cart faster')
  const asked = r.calls()[0].input
  assert.match(asked, /\[The person had Wolfpack look through this project\. .* sets up the ones they want with a click\./)
  assert.doesNotMatch(asked, /Person: Set up this project/, 'nobody takes it for their task')
  assert.match(asked, /\[Set up for you: the hook Protect files\.\]/)
  assert.match(asked, /Your turn: [^]*Person: Make the cart faster$/, 'and are asked for what the room is for')
})

test('setup: a message behind it goes to the crew, and while the room works it waits its turn', async (t) => {
  const r = await roomIn(t, project({ 'package.json': { dependencies: { react: '19' } } }))
  process.env.FAKE_WORK = '300'
  r.engine.send(r.id, 'Look at the cart', 'full')
  r.engine.send(r.id, '/setup', 'full')
  assert.equal(r.engine.live(r.id).queued?.length, 1)
  await r.engine.idle(r.id)
  const kinds = r.events().filter((e) => e.kind === 'you' || (e.kind === 'note' && e.setup) || e.kind === 'say').map((e) => (e.kind === 'you' ? e.text : e.kind))
  assert.deepEqual(kinds, ['Look at the cart', 'say', 'Set up this project', 'note'])
  assert.equal(r.store.room(r.id)!.blocks.find((b) => b.id === 'brief')?.text, 'Look at the cart')
  const n = r.calls().length
  r.engine.send(r.id, '/setup with tests please', 'full')
  await r.engine.idle(r.id)
  assert.equal(r.calls().length, n + 1, 'with words behind it, it is a message')
})

test('setup: a room that waits for a limit to end still waits after it, and then gets what the person asked for', async (t) => {
  const r = await roomIn(t, project(SHOP))
  const engine = r.engine as any
  r.engine.send(r.id, 'Make the cart faster', 'full')
  await r.engine.idle(r.id)
  engine.add(r.id, { kind: 'wall', from: 'claude', to: '', reason: 'hit its limit', until: Date.now() + 3600e3, access: 'full' })
  r.store.spent.claude = { until: Date.now() + 3600e3, reason: 'limit' }
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  r.engine.fitted(r.id, `Set up for you: the skill /${'long-name-'.repeat(600)}.`)
  assert.equal(r.store.lastWall(r.id)?.kind, 'wall')
  assert.equal(r.store.room(r.id)!.ended?.failed, true, 'it does not look done')
  // The same from the end of its file, where what came after is longer than what is read at first.
  r.store.flush()
  const { Store } = await import('../electron/store')
  assert.equal(new Store(r.data, { seal: (x: string) => x, open: (x: string) => x }).lastWall(r.id)?.kind, 'wall')
  r.store.spent.claude.until = Date.now() - 1
  engine.resumeRoom(r.id)
  await r.engine.idle(r.id)
  const asked = r.calls().at(-1)!.input
  assert.equal(r.calls().length, 2)
  assert.match(asked, /Your turn: [^]*Person: Make the cart faster/)
  assert.doesNotMatch(asked, /Person: Set up this project/)
  assert.equal(r.store.lastWall(r.id)?.kind, 'say', 'and does not wait any more')
})

test('setup: a turn the person stopped before it did not fail, and an open question is not answered by it', async (t) => {
  const r = await roomIn(t, project(SHOP))
  const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 10_000; !ok();) { assert.ok(Date.now() < end, what); await new Promise((d) => setTimeout(d, 10)) } }
  process.env.FAKE_DELAY = '400'
  t.after(() => { delete process.env.FAKE_DELAY })
  r.engine.send(r.id, 'Make the cart faster', 'full')
  await until('it never began', () => r.engine.live(r.id).turns.some((x) => x.text || x.acts.length))
  r.engine.stop(r.id)
  await r.engine.idle(r.id)
  delete process.env.FAKE_DELAY
  assert.ok(r.events().some((e) => e.kind === 'say' && e.error === 'Stopped'))
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  assert.equal(r.store.room(r.id)!.ended?.failed, false)
  // Nor did one that was cut short when Wolfpack closed. One that really failed did.
  for (const [error, failed] of [['Cut short', false], ['It broke', true]] as const) {
    r.store.append(r.id, { id: `cut-${error}`, at: Date.now(), kind: 'say', who: 'claude', text: '', acts: [], error } as Event)
    r.engine.send(r.id, '/setup', 'full')
    await r.engine.idle(r.id)
    assert.equal(r.store.room(r.id)!.ended?.failed, failed, error)
  }

  // An agent holds its turn for an answer: /setup waits its turn, and the question stays open.
  r.engine.send(r.id, 'AskMe: build the login', 'workspace')
  await until('the question never came', () => r.engine.live(r.id).asking?.length)
  r.engine.send(r.id, '/setup', 'full')
  assert.deepEqual([r.engine.live(r.id).asking?.length, r.engine.live(r.id).queued?.map((q) => q.text)], [1, ['/setup']])
  // So does what a button on a card asks the crew. What the person types is the answer.
  const card = r.events().findLast((e) => e.kind === 'note' && e.setup)!
  r.engine.send(r.id, 'Look further', 'full', { about: card.id })
  assert.deepEqual([r.engine.live(r.id).asking?.length, r.engine.live(r.id).queued?.map((q) => q.text)], [1, ['/setup', 'Look further']])
  assert.ok(!r.events().some((e) => e.kind === 'chose'))
  r.engine.send(r.id, 'In SQLite, please', 'workspace')
  await r.engine.idle(r.id)
  assert.deepEqual(r.events().flatMap((e) => (e.kind === 'chose' ? [e.label] : [])), ['In SQLite, please'])
  assert.deepEqual(r.events().slice(-4).map((e) => (e.kind === 'you' ? e.text : e.kind)), ['Set up this project', 'note', 'Look further', 'say'])
  assert.equal(r.events().filter((e) => e.kind === 'note' && e.setup).length, 4)
})

test('setup: what a click on the card asks the crew is not what the room is for', async (t) => {
  const dir = project(SHOP), r = await roomIn(t, dir)
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  const card = r.events().at(-1)!
  assert.ok(card.kind === 'note' && card.setup)
  const meta = () => r.store.room(r.id)!, brief = () => meta().blocks.find((b) => b.id === 'brief')?.text
  r.engine.send(r.id, lookFurther(card.setup), 'full', { about: card.id })
  await r.engine.idle(r.id)
  assert.equal(r.calls().length, 1)
  assert.deepEqual([meta().name, brief()], [`Set up ${basename(dir)}`, undefined])
  r.engine.send(r.id, '/skills Next.js', 'full', { about: card.id })
  assert.deepEqual([meta().name, brief()], [`Set up ${basename(dir)}`, undefined], 'nor is a search for skills')
  r.engine.stop(r.id)
  await r.engine.idle(r.id)
  r.engine.send(r.id, 'Make the cart faster', 'full')
  await r.engine.idle(r.id)
  assert.deepEqual([meta().name, brief()], ['Make the cart faster', 'Make the cart faster'])
  // What was sent out by the room itself is not found as the person's words.
  assert.ok(!(await r.engine.search('Set up this project')).some((h) => h.event))
  assert.ok((await r.engine.search('cart faster')).some((h) => h.event))
})

test('setup: a room that goes on to another folder is not named after the first', async (t) => {
  const r = await roomIn(t, project(SHOP)), name = () => r.store.room(r.id)!.name
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  assert.equal(name(), 'Set up shop')
  const pier = project({ 'index.html': '' }, 'pier')
  r.engine.setWorkspace(r.id, pier)
  assert.equal(name(), 'New room')
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  assert.equal(name(), 'Set up pier')
  r.engine.rename(r.id, 'The pier')
  r.engine.setWorkspace(r.id, project(SHOP))
  assert.equal(name(), 'The pier', 'a name the person gave it stays')
  // So does one that comes from their own words and only reads the same.
  const own = r.engine.create({ crew: ['claude'], workspace: project(SHOP) }).id
  r.engine.send(own, 'Set up shop', 'full')
  await r.engine.idle(own)
  assert.equal(r.engine.fork(own, '')!.name, 'Set up shop, fork')
  r.engine.setWorkspace(own, pier)
  assert.equal(r.store.room(own)!.name, 'Set up shop')
})

test('setup: a room that only set its project up has a crew when its list is lost', async (t) => {
  const r = await roomIn(t, project(SHOP))
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  r.store.saveSettings({ defaultCrew: ['codex'] })
  r.store.flush()
  for (const f of ['rooms.json', 'rooms.json.bak']) rmSync(join(r.data, f), { force: true })
  const { Store } = await import('../electron/store')
  const back = new Store(r.data, { seal: (x: string) => x, open: (x: string) => x }).room(r.id)!
  assert.deepEqual([back.crew, back.blocks, back.name, back.workspace], [['codex'], [], 'Set up shop', r.store.room(r.id)!.workspace])
  // Where nobody is chosen for new rooms either, those who are ready take the first message.
  r.store.update(r.id, (m) => { m.crew = [] })
  r.engine.send(r.id, 'Make the cart faster', 'full')
  await r.engine.idle(r.id)
  assert.deepEqual([r.store.room(r.id)!.crew, r.calls().map((c) => c.name), r.events().at(-1)?.kind], [['claude', 'codex'], ['claude'], 'say'])
})

test('setup: the fork of a room that only set its project up is named by its first message too', async (t) => {
  const r = await roomIn(t, project(SHOP))
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  const early = r.engine.fork(r.id, '')!
  assert.equal(early.name, 'Set up shop')
  r.engine.send(early.id, 'Make the list faster', 'full')
  await r.engine.idle(early.id)
  assert.equal(r.store.room(early.id)!.name, 'Make the list faster')
  // What the room was for after the place it is forked at is not what the fork is for.
  const card = r.events().at(-1)!
  r.engine.send(r.id, 'Make the cart faster', 'full')
  await r.engine.idle(r.id)
  const brief = (m: RoomMeta) => m.blocks.find((b) => b.id === 'brief')?.text
  assert.deepEqual([brief(r.engine.fork(r.id, card.id)!), r.engine.fork(r.id, '')!].map((x) => (typeof x === 'object' ? [x.name, brief(x)] : x)), [undefined, ['Make the cart faster, fork', 'Make the cart faster']])
})

test('setup: what the room is for is what was asked after it, also when that is changed or its list is lost', async (t) => {
  const r = await roomIn(t, project(SHOP))
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  r.engine.send(r.id, 'Make the cart faster', 'full')
  await r.engine.idle(r.id)
  const said = r.events().find((e) => e.kind === 'you' && !e.setup)!
  await r.engine.redo(r.id, said.id, 'Make the list faster', 'full')
  await r.engine.idle(r.id)
  const meta = r.store.room(r.id)!
  assert.deepEqual([meta.name, meta.blocks.find((b) => b.id === 'brief')?.text], ['Make the list faster', 'Make the list faster'])
  assert.ok(r.events().some((e) => e.kind === 'note' && e.setup), 'the card above it stays')
  assert.equal(r.engine.skill(r.id)?.brief, 'Make the list faster', 'and it is not what a skill made from the room is for')
  // One further down that is changed says nothing about what the room is for.
  r.engine.send(r.id, 'Now the tests', 'full')
  await r.engine.idle(r.id)
  await r.engine.redo(r.id, r.events().findLast((e) => e.kind === 'you')!.id, 'Now the docs', 'full')
  await r.engine.idle(r.id)
  assert.deepEqual([r.store.room(r.id)!.name, r.store.room(r.id)!.blocks.find((b) => b.id === 'brief')?.text], ['Make the list faster', 'Make the list faster'])
  // Changed from the asking on, all of it goes, and what the room is for with it. Undo brings it back.
  const about = () => { const m = r.store.room(r.id)!; return [m.name, m.blocks.find((b) => b.id === 'brief')?.text] }
  const again = await r.engine.redo(r.id, r.events().find((e) => e.kind === 'you' && e.setup)!.id, '/setup', 'full')
  await r.engine.idle(r.id)
  assert.deepEqual([about(), r.events().map((e) => e.kind)], [['Set up shop', undefined], ['you', 'note']])
  assert.ok(await r.engine.unredo(r.id, again.undo))
  assert.deepEqual(about(), ['Make the list faster', 'Make the list faster'])
  r.store.flush()
  const { readRooms } = await import('../electron/store')
  for (const f of ['rooms.json', 'rooms.json.bak']) rmSync(join(r.data, f), { force: true })
  const back = readRooms(r.data).find((m) => m.id === r.id)!
  assert.deepEqual([back.name, back.blocks.map((b) => b.text)], ['Make the list faster', ['Make the list faster']])
})

test('setup: an offer to check a claim and a row of questions go on past it', () => {
  const ev = (e: object, i: number) => ({ id: `e${i}`, at: i, ...e }) as Event
  const setup = [{ kind: 'you', text: 'Set up this project', setup: true }, { kind: 'note', text: 'Set up for you: the hook Protect files.', told: true }]
  const claim = [{ kind: 'say', who: 'claude', text: 'All tests pass.', acts: [] }, { kind: 'decide', text: 'Not proven', check: 'the tests pass', options: [] }]
  const open = (l: object[]) => [...checksOf(l.map(ev)).get('e0')!.values()][0].open
  assert.deepEqual([open([...claim, ...setup]), open([...claim, { kind: 'you', text: 'Go on' }])], [true, false])
  const q = (n: number) => ({ kind: 'decide', text: `Which ${n}?`, options: [], question: { who: 'claude' } })
  assert.equal(seriesAt([q(1), { kind: 'chose', ref: 'e0', label: 'A', how: 'sent' }, ...setup, { kind: 'you', text: 'A' }, q(2)].map(ev), 'claude'), 2)
})

test('setup: an empty folder is said in a line, with no card', async (t) => {
  const dir = project()
  const r = await roomIn(t, dir)
  r.engine.send(r.id, '/setup', 'full')
  await r.engine.idle(r.id)
  const note = r.events().at(-1)
  assert.ok(note?.kind === 'note' && !note.setup && note.told)
  assert.match(note.text, /^There is nothing in this folder yet/)
})

test('setup: what a phone, a screen reader and an agent get of it', async () => {
  const f = await facts(project(SHOP))
  const you: Event = { id: 'a', at: 1, kind: 'you', text: 'Set up this project', setup: true }
  const note: Event = { id: 'b', at: 2, kind: 'note', text: outcome(f), setup: f }
  assert.match(line(note, String) ?? '', /^\[The person had Wolfpack look through this project\./)
  assert.equal(line(you, String), null, 'it is told with what came of it')
  assert.equal(line({ id: 'c', at: 3, kind: 'note', text: 'Set up for you: the hook Protect files.', told: true }, String), '[Set up for you: the hook Protect files.]')
  const said = listen({ events: new Set(['a']), runs: new Set() }, [you, note, { id: 'c', at: 3, kind: 'note', text: 'Set up for you: the hook Protect files.', told: true }], null, String, 0)
  assert.deepEqual(said.polite, ['Wolfpack looked through the project. What fits it is in the room', 'Set up for you: the hook Protect files.'])
  const phone = JSON.stringify([you, note].map((e) => light(e, 'C:/secret')))
  assert.match(phone, /You can set it up in this room on the computer\./)
  assert.doesNotMatch(phone, /"signs"|prisma\/schema/, 'the facts stay here')
  // Where nothing fits, nobody is sent to the computer or told that something is there.
  const bare = await facts(project({ 'notes.txt': '' })), none: Event = { ...note, text: outcome(bare), setup: bare }
  assert.equal(afar(none), 'Looked through the project. Nothing in it calls for a hook, a skill or a tool yet.')
  assert.deepEqual(listen({ events: new Set(['a']), runs: new Set() }, [you, none], null, String, 0).polite, ['Wolfpack looked through the project. Nothing in it calls for a hook, a skill or a tool yet'])
  // On the phone, what an answer changed stays with the message that asked for it.
  const live: Live = { turns: [], runs: [], doing: '', active: null, waiting: false, queued: [] }
  const says = (id: string, path: string) => ({ id, at: 1, kind: 'say', who: 'claude', text: 'Done', acts: [{ t: 'edit', path }] }) as unknown as Event
  const changes = (events: Event[]) => talk(events, live, []).flatMap((x) => (x.t === 'turn' && x.changes ? [x.changes] : []))
  assert.deepEqual(changes([{ id: 'q', at: 0, kind: 'you', text: 'Go' }, says('s1', 'a.ts'), you, note, says('s2', 'b.ts')]), [{ event: 'q', files: ['a.ts', 'b.ts'] }])
})

test('setup: words for the rest', async () => {
  const f = await facts(inGit(project(SHOP), 'https://github.com/north-pier/shop.git'))
  assert.equal(named(itemsFor(f).filter((i) => i.kind === 'hook').slice(0, 1)), 'the hook Format on edit')
  assert.equal(named([]), '')
  assert.match(lookFurther(f), /offered these already, so leave them out: Format on edit, /)
  assert.match(lookFurther({ ...f, claude: false, run: {}, signs: {}, locks: [], tests: undefined, parts: undefined }), /schedule\. Look for/)
  assert.match(inside(item(f, 'context7'), 'me', String)!, /^Switched on under Tools in the Library, for your agents in every room: npx /)
  assert.equal(inside(item(f, 'context7'), 'everyone', String), undefined)
  assert.match(inside(item(f, 'nightly-check'), 'me', (id) => id.toUpperCase())!, /\n\n2\. /)
  assert.equal(new Set(KINDS.map((k) => k.id)).size, 5)
})

test('setup: a tool that stops says why, not where its log is', () => {
  const npm = ['npm error code ENOTFOUND', 'npm error network request to https://registry.npmjs.org/x failed, reason: getaddrinfo ENOTFOUND', 'npm error network If you are behind a proxy, please make sure', 'npm error A complete log of this run can be found in: C:\\logs\\debug-0.log']
  assert.match(stoppedOn(npm), /reason: getaddrinfo ENOTFOUND$/)
  assert.equal(stoppedOn(['npm error code E404', 'npm error 404 Not Found - GET https://registry.npmjs.org/x', 'npm error A complete log of this run can be found in: x']), 'npm error 404 Not Found - GET https://registry.npmjs.org/x')
  assert.equal(stoppedOn(['Starting', 'No such database', '']), 'No such database')
  assert.equal(stoppedOn([]), '')
})
