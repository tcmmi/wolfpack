import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { output, root } from './isolated.mjs'

const phase=process.argv[2]||'before'
const names=readdirSync(output,{withFileTypes:true}).filter(i=>i.isDirectory()&&i.name.startsWith(phase+'-')).map(i=>i.name)
const read=path=>JSON.parse(readFileSync(path,'utf8'))
const summary={ phase, shots:0, failed:0, sections:{}, checks:{} }
for(const name of names) {
  const section=name.slice(phase.length+1)
  for(const mode of ['light','dark']) {
    const dir=join(output,name,mode)
    if(!existsSync(join(dir,'index.json')))continue
    const {shots,errors,renderer}=read(join(dir,'index.json'))
    const missing=Object.keys(shots).filter(n=>!existsSync(join(dir,n+'.png')))
    const list=Object.values(shots)
    const row={count:list.length, errors:[...(errors||[]),...(renderer||[]),...missing].length,
      outside:list.filter(s=>s.bad?.length).length, overflow:list.filter(s=>s.clips?.length).length}
    summary.sections[section]??={}
    summary.sections[section][mode]=row
    summary.shots+=row.count
    summary.failed+=row.errors
  }
}
for(const mode of ['light','dark']) {
  const data=Object.values(read(join(output,phase+'-a11y',mode+'.json')))
  const rules={}
  for(const issue of data.flatMap(d=>d.axe||[])) rules[issue.id]=(rules[issue.id]||0)+issue.n
  summary.checks[mode]={views:data.length, axeViews:data.filter(d=>d.axe).length,
    visibleText:data.reduce((s,d)=>s+d.colors.checked,0), flags:data.filter(d=>d.colors.issues.length).length,
    unnamed:data.flatMap(d=>d.unnamed||[]).length, rules}
}
console.log(phase,summary.shots,'screens,',summary.failed,'errors')
for(const [id,modes] of Object.entries(summary.sections)) console.log(id,...Object.entries(modes).map(([m,r])=>m+' '+r.count+' / '+r.outside+' outside, '+r.overflow+' overflow'))
console.log(summary.checks)
writeFileSync(join(root,'docs','redesign','measurements',phase+'-ui.json'),JSON.stringify(summary,null,2)+'\n')
if(summary.failed>0)process.exitCode=1
