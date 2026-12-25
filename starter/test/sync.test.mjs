import test from 'node:test'
import assert from 'node:assert/strict'
import { run } from '../src/app.mjs'
import { hash } from '../src/check.mjs'
import { document } from '../src/manager.mjs'
import { offer } from '../src/record.mjs'
import { cid, fixture, friend, itemOf, message } from './manager.mjs'

const ids = (rows) => rows.map((row) => row.id)
const connected = async (t) => {
  const f = await fixture(t)
  await f.connect()
  return f
}
// Fail every approved request of one kind.
const writes = (kind, how) => (r) => (r.op === kind && r.write ? how : undefined)

test('connect shows the readers and the scope, and shares nothing', async (t) => {
  const f = await fixture(t)
  const args = ['connect', f.world.selector, cid]
  const preview = await f.run(...args)
  assert.deepEqual(preview.audience, f.audience)
  assert.equal(preview.items, f.world.count)
  assert.equal(preview.grant.preset, f.world.preset)
  assert.equal((await f.run('status')).connected, false)
  f.world.rename()
  await assert.rejects(f.run(...args, '--approve', preview.approval), /changed/)
  const g = await connected(t)
  assert.equal((await g.run('status')).connected, true)
  await assert.rejects(g.run(...args), /Already connected/)
  assert.deepEqual([g.records, g.reports], [[], []])
})

test('sync shares every item once and reports only when something happened', async (t) => {
  const f = await connected(t)
  assert.equal((await f.run('sync')).receipts.length, f.world.count)
  assert.equal(f.reports.length, 1)
  assert.deepEqual((await f.run('sync')).receipts, [])
  assert.equal(f.reports.length, 1)
  f.world.edit()
  assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
  const [old, next] = f.of(f.world.item)
  assert(next.revision > old.revision && next.revisionBasis === 'source')
  assert.equal(f.reports.length, 2)
  assert.equal((await f.run('sync', '--full')).unchanged, f.world.count)
  assert.equal(f.reports.length, 2, 'rereading everything is not news')
  assert.equal(f.records.length, f.world.count + 1)
})

test('one run is bounded and the rest waits', async (t) => {
  const f = await fixture(t)
  f.world.grow(25)
  await f.connect()
  assert.equal((await f.run('sync')).remaining, 5)
  assert.equal(f.reports[0].remaining, 5)
  assert.equal((await f.run('sync')).remaining, 0)
  assert.equal(f.records.length, 25)
})

test('content that changed without a later source time uses our clock', async (t) => {
  for (const [now, expected] of [
    ['2026-07-01T00:00:00.000Z', () => '2026-07-01T00:00:00.000Z'],
    // A clock that is behind still gives a later revision.
    [
      '2020-01-01T00:00:00.000Z',
      (old) => new Date(Date.parse(old.revision) + 1).toISOString(),
    ],
  ]) {
    const f = await connected(t)
    await f.run('sync')
    f.world.quietEdit()
    f.now = () => now
    await f.run('sync')
    const [old, next] = f.of(f.world.item)
    assert.deepEqual([next.revision, next.revisionBasis], [expected(old), 'observed'])
  }
})

test('a write without an answer is sent again exactly, whatever changed since', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  f.world.quietEdit()
  let saved
  f.fail = (request) => {
    if (!writes('capture', true)(request)) return
    saved = f.store.load().items[f.world.item].pending.record
    assert.deepEqual(saved, request.value, 'saved before it is sent')
    return 'lost'
  }
  assert.deepEqual(ids((await f.run('sync')).failed), [f.world.item])
  assert(saved)
  assert.deepEqual((await f.run('status')).unconfirmed, [f.world.item])
  f.fail = () => {}
  f.world.edit()
  await assert.rejects(f.run('share', f.world.selector, cid, f.world.item), /Run sync/)
  const [receipt] = (await f.run('sync')).receipts
  assert.deepEqual([receipt.id, receipt.created], [f.world.item, false])
  assert.equal(f.of(f.world.item).length, 2)
  await f.run('sync')
  assert.equal(f.of(f.world.item).length, 3, 'then the edit follows')
  assert.deepEqual((await f.run('status')).unconfirmed, [])
})

