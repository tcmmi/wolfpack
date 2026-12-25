// Before and after side by side, one image per screen and mode, for every capture both phases share.
// node test/lab/pairs.mjs [sections] → test/shots/redesign/pairs/<section>/<mode>/<name>.png and an index.md
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, output } from './isolated.mjs'

const sections = (process.argv[2] || 'entry,empty,pages,rooms,composer,dialogs,themes,matrix,dpi125,dpi150,dpi').split(',')
const dest = join(output, 'pairs')
const shots = (phase, section, mode) => {
  const f = join(output, phase + '-' + section, mode, 'index.json')
  return existsSync(f) ? Object.keys(JSON.parse(readFileSync(f, 'utf8')).shots) : []
}
const { page, app, close } = await launch()
const lines = ['# Vorher und nachher', '', 'Links die gesicherte Version vor dem Umbau, rechts der neue Stand, jeweils dasselbe Testprofil im echten Electron-Fenster.', '']
let count = 0
try {
  for (const section of sections) for (const mode of ['light', 'dark']) {
    const after = new Set(shots('after', section, mode))
    const both = shots('before', section, mode).filter((n) => after.has(n))
    if (!both.length) continue
    const dir = join(dest, section, mode)
    mkdirSync(dir, { recursive: true })
    lines.push(`## ${section} · ${mode === 'light' ? 'Tag' : 'Nacht'}`, '')
    for (const name of both) {
      const paths = ['before', 'after'].map((p) => join(output, p + '-' + section, mode, name + '.png'))
      if (!paths.every(existsSync)) continue
      const urls = await app.evaluate(({ nativeImage }, paths) => paths.map((p) => nativeImage.createFromPath(p).resize({ width: 960, quality: 'best' }).toDataURL()), paths)
      const data = await page.evaluate(async ({ urls, name }) => {
        const imgs = await Promise.all(urls.map(async (u) => { const i = new Image(); i.src = u; await i.decode(); return i }))
        const h = Math.max(...imgs.map((i) => i.height))
        const c = document.createElement('canvas'), ctx = c.getContext('2d')
        c.width = 960 * 2 + 24; c.height = h + 40
        ctx.fillStyle = '#26292d'; ctx.fillRect(0, 0, c.width, c.height)
        ctx.font = '16px monospace'; ctx.fillStyle = '#f4f4ef'
        ctx.fillText('before · ' + name, 8, 24); ctx.fillText('after · ' + name, 960 + 16, 24)
        imgs.forEach((img, i) => ctx.drawImage(img, 8 + i * (960 + 8), 34))
        return c.toDataURL('image/png').split(',')[1]
      }, { urls, name })
      writeFileSync(join(dir, name + '.png'), Buffer.from(data, 'base64'))
      lines.push(`- [${name}](${section}/${mode}/${encodeURIComponent(name)}.png)`)
      count++
    }
    lines.push('')
  }
  writeFileSync(join(dest, 'index.md'), lines.join('\n'))
  console.log('pairs', count)
} finally { await close() }
