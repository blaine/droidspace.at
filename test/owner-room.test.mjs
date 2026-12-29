// The members and the policy of a Space are in the owner's repository, beside what the owner
// shared. If that is too large to read, the Space stops for everyone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cidForLex } from '@atproto/lex-cbor'
import { SpaceClient } from '@atproto/lex-space'
import { bindProject } from '../src/client.mjs'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { failed } from '../src/agent-text.mjs'
import { offerSchema, reportKey, reportSchema } from '../src/apps.mjs'
import { release, releaseSchema } from '../src/catalog.mjs'
import { recordId } from '../src/model.mjs'
import { agreement, collectionsForType, namespace } from '../src/namespace.mjs'
import { fromAgent } from '../src/transport.mjs'
import { collection, everything, issue, limitedSpace, mapping } from './limited.mjs'

const [threads, messages] = collectionsForType(namespace)
const MiB = 1024 * 1024
const owner = 'did:web:owner.example'
const bob = 'did:web:bob.example'
const space = 'at:space/' + owner + '/at.droidspace.project/lab'
const createdAt = '2026-01-01T00:00:00.000Z'
// Bob is new here, so they agree before they share.
const agrees = (world) =>
  world.put(bob, agreement, 'after-removal', {
    ...{ $type: agreement, space, terms: 1, createdAt },
  })
const { schema } = release(space, JSON.stringify(mapping())).lens
const rejected = (code, text) => (error) => {
  assert.equal(exitCode(error), code, explain(error))
  assert.match(explain(error), text)
  return true
}
const full = rejected(2, /Nothing was shared.*owns the Space.*droidspace withdraw list/)
const stuck = rejected(2, /nobody can read this Space.*Only its owner can/i)
const mine = rejected(
  2,
  /nobody can read this Space.*You own it.*members can't be added or removed until/,
)

// A server with the owner's records and bob's. `size` is how large the answer of a
// repository is, because a test can't hold as much as the limits allow.
const cids = new WeakMap()
async function made(collection, rkey, record) {
  if (!cids.has(record)) cids.set(record, await cidForLex(record))
  return { collection, rkey, record, value: record, cid: cids.get(record) }
}
async function server(t, did = owner) {
  const world = limitedSpace(space, owner, [bob])
  const governing = [
    await made('com.atproto.space.policy', 'self', {
      $type: 'com.atproto.space.policy',
      policy: {
        $type: 'com.atproto.memberspace.policy',
        publishMembers: true,
        publishPolicy: true,
        publicRead: false,
        publicWrite: false,
      },
    }),
    await made('com.atproto.memberspace.member', bob, {
      $type: 'com.atproto.memberspace.member',
      read: true,
      write: true,
    }),
  ]
  const state = {
    ...{ world, governing, filling: [], loads: [], listed: [], writes: [], sessions: 0 },
    rev: 1,
    tooLarge: false,
  }
  const rowsOf = async (repo) => [
    ...(repo === owner ? [...state.governing, ...state.filling] : []),
    ...(await Promise.all(
      world.rows
        .filter((row) => row.ref.repo === repo)
        .map((row) => made(row.ref.collection, row.ref.rkey, row.value)),
    )),
  ]
  const commit = () => ({ rev: String(state.rev), data: Buffer.from('v' + state.rev) })
  t.mock.method(SpaceClient, 'openSpace', () => ({
    authorize: async () => {
      state.sessions++
      if (state.denied) throw Object.assign(Error('Denied'), { error: 'SpaceNotFound' })
    },
    getRepo: async ({ repo }) => {
      state.loads.push(repo)
      if (repo === owner && state.tooLarge) {
        const cause = Object.assign(Error('Response too large'), { statusCode: 502 })
        throw Error('fetch failed', { cause })
      }
      const rows = await rowsOf(repo)
      return {
        commit: commit(),
        records: (async function* () {
          yield* rows
        })(),
      }
    },
    getLatestCommit: async () => ({ body: { commit: commit() } }),
    listWriters: async () => ({
      body: {
        repos: [owner, bob].map((repo) => ({
          ...{ repo, $type: 'com.atproto.space.defs#repoWrite' },
        })),
      },
    }),
    listRecords: async ({ repo, collection }) => {
      state.listed.push([repo, collection])
      const rows = (await rowsOf(repo)).filter(
        (row) => !collection || row.collection === collection,
      )
      await state.onList?.(collection)
      return { body: { records: state.change?.(rows) ?? rows } }
    },
    getRecord: async (collection, rkey, { repo }) => {
      const row = (await rowsOf(repo)).find(
        (row) => row.collection === collection && row.rkey === rkey,
      )
      if (state.silent === repo) throw Error('No answer')
      if (!row) throw Object.assign(Error('Gone'), { error: 'RecordNotFound', status: 400 })
      return { body: { cid: row.cid, value: row.record } }
    },
    collectionSchema: () => ({ matches: () => true }),
    applyWrites: async (build) => {
      const sent = build({ create: (value, { rkey }) => ({ rkey, value }) })
      state.writes.push(...sent)
      return {
        body: {
          results: await Promise.all(
            sent.map(async ({ value }) => ({ cid: value && (await cidForLex(value)) })),
          ),
        },
      }
    },
    createRecord: async (value, rkey) => {
      state.writes.push({ rkey, value })
      return { body: { cid: await cidForLex(value) } }
    },
  }))
  const account = fromAgent({ did }, {})
  state.open = () => account.open(space)
  state.run = (args, input, role = 'owner') =>
    dispatch(
      args,
      account,
      { role, space, identifier: did, profile: 'test' },
      { input: async () => input, lenses: async () => [], stateDir: '/nowhere' },
    )
  // Large enough records of an app, without keeping them more than once.
  state.fill = async (count, bytes) => {
    const row = await made(collection, 'x', { $type: collection, text: 'x'.repeat(bytes) })
    state.filling = Array.from({ length: count }, (_, i) => ({ ...row, rkey: 'fill' + i }))
  }
  return state
}
const message = (rkey, text = 'Hello') => ({
  ...{ repo: owner, collection: threads, rkey },
  value: { $type: threads, title: text, createdAt },
})