test('a refused record is dropped, does not block others and is tried afresh', async (t) => {
  const f = await connected(t)
  let refused
  f.fail = ({ op, value, write }) => {
    if (op !== 'capture' || !write) return
    refused ??= JSON.stringify(value)
    if (JSON.stringify(value) === refused) return 'refused'
  }
  const { receipts, failed } = await f.run('sync')
  assert.deepEqual([receipts.length, failed.length], [f.world.count - 1, 1])
  assert.match(failed[0].reason, /Refused by the test/)
  assert.equal(f.reports[0].failed, 1)
  const status = await f.run('status')
  assert.deepEqual([status.unconfirmed, status.failed.length], [[], 1])
  f.fail = () => {}
  assert.equal((await f.run('sync')).receipts.length, 1)
  assert.equal(f.reports.at(-1).failed, 0)
})

test('a refusal after a lost answer looks up what arrived', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  f.world.quietEdit()
  f.fail = writes('capture', 'lost')
  await f.run('sync')
  f.fail = writes('capture', 'refused')
  await f.run('sync')
  f.fail = () => {}
  await f.run('sync')
  assert.equal(f.of(f.world.item).length, 2, 'the observation that arrived is found')
})

test('an item that cannot be read or converted fails alone', async (t) => {
  const f = await connected(t)
  f.world.damage()
  const { receipts, failed } = await f.run('sync')
  assert.deepEqual([receipts.length, ids(failed)], [f.world.count - 1, [f.world.item]])
  const g = await connected(t)
  const read = async (opened, id) => {
    if (id === g.world.item) throw new TypeError('fetch failed')
    return f.source.read(opened, id)
  }
  g.source = { ...g.source, read }
  assert.deepEqual(ids((await g.run('sync')).failed), [g.world.item])
})

test('a failure is over when the item is back exactly as it was', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  const { source } = f
  const list = async (opened) =>
    (await source.list(opened)).map((row) =>
      row.id === f.world.item ? { ...row, stamp: 'damaged' } : row,
    )
  const read = async () => assert.fail('half a file')
  f.source = { ...source, list, read }
  assert.deepEqual(ids((await f.run('sync')).failed), [f.world.item])
  f.source = source
  const { receipts, failed } = await f.run('sync')
  assert.deepEqual([receipts, failed], [[], []])
  assert.deepEqual((await f.run('status')).failed, [])
  assert.equal(f.reports.at(-1).failed, 0)
})

test('lost state is rebuilt from the Space without repeating a record', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  f.world.quietEdit()
  await f.run('sync')
  const before = f.records.length
  const again = async () => {
    f.store.remove()
    await f.connect()
    return f.run('sync')
  }
  assert.deepEqual([(await again()).unchanged, f.records.length], [f.world.count, before])
  f.world.edit()
  await again()
  assert.equal(f.records.length, before + 1)
  const revisions = f.of(f.world.item).map((r) => r.revision)
  assert.deepEqual(revisions, revisions.toSorted())
  assert.equal(new Set(revisions).size, 3)
})

test('a lens without links can rebuild lost state too', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  await f.run('disconnect')
  const [lens] = document.lenses
  const { relations } = lens
  t.after(() => Object.assign(lens, { relations }))
  delete lens.relations
  await f.connect()
  assert.equal((await f.run('sync')).unchanged, f.world.count)
})

test('an item that can no longer be read is counted and nothing is claimed', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  const before = f.records.length
  f.world.remove()
  assert.deepEqual((await f.run('sync')).unavailable, [f.world.item])
  assert.equal(f.reports.at(-1).failed, 1)
  assert.equal(f.records.length, before)
  assert.deepEqual((await f.run('status')).unavailable, [f.world.item])
})

