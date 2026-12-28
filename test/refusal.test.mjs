// Exit code 2 promises that the same request will fail again. These are the
// failures that look like a refusal and are not, and the reverse.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { command } from '../src/commands.mjs'
import { appCommand } from '../src/app-command.mjs'
import { catalogCommand } from '../src/catalog-command.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { github } from '../src/github.mjs'
import { linearConnector } from '../src/linear.mjs'
import { sources } from '../plugin/package-native.mjs'
import { exitCode, explain } from '../src/dispatch.mjs'

const did = 'did:web:author.example.org'
const space = 'at:space/' + did + '/at.droidspace.project/example'
const members = [{ did, read: true, write: true }]
const lens = JSON.stringify({
  version: 1,
  lenses: [
    {
      collection: 'example.board.card',
      version: 1,
      when: { path: 'format', equals: 'card/1' },
      kind: 'card',
      title: 'title',
      losses: ['None known'],
      passages: [{ field: 'source', anchor: 'key', text: 'title' }],
    },
  ],
})
const project = (missing = {}, more) => ({
  async snapshotWithCollections(_, discover) {
    discover?.(() => [])
    const result = { snapshot: { space, records: [] }, revisions: new Map(), ...missing }
    return { result, members, additional: [], invalid: 0 }
  },
  members: async () => members,
  snapshot: async () => ({
    snapshot: { space, records: [] },
    revisions: new Map(),
    gaps: [],
    ...missing,
  }),
  ...more,
})
const session = (role) => ({ identifier: did, space, role })
const account = (api) => ({ did, open: () => api })
const code = async (promise) => {
  const error = await promise.then(
    () => assert.fail('expected a failure'),
    (e) => e,
  )
  return [exitCode(error), explain(error)]
}
const other = 'did:web:other.example.org'
const away = {
  unavailable: 1,
  omitted: 1,
  excluded: [{ repo: other, reason: 'unavailable' }],
}
const id = '0'.repeat(64)

test('a missing writer is an outage, even where a check reports it', async () => {
  const enable = (api, publisher) =>
    code(catalogCommand(account(api), session('curator'), ['enable', publisher, id]))
  const gone = await enable(project(away), other)
  assert.equal(gone[0], 1)
  assert.match(gone[1], /other\.example\.org.*cannot be read now/)
  assert.equal((await enable(project(away), did))[0], 2)
  // A write that needs nothing of theirs goes ahead and says what is missing.
  const args = [session('publisher'), ['publish'], () => lens]
  const preview = await catalogCommand(account(project(away)), ...args)
  assert.equal(preview.omitted, 1)
  const whole = await catalogCommand(account(project()), ...args)
  assert.equal(preview.approval, whole.approval)
  const report = (api) => {
    const args = ['report', 'bafyexample']
    return code(appCommand(account(api), session('worker:example.board.card'), args))
  }
  const text = 'App, audience or lens changed. Review apps list and start again.'
  // The owner's selections are always readable, so this one does not exist.
  assert.deepEqual(await report(project(away)), [2, text])
  assert.deepEqual(await report(project()), [2, text])
  for (const args of [
    ['quote', 'dsc1_' + id],
    ['memory', id],
    ['memory', '--after', id],
  ]) {
    const look = (api) => code(memoryCommand(api, space, args, []))
    const [refused, said] = await look(project())
    assert.equal(refused, 2)
    const [later, why] = await look(project(away))
    assert.equal(later, 1)
    // The reason that can pass stands first.
    assert.match(why, /^Everything by 1 writer.*cannot be read now/)
    assert(why.includes('Otherwise: ' + said.split('. ')[0]))
  }
  const read = (api) => code(command(['read', id], account(api), session('reader'), {}))
  assert.equal((await read(project()))[0], 2)
  assert.equal((await read(project(away)))[0], 1)
})
test('a failure after a write may have been sent never claims a refusal', async () => {
  const sent = project(
    {},
    {
      createAdditional: async () => {
        throw Error('socket closed')
      },
    },
  )
  const publish = (...more) =>
    catalogCommand(account(sent), session('publisher'), ['publish', ...more], () => lens)
  const { approval } = await publish()
  assert.equal((await code(publish('--approve', approval)))[0], 1)
  // The Space was created. Only its reference is a surprise.
  const create = { did, create: async () => space + '2' }
  assert.deepEqual(await code(command(['create'], create, session('owner'), {})), [
    1,
    'Unexpected project reference.',
  ])
})
test('a source that cannot be read is not a refusal', async () => {
  const read = async () => ({ errors: ['rate limited'] })
  const url = 'https://github.com/orchard/maps/issues/1'
  assert.equal((await code(github(['inspect', url], null, null, { read })))[0], 1)
  assert.equal((await code(github(['inspect', 'elsewhere'], null, null, { read })))[0], 2)
  const down = async () => new Response('', { status: 503 })
  const options = { env: { LINEAR_API_KEY: 'synthetic' }, fetch: down }
  const inspect = linearConnector.command(['inspect', 'DS-1'], null, null, options)
  assert.equal((await code(inspect))[0], 1)
})
test('input that cannot be parsed is refused with the same words as before', async () => {
  const report = (body) =>
    code(
      command(['share', 'thread', 'turn'], account(project()), session('owner'), {
        input: async () => body,
      }),
    )
  assert.deepEqual(await report('{'), [2, 'Invalid JSON input.'])
  const capture = (body) =>
    code(
      catalogCommand(
        account(project()),
        session('source:example.board.card'),
        ['capture'],
        () => body,
      ),
    )
  assert.deepEqual(await capture('{'), [2, 'Invalid JSON input.'])
  // The same class of error from a server proves nothing.
  const [status, text] = await code(Promise.reject(new SyntaxError('Unexpected token')))
  assert.deepEqual([status, text], [1, 'Invalid JSON input.'])
})

test('agent text loads without connectors, apps or the CLI, for the bb plugin', () => {
  const src = join(import.meta.dirname, '../src')
  const loaded = new Set()
  const visit = (name) => {
    if (loaded.has(name)) return
    loaded.add(name)
    const text = readFileSync(join(src, name), 'utf8')
    for (const [, next] of text.matchAll(/from '\.\/([^']+\.mjs)'/g)) visit(next)
  }
  visit('agent-text.mjs')
  for (const name of loaded) assert(sources.src.includes(name), name)
  assert(!loaded.has('dispatch.mjs'))
})