test('the owner can share up to three quarters of every limit', async (t) => {
  const s = await server(t)
  const share = (rows = [message('new')]) => s.open().publish(rows, () => true)
  // The size of the archive, which readers get in one answer of at most 32 MiB.
  await s.fill(23, MiB)
  await share()
  assert.equal(s.writes.length, 1)
  // One read of the owner's records, as before.
  assert.deepEqual(
    s.loads.filter((repo) => repo === owner),
    [owner],
  )
  await s.fill(24, MiB)
  let asked = 0
  const over = s.open().publish([message('new')], () => ++asked)
  await assert.rejects(over, full)
  assert.equal(asked, 0)
  // What is shared now counts too.
  await s.fill(23, MiB)
  const large = Array.from({ length: 70 }, (_, i) => message('n' + i, 'x'.repeat(16000)))
  await assert.rejects(share(large), full)
  // Many small records reach another limit first.
  await s.fill(37400, 10)
  await share()
  await s.fill(37500, 10)
  await assert.rejects(share(), full)
  // JSON writes some characters longer, but that must not stop anybody early.
  await s.fill(10, MiB)
  const quoted = { $type: collection, text: '"'.repeat(MiB) }
  for (let i = 0; i < 10; i++) s.filling.push(await made(collection, 'q' + i, quoted))
  await share()
  for (let i = 10; i < 20; i++) s.filling.push(await made(collection, 'q' + i, quoted))
  s.filling.splice(0, 10)
  await share()
  assert.equal(s.writes.length, 4)
})