test('a report names the latest record of each shared item that failed', async (t) => {
  const f = await connected(t)
  // Nobody has seen this one yet, so its failure is only counted.
  f.fail = ({ op, value, write }) =>
    op === 'capture' && write && itemOf(value) === f.world.item ? 'refused' : undefined
  await f.run('sync')
  assert.equal(f.reports.at(-1).failed, 1)
  assert(!('failing' in f.reports.at(-1)))
  f.fail = () => {}
  await f.run('sync')
  assert(!('failing' in f.reports.at(-1)))
  f.world.edit()
  await f.run('sync')
  const latest = () => [hash(f.of(f.world.item).at(-1))]
  assert.equal(f.of(f.world.item).length, 2)
  f.world.damage()
  assert.equal((await f.run('sync')).failed.length, 1)
  assert.deepEqual(f.reports.at(-1).failing, latest())
  const count = f.reports.length
  await f.run('sync', '--full')
  assert.equal(f.reports.length, count, 'the same failure is not news')
  // Also when the app has to ask the Space what it shared.
  await f.run('disconnect')
  assert(!('failing' in f.reports.at(-1)))
  await f.connect()
  f.world.remove()
  await f.run('sync')
  assert.deepEqual(f.reports.at(-1).failing, latest())
  assert(!JSON.stringify(f.reports).includes(f.world.item), 'no name from the source')
})

test('another item that fails is news, and at most 20 are named', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  const { source } = f
  let broken = [f.world.item]
  const read = async (opened, id) => {
    if (broken.includes(id)) throw Error('unreadable')
    return source.read(opened, id)
  }
  const other = (await source.list(await source.open(f.world.selector)))[1].id
  f.source = { ...source, read }
  await f.run('sync', '--full')
  broken = [other]
  await f.run('sync', '--full')
  assert.deepEqual(
    f.reports.slice(1).map((r) => r.failed),
    [1, 1],
  )
  assert.deepEqual(f.reports.at(-1).failing, [hash(f.of(other)[0])])
  broken = []
  f.world.grow(23)
  await f.run('sync')
  await f.run('sync')
  f.source = { ...source, list: async () => [] }
  await f.run('sync')
  const { failed, failing } = f.reports.at(-1)
  assert.deepEqual([failed, failing.length], [23, 20])
})

test('a gap is still a gap after a new connection', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  await f.run('disconnect')
  f.world.remove()
  const again = async () => {
    await f.connect()
    const { unavailable } = await f.run('sync')
    assert.equal(f.reports.at(-1).failed, unavailable.length)
    assert.deepEqual((await f.run('status')).unavailable, unavailable)
    await f.run('disconnect')
    return unavailable
  }
  assert.deepEqual(await again(), [f.world.item])
  assert.deepEqual(await again(), [f.world.item])
  const { source } = f
  const reopen = (change) => async () => {
    const open = async (selector) => ({ ...(await source.open(selector)), ...change })
    f.source = { ...source, open }
    Object.assign(f.release, offer(await open(f.world.selector)))
    return again()
  }
  assert.deepEqual(await reopen({ note: 'moved' })(), [f.world.item], 'the same source')
  assert.deepEqual(await reopen({ id: 'another' })(), [], 'not from this source')
  assert.deepEqual(await reopen({})(), [f.world.item])
  // Nothing on this machine or in the record says which source it came from.
  const { records } = f
  f.store.remove()
  assert.deepEqual(await again(), [])
  assert.equal(f.records, records)
})

test('a gap ends when no copy is left or the item is back', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  await f.run('disconnect')
  const { source } = f
  const list = async (opened) =>
    (await source.list(opened)).filter((row) => row.id !== f.world.item)
  f.source = { ...source, list }
  await f.connect()
  assert.deepEqual((await f.run('sync')).unavailable, [f.world.item])
  f.source = source
  const back = await f.run('sync')
  assert.deepEqual([back.unavailable, back.receipts], [[], []])
  await f.run('disconnect')
  const own = f.of(f.world.item)
  f.records = f.records.filter((r) => !own.includes(r))
  f.source = { ...source, list }
  await f.connect()
  assert.deepEqual((await f.run('sync')).unavailable, [])
})

test('an item that is gone and unconfirmed counts once', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  f.world.quietEdit()
  f.fail = writes('capture', 'down')
  await f.run('sync')
  f.world.remove()
  const { failed, unavailable } = await f.run('sync')
  assert.deepEqual([ids(failed), unavailable], [[f.world.item], [f.world.item]])
  assert.equal(f.reports.at(-1).failed, 1)
  assert.equal((await f.run('status')).lastRun.failed, 1)
})

