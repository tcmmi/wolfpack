import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Mark, still } from '../ui/bits'
import { Menu, ModePicker } from '../ui/Access'
import { CrewMenu } from '../ui/ModelPicker'
import { ThinkingPill } from '../ui/Thinking'
import { Waiting } from '../ui/Pictures'
import { huntOf } from '../../shared/hunt'
import { setupOf } from '../../shared/setup'
import { FILES_ONLY } from '../../shared/pictures'
import { IconClip, IconClock, IconClose, IconEdit, IconFile, IconFolder, IconJump, IconOptimize, IconSplit, IconStudio, IconStop, IconUp } from '../ui/icons'
import { agentOf, desk, machine, mod, reason, unavailable, useApp, type Access } from '../lib/desk'
import { deepest } from '../lib/levels'
import { lowOn } from '../lib/low'
import { follow } from '../lib/fit'
import { PLAYBOOKS, fillPlaybook } from '../../shared/skills'
import { addOpenCode, hasOpenCode, openCodeFound } from './Connect'
import { draftOf, remember, saveDraft, sentIn } from '../lib/drafts'
import { fit, mention as mentionOf, type Found } from '../../shared/finder'
import { isBig, pastedLines, savePaste } from '../lib/pastes'
import { HOME, put, take as takeKept, type Kept } from '../lib/stash'
import { PasteChips } from '../ui/Pastes'
import { StashMenu } from '../ui/Stash'
import { nameOf } from '../../shared/pictures'


type Suggestion = { key: string; label: string; hint: string; insert: string; mark?: string; icon?: ReactNode; run?: () => void }
// A message of one's own that is being changed to go again: the room carries on from before it.
// fresh: the folder was saved before it. changed: how many files differ from then, once known.
export type Replacing = { id: string; n: number; title: string; text: string; files?: string[]; fresh: boolean; changed: number | null }
type Command = { name: string; agent: string; from: string; description: string; kind: 'prompt' | 'skill' }

