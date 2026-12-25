import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { launch, pause, root } from './isolated.mjs'
import { scenes } from './scenes.mjs'
import { display } from './navigate.mjs'

const phase = process.argv[2] || 'before'
assert.ok(['before','after'].includes(phase))
const lab = await launch(scenes({ baseline: phase === 'before' }))
const {page, work, env, close} = lab
const packets = []
const log = () => existsSync(env.FAKE_LOG) ? readFileSync(env.FAKE_LOG,'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s)) : []
const call = (name, ...args) => page.evaluate(([n,...a])=>window.lb.call(n,...a), [name, ...args])
async function ask(id, title, text, access='workspace') {
  const prior = log().length
  const n = (await call('room',id)).events.length
  await call('room:send', id, text, access, false)
  const start = Date.now()
  while (true) {
    await pause(125)
    const {events,live} = await call('room', id)
    if(events.length > n+1 && !live.turns.length && !live.active && !live.runs.length && !live.queued.length) break
    assert.ok(Date.now()-start < 18000, 'Timed out waiting for '+title+': '+JSON.stringify(events.at(-1)).slice(0,350))
  }
  const input = log().slice(prior).filter(c=>c.input)
  assert.ok(input.length, 'Expected a fake CLI input for '+title)
  for(const c of input) {
    const packet = {title, agent:c.name, resumed:c.args.includes('--resume'), input:c.input.replaceAll(work,'<WORKSPACE>')}
    packets.push(packet)
    console.log(title, c.name, packet.resumed, packet.input.length)
  }
}
try {
  await display(lab,'light')
  const {id} = await call('room:create',{crew:['claude','grok'],workspace:work, name:'Exhibition invitation'})
  await ask(id,'First turn','Bring: draft an invitation for North Pier. Keep the date legible on a phone. Do not send anything.')
  await ask(id,'Resume','Shorten the headline to six words. Keep the date.')
  await ask('exhibition','Room history','Check the date and report which file you read.','plan')
  await ask('long','Long history','What capacity did I request? Keep the answer short.','plan')
  assert.ok(packets.some(p=>p.agent==='grok'))
  assert.ok(packets.some(p=>p.resumed))
  const folder = join(root,'docs','redesign','prompts')
  mkdirSync(folder, {recursive:true})
  const md = ['# ' + (phase==='before'?'Vorher':'Nachher') + ' · Eingaben der Testagenten',
    'Über die echte Engine in einem isolierten Electron-Fenster erfasst. Der Fake-Agent protokolliert stdin bzw. die Prompt-Datei. Einzig der wechselnde absolute Projektpfad ist durch <WORKSPACE> ersetzt. Längen in UTF-16-Codeeinheiten nach diesem Ersatz.',
    ...packets.map((x,i)=>'## '+(i+1)+' · '+x.title+' · '+x.agent+(x.resumed?' · resumed':'')+' · '+x.input.length+'\n\n````text\n'+x.input+'\n````')]
  writeFileSync(join(folder,phase+'.md'),md.join('\n\n')+'\n')
} finally { await close() }
