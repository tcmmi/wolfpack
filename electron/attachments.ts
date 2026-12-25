import { randomUUID } from 'node:crypto'
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { hideDrawer } from './git'

// Only a paste or an upload named by Wolfpack in its own staging folder can be moved.
// A selected file, even one with the same name elsewhere, always keeps its original.
function staged(data: string, file: string) {
  const dir = join(resolve(data), 'attachments')
  if (dirname(resolve(file)) !== dir || !/^(?:[\w-]{1,30}-)?\d{4}-\d\d-\d\d-[\da-f]{8}(?:\.\w*)?$/.test(basename(file))) return false
  return lstatSync(dir).isDirectory() && lstatSync(file).isFile()
}

// Same drive, no second copy even briefly. Across drives keep the source until the copy succeeds.
function transfer(file: string, to: string, move: boolean) {
  if (move && !existsSync(to)) {
    try { return renameSync(file, to) } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    }
  }
  copyFileSync(file, to, constants.COPYFILE_EXCL)
  if (move) try { unlinkSync(file) } catch (e) { unlinkSync(to); throw e }
}

// Attachments go inside the room's folder where every agent may read them, under a plain name.
export function placeAttachments(ws: string | undefined, data: string, files: string[]) {
  if (!ws) return files
  const dir = join(ws, '.wolfpack', 'attachments')
  const placed = new Map<string, string>()
  return files.map((f) => {
    try {
      if (placed.has(f)) return placed.get(f)!
      const s = statSync(f)
      if (!s.isFile() || s.size > 200e6) return f
      const move = staged(data, f)
      if (!move && !relative(ws, f).startsWith('..') && !isAbsolute(relative(ws, f))) return f
      for (const folder of [dirname(dir), dir]) if (existsSync(folder) && !lstatSync(folder).isDirectory()) return f
      mkdirSync(dir, { recursive: true })
      hideDrawer(ws)
      const ext = extname(f).replace(/[^.\w]/g, '').slice(0, 10)
      const name = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${basename(f, extname(f)).normalize('NFKD').replace(/[^\w.-]+/g, '-').slice(0, 40)}-${randomUUID().slice(0, 8)}${ext}`
      const to = join(dir, name)
      transfer(f, to, move)
      placed.set(f, to)
      return to
    } catch {
      return f
    }
  })
}