// While the room is busy, Enter queues a message to go when the crew is done and Send now (Ctrl or
// Cmd with Enter) stops what runs and sends it at once. Stop stays in reach the whole time.
// asking: an agent is holding its turn for an answer, so what is typed here is that answer.
export function Composer({ crew, setCrew, onSend, onSendNow, working = '', asking = '', askingAt = '', queued = 0, access, setAccess, busy = false, onStop, arena = false, setArena, studio = false, setStudio, opt = false, setOpt, draft, autoFocus = true, placeholder, pack, folder, room, onBackground, replacing, onRedo, onLeave, onAside, onSetup }: {
  crew: string[]; setCrew: (c: string[]) => void; onSend: (t: string, files?: string[]) => void; onSendNow?: (t: string, files?: string[]) => void; working?: string; asking?: string; askingAt?: string; queued?: number; access: Access; setAccess: (a: Access) => void
  busy?: boolean; onStop?: () => void; arena?: boolean; setArena?: (a: boolean) => void; studio?: boolean; setStudio?: (on: boolean) => void; opt?: boolean; setOpt?: (on: boolean) => void; draft?: { text: string; files?: string[]; n: number; merge?: boolean }; autoFocus?: boolean; placeholder?: string; pack?: string; folder?: string; room?: string
  // Home: Ctrl+Enter starts the room and leaves the person where they are.
  onBackground?: (t: string, files?: string[]) => Promise<boolean>
  replacing?: Replacing; onRedo?: (t: string, files: string[] | undefined, restore: boolean) => void; onLeave?: () => void
  // /btw: a question asked beside the room.
  onAside?: (question: string) => void
  // /setup: what fits the project in the folder. Nothing else goes with it, so it is sent at once.
  onSetup?: () => void
}) {
  const key = room ?? HOME
  // Home keeps its draft under the key drafts.ts reserves for it.
  const slot = room ?? 'new'
  const [text, setText] = useState(() => draftOf(slot)?.text || '')
  const [files, setFiles] = useState<string[]>(() => draftOf(slot)?.files || [])
  useEffect(() => { if (!replacing) saveDraft(slot, { text, files }) }, [slot, text, files, !replacing])
  const sent = sentIn(room)
  // Where the up arrow stands in the sent messages; -1 is the box as it was typed.
  const [past, setPast] = useState(-1)
  const [over, setOver] = useState(false)
  const addFiles = (paths: string[]) => setFiles((f) => [...new Set([...f, ...paths.filter(Boolean)])].slice(0, 12))
  const attach = async () => addFiles(await desk.call('attach'))
  // Something the box could not do, said where the person is looking.
  const [oops, setOops] = useState('')
  // A long paste is kept as a file, unless it came by Ctrl+Shift+V, which pastes it as text.
  const asText = useRef(0)
  const keepPaste = (t: string) => savePaste(t, folder).then((p) => { setOops(''); addFiles([p]) }, (e) => { setOops(reason(e)); setText((now) => now + t) })
  const pastes = files.filter((f) => pastedLines(f) !== null)
  const others = files.filter((f) => pastedLines(f) === null)
  // The box put aside with its attachments, and a message put aside brought back in its place.
  const aside = () => {
    if (!text.trim() && !files.length) return false
    put(key, text, files)
    setText(''); setFiles([]); setCaret(0); setPast(-1); setOops('')
    return true
  }
  const bring = (k: Kept) => {
    takeKept(k.id)
    if (text.trim() || files.length) put(key, text, files)
    setText(k.text); setFiles(k.files.slice(0, 12)); setCaret(k.text.length); setPast(-1)
    place.current = k.text.length
    requestAnimationFrame(() => area.current?.focus())
  }
  const asideNow = useRef(aside)
  asideNow.current = aside
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 's' || document.querySelector('.scrim')) return
      // Inside an editor Ctrl+S saves the file: the room's file editor has taken the key already.
      if (e.defaultPrevented || (e.target as HTMLElement)?.closest?.('.cm-editor,[data-editor],.monaco-editor')) return
      if (asideNow.current()) e.preventDefault()
    }
    const menu = () => { asideNow.current() }
    addEventListener('keydown', on)
    addEventListener('lb:putaside', menu)
    return () => { removeEventListener('keydown', on); removeEventListener('lb:putaside', menu) }
  }, [])
  // Changing an earlier message: what was in the box comes back when the person leaves it again.
  const previous = useRef<{ text: string; files: string[] } | null>(null)
  const [restore, setRestore] = useState(false)
  useEffect(() => {
    if (!replacing) return
    previous.current = { text, files }
    setRestore(false)
    setText(replacing.text); setFiles(replacing.files ?? []); setCaret(replacing.text.length); setPast(-1)
    place.current = replacing.text.length
    requestAnimationFrame(() => area.current?.focus())
  }, [replacing?.n])
  const leave = () => {
    const was = previous.current
    previous.current = null
    if (was) { setText(was.text); setFiles(was.files); setCaret(was.text.length) }
    onLeave?.()
  }
  // Dropped files keep their path; pasted images have none, so they are written to the folder.
  const take = async (list: FileList | null) => {
    if (!list?.length) return false
    const out: string[] = []
    for (const f of Array.from(list)) {
      const path = desk.pathOf?.(f)
      if (path) { out.push(path); continue }
      if (!f.type.startsWith('image/')) continue
      const data = await new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = () => done(''); r.readAsDataURL(f) })
      const saved = data && await desk.call('attach:data', data, f.type.split('/')[1] || 'png', folder).catch(() => null)
      if (saved) out.push(saved)
    }
    addFiles(out)
    return out.length > 0
  }
  // Words quoted from the room go under whatever is already typed, with the caret after them.
  useEffect(() => {
    const quoted = (e: Event) => {
      const q = (e as CustomEvent<string>).detail
      setText((now) => (now.trim() ? `${now.replace(/\s+$/, '')}\n\n${q}` : q))
      // At once, so what is typed next is not lost before the box has grown.
      area.current?.focus()
      requestAnimationFrame(() => { const el = area.current; if (!el) return; el.focus(); el.setSelectionRange(el.value.length, el.value.length); el.scrollTop = el.scrollHeight })
    }
    // A command to use goes in front of it, in place of one that stands there already.
    const command = (e: Event) => {
      const c = `${(e as CustomEvent<string>).detail} `
      setText((now) => c + now.replace(/^\/[\w:-]+\s*/, ''))
      place.current = c.length
      area.current?.focus()
    }
    // Words selected in the chat go after /btw, for a question about them beside the room.
    const aside = (e: Event) => {
      setText(`/btw ${(e as CustomEvent<string>).detail}`)
      area.current?.focus()
      requestAnimationFrame(() => { const el = area.current; if (!el) return; el.focus(); el.setSelectionRange(el.value.length, el.value.length); el.scrollTop = el.scrollHeight })
    }
    addEventListener('lb:quote', quoted)
    addEventListener('lb:command', command)
    addEventListener('lb:aside', aside)
    return () => { removeEventListener('lb:quote', quoted); removeEventListener('lb:command', command); removeEventListener('lb:aside', aside) }
  }, [])
  const takeRef = useRef(take)
  takeRef.current = take
  useEffect(() => {
    const dropped = (e: Event) => { takeRef.current((e as CustomEvent<FileList>).detail); area.current?.focus() }
    // A picture already in the room, asked for from its viewer or its menu.
    const again = (e: Event) => { addFiles((e as CustomEvent<string[]>).detail); area.current?.focus() }
    addEventListener('lb:files', dropped)
    addEventListener('lb:attach', again)
    return () => { removeEventListener('lb:files', dropped); removeEventListener('lb:attach', again) }
  }, [])
  const [at, setAt] = useState(0)
  const [caret, setCaret] = useState(0)
  // Where the caret goes after text is put in for the person, set before the next key can land.
  const place = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (place.current === null || !area.current) return
    area.current.setSelectionRange(place.current, place.current)
    place.current = null
  }, [text])
  const area = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // The crew as it is now, for a menu action that finishes after an await.
  const crewNow = useRef(crew)
  crewNow.current = crew
  const agents = useApp((s) => s.agents)
  const limits = useApp((s) => s.limits)
  const models = useApp((s) => s.settings.models)
  // Prompt optimization is off by default and only switched on in Settings; until then the pill
  // and the /optimize command are not there to reach for.
  const optOn = useApp((s) => s.settings.promptOpt?.on === true)
  const optToggle = optOn ? setOpt : undefined
  const connectors = useApp((s) => s.settings.connectors) ?? []
  const skills = useApp((s) => s.skills)
  const packs = useApp((s) => s.packs)
  useApp((s) => s.ledger)
  // The slash commands set up in the person's agents, here and in this folder. Looked for again when
  // the list opens and when a skill is installed: one the crew just wrote is on it as well.
  const [commands, setCommands] = useState<Command[]>([])
  const slashing = text.startsWith('/')
  useEffect(() => {
    let on = true
    const look = () => desk.call('commands', folder).then((c: Command[]) => { if (on && Array.isArray(c)) setCommands(c) }, () => {})
    look()
    const off = desk.on('skill:changed', look)
    return () => { on = false; off() }
  }, [folder, slashing])

  useEffect(() => {
    if (!draft) return
    // Text handed back from the queue goes in front of anything typed since, not over it.
    setText((now) => (draft.merge && now.trim() ? `${draft.text}\n\n${now}` : draft.text))
    if (draft.files) setFiles((now) => (draft.merge ? [...draft.files!, ...now] : draft.files!))
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(draft.text.length, draft.text.length) })
  }, [draft])
  // grow: the text only grew at its end, so the box can only get taller. It is then fitted without
  // letting it shrink first, which moved everything above it and in a long room laid the whole
  // chat out twice for every letter.
  const fit = (grow = false) => {
    const el = area.current
    if (!el) return
    if (!grow) el.style.height = 'auto'
    // At most a quarter of the window, so a long draft leaves the conversation in view.
    el.style.height = Math.min(el.scrollHeight, 240, Math.max(96, Math.round(innerHeight / 4))) + 'px'
  }
  const fitted = useRef('')
  useLayoutEffect(() => { fit(!!fitted.current && text.startsWith(fitted.current)); fitted.current = text }, [text])
  // A narrower window wraps the text or the hint onto more lines, so the box fits again when its
  // width changes. Only width: reacting to its own new height would loop.
  useEffect(() => {
    const el = area.current
    if (!el) return
    let width = el.offsetWidth
    const ro = new ResizeObserver(() => { if (el.offsetWidth !== width) { width = el.offsetWidth; fit() } })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === '/' && !document.querySelector('.scrim') && !(e.target as HTMLElement)?.isContentEditable && (e.target as HTMLElement)?.tagName !== 'TEXTAREA' && (e.target as HTMLElement)?.tagName !== 'INPUT') { e.preventDefault(); area.current?.focus() }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const [shut, setShut] = useState<string | null>(null)
  const before = text.slice(0, caret)
  const mention = before.match(/(^|\s)@("[^"\n]*|[\w./\\-]*)$/)
  const asked = mention ? mention[2].replace(/^"/, '') : ''
  // The room's files and folders that fit what follows the @. The call is answered a moment later,
  // so what shows is always for the words typed last.
  const [found, setFound] = useState<{ q: string; list: Found[] }>({ q: '', list: [] })
  useEffect(() => {
    if (!mention) return
    let on = true
    const t = setTimeout(() => {
      // In a room the file finder beside the chat answers; the folders the hits stand in are added. On Home
      // there is no room yet, so the chosen folder is looked in.
      const look: Promise<Found[]> = room ? desk.call('files:find', room, asked, 8).then((l: Found[]) => withFolders(l, asked)) : desk.call('box:find', null, folder ?? '', asked, 8)
      look.then((list) => { if (on && Array.isArray(list)) setFound({ q: asked, list }) }, () => { if (on) setFound({ q: asked, list: [] }) })
    }, 70)
    return () => { on = false; clearTimeout(t) }
  }, [!!mention, asked, room, folder])
  // A command of the person's own with the same name comes first, and a message that is being changed
  // is sent the usual way.
  const setup = replacing || commands.some((c) => c.name === 'setup') ? undefined : onSetup
  const settingUp = !!setup && setupOf(text.trim())
  // What the Skill researcher is to look for is no longer the name of a command.
  const slash = /^\/skills\s/i.test(before) ? null : before.match(/^\/([\w: -]*)$/)
  let suggestions: Suggestion[] = []
  if (mention) {
    // The crew first, then anyone else who is ready: @ brings them in for this message.
    const q = asked.toLowerCase()
    const others = agents.filter((a) => a.ready && !crew.includes(a.id)).map((a) => a.id)
    const who = /^[\w-]*$/.test(q) && !mention[2].startsWith('"') ? [...crew, ...others].map((id) => agentOf(id, agents)).filter((a) => a.id.startsWith(q) || a.short.toLowerCase().startsWith(q))
      .map((a) => ({ key: a.id, label: a.short, hint: crew.includes(a.id) ? a.good : `Joins for this message. ${a.good}`, insert: `@${a.id} `, mark: a.mark })) : []
    // Then files and folders: changed and lately touched ones first.
    const files = (found.q === asked ? found.list : []).map((f) => {
      const name = nameOf(f.path.replace(/\/$/, ''))
      const dir = f.path.slice(0, f.path.length - name.length - (f.folder ? 1 : 0)).replace(/\/$/, '')
      return { key: `f-${f.path}`, label: f.folder ? `${name}/` : name, hint: [dir || 'Top of the folder', f.changed && 'changed'].filter(Boolean).join(' · '), insert: `${mentionOf(f.path)} `, icon: <i className="filemark">{f.folder ? <IconFolder /> : <IconFile />}</i> }
    })
    suggestions = [...who, ...files].slice(0, 12)
  } else if (slash) {
    const q = slash[1].toLowerCase()
    const checks = packs.find((p) => p.id === pack)?.checks ?? []
    const own = (c: Command) => (crew.includes(c.agent) ? 0 : 1)
    suggestions = ([
      ...builtins(setAccess, setStudio, studio, setArena, arena, !!onAside && !commands.some((c) => c.name === 'btw'), optToggle, opt, setup).filter((b) => b.key.slice(2).startsWith(q.trim())),
      ...[...commands].sort((a, b) => own(a) - own(b)).map((c) => ({ key: `c-${c.agent}-${c.name}`, label: `/${c.name}`, hint: `${c.from}${c.description ? ` · ${c.description}` : ''}`, insert: `/${c.name} `, mark: agentOf(c.agent, agents).mark })),
      ...checks.map((c) => ({ key: c.command, label: c.label, hint: c.command, insert: `!${c.command}` })),
      ...skills.map((s) => ({ key: s.id, label: s.name, hint: `Skill, ${s.steps.length} step${s.steps.length === 1 ? '' : 's'}`, insert: `${s.brief}\n\nSteps that worked last time:\n${s.steps.map((x) => `- ${x}`).join('\n')}` })),
      ...PLAYBOOKS.map((p) => ({ key: `p-${p.id}`, label: p.name, hint: `${p.field} · ${p.line}`, insert: fillPlaybook(p, '') })),
    ] as Suggestion[]).filter((s) => s.run || s.label.toLowerCase().includes(q) || s.hint.toLowerCase().includes(q)).slice(0, 10)
  }
  // Escape puts the list away until the text changes.
  if (shut === before) suggestions = []
  const pickSuggestion = (s: Suggestion) => {
    if (s.run) {
      s.run()
      // What stands behind the caret is a message of its own and stays, but not the end of the command itself.
      const rest = text.slice(caret), word = /^[\w-]*/.exec(rest)![0]
      setText(rest.slice(s.label.toLowerCase().startsWith((before + word).toLowerCase()) ? word.length : 0).trimStart())
      place.current = 0
      setCaret(0)
      return
    }
    const start = mention ? caret - mention[2].length - 1 : 0
    const next = text.slice(0, start) + s.insert + text.slice(caret)
    setText(next)
    const pos = start + s.insert.length
    place.current = pos
    setCaret(pos)
  }

  // The list opens above the box, or below it when there is no room, and keeps the chosen row in view.
  // Rows without a mark keep its place when others have one, so the names line up.
  const marked = suggestions.some((x) => x.mark)
  const listing = suggestions.length
  useLayoutEffect(() => {
    if (list.current) return follow(list.current, list.current.parentElement!)
  }, [listing > 0])
  useLayoutEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }) }, [at, listing])

  const shell = text.startsWith('!')
  // What is to be found skills for, once /skills stands in front. Nothing yet: nothing to send.
  const needs = huntOf(text.trim())
  const lacking = needs?.length === 0
  // Expanding a command waits on the main process; a second Enter in that moment sends nothing.
  // A message is on its way from the moment Enter is pressed until the box is empty again, so a
  // second Enter in between, which still sees the old text, sends nothing.
  const sending = useRef(false)
  useEffect(() => { sending.current = false }, [text, files])
  const submit = async (now = false, background = false) => {
    if ((!text.trim() && !files.length) || lacking || sending.current) return
    sending.current = true
    let message = text.trim() || FILES_ONLY
    if (replacing && onRedo) {
      // What was in the box before the change comes back to it.
      const was = previous.current ?? { text: '', files: [] }
      previous.current = null
      onRedo(message, files.length ? files : undefined, restore && replacing.fresh)
      setText(was.text); setFiles(was.files); setCaret(was.text.length); setPast(-1)
      place.current = was.text.length
      return
    }
    // A question beside the room: answered next to it, never sent into it. A command of the person's
    // own with the same name comes first.
    const btw = message.match(/^\/btw(?:\s+([\s\S]*))?$/i)
    if (btw && onAside && !commands.some((c) => c.name === 'btw')) {
      sending.current = false
      if (!btw[1]?.trim()) return setOops('Ask something after /btw, and it is answered beside the room.')
      setOops('')
      onAside(btw[1].trim())
      setText(''); setCaret(0); setPast(-1)
      return
    }
    // A slash command runs in Wolfpack, or becomes the instructions it stands for; an unknown one
    // goes as typed, and so does /setup for a room that starts in the background.
    const cmd = needs || (background && settingUp) ? null : message.match(/^\/([\w:-]+)(?:\s+([\s\S]*))?$/)
    if (cmd) {
      const b = builtins(setAccess, setStudio, studio, setArena, arena, false, optToggle, opt, setup).find((x) => x.key.slice(2) === cmd[1].toLowerCase())
      if (b?.run && !cmd[2]) { b.run(); setText(''); setCaret(0); return }
      const matches = commands.filter((c) => c.name === cmd[1])
      const c = matches.find((x) => x.agent === crew[0]) ?? matches.find((x) => crew.includes(x.agent)) ?? matches[0]
      if (c) message = (await desk.call('commands:expand', folder, c.agent, c.name, cmd[2] ?? '', crew[0]).catch(() => null)) ?? message
    }
    // A room started in the background keeps the words if it could not be started.
    if (background && onBackground) { if (!(await onBackground(message, files.length ? files : undefined))) { sending.current = false; return } }
    else (now && onSendNow ? onSendNow : onSend)(message, files.length ? files : undefined)
    remember(room, text.trim())
    // Home's draft goes with the room that starts from it.
    if (!room) saveDraft(slot, null)
    setOops('')
    setPast(-1)
    setText('')
    setFiles([])
    setCaret(0)
  }
  const has = !!text.trim() || files.length > 0
  const who = working || 'the crew'
  const ready = crew.filter((id) => !unavailable(agentOf(id, agents)))
  const low = lowOn(ready, limits, (id) => agentOf(id, agents).short, models)
  const toggle = (id: string) => setCrew(crew.includes(id) ? (crew.length > 1 ? crew.filter((w) => w !== id) : crew) : [...crew, id])
  const listed = [...agents].filter((a) => a.found || crew.includes(a.id)).sort((a, b) => Number(!!unavailable(a)) - Number(!!unavailable(b)))

  // Picking one of the two deepest thinking levels sends a light once round the box. It sets off from
  // the button the level stands on and runs clockwise; `from` is that place on the way round.
  const box = useRef<HTMLDivElement>(null)
  // The row of buttons gives way in steps, as far as it must and no further, before it would run past
  // the box: while agents work it holds Stop, Send now and Queue as well. Measured before it is painted.
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    const fitRow = () => {
      let step = 0
      el.dataset.tight = '0'
      while (el.scrollWidth > el.clientWidth + 1 && step < 4) el.dataset.tight = String(++step)
    }
    // Measuring in the very frame of a change (a resize, the text zoom) reads the widths as they
    // were, so the row can settle one step too few and nothing asks again: the box's width never
    // changes after that. One laid-out frame later it is measured as it stands, and a late font
    // is asked for once too.
    let live = true
    let raf = 0
    const soon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => requestAnimationFrame(() => { if (live) fitRow() })) }
    fitRow()
    soon()
    document.fonts?.ready.then(() => { if (live) fitRow() }).catch(() => {})
    let width = el.clientWidth
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; soon() } })
    ro.observe(el)
    addEventListener('resize', soon)
    // Words that arrive after the row was measured (a label, a note) widen it at the same box
    // width, which no resize announces. A menu opening inside the row is not the row changing,
    // and its own width must never be measured as the row's.
    const inMenu = (n: Node) => { const e = n.nodeType === 1 ? (n as Element) : n.parentElement; return !!e && (e.classList.contains('menu') || !!e.closest('.menu')) }
    const counts = (m: MutationRecord) => { const nodes = [...m.addedNodes, ...m.removedNodes]; return !inMenu(m.target) && !(nodes.length && nodes.every(inMenu)) }
    const mo = new MutationObserver((ms) => { if (ms.some(counts)) soon() })
    mo.observe(el, { childList: true, subtree: true, characterData: true })
    return () => { live = false; cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); removeEventListener('resize', soon) }
  }, [busy, has, !!asking, crew.length, shell, access, ready.length, low?.text, !!setArena, !!setStudio, opt])
  const [beam, setBeam] = useState<{ level: string; from: number; n: number } | null>(null)
  const shine = (level: string) => {
    if (!deepest(level) || still() || !box.current) return
    const { x, width, height } = box.current.getBoundingClientRect()
    const pill = box.current.querySelector('.thinkmenu .pill')?.getBoundingClientRect()
    const along = pill ? pill.x + pill.width / 2 - x : width / 2
    setBeam((was) => ({ level, from: ((2 * width + height - along) / (2 * (width + height))) * 100, n: (was?.n ?? 0) + 1 }))
  }

  return (
    <div ref={box} className={`composer${shell ? ' shell' : ''}${arena ? ' arena' : ''}${over ? ' over' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { setOver(false); if (e.dataTransfer.files.length) { e.preventDefault(); take(e.dataTransfer.files) } }}>
      {replacing && (
        <div className="redoing" role="group" aria-label="Changing an earlier message">
          <p><IconEdit /><span>Changing <q>{replacing.title}</q></span><button type="button" className="iconbtn" onClick={leave} aria-label="Leave without changing it" title="Leave without changing it (Esc)"><IconClose /></button></p>
          <p className="how">Sending replaces it and takes what came after out of the chat. You can undo it.
            {replacing.fresh
              ? <button type="button" role="switch" aria-checked={restore} className="folderswitch" onClick={() => setRestore(!restore)}>{restore ? `The folder is put back as it was before it${replacing.changed ? `, ${replacing.changed} file${replacing.changed > 1 ? 's' : ''} change` : ''}. Keep it as it is` : 'The folder stays as it is. Put it back as it was before that message'}</button>
              : <span> The folder stays as it is: no copy of it was saved before that message.</span>}
          </p>
        </div>
      )}
      {others.length > 0 && (
        <Waiting files={others} drop={(f) => { setFiles(files.filter((x) => x !== f)); area.current?.focus() }} />
      )}
      <PasteChips files={pastes} drop={(f) => { setFiles(files.filter((x) => x !== f)); area.current?.focus() }}
        text={(f, body) => { setFiles(files.filter((x) => x !== f)); setText((now) => now.slice(0, caret) + body + now.slice(caret)); place.current = caret + body.length; area.current?.focus() }} />
      {oops && <p className="boxoops" role="alert">{oops}</p>}
      {suggestions.length > 0 && (
        <div className="suggest" role="listbox" aria-label={mention ? "Agents, files and folders" : "Commands and skills"} ref={list}>
          {suggestions.map((s, i) => (
            <button key={s.key} role="option" aria-selected={i === at % suggestions.length} className={i === at % suggestions.length ? 'on' : ''}
              onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); pickSuggestion(s) }}>
              {s.mark ? <Mark seed={s.mark} size={12} /> : s.icon ?? (marked && <i className="nomark" />)}<b>{s.label}</b><span>{s.hint}</span>
            </button>
          ))}
        </div>
      )}
      <textarea ref={area} value={text} rows={1} autoFocus={autoFocus} spellCheck
        // Short with a count, so it stays on one line in a narrow window.
        placeholder={asking ? askingAt ? `${asking}’s ${askingAt}: pick above, or write it here` : `${asking} is waiting for your answer. Pick one above, or write it here.` : busy ? `${who === 'the crew' ? 'The crew is' : `${who} is`} working. Enter queues your message${queued ? ` after the ${queued} waiting` : ''}, ${mod}Enter sends it now.` : placeholder ?? 'Message the room'}
        onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setAt(0); setPast(-1) }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        // Text copied from a document or a sheet often carries a picture of itself; the words win.
        onPaste={(e) => {
          const t = e.clipboardData.getData('text/plain')
          if (e.clipboardData.files.length && !t) { e.preventDefault(); take(e.clipboardData.files) }
          // Too long to read in the box: kept as a file, which Ctrl+Shift+V skips.
          else if (isBig(t) && performance.now() - asText.current > 600 && !shell) { e.preventDefault(); keepPaste(t) }
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') asText.current = performance.now()
          if (replacing && e.key === 'Escape' && !suggestions.length) { e.preventDefault(); e.stopPropagation(); return leave() }
          // On Home this starts the room in the background, for /setup too, though its list is open.
          const aside = !busy && !!onBackground && (e.ctrlKey || e.metaKey)
          if (suggestions.length && !(aside && settingUp)) {
            if (e.key === 'ArrowDown') { e.preventDefault(); return setAt(at + 1) }
            if (e.key === 'ArrowUp') { e.preventDefault(); return setAt(at - 1 + suggestions.length) }
            if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing)) { e.preventDefault(); return pickSuggestion(suggestions[at % suggestions.length]) }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopPropagation(); return setShut(before) }
          }
          // Up in an empty box brings back what was sent before; down walks forward again.
          // Inside a recalled message the arrows still move the caret; only its two ends step on.
          const el = e.currentTarget
          const recall = (to: number) => { e.preventDefault(); setPast(to); setText(to < 0 ? '' : sent[to]); setCaret(0); requestAnimationFrame(() => el.setSelectionRange(0, 0)) }
          if (e.key === 'ArrowUp' && !e.shiftKey && (past >= 0 ? el.selectionStart === 0 : !text) && past + 1 < sent.length) return recall(past + 1)
          if (e.key === 'ArrowDown' && !e.shiftKey && past >= 0 && el.selectionEnd === text.length) return recall(past - 1)
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(busy && (e.ctrlKey || e.metaKey), aside) }
        }} />
      {needs && <p className="huntsay" role="status">{lacking ? 'Say what the skills are for. Put a comma between several.' : 'The crew takes these words to skill directories, GitHub and the web.'}</p>}
      <div className="cbar" ref={bar}>
        <Menu label="Agents in this room" button={<><span className="stack">{crew.map((w) => <span key={w}><Mark seed={agentOf(w, agents).mark} size={12} /></span>)}</span><span className="crewpill">{crew.length === 1 ? agentOf(crew[0], agents).short : `${crew.length} agents`}</span></>}>
          {(close) => (
            <CrewMenu listed={listed} crew={crew} toggle={toggle} close={close} deep={shine} promote={(id) => setCrew([id, ...crew.filter((w) => w !== id)])} footer={
              <>
                {!listed.length && <div className="menunote">No agents found yet.</div>}
                <div className="sep" />
                {!hasOpenCode(connectors) && (
                  // Installed: added and seated in one click. Not installed: the Agents page shows how.
                  <button className="item" onClick={async () => {
                    const page = () => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'agents' } }))
                    if (!(await openCodeFound())) return page()
                    const id = await addOpenCode().catch(() => null)
                    if (!id) return page()
                    setCrew([...crewNow.current.filter((w) => w !== id), id])
                  }}>
                    <Mark seed="opencode" size={14} />
                    <span className="grow"><b>Add OpenCode</b><span>Free models, no key needed</span></span>
                  </button>
                )}
                {/* The empty slot of a mark keeps these two in line with the agents above. */}
                <button className="item" onClick={() => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'free' } }))}>
                  <i className="itemslot" aria-hidden="true" /><span className="grow"><b>Free models</b><span>No key, or a free key in a minute</span></span>
                </button>
                {/* Everything else, free providers and custom agents, lives on the Agents page. */}
                <button className="item" onClick={() => dispatchEvent(new CustomEvent('lb:go', { detail: { name: 'agents', add: true } }))}>
                  <i className="itemslot" aria-hidden="true" /><span className="grow"><b>See all agents</b><span>Free models, Qoder, Aider, any API or command line tool</span></span>
                </button>
              </>
            } />
          )}
        </Menu>
        {!shell && <ThinkingPill a={agentOf(ready[0] ?? crew[0], agents)} many={crew.length > 1} deep={shine} />}
        {setArena && crew.length > 1 && !shell && (
          <button className={`pill split${arena ? ' open' : ''}`} onClick={() => setArena(!arena)} aria-pressed={arena} title="Everyone answers on their own, you keep the best">
            <IconSplit />Side by side
          </button>
        )}
        {setStudio && !shell && (
          <button className={`pill expert${studio ? ' open' : ''}`} onClick={() => setStudio(!studio)} aria-pressed={studio}
            title="Expert: agents set a direction, check the result in screenshots and measurements, and report what they verified. Your own design files and references come first.">
            <IconStudio />Expert
          </button>
        )}
        {optToggle && !shell && (
          <button className={`pill optimize${opt ? ' open' : ''}`} onClick={() => optToggle(!opt)} aria-pressed={opt}
            title="Optimize: a free or very cheap model reads this folder for your message first and leaves a brief with the exact files, steps and checks, so the crew starts knowing the ground. Your words are sent as written.">
            <IconOptimize />Optimize
          </button>
        )}
        {shell && <span className="shellnote">Runs on {machine()}</span>}
        {!shell && ready.length < crew.length && <span className="shellnote">{crew.length - ready.length} unavailable</span>}
        {!shell && low && <span className="shellnote lowplan" title={low.next ? `If it runs out, ${low.next} picks up the work with the same memory.` : 'If it runs out, the room waits until it resets, or until you add another agent.'}>{low.text}</span>}
        <span className="spacer" />
        <StashMenu room={key} now={has} bring={bring} />
        {!shell && <button className="iconbtn" onClick={attach} aria-label="Attach files" title="Attach files, or drop and paste them"><IconClip /></button>}
        <ModePicker value={access} onChange={setAccess} />
        {busy && onStop && <button className="send stop" onClick={onStop} aria-label="Stop" title="Stop (Esc)"><IconStop /><span>Stop</span></button>}
        {busy && has && onSendNow && !asking && (
          <button className="sendnow" onClick={() => submit(true)} aria-label="Send now" title={`Stop ${who} and send this now. What it did so far is kept. (${mod}Enter)`}>
            <IconJump /><span>Send now</span>
          </button>
        )}
        {asking && has
          ? <button className="send queue answer" onClick={() => submit()} aria-label="Answer" title={`Answer ${asking} (Enter)`}><IconUp /><span>Answer</span></button>
          : busy && has
          ? <button className="send queue" onClick={() => submit()} aria-label="Queue" title={`Send when ${who} is done (Enter)`}><IconClock /><span>Queue</span></button>
          : !busy && <button className="send" disabled={!has || lacking} onClick={() => submit()} aria-label="Send" title={onBackground ? `Send (Enter). ${mod}Enter starts it in the background and stays here.` : undefined} aria-keyshortcuts={onBackground ? 'Control+Enter' : undefined}><IconUp /><span>Send</span></button>}
      </div>
      {beam && <div key={beam.n} className="beam" data-level={beam.level} style={{ '--from': `${beam.from.toFixed(2)}%` } as CSSProperties} aria-hidden="true" onAnimationEnd={() => setBeam(null)}><i /><i /></div>}
    </div>
  )
}

// What Wolfpack does itself when typed after a slash: find skills, set a project up, switch mode,
// Expert and side by side.
function builtins(setAccess: (a: Access) => void, setStudio: ((on: boolean) => void) | undefined, studio: boolean, setArena: ((a: boolean) => void) | undefined, arena: boolean, aside: boolean, setOpt?: (on: boolean) => void, opt = false, setup?: () => void): Suggestion[] {
  const list: Suggestion[] = [
    { key: 'b-skills', label: '/skills', hint: 'Wolfpack · Skill researcher: the crew finds the best agent skills for what you name', insert: '/skills ' },
    { key: 'b-plan', label: '/plan', hint: 'Wolfpack · Plan mode: agents read and propose, nothing changes', insert: '', run: () => setAccess('plan') },
    { key: 'b-ask', label: '/ask', hint: 'Wolfpack · Ask mode: edits and commands wait for your OK', insert: '', run: () => setAccess('ask') },
    { key: 'b-auto', label: '/auto', hint: 'Wolfpack · Auto mode: agents work inside the folder', insert: '', run: () => setAccess('workspace') },
    { key: 'b-full', label: '/full', hint: 'Wolfpack · Full access to this computer', insert: '', run: () => setAccess('full') },
  ]
  if (setup) list.splice(1, 0, { key: 'b-setup', label: '/setup', hint: 'Wolfpack · Looks through this project and offers the hooks, skills and tools that fit it', insert: '', run: setup })
  if (aside) list.push({ key: 'b-btw', label: '/btw', hint: 'Wolfpack · A side question, answered beside the room without entering it', insert: '/btw ' })
  if (setStudio) list.push({ key: 'b-expert', label: '/expert', hint: `Wolfpack · Turn Expert ${studio ? 'off' : 'on'}`, insert: '', run: () => setStudio(!studio) })
  if (setOpt) list.push({ key: 'b-optimize', label: '/optimize', hint: `Wolfpack · Prompt optimization ${opt ? 'off' : 'on'}: a free or cheap model researches the folder first and briefs the crew`, insert: '', run: () => setOpt(!opt) })
  if (setArena) list.push({ key: 'b-side', label: '/side', hint: `Wolfpack · Side by side ${arena ? 'off' : 'on'}: several agents answer, you keep the best`, insert: '', run: () => setArena(!arena) })
  return list
}

// Files, then the folders they stand in that the words fit, a few at most.
function withFolders(files: Found[], words: string): Found[] {
  if (!Array.isArray(files)) return []
  const dirs = new Set<string>()
  if (words.trim()) for (const f of files) { const at = f.path.lastIndexOf('/'); if (at > 0) dirs.add(f.path.slice(0, at + 1)) }
  return [...files, ...[...dirs].filter((d) => fit(d, words) > 0).slice(0, 3).map((path) => ({ path, folder: true }))]
}
