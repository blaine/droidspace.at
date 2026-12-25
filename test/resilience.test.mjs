import test from 'node:test'
import assert from 'node:assert/strict'
import { cidForLex } from '@atproto/lex-cbor'
import { SpaceClient } from '@atproto/lex-space'
import { collections, readProject } from '../src/wire.mjs'
import { snapshotCache } from '../src/cache.mjs'
import { fromAgent, publicationOperation } from '../src/transport.mjs'

const [threads, messages] = collections
const repo = 'did:web:owner.example'
const space = 'at:space/' + repo + '/at.droidspace.project/demo'
const createdAt = '2026-01-01T00:00:00.000Z'
const thread = { space, repo, collection: threads, rkey: 't' }
async function item(rkey, record) {
  return {
    repo,
    collection: record.$type,
    rkey,
    record,
    cid: await cidForLex(record),
    valid: true,
  }
}
const title = await item('t', { $type: threads, title: 'Project', createdAt })
const bad = await item('bad', {
  $type: messages,
  thread,
  text: ' ',
  kind: 'exchange',
  speaker: 'user',
  createdAt,
})
const reply = await item('reply', {
  ...bad.record,
  text: 'Question',
  replyTo: { space, repo, collection: messages, rkey: 'bad', cid: bad.cid.toString() },
})
const read = (items) =>
  readProject({ authorize: async () => {}, uri: space, allRecords: () => items })
const input = (did = repo) => [
  { repo: did, collection: threads, rkey: 'new', value: title.record },
]

test('unusable records leave a gap, no pin and one fixed reason each', async () => {
  const rows = [title, bad, reply]
  const result = await read(rows)
  assert.equal(result.omitted, 1)
  assert.equal(result.revisions.size, 2)
  assert.deepEqual(
    result.snapshot.records.map((r) => r.rkey),
    ['reply', 't'],
  )
  assert.deepEqual(
    result.gaps.map((g) => g.field),
    ['replyTo'],
  )
  await assert.rejects(read([title, bad, { ...bad, cid: title.cid }]), /duplicate/)
  // Each of these is left out on its own.
  const elsewhere = { ...thread, space: space + '2' }
  const other = await item('u', { ...title.record })
  const crossed = await item('reply', {
    ...reply.record,
    thread: { ...thread, rkey: 'u' },
    replyTo: { ...reply.record.replyTo, rkey: 'good' },
  })
  const good = await item('good', { ...bad.record, text: 'Fine' })
  crossed.record.replyTo.cid = good.cid.toString()
  for (const [rows, kept, reasons] of [
    [[title, { ...bad, cid: title.cid }, reply], ['t'], ['revision', 'invalid']],
    [[title, await item('bad', { ...bad.record, text: 'x', thread: elsewhere })], ['t'], ['invalid']],
    [[title, { ...bad, valid: false, error: Error('remote text') }], ['t'], ['invalid']],
    [[title, other, good, crossed], ['good', 't', 'u'], ['cross-thread']],
  ]) {
    const result = await read(rows)
    assert.deepEqual(result.snapshot.records.map((r) => r.rkey).sort(), kept)
    assert.equal(result.omitted, rows.length - kept.length)
    assert.equal(result.revisions.size, kept.length)
    assert.deepEqual(result.excluded.map((r) => r.reason), reasons)
    assert(!JSON.stringify(result.excluded).includes('remote text'))
  }
})

test('a false claim about a record never hides the record it names', async () => {
  const good = await item('good', { ...bad.record, text: 'Fine' })
  const claim = await item('claim', {
    ...bad.record,
    text: 'Forged',
    replyTo: { space, repo, collection: messages, rkey: 'good', cid: bad.cid.toString() },
  })
  const result = await read([title, good, claim])
  assert.deepEqual(result.snapshot.records.map((r) => r.rkey), ['good', 't'])
  assert.equal(result.omitted, 1)
})