test('what an owner has to be able to do is never refused', async (t) => {
  const s = await server(t)
  const { world } = s
  const lens = await world.lens(owner, mapping())
  const offer = await world.offer(lens, [everything])
  await world.install(offer, everything.id)
  await s.fill(24, MiB)
  const project = s.open()
  const add = (schema, value, ...rest) =>
    project.createAdditional(schema, 'a'.repeat(64), value, () => true, undefined, ...rest)
  const rowOf = (name) => world.rows.find((row) => row.ref.collection.endsWith(name)).value
  await assert.rejects(add(schema, issue()), full)
  await add(releaseSchema, rowOf('lens.release'))
  await add(offerSchema, rowOf('app.release'))
  await project.withdraw(collection, ['fill1'], () => true)
  assert.equal(s.writes.length, 3)
  const installed = await s.run(['apps', 'disconnect', collection], '', 'manager')
  const args = ['apps', 'disconnect', collection, '--approve', installed.approval]
  assert.equal((await s.run(args, '', 'manager')).created, true)
  assert.equal(s.writes.length, 5)

  // Somebody else has no members in their repository, so nothing stops with them.
  await agrees(world)
  const other = fromAgent({ did: bob }, {}).open(space)
  await other.publish([{ ...message('new'), repo: bob }], () => true)
  assert.equal(reportSchema.$type, 'at.droidspace.app.report')
})

test('readers always learn that an app stopped or began to fail', async (t) => {
  const s = await server(t)
  const { world } = s
  const lens = await world.lens(owner, mapping())
  await world.install(await world.offer(lens, [everything]), everything.id)
  const role = 'worker:' + collection
  const { installations } = await s.run(['apps', 'list'], '', role)
  const run = (summary, ...approve) =>
    s.run(
      ['apps', 'report', installations[0].cid, ...approve],
      JSON.stringify(summary),
      role,
    )
  const report = async (summary) => {
    const { approval, value } = await run(summary)
    const { created } = await run(summary, '--approve', approval)
    assert.equal(created, true)
    const { value: sent, rkey } = s.writes.at(-1)
    assert.deepEqual(sent, value)
    await world.put(owner, reportSchema.$type, rkey, value)
  }
  const at = (n) => `2026-01-01T00:00:0${n}.000Z`
  const good = { processed: 1, failed: 0, remaining: 0 }
  const bad = { processed: 0, failed: 2, remaining: 0 }
  await report({ at: at(1), ...good })
  await s.fill(24, MiB)
  await assert.rejects(run({ at: at(2), ...good }), full)
  await report({ at: at(3), ...bad })
  // Readers know that by now. An app that fails for months must not fill the rest.
  await assert.rejects(run({ at: at(4), ...bad }), full)
  await report({ at: at(5), stopped: true })
  // They know that too. Only what takes it back makes the next stop news again.
  await assert.rejects(run({ at: at(6), stopped: true }), full)
  s.filling = []
  await report({ at: at(6), ...good })
  await s.fill(24, MiB)
  await report({ at: at(7), stopped: true })
  await assert.rejects(run({ at: at(8), stopped: true }), full)
})

test('what is there already keeps its ID, and a preview refuses at once', async (t) => {
  const s = await server(t)
  const exchange = { title: 'Costs', prompt: 'How much?', reply: 'See the draft.' }
  const share = ['share', 'a', 'b']
  const input = JSON.stringify(exchange)
  const { approval } = await s.run(share, input)
  const first = await s.run([...share, '--approve', approval], input)
  assert.equal(first.created, true)
  for (const { rkey, value } of s.writes) await s.world.put(owner, value.$type, rkey, value)
  await s.fill(24, MiB)
  const { approval: now } = await s.run(share, input)
  const again = await s.run([...share, '--approve', now], input)
  assert.deepEqual(again, { ...first, created: false })
  await assert.rejects(s.run(['share', 'a', 'c'], input), full)
  const ask = ['ask', first.threadId, bob]
  await assert.rejects(s.run(ask, 'Is it done?'), full)
  // The app's own record is there too, and a new one is not.
  const lens = await s.world.lens(owner, mapping())
  await s.world.install(await s.world.offer(lens, [everything]), everything.id)
  const role = 'worker:' + collection
  const { installations } = await s.run(['apps', 'list'], '', role)
  const capture = ['apps', 'capture', installations[0].cid]
  await assert.rejects(s.run(capture, JSON.stringify(issue()), role), full)
  s.filling = []
  const seen = await s.run(capture, JSON.stringify(issue()), role)
  await s.run([...capture, '--approve', seen.approval], JSON.stringify(issue()), role)
  const { rkey, value } = s.writes.at(-1)
  await s.world.put(owner, collection, rkey, value)
  await s.fill(24, MiB)
  const done = [...capture, '--approve', seen.approval]
  assert.equal((await s.run(done, JSON.stringify(issue()), role)).created, false)
})

