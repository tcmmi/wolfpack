// Ad-hoc probe in the isolated window: node test/lab/probe.mjs <file.mjs exporting default async (lab) => {}>
// It may export seed(fixture) as well, for what has to be in the profile before the window opens.
import { launch, output } from './isolated.mjs'
import { scenes } from './scenes.mjs'
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
const bare = process.env.PEEK_BARE === '1'
const mod = await import(pathToFileURL(resolve(process.argv[2])).href)
const made = Object.assign(scenes({ bare }), { baseline: process.env.BASE === '1' })
mod.seed?.(made)
const lab = await launch(made)
lab.bare = bare
try {
  await mod.default(lab)
} catch (e) {
  // How the window looked when it went wrong, and nobody left at work in it.
  await lab.page.screenshot({ path: join(output, 'failed.png') }).catch(() => {})
  await lab.page.evaluate(async () => { for (const r of await window.lb.call('rooms')) await window.lb.call('room:stop', r.id) }).catch(() => {})
  throw e
} finally { await lab.close() }
