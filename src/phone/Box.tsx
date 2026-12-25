import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { UPLOAD } from '../../shared/phone'
import { FILES_ONLY } from '../../shared/pictures'
import { useNow } from '../lib/now'
import { Mark } from '../ui/bits'
import { IconClip, IconClock, IconClose, IconDown, IconFile, IconStop, IconUp } from '../ui/icons'
import { Away, newId } from './link'
import { pc, usePc } from './pc'
import { useShell } from './shell'
import { reason, type Held, type Sent } from './state'
import { agentOf, many, since } from './view'

export const MODES = [
  { id: 'plan', name: 'Plan', line: 'Read and plan. Nothing on disk changes.' },
  { id: 'ask', name: 'Ask', line: 'Reading is free. Edits and commands wait for your OK.' },
  { id: 'workspace', name: 'Auto', line: 'Free inside the folder. Anything outside it asks.' },
] as const

// A file on its way to the computer, or there already. show: a picture of it, when it is one.
type Up = { key: string; name: string; size: number; sent: number; file?: string; error?: string; show?: string; cut?: AbortController }

// One the computer has already.
const there = (f: Sent): Up => ({ key: f.id, name: f.name, size: 0, sent: 0, file: f.id })

// A size the way the phone writes numbers: 340 KB, 1,2 MB.
export const sized = (bytes: number) => (bytes < 2 ** 20 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 2 ** 20).toLocaleString('en-US', { maximumFractionDigits: 1 })} MB`)

// The message box of a room. While agents work, Send is a Queue button that sends the message for
// when they are done, Send now in the work bar sends it at once (holding Queue does too, for
// whoever knows), and Stop stands apart. What is typed is kept for the room, and what is
// sent without a line waits here in sight until it has gone.
// answering: the question over the box, which the next message answers, and who asks it.
export function Box({ room, held, answering }: { room: string; held: Held; answering?: { card: string; who: string } }) {
  const mode = usePc((s) => s.mode)
  const line = usePc((s) => s.reach.on)
  const outbox = usePc((s) => s.outbox)
  const back = usePc((s) => s.back)
  const agents = usePc((s) => s.agents)
  const stopping = usePc((s) => s.stopping.includes(room))
  const { show } = useShell()
  const [text, setText] = useState(() => pc.draft(room))
  const [ups, setUps] = useState<Up[]>(() => pc.draftFiles(room).map(there))
  // An answer on its way. It stays in the box until the computer has taken it.
  const [going, setGoing] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  const live = held.live
  const busy = !stopping && (live.turns.length > 0 || live.runs.length > 0 || !!live.hunt)
  const who = live.active ? agentOf(live.active, agents) : live.turns[0] ? agentOf(live.turns[0].who, agents) : undefined
  const from = live.turns.length ? Math.min(...live.turns.map((t) => t.started)) : live.runs[0]?.started
  const queued = live.queued.length
  // What stands still until the person has answered is not called work.
  const waits = live.asking?.length ? 'Waiting for your answer' : live.runs.some((r) => r.state === 'asking') ? 'Waiting for your OK' : ''
  const mine = outbox.filter((p) => p.room === room)
  const now = useNow(1000, busy || mine.length > 0)
  // A message that leaves at once is never shown as waiting.
  const waiting = mine.filter((p) => !line || now - p.at > 700)

  // What is typed is kept for the room, a moment after the last key and when the room is left.
  const typed = useRef(text)
  typed.current = text
  useEffect(() => {
    const t = setTimeout(() => pc.saveDraft(room, text), 300)
    return () => clearTimeout(t)
  }, [room, text])
  useEffect(() => () => pc.saveDraft(room, typed.current), [room])
  // So are the files that have arrived; one on its way ends with the page.
  const arrived = ups.flatMap((u) => (u.file ? [{ id: u.file, name: u.name }] : []))
  const arrivedNow = JSON.stringify(arrived)
  useEffect(() => pc.saveDraftFiles(room, arrived), [room, arrivedNow])

  // The box is as tall as what is in it, up to six lines, which the style sheet says.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text])

  // Words handed back: a queued message, or one the computer would not take. They go in front of
  // what is typed.
  const taken = useRef(back?.n ?? 0)
  useEffect(() => {
    if (!back || back.room !== room || back.n === taken.current) return
    taken.current = back.n
    if (back.text) setText((typed) => (typed.trim() ? `${back.text}\n\n${typed}` : back.text))
    if (back.files.length) setUps((u) => [...back.files.map(there), ...u])
  }, [back, room])

  useEffect(() => {
    const write = () => area.current?.focus()
    addEventListener('lb:write', write)
    return () => removeEventListener('lb:write', write)
  }, [])
  // Pictures made for showing a file are let go of with the box.
  const shown = useRef<string[]>([])
  useEffect(() => () => { for (const url of shown.current) URL.revokeObjectURL(url) }, [])

  const patch = (key: string, p: Partial<Up>) => setUps((list) => list.map((u) => (u.key === key ? { ...u, ...p } : u)))
  const add = (files: File[]) => {
    const free = Math.max(0, 20 - ups.length)
    if (files.length > free) pc.say('Twenty files at most go with one message.', true)
    const next = files.slice(0, free).map((f): Up => {
      const key = newId(), name = f.name || 'photo.jpg'
      if (!f.size) return { key, name, size: 0, sent: 0, error: 'This file is empty.' }
      if (f.size > UPLOAD) return { key, name, size: f.size, sent: 0, error: 'Too large. A file from the phone can have 25 MB at most.' }
      const cut = new AbortController()
      const show = f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined
      if (show) shown.current.push(show)
      pc.put(f, name, { sent: (n) => patch(key, { sent: n }), signal: cut.signal }).then(
        (file) => patch(key, { file, sent: f.size }),
        (e) => { if (!cut.signal.aborted) patch(key, { error: e instanceof Away ? 'Not connected. It did not arrive.' : reason(e) }) },
      )
      return { key, name, size: f.size, sent: 0, cut, show }
    })
    setUps((list) => [...list, ...next])
  }
  const drop = (u: Up) => { u.cut?.abort(); if (u.file) pc.drop(u.file); setUps((list) => list.filter((x) => x.key !== u.key)) }

  const can = (!!text.trim() || arrived.length > 0) && !ups.some((u) => !u.file && !u.error) && !going
  const clear = () => {
    setText('')
    setUps([])
    typed.current = ''
    pc.saveDraft(room, '')
    pc.saveDraftFiles(room, [])
  }
  const send = async (atOnce = false) => {
    if (!can) return
    // The computer says the same; here the words stay in the box.
    if (text.trimStart().startsWith('!')) return pc.say('Commands run on the computer only. Ask an agent instead.', true)
    if (!answering) { if (pc.send(room, text, arrived, atOnce)) clear(); return }
    setGoing(true)
    if (await pc.reply(room, answering.card, text, arrived)) clear()
    setGoing(false)
  }
  // Held for half a second while agents work, Send does not queue: it stops them and sends now.
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; fired: boolean }>({ fired: false })
  const press = () => {
    hold.current.fired = false
    // An answer to an agent that waits is no message to queue.
    if (!busy || !can || answering) return
    hold.current.timer = setTimeout(() => { hold.current.fired = true; void send(true) }, 550)
  }
  const release = () => clearTimeout(hold.current.timer)

  const name = MODES.find((m) => m.id === mode)?.name ?? 'Auto'
  return (
    <div className="box">
      {(busy || stopping || queued > 0) && (
        <div className="workbar">
          {stopping ? <span className="works">Stopping</span> : busy && (
            <span className="works">{who && <Mark seed={who.mark} size={14} />}<span>{waits || <>{who ? `${who.short} works` : 'A command runs'}{from ? <>, <time>{since(from, now)}</time></> : null}</>}</span></span>
          )}
          {queued > 0 && <button type="button" className="textbtn" onClick={() => show({ t: 'queue', room })}>{queued} queued</button>}
          <span className="grow" />
          {busy && can && !answering && <button type="button" className="textbtn nowbtn" aria-label="Send now, stopping the work first" onClick={() => void send(true)}>Send now</button>}
          {busy && <button type="button" className="btn quiet stop" onClick={() => pc.stop(room)}><IconStop />Stop</button>}
        </div>
      )}
      {waiting.map((p) => (
        <div key={p.id} className="waitrow">
          <span className="grow"><small>{line ? 'Sending' : p.attempted ? 'May have arrived. Checked when your PC is back' : 'Waits for your PC'}</small><span>{p.text === FILES_ONLY ? many(p.files.length, 'file') : p.text}</span></span>
          {!p.attempted && <button type="button" className="textbtn" onClick={() => pc.unsend(p.id)}>Take back</button>}
        </div>
      ))}
      <div className="field">
        {ups.length > 0 && (
          <ul className="ups">
            {ups.map((u) => (
              <li key={u.key} className={u.error ? 'bad' : undefined}>
                {u.show ? <img src={u.show} alt="" /> : <IconFile />}
                <span className="grow">
                  <b>{u.name}</b>
                  <small>{u.error ?? (u.file ? (u.size ? sized(u.size) : 'On your PC already') : `${sized(u.sent)} of ${sized(u.size)}`)}</small>
                  {!u.file && !u.error && <progress value={u.sent} max={u.size} aria-label={`${u.name} on its way`} />}
                </span>
                <button type="button" className="iconbtn" aria-label={`Remove ${u.name}`} onClick={() => drop(u)}><IconClose /></button>
              </li>
            ))}
          </ul>
        )}
        <textarea ref={area} rows={1} value={text} readOnly={going} enterKeyHint="enter" aria-label={answering ? `Your answer to ${answering.who}` : 'Message'}
          placeholder={answering ? `Your answer to ${answering.who}` : busy ? `Message. It goes when ${who?.short ?? 'the work'} is done.` : 'Message the room'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send() } }}
          onPaste={(e) => { const files = Array.from(e.clipboardData.files); if (files.length) { e.preventDefault(); add(files) } }} />
        <div className="boxrow">
          <button type="button" className="iconbtn" aria-label="Attach a photo or a file" onClick={() => picker.current?.click()}><IconClip /></button>
          <input ref={picker} type="file" multiple hidden tabIndex={-1} aria-hidden="true" onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          <button type="button" className="modebtn" aria-label={`Mode: ${name}. Change it`} onClick={() => show({ t: 'mode' })}>{name}<IconDown /></button>
          <span className="grow" />
          <button type="button" className={`send${busy && !answering ? ' queuing' : ''}`} disabled={!can} aria-label={busy && !answering ? 'Queue the message' : 'Send'}
            onPointerDown={press} onPointerUp={release} onPointerLeave={release} onPointerCancel={release} onContextMenu={(e) => e.preventDefault()}
            onClick={() => { if (hold.current.fired) hold.current.fired = false; else void send() }}>
            {busy && !answering ? <><IconClock />Queue</> : <IconUp />}
          </button>
        </div>
      </div>
    </div>
  )
}
