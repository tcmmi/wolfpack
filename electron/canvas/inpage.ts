// Bundled for the hidden pages (scripts/build.mjs makes out/canvaspage.js of it) and put into them by
// page.ts. Every answer says whether it worked, so a refusal reaches the caller with its words.
import { apply, clean, looks, outline, pointed, problems, svg } from '../../shared/canvasdom'

const fns = { clean, apply, outline, pointed, problems, looks, svg }
const api = {
  run(name: keyof typeof fns, args: unknown[]) {
    try { return { ok: true, value: (fns[name] as (...a: unknown[]) => unknown)(...args) } } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) } }
  },
  // The document the page holds, outlined and checked, for a frame that is on show in it.
  see(from: string | undefined, width: number, height: number) {
    try {
      return { ok: true, value: { outline: outline(document, from), problems: from ? [] : problems(document, width, height), looks: from ? looks(document, from) : null } }
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) } }
  },
}
;(globalThis as unknown as { canvasdom: typeof api }).canvasdom = api
