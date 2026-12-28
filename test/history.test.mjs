// An account's own server keeps a log of what was written and deleted. After a request
// without an answer, only that log can tell a record that never arrived from one that
// arrived and was withdrawn since.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fateOf, justBefore, readLog, stateOf, timeOf } from '../src/history.mjs'
import { issue, collection } from './limited.mjs'
import { version, withApp } from './app-space.mjs'
import { recordId } from '../src/model.mjs'
import { exitCode, explain } from '../src/dispatch.mjs'

const letters = '234567abcdefghijklmnopqrstuvwxyz'
// A position of this many microseconds after 2026 began.
const rev = (micros, clock = 5n) => {
  let n = ((BigInt(Date.UTC(2026, 0, 1)) * 1000n + BigInt(micros)) << 10n) | clock
  let text = ''
  for (let i = 0; i < 13; i++, n >>= 5n) text = letters[Number(n & 31n)] + text
  return text
}
const made = (at, rkey, cid = 'cid-' + rkey) => ({ rev: rev(at), collection, rkey, cid })
const gone = (at, rkey) => ({ ...made(at, rkey), cid: null })
// Answers as the reference server does: only later than `since`, in the order of the log.
const serving = (ops, most = 1000, commit = { rev: ops.at(-1)?.rev }) => {
  const asked = []
  const page = async ({ since, cursor, limit }) => {
    asked.push({ since, cursor, limit })
    const from = cursor ? Number(cursor) : 0
    const later = ops.filter((op) => !since || op.rev > since)
    const count = Math.min(limit, most)
    const next = from + count < later.length ? String(from + count) : undefined
    return { ops: later.slice(from, from + count), cursor: next, commit }
  }
  return { page, asked }
}
const of = async (ops, since, rkey, most) => {
  const log = await readLog(serving(ops, most).page, since)
  return fateOf(log, { collection, rkey })
}

test('the position just before another, and the time in it', () => {
  for (const at of [1, 32, 1024, 86400000000]) {
    for (const clock of [0n, 5n, 1023n]) {
      const here = rev(at, clock)
      const before = justBefore(here)
      assert.equal(before.length, 13)
      assert(before < here)
      assert(rev(at - 1, 1023n) <= before)
    }
  }
  assert.equal(timeOf(rev(1500)), '2026-01-01T00:00:00.001Z')
  for (const wrong of ['', 'x', '3l' + '0'.repeat(11), rev(1) + '2', undefined])
    assert.equal(justBefore(wrong), undefined)
})

test('what the log says about a key since a position', async () => {
  const base = [made(1, 'old'), made(2, 'anchor')]
  const since = rev(2)
  assert.deepEqual(await of(base, since, 'new'), { proven: true })
  assert.deepEqual(await of([...base, made(3000, 'new')], since, 'new'), {
    ...{ proven: true, there: true, cid: 'cid-new' },
    created: '2026-01-01T00:00:00.003Z',
  })
  const back = [...base, made(3000, 'new'), gone(5000, 'new')]
  const both = {
    created: '2026-01-01T00:00:00.003Z',
    deleted: '2026-01-01T00:00:00.005Z',
  }
  assert.deepEqual(await of(back, since, 'new'), { proven: true, there: false, ...both })
  // Whoever took it back did so, although it is there again.
  const again = [...back, made(7000, 'new')]
  assert.deepEqual(await of(again, since, 'new'), {
    ...{ proven: true, there: true, cid: 'cid-new', ...both },
  })
  // The older version was there before.
  assert.deepEqual(await of([...base, gone(4000, 'old')], since, 'old'), {
    ...{ proven: true, there: false, deleted: '2026-01-01T00:00:00.004Z' },
  })
  // What the entry at the position itself did came before.
  const taken = [made(1, 'new'), gone(2, 'new')]
  assert.deepEqual(await of(taken, since, 'new'), { proven: true })
  // A record of another kind can have the same key.
  const other = { ...made(3, 'new'), collection: 'org.example.other' }
  assert.deepEqual(await of([...base, other], since, 'new'), { proven: true })
})