test('without a new read, a caller can ask whether there is room', async (t) => {
  const s = await server(t)
  const project = bindProject({ did: owner, open: () => s.open() }, space)
  // Nothing is known before the first read. The write checks it in any case.
  await s.fill(24, MiB)
  project.requireRoom([message('new')])
  await project.members()
  const loads = s.loads.length
  assert.throws(() => project.requireRoom([message('new')]), full)
  assert.equal(s.loads.length, loads)
  await s.fill(1, MiB)
  await project.members()
  project.requireRoom([message('new')])
})

test('the list tells the owner how much has to go before they can share', async (t) => {
  const s = await server(t)
  await s.fill(26, MiB)
  const { noNewShares, tooMuch } = await s.run(['withdraw', 'list'])
  assert.equal(tooMuch, undefined)
  assert(noNewShares.bytes > 2 * MiB && noNewShares.bytes < 2.1 * MiB)
  assert.match(noNewShares.about, /refuses new shares.*members/)
  await s.fill(1, MiB)
  assert.equal((await s.run(['withdraw', 'list'])).noNewShares, undefined)
  const other = await server(t, bob)
  await other.fill(26, MiB)
  assert.equal((await other.run(['withdraw', 'list'], '', 'reader')).noNewShares, undefined)
})

test('everyone else reads why the Space stopped, but only with access', async (t) => {
  const s = await server(t, bob)
  s.tooLarge = true
  for (const args of [
    ['members'],
    ['memory'],
    ['threads'],
    ['withdraw', 'list'],
    ['doctor'],
  ]) {
    const error = await s.run(args, '', 'writer').then(
      () => assert.fail(args[0]),
      (e) => e,
    )
    stuck(error)
    assert(explain(error).includes(owner))
    assert.doesNotMatch(explain(error), /later|MiB|\d{3}/)
    for (const tool of ['evidence', 'memory', 'conversation']) {
      const text = failed(tool, error, tool === 'evidence')
      assert.match(text, /Only its owner can/)
      assert.doesNotMatch(text, /later|Fix the request|membership/)
    }
  }
  const denied = async () => {
    s.denied = true
    const error = await s.run(['members']).catch((e) => e)
    s.denied = false
    return [explain(error), exitCode(error)]
  }
  const answer = await denied()
  s.tooLarge = false
  assert.deepEqual(await denied(), answer)
  // Too many records are the same problem as too many bytes.
  await s.fill(50001, 10)
  await assert.rejects(s.run(['members']), stuck)
})

test('a share that fits beside nothing is refused, but the Space has not stopped', async (t) => {
  // An agreement that goes along counts too. Without it, these two would just fit.
  const first = await server(t, bob)
  await first.fill(49996, 10)
  const two = ['a', 'b'].map((key) => ({ ...message(key), repo: bob }))
  const withAgreement = first.open().publish(two, () => true, { agrees: true })
  await assert.rejects(withAgreement, /Nothing was shared.*Together/)
  assert.deepEqual(first.writes, [])

  const other = await server(t, bob)
  await agrees(other.world)
  // With the policy, the member and the agreement, two records short of what everybody
  // can read.
  await other.fill(49995, 10)
  const rows = ['a', 'b', 'c'].map((key) => ({ ...message(key), repo: bob }))
  const together = rejected(2, /Nothing was shared.*Together.*droidspace withdraw list/)
  await assert.rejects(
    other.open().publish(rows, () => true),
    together,
  )
  await other.open().publish(rows.slice(1), () => true)
  assert.equal(other.writes.length, 2)
  // What is there already can be too much too, and still everybody else can read.
  for (const { repo, collection, rkey, value } of rows)
    await other.world.put(repo, collection, rkey, value)
  const add = other.open().createAdditional(schema, 'k', issue(), () => true)
  await assert.rejects(add, together)
  assert.equal((await other.run(['members'], '', 'reader')).members.length, 2)

  const own = await server(t)
  await own.fill(49996, 10)
  await assert.rejects(
    own.open().publish(
      rows.map((row) => ({ ...row, repo: owner })),
      () => true,
    ),
    full,
  )
})

