import test from 'node:test'
import assert from 'node:assert/strict'
import { run } from '../src/app.mjs'
import { hash } from '../src/check.mjs'
import { collection, document } from '../src/manager.mjs'
import { offer, presets } from '../src/record.mjs'
import { named } from '../src/sync.mjs'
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

test('a write is saved before it is sent, without its text', async (t) => {
  const f = await connected(t)
  let saved
  f.fail = (request) => {
    if (!writes('capture', true)(request)) return
    saved = JSON.stringify(f.store.load())
    assert(saved.includes(hash(request.value)), 'its key')
  }
  await f.run('sync')
  assert(!saved.includes(f.world.words))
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

test('a run stops with the reason if the account has to do something first', async (t) => {
  const f = await connected(t)
  await f.run('sync')
  const { length } = f.reports
  f.world.quietEdit()
  f.fail = ({ op }) => (op === 'capture' ? 'needs' : undefined)
  const tried = () => f.calls.filter(([, op]) => op === 'capture').length
  const before = tried()
  await assert.rejects(f.run('sync', '--full'), /Agree first/)
  assert.equal(tried(), before + 1, 'no other item is tried')
  const status = await f.run('status')
  assert.equal(status.stopped.reason, 'Agree first.')
  // It is not the problem of one item, and readers get no report that says so.
  assert.deepEqual([status.failed, status.unconfirmed], [[], []])
  assert.equal(f.reports.length, length)
  f.fail = () => {}
  const { receipts, failed } = await f.run('sync')
  assert.deepEqual([receipts.length, failed], [1, []])
  assert.equal((await f.run('status')).stopped, undefined)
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
  f.fail = () => {}
  f.world.remove()
  const { held, unavailable } = await f.run('sync')
  assert.deepEqual([ids(held), unavailable], [[f.world.item], []])
  const { failed, remaining } = f.reports.at(-1)
  assert.deepEqual([failed, remaining], [0, 1])
  f.wait(1)
  assert.deepEqual((await f.run('sync')).unavailable, [f.world.item])
  assert.deepEqual([f.reports.at(-1).failed, f.reports.at(-1).remaining], [1, 0])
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
const silent = { repo: friend, reason: 'unavailable' }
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

// An item that was linked by hand and has changed since. The app does not know its link
// yet, so it asks the Space for it.
const relinked = async (t) => {
  const f = await fixture(t)
  await f.approve('share', f.world.selector, cid, f.world.item, '--message', message)
  f.world.edit()
  await f.connect()
  return f
}
test('a link that one read could not follow is not left out', async (t) => {
  const links = (f) => f.of(f.world.item).map((r) => r.links.length)
  const busy = { ...silent, reason: 'too-many-requests', retryAfter: 60 }
  for (const [missed, gone] of [
    [busy, false],
    [silent, false],
    // A broken link does not say whose message it was, so anybody could be the one.
    [quiet, true],
  ]) {
    const f = await relinked(t)
    // Both reads of the item are refused, and the list between them is answered.
    const both = () => Object.assign(f, { gone, unopened: [[missed], [missed]] })
    both()
    const { held, failed, unreadable } = await f.run('sync')
    assert.deepEqual([ids(held), failed, unreadable], [[f.world.item], [], []])
    assert(held[0].reason.includes(missed.repo))
    assert.deepEqual(links(f), [1])
    both()
    const share = f.run('share', f.world.selector, cid, f.world.item)
    await assert.rejects(share, /Held back/)
    f.gone = false
    assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
    assert.deepEqual(links(f), [1, 1])
  }
  // The second read is enough if it shows the message.
  const f = await relinked(t)
  f.unopened = [[silent], [quiet]]
  assert.deepEqual((await f.run('sync')).held, [])
  assert.deepEqual(links(f), [1, 1])
})
test('for records that are too large, the app says what helps instead of waiting', async (t) => {
  const large = { ...own, reason: 'too-large' }
  const f = await connected(t)
  const helps = (e) => {
    assert.match(e.message, /too large.*droidspace withdraw/)
    assert.doesNotMatch(e.message, /later/)
    return true
  }
  f.unread = [[large]]
  await assert.rejects(f.run('sync'), helps)
  // Whoever else is missing, the app needs its own.
  for (const unreadable of [[large], [quiet, large]]) {
    Object.assign(f, { unreadable })
    await assert.rejects(f.run('sync'), helps)
  }
  const g = await linked(t)
  g.unreadable = [{ ...silent, reason: 'too-large' }]
  g.world.edit()
  helps({ message: (await g.run('sync')).held[0].reason })
})

test('if the Space does not list the account any more, the app says how to get it listed', async (t) => {
  const unlisted = { ...own, reason: 'unlisted' }
  const helps = (e) => {
    assert.match(e.message, /still exist\. Try again later\. If that does not help/)
    assert.match(
      e.message,
      /as writer with the same account and share a new exchange with droidspace share/,
    )
    assert.doesNotMatch(e.message, /update this app/)
    return true
  }
  const f = await connected(t)
  // One of its pages, or its offer, whoever else is missing.
  f.unread = [[unlisted]]
  await assert.rejects(f.run('sync'), helps)
  for (const unreadable of [[unlisted], [quiet, unlisted]]) {
    Object.assign(f, { unreadable })
    await assert.rejects(f.run('sync'), helps)
    helps({ message: (await f.run('status')).stopped.reason })
  }
  // The consent stays, so the next sync goes on.
  f.unreadable = []
  assert(ids((await f.run('sync')).receipts).includes(f.world.item))
})
test('a reason that a newer manager gives is named, with what to do', async (t) => {
  const f = await connected(t)
  f.unreadable = [{ ...own, reason: 'on-holiday' }]
  await assert.rejects(f.run('sync'), /Try again later.*update this app.*on-holiday/)
  f.unreadable = [own]
  await assert.rejects(f.run('sync'), (e) => !/update this app/.test(e.message))
})

test('records that one read could not see are not taken for withdrawn', async (t) => {
  const busy = { ...own, reason: 'too-many-requests', retryAfter: 60 }
  for (const pages of [[[busy]], [undefined, [busy]], [undefined, undefined, [busy]]]) {
    const f = await connected(t)
    await f.run('sync')
    // The app lost its place, so it asks the Space what is there.
    f.world.edit()
    f.fail = writes('capture', 'refused')
    await f.run('sync')
    f.fail = () => {}
    f.unread = pages
    const count = f.records.length
    await assert.rejects(f.run('sync'), /too-many-requests.*Try again later/)
    assert.equal(f.records.length, count)
    assert.deepEqual((await f.run('status')).withdrawn ?? [], [])
    const next = await f.run('sync')
    assert.deepEqual([next.withdrawn, ids(next.receipts)], [[], [f.world.item]])
  }
  // Another writer's records are none of its business here.
  const f = await connected(t)
  f.unread = [[{ ...busy, repo: friend }]]
  assert.equal((await f.run('sync')).receipts.length, f.world.count)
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

test('an unconfirmed record that arrived keeps its link', async (t) => {
  const f = await linked(t)
  f.world.edit()
  f.fail = writes('capture', 'lost')
  await f.run('sync')
  f.fail = () => {}
  f.unreadable = [silent]
  const { held, failed } = await f.run('sync')
  assert.deepEqual([ids(held), failed], [[f.world.item], []])
  f.unreadable = []
  assert.deepEqual((await f.run('sync')).receipts, [])
  f.world.quietEdit()
  assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
  const [before, ...later] = f.of(f.world.item)
  assert.equal(before.links.length, 1)
  assert.deepEqual(
    later.map((r) => r.links),
    [before.links, before.links],
  )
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
      const { withdrawn, undecided, unconfirmed, failed } = await f.run('status')
      assert.deepEqual([unconfirmed, failed], [[], []])
      // If the new version is there, somebody may have taken back only the older one.
      const [listed, other] = left ? [undecided, withdrawn] : [withdrawn, undecided]
      assert.deepEqual([ids(listed), other], [[f.world.item], []])
      assert.equal(f.of(f.world.item).length, left)
      if (left) {
        // The version that arrived is still there. Say how to take it back too.
        const at = [f.head.space, f.head.publisher, collection, hash(f.of(f.world.item)[0])]
        const command = 'droidspace withdraw ' + hash(JSON.stringify(at))
        assert(undecided[0].reason.includes(command))
        assert.match(undecided[0].reason, /can't tell/)
        assert.doesNotMatch(undecided[0].reason, /Somebody withdrew/)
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
    // The second can still arrive for ten minutes.
    if (how === 'down') {
      assert.deepEqual(ids((await f.run('sync')).held), [f.world.item])
      f.wait(1)
    }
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

// Readers learn from each report that this app shares by itself, and until when to
// expect the next one.
const every = async (t, hours, prepare = () => {}) => {
  const f = await fixture(t)
  await prepare(f)
  f.args = ['connect', f.world.selector, cid, ...(hours ? ['--every', hours] : [])]
  await f.approve(...f.args)
  f.name = (await f.source.open(f.world.selector)).name
  return f
}
const hold = ({ at, standing }) => (Date.parse(standing.until) - Date.parse(at)) / 3600000
test('the review of connect says what reports will tell readers', async (t) => {
  for (const [hours, held] of [
    [undefined, 48],
    ['1', 48],
    ['24', 48],
    ['30', 60],
    ['168', 336],
  ]) {
    const f = await every(t, hours)
    await f.run('disconnect')
    const { reports, approval } = await f.run(...f.args)
    assert.match(reports, /all readers that this app shares automatically/)
    assert(reports.includes(held + ' hours') && reports.includes('"' + f.name + '"'))
    // The approval covers the hours too.
    const other = [...f.args.slice(0, 3), '--every', '100', '--approve', approval]
    await assert.rejects(f.run(...other), /out of date/)
    await f.run(...f.args, '--approve', approval)
    await f.run('sync')
    assert.equal(hold(f.reports.at(-1)), held)
    assert.equal(f.reports.at(-1).standing.source, f.name)
    const { nextReportBy } = await f.run('status')
    assert.equal(nextReportBy, f.reports.at(-1).standing.until)
  }
  const f = await fixture(t)
  for (const wrong of ['0', '169', '1.5', '-1', '1e1', 'daily', ''])
    await assert.rejects(f.run('connect', f.world.selector, cid, '--every', wrong), /168/)
})
test('a Droidspace that refuses such a report is found before the consent', async (t) => {
  const f = await fixture(t)
  f.fail = ({ op, value }) => (op === 'report' && value.standing ? 'refused' : undefined)
  await assert.rejects(f.connect(), /Update Droidspace.*Refused by the test/)
  assert.equal((await f.run('status')).connected, false)
  f.fail = ({ op }) => (op === 'report' ? 'down' : undefined)
  await assert.rejects(f.connect(), /^PortError: No answer|No answer/)
})
test('a choice that does not name the source keeps the name out of reports', async (t) => {
  const quiet = presets.map(({ namesSource, ...preset }) => preset)
  const before = presets.splice(0, presets.length, ...quiet)
  t.after(() => presets.splice(0, presets.length, ...before))
  const f = await every(t, '24')
  await f.run('disconnect')
  const preview = await f.run(...f.args)
  assert.match(preview.reports, /choice doesn't let them name the source/)
  assert(!preview.reports.includes(f.name))
  await f.connect()
  await f.run('sync')
  assert.deepEqual(Object.keys(f.reports.at(-1).standing), ['until'])
  assert(!JSON.stringify([f.reports, f.records]).includes(f.name))
})
test('a quiet app reports about once a day and is never overdue', async (t) => {
  // Hours between runs, --every, the most reports in ten days, and how many minutes
  // late every second run comes.
  for (const [hours, given, most, late = 0] of [
    [1, undefined, 11],
    [24, undefined, 11],
    [24, undefined, 11, -1],
    [24, '24', 11, 1],
    [30, '30', 9, -1],
    [120, '120', 3, 1],
  ]) {
    const f = await every(t, given)
    const { source } = f
    const slow = async (...args) => (f.wait(0.05), source.list(...args))
    f.source = { ...source, list: slow }
    await f.run('sync')
    f.source = source
    // The first run has more to do, so its report is later than those of quiet runs.
    let shift = 0.05
    for (let run = 1; run * hours <= 240; run++) {
      const until = Date.parse(f.reports.at(-1).standing.until)
      const next = run % 2 ? late / 60 : 0
      f.wait(hours + next - shift)
      shift = next
      await f.run('sync')
      assert(Date.parse(f.now()) < until, hours + ' hours apart, run ' + run)
    }
    const count = f.reports.length
    assert(count > 2 && count <= most, hours + ' hours apart: ' + count + ' reports')
    assert.equal(f.records.length, f.world.count, 'nothing is shared again')
  }
})
test('a refused report gives its reason and is made by a later run', async (t) => {
  const f = await connected(t)
  f.fail = ({ op }) => (op === 'report' ? 'refused' : undefined)
  assert.match((await f.run('sync')).warning, /report was refused: Refused by the test/)
  f.fail = () => {}
  assert.equal((await f.run('sync')).warning, undefined)
  assert.equal(f.reports.length, 1)
})
test('a renewal without an answer is made again by the next run', async (t) => {
  const f = await every(t)
  await f.run('sync')
  const { nextReportBy } = await f.run('status')
  f.wait(30)
  f.fail = writes('report', 'down')
  assert.match((await f.run('sync')).warning, /report/)
  assert.equal((await f.run('status')).nextReportBy, nextReportBy, 'still what they know')
  f.fail = () => {}
  await f.run('sync')
  assert.equal(f.reports.length, 2)
  assert.equal(hold(f.reports.at(-1)), 48)
  await f.run('sync')
  assert.equal(f.reports.length, 2)
})
test('only a run says that sharing goes on', async (t) => {
  const f = await every(t)
  await f.run('sync')
  f.world.edit()
  await f.approve(...by(f))
  assert.equal(f.reports.length, 1, 'a share by hand reports nothing')
  // A run that stops before the consent is checked, here at a renamed source.
  f.wait(100)
  f.world.rename()
  await assert.rejects(f.run('sync'), /changed/)
  assert.equal(f.reports.length, 1)
  await f.run('disconnect')
  assert.equal(f.reports.at(-1).stopped, true)
  assert(!('standing' in f.reports.at(-1)))
})
test('a consent from before this says nothing new, and status tells how to', async (t) => {
  const f = await every(t)
  const state = f.store.load()
  delete state.grant.standing
  f.store.save(state)
  assert.match((await f.run('status')).notice, /disconnect.*connect/)
  await f.run('sync')
  f.wait(100)
  await f.run('sync')
  assert.equal(f.reports.length, 1)
  assert(!('standing' in f.reports[0]))
  await f.run('disconnect')
  await f.approve(...f.args)
  assert.deepEqual((await f.run('sync')).receipts, [], 'nothing is shared again')
  assert(f.reports.at(-1).standing)
  assert.equal((await f.run('status')).notice, undefined)
})
test('a name is fit for a report, or left out', () => {
  assert.equal(named({ name: ' Ferry\n\u200bstops ' }), 'Ferry stops')
  assert.equal(named({ name: 'é'.repeat(101) }), 'é'.repeat(100))
  assert.equal(named({ name: 'x' + '😀'.repeat(60) }), 'x' + '😀'.repeat(49))
  assert.equal(named({ name: 'x'.repeat(199) + ' y' }), 'x'.repeat(199))
  assert.equal(named({ name: 'a\ud800' }).isWellFormed(), true)
  for (const name of [undefined, 7, '', '\n']) assert.equal(named({ name }), undefined)
})
