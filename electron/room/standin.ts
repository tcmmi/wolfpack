// The Windows counterpart of the POSIX stand-in. Only management commands are
// forwarded. Resolve on the original PATH, never in the agent's working folder.
import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { launch } from '../system'
import { envName, manages } from './reach'

const [command, ...args] = process.argv.slice(2)
const why = process.env[envName(command || '')]
if (!command || !/^[\w@+-][\w.@+-]*$/.test(command) || !manages(args)) {
  console.error(why || 'Wolfpack did not run this. Reach other agents through the room.')
  process.exitCode = 126
} else {
  const here = resolve(__dirname).toLowerCase()
  const path = (process.env.PATH || '').split(delimiter).map(p => p.replace(/^"|"$/g, ''))
    .filter(p => p && resolve(p).toLowerCase() !== here)
  const target = path.flatMap(p => ['.com', '.exe', '.bat', '.cmd'].map(ext => join(p, command + ext))).find(p => existsSync(p))
  if (!target) {
    console.error(command + ': command not found')
    process.exitCode = 127
  } else {
    delete process.env.ELECTRON_RUN_AS_NODE
    const child = launch(target, args, { stdio: 'inherit' })
    child.on('error', () => { process.exitCode = 127 })
    child.on('exit', code => { process.exitCode = code ?? 1 })
  }
}
