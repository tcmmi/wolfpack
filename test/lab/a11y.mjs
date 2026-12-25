import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, output } from './isolated.mjs'
import { scenes, running, palettes } from './scenes.mjs'
import { display, go, settle, emit } from './navigate.mjs'
import { contrast, edges } from './contrast.mjs'

const phase=process.argv[2]||'before'
const baseline=phase==='before'
const axe=readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'),'utf8')
const dir=join(output,phase+'-a11y')
mkdirSync(dir,{recursive:true})
for (const mode of process.argv.length>3 ? process.argv.slice(3) : ['light','dark']) {
  const lab=await launch(scenes({baseline}))
  const {page,close,size}=lab
  const report={}
  const session=await page.context().newCDPSession(page)
  const record=async (label,full=true) => {
    await settle(page)
    const colors=await page.evaluate(contrast)
    const row=report[label]={colors,edges:await page.evaluate(edges)}
    if(row.edges.issues.length) lab.errors.push(mode+' '+label+': control edges under 3:1: '+row.edges.issues.map(i=>i.selector+' '+i.ratio).join(', '))
    if(full) {
      if(!await page.evaluate(()=>!!window.axe)) await page.evaluate(axe+'\n;void 0')
      row.axe=await page.evaluate(async()=>{
        const result=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},resultTypes:['violations']})
        return result.violations.map(o=>({id:o.id,n:o.nodes.length,nodes:o.nodes.slice(0,15).map(n=>[n.target.join(' '),n.failureSummary])}))
      })
      const {nodes}=await session.send('Accessibility.getFullAXTree')
      const all=nodes.filter(n=>!n.ignored && ['link','button','checkbox','radio','switch','combobox','textbox','tab','menuitem','menuitemradio','searchbox','dialog','navigation','main','heading','slider'].includes(n.role?.value))
      row.controls=all.map(n=>[n.role.value,n.name?.value||''])
      row.unnamed=all.filter(n=>!n.name?.value&&!['navigation','main'].includes(n.role.value)).map(n=>n.role.value)
    }
    writeFileSync(join(dir,mode+'.json'),JSON.stringify(report,null,2))
    console.log(mode,label,colors.checked,colors.min,colors.issues.length,'edges',row.edges.checked,row.edges.min,row.edges.issues.length,row.axe?.map(a=>a.id+' '+a.n).join(',')||'',row.unnamed?.length||'')
  }
  const click=async selector=>{await page.locator(selector).first().click();await settle(page)}
  const escape=async()=>{await page.keyboard.press('Escape');await settle(page,180);await page.waitForFunction(()=>!document.querySelector('.scrim,[role=menu]'),null,{timeout:4000}).catch(()=>{})}
  try {
    await size(1440,900)
    await display(lab,mode,'onboard')
    for(let step=1;step<=4;step++) {
      await page.waitForSelector('.obpage .btn.big:enabled',{timeout:15000})
      await record('start-'+step)
      await click('.obpage .btn.big')
    }
    await display(lab,mode)
    for(const view of ['new','waiting','room:exhibition','room:decision','room:side','room:code','room:photos','room:error','room:limit','room:live','agents','library','settings','usage','savings','flows','free','workshop','browser']){
      await go(lab,view)
      if(view==='room:live') await emit(lab,'room:live',{room:'live',live:running(lab,'command')})
      await record(view)
      if(view==='new') {
        for(const [name,sel] of [['mode',':is([aria-label^="Mode:"],[title^="Mode:"],[data-tip^="Mode:"])'],['crew',':is([aria-label="Agents in this room"],[title="Agents in this room"],[data-tip="Agents in this room"])'],['feedback','.sbfeedback'],['import','.sbimport']]) {
          await click(sel);await record(name);await escape()
        }
        await page.keyboard.press('Control+k');await record('palette');await escape()
      }
      if(view==='room:exhibition') {await click('[aria-label="Room actions"]'); await record('room-menu');await escape()}
      if(view==='library') {
        await click('.libbody .card')
        await record('playbook')
        await escape()
        for(const tab of ['Tools','Packs','Habits','Skills']) {
          await click('.libbar button:has-text("'+tab+'")')
          await record('library-'+tab)
        }
      }
      if(view==='agents') {
        await click('.addaccount');await record('add-agent');await escape()
        await click('.addseat .cover:has-text("Add an API")');await record('add-api');await escape()
        await click('.seat:not(.addseat) .cover');await record('agent-sheet');await escape()
      }
      if(view==='settings') {
        for(const text of ['New theme','Customise']) {
          await click('.page button:has-text("'+text+'")')
          await record(text);await escape()
        }
      }
      if(view==='flows') {await click('.pagehead button:has-text("New flow")');await record('new-flow')}
    }
    for (const palette of palettes) for(const reach of ['quiet','balanced','rich']) {
      const key=palette+'-'+reach
      await display(lab,mode,'new',{palette,reach})
      await record(key,false)
      await go(lab,'room:exhibition')
      await record(key+'-room',false)
      await go(lab,'room:code')
      await record(key+'-code',false)
    }
    if(lab.errors.length) throw Error(lab.errors.join('\n'))
  } finally {await close()}
}