test('status counts only what readers have', async (t) => {
  const f = await connected(t)
  f.fail = writes('capture', 'refused')
  await f.run('sync')
  assert.equal((await f.run('status')).shared, 0)
})

test('an item shared by hand can become a gap too', async (t) => {
  const f = await fixture(t)
  await f.approve('share', f.world.selector, cid, f.world.item)
  f.world.remove()
  await f.connect()
  assert.deepEqual((await f.run('sync')).unavailable, [f.world.item])
})

test('a source without a durable ID is refused', async (t) => {
  const f = await fixture(t)
  const open = async (selector) => ({ ...(await f.source.open(selector)), id: undefined })
  const g = { ...f, source: { ...f.source, open } }
  await assert.rejects(run(['connect', f.world.selector, cid], g), /durable/)
})

test('any difference from the consent stops the run before a write', async (t) => {
  for (const mutate of [
    (f) => (f.head.choice = 'other'),
    (f) => (f.head.audience = '0'.repeat(64)),
    (f) => f.audience.push(['did:web:new.example', true, false]),
    (f) => (f.head.enabled = false),
    (f) => f.world.rename(),
  ]) {
    const f = await connected(t)
    mutate(f)
    await assert.rejects(f.run('sync'), /changed/, String(mutate))
    assert.deepEqual([f.records, f.reports], [[], []])
    assert.match((await f.run('status')).stopped.reason, /changed/)
  }
})

const quiet = { repo: 'did:web:quiet.example', reason: 'unavailable' }
const silent = { repo: friend, reason: 'too-large' }
const own = { repo: 'did:web:worker.example', reason: 'unavailable' }
// One item linked by hand, then everything else by sync.
const linked = async (t) => {
  const f = await fixture(t)
  const link = ['--message', message]
  await f.approve('share', f.world.selector, cid, f.world.item, ...link)
  await f.connect()
  await f.run('sync')
  return f
}

test('a silent writer that nothing depends on stops nothing and is named', async (t) => {
  const f = await linked(t)
  f.unreadable = [quiet]
  f.world.edit()
  const done = await f.run('sync')
  assert.deepEqual([ids(done.receipts), done.held], [[f.world.item], []])
  assert.deepEqual(done.unreadable, f.unreadable)
  assert.deepEqual((await f.run('status')).unreadable, f.unreadable)
  f.unreadable = []
  assert.deepEqual((await f.run('sync')).unreadable, [])
  f.fail = () => 'down'
  await assert.rejects(f.run('sync'), /No answer/)
  assert.equal((await f.run('status')).unreadable, null, 'nobody could say')
})

test('an item waits while the writer of its linked message is silent', async (t) => {
  for (const [older, lost, name] of [
    [false, false, friend],
    [false, true, friend],
    [true, false, 'does not say whose'],
    [true, true, 'does not say whose'],
  ]) {
    const f = await linked(t)
    f.unreadable = [silent]
    f.older = older
    if (lost) {
      f.store.remove()
      await f.connect()
    } else assert.deepEqual((await f.run('sync', '--full')).held, [], 'nothing to write')
    f.world.edit()
    f.world.grow(f.world.count + 1)
    const reports = f.reports.length
    const asked = []
    f.fail = ({ op, value }) =>
      void (op === 'capture' && value.links.length && asked.push(value))
    const first = await f.run('sync')
    assert.deepEqual([ids(first.held), first.failed], [[f.world.item], []])
    assert.equal(first.receipts.length, 1, 'an item without a link does not wait')
    assert.deepEqual(asked, [])
    assert.match(first.held[0].reason, /Held back, not written.*Try again later/)
    assert(first.held[0].reason.includes(name), first.held[0].reason)
    assert.deepEqual([first.remaining, first.unreadable], [1, older ? null : [silent]])
    const status = await f.run('status')
    assert.deepEqual([status.held, status.failed], [first.held, []])
    const { failed, remaining } = f.reports.at(-1)
    assert.deepEqual([failed, remaining], [0, 1])
    assert(!JSON.stringify(f.reports).includes(friend))
    assert.equal((await f.run('sync')).held.length, 1)
    assert.equal(f.reports.length, reports + 1, 'still waiting is not news')
    assert.equal(f.of(f.world.item).length, 1)
    f.unreadable = []
    const back = await f.run('sync')
    assert.deepEqual([ids(back.receipts), back.held], [[f.world.item], []])
    assert.deepEqual((await f.run('status')).held, [])
    const [before, after] = f.of(f.world.item)
    assert.equal(before.links.length, 1)
    assert.deepEqual(after.links, before.links)
  }
})

