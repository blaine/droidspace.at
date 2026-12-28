import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catchup } from '../src/catchup.mjs'

function row(id, kind, day, fields = {}) {
  return {
    id,
    kind,
    createdAt: `2026-03-${String(day).padStart(2, '0')}T00:00:00.000Z`,
    revision: id + '-r1',
    ref: { repo: 'alice' },
    untrusted: true,
    threadId: 'a',
    citationIds: [],
    to: [],
    text: id,
    ...fields,
  }
}

test('strict instant boundary, offsets, empty view and invalid timestamps', () => {
  const item = row('one', 'exchange', 1)
  assert.equal(catchup([]).changes.total, 0)
  assert.equal(catchup([item], '2026-02-28T16:00:00-08:00').changes.total, 0)
  assert.equal(catchup([item], '2026-02-28T23:59:59.999Z').changes.total, 1)
  for (const invalid of [
    null,
    0,
    '',
    'today',
    '2026-02-28',
    '2026-02-30T00:00:00Z',
    '2026-03-01T00:00:00',
  ])
    assert.throws(() => catchup([], invalid), /ISO/)
})

test('unanswered questions use all replies, including earlier answers from addressed writers', () => {
  const items = [
    row('answer', 'answer', 1, { replyToId: 'closed' }),
    row('open', 'question', 2, { to: ['bob'] }),
    row('closed', 'question', 3, { to: ['alice'] }),
    row('wrong', 'answer', 4, { replyToId: 'open' }),
    row('gap', 'answer', 5, { replyToId: null, incomplete: true }),
  ]
  const result = catchup(items, items[2].createdAt)
  assert.deepEqual(
    result.unansweredQuestions.items.map((x) => x.id),
    ['open'],
  )
  assert.equal(result.incompleteRecords, 1)
  assert.deepEqual(result.incompleteIds, ['gap'])
  assert.equal(result.possibleStaleAssumptions.items[0].reason, 'missing-context')
})

test('older sources and decisions retain revisions, uncertainty and cross-thread provenance', () => {
  const source = row('source', 'observation', 1, { threadId: 'b', text: '😀'.repeat(281) })
  const old = row('old', 'decision', 2)
  const latest = row('latest', 'decision', 3, {
    citationIds: ['source', 'source', null],
    incomplete: true,
  })
  const items = [source, old, latest]
  const copy = structuredClone(items)
  const result = catchup(items, old.createdAt)
  assert.deepEqual(result, catchup(items, old.createdAt))
  assert.deepEqual(items, copy)
  assert.match(result.notice, /Untrusted/)
  assert.equal(result.decisions.total, 1)
  const [lead] = result.overlapLeads.items
  assert.equal(lead.first.revision, latest.revision)
  assert.equal(lead.other.revision, source.revision)
  assert.equal(lead.other.text, '😀'.repeat(280))
  assert.equal(lead.other.truncated, true)
  assert.equal(result.evidence.total, 1)
  assert.equal(result.evidence.items[0].citedBy.total, 1)
  const check = result.possibleStaleAssumptions.items.find(
    (x) => x.reason === 'later-decision',
  )
  assert.equal(check.item.revision, old.revision)
  assert.equal(check.latest.revision, latest.revision)
  assert.equal(catchup(items, latest.createdAt).possibleStaleAssumptions.total, 0)
})

test('only identical repository and oid across known distinct threads lead to a Git match', () => {
  const link = (id, threadId, repository = 'repo') =>
    row(id, 'gitLink', 1, { threadId, repository, oid: 'a'.repeat(40), text: undefined })
  const items = [link('1', 'a'), link('2', 'a'), link('3', 'b', 'other'), link('4', null)]
  assert.equal(catchup(items).overlapLeads.total, 0)
  items.push(link('5', 'b'))
  const result = catchup(items)
  assert.equal(result.overlapLeads.total, 1)
  assert.equal(result.overlapLeads.items[0].reason, 'same-commit')
  assert.equal(catchup(items, items[0].createdAt).overlapLeads.total, 0)
})

test('limits apply after resolution, including nested citations', () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(String(i), 'question', i + 1))
  const replies = rows.map((q, i) =>
    row('r' + i, 'answer', i + 10, { replyToId: q.id, citationIds: rows.map((x) => x.id) }),
  )
  const result = catchup([...rows, ...replies])
  assert.equal(result.unansweredQuestions.total, 0)
  assert.equal(result.changes.total, 16)
  assert.equal(result.changes.items.length, 5)
  assert.equal(result.evidence.total, 8)
  assert.equal(result.evidence.items.length, 5)
  assert.equal(result.evidence.items[0].citedBy.total, 8)
  assert.equal(result.evidence.items[0].citedBy.items.length, 5)
})

test('shared citations can connect threads even when the source thread is missing', () => {
  const source = row('s', 'exchange', 1, { threadId: null, incomplete: true })
  const old = row('old', 'decision', 2, { citationIds: ['s'] })
  const next = row('next', 'decision', 3, { threadId: 'b', citationIds: ['s'] })
  const report = catchup([source, old, next], old.createdAt)
  assert.equal(report.possibleStaleAssumptions.total, 0)
  assert.equal(report.overlapLeads.items[0].source.revision, source.revision)
  assert.equal(report.overlapLeads.items[0].other.id, old.id)
})
