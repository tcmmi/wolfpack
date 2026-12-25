/// <reference lib="dom" />
// The part of the canvas that needs a browser's parser: cleaning a document, stamping its elements,
// steps and their inverse, reading it back as an outline. It runs in a hidden page of the main
// process (electron/canvas/page.ts) and in the window, never anywhere a document could run.
//
// Nothing here executes the document. DOMParser and <template> make inert documents: no script runs
// and nothing is fetched. What comes out is built element by element from allowed tags, attributes
// and CSS, so a hole in this file is the only way for a document to carry anything out, and the
// frame's own sandbox and policy are a second wall behind it.
import { LIMITS, outlineLine, type Step } from './canvas'

export const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"

const HTML_NS = 'http://www.w3.org/1999/xhtml'
const SVG_NS = 'http://www.w3.org/2000/svg'

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const HTML = words(`html head body style div span p h1 h2 h3 h4 h5 h6 a ul ol li dl dt dd table thead tbody tfoot tr td th caption colgroup col
  button input textarea select option optgroup label fieldset legend img figure figcaption header footer nav main section article aside hgroup
  strong em b i u s small mark code pre kbd samp var blockquote q hr br wbr sub sup del ins abbr cite dfn time address details summary progress meter
  bdi bdo ruby rt rp data output`)
// Elements that go with everything inside them. Anything else not listed is only unwrapped.
const GONE = words(`script iframe frame frameset object embed applet link base meta noscript template title audio video canvas source track map area
  dialog portal slot math foreignobject animate animatemotion animatetransform set discard feimage param bgsound`)
const SVG = words(`svg g defs symbol use path circle ellipse line polyline polygon rect text tspan textpath title desc style lineargradient radialgradient stop
  clippath mask pattern marker image filter feblend fecolormatrix fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap
  fedistantlight fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur femerge femergenode femorphology feoffset fepointlight
  fespecularlighting fespotlight fetile feturbulence switch`)
const CASE: Record<string, string> = {}
for (const n of 'linearGradient radialGradient clipPath textPath feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence'.split(' ')) CASE[n.toLowerCase()] = n

const GLOBAL = words('class id title lang dir role hidden')
const BY_TAG: Record<string, Set<string>> = {
  img: words('src alt width height'),
  td: words('colspan rowspan align valign width height'),
  th: words('colspan rowspan scope align valign width height'),
  col: words('span width'),
  colgroup: words('span'),
  table: words('width height align cellpadding cellspacing border'),
  tr: words('align valign'),
  input: words('type value placeholder checked disabled readonly min max step maxlength size width height'),
  textarea: words('placeholder disabled readonly rows cols maxlength'),
  select: words('disabled multiple size'),
  option: words('value selected disabled label'),
  optgroup: words('label disabled'),
  button: words('disabled'),
  label: words('for'),
  fieldset: words('disabled'),
  ol: words('start reversed type'),
  li: words('value'),
  details: words('open'),
  progress: words('value max'),
  meter: words('value min max low high optimum'),
  time: words('datetime'),
  data: words('value'),
  output: words('for'),
  hr: words('width'),
  blockquote: words(''),
  body: words(''),
  html: words(''),
}
const TYPES = words('text search email tel url number password checkbox radio range color date time datetime-local month week button submit reset')
const PICTURE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i
const LOCAL = /^lb:[0-9a-f]{40}$/
const ID_AT = /^[a-z]{1,2}\d{1,6}$/

export type Cleaned = { html: string; dropped: string[]; next: number; elements: number; bytes: number }

class Dropped {
  private seen = new Map<string, number>()
  add(what: string) { this.seen.set(what, (this.seen.get(what) ?? 0) + 1) }
  list() { return [...this.seen].slice(0, 40).map(([k, n]) => (n > 1 ? `${k} (${n}x)` : k)) }
}

const short = (s: string) => s.replace(/\s+/g, ' ').slice(0, 40)

// ---- CSS, parsed by the browser's own parser so that escapes and tricks are read as it reads them ----

