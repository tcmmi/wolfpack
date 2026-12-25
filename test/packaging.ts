import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// What the installer packs. electron-builder reads a list of files made only of exclusions as
// "everything but these": a list like that for one system once packed the whole project, with
// 800 MB of the lab's pictures, into the app.
const build = JSON.parse(readFileSync('package.json', 'utf8')).build

test('packaging: every list of files says what goes in, never only what stays out', () => {
  const lists: [string, unknown][] = [['build', build.files], ...['mac', 'win', 'linux', 'mas', 'nsis', 'dmg'].map((k): [string, unknown] => [k, build[k]?.files])]
  for (const [where, files] of lists) {
    if (files === undefined) continue
    assert.ok(Array.isArray(files) && files.length, `${where}.files is not a list`)
    assert.ok((files as string[]).some((p) => !p.startsWith('!')), `${where}.files only leaves things out, so it packs everything else`)
  }
  assert.ok(build.files.includes('out/**'), 'the built app is packed')
  assert.ok(!build.files.some((p: string) => /^(test|release|src|electron|docs)\b/.test(p)), 'sources, tests and releases stay out')
})

test('packaging: the terminal\'s native part is packed for the system it runs on, outside the archive', () => {
  assert.ok(build.asarUnpack.includes('node_modules/node-pty/**'))
  assert.equal(build.npmRebuild, false)
  const at = (p: string) => build.files.indexOf(p)
  assert.ok(at('!node_modules/node-pty/prebuilds/**') >= 0 && at('node_modules/node-pty/prebuilds/${platform}-${arch}/**') > at('!node_modules/node-pty/prebuilds/**'), 'only the build for this system and processor is taken back in')
})

test('packaging: Windows gets an icon file with every size it asks for, and the window can load it', () => {
  assert.equal(build.win.icon, 'build/icon.ico')
  assert.ok(build.files.includes('build/icon.ico') && build.files.includes('build/icon-1024.png'))
  const ico = readFileSync('build/icon.ico')
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2)], [0, 1], 'an icon, not a pointer')
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const at = 6 + 16 * i, from = ico.readUInt32LE(at + 12), image = ico.subarray(from, from + ico.readUInt32LE(at + 8))
    assert.equal(image.toString('latin1', 1, 4), 'PNG')
    assert.equal(image.readUInt32BE(16), ico[at] || 256, 'the picture is as large as the list says')
    return ico[at] || 256
  })
  assert.deepEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256])
})
