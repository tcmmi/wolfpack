// Agents on the person's own PC: what they may touch, how their steps are read, and how what they
// see is put into words. Nothing here touches the PC; electron/pc does, with these rules.

export type PcApp = { exe: string; name: string }
export type PcSettings = { on?: boolean; never?: PcApp[] }

// ---- Apps

// Never opened, seen or used by an agent, whatever the mode: they hold every other key.
export const NEVER: PcApp[] = [
  { exe: '1password*', name: '1Password' }, { exe: 'bitwarden*', name: 'Bitwarden' }, { exe: 'keepass*', name: 'KeePass' }, { exe: 'lastpass*', name: 'LastPass' },
  { exe: 'dashlane*', name: 'Dashlane' }, { exe: 'enpass*', name: 'Enpass' }, { exe: 'nordpass*', name: 'NordPass' }, { exe: 'protonpass*', name: 'Proton Pass' },
  { exe: 'proton pass*', name: 'Proton Pass' }, { exe: 'roboform*', name: 'RoboForm' }, { exe: 'keeperpassword*', name: 'Keeper' }, { exe: 'authy*', name: 'Authy' },
  { exe: 'ledger live*', name: 'Ledger Live' }, { exe: 'trezor suite*', name: 'Trezor Suite' }, { exe: 'exodus*', name: 'Exodus' }, { exe: 'electrum*', name: 'Electrum' },
  { exe: 'credentialuibroker.exe', name: 'the Windows sign in' }, { exe: 'consent.exe', name: 'the administrator question' }, { exe: 'logonui.exe', name: 'the lock screen' },
  { exe: 'sechealthui.exe', name: 'Windows Security' }, { exe: 'securityhealth*', name: 'Windows Security' },
]

const TERMINALS = ['windowsterminal.exe', 'wt.exe', 'cmd.exe', 'powershell.exe', 'powershell_ise.exe', 'pwsh.exe', 'conhost.exe', 'openconsole.exe', 'mintty.exe', 'git-bash.exe', 'bash.exe', 'wsl.exe', 'wslhost.exe', 'ubuntu*', 'debian*', 'kali*', 'alacritty.exe', 'wezterm*', 'hyper.exe', 'tabby.exe', 'warp.exe', 'kitty.exe', 'putty.exe', 'kitty*', 'mobaxterm*', 'termius.exe', 'conemu*', 'cmder.exe', 'rio.exe', 'ghostty.exe']
const EDITORS = ['code.exe', 'code - insiders.exe', 'vscodium.exe', 'cursor.exe', 'windsurf.exe', 'zed.exe', 'idea64.exe', 'pycharm64.exe', 'webstorm64.exe', 'rider64.exe', 'clion64.exe', 'goland64.exe', 'phpstorm64.exe', 'rubymine64.exe', 'rustrover64.exe', 'datagrip64.exe', 'studio64.exe', 'devenv.exe', 'fleet.exe', 'antigravity.exe', 'kiro.exe', 'trae.exe']
// Where a line of text is a command: the Run box and the search in the Start menu.
const LAUNCHERS = ['explorer.exe:run', 'searchhost.exe', 'searchapp.exe', 'startmenuexperiencehost.exe', 'powertoys.powerlauncher.exe', 'powertoys.run.exe', 'flow.launcher.exe', 'wox.exe', 'raycast.exe']
// Typing there would run commands past the room's mode, which checks every command an agent gives.
export const NO_TYPING = [...TERMINALS, ...EDITORS, ...LAUNCHERS]

