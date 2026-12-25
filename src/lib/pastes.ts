import { desk } from './desk'
import { nameOf } from '../../shared/pictures'

// A paste too long to read in a message box becomes a file, the way a picture does: the agents get
// its path and read it, the person sees one chip and can still look at it or have the text back.
export const BIG_CHARS = 32 * 1024
export const BIG_LINES = 400

export const linesOf = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length
export const isBig = (text: string) => text.length > BIG_CHARS || linesOf(text) > BIG_LINES

// The line count is part of the file's name, so the chip can say it without reading the file, also
// in a room opened later and after the file was copied into the room's folder.
export const pastedLines = (path: string) => {
  const m = nameOf(path).match(/pasted-(\d+)l-[\w-]*\.txt$/i)
  return m ? Number(m[1]) : null
}
export const pasteLabel = (lines: number) => `Pasted text, ${lines.toLocaleString('en-US')} lines`

const dataOf = (text: string) => new Promise<string>((done, fail) => {
  const r = new FileReader()
  r.onload = () => done(String(r.result))
  r.onerror = () => fail(new Error('The text could not be read for saving'))
  r.readAsDataURL(new Blob([text], { type: 'text/plain' }))
})

// Saved where pictures and other attachments are, in the room's folder or else the app's own.
export async function savePaste(text: string, folder?: string): Promise<string> {
  const path = await desk.call('attach:data', await dataOf(text), 'txt', folder, `pasted-${linesOf(text)}l`)
  if (!path) throw new Error('The pasted text is too large to keep as a file')
  return path
}

// The text of a paste that was kept as a file, or null where it is gone.
export async function readPaste(path: string): Promise<{ text: string; cut: boolean } | null> {
  return desk.call('paste:read', path)
}
