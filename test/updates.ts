import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import Module from 'node:module'
import { test } from 'node:test'
import updater from 'electron-updater'

// Looking for a new Wolfpack by hand and by itself. The updater is electron-updater's own for Windows
// on every system, except that it asks nobody: answer says what it found.
async function open(isPackaged: boolean, settings: object) {
  const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown }, load = loader._load
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  loader._load = (id, ...rest) => (id === 'electron' ? electron : load.call(Module, id, ...rest))
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
  electron.app.isPackaged = isPackaged
  try {
    const { Updates } = await import('../electron/updates')
    const own = updater.autoUpdater as unknown as EventEmitter & { checkForUpdates(): Promise<unknown>; downloadUpdate(): Promise<unknown> }
    own.removeAllListeners()
    const fake = { looks: 0, answer: () => {}, say: (what: string, info?: object) => { own.emit(what, info) } }
    own.checkForUpdates = async () => { fake.looks++; own.emit('checking-for-update'); await new Promise((ok) => setTimeout(ok, 20)); fake.answer() }
    own.downloadUpdate = async () => {}
    return { fake, updates: new Updates({ settings } as never, () => {}) }
  } finally { loader._load = load; Object.defineProperty(process, 'platform', platform) }
}
const electron = {
  app: Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.0.0', getName: () => 'Wolfpack', whenReady: async () => {}, getPath: () => '', getAppPath: () => '' }),
  net: { fetch: async () => { throw new Error('offline') } },
}

test('updates: pressed while Wolfpack looks by itself, it is one look, and says when that was', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { fake, updates } = await open(true, {})
  fake.answer = () => fake.say('update-not-available')
  updates.start()
  const t0 = Date.now(), s = await updates.check()
  assert.equal(fake.looks, 1)
  assert.ok(s.state === 'none' && s.at! >= t0 && s.at! <= Date.now(), JSON.stringify(s))
  await updates.check()
  assert.equal(fake.looks, 2, 'and the next one looks again')
})

test('updates: a download that waits for the restart is not offered again', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { fake, updates } = await open(true, { autoUpdate: false })
  fake.answer = () => fake.say('update-available', { version: '1.1.0' })
  updates.start()
  assert.deepEqual(await updates.check(), { state: 'available', version: '1.1.0' })
  updates.download()
  assert.equal((await updates.check()).state, 'downloading')
  fake.say('update-downloaded', { version: '1.1.0' })
  assert.deepEqual(await updates.check(), { state: 'ready', version: '1.1.0' })
  assert.equal(fake.looks, 1)
})

test('updates: without a connection it says so, and can be tried again', async () => {
  const { fake, updates } = await open(true, {})
  fake.answer = () => { throw new Error('offline') }
  assert.deepEqual(await updates.check(), { state: 'error', error: 'offline' })
  await updates.check()
  assert.equal(fake.looks, 2)
})

test('updates: a copy that runs from its source never looks', async () => {
  const { fake, updates } = await open(false, {})
  assert.deepEqual([await updates.check(), fake.looks], [{ state: 'source' }, 0])
})
