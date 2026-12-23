import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { createConsole } from '../web/server.mjs'

test('build.json identifies the version and exact console source', async (t) => {
  const app = createConsole({
    origin: 'https://console.example.org',
    oauth: {},
    services: ['https://pds.example.org'],
  })
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const [res] = await once(
    request({
      host: '127.0.0.1',
      port: app.server.address().port,
      path: '/build.json',
      headers: { host: 'console.example.org' },
    }).end(),
    'response',
  )
  assert.equal(res.statusCode, 200)
  let raw = ''
  for await (const chunk of res) raw += chunk
  const build = JSON.parse(raw)
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json')))
  assert.deepEqual(Object.keys(build).sort(), [
    'commit',
    'digest',
    'modified',
    'tree',
    'version',
  ])
  assert.equal(build.version, version)
  // A checkout never claims a commit. Packaging does.
  assert.equal(build.commit, null)
  assert.match(build.digest, /^[0-9a-f]{64}$/)
})
