// Videos, moving pictures and 3D models in a room: a video plays where it stands and goes on from
// the same place on the light table, a GIF can be held and stepped, a model is turned by hand, and
// a file that is broken or gone says so.
// node test/lab/probe.mjs test/lab/probes/media.mjs
import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { display, go, records } from '../navigate.mjs'
import { block, buoy, gif, lamp, video } from '../reels.mjs'

export default async function (lab) {
  const { page: p, size, work } = lab
  p.setDefaultTimeout(8000)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (what, ok, ms = 12000) => { const s = Date.now(); for (;;) { const r = await ok(); if (r) return r; assert.ok(Date.now() - s < ms, what); await pause(30) } }
  const said = []
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) said.push(m.text()) })
  const room = (id, events) => writeFileSync(join(lab.rooms, id + '.jsonl'), events.map((e, i) => JSON.stringify({ id: 'x' + i, at: Date.now() - 9e5 + i * 1000, ...e })).join('\n') + '\n')
  const say = (text, extra) => ({ kind: 'say', who: 'claude', text, acts: [], ...extra })
  const at = (name) => join(work, name)
  room('code', [
    { kind: 'you', text: 'What do we have for opening night?' },
    say('The teaser and the upright cut for phones.\n\n![The teaser](Teaser.mp4)\n\n![For phones](Upright.webm)'),
    { kind: 'you', text: 'And for the website?' },
    say('The loop, and the lamp for the entrance. You can turn it.\n\n![The loop](Loop.gif)\n\n![The lamp](Lamp.glb)'),
  ])
  room('photos', [
    { kind: 'you', text: 'These are the drafts.', files: [at('Teaser.mp4'), at('Lamp.glb'), at('Loop.gif')] },
    say('Three of them open. The rest does not:\n\n![](Broken.mp4)\n\n![](Broken.glb)\n\n![](Lost.mp4)\n\nThe bench is in `Bench.obj`, next to `Step.stl` and `Roof.ply`.\n\n| Part | Model |\n| --- | --- |\n| Bench | ![](Bench.obj) |\n| Step | ![](Step.stl) |\n| Roof | ![](Roof.ply) |\n| Buoy | ![](Buoy.glb) |'),
  ])
  await size(1440, 1000, 1)
  await display(lab, 'dark', 'new')
  writeFileSync(at('Teaser.mp4'), await video(p, { ms: 4000 }))
  writeFileSync(at('Upright.webm'), await video(p, { width: 360, height: 640, ms: 1500, sound: false, type: 'video/webm;codecs=vp9' }))
  writeFileSync(at('Loop.gif'), gif())
  writeFileSync(at('Lamp.glb'), lamp({ swings: true }))
  writeFileSync(at('Broken.mp4'), Buffer.alloc(4000, 7))
  writeFileSync(at('Broken.glb'), 'not a model')
  writeFileSync(at('Bench.obj'), block.obj)
  writeFileSync(at('Bench.mtl'), block.mtl)
  writeFileSync(at('Step.stl'), block.stl)
  writeFileSync(at('Roof.ply'), block.ply)
  writeFileSync(at('Buoy.glb'), buoy())

  const reel = (name) => p.locator(`.reel[data-pic$="${name}"]`)
  const see = (l) => l.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const time = (l) => l.locator('video').evaluate((v) => v.currentTime)
  const press = (l, name) => l.locator(`[aria-label="${name}"]`).click()
  // How much of a canvas or a picture has something on it, and how light that is: a model that was
  // not drawn is an empty one.
  const ink = (l) => l.evaluate((el) => {
    const c = Object.assign(document.createElement('canvas'), { width: 160, height: 100 }), g = c.getContext('2d')
    g.drawImage(el, 0, 0, 160, 100)
    const d = g.getImageData(0, 0, 160, 100).data
    let n = 0, sum = 0, mark = 0
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { n++; sum += d[i] + d[i + 1] + d[i + 2]; mark = (mark * 31 + (d[i] >> 3) + i) % 1e9 }
    return { part: n / 16000, light: n ? sum / n / 3 : 0, mark }
  })
  // What the stage shows, as it is seen: how much of it stands out from the ground on its left.
  const live = async (l) => {
    const png = (await l.screenshot()).toString('base64')
    return p.evaluate(async (png) => {
      const b = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob())
      const c = Object.assign(document.createElement('canvas'), { width: 160, height: 100 }), g = c.getContext('2d')
      g.drawImage(b, 0, 0, 160, 100)
      const d = g.getImageData(0, 0, 160, 100).data
      let n = 0, mark = 0
      for (let i = 0; i < d.length; i += 4) { const row = Math.floor(i / 640) * 640; if (Math.abs(d[i] - d[row]) + Math.abs(d[i + 1] - d[row + 1]) + Math.abs(d[i + 2] - d[row + 2]) > 60) { n++; mark = (mark * 31 + (d[i] >> 3) + i) % 1e9 } }
      return { part: n / 16000, mark }
    }, png)
  }

  for (const mode of ['dark', 'light']) {
    await size(1440, 1000, 1)
    await display(lab, mode, 'new', { volume: 1, muted: true })
    const { shot } = records(lab, 'peek/media', mode)
    await p.emulateMedia({ reducedMotion: 'no-preference', colorScheme: mode })
    await go(lab, 'room:code')

    // A video is a picture of itself until it is played, and none plays by itself.
    const teaser = reel('Teaser.mp4'), upright = reel('Upright.webm')
    await see(teaser)
    await teaser.locator('.reelview img').waitFor()
    assert.equal(await p.locator('video').count(), 0, 'a video was opened before it was played')
    assert.match(await teaser.innerText(), /Teaser\.mp4\s+0:04/)
    const box = await teaser.boundingBox()
    assert.ok(Math.abs(box.width - 620) < 1 && Math.abs(box.height - 349 - 40) < 3, `the teaser stands at ${box.width} × ${box.height}`)
    await shot('1-still')
    await teaser.locator('.reelview').click()
    await until('the teaser did not start', async () => (await teaser.locator('video').count()) && (await time(teaser)) > 0.3)
    assert.equal((await teaser.boundingBox()).height, box.height, 'the card changed its size when it was played')
    await shot('2-playing')

    // The next one takes over.
    await see(upright)
    await press(upright, 'Play')
    await until('the upright one did not start', async () => (await upright.locator('video').count()) && (await time(upright)) > 0.1)
    assert.ok(await teaser.locator('video').evaluate((v) => v.paused), 'two videos play at once')
    assert.equal(await upright.locator('[aria-label=Mute],[aria-label="Turn the sound on"]').count(), 0, 'a video without sound can be muted')
    const tall = await upright.boundingBox()
    assert.ok(tall.width >= 299 && tall.height < 580, `the upright one stands at ${tall.width} × ${tall.height}`)
    await until('it does not stop at its end', () => upright.locator('video').evaluate((v) => v.ended))
    await shot('3-upright')
    await press(upright, 'Play')
    await until('it does not start again after its end', async () => { const t = await time(upright); return t > 0.05 && t < 1.2 })
    await press(upright, 'Pause')

    // Dragged and moved by the keys.
    await see(teaser)
    const line = teaser.locator('[role=slider]')
    const b = await line.boundingBox()
    await p.mouse.move(b.x + b.width * 0.2, b.y + b.height / 2)
    await p.mouse.down()
    await p.mouse.move(b.x + b.width * 0.75, b.y + b.height / 2, { steps: 8 })
    await shot('4-dragged')
    assert.match(await line.locator('.scrubtip').innerText(), /^0:0[23]$/)
    await p.mouse.up()
    await until('it is not where it was dragged to', async () => Math.abs((await time(teaser)) - 3) < 0.15)
    await p.keyboard.press('Home')
    await until('Home does not lead to its start', async () => (await time(teaser)) < 0.05)
    await p.keyboard.press('ArrowRight')
    await until('an arrow key does not move it on', async () => Math.abs((await time(teaser)) - 0.2) < 0.06)
    assert.match(await line.getAttribute('aria-valuetext'), /^0:00$/)

    // On the light table it goes on from there, and back in the chat from where it was left.
    await line.focus()
    await p.keyboard.press('PageUp')
    await p.keyboard.press('PageUp')
    await until('PageUp does not jump', async () => Math.abs((await time(teaser)) - 1) < 0.1)
    await press(teaser, 'Open large')
    const large = p.locator('.viewmid video')
    await until('the light table does not go on from there', async () => (await large.count()) && Math.abs((await large.evaluate((v) => v.currentTime)) - 1) < 0.12)
    assert.ok(await large.evaluate((v) => v.paused), 'a video that was held starts to play on the light table')
    await until('no facts', async () => /^960 × 540 · .*0:04 · \d/.test(await p.locator('.viewhead .facts').innerText()))
    await shot('5-table')
    // Picture by picture, and by the keys all players share.
    const t0 = await large.evaluate((v) => v.currentTime)
    await p.keyboard.press('.')
    await until('no step on', async () => { const d = (await large.evaluate((v) => v.currentTime)) - t0; return d > 0.01 && d < 0.08 })
    await p.keyboard.press(',')
    await p.keyboard.press('Space')
    await until('Space does not play', () => large.evaluate((v) => !v.paused))
    await p.locator('.deck.wide .seg button', { hasText: '0.25×' }).click()
    assert.equal(await large.evaluate((v) => v.playbackRate), 0.25)
    await p.keyboard.press('Space')
    await until('Space does not pause after a click on a button', () => large.evaluate((v) => v.paused))
    await p.locator('.deck.wide [aria-label="Over and over"]').click()
    assert.ok(await large.evaluate((v) => v.loop))
    const loud = p.locator('.deck.wide [aria-label=Volume]')
    assert.equal(await loud.getAttribute('aria-valuetext'), '0%', 'muted and yet a volume')
    await p.keyboard.press('m')
    await until('M does not turn the sound on', async () => (await loud.getAttribute('aria-valuetext')) === '100%')
    await loud.focus()
    await p.keyboard.press('ArrowLeft')
    assert.equal(await large.evaluate((v) => +v.volume.toFixed(2)), 0.9)
    await p.keyboard.press('m')
    await p.keyboard.press('End')
    await p.keyboard.press('m')
    await p.locator('.deck.wide [role=slider][aria-label=Position]').focus()
    await p.keyboard.press('End')
    await until('End does not lead to its end', async () => (await large.evaluate((v) => v.duration - v.currentTime)) < 0.1)
    await p.keyboard.press('j')
    await until('J does not jump back', async () => (await large.evaluate((v) => v.currentTime)) < 0.1)
    await p.keyboard.press('PageUp')
    await p.keyboard.press('Escape')
    await p.locator('.viewer').waitFor({ state: 'detached' })
    await until('the chat does not go on from where the light table was left', async () => Math.abs((await time(teaser)) - 0.4) < 0.1)

    // A GIF runs while it is in sight and can be held at any picture.
    const loop = reel('Loop.gif')
    await see(loop)
    const count = () => loop.locator('.decktime').first().innerText().then(Number)
    const first = await until('the loop does not run', count)
    await until('the loop stands still', async () => (await count()) !== first)
    await loop.locator('.reelview').click()
    const held = await count()
    await pause(300)
    assert.equal(await count(), held, 'a held GIF goes on')
    await loop.locator('[role=slider]').focus()
    await p.keyboard.press('Home')
    await until('Home does not lead to the first picture', async () => (await count()) === 1)
    const dim = await ink(loop.locator('canvas'))
    for (let i = 0; i < 11; i++) await p.keyboard.press('ArrowRight')
    await until('the arrow keys do not lead to the twelfth', async () => (await count()) === 12)
    assert.ok((await ink(loop.locator('canvas'))).light > dim.light + 15, 'the lamp is not lit in the twelfth picture')
    await shot('6-loop')
    await press(loop, 'Open large')
    await p.locator('.viewmid canvas.lit').waitFor()
    await until('no facts for the GIF', async () => /^480 × 270 · 24 frames · \d+ KB · 100%$/.test(await p.locator('.viewhead .facts').innerText()))
    await p.keyboard.press('Space')
    await p.keyboard.press('+')
    await until('a GIF does not come closer', async () => /140%$/.test(await p.locator('.viewhead .facts').innerText()))
    await shot('7-loop-large')

    // On to the lamp, which moves and can be turned, in three materials.
    await p.keyboard.press('Escape')
    await p.keyboard.press('ArrowRight')
    const stage = p.locator('.shapeview.live canvas')
    await stage.waitFor()
    assert.match(await p.locator('.viewhead .facts').innerText(), /^1,120 triangles · 4 meshes · 3 materials · 0\.64 × 3\.14 × 0\.64 m$/)
    const views = { real: await live(stage) }
    assert.ok(views.real.part > 0.01, 'nothing is drawn on the stage')
    await shot('8-lamp')
    await p.keyboard.press('Shift+ArrowRight')
    await pause(500)
    assert.notEqual((await live(stage)).mark, views.real.mark, 'the arrow keys do not turn it')
    for (const [key, name] of [['w', 'Clay'], ['w', 'Wire'], ['w', 'Material']]) {
      await p.keyboard.press(key)
      await until(`W does not lead to ${name}`, async () => (await p.locator('.shapeview ~ .decks [aria-pressed=true]').filter({ hasText: /Material|Clay|Wire/ }).innerText()) === name)
      await pause(120)
      views[name] = await live(stage)
      if (name !== 'Material') await shot('9-' + name.toLowerCase())
    }
    assert.equal(new Set([views.Clay.mark, views.Wire.mark, views.Material.mark]).size, 3, 'two of the materials look the same')
    await p.keyboard.press('Space')
    await until('its movement does not play', async () => /Pause/.test(await p.locator('.decks .deck').first().locator('button').nth(1).getAttribute('aria-label')))
    await p.locator('.cliplist').click()
    await p.getByRole('option', { name: 'Turned round' }).click()
    await pause(400)
    await p.keyboard.press('Escape')
    await p.locator('.viewer').waitFor({ state: 'detached' })

    // In the chat it stands as it was left, comes alive under the pointer and lets the wheel by.
    const model = reel('Lamp.glb')
    await see(model)
    await p.mouse.move(700, 20)
    const still = await ink(model.locator('img'))
    assert.ok(still.part > 0.01, 'the card is empty')
    const m = await model.locator('.reelview').boundingBox()
    await p.mouse.move(m.x + m.width / 2, m.y + m.height / 2)
    const small = model.locator('.modelview.live canvas')
    await small.waitFor()
    const before = await live(small)
    await p.mouse.down()
    await p.mouse.move(m.x + m.width / 2 + 160, m.y + m.height / 2 + 30, { steps: 10 })
    await p.mouse.up()
    await pause(500)
    assert.notEqual((await live(small)).mark, before.mark, 'dragging does not turn it')
    assert.equal(await p.locator('.viewer').count(), 0, 'turning it opened it')
    await shot('10-turned')
    const top = () => p.evaluate(() => document.querySelector('.transcript').scrollTop)
    const was = await top()
    await p.mouse.wheel(0, -300)
    await until('the wheel over a model does not scroll the chat', async () => (await top()) < was - 100)
    // Out of sight it is a picture again, turned the way it was left.
    await see(teaser)
    await until('it stays alive out of sight', async () => !(await model.locator('.modelview.live').count()))
    assert.notEqual((await ink(model.locator('img'))).mark, still.mark, 'the picture it leaves behind is the old one')
    await see(model)
    await press(model, 'Turn it round')
    await small.waitFor()
    const a = await live(small)
    await pause(400)
    assert.notEqual((await live(small)).mark, a.mark, 'the turntable stands still')
    await press(model, 'Turn it round')
    await pause(300)
    await model.locator('.reelview').click()
    await stage.waitFor()
    await p.keyboard.press('Escape')
    await p.locator('.viewer').waitFor({ state: 'detached' })

    // Files sent together are small, with what they are; what does not open says why.
    await go(lab, 'room:photos')
    await p.locator('.sentpics .sortmark').nth(1).waitFor()
    assert.equal(await p.locator('.sentpics .sortmark').count(), 2, 'a video and a model are marked, the GIF moves by itself')
    assert.equal(await p.locator('.sentpics .sortmark').first().innerText(), '0:04')
    await until('the broken ones do not say so', async () => (await p.locator('.reel.off').count()) === 3)
    assert.ok((await p.locator('.reel.off').evaluateAll((l) => l.every((el) => el.offsetHeight < 80))), 'what does not open takes the place of a picture')
    const words = (await p.locator('.reel.off').allInnerTexts()).join('\n')
    assert.match(words, /This video does not play here/)
    assert.match(words, /It could not be read/)
    assert.match(words, /Moved or deleted/)
    assert.equal(await p.locator('.reel.off button', { hasText: 'Show in folder' }).count(), 2, 'only what is there can be shown in its folder')
    await until('the models in the table are missing', async () => (await p.locator('td .pic.inline img').count()) === 4)
    for (const i of [0, 1, 2, 3]) assert.ok((await ink(p.locator('td .pic.inline img').nth(i))).part > 0.02, `model ${i} in the table is empty`)
    await see(p.locator('.sentpics'))
    await shot('11-sent')
    await see(p.locator('table'))
    await shot('12-broken')
    await p.locator('.fileref', { hasText: 'Bench.obj' }).click()
    await stage.waitFor()
    assert.match(await p.locator('.viewhead .facts').innerText(), /^12 triangles · 1 material · 1\.60 × 0\.45 × 0\.50$/)
    await p.keyboard.press('Escape')
    await p.locator('.viewer').waitFor({ state: 'detached' })

    // In a small window and with large type the controls stay whole.
    for (const [w, h, zoom, name] of [[960, 640, 1, '13-small'], [1280, 900, 1.5, '14-zoomed']]) {
      await size(w, h, zoom)
      await go(lab, 'room:code')
      await see(loop)
      await pause(400)
      const wide = await p.evaluate(() => [...document.querySelectorAll('.reel')].filter((r) => { const c = r.closest('.rich').getBoundingClientRect(), b = r.getBoundingClientRect(); return b.right > c.right + 1 || r.querySelector('.deck').scrollWidth > r.querySelector('.deck').clientWidth + 1 }).length)
      assert.equal(wide, 0, `at ${w} × ${h} a card is wider than the text`)
      await shot(name)
      const whole = async (what) => {
        const cut = await p.evaluate(() => [...document.querySelectorAll('.viewmid .deck')].flatMap((d) => { const r = d.getBoundingClientRect(); return [...d.children].filter((c) => { const b = c.getBoundingClientRect(); return b.width && (b.left < r.left - 1 || b.right > r.right + 1) }) }).length)
        assert.equal(cut, 0, `at ${w} × ${h} a control of ${what} is cut off`)
        await shot(`${name}-${what}`)
      }
      await press(teaser, 'Open large')
      await large.waitFor()
      await pause(400)
      await whole('video')
      for (const _ of [1, 2, 3]) await p.keyboard.press('ArrowRight')
      await stage.waitFor()
      await pause(300)
      await whole('model')
      await p.keyboard.press('Escape')
      await p.locator('.viewer').waitFor({ state: 'detached' })
    }
  }

  // Nobody asked for movement: a GIF waits until it is played.
  await size(1440, 1000, 1)
  await p.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await display(lab, 'dark', 'new')
  await go(lab, 'room:code')
  const calm = reel('Loop.gif')
  await see(calm)
  await calm.locator('[aria-label=Play]').waitFor()
  await pause(400)
  assert.equal(await calm.locator('.decktime').first().innerText(), '1')

  // A file that was written over is loaded again.
  assert.ok(existsSync(at('Loop.gif')))
  writeFileSync(at('Loop.gif'), gif({ frames: 9 }))
  await go(lab, 'new')
  await go(lab, 'room:code')
  await see(reel('Loop.gif'))
  await until('the old version is still shown', async () => (await reel('Loop.gif').locator('.decktime').last().innerText()) === '9')

  assert.deepEqual(said.filter((t) => /Content Security Policy|Refused|WebGL|Uncaught/i.test(t)), [])
  assert.deepEqual(lab.errors, [])
}
