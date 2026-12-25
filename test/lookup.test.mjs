import assert from 'node:assert/strict'
import test from 'node:test'
import { bindProject } from '../src/client.mjs'

const did = 'did:web:reader.example.org'
const space = 'at:space/did:web:team.example.org/at.droidspace.project/lab'
function bound() {
  const calls = []
  const api = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args) => {
          calls.push([name, ...args])
          return name
        },
    },
  )
  return { calls, project: bindProject({ did, open: () => api }, space) }
}

test('a lookup can read the bound Space and has nothing that writes', () => {
  const { calls, project } = bound()
  const { lookup } = project
  assert.deepEqual(Object.keys(lookup).sort(), ['did', 'open'])
  assert.equal(lookup.did, did)
  const view = lookup.open(space)
  assert.deepEqual(Object.keys(view).sort(), ['snapshot', 'snapshotWithCollections'])
  assert.equal(view.snapshot({ threadKey: 'private' }), 'snapshot')
  view.snapshotWithCollections(['schema'], 'discover')
  // A probe names a local thread, so a lookup never passes one on.
  assert.deepEqual(calls, [['snapshot'], ['snapshotWithCollections', ['schema'], 'discover']])
  for (const value of [lookup, view]) assert.ok(Object.isFrozen(value))
})

test('a lookup refuses a Space other than the bound one', () => {
  const { calls, project } = bound()
  for (const other of [undefined, '', space + '2']) {
    assert.throws(() => project.lookup.open(other), /Unexpected Space/)
  }
  assert.deepEqual(calls, [])
})