// Every record in an archive has a CID, including the reserved ones.
async function* archive(rows) {
  for await (const row of rows) yield { cid: title.cid, ...row }
}
function fixture(t) {
  const policy = {
    $type: 'com.atproto.space.policy',
    policy: {
      $type: 'com.atproto.memberspace.policy',
      publishMembers: true,
      publishPolicy: true,
      publicRead: false,
      publicWrite: false,
    },
  }
  const commit = { rev: 'one', data: Buffer.from('verified') }
  const state = {
    agent: { did: repo },
    rows: [{ collection: policy.$type, rkey: 'self', record: policy }, title],
    latest: commit,
    loads: [],
    writes: 0,
    page: () => ({ repos: [writer(repo)] }),
  }
  t.mock.method(SpaceClient, 'openSpace', () => ({
    authorize: async () => {
      if (state.denied) throw Object.assign(Error('Denied'), { error: 'SpaceNotFound' })
      if (state.offline) throw Error('Offline')
    },
    getRepo: async ({ repo: did, signal }) => {
      assert(signal instanceof AbortSignal)
      state.loads.push(did)
      if (state.others?.[did]) return { commit, records: archive(await state.others[did](signal)) }
      return { commit, records: archive(did === repo ? state.rows : []) }
    },
    listWriters: async ({ cursor }) => ({ body: state.page(cursor) }),
    collectionSchema: () => ({ matches: () => true }),
    getLatestCommit: async () => ({ body: { commit: state.latest } }),
    applyWrites: async () => {
      state.writes++
      if (state.writeError) throw state.writeError
    },
  }))
  state.open = (cache) => fromAgent(state.agent, {}).open(space, cache)
  state.api = state.open()
  return state
}
// A roster that is different each time the authority's repository is read.
function changingRoster(s) {
  const rows = [...s.rows]
  s.latest = { ...s.latest, rev: 'two' }
  Object.defineProperty(s, 'rows', {
    get: () => {
      const rkey = 'did:web:member-' + rows.length + '.example'
      const $type = 'com.atproto.memberspace.member'
      rows.push({ collection: $type, rkey, record: { $type, read: true, write: false } })
      return [...rows]
    },
  })
}
function writer(repo, kind = 'repoWrite') {
  return { repo, $type: 'com.atproto.space.defs#' + kind }
}
test('one authority download per refresh, no reuse after change, denial or account switch', async (t) => {
  const s = fixture(t)
  const other = 'did:web:other.example'
  s.page = (cursor) =>
    cursor
      ? { repos: [writer(other, 'repoRemoved')] }
      : { repos: [writer(repo), writer(other)], cursor: 'next' }
  assert.equal((await s.api.snapshot()).snapshot.records.length, 1)
  assert.deepEqual(s.loads, [repo])
  changingRoster(s)
  await assert.rejects(s.api.snapshot(), /changed/)
  // Bounded: one download for the first read, then two for each of eight attempts.
  assert.equal(s.loads.length, 17)
  s.denied = true
  await assert.rejects(s.api.snapshot(), /Denied/)
  s.agent.did = other
  await assert.rejects(s.api.snapshot(), /Account/)
  assert.equal(s.loads.length, 17)
})
test('repeated cursor, invalid roster, and archive failure fail closed, a bad record does not', async (t) => {
  const s = fixture(t)
  const page = s.page
  s.page = () => ({ repos: [], cursor: 'loop' })
  await assert.rejects(s.api.snapshot(), /pagination/)
  s.page = page
  s.rows.push({
    collection: 'com.atproto.memberspace.member',
    rkey: 'did:web:other.example',
    record: { $type: 'com.atproto.memberspace.member', read: 'yes', write: false },
  })
  await assert.rejects(s.api.members(), /member/)
  s.rows.pop()
  s.rows.push(bad)
  assert.equal((await s.api.snapshot()).omitted, 1)
  await s.api.publish(input(), () => true)
  assert.equal(s.writes, 1)
  // The bad one still holds its key, and is never replaced.
  const again = [{ repo, collection: messages, rkey: 'bad', value: bad.record }]
  await assert.rejects(s.api.publish(again, () => true), /duplicate/)
  const rows = s.rows
  Object.defineProperty(s, 'rows', {
    get: async function* () {
      yield* rows
      throw Error('verification failed')
    },
  })
  await assert.rejects(s.api.snapshot(), /verification failed/)
  await assert.rejects(s.api.publish(input(), () => true), /verification failed/)
  assert.equal(s.writes, 1)
})
test('record limit stops an unbounded source', async () => {
  let count = 0
  function* rows() {
    while (true) {
      count++
      yield { collection: 'other' }
    }
  }
  await assert.rejects(read(rows()), /limit/)
  assert.equal(count, 50001)
})

