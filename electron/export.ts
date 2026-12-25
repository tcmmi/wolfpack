import type { Act, Event, RoomMeta } from '../shared/types'
import { oneLine } from '../shared/command'
import { SITE } from '../shared/links'
import { checksOf, claimOf, isCheck, markOf } from '../shared/needs'
import { sumOf } from '../shared/steps'
import { wallWhy } from '../shared/wall'
import { timeline, weave } from '../shared/weave'

type Names = (id: string) => string

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const time = (t: number) => new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

// What was done between two stretches of text, in one line. Counts only: a room is exported to be
// shown to somebody, and the commands and paths in it are the person's own.
function actsLine(acts: Act[]) {
  const { text, failed } = sumOf(acts)
  return text && failed ? `${text}, ${failed} failed` : text
}

// A reply in the order it happened: its words, and a line for the steps taken between them.
const written = (e: Extract<Event, { kind: 'say' }>, words: (s: string) => string, steps: (s: string) => string) =>
  timeline(e.text, e.acts).flatMap((p) => { const s = p.t === 'text' ? p.text : p.t === 'acts' ? actsLine(p.acts) : ''; return s ? [p.t === 'text' ? words(s) : steps(s)] : [] })

// A plan set through a tool is in no message, so it follows the reply that set it.
const planOf = (e: Extract<Event, { kind: 'say' }>) => (e.steps ?? []).map((s) => `- [${s.done ? 'x' : ' '}] ${s.text}`).join('\n')
// What a message claimed, as it stands after any check run for it.
function marks(e: Extract<Event, { kind: 'say' }>, checks: ReturnType<typeof checksOf>) {
  return (e.proof ?? []).flatMap((p) => { const m = markOf(p, claimOf(checks.get(e.id), p.claim)); return m ? [{ claim: p.claim, proved: m.state === 'ok', how: [(m.ran ?? (m.command && oneLine(m.command))) && `\`${m.ran ?? oneLine(m.command!)}\``, m.note].filter(Boolean).join(' ') }] : [] })
}

// A card the person answered, as against one that a later message or a stop left behind.
const picked = (e: Extract<Event, { kind: 'chose' }>) => e.how !== 'message' && e.how !== 'stopped'

export function markdown(meta: RoomMeta, events: Event[], name: Names) {
  const out = [`# ${meta.name}`, '', `${time(meta.created)} · ${meta.crew.map(name).join(', ')}`, '']
  const checks = checksOf(events)
  for (const e of weave(events)) {
    switch (e.kind) {
      case 'you': out.push(`**You:** ${e.text}${e.files?.length ? `\n\n_Attached: ${e.files.join(', ')}_` : ''}`, ''); break
      case 'say': {
        out.push(`**${name(e.who)}:** ${written(e, (s) => s, (s) => `_${s}_`).join('\n\n')}`, ...(e.steps?.length ? ['', planOf(e)] : []), ...marks(e, checks).map((m) => `\n> ${m.proved ? 'Proved' : 'Not proved'}: ${m.claim}. ${m.how}`), '')
        break
      }
      case 'hands': out.push(`> **${name(e.from)} asked ${name(e.to)}:** ${e.ask}`, '>', ...e.answer.split('\n').map((l) => `> ${l}`), ''); break
      case 'image': out.push(`![${e.prompt.replace(/[[\]]/g, '')}](${e.path})`, ''); break
      case 'opt': out.push(`> **${name(e.by)} researched this first:**`, '>', ...e.text.split('\n').map((l) => `> ${l}`), ''); break
      case 'wall': out.push(`_${name(e.from)} ${e.reason}; ${e.to ? `${name(e.to)} took over` : 'nobody could take over'}._`, ''); break
      case 'run': out.push('```', `$ ${e.command}`, e.out.slice(-2000).trimEnd(), '```', `_exit ${e.code ?? e.how}_`, ''); break
      case 'decide': if (!isCheck(e)) out.push(`_${e.question ? 'Asked you' : 'Needs you'}: ${e.text}_`, ''); break
      case 'chose': out.push(`_${picked(e) ? 'You chose: ' : ''}${e.label}_`, ''); break
      case 'pick': out.push(`_You kept ${name(e.who)}'s answer._`, ''); break
      case 'note': out.push(`_${e.text}_`, ''); break
    }
  }
  return out.join('\n')
}

