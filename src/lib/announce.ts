import { itemsFor } from '../../shared/setup'
import type { Event, Live } from '../../shared/types'

// What a screen reader hears of a room, as short facts. Streaming text is never one of them: only a
// turn that ended, a hand-over, and something that waits for the person.
export type Heard = { events: Set<string>; runs: Set<string> }
export type Said = { polite: string[]; urgent: { text: string; target: string }[] }

// Where the keys are going to something that must not be taken from the person: a field, a dialog,
// a canvas frame (its own page, so from outside the frame itself is focused) or a terminal.
export const typingIn = (at: Element | null) => !!at?.closest('input,textarea,select,[contenteditable],[role=dialog],[aria-modal=true],iframe,webview,.xterm,.termdrawer')

const brief = (t: string) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > 140 ? s.slice(0, 139) + '…' : s }

// Returns what is new since the last call and remembers it in heard. Events older than since belong
// to a room that was already there when it was opened, so they stay quiet.
export function listen(heard: Heard, events: Event[], live: Live | null, name: (id: string) => string, since: number): Said {
  const said: Said = { polite: [], urgent: [] }
  for (const e of events) {
    if (heard.events.has(e.id)) continue
    heard.events.add(e.id)
    if (e.at < since) continue
    if (e.kind === 'say') said.polite.push(e.error ? `${name(e.who)} stopped with an error` : `${name(e.who)} finished`)
    else if (e.kind === 'hands') said.polite.push(e.error ? `${name(e.to)} could not finish a task for ${name(e.from)}` : `${name(e.to)} finished a task for ${name(e.from)}`)
    else if (e.kind === 'wall') said.polite.push(e.to ? `${name(e.to)} took over` : `${name(e.from)} is out and nobody could take over`)
    else if (e.kind === 'note' && (e.tone === 'bad' || e.told)) said.polite.push(brief(e.text))
    else if (e.kind === 'note' && e.setup) said.polite.push(`Wolfpack looked through the project. ${itemsFor(e.setup).length ? 'What fits it is in the room' : 'Nothing in it calls for a hook, a skill or a tool yet'}`)
    else if (e.kind === 'decide' && e.question) {
      // Questions asked together are one thing to hear, with the number of them.
      const { who, group, n, of } = e.question
      if (!group || n === 1) said.urgent.push({ text: `${name(who)} asks${group ? ` ${of} questions. The first` : ''}: ${brief(e.text)} It waits for you`, target: e.id })
    }
  }
  for (const r of live?.runs ?? []) {
    if (r.state !== 'asking' || heard.runs.has(r.id)) continue
    heard.runs.add(r.id)
    const what = r.asks ? `asks: ${brief(r.asks.text)}` : r.edit ? 'asks to change a file' : 'asks to run a command'
    said.urgent.push({ text: `${name(r.who)} ${what} and waits for you`, target: r.id })
  }
  return said
}
