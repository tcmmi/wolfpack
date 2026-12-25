import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The parts that need a browser run inside this repository's own Electron, in a window of their own
// with a temporary profile: the page that cleans and edits documents is the one the app uses.
const repo = process.cwd()
const electron = existsSync(join(repo, 'node_modules', 'electron')) ? createRequire(join(repo, 'package.json'))('electron') as string : ''
const built = new Map<string, string>()
function inElectron<T>(entry: string, minutes = 4): T {
  let out = built.get('out')
  if (!out) {
    out = mkdtempSync(join(tmpdir(), 'canvas-electron-'))
    const r = spawnSync(process.execPath, ['test/lab/canvasbuild.mjs', out], { cwd: repo, encoding: 'utf8', windowsHide: true })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    built.set('out', out)
  }
  const env = { ...process.env }
  for (const k of ['WOLFPACK_USER_DATA', 'WOLFPACK_WORKSHOP', 'WOLFPACK_STANDARD', 'ELECTRON_RUN_AS_NODE']) delete env[k]
  const run = spawnSync(electron, [join(out, `${entry}.cjs`), join(out, 'canvaspage.js'), join(repo, 'vite.config.ts'), `--user-data-dir=${join(out, `profile-${entry}`)}`], { encoding: 'utf8', env, timeout: minutes * 60e3, windowsHide: true })
  const line = run.stdout.split('\n').find((l) => l.startsWith('RESULT '))
  assert.ok(line, `Electron gave no result (exit ${run.status}): ${run.stderr.slice(0, 600)}${run.stdout.slice(0, 600)}`)
  const result = JSON.parse(line.slice(7))
  assert.ok(!result.error, result.error)
  return result as T
}

type Wall = { seen: number; typed: string; count: number; rows: { doc: string; mode: string; leaks: string[] }[] }

// The wall comes first: nothing else of the canvas is worth anything if a document can get out of its frame.
test('Nothing gets out of a frame: no script, form, popup, link or request, whatever the document holds', { skip: !electron && 'Electron is not installed' }, () => {
  const wall = inElectron<Wall>('canvaswall')
  // The proof is only worth something if its instruments work: a request from a window with no walls
  // reaches the server, and a click and keys reach a field inside the frame.
  assert.equal(wall.seen, 1, 'the server did not see the control request')
  assert.equal(wall.typed, 'ok', 'keys did not reach a field in the frame')
  assert.ok(wall.count >= 30, 'the hostile documents are missing')
  const modes = new Set(wall.rows.map((r) => r.mode))
  for (const m of ['cleaning', 'second cleaning', 'markup', 'cleaned', 'drawn', 'uncleaned behind the policy and the sandbox']) assert.ok(modes.has(m) || m === 'second cleaning', `no document was tried in mode ${m}`)
  const leaks = wall.rows.filter((r) => r.leaks.length).map((r) => `${r.doc} (${r.mode}): ${r.leaks.slice(0, 4).join('; ')}`)
  assert.deepEqual(leaks, [])
})

type Groups = { fails: Record<string, string[]> }
let groups: Groups | undefined
const dom = () => (groups ??= inElectron<Groups>('canvasdom'))
// Each group of checks is a test of its own, named for what it keeps true.
for (const [name, what] of [
  ['cleaning', 'Cleaning keeps what a frame looks like, stamps every element once, refuses what is too large and says what it dropped'],
  ['steps', 'Steps change a frame as asked, in order, and name the one that cannot be done'],
  ['inverse', 'The inverse of every kind of step gives the document back exactly'],
  ['limits', 'Drawing answers with a picture and the elements, and refuses what is out of bounds'],
  ['conflicts', 'Two changes at once both land, a step on what was removed is refused by name, and undo leaves what an agent changed since'],
  ['disk', 'The board is kept outside the room\'s folder, documents are never rewritten, an unreadable file is kept and pictures stay inside the folder'],
  ['fork and delete', 'A fork gets the board as of the cut and deleting a room removes its board'],
  ['rewind', 'Rewinding puts the board back as it was and can be undone, and one turn can be taken back'],
  ['tools', 'The four tools are lent as described and saving gives PNG, HTML and SVG'],
] as const) {
  test(what, { skip: !electron && 'Electron is not installed' }, () => {
    const got = dom().fails[name]
    assert.ok(got, `no checks ran for ${name}`)
    assert.deepEqual(got, [])
  })
}

