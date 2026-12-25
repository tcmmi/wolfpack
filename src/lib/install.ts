import { installLine, TOOLS } from '../../shared/makers'

const here = typeof navigator === 'undefined' ? '' : navigator.platform
const platform = here.startsWith('Win') ? 'win32' : /Mac/.test(here) ? 'darwin' : 'linux'

// The one line each tool's makers publish for installing it here. Agents without one link to their page.
export const INSTALL: Record<string, { cmd?: string; url: string }> = Object.fromEntries(
  Object.entries(TOOLS).map(([id, t]) => [id, { cmd: installLine(id, platform) || undefined, url: t.url }]),
)
