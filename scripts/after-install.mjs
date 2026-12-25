// npm unpacks node-pty's helper for the Mac without the right to run, and then no shell starts
// there. The packaged app takes the file over as it is here.
import { chmodSync, existsSync } from 'node:fs'

if (process.platform === 'darwin') for (const arch of ['arm64', 'x64']) {
  const helper = `node_modules/node-pty/prebuilds/darwin-${arch}/spawn-helper`
  if (existsSync(helper)) chmodSync(helper, 0o755)
}
