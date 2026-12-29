// The answer to a write was lost. Did the record arrive, and did somebody withdraw it since?
// These tests work with every source, like the others.
import test from 'node:test'
import assert from 'node:assert/strict'
import { hash } from '../src/check.mjs'
import { collection } from '../src/manager.mjs'
import { fingerprint } from '../src/observe.mjs'
import { example } from './example.mjs'
import { cid, fixture, itemOf } from './manager.mjs'

const ids = (rows) => rows.map((row) => row.id)
const by = (f) => ['share', f.world.selector, cid, f.world.item]
const own = (f) => f.of(f.world.item)
const row = (f) => Object.values(f.store.load().shared)[0][f.world.item]
const isWrite = ([, op], args) => op === 'capture' && args.includes('--approve')
const written = (f) => f.calls.filter((args) => isWrite(args, args))
const report = (f) => f.reports.at(-1)
const minutes = (f, n) => f.wait(n / 60)
const command = ({ head, records }, value) => {
  const at = [head.space, head.publisher, collection, hash(value)]
  assert(records.includes(value))
  return 'droidspace withdraw ' + hash(JSON.stringify(at))
}
// `version` 2: readers have one version already. The answer to the next write is lost.
// 'lost' arrives, 'late' does with f.land(), and 'down' never does.
async function unanswered(t, { version = 1, how = 'lost', act = 'sync', prepare } = {}) {
  const f = await fixture(t)
  prepare?.(f)
  await f.connect()
  f.fail = ({ op, value, write }) =>
    version === 1 && write && op === 'capture' && itemOf(value) === f.world.item
      ? how
      : undefined
  const failed = async () =>
    act === 'sync'
      ? assert.deepEqual(ids((await f.run('sync')).failed), [f.world.item])
      : assert.rejects(f.approve(...by(f)), /No answer/)
  if (version === 2) {
    await f.run('sync')
    f.world.edit()
    f.fail = ({ op, write }) => (write && op === 'capture' ? how : undefined)
  }
  await failed()
  f.fail = () => {}
  assert.deepEqual((await f.run('status')).unconfirmed, [f.world.item])
  f.calls.length = 0
  return f
}

test('it arrived: the app goes on from it, and sends nothing again', async (t) => {
  for (const act of ['sync', 'share'])
    for (const version of [1, 2]) {
      const f = await unanswered(t, { version, act })
      const { withdrawn, held, failed } = await f.run('sync')
      assert.deepEqual([withdrawn, held, failed], [[], [], []])
      assert.equal(
        written(f).filter((a) => a[1] === 'capture').length,
        act === 'sync' ? 0 : version === 1 ? f.world.count - 1 : 0,
      )
      assert.equal(own(f).length, version)
      assert.deepEqual((await f.run('status')).unconfirmed, [])
      // The next version names it.
      f.world.quietEdit()
      f.calls.length = 0
      await f.run('sync')
      assert.equal(own(f).length, version + 1)
      assert(written(f)[0].includes(hash(own(f).at(-2))))
    }
})

test('it never arrived: the item waits ten minutes and is read again, and nobody is asked', async (t) => {
  for (const [version, act] of [
    [1, 'sync'],
    [1, 'share'],
    [2, 'sync'],
  ]) {
    const f = await unanswered(t, { version, how: 'down', act })
    const before = own(f).length
    if (version === 1) f.world.edit()
    else f.world.quietEdit()
    const first = await f.run('sync')
    assert.deepEqual(
      [ids(first.held), first.failed, first.withdrawn],
      [[f.world.item], [], []],
    )
    assert.match(first.held[0].reason, /can still arrive/)
    assert.deepEqual([report(f).failed, report(f).remaining], [0, 1])
    await assert.rejects(f.run(...by(f)), /can still arrive/)
    assert.equal(own(f).length, before)
    minutes(f, 10)
    const next = await f.run('sync')
    assert.deepEqual(
      [ids(next.receipts), next.held, next.withdrawn],
      [[f.world.item], [], []],
    )
    assert.equal(own(f).length, before + 1)
    // What the source says now, not what was sent then.
    const { record } = await f.run(
      'inspect',
      f.world.selector,
      f.world.preset,
      f.world.item,
    )
    assert.deepEqual(own(f).at(-1).title, record.title)
    assert.equal(JSON.stringify(own(f).at(-1)).includes(f.world.edited), true)
  }
})

