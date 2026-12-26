import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build as esbuild } from 'esbuild'
import { build as vite } from 'vite'

// The part that works the PC is C#, compiled by Windows itself on first use: it travels as text.
const node = { bundle: true, platform: 'node', format: 'cjs', external: ['electron', 'node-pty'], logLevel: 'warning', loader: { '.cs': 'text' } }

export async function electron() {
  await esbuild({ ...node, entryPoints: ['electron/start.ts'], outfile: 'out/start.cjs' })
  await esbuild({ ...node, entryPoints: ['electron/main.ts'], outfile: 'out/main.cjs' })
  await esbuild({ ...node, entryPoints: ['electron/preload.ts'], outfile: 'out/preload.cjs' })
  await esbuild({ ...node, entryPoints: ['electron/room/standin.ts'], outfile: 'out/standin.cjs' })
  // What the canvas's hidden pages run to clean and edit documents, loaded into them by electron/canvas/page.ts.
  await esbuild({ entryPoints: ['electron/canvas/inpage.ts'], outfile: 'out/canvaspage.js', bundle: true, format: 'iife', platform: 'browser', logLevel: 'warning' })
  // What the window an agent's script runs in is given (electron/sandbox/index.ts).
  await esbuild({ entryPoints: ['electron/sandbox/inpage.ts'], outfile: 'out/sandboxpage.js', bundle: true, format: 'iife', platform: 'browser', logLevel: 'warning' })
  vendor()
  origin()
}

// Notes what this build was made from, so its Workshop copies exactly that (electron/live.ts). A
// release is its tag and needs no note.
function origin() {
  const git = (...args) => (spawnSync('git', args, { encoding: 'utf8', windowsHide: true }).stdout ?? '').trim()
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  rmSync('out/source.json', { force: true })
  if (process.env.CI || !existsSync('.git') || git('tag', '--points-at', 'HEAD').split(/\s+/).includes(`v${version}`)) return
  writeFileSync('out/source.json', JSON.stringify({ commit: git('rev-parse', 'HEAD'), from: process.cwd() }))
}

// The three.js files expert_view loads into its page, copied next to the app. Packaging leaves out
// every examples folder inside node_modules, and the model loader lives in one. The loader's own
// import of ../utils/ keeps working because the layout below keeps that step.
function vendor() {
  const files = {
    'three.module.js': 'node_modules/three/build/three.module.js',
    'LICENSE': 'node_modules/three/LICENSE',
    'jsm/loaders/GLTFLoader.js': 'node_modules/three/examples/jsm/loaders/GLTFLoader.js',
    'jsm/utils/BufferGeometryUtils.js': 'node_modules/three/examples/jsm/utils/BufferGeometryUtils.js',
  }
  for (const [to, from] of Object.entries(files)) {
    const out = join('out/vendor/three', to)
    mkdirSync(dirname(out), { recursive: true })
    copyFileSync(from, out)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await electron()
  await vite({ configFile: 'vite.config.ts', logLevel: 'warn' })
}
