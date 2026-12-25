import type { AgentInfo } from './types'

// What stands beside Antigravity while it has neither. Its own part of the Agents page says it too.
export const AGY_NEEDS = 'Sign in with your Google account or use a Gemini API key.'

// Claude Code or Codex can be signed in to the same account twice: in the terminal, and again as an
// account in Wolfpack. That is one plan and one crewmate, so only the first is listed, and it names
// the others in `also`. Rooms, flows and settings keep the ids they were made with, which are read
// through here: when a login changes, the two are told apart again and nothing is lost.
type Known = Pick<AgentInfo, 'id' | 'also'>[]

export const loginOf = (id: string, agents: Known) => agents.find((a) => a.also?.includes(id))?.id ?? id
export const crewOf = (ids: string[], agents: Known) => [...new Set(ids.map((id) => loginOf(id, agents)))]