test('a writer that falls silent during a run holds the item too', async (t) => {
  const f = await linked(t)
  f.world.edit()
  f.fail = ({ op }) => void (op === 'capture' && (f.unreadable = [silent]))
  const { held, failed } = await f.run('sync')
  assert.deepEqual([ids(held), failed], [[f.world.item], []])
  // A silence that ends while the app looks must not lose the link either.
  f.store.remove()
  f.fail = () => {}
  f.unreadable = []
  await f.connect()
  let asked = 0
  f.fail = ({ op }) => {
    // The first read of the last observation, after the pages of the history.
    if (/^[a-f0-9]{64}$/.test(op) && !asked++) f.unreadable = [silent]
    else f.unreadable = []
  }
  await f.run('sync')
  assert(asked > 1)
  const [before, after] = f.of(f.world.item)
  assert.deepEqual(after.links, before.links)
})

test('an unconfirmed record waits and is then sent unchanged', async (t) => {
  const f = await linked(t)
  f.world.edit()
  f.fail = writes('capture', 'lost')
  await f.run('sync')
  f.fail = () => {}
  f.unreadable = [silent]
  const { held, failed } = await f.run('sync')
  assert.deepEqual([ids(held), failed], [[f.world.item], []])
  assert.deepEqual((await f.run('status')).unconfirmed, [f.world.item])
  f.unreadable = []
  const [receipt] = (await f.run('sync')).receipts
  assert.deepEqual([receipt.id, receipt.created], [f.world.item, false])
  assert.equal(f.of(f.world.item).length, 2)
})

test('a link is left out only when its message is gone for certain', async (t) => {
  const f = await linked(t)
  f.store.remove()
  await f.connect()
  f.gone = true
  f.world.edit()
  assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
  assert.deepEqual(f.of(f.world.item)[1].links, [])
})

test('records of its own that are hidden are not shared again', async (t) => {
  const f = await linked(t)
  f.world.quietEdit()
  await f.run('sync')
  const before = f.records.length
  f.store.remove()
  await f.connect()
  // The app's own server falls silent after the consent was checked.
  f.fail = ({ op }) => void (op === 'memory' && (f.unreadable = [own]))
  await assert.rejects(f.run('sync'), /worker\.example.*Try again later/)
  f.fail = () => {}
  f.unreadable = []
  assert.equal((await f.run('status')).connected, true)
  assert.equal((await f.run('sync')).unchanged, f.world.count)
  assert.equal(f.records.length, before)
})

test('what a silent writer hides is tried again under the same consent', async (t) => {
  for (const older of [false, true]) {
    const f = await connected(t)
    const { grant } = await f.run('status')
    f.unreadable = [own]
    f.older = older
    await assert.rejects(f.run('sync'), /Try again later/)
    const { stopped, unreadable } = await f.run('status')
    assert.match(stopped.reason, older ? /does not say whose/ : /worker\.example/)
    assert.deepEqual(unreadable, older ? null : [own])
    f.unreadable = []
    assert.equal((await f.run('sync')).receipts.length, f.world.count)
    assert.deepEqual((await f.run('status')).grant, grant)
  }
})

test('a change that is visible beside a silent writer still needs a review', async (t) => {
  for (const mutate of [
    (f) => (f.head.status = 'audience changed'),
    (f) => (f.head.audience = '0'.repeat(64)),
    (f) => (f.head.enabled = false),
    (f) => (f.release.summary = 'Something else'),
  ]) {
    const f = await connected(t)
    f.unreadable = [quiet]
    mutate(f)
    await assert.rejects(f.run('sync'), /changed/, String(mutate))
  }
})

