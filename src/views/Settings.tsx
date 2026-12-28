import { reduced } from '../lib/still'
import { crewOf } from '../../shared/logins'
import { CALM, calm, setCalm, type Calm } from '../lib/calm'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { keep, saved } from '../lib/preferences'
import { BY_THEMSELVES } from '../lib/beside'
import { ThemeCards } from '../ui/ThemeCards'
import { ASCII, REACH, THEMES, themeOf, type AsciiId, type Mode, type Reach, type Theme, type ThemeId } from '../lib/themes'
import { draftOf, type Draft } from '../lib/custom'
import { ThemeEditor } from '../ui/ThemeEditor'
import { TuneSheet } from '../ui/TuneSheet'
import type { Tune } from '../lib/tune'
import { Loader, Mark, Sure } from '../ui/bits'
import { IconEdit, IconPalette, IconPlus, IconTrash } from '../ui/icons'
import { Logo } from '../ui/Logo'
import { Maker } from '../ui/Maker'
import { ACCESS, clock, desk, reason, reload, restartToUpdate, short, unavailable, useApp, type RemoteStatus } from '../lib/desk'
import type { Look } from '../App'
import { COUNT } from '../../shared/links'
import type { Limits } from '../../shared/types'
import { Toggle } from './Flows'
import { QuietSettings } from '../ui/Quiet'
import { PhoneSettings } from './PhoneSettings'
import { NORMAL, SIZES, sizeOf } from '../../shared/textsize'
import { Picker } from '../ui/Picker'
import { leading, mainOf } from '../lib/seats'

// The second way to the rooms from a phone, through a Telegram bot: make one with @BotFather,
// paste its token, then send the bot the code shown here. Only that chat is listened to.
function Telegram({ say }: { say: (t: string) => void }) {
  const [s, setS] = useState<RemoteStatus | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [pc, setPc] = useState(false)
  const access = useApp((x) => x.settings.remote?.access ?? 'workspace')
  useEffect(() => {
    desk.call('pc').then((v) => setPc(!!v))
    desk.call('remote').then(setS)
    return desk.on('remote', setS)
  }, [])
  // True when the change took. A bad token comes back as a status with an error, not a throw.
  const set = async (patch: Record<string, unknown>) => {
    setBusy(true)
    try {
      const next: RemoteStatus = await desk.call('remote:set', patch)
      setS(next)
      await reload.settings({})
      if (next?.error) say(next.error)
      return !next?.error
    } catch (e) {
      say(reason(e))
      return false
    } finally { setBusy(false) }
  }
  if (!s) return null
  return (
    <>
      <h3 className="setsub">Or talk to your rooms from Telegram</h3>
      <div className="settings">
        <div className="setting">
          <div className="grow"><b>Telegram bot</b><span>{s.token ? s.bot ? `Connected as @${s.bot}` : s.error ?? 'Token saved' : 'Make a bot with @BotFather in Telegram and paste its token.'}</span></div>
          {s.token && <Toggle on={s.on} set={(on) => set({ on })} label="Phone remote" />}
        </div>
        {(!s.token || !s.on) && (
          <div className="setting">
            <input className="grow input mono" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={s.token ? 'Saved. Paste to replace' : '123456789:AA…'} />
            <button className="btn small" disabled={!token.trim() || busy} onClick={async () => { if (await set({ token, on: true })) setToken('') }}>{busy ? <Loader size={10} /> : 'Connect'}</button>
          </div>
        )}
        {s.on && s.bot && !s.paired && (
          <div className="setting pair">
            <div className="grow"><b>Pair your phone</b><span>Open @{s.bot} in Telegram and send this code.</span></div>
            <code className="code">{s.code}</code>
          </div>
        )}
        {s.paired && (
          <>
            <div className="setting">
              <div className="grow"><b>Paired with {s.name ?? 'your chat'}</b><span>Write to continue your latest room, /new to start one, /rooms to switch, /stop to stop{pc ? ', /screen to see this PC' : ''}. Decisions arrive as buttons.</span></div>
              <button className="btn small quiet" onClick={async () => setS(await desk.call('remote:unpair'))}>Unpair</button>
            </div>
            <div className="setting">
              <div className="grow"><b>Mode for messages from the phone</b><span>{ACCESS.find((a) => a.id === access)?.line}</span></div>
              <div className="seg">{ACCESS.filter((a) => a.id !== 'full').map((a) => <button key={a.id} className={access === a.id ? 'on' : ''} onClick={() => set({ access: a.id })}>{a.name}</button>)}</div>
            </div>
          </>
        )}
      </div>
    </>
  )
}

