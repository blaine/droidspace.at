import test from 'node:test'
import assert from 'node:assert/strict'
import { due, turn } from '../src/turns.mjs'
import { createLine } from '../src/line.mjs'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { bindProject } from '../src/client.mjs'
import { createConsole } from '../web/server.mjs'
import { installationKey, nextInstallation } from '../src/catalog.mjs'
import {
  formerWriters,
  incomparable,
  incomplete,
  leftOut,
  outOfReach,
} from '../src/left-out.mjs'
import { appInstallation, installationCollection } from '../src/namespace.mjs'
import { HiddenReturns } from '../src/coming-back.mjs'
import { UsageError } from '../src/refusal.mjs'
import { cidForLex } from '@atproto/lex-cbor'
import { SpaceClient } from '@atproto/lex-space'
import { collections, readProject } from '../src/wire.mjs'
import { cacheKey, snapshotCache } from '../src/cache.mjs'
import { dispatch, exitCode } from '../src/dispatch.mjs'
import { fromAgent, publicationOperation } from '../src/transport.mjs'
import { memoryAndState } from '../src/memory.mjs'
import { historyVault } from '../src/vault.mjs'
import { consent, hiding, listing } from './former-note.mjs'
import { accessOf } from '../web/ui/history.js'
import { whole } from './two-lines.mjs'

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
    [[title, { ...bad, cid: title.cid }, reply], ['reply', 't'], ['invalid']],
    [
      [title, await item('bad', { ...bad.record, text: 'x', thread: elsewhere })],
      ['t'],
      ['invalid'],
    ],
    [[title, { ...bad, valid: false, error: Error('remote text') }], ['t'], ['invalid']],
    [[title, other, good, crossed], ['good', 't', 'u'], ['cross-thread']],
  ]) {
    const result = await read(rows)
    assert.deepEqual(result.snapshot.records.map((r) => r.rkey).sort(), kept)
    assert.equal(result.omitted, rows.length - kept.length)
    assert.equal(result.revisions.size, kept.length)
    assert.deepEqual(
      result.excluded.map((r) => r.reason),
      reasons,
    )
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
  assert.deepEqual(
    result.snapshot.records.map((r) => r.rkey),
    ['claim', 'good', 't'],
  )
  assert.equal(result.omitted, undefined)
  // Nor does it seem to answer that record.
  assert.deepEqual(
    result.gaps.map((g) => [g.from.rkey, g.field]),
    [['claim', 'replyTo']],
  )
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
    // The one that archives have.
    commit,
    loads: [],
    asked: [],
    looks: [],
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
      const commit = state.commit
      if (state.others?.[did])
        return { commit, records: archive(await state.others[did](signal)) }
      return { commit, records: archive(did === repo ? state.rows : []) }
    },
    listWriters: async ({ cursor }) => ({ body: state.page(cursor) }),
    listRecords: async ({ repo: did, limit, cursor = 0, signal }) => {
      state.asked.push(did)
      const found = (await state.others?.[did]?.(signal)) ?? []
      const end = Number(cursor) + limit
      const next = state.paged && end < found.length && { cursor: String(end) }
      return { body: { records: found.slice(Number(cursor), end), ...next } }
    },
    collectionSchema: () => ({ matches: () => true }),
    getLatestCommit: async ({ repo: did, signal }) => {
      state.looks.push(did)
      await state.look?.(did)
      const answer = state.answers?.[did]
      if (answer) {
        state.waiting = (state.waiting ?? 0) + 1
        try {
          await answer(signal)
        } finally {
          state.waiting--
        }
      }
      return { body: { commit: state.latest } }
    },
    applyWrites: async (build) => {
      state.writes++
      const create = (value, { rkey }) => rkey
      if (typeof build === 'function') state.sent = build({ create })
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
  await assert.rejects(
    s.api.publish(again, () => true),
    /duplicate/,
  )
  const rows = s.rows
  Object.defineProperty(s, 'rows', {
    get: async function* () {
      yield* rows
      throw Error('verification failed')
    },
  })
  await assert.rejects(s.api.snapshot(), /verification failed/)
  await assert.rejects(
    s.api.publish(input(), () => true),
    /verification failed/,
  )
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
  await s.api.publish(
    [{ repo, collection: threads, rkey: 'new', value: title.record }],
    () => {
      asked++
      s.rows = [...s.rows, { ...title, rkey: 'another' }]
      s.latest = { rev: 'two', data: Buffer.from('changed') }
      return true
    },
  )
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

// The owner's choice of a mapping, as the records in their repository say it.
async function chosen(digest = 'a'.repeat(64)) {
  const collection = 'org.example.tracker.issue'
  const pin = { collection, publisher: repo, digest, version: 1 }
  const releaseCid = title.cid.toString()
  const value = nextInstallation(space, { ...pin, releaseCid }, null, true)
  const key = installationKey(collection, 1)
  return [await item(key, value), await item(key.slice(0, 64), value)]
}
const choicesIn = (select) =>
  new Set(select([installationCollection]).map((row) => row.value.digest))
function move(s, rows = s.rows) {
  s.rows = rows
  s.latest = { rev: s.latest.rev + '+', data: Buffer.from('changed') }
}

test('a choice that changes during a read is never mixed with the one before', async (t) => {
  const s = fixture(t)
  const [before, after] = ['a', 'b'].map((c) => c.repeat(64))
  const plain = s.rows
  s.rows = [...plain, ...(await chosen(before))]
  const changed = [...plain, ...(await chosen(after))]
  const seen = []
  // Once the records are in, right before the last look.
  s.look = () => {
    s.look = undefined
    move(s, changed)
  }
  await s.api.snapshotWithCollections([], (select) => {
    seen.push(...choicesIn(select))
    return []
  })
  assert.deepEqual(seen, [after])
})

test('a read after a look at the members loads the owner’s archive once', async (t) => {
  const s = fixture(t)
  const bob = 'did:web:bob.example'
  roster(s, { [bob]: async () => [title] })
  const whole = await s.open().snapshotWithCollections([])
  s.loads = []
  s.looks = []
  assert.equal((await s.api.members()).length, 2)
  const { result, members } = await s.api.snapshotWithCollections([])
  assert.deepEqual([result, members], [whole.result, whole.members])
  assert.deepEqual(s.loads, [repo, bob])
  // One in place of the archive, and the usual one at the end.
  assert.deepEqual(s.looks, [repo, repo])
  // It serves one read only.
  await s.api.snapshot()
  assert.deepEqual(s.loads, [repo, bob, repo, bob])
})

test('nothing that changes between the look at the members and the read gets lost', async (t) => {
  const [me, bob, late] = ['me', 'bob', 'late'].map((n) => `did:web:${n}.example`)
  const looked = async () => {
    const s = fixture(t)
    roster(s, { [me]: async () => [], [bob]: async () => [title] })
    s.agent.did = me
    s.api = s.open()
    await s.api.members()
    s.loads = []
    return s
  }
  const without = (s, did) => s.rows.filter((row) => row.rkey !== did)
  const read = (s, discover = () => []) => s.api.snapshotWithCollections([], discover)

  let s = await looked()
  move(s, without(s, me))
  await assert.rejects(read(s), /Project access denied/)
  assert.deepEqual(s.loads, [repo])

  // The Space's server says no, whatever the archive says.
  s = await looked()
  s.denied = true
  await assert.rejects(read(s), /Denied/)
  assert.deepEqual([s.loads, s.looks], [[], []])

  s = await looked()
  s.agent.did = bob
  await assert.rejects(read(s), /Account changed/)
  assert.deepEqual([s.loads, s.looks], [[], []])

  s = await looked()
  const $type = 'com.atproto.memberspace.member'
  const more = {
    collection: $type,
    rkey: late,
    record: { $type, read: true, write: false },
  }
  move(s, [...s.rows, more])
  assert((await read(s)).members.some((member) => member.did === late))

  s = await looked()
  const [first, ...rest] = s.rows
  const policy = { ...first.record.policy, publicRead: true }
  move(s, [{ ...first, record: { ...first.record, policy } }, ...rest])
  await assert.rejects(read(s), /private project/)

  s = await looked()
  move(s, [...s.rows, ...(await chosen())])
  let choices
  await read(s, (select) => (choices = choicesIn(select)) && [])
  assert.equal(choices.size, 1)

  // The same revision with other contents is another commit.
  s = await looked()
  s.latest = { ...s.latest, data: Buffer.from('another') }
  await read(s)
  assert.equal(s.loads[0], repo)

  // Another answer that can't be verified ends the read, and so does none at all.
  s = await looked()
  move(s)
  Object.defineProperty(s, 'rows', {
    get: () => {
      throw Error('verification failed')
    },
  })
  await assert.rejects(read(s), /verification failed/)
  s = await looked()
  s.look = () => {
    throw Error('Offline')
  }
  await assert.rejects(read(s), /Offline/)
})

test('failed record write retains its SDK identity and is not retried', async (t) => {
  const s = fixture(t)
  s.writeError = Object.freeze(Error('private'))
  await assert.rejects(
    s.api.publish(
      [{ repo, collection: threads, rkey: 'new', value: title.record }],
      () => true,
    ),
    (error) => error === s.writeError && publicationOperation(error) === 'applyWrites',
  )
  assert.equal(s.writes, 1)
})

function roster(s, others) {
  s.others = others
  s.page = () => ({
    repos: [writer(repo), ...Object.keys(others).map((did) => writer(did))],
  })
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
  assert.deepEqual(result.snapshot.records.map((r) => r.repo).sort(), [
    'did:web:fine.example',
    repo,
  ])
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

// What a server, or a proxy in front of it, answers after too many requests.
const refusing = (headers = {}) =>
  Object.assign(Error('secret'), { status: 429, headers: new Headers(headers) })

test('a limit that hides another writer is named, with the time to wait', async (t) => {
  const s = fixture(t)
  const fail = (error) => async () => {
    throw error
  }
  roster(s, {
    'did:web:busy.example': fail(refusing({ 'retry-after': '200' })),
    'did:web:vague.example': fail(refusing({ 'retry-after': 'soon' })),
    'did:web:proxied.example': fail(Error('secret', { cause: refusing() })),
    'did:web:down.example': fail(Error('secret')),
    'did:web:fine.example': async () => [title],
  })
  const { snapshot, omitted, unavailable, excluded } = await s.api.snapshot()
  assert(snapshot.records.some((r) => r.repo === 'did:web:fine.example'))
  assert.deepEqual([omitted, unavailable], [4, 4])
  const reason = 'too-many-requests'
  assert.deepEqual(excluded, [
    { repo: 'did:web:busy.example', reason, retryAfter: 200 },
    { repo: 'did:web:vague.example', reason },
    { repo: 'did:web:proxied.example', reason },
    { repo: 'did:web:down.example', reason: 'unavailable' },
  ])
  // It stops nobody else, also if they write.
  await s.api.publish(input(), () => true)
  assert.equal(s.writes, 1)
})

test('a kept form never names an old reason for a missing writer', async (t) => {
  const s = fixture(t)
  const busy = 'did:web:busy.example'
  const failing = (error) => ({
    [busy]: async () => {
      throw error
    },
  })
  roster(s, failing(Error('down')))
  const project = s.open(snapshotCache())
  const [first, again] = [
    await memoryAndState(project, space, []),
    await memoryAndState(project, space, []),
  ]
  assert.equal(again.view.resources, first.view.resources, 'kept')
  // Nobody made a commit, but the server now says why.
  s.others = failing(refusing({ 'retry-after': '200' }))
  const kept = await memoryAndState(project, space, [])
  const fresh = await memoryAndState(s.open(), space, [])
  const told = ({ view, state }) => JSON.stringify([view, state])
  assert.deepEqual(JSON.parse(told(kept)), JSON.parse(told(fresh)))
  assert.match(told(kept), /too-many-requests/)
  assert.doesNotMatch(told(first), /too-many-requests/)
})

test('a limit on the account’s own records ends the command', async (t) => {
  // Without them, an app could take what it shared itself for withdrawn.
  const s = fixture(t)
  const me = 'did:web:me.example'
  const others = {
    [me]: async () => {
      throw refusing({ 'retry-after': '200' })
    },
  }
  roster(s, others)
  s.agent.did = me
  s.api = s.open()
  const outcome = () => s.api.snapshot().then(() => 'read', exitCode)
  assert.equal(await outcome(), 5)
  // Any other failure still leaves them out, and names the account.
  others[me] = async () => {
    throw Error('down')
  }
  assert.deepEqual((await s.api.snapshot()).excluded, [{ repo: me, reason: 'unavailable' }])
  // It comes first, because a list of missing writers can be cut.
  const down = others[me]
  roster(s, { 'did:web:first.example': down, [me]: down })
  assert.equal((await s.api.snapshot()).excluded[0].repo, me)
})

test('the console loads the owner’s archive once, and still sees who was removed meanwhile', async (t) => {
  const s = fixture(t)
  const [me, bob] = ['did:web:me.example', 'did:web:bob.example']
  roster(s, { [me]: async () => [], [bob]: async () => [title] })
  s.agent.did = me
  s.api = s.open()
  const visit = await consoleFor(t, s)
  s.loads = []
  assert.equal((await visit('history', {})).status, 200)
  assert.deepEqual(s.loads.toSorted(), [bob, me, repo])
  for (const [gone, words] of [
    [bob, /^Audience changed/],
    [me, /./],
  ]) {
    // The first look comes after the one at the members.
    s.look = () => {
      s.look = undefined
      s.page = () => ({ repos: [writer(repo), writer(gone === me ? bob : me)] })
      const left = s.rows.filter((row) => row.rkey !== gone)
      move(s, left)
    }
    const { status, data } = await visit('history', {})
    assert(status === 403 || status === 502, String(status))
    assert.match(data.error, words)
    assert.equal(data.items, undefined)
  }
})

// A page that is open, as its reader left it, and what its next check does.
async function openPage(t) {
  const s = fixture(t)
  const [me, bob] = ['did:web:me.example', 'did:web:bob.example']
  roster(s, { [me]: async () => [], [bob]: async () => [title] })
  s.agent.did = me
  s.api = s.open()
  const visit = await consoleFor(t, s)
  const { status, data } = await visit('history', {})
  assert.equal(status, 200)
  const check = async (by = visit) => {
    s.loads = []
    s.looks = []
    return await by('access', {})
  }
  const gone = (did) => s.rows.filter((row) => row.rkey !== did)
  return { s, me, bob, visit, check, gone, members: data.members }
}
const roleOf = (members) => members.map((m) => [m.did, m.read, m.write])

test('an open page checks access again and again without loading the archive', async (t) => {
  const { s, me, bob, visit, check, members } = await openPage(t)
  let asked = 0
  const { openSpace } = SpaceClient
  t.mock.method(SpaceClient, 'openSpace', (...args) => {
    const client = openSpace(...args)
    const { authorize } = client
    return { ...client, authorize: (...args) => (asked++, authorize(...args)) }
  })
  for (let i = 0; i < 3; i++) {
    asked = 0
    const { status, data } = await check()
    assert.deepEqual([status, data.reader, data.members], [200, me, members])
    // Its own credential, and a look at the commit in place of the archive.
    assert.deepEqual([asked, s.loads, s.looks], [1, [], [repo]])
  }
  // Another version of the archive is loaded once.
  move(s, [...s.rows, { ...title, rkey: 'another' }])
  s.commit = s.latest
  assert.deepEqual((await check()).data.members, members)
  assert.deepEqual(s.loads, [repo])
  await check()
  assert.deepEqual(s.loads, [])
  // Whoever reads history or opens a citation gets what they always got.
  const quote = { citation: 'dsc1_' + '0'.repeat(64) }
  for (const [path, body] of [
    ['history', {}],
    ['quote', quote],
  ]) {
    s.loads = []
    assert.equal((await visit(path, body)).status, 200, path)
    assert.deepEqual(s.loads.toSorted(), [bob, me, repo], path)
  }
})

test('whatever changes closes an open page at its next check', async (t) => {
  const late = 'did:web:late.example'
  const $type = 'com.atproto.memberspace.member'
  const failing = (error) => (p) => {
    move(p.s)
    Object.defineProperty(p.s, 'rows', {
      configurable: true,
      get: () => {
        throw Error(error)
      },
    })
  }
  const cases = {
    'a removed reader': (p) => move(p.s, p.gone(p.me)),
    'a refused credential': ({ s }) => (s.denied = true),
    'another account': ({ s }) => (s.agent.did = late),
    'an open policy': ({ s }) => {
      const [first, ...rest] = s.rows
      const policy = { ...first.record.policy, publicRead: true }
      move(s, [{ ...first, record: { ...first.record, policy } }, ...rest])
    },
    'an archive that fails': failing('verification failed'),
    'no answer': ({ s }) => {
      s.look = () => {
        throw Error('Offline')
      }
    },
  }
  for (const [name, change] of Object.entries(cases)) {
    const p = await openPage(t)
    assert.equal((await p.check()).status, 200, name)
    const { rows, latest } = p.s
    change(p)
    const { status, data } = await p.check()
    assert.equal(status, 403, name)
    assert.equal(data.members, undefined, name)
    // Nothing is left of the check before, even if everything is as it was.
    Object.defineProperty(p.s, 'rows', { value: rows, writable: true, configurable: true })
    Object.assign(p.s, { latest, denied: false, look: undefined })
    p.s.agent.did = p.me
    assert.equal((await p.check()).status, 200, name)
    assert.deepEqual(p.s.loads, [repo], name)
  }
  // The page compares the list with the one that it shows.
  const lists = {
    'one more': (p) => [
      ...p.s.rows,
      { collection: $type, rkey: late, record: { $type, read: true, write: false } },
    ],
    'one less': (p) => p.gone(p.bob),
    'another role': (p) =>
      p.s.rows.map((row) =>
        row.rkey === p.bob ? { ...row, record: { ...row.record, write: false } } : row,
      ),
  }
  for (const [name, change] of Object.entries(lists)) {
    const p = await openPage(t)
    move(p.s, change(p))
    const { status, data } = await p.check()
    assert.equal(status, 200, name)
    assert.notDeepEqual(roleOf(data.members), roleOf(p.members), name)
  }
  // The same revision with other contents.
  const p = await openPage(t)
  p.s.rows = p.gone(p.me)
  p.s.latest = { ...p.s.latest, data: Buffer.from('another') }
  assert.equal((await p.check()).status, 403)
})

test('what an open page checked last serves no other session, and ends with its own', async (t) => {
  const { s, me, visit, check } = await openPage(t)
  await check()
  assert.deepEqual(s.loads, [])
  const other = await visit.another()
  await check(other)
  assert.deepEqual(s.loads, [repo])
  await check(other)
  assert.deepEqual(s.loads, [])
  // Somebody else's sign-out changes nothing here.
  assert.equal((await other('logout', {})).status, 200)
  await other.enter()
  await check(other)
  assert.deepEqual(s.loads, [repo])
  await check()
  assert.deepEqual(s.loads, [])
  // Nor does a check that is still on its way bring it back after a sign-out.
  let arrived, go
  s.look = async () => {
    s.look = undefined
    arrived = true
    await new Promise((resolve) => (go = resolve))
  }
  const late = check()
  await until(() => arrived)
  assert.equal((await visit('logout', {})).status, 200)
  go()
  assert.equal((await late).status, 401)
  await visit.enter()
  await check()
  assert.deepEqual(s.loads, [repo])
  // Any request that fails ends it too, and so does a look at the project that fails.
  assert.equal((await visit('quote', { citation: 'none' })).status, 400)
  await check()
  assert.deepEqual(s.loads, [repo])
  s.denied = true
  assert((await visit('state')).data.problem)
  s.denied = false
  await check()
  assert.deepEqual(s.loads, [repo])
  s.later = 60 * 60000
  assert.equal((await check()).status, 401)
  assert.deepEqual([s.loads, s.looks], [[], []])
  assert.equal(s.agent.did, me)
})

test('a session keeps the commit and the members of its last check, and no records', async (t) => {
  const s = fixture(t)
  let kept
  const keep = (last) => (kept = last)
  const members = await s.api.members({ keep })
  assert.deepEqual(kept, { commit: s.latest, members })
  assert(!JSON.stringify(kept).includes('Project'))
  const last = structuredClone(kept)
  s.loads = []
  assert.deepEqual(await s.api.members({ last, keep }), members)
  assert.deepEqual([s.loads, kept], [[], last])
  // The members that it has decide again whether this account may read.
  last.members = members.filter((m) => m.did !== repo)
  await assert.rejects(s.api.members({ last, keep }), /Project access denied/)
})

test('a guest’s page closes when the readers are no longer those they accepted', async (t) => {
  const s = fixture(t)
  const [me, late] = ['did:web:me.example', 'did:web:late.example']
  roster(s, { [me]: async () => [] })
  s.agent.did = me
  const service = 'https://pds.example.org'
  const origin = 'https://console.example.org'
  const finish = async () => ({
    ...{ agent: { did: me }, identifier: me, space, role: 'writer' },
    close: async () => {},
  })
  const app = createConsole({
    ...{ origin, services: [service] },
    oauth: { begin: async () => ({ url: service, finish }) },
    open: async () => ({ did: me, close: async () => {}, open: () => s.open() }),
  })
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  let cookie, csrf
  async function visit(path, body) {
    const req = request({
      ...{ host: '127.0.0.1', port: app.server.address().port, path, agent: false },
      method: body ? 'POST' : 'GET',
      headers: {
        host: new URL(origin).host,
        ...(cookie && { cookie }),
        ...(body && { origin, 'content-type': 'application/json', 'x-csrf-token': csrf }),
      },
    })
    req.end(body && JSON.stringify(body))
    const [res] = await once(req, 'response')
    cookie = res.headers['set-cookie']?.[0].split(';')[0] ?? cookie
    const text = (await res.toArray()).join('')
    const data =
      path.startsWith('/oauth') || path === '/api/history' ? {} : JSON.parse(text)
    csrf = data.csrf ?? csrf
    return { status: res.statusCode, data }
  }
  await visit('/api/state')
  const login = { role: 'writer', target: space, service, intent: 'invitation' }
  assert.equal((await visit('/api/login', login)).status, 200)
  await visit('/oauth/callback?code=test')
  // Not without a review, and nothing is kept from that.
  await visit('/api/state')
  assert.equal((await visit('/api/access', {})).status, 409)
  const accept = async () => {
    const { approval } = (await visit('/api/state')).data
    assert.equal((await visit('/api/accept', { approval })).status, 200)
  }
  await accept()
  assert.equal((await visit('/api/history', {})).status, 200)
  s.loads = []
  assert.equal((await visit('/api/access', {})).status, 200)
  assert.deepEqual(s.loads, [])
  const $type = 'com.atproto.memberspace.member'
  const more = {
    collection: $type,
    rkey: late,
    record: { $type, read: true, write: false },
  }
  move(s, [...s.rows, more])
  assert.equal((await visit('/api/access', {})).status, 409)
  // It takes another review, also while nothing else changes.
  assert.equal((await visit('/api/access', {})).status, 409)
  assert.equal((await visit('/api/state')).data.invitation, 'review')
  await accept()
  assert.equal((await visit('/api/access', {})).status, 200)
})

test('without the writer of a mapping, the read names what needs that mapping', async (t) => {
  const s = fixture(t)
  const [carol, bob] = ['did:web:carol.example', 'did:web:bob.example']
  const limited = async () => {
    throw refusing({ 'retry-after': '200' })
  }
  const others = { [bob]: async () => [title], [carol]: limited }
  roster(s, others)
  const select = async (collection, publisher, enabled = true) => {
    const pin = { collection, publisher, digest: 'a'.repeat(64), version: 1 }
    const releaseCid = title.cid.toString()
    const on = nextInstallation(space, { ...pin, releaseCid }, null, true)
    const rows = [on]
    if (!enabled) {
      const previous = { ...on, cid: (await cidForLex(on)).toString() }
      rows.push(nextInstallation(space, previous, previous, false))
    }
    for (const value of rows)
      s.rows.push(await item(installationKey(collection, value.sequence), value))
    const key = installationKey(collection, 1).slice(0, 64)
    s.rows.push(await item(key, rows.at(-1)))
  }
  await select('org.example.tracker.issue', carol)
  await select('org.example.forum.topic', bob)
  await select('org.example.old.page', carol, false)
  const result = await s.api.snapshot()
  const { about, writers, unmapped } = incomplete(result).incomplete
  assert.deepEqual(writers, [{ repo: carol, reason: 'too-many-requests', retryAfter: 200 }])
  assert.deepEqual(unmapped, ['org.example.tracker.issue'])
  assert.match(
    about,
    /about 4 minutes.* unmapped lists the kinds of records that get their rules for reading from there\. Those can't be read now either, whoever shared them\.$/,
  )
  // Whatever hides the publisher.
  others[carol] = async () => {
    throw Error('down')
  }
  assert.deepEqual((await s.api.snapshot()).unmapped, unmapped)
  others[carol] = async () => []
  others[bob] = limited
  s.rows = s.rows.filter((row) => row.record.collection !== 'org.example.forum.topic')
  const without = await s.api.snapshot()
  assert.equal(without.unmapped, undefined)
  assert.doesNotMatch(incomplete(without).incomplete.about, /mapping/)
  // Nor is it back if they lost write access. That lasts, so it stands with that.
  delete others[carol]
  others[bob] = async () => [title]
  roster(s, others)
  s.page = () => ({ repos: [writer(repo), writer(bob), writer(carol, 'repoRemoved')] })
  const gone = await s.api.snapshot()
  assert.deepEqual([gone.unmapped, gone.omitted], [undefined, undefined])
  assert.deepEqual(gone.former, { total: 1, unmapped, accounts: [carol] })
  s.page = () => ({ repos: [writer(repo), writer(bob), writer(bob + 'x', 'repoRemoved')] })
  assert.equal((await s.api.snapshot()).former.unmapped, undefined)
})

test('an installed app still needs its provider if only the mapping is by somebody else', async (t) => {
  const s = fixture(t)
  const [carol, bob] = ['did:web:carol.example', 'did:web:bob.example']
  const others = { [bob]: async () => [title], [carol]: async () => [] }
  roster(s, others)
  const collection = 'org.example.tracker.issue'
  const [digest, releaseCid] = ['a'.repeat(64), title.cid.toString()]
  const decide = async (value) => {
    for (const key of [
      installationKey(collection, 1),
      installationKey(collection, 1).slice(0, 64),
    ])
      s.rows.push(await item(key, value))
  }
  const pin = { collection, publisher: bob, digest, version: 1, releaseCid }
  await decide(nextInstallation(space, pin, null, true))
  await decide({
    ...{ $type: appInstallation, space, collection, sequence: 1, previous: '' },
    ...{ enabled: true, publisher: carol, offer: { key: digest, cid: releaseCid } },
    ...{ choice: 'everything', lensCid: releaseCid, audience: digest },
  })
  assert.equal((await s.api.snapshot()).former, undefined)
  // Not reachable for now.
  others[carol] = async () => {
    throw Error('down')
  }
  const { incomplete: lacking } = incomplete(await s.api.snapshot())
  assert.deepEqual(lacking.unmapped, [collection])
  // Gone for good.
  delete others[carol]
  roster(s, others)
  s.page = () => ({ repos: [writer(repo), writer(bob), writer(carol, 'repoRemoved')] })
  const { formerWriters: gone } = formerWriters(await s.api.snapshot())
  assert.deepEqual([gone.total, gone.unmapped], [1, [collection]])
  assert.match(gone.about, /tracker\.issue/)
})

test('a writer who was removed leaves a number for readers, and the account for the owner', async (t) => {
  const s = fixture(t)
  const names = ['me', 'bob', 'dan', 'eve'].map((name) => 'did:web:' + name + '.example')
  const [me, bob, dan, eve] = names
  const others = { [me]: async () => [], [bob]: async () => [title] }
  roster(s, others)
  s.agent.did = me
  s.api = s.open(snapshotCache())
  const listed = [writer(repo), writer(bob)]
  const pages = (...rest) => (s.page = () => ({ repos: [...listed, ...rest] }))
  pages()
  assert.equal((await s.api.snapshot()).former, undefined)
  // Dan isn't on the roster at all any more. It isn't kept with what stays the same.
  pages(writer(dan, 'repoRemoved'))
  const one = await s.api.snapshot()
  assert.deepEqual(one.former, { total: 1 })
  // That lasts, so it is nothing to try again for, and stops nothing.
  assert.deepEqual(
    [one.omitted, one.excluded, one.unavailable],
    [undefined, undefined, undefined],
  )
  assert(!JSON.stringify(one).includes(dan))
  assert.deepEqual(s.asked, [me, me])
  pages(writer(dan, 'repoRemoved'), writer(eve, 'repoRemoved'))
  assert.deepEqual((await s.api.snapshot()).former, { total: 2 })
  // Listed again by a later entry.
  pages(writer(dan, 'repoRemoved'), writer(eve, 'repoRemoved'), writer(bob))
  others[dan] = async () => [title]
  roster(s, others)
  pages(writer(dan, 'repoRemoved'), writer(eve, 'repoRemoved'), writer(dan))
  assert.deepEqual((await s.api.snapshot()).former, { total: 1 })
  // Added again, but its records are not back yet.
  pages(writer(dan, 'repoRemoved'))
  assert.deepEqual((await s.api.snapshot()).former, { total: 1 })
  // An account hears about its own records in another way, and only if there are any.
  pages(writer(me, 'repoRemoved'))
  assert.equal((await s.api.snapshot()).former, undefined)
  others[me] = async () => [title]
  const own = await s.api.snapshot()
  assert.deepEqual([own.former, own.excluded[0].reason], [undefined, 'unlisted'])
  // Nor any more once the owner made it a reader. It is told that it is one of them.
  const write = (value) =>
    s.rows.filter((row) => row.rkey === me).forEach((row) => (row.record.write = value))
  write(false)
  assert.deepEqual((await s.api.snapshot()).former, { total: 1, own: true })
  write(true)
  // The console's page gets the same.
  const shown = async () => {
    const visit = await consoleFor(t, s)
    return (await visit('history', {})).data.memory.formerWriters
  }
  others[me] = async () => []
  pages(writer(dan, 'repoRemoved'))
  const told = await shown()
  assert.match(told.about, /^1 account that shared here lost write access/)
  assert(!JSON.stringify(told).includes(dan))
  // The owner decided it, and can see who it was.
  s.agent.did = repo
  s.api = s.open()
  pages(writer(eve, 'repoRemoved'), writer(dan, 'repoRemoved'))
  const { former } = await s.api.snapshot()
  assert.deepEqual(former, { total: 2, accounts: [dan, eve] })
  assert.deepEqual((await shown()).accounts, [dan, eve])
})

// A revision has its time in it.
const revAt = (ms) => {
  let [n, text] = [ms * 1000, '']
  while (text.length < 11) {
    text = '234567abcdefghijklmnopqrstuvwxyz'[n % 32] + text
    n = Math.floor(n / 32)
  }
  return text + '22'
}
test('an account that its Space’s server doesn’t list learns that its records are missing', async (t) => {
  const s = fixture(t)
  const [me, bob] = ['did:web:me.example', 'did:web:bob.example']
  const others = { [me]: async () => [title], [bob]: async () => [title] }
  roster(s, others)
  const { page } = s
  const unlisted = () => ({ repos: [writer(repo), writer(bob)] })
  s.agent.did = me
  s.api = s.open()
  // The only question that this adds, and only if the account isn't listed.
  assert.equal((await s.api.snapshot()).excluded, undefined)
  assert.deepEqual(s.asked, [])
  s.page = unlisted
  const result = await s.api.snapshot()
  assert.deepEqual(result.excluded, [{ repo: me, reason: 'unlisted' }])
  assert.deepEqual([result.omitted, result.unavailable], [1, 1])
  assert.deepEqual(s.asked, [me])
  assert(!result.snapshot.records.some((row) => row.repo === me))
  const { about } = incomplete(result).incomplete
  assert.match(about, /^Everything by this account is missing here/)
  assert.match(about, /doesn't list it as a writer.*new message from this account/)
  // Removed is not listed either.
  s.page = () => ({ repos: [...unlisted().repos, writer(me, 'repoRemoved')] })
  assert.equal((await s.api.snapshot()).excluded[0].reason, 'unlisted')
  // It can still write, which is what gets it listed again, with all of its records. So the
  // person has to know that.
  const own = { ...title, repo: me, rkey: 'mine', value: title.record }
  await assert.rejects(
    s.api.publish([own], () => true),
    HiddenReturns,
  )
  assert.equal(s.writes, 0)
  const { id: returns } = await s.api.returning()
  await s.api.publish([own], () => true, { returns })
  assert.equal(s.writes, 1)
  // The bb plugin shares like this. The first message of an account must not stop the
  // second one, if the Space's server hasn't heard of it yet.
  s.page = unlisted
  await assert.rejects(
    s.api.publish([own], () => true),
    HiddenReturns,
  )
  s.latest = { ...s.latest, rev: revAt(Date.now()) }
  const exchange = {
    threadKey: 'talk',
    turnKey: 'one',
    title: 'T',
    prompt: 'q',
    reply: 'a',
  }
  const project = bindProject(fromAgent(s.agent, {}), space)
  const { created } = await project.append(exchange, () => true)
  assert.deepEqual([created, s.writes], [true, 2])
  assert.deepEqual(s.sent, ['talk', 'one:q', 'one:r'])
  // In a conversation of its own that nobody sees now, the title is already there. Sent
  // again, the server would refuse all of it.
  const more = { ...exchange, threadKey: title.rkey }
  await project.append(more, () => true)
  assert.deepEqual([s.writes, s.sent], [3, ['one:q', 'one:r']])
  // So is what it shared before.
  const said = (rkey, value) => ({ ...title, collection: messages, rkey, record: value })
  const common = { $type: messages, thread: { space, repo: me, collection: threads } }
  common.thread.rkey = title.rkey
  Object.assign(common, { kind: 'exchange', createdAt: title.record.createdAt })
  const asked = said('one:q', { ...common, speaker: 'user', text: 'q' })
  asked.cid = await cidForLex(asked.record)
  const { space: _, ...at } = { ...asked, record: undefined }
  const replyTo = { space, repo: me, collection: messages, rkey: at.rkey }
  replyTo.cid = asked.cid.toString()
  const answer = { ...common, speaker: 'assistant', text: 'a', replyTo }
  const answered = said('one:r', answer)
  answered.cid = await cidForLex(answer)
  others[me] = async () => [title, asked, answered]
  assert.equal((await project.append(more, () => true)).created, false)
  const other = { ...more, reply: 'b' }
  await assert.rejects(
    project.append(other, () => true),
    /already used/,
  )
  assert.equal(s.writes, 3)
  // It may lack nobody else. Waiting brings nothing, so nothing has to ask more often.
  const seen = await project.history()
  assert.deepEqual([seen.omitted, seen.unavailable], [1, undefined])
  // But its own records aren't there, so nobody may say that it shared nothing.
  assert.equal(seen.ownMissing, true)

  // Whoever never wrote, or took everything back, has nothing to miss.
  others[me] = async () => []
  s.page = unlisted
  assert.equal((await s.api.snapshot()).excluded, undefined)
  assert.equal((await project.history()).ownMissing, undefined)
  // Without an answer nobody knows, and an app must not guess.
  others[me] = async () => {
    throw Error('down')
  }
  assert.deepEqual((await s.api.snapshot()).excluded, [{ repo: me, reason: 'unavailable' }])
  assert.equal((await project.history()).ownMissing, true)
  others[me] = async () => {
    throw refusing({ 'retry-after': '200' })
  }
  assert.equal(await s.api.snapshot().catch(exitCode), 5)
  const shown = await s.api.snapshotWithMembers({ partial: true })
  const reason = { reason: 'too-many-requests', retryAfter: 200 }
  assert.deepEqual(shown.result.excluded, [{ repo: me, ...reason }])

  // An account that may only read isn't expected on the list.
  others[me] = async () => [title]
  s.rows.find((row) => row.rkey === me).record.write = false
  s.asked.length = 0
  assert.equal((await s.api.snapshot()).excluded, undefined)
  assert.deepEqual(s.asked, [])
  s.page = page
})

// The console with one account, over the same servers.
async function consoleFor(t, s) {
  const { did } = s.agent
  const account = { did, open: () => s.api }
  const none = { did: 'did:web:none.example' }
  const app = createConsole({
    demo: { alice: account, bob: none, carol: none },
    clock: () => Date.now() + (s.later ?? 0),
  })
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const origin = 'http://127.0.0.1:' + app.server.address().port
  async function browser() {
    let cookie, csrf
    const visit = async (path, body) => {
      const headers = { origin, 'content-type': 'application/json', 'x-csrf-token': csrf }
      const response = await fetch(origin + '/api/' + path, {
        headers: { ...(body && headers), ...(cookie && { cookie }) },
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      })
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
      const raw = await response.text()
      const data = path === 'history' && response.ok ? whole(raw) : JSON.parse(raw)
      csrf = data.csrf ?? csrf
      return { status: response.status, data }
    }
    visit.enter = async () => {
      await visit('state')
      const role = did === repo ? 'owner' : 'writer'
      const target = did === repo ? 'demo' : space
      assert.equal((await visit('login', { service: did, target, role })).status, 200)
      await visit('state')
    }
    await visit.enter()
    return visit
  }
  return Object.assign(await browser(), { another: browser })
}

test('the console shows everyone else if a limit hides the account’s own records', async (t) => {
  const s = fixture(t)
  const me = 'did:web:me.example'
  let wait = '200'
  roster(s, {
    [me]: async () => {
      throw refusing({ 'retry-after': wait })
    },
    'did:web:bob.example': async () => [title],
  })
  s.agent.did = me
  s.api = s.open()
  const visit = await consoleFor(t, s)
  const own = [{ repo: me, reason: 'too-many-requests', retryAfter: 200 }]
  const history = await visit('history', {})
  assert.equal(history.status, 200, history.data.error)
  // The messages, and what the search is made of, both say it.
  for (const part of [history.data, history.data.memory]) {
    assert.deepEqual(part.incomplete.writers, own)
    assert.match(part.incomplete.about, /too many requests.*about 4 minutes/)
    // Nobody asked the person who reads this page.
    assert.doesNotMatch(part.incomplete.about, /Answer now/)
    const shown = part.items ?? part.resources
    assert(shown.some((row) => row.ref.repo === 'did:web:bob.example'))
  }
  // A pasted citation may be of one of those records.
  const { data } = await visit('quote', { citation: 'dsc1_' + '0'.repeat(64) })
  assert.equal(data.found, null)
  assert.deepEqual(data.incomplete.writers, own)
  assert.doesNotMatch(data.incomplete.about, /Answer now/)
  // Their own records are what they wait for, so an hour would be wrong here.
  wait = '86400'
  assert.match((await visit('history', {})).data.incomplete.about, /about 24 hours/)
  // Only for display. A command still ends, because an app could draw conclusions.
  assert.equal(await s.api.snapshot().catch(exitCode), 5)
})

test('the console names a limit that leaves nothing to show, and doesn’t read again', async (t) => {
  const s = fixture(t)
  const visit = await consoleFor(t, s)
  const { page } = s
  const limited = () => {
    throw refusing({ 'retry-after': '200' })
  }
  const named = ({ status, data }, path) => {
    assert.equal(status, 503, path)
    assert.match(data.error, /too many requests.*about 4 minutes/, path)
    assert.doesNotMatch(data.error, /refresh|secret/i, path)
  }
  s.page = limited
  s.loads.length = 0
  named(await visit('history', {}), 'history')
  // For the access check. The read that met the limit needs no other, and there is no second.
  assert.deepEqual(s.loads, [repo])
  named(await visit('sources', { action: 'list', space }), 'sources')
  s.page = page
  // The owner's server is the one that says who has access.
  Object.defineProperty(s, 'rows', { get: limited })
  for (const path of ['access', 'history']) named(await visit(path, {}), path)
  const { data } = await visit('state')
  assert.match(data.problem, /too many requests.*about 4 minutes/)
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

test('a writer who fits is not left out because of one who does not', async (t) => {
  const s = fixture(t)
  const [fits, small, large] = ['fits', 'small', 'large'].map((n) => `did:web:${n}.example`)
  const rows = function* (count) {
    for (let i = 0; i < count; i++) yield { ...title, rkey: 'r' + i }
  }
  let ending, arrived
  const others = {
    [small]: async () => rows(12000),
    [fits]: async () =>
      (async function* () {
        yield* rows(28000)
        arrived()
      })(),
    // Still arriving when the shared room runs out, so the other one is the largest then.
    [large]: async () =>
      (async function* () {
        await waiting
        yield* rows(27000)
        yield* ending()
      })(),
  }
  let waiting
  const read = async (then) => {
    ending = then
    waiting = new Promise((resolve) => (arrived = resolve))
    s.loads.length = 0
    s.api = s.open()
    return (await s.api.snapshot()).excluded
  }
  roster(s, others)
  // It is too large by itself, or can't be verified in the end.
  const endless = function* () {
    for (let i = 27000; ; i++) yield { ...title, rkey: 'r' + i }
  }
  assert.deepEqual(await read(endless), [{ repo: large, reason: 'too-large' }])
  const broken = function* () {
    throw Error('records do not match the commit data')
  }
  assert.deepEqual(await read(broken), [{ repo: large, reason: 'unavailable' }])
  // Together they are too large. Then one of them stays out, and is asked for only once.
  assert.deepEqual(await read(() => []), [{ repo: fits, reason: 'too-large' }])
  assert.equal(s.loads.filter((repo) => repo === fits).length, 1)
})

test('the list tells a large writer if others may miss them instead of the one it lacks', async (t) => {
  const s = fixture(t)
  s.paged = true
  const [mine, theirs, third] = ['mine', 'theirs', 'third'].map(
    (n) => `did:web:${n}.example`,
  )
  const record = { $type: threads, title: 'x'.repeat(1024 * 1024), createdAt }
  const { cid } = await item('r', record)
  const rows = (count) =>
    Array.from({ length: count }, (_, i) => ({
      ...{ collection: threads, rkey: 'r' + i, cid, record, value: record },
    }))
  const alone = Object.assign(Error('Response too large'), { statusCode: 502 })
  const list = async (did, sizes) => {
    roster(s, {})
    let arriving = Object.keys(sizes).filter((repo) => repo !== did).length
    const { promise: arrived, resolve } = Promise.withResolvers()
    const oneLess = () => --arriving || resolve()
    const others = Object.entries(sizes).map(([repo, count]) => [
      repo,
      async () => {
        if (count === Infinity) {
          oneLess()
          throw alone
        }
        // The others have arrived by then, so one of them is the largest.
        if (repo === did) return arrived.then(() => rows(count))
        return (function* () {
          yield* rows(count)
          oneLess()
        })()
      },
    ])
    roster(s, Object.fromEntries(others))
    s.agent = { did }
    const session = { role: 'reader', space, identifier: did, profile: 'test' }
    const account = { did, open: () => s.open() }
    const { together, tooMuch, incomplete } = await dispatch(
      ['withdraw', 'list'],
      account,
      session,
      {},
    )
    const missing = incomplete?.writers.map((w) => [w.repo, w.reason])
    return { together, tooMuch, missing }
  }
  const lacks = [[theirs, 'too-large']]
  // The other one is as large, but it arrives first and is left out.
  const both = await list(mine, { [mine]: 28, [third]: 12, [theirs]: 28 })
  assert.deepEqual([both.missing, both.tooMuch], [lacks, undefined])
  assert.match(both.together, /share more than fits.*may miss this account's.*helps too/)
  // Too small to be left out in place of anyone, in any order.
  const small = await list(mine, { [mine]: 5, [third]: 30, [theirs]: 31 })
  assert.deepEqual([small.missing, small.together], [lacks, undefined])
  // The other one doesn't fit by itself, so nothing by this account is in its way.
  const own = await list(mine, { [mine]: 28, [third]: 12, [theirs]: Infinity })
  assert.deepEqual([own.missing, own.together], [lacks, undefined])
  // Everything fits, and the owner of the Space is never left out.
  const fits = await list(mine, { [mine]: 28, [third]: 5, [theirs]: 28 })
  assert.deepEqual([fits.missing, fits.together], [undefined, undefined])
  s.rows.push(...rows(28))
  const owner = await list(repo, { [third]: 12, [theirs]: 28 })
  assert.deepEqual([owner.missing, owner.together], [lacks, undefined])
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

async function until(ok) {
  for (let i = 0; i < 1000 && !ok(); i++) await new Promise((r) => setTimeout(r, 1))
  assert(ok(), String(ok))
}
test('a writer is never called unreachable because this process was busy', async (t) => {
  const s = fixture(t)
  const hers = { ...title, rkey: 'hers' }
  // Its server answers at once. Somebody else's work here takes longer than its limit.
  roster(s, {
    'did:web:fine.example': async (signal) => {
      const end = performance.now() + 300
      while (performance.now() < end);
      await new Promise((resolve) => setTimeout(resolve, 5))
      signal.throwIfAborted()
      return [hers]
    },
  })
  const timeout = AbortSignal.timeout
  const short = { 20000: 50, 45000: 100 }
  t.mock.method(AbortSignal, 'timeout', (ms) => timeout.call(AbortSignal, short[ms] ?? ms))
  const result = await s.api.snapshot()
  assert.equal(result.unavailable, undefined)
  assert.equal(result.snapshot.records.length, 2)
})

test('a writer is never called unreachable because the read waited in line', async (t) => {
  const s = fixture(t)
  const many = Array.from({ length: 4000 }, (_, i) => ({ ...title, rkey: 'k' + i }))
  roster(s, { 'did:web:fine.example': async () => many })
  const line = createLine({ busy: () => Error('busy'), ordinary: 20, lapse: 5000 })
  let inside, end
  const other = line.run({ person: 'a' }, async () => {
    const from = performance.now()
    while (performance.now() - from < 200) if (due()) await turn()
    inside = true
    await new Promise((resolve) => (end = resolve))
  })
  await until(() => inside)
  const timeout = AbortSignal.timeout
  const short = { 20000: 100, 45000: 100 }
  t.mock.method(AbortSignal, 'timeout', (ms) => timeout.call(AbortSignal, short[ms] ?? ms))
  const read = line.run({ person: 'b' }, () => s.api.snapshot())
  await until(() => line.waiting)
  // This process does nothing at all, and the read has a server's answer to look through.
  await new Promise((resolve) => setTimeout(resolve, 400))
  end()
  await other
  const result = await read
  assert.equal(result.unavailable, undefined)
  assert.equal(result.snapshot.records.length, 4001)
})

test('a read that ends while it checks a writer gives no answer without them', async (t) => {
  const s = fixture(t)
  const many = Array.from({ length: 4000 }, (_, i) => ({ ...title, rkey: 'k' + i }))
  roster(s, { 'did:web:fine.example': async () => many })
  const leaving = new AbortController()
  const line = createLine({ busy: () => Error('busy') })
  let found
  const read = line.run({ person: 'a', signal: leaving.signal }, async () => {
    try {
      found = await s.api.snapshot()
    } catch (error) {
      found = error
    }
  })
  read.catch(() => {})
  await until(() => s.loads.includes('did:web:fine.example'))
  leaving.abort(Error('left'))
  await assert.rejects(read, /left/)
  await until(() => found)
  assert.match(found.message ?? 'an answer', /left/)
})

test('a finished read can ask once more whether its reader still has access', async (t) => {
  const s = fixture(t)
  roster(s, { 'did:web:fine.example': async () => [title] })
  for (const read of [
    () => s.api.snapshotWithMembers(),
    () => s.api.snapshotWithCollections([]),
  ]) {
    const { recheck } = await read()
    const { loads } = s
    s.loads = []
    // The archives aren't read again for that.
    assert.equal(await recheck(), undefined)
    assert.deepEqual(s.loads, [])
    s.loads = loads
    s.denied = true
    await assert.rejects(recheck(), /Denied/)
    s.denied = false
    // The reader is still there, but no longer the same people.
    const { rows, latest } = s
    s.rows = rows.filter((row) => row.rkey !== 'did:web:fine.example')
    s.latest = { ...latest, rev: 'two' }
    await assert.rejects(recheck(), /changed/)
    Object.assign(s, { rows, latest })
  }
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

test(
  'an unlisted account whose own server never answers stops nobody',
  { timeout: 5000 },
  async (t) => {
    const s = fixture(t)
    const [me, bob] = ['did:web:me.example', 'did:web:bob.example']
    const silent = (signal) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      )
    roster(s, { [me]: silent, [bob]: async () => [title] })
    s.page = () => ({ repos: [writer(repo), writer(bob)] })
    s.agent.did = me
    s.api = s.open()
    const { timeout } = AbortSignal
    t.mock.method(AbortSignal, 'timeout', (ms) =>
      timeout.call(AbortSignal, ms === 20000 ? 50 : ms),
    )
    const result = await s.api.snapshot()
    assert.deepEqual(result.excluded, [{ repo: me, reason: 'unavailable' }])
    assert(result.snapshot.records.some((row) => row.repo === bob))
  },
)
test('an error gives the reason for a gap before it says that a record is missing', () => {
  const excluded = [
    { repo: 'did:web:busy.example.org', reason: 'too-many-requests', retryAfter: 240 },
  ]
  const unmapped = ['org.example.tracker.ticket']
  const { message } = outOfReach(new UsageError('Record missing.'), {
    omitted: 1,
    excluded,
    unmapped,
  })
  assert.match(
    message,
    /^Everything by 1 writer is missing here, because a server got too many requests.*In about 4 minutes, .* Otherwise: Record missing\.$/,
  )
  // An error has no list, so it can't point to one.
  assert.doesNotMatch(message, /unmapped/)
  assert.match(message, /1 kind of records gets its rules for reading from there\./)
  const view = { omitted: 1, ...incomplete({ excluded, unmapped }) }
  assert.equal(outOfReach(new UsageError('Record missing.'), view).message, message)
  assert.match(view.incomplete.about, /unmapped lists/)
  const changed = incomparable(new UsageError('Changed.'), { excluded, unmapped })
  assert.doesNotMatch(changed.message, /unmapped/)
})

// A Space whose owner lets readers see what Bob shared before the owner took away Bob's
// access. Ann still writes there. `listed` is what the owner's list has of anybody.
const [ann, bob] = ['ann', 'bob'].map((name) => `did:web:${name}.example`)
async function keeping(t, { listed = {}, active = {}, ...options } = {}) {
  const s = fixture(t)
  const agreed = await consent(space)
  const hers = { ...title, rkey: 'hers' }
  roster(s, { [ann]: async () => [hers], ...active })
  s.members = s.rows
  s.pages = [writer(repo), ...Object.keys(s.others).map((did) => writer(did))]
  s.page = () => ({ repos: s.pages })
  const change = (rows) => {
    move(s, rows)
    s.commit = s.latest
  }
  s.keep = async (did, rows, theirs = [...rows, agreed], note = {}) => {
    s.others[did] = typeof theirs === 'function' ? theirs : async () => theirs
    s.pages.push(writer(did, 'repoRemoved'))
    change([...s.rows, ...(await listing(space, did, [...rows, agreed], note))])
  }
  s.hide = async (did) => change([...s.members, await hiding(space, did)])
  for (const [did, rows] of Object.entries(listed)) await s.keep(did, rows)
  s.agent.did = ann
  s.agreed = agreed
  s.api = s.open(options.cache)
  return { s, agreed, change }
}
const shared = (count, name = 'b') =>
  Array.from({ length: count }, (_, i) => ({ ...title, rkey: name + i }))
const by = (result, did) =>
  result.snapshot.records.filter((r) => r.repo === did).map((r) => r.rkey)
const silent = (signal) =>
  new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
  )

test('readers see what the owner kept of a former writer, and nothing else', async (t) => {
  const { s, agreed, change } = await keeping(t, { listed: { [bob]: shared(3) } })
  const before = roleOf(await s.open().members())
  const all = await s.api.snapshotWithCollections([], () => [])
  assert.deepEqual(by(all.result, bob), ['b0', 'b1', 'b2'])
  assert.deepEqual(all.result.kept, { accounts: [bob], unread: [] })
  assert.deepEqual([all.result.former, all.result.omitted], [undefined, undefined])
  // They aren't members. Every app's approval depends on who is.
  assert.deepEqual([roleOf(all.members), before.length], [before, 2])
  // One edited, one taken back, and one more with an old date.
  const other = { ...title, cid: bad.cid }
  const added = await item('added', { ...title.record, title: 'Later' })
  const app = { ...added, collection: 'org.example.tracker.issue' }
  s.others[bob] = async () => [{ ...other, rkey: 'b0' }, shared(3)[2], added, app, agreed]
  let names
  const { result } = await s.api.snapshotWithCollections([], (select) => {
    names = select([threads, app.collection]).filter(({ ref }) => ref.repo === bob)
    return []
  })
  assert.deepEqual(by(result, bob), ['b2'])
  assert.deepEqual(
    names.map(({ ref }) => ref.rkey),
    ['b2'],
  )
  // Without the agreement, nothing. That is the same as if the owner had kept no list.
  s.others[bob] = async () => shared(3)
  const without = await s.api.snapshot()
  assert.deepEqual([by(without, bob), without.former], [[], { total: 1 }])
  assert.equal(without.kept, undefined)
  // Write access again changes that only after a new write.
  s.others[bob] = async () => [...shared(3), added, agreed]
  const $type = 'com.atproto.memberspace.member'
  change([
    ...s.rows,
    { collection: $type, rkey: bob, record: { $type, read: true, write: true } },
  ])
  assert.deepEqual(by(await s.api.snapshot(), bob), ['b0', 'b1', 'b2'])
  s.pages.push(writer(bob))
  const again = await s.api.snapshot()
  assert.deepEqual([by(again, bob).length, again.kept], [4, undefined])
})

test('without a valid list, nobody asks for a former writer’s records', async (t) => {
  const { s, agreed, change } = await keeping(t)
  const plain = s.rows
  const read = async (rows, api = s.api) => {
    change(rows)
    s.loads = []
    s.looks = []
    const result = await api.snapshot()
    return [s.loads, s.looks, s.asked, result.former, by(result, bob), result.kept]
  }
  s.pages.push(writer(bob, 'repoRemoved'))
  s.others[bob] = async () => [...shared(2), agreed]
  const usual = await read(plain)
  assert.deepEqual(usual, [[repo, ann], [repo], [], { total: 1 }, [], undefined])
  const rows = [...shared(2), agreed]
  const list = await listing(space, bob, rows)
  const [part, note] = list
  for (const [name, notes] of Object.entries({
    hidden: [part, await hiding(space, bob)],
    'no part': [note],
    'no note': [part],
    'another count': await listing(space, bob, rows, { total: 4 }),
    'an unknown field': await listing(space, bob, rows, { until: createdAt }),
    'another Space': await listing(space + '2', bob, rows),
  }))
    assert.deepEqual(await read([...plain, ...notes]), usual, name)
  // Only the owner decides it. Neither Bob nor anybody else who writes can.
  s.others[ann] = async () => list
  s.others[bob] = async () => [...rows, ...list]
  assert.deepEqual((await read(plain)).slice(0, 5), usual.slice(0, 5))
  // Nor does a note about the owner, or about somebody who writes, change anything.
  s.others[ann] = async () => [{ ...title, rkey: 'hers' }]
  const [whole] = [await read(plain), (s.pages = s.pages.slice(0, 2))]
  assert.equal(whole.length, 6)
  const about = [await hiding(space, repo), await hiding(space, ann)]
  change([...plain, ...about])
  const result = await s.api.snapshot()
  assert.deepEqual([by(result, repo), by(result, ann)], [['t'], ['hers']])
  assert.deepEqual([result.former, result.kept], [undefined, undefined])
})

test('nobody waits for a former writer who can’t be read, only for whoever may come back', async (t) => {
  const { s, change } = await keeping(t, { listed: { [bob]: shared(1) } })
  const collection = 'org.example.tracker.issue'
  const pin = { collection, publisher: bob, digest: 'a'.repeat(64), version: 1 }
  const on = nextInstallation(space, { ...pin, releaseCid: bad.cid.toString() }, null, true)
  const key = installationKey(collection, 1)
  change([...s.members, ...s.rows, await item(key, on), await item(key.slice(0, 64), on)])
  const loads = s.others[bob]
  const down = async () => {
    throw Error('down')
  }
  assert.deepEqual((await s.api.snapshot()).kept, { accounts: [bob], unread: [] })
  s.others[bob] = down
  const away = await s.api.snapshot()
  // It is said once, apart from what is missing for now.
  assert.deepEqual(away.kept, { accounts: [], unread: [bob], unmapped: [collection] })
  assert.deepEqual([away.omitted, away.unmapped], [undefined, undefined])
  assert.deepEqual(incomplete(away), {})
  assert.deepEqual(leftOut(away), [])
  // Inside it still says who.
  assert.deepEqual(away.excluded, [{ repo: bob, reason: 'unavailable' }])
  assert.equal(away.unavailable, 1)
  // Somebody else is missing for now too.
  const others = { ...s.others }
  s.others[ann] = down
  s.agent.did = repo
  const both = await s.open().snapshot()
  assert.equal(both.omitted, 1)
  assert.deepEqual(
    incomplete(both).incomplete.writers.map((row) => row.repo),
    [ann],
  )
  Object.assign(s.others, others)

  // The account itself needs the reason and the time.
  const $type = 'com.atproto.memberspace.member'
  const member = (more) => {
    const record = { $type, read: true, ...more }
    change([...s.rows, { collection: $type, rkey: bob, record }])
  }
  member({ write: false })
  s.agent.did = bob
  const own = await s.open().snapshot()
  assert.deepEqual(own.kept, { accounts: [], unread: [bob], own: bob })
  assert.deepEqual([own.omitted, own.unmapped], [1, [collection]])
  assert.equal(incomplete(own).incomplete.writers[0].repo, bob)
  s.agent.did = ann

  // With write access again it can answer, and correct what is here.
  s.rows = s.rows.filter(({ rkey }) => rkey !== bob)
  member({ write: true })
  const back = await s.open().snapshot()
  assert.deepEqual(back.kept, { accounts: [], unread: [bob], writing: [bob] })
  assert.deepEqual([back.omitted, back.unmapped], [1, [collection]])
  s.others[bob] = loads
  const read = await s.open().snapshot()
  assert.deepEqual(read.kept, { accounts: [bob], unread: [], writing: [bob] })
  assert.equal(read.omitted, undefined)
})

test('the owner’s note counts after the server has forgotten the removal', async (t) => {
  const { s } = await keeping(t, { listed: { [bob]: shared(1) } })
  s.pages.pop()
  const shown = await s.api.snapshot()
  assert.deepEqual([by(shown, bob), shown.former], [['b0'], undefined])
  await s.hide(bob)
  s.loads = []
  const hidden = await s.api.snapshot()
  assert.deepEqual([by(hidden, bob), hidden.former], [[], { total: 1 }])
  assert.deepEqual(s.loads, [repo, ann])
})

test('at the limit, former writers give way and nobody else does', async (t) => {
  const [cat, dan] = ['cat', 'dan'].map((name) => `did:web:${name}.example`)
  const active = { [cat]: async () => shared(30000, 'c') }
  const { s, agreed } = await keeping(t, { active })
  const read = async () => {
    s.loads = []
    const view = await s.open().snapshotWithCollections([])
    const { room, result } = view
    const swaps = [5000, 20000].map((records) => view.swappable({ records, bytes: 0 }))
    return { room, swaps, result, loads: s.loads }
  }
  await s.keep(bob, shared(2), [])
  await s.keep(dan, shared(3, 'd'), [])
  const before = await read()
  // Bob filled the repository after the removal, and loses only that place.
  s.others[bob] = async () => [...shared(40000), agreed]
  s.others[dan] = async () => [...shared(3, 'd'), agreed]
  const after = await read()
  assert.deepEqual([after.room, after.swaps], [before.room, before.swaps])
  assert.deepEqual(after.result.excluded, [{ repo: bob, reason: 'too-large' }])
  assert.deepEqual(after.result.kept, { accounts: [dan], unread: [bob] })
  assert.deepEqual([by(after.result, cat).length, by(after.result, dan).length], [30000, 3])
  // An active writer who didn't fit gets no place back, and takes none from them either.
  const eve = 'did:web:eve.example'
  roster(s, { ...s.others, [eve]: async () => shared(29000, 'e') })
  s.pages.push(writer(eve))
  s.page = () => ({ repos: s.pages })
  s.rows = s.rows.filter(({ rkey }) => rkey !== bob && rkey !== dan)
  const crowded = await read()
  assert.deepEqual(crowded.loads.filter((did) => did === eve || did === cat).length, 2)
  assert.deepEqual(crowded.result.kept, { accounts: [dan], unread: [bob] })
  assert.equal(crowded.result.excluded.length, 2)
  // The smallest list first. Whoever had more than is left isn't asked at all.
  const many = shared(25000)
  const next = await keeping(t, { active })
  await next.s.keep(bob, many)
  await next.s.keep(dan, shared(3, 'd'))
  next.s.loads = []
  const { excluded, kept } = await next.s.open().snapshot()
  assert.deepEqual(next.s.loads, [repo, ann, cat, dan])
  assert.deepEqual(excluded, [{ repo: bob, reason: 'too-large' }])
  assert.deepEqual(kept, { accounts: [dan], unread: [bob] })
})

test('a former writer who fits is not left out because of one who does not', async (t) => {
  const { s, agreed } = await keeping(t)
  const dan = 'did:web:dan.example'
  const { promise: waiting, resolve: arrived } = Promise.withResolvers()
  await s.keep(bob, shared(1), async () =>
    (async function* () {
      yield* [...shared(28000), agreed]
      arrived()
    })(),
  )
  // Still arriving when the room runs out, and then it can't be verified.
  await s.keep(dan, shared(1, 'd'), async () =>
    (async function* () {
      await waiting
      yield* shared(27000, 'd')
      throw Error('records do not match the commit data')
    })(),
  )
  const { excluded, kept } = await s.api.snapshot()
  assert.deepEqual(excluded, [{ repo: dan, reason: 'unavailable' }])
  assert.deepEqual(kept, { accounts: [bob], unread: [dan] })
})

test('an older type of Space has no such lists', async (t) => {
  const { s } = await keeping(t, { listed: { [bob]: shared(1) } })
  const older = space.replace('at.droidspace.project', 'app.getbb.project')
  const rows = [...shared(1), await consent(older)]
  s.others[bob] = async () => rows
  s.rows = [...s.members, ...(await listing(older, bob, rows))]
  s.loads = []
  let look
  const api = fromAgent(s.agent, {}).open(older)
  const { former, kept } = await api.snapshot()
  assert.deepEqual([former, kept, s.loads], [{ total: 1 }, undefined, [repo, ann]])
  await api.members({ keep: (seen) => (look = seen) })
  assert.equal(look.notes, undefined)
})

test(
  'a former writer’s silent server costs its own time only, and stops no write',
  { timeout: 20000 },
  async (t) => {
    const dids = Array.from({ length: 9 }, (_, i) => `did:web:gone-${i}.example`)
    const { s } = await keeping(t, { listed: { [bob]: shared(1) } })
    for (const did of dids) await s.keep(did, shared(2), silent)
    const { timeout } = AbortSignal
    let short
    t.mock.method(AbortSignal, 'timeout', (ms) =>
      timeout.call(AbortSignal, short[ms] ?? ms),
    )
    // Once for each of them, then once for all together.
    for (const limits of [{ 10000: 30 }, { 15000: 60 }]) {
      short = limits
      const result = await s.api.snapshot()
      assert.deepEqual([by(result, ann), by(result, bob)], [['hers'], ['b0']])
      assert.deepEqual(result.kept, { accounts: [bob], unread: dids })
      assert.deepEqual([result.unavailable, result.former], [9, undefined])
      assert.deepEqual(result.excluded[0], { repo: dids[0], reason: 'unavailable' })
    }
    short = { 10000: 30 }
    await s.open().publish(input(ann), () => true)
    assert.equal(s.writes, 1)
  },
)

// Before anybody loads records of former writers, a small question shows whose server answers.
// `limits` has other times in milliseconds for the usual ones.
function timed(t, limits) {
  const { timeout } = AbortSignal
  t.mock.method(AbortSignal, 'timeout', (ms) => timeout.call(AbortSignal, limits[ms] ?? ms))
}
const after = (ms, signal) => delay(ms, undefined, { signal })
const gone = (count) => Array.from({ length: count }, (_, i) => `did:web:gone-${i}.example`)

test(
  'former writers whose servers are silent cost three seconds, however many they are',
  { timeout: 20000 },
  async (t) => {
    // Until the event loop has started, a limit lasts longer by the age of the process.
    await delay(1)
    const dids = gone(9)
    const { s } = await keeping(t, { listed: { [bob]: shared(1) } })
    s.answers = {}
    const time = async (read) => {
      const from = performance.now()
      const result = await read()
      return [performance.now() - from, result]
    }
    for (const silents of [dids.slice(0, 1), dids]) {
      for (const did of silents)
        if (!s.answers[did]) {
          await s.keep(did, shared(2), silent)
          s.answers[did] = silent
        }
      s.loads = []
      // A new process, and a share. Nothing is remembered between them.
      const [[read, result], [share]] = await Promise.all([
        time(() => s.open().snapshot()),
        time(() => s.open().publish(input(ann), () => true)),
      ])
      for (const ms of [read, share]) assert(ms > 2900 && ms < 4000, String(ms))
      assert.deepEqual(result.kept, { accounts: [bob], unread: silents })
      assert.deepEqual(result.excluded[0], { repo: dids[0], reason: 'unavailable' })
      assert.equal(result.excluded.length, silents.length)
      assert(!s.loads.some((did) => dids.includes(did)))
      assert.equal(s.waiting, 0)
    }
    assert.equal(s.writes, 2)
  },
)

test('whoever answers in time is shown, and nobody waits longer than that', async (t) => {
  const { s } = await keeping(t, { listed: { [bob]: shared(1) } })
  const read = async () => {
    s.looks = []
    const from = performance.now()
    const { kept, excluded } = await s.open().snapshot()
    assert.equal(s.waiting ?? 0, 0)
    return { ms: performance.now() - from, kept, excluded }
  }
  const shows = { accounts: [bob], unread: [] }
  const lacks = { accounts: [], unread: [bob] }
  // If everybody has answered, the times don't matter.
  timed(t, { 3000: 5000, 250: 5000 })
  const quick = await read()
  assert.deepEqual(quick.kept, shows)
  assert(quick.ms < 2000, String(quick.ms))
  // One small question, and it goes to former writers only.
  assert.deepEqual(s.looks, [bob, repo])
  t.mock.restoreAll()
  const { s: slow } = await keeping(t, { listed: { [bob]: shared(1) } })
  const limits = { 3000: 400, 250: 100 }
  timed(t, limits)
  const answers = async (ms) => {
    slow.answers = { [bob]: (signal) => after(ms, signal) }
    return (await slow.open().snapshot()).kept
  }
  assert.deepEqual(await answers(150), shows)
  assert.deepEqual(await answers(1500), lacks)
  // The active writers take longer, so there is more time, and a little after them.
  slow.others[ann] = async () => (await after(700), [{ ...title, rkey: 'hers' }])
  assert.deepEqual(await answers(600), shows)
  assert.deepEqual(await answers(740), shows)
  assert.deepEqual(await answers(3000), lacks)
  assert.equal(slow.waiting, 0)
})

test('an answer that is no use counts as one, and says why', async (t) => {
  const { s } = await keeping(t, { listed: { [bob]: shared(1) } })
  timed(t, { 3000: 5000, 250: 5000 })
  const refuse = (error) => async () => {
    throw error
  }
  const headers = new Headers({ 'retry-after': '240' })
  const busy = Object.assign(Error('Slow down'), { status: 429, headers })
  for (const [error, why] of [
    [Error('getaddrinfo ENOTFOUND'), { reason: 'unavailable' }],
    [busy, { reason: 'too-many-requests', retryAfter: 240 }],
  ]) {
    s.answers = { [bob]: refuse(error) }
    s.loads = []
    const from = performance.now()
    const { kept, excluded } = await s.open().snapshot()
    assert(performance.now() - from < 2000)
    assert.deepEqual(excluded, [{ repo: bob, ...why }])
    assert.deepEqual(kept, { accounts: [], unread: [bob] })
    assert.deepEqual(s.loads, [repo, ann])
  }
  // The question was fine, and the records are not.
  s.answers = {}
  s.others[bob] = refuse(Error('down'))
  const { kept, excluded } = await s.open().snapshot()
  assert.deepEqual(excluded, [{ repo: bob, reason: 'unavailable' }])
  assert.deepEqual(kept, { accounts: [], unread: [bob] })
})

test('eight at once are asked, those with the least first, and none that can’t fit', async (t) => {
  const { s } = await keeping(t)
  const dids = gone(10)
  for (const [i, did] of dids.entries()) await s.keep(did, shared(12 - i, 'g'))
  await s.keep(bob, shared(50000), [])
  s.answers = Object.fromEntries(dids.map((did) => [did, silent]))
  timed(t, { 3000: 100, 250: 30 })
  s.looks = []
  const { kept, excluded } = await s.api.snapshot()
  // The last look is at the owner's, as always.
  assert.deepEqual(s.looks, [...dids.toReversed().slice(0, 8), repo])
  assert.deepEqual(kept, { accounts: [], unread: [bob, ...dids].sort() })
  const reasons = Object.fromEntries(excluded.map(({ repo, reason }) => [repo, reason]))
  assert.deepEqual([reasons[bob], reasons[dids[9]]], ['too-large', 'unavailable'])
  // As soon as one has answered, the next one gets its turn.
  s.answers = Object.fromEntries(dids.map((did) => [did, (signal) => after(20, signal)]))
  assert.deepEqual((await s.api.snapshot()).kept, { accounts: dids, unread: [bob] })
  assert(!s.looks.includes(bob))
})

test('a read that fails leaves no question open', async (t) => {
  const { s } = await keeping(t, { listed: { [bob]: shared(1) } })
  s.answers = { [bob]: silent }
  s.agent.did = ann
  const { promise: asked, resolve } = Promise.withResolvers()
  s.look = async (did) => did === bob && resolve()
  const refused = Object.assign(Error('Slow down'), { status: 429 })
  // Without the reader's own records, the whole read ends.
  s.others[ann] = async () => {
    await asked
    assert.equal(s.waiting, 1)
    throw refused
  }
  await assert.rejects(s.open().snapshot(), refused)
  await delay(0)
  assert.equal(s.waiting, 0)
})

// Former and active writers of a full Space, all on one server that works on four requests
// at a time. The others wait.
test('questions cost no active writer their place', async (t) => {
  const actives = Array.from({ length: 9 }, (_, i) => `did:web:here-${i}.example`)
  const line = []
  let busy = 0
  async function one(work) {
    if (busy === 4) await new Promise((resolve) => line.push(resolve))
    else busy++
    try {
      return await work()
    } finally {
      if (line.length) line.shift()()
      else busy--
    }
  }
  const active = Object.fromEntries(
    actives.map((did, i) => [did, () => one(async () => shared(5400, 'w' + i))]),
  )
  const { s } = await keeping(t, { active })
  const read = async () => {
    const view = await s.open().snapshotWithCollections([])
    const { room, result } = view
    const swaps = [5000, 20000].map((records) => view.swappable({ records, bytes: 0 }))
    return { room, swaps, result, sizes: actives.map((did) => by(result, did).length) }
  }
  const before = await read()
  assert.deepEqual(
    before.sizes,
    actives.map(() => 5400),
  )
  const dids = gone(12)
  for (const did of dids) await s.keep(did, shared(2), [])
  const { room, swaps } = await read()
  s.answers = Object.fromEntries(
    dids.map((did) => [did, (signal) => one(() => after(5, signal))]),
  )
  for (const did of dids) s.others[did] = () => one(async () => [...shared(2), s.agreed])
  const crowded = await read()
  assert.deepEqual(crowded.sizes, before.sizes)
  assert.deepEqual([crowded.room, crowded.swaps], [room, swaps])
  assert.deepEqual(crowded.result.kept, { accounts: dids.toSorted(), unread: [] })
  assert.equal(crowded.result.excluded, undefined)
})

test('a former writer who still reads gets their own records like everybody else', async (t) => {
  const { s, agreed } = await keeping(t, { listed: { [bob]: shared(2) } })
  const member = {
    ...{ collection: 'com.atproto.memberspace.member', rkey: bob },
    record: { $type: 'com.atproto.memberspace.member', read: true, write: false },
  }
  s.rows.push(member)
  s.agent.did = bob
  s.others[bob] = async () => [...shared(4), agreed]
  const mine = await s.open().snapshot()
  assert.deepEqual([by(mine, bob), mine.former], [['b0', 'b1'], undefined])
  // Too much for one answer is a limit here too, but no reason to end the read.
  s.others[bob] = async () => shared(50001)
  const full = await s.open().snapshot()
  assert.deepEqual(full.excluded, [{ repo: bob, reason: 'too-large' }])
  s.others[bob] = async () => {
    throw Object.assign(Error('Slow down'), { status: 429 })
  }
  const busy = await s.open().snapshot()
  assert.deepEqual(
    busy.excluded.map((row) => [row.repo, row.reason]),
    [[bob, 'too-many-requests']],
  )
  // With write access and no write since, an app must hear that they are missing.
  member.record.write = true
  s.others[bob] = async () => [...shared(2), agreed]
  const { excluded, kept, former } = await s.open().snapshot()
  assert.deepEqual(excluded, [{ repo: bob, reason: 'unlisted' }])
  assert.deepEqual([kept, former], [undefined, undefined])
})

test('a note that changes during a read is never mixed with the one before', async (t) => {
  const { s } = await keeping(t, { listed: { [bob]: shared(1) } })
  // Once the records are in, right before the last look.
  s.look = async (did) => {
    if (did !== repo) return
    s.look = undefined
    await s.hide(bob)
  }
  const result = await s.api.snapshot()
  assert.deepEqual([by(result, bob), result.former], [[], { total: 1 }])
})

test('the copy of a former writer’s records stays, and goes when they are hidden', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'droidspace-former-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const vault = historyVault({
    directory: () => join(root, 'data'),
    keys: () => join(root, 'keys'),
  })
  const key = cacheKey(ann, space)
  const files = () =>
    readdirSync(join(root, 'data'), { recursive: true, withFileTypes: true }).filter((f) =>
      f.isFile(),
    ).length
  let saved = Promise.resolve()
  const watched = { ...vault, save: (...args) => (saved = vault.save(...args)) }
  const cache = snapshotCache({ vault: watched })
  t.after(cache.clear)
  const { s } = await keeping(t, { listed: { [bob]: shared(2) }, cache })
  const read = async () => {
    const result = await s.api.snapshot()
    await saved
    return [by(result, bob).length, files(), cache.get(key).repos.has(bob)]
  }
  assert.deepEqual(await read(), [2, 3, true])
  // A look at the members keeps it too.
  await s.api.members()
  await saved
  assert.deepEqual([files(), cache.get(key).repos.has(bob)], [3, true])
  // Any other note about them ends that at the next look, before anybody reads.
  await s.hide(bob)
  await s.api.members()
  await saved
  assert.deepEqual([files(), cache.get(key).repos.has(bob)], [2, false])
  s.others[bob] = async () => assert.fail('nobody asks')
  assert.deepEqual(await read(), [0, 2, false])
  // And at a read, without such a look before.
  await s.keep(bob, shared(2))
  assert.deepEqual(await read(), [2, 3, true])
  await s.hide(bob)
  assert.deepEqual(await read(), [0, 2, false])
})

test('whoever looks at the members again learns that a note has changed', async (t) => {
  const { s } = await keeping(t)
  const look = async () => {
    let last
    const members = await s.api.members({ keep: (seen) => (last = seen) })
    const { notes } = await s.api.snapshotWithMembers()
    assert.equal(last.notes, notes)
    return [roleOf(members), notes]
  }
  const [members, none] = await look()
  assert.equal(none, undefined)
  await s.keep(bob, shared(1))
  const [same, shown] = await look()
  await s.hide(bob)
  const [still, hidden] = await look()
  assert.deepEqual([same, still], [members, members])
  assert.match(shown, /^[0-9a-f]{64}$/)
  assert.notEqual(shown, hidden)
})

test('the console shows what the owner kept, and an open page closes once it is hidden', async (t) => {
  const { s } = await keeping(t)
  const visit = await consoleFor(t, s)
  const first = (await visit('history', {})).data
  const { data: early } = await visit('access', {})
  assert.deepEqual([first.notes, early.notes], [undefined, undefined])
  await s.keep(bob, shared(1))
  // Somebody else's decision is news for an open page too.
  assert.notEqual(accessOf((await visit('access', {})).data), accessOf(first))
  const { status, data } = await visit('history', {})
  assert.equal(status, 200)
  const [item] = data.items.filter(({ ref }) => ref.repo === bob)
  assert.equal(item.text, title.record.title)
  assert.deepEqual([data.memory.formerWriters, data.kept], [undefined, undefined])
  const quote = async () => visit('quote', { citation: item.citation })
  const check = async () => accessOf((await visit('access', {})).data)
  assert.equal((await quote()).status, 200)
  assert.equal(accessOf((await quote()).data), accessOf(data))
  s.loads = []
  assert.deepEqual([await check(), await check()], [accessOf(data), accessOf(data)])
  assert.deepEqual(s.loads, [])
  const members = roleOf(data.members)
  await s.hide(bob)
  const { data: later } = await visit('access', {})
  assert.deepEqual(roleOf(later.members), members)
  assert.notEqual(accessOf(later), accessOf(data))
  assert.notEqual(accessOf((await quote()).data), accessOf(data))
  // Whoever is neither a writer nor on a list has no place in an answer.
  await s.keep(bob, shared(1))
  const { snapshotWithCollections } = s.api
  // A note that changes after the look at the members belongs to what the page shows.
  s.api = {
    ...s.api,
    async snapshotWithCollections(...args) {
      await s.hide(bob)
      return await snapshotWithCollections(...args)
    },
  }
  const { data: changed } = await visit('history', {})
  assert.equal(accessOf(changed), await check())
  assert.notEqual(accessOf(changed), accessOf(data))
  await s.keep(bob, shared(1))
  s.api = {
    ...s.api,
    async snapshotWithCollections(...args) {
      const found = await snapshotWithCollections(...args)
      delete found.result.kept
      return found
    },
  }
  assert.equal((await visit('history', {})).status, 502)
})

test('nobody reads again soon because a former writer’s server is gone', async (t) => {
  const down = async () => {
    throw Error('down')
  }
  const { s, change } = await keeping(t, { active: { 'did:web:cat.example': down } })
  await s.keep(bob, shared(1), down)
  assert.equal((await s.api.snapshot()).unavailable, 2)
  const project = bindProject({ did: ann, open: () => s.api }, space)
  const { unavailable, omitted, ownMissing } = await project.history()
  // Only keptWriters speaks of Bob.
  assert.deepEqual([unavailable, omitted, ownMissing], [1, 1, undefined])
  s.others['did:web:cat.example'] = async () => []
  assert.equal((await project.history()).unavailable, undefined)
  // With write access again, Bob can answer, and something may be missing until then.
  const $type = 'com.atproto.memberspace.member'
  const record = { $type, read: true, write: true }
  change([...s.rows, { collection: $type, rkey: bob, record }])
  assert.deepEqual((await s.api.snapshot()).kept.writing, [bob])
  assert.equal((await project.history()).unavailable, 1)
})
