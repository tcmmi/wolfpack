import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { launch, output } from './isolated.mjs'
import { scenes } from './scenes.mjs'
import { display, go, controls, records } from './navigate.mjs'

const phase = process.argv[2] || 'before'
const lab = await launch(scenes({ baseline: phase === 'before' }))
const { page, close, size } = lab
const { shot } = records(lab, 'inspect-' + phase, 'light')
try {
  await size(1440, 900)
  await display(lab, 'light')
  const listing = {}
  for (const name of ['new','room:exhibition','room:live','room:side','waiting','flows','usage','savings','library','browser','workshop','agents','free','settings']) {
    await go(lab, name)
    const id = name.replace('room:', '')
    await shot(id)
    listing[id] = [...new Set(await controls(page))]
    writeFileSync(join(output, 'controls-' + phase + '.json'), JSON.stringify(listing, null, 2))
  }
} finally { await close() }
