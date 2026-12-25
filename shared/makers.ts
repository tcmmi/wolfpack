// What it takes to put each tool to work: the one line its makers publish for installing it, their
// page about it, and what a person signs in with. A line only ever runs once they press Install,
// in a terminal they can see.
type Line = string | { win32: string; darwin: string; linux: string }
export type Tool = { cmd?: Line; url: string; plan?: string }

const NPM = 'npm install -g'
// The makers' own installers bring everything along; npm needs Node on the computer first.
const script = (ps1: string, sh: string, run = 'bash'): Line => ({ win32: `irm ${ps1} | iex`, darwin: `curl -fsSL ${sh} | ${run}`, linux: `curl -fsSL ${sh} | ${run}` })

export const TOOLS: Record<string, Tool> = {
  claude: { cmd: script('https://claude.ai/install.ps1', 'https://claude.ai/install.sh'), url: 'https://code.claude.com/docs/en/setup', plan: 'a Claude Pro, Max or Team plan' },
  codex: { cmd: script('https://chatgpt.com/codex/install.ps1', 'https://chatgpt.com/codex/install.sh', 'sh'), url: 'https://github.com/openai/codex', plan: 'a ChatGPT plan' },
  antigravity: { cmd: script('https://antigravity.google/cli/install.ps1', 'https://antigravity.google/cli/install.sh'), url: 'https://antigravity.google', plan: 'a Google account, the free one too' },
  gemini: { cmd: `${NPM} @google/gemini-cli`, url: 'https://github.com/google-gemini/gemini-cli', plan: 'a Gemini Enterprise account or an API key' },
  grok: { cmd: script('https://x.ai/cli/unified/install.ps1', 'https://x.ai/cli/unified/install.sh'), url: 'https://docs.grok.com/build/overview', plan: 'a Grok plan, or the Cursor plan you had' },
  kimi: { cmd: script('https://code.kimi.com/kimi-code/install.ps1', 'https://code.kimi.com/kimi-code/install.sh'), url: 'https://www.kimi.com/code', plan: 'a Kimi plan that includes Kimi Code' },
  devin: { cmd: script('https://static.devin.ai/cli/setup.ps1', 'https://cli.devin.ai/install.sh'), url: 'https://docs.devin.ai/cli', plan: 'a Devin account, the free one too' },
  qwen: { cmd: script('https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.ps1', 'https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh'), url: 'https://qwenlm.github.io/qwen-code-docs/', plan: 'a Qwen Plus or Pro plan' },
  muse: { cmd: script('https://dev.meta.ai/install.ps1', 'https://dev.meta.ai/install.sh'), url: 'https://dev.meta.ai/docs/muse-code', plan: 'a Muse Code plan from Meta' },
  opencode: { cmd: `${NPM} opencode-ai`, url: 'https://opencode.ai', plan: 'its free models, with no account' },
  ollama: { url: 'https://ollama.com/download' },
  lmstudio: { url: 'https://lmstudio.ai' },
  llamacpp: { cmd: { win32: 'winget install llama.cpp', darwin: 'brew install llama.cpp', linux: '' }, url: 'https://github.com/ggml-org/llama.cpp' },
}

export function installLine(id: string, platform: string): string {
  const cmd = Object.hasOwn(TOOLS, id) ? TOOLS[id].cmd : undefined
  if (!cmd) return ''
  return typeof cmd === 'string' ? cmd : platform === 'win32' ? cmd.win32 : platform === 'darwin' ? cmd.darwin : cmd.linux
}
