import test from 'node:test'
import assert from 'node:assert/strict'
import plugin from './dist/server.js'

test('compiled plugin makes no network request without valid configuration', async (t) => {
  let descriptors, rpc, connection
  const tools = new Map()
  const bb = {
    settings: {
      define(s) {
        descriptors = s
        return { get: async () => ({ connection }), onChange() {} }
      },
    },
    sdk: {},
    agents: {
      registerTool(tool) {
        tools.set(tool.name, tool)
      },
    },
    cli: { register() {} },
    onDispose() {},
    events: { on() {} },
    storage: { kv: { list: async () => [], get: async () => undefined } },
    rpc: {
      register(_, handlers) {
        rpc = handlers
      },
    },
  }
  let requests = 0
  t.mock.method(globalThis, 'fetch', () => {
    requests++
    throw Error()
  })
  plugin(bb)
  for (const name of ['droidspace_status', 'droidspace_check']) {
    const tool = tools.get(name)
    assert.equal(tool.parameters.safeParse({ threadId: 'another' }).success, false)
    const result = await tool.execute({}, { threadId: 'current', projectId: 'project' })
    const { build, ...sharing } = JSON.parse(result)
    assert.deepEqual(sharing, { sharing: 'off' })
    // Only local status names the installed build. Released copies are stamped.
    assert.deepEqual(
      Object.keys(build ?? {}),
      name === 'droidspace_status' ? ['version', 'commit', 'tree', 'modified'] : [],
    )
  }
  for (const [name, args] of [
    ['droidspace_evidence', { question: 'Any words' }],
    ['droidspace_open', { reference: 'a'.repeat(64) }],
  ]) {
    const signal = new AbortController().signal
    const context = { threadId: 'current', projectId: 'project', signal }
    const answer = await tools.get(name).execute(args, context)
    assert.match(answer, /off for this project/)
  }
  assert.equal(descriptors.connection.secret, true)
  const ctx = {
    experimental_caller: { kind: 'client' },
    experimental_signal: new AbortController().signal,
  }
  assert.equal((await rpc.state(null, ctx)).status, 'setup')
  connection = JSON.stringify({
    profile: '../other',
    identifier: 'test',
    password: 'never-return-this',
    space: 'invalid',
  })
  const result = await rpc.state(null, ctx)
  assert.equal(result.status, 'unavailable')
  assert.ok(!JSON.stringify(result).includes('never-return-this'))
  assert.equal(requests, 0)
  assert.equal(
    await rpc.enable(
      {},
      { ...ctx, experimental_caller: { kind: 'plugin', pluginId: 'external' } },
    ),
    false,
  )
})
