import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import source from './hands.cs'

// What a window belongs to, as the helper reports it.
export type Facts = { window: number; title: string; exe: string; app: string; path?: string; pid: number; admin?: boolean; own?: boolean }

// The helper would not do something, and why, in one word. facts is the app it is about.
export class Held extends Error {
  constructor(public why: string, public facts?: Facts) { super(why) }
}

export interface Drive {
  call<T = any>(q: { do: string } & Record<string, unknown>, ms?: number): Promise<T>
  stop(): void
}

export const REFS = ['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'System.Drawing', 'System.Windows.Forms', 'System.Web.Extensions', 'System.Core']
// Windows PowerShell only starts it: it connects to Wolfpack's pipe, shows the word Wolfpack gave
// it, compiles the source it gets back and hands over. Nothing is written to disk, and nothing of
// it is on the command line.
const BOOT = [
  "$ErrorActionPreference='Stop'",
  '$name=$env:LB_PC_PIPE;$word=$env:LB_PC_WORD',
  'Remove-Item Env:LB_PC_PIPE,Env:LB_PC_WORD',
  "$p=New-Object IO.Pipes.NamedPipeClientStream('.',$name,[IO.Pipes.PipeDirection]::InOut)",
  '$p.Connect(10000)',
  '$u=New-Object Text.UTF8Encoding($false)',
  '$r=New-Object IO.StreamReader($p,$u)',
  '$w=New-Object IO.StreamWriter($p,$u)',
  '$w.WriteLine($word);$w.Flush()',
  '$s=$u.GetString([Convert]::FromBase64String($r.ReadLine()))',
  `Add-Type -IgnoreWarnings -TypeDefinition $s -ReferencedAssemblies ${REFS.join(',')}`,
  "$w.WriteLine('ready');$w.Flush()",
  '[WolfpackPc]::Run($r,$w)',
].join(';')

const START = 25e3
const CALL = 20e3
// Nobody needs it for this long: it goes, and starts again in a second when somebody does.
const IDLE = 10 * 60e3

type Wait = { ok(v: any): void; fail(e: Error): void; timer: NodeJS.Timeout }

// The helper that works this PC, started when an agent first needs it. One request at a time, in
// the order they came; one that does not come back ends it, and the next starts a new one.
export class Windows implements Drive {
  private child: ChildProcess | null = null
  private sock: Socket | null = null
  private starting: Promise<void> | null = null
  private waiting = new Map<number, Wait>()
  private n = 0
  private idle: NodeJS.Timeout | undefined

  private async start() {
    if (this.sock) return
    this.starting ??= this.launch().finally(() => { this.starting = null })
    return this.starting
  }

  private launch() {
    return new Promise<void>((ok, fail) => {
      const pipe = `wolfpack-${randomBytes(12).toString('hex')}`
      const word = randomBytes(24).toString('base64url')
      let log = ''
      let done = false
      let child: ChildProcess | null = null
      const end = (e?: Error) => {
        if (done) return
        done = true
        clearTimeout(timer)
        server.close()
        if (!e) return ok()
        child?.kill()
        fail(e)
      }
      const timer = setTimeout(() => end(new Error('The part of Wolfpack that works this PC did not start in time. Try again.')), START)
      const server: Server = createServer((sock) => {
        // One guest, who has to know the word. The pipe takes no other after it.
        sock.on('error', () => {})
        let step = 0
        createInterface({ input: sock }).on('line', (line) => {
          if (step === 0) {
            if (this.sock || line !== word) return void sock.destroy()
            step = 1
            sock.write(Buffer.from(source, 'utf8').toString('base64') + '\n')
          } else if (step === 1 && line === 'ready') {
            step = 2
            this.sock = sock
            this.child = child
            end()
          } else if (step === 2) this.heard(line)
        })
        sock.on('close', () => { if (step > 0) { end(new Error(why())); if (this.sock === sock) this.over(why()) } })
      })
      const why = () => (/constrained|language mode|execution of scripts|access is denied|zugriff/i.test(log) ? 'Windows does not let Wolfpack control this PC. A rule set by an administrator or a security program stops it.' : 'The part of Wolfpack that works this PC stopped. Try again.')
      server.on('error', (e) => end(e))
      server.listen(`\\\\.\\pipe\\${pipe}`, () => {
        const shell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        child = spawn(shell, ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', BOOT], { cwd: tmpdir(), env: { ...process.env, LB_PC_PIPE: pipe, LB_PC_WORD: word }, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
        child.stderr?.on('data', (b: Buffer) => { log = (log + b.toString()).slice(-4000) })
        child.on('error', (e) => end(e))
        child.on('exit', () => setTimeout(() => end(new Error(why())), 200))
      })
    })
  }

  private heard(line: string) {
    let m: { id?: number; ok?: unknown; held?: string; facts?: Facts; error?: string }
    try { m = JSON.parse(line) } catch { return }
    const w = this.waiting.get(m.id ?? -1)
    if (!w) return
    this.waiting.delete(m.id!)
    clearTimeout(w.timer)
    if (m.held) w.fail(new Held(m.held, m.facts))
    else if (m.error !== undefined) w.fail(new Error(m.error))
    else w.ok(m.ok)
  }

  private over(why: string) {
    const { child, waiting } = this
    this.sock?.destroy()
    this.sock = this.child = null
    this.waiting = new Map()
    clearTimeout(this.idle)
    child?.kill()
    for (const w of waiting.values()) { clearTimeout(w.timer); w.fail(new Error(why)) }
  }

  async call<T = any>(q: { do: string } & Record<string, unknown>, ms = CALL): Promise<T> {
    await this.start()
    clearTimeout(this.idle)
    const id = ++this.n
    try {
      return await new Promise<T>((ok, fail) => {
        const timer = setTimeout(() => {
          this.waiting.delete(id)
          fail(new Error('That took too long, so Wolfpack gave up on it. The app may be busy or frozen.'))
          this.over('The part of Wolfpack that works this PC was started again. Try once more.')
        }, ms)
        this.waiting.set(id, { ok, fail, timer })
        this.sock!.write(JSON.stringify({ ...q, id }) + '\n')
      })
    } finally {
      clearTimeout(this.idle)
      this.idle = setTimeout(() => { if (!this.waiting.size) this.stop() }, IDLE)
      this.idle.unref?.()
    }
  }

  stop() { if (this.sock || this.child) this.over('Stopped') }
}
