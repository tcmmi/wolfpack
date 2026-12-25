// The app's own hint for anything that has a title. The system's tooltip never shows: a title
// moves to data-tip the moment it is set, and an empty title stays behind, so that React can still
// change or remove it and that is seen here. What a screen reader is told stays the same: a
// control with no name of its own is named by its hint (aria-label), any other is described by it
// (aria-description), as the title did. The hint shows after a moment of pointing, or at once when
// the keyboard reaches the control. Esc, a press, a scroll or leaving puts it away, and the
// pointer may move onto it without it going.

export type Box = { x: number; y: number; w: number; h: number }
const GAP = 8
const EDGE = 8

// Where a hint of this size goes for this anchor: under it where there is room, else above it,
// centred on it, and always inside the window.
export function placeTip(a: Box, tip: { w: number; h: number }, view: { w: number; h: number }) {
  const below = a.y + a.h + GAP + tip.h <= view.h - EDGE
  const above = a.y - GAP - tip.h >= EDGE
  const side: 'below' | 'above' = below || !above ? 'below' : 'above'
  const want = side === 'below' ? a.y + a.h + GAP : a.y - GAP - tip.h
  const y = Math.max(EDGE, Math.min(want, view.h - EDGE - tip.h))
  const x = Math.max(EDGE, Math.min(a.x + a.w / 2 - tip.w / 2, view.w - EDGE - tip.w))
  return { x: Math.round(x), y: Math.round(y), side }
}

// Which aria attribute the hint put on the element, so it is only ever taken back from there.
const OWN = 'data-tip-own'
// Titles that are names, not hints: a frame's title is what a screen reader calls it.
const KEEP = 'iframe, webview, object, embed'

const named = (el: Element) =>
  el.hasAttribute('aria-labelledby') || (el.hasAttribute('aria-label') && el.getAttribute(OWN) !== 'label') ||
  !!(el.textContent ?? '').trim() || !!el.querySelector('img[alt]:not([alt=""]), [aria-label]')

function take(el: Element) {
  const text = el.getAttribute('title')
  if (!text || el.matches(KEEP)) return
  el.setAttribute('data-tip', text)
  el.setAttribute('title', '')
  const own = el.getAttribute(OWN)
  if (own === 'label' || (!own && !named(el))) { el.setAttribute('aria-label', text); el.setAttribute(OWN, 'label') }
  else if (own === 'description' || !el.hasAttribute('aria-description')) { el.setAttribute('aria-description', text); el.setAttribute(OWN, 'description') }
}

// React took the title away: so does the hint, and what it put on the element.
function drop(el: Element) {
  el.removeAttribute('data-tip')
  const own = el.getAttribute(OWN)
  if (own === 'label') el.removeAttribute('aria-label')
  if (own === 'description') el.removeAttribute('aria-description')
  el.removeAttribute(OWN)
}

export function watchTips() {
  let tip: HTMLDivElement | null = null
  let anchor: Element | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let leaving: ReturnType<typeof setTimeout> | undefined
  // Pressed: no hint again until the pointer has left that control.
  let pressed: Element | null = null
  // One hint just went: the next comes at once, as the pointer moves along a row of buttons.
  let warm = 0

  const make = () => {
    const el = document.createElement('div')
    el.className = 'tip'
    el.id = 'lb-tip'
    el.setAttribute('role', 'tooltip')
    el.hidden = true
    el.addEventListener('pointerenter', () => clearTimeout(leaving))
    el.addEventListener('pointerleave', () => later())
    document.body.append(el)
    return el
  }
  const place = () => {
    if (!tip || !anchor) return
    const r = anchor.getBoundingClientRect()
    const p = placeTip({ x: r.left, y: r.top, w: r.width, h: r.height }, { w: tip.offsetWidth, h: tip.offsetHeight }, { w: innerWidth, h: innerHeight })
    tip.style.left = `${p.x}px`
    tip.style.top = `${p.y}px`
    tip.dataset.side = p.side
  }
  const show = (el: Element) => {
    const text = el.getAttribute('data-tip')
    if (!text || !el.isConnected) return
    tip ??= make()
    tip.textContent = text
    anchor = el
    tip.hidden = false
    place()
  }
  const hide = () => {
    clearTimeout(timer)
    clearTimeout(leaving)
    if (tip && !tip.hidden) { tip.hidden = true; warm = performance.now() + 400 }
    anchor = null
  }
  const later = () => { clearTimeout(leaving); leaving = setTimeout(hide, 120) }
  const soon = (el: Element) => {
    clearTimeout(timer)
    clearTimeout(leaving)
    if (el === anchor) return
    const now = performance.now() < warm || (tip && !tip.hidden)
    timer = setTimeout(() => show(el), now ? 0 : 550)
  }

  // Every title there is, and every one that comes.
  const all = (root: ParentNode) => root.querySelectorAll('[title]').forEach(take)
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') {
        const el = r.target as Element
        const t = el.getAttribute('title')
        if (t === null) { if (el.hasAttribute('data-tip')) drop(el) }
        else if (t) take(el)
        if (el === anchor && !el.getAttribute('data-tip')) hide()
        else if (el === anchor && tip) { tip.textContent = el.getAttribute('data-tip'); place() }
      } else {
        for (const n of r.addedNodes) if (n instanceof Element) { if (n.hasAttribute('title')) take(n); all(n) }
        if (anchor && !anchor.isConnected) hide()
      }
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] })
  all(document.body)

  addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return
    const at = e.target instanceof Element ? e.target : null
    if (at && tip?.contains(at)) { clearTimeout(leaving); return }
    const el = at?.closest('[data-tip]') ?? null
    if (pressed && el !== pressed) pressed = null
    if (!el || el === pressed) { clearTimeout(timer); if (anchor) later(); return }
    soon(el)
  }, true)
  addEventListener('pointerout', (e) => { if (!e.relatedTarget) { clearTimeout(timer); later() } }, true)
  addEventListener('pointerdown', (e) => { pressed = e.target instanceof Element ? e.target.closest('[data-tip]') : null; hide() }, true)
  // The keyboard gets the hint at once, and keeps it while it stays.
  addEventListener('focusin', (e) => {
    const el = e.target instanceof Element ? e.target : null
    if (!el?.matches(':focus-visible')) return
    const at = el.closest('[data-tip]')
    if (at) { clearTimeout(timer); show(at) }
  }, true)
  addEventListener('focusout', (e) => { if (anchor && e.target instanceof Element && anchor.contains(e.target)) hide() }, true)
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && tip && !tip.hidden) hide() }, true)
  addEventListener('scroll', () => { if (anchor) hide() }, true)
  addEventListener('wheel', () => { if (anchor) hide() }, { capture: true, passive: true })
  addEventListener('blur', hide)
  addEventListener('resize', hide)
}
