// The head of a SKILL.md or a command file: the plain values agents read from it. Enough of YAML
// for what people write there, which is text in quotes, over several lines, or in a folded or
// literal block. Nested values and lists are left out, and nothing in it is ever run.

const unquote = (s: string) => {
  const q = s[0]
  if (q !== '"' && q !== "'") return s.replace(/\s+#.*$/, '')
  let out = ''
  for (let i = 1; i < s.length; i++) {
    if (q === "'" && s[i] === "'" && s[i + 1] === "'") { out += "'"; i++; continue }
    if (q === '"' && s[i] === '\\') { const c = s[++i] ?? ''; out += c === 'n' ? '\n' : c === 't' ? '\t' : c; continue }
    if (s[i] === q) break
    out += s[i]
  }
  return out
}

function value(head: string, rest: string[]) {
  const block = head.match(/^([>|])[+-]?\d?[+-]?\s*(?:#.*)?$/)
  if (block) {
    const indent = Math.min(...rest.filter((l) => l.trim()).map((l) => l.match(/^\s*/)![0].length), Infinity)
    const lines = rest.map((l) => l.slice(Number.isFinite(indent) ? indent : 0).trimEnd())
    return (block[1] === '|' ? lines.join('\n') : lines.map((l) => l || '\n').join(' ').replace(/ ?\n ?/g, '\n')).trim()
  }
  // A key with nothing after it holds a map or a list, unless plain words follow on the next line.
  if (!head && rest.some((l) => /^\s*(?:-\s|[\w-]+:(?:\s|$))/.test(l))) return ''
  return unquote([head, ...rest.map((l) => l.trim())].filter(Boolean).join(' ')).trim()
}

export function front(text: string): { meta: Record<string, string>; body: string } {
  const all = text.replace(/^\uFEFF/, '')
  const m = all.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)
  const meta: Record<string, string> = {}
  if (!m) return { meta, body: all }
  const lines = m[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([\w-]+):[ \t]*(.*)$/)
    if (!kv) continue
    const rest: string[] = []
    while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || !lines[i + 1].trim())) rest.push(lines[++i])
    meta[kv[1]] = value(kv[2].trim(), rest)
  }
  return { meta, body: all.slice(m[0].length) }
}