test('a roster or policy change while awaiting approval prevents the write', async (t) => {
  const s = fixture(t)
  await assert.rejects(
    s.api.publish(input(), () => {
      if (s.latest.rev === 'one') changingRoster(s)
      return true
    }),
    (error) => publicationOperation(error) === 'confirm' && /changed/.test(error.message),
  )
  assert.equal(s.writes, 0)

  const p = fixture(t)
  await assert.rejects(
    p.api.publish(input(), () => {
      const [first, ...rest] = p.rows
      const policy = { ...first.record.policy, publicRead: true }
      p.rows = [{ ...first, cid: 'new', record: { ...first.record, policy } }, ...rest]
      p.latest = { ...p.latest, rev: 'two' }
      return true
    }),
    /private project/,
  )
  assert.equal(p.writes, 0)
})

test('the owner’s other writes neither block nor repeat a publication', async (t) => {
  const s = fixture(t)
  let asked = 0
  await s.api.publish([{ repo, collection: threads, rkey: 'new', value: title.record }], () => {
    asked++
    s.rows = [...s.rows, { ...title, rkey: 'another' }]
    s.latest = { rev: 'two', data: Buffer.from('changed') }
    return true
  })
  assert.equal(s.writes, 1)
  assert.equal(asked, 1)
})

test('large history refresh discards deleted records and all previous revisions', async (t) => {
  const s = fixture(t)
  for (let i = 0; i < 2500; i++) s.rows.push({ ...title, rkey: 'thread-' + i })
  const first = await s.api.snapshot()
  assert.equal(first.snapshot.records.length, 2501)
  s.rows.splice(1)
  const next = await s.api.snapshot()
  assert.deepEqual(next.snapshot.records, [])
  assert.equal(next.revisions.size, 0)
})

test('failed record write retains its SDK identity and is not retried', async (t) => {
  const s = fixture(t)
  s.writeError = Object.freeze(Error('private'))
  await assert.rejects(
    s.api.publish([{ repo, collection: threads, rkey: 'new', value: title.record }], () => true),
    (error) => error === s.writeError && publicationOperation(error) === 'applyWrites',
  )
  assert.equal(s.writes, 1)
})

function roster(s, others) {
  s.others = others
  s.page = () => ({ repos: [writer(repo), ...Object.keys(others).map((did) => writer(did))] })
  for (const did of Object.keys(others))
    s.rows.push({
      collection: 'com.atproto.memberspace.member',
      rkey: did,
      record: { $type: 'com.atproto.memberspace.member', read: true, write: true },
    })
}

test('an unreadable or oversized writer is counted and never blocks other writers', async (t) => {
  const s = fixture(t)
  const mine = (did) => async () => [{ ...title, repo: did }]
  roster(s, {
    'did:web:down.example': async () => {
      throw Error('unavailable')
    },
    'did:web:forged.example': async () =>
      (async function* () {
        yield title
        throw Error('records do not match the commit data')
      })(),
    'did:web:huge.example': async () =>
      (function* () {
        for (let i = 0; ; i++) yield { ...title, rkey: 'r' + i }
      })(),
    'did:web:fine.example': mine('did:web:fine.example'),
  })
  const result = await s.api.snapshot()
  assert.deepEqual(
    result.snapshot.records.map((r) => r.repo).sort(),
    ['did:web:fine.example', repo],
  )
  assert.equal(result.unavailable, 3)
  assert.equal(result.omitted, 3)
  const { excluded } = result
  assert.deepEqual(excluded.map((e) => [e.repo.split(/[:.]/)[2], e.reason]).sort(), [
    ['down', 'unavailable'],
    ['forged', 'unavailable'],
    ['huge', 'too-large'],
  ])
  await s.api.publish(input(), () => true)
  assert.equal(s.writes, 1)
})

