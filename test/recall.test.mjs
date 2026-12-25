import test from 'node:test'
import assert from 'node:assert/strict'
import { recall } from '../src/recall.mjs'
test('rank quotes and show both directions of evidence without claiming consensus', () => {
  const source = {
    id: '1',
    text: 'Dropped reconnect event',
    kind: 'observation',
    createdAt: '2026',
    revision: 'r1',
  }
  const decision = {
    id: '2',
    citationIds: ['1', null],
    text: 'Replay on reconnect',
    kind: 'decision',
    createdAt: '2025',
    revision: 'r2',
  }
  const result = recall([decision, source], 'Why did we reconnect?')
  assert.equal(result.matches[0].source.revision, 'r2')
  assert.equal(result.matches[0].related[0].source.id, '1')
  assert.equal(result.matches[1].related[0].relation, 'Cited by')
  assert.equal(recall([source], 'why?').total, 0)
  assert.equal(recall([source], 'banana').total, 0)
  assert.throws(() => recall([], 'X'.repeat(513)), RangeError)
  assert.throws(
    () => recall([], Array.from({ length: 33 }, (_, i) => 'w' + i).join(' ')),
    RangeError,
  )
})
