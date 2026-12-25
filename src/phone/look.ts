import { codeColours, wellOf } from '../lib/codecolors'
import { THEMES, tokens, type Mode } from '../lib/themes'

// The phone wears Wolfpack's own look, night or day as the phone itself is set. The colours come
// from the same place the window takes them from (src/lib/themes.ts), so the two cannot drift
// apart; src/phone.css holds only what is drawn before this has run.

// Every colour of the look for a mode, as the properties the style sheet reads.
export function colours(mode: Mode): Record<string, string> {
  const theme = THEMES[0]
  const set = tokens(theme, mode, 'balanced')
  return { ...set, ...codeColours({ accent: set['--accent'], block: set['--block'], glyphs: [1, 2, 3, 4].map((i) => set[`--glyph-${i}`]), well: wellOf(theme, mode), mode }) }
}

// Puts the look on, and changes it when the phone goes from day to night while the page is open.
export function wear() {
  const day = matchMedia('(prefers-color-scheme: light)')
  const paint = () => {
    const root = document.documentElement
    const mode: Mode = day.matches ? 'light' : 'dark'
    for (const [name, value] of Object.entries(colours(mode))) root.style.setProperty(name, value)
    root.dataset.theme = mode
  }
  paint()
  day.addEventListener('change', paint)
}

// Keeps the page inside what can be seen. An iPhone does not make the page smaller when its
// keyboard comes up: only the visual viewport shrinks, and may slide down the page. The style sheet
// sizes the app from these two numbers, so the message box always stands on the keyboard.
export function fit() {
  const view = window.visualViewport
  if (!view) return
  const root = document.documentElement
  const place = () => {
    // Pinching in makes the visual viewport smaller too, and that is no reason to lay anything out anew.
    if (Math.abs(view.scale - 1) > 0.01) return
    root.style.setProperty('--tall', `${view.height}px`)
    root.style.setProperty('--down', `${view.offsetTop}px`)
    // With the keyboard up there is no home indicator to keep clear of.
    root.classList.toggle('typing', window.innerHeight - view.height > 120)
  }
  place()
  view.addEventListener('resize', place)
  view.addEventListener('scroll', place)
}
