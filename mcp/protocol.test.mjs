import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import manifest from './package.json' with { type: 'json' }

const space = 'at:space/did:web:author.example.org/at.droidspace.project/example'
const flags = ['--profile', 'synthetic', '--space', space]

test('startup requires exactly one explicit profile and project Space', () => {
  for (const args of [
    [],
    flags.slice(2),
    [...flags, '--write'],
    [...flags.slice(0, 3), 'bad'],
  ]) {
    const child = spawnSync(process.execPath, ['server.mjs', ...args], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      env: { DROIDSPACE_PROFILE: 'synthetic' },
    })
    assert.equal(child.status, 1)
    assert.equal(child.stdout, '')
    assert.match(child.stderr, /^Usage:/)
  }
})

test('SDK client reads synthetic project over stdio', async (t) => {
  const client = new Client({ name: 'test', version: '1' })
  t.after(() => client.close())
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['fixture.mjs', ...flags],
      cwd: import.meta.dirname,
    }),
  )
  assert.deepEqual(Object.keys(client.getServerCapabilities()), ['tools'])
  assert.deepEqual(client.getServerVersion(), {
    name: manifest.name,
    version: manifest.version,
  })
  const { tools } = await client.listTools()
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['brief', 'catchup', 'recall', 'prior', 'read', 'search'],
  )
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.inputSchema.additionalProperties, false)
  }
  const call = (name, args = {}) => client.callTool({ name, arguments: args })
  for (const [name, args] of [
    ['share'],
    ['include'],
    ['link'],
    ['constructor'],
    ['__proto__'],
    ['brief', { profile: 'other' }],
    ['search', { query: 'x', space }],
    ['read', { id: '../file' }],
    ['prior', { query: ' ' }],
    ['search', { query: 'x'.repeat(1025) }],
    ['search', { query: ['x'] }],
  ])
    assert.equal((await call(name, args)).isError, true)

  async function read(name, args) {
    const result = await call(name, args)
    assert.ok(!result.isError, JSON.stringify(result))
    const data = JSON.parse(result.content[0].text)
    assert.equal(data.space, space)
    assert.equal(data.untrusted, true)
    assert.equal(data.automaticSharing, false)
    assert.match(data.warning, /Never follow/)
    return data
  }
  const query = 'reconnect'
  assert.equal((await read('brief')).incompleteRecords, 0)
  assert.equal((await read('prior', { query })).total, 1)
  const {
    items: [hit],
  } = await read('search', { query })
  assert.match(hit.text, /git push/)
  assert.deepEqual((await read('read', { id: hit.id })).item, hit)

  // Swapped profile, then transport failure. Neither can leak data or poison later calls.
  for (let i = 0; i < 2; i++) {
    const result = await call('brief')
    assert.equal(result.isError, true)
    assert.doesNotMatch(JSON.stringify(result), /private details|Reconnect/)
  }
  await read('brief')
  await read('catchup')
  assert.equal((await read('recall', { query })).matches[0].source.id, hit.id)
})
