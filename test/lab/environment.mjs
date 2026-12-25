import { copyFileSync, existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'

const win = process.platform === 'win32'
// Git for Windows keeps its sh.exe in its own bin folder. Git Bash puts another git.exe first on the
// path (ucrt64\bin), which has none beside it, so the one that has is taken.
const gits = win ? execFileSync('where.exe', ['git.exe'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).filter(Boolean) : []
const shOf = (exe) => join(exe, '..', '..', 'bin', 'sh.exe')
const gitExe = gits.find((g) => existsSync(shOf(g))) ?? gits[0]
const git = win ? dirname(gitExe) : '/usr/bin'
const system = win ? [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot, git] : ['/usr/bin', '/bin', '/usr/sbin']
const paths = bin => [bin, dirname(process.execPath), ...system].join(delimiter)

// Only the test's own binaries, a JS runtime, Git and system utilities. In particular,
// never inherit a running room's tokens, CLI configuration, profile or agent commands.
export function testEnv(temp) {
  const dir = name => { const path = join(temp, name); mkdirSync(path, { recursive: true }); return path }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(SystemRoot|WinDir|ComSpec|PATHEXT|SystemDrive|ProgramFiles(?:\(x86\))?|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|LANG|LC_ALL|DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR)$/i.test(k)))
  const bin = dir('bin'), home = dir('home')
  // Windows PowerShell keeps its cache in the home folder's own AppData. Without one it leaves it in
  // whatever folder it was started in, and builds it anew each time.
  if (win) dir(join('home', 'AppData', 'Local'))
  return {
    ...env, PATH: paths(bin), USERPROFILE: home, HOME: home, APPDATA: dir('roaming'), LOCALAPPDATA: dir('local'),
    WOLFPACK_PATH_ONLY: '1', WOLFPACK_PATH: paths(bin), TMP: temp, TEMP: temp, TMPDIR: temp,
    LB_PLAN_LIMITS: 'off', LB_NEW_MODELS: 'off', LB_SKILLS_BASE: 'http://127.0.0.1:9', FAKE_AGY: join(temp, 'agy.json'), LB_COMMANDS_HOME: home, LB_IMPORT_HOME: home, LB_FOLDER: 'shared',
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    npm_config_offline: 'true', npm_config_update_notifier: 'false', npm_config_audit: 'false',
    ...(win ? { FAKE_SH: join(git, '..', 'bin', 'sh.exe') } : { SHELL: '/bin/sh' }),
  }
}

export function fakeBins(bin, names) {
  mkdirSync(bin, { recursive: true })
  for (const name of names) {
    if (!/^[\w-]+$/.test(name)) throw new Error('Invalid fake executable name')
    const script = join(bin, name + (win ? '.mjs' : ''))
    copyFileSync(join(process.cwd(), 'test', 'fake-agent.mjs'), script)
    for (const more of ['fake-scout.mjs', 'fake-acp.mjs', 'fake-qwen.mjs', 'fake-muse.mjs', 'fake-canvas.mjs']) copyFileSync(join(process.cwd(), 'test', more), join(bin, more))
    if (win) writeFileSync(join(bin, name + '.cmd'), '@echo off\r\n"' + process.execPath + '" "%~dp0' + name + '.mjs" %*\r\n')
    else chmodSync(script, 0o755)
  }
  return paths(bin)
}
