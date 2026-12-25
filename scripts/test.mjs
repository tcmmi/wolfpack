import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { testEnv } from '../test/lab/environment.mjs'

// The real path: a Mac reaches its temporary folder through a link and Windows may shorten a long
// user name in it, while git and the app answer with the real one.
const out = realpathSync.native(mkdtempSync(join(tmpdir(), 'wolfpack-test-')))
// Every test file there is, so none is forgotten, but never live.ts: it asks the real tools and
// spends the plans of whoever runs it (npm run live).
const files = readdirSync('test').filter((f) => f.endsWith('.ts') && f !== 'live.ts').map((f) => `test/${f}`)
await build({ entryPoints: ['electron/room/standin.ts'], outfile: join(out, 'standin.cjs'), bundle: true, platform: 'node', format: 'cjs' })
await build({ entryPoints: files, outdir: out, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'warning', loader: { '.cs': 'text' } })

const options = { stdio: 'inherit', env: testEnv(out), windowsHide: true }
const policy = spawnSync(process.execPath, ['scripts/test-policy.mjs'], options)
const unit = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files.map((f) => join(out, f.replace(/^test\//, '').replace(/\.ts$/, '.js')))], options)
process.exit((policy.status ?? 1) || (unit.status ?? 1))