test('a manager that is gone ends the run and keeps the pending record', async (t) => {
  const f = await connected(t)
  let down = false
  f.fail = ({ op, write }) => {
    down ||= op === 'capture' && write
    if (down) return 'down'
  }
  await assert.rejects(f.run('sync'), /No answer/)
  assert.equal((await f.run('status')).unconfirmed.length, 1)
})

test('disconnect tells readers once, and the next connection reports', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  const ended = await f.run('disconnect')
  assert.deepEqual([ended.connected, ended.stopReported], [false, true])
  assert.equal(f.reports.at(-1).stopped, true)
  assert.equal((await f.run('disconnect')).stopReported, false)
  assert.equal(f.reports.length, 2)
  await f.connect()
  assert.deepEqual((await f.run('sync')).receipts, [])
  assert.equal(f.reports.length, 3)
  assert.equal(f.reports.at(-1).stopped, undefined)
})

test('disconnect succeeds even when the report cannot be sent', async (t) => {
  for (const [how, warning] of [
    ['refused', /will not see/],
    ['down', /may not see/],
    ['lost', /may not see/],
  ]) {
    const f = await connected(t)
    f.fail = writes('report', how)
    const ended = await f.run('disconnect')
    assert.deepEqual([ended.connected, ended.stopReported], [false, false])
    assert.match(ended.warning, warning)
    assert.equal((await f.run('status')).connected, false)
  }
  const f = await connected(t)
  f.head.enabled = false
  const ended = await f.run('disconnect')
  assert.match(ended.notice, /owner had already/)
  assert.deepEqual([ended.warning, f.reports], [undefined, []])
})

test('a report without an answer is made again by the next run', async (t) => {
  const f = await connected(t)
  f.fail = writes('report', 'down')
  assert.match((await f.run('sync')).warning, /report/)
  f.fail = () => {}
  await f.run('sync')
  assert.equal(f.reports.length, 1)
  f.world.edit()
  f.fail = writes('report', 'down')
  await f.run('sync')
  f.fail = () => {}
  assert.deepEqual((await f.run('sync')).receipts, [])
  assert.equal(f.reports.length, 2, 'although this run did nothing itself')
})

// Shared once, then taken back by the writer, then changed at the source.
const withdrawn = async (t) => {
  const f = await connected(t)
  await f.run('sync')
  f.withdraw(f.world.item)
  f.world.edit()
  return f
}
const by = (f) => ['share', f.world.selector, cid, f.world.item]

test('a withdrawn item is never shared again by itself', async (t) => {
  const f = await withdrawn(t)
  const others = f.records.length
  const none = async (...args) => {
    const done = await f.run('sync', ...args)
    assert.equal(f.records.length, others)
    assert.deepEqual([done.receipts, done.failed, done.remaining], [[], [], 0])
    const { withdrawn, failed, unconfirmed, unavailable } = await f.run('status')
    assert.deepEqual(ids(withdrawn), [f.world.item])
    assert.deepEqual([failed, unconfirmed, unavailable], [[], [], []])
    const { failed: count, failing } = f.reports.at(-1)
    assert.deepEqual([count, failing], [0, undefined], 'a withdrawal is no failure')
    return done
  }
  assert.deepEqual(ids((await none()).withdrawn), [f.world.item])
  assert.deepEqual((await none()).withdrawn, [], 'said once')
  f.world.quietEdit()
  await none('--full')
  // Not by a new connection either, with or without a change since.
  for (const change of [() => {}, f.world.damage]) {
    await f.run('disconnect')
    change()
    await f.connect()
    await none()
  }
  f.world.remove()
  await none()
})

test('a withdrawal that no run has seen yet outlives the connection', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  await f.run('disconnect')
  f.withdraw(f.world.item)
  await f.connect()
  const { receipts, withdrawn } = await f.run('sync')
  assert.deepEqual([receipts, ids(withdrawn)], [[], [f.world.item]])
  assert.deepEqual(f.of(f.world.item), [])
})

