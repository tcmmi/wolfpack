// The capitals of the drawn name, continued: the letters WOLFPACK has not got, built the same way.
// 72 high, stems 17 wide, bars 15 thick, square counters, the ends of arms cut at 15 degrees and
// every other edge at a multiple of it. Only the pictures of the GitHub page are lettered with them.

// Each letter: its outline, its width, and what stands at its left and right side: a stem (s), a
// slope (d) or the open ends of arms (o), which decides how close the next one comes.
const L = {
  A: ['M0 72L19.29 0L36.89 0L56.18 72L38.58 72L28.09 32.84L17.6 72Z', 56.18, 'd', 'd'],
  B: ['M0 0L55 0L46.7 31L58.4 72L0 72ZM17 14L17 29L34.6 29L38.6 14ZM17 43L17 58L38.8 58L34.8 43Z', 58.4, 's', 's'],
  C: ['M0 0L53 0L48.98 15L17 15L17 57L53 57L48.98 72L0 72Z', 53, 's', 'o'],
  D: ['M0 0L44 0L58 14L58 58L44 72L0 72ZM17 15L17 57L37.5 57L41 53.5L41 18.5L37.5 15Z', 58, 's', 's'],
  E: ['M0 0L49 0L44.98 15L17 15L17 28.5L43 28.5L39.25 42.5L17 42.5L17 57L49 57L44.98 72L0 72Z', 49, 's', 'o'],
  F: ['M0 0L49 0L44.98 15L17 15L17 30L42.5 30L38.75 44L17 44L17 72L0 72Z', 49, 's', 'o'],
  G: ['M0 0L57 0L52.98 15L17 15L17 57L40 57L40 46L30 46L33.75 32L57 32L57 72L0 72Z', 57, 's', 's'],
  H: ['M0 0L17 0L17 28.5L40 28.5L40 0L57 0L57 72L40 72L40 43.5L17 43.5L17 72L0 72Z', 57, 's', 's'],
  I: ['M0 0L17 0L17 72L0 72Z', 17, 's', 's'],
  K: ['M0 0L17 0L17 28.35L33.37 0L53 0L33.47 33.83L55.5 72L35.87 72L17 39.32L17 72L0 72Z', 55.5, 's', 'd'],
  L: ['M0 0L17 0L17 57L47 57L42.98 72L0 72Z', 47, 's', 'o'],
  M: ['M0 72L0 0L18.4 0L38 33.95L57.6 0L76 0L76 72L59 72L59 31.6L43.4 58.6L32.6 58.6L17 31.6L17 72Z', 76, 's', 's'],
  N: ['M0 72L0 0L18.4 0L43 42.6L43 0L60 0L60 72L41.6 72L17 29.4L17 72Z', 60, 's', 's'],
  O: ['M0 0L58 0L58 72L0 72ZM17 15L17 57L41 57L41 15Z', 58, 's', 's'],
  P: ['M0 0L58 0L45.14 48L17 48L17 72L0 72ZM17 15L17 34L31.29 34L36.38 15Z', 58, 's', 'd'],
  R: ['M0 0L58 0L46.75 42L42.5 44.6L58.3 72L38.68 72L24.8 48L17 48L17 72L0 72ZM17 15L17 34L31.29 34L36.38 15Z', 58.3, 's', 'd'],
  S: ['M0 0L52 0L47.98 15L17 15L17 28.5L52 28.5L52 72L0 72L4.02 57L35 57L35 43.5L0 43.5Z', 52, 's', 's'],
  T: ['M4.02 0L53 0L48.98 15L35 15L35 72L18 72L18 15L0 15Z', 53, 'o', 'o'],
  U: ['M0 0L17 0L17 57L40 57L40 0L57 0L57 72L0 72Z', 57, 's', 's'],
  V: ['M0 0L17.6 0L28.09 39.16L38.58 0L56.18 0L36.89 72L19.29 72Z', 56.18, 'd', 'd'],
  W: ['M0 0L17.6 0L28.09 39.16L38.58 0L56.18 0L66.68 39.16L77.17 0L94.77 0L75.48 72L57.88 72L47.38 32.84L36.89 72L19.29 72Z', 94.77, 'd', 'd'],
  X: ['M0 0L19.63 0L30.6 19L41.57 0L61.2 0L40.41 36L61.2 72L41.57 72L30.6 53L19.63 72L0 72L20.79 36Z', 61.2, 'd', 'd'],
  Y: ['M0 0L19.63 0L30.6 19L41.57 0L61.2 0L39.1 38.28L39.1 72L22.1 72L22.1 38.28Z', 61.2, 'd', 'd'],
}
const GAP = { ss: 9, sd: 4.6, ds: 4.6, so: 5.5, os: 6, oo: 3, od: 1, do: 1, dd: 2 }
// Pairs that would leave a hole between them.
const PAIR = { PA: -9.5, RT: 1, LT: -9, LY: -10, TA: -11, AT: -11, AW: -10, AY: -12, KY: 0, VE: 2, YO: 1, OV: 2, RO: 5, RE: 5, RS: 5, KE: 3 }

// A line of capitals as one path, with its width.
export function letters(text) {
  let x = 0, d = '', last = ''
  for (const c of text) {
    if (c === ' ') { x += 27; last = ''; continue }
    const [path, width, left, right] = L[c]
    if (last) x += PAIR[last + c] ?? GAP[L[last][3] + left]
    d += path.replace(/([ML])([\d.]+) ([\d.]+)/g, (_, k, a, b) => `${k}${+(x + +a).toFixed(2)} ${b}`)
    x += width
    last = c
  }
  return { d, width: +x.toFixed(2) }
}