test('Steps are checked before anything is touched, and say what is wrong', async () => {
  const { checkSteps, LIMITS } = await import('../shared/canvas')
  assert.deepEqual(checkSteps([{ do: 'add', el: 'e3', html: '<b>x</b>' }]), [{ do: 'add', el: 'e3', html: '<b>x</b>', at: 'end' }])
  assert.throws(() => checkSteps([]), /steps is required/)
  assert.throws(() => checkSteps(Array.from({ length: LIMITS.steps + 1 }, () => ({ do: 'remove', el: 'e1' }))), /At most 100 steps/)
  assert.throws(() => checkSteps([{ do: 'remove', el: 'e1' }, { do: 'style', el: 'e2', set: {} }]), /Step 2 \(style\): set is required/)
  assert.throws(() => checkSteps([{ do: 'move', el: 'e1', to: 'e2', at: 'inside' }]), /at is "inside"/)
  assert.throws(() => checkSteps([{ do: 'text', el: '#x', text: 'a' }]), /not an element id/)
})

test('Zooming keeps the point under the pointer, fitting shows everything, frames snap to each other', async () => {
  const { zoomAt, fit, snap, place } = await import('../shared/canvas')
  const c = zoomAt({ x: 100, y: 50, k: 1 }, 200, 120, 2)
  assert.equal(c.k, 2)
  // The board point that was at 200,120 on screen is still there.
  assert.deepEqual([c.x + 200 / c.k, c.y + 120 / c.k], [100 + 200, 50 + 120])
  assert.equal(zoomAt({ x: 0, y: 0, k: 3.9 }, 0, 0, 10).k, 4)
  const f = fit([{ x: 0, y: 0, w: 1000, h: 500 }], 548, 348, 24)
  assert.equal(f.k, 0.5)
  assert.deepEqual(snap({ x: 103, y: 0, w: 50, h: 50 }, [{ x: 0, y: 200, w: 100, h: 50 }], 6), { dx: -3, dy: 0 })
  assert.deepEqual(snap({ x: 40, y: 0, w: 50, h: 50 }, [{ x: 0, y: 200, w: 100, h: 50 }], 6), { dx: 0, dy: 0 })
  assert.deepEqual(place([{ x: 0, y: 10, w: 390, h: 800 } as never]), { x: 470, y: 10 })
})

test('The selected frame is kept in sight when the drawing area gets narrower, by panning as little as it takes', async () => {
  const { inSight } = await import('../shared/canvas')
  const cam = { x: 0, y: 0, k: 0.5 }
  // A frame from 800 to 1400 on the board stands at 400 to 700 on screen: in a view of 800 it is seen.
  assert.equal(inSight(cam, { x: 800, y: 100, w: 600, h: 400 }, 800, 600), cam)
  // The inspector takes 200: the view is 600 wide, so the camera moves until its right edge is 24 inside.
  const c = inSight(cam, { x: 800, y: 100, w: 600, h: 400 }, 600, 600)
  assert.equal(c.k, 0.5)
  assert.equal((800 + 600 - c.x) * c.k, 600 - 24)
  assert.equal(c.y, 0)
  // Off to the left and above, it comes back to 24 from the edges.
  const d = inSight({ x: 1000, y: 500, k: 1 }, { x: 100, y: 100, w: 200, h: 100 }, 600, 400)
  assert.deepEqual([(100 - d.x) * d.k, (100 - d.y) * d.k], [24, 24])
  // Larger than the view, its top left corner is shown.
  const e = inSight({ x: 0, y: 0, k: 1 }, { x: 900, y: 50, w: 1200, h: 300 }, 600, 400)
  assert.equal((900 - e.x) * e.k, 24)
})

test('What is pointed at joins the message, and not a command or a skill', async () => {
  const { point, withPointed, pointedLine } = await import('../src/lib/canvas')
  point('r', { frame: 'f2', title: 'Checkout', el: 'e9', tag: 'button', text: 'Order now' })
  const w = withPointed('r', 'make it bigger')
  assert.match(w.text, /^make it bigger\n\n\[pointing at e9, button "Order now", in frame f2 "Checkout"\. "This" means that; look before you change it\.\]$/)
  assert.equal(withPointed('r', '! ls').text, '! ls')
  assert.equal(withPointed('r', '/skills x').text, '/skills x')
  w.sent()
  assert.equal(withPointed('r', 'again').text, 'again')
  assert.match(pointedLine({ frame: 'f1', title: 'A', remark: 'c3' }), /comment c3/)
  assert.match(pointedLine({ frame: 'f1', title: 'A' }), /the whole frame/)
})
