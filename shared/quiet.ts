// How long, in the words of the live line. Only times the app measured go in; nothing is guessed.
export const spell = (ms: number) => (ms < 60e3 ? `${Math.max(0, Math.floor(ms / 1000))} s` : `${Math.round(ms / 60e3)} min`)

// "working 14 min, last output 6 min ago", once the last word is more than a minute old; before
// that the clock beside the turn says enough, so this gives ''.
export function heardLine(started: number, heard: number | undefined, now: number) {
  if (heard === undefined || now - heard < 60e3) return ''
  return `working ${spell(now - started)}, last output ${spell(now - heard)} ago`
}
