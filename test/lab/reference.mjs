// Rebuild the exact original from Git locally. No checkout, installation, or access to real data.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { build as vite } from 'vite'
import { output, root } from './isolated.mjs'

const original = 'e025cfcc522398fec4b9e99566c22de4ae457c65'
const dir = join(output, 'reference')
const marker = join(dir, '.ready')
if (!existsSync(marker)) {
  mkdirSync(dir, { recursive: true })
  const archive = join(dir, 'original.tar')
  execFileSync('git', ['archive', '--format=tar', '--output=' + archive, original, 'src', 'shared', 'electron', 'build/icon-1024.png', 'vite.config.ts', 'index.html', 'package.json', 'tsconfig.json'], { cwd: root, windowsHide: true })
  execFileSync('tar', ['-xf', archive], { cwd: dir, windowsHide: true })
  for (const entry of ['main', 'preload']) {
    await build({ entryPoints: [join(dir, 'electron', entry + '.ts')], bundle: true, platform: 'node', format: 'cjs',
      external: ['electron'], outfile: join(dir, 'out', entry + '.cjs'), logLevel: 'warning' })
  }
  await vite({ root: dir, configFile: join(dir, 'vite.config.ts'), logLevel: 'warn' })
  writeFileSync(marker, original)
}
console.log('Reference ready', original)
