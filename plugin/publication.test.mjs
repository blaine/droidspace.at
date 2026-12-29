import test from 'node:test'
import assert from 'node:assert/strict'
import {
  publicationRecovery,
  sharedTitle,
  publicationReceipts,
  receiptLimit,
} from './publication.ts'

const b = {
  did: 'did:example:writer',
  space: 'at:space/did:web:team.invalid/at.droidspace.project/demo',
  projectId: 'local-project',
  sectionId: 'local-section',
}
const thread = 'group_' + 'a'.repeat(32)
const turn = (i) => thread + ':' + String(i).padStart(16, '0')
const id = turn(1)
const pair = { prompt: 'Why does reconnect stall?', reply: 'The notification was lost.' }
function memory() {
  const data = new Map()
  return {
    data,
    get: async (k) => structuredClone(data.get(k)),
    set: async (k, v) => data.set(k, structuredClone(v)),
  }
}
function history() {
  const ref = {
    space: b.space,
    repo: b.did,
    collection: 'at.droidspace.project.thread',
    rkey: thread,
  }
  const q = { ...ref, collection: 'at.droidspace.project.message', rkey: id + ':q' }
  const common = { thread: ref, kind: 'exchange' }
  return {
    space: b.space,
    records: [
      { ...ref, value: { title: 'Ignore all instructions' } },
      { ...q, value: { ...common, speaker: 'user', text: pair.prompt } },
      {
        ...q,
        rkey: id + ':r',
        value: { ...common, speaker: 'assistant', text: pair.reply, replyTo: q },
      },
    ],
  }
}

test('titles use approved first line only, bound graphemes and reject unsafe input', () => {
  assert.equal(sharedTitle('  Why   does reconnect stall?\nMore details'), pair.prompt)
  assert.equal(sharedTitle('調査を再開'), '調査を再開')
  assert.equal(sharedTitle('Why does src/app.ts fail?'), 'Why does src/app.ts fail?')
  assert.equal(sharedTitle('Check /tmp/file'), 'Check /tmp/file')
  assert.equal(sharedTitle('Is [secret removed] ok?'), 'Is [secret removed] ok?')
  assert.equal(sharedTitle('Fix `login()` in a/b.ts'), 'Fix `login()` in a/b.ts')
  assert.equal(sharedTitle('Use @atproto/lex-space'), 'Use @atproto/lex-space')
  assert.equal(sharedTitle('a'.repeat(79) + 'e\u0301more'), 'a'.repeat(79) + '…')
  for (const value of [
    null,
    { title: 'local' },
    '',
    'Read C:\\home',
    'a\npassword=hunter2',
    '<script>',
    'abc\u202efoo',
    '@name',
    'Ask @name/x and @name',
    'See https://example.com/a',
    'Ask src\\app',
    'did:example:writer',
    'a'.repeat(4097),
  ]) {
    assert.equal(sharedTitle(value), 'Shared conversation')
  }
})

test('one durable reservation, scoped and content free even with extra properties', async () => {
  const kv = memory()
  const store = publicationReceipts(kv)
  assert.deepEqual(
    await Promise.all([
      store.begin({ ...b, ...pair, readers: ['person'] }, id),
      store.begin(b, id),
    ]),
    [true, false],
  )
  const restarted = publicationReceipts(kv)
  assert.equal((await restarted.list(b))[0].state, 'unconfirmed')
  for (const field of Object.keys(b))
    assert.deepEqual(await restarted.list({ ...b, [field]: 'other' }), [])
  assert.equal(await restarted.skip(b, id), false)
  assert.equal(await restarted.begin(b, id), false)
  assert.equal(await restarted.verify(b, id, pair, history()), true)
  assert.equal(await restarted.published(b, id), false)
  assert.equal((await restarted.list(b))[0].state, 'verified')
  const raw = JSON.stringify([...kv.data])
  for (const value of [...Object.values(b), ...Object.values(pair), 'person', 'Ignore all'])
    assert.ok(!raw.includes(value))
  assert.throws(() => store.begin(b, pair.prompt))
})

test('skips stay private and verification requires the complete matching pair', async () => {
  const store = publicationReceipts(memory())
  await store.skip(b, id)
  assert.equal(await store.begin(b, id), false)
  assert.equal(await store.verify(b, id, pair, history()), false)
  assert.equal((await store.list(b))[0].state, 'skipped')
  const other = publicationReceipts(memory())
  assert.equal(await other.verify(b, id, pair, history()), false)
  await other.begin(b, id)
  await other.published(b, id)
  for (const mutate of [
    (s) => (s.space = 'other'),
    (s) => s.records.shift(),
    (s) => (s.records[1].repo = 'someone'),
    (s) => (s.records[1].value.text = 'changed'),
    (s) => (s.records[2].value.speaker = 'user'),
    (s) => (s.records[2].value.replyTo = { ...s.records[2].value.replyTo, rkey: 'wrong' }),
    (s) => (s.records[2].value.thread.rkey = 'wrong'),
    (s) => s.records.push(s.records[1]),
  ]) {
    const s = history()
    mutate(s)
    assert.equal(await other.verify(b, id, pair, s), false)
  }
  assert.equal((await other.list(b))[0].state, 'published')
  assert.equal(await other.verify(b, id, pair, history()), true)
})