const BANNED_FN = /(^|[^a-z-])(-webkit-)?(image-set|cross-fade|src|image|paint|element|expression)\s*\(/i
const BANNED_PROP = /^(behavior|-moz-binding|-ms-behavior)$/i

function urlsOk(value: string) {
  if (BANNED_FN.test(value)) return false
  for (const m of value.matchAll(/url\(\s*("([^"]*)"|'([^']*)'|[^)]*)\s*\)/gi)) {
    const target = (m[2] ?? m[3] ?? m[1]).trim()
    if (!(PICTURE.test(target) || /^#[\w-]+$/.test(target) || LOCAL.test(target))) return false
  }
  return true
}

// The declarations of a block as the browser writes them out: comments gone, urls in one form,
// shorthands whole (a longhand list would lose any shorthand that holds a var()). Split where a
// semicolon is outside strings and brackets.
function split(text: string) {
  const out: string[] = []
  let at = 0, depth = 0, quote = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = '' } else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === ';' && depth <= 0) { out.push(text.slice(at, i)); at = i + 1 }
  }
  out.push(text.slice(at))
  return out.map((d) => d.trim()).filter(Boolean)
}

function declarations(style: CSSStyleDeclaration, dropped: Dropped) {
  const out: string[] = []
  for (const decl of split(style.cssText)) {
    const colon = decl.indexOf(':')
    if (colon < 1) continue
    const prop = decl.slice(0, colon).trim()
    const value = decl.slice(colon + 1).trim()
    if (BANNED_PROP.test(prop)) { dropped.add(prop); continue }
    // Text kept as written, escapes included, cannot be checked for a url hidden in it: none is kept.
    // That is a custom property and anything that holds a var(), which the browser leaves unread.
    const raw = prop.startsWith('--') || /\bvar\(/i.test(value)
    if ((raw && /\\/.test(value)) || (prop.startsWith('--') && /[a-z]+:\/\/|(^|[\s"'(,])\/\//i.test(value)) || /javascript:|vbscript:/i.test(value) || !urlsOk(value)) {
      dropped.add(`${prop}: ${short(value)}`)
      continue
    }
    out.push(`${prop}:${value}`)
  }
  return out.join(';')
}

function ruleText(rule: CSSRule, dropped: Dropped): string {
  const head = () => rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()
  const inner = (list: CSSRuleList) => [...list].map((r) => ruleText(r, dropped)).filter(Boolean).join('')
  if (rule instanceof CSSStyleRule) {
    const body = declarations(rule.style, dropped)
    const nested = inner(rule.cssRules)
    return body || nested ? `${rule.selectorText}{${body}${body && nested ? ';' : ''}${nested}}` : ''
  }
  if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule) return `${head()}{${inner(rule.cssRules)}}`
  if (typeof CSSContainerRule !== 'undefined' && rule instanceof CSSContainerRule) return `${head()}{${inner(rule.cssRules)}}`
  if (typeof CSSLayerBlockRule !== 'undefined' && rule instanceof CSSLayerBlockRule) return `${head()}{${inner(rule.cssRules)}}`
  if (rule instanceof CSSFontFaceRule) {
    const src = rule.style.getPropertyValue('src')
    if (!/url\(/i.test(src) || (urlsOk(src) && !/url\(\s*["']?(#|lb:)/i.test(src))) return rule.cssText
    dropped.add('@font-face from outside')
    return ''
  }
  dropped.add(rule.cssText.startsWith('@') ? rule.cssText.split(/[\s{;(]/)[0] : 'rule')
  return ''
}

export function cleanCss(text: string, dropped = new Dropped()): string {
  const sheet = new CSSStyleSheet()
  try { sheet.replaceSync(text.replace(/@import[^;]*;?/gi, () => { dropped.add('@import'); return '' })) } catch { dropped.add('style that could not be read'); return '' }
  // A style element's text is not escaped when it is written out, so no < may be left in it: a string
  // holding </style> would end the element and what follows would become markup.
  return [...sheet.cssRules].map((r) => ruleText(r, dropped)).filter(Boolean).join('\n').replace(/</g, '\\3c ')
}

// The text of a style attribute, which has to be exactly one set of declarations.
function cleanInline(text: string, dropped: Dropped) {
  const sheet = new CSSStyleSheet()
  try { sheet.replaceSync(`x{${text}}`) } catch { return '' }
  if (sheet.cssRules.length !== 1 || !(sheet.cssRules[0] instanceof CSSStyleRule)) { dropped.add('style that could not be read'); return '' }
  return declarations((sheet.cssRules[0] as CSSStyleRule).style, dropped).replace(/</g, '\\3c ')
}

// ---- cleaning ----

type Walk = { doc: Document; dropped: Dropped; used: Set<string>; keep: boolean; next: number; made: string[]; elements: number }

function stamp(w: Walk, from: Element | null, to: Element) {
  const old = w.keep && from?.getAttribute('data-lb')
  if (old && ID_AT.test(old) && !w.used.has(old)) {
    w.used.add(old)
    const n = Number(old.replace(/^\D+/, ''))
    if (/^e/.test(old) && n >= w.next) w.next = n + 1
    to.setAttribute('data-lb', old)
    if (/^e/.test(old)) w.made.push(old)
    return
  }
  const id = `e${w.next++}`
  w.used.add(id)
  to.setAttribute('data-lb', id)
  w.made.push(id)
}

// Whether a plain attribute stays. Attributes of SVG are set here and answer false: their names carry
// a case (viewBox) the allowlist for HTML does not need.
function attrOk(w: Walk, tag: string, svg: boolean, raw: string, value: string, out: Element) {
  const name = raw.toLowerCase()
  if (name.startsWith('on') || name === 'data-lb') return false
  if (name === 'style') {
    const css = cleanInline(value, w.dropped)
    if (css) out.setAttribute('style', css)
    return false
  }
  if (name.startsWith('aria-')) return /^[\w\s.,:;#-]{0,200}$/.test(value)
  if (svg) {
    if (name === 'href' || name === 'xlink:href') {
      if (tag === 'use' ? /^#[\w-]+$/.test(value) : tag === 'image' && (PICTURE.test(value) || LOCAL.test(value))) out.setAttribute('href', value)
      return false
    }
    if (!/^[a-zA-Z][a-zA-Z0-9:-]*$/.test(raw) || /^xmlns:|^xml:base|^src$/i.test(raw)) return false
    if (/javascript:|vbscript:|data:text/i.test(value)) return false
    if (/url\s*\(/i.test(value) && !/^url\(\s*['"]?#[\w-]+['"]?\s*\)(\s+[\w#()., -]+)?$/i.test(value.trim())) return false
    out.setAttribute(raw, value)
    return false
  }
  if (name === 'src' && tag === 'img') return PICTURE.test(value) || LOCAL.test(value)
  if (name === 'type' && tag === 'input') return TYPES.has(value.toLowerCase())
  return GLOBAL.has(name) || !!BY_TAG[tag]?.has(name)
}

function copyAttrs(w: Walk, el: Element, out: Element, tag: string, svg: boolean) {
  for (const a of [...el.attributes]) {
    const name = a.name.toLowerCase()
    if (attrOk(w, tag, svg, a.name, a.value, out)) out.setAttribute(name, a.value)
    else if (name !== 'style' && name !== 'data-lb' && !out.hasAttribute(svg ? a.name : name) && !(svg && name.endsWith('href') && out.hasAttribute('href'))) w.dropped.add(name.startsWith('on') ? name : `${name} on ${tag}`)
  }
  if (tag === 'input' && !out.hasAttribute('type')) out.setAttribute('type', 'text')
  if (tag === 'button') out.setAttribute('type', 'button')
}

function build(w: Walk, from: Node, into: Node) {
  for (const n of [...from.childNodes]) {
    if (n.nodeType === 3) { into.appendChild(w.doc.createTextNode(n.nodeValue ?? '')); continue }
    if (n.nodeType !== 1) continue
    const el = n as Element
    const local = el.localName.toLowerCase()
    const ns = el.namespaceURI
    const svg = ns === SVG_NS
    if (GONE.has(local) || (!svg && ns !== HTML_NS)) {
      // The frame's own charset and policy are written again each time, not something that was left out.
      if (!(local === 'meta' && (el.hasAttribute('charset') || /content-security-policy/i.test(el.getAttribute('http-equiv') ?? '')))) w.dropped.add(local)
      continue
    }
    if (!(svg ? SVG.has(local) : HTML.has(local))) {
      // An element of no use here is dropped and what it holds stays, as plain markup.
      w.dropped.add(local)
      build(w, el, into)
      continue
    }
    if (local === 'html' || local === 'head' || local === 'body') { build(w, el, into); continue }
    if (local === 'input' && /^(hidden|image|file)$/i.test(el.getAttribute('type') ?? '')) { w.dropped.add(`input ${el.getAttribute('type')}`); continue }
    w.elements++
    if (w.elements > LIMITS.elements) throw new Error(`This document has more than ${LIMITS.elements} elements. Draw it in parts: one frame for each screen.`)
    const out = svg ? w.doc.createElementNS(SVG_NS, CASE[local] ?? local) : w.doc.createElement(local)
    copyAttrs(w, el, out, local, svg)
    if (local === 'style') {
      const css = cleanCss(el.textContent ?? '', w.dropped)
      if (css) out.appendChild(w.doc.createTextNode(css))
    } else if (!['br', 'hr', 'img', 'input', 'col', 'wbr'].includes(local)) {
      build(w, el, out)
    }
    stamp(w, el, out)
    into.appendChild(out)
  }
}

function parse(html: string) {
  return new DOMParser().parseFromString(html, 'text/html')
}

function scan(doc: Document) {
  let next = 1
  const used = new Set<string>()
  for (const el of doc.querySelectorAll('[data-lb]')) {
    const id = el.getAttribute('data-lb') ?? ''
    used.add(id)
    if (/^e\d+$/.test(id)) next = Math.max(next, Number(id.slice(1)) + 1)
  }
  return { next, used }
}

// A whole document, as an agent or the person wrote it or as it was stored. With keep, the stamps it
// carries are kept when they are in order; without, every element gets a new one.
function pass(html: string, next: number, keep: boolean): Cleaned {
  if (html.length > LIMITS.bytes * 2) throw new Error(`This document is ${Math.round(html.length / 1024)} KB; a frame holds ${LIMITS.bytes / 1024} KB at most. Draw it in parts.`)
  const src = parse(html)
  const doc = document.implementation.createHTMLDocument('')
  const w: Walk = { doc, dropped: new Dropped(), used: new Set(), keep, next, made: [], elements: 0 }
  if (keep) w.next = Math.max(next, scan(src).next)
  // The head's styles go first, in the order they were written, then the body.
  const head = doc.head
  head.replaceChildren()
  const meta = doc.createElement('meta')
  meta.setAttribute('charset', 'utf-8')
  const policy = doc.createElement('meta')
  policy.setAttribute('http-equiv', 'Content-Security-Policy')
  policy.setAttribute('content', POLICY)
  head.append(meta, policy)
  head.setAttribute('data-lb', 'h0')
  const inHead = doc.createElement('div')
  build(w, src.head, inHead)
  for (const c of [...inHead.childNodes]) head.appendChild(c)
  doc.body.replaceChildren()
  doc.body.setAttribute('data-lb', 'e0')
  copyAttrs(w, src.body, doc.body, 'body', false)
  doc.body.setAttribute('data-lb', 'e0')
  const lang = src.documentElement.getAttribute('lang')
  if (lang && /^[a-zA-Z-]{2,12}$/.test(lang)) doc.documentElement.setAttribute('lang', lang)
  const root = src.documentElement.getAttribute('style')
  if (root) { const css = cleanInline(root, w.dropped); if (css) doc.documentElement.setAttribute('style', css) }
  build(w, src.body, doc.body)
  const out = `<!DOCTYPE html>${doc.documentElement.outerHTML}`
  if (out.length > LIMITS.bytes) throw new Error(`This document is ${Math.round(out.length / 1024)} KB once cleaned; a frame holds ${LIMITS.bytes / 1024} KB at most. Draw it in parts.`)
  return { html: out, dropped: w.dropped.list(), next: w.next, elements: w.elements, bytes: out.length }
}

export function clean(html: string, next = 1, keep = false): Cleaned {
  // What is stored is what the parser makes of its own output, so that the frame shows the tree that
  // was checked: markup that moves when it is read again (a link inside a table) is settled first.
  let got = pass(html, next, keep)
  const dropped = new Set(got.dropped)
  for (let i = 0; i < 4; i++) {
    const again = pass(got.html, got.next, true)
    again.dropped.forEach((d) => dropped.add(d))
    if (again.html === got.html) return { ...got, dropped: [...dropped].slice(0, 40) }
    got = again
  }
  throw new Error('This document could not be made safe to show, so it was not drawn. Write it in plainer markup.')
}

// A piece of markup to put into a document. Its stamps are kept only where they are free in `into`,
// which is how an undone removal gets its elements back under the names they had.
function fragment(html: string, into: Document, next: number) {
  const { used } = scan(into)
  const t = parse('').createElement('template')
  t.innerHTML = html
  const doc = document.implementation.createHTMLDocument('')
  const w: Walk = { doc, dropped: new Dropped(), used, keep: true, next: Math.max(next, scan(into).next), made: [], elements: 0 }
  const holder = doc.createElement('div')
  build(w, t.content, holder)
  return { nodes: [...holder.childNodes], dropped: w.dropped.list(), next: w.next, made: w.made, elements: w.elements }
}

// ---- steps ----

export type Applied = { html: string; inverse: Step[]; made: string[]; dropped: string[]; next: number; elements: number; bytes: number }

const find = (doc: Document, id: string) => doc.querySelector(`[data-lb="${id}"]`)
const idOf = (el: Element | null) => el?.getAttribute('data-lb') ?? ''
const kebab = (p: string) => (p.startsWith('--') ? p : p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))

// A short signature of a part of a document, for an undo to see that nobody changed it since.
export function sig(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36)
}
export const CHANGED = 'Not undone: someone changed it since, and their work stays.'
// An undo of a structural step sets back what a part holds, or takes it out: it is checked against the
// part as the step left it, its contents or, for what is taken out, the whole of it.
const guarded = (s: Step) => s.do === 'inner' || s.do === 'add' || s.do === 'remove'
const part = (s: Step, el: Element) => (s.do === 'remove' ? el.outerHTML : el.innerHTML)

// What an element holds, as a step that sets it back. Used where taking something out would leave two
// pieces of text side by side, which the parser reads as one and so shifts the numbers of what follows.
const inner = (el: Element): Step => ({ do: 'inner', el: idOf(el), html: el.innerHTML })

// Takes an element out together with the blank text before it, so the text on either side is not
// joined, and returns the step that puts both back where they were.
function lift(el: Element): Step {
  const parent = el.parentNode as Element
  const before = el.previousSibling
  const blank = before?.nodeType === 3 && !(before.nodeValue ?? '').trim() ? before : null
  const beyond = blank ? blank.previousSibling : before
  const after = el.nextSibling
  if (beyond?.nodeType === 3 && after?.nodeType === 3) { const back = inner(parent); el.remove(); return back }
  const n = [...parent.childNodes].indexOf((blank ?? el) as ChildNode)
  const html = (blank?.nodeValue ?? '') + el.outerHTML
  blank?.remove()
  el.remove()
  return { do: 'add', el: idOf(parent), n, html }
}

function insert(target: Element, nodes: Node[], at: string, n?: number) {
  if (n !== undefined) {
    for (const [i, node] of nodes.entries()) target.insertBefore(node, target.childNodes[n + i] ?? null)
    return
  }
  const parent = at === 'before' || at === 'after' ? target.parentElement : target
  if (!parent) throw new Error('Nothing can go before or after the page itself. Use at end or start.')
  if (at === 'before') for (const node of nodes) parent.insertBefore(node, target)
  else if (at === 'after') { const ref = target.nextSibling; for (const node of nodes) parent.insertBefore(node, ref) }
  else if (at === 'start') { const first = parent.firstChild; for (const node of nodes) parent.insertBefore(node, first) }
  else for (const node of nodes) parent.appendChild(node)
}

export function apply(html: string, steps: Step[], next: number): Applied {
  const doc = parse(html)
  const scanned = scan(doc)
  let counter = Math.max(next, scanned.next)
  // What undoes each step, kept by step so that the last is undone first.
  const groups: Step[][] = []
  const made: string[] = []
  const dropped: string[] = []
  // An undo goes through only where nothing has changed since, all of it checked before any of it.
  for (const s of steps) {
    if (s.if === undefined) continue
    const el = find(doc, s.el!)
    if (!el || sig(part(s, el as Element)) !== s.if) throw new Error(CHANGED)
  }
  steps.forEach((s, i) => {
    const at = `Step ${i + 1} (${s.do})`
    const fail = (what: string) => { throw new Error(`${at}: ${what}`) }
    if (s.do === 'frame' || s.do === 'drop') fail('is about the whole frame and is not done in its document')
    const el = find(doc, s.el!)
    if (!el) fail(`there is no element ${s.el} in this frame any more. It may have been removed; look again with canvas_look.`)
    const target = el as Element
    if (s.do === 'text') {
      if (target.children.length) fail(`${s.el} holds other elements, so its text cannot be replaced. Change one of them, or use replace.`)
      groups.push([{ do: 'text', el: s.el, text: target.textContent ?? '' }])
      target.textContent = s.text ?? ''
    } else if (s.do === 'style') {
      const back: Record<string, string> = {}
      for (const [k, v] of Object.entries(s.set ?? {})) {
        const prop = kebab(k.trim())
        if (!/^(--)?[a-z][a-z0-9-]*$/i.test(prop)) fail(`"${k}" is not a style property`)
        back[prop] = (target as HTMLElement).style.getPropertyValue(prop)
        if (v.trim()) (target as HTMLElement).style.setProperty(prop, v)
        else (target as HTMLElement).style.removeProperty(prop)
      }
      groups.push([{ do: 'style', el: s.el, set: back }])
    } else if (s.do === 'attr') {
      const back: Record<string, string> = {}
      for (const [k, v] of Object.entries(s.set ?? {})) {
        const name = k.trim().toLowerCase()
        if (!/^[a-z][a-z0-9:-]*$/.test(name)) fail(`"${k}" is not an attribute name`)
        if (name === 'style') fail('style is changed with the step style')
        if (name === 'data-lb') fail('data-lb is the frame\'s own and cannot be changed')
        back[name] = target.hasAttribute(name) ? target.getAttribute(name) || name : ''
        if (v === '') target.removeAttribute(name)
        else target.setAttribute(name, v)
      }
      groups.push([{ do: 'attr', el: s.el, set: back }])
    } else if (s.do === 'inner') {
      groups.push([inner(target)])
      target.replaceChildren()
      const f = fragment(s.html ?? '', doc, counter)
      counter = f.next
      for (const n of f.nodes) target.appendChild(n)
    } else if (s.do === 'add' || s.do === 'replace') {
      const f = fragment(s.html ?? '', doc, counter)
      counter = f.next
      dropped.push(...f.dropped)
      // Blank text at either end of what is added is only how it was written, except where an undo
      // puts back exactly what was there.
      const blank = (n: Node) => n.nodeType === 3 && !(n.nodeValue ?? '').trim()
      while (s.n === undefined && f.nodes.length && blank(f.nodes[0])) f.nodes.shift()
      while (s.n === undefined && f.nodes.length && blank(f.nodes[f.nodes.length - 1])) f.nodes.pop()
      const roots = f.nodes.filter((n) => n.nodeType === 1) as Element[]
      if (s.do === 'add') {
        if (s.el === 'h0' && roots.some((r) => r.localName !== 'style')) fail('only style elements go into the head (h0)')
        const parent = s.at === 'before' || s.at === 'after' ? target.parentElement : target
        const back = s.n === undefined && f.nodes.some((n) => n.nodeType !== 1) && parent ? inner(parent) : null
        insert(target, f.nodes, s.at ?? 'end', s.n)
        groups.push(back ? [back] : roots.map((r) => ({ do: 'remove' as const, el: idOf(r), exact: true })))
      } else {
        if (target === doc.body || target === doc.head) fail('the page itself cannot be replaced; replace what is inside it')
        const back = inner(target.parentNode as Element)
        insert(target, f.nodes, 'before')
        target.remove()
        groups.push([back])
      }
      made.push(...f.made)
    } else if (s.do === 'move') {
      const to = find(doc, s.to!)
      if (!to) fail(`there is no element ${s.to} to move it to`)
      if (target === doc.body || target === doc.head) fail('the page itself cannot be moved')
      if (target === to || target.contains(to)) fail(`${s.el} cannot go into itself`)
      const from = target.parentNode as Element
      const back = [inner(from)]
      insert(to as Element, [target], s.at ?? 'end', s.n)
      const into = target.parentNode as Element
      if (into !== from) back.push(inner(into))
      groups.push(back)
    } else if (s.do === 'copy') {
      if (target === doc.body || target === doc.head) fail('the page itself cannot be copied')
      const f = fragment(target.outerHTML.replace(/ data-lb="[a-z]\d+"/g, ''), doc, counter)
      counter = f.next
      insert(target, f.nodes, 'after')
      groups.push((f.nodes.filter((n) => n.nodeType === 1) as Element[]).map((r) => ({ do: 'remove' as const, el: idOf(r) })))
      made.push(...f.made)
    } else if (s.do === 'remove') {
      if (target === doc.body || target === doc.head) fail('the page itself cannot be removed')
      if (s.exact) { groups.push([inner(target.parentNode as Element)]); target.remove() } else groups.push([lift(target)])
    }
  })
  const out = clean(`<!DOCTYPE html>${doc.documentElement.outerHTML}`, counter, true)
  const back = parse(out.html)
  const inverse = groups.reverse().flat().map((s) => {
    const el = guarded(s) ? find(back, s.el!) : null
    return el ? { ...s, if: sig(part(s, el as Element)) } : s
  })
  return { html: out.html, inverse, made: made.filter((id) => !!find(back, id)), dropped: [...dropped, ...out.dropped], next: out.next, elements: out.elements, bytes: out.bytes }
}

// ---- reading ----

// The words an element carries itself, not those of what is inside it.
const own = (el: Element) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue ?? '').join(' ')

export function outline(doc: Document, from?: string, max = LIMITS.outline): string {
  const lines: string[] = []
  let more = 0
  const walk = (el: Element, depth: number) => {
    const id = idOf(el)
    if (id && el.localName !== 'style' && el.localName !== 'head') {
      if (lines.length >= max) { more++ } else {
        const r = el.getBoundingClientRect()
        const kind = el.localName === 'input' ? `input ${el.getAttribute('type') ?? 'text'}` : el.localName
        const text = el.localName === 'img' ? el.getAttribute('alt') ?? '' : el.localName === 'input' ? el.getAttribute('value') ?? el.getAttribute('placeholder') ?? '' : own(el)
        lines.push(outlineLine(id, kind, r.width, r.height, text, depth))
      }
    }
    if (el.localName === 'svg' || el.localName === 'head') return
    for (const c of el.children) walk(c, id ? depth + 1 : depth)
  }
  const root = from ? find(doc, from) : doc.body
  if (!root) throw new Error(`There is no element ${from} in this frame.`)
  walk(root, 0)
  if (more) lines.push(`… ${more} more elements. Ask for one of them with at to see inside it.`)
  return lines.join('\n')
}

// What the person pointed at, described for an agent.
export function pointed(doc: Document, id: string) {
  const el = find(doc, id)
  if (!el) return null
  return { tag: el.localName, text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) }
}

// What is cut off or crowded in the frame as it was drawn. Run where the document has a layout.
export function problems(doc: Document, width: number, height: number): string[] {
  const out: string[] = []
  const els = [...doc.body.querySelectorAll('[data-lb]')].filter((e) => {
    const r = e.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && !['style', 'g', 'path', 'defs', 'tspan'].includes(e.localName) && getComputedStyle(e).visibility !== 'hidden'
  })
  const name = (e: Element) => `${idOf(e)} ${e.localName}${own(e).trim() ? ` "${own(e).trim().replace(/\s+/g, ' ').slice(0, 30)}"` : ''}`
  const past = els.filter((e) => { const r = e.getBoundingClientRect(); return r.right > width + 1 || r.bottom > height + 1 || r.left < -1 || r.top < -1 })
  const outer = past.filter((e) => !past.some((p) => p !== e && p.contains(e)))
  for (const e of outer.slice(0, 5)) {
    const r = e.getBoundingClientRect()
    const by = [r.right > width + 1 && `${Math.round(r.right - width)} px past the right edge`, r.bottom > height + 1 && `${Math.round(r.bottom - height)} px past the bottom`, r.left < -1 && `${Math.round(-r.left)} px past the left edge`, r.top < -1 && `${Math.round(-r.top)} px past the top`].filter(Boolean)
    out.push(`Cut off: ${name(e)} runs ${by.join(' and ')}.`)
  }
  const texts = els.filter((e) => own(e).trim().length > 1).slice(0, 400)
  let found = 0
  for (let i = 0; i < texts.length && found < 5; i++) {
    for (let j = i + 1; j < texts.length && found < 5; j++) {
      const a = texts[i], b = texts[j]
      if (a.contains(b) || b.contains(a)) continue
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect()
      if (Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left) > 4 && Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top) > 4) { out.push(`Overlap: ${name(a)} and ${name(b)}.`); found++ }
    }
  }
  const clipped = texts.filter((e) => { const cs = getComputedStyle(e); return /(hidden|clip)/.test(cs.overflow + cs.overflowX + cs.overflowY) && cs.textOverflow !== 'ellipsis' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2) })
  for (const e of clipped.slice(0, 3)) out.push(`Text cut by its box: ${name(e)}.`)
  const small = texts.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 11)
  if (small.length) out.push(`Small text, under 11 px: ${small.slice(0, 3).map(name).join(', ')}.`)
  return out
}

// The part a person or an agent can say about one element's looks, read from the browser.
export function looks(doc: Document, id: string) {
  const el = find(doc, id)
  if (!el) return null
  const cs = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), font: cs.fontSize, weight: cs.fontWeight, colour: cs.color, ground: cs.backgroundColor, padding: cs.padding, margin: cs.margin, gap: cs.gap, radius: cs.borderRadius, align: cs.textAlign, line: cs.lineHeight, display: cs.display }
}

// A frame as an SVG file. One that is a single <svg> is saved as that drawing; any other goes inside a
// foreignObject, which only browsers show.
export function svg(html: string, width: number, height: number): string {
  const doc = parse(html)
  const only = [...doc.body.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && (n.nodeValue ?? '').trim()))
  const xml = new XMLSerializer()
  if (only.length === 1 && only[0].nodeType === 1 && (only[0] as Element).localName === 'svg') {
    const el = only[0] as Element
    if (!el.getAttribute('viewBox')) el.setAttribute('viewBox', `0 0 ${width} ${height}`)
    el.setAttribute('width', String(width))
    el.setAttribute('height', String(height))
    if (!el.getAttribute('xmlns')) el.setAttribute('xmlns', SVG_NS)
    return `<?xml version="1.0" encoding="UTF-8"?>\n${xml.serializeToString(el)}`
  }
  const wrap = doc.createElement('div')
  wrap.setAttribute('xmlns', HTML_NS)
  const style = `width:${width}px;height:${height}px;overflow:hidden;${doc.body.getAttribute('style') ?? ''}`
  wrap.setAttribute('style', style)
  if (doc.body.className) wrap.setAttribute('class', doc.body.className)
  for (const s of doc.head.querySelectorAll('style')) wrap.appendChild(s.cloneNode(true))
  for (const n of [...doc.body.childNodes]) wrap.appendChild(n.cloneNode(true))
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="${SVG_NS}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}">${xml.serializeToString(wrap)}</foreignObject></svg>`
}
