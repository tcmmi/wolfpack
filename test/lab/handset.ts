import { about, FROM, pack, unpack, use } from '../../shared/phone'
import * as page from '../../shared/seal'

// A phone for the lab, made of the page's own half of the encryption (shared/seal.ts) and nothing
// of the computer's. It holds a code's address, asks to be let in, and stays on the line, which is
// all the desktop's side needs to see. A probe bundles this file and loads it.

export class Handset {
  id = ''
  digits = ''
  private key = new Uint8Array(0)
  private session = ''
  private s = new Uint8Array(0)
  private n = 0
  private nonce = page.toText(page.random(16))
  private line?: AbortController
  // base: where the server answers. name, kind: what the card on the computer shows.
  constructor(readonly base: string, readonly name = 'Pixel 12', readonly kind = 'Chrome on Android') {}

  private post(path: string, who: string, body: Uint8Array, signal?: AbortSignal) {
    return fetch(this.base + path, { method: 'POST', headers: { [FROM]: who }, body: body as BodyInit, signal })
  }

  // One knock with the code's address. wait: the computer is asking its person. no: turned away.
  // in: let in, and this phone has its key. A number is the server's refusal.
  async pair(link: string): Promise<'wait' | 'no' | 'in' | number> {
    const [invite, secret] = link.split('#p=')[1].split('&')[0].split('.')
    const key = page.derive(page.toBytes(secret), invite, use.invite)
    this.digits = page.digits(page.toBytes(secret), this.nonce)
    const r = await this.post('/pair', invite, page.seal(key, about.pair(invite, 'up'), pack({ nonce: this.nonce, name: this.name, kind: this.kind })))
    if (!r.ok) return r.status
    const { head } = unpack(page.unseal(key, about.pair(invite, 'down'), new Uint8Array(await r.arrayBuffer())))
    if (head.key) { this.id = head.id; this.key = page.toBytes(head.key); return 'in' }
    return head.no ? 'no' : 'wait'
  }

  // Opens a session and one stream that stays open, which is what "here now" means on the computer.
  async follow(): Promise<number> {
    const r = page.toText(page.random(8))
    const a = await this.post('/open', this.id, page.seal(this.key, about.open(this.id, 'up'), pack({ r })))
    if (!a.ok) return a.status
    this.session = unpack(page.unseal(this.key, about.open(this.id, 'down', r), new Uint8Array(await a.arrayBuffer()))).head.s
    this.s = page.derive(this.key, this.session, use.session)
    const n = ++this.n
    this.line = new AbortController()
    const stream = await this.post('/stream', `${this.session}.${n}`, page.seal(this.s, about.call(this.session, n, 'up'), pack({})), this.line.signal)
    // Read on, so the line stays up; what comes down is not this probe's business.
    void (async () => { try { for await (const _ of stream.body!) { /* the phone only listens */ } } catch { /* hung up */ } })()
    return stream.status
  }

  hang() { this.line?.abort() }
}
