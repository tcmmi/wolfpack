// node test/lab/sandboxbuild.mjs <folder>: the page script and the program that runs inside Electron, built from source.
import { build } from 'esbuild'
import { join } from 'node:path'

const out = process.argv[2]
await build({ entryPoints: ['electron/sandbox/inpage.ts'], outfile: join(out, 'sandboxpage.js'), bundle: true, format: 'iife', platform: 'browser', logLevel: 'error' })
await build({ entryPoints: ['test/lab/sandboxwall.ts'], outfile: join(out, 'sandboxwall.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error' })
