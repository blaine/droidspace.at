import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priorWork } from '../src/brief.mjs'

test('prior work groups evidence across writers and highlights partial overlap', () => {
  const item = (id, kind, text, threadId, repo = 'alice') => ({
    id,
    kind,
    text,
    threadId,
    ref: { repo },
    revision: id + '-v1',
    createdAt: '2026-01-01T00:00:00Z',
  })
  const records = [
    item('a', 'thread', 'Lost notification'),
    item('b', 'thread', 'Reconnect'),
    item('1', 'exchange', 'On reconnect: ' + 'a'.repeat(500), 'a', 'bob'),
    item('2', 'alternative', 'Always poll', 'a'),
    item('3', 'decision', 'Reload the snapshot', 'a'),
    item('4', 'question', 'Reconnect notification', 'missing'),
  ]
  const r = priorWork(records, 'RECONNECT notification')
  assert.equal(r.total, 2)
  assert.equal(r.items[0].thread.id, 'a')
  const { source } = r.items[0].matches.items[0]
  assert.equal(source.ref.repo, 'bob')
  assert.equal(source.revision, '1-v1')
  assert.equal(source.truncated, true)
  assert.deepEqual(
    r.items[0].context.items.map((x) => x.kind),
    ['decision', 'alternative'],
  )
  assert.deepEqual(r.items[1].matchedTerms, ['reconnect'])
  assert.equal(priorWork(records, 'connect').total, 0)
  assert.throws(() => priorWork(records, '---'))
})
