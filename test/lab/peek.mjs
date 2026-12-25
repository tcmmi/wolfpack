// Quick look at chosen screens in the isolated test window.
// node test/lab/peek.mjs <name> <mode|both> <WxH[@zoom]> view[,view...]
// A view is a page name, room:<id>, live:<state> or onboard. Pictures go to test/shots/redesign/peek/<name>.
import { launch } from './isolated.mjs'
import { scenes, running } from './scenes.mjs'
import { display, go, records, settle, emit } from './navigate.mjs'

const [name = 'now', which = 'light', dims = '1440x900', list = 'new'] = process.argv.slice(2)
const [w, h, zoom] = dims.split(/[x@]/).map(Number)
const modes = which === 'both' ? ['light', 'dark'] : [which]
const views = list.split(',')
const bare = process.env.PEEK_BARE === '1'

const lab = await launch(scenes({ bare }))
lab.bare = bare
const { page, close, size } = lab
try {
  await size(w, h, zoom || 1)
  for (const mode of modes) {
    const { shot, attempt } = records(lab, 'peek/' + name, mode)
    for (const v of views) {
      await attempt(v, async () => {
        if (v === 'onboard') { await display(lab, mode, 'onboard'); await shot('onboard'); return }
        await display(lab, mode)
        if (v.startsWith('live:')) {
          await go(lab, 'room:live')
          await emit(lab, 'room:live', { room: 'live', live: running(lab, v.slice(5)) })
          await settle(page, 200)
        } else if (v.startsWith('key:')) {
          await page.keyboard.press(v.slice(4))
          await settle(page, 200)
        } else await go(lab, v)
        await shot(v.replace(':', '-'), 150)
      })
    }
  }
} finally { await close() }
