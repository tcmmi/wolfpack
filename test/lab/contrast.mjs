// Run in the real renderer. Include placeholders and large print in the 4.5:1 check.
// This complements axe. A CSS gradient, backdrop or image still needs visual review.
export function contrast() {
  const cvs=document.createElement('canvas'), ctx=cvs.getContext('2d',{willReadFrequently:true})
  cvs.width=cvs.height=1
  const colors=new Map(), failures=new Map()
  const rgb=color=>{
    if(!colors.has(color)) {
      ctx.clearRect(0,0,1,1)
      ctx.fillStyle=color
      ctx.fillRect(0,0,1,1)
      colors.set(color,[...ctx.getImageData(0,0,1,1).data].map(v=>v/255))
    }
    return colors.get(color)
  }
  const blend=(a,b,alpha=a[3])=>b.map((v,i)=>a[i]*alpha+v*(1-alpha))
  const hex=arr=>'#'+arr.slice(0,3).map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('')
  const lum=c=>c.slice(0,3).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((s,v,i)=>s+[0.2126,0.7152,0.0722][i]*v,0)
  const style=new WeakMap()
  const info=e=>{
    if(!style.has(e)) {
      const css=getComputedStyle(e)
      style.set(e,{bg:rgb(css.backgroundColor),op:Number(css.opacity),img:css.backgroundImage!=='none',fg:css.color})
    }
    return style.get(e)
  }
  let checked=0,min=21
  for (const el of document.body.querySelectorAll('*')) {
    if(el.closest('svg,canvas,script,style,[hidden],.ascii,[data-decorative]')) continue
    const input=el.matches('input:not([type=hidden],[type=checkbox],[type=radio],[type=range],[type=color]),textarea')
    const placeholder=input&&!el.value&&el.placeholder
    const text=input ? el.value || placeholder : [...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim()
    if(!text || !el.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue
    const r=el.getBoundingClientRect()
    if(!r.width||!r.height||r.right<0||r.bottom<0||r.x>=innerWidth||r.y>=innerHeight) continue
    const stack=[]
    for(let n=el;n;n=n.parentElement) stack.unshift(info(n))
    if(stack.some(s=>s.op===0)) continue
    let bg=[1,1,1,1], fg=rgb(placeholder?getComputedStyle(el,'::placeholder').color:info(el).fg)
    const under=[]
    for (const s of stack) {
      under.push(bg)
      bg=blend(s.bg,bg)
    }
    fg=blend(fg,bg)
    for (let i=stack.length-1;i>=0;i--) {
      fg=blend(fg,under[i],stack[i].op)
      bg=blend(bg,under[i],stack[i].op)
    }
    const a=lum(fg)+0.05, b=lum(bg)+0.05, ratio=Math.max(a,b)/Math.min(a,b)
    checked++
    min=Math.min(min,ratio)
    if(ratio>=4.5) continue
    const selector=[el.parentElement,el].filter(Boolean).map(n=>n.tagName.toLowerCase()+[...n.classList].map(c=>'.'+c).join('')).join(' > ')
    const key=selector+hex(fg)+hex(bg)
    if(failures.has(key)) {failures.get(key).count++;continue}
    failures.set(key,{selector,text:String(text).slice(0,40),fg:hex(fg),bg:hex(bg),ratio:+ratio.toFixed(3),
      image:stack.some(s=>s.img),disabled:!!el.closest(':disabled'),count:1})
  }
  return {checked,min:+min.toFixed(3),issues:[...failures.values()].sort((a,b)=>a.ratio-b.ratio)}
}

// Run in the real renderer. The 1 px edge of a field or a control with no words of its own has to
// reach 3:1 (WCAG 1.4.11) against what lies outside it and what lies inside it. Cards keep a quieter
// line on purpose, so only fields, switches and checks are looked at, and a field that draws no edge
// of its own (its box is a parent's) is not a failure here.
export function edges() {
  const cvs=document.createElement('canvas'), ctx=cvs.getContext('2d',{willReadFrequently:true})
  cvs.width=cvs.height=1
  const rgb=color=>{
    ctx.clearRect(0,0,1,1)
    ctx.fillStyle=color
    ctx.fillRect(0,0,1,1)
    return [...ctx.getImageData(0,0,1,1).data].map(v=>v/255)
  }
  const blend=(a,b)=>b.map((v,i)=>i<3?a[i]*a[3]+v*(1-a[3]):1)
  const lum=c=>c.slice(0,3).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((s,v,i)=>s+[0.2126,0.7152,0.0722][i]*v,0)
  const ratio=(a,b)=>{const x=lum(a)+0.05,y=lum(b)+0.05;return Math.max(x,y)/Math.min(x,y)}
  const backdrop=el=>{
    const chain=[]
    for(let n=el;n;n=n.parentElement) chain.unshift(n)
    return chain.reduce((bg,n)=>blend(rgb(getComputedStyle(n).backgroundColor),bg),[1,1,1,1])
  }
  const edgeOf=css=>{
    if(parseFloat(css.borderTopWidth)>=1&&css.borderTopStyle!=='none') return css.borderTopColor
    const parts=css.boxShadow.split(/,(?![^(]*\))/).map(s=>s.trim())
    const part=parts.find(s=>/\binset\b/.test(s)&&/\b1px\b/.test(s)&&!/\b[2-9]\d*px\b/.test(s.replace(/0px/g,'')))
    if(!part) return ''
    return part.replace(/\binset\b/,'').replace(/-?\d+(\.\d+)?px/g,'').trim()
  }
  const sel='input:not([type=hidden],[type=checkbox],[type=radio],[type=range],[type=color]),textarea,select,.select,.input,.toggle,.check,.composer'
  const failures=[]
  let checked=0,min=21
  for(const el of document.querySelectorAll(sel)) {
    if(el.disabled||el.closest(':disabled,[inert],[hidden]')||!el.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue
    const r=el.getBoundingClientRect()
    if(!r.width||!r.height||r.right<0||r.bottom<0||r.x>=innerWidth||r.y>=innerHeight) continue
    const css=getComputedStyle(el), color=edgeOf(css)
    if(!color) continue
    const outside=backdrop(el.parentElement||el)
    const inside=blend(rgb(css.backgroundColor),outside)
    // An inset shadow or a border is painted over the control's own fill. A control filled with a
    // colour that stands out from what lies around it needs no edge.
    const line=blend(rgb(color),inside)
    const worst=ratio(inside,outside)>=3 ? 21 : Math.min(ratio(line,outside),ratio(line,inside))
    checked++
    min=Math.min(min,worst)
    if(worst>=3) continue
    failures.push({selector:el.tagName.toLowerCase()+[...el.classList].map(c=>'.'+c).join(''),parent:el.parentElement?.className||'',ratio:+worst.toFixed(2)})
  }
  return {checked,min:+min.toFixed(2),issues:failures}
}
