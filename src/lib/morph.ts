// Brings the document in a frame to a new one by the stamps its elements carry, so what did not
// change stays as it is: nothing flickers, the selection holds, and what is new can fade in. The new
// document is only parsed (never run), and the element being typed in is left alone.
const stamp = (n: Node) => (n.nodeType === 1 ? (n as Element).getAttribute('data-lb') : null)

function attrs(from: Element, to: Element) {
  for (const a of [...to.attributes]) if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value)
  for (const a of [...from.attributes]) if (!to.hasAttribute(a.name)) from.removeAttribute(a.name)
}

function sync(live: Document, from: Element, to: Element, keep: Element | null, fresh: Element[]) {
  if (from !== keep) attrs(from, to)
  if (from === keep) return
  const old = [...from.childNodes]
  const byStamp = new Map<string, Element>()
  for (const n of old) { const s = stamp(n); if (s) byStamp.set(s, n as Element) }
  let at = 0
  const kept = new Set<Node>()
  for (const next of [...to.childNodes]) {
    const s = stamp(next)
    let node: Node | undefined
    if (s) {
      const twin = byStamp.get(s)
      if (twin && twin.localName === (next as Element).localName) { sync(live, twin, next as Element, keep, fresh); node = twin }
      else { node = live.importNode(next, true); fresh.push(node as Element) }
    } else if (next.nodeType === 3 || next.nodeType === 1) {
      const here = from.childNodes[at]
      if (next.nodeType === 3 && here?.nodeType === 3 && !kept.has(here)) { if (here.nodeValue !== next.nodeValue) here.nodeValue = next.nodeValue; node = here } else node = live.importNode(next, true)
    }
    if (!node) continue
    kept.add(node)
    if (from.childNodes[at] !== node) from.insertBefore(node, from.childNodes[at] ?? null)
    at++
  }
  for (const n of [...from.childNodes]) if (!kept.has(n)) n.remove()
}

export function morph(live: Document, html: string, keep: Element | null = null, show = true) {
  const next = new DOMParser().parseFromString(html, 'text/html')
  const fresh: Element[] = []
  sync(live, live.head, next.head, keep, fresh)
  sync(live, live.body, next.body, keep, fresh)
  if (show) for (const el of fresh) el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' })
  return fresh.length
}