test('a writer’s own repository must load, whatever the others do', async (t) => {
  const s = fixture(t)
  const me = 'did:web:me.example',
    huge = 'did:web:huge.example'
  const many = (count) => async () =>
    (function* () {
      for (let i = 0; i < count; i++) yield { ...title, rkey: 'r' + i }
    })()
  const others = {
    [huge]: many(0),
    [me]: async () => {
      throw Error('mine is down')
    },
  }
  roster(s, others)
  s.agent.did = me
  s.api = s.open()
  const publish = () => s.api.publish(input(me), () => true)
  assert.equal((await s.api.snapshot()).unavailable, 1)
  await assert.rejects(publish(), /mine is down/)
  assert.equal(s.writes, 0)
  // The larger repository is this account's own, so the other one gives way.
  others[me] = many(30000)
  others[huge] = many(25000)
  assert.equal((await s.api.snapshot()).excluded[0].repo, me)
  let seen
  await s.api.publish(input(me), (_, view) => (seen = view.excluded) && true)
  assert.deepEqual(seen, [{ repo: huge, reason: 'too-large' }])
  assert.equal(s.writes, 1)
  // Filling the Space to its exact limit leaves no room for a new record.
  others[me] = many(1)
  others[huge] = many(50000 - s.rows.length - 1)
  assert.equal((await s.api.snapshot()).omitted, undefined)
  await publish()
  assert.equal(s.writes, 2)
})

test('a writer whose server never answers is counted after its own time limit', async (t) => {
  const s = fixture(t)
  roster(s, {
    'did:web:hung.example': (signal) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      ),
    'did:web:fine.example': async () => [title],
  })
  const timeout = AbortSignal.timeout
  t.mock.method(AbortSignal, 'timeout', (ms) =>
    timeout.call(AbortSignal, ms === 20000 ? 50 : ms),
  )
  const result = await s.api.snapshot()
  assert.equal(result.snapshot.records.length, 2)
  assert.equal(result.unavailable, 1)
  await s.api.publish(input(), () => true)
  assert.equal(s.writes, 1)
})

test('giving up on a busy project reports failure but keeps verified repositories', async (t) => {
  const s = fixture(t)
  const cache = snapshotCache()
  t.after(cache.clear)
  const api = s.open(cache)
  await api.snapshot()
  changingRoster(s)
  await assert.rejects(api.snapshot(), /changed/)
  assert.equal(cache.size, 1)
})

test('kept history needs fresh access and is dropped on denial, clear and expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const s = fixture(t)
  const cache = snapshotCache({ ttl: 1000 })
  const api = s.open(cache)
  const first = await api.snapshot()
  assert.equal(cache.size, 1)
  // A caller cannot change what later readers see.
  first.snapshot.records[0].value.title = 'edited'
  assert.equal((await api.snapshot()).snapshot.records[0].value.title, 'Project')
  // Nothing is returned while offline, but a failure is not a loss of access.
  s.offline = true
  await assert.rejects(api.snapshot(), /Offline/)
  assert.equal(cache.size, 1)
  s.offline = false
  s.denied = true
  await assert.rejects(api.snapshot(), /Denied/)
  assert.equal(cache.size, 0)
  s.denied = false
  await api.snapshot()
  s.agent.did = 'did:web:other.example'
  await assert.rejects(api.snapshot(), /Account/)
  assert.equal(cache.size, 0)
  s.agent.did = repo
  await api.snapshot()
  t.mock.timers.tick(1001)
  assert.equal(cache.size, 0)
  // A read already running when the account disconnects must not be kept.
  const rows = s.rows
  s.rows = (function* () {
    yield* rows
    cache.clear()
  })()
  await api.snapshot()
  assert.equal(cache.size, 0)
})
