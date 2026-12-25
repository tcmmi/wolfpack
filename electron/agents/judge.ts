import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { BROWSER, BROWSERS, SECRET, type AgyRoom } from './agy'
import { inside, PLAN } from './bench'

// Tools that ask before a step ask the room here. The answer is the room's mode and never the
// tool's own: null is a yes, words are a no with the reason, which its model is told.
export type Rules = AgyRoom
export type Judge = ReturnType<typeof judge>

const LENT = /^mcp__wolfpack__/
const SHELLS = /^(?:bash|shell|exec|exec_command|powershell|run_command|run_shell_command|run_terminal_command|terminal|execute|monitor)$/i
const WRITES = /^(?:write|write_file|create_file|edit|edit_file|replace|search_replace|apply_patch|patch|multi_?edit|notebook_?edit|delete_file|move_file)$/i
const READS = /^(?:read|read_file|view|view_file|open_file)$/i
// What looks around without changing anything, on the disk or on the web, and a list of steps.
const LOOKS = /^(?:glob|grep|grep_search|search|search_files|list|ls|list_directory|list_dir|read_many_files|web_?fetch|web_?search|search_?web|fetch_?url|read_?media_?file|(?:set_?)?todo\w*|skill|tool_search|update_plan|enter_?plan_?mode|think|task_?(?:list|output|stop)|list_agents|get_goal|lsp|structured_output)$/i
// A tool from a server of the person's own, by the name every one of these agents gives it, and
// the agent's own subagents, whose steps are asked about one by one.
const CONNECTED = /^mcp(?:__|[.:-])|^(?:agent|task|agent_?swarm)$/i
const ASKS = /^(?:ask_user_question|askuserquestion|request_user_input|ask_question)$/i
const text = (v: unknown) => (typeof v === 'string' ? v : '')
export const fileOf = (i: Record<string, unknown>) => text(i.file_path) || text(i.absolute_path) || text(i.path) || text(i.notebook_path) || text(i.target_file)

// Git's own files, in the folder or in a repository below it: a hook written there runs at the next
// commit, past every question. The short name is another spelling of the same folder on Windows.
const GIT = /(?:^|\/)(?:\.git|git~\d+)(?:\/|$)/i

// rules is missing where a tool runs outside a room, which gives it nothing to do but talk.
export function judge(rules?: Rules) {
  const said = (e: unknown) => (e instanceof Error ? e.message : 'Wolfpack could not check this step, so it did not run.')
  const NOBODY = 'This run has no steps of its own. Answer in words.'

  // From the room's folder on, so a path in it is known however its letters are cased on Windows.
  function place(r: Rules, named: string, cwd?: string) {
    const path = resolve(r.root, relative(r.root, resolve(cwd || r.root, named)))
    // Links are followed, so one that points out of the folder counts as outside.
    let here = true, real = ''
    try { real = relative(realpathSync(r.root), inside(r.root, path)).split('\\').join('/') } catch { here = false }
    const shown = (here ? relative(r.root, path) : path).split('\\').join('/')
    return { path, here, shown, git: here && (GIT.test(shown) || GIT.test(real)) }
  }

  const it = {
    access: rules?.access,
    // Where a path really is, for reading and writing it on a tool's behalf.
    at: (named: string, cwd?: string) => (rules ? place(rules, named, cwd).path : isAbsolute(named) ? named : resolve(cwd ?? '.', named)),

    async command(line: string, cwd?: string): Promise<string | null> {
      if (!rules) return NOBODY
      if (!line.trim()) return 'Wolfpack could not read this command, so it did not run.'
      try { return await rules.command(line, cwd) } catch (e) { return said(e) }
    },

    async write(named: string, cwd?: string, gone = false): Promise<string | null> {
      if (!rules) return NOBODY
      if (rules.access === 'plan') return PLAN
      if (!named) return 'Wolfpack could not read which file this changes, so it did not change.'
      const { path, here, shown, git } = place(rules, named, cwd)
      if (git) return 'Git keeps those files itself. Use git commands instead of writing in .git.'
      if (rules.access === 'full') return null
      const what = `${gone ? 'Delete' : existsSync(path) ? 'Edit' : 'Create'} ${shown}`
      try {
        if (!here) await rules.outside(what, path)
        else if (rules.access === 'ask' && !(await rules.confirm(what))) return `The person declined the change to ${shown}. Ask them what they want instead.`
        return null
      } catch (e) { return said(e) }
    },

    read(named: string, cwd?: string): string | null {
      if (!rules) return NOBODY
      const { here, shown } = place(rules, named, cwd)
      return !here && rules.access !== 'full' && SECRET.test(shown) ? `Wolfpack does not open ${shown} for you: files like it hold logins. Do without it, or tell the person what you need from it.` : null
    },

    // A tool from a server of the person's own. One Wolfpack has never heard of cannot be read, so it
    // does not run where the mode has anything to say about it.
    async other(name: string): Promise<string | null> {
      if (!rules) return NOBODY
      // The room lends its own, where the person sees what happens.
      if (rules.held.includes('browser_open') && BROWSERS.test(name)) return BROWSER
      if (rules.access === 'plan') return PLAN
      if (rules.access === 'full') return null
      if (!CONNECTED.test(name)) return `Wolfpack does not know the step ${name} and cannot tell what it does, so it did not run. Do it with another tool, or tell the person what you need.`
      if (rules.access !== 'ask') return null
      try { await rules.connected(name); return null } catch (e) { return said(e) }
    },

    // Whether a name is one of the tools the room lends.
    lent: (name: string) => !!rules?.held.includes(name),

    // A step known only by the name of its tool and what the tool is given.
    async step(name: string, input: Record<string, unknown>, cwd?: string): Promise<string | null> {
      if (!rules) return NOBODY
      if (LENT.test(name) && it.lent(name.replace(LENT, ''))) return null
      if (SHELLS.test(name)) return it.command(Array.isArray(input.command) ? input.command.join(' ') : text(input.command) || text(input.cmd), text(input.directory) || text(input.cwd) || cwd)
      if (WRITES.test(name)) return it.write(fileOf(input), cwd, /delete/i.test(name))
      if (READS.test(name)) return it.read(fileOf(input), cwd)
      if (ASKS.test(name)) return it.lent('ask_person') ? 'Nobody sees that question. Put it to the person with the tool mcp__wolfpack__ask_person: they get a card, you get the answer.' : 'Nobody is there to ask. Decide yourself and say what you decided.'
      if (LOOKS.test(name)) return null
      return it.other(name)
    },
  }
  return it
}
