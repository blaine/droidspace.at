// What a test starts has to stop with it, also if that starts only after the test's limit.
// Otherwise the file never ends.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { stopWith } from './stop-with.mjs'

// Each of these tests is over long before its servers are up.
const file = `
import './loopback.mjs'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { network } from './network.mjs'
import { servers } from './servers.mjs'
import { start } from './web-browser.mjs'
const late = {
  servers: (t) => servers(t),
  network: (t) => network(t),
  console: async (t) => (await sleep(100), start(t, { demo: { alice: {}, bob: {}, carol: {} } })),
}
for (const [name, run] of Object.entries(late))
  test(name, { timeout: 1 }, async (t) => {
    await run(t).then(
      () => console.log(name, 'went on'),
      (error) => console.log(name, 'stopped:', error.message),
    )
  })
`
test(
  'a file ends although its servers start after the limit',
  { timeout: 240000 },
  async (t) => {
    const { NODE_TEST_CONTEXT, ...env } = process.env
    const child = spawn(process.execPath, ['--input-type=module', '-e', file], {
      ...{ cwd: import.meta.dirname, env, stdio: ['ignore', 'pipe', 'inherit'] },
    })
    await stopWith(t, () => child.kill('SIGKILL'))
    let said = ''
    child.stdout.setEncoding('utf8').on('data', (text) => (said += text))
    assert.deepEqual(await once(child, 'close'), [1, null], said)
    for (const name of ['servers', 'network', 'console'])
      assert.match(said, new RegExp(name + ' stopped: The test was over before'), said)
    assert.match(said, /cancelled 3\b/)
  },
)
