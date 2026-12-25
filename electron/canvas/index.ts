import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import { CanvasStore } from './store'
import { Page } from './page'
import { Canvases } from './tools'

type Handle = (channel: string, fn: (...args: any[]) => unknown) => void

// The canvas of every room: one store under the app's data, one hidden page that cleans and draws.
export function makeCanvas(data: string, out: string, emit: (channel: string, value: unknown) => void) {
  return new Canvases(new CanvasStore(join(data, 'canvas')), new Page(() => readFileSync(join(out, 'canvaspage.js'), 'utf8')), emit)
}

const room = (v: unknown) => {
  if (typeof v !== 'string' || !v) throw new Error('Which room?')
  return v
}

// What the window may ask of the canvas. The person's own changes come in as steps, checked where they arrive.
export function wireCanvas(h: Handle, canvases: Canvases, owner: (from?: BrowserWindow) => BrowserWindow | undefined) {
  h('canvas:get', (r: unknown) => canvases.get(room(r)))
  h('canvas:edit', (r: unknown, frame: unknown, steps: unknown) => canvases.person(room(r), frame, steps))
  h('canvas:frame', (r: unknown, op: unknown) => canvases.frames(room(r), (op ?? {}) as Record<string, unknown>))
  h('canvas:remark', (r: unknown, op: unknown) => canvases.remark(room(r), (op ?? {}) as Record<string, unknown>))
  h('canvas:turn', (r: unknown, turn: unknown) => canvases.undoTurn(room(r), String(turn)))
  h('canvas:save', async (r: unknown, frame: unknown, kind: unknown, scale: unknown) => {
    if (kind !== 'png' && kind !== 'html' && kind !== 'svg') throw new Error('Save as png, html or svg')
    const file = await canvases.save(room(r), String(frame), kind, typeof scale === 'number' ? scale : 1)
    const win = owner()
    const pick = { defaultPath: file.name, filters: [{ name: kind.toUpperCase(), extensions: [kind] }] }
    const chosen = win ? await dialog.showSaveDialog(win, pick) : await dialog.showSaveDialog(pick)
    if (chosen.canceled || !chosen.filePath) return null
    writeFileSync(chosen.filePath, file.data)
    return chosen.filePath
  })
}
