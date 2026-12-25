// Composition studies rendered against the same seeded project as the baseline.
// These deliberately have no handlers. Production controls stay in React.
import { readFileSync } from 'node:fs'
import { launch } from './isolated.mjs'
import { scenes } from './scenes.mjs'
import { display, go, records } from './navigate.mjs'

const lab = await launch(scenes({baseline:true}))
const {page:p,close,size}=lab
const styles=readFileSync(new URL('./directions.css',import.meta.url),'utf8')
try {
  await size(1440,900)
  for(const mode of ['light','dark']) {
    await display(lab,mode)
    const {shot}=records(lab,'study-directions',mode)
    const data=await p.evaluate(()=>({
      brand:document.querySelector('.sbhome svg').outerHTML,
      nav:Object.fromEntries([...document.querySelectorAll('.sbitem')].map(e=>[e.childNodes.length?e.innerText.split('\n')[0].trim():e.title,e.querySelector('svg')?.outerHTML])),
      rooms:[...document.querySelectorAll('.sbroom .grow')].slice(0,10).map(e=>e.innerText),
      crew:[...document.querySelectorAll('.composer .stack span')].map(e=>e.innerHTML),
    }))
    await go(lab,'library')
    data.books=await p.evaluate(()=>[...document.querySelectorAll('.libbody .card')].slice(0,12).map(e=>[e.querySelector('small').innerText,e.querySelector('b').innerText,e.querySelector('span').innerText]))
    await p.addStyleTag({content:styles})
    for(const style of ['studio','press','deck']) for(const screen of ['new','room','library']) {
      await p.evaluate(({data,style,screen})=>{
        const {brand,nav,rooms,books,crew}=data
        const title={new:'Home',room:'Spring exhibition',library:'Library'}[screen]
        const icons=Object.values(nav)
        const marks='<div class="faces">'+crew.map((c,i)=>'<i class="brand b'+i+'">'+c+'</i>').join('')+'</div>'
        const word='<strong class="nameplate"><i>'+brand+'</i><span>Wolfpack</span></strong>'
        const search='<div class="searchbar">'+icons[1]+' Search <kbd>Ctrl K</kbd></div>'
        const navrow=(i,t,tail='')=>'<div class="navrow '+(t===title?'chosen':'')+'">'+icons[i]+'<span>'+t+'</span>'+tail+'</div>'
        const routes=navrow(7,'Needs you','<b>2</b>')+navrow(5,'Library')+navrow(2,'Flows')+navrow(6,'Browser')+navrow(3,'Pool')+navrow(4,'Savings')
        const rail='<div class="rail">'+word+'<div class="create">'+icons[0]+' New room <kbd>Ctrl N</kbd></div>'+search+routes+
          '<h6>Rooms <span>＋</span></h6><div class="history">'+rooms.slice(0,6).map((t,i)=>'<div class="navrow '+(t===title?'chosen':'')+'"><i class="dot d'+i+'"></i>'+t+'</div>').join('')+'</div><div class="bottom">'+navrow(8,'Workshop')+navrow(9,'Agents')+navrow(10,'Settings')+'</div></div>'
        const pressnav='<div class="topnav">'+word+'<strong>Rooms</strong><span>Inbox (2)</span><span>Library</span><span>Flows</span><span>Usage</span><span>Tools  ⌄</span>'+search+'</div>'
        const decknav='<div class="toolrail">'+word+'<div class="create">+</div>'+icons.slice(1).map(s=>'<i>'+s+'</i>').join('')+'</div>'
        const header='<div class="workbar"><span class="arrows">‹ &nbsp; ›</span> &nbsp; &nbsp; '+(screen==='room'?'Rooms &nbsp; / &nbsp; ':'')+'<b>'+title+'</b><div class="ready"><i></i> 4 agents ready</div>'+(screen==='room'?icons[1]+' &nbsp; •••':'')+'</div>'
        const lines=Array.from({length:25},(_,i)=>'<path d="M'+(57+i*6)+' 105 Q'+(90+i*4)+' -20 '+(198+i*4)+' 49 T'+(320+i*5)+' 26"/>').join('')
        const etch='<svg viewBox="0 0 420 140" fill="none" stroke="currentColor" stroke-width="1.5">'+lines+'</svg>'
        const art='<svg viewBox="0 0 288 128"><defs><pattern id="dots" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="currentColor" opacity=".27"/></pattern></defs><rect x="5" y="12" width="280" height="104" fill="url(#dots)"/><g stroke="#152736" stroke-width="2.4" stroke-linejoin="round"><path fill="#122434" d="M51 91l106 31 89-27-105-34z"/><path fill="#fc7945" d="M66 66v19q0 5 6 7l77 24q6 2 12 0l69-24q5-2 5-7V65"/><path fill="#ffb57d" d="M66 67q0-5 5-7l65-21q6-2 12 0l81 22q12 4 0 9l-68 23q-6 2-12 0L71 72q-5-1-5-5Z"/><path d="M155 95v20M89 66l48-17 73 18-56 17z" fill="#172937"/><path fill="#8ad1c3" d="m85 59 28 8 24-9-24-9zM111 73l42 12 34-12-43-11z"/><path fill="#ffd46a" d="m171 58 26 7 28-8-27-8z"/><ellipse fill="#f3f5e9" cx="141" cy="55" rx="19" ry="10"/><ellipse fill="#ffc143" cx="141" cy="55" rx="7.5" ry="4"/><path fill="#ecf1ed" d="m68 54 74-23-18-22q-2-3-7-2L58 23q-6 2-3 7z"/><path fill="#abcac5" d="m65 30 54-15 10 12-55 18z"/><path fill="#f7bc47" d="m204 38 6-14 3 12 12 2-12 3-4 12-3-11-13-3z"/><path fill="none" d="m176 25 1-13m8 17 10-10M42 67l-10 2m12 7-8 7"/></g></svg>'
        const deckart='<div class="bars">'+Array.from({length:29},(_,i)=>'<i style="height:'+(20+65*Math.abs(Math.sin(.21*i)))+'%"></i>').join('')+'</div>'
        const hero='<div class="hero"><div><h6>'+(style==='press'?'01 / YOUR WORKSPACE':style==='studio'?'New room':'Workspace overview')+'</h6><h1>'+(style==='press'?'Start <em>something.</em>':style==='studio'?'What are we working on?':'Good to go.')+'</h1></div><div class="graphic">'+(style==='press'?etch:style==='studio'?art:deckart)+'</div></div>'
        const composer='<div class="write"><p>'+(screen==='room'?'Message the room…':'Describe a task, drop a file or type / for commands…')+'</p><div>'+marks+'<b>3 agents ⌄</b><span>Side by side</span><span>Expert</span><b class="right">＋ &nbsp; Auto ⌄</b><i>↑</i></div></div>'
        const setup='<div class="setup"><span>▱ &nbsp; Studio projects ⌄</span> <b>General</b><span>Software</span><span>Code review</span><span>Research</span><span>More ⌄</span></div>'
        const recent='<section class="recent"><h3>Recent rooms <small>View all →</small></h3>'+rooms.slice(0,5).map((t,i)=>'<div class="recentrow">'+marks+'<b>'+t+'</b>'+(i===1?'<em>Needs you</em>':'')+'<small>'+[2,14,25,48,54][i]+'m</small></div>').join('')+'</section>'
        const inbox='<section class="inbox"><h3>Needs you <b>2</b><small>Open →</small></h3><div><h6>Choose a venue</h6><b>Which space should I use for the invitation?</b><p>North Pier &nbsp; · &nbsp; Paper Hall &nbsp; →</p></div><div><h6>Weekly print review</h6><b>Schedule a weekly print review?</b></div></section>'
        const ideas='<div class="prompts"><span>↗ &nbsp;Review this folder</span><span>↗ &nbsp;Research a topic</span><span>↗ &nbsp;Build a small tool</span></div>'
        const home='<div class="home">'+hero+'<div class="start">'+composer+setup+ideas+'</div><div class="grid">'+recent+inbox+'</div></div>'
        const panel='<div class="details"><h3>Room overview</h3><h6>Plan <span>2 / 3</span></h6><div class="level"></div><p>✓ &nbsp; Read the field notes</p><p>✓ &nbsp; Compare two venues</p><p>○ &nbsp; Prepare the final invitation</p><h6>Crew <span>3</span></h6>'+['Claude','Codex','Grok'].map((name,i)=>'<p class="member"><i class="brand b'+i+'">'+crew[i]+'</i><b>'+name+'</b><small>'+(i?'On call':'Main')+'</small></p>').join('')+'<h6>Shared memory</h6><p>Brief &nbsp; ›</p><p>Venue requirements &nbsp; ›</p><h6>Receipt <span>$0.36</span></h6></div>'
        const chat='<div class="chat"><div class="convohead"><h3>Spring exhibition</h3><span>▱ &nbsp; Studio projects</span><b>•••</b></div><article><p class="mine2">Help me plan the spring exhibition. We need space for 80 guests and a step-free entrance.</p><div class="talk"><h4><i class="brand b0">'+crew[0]+'</i>Claude <small>10:23</small></h4><p>I found two spaces that fit. <b>North Pier</b> has more room for the prints and a loading bay by the entrance.</p><div class="handoff"><b>Grok checked the access notes</b><p>Both entrances are step-free. The lift near the loading bay is 1.4 metres wide.</p></div></div><p class="mine2">Go with North Pier. Put the entrance first.</p><div class="talk"><h4><i class="brand b0">'+crew[0]+'</i>Claude <small>10:26</small></h4><p>I updated the invitation and checked the date in all six versions. The step-free entrance is now on the first line.</p><div class="proof2">✓ &nbsp; 6 invitations checked &nbsp; · &nbsp; View proof →</div></div></article>'+composer+'</div>'
        const room='<div class="discussion">'+(style==='press'?'<div class="shelf"><h6>Rooms</h6>'+rooms.map(t=>'<p>'+t+'</p>').join('')+'</div>':'')+chat+panel+'</div>'
        const lib='<div class="collection"><h1>Library</h1><p>Choose a starting point for your next room.</p><div class="setup"><b>Playbooks &nbsp; 64</b><span>Tools &nbsp; 21</span><span>Packs</span><span>Habits</span><span>Your skills</span>'+search+'</div><div class="catalog">'+books.map(([field,name,line],i)=>'<div class="book"><h6>'+field+'<span>↗</span></h6><h3>'+name+'</h3><p>'+line+'</p></div>').join('')+'</div></div>'
        const prototype = document.getElementById('study') ?? document.body.appendChild(document.createElement('div'))
        prototype.id='study'
        prototype.className=style+' '+screen
        prototype.innerHTML=(style==='press'?pressnav:style==='studio'?rail:decknav)+'<div class="work">'+(style==='press'?'':header)+(screen==='new'?home:screen==='room'?room:lib)+'</div>'
      },{data,style,screen})
      await shot(style+'-'+screen)
    }
  }
} finally { await close() }
