// Compares what the agents' tools offer now with what Wolfpack knows: models, thinking levels,
// prices and the form of the usage answers. node scripts/modelcheck.mjs
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const out = join(mkdtempSync(join(tmpdir(), 'wolfpack-models-')), 'check.mjs')
await build({ entryPoints: ['test/lab/modelcheck.ts'], outfile: out, bundle: true, platform: 'node', format: 'esm', external: ['electron'], logLevel: 'warning', loader: { '.cs': 'text' } })
await import(pathToFileURL(out).href)
