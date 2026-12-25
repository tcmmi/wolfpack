// node test/lab/canvasbuild.mjs <folder>: the page script and the programs that run inside Electron, built from source.
import { build } from 'esbuild'
import { join } from 'node:path'

const out = process.argv[2]
const node = { bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error' }
await build({ entryPoints: ['electron/canvas/inpage.ts'], outfile: join(out, 'canvaspage.js'), bundle: true, format: 'iife', platform: 'browser', logLevel: 'error' })
for (const name of ['canvaswall', 'canvasdom']) await build({ ...node, entryPoints: [`test/lab/${name}.ts`], outfile: join(out, `${name}.cjs`) })
