import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { chat, PROVIDERS } from '../electron/agents/http'
import type { Bench } from '../electron/agents/bench'
import { claudeLike, codex, toAct } from '../electron/agents/parse'
import { Hands, type Reply } from '../electron/hands'
import { Pc, type PcTurn, type Stage } from '../electron/pc'
import { Held, REFS, type Drive, type Facts } from '../electron/pc/driver'
import { resetPath } from '../electron/system'
import { controlsText, findApps, isLink, isNever, keysOf, noteOn, pcDetail, pcSteps, sameApp, type PcItem, type PcSettings } from '../shared/pc'
import { didOf, sentence, sumOf } from '../shared/steps'
import { fakeBins } from './lab/environment.mjs'
import type { Access } from '../shared/types'

// ---- A PC that is not there: windows, their controls, and a person at the mouse.

type W = { window: number; title: string; exe: string; app: string; path?: string; pid?: number; x?: number; y?: number; w?: number; h?: number; front?: boolean; small?: boolean; own?: boolean; list?: PcItem[] }
class Fake implements Drive {
  calls: ({ do: string } & Record<string, any>)[] = []
  windows: W[] = []
  apps = [{ name: 'Spotify', id: 'Spotify.exe' }, { name: 'Rechner', id: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }, { name: 'Editor', id: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App' }, { name: 'KeePassXC', id: 'C:\\Program Files\\KeePassXC\\KeePassXC.exe' }, { name: 'Terminal', id: 'Microsoft.WindowsTerminal_8wekyb3d8bbwe!App' }]
  // How long ago the person used the mouse, one answer per question.
  idle: number[] = []
  opens: ((target: string) => W | undefined) = () => undefined
  on: Record<string, (q: any) => unknown> = {}
  stopped = 0
  async call<T = any>(q: { do: string } & Record<string, any>): Promise<T> {
    this.calls.push(q)
    if (this.on[q.do]) return this.on[q.do](q) as T
    const facts = (w: W) => ({ path: '', pid: 1, x: 100, y: 50, w: 800, h: 600, front: false, small: false, own: false, ...w, list: undefined })
    const at = () => { const w = this.windows.find((x) => x.window === q.window); if (!w) throw new Held('gone'); return w }
    const check = (w: W) => { if (!q.any && !q.allow.includes(w.exe)) throw new Held('app', facts(w) as Facts) }
    switch (q.do) {
      case 'windows': return this.windows.map(facts) as T
      case 'window': case 'wake': return facts(at()) as T
      case 'apps': return this.apps as T
      case 'opener': return { exe: 'chrome.exe', app: 'Google Chrome' } as T
      case 'launch': { const w = this.opens(q.target); if (w) { for (const x of this.windows) x.front = false; this.windows.unshift({ front: true, ...w }) } return true as T }
      case 'person': return { idle: this.idle.shift() ?? 5000 } as T
      case 'front': check(at()); return { front: true } as T
      case 'look': {
        if (q.screen) return { picture: { data: 'c2NyZWVu', type: 'image/png', w: 1000, h: 500 }, x: 0, y: 0, w: 2000, h: 1000, scale: 0.5, screens: 1 } as T
        const w = at(), f = facts(w)
        check(w)
        return { ...f, picture: { data: 'cGljdHVyZQ==', type: 'image/png', w: 400, h: 300 }, at: { x: f.x - 10, y: f.y, w: 800, h: 600, scale: 0.5 }, controls: { list: w.list ?? [], more: false } } as T
      }
      case 'press': return { done: true, name: 'Play' } as T
      case 'fill': return { done: true, name: 'Search' } as T
      case 'spot': return { x: 300, y: 300, name: 'Row' } as T
      case 'wheel': return { done: q.x !== undefined } as T
      case 'mouse': return { app: 'x', name: 'Heart' } as T
    }
    return true as T
  }
  stop() { this.stopped++ }
  did = () => this.calls.map((c) => c.do).filter((d) => !['windows', 'window', 'still', 'apps', 'person', 'look', 'wake'].includes(d))
}

function desk(o: { access?: Access; settings?: PcSettings; answers?: ('once' | 'always' | 'deny')[]; local?: boolean } = {}) {
  const drive = new Fake()
  const seen: string[] = []
  const settings: { pc?: PcSettings } = { pc: o.settings }
  let halt = () => {}
  const stage: Stage = { begin: (who, stop) => { seen.push(`glow ${who}`); halt = stop }, wait: (on) => seen.push(on ? 'waits' : 'goes on'), end: () => seen.push('dark'), mark: (x, y) => seen.push(`mark ${x},${y}`), letEsc: (f) => { seen.push('esc let'); return f() }, apart: (f) => { seen.push('apart'); return f() } }
  const stopped: string[] = []
  const pc = new Pc(drive, stage, { settings: () => settings.pc, always: () => { settings.pc = { ...settings.pc, on: true } }, stop: (r) => stopped.push(r), pid: 77 })
  Object.assign(pc.times, { calm: 20, patience: 120, queue: 150, idle: 60e3, stage: 60e3, open: 400, pause: 5 })
  const asked: { what: string; text?: string; always?: string }[] = []
  const answers = [...(o.answers ?? [])]
  const memory = new Set<string>()
  const turn = (room = 'r', extra: Partial<PcTurn> = {}): PcTurn => ({
    room, who: 'claude', name: 'Claude', folder: mkdtempSync(join(tmpdir(), 'wolfpack-pc-')), access: o.access ?? 'workspace', maker: 'Anthropic', local: !!o.local,
    yeses: () => memory, grant: (k) => { memory.add(k) }, gone: () => false,
    yes: async (key, all, what, _reason, asks) => {
      if (memory.has(key) || memory.has(all)) return 'had'
      asked.push({ what, text: asks?.text, always: asks?.always })
      const a = answers.shift() ?? 'once'
      if (a === 'deny') throw new Error('The person declined this.')
      memory.add(a === 'always' ? all : key)
      return a
    },
    ...extra,
  })
  const run = async (t: PcTurn, tool: string, args: Record<string, unknown>) => {
    const r = await pc.tools(t).find((x) => x.name === tool)!.run(args)
    return typeof r === 'string' ? { text: r, images: [] } : { images: [], ...r }
  }
  return { drive, pc, stage, seen, settings, stopped, asked, memory, turn, run, halt: () => halt() }
}
const player: W = { window: 11, title: 'Premium', exe: 'spotify.exe', app: 'Spotify', list: [{ n: 1, kind: 'button', name: 'Play', x: 200, y: 100, press: true }, { n: 2, kind: 'field', name: 'Search', x: 300, y: 80, write: true }, { text: 'Nothing is playing' }] }

// ---- Words and rules

test('pc: keys are read the way people and models write them, and the dangerous ones are not', () => {
  const k = (t: string) => keysOf(t).map((c) => c.keys.join(' '))
  assert.deepEqual([k('enter'), k('ctrl+shift+T'), k('ctrl+k ctrl+s'), k('Page Down'), k('cmd+c'), k('F5'), k('ctrl + plus')], [['13'], ['17 16 84'], ['17 75', '17 83'], ['34'], ['17 67'], ['116'], ['17 +']])
  assert.equal(keysOf('ctrl+shift+Left')[0].name, 'Ctrl+Shift+Left')
  for (const bad of ['win+r', 'Super+R', 'win+x', 'win+l', 'ctrl+alt+delete']) assert.throws(() => keysOf(bad), new RegExp('commands|locks|person'), bad)
  assert.throws(() => keysOf('ctrl+banana'), /no key called “banana”/)
})

test('pc: steps are checked before the first one is taken, in the forms models use', () => {
  assert.deepEqual(pcSteps([{ action: 'left_click', coordinate: [10, 20.4] }, { action: 'type', text: 'hi', on: '4' }, { action: 'press_key', text: 'Return' }, { action: 'scroll', scroll_direction: 'down', scroll_amount: 3 }]), [
    { action: 'click', at: [10, 20] }, { action: 'type', text: 'hi', on: 4 }, { action: 'key', key: 'Return', times: 1 }, { action: 'scroll', direction: 'down', amount: 3 }])
  assert.deepEqual(pcSteps('[{"action":"click","on":3}]'), [{ action: 'click', on: 3 }])
  assert.deepEqual(pcSteps({ action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4] }), [{ action: 'drag', at: [1, 2], to: [3, 4] }])
  assert.throws(() => pcSteps([{ action: 'click', on: 1 }, { action: 'click' }]), /Step 2 needs on/)
  assert.throws(() => pcSteps([{ action: 'dance' }]), /no action “dance”/)
  assert.throws(() => pcSteps([]), /list of steps/)
  assert.throws(() => pcSteps(Array(21).fill({ action: 'wait' })), /At most 20/)
})

test('pc: an app is found by the name a person uses, in either language', () => {
  const list = [{ name: 'Editor', id: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App' }, { name: 'Einstellungen', id: 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel' }, { name: 'Datei-Explorer', id: 'Microsoft.Windows.Explorer' }, { name: 'Google Chrome', id: 'Chrome' }, { name: 'Uninstall Chrome Tools', id: 'x\\uninst.exe' }, { name: 'Word', id: 'Microsoft.Office.WINWORD.EXE.15' }, { name: 'WordPad', id: 'wordpad.exe' }, { name: 'Notepad++', id: '{6D80}\\Notepad++\\notepad++.exe' }]
  const first = (q: string) => findApps(list, q)[0]?.name
  assert.deepEqual(['notepad', 'Notepad++', 'settings', 'File Explorer', 'chrome', 'word', 'nothing like it'].map(first), ['Editor', 'Notepad++', 'Einstellungen', 'Datei-Explorer', 'Google Chrome', 'Word', undefined])
  const w = (exe: string, app: string, path = '') => ({ exe, app, title: '', path })
  assert.ok(sameApp(list[0], w('notepad.exe', 'Notepad', 'C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2_x64\\Notepad\\Notepad.exe')))
  assert.ok(sameApp(list[1], w('systemsettings.exe', 'Einstellungen', 'C:\\Windows\\ImmersiveControlPanel\\SystemSettings.exe')))
  assert.ok(sameApp(list[3], w('chrome.exe', 'Google Chrome')) && sameApp(list[5], w('winword.exe', 'Microsoft Word')))
  assert.ok(!sameApp(list[0], w('spotify.exe', 'Spotify')) && !sameApp(list[5], w('wordpad.exe', 'Windows Wordpad')))
})

test('pc: password managers and what the person adds stay off limits, by file and by name', () => {
  for (const a of [{ exe: 'keepassxc.exe', name: 'KeePassXC' }, { exe: '1password.exe', name: '1Password' }, { name: 'Bitwarden' }, { exe: 'consent.exe' }]) assert.ok(isNever(a), JSON.stringify(a))
  assert.ok(!isNever({ exe: 'spotify.exe', name: 'Spotify' }) && !isNever({ exe: 'explorer.exe', name: 'Datei-Explorer' }))
  const mine = { never: [{ exe: 'whatsapp.exe', name: 'WhatsApp' }] }
  assert.ok(isNever({ exe: 'whatsapp.root.exe', name: 'WhatsApp' }, mine) && isNever({ exe: 'whatsapp.exe', name: 'x' }, mine) && !isNever({ exe: 'telegram.exe', name: 'Telegram' }, mine))
  assert.match(noteOn({ exe: 'windowsterminal.exe', name: 'Terminal' }), /only look and click/)
  assert.match(noteOn({ exe: 'terminal.exe', name: 'Terminal' }), /only look and click/)
  assert.match(noteOn({ exe: 'chrome.exe', name: 'Chrome' }), /signed in/)
  assert.match(noteOn({ exe: 'explorer.exe', name: 'File Explorer' }), /delete files/)
  assert.equal(noteOn({ exe: 'spotify.exe', name: 'Spotify' }), '')
  assert.ok(isLink('https://example.org/a?b=c') && isLink('example.com/shop') && isLink('ms-settings:display') && !isLink('file:///c:/x') && !isLink('vscode://x') && !isLink('javascript:alert(1)') && !isLink('notes.txt'))
})

test('pc: controls are told once, and after a step only what is new', () => {
  const list: PcItem[] = [{ over: 'Save as' }, { n: 5, kind: 'button', name: 'Save', x: 1, y: 1 }, { under: true }, { n: 1, kind: 'checkbox', name: 'Loud', x: 1, y: 1, state: 'off' }, { text: 'Two tracks' }, { n: 2, kind: 'button', name: '', x: 40, y: 60 }, { n: 3, kind: 'field', name: 'Password', x: 1, y: 1, secret: true }]
  const all = controlsText(list, { at: (x, y) => [x / 2, y / 2] })
  assert.equal(all.text, 'On top, “Save as”:\n[5] button “Save”\nBehind it:\n[1] checkbox “Loud” (off)\ntext: Two tracks\n[2] button without a name, at 20, 30\n[3] field “Password” (password, only for the person)')
  const next = controlsText([{ n: 1, kind: 'checkbox', name: 'Loud', x: 1, y: 1, state: 'on' }, { text: 'Two tracks' }, { text: 'Saved' }, { n: 2, kind: 'button', name: '', x: 40, y: 60 }, { n: 9, kind: 'link', name: 'Undo', x: 1, y: 1 }], { known: all.lately, said: all.said, at: (x, y) => [x / 2, y / 2] })
  assert.equal(next.text, '[1] checkbox “Loud” (on)\ntext: Saved\n[9] link “Undo”')
  assert.deepEqual(next.gone, [5, 3])
  const many = controlsText(Array.from({ length: 400 }, (_, n) => ({ n, kind: 'link', name: `Entry number ${n}`, x: 0, y: 0 })), { most: 500 })
  assert.ok(many.text.length <= 500 && many.left > 300)
})

test('pc: a step says what happened, for every kind of agent', () => {
  const steps = [{ action: 'type', text: 'late night jazz', on: 2 }, { action: 'key', key: 'enter' }, { action: 'click', on: 4 }]
  assert.equal(pcDetail('pc_do', { steps }), 'type “late night jazz”, press Enter, click')
  assert.equal(pcDetail('pc_do', { steps }, 'Did: typed “late night jazz” into “Search”, pressed Enter, clicked “Play”.\nWindow 3'), 'typed “late night jazz” into “Search”, pressed Enter, clicked “Play”')
  assert.equal(sentence('Claude', `mcp__wolfpack__pc_do ${pcDetail('pc_do', { steps: [{ action: 'click', on: 1 }] })}`), 'Claude is using the PC: click')
  assert.equal(sentence('Claude', 'mcp__wolfpack__pc_open Spotify'), 'Claude is opening Spotify')
  const act = toAct('mcp__wolfpack__pc_do', { steps }, 'Did: clicked “Play”, pressed Enter.\n[1] link “holiday.png”', false)
  assert.deepEqual([didOf(act).verb, didOf(act).text, didOf(act).kind, 'images' in act], ['Clicked', '“Play”, pressed Enter', 'pc', false], 'a file name in a window is no picture of this step')
  assert.deepEqual((toAct('mcp__wolfpack__pc_look', { file: 'shots/app' }, 'Looked at Spotify.\nSaved shots/app.png', false) as { images?: string[] }).images, ['shots/app.png'])
  const look = didOf(toAct('mcp__wolfpack__pc_look', { window: '3' }, 'Looked at Spotify.\nWindow 3: Spotify', false))
  assert.equal(`${look.verb} ${look.text}`, 'Looked at Spotify')
  assert.equal(sumOf([act, act, act]).text, 'Used the PC 3 times')
  // Codex reports the call and its answer in one item, Claude in two messages.
  const cx = codex()
  assert.deepEqual(cx.line({ type: 'item.started', item: { id: 'i', type: 'mcp_tool_call', server: 'wolfpack', tool: 'pc_open', arguments: { what: 'Spotify' } } }), { working: 'pc_open Spotify' })
  cx.line({ type: 'item.completed', item: { id: 'i', type: 'mcp_tool_call', server: 'wolfpack', tool: 'pc_open', arguments: { what: 'spotify' }, result: { content: [{ type: 'text', text: 'Opened Spotify.\nWindow 1' }] }, status: 'completed' } })
  assert.equal(didOf(cx.turn.acts[0]).verb + ' ' + didOf(cx.turn.acts[0]).text, 'Opened Spotify')
  const cl = claudeLike()
  cl.line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'mcp__wolfpack__pc_do', input: { steps } }] } })
  cl.line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: 'Did: clicked “Play”.' }, { type: 'image', source: { data: 'x' } }] }] } })
  assert.equal((cl.turn.acts[0] as { detail: string }).detail, 'clicked “Play”')
})

