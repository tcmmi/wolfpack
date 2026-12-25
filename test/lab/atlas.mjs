import { launch, pause } from './isolated.mjs'
import { scenes, running, palettes, sizes } from './scenes.mjs'
import { display, go, records, settle, emit } from './navigate.mjs'

const phase = process.argv[2] || 'before'
const section = process.argv[3] || 'pages'
const baseline = phase === 'before'
let failed = 0

async function run(mode, options) {
  const lab = await launch(scenes({ baseline, ...options }))
  const { page: p, app, close, size } = lab
  lab.bare = options.bare
  p.setDefaultTimeout(2800)
  const { shot, attempt, log, save } = records(lab, phase + '-' + section, mode)
  const see = name => go(lab, name)
  const esc = async () => { await p.keyboard.press('Escape'); await settle(p, 200) }
  const click = async sel => { await p.locator(sel).first().click(); await settle(p) }
  const button = async (label, scope = '') => { await p.locator(scope || 'body').getByRole('button', { name: label, exact: true }).first().click(); await settle(p) }
  const open = async (id, sel, next) => {
    await attempt(id, async () => {
      await click(sel)
      await shot(id)
      if (next) await next()
      await esc()
    })
  }
  const scroll = async (selector, ratio = 1) => {
    await p.locator(selector).first().evaluate((el, ratio) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * ratio }, ratio)
    await settle(p)
  }
  const more = async (name, sel = '.page') => {
    const n = await p.locator(sel).first().evaluate(el => Math.min(7, Math.ceil(el.scrollHeight / el.clientHeight)))
    for (let i = 1; i < n; i++) {
      await scroll(sel, i / (n - 1))
      await shot(name + '-part-' + (i + 1))
    }
    await scroll(sel, 0)
  }
  const start = () => display(lab, mode)
  const room = id => see('room:' + id)
  const write = async text => { await p.locator('.composer textarea').fill(text); await settle(p) }
  const showLive = async (id, state) => {
    await emit(lab, 'room:live', { room: 'live', live: running(lab, state) })
    await shot(id, 180)
  }

  try {
    await size(1440,900)
    if (section === 'entry' || section === 'empty') {
      await display(lab, mode, 'onboard')
      for (let i=1;i<=4;i++) {
        if (i===2) await p.waitForSelector('.obpage .btn.big:enabled', { timeout: 13000 })
        await shot('onboarding-' + i, 250)
        await click('.obpage .btn.big')
      }
      await p.waitForSelector('.app')
      await shot('first-home', 700)
      if (options.bare) {
        for (const id of ['agents', 'free', 'usage', 'savings', 'flows', 'waiting', 'workshop', 'library']) {
          await see(id)
          await shot('empty-' + id)
        }
        await click('.libbar .tabs button:last-child')
        await shot('empty-skills')
        await open('empty-import', '.sbimport')
      }
    } else {
      await start()
      if (section === 'pages') {
        await shot('home')
        for (const id of ['waiting', 'flows', 'usage', 'savings', 'library', 'workshop', 'agents', 'free', 'settings', 'browser']) {
          await attempt(id, async () => {
            await see(id)
            await shot(id)
            if (id !== 'browser') await more(id)
          })
        }
        await see('library')
        for (const name of ['Tools', 'Packs', 'Habits', 'Skills']) {
          const slug = 'library-' + name.split(' ').pop().toLowerCase()
          await attempt(slug, async () => {
            await click('.libbar button:has-text("' + name + '")')
            await shot(slug)
            await more(slug)
            if (name === 'Tools') {
              await click('.toolmain')
              await shot('tool-expanded')
            }
          })
        }
        await see('new')
        await attempt('archives', async () => {
          await click('.sbarchived')
          await scroll('.sbrooms')
          await shot('archives')
        })
        await room('exhibition')
        await shot('room')
        await click('[aria-label="Room panel"]')
        await shot('room-wide')
        await click('[aria-label="Room panel"]')
        await more('room-details', '.panel')
        await click('.mem')
        await shot('memory')
        await button('Edit', '.memtext')
        await shot('memory-edit')
        await button('Cancel', '.memtext')
        await click('.actsum')
        await shot('room-activity')
        await room('absent')
        await shot('room-not-found')
      }
      if (section === 'rooms') {
        for (const { id } of lab.metas) {
          await attempt(id, async () => {
            await room(id)
            if (id === 'stress') {
              await write('Please check each of these before printing. '.repeat(11))
              await app.evaluate((_, paths) => { global.lab.dialogs.push({ canceled: false, filePaths: paths }) }, lab.files.grouped)
              await click('[aria-label="Attach files"]')
            }
            await shot(id, ['gallery','photos','image','missing','stress'].includes(id) ? 370 : 130)
            if (['gallery','photos','long','huge','stress'].includes(id)) {
              await scroll('.transcript', 0)
              await shot(id + '-top', 300)
            }
          })
        }
        await room('live')
        for (const state of ['thinking','writing','queue','command','edit','website','checking','running','subagents','search','drawing']) await showLive('live-' + state, state)
        await room('blank')
        await emit(lab,'rooms',lab.metas.map(r => ({...r, waiting:r.id === 'decision', busy:r.id === 'live'})))
        await shot('room-statuses')
      }
      if (section === 'composer') {
        await open('folder', ':is([aria-label="Where the room works"],[title="Where the room works"],[data-tip="Where the room works"])')
        await open('packs', '.packmenu .pill')
        await open('crew', ':is([aria-label="Agents in this room"],[title="Agents in this room"],[data-tip="Agents in this room"])', async () => {
          await click('.crewrow .modelchip')
          await shot('model-and-effort')
        })
        await open('access', ':is([aria-label^="Mode:"],[title^="Mode:"],[data-tip^="Mode:"])')
        await click('.pill.expert')
        await shot('expert')
        await click('.pill.split')
        await shot('side-by-side')
        for (const [id, text] of [['mention','@'],['commands','/'],['shell','!node check.js'],['draft','Please make a set of invitations.']]) {
          await write(text)
          await shot(id)
        }
        await app.evaluate((_, paths) => { global.lab.dialogs.push({ canceled: false, filePaths: paths }) }, lab.files.grouped)
        await click('[aria-label="Attach files"]')
        await shot('attachments', 350)
        await p.locator('.composer').evaluate(el => {
          const d = new DataTransfer()
          d.items.add(new File(['proof'], 'draft.md', {type:'text/plain'}))
          el.dispatchEvent(new DragEvent('dragover', { dataTransfer:d, bubbles:true, cancelable:true }))
        })
        await shot('drag')
        await room('exhibition')
        await p.keyboard.press('Control+f')
        await p.fill('.find input','entrance')
        await shot('find')
        await p.fill('.find input','No such phrase')
        await shot('find-empty')
        await esc()
        await p.locator('.ev[data-id=e6]').hover()
        await shot('answer-actions')
        await open('review', '.ev[data-id=e6] [aria-label="Have another agent review this"]')
        await p.locator('.ev[data-id=e6] p').first().evaluate(el => {
          const range = document.createRange()
          range.selectNodeContents(el)
          const s = getSelection()
          s.removeAllRanges()
          s.addRange(range)
          document.dispatchEvent(new Event('selectionchange'))
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles:true }))
        })
        await shot('selection')
        if (await p.locator('.quotebtn').count()) {
          await click('.quotebtn')
          await shot('quote')
        }
        await room('photos')
        await scroll('.transcript', 0)
        await p.locator('.pic.here').first().click({ button:'right' })
        await shot('picture-menu')
        await esc()
        await click('.pic.here')
        await p.waitForSelector('.viewer .lit')
        await shot('viewer', 350)
        await click('.viewer .lit')
        await shot('viewer-zoom')
        await esc()
        await p.keyboard.press('ArrowRight')
        await shot('viewer-step', 240)
        await esc()
      }
      if (section === 'dialogs') {
        await attempt('palette', async () => {
          await p.keyboard.press('Control+k')
          await p.waitForSelector('.palette')
          await shot('palette')
          await p.fill('.palette input','North Pier')
          await shot('palette-results',400)
          await p.fill('.palette input','nonesuchparrot')
          await shot('palette-empty',400)
          await esc()
        })
        await open('feedback','.sbfeedback')
        await open('import','.sbimport')
        await p.locator('.sbroom').first().click({button:'right'})
        await shot('room-context')
        await esc()
        await room('exhibition')
        await open('room-menu','[aria-label="Room actions"]', async () => {
          await scroll('.menu')
          await shot('room-menu-end')
        })
        await attempt('replay', async () => {
          await click('[aria-label="Room actions"]')
          await click('.menu button:has-text("Replay")')
          await shot('replay',500)
          await click('.replaybar button')
        })
        await attempt('rename', async () => {
          await click('[aria-label="Room actions"]')
          await click('.menu button:has-text("Rename")')
          await shot('rename')
          await esc()
        })
        await see('agents')
        await open('add-agent','.addaccount,.offer .cover:has-text("Another tool")')
        await open('add-api','.addseat .cover:has-text("Add an API")',async () => {
          await p.locator('.agentsheet .provider').first().click()
          await shot('add-api-key')
        })
        await attempt('agents',async () => {
          const agents = p.locator('.seat:not(.addseat) .cover')
          for (let i=0;i<await agents.count();i++) {
            const a = agents.nth(i)
            await a.click()
            await a.evaluate(el=>el.scrollIntoView({block:'center'}))
            await shot('agent-' + (i+1),135)
            await p.keyboard.press('Escape')
          }
        })
        await see('library')
        await click('.libbar .tabs button:first-child')
        await open('playbook','.libbody .card',async () => {
          await click('.sheetcard summary')
          await shot('playbook-details')
        })
        await p.fill('.libbar input','xyzpineapple')
        await shot('library-no-results')
        await see('settings')
        await open('theme-editor','.page button:has-text("New theme")')
        await open('fine-tune','.page button:has-text("Customise")')
        await see('flows')
        await click('.pagehead button:has-text("New flow")')
        await shot('flow-new')
        await more('flow-new')
        await see('flows')
        await click('.flowmain')
        await shot('flow-editor')
        await more('flow-editor')
        await see('flows')
        await click('.tcard')
        await shot('flow-template')
        await see('usage')
        await emit(lab,'limits',{claude:{agent:'claude',at:Date.now(),plan:'Studio plan',windows:[{id:'week',label:'Weekly',used:0.87,resets:Date.now()+52*3600e3}]}})
        await shot('plan-limits')
        await see('savings')
        await attempt('savings-share',async () => {await button('Share'); await shot('savings-share'); await esc()})
        await see('workshop')
        await open('workshop-crew',':is([aria-label="Who builds it"],[title="Who builds it"],[data-tip="Who builds it"])')
        await see('new')
        for (const kind of ['toast','banner','card']) {
          await emit(lab,'notices',[{id:'lab-' + kind, kind, title:'A new way to review work',body:'Find open decisions and approvals across your rooms.',points:['Review pending changes','Approve commands in one place']}])
          await shot('notice-' + kind)
          await emit(lab,'notices',[])
        }
        for(const state of ['available','downloading','manual','ready']) {
          await emit(lab,'update',{state,version:'0.2.0',progress:0.42,url:'https://example.invalid/'})
          await shot('update-' + state,160)
        }
        await esc()
        await shot('update-later')
        await emit(lab,'update',{state:'idle'})
      }
      if (section === 'matrix') {
        for (const [w,h] of sizes) {
          await size(w,h)
          for(const name of ['new','room:exhibition','room:stress','room:live','agents','settings','library','flows','savings','usage','workshop','waiting','free','browser']) {
            await see(name)
            if(name==='room:live') await emit(lab,'room:live',{room:'live',live:running(lab,'command')})
            await shot(w + '-' + name.replace('room:', ''),60)
          }
        }
        for (const [w,h] of sizes.slice(0,3)) {
          for(const zoom of [1.25,1.5,2]) {
            await size(w,h,zoom)
            for(const name of ['new','room:exhibition','room:stress','library','settings','agents','flows','savings','usage','workshop','waiting','browser']) {
              await see(name)
              await shot(w + '-z' + Math.round(zoom*100) + '-' + name.replace('room:', ''),40)
            }
          }
        }
      }
      if(section === 'themes') {
        for (const palette of palettes) {
          for(const reach of ['quiet','balanced','rich']) {
            await display(lab,mode,'new',{palette,reach})
            await shot(palette + '-' + reach)
            if(reach === 'balanced') {
              await room('code')
              await shot(palette + '-code')
              await see('settings')
              await shot(palette + '-settings')
            }
          }
        }
        await display(lab,mode,'new',{look:'neyra'})
        await shot('square-home')
        await room('exhibition')
        await shot('square-room')
        await p.emulateMedia({reducedMotion:'no-preference',colorScheme:mode})
        await see('new')
        await shot('motion-on',1000)
      }
      if (section.startsWith('dpi')) {
        await size(960,640)
        await shot('scaled-home')
        await room('exhibition')
        await shot('scaled-room')
        await see('settings')
        await shot('scaled-settings')
      }
    }
    await lab.verify()
  } catch(e) {
    log.errors.push(['fatal', String(e)])
    console.error(e)
    await p.screenshot({path: lab.temp + '/fatal.png'}).catch(()=>{})
  } finally {
    failed += log.errors.length + lab.errors.length
    save()
    await close()
  }
}
for (const mode of process.argv.length > 4 ? process.argv.slice(4) : ['light','dark']) {
  await run(mode, { bare: section === 'empty', empty: section === 'entry', scale: section.startsWith('dpi') ? Number(section.slice(3) || 200) / 100 : 1 })
}
if(failed) process.exitCode = 1
