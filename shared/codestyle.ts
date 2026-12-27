import type { CodeStyle } from './types'

// How a project sets out its code, so that what is written for it passes its own check of the format.
// Nothing of the project is run to find out. What its formatter is told counts first, then
// .editorconfig, then what most of its files do, and last what the formatter does by itself.

type Says = Partial<{ tabs: boolean; step: number; single: boolean; semi: boolean; gap: boolean; wide: number; crlf: boolean }>
// Without what is not said, so that it does not cover what the next one says.
const said = (s: Says): Says => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && !Number.isNaN(v)))
const is = (v: unknown, yes: string, no: string) => (String(v) === yes ? true : String(v) === no ? false : undefined)

// Settings without their comments. What looks like one inside a string is none. A string or a comment
// that is never closed is read once as well, so no file takes long.
const plainly = (text: string) => text.replace(/"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|(?<!\S)#[^\n]*/g, (m) => (/^["']/.test(m) ? m : ''))
// Whether one of these patterns stands for all files of a kind, also where these are written: *.json,
// **/*.{js,json} or .claude/**, and not package.json or src/*.json.
const covers = (globs: string[], ext: string) => globs.flatMap((g) => { const m = /^([^{}]*)\{([^{}]*)\}$/.exec(g); return m ? m[2].split(',').map((one) => m[1] + one.trim()) : [g] })
  .some((g) => new RegExp(`^(?:\\.(?:claude|agents)/)?(?:\\*\\*/)*\\*{1,2}(?:\\.${ext})?$`).test(g))

// Its settings without the list of exceptions, and that list. In TOML it goes on to the end, in YAML to
// the next name at the edge, and else to the bracket that closes it.
function apart(text: string): [string, string] {
  const m = /^[ \t]*\[\[overrides\]\]|(?:^|[\s{,])["']?overrides["']?\s*:[ \t]*(\[)?/m.exec(text)
  if (!m) return [text, '']
  const from = m.index + m[0].length
  let end = text.length, deep = 1
  if (m[1]) {
    for (const t of text.slice(from).matchAll(/"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|[[\]]/g)) if ((deep += t[0] === '[' ? 1 : t[0] === ']' ? -1 : 0) === 0) { end = from + t.index + 1; break }
  } else if (m[0].includes(':')) end = from + (/\n(?=[^\s-])/.exec(text.slice(from))?.index ?? end)
  return [text.slice(0, m.index) + text.slice(end), text.slice(from, end)]
}

// In JSON, YAML, TOML or JavaScript: the first value a name has, and then what the exceptions say for
// all files that end this way.
function prettier(text: string, ext: string): Says {
  const read = (part: string) => {
    const at = (name: string) => new RegExp(`(?:^|[\\s{,"'])${name}["']?\\s*[:=]\\s*["']?(\\w+)`, 'm').exec(part)?.[1]
    return said({
      tabs: is(at('useTabs'), 'true', 'false'), step: Number(at('tabWidth')), single: is(at('singleQuote'), 'true', 'false'), semi: is(at('semi'), 'true', 'false'),
      gap: is(at('bracketSpacing'), 'true', 'false'), wide: Number(at('printWidth')), crlf: is(at('endOfLine'), 'crlf', 'lf'),
    })
  }
  const [main, rest] = apart(plainly(text))
  const names = (globs: string) => (globs.match(/"[^"\n]*"|'[^'\n]*'|[^\s"',[\]-][^\s"',[\]]*/g) ?? []).map((g) => g.replace(/^["']|["']$/g, ''))
  const more = rest.split(/\bfiles\b["']?\s*[:=]/).slice(1).map((one) => one.split(/\b(?:excludeFiles|options)\b/))
  return Object.assign(read(main), ...more.filter(([globs]) => covers(names(globs), ext)).map((m) => read(m.slice(1).at(-1) ?? '')))
}

function biome(text: string, lang: 'javascript' | 'json', ext: string): Says {
  let all: Record<string, any> = {}
  // Its settings may hold comments and a comma after the last entry.
  try { all = JSON.parse(plainly(text).replace(/,(?=\s*[}\]])/g, '')) ?? {} } catch {}
  const more = [all.overrides].flat().filter((x) => covers([x?.includes ?? x?.include].flat().filter((g) => typeof g === 'string'), ext))
  // Only plain values, one after the other, so that the last one counts.
  const f = Object.fromEntries([all, ...more].flatMap((x) => [x.formatter, x[lang]?.formatter]).flatMap((x) => Object.entries(x ?? {})).filter(([, v]) => typeof v !== 'object'))
  return said({
    tabs: is(f.indentStyle, 'tab', 'space'), step: Number(f.indentWidth), single: is(f.quoteStyle, 'single', 'double'), semi: is(f.semicolons, 'always', 'asNeeded'),
    gap: is(f.bracketSpacing, 'true', 'false'), wide: Number(f.lineWidth), crlf: is(f.lineEnding, 'crlf', 'lf'),
  })
}

// What .editorconfig says for files that end this way.
function editor(text: string, ext: string): Says {
  const v: Record<string, string> = {}
  let on = false
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[(.+)\]\s*$/.exec(line), set = /^\s*(\w+)\s*=\s*([\w-]+)/.exec(line)
    if (head) on = covers([head[1]], ext)
    else if (set && on) v[set[1].toLowerCase()] = set[2].toLowerCase()
  }
  return said({
    tabs: is(v.indent_style, 'tab', 'space'), step: Number(v.indent_size) || Number(v.tab_width) || NaN, single: is(v.quote_type, 'single', 'double'),
    wide: v.max_line_length === 'off' ? 9999 : Number(v.max_line_length), crlf: is(v.end_of_line, 'crlf', 'lf'),
  })
}

function seen(code: string): Says {
  const n = (re: RegExp) => (code.match(re) ?? []).length
  const more = (a: RegExp, b: RegExp) => { const x = n(a), y = n(b); return x + y ? x > y : undefined }
  const tabs = more(/^\t+[^\s*]/gm, /^ {2,}[^\s*]/gm)
  return said({
    tabs, step: tabs === false ? (n(/^(?: {4})* {2}[^\s*]/gm) * 4 >= n(/^(?: {4})+[^\s*]/gm) ? 2 : 4) : undefined,
    single: more(/\b(?:from|import|require\()\s*'/g, /\b(?:from|import|require\()\s*"/g),
    semi: more(/^[ \t]*(?:import|export|const|let|var|return)\b.*[\w'")\]];$/gm, /^[ \t]*(?:import|export|const|let|var|return)\b.*[\w'")\]]$/gm),
    gap: more(/^import\b.*\{ \w/gm, /^import\b.*\{\w/gm),
  })
}

// biome and prettier: what each is told, for the one the project formats with. json: its package.json.
// code: some of its files that Biome or Prettier would format, one after the other.
export function styleOf(o: { biome?: string; prettier?: string; editor: string; json: string; code: string }): CodeStyle {
  const by = (lang: 'javascript' | 'json', ext: string): Says => {
    const { single, ...lines } = editor(o.editor, ext)
    if (o.biome === undefined) return { ...lines, ...said({ single }), ...prettier(o.prettier ?? '', ext) }
    // Biome goes by .editorconfig only where it is told to, and never for its quotes.
    return { ...(/"useEditorconfig"\s*:\s*true/.test(o.biome) ? lines : {}), ...biome(o.biome, lang, ext) }
  }
  const usual = { tabs: o.biome !== undefined, step: 2, single: false, semi: true, gap: true, wide: 80, crlf: false }
  const told = by('javascript', 'mjs'), code = { ...usual, ...seen(o.code.replace(/\r\n/g, '\n')), ...told }
  // What is said for code alone does not hold for JSON. What its files show holds for both.
  const data = { ...code, wide: usual.wide, ...(told.tabs === undefined && told.step === undefined ? {} : { tabs: usual.tabs, step: usual.step }), ...by('json', 'json') }
  const step = (n: number) => Math.min(8, Math.max(1, Math.trunc(n)))
  const lead = (s: { tabs: boolean; step: number }) => (s.tabs ? '\t' : ' '.repeat(step(s.step)))
  // Where nothing checks it, JSON looks like the JSON that is there.
  const there = o.biome === undefined && o.prettier === undefined ? /^[ \t]+(?=")/m.exec(o.json)?.[0].slice(0, 8) : undefined
  return {
    tab: lead(code), json: there ?? lead(data), quote: code.single ? "'" : '"', semi: code.semi, gap: code.gap, step: step(data.step), wide: data.wide,
    ...(code.crlf ? { crlf: true } : {}), ...(o.biome === undefined ? {} : { biome: true }),
  }
}

// Sets out in that style what was written with two blanks, double quotes and semicolons. For code that
// was written for it: a statement stands on one line, a double quote is only ever the edge of a string,
// and no line begins with a bracket.
export function inStyle(code: string, s: CodeStyle) {
  return code.split('\n').map((line) => {
    const words = line.trimStart(), lead = s.tab.repeat((line.length - words.length) / 2)
    if (words.startsWith('//')) return lead + words
    const spaced = s.gap ? words : words.replace(/\{ (?=\S)/g, '{').replace(/(?<=\S) \}/g, '}')
    return lead + (s.semi ? spaced : spaced.replace(/;$/, '')).replace(/"/g, s.quote)
  }).join(s.crlf ? '\r\n' : '\n')
}
