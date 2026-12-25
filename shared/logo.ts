// Wolfpack's logo, drawn on a grid of 96. Every edge stands at a multiple of 15 degrees. The app
// draws it from these lines, and scripts/brand.mjs makes every icon and picture of it from them.

// A wolf's head out of one block, and the W that is cut through it: the initial, and the glare.
export const HEAD = 'M48 20.78L36 24L17 5L7 42.32L13.88 68L22 65.82L35.5 79.32L39.16 93L56.84 93L60.5 79.32L74 65.82L82.12 68L89 42.32L79 5L60 24Z'
export const CUT = 'M11 43L31.5 54.84L48 26.26L64.5 54.84L85 43L62.5 65.5L48 40.39L33.5 65.5Z'
// Filled by the even-odd rule, which leaves the W open.
export const MARK = HEAD + CUT
// The square the mark sits in, as a viewBox: left, top, width, height.
export const BOX = [3, 4, 90, 90]

// The name in capitals 72 high. Beside the mark it starts at 106 13 of the mark's grid.
export const NAME = 'M0 0L17.6 0L28.09 39.16L38.58 0L56.18 0L66.68 39.16L77.17 0L94.77 0L75.48 72L57.88 72L47.38 32.84L36.89 72L19.29 72ZM99.27 0L157.27 0L157.27 72L99.27 72ZM116.27 15L116.27 57L140.27 57L140.27 15ZM166.27 0L183.27 0L183.27 57L213.27 57L209.25 72L166.27 72ZM218.77 0L267.77 0L263.75 15L235.77 15L235.77 30L261.27 30L257.52 44L235.77 44L235.77 72L218.77 72ZM275.27 0L333.27 0L320.41 48L292.27 48L292.27 72L275.27 72ZM292.27 15L292.27 34L306.56 34L311.65 15ZM323.77 72L343.06 0L360.66 0L379.95 72L362.35 72L351.86 32.84L341.37 72ZM384.95 0L437.95 0L433.93 15L401.95 15L401.95 57L437.95 57L433.93 72L384.95 72ZM443.95 0L460.95 0L460.95 28.35L477.32 0L496.95 0L477.42 33.83L499.45 72L479.82 72L460.95 39.32L460.95 72L443.95 72Z'
export const NAME_WIDTH = 499.45
export const NAME_AT = [106, 13]
