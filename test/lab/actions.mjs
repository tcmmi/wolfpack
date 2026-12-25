// Exercise real commands against a disposable workspace. Every agent and site is local.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { existsSync, readFileSync, copyFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { launch, pause } from './isolated.mjs'
import { scenes } from './scenes.mjs'
import { display, go, records, settle, emit } from './navigate.mjs'

const phase = process.argv[2] || 'before'
let failed = 0
for (const mode of process.argv.length > 3 ? process.argv.slice(3) : ['light','dark']) {
  const f = scenes({baseline:phase==='before'})
  f.env.FAKE_DELAY = '75'
  const lab = await launch(f)
  const { page:p, app, work, size, close, verify } = lab
  p.setDefaultTimeout(4000)
  const { shot, dir, attempt, log, save } = records(lab,phase+'-actions',mode)
  const server = createServer((req,res)=>{
    res.writeHead(200,{'content-type':'text/html; charset=utf-8'})
    res.end('<title>North Pier</title><style>body{background:#e2ecda;font:17px Segoe UI;padding:7vw;color:#143841}h1{font-size:clamp(38px,7vw,98px);letter-spacing:-.05em;line-height:1;margin:18px 0}article{border-top:2px solid;padding-block:16px;margin-top:64px}</style>STUDIO &nbsp; / &nbsp; APRIL 2026<h1>North Pier<br>Spring exhibition.</h1>Six new artists, one night on the harbour.<article>07 April &nbsp; 6–9 pm &nbsp; · &nbsp; Step-free entrance at the east doors.</article>')
  })
  const click = async s => { await p.locator(s).first().click(); await settle(p,60) }
  const access = async a => { await click(':is([aria-label^="Mode:"],[title^="Mode:"],[data-tip^="Mode:"])'); await click('.menu .item b:text-is("'+a+'")');await p.waitForSelector(':is([aria-label="Mode: '+a+'"],[title="Mode: '+a+'"],[data-tip="Mode: '+a+'"])') }
  const send = async t => { await p.fill('.composer textarea',t); await p.locator('.composer textarea').press('Enter') }
  const call = (name,...args)=> p.evaluate(([n,...a])=>window.lb.call(n,...a),[name,...args])
  const room = id => go(lab,'room:'+id)
  const item = async name=>{await click('[aria-label="Room actions"]'); await click('.menu button b:text-is("'+name+'")')}
  const wait = async (fn,msg,timeout=8000) => {
    const start=Date.now()
    while(!(await fn())) { if(Date.now()-start>timeout) throw Error(msg); await pause(90) }
  }
  const idle = id => wait(async()=>{
    const {live}=await call('room',id)
    return !live.active && !live.runs.length && !live.turns.length && !live.queued?.length
  },'Not idle: '+id,18000)
  const pick = async filePath => app.evaluate((_,filePath)=>{global.lab.dialogs.push({canceled:false,filePath})},filePath)
  const esc= async ()=>{await p.keyboard.press('Escape');await settle(p,100)}
  try {
    await size(1440,900)
    await display(lab,mode)
    await attempt('loading',async()=>{
      await app.evaluate(()=>{global.lab.delays.room=800})
      await p.evaluate(()=>dispatchEvent(new CustomEvent('lb:go',{detail:{name:'room',id:'exhibition'}})))
      await p.waitForSelector('.room.loading')
      await shot('loading')
      await app.evaluate(()=>{global.lab.delays.room=0})
      await p.waitForSelector('.room .composer')
    })
    await attempt('export',async()=>{
      await room('exhibition')
      for(const [name,ext] of [['Export as Markdown','md'],['Share as a replay','html'],['Share as image','png']]) {
        const path=join(work,'export.'+ext)
        await pick(path)
        await item(name)
        if(ext==='png') {
          await shot('room-image',350)
          const b=p.locator('button:has-text("Save")').filter({visible:true})
          if(await b.count()) await b.last().click()
        }
        await wait(()=>existsSync(path),'No '+ext+' export',3500)
        const data = readFileSync(path)
        if(ext==='png') {
          assert.equal(data.readUInt32BE(0),0x89504e47)
          copyFileSync(path,join(dir,'saved-room-card.png'))
          log.shots['saved-room-card']={w:data.readUInt32BE(16),h:data.readUInt32BE(20),export:true}
          await esc()
        } else assert.match(data.toString('utf8'), /North Pier/)
        await shot('export-'+ext)
      }
    })
    await app.evaluate(()=>{global.lab.dialogs=[]})
    await attempt('memory',async()=>{
      await room('exhibition')
      await click('.ev[data-id=e6] [aria-label="Pin to shared memory"]')
      const blocks=()=>call('room','exhibition').then(r=>r.meta.blocks)
      await wait(async()=> (await blocks()).length>2,'No pin')
      await shot('pinned')
      await item('Keep memory in AGENTS.md')
      await wait(()=>existsSync(join(work,'AGENTS.md')),'No AGENTS.md')
      assert.match(readFileSync(join(work,'AGENTS.md'),'utf8'),/exhibition/)
      await shot('memory-file')
      await item('Stop writing to AGENTS.md')
      await item('Save as skill')
      await shot('saved-skill')
      await item('Fork room')
      await p.waitForSelector('.roomhead button.tag')
      await shot('fork')
      await click('.roomhead button.tag')
    })
    await attempt('decisions',async()=>{
      await room('side')
      await click('.keep')
      await shot('winner')
      await go(lab,'waiting')
      await click('.page button:text-is("North Pier")')
      await shot('answered')
      await click('.page button:text-is("Skip")')
      await shot('cleared')
    })
    await attempt('access',async()=>{
      await room('blank')
      for(const name of ['Plan','Ask','Full access','Auto','Ask']) {
        await access(name)
        if(name==='Plan') {
          await send('!node check.js')
          await pause(240)
          await idle('blank')
        }
        await shot('mode-'+name.split(' ')[0].toLowerCase())
      }
      await send('!node check.js')
      await p.waitForSelector('.ask button')
      await shot('approve')
      await click('.ask button:last-child')
      await idle('blank')
      await shot('denied')
      await send('!node check.js')
      await p.waitForSelector('.ask button')
      await click('.ask button')
      await idle('blank')
      await p.waitForSelector('.out:has-text("6 invitations checked")')
      await shot('ran')
    })
    await attempt('checkpoint',async()=>{
      await room('blank')
      await access('Auto')
      const file=join(work,'venues.md'), original=readFileSync(file,'utf8')
      await send('Shell: node check.js')
      await p.waitForSelector('.rewind button',{state:'attached',timeout:8500})
      await idle('blank')
      await shot('verified-command')
      lab.write(file,original+'A new line in the isolated lab.\n')
      const path=join(work,'sample.txt')
      lab.write(path,'Only in this temporary profile.\n')
      await p.locator('.rewind button').last().focus()
      await click('.rewind button:last-child')
      await p.waitForSelector('.changefile')
      await shot('changes')
      await click('.changefile:has-text("venues.md")')
      await shot('patch')
      await esc()
      await p.locator('.rewind button').first().press('Enter')
      await shot('rewind-confirm')
      await p.locator('.rewind .sure').press('Enter')
      await wait(()=> !existsSync(path) && readFileSync(file,'utf8')===original,'Rewind did not restore original',10000)
      await shot('rewind')
      await click('.transcript button:text-is("Undo")')
      await wait(()=>existsSync(path) && readFileSync(file,'utf8').includes('isolated lab'),'Undo failed',10000)
      await shot('rewind-undone')
    })
    await attempt('queue',async()=>{
      await room('live')
      await access('Plan')
      await send('Consult: check the latest brief.')
      await p.waitForSelector('.composer .send.stop')
      await send('Keep the original file too.')
      await p.waitForSelector('.queued .qback')
      await shot('real-queue')
      await click('.queued .qback')
      assert.match(await p.inputValue('.composer textarea'),/original file/)
      await shot('taken-back')
      await p.fill('.composer textarea','')
      await click('.send.stop')
      await idle('live')
      await shot('real-stop')
    })
    await attempt('workshop',async()=>{
      await go(lab,'workshop')
      const at = Date.now()-41000
      const state={ready:true,dir:work,version:'1.0.0',current:'v1.0.0',base:'v0.1.9',mine:false,use:false,fresh:true,needs:{git:true,node:true},changes:[{file:'src/styles.css',added:54,removed:22},{file:'src/views/Room.tsx',added:9,removed:3}]}
      const busy={job:'open',step:'Building it',kind:'build',past:[{step:'Checking the types',ms:9000}],next:['Making sure it opens'],log:['Preparing the project','Building the app'],at}
      const torn={...busy,job:'update',step:'Moving your changes over',kind:'conflict',past:[],next:['Installing what it needs'],log:['src/styles.css'],error:'Some of your changes touch code that is different in the new version.'}
      for(const [id,extra] of Object.entries({building:{base:'v1.0.0',busy},failed:{base:'v1.0.0',busy:{...busy,error:'Building it did not work (exit 1).'}},conflict:{busy:torn},behind:{},custom:{mine:true,use:true,fresh:false,base:'v1.0.0'},changes:{base:'v1.0.0'}})){
        await emit(lab,'workshop',{...state,...extra})
        await shot('workshop-'+id)
      }
      await click('.ws-built .linkish:text-is("Details")')
      await shot('workshop-details')
      await click('.ws-note-link')
      await shot('workshop-note')
    })
    await attempt('browser',async()=>{
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
      const port=server.address().port
      await app.evaluate((_,port)=>{global.lab.ports.push(port)},port)
      await go(lab,'browser')
      const input=p.locator('.bstartform input')
      await input.fill('http://127.0.0.1:'+port+'/')
      await input.press('Enter')
      await wait(async()=> (await call('browser')).tabs.some(t=>t.url?.includes(String(port)) && !t.loading),'Local preview not open')
      for(const d of ['Desktop','Tablet','Phone']) {
        await click('.bbar button:text-is("'+d+'")')
        await shot('browser-'+d.toLowerCase(),300)
        assert.ok(log.shots['browser-'+d.toLowerCase()].tab,'Missing page layer')
        assert.equal((await call('browser')).tabs.find(t=>t.url?.includes(String(port))).device,d.toLowerCase())
      }
      await click('[aria-label="Reload"]')
      await pause(180)
      await click('[aria-label="Screenshot"]')
      await shot('browser-capture')
      await esc()
      const closeTab=p.locator('[aria-label="Close your page"]')
      if(await closeTab.count()) await closeTab.click()
      await go(lab,'new')
    })
    await attempt('windows',async()=>{
      await room('exhibition')
      const row=p.locator('.sbroom.on').first()
      await row.click({button:'right'})
      const pending=app.waitForEvent('window',{timeout:8500})
      await click('.menu button:has-text("Open in new window")')
      const other=await pending
      const proof=await verify()
      assert.equal(proof.windows.length,2)
      other.setDefaultTimeout(4000)
      await other.waitForSelector('.room .composer')
      await verify()
      await item('Rename')
      await p.fill('.titleedit','North Pier · updated in both windows')
      await p.locator('.titleedit').press('Enter')
      await other.waitForSelector('.sbroom:has-text("updated in both windows")')
      const titles=await Promise.all([p,other].map(win=>win.locator('.roomhead h1').innerText()))
      log.renamedHeadings=titles
      console.log('Room headings after rename',titles)
      if(phase==='after') assert.ok(titles.every(t=>t.includes('updated in both windows')))
      await shot('two-windows-a')
      await settle(other)
      const second=records({...lab,page:other},phase+'-windows',mode)
      await second.shot('two-windows-b')
      await verify()
    })
    assert.deepEqual(await app.evaluate(()=>global.lab.blocked),[])
  } catch(e) {console.error(e);log.errors.push(['fatal',String(e)])}
  finally {
    failed+=log.errors.length+lab.errors.length
    save()
    if(server.listening) server.close()
    await close()
  }
}
if(failed) process.exitCode=1
