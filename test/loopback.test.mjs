import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { withProject } from './trail-network.mjs'

const addresses = () =>
  process
    ._getActiveHandles()
    .filter((h) => typeof h.address === 'function' && typeof h.listen === 'function')
    .map((h) => h.address())
    .filter((a) => typeof a === 'object' && a)

test('no synthetic server accepts connections from another machine', async () => {
  const forms = [[0], ['0'], [0, () => {}], [{ port: 0 }], [], [() => {}], [0, undefined]]
  for (const args of forms) {
    const server = createServer().listen(...args)
    await new Promise((ready) =>
      server.listening ? ready() : server.on('listening', ready),
    )
    assert.equal(server.address().address, '127.0.0.1', JSON.stringify(args))
    await new Promise((closed) => server.close(closed))
  }
  await withProject(async () => {
    const open = addresses()
    assert(open.length >= 4, 'three account servers and a directory')
    assert.deepEqual([...new Set(open.map((a) => a.address))], ['127.0.0.1'])
  })
})