test('only sharing that item by hand brings it back, and then it syncs', async (t) => {
  // Also if the app only learns of the withdrawal from this command.
  for (const seen of [true, false]) {
    const f = await withdrawn(t)
    if (seen) await f.run('sync')
    else await assert.rejects(f.run(...by(f)), /withdrawn.*repeat the command/)
    assert.deepEqual(ids((await f.run('status')).withdrawn), [f.world.item])
    await f.run(...by(f))
    await f.run('sync')
    assert.deepEqual(f.of(f.world.item), [], 'a preview alone decides nothing')
    assert.equal((await f.approve(...by(f))).created, true)
    assert.deepEqual((await f.run('status')).withdrawn, [])
    f.world.quietEdit()
    assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
    assert.equal(f.of(f.world.item).length, 2)
    f.withdraw(f.world.item)
    f.world.damage()
    await f.run('sync')
    await f.run('sync')
    assert.deepEqual(ids((await f.run('status')).withdrawn), [f.world.item])
  }
})

test('a withdrawal and a new version can cross in both orders', async (t) => {
  for (const [how, left] of [
    [(f) => f.withdraw(f.world.item), 0],
    [() => 'crossed', 1],
  ])
    for (const act of ['sync', 'share']) {
      const f = await connected(t)
      await f.run('sync')
      f.world.edit()
      const reports = f.reports.length
      f.fail = (request) => {
        if (!writes('capture', true)(request)) return
        const answer = how(f)
        return typeof answer === 'string' ? answer : undefined
      }
      const done = act === 'sync' ? await f.run('sync') : f.approve(...by(f))
      if (act === 'share') await assert.rejects(done, /withdraw/)
      f.fail = () => {}
      const { withdrawn, unconfirmed, failed } = await f.run('status')
      assert.deepEqual([ids(withdrawn), unconfirmed, failed], [[f.world.item], [], []])
      assert.equal(f.of(f.world.item).length, left)
      if (left) {
        // The version that arrived is still there. Say how to take it back too.
        const command = 'droidspace withdraw ' + hash(f.of(f.world.item)[0])
        assert(withdrawn[0].reason.includes(command))
        if (act === 'sync') assert(done.warning.includes(command))
      }
      f.world.quietEdit()
      await f.run('disconnect')
      await f.connect()
      assert.deepEqual((await f.run('sync')).receipts, [])
      assert.equal(f.of(f.world.item).length, left)
      assert(f.reports.slice(reports).every((r) => !r.failed))
    }
})

test('no answer about the last record does not block the item', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  f.world.edit()
  f.fail = ({ op }) => (op === 'capture' ? 'down' : undefined)
  assert.deepEqual(ids((await f.run('sync')).failed), [f.world.item])
  assert.deepEqual((await f.run('status')).withdrawn, [])
  f.fail = () => {}
  assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
})

test('a record without an answer is not sent again after a withdrawal', async (t) => {
  for (const how of ['lost', 'down']) {
    const f = await connected(t)
    await f.run('sync')
    f.world.edit()
    f.fail = writes('capture', how)
    await f.run('sync')
    f.fail = () => {}
    f.withdraw(f.world.item)
    const { receipts, withdrawn } = await f.run('sync')
    assert.deepEqual([receipts, ids(withdrawn)], [[], [f.world.item]])
    assert.deepEqual((await f.run('status')).unconfirmed, [])
    assert.deepEqual(f.of(f.world.item), [])
  }
})

test('a withdrawn item that cannot be shared anyway stops counting as failed', async (t) => {
  for (const change of ['damage', 'remove']) {
    const f = await connected(t)
    await f.run('sync')
    f.world[change]()
    await f.run('sync')
    assert.equal(f.reports.at(-1).failing.length, 1)
    f.withdraw(f.world.item)
    assert.deepEqual(ids((await f.run('sync')).withdrawn), [f.world.item])
    const { failed, failing } = f.reports.at(-1)
    assert.deepEqual([failed, failing], [0, undefined], change)
  }
})

