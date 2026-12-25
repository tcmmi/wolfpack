// Offline renderer timings only. No account, external service, or real agent.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { launch, root, pause } from './isolated.mjs'
import { scenes } from './scenes.mjs'
import { display } from './navigate.mjs'

const phase = process.argv[2] || 'before'
const count = Number(process.argv[3] || 7)
const dir = join(root, 'docs', 'redesign', 'measurements')
mkdirSync(dir, {recursive:true})
const round = value => Math.round(value * 1000) / 1000
const median = values => {
  const v = [...values].sort((a,b)=>a-b), mid = v.length >> 1
  return round(v.length % 2 ? v[mid] : (v[mid-1]+v[mid])/2)
}

async function timed(baseline) {
  const lab = await launch(scenes({ baseline }))
  const { page, close, app } = lab
  try {
    await page.waitForSelector('.onboard .btn.big')
    const started = round(performance.now()-lab.start)
    await pause(160)
    const nativeReady = round(await app.evaluate(()=>global.lab.readyMs))
    const fcp = await page.evaluate(()=>performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0)
    // When the home composer is first on screen after a reload, measured from the navigation.
    await page.addInitScript(() => {
      const seen = () => { if (document.querySelector('.composer textarea')) { requestAnimationFrame(() => { window.__homeReady ??= performance.now() }); return true } }
      const mo = new MutationObserver(() => { if (seen()) mo.disconnect() })
      addEventListener('DOMContentLoaded', () => { if (!seen()) mo.observe(document.body, { childList: true, subtree: true }) })
    })
    await display(lab,'light')
    await pause(250)
    const homeReady = round(await page.evaluate(()=>window.__homeReady ?? 0))
    const reload = await page.evaluate(()=>performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0)
    const type = async () => page.evaluate(async () => {
      const area = document.querySelector('.composer textarea')
      area.focus()
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      const char = (text,c) => {
        set.call(area, text)
        area.dispatchEvent(new InputEvent('input',{data:c,inputType:'insertText',bubbles:true}))
        return area.offsetHeight
      }
      const line = 'Please compare the venues, then check the schedule and prepare the invitations. '
      const results = []
      for(let i=0;i<6;i++) {
        char('', '')
        await new Promise(resolve=>requestAnimationFrame(resolve))
        const start = performance.now()
        let text = ''
        for (const c of line) {
          text += c
          char(text,c)
          await Promise.resolve()
        }
        if (area.value !== line) throw new Error('Dropped input')
        results.push((performance.now()-start)/line.length)
      }
      char('','')
      return results.slice(1)
    })
    const home = median(await type())
    const opened = await page.evaluate(async () => {
      const start = performance.now()
      dispatchEvent(new CustomEvent('lb:go',{detail:{name:'room', id:'long'}}))
      while(!document.querySelector('.column [data-id=e1200]')) {
        await new Promise(resolve=>requestAnimationFrame(resolve))
        if (performance.now()-start>20000) throw new Error('Last reply missing')
      }
      const last = document.querySelector('.column [data-id=e1200]').getBoundingClientRect()
      const view = document.querySelector('.transcript').getBoundingClientRect()
      return {ms:performance.now()-start, visible:last.top < view.bottom && last.bottom > view.top, nodes:document.querySelectorAll('.transcript *').length}
    })
    await pause(320)
    const longTyping = median(await type())
    const visible = await page.evaluate(()=>{
      const view=document.querySelector('.transcript'),last=document.querySelector('[data-id=e1200]').getBoundingClientRect()
      return last.top < view.getBoundingClientRect().bottom && last.bottom > view.getBoundingClientRect().top
    })
    assert.ok(visible, 'The last message is not in view')
    assert.ok(nativeReady > 0 && fcp > 0 && reload > 0 && home > 0 && longTyping > 0)
    assert.deepEqual(lab.errors,[])
    return {start:started, ready:nativeReady, firstPaint:round(fcp), homePaint:round(reload), homeReady, typeHome:home,
      open1200:round(opened.ms), type1200:longTyping, nodes:opened.nodes}
  } finally { await close() }
}
const data = {before:[],after:[]}
for(let i=0;i<count;i++) {
  for (const key of phase==='paired' ? (i%2 ? ['after','before'] : ['before','after']) : [phase]) {
    const row = await timed(key==='before')
    console.log(key, i+1, JSON.stringify(row))
    data[key].push(row)
    const medians = Object.fromEntries(Object.keys(row).map(k=>[k,median(data[key].map(r=>r[k]))]))
    const name = key+(phase==='paired'?'-paired':'')+'.json'
    writeFileSync(join(dir,name),JSON.stringify({ samples:data[key], medians },null,2)+'\n')
  }
}