test('a log that was cut proves only what it still has', async () => {
  const since = rev(2)
  const log = [
    made(1, 'old'),
    made(2, 'anchor'),
    made(3, 'new'),
    gone(4, 'new'),
    made(5, 'x'),
  ]
  // Cut just before the position, exactly at it, and later.
  assert.equal((await of(log.slice(1), since, 'none')).proven, true)
  assert.deepEqual(await of(log.slice(2), since, 'none'), { proven: false })
  assert.deepEqual(await of(log.slice(4), since, 'new'), { proven: false })
  const { proven, deleted } = await of(log.slice(3), since, 'new')
  assert.deepEqual([proven, !!deleted], [false, true])
  assert.deepEqual(await of([], since, 'none'), { proven: false })
  // The server says that the repository has moved on, but the end of the log is missing.
  const short = serving(log.slice(0, 2), 1000, { rev: rev(3) })
  const half = fateOf(await readLog(short.page, since), { collection, rkey: 'new' })
  assert.deepEqual(half, { proven: false })
  // Without a position, nothing says where the log should begin.
  assert.equal((await of(log, undefined, 'none')).proven, false)
  assert.equal(!!(await of(log, undefined, 'new')).deleted, true)
})

test('one word for what became of a key', () => {
  const [created, deleted] = ['2026-01-01T00:00:00.003Z', '2026-01-01T00:00:00.005Z']
  const all = [
    [{ proven: true }, true, { state: 'there' }],
    [{ proven: true }, false, { state: 'nothing-since' }],
    [{ proven: false }, true, { state: 'unknown', exists: true }],
    [{ proven: false }, false, { state: 'unknown', exists: false }],
    [{ proven: true, there: true, created }, false, { state: 'there', created }],
    // Somebody may have deleted it before, in the part that is gone.
    [
      { proven: false, there: true, created },
      false,
      { state: 'unknown', exists: true, created },
    ],
    [
      { proven: false, there: true, created, deleted },
      ...[true, { state: 'there', created, deleted }],
    ],
    [{ proven: false, there: false, deleted }, false, { state: 'deleted', deleted }],
  ]
  for (const [fate, exists, expected] of all)
    assert.deepEqual(stateOf(fate, exists), expected)
})

test('every page of the log is read, within bounds', async () => {
  const since = rev(2)
  const many = Array.from({ length: 25 }, (_, i) => made(3 + i, 'k' + i))
  const log = [made(1, 'old'), made(2, 'anchor'), ...many, gone(40, 'k3')]
  const { page, asked } = serving(log, 10)
  const read = await readLog(page, since)
  assert.equal(asked.length, 3)
  assert(asked.every((q) => q.since === justBefore(since)))
  assert.equal(!!fateOf(read, { collection, rkey: 'k3' }).deleted, true)
  // A log without an end, or one that goes round, is no proof.
  const endless = async () => ({ ops: [made(2, 'anchor')], cursor: 'same' })
  await assert.rejects(readLog(endless, since))
  let n = 0
  const long = async () => ({ ops: [made(2, 'anchor')], cursor: String(n++) })
  await assert.rejects(readLog(long, since))
  // The order of the entries is what tells how a key ended.
  const mixed = async () => ({ ops: [made(2, 'anchor'), made(9, 'b'), made(5, 'a')] })
  await assert.rejects(readLog(mixed, since))
})

