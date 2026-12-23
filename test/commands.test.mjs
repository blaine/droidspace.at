import assert from 'node:assert/strict'
import test from 'node:test'
import { command, UsageError } from '../src/commands.mjs'
import { identity } from '../src/model.mjs'
import { collections } from '../src/wire.mjs'

const did = 'did:web:author.example.org'
const space = 'at:space/' + did + '/at.droidspace.project/example'
const thread = { repo: did, collection: collections[0], rkey: 'example' }
const key = identity({ ...thread, space })
const existing = {
  ...thread,
  value: { $type: collections[0], title: 'Example', createdAt: '2026-01-01T00:00:00.000Z' },
}
const draft = { title: 'Example', prompt: 'Why?', reply: 'Evidence.' }
const audience = [{ did, read: true, write: true }]

function fixture() {
  let revision = 'initial'
  const state = () => ({
    snapshot: { space, records: revision ? [existing] : [] },
    revisions: new Map(revision ? [[key, revision]] : []),
  })
  const api = {
    members: async () => audience,
    snapshot: async () => state(),
    async publish(rows, allowed) {
      assert.equal(rows.length, 2)
      if (!(await allowed(audience, state()))) throw Error('Publication was not approved')
    },
  }
  const act = (token, value = draft) =>
    command(
      ['share', 'example', 'first', ...(token ? ['--approve', token] : [])],
      { did, open: () => api },
      { role: 'owner', space },
      { input: async () => JSON.stringify(value) },
    )
  return { act, api, state, change: (next) => (revision = next) }
}

test('manual sharing binds the exact thread revision and draft to approval', async () => {
  const { act, change } = fixture()
  const { approval } = await act()
  await assert.rejects(act(approval, { ...draft, reply: 'Other' }), UsageError)
  assert.equal((await act(approval)).created, true)
  change('replaced')
  await assert.rejects(act(approval), UsageError)
  change(null)
  const create = await act()
  change('initial')
  await assert.rejects(act(create.approval), UsageError)
})

test('a concurrent thread revision between preview, append and dispatch blocks publication', async () => {
  for (const at of [2, 3]) {
    const { act, api, change, state } = fixture()
    const { approval } = await act()
    let reads = 0
    api.snapshot = async () => {
      const before = state()
      if (++reads === at - 1) change('replaced')
      return before
    }
    await assert.rejects(act(approval), /Thread changed|not approved/)
  }
})
