import assert from 'node:assert/strict'
import { getPriority, setPriority, constants } from 'node:os'
import { test } from 'node:test'
import { launch } from '../electron/system'

const sleeper = ['-e', 'setTimeout(() => {}, 4000)']

test('a started agent runs below normal priority, which the system itself reports', async () => {
  // Run by an agent that Wolfpack itself started, this test is lowered already, and so would be any
  // child: it goes back to normal first, so only launch() can have lowered the child.
  const was = getPriority()
  if (was === constants.priority.PRIORITY_BELOW_NORMAL) setPriority(constants.priority.PRIORITY_NORMAL)
  const child = launch(process.execPath, sleeper, { stdio: 'ignore' })
  try {
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(getPriority(child.pid!), constants.priority.PRIORITY_BELOW_NORMAL)
    assert.notEqual(getPriority(), constants.priority.PRIORITY_BELOW_NORMAL, 'and this process is not lowered')
  } finally { child.kill(); setPriority(was) }
})

test('a program that is missing, or gone before its priority is set, still comes back without a throw', async () => {
  const missing = launch('wolfpack-no-such-program', [], { stdio: 'ignore' })
  const seen = await new Promise<string>((r) => missing.once('error', (e: NodeJS.ErrnoException) => r(e.code ?? '')))
  assert.equal(seen, 'ENOENT')
  const quick = launch(process.execPath, ['-e', '0'], { stdio: 'ignore' })
  await new Promise((r) => quick.once('exit', r))
})
