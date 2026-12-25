// Local contact sheets for reviewing many real Electron captures at once.
// Originals are always kept verbatim. Layout is produced on an isolated canvas.
import { readdirSync, existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, output } from './isolated.mjs'

const phase = process.argv[2] || 'before'
const sections = (process.argv[3] || 'pages,rooms,composer,dialogs,entry,empty,themes,matrix,dpi').split(',')
const columns = Number(process.argv[4]) || 3
const rows = Number(process.argv[5]) || 4
const chunk = columns * rows
const dest = join(output, 'sheets', phase)
mkdirSync(dest, {recursive:true})
const { page, app, close } = await launch()
try {
  for (const section of sections) {
    for (const mode of ['light','dark']) {
      const dir = join(output, phase + '-' + section, mode)
      if (!existsSync(dir)) continue
      const names = existsSync(join(dir,'index.json')) ? Object.keys(JSON.parse(readFileSync(join(dir,'index.json'),'utf8')).shots) :
        readdirSync(dir).filter(n=>n.endsWith('.png')).map(n=>n.slice(0,-4))
      const width = columns === 2 ? 774 : columns === 3 ? 540 : columns >= 6 ? 248 : 410
      const height = Math.round(width * 2/3)
      for (let i=0; i<names.length; i+=chunk) {
        const batch = names.slice(i,i+chunk)
        const urls = await app.evaluate(({nativeImage}, {paths, width}) => paths.map(path => nativeImage.createFromPath(path).resize({width, quality:'best'}).toDataURL()), { paths:batch.map(n=>join(dir,n+'.png')), width })
        const url = await page.evaluate(async ({urls,batch,width,height,columns})=>{
          const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')
          canvas.width = (width+8)*columns
          canvas.height = (height+30)*Math.ceil(urls.length/columns)
          ctx.fillStyle = '#303438'
          ctx.fillRect(0,0,canvas.width,canvas.height)
          ctx.font = '15px monospace'
          for (let i=0;i<urls.length;i++) {
            const img = new Image()
            img.src = urls[i]
            await img.decode()
            const x = (width+8)*(i%columns)+4, y = (height+30)*Math.floor(i/columns)
            const s = Math.min(width/img.width,height/img.height)
            ctx.fillStyle = '#f9f9f4'
            ctx.fillText(batch[i],x,y+18)
            ctx.drawImage(img,x,y+24,img.width*s,img.height*s)
          }
          return canvas.toDataURL('image/png').split(',')[1]
        },{urls,batch,width,height,columns})
        const id = section+'-'+mode+'-'+String(1 + i/chunk).padStart(2,'0')+'.png'
        writeFileSync(join(dest,id),Buffer.from(url,'base64'))
        console.log(id,batch.length)
      }
    }
  }
} finally { await close() }
