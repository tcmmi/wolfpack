import assert from 'node:assert/strict'
import { test } from 'node:test'

// WCAG 1.4.11: the edge of a field with no label of its own reaches 3 to 1 on every surface, in every
// named theme and both modes. The edge is the ink at controlEdge() percent over the surface.
test('themes: the edge of a control reaches 3:1 on every surface', async () => {
  const { THEMES, controlEdge, tokens } = await import('../src/lib/themes')
  const { contrast, grounds, hexOf, over } = await import('../src/lib/custom')
  for (const t of THEMES) for (const mode of ['dark', 'light'] as const) {
    const n = controlEdge(t, mode)
    const ink = t[mode].text ?? (mode === 'dark' ? hexOf(0.96, t.chroma * 0.6, t.hue) : hexOf(0.25, t.chroma * 2.4, t.hue))
    const { sheet, ground } = grounds(t.hue, t.chroma, mode)
    assert.ok(n >= 30 && n < 70, `${t.id} ${mode} ${n}`)
    for (const g of [sheet, ground]) assert.ok(contrast(over(ink, g, n / 100), g) >= 3, `${t.id} ${mode} on ${g}`)
    assert.match(tokens(t, mode)['--control'], new RegExp(`${n}%`))
  }
})