// ---- What an agent may do

test('pc: in Auto each app is asked about once, with what that means, and titles stay private until then', async () => {
  const d = desk()
  d.drive.windows = [structuredClone(player), { window: 12, title: 'Salary 2026 - Bank', exe: 'chrome.exe', app: 'Google Chrome' }, { window: 13, title: 'Wolfpack', exe: 'wolfpack.exe', app: 'Wolfpack', own: true }, { window: 14, title: 'Vault', exe: 'keepassxc.exe', app: 'KeePassXC' }]
  const t = d.turn()
  const list = await d.run(t, 'pc_look', {})
  assert.equal(d.asked[0].what, 'See which apps are open')
  assert.match(list.text, /1\. Spotify \(not allowed yet/)
  assert.doesNotMatch(list.text, /Salary|Premium|Wolfpack|KeePass|Vault/)
  const look = await d.run(t, 'pc_look', { window: 'spotify' })
  assert.equal(d.asked[1].what, 'Use Spotify')
  assert.match(d.asked[1].text!, /What it sees goes to Anthropic\.$/)
  assert.equal(d.asked[1].always, 'Allow every app here')
  assert.match(look.text, /^Looked at Spotify\.\nWindow 1: Spotify “Premium”\. The picture is 400 × 300\.\nControls:\n\[1\] button “Play”/)
  assert.deepEqual(look.images, [{ data: 'cGljdHVyZQ==', type: 'image/png' }])
  await d.run(t, 'pc_look', { window: 1 })
  assert.equal(d.asked.length, 2, 'a yes lasts')
  await d.run(t, 'pc_look', { window: '2' })
  assert.match(d.asked[2].text!, /^It is signed in to your accounts there\. Claude can then/)
  await assert.rejects(d.run(t, 'pc_look', { window: 'KeePassXC' }), /There is no window “KeePassXC”/)
  assert.ok(d.drive.calls.every((c) => c.do === 'windows' || c.do === 'apps' || (c.own.includes(77) && c.deny.includes('keepass*') && c.notype.includes('cmd.exe') && c.any === false)), 'the helper gets the same rules')
})

test('pc: a no is a no, and Always covers every app in the folder', async () => {
  const no = desk({ answers: ['deny'] })
  no.drive.windows = [structuredClone(player)]
  await assert.rejects(no.run(no.turn(), 'pc_do', { window: 'Spotify', steps: [{ action: 'click', on: 1 }] }), /declined/)
  assert.deepEqual(no.drive.did(), [])
  const all = desk({ answers: ['always'] })
  all.drive.windows = [structuredClone(player), { window: 12, title: 'x', exe: 'chrome.exe', app: 'Google Chrome' }]
  await all.run(all.turn(), 'pc_look', { window: 'Spotify' })
  await all.run(all.turn(), 'pc_look', { window: 'Chrome' })
  assert.equal(all.asked.length, 1)
  assert.equal(all.drive.calls.at(-1)!.any, true)
})

test('pc: full access asks once for the PC, and never again after Always', async () => {
  const d = desk({ access: 'full', answers: ['once'] })
  d.drive.windows = [structuredClone(player)]
  await d.run(d.turn(), 'pc_look', { window: 'Spotify' })
  await d.run(d.turn(), 'pc_look', {})
  assert.deepEqual(d.asked.map((a) => a.what), ['Use this PC'])
  assert.match(d.asked[0].text!, /Esc stops it at any time/)
  const e = desk({ access: 'full', answers: ['always'], local: true })
  e.drive.windows = [structuredClone(player)]
  await e.run(e.turn(), 'pc_look', { window: 'Spotify' })
  assert.match(e.asked[0].text!, /nothing it sees leaves it/)
  assert.deepEqual(e.settings.pc, { on: true })
  e.memory.clear()
  await e.run(e.turn('other'), 'pc_look', { window: 'Spotify' })
  assert.equal(e.asked.length, 1)
  assert.deepEqual([desk({ access: 'plan' }), desk({ settings: { on: false } })].map((x) => x.pc.tools(x.turn()).length), [0, 0], 'Plan only reads, and off is off')
})

test('pc: controls by number leave the mouse alone, points take it when the person lets go', async () => {
  const d = desk({ access: 'full' })
  d.drive.windows = [structuredClone(player)]
  const t = d.turn()
  await d.run(t, 'pc_look', { window: 'Spotify' })
  const quiet = await d.run(t, 'pc_do', { steps: [{ action: 'type', on: 2, text: 'jazz' }, { action: 'click', on: 1 }] })
  assert.match(quiet.text, /^Did: typed “jazz” into “Search”, clicked “Play”\.\n/)
  assert.match(quiet.text, /Nothing in it is new or changed\./)
  assert.deepEqual(d.seen, [], 'no glow for work in the background')
  assert.deepEqual(d.drive.did(), ['fill', 'press'])
  assert.ok(d.drive.calls.find((c) => c.do === 'press')!.quiet)
  // The picture is half the size, starts 10 pixels left of the window, and the window has moved.
  Object.assign(d.drive.windows[0], { x: 160, y: 70 })
  d.drive.idle = [0, 5, 5000]
  const hands = await d.run(t, 'pc_do', { steps: [{ action: 'click', at: [100, 50] }] })
  assert.match(hands.text, /^Did: clicked “Heart”\./)
  assert.deepEqual(d.seen, ['glow Claude', 'mark 350,170'])
  assert.deepEqual(d.drive.calls.filter((c) => c.do === 'mouse').map((c) => [c.x, c.y]), [[350, 170]])
  assert.ok(d.drive.calls.findIndex((c) => c.do === 'front') < d.drive.calls.findIndex((c) => c.do === 'mouse'))
  await assert.rejects(d.run(t, 'pc_do', { steps: [{ action: 'click', at: [500, 50] }] }), /outside the last picture, which is 400 × 300/)
  d.drive.windows[0].w = 500
  await assert.rejects(d.run(t, 'pc_do', { steps: [{ action: 'click', at: [100, 50] }] }), /another size/)
  d.halt()
  assert.deepEqual(d.stopped, ['r'], 'Esc stops the room')
  d.pc.leave('r')
  assert.equal(d.seen.at(-1), 'dark')
})

// The helper is C# that Windows compiles on the person's PC the first time an agent needs it, so a
// mistake in it only shows there. Compiled here the same way, with the same assemblies.
test('pc: the helper compiles the way Windows compiles it on first use', { skip: process.platform !== 'win32' && 'only Windows compiles it' }, () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pc-helper-')), 'hands.cs')
  writeFileSync(file, readFileSync('electron/pc/hands.cs', 'utf8'))
  const shell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const r = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Add-Type -IgnoreWarnings -TypeDefinition ([IO.File]::ReadAllText('${file}')) -ReferencedAssemblies ${REFS.join(',')}; [WolfpackPc].FullName`], { encoding: 'utf8', windowsHide: true, timeout: 90e3 })
  assert.equal(r.stdout.trim(), 'WolfpackPc', (r.stderr || r.stdout).slice(0, 1200))
})

test('pc: a clock of the last input that software keeps at zero does not hold the mouse forever', async () => {
  // Some mouse and keyboard software keeps Windows' input clock at zero with nobody at the PC. Then the
  // hands count as off once the cursor has stood still with no key or button down for as long.
  // Calm long enough against the helper's 40 ms looks to tell a stuck clock from a wheel's gaps.
  const real = { calm: 200, patience: 700 }
  const still = desk({ access: 'full' })
  Object.assign(still.pc.times, real)
  still.drive.windows = [structuredClone(player)]
  still.drive.on.person = () => ({ idle: 0, x: 400, y: 300, held: false })
  const t = still.turn()
  await still.run(t, 'pc_look', { window: 'Spotify' })
  const r = await still.run(t, 'pc_do', { steps: [{ action: 'click', at: [100, 50] }] })
  assert.match(r.text, /^Did: clicked/)
  // A cursor that moves, a key that is down, or a wheel that leaves gaps in the clock is the person.
  for (const person of [(n: number) => ({ idle: 0, x: 400 + n, y: 300, held: false }), () => ({ idle: 0, x: 400, y: 300, held: true }), (n: number) => ({ idle: n % 2 ? 120 : 2, x: 400, y: 300, held: false })]) {
    const d = desk({ access: 'full' })
    Object.assign(d.pc.times, real)
    d.drive.windows = [structuredClone(player)]
    let n = 0
    d.drive.on.person = () => person(n++)
    const u = d.turn()
    await d.run(u, 'pc_look', { window: 'Spotify' })
    await assert.rejects(d.run(u, 'pc_do', { steps: [{ action: 'click', at: [100, 50] }] }), /The person is using the mouse/)
    assert.ok(!d.drive.did().includes('mouse'))
  }
})

test('pc: hands that stay on the mouse are not taken from it', async () => {
  const d = desk({ access: 'full' })
  d.drive.windows = [structuredClone(player)]
  d.drive.on.person = () => ({ idle: 3 })
  const t = d.turn()
  await d.run(t, 'pc_look', { window: 'Spotify' })
  await assert.rejects(d.run(t, 'pc_do', { steps: [{ action: 'key', key: 'space' }] }), /The person is using the mouse/)
  assert.ok(!d.drive.did().includes('keys') && !d.seen.length)
  // Text for a field that only takes the keyboard is typed there, in pieces, and Esc is let through.
  d.drive.on = { fill: () => ({ done: false, name: 'Notes', x: 5, y: 6, document: true }) }
  await d.run(t, 'pc_do', { steps: [{ action: 'type', on: 2, text: 'a'.repeat(500) }, { action: 'key', key: 'esc' }] })
  assert.deepEqual(d.drive.calls.filter((c) => c.do === 'type').map((c) => c.text.length), [240, 240, 20])
  assert.deepEqual(d.drive.did().filter((x) => x !== 'front'), ['fill', 'mouse', 'keys', 'type', 'type', 'type', 'keys'])
  assert.ok(d.seen.includes('esc let'))
})

test('pc: the first step that does not work ends the rest, and says why', async () => {
  const d = desk({ access: 'full' })
  d.drive.windows = [structuredClone(player)]
  const t = d.turn()
  await d.run(t, 'pc_look', { window: 'Spotify' })
  d.drive.on.fill = () => { throw new Held('password') }
  const r = await d.run(t, 'pc_do', { steps: [{ action: 'click', on: 1 }, { action: 'type', on: 2, text: 'x' }, { action: 'click', on: 1 }] })
  assert.match(r.text, /^Did: clicked “Play”\.\n/)
  assert.match(r.text, /Step 2 \(type\) did not work: That is a password field\. The person fills it in themselves: ask them to\. The steps after it were not taken\./)
  assert.equal(d.drive.did().filter((x) => x === 'press').length, 1)
  d.drive.on.press = () => { throw new Held('notype', { window: 1, title: '', exe: 'code.exe', app: 'Visual Studio Code', pid: 1 }) }
  await assert.rejects(d.run(t, 'pc_do', { steps: [{ action: 'click', on: 1 }] }), /Visual Studio Code takes only plain left clicks and scrolling from agents/)
  // A dropdown says what it offers instead of staying open.
  d.drive.on.press = () => ({ done: true, name: 'Kind', offers: [{ n: 8, name: 'Pizza' }, { n: 9, name: 'Pasta', state: 'selected' }] })
  assert.match((await d.run(t, 'pc_do', { steps: [{ action: 'click', on: 1 }] })).text, /“Kind” offers \[8\] “Pizza”, \[9\] “Pasta” \(selected\)/)
  // What a step opened is named, and a window that closed is not looked at.
  d.drive.on.press = () => { d.drive.windows = [{ window: 40, title: 'Sign in', exe: 'chrome.exe', app: 'Google Chrome', front: true }]; return { done: true, name: 'Log in' } }
  const gone = await d.run(t, 'pc_do', { steps: [{ action: 'click', on: 1 }] })
  assert.match(gone.text, /New on the screen: 2\. Google Chrome “Sign in”, in front/)
  assert.match(gone.text, /The window of Spotify is closed now\./)
})

test('pc: opening asks for the app, waits for its window and brings up what is open', async () => {
  const d = desk()
  d.drive.opens = (id) => (id === 'Spotify.exe' ? structuredClone(player) : undefined)
  const t = d.turn()
  const r = await d.run(t, 'pc_open', { what: 'spotify' })
  assert.deepEqual(d.asked.map((a) => a.what), ['Use Spotify'])
  assert.match(r.text, /^Opened Spotify\.\nWindow 1: Spotify “Premium”/)
  assert.deepEqual([d.drive.calls.find((c) => c.do === 'launch')!.target, d.drive.did()], ['Spotify.exe', ['launch', 'front']])
  await d.run(t, 'pc_open', { what: 'Spotify' })
  assert.equal(d.drive.calls.filter((c) => c.do === 'launch').length, 1, 'it was open already')
  assert.equal(d.asked.length, 1)
  // Someone at the keyboard keeps their window in front.
  d.drive.calls = []
  d.drive.idle = [4]
  await d.run(t, 'pc_open', { what: 'Spotify' })
  assert.ok(!d.drive.did().includes('front'))
  assert.match((await d.run(t, 'pc_open', { what: 'Rechner' })).text, /No window of it has come up yet/)
  await assert.rejects(d.run(t, 'pc_open', { what: 'KeePassXC' }), /off limits/)
  await assert.rejects(d.run(t, 'pc_open', { what: 'spotifi' }), /no app called “spotifi” in the Start menu\. There is Spotify\./)
  await assert.rejects(d.run(t, 'pc_open', { what: 'vscode://settings' }), /Only web, mail and settings links/)
  await assert.rejects(d.run(t, 'pc_open', { what: '\\\\nas\\share\\a.docx' }), /other computers/)
})

test('pc: documents open in their app; programs do not, and files outside the folder are asked about', async () => {
  const d = desk()
  const t = d.turn()
  mkdirSync(join(t.folder, 'docs'))
  for (const f of ['docs/plan.pdf', 'setup.exe', 'run.ps1', 'link.lnk']) writeFileSync(join(t.folder, f), 'x')
  d.drive.opens = (p) => ({ window: 30, title: 'plan.pdf - Google Chrome', exe: 'chrome.exe', app: 'Google Chrome', path: p })
  assert.match((await d.run(t, 'pc_open', { what: 'docs/plan.pdf' })).text, /^Opened plan\.pdf\./)
  assert.deepEqual(d.asked.map((a) => a.what), ['Use Google Chrome'])
  for (const f of ['setup.exe', 'run.ps1', 'link.lnk']) await assert.rejects(d.run(t, 'pc_open', { what: join(t.folder, f) }), /Programs and scripts/, f)
  await assert.rejects(d.run(t, 'pc_open', { what: 'C:\\nowhere\\x.pdf' }), /There is no C:/)
  const outside = join(mkdtempSync(join(tmpdir(), 'wolfpack-else-')), 'taxes.pdf')
  writeFileSync(outside, 'x')
  d.drive.windows = []
  await d.run(t, 'pc_open', { what: outside })
  assert.equal(d.asked[1].what, `Open ${outside}`)
  // Links go to the app that opens them, and settings are asked about as what they are.
  d.drive.windows = []
  await d.run(t, 'pc_open', { what: 'example.org' })
  assert.equal(d.drive.calls.findLast((c) => c.do === 'launch')!.target, 'https://example.org')
  assert.equal(d.asked.length, 2)
})

test('pc: the whole screen is its own question, and points in it belong to the app that lies there', async () => {
  const d = desk({ answers: ['once', 'deny'] })
  d.drive.windows = [structuredClone(player)]
  const t = d.turn()
  const r = await d.run(t, 'pc_look', { screen: 1 })
  assert.equal(d.asked[0].what, 'See your whole screen')
  assert.deepEqual([d.seen, r.text.split('\n')[0]], [['apart'], 'Looked at the whole screen.'])
  let lies = 0
  d.drive.on.point = () => (lies++ ? { window: 11, exe: 'spotify.exe', app: 'Spotify', title: '', pid: 1 } : { window: 13, exe: 'wolfpack.exe', app: 'Wolfpack', title: '', pid: 77, own: true })
  await assert.rejects(d.run(t, 'pc_do', { steps: [{ action: 'click', at: [10, 10] }] }), /declined/)
  assert.ok(d.drive.did().includes('aside') && !d.drive.did().includes('mouse'), 'Wolfpack moved out of the way, and nothing was clicked')
  const saved = desk({ access: 'full' })
  saved.drive.windows = [structuredClone(player)]
  const s = saved.turn()
  const pic = await saved.run(s, 'pc_look', { window: 'Spotify', file: 'shots/app' })
  assert.match(pic.text, /\nSaved shots\/app\.png$/)
  assert.ok(existsSync(join(s.folder, 'shots', 'app.png')))
  await assert.rejects(saved.run(s, 'pc_look', { window: 'Spotify', file: '../app.png' }), /outside the room's folder/)
})

test('pc: one room at a time, given back when it is done, and a stop is heard between steps', async () => {
  const d = desk({ access: 'full' })
  d.drive.windows = [structuredClone(player)]
  await d.run(d.turn('a'), 'pc_do', { window: 'Spotify', steps: [{ action: 'click', on: 1 }] })
  await assert.rejects(d.run(d.turn('b', { name: 'Codex' }), 'pc_do', { window: 'Spotify', steps: [{ action: 'click', on: 1 }] }), /Claude is using the PC in another room/)
  await d.run(d.turn('b'), 'pc_look', { window: 'Spotify' })
  // A helper in the same room is not kept out by the agent that called it.
  await d.run(d.turn('a', { who: 'codex', name: 'Codex' }), 'pc_do', { window: 'Spotify', steps: [{ action: 'click', on: 1 }] })
  d.pc.leave('a')
  await d.run(d.turn('b'), 'pc_do', { window: 'Spotify', steps: [{ action: 'click', on: 1 }] })
  d.pc.leave('b')
  let gone = false
  d.drive.on.press = () => { gone = true; return { done: true, name: 'Play' } }
  const before = d.drive.did().length
  await assert.rejects(d.run(d.turn('c', { gone: () => gone }), 'pc_do', { window: 'Spotify', steps: [{ action: 'click', on: 1 }, { action: 'click', on: 2 }] }), /Stopped/)
  assert.equal(d.drive.did().length, before + 1)
  d.pc.stop()
  assert.equal(d.drive.stopped, 1)
})

// ---- Pictures on their way to the agent

test('pc: a picture reaches an agent that works through tools of the room', async (t) => {
  const hands = new Hands()
  await hands.start()
  t.after(() => hands.stop())
  const answer: Reply = { text: 'Looked at Spotify.', images: [{ data: 'AAAA', type: 'image/jpeg' }] }
  const g = hands.grant([{ name: 'pc_look', description: 'x', input: {}, run: async () => answer }, { name: 'plain', description: 'x', input: {}, run: async () => 'words' }])
  const call = async (name: string) => (await (await fetch(g.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }) })).json()).result.content
  assert.deepEqual(await call('pc_look'), [{ type: 'text', text: 'Looked at Spotify.' }, { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' }])
  assert.deepEqual(await call('plain'), [{ type: 'text', text: 'words' }])
})

test('pc: each kind of API gets pictures its own way, and a model without eyes gets the words', async () => {
  const bench = (): Bench => ({ root: tmpdir(), access: 'workspace', run: async () => ({ code: 0, out: '', how: 'auto', reason: '' }), confirm: async () => true, more: [{ name: 'pc_look', description: 'See the PC', input: { window: { type: 'string' } }, required: [], run: async (a) => ({ text: `Looked at ${a.window}.`, images: [{ data: 'QUJD', type: 'image/png' }] }) }] })
  const bodies: any[] = []
  let answer: (n: number, body: any) => { status?: number; text: string }
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}
      if (req.url!.endsWith('/show')) return void res.end(JSON.stringify({ model_info: {}, capabilities: ['tools', ...(body.model === 'seer' ? ['vision'] : [])] }))
      bodies.push(body)
      const a = answer(bodies.length, body)
      res.writeHead(a.status ?? 200, { 'content-type': 'text/event-stream' })
      res.end(a.text)
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const kept = structuredClone(Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { ...v, prefer: undefined }])))
  const sse = (rows: unknown[]) => rows.map((r) => `data: ${JSON.stringify(r)}`).join('\n\n') + '\n\n'
  const ask = async (name: string, model = 'm') => { bodies.length = 0; PROVIDERS[name].base = base; return chat(name, 'k', model, 'sys', 'Look', new AbortController().signal, () => {}, [], '', { bench: bench(), onStep: () => {} }) }
  try {
    answer = (n) => ({ text: n === 1 ? sse([{ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'c', name: 'pc_look' } }, { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"window":"Spotify"}' } }]) : sse([{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Jazz' } }]) })
    const a = await ask('anthropic')
    assert.ok(bodies[0].tools.some((x: { name: string }) => x.name === 'pc_look'))
    assert.deepEqual(bodies[1].messages.at(-1).content[0].content, [{ type: 'text', text: 'Looked at Spotify.' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } }])
    assert.deepEqual([a.text, a.acts.map((x) => (x as { detail: string }).detail)], ['Jazz', ['Spotify']])
    const chatCall = sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'pc_look', arguments: '{"window":"Spotify"}' } }] } }] }]), chatText = sse([{ choices: [{ delta: { content: 'Jazz' } }] }])
    answer = (n) => ({ text: n === 1 ? chatCall : chatText })
    await ask('openai')
    assert.deepEqual(bodies[1].messages.slice(-2), [{ role: 'tool', tool_call_id: 'c', content: 'Looked at Spotify.' }, { role: 'user', content: [{ type: 'text', text: 'The picture that belongs to that result.' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }] }])
    answer = (n, b) => (n === 1 ? { text: chatCall } : JSON.stringify(b).includes('image_url') ? { status: 400, text: '{"error":{"message":"This model does not support image input"}}' } : { text: chatText })
    assert.equal((await ask('openrouter')).text, 'Jazz')
    assert.equal(bodies.length, 3)
    answer = (n) => ({ text: n === 1 ? sse([{ candidates: [{ content: { parts: [{ functionCall: { name: 'pc_look', args: { window: 'Spotify' } } }] } }] }]) : sse([{ candidates: [{ content: { parts: [{ text: 'Jazz' }] } }] }]) })
    await ask('google')
    assert.deepEqual(bodies[1].contents.at(-1).parts, [{ functionResponse: { name: 'pc_look', response: { result: 'Looked at Spotify.' } } }, { inlineData: { mimeType: 'image/png', data: 'QUJD' } }])
    answer = (n) => ({ text: JSON.stringify(n === 1 ? { message: { tool_calls: [{ function: { name: 'pc_look', arguments: { window: 'Spotify' } } }] }, done: true } : { message: { content: 'Jazz' }, done: true }) + '\n' })
    await ask('ollama', 'seer')
    assert.deepEqual(bodies[1].messages.at(-1).images, ['QUJD'])
    await ask('ollama', 'blind')
    assert.ok(!JSON.stringify(bodies[1]).includes('QUJD'))
  } finally {
    for (const [k, v] of Object.entries(kept)) PROVIDERS[k].base = v.base
    server.close()
  }
})

// ---- In a room

const initial = process.env.WOLFPACK_PATH
afterEach(() => { if (initial) process.env.WOLFPACK_PATH = initial; resetPath() })

test('pc: in a room the question shows, the answer counts, the steps are kept and the PC is given back', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wolfpack-pcroom-'))
  process.env.WOLFPACK_PATH = fakeBins(join(root, 'bin'), ['claude', 'codex'])
  process.env.WOLFPACK_PATH_ONLY = '1'
  resetPath()
  const { Store } = await import('../electron/store')
  const { Engine } = await import('../electron/room/engine')
  const { answer } = await import('../electron/shell')
  const hands = new Hands()
  await hands.start()
  t.after(() => hands.stop())
  const store = new Store(join(root, 'data'), { seal: (x: string) => x, open: (x: string) => x })
  const drive = new Fake()
  drive.windows = [structuredClone(player)]
  const left: string[] = []
  const pc = new Pc(drive, { begin() {}, wait() {}, end() {}, mark() {}, letEsc: (f) => f(), apart: (f) => f() }, { settings: () => store.settings.pc, always() {}, stop() {}, pid: 1 })
  const leave = pc.leave.bind(pc)
  pc.leave = (room) => { left.push(room); leave(room) }
  const told: string[] = []
  const engine = new Engine(store, { emit: () => {}, notify: (_t, body) => told.push(body), packs: () => [], pc }, hands)
  await engine.refresh()
  const room = engine.create({ crew: ['claude'], workspace: root })
  t.after(() => engine.stop(room.id))
  const say = (list: unknown[]) => `Tools: ${JSON.stringify(list)}`
  engine.send(room.id, say([{ name: 'pc_do', args: { window: 'Spotify', steps: [{ action: 'click', on: 1 }] } }]), 'workspace')
  const until = async (f: () => unknown) => { const from = Date.now(); while (!f()) { assert.ok(Date.now() - from < 10000, 'it took too long'); await new Promise((r) => setTimeout(r, 15)) } }
  await until(() => engine.live(room.id).runs.some((r) => r.state === 'asking'))
  const run = engine.live(room.id).runs[0]
  assert.deepEqual([run.command, run.asks?.always, run.who], ['Use Spotify', 'Allow every app here', 'claude'])
  assert.deepEqual(told, ['Allow Claude to use Spotify?'])
  answer(run.id, 'once')
  await engine.idle(room.id)
  const said = store.events(room.id).findLast((e) => e.kind === 'say')
  assert.deepEqual(said?.kind === 'say' && said.acts.map((a) => a.t === 'tool' && a.detail), ['clicked “Play”'])
  assert.ok(left.includes(room.id), 'the PC is free again after the turn')
  // The yes counts for the folder; Plan has no such tools.
  engine.send(room.id, say([{ name: 'pc_look', args: { window: 'Spotify' } }]), 'workspace')
  await engine.idle(room.id)
  assert.equal(drive.calls.filter((c) => c.do === 'press').length, 1)
  assert.match(JSON.stringify(store.events(room.id).at(-1)), /Looked at Spotify|"detail":"Spotify"/)
  engine.send(room.id, say([{ name: 'pc_look', args: {} }]), 'plan')
  await engine.idle(room.id)
  assert.match(JSON.stringify(store.events(room.id).at(-1)), /Unknown tool pc_look/)
  // Stop takes the question with it.
  engine.send(room.id, say([{ name: 'pc_open', args: { what: 'Rechner' } }]), 'workspace')
  await until(() => engine.live(room.id).runs.some((r) => r.state === 'asking'))
  engine.stop(room.id)
  await engine.idle(room.id)
  assert.ok(!drive.did().includes('launch') && !engine.live(room.id).runs.length)
  // The phone gets the same question with the same answers, and the screen when it asks for it.
  const { Remote } = await import('../electron/remote')
  store.setKey('telegram', '1:x')
  store.saveSettings({ remote: { on: true, chat: 5, access: 'workspace' } })
  type Sent = { method: string; body: any }
  const sent: Sent[] = [], updates: unknown[] = []
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.telegram.org/')) return real(url, init)
    const method = String(url).split('/').pop()!
    const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }))
    if (method === 'getMe') return ok({ username: 'lunch' })
    if (method === 'getUpdates') { await new Promise((r) => setTimeout(r, 10)); return ok(updates.splice(0)) }
    sent.push({ method, body: init?.body instanceof FormData ? init.body : JSON.parse(String(init?.body)) })
    return ok(true)
  }
  let shot: (() => Promise<{ data: string; type: string }>) | undefined = () => pc.shot()
  const remote = new Remote(store, engine, { emit() {}, defaults: () => ({ crew: ['claude'], workspace: root }), screen: () => shot?.() })
  await remote.start()
  t.after(() => remote.stop())
  drive.windows.push({ window: 12, title: 'x', exe: 'chrome.exe', app: 'Google Chrome' })
  engine.send(room.id, say([{ name: 'pc_look', args: { window: 'Chrome' } }]), 'workspace')
  await until(() => engine.live(room.id).runs.some((r) => r.state === 'asking'))
  await remote.forward(room.id, '')
  const asked = sent.at(-1)!.body
  assert.match(asked.text, /asks:\n\nUse Google Chrome\?\n\nIt is signed in to your accounts there\./)
  // As on the phone page: a yes from Telegram is for this once, never for good.
  const buttons = asked.reply_markup.inline_keyboard as { text: string; callback_data: string }[][]
  assert.deepEqual(buttons.map((r) => r.map((b) => b.text)), [['Allow', 'Don’t allow']])
  assert.ok(buttons.flat().every((b) => Buffer.byteLength(b.callback_data) <= 64), 'Telegram takes no longer ones')
  const tap = (data: string) => updates.push({ update_id: 1, callback_query: { id: 'q', data, message: { message_id: 1, chat: { id: 5 } } } })
  tap(buttons[0][0].callback_data.replace(/once$/, 'always'))
  await until(() => sent.some((s) => /on the computer/.test(s.body.text ?? '')))
  assert.ok(engine.live(room.id).runs.some((r) => r.state === 'asking'), 'a yes for good that Telegram never offered is refused')
  tap(buttons[0][0].callback_data)
  await engine.idle(room.id)
  assert.ok(drive.calls.some((c) => c.do === 'look' && c.window === 12))
  tap(buttons[0][0].callback_data)
  await until(() => sent.some((s) => s.body.text === 'That was answered already.'))
  // Nor is it kept for the folder, as a yes on the computer is: the next look asks again.
  engine.send(room.id, say([{ name: 'pc_look', args: { window: 'Chrome' } }]), 'workspace')
  await until(() => engine.live(room.id).runs.some((r) => r.state === 'asking'))
  answer(engine.live(room.id).runs[0].id, 'deny')
  await engine.idle(room.id)
  const write = (text: string, chat = 5) => updates.push({ update_id: 2, message: { message_id: 2, chat: { id: chat }, text } })
  write('/screen', 6)
  write('/screen')
  await until(() => sent.some((s) => s.method === 'sendDocument'))
  const docs = sent.filter((s) => s.method === 'sendDocument')
  assert.deepEqual([docs.length, docs[0].body.get('chat_id'), Buffer.from(await docs[0].body.get('document').arrayBuffer()).toString()], [1, '5', 'screen'])
  shot = undefined
  write('/screen')
  await until(() => sent.some((s) => /Working this PC is off/.test(s.body.text ?? '')))
  store.flush()
})
