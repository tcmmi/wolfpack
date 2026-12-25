// The parts the phone's page shares with the window, messages and their pictures, ask the main
// process for what they show, through window.lb. A phone has no main process. This stands in for
// it: the few questions that make sense on a phone are answered by the page itself (pc.ts), the
// rest get nothing. It has to be there before any of those parts is loaded, so main.tsx imports
// this file first.

type Answer = (...args: any[]) => unknown
const answers: Record<string, Answer> = {}
export const answer = (channel: string, fn: Answer) => { answers[channel] = fn }

// A page that came over plain http has no clipboard to write to. A text field that is selected
// can still be copied, as long as a tap asked for it.
export function copy(text: string): boolean {
  const field = document.createElement('textarea')
  field.value = text
  // Not typed into, so no keyboard comes up, and large enough that an iPhone does not zoom in on it.
  field.readOnly = true
  field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px'
  document.body.append(field)
  field.select()
  field.setSelectionRange(0, text.length)
  let done = false
  try { done = document.execCommand('copy') } catch {}
  field.remove()
  return done
}

if (typeof window !== 'undefined') {
  window.lb = { call: async (channel, ...args) => (Object.hasOwn(answers, channel) ? answers[channel](...args) : null), on: () => () => {} }
  if (!navigator.clipboard) {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => (copy(text) ? Promise.resolve() : Promise.reject(new Error('Not copied'))) } })
  }
}
