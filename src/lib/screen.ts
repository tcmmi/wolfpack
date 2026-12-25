import { Terminal, type ITerminalOptions } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'

// xterm and its addons. term.ts loads this file the first time a shell needs a screen, so a window
// that never shows a terminal never loads or parses them.
export function screen(options: ITerminalOptions, link: (uri: string) => void) {
  const term = new Terminal(options)
  const fit = new FitAddon(), search = new SearchAddon()
  term.loadAddon(fit)
  term.loadAddon(search)
  term.loadAddon(new WebLinksAddon((_e, uri) => link(uri)))
  return { term, fit, search }
}
