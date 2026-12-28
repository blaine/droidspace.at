import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { bindProject } from '../src/client.mjs'
import { createConsole } from '../web/server.mjs'
import { installationKey, nextInstallation } from '../src/catalog.mjs'
import { formerWriters, incomparable, incomplete, outOfReach } from '../src/left-out.mjs'
import { appInstallation } from '../src/namespace.mjs'
import { UsageError } from '../src/refusal.mjs'
import { cidForLex } from '@atproto/lex-cbor'
import { SpaceClient } from '@atproto/lex-space'
import { collections, readProject } from '../src/wire.mjs'
import { snapshotCache } from '../src/cache.mjs'
import { dispatch, exitCode } from '../src/dispatch.mjs'
import { fromAgent, publicationOperation } from '../src/transport.mjs'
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
    loads: [],
    asked: [],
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
    getLatestCommit: async () => ({ body: { commit: state.latest } }),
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
  // It can still write, which is what gets it listed again.
  const own = { ...title, repo: me, rkey: 'mine', value: title.record }
  await s.api.publish([own], () => true)
  assert.equal(s.writes, 1)
  // The bb plugin shares like this. The first message of an account must not stop the
  // second one, if the Space's server hasn't heard of it yet.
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

  // Whoever never wrote, or took everything back, has nothing to miss.
  others[me] = async () => []
  s.page = unlisted
  assert.equal((await s.api.snapshot()).excluded, undefined)
  // Without an answer nobody knows, and an app must not guess.
  others[me] = async () => {
    throw Error('down')
  }
  assert.deepEqual((await s.api.snapshot()).excluded, [{ repo: me, reason: 'unavailable' }])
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
  const app = createConsole({ demo: { alice: account, bob: none, carol: none } })
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const origin = 'http://127.0.0.1:' + app.server.address().port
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
  await visit('state')
  const role = did === repo ? 'owner' : 'writer'
  const target = did === repo ? 'demo' : space
  assert.equal((await visit('login', { service: did, target, role })).status, 200)
  await visit('state')
  return visit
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
  // One for the access check, and one for the read that met the limit.
  assert.deepEqual(s.loads, [repo, repo])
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
    const others = Object.entries(sizes).map(([repo, count]) => [
      repo,
      async () => {
        if (count === Infinity) throw alone
        // The others have arrived by then, so one of them is the largest.
        if (repo === did) await new Promise(setImmediate)
        return rows(count)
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