const SECTIONS = [['appearance', 'Appearance'], ['crew', 'Crew'], ['rooms', 'Rooms'], ['saving', 'Saving'], ['limits', 'Limits'], ['phone', 'Phone'], ['updates', 'Updates and privacy'], ['data', 'Data and about']] as const

export function Settings({ edit, theme, setTheme, mode, setMode, custom, tune, setTune, keepTheme, dropTheme, themeWithAgent, ascii, setAscii, reach, setReach, look, setLook, restart, say }: {
  edit?: string; theme: ThemeId; setTheme: (t: ThemeId, e?: MouseEvent) => void; mode: Mode; setMode: (m: Mode, e?: MouseEvent) => void
  custom: Theme[]; tune: Tune; setTune: (t: Tune) => void; keepTheme: (t: Theme) => void; dropTheme: (id: string) => void; themeWithAgent: () => void; ascii: AsciiId; reach: Reach; setReach: (r: Reach, e?: MouseEvent) => void; setAscii: (a: AsciiId) => void; look: Look; setLook: (l: Look) => void; restart: () => void; say: (t: string) => void
}) {
  const settings = useApp((s) => s.settings)
  const agents = useApp((s) => s.agents)
  const env = useApp((s) => s.env)
  const [secure, setSecure] = useState(true)
  useEffect(() => { desk.call('keys:secure').then((v: boolean | null) => setSecure(v !== false)) }, [])
  // In the order a new room fills its crew, so the Main shown here is the one a new room gets.
  const usable = agents.filter((a) => !unavailable(a)).sort((a, b) => Number(b.tools) - Number(a.tools))
  const crew = crewOf(settings.defaultCrew, agents)
  const saving = settings.saving ?? {}
  const [editing, setEditing] = useState<{ draft: Draft; id?: string } | null>(null)
  const [tuning, setTuning] = useState(false)
  // Opened from a theme an agent offered: that theme goes straight into the editor.
  useEffect(() => {
    const t = edit && custom.find((x) => x.id === edit)
    if (t) setEditing({ draft: draftOf(t), id: t.id })
  }, [edit])
  // The section in view is marked in the index beside the page.
  const page = useRef<HTMLDivElement>(null)
  const [here, setHere] = useState('appearance')
  const [subChats, setSubChats] = useState(() => saved(BY_THEMSELVES, false))
  const [steps, setSteps] = useState<Calm>(calm)
  const [looking, setLooking] = useState(false)
  const lookNow = () => {
    setLooking(true)
    desk.call('models:look').then((n: number) => say(n ? `${n} new model${n > 1 ? 's' : ''}` : 'No new models'), (e) => say(reason(e))).finally(() => setLooking(false))
  }
  useEffect(() => {
    const root = page.current
    if (!root) return
    const seen = new Map<string, boolean>()
    const io = new IntersectionObserver((list) => {
      for (const e of list) seen.set(e.target.id.slice(4), e.isIntersecting)
      const first = SECTIONS.find(([id]) => seen.get(id))
      if (first) setHere(first[0])
    }, { root, rootMargin: '-10% 0px -60% 0px' })
    for (const [id] of SECTIONS) { const el = document.getElementById('set-' + id); if (el) io.observe(el) }
    return () => io.disconnect()
  }, [])
  const jump = (id: string) => {
    const el = document.getElementById('set-' + id)
    if (!el) return
    el.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' })
    const h = el.querySelector<HTMLElement>('h2')
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }) }
    setHere(id)
  }
  const tunedCount = Object.keys(tune.dark).length + Object.keys(tune.light).length
  const themeName = themeOf(theme, custom).name

  return (
    <div className="page settingspage" ref={page}>
      <header className="pagehead"><h1>Settings</h1></header>
      <div className="setlayout">
      <nav className="setnav" aria-label="Settings sections">
        {SECTIONS.map(([id, name]) => (
          <a key={id} href={'#set-' + id} aria-current={here === id ? 'true' : undefined}
            onClick={(e) => { e.preventDefault(); jump(id) }}>{name}</a>
        ))}
      </nav>
      <div className="setbody">
      <section className="group" id="set-appearance">
        <h2>Appearance</h2>
        <div className="settings">
          <div className="setting">
            <div className="grow"><b>Mode</b><span>Every theme has a night and a day.</span></div>
            <div className="seg">{(['dark', 'light'] as const).map((m) => <button key={m} className={m === mode ? 'on' : ''} onClick={(e) => setMode(m, e)}>{m === 'dark' ? 'Night' : 'Day'}</button>)}</div>
          </div>
          <div className="setting col">
            <div className="grow"><b className="withreset">ASCII colour{ascii !== 'theme' && <button className="linkbtn" onClick={() => setAscii('theme')}>Reset to {themeName}</button>}</b><span>The characters on the home screen and in the room's field, and the dots behind a search or a drawing. Follow the theme, or give them a palette of their own. Each theme remembers its own choice.</span></div>
            <div className="asciis" role="radiogroup" aria-label="ASCII colour">
              {ASCII.map((a) => {
                const ramp = a.id === 'theme' ? themeOf(theme, custom)[mode].glyphs : a.id === 'ink' ? null : a[mode]!
                return (
                  <button key={a.id} role="radio" aria-checked={ascii === a.id} className={`asciichip${ascii === a.id ? ' on' : ''}`} onClick={() => setAscii(a.id)}>
                    <code aria-hidden="true">{'01|*/~'.split('').map((ch, i) => <span key={i} style={ramp ? { color: ramp[[1, 2, 3, 2, 3, 1][i]] } : undefined}>{ch}</span>)}</code>
                    {a.name}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="setting col">
            <div className="grow"><b>Theme</b><span>Wolfpack is ink on black or paper. The others tint every surface and give what is selected, what acts and the ASCII colours of their own.</span></div>
            <ThemeCards themes={THEMES} value={theme} mode={mode} pick={setTheme} />
            {custom.length > 0 && (
              <>
                <span className="themesub">Yours</span>
                <ThemeCards themes={custom} value={theme} mode={mode} pick={setTheme}
                  tools={(t) => (
                    <span className="themetools">
                      <button className="iconbtn" title="Edit" onClick={() => setEditing({ draft: draftOf(t), id: t.id })}><IconEdit /></button>
                      <Sure className="iconbtn" act={() => dropTheme(t.id)}>{(sure) => <span title={sure ? 'Click again to delete' : 'Delete'}>{sure ? '?' : <IconTrash />}</span>}</Sure>
                    </span>
                  )} />
              </>
            )}
            <div className="themefoot">
              <span className="themenow"><b>{themeOf(theme, custom).name}</b>{themeOf(theme, custom).note}</span>
              <button className="btn small quiet" onClick={() => setEditing({ draft: draftOf(themeOf(theme === 'wolfpack' ? 'lagoon' : theme, custom), 'My theme') })}><IconPlus />New theme</button>
              <button className="btn small quiet" onClick={themeWithAgent}><IconPalette />Make one with an agent</button>
            </div>
            {editing && <ThemeEditor start={editing.draft} id={editing.id} mode={mode} setMode={(m) => setMode(m)} close={() => setEditing(null)} save={(t) => { keepTheme(t); setEditing(null) }} />}
          </div>
          <div className="setting">
            <div className="grow"><b>Theme colour</b><span>{`How far ${themeName} carries its colour. ${REACH.find((r) => r.id === reach)!.line}`}</span></div>
            <div className="seg" role="radiogroup" aria-label="Theme colour">{REACH.map((r) => <button key={r.id} role="radio" aria-checked={r.id === reach} className={r.id === reach ? 'on' : ''} onClick={(e) => setReach(r.id, e)} title={r.line}>{r.name}</button>)}</div>
          </div>
          <div className="setting">
            <div className="grow"><b>Fine tune</b><span>{tunedCount ? `${tunedCount} ${tunedCount === 1 ? 'colour' : 'colours'} changed by hand on ${themeName}. Other themes keep their own.` : `Change single colours of ${themeName}, like the text or the sheet. Other themes keep their own.`}</span></div>
            {tunedCount > 0 && <button className="btn small quiet" onClick={() => setTune({ dark: {}, light: {} })}>Reset to {themeName}</button>}
            <button className="btn small quiet" onClick={() => setTuning(true)}>Customise</button>
            {tuning && <TuneSheet tune={tune} setTune={setTune} mode={mode} setMode={(m) => setMode(m)} close={() => setTuning(false)} theme={theme} name={themeName} />}
          </div>
          <div className="setting">
            <div className="grow"><b>Look</b><span>Wolfpack floats the work on a soft sheet. Square is flat panes, hairlines and square corners.</span></div>
            <div className="seg">{(['wolfpack', 'neyra'] as const).map((l) => <button key={l} className={l === look ? 'on' : ''} onClick={() => setLook(l)}>{l === 'wolfpack' ? 'Wolfpack' : 'Square'}</button>)}</div>
          </div>
          <div className="setting">
            <div className="grow"><b>Text size</b><span>Makes the whole window larger or smaller. Ctrl+= and Ctrl+- do the same from anywhere, Ctrl+0 goes back to {NORMAL}%.</span></div>
            <Picker label="Text size" value={sizeOf(settings.textSize)} choices={SIZES.map((n) => ({ value: n, label: `${n}%${n === NORMAL ? ' (usual)' : ''}` }))} onChange={(n) => desk.call('size', n)} />
          </div>
          <div className="setting">
            <div className="grow"><b>Reduce motion</b><span>Nothing slides, fades or loops. Also off whenever the system's own animation setting is.</span></div>
            <Toggle on={settings.still === true} set={(v) => reload.settings({ still: v })} label="Reduce motion" />
          </div>
        </div>
      </section>

      <section className="group" id="set-crew">
        <h2>Crew</h2>
        <div className="settings">
          <div className="setting col">
            <div className="grow"><b>Default crew</b><span>Who joins a new room. Without a choice, the first three that are ready.</span></div>
            <div className="chips">
              {usable.map((a) => {
                const on = crew.includes(a.id)
                return (
                  <button key={a.id} className={`chip${on ? ' on' : ''}`} onClick={() => reload.settings({ defaultCrew: on ? crew.filter((c) => c !== a.id) : [...crew, a.id] })}>
                    <Mark seed={a.mark} size={12} />{a.short}
                  </button>
                )
              })}
              {!usable.length && <span className="quiet">No agent is ready yet.</span>}
            </div>
          </div>
          <div className="setting col">
            <div className="grow"><b>Main agent</b><span>Takes your messages in a new room and brings the others in when they are better placed. The rest stay on call and do not read along. Change it per room in the agent menu.</span></div>
            <div className="chips">
              {usable.map((a) => {
                const main = mainOf(usable.map((u) => u.id), crew) === a.id
                return (
                  <button key={a.id} className={`chip${main ? ' on' : ''}`} onClick={() => reload.settings({ defaultCrew: leading(a.id, usable.map((u) => u.id), crew) })}>
                    <Mark seed={a.mark} size={12} />{a.short}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="setting">
            <div className="grow"><b>New models</b><span>A card in the corner when Claude, Codex or another agent you have connected gets a new model. Of the hundreds OpenCode and OpenRouter offer, only the free ones, unless you allow paid models for them in Agents.</span></div>
            {settings.newModels !== false && <button className="btn small quiet" disabled={looking} onClick={lookNow}>{looking ? 'Looking' : 'Look now'}</button>}
            <Toggle on={settings.newModels !== false} set={(v) => reload.settings({ newModels: v })} label="New models" />
          </div>
          <div className="setting">
            <div className="grow"><b>Plan limits</b><span>Read how much of each plan is left from the login its own tool already has. The login only ever goes to the company that issued it.</span></div>
            <Toggle on={settings.planLimits !== false} set={(v) => reload.settings({ planLimits: v })} label="Plan limits" />
          </div>
          <div className="setting">
            <div className="grow"><b>Unload local models when they finish</b><span>Ollama frees the model's memory as soon as it answers. The next message takes a few seconds longer while the model loads again.</span></div>
            <Toggle on={settings.unload === true} set={(v) => reload.settings({ unload: v })} label="Unload local models when they finish" />
          </div>
        </div>
      </section>

      <section className="group" id="set-rooms">
        <h2>Rooms</h2>
        <div className="settings">
          <div className="setting">
            <div className="grow"><b>Notifications</b><span>When a room needs you or finishes while Wolfpack is in the background.</span></div>
            <Toggle on={settings.notify} set={(v) => reload.settings({ notify: v })} label="Notifications" />
          </div>
          <QuietSettings settings={settings} />
          <div className="setting">
            <div className="grow"><b>Keep the computer awake</b><span>While an agent works, and for a minute after, so a long task is not cut by sleep. Not while a room only waits for you.</span></div>
            <Toggle on={settings.keepAwake !== false} set={(v) => reload.settings({ keepAwake: v })} label="Keep the computer awake" />
          </div>
          <div className="setting">
            <div className="grow"><b>Carry on after closing</b><span>Rooms that were cut short when Wolfpack closed, and the messages behind them, carry on by themselves when you open it again. Off, each shows a Continue button.</span></div>
            <Toggle on={settings.carryOn === true} set={(v) => reload.settings({ carryOn: v })} label="Carry on after closing" />
          </div>
          <div className="setting">
            <div className="grow"><b>Open subagents’ chats by themselves</b><span>Off, subagents wait in the room’s side panel and a click on one opens its chat. On, each one’s chat opens beside the room’s while it works.</span></div>
            <Toggle on={subChats} set={(v) => { keep(BY_THEMSELVES, v); setSubChats(v) }} label="Open subagents’ chats by themselves" />
          </div>
          <div className="setting">
            <div className="grow"><b>Steps in the chat</b><span>{CALM.find((c) => c.id === steps)!.about} Questions, failures and anything that needs you always show.</span></div>
            <Picker label="Steps in the chat" value={steps} choices={CALM.map((c) => ({ value: c.id, label: c.label }))} onChange={(c) => { setCalm(c); setSteps(c) }} />
          </div>
          <div className="setting">
            <div className="grow"><b>Checkpoints</b><span>Save the folder before every message so any change can be rewound. Kept outside the project, in its own history.</span></div>
            <Toggle on={settings.snapshots !== false} set={(v) => reload.settings({ snapshots: v })} label="Checkpoints" />
          </div>
        </div>
      </section>

      <section className="group" id="set-saving">
        <h2>Saving<span className="quiet">what each one saved and cost is on the Savings page</span></h2>
        <div className="settings">
          <div className="setting">
            <div className="grow"><b>Shorten long command output</b><span>A test run, a build or an install can print thousands of lines, and an agent reads them again on every step after. Claude Code is shown the start, the end and the lines that look like problems. The whole output stays in a file it can open.</span></div>
            <Toggle on={saving.trim !== false} set={(v) => reload.settings({ saving: { ...saving, trim: v } })} label="Shorten long command output" />
          </div>
          <div className="setting">
            <div className="grow"><b>Scripts for connected tools</b><span>Agents write a short script that calls the tools you connected and hands back only what they need, so long results stay out of the conversation. The script runs in a locked window with no files and no internet, and one that worked can be kept for the folder.</span></div>
            <Toggle on={saving.code !== false} set={(v) => reload.settings({ saving: { ...saving, code: v } })} label="Scripts for connected tools" />
          </div>
          {saving.code !== false && <div className="setting">
            <div className="grow"><b>Hide emails and phone numbers</b><span>What a script hands back shows them as placeholders such as [EMAIL_1], and a tool that is given one gets the real value, so an agent has only the placeholder to put in a file or a reply. A phone number is known by its country code, or written like (555) 123-4567.</span></div>
            <Toggle on={saving.hide === true} set={(v) => reload.settings({ saving: { ...saving, hide: v } })} label="Hide emails and phone numbers" />
          </div>}
          <div className="setting">
            <div className="grow"><b>Cache lifetime</b><span>A cache runs out some time after a room's last turn, and the next message then pays to read the whole room again. Wolfpack reads the room once more just before that, at the cached price, and stops after a few times if you do not come back. It pays off when you usually return within an hour or two, and costs a little when you do not. Flows and crewmates called for one job store their cache for five minutes, which costs less than the hour.</span></div>
            <Toggle on={saving.warm !== false} set={(v) => reload.settings({ saving: { ...saving, warm: v } })} label="Cache lifetime" />
          </div>
          <div className="setting">
            <div className="grow"><b>Only the tools connected in Wolfpack</b><span>Start Claude Code in rooms without the MCP servers you set up outside Wolfpack. Every step reads less. Leave it off if your rooms use those servers.</span></div>
            <Toggle on={saving.lean === true} set={(v) => reload.settings({ saving: { ...saving, lean: v } })} label="Only the tools connected in Wolfpack" />
          </div>
          <div className="setting">
            <div className="grow"><b>Prompt optimization</b><span>Off unless you turn it on. When on, an Optimize pill appears in the message box, itself off for each room until you switch it on there. A free or very cheap model then reads the folder for your message first and leaves the crew a brief with the exact files, steps and checks, so the crew spends less of its plan looking around. Your words are sent as written.</span></div>
            <Toggle on={settings.promptOpt?.on === true} set={(v) => reload.settings({ promptOpt: { ...settings.promptOpt, on: v } })} label="Prompt optimization" />
          </div>
        </div>
      </section>

      <LimitSettings />

      <PhoneSettings><Telegram say={say} /></PhoneSettings>

      <section className="group" id="set-updates">
        <h2>Updates and privacy</h2>
        <div className="settings">
          <UpdateRow />
          <div className="setting">
            <div className="grow"><b>Install updates automatically</b><span>New versions download in the background and install when you restart. Off, Wolfpack still tells you when one is out.</span></div>
            <Toggle on={settings.autoUpdate !== false} set={(v) => reload.settings({ autoUpdate: v })} label="Install updates automatically" />
          </div>
          <div className="setting">
            <div className="grow"><b>Look for tool updates</b><span>Once a day, ask whether Claude Code, Codex and your other tools have a new version. It shows on the Agents page, and installs only with the switch below.</span></div>
            <Toggle on={settings.toolUpdates === true} set={(v) => reload.settings({ toolUpdates: v, ...(v ? {} : { toolInstall: false }) })} label="Look for tool updates" />
          </div>
          <div className="setting">
            <div className="grow"><b>Install tool updates by themselves</b><span>A new version of Claude Code, Codex, OpenCode or Gemini CLI installs while that tool is not working, the way Update on the Agents page does, and Wolfpack says so. One that fails is tried again the next day.</span></div>
            <Toggle on={settings.toolInstall === true} set={(v) => reload.settings({ toolInstall: v, ...(v ? { toolUpdates: true } : {}) })} label="Install tool updates by themselves" />
          </div>
          {COUNT && <div className="setting">
            <div className="grow"><b>Anonymous count</b><span>Once a day, a random ID made on this computer, the Wolfpack version and your system. No IP address, nothing about your rooms, files, prompts or keys. It tells us how many people use Wolfpack and which versions.</span></div>
            <Toggle on={settings.count !== false} set={(v) => reload.settings({ count: v })} label="Anonymous count" />
          </div>}
        </div>
      </section>

      <section className="group" id="set-data">
        <h2>Data</h2>
        <div className="settings">
          <div className="setting">
            <div className="grow"><b>Stored on this computer</b><span className="mono">{short(env.data) || 'not set'}</span></div>
            <button className="btn small quiet" onClick={() => desk.call('reveal', env.data)}>Open</button>
          </div>
          {!secure && (
            <div className="setting">
              <div className="grow"><b>No system keychain</b><span>API keys are stored encoded, not encrypted. Install a keyring such as GNOME Keyring or KWallet to seal them.</span></div>
            </div>
          )}
          <div className="setting">
            <div className="grow"><b>Error log</b><span>Errors Wolfpack met in the background, kept across restarts. Useful when you report a problem.</span></div>
            <button className="btn small quiet" onClick={() => desk.call('log:open').then((some: boolean) => { if (!some) say('Nothing has gone wrong yet, so there is no log') }).catch((e) => say(reason(e)))}>Open</button>
          </div>
          <div className="setting">
            <div className="grow"><b>Welcome screens</b><span>See the first run again.</span></div>
            <button className="btn small quiet" onClick={restart}>Show again</button>
          </div>
        </div>
        <p className="about"><Logo size={16} /><b>Wolfpack</b><span>{env.version}</span></p>
        <Maker />
      </section>
      </div>
      </div>
    </div>
  )
}

// The version that runs, what is known of a newer one, and one button for whatever comes next. It
// stays the same button through all of it, so the keyboard does not lose its place.
function UpdateRow() {
  const version = useApp((s) => s.env.version)
  const u = useApp((s) => s.update)
  const busy = useApp((s) => s.rooms.some((r) => r.busy))
  const queued = useApp((s) => s.restartAsked)
  const check = () => void desk.call('update:check')
  const [line, label, act]: [line: string, label?: string, act?: () => void] =
    u.state === 'checking' ? ['Looking for a new version.', 'Checking']
    : u.state === 'none' ? [`This is the newest version.${u.at ? ` Checked at ${clock(u.at)}.` : ''}`, 'Check for updates', check]
    : u.state === 'available' ? [`Wolfpack ${u.version} is out.`, 'Download', () => void desk.call('update:download')]
    : u.state === 'downloading' ? [`Downloading Wolfpack ${u.version}, ${Math.round(u.progress * 100)}%.`, 'Downloading']
    : u.state === 'ready' ? queued ? [`Wolfpack ${u.version} installs when your agents have finished.`, 'Waiting for agents']
      : [`Wolfpack ${u.version} is ready.${busy ? ' Agents are working, so it waits for them.' : ' Your rooms open again where you left them.'}`, busy ? 'Restart when agents finish' : 'Restart and update', restartToUpdate]
    : u.state === 'manual' ? [`Wolfpack ${u.version} is out, but this copy could not update itself. Get the new one and install it over this one.`, 'Open download page', () => window.open(u.url, '_blank')]
    : u.state === 'error' ? [u.during === 'download' ? `Wolfpack ${u.version} could not be downloaded.` : 'Could not look for a new version. Check your internet connection.', 'Try again', check]
    : u.state === 'store' ? ['The Microsoft Store keeps this copy up to date.']
    : u.state === 'source' ? ['This copy runs from its source, so it does not update itself.']
    : ['See whether a new version is out.', 'Check for updates', check]
  return (
    <div className="setting">
      <div className="grow"><b>Wolfpack {version}</b><span role="status">{line}</span></div>
      {label && <button className={`btn small${u.state === 'ready' || u.state === 'available' ? '' : ' quiet'}`} aria-disabled={!act} onClick={act}>{label}</button>}
    </div>
  )
}

// Wolfpack lets agents work until they are done. Each limit here is off until it is switched on,
// and then stops them at the number set.
const LIMITS: { key: keyof Limits; name: string; line: string; unit: string; start: number; min: number; max: number }[] = [
  { key: 'toolCalls', name: 'Tool calls per turn', line: 'Stops an agent on an API key or a local model after this many tool calls in one turn.', unit: 'calls', start: 60, min: 5, max: 1000 },
  { key: 'handoffs', name: 'Handoffs per message', line: 'Pauses the room after agents have handed work to each other this many times for one message.', unit: 'handoffs', start: 24, min: 2, max: 200 },
  { key: 'failures', name: 'Same failing command', line: 'Pauses an agent that runs the same command this many times in a row and fails each time.', unit: 'times', start: 3, min: 2, max: 50 },
  { key: 'minutes', name: 'Time per turn', line: 'Stops a command line agent that is still working after this long.', unit: 'minutes', start: 60, min: 5, max: 600 },
]

function LimitSettings() {
  const limits = useApp((s) => s.settings.limits) ?? {}
  const set = (key: string, v: number | undefined) => reload.settings({ limits: { ...limits, [key]: v } })
  return (
    <section className="group" id="set-limits">
      <h2>Limits<span className="quiet">off unless you turn one on; agents work until they are done or you stop them</span></h2>
      <div className="settings">
        {LIMITS.map((l) => {
          const now = limits[l.key]
          return (
            <div className="setting" key={l.key}>
              <div className="grow"><b>{l.name}</b><span>{l.line}</span></div>
              {now ? (
                <label className="limitnum">
                  <input type="number" min={l.min} max={l.max} defaultValue={now} key={now} aria-label={`${l.name}, ${l.unit}`}
                    onBlur={(e) => { const v = Math.round(Number(e.target.value)); set(l.key, Number.isFinite(v) ? Math.min(l.max, Math.max(l.min, v)) : now) }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
                  <span>{l.unit}</span>
                </label>
              ) : null}
              <Toggle on={!!now} set={(on) => set(l.key, on ? l.start : undefined)} label={l.name} />
            </div>
          )
        })}
      </div>
    </section>
  )
}