async function stopped(t) {
  const s = await server(t)
  const lens = await s.world.lens(bob, mapping())
  await s.world.install(await s.world.offer(lens, [everything]), everything.id)
  const version = (n, id = 'A') =>
    issue({ id, title: `Heron ${n}`, updatedAt: `2026-01-0${n}T00:00:00Z` })
  for (const [n, id] of [[1], [2], [3, 'B']])
    await s.world.put(owner, collection, 'v' + n, version(n, id))
  await s.world.put(owner, threads, 't', message('t', 'Costs').value)
  const thread = { space, repo: owner, collection: threads, rkey: 't' }
  const text = { $type: messages, thread, text: 'Mine.', kind: 'note', speaker: 'user' }
  await s.world.put(owner, messages, 'm', { ...text, createdAt })
  s.tooLarge = true
  const id = (name, rkey) => recordId({ space, repo: owner, collection: name, rkey })
  const take = (name, rkey, ...rest) =>
    s.run(['withdraw', id(name, rkey), ...rest], '', 'withdraw:' + name)
  return { s, id, take }
}

test('the owner alone can list and take back when the Space has stopped', async (t) => {
  const { s, id, take } = await stopped(t)
  const { items, tooMuch, incomplete } = await s.run(['withdraw', 'list'])
  assert.deepEqual(
    items.filter((i) => i.collection === collection).map((i) => [i.id, i.versions]),
    [
      [id(collection, 'v2'), 2],
      [id(collection, 'v3'), 1],
    ],
  )
  assert.equal(incomplete, undefined)
  assert.equal(tooMuch, undefined)
  const preview = await take(collection, 'v2')
  assert.deepEqual([preview.title, preview.versions], ['Heron 2', 2])
  assert.deepEqual(
    preview.audience.map((m) => m[0]),
    [bob, owner],
  )
  assert.deepEqual([preview.linked, preview.linkedRecords], ['unknown', undefined])
  assert.match(preview.notice, /can't be seen now whether records by others point to it/)
  assert.match(preview.incomplete.about, /too large/)
  assert.doesNotMatch(JSON.stringify(preview), /[Tt]ry again/)
  const sessions = s.sessions
  await take(collection, 'v2', '--approve', preview.approval).catch(() => {})
  assert.deepEqual(
    s.writes.map((w) => w.rkey),
    ['v1', 'v2'],
  )
  assert(s.sessions > sessions + 1)
  // Its own message can go. The title can't, because nobody sees who else wrote there.
  assert.equal((await take(messages, 'm')).preview, true)
  const title = /can hold messages by other people.*can't be read now/
  await assert.rejects(take(threads, 't'), rejected(2, title))
  assert.equal(s.loads.includes(bob), false)
})

test('the way out keeps the approval and the check of who has access', async (t) => {
  const { s, take } = await stopped(t)
  const { approval } = await take(collection, 'v2')
  const [policy, member] = s.governing
  const stale = rejected(2, /versions or the readers changed/)
  const approve = () => take(collection, 'v2', '--approve', approval)
  await s.fill(0, 1)
  s.governing = [policy]
  s.rev++
  await assert.rejects(approve(), stale)
  // It changes after the last review, just before the write.
  s.governing = [policy, member]
  s.rev++
  let reads = 0
  s.onList = (name) => {
    if (name !== collection || ++reads !== 2) return
    s.onList = undefined
    s.governing = [policy]
    s.rev++
  }
  await assert.rejects(approve(), /Project changed during sync/)
  assert.equal(reads, 2)
  s.governing = [policy, member]
  s.onList = undefined
  // A policy that opens the Space, or none, or words with the CID of others.
  const open = structuredClone({ ...policy.record })
  open.policy.publicRead = true
  s.governing = [await made(policy.collection, 'self', open), member]
  await assert.rejects(approve(), /private project/)
  s.governing = [member]
  await assert.rejects(approve(), /private project/)
  s.governing = [policy, member]
  s.change = (rows) =>
    rows.map((row) =>
      row.rkey === bob ? { ...row, value: { ...row.value, write: false } } : row,
    )
  await assert.rejects(approve(), /can't be right/)
  s.change = undefined
  assert.deepEqual(s.writes, [])
  // Without the mapping, one version could pass for all of them.
  s.silent = bob
  await assert.rejects(take(collection, 'v2'), rejected(1, new RegExp('record by ' + bob)))
  s.silent = undefined
  // What was read for a deletion is no ground for anything else.
  const project = s.open()
  await project.snapshotWithCollections([], () => [], { alone: true })
  const other = project.createAdditional(schema, 'k', issue(), () => true)
  await assert.rejects(other, mine)
  await assert.rejects(
    project.publish([message('n')], () => true),
    mine,
  )
  await assert.rejects(
    project.snapshotWithCollections([], () => []),
    mine,
  )
  assert.deepEqual(s.writes, [])
})

test('a Space that its owner’s reports stopped is brought back by taking back old ones', async (t) => {
  const s = await server(t)
  const report = async (n, installation, change = {}) => {
    const at = new Date(Date.UTC(2026, 0, 1) + n * 300000).toISOString()
    const counts = { processed: 1, failed: 0, remaining: 0 }
    const value = {
      $type: reportSchema.$type,
      space,
      installation,
      at,
      ...counts,
      ...change,
    }
    return made(reportSchema.$type, reportKey(value), value)
  }
  const installation = (await cidForLex({ n: 1 })).toString()
  const rows = Array.from({ length: 50001 }, (_, n) => report(n, installation))
  s.filling = await Promise.all(rows)
  await assert.rejects(s.run(['members']), mine)
  const { items, tooMuch, reports } = await s.run(['withdraw', 'list'])
  assert.deepEqual(items, [])
  assert(tooMuch.records > 0)
  assert.equal(reports.records, 50000)
  assert.match(reports.about, /withdraw:reports.*droidspace withdraw reports/)
  const role = 'withdraw:reports'
  const args = ['withdraw', 'reports']
  const preview = await s.run(args, '', role)
  // A server may allow 5,000 deletes in an hour, and the app needs some of these writes.
  assert.deepEqual([preview.reports, preview.left, preview.keeps], [4000, 46000, 1])
  assert.equal(preview.from, s.filling[0].record.at)
  assert.equal(preview.to, s.filling[3999].record.at)
  assert.match(preview.notice, /the oldest 4000.*an hour/i)
  // This server deletes nothing, and the command doesn't claim that it did.
  const approved = s.run([...args, '--approve', preview.approval], '', role)
  await assert.rejects(approved, rejected(1, /still there.*withdraw reports again/))
  assert.equal(s.writes.length, 4000)
  assert.equal(s.writes[0].rkey, s.filling[0].rkey)
  assert.equal(s.writes[3999].rkey, s.filling[3999].rkey)
  // A few reports are no reason to say anything.
  s.writes.length = 0
  s.filling = s.filling.slice(0, 20)
  assert.equal((await s.run(['withdraw', 'list'])).reports, undefined)
  // Who has access is checked afresh, and is part of the approval.
  const few = await s.run(args, '', role)
  assert.deepEqual([few.reports, 'left' in few], [19, false])
  const { collection: members, record } = s.governing[1]
  const another = 'did:example:newcomer'
  s.governing = [...s.governing, await made(members, another, { ...record, write: false })]
  s.rev++
  const later = s.run([...args, '--approve', few.approval], '', role)
  await assert.rejects(later, rejected(2, /readers changed/))
  assert.deepEqual(s.writes, [])
})