const rejected = (code, words) => (error) => {
  assert.equal(exitCode(error), code, error.stack)
  assert.match(explain(error), words)
  return true
}
test('an app asks what became of its records', { timeout: 180000 }, async () => {
  await withApp(async ({ lab, as, worker, reader, taker, capture, installation }) => {
    const app = ['apps', 'capture', await installation()]
    const first = await capture(version(1))
    const preview = await worker.run(app, version(2))
    assert.match(preview.rev, /^[2-7a-z]{13}$/)
    // Someone else's write, or this account's, moves the position and not the approval.
    await capture(issue({ id: 'I_other', url: 'https://example.org/other' }))
    const later = await worker.run(app, version(2))
    assert(later.rev > preview.rev)
    assert.equal(later.approval, preview.approval)

    const ask = async (...keys) => {
      const answer = await worker.run(['apps', 'history', ...keys, '--since', preview.rev])
      assert.deepEqual(answer.untrusted, true)
      return answer.keys
    }
    const { rkey } = preview
    assert.deepEqual(await ask(first.rkey, rkey), [
      { rkey: first.rkey, state: 'there' },
      { rkey, state: 'nothing-since' },
    ])
    const second = (await worker.approve(app, version(2))).ref
    assert.equal(second.rkey, rkey)
    const [there] = await ask(rkey)
    assert.equal(there.state, 'there')
    assert(Math.abs(Date.parse(there.created) - Date.now()) < 60000)
    assert(!('deleted' in there))

    // Somebody withdraws both.
    await taker.approve(['withdraw', recordId(second)])
    const [one, two] = await ask(first.rkey, rkey)
    assert.deepEqual([one.state, two.state], ['deleted', 'deleted'])
    assert(!('created' in one))
    assert.equal(two.created, there.created)
    assert(two.deleted > two.created)
    // It is there again. That it was withdrawn stays.
    await worker.approve(app, version(2))
    assert.deepEqual(await ask(rkey), [{ ...two, state: 'there' }])
    // No text, and nothing of others.
    const answer = await worker.run(['apps', 'history', rkey, '--since', preview.rev])
    assert.deepEqual(Object.keys(answer).sort(), ['keys', 'space', 'untrusted'])

    // A position that the log has no entry for.
    const between = justBefore(justBefore(preview.rev))
    const unsure = await worker.run(['apps', 'history', 'none', rkey, '--since', between])
    assert.deepEqual(
      unsure.keys.map((k) => [k.rkey, k.state]),
      [
        ['none', 'unknown'],
        [rkey, 'there'],
      ],
    )
    assert.equal(!!unsure.keys[1].deleted, true)

    // A server without such a log, and one that can't be reached now.
    const asking = async (reply) => {
      const own = (input, init) =>
        String(input.url ?? input).includes('listRepoOps') ? reply() : fetch(input, init)
      const by = await as(lab.people.bob, 'worker:' + collection, undefined, { own })
      return by.run(['apps', 'history', rkey, '--since', preview.rev])
    }
    const none = () => Response.json({ error: 'MethodNotImplemented' }, { status: 501 })
    assert.deepEqual((await asking(none)).keys, [{ rkey, state: 'unknown', exists: true }])
    // It refuses this account for now, which says nothing about its log.
    for (const status of [401, 403]) {
      const refuses = () => Response.json({ error: 'AuthMissing' }, { status })
      await assert.rejects(asking(refuses), rejected(1, /./))
    }
    const away = async () => {
      throw new TypeError('fetch failed')
    }
    await assert.rejects(asking(away), rejected(1, /./))

    const wrong = [
      ['apps', 'history'],
      ['apps', 'history', rkey],
      ['apps', 'history', '--since', preview.rev],
      ['apps', 'history', rkey, '--since', 'x'],
      ['apps', 'history', 'not a key', '--since', preview.rev],
      ['apps', 'history', rkey, rkey, '--since', preview.rev],
    ]
    for (const args of wrong) await assert.rejects(worker.run(args), rejected(2, /./))
    const args = ['apps', 'history', rkey, '--since', preview.rev]
    await assert.rejects(reader.run(args), rejected(2, /worker:COLLECTION/))
    // A program with somebody else's mapping gets `rev` too, and can ask as well.
    const program = await as(lab.people.bob, 'source:' + collection)
    assert.deepEqual((await program.run(args)).keys, answer.keys)

    // A record that was withdrawn before a later preview. Only the first position tells.
    const [gone] = await ask(first.rkey)
    assert.equal(gone.state, 'deleted')
    const newer = (await worker.run(app, version(3))).rev
    const since = await worker.run(['apps', 'history', first.rkey, '--since', newer])
    assert.deepEqual(since.keys, [{ rkey: first.rkey, state: 'nothing-since' }])
  })
})