test('state from before withdrawals keeps what was withdrawn blocked', async (t) => {
  // Then it had only the IDs, and while connected the last record of each.
  const before = (f) => {
    const { shared, ...state } = f.store.load()
    const old = Object.entries(shared).map(([key, rows]) => [key, Object.keys(rows)])
    f.store.save({ ...state, shared: Object.fromEntries(old) })
  }
  for (const ended of [false, true]) {
    const f = await withdrawn(t)
    if (ended) await f.run('disconnect')
    before(f)
    if (ended) await f.connect()
    const { receipts, withdrawn: rows } = await f.run('sync')
    assert.deepEqual([receipts, ids(rows)], [[], [f.world.item]])
    assert.deepEqual(f.of(f.world.item), [])
    assert.equal((await f.approve(...by(f))).created, true)
  }
})

test('an item whose first record was refused is not taken for a withdrawn one', async (t) => {
  const f = await connected(t)
  f.fail = writes('capture', 'refused')
  await f.run('sync')
  f.fail = () => {}
  await f.run('disconnect')
  await f.connect()
  assert.equal((await f.run('sync')).receipts.length, f.world.count)
})

// The first write of the item gets no answer. If the app can't look after it either,
// nobody can tell later whether the record arrived.
const unanswered = async (t, how, blind, act = 'sync') => {
  const f = await fixture(t)
  if (act === 'sync') await f.connect()
  let sent
  f.fail = ({ op, value, write }) => {
    if (op !== 'capture' || itemOf(value) !== f.world.item) return
    if (write) return ((sent = true), how)
    if (sent && blind) return 'down'
  }
  if (act === 'sync') assert.deepEqual(ids((await f.run('sync')).failed), [f.world.item])
  else await assert.rejects(f.approve(...by(f)), /No answer/)
  f.fail = () => {}
  if (act !== 'sync') await f.connect()
  return f
}
test('a first record without an answer is not shared again once withdrawn', async (t) => {
  for (const act of ['sync', 'share'])
    for (const blind of [false, true])
      for (const change of [() => {}, 'edit', 'reconnect']) {
        const f = await unanswered(t, 'lost', blind, act)
        assert.equal(f.of(f.world.item).length, 1, 'it arrived')
        f.withdraw(f.world.item)
        if (change === 'edit') f.world.edit()
        if (change === 'reconnect') {
          await f.run('disconnect')
          await f.connect()
        }
        const { withdrawn, failed } = await f.run('sync')
        assert.deepEqual([ids(withdrawn), failed], [[f.world.item], []])
        assert.deepEqual(f.of(f.world.item), [])
        const [{ reason }] = (await f.run('status')).withdrawn
        const unsure = /withdrawn or never arrived.*can't tell/
        assert.equal(unsure.test(reason), blind, reason)
        assert.equal((await f.approve(...by(f))).created, true)
        assert.deepEqual((await f.run('status')).withdrawn, [])
      }
})
test('a first record that never arrived is tried again if the app could look', async (t) => {
  for (const act of ['sync', 'share']) {
    const f = await unanswered(t, 'down', false, act)
    assert.deepEqual(f.of(f.world.item), [])
    const { receipts, withdrawn } = await f.run('sync')
    assert(ids(receipts).includes(f.world.item), act)
    assert.deepEqual(withdrawn, [])
  }
})
test('if the app could not look, a first record that never arrived waits', async (t) => {
  for (const act of ['sync', 'share']) {
    const f = await unanswered(t, 'down', true, act)
    assert.deepEqual(ids((await f.run('sync')).withdrawn), [f.world.item])
    const [{ reason }] = (await f.run('status')).withdrawn
    assert.match(reason, /withdrawn or never arrived.*can't tell/)
    assert.equal(f.reports.at(-1).failed, 0)
    assert.equal((await f.approve(...by(f))).created, true)
    f.world.quietEdit()
    assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
  }
})
test('a first record that arrived unseen is confirmed by the next run', async (t) => {
  for (const blind of [false, true]) {
    const f = await unanswered(t, 'lost', blind)
    const [receipt] = (await f.run('sync')).receipts
    assert.deepEqual([receipt.id, receipt.created], [f.world.item, false])
    assert.equal(f.of(f.world.item).length, 1)
  }
})