// Paragraphs, fenced code, inline code, bold and links: enough for agent prose to read well.
function prose(text: string) {
  const parts = text.split(/```[\w-]*\n?/)
  return parts.map((p, i) => {
    if (i % 2) return `<pre>${esc(p.replace(/\n$/, ''))}</pre>`
    return p.split(/\n{2,}/).filter((x) => x.trim()).map((para) => {
      let h = esc(para.trim())
      h = h.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      h = h.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>')
      h = h.replace(/^- \[x\] /gm, '<i class="box on"></i>').replace(/^- \[ \] /gm, '<i class="box"></i>').replace(/^[-*] /gm, '• ')
      return `<p>${h.replace(/\n/g, '<br>')}</p>`
    }).join('')
  }).join('')
}

function card(e: Event, name: Names, checks: ReturnType<typeof checksOf>): string | null {
  const meta = (who: string, extra = '') => `<div class="who"><b>${esc(who)}</b>${extra}<span>${new Date(e.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span></div>`
  switch (e.kind) {
    case 'you': return `<div class="ev you">${prose(e.text)}</div>`
    case 'say': {
      const said = [...written(e, prose, (s) => `<div class="acts">${esc(s)}</div>`), prose(planOf(e))].join('')
      const proof = marks(e, checks).map((m) => `<div class="proof${m.proved ? '' : ' bad'}">${m.proved ? 'Proved' : 'Not proved'}: ${esc(m.claim)}</div>`).join('')
      return `<div class="ev">${meta(name(e.who))}${said}${proof}</div>`
    }
    case 'hands': return `<div class="ev hand">${meta(name(e.to), ` <em>${e.via === 'tool' ? 'lent a hand to' : 'answered'} ${esc(name(e.from))}</em>`)}<div class="ask">${esc(e.ask)}</div>${prose(e.answer)}</div>`
    case 'wall': return `<div class="ev note">${esc(wallWhy(name(e.from), e.reason))}. ${e.to ? `${esc(name(e.to))} took over with the same memory.` : 'Nobody could take over.'}</div>`
    case 'opt': return `<div class="ev hand">${meta(name(e.by), ' <em>researched this first</em>')}${prose(e.text)}</div>`
    case 'run': return `<div class="ev"><pre class="term">$ ${esc(e.command)}\n${esc(e.out.slice(-1500))}</pre></div>`
    case 'image': return `<div class="ev note">${esc(name(e.by))} made an image: ${esc(e.prompt.slice(0, 160))}</div>`
    case 'decide': return `<div class="ev note warn">${esc(e.text)}</div>`
    case 'chose': return `<div class="ev note">${picked(e) ? 'You chose: ' : ''}${esc(e.label)}</div>`
    case 'pick': return `<div class="ev note">You kept ${esc(name(e.who))}'s answer.</div>`
    case 'note': return `<div class="ev note">${esc(e.text)}</div>`
    default: return null
  }
}

// One HTML file that plays the room back the way it happened, with real gaps squeezed so a long
// session watches in about a minute. No scripts or fonts are fetched.
export function replay(meta: RoomMeta, events: Event[], name: Names) {
  const checks = checksOf(events)
  const cards = weave(events).map((e) => ({ at: e.at, html: card(e, name, checks) })).filter((c) => c.html)
  const body = cards.map((c, i) => `<section data-at="${c.at - (cards[0]?.at ?? 0)}" style="--i:${i}">${c.html}</section>`).join('\n')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(meta.name)} · Wolfpack</title>
<style>
:root{--g:#080807;--s:#0e0e0d;--w:#161614;--i:#f2f0ea;--d:rgba(242,240,234,.62);--f:rgba(242,240,234,.38);--l:rgba(242,240,234,.1)}
*{box-sizing:border-box}body{margin:0;background:var(--g);color:var(--i);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:760px;margin:0 auto;padding:72px 24px 120px}header{margin-bottom:40px}h1{font-size:26px;font-weight:600;letter-spacing:-.02em;margin:0 0 6px}
header p{color:var(--f);margin:0;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
section{margin:0 0 22px;transition:opacity .5s ease,transform .5s cubic-bezier(.2,.8,.2,1)}body.playing section.hidden{opacity:0;transform:translateY(8px);height:0;margin:0;overflow:hidden}
.ev{background:var(--s);border:1px solid var(--l);border-radius:14px;padding:16px 18px}.ev.you{background:var(--w);margin-left:15%}
.who{display:flex;gap:8px;align-items:baseline;margin-bottom:6px}.who span{margin-left:auto;color:var(--f);font:11px ui-monospace,Menlo,monospace}.who em{color:var(--d);font-style:normal}
p{margin:0 0 10px}p:last-child{margin:0}code,pre{font:12.5px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace}code{background:var(--w);padding:1px 5px;border-radius:5px}
pre{background:var(--g);border:1px solid var(--l);border-radius:10px;padding:12px 14px;overflow:auto;white-space:pre-wrap}a{color:var(--i)}
.ask{color:var(--d);border-left:2px solid var(--l);padding-left:10px;margin-bottom:8px}.acts{color:var(--f);font:11.5px ui-monospace,Menlo,monospace;margin:0 0 10px}.acts:last-child{margin:0}
.proof{font-size:13px;margin-top:8px;color:var(--d)}.proof.bad{color:#e8794a}.note{background:none;border-style:dashed;color:var(--d);font-size:13.5px}.note.warn{color:#e2b54a}
.box{display:inline-block;width:11px;height:11px;border:1px solid var(--f);border-radius:3px;margin-right:6px;vertical-align:-1px}.box.on{background:var(--i);border-color:var(--i)}
nav{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);display:flex;gap:6px;background:var(--w);border:1px solid var(--l);border-radius:999px;padding:5px}
nav button{background:none;border:0;color:var(--i);font:inherit;font-size:13px;padding:7px 14px;border-radius:999px;cursor:pointer}nav button:hover{background:var(--l)}
footer{margin-top:56px;color:var(--f);font:11px ui-monospace,Menlo,monospace;text-align:center}footer a{color:inherit;text-underline-offset:3px}
@media (prefers-color-scheme:light){:root{--g:#f4f3ef;--s:#fff;--w:#ebe9e3;--i:#0d0d0c;--d:rgba(13,13,12,.62);--f:rgba(13,13,12,.4);--l:rgba(13,13,12,.1)}}
</style></head><body>
<main><header><h1>${esc(meta.name)}</h1><p>${esc(time(meta.created))} · ${esc(meta.crew.map(name).join(' + '))} · ${cards.length} moments</p></header>
${body}
<footer>Made in <a href="${SITE}">Wolfpack</a>, where AI agents work together</footer></main>
<nav><button id="play">Play</button><button id="all">Show all</button></nav>
<script>
const s=[...document.querySelectorAll('section')];let t=null
function show(){clearTimeout(t);document.body.classList.remove('playing');s.forEach(x=>x.classList.remove('hidden'))}
function play(){show();document.body.classList.add('playing');s.forEach(x=>x.classList.add('hidden'));let i=0
const step=()=>{if(i>=s.length)return;s[i].classList.remove('hidden');s[i].scrollIntoView({behavior:'smooth',block:'end'});const gap=i+1<s.length?(+s[i+1].dataset.at)-(+s[i].dataset.at):0;i++;t=setTimeout(step,Math.min(2200,Math.max(450,gap/8)))}
window.scrollTo({top:0});step()}
document.getElementById('play').onclick=play;document.getElementById('all').onclick=show
</script></body></html>
`
}