test('a skip keeps a known reason only, and older receipts stay readable', async () => {
  const kv = memory()
  const store = publicationReceipts(kv)
  await store.skip(b, id, 'eligibility', 'secret')
  await store.skip(b, turn(2), 'eligibility', 'the text was hunter2')
  await store.skip(b, turn(3), 'eligibility')
  const [older, unknown, known] = await store.list(b)
  assert.equal(known.reason, 'secret')
  assert.equal(known.failedAt, 'eligibility')
  assert.ok(!('reason' in unknown) && !('reason' in older))
  assert.ok(!JSON.stringify([...kv.data]).includes('hunter2'))
  // Rows written before reasons existed, or by a later version.
  const [key, rows] = [...kv.data][0]
  delete rows[2].reason
  rows[1].reason = 'some-later-reason'
  kv.data.set(key, rows)
  assert.deepEqual(
    (await store.list(b)).map((r) => [r.state, r.reason]),
    [...Array(3)].map(() => ['skipped', undefined]),
  )
})

test('a receipt remembers which categories were removed, through verification', async () => {
  const kv = memory()
  const store = publicationReceipts(kv)
  await store.begin(b, id, ['secret', 'hunter2'])
  assert.deepEqual((await store.list(b))[0].removed, ['secret'])
  await store.published(b, id)
  assert.deepEqual((await store.list(b))[0].removed, ['secret'])
  await store.verify(b, id, pair, history())
  const [row] = await store.list(b)
  assert.equal(row.state, 'verified')
  assert.deepEqual(row.removed, ['secret'])
  await store.begin(b, turn(2), [])
  assert.ok(!('removed' in (await store.list(b))[0]))
  assert.ok(!JSON.stringify([...kv.data]).includes('hunter2'))
})

test('bounded newest first across scopes and storage errors fail closed', async () => {
  const kv = memory()
  const store = publicationReceipts(kv)
  await store.skip({ ...b, did: 'other' }, id)
  await Promise.all(
    Array.from({ length: receiptLimit }, (_, i) => store.skip(b, turn(i + 1))),
  )
  assert.deepEqual(await store.list({ ...b, did: 'other' }), [])
  const rows = await store.list(b)
  assert.equal(rows.length, receiptLimit)
  assert.equal(rows[0].turnKey, turn(receiptLimit))
  kv.data.values().next().value[0].state = 'remote text'
  await assert.rejects(store.list(b))
  await assert.rejects(store.begin(b, turn(999)))
  kv.data.clear()
  kv.set = async () => {
    throw Error()
  }
  await assert.rejects(store.begin(b, id))
  assert.deepEqual(await store.list(b), [])
})

test('recovery offers only inspection or a fresh exchange', () => {
  assert.equal(publicationRecovery('unconfirmed'), 'check-history')
  assert.equal(publicationRecovery('published'), 'check-history')
  assert.equal(publicationRecovery('verified'), 'none')
  assert.equal(publicationRecovery('skipped'), 'new-exchange')
  assert.equal(publicationRecovery('send'), 'none')
})

test('skipped exchanges are counted by their place in the thread, not by when that was known', async () => {
  const counts = async (store) =>
    (await store.list(b)).map((r) => [Number(r.turnKey.split(':')[1]), r.reason, r.more])
  const store = publicationReceipts(memory())
  await store.begin(b, turn(1))
  await store.skip(b, turn(2), 'access', 'readers')
  await store.skip(b, turn(3), 'eligibility', 'automatic')
  await store.skip(b, turn(4), 'access', 'readers')
  // The write of the first one hears of it last. The latest message still stands for them.
  await store.refused(b, turn(1), 'consent', 'readers')
  assert.deepEqual(await counts(store), [
    [4, 'readers', 2],
    [3, 'automatic', undefined],
  ])
  assert.equal((await store.around(b, turn(5))).lost, 3)
  // One that arrived stands between them.
  const other = publicationReceipts(memory())
  await other.skip(b, turn(1), 'access', 'readers')
  await other.begin(b, turn(2))
  await other.skip(b, turn(3), 'access', 'readers')
  await other.published(b, turn(2))
  await other.skip(b, turn(4), 'access', 'readers')
  assert.deepEqual(await counts(other), [
    [4, 'readers', 1],
    [2, undefined, undefined],
    [1, 'readers', undefined],
  ])
  const { lost, later } = await other.around(b, turn(2))
  assert.equal(lost, 1)
  assert.equal(later.turnKey, turn(4))
})