const BROWSERS = ['chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'opera*', 'vivaldi.exe', 'arc.exe', 'librewolf.exe', 'waterfox.exe', 'zen.exe', 'chromium.exe', 'comet.exe', 'thorium.exe', 'iexplore.exe']
const FILES = ['explorer.exe', 'totalcmd*', 'doublecmd.exe', 'xyplorer*', 'dopus.exe', 'files.exe', 'winscp.exe', 'filezilla.exe']
const SYSTEM = ['systemsettings.exe', 'store:einstellungen', 'store:settings', 'control.exe', 'mmc.exe', 'regedit.exe', 'taskmgr.exe', 'msconfig.exe', 'explorer.exe:shell']
const MONEY = /bank|sparkasse|trading|trader|metatrader|terminal64|binance|coinbase|kraken|etoro|robinhood|revolut|paypal|crypto|wallet|bitcoin|elster|wiso|taxfix/i

export const isAmong = (list: string[], exe: string) => list.some((x) => (x.endsWith('*') ? exe.startsWith(x.slice(0, -1)) : x === exe))

// The apps that stay closed to agents: Wolfpack's own list and what the person added.
export const neverOf = (s?: PcSettings) => [...NEVER, ...(s?.never ?? [])]
export function isNever(app: Partial<PcApp> & { id?: string }, s?: PcSettings) {
  const exe = (app.exe ?? '').toLowerCase(), name = (app.name ?? '').toLowerCase(), id = (app.id ?? '').toLowerCase()
  return neverOf(s).find((n) => {
    const word = n.exe.toLowerCase().replace(/\*$|\.exe$/g, '')
    return (!!exe && isAmong([n.exe.toLowerCase()], exe)) || (!!name && name === n.name.toLowerCase()) || (word.length > 3 && id.split(/[^a-z0-9 ]+/).some((p) => p.startsWith(word)))
  })
}

// What the person should know before they let an agent into an app.
export function noteOn(app: PcApp) {
  const exe = app.exe.toLowerCase()
  if (isAmong(TERMINALS, exe) || isAmong(EDITORS, exe) || /\b(?:terminal|powershell|command prompt|eingabeaufforderung|git bash|visual studio code)\b/i.test(app.name)) return 'It can only look and click there, not type: a terminal runs what is typed.'
  if (isAmong(BROWSERS, exe)) return 'It is signed in to your accounts there.'
  if (MONEY.test(`${exe} ${app.name}`)) return 'This looks like it is about money, so stay close.'
  if (isAmong(FILES, exe)) return 'It can open, move and delete files there.'
  if (isAmong(SYSTEM, exe)) return 'It can start programs or change settings there.'
  return ''
}

// The app somebody means: the name in the Start menu, or the id behind it, which stays English
// where Windows does not. Best match first.
export type StartApp = { name: string; id: string }
const ALIAS: Record<string, string> = { settings: 'immersivecontrolpanel', 'windows settings': 'immersivecontrolpanel', 'file explorer': 'microsoft.windows.explorer', explorer: 'microsoft.windows.explorer', edge: 'msedge', 'microsoft edge': 'msedge', calculator: 'windowscalculator', notepad: 'windowsnotepad', paint: 'paint', 'snipping tool': 'screensketch', photos: 'windows.photos', camera: 'windowscamera', clock: 'windowsalarms', mail: 'outlook', terminal: 'windowsterminal', store: 'windowsstore', 'microsoft store': 'windowsstore' }
export function findApps(list: StartApp[], what: string): StartApp[] {
  const q = what.trim().toLowerCase().replace(/\.exe$/, '')
  if (!q) return []
  const known = ALIAS[q], id = /^[\w.-]{4,}$/.test(q) ? q : ''
  // The part of an id that names the app: a program's file, or the package of a Store app.
  const isId = (a: StartApp, want: string) => a.id.toLowerCase().split(/[\\/!_]+/).some((p) => p.replace(/\.exe$/, '') === want || p.endsWith(`.${want}`) || p === `microsoft.${want}`)
  const words = q.split(/\s+/)
  const score = (a: StartApp) => {
    const n = a.name.toLowerCase()
    if (n === q) return 100
    // What takes an app off the PC again is never what was meant.
    if (/uninstall|deinstall|readme|help|hilfe|website|release notes/i.test(a.name) && !/uninstall|help|hilfe/.test(q)) return 0
    if (known && isId(a, known)) return 95
    if (id && isId(a, id)) return 90
    if (n.startsWith(`${q} `) || n.startsWith(`${q}:`)) return 80 - Math.min(20, n.length - q.length)
    if (new RegExp(`(?:^|\\W)${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\W|$)`).test(n)) return 60 - Math.min(20, n.length - q.length)
    if (words.length > 1 && words.every((w) => n.includes(w))) return 40
    if ([known, id].some((x) => x && a.id.toLowerCase().includes(x))) return 30
    return q.length > 3 && n.includes(q) ? 20 : 0
  }
  return list.map((a) => ({ a, s: score(a) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s).map((x) => x.a)
}

// The program behind an app in the Start menu, as far as its id says: the file at its end, or a
// guess from the name.
export function exeOf(app: StartApp) {
  const file = app.id.toLowerCase().split('\\').pop()!
  return /\.exe$/.test(file) ? file : `${app.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}.exe`
}

// Whether a window is the app somebody opened from the Start menu. A Store app is known by its
// package, a program by its file, anything else by its name.
export function sameApp(app: StartApp, w: { exe: string; app: string; title: string; path?: string }) {
  const id = app.id.toLowerCase(), path = (w.path ?? '').toLowerCase(), stem = w.exe.replace(/\.exe$/, '')
  if (id.endsWith(`\\${w.exe}`) || id === stem || (stem.length > 3 && id.split(/[^a-z0-9]+/).includes(stem))) return true
  const pack = id.match(/^([\w.-]+)_\w+!/)?.[1]
  if (pack) return path.includes(`\\${pack}_`) || (pack.split('.').pop()!.length > 5 && path.includes(pack.split('.').pop()!))
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const name = plain(app.name)
  return name.length > 1 && (plain(w.app) === name || stem === name.replace(/ /g, '') || (name.length > 3 && ` ${plain(w.app)} `.includes(` ${name} `)) || plain(w.title) === name)
}

// What a link or a path may be opened as. Programs are not opened by path: those are commands.
export const isLink = (s: string) => /^(?:https?:\/\/|mailto:|ms-settings:)\S+$/i.test(s) || /^(?:www\.)?[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|de|io|dev|app|ai|co|eu|uk|at|ch|fr|it|es|nl|tv|gg|me|info)(?:\/\S*)?$/i.test(s)
export const asLink = (s: string) => (/^[a-z][\w+.-]*:/i.test(s) ? s : `https://${s}`)
export const RUNS = /\.(?:exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|msi|msp|msix|appx|reg|scr|pif|cpl|jar|lnk|url|inf|application|gadget|py|pyw|rb|sh|chm|iso|img|vhdx?)$/i

// ---- Keys

const VK: Record<string, number> = {
  enter: 13, return: 13, tab: 9, esc: 27, escape: 27, space: 32, spacebar: 32, backspace: 8, delete: 46, del: 46, insert: 45, ins: 45, home: 36, end: 35, pageup: 33, pgup: 33, prior: 33, pagedown: 34, pgdn: 34, pgdown: 34, next: 34,
  up: 38, down: 40, left: 37, right: 39, arrowup: 38, arrowdown: 40, arrowleft: 37, arrowright: 39, uparrow: 38, downarrow: 40, leftarrow: 37, rightarrow: 39,
  ctrl: 17, control: 17, ctl: 17, cmd: 17, command: 17, shift: 16, alt: 18, option: 18, win: 91, windows: 91, super: 91, meta: 91, menu: 93, apps: 93, contextmenu: 93,
  capslock: 20, numlock: 144, scrolllock: 145, printscreen: 44, prtsc: 44, pause: 19, kpenter: 13,
  volumeup: 175, volumedown: 174, volumemute: 173, mute: 173, playpause: 179, medianext: 176, nexttrack: 176, mediaprevious: 177, previoustrack: 177, mediastop: 178,
}
const SIGNS: Record<string, string> = { plus: '+', minus: '-', comma: ',', period: '.', dot: '.', slash: '/', backslash: '\\', semicolon: ';', equal: '=', equals: '=', quote: "'", backtick: '`', grave: '`', bracketleft: '[', bracketright: ']' }
const NAMES: Record<number, string> = { 13: 'Enter', 9: 'Tab', 27: 'Esc', 32: 'Space', 8: 'Backspace', 46: 'Delete', 45: 'Insert', 36: 'Home', 35: 'End', 33: 'Page Up', 34: 'Page Down', 38: 'Up', 40: 'Down', 37: 'Left', 39: 'Right', 17: 'Ctrl', 16: 'Shift', 18: 'Alt', 91: 'Win', 93: 'Menu', 175: 'Volume up', 174: 'Volume down', 173: 'Mute', 179: 'Play', 176: 'Next track', 177: 'Previous track' }

export type Combo = { keys: (number | string)[]; name: string }

function one(raw: string): Combo {
  // "ctrl++" ends in the plus sign itself.
  const parts = raw.length > 1 && raw.endsWith('+') ? [...raw.slice(0, -1).split('+').filter(Boolean), '+'] : raw === '+' ? ['+'] : raw.split('+').filter(Boolean)
  const keys = parts.map((p): number | string => {
    const k = p.toLowerCase().replace(/[\s_-]+(?=.)/g, '')
    if (p.length === 1) return /[a-z0-9]/i.test(p) ? p.toUpperCase().charCodeAt(0) : p
    if (VK[k] !== undefined) return VK[k]
    if (SIGNS[k]) return SIGNS[k]
    const f = k.match(/^f(\d{1,2})$/)
    if (f && Number(f[1]) >= 1 && Number(f[1]) <= 24) return 111 + Number(f[1])
    throw new Error(`There is no key called “${p}”. Write keys like enter, tab, ctrl+s or alt+left.`)
  })
  if (!keys.length) throw new Error('Say which key, like enter or ctrl+s.')
  const name = keys.map((k) => (typeof k === 'string' ? k : NAMES[k] ?? (k > 111 && k < 136 ? `F${k - 111}` : String.fromCharCode(k)))).join('+')
  // The Run box and the menu with the administrator terminal are ways to run commands.
  if (keys.includes(91) && (keys.includes(82) || keys.includes(88))) throw new Error(`${name} opens a place to run commands. Open an app with pc_open, and run commands with your own command tool.`)
  if (keys.includes(91) && keys.includes(76)) throw new Error('Win+L locks the PC, and nobody but the person could unlock it.')
  if (keys.includes(17) && keys.includes(18) && keys.includes(46)) throw new Error('Windows keeps Ctrl+Alt+Delete for the person.')
  return { keys, name }
}
// "ctrl+k ctrl+s" is two in a row.
export const keysOf = (text: string): Combo[] => {
  const t = text.trim().replace(/\s*\+\s*(?=\S)/g, '+')
  if (!t) throw new Error('Say which key, like enter or ctrl+s.')
  if (VK[t.toLowerCase().replace(/[\s_-]+/g, '')] !== undefined) return [one(t)]
  return t.split(/\s+/).slice(0, 12).map(one)
}

// ---- Steps

export type PcStep =
  | { action: 'click' | 'double_click' | 'right_click' | 'move'; on?: number; at?: [number, number]; key?: string }
  | { action: 'drag'; at: [number, number]; to: [number, number] }
  | { action: 'scroll'; on?: number; at?: [number, number]; direction: 'up' | 'down' | 'left' | 'right'; amount: number }
  | { action: 'type'; text: string; on?: number }
  | { action: 'key'; key: string; times: number }
  | { action: 'wait'; seconds: number }

const MOST_STEPS = 20
const SAME: Record<string, string> = { left_click: 'click', press: 'click', tap: 'click', doubleclick: 'double_click', rightclick: 'right_click', context_click: 'right_click', mouse_move: 'move', hover: 'move', left_click_drag: 'drag', fill: 'type', write: 'type', input: 'type', enter_text: 'type', keypress: 'key', press_key: 'key', hotkey: 'key', keys: 'key', sleep: 'wait' }

const pair = (v: unknown): [number, number] | undefined => {
  if (typeof v === 'string') v = v.split(/[,\s]+/).map(Number)
  if (v && typeof v === 'object' && !Array.isArray(v) && 'x' in v && 'y' in v) v = [(v as { x: unknown }).x, (v as { y: unknown }).y]
  return Array.isArray(v) && v.length >= 2 && Number.isFinite(Number(v[0])) && Number.isFinite(Number(v[1])) ? [Math.round(Number(v[0])), Math.round(Number(v[1]))] : undefined
}
const num = (v: unknown) => { const n = typeof v === 'string' ? Number(v.replace(/[[\]]/g, '')) : v; return typeof n === 'number' && Number.isFinite(n) ? n : undefined }

// The steps an agent sent, checked before the first of them is taken: half of a wrong plan is worse
// than none of it. Names other tools use for the same thing are understood.
export function pcSteps(raw: unknown): PcStep[] {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { throw new Error('steps is a list of steps, such as [{"action": "click", "on": 12}].') } }
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : []
  if (!list.length) throw new Error('steps is a list of steps, such as [{"action": "click", "on": 12}].')
  if (list.length > MOST_STEPS) throw new Error(`At most ${MOST_STEPS} steps in one go. Look at the result, then send the next ones.`)
  return list.map((s, i): PcStep => {
    const o = (s ?? {}) as Record<string, unknown>
    const said = String(o.action ?? o.do ?? o.type ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_')
    const action = SAME[said] ?? said
    const where = `Step ${i + 1}`
    const on = num(o.on ?? o.ref ?? o.control ?? o.number), at = pair(o.at ?? o.start_coordinate ?? o.coordinate ?? o.position ?? (o.x !== undefined && o.y !== undefined ? [o.x, o.y] : undefined))
    const place = { ...(on !== undefined ? { on } : {}), ...(at && on === undefined ? { at } : {}) }
    switch (action) {
      case 'click': case 'double_click': case 'right_click': case 'move':
        if (on === undefined && !at) throw new Error(`${where} needs on, a control's number, or at, a point in the last picture.`)
        return { action, ...place, ...(typeof o.key === 'string' && o.key ? { key: o.key } : {}) }
      case 'drag': {
        const to = pair(o.to ?? o.end ?? o.end_coordinate ?? (o.start_coordinate ? o.coordinate : undefined))
        if (!at || !to) throw new Error(`${where}, a drag, needs at and to, two points in the last picture.`)
        return { action, at, to }
      }
      case 'scroll': {
        const d = String(o.direction ?? o.scroll_direction ?? 'down').toLowerCase()
        if (!['up', 'down', 'left', 'right'].includes(d)) throw new Error(`${where}: direction is up, down, left or right.`)
        return { action, ...place, direction: d as 'down', amount: Math.max(1, Math.min(40, Math.round(num(o.amount ?? o.scroll_amount) ?? 5))) }
      }
      case 'type':
        if (typeof o.text !== 'string') throw new Error(`${where} needs the text to type.`)
        if (o.text.length > 20000) throw new Error(`${where} is more than 20,000 characters. Put it in a file, or type it in parts.`)
        return { action, text: o.text, ...(on !== undefined ? { on } : {}) }
      case 'key': {
        const key = String(o.key ?? o.text ?? '')
        keysOf(key)
        return { action, key, times: Math.max(1, Math.min(50, Math.round(num(o.times ?? o.repeat) ?? 1))) }
      }
      case 'wait': return { action, seconds: Math.max(0.1, Math.min(10, num(o.seconds ?? o.duration) ?? 1)) }
    }
    throw new Error(`${where}: there is no action “${said || '(none)'}”. Use click, double_click, right_click, type, key, scroll, drag, move or wait.`)
  })
}

const cut = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t }
const quoted = (s: string, n = 40) => `“${cut(s, n)}”`

// Steps in words while they are being taken, from what the agent sent: control numbers mean nothing
// to the person, so they are left out.
export function pcWords(input: Record<string, unknown>): string {
  let steps: PcStep[]
  try { steps = pcSteps(input.steps) } catch { return '' }
  const words = steps.map((s) => (s.action === 'type' ? `type ${quoted(s.text, 30)}` : s.action === 'key' ? `press ${keysOf(s.key).map((k) => k.name).join(' ')}` : s.action === 'scroll' ? `scroll ${s.direction}` : s.action.replace('_', ' ')))
  return cut(words.filter((w, i) => w !== words[i - 1]).join(', '), 110)
}
// The first line of an answer says what was done, for the room to show.
export const DID = 'Did: ', OPENED = 'Opened ', LOOKED = 'Looked at '
// A call in words: while it runs from what was asked for, afterwards from what came of it.
export function pcDetail(tool: string, input: Record<string, unknown> = {}, raw = '') {
  const first = raw.replace(/^\s+/, '').split('\n')[0]
  for (const s of [DID, OPENED, LOOKED]) if (first.startsWith(s)) return cut(first.slice(s.length).replace(/\.$/, ''), 160)
  if (tool === 'pc_do') return pcWords(input)
  if (tool === 'pc_open') return typeof input.what === 'string' ? cut(input.what, 100) : ''
  return input.screen !== undefined ? 'the whole screen' : typeof input.window === 'string' && !/^\d+$/.test(input.window) ? cut(input.window, 60) : input.window === undefined && input.read === undefined && input.area === undefined ? 'what is open' : 'a window'
}
export const isPc = (name: string) => /(?:^|__|\.)pc_(?:open|look|do)$/.test(name)

// ---- What is in a window, in words

export type PcControl = { n: number; kind: string; name: string; hint?: string; value?: string; state?: string; x: number; y: number; write?: boolean; press?: boolean; secret?: boolean; focus?: boolean; off?: boolean }
// over: what follows belongs to a dialog or menu on top of the window; under: from here on the window itself.
export type PcItem = PcControl | { text: string } | { over: string } | { under: true }

export function controlLine(c: PcControl, at?: (x: number, y: number) => [number, number]) {
  const p = !c.name && at ? at(c.x, c.y) : undefined
  const more = [c.state, c.focus && 'has the cursor', c.off && 'greyed out', c.secret && 'password, only for the person'].filter(Boolean)
  return `[${c.n}] ${c.kind}${c.name ? ` ${quoted(c.name, 100)}` : p ? ` without a name, at ${p[0]}, ${p[1]}` : ''}${!c.name && c.hint ? ` (${c.hint})` : ''}${c.value ? `, holds ${quoted(c.value, 120)}` : ''}${more.length ? ` (${more.join(', ')})` : ''}`
}

// Everything in it, as short as it can be said. known: the controls the agent has been told about,
// and said the text, so that after a step it only hears what is new.
export function controlsText(items: PcItem[], o: { known?: Map<number, string>; said?: Set<string>; most?: number; at?: (x: number, y: number) => [number, number] } = {}) {
  const most = o.most ?? 6500
  const lines: string[] = []
  const lately = new Map<number, string>()
  const said = new Set<string>()
  let size = 0, left = 0
  let text: string[] = []
  const put = (l: string) => { if (size + l.length > most) { left++; return false } lines.push(l); size += l.length + 1; return true }
  const flush = () => { if (text.length) put(`text: ${cut(text.join(' · '), 600)}`); text = [] }
  for (const i of items) {
    if ('over' in i) { flush(); if (!o.known) put(i.over ? `On top, ${quoted(i.over, 80)}:` : 'On top:'); continue }
    if ('under' in i) { flush(); if (!o.known) put('Behind it:'); continue }
    if ('text' in i) { said.add(i.text); if (!o.known || !o.said?.has(i.text)) text.push(cut(i.text, 200)); continue }
    const l = controlLine(i, o.at)
    lately.set(i.n, l)
    if (o.known?.get(i.n) === l) continue
    flush()
    if (put(l) || !o.known) continue
    lately.delete(i.n)
  }
  flush()
  const gone = o.known ? [...o.known.keys()].filter((n) => !lately.has(n)) : []
  return { text: lines.join('\n'), lately, said, gone, left }
}