test('it arrived and was withdrawn: it stays away', async (t) => {
  for (const act of ['sync', 'share'])
    for (const version of [1, 2])
      for (const change of ['nothing', 'edit', 'reconnect']) {
        const f = await unanswered(t, { version, act })
        f.withdraw(f.world.item)
        if (change === 'edit') f.world.quietEdit()
        if (change === 'reconnect') {
          await f.run('disconnect')
          await f.connect()
        }
        const run = await f.run('sync')
        assert.deepEqual(
          [ids(run.withdrawn), run.failed, run.held],
          [[f.world.item], [], []],
        )
        assert.doesNotMatch(run.withdrawn[0].reason, /can't tell/)
        minutes(f, 60)
        assert.deepEqual((await f.run('sync', '--full')).withdrawn, [], 'said once')
        assert.deepEqual(own(f), [])
        // Only a person brings it back.
        assert.equal((await f.approve(...by(f))).created, true)
        assert.deepEqual((await f.run('sync')).withdrawn, [])
        assert.equal(own(f).length, 1)
      }
})

test('it is there and the older version is gone: a person decides, and it is named', async (t) => {
  for (const crossed of [false, true]) {
    const f = await unanswered(t, { version: 2, how: crossed ? 'late' : 'lost' })
    if (crossed) f.withdraw(f.world.item)
    f.land()
    if (!crossed) f.withdrawOlder(f.world.item)
    f.world.quietEdit()
    const { receipts, undecided, warning } = await f.run('sync')
    assert.deepEqual([receipts, ids(undecided)], [[], [f.world.item]])
    const [{ reason }] = (await f.run('status')).undecided
    assert.match(reason, /can't tell/)
    for (const said of [reason, warning]) assert(said.includes(command(f, own(f)[0])), said)
    assert.equal((await f.run('sync')).warning, undefined, 'said once')
    assert.equal(own(f).length, 1)
    assert.equal((await f.approve(...by(f))).created, true)
    assert.deepEqual((await f.run('sync')).undecided, [])
  }
})
test('it arrived, and the source is again exactly as before: readers get that', async (t) => {
  const f = await unanswered(t, { version: 2 })
  // The first version and its time, as if somebody had undone the edit.
  example(f.dir)
  assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
  const [first, , last] = own(f)
  assert.equal(fingerprint(last), fingerprint(first))
})
test('the app stops right after a write was confirmed: the next run knows what readers have', async (t) => {
  for (const version of [1, 2])
    for (const saves of [0, 1, 2]) {
      const f = await fixture(t)
      await f.connect()
      if (version === 2) {
        await f.run('sync')
        f.world.edit()
      }
      // After that write it saves its state this many times, and then the computer stops.
      const { call, store } = f
      let left = Infinity
      f.call = async (args, value) => {
        const answer = await call(args, value)
        if (isWrite(args, args) && itemOf(value) === f.world.item) left = saves
        return answer
      }
      const save = (state) => {
        if (left-- <= 0) throw Error('power loss')
        store.save(state)
      }
      f.store = { ...store, save }
      await assert.rejects(f.run('sync'), /power loss/)
      Object.assign(f, { call, store })
      // Somebody undoes the edit, or makes one for which the source gives no later time.
      if (version === 2) example(f.dir)
      else f.world.quietEdit()
      await f.run('sync')
      const wanted = await f.run('inspect', f.world.selector, f.world.preset, f.world.item)
      const times = own(f).map((r) => r.revision)
      const at = `version ${version}, ${saves} saves`
      assert.equal(fingerprint(own(f).at(-1)), fingerprint(wanted.record), at)
      assert.deepEqual(times, [...new Set(times)].sort(), at)
    }
})
test('a share by hand goes on from the version that stayed', async (t) => {
  for (const how of ['crossed', 'down']) {
    const prepare = (f) => (f.forgetful = true)
    const f = await unanswered(t, { version: 2, prepare })
    await f.run('sync')
    f.wait(1)
    assert.deepEqual(ids((await f.run('sync')).undecided), [f.world.item])
    const [, second] = own(f)
    f.world.quietEdit()
    f.fail = ({ op, write }) => (op === 'capture' && write ? how : undefined)
    await assert.rejects(f.approve(...by(f)))
    f.fail = () => {}
    f.wait(1)
    const count = own(f).length
    f.world.edit()
    assert.deepEqual((await f.run('sync')).receipts, [])
    assert.equal(own(f).length, count)
    // The older one too, if it is still there.
    const [{ reason }] = (await f.run('status')).undecided
    if (how === 'down') assert(reason.includes(command(f, second)), reason)
  }
})
test('while nobody can ask, an older version that is gone says nothing', async (t) => {
  const f = await unanswered(t, { version: 2 })
  f.withdrawOlder(f.world.item)
  f.world.damage()
  f.fail = ({ op }) => (op === 'history' ? 'down' : undefined)
  const run = await f.run('sync')
  assert.deepEqual([ids(run.held), run.withdrawn], [[f.world.item], []])
  assert.equal(report(f).remaining, 1)
})

test('an older Droidspace has no log, so a person decides', async (t) => {
  for (const how of ['lost', 'down'])
    for (const version of [1, 2]) {
      const prepare = (f) => (f.forgetful = true)
      const f = await unanswered(t, { version, how, prepare })
      if (how === 'lost') f.withdraw(f.world.item)
      const count = own(f).length
      minutes(f, 10)
      const { receipts, undecided } = await f.run('sync')
      assert.deepEqual([receipts, ids(undecided)], [[], [f.world.item]])
      assert.match(undecided[0].reason, /can't tell.*droidspace withdraw [0-9a-f]{64}/)
      assert.equal(own(f).length, count)
      assert.equal((await f.approve(...by(f))).created, true)
      f.world.quietEdit()
      assert.deepEqual(ids((await f.run('sync')).receipts), [f.world.item])
    }
})
test('an item that needs a decision counts as remaining until somebody decides', async (t) => {
  const f = await unanswered(t, { how: 'down' })
  f.cut = f.log.length
  minutes(f, 10)
  for (const news of [true, false]) {
    const run = await f.run('sync')
    assert.deepEqual([run.withdrawn, run.failed, run.held], [[], [], []])
    // Every run lists it, and only the first one ends with a warning.
    assert.deepEqual([ids(run.undecided), run.remaining], [[f.world.item], 1])
    assert.equal(Boolean(run.warning), news)
    assert.deepEqual([report(f).failed, report(f).remaining], [0, 1])
  }
  const { withdrawn, undecided, unconfirmed } = await f.run('status')
  assert.deepEqual([withdrawn, ids(undecided), unconfirmed], [[], [f.world.item], []])
  // Also under a new connection, and while the source has no such item.
  await f.run('disconnect')
  await f.connect()
  assert.equal((await f.run('sync')).remaining, 1)
  f.world.remove()
  const gone = await f.run('sync')
  assert.deepEqual(ids(gone.undecided), [f.world.item])
  assert.deepEqual([gone.remaining, report(f).remaining], [1, 1])
  assert.deepEqual(ids((await f.run('status')).undecided), [f.world.item])
  example(f.dir)
  assert.equal((await f.run('sync')).remaining, 1)
  await f.approve(...by(f))
  const { undecided: none, remaining } = await f.run('sync')
  assert.deepEqual([none, remaining, report(f).remaining], [[], 0, 0])
  assert.deepEqual((await f.run('status')).undecided, [])
})
test('what is clear stays clear, and what becomes clear is said', async (t) => {
  // The app knew it, and an older Droidspace knows less.
  const f = await unanswered(t, { how: 'late' })
  f.land()
  f.withdraw(f.world.item)
  assert.deepEqual(ids((await f.run('sync')).withdrawn), [f.world.item])
  f.forgetful = true
  const later = await f.run('sync')
  assert.deepEqual([later.undecided, later.remaining], [[], 0])
  assert.deepEqual(ids((await f.run('status')).withdrawn), [f.world.item])
  // A server that lost its log knows nothing of the withdrawal, and then a version comes late.
  const e = await unanswered(t, { how: 'late' })
  const flying = e.flying.slice()
  e.land()
  e.withdraw(e.world.item)
  assert.deepEqual(ids((await e.run('sync')).withdrawn), [e.world.item])
  e.cut = e.log.length
  e.flying.push(...flying)
  e.land()
  const late = await e.run('sync')
  assert.deepEqual(
    [late.receipts, late.undecided, ids(late.withdrawn)],
    [[], [], [e.world.item]],
  )
  assert.match(late.warning, /^Somebody withdrew this item\. A version is still there\./)
  // The app could not tell, and then the log could.
  const g = await unanswered(t)
  g.withdraw(g.world.item)
  g.forgetful = true
  minutes(g, 10)
  assert.deepEqual(ids((await g.run('sync')).undecided), [g.world.item])
  g.forgetful = false
  const run = await g.run('sync')
  assert.deepEqual([ids(run.withdrawn), run.undecided], [[g.world.item], []])
  assert.equal(run.withdrawn[0].reason, 'Somebody withdrew this item.')
  assert.equal(report(g).remaining, 0)
})
test('after a question that ended by itself, the app reads again what readers have', async (t) => {
  for (const listed of [true, false]) {
    const f = await fixture(t)
    await f.connect()
    await f.run('sync')
    // The source gives no later time for this.
    f.world.quietEdit()
    f.fail = ({ op, write }) => (write && op === 'capture' ? 'down' : undefined)
    await f.run('sync')
    f.fail = () => {}
    f.forgetful = true
    minutes(f, 10)
    assert.deepEqual(ids((await f.run('sync')).undecided), [f.world.item])
    f.forgetful = false
    if (!listed) f.world.remove()
    const { undecided, unavailable } = await f.run('sync')
    assert.deepEqual(undecided, [])
    if (listed) {
      const [first, second] = own(f).map((r) => Date.parse(r.revision))
      assert(second > first)
    } else {
      assert.deepEqual([unavailable, report(f).failed], [[f.world.item], 1])
    }
  }
})
test('taking back what is left settles an open decision, also days later', async (t) => {
  for (const how of ['crossed', 'log']) {
    const f = await unanswered(t, how === 'log' ? { version: 2 } : {})
    if (how === 'log') {
      f.withdrawOlder(f.world.item)
    } else {
      await f.run('sync')
      f.world.edit()
      f.fail = ({ op, write }) => (write && op === 'capture' ? 'crossed' : undefined)
    }
    const first = await f.run('sync')
    f.fail = () => {}
    assert.deepEqual([ids(first.undecided), Boolean(first.warning)], [[f.world.item], true])
    for (const days of [0, 3]) {
      minutes(f, days * 24 * 60)
      const { undecided, warning, remaining } = await f.run('sync')
      assert.deepEqual([ids(undecided), warning, remaining], [[f.world.item], undefined, 1])
    }
    f.withdraw(f.world.item)
    const { withdrawn, undecided, warning, remaining } = await f.run('sync')
    assert.deepEqual([ids(withdrawn), undecided], [[f.world.item], []])
    assert.deepEqual([warning, remaining, report(f).remaining], [undefined, 0, 0])
    assert.deepEqual((await f.run('sync')).withdrawn, [])
  }
})
test('an item that never arrived is shared once the log can say so', async (t) => {
  const f = await unanswered(t, { how: 'down' })
  f.forgetful = true
  minutes(f, 10)
  assert.deepEqual(ids((await f.run('sync')).undecided), [f.world.item])
  f.forgetful = false
  const { receipts, undecided, remaining } = await f.run('sync')
  assert.deepEqual([ids(receipts), undecided, remaining], [[f.world.item], [], 0])
  assert.equal(own(f).length, 1)
})
test('a log that was cut proves only that a record is there', async (t) => {
  for (const [how, version, asks] of [
    ['lost', 1, false],
    ['lost', 2, false],
    ['down', 1, true],
    ['down', 2, true],
  ]) {
    const f = await unanswered(t, { version, how })
    f.cut = f.log.length
    minutes(f, 10)
    const { undecided, withdrawn } = await f.run('sync')
    assert.deepEqual([ids(undecided), withdrawn], [asks ? [f.world.item] : [], []])
  }
})

test('a refusal or a limit proves that nothing was sent', async (t) => {
  for (const how of ['refused', 'limit'])
    for (const version of [1, 2]) {
      const f = await fixture(t)
      await f.connect()
      if (version === 2) {
        await f.run('sync')
        f.world.edit()
      }
      f.fail = ({ op, write }) => (op === 'capture' && write ? how : undefined)
      await f.run('sync')
      assert.deepEqual((await f.run('status')).unconfirmed, [])
      f.fail = () => {}
      assert(ids((await f.run('sync')).receipts).includes(f.world.item))
    }
})
test('the app asks once more right before it sends, from the first position', async (t) => {
  for (const withdrawn of [false, true]) {
    const f = await unanswered(t, { version: 2, how: 'late' })
    const { rev } = row(f).sent
    minutes(f, 10)
    let asked = 0
    f.fail = ({ op }) => {
      if (op !== 'history' || ++asked !== 2) return
      f.land()
      if (withdrawn) f.withdraw(f.world.item)
    }
    const { receipts, held } = await f.run('sync')
    assert.deepEqual([receipts, ids(held)], [[], [f.world.item]])
    const positions = f.calls.filter(([, op]) => op === 'history').map((a) => a.at(-1))
    assert.deepEqual(positions, [rev, rev])
    const next = await f.run('sync')
    assert.deepEqual(ids(next.withdrawn), withdrawn ? [f.world.item] : [])
    assert.equal(own(f).length, withdrawn ? 0 : 2)
  }
})
test('a second lost answer keeps the first position', async (t) => {
  const f = await unanswered(t, { how: 'late' })
  const { rev } = row(f).sent
  minutes(f, 10)
  f.fail = ({ op, write }) => (op === 'capture' && write ? 'down' : undefined)
  await f.run('sync')
  assert.equal(row(f).sent.rev, rev)
  f.fail = () => {}
  // The first one arrives now, and somebody withdraws it.
  f.land()
  f.withdraw(f.world.item)
  minutes(f, 10)
  assert.deepEqual(ids((await f.run('sync')).withdrawn), [f.world.item])
})
test('a request that arrives far too late does not stay unnoticed', async (t) => {
  const f = await unanswered(t, { version: 2, how: 'late' })
  f.withdraw(f.world.item)
  minutes(f, 10)
  assert.deepEqual(ids((await f.run('sync')).withdrawn), [f.world.item])
  minutes(f, 60)
  f.land()
  const { warning, receipts } = await f.run('sync')
  assert.deepEqual(receipts, [])
  assert(warning.includes(command(f, own(f)[0])))
  assert.equal((await f.run('sync')).warning, undefined, 'said once')
  // After a day nobody expects it any more.
  f.wait(24)
  await f.run('sync')
  assert.equal(row(f).sent, undefined)
})
test('while the newest record can still arrive, nothing is decided', async (t) => {
  // Only the version before it is gone.
  const f = await unanswered(t, { version: 2, how: 'late' })
  f.withdraw(f.world.item)
  minutes(f, 9)
  const { held, withdrawn } = await f.run('sync')
  assert.deepEqual([ids(held), withdrawn], [[f.world.item], []])
  await assert.rejects(f.approve(...by(f)), /can still arrive/)
  f.land()
  const { warning } = await f.run('sync')
  assert(warning.includes(command(f, own(f)[0])))
  // An earlier one came far too late and was withdrawn.
  const g = await unanswered(t, { how: 'late' })
  minutes(g, 11)
  g.world.edit()
  g.fail = ({ op, write }) => (write && op === 'capture' ? 'late' : undefined)
  await g.run('sync')
  g.fail = () => {}
  const newest = g.flying.pop()
  g.land()
  g.withdraw(g.world.item)
  assert.deepEqual(ids((await g.run('sync')).held), [g.world.item])
  await assert.rejects(g.approve(...by(g)), /can still arrive/)
  g.flying.push(newest)
  g.land()
  const run = await g.run('sync')
  assert.deepEqual(ids(run.withdrawn), [g.world.item])
  assert(run.warning.includes(command(g, newest)))
})
test('if the clock was set back, the wait starts again', async (t) => {
  const f = await unanswered(t, { how: 'down' })
  f.wait(-24)
  assert.deepEqual(ids((await f.run('sync')).held), [f.world.item])
  minutes(f, 9)
  assert.deepEqual(ids((await f.run('sync')).held), [f.world.item])
  minutes(f, 1)
  assert(ids((await f.run('sync')).receipts).includes(f.world.item))
})

test('what an earlier version of this app left without an answer needs a person', async (t) => {
  // It saved the whole record, and the key only of a first one.
  for (const version of [1, 2])
    for (const first of ['sync', 'share', 'disconnect']) {
      const f = await unanswered(t, { version, how: 'down' })
      const state = f.store.load()
      const [rows] = Object.values(state.shared)
      const { keys } = rows[f.world.item].sent
      if (version === 1) rows[f.world.item].sent = keys[0]
      else delete rows[f.world.item].sent
      state.items[f.world.item].pending = { record: { text: 'an old text' }, stamp: 'x' }
      f.store.save(state)
      if (first === 'share') await assert.rejects(f.run(...by(f)), /can't tell.*repeat/)
      if (first === 'disconnect') {
        await f.run('disconnect')
        await f.connect()
      }
      const count = own(f).length
      await f.run('sync')
      const { undecided } = await f.run('status')
      assert.deepEqual([ids(undecided), own(f).length], [[f.world.item], count])
      assert.match(undecided[0].reason, /can't tell/)
      assert(!JSON.stringify(f.store.load()).includes('an old text'))
    }
})
