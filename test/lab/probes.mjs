// Runs the probes of the real window, several at once, and says what failed.
// npm run build first, then: node test/lab/probes.mjs [name ...]   (all of them without a name)
// Those that measure time run alone at the end, so the others do not slow them down. One that fails
// beside others runs once more by itself, which tells a fault from a full computer.
// What each one said is kept in test/shots/redesign/probes/<name>.log. It ends with 1 if any failed.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { availableParallelism, freemem } from 'node:os'
import { join } from 'node:path'
import { output, root } from './isolated.mjs'

const TIMED = ['long', 'quiet', 'canvaszoom', 'earlier']
const LIMIT = 6 * 60e3
const known = readdirSync(join(root, 'test/lab/probes')).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4))
const asked = process.argv.slice(2)
const wrong = asked.filter((n) => !known.includes(n))
if (wrong.length) { console.error(`No probe called ${wrong.join(', ')}. There are: ${known.join(' ')}`); process.exit(2) }
const names = asked.length ? asked : known

// A probe of an old build proves nothing about the code as it stands.
const built = join(root, 'out/main.cjs')
const newest = (dir) => Math.max(0, ...readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => statSync(join(e.parentPath, e.name)).mtimeMs))
if (!existsSync(built) || Math.max(...['src', 'electron', 'shared'].map(newest)) > statSync(built).mtimeMs) {
  console.error('out/ is older than the code. Run npm run build first.')
  process.exit(2)
}

const logs = join(output, 'probes')
mkdirSync(logs, { recursive: true })
const run = (name) => new Promise((done) => {
  const start = Date.now()
  const child = spawn(process.execPath, ['test/lab/probe.mjs', `test/lab/probes/${name}.mjs`], { cwd: root, windowsHide: true, detached: process.platform !== 'win32' })
  let said = '', late = false
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (t) => { said += t })
  const timer = setTimeout(() => {
    late = true
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
    else process.kill(-child.pid, 'SIGKILL')
  }, LIMIT)
  child.on('close', (code) => {
    clearTimeout(timer)
    writeFileSync(join(logs, `${name}.log`), said)
    done({ name, ok: code === 0 && !late, late, said, s: Math.round((Date.now() - start) / 1000) })
  })
})
const why = (r) => (r.late ? `did not finish in ${LIMIT / 60e3} minutes` : (r.said.match(/^.*(?:AssertionError|Error:|Timeout).*$/m)?.[0] ?? r.said.trim().split('\n').at(-1) ?? '').trim().slice(0, 300))
const tell = (r, more = '') => console.log(`${r.ok ? 'ok    ' : 'FAILED'} ${r.name} (${r.s} s)${more}${r.ok ? '' : `: ${why(r)}`}`)

// Each window takes about half a gigabyte.
const many = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 4), Math.floor(freemem() / 1.2e9)))
const start = Date.now()
const waiting = names.filter((n) => !TIMED.includes(n)), again = [], results = []
console.log(`${names.length} probes, ${many} at once`)
await Promise.all(Array.from({ length: many }, async () => {
  for (let n; (n = waiting.shift());) {
    const r = await run(n)
    if (r.ok || many === 1) { tell(r); results.push(r) } else again.push(r)
  }
}))
for (const first of again) {
  const r = await run(first.name)
  tell(r, r.ok ? `, but failed beside others: ${why(first)}` : ', twice')
  results.push({ ...r, shaky: r.ok })
}
for (const n of names.filter((n) => TIMED.includes(n))) { const r = await run(n); tell(r); results.push(r) }

const failed = results.filter((r) => !r.ok), shaky = results.filter((r) => r.shaky)
console.log(`\n${results.length - failed.length} of ${results.length} passed in ${Math.round((Date.now() - start) / 1000)} s.${failed.length ? ` Failed: ${failed.map((r) => r.name).join(', ')}.` : ''}${shaky.length ? ` Only passed alone: ${shaky.map((r) => r.name).join(', ')}.` : ''}`)
process.exit(failed.length ? 1 : 0)
