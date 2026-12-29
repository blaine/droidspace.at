import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { network } from './network.mjs'
import { collections } from '../src/wire.mjs'
import { connect } from '../src/transport.mjs'

test('production transport requires an authenticated agent', async () => {
  await assert.rejects(connect({ service: 'https://example.test' }), /authenticated agent/)
})

test('append validates paired event times and keeps publication time for older callers', async () => {
  const { bindProject } = await import('../src/client.mjs')
  const { reconstruct } = await import('../src/model.mjs')
  const space = 'at:space/did:web:team.invalid/at.droidspace.project/demo'
  const records = []
  const client = bindProject({
    did: 'did:web:team.invalid',
    open: () => ({
      snapshot: async () => ({ snapshot: { space, records } }),
      publish: async (rows) => {
        // readProject strips the wire CID when building the next snapshot.
        delete rows.at(-1).value.replyTo.cid
        records.push(...rows)
      },
    }),
  }, space)
  const draft = { threadKey: 't', turnKey: 'one', title: 'Test', prompt: 'hi', reply: 'ok' }
  const append = (promptCreatedAt, replyCreatedAt) =>
    client.append({ ...draft, promptCreatedAt, replyCreatedAt }, () => true)
  const year10000 = Date.parse('+010000-01-01T00:00:00.000Z')
  for (const bad of [undefined, null, '1', NaN, Infinity, -1, 1.5, year10000]) {
    await assert.rejects(append(bad, 2), /Invalid exchange timestamps/)
    await assert.rejects(append(1, bad), /Invalid exchange timestamps/)
  }
  await assert.rejects(append(2, 1), /Invalid exchange timestamps/)
  assert.equal(records.length, 0)
  await append(1, 1)
  assert.ok(records.every((r) => r.value.createdAt === '1970-01-01T00:00:00.001Z'))
  const sorted = reconstruct({ space, records: records.toReversed() }).records
  assert.deepEqual(sorted.flatMap((r) => r.value.speaker ?? []), ['user', 'assistant'])
  assert.equal((await append(1, 2)).created, false)
  const before = Date.now()
  await client.append({ ...draft, turnKey: 'two' }, () => true)
  assert.equal(records.length, 5)
  assert.equal(records[3].value.createdAt, records[4].value.createdAt)
  assert.ok(Date.parse(records[3].value.createdAt) >= before)
})

test('three PDSes, two writers, one later reader', { timeout: 30000 }, async (t) => {
  const { alice, bob, carol, close, processAll } = await network()
  t.after(close)
  assert.equal(await alice.resolve('@DSALICE.test'), alice.did)
  const space = await alice.create('reconnect')
  const a = alice.open(space),
    b = bob.open(space),
    c = carol.open(space)
  const row = (who) => ({
    repo: who.did,
    collection: collections[0],
    rkey: 'test',
    value: {
      $type: collections[0],
      title: 'Test',
      createdAt: new Date().toISOString(),
    },
  })
  await processAll()
  assert.deepEqual(await a.members(), [{ did: alice.did, read: true, write: true }])
  await assert.rejects(a.grant(alice.did, 'reader'), /intrinsic/)
  await assert.rejects(a.grant(carol.did, 'owner'), /reader or writer/)
  await assert.rejects(a.publish([row(alice), row(alice)]), /Duplicate/)
  assert.throws(
    () => bob.open(space.replace('at.droidspace.project', 'com.example.other')),
    /canonical/,
  )
  await assert.rejects(
    a.publish([row(alice)], async (members) => {
      assert.deepEqual(members, [{ did: alice.did, read: true, write: true }])
      return false
    }),
    /not approved/,
  )
  assert.deepEqual((await a.snapshot()).snapshot.records, [])
  await a.publish([row(alice)], async (members) => members.length === 1)
  await assert.rejects(b.snapshot(), { error: 'SpaceNotFound' })
  await a.grant(bob.did, 'writer')
  await processAll()
  await b.agree()
  await b.publish([row(bob)])
  await processAll()
  await a.grant(carol.did, 'reader')
  await processAll()
  assert.equal((await c.snapshot()).snapshot.records.length, 2)
  // A read-only participant can mirror Bob's thread even though Alice used
  // the same record key. Only a locally approved label enters bb's timeline.
  const { addMirror, resolveMirrors } = await import('../plugin/mirrors.ts')
  const local = { id: 'reader', projectId: 'garden', archived: false }
  const viewer = { space, did: carol.did }
  const index = new Map()
  const guestRead = await c.snapshotWithMembers()
  assert.deepEqual(guestRead.members, await c.members())
  const before = guestRead.result.snapshot
  await addMirror(
    {
      list: async () => [],
      spawn: async (input) => {
        assert.equal(input.title, 'Shared · Notes')
        assert.equal(input.providerId, 'droidspace-mirror')
        assert.ok(!JSON.stringify(input).includes(bob.did))
        index.set(input.pluginMetadata.mirror, [local])
        return local
      },
    },
    viewer,
    before,
    { projectId: local.projectId, repo: bob.did, rkey: 'test', title: 'Notes' },
    async () => true,
  )
  assert.deepEqual(resolveMirrors(index, viewer, before), [
    { ...local, target: { space, repo: bob.did, collection: collections[0], rkey: 'test' } },
  ])
  assert.deepEqual(resolveMirrors(index, { space, did: alice.did }, before), [])
  const roster = await c.members()
  assert.equal(roster.length, 3)
  assert.deepEqual(
    roster.find((m) => m.did === carol.did),
    { did: carol.did, read: true, write: false },
  )
  await assert.rejects(c.publish([row(carol)]), /Writer access/)
  await assert.rejects(
    b.publish(
      [{ ...row(bob), rkey: 'cancelled' }],
      async (members) => !members.some((member) => member.did === carol.did),
    ),
    /not approved/,
  )
  const message = {
    repo: bob.did,
    collection: collections[1],
    rkey: 'orphan',
    value: {
      $type: collections[1],
      createdAt: new Date().toISOString(),
      text: 'Missing thread',
      speaker: 'user',
      kind: 'exchange',
      thread: { space, repo: alice.did, collection: collections[0], rkey: 'missing' },
    },
  }
  await assert.rejects(b.publish([message]), /record is missing/)
  assert.equal((await c.snapshot()).snapshot.records.length, 2)
  await assert.rejects(c.grant(bob.did, 'reader'), /authority/)
  await assert.rejects(b.publish([row(alice)]), /own repository/)
  await assert.rejects(b.publish([row(bob)]))
  await a.grant(bob.did, 'reader')
  await processAll()
  await assert.rejects(b.publish([row(bob)]), /Writer access/)
  assert.equal((await c.snapshot()).snapshot.records.length, 1)
  assert.deepEqual(resolveMirrors(index, viewer, (await c.snapshot()).snapshot), [])
  await a.remove(carol.did)
  await processAll()
  await assert.rejects(c.snapshot(), { error: 'SpaceNotFound' })
})

test(
  'Spaces require a stronger credential than a PDS app password',
  { timeout: 30000 },
  async (t) => {
    const { TestNetworkNoAppView } = await import('@atproto/dev-env')
    const { PasswordSession } = await import('@atproto/lex-password-session')
    const { randomUUID } = await import('node:crypto')
    const { fromAgent } = await import('../src/transport.mjs')
    const net = await TestNetworkNoAppView.create()
    t.after(() => net.close())
    const account = net.pds.getAgent()
    const handle = 'dsapptest.test'
    await account.createAccount({
      handle,
      password: randomUUID(),
      email: handle + '@example.invalid',
    })
    for (const privileged of [false, true]) {
      const { data } = await account.com.atproto.server.createAppPassword({
        name: 'preview' + privileged,
        privileged,
      })
      const session = await PasswordSession.login({
        service: net.pds.url,
        identifier: handle,
        password: data.password,
      })
      await assert.rejects(fromAgent(session, {}).create('lab'), /Bad token scope/)
    }
  },
)

test(
  'same owner and key in two namespaces keep distinct validated histories',
  { timeout: 30000 },
  async (t) => {
    const { TestNetworkNoAppView } = await import('@atproto/dev-env')
    const { PasswordSession } = await import('@atproto/lex-password-session')
    const { SpaceClient, memberspace } = await import('@atproto/lex-space')
    const { createDidResolver } = await import('@atproto-labs/did-resolver')
    const { randomUUID } = await import('node:crypto')
    const { fromAgent } = await import('../src/transport.mjs')
    const { projectFor } = await import('../src/wire.mjs')
    const { bindProject } = await import('../src/client.mjs')
    const net = await TestNetworkNoAppView.create()
    t.after(() => net.close())
    const handle = 'dsmigration.test',
      password = randomUUID()
    await net.pds
      .getAgent()
      .createAccount({ handle, password, email: handle + '@example.invalid' })
    const agent = await PasswordSession.login({
      service: net.pds.url,
      identifier: handle,
      password,
    })
    const options = { didResolver: createDidResolver({ plcDirectoryUrl: net.plc.url }) }
    const account = fromAgent(agent, options)
    const legacy = (
      await SpaceClient.createSpace(
        agent,
        projectFor('app.getbb.project'),
        {
          skey: 'demo',
          policy: memberspace.policy.$build({
            publicRead: false,
            publicWrite: false,
            publishMembers: true,
            publishPolicy: true,
          }),
        },
        options,
      )
    ).uri.toString()
    const current = await account.create('demo')
    assert.equal(current, legacy.replace('app.getbb.project', 'at.droidspace.project'))
    for (const space of [legacy, current]) {
      const client = bindProject(account, space)
      const type = space.split('/')[2]
      await client.append(
        {
          threadKey: 't', turnKey: 'one', title: type, prompt: 'test', reply: 'ok',
          promptCreatedAt: Date.parse('2026-01-01T01:02:03.004Z'),
          replyCreatedAt: Date.parse('2026-01-01T01:04:05.006Z'),
        },
        async () => true,
      )
      const { records } = await client.history()
      assert.equal(records.length, 3)
      assert.ok(
        records.every(
          (r) => r.collection.startsWith(type + '.') && r.value.$type === r.collection,
        ),
      )
      assert.equal(records.find((r) => r.value.title).value.title, type)
      for (const { rkey, value } of records)
        assert.equal(value.createdAt, rkey === 'one:r'
          ? '2026-01-01T01:04:05.006Z'
          : '2026-01-01T01:02:03.004Z')
      const other = space === legacy ? current : legacy
      await assert.rejects(account.open(other).publish(records), /Publish only project/)
    }
  },
)

test('an unlisted writer can have a committed thread missing from history', async (t) => {
  const { SpaceClient } = await import('@atproto/lex-space')
  const { bindProject } = await import('../src/client.mjs')
  const { alice, bob, close, processAll } = await network()
  t.after(close)
  const space = await alice.create('discovery')
  await processAll()
  await alice.open(space).grant(bob.did, 'writer')
  await processAll()
  await bob.open(space).agree()
  const api = bindProject(bob, space)
  const draft = { threadKey: 'test', turnKey: 'first', title: 'Test', prompt: 'hi', reply: 'hello' }
  await api.append(draft, () => true)
  await processAll()
  const original = SpaceClient.prototype.listWriters
  const mock = t.mock.method(SpaceClient.prototype, 'listWriters', async function (opts) {
    const { body } = await original.call(this, opts)
    return { body: { ...body, repos: body.repos.filter((r) => r.repo !== bob.did) } }
  })
  const probe = { threadKey: 'test', turnKeys: ['first', 'second'] }
  const history = await api.history(probe)
  assert.deepEqual(history.records, [])
  assert.deepEqual(history.discovery, {
    listed: false, readable: true, threadFound: true, pairs: [true, false],
  })
  // The next exchange still continues it, and doesn't send its title again.
  const second = { ...draft, turnKey: 'second' }
  assert.equal((await api.append(second, () => true)).created, true)
  assert.equal((await api.append(second, () => true)).created, false)
  mock.mock.restore()
  assert.equal((await api.history(probe)).discovery.listed, true)
  const { records } = await api.history()
  assert.equal(records.length, 5)
  assert.equal(records.filter((r) => r.collection.endsWith('.thread')).length, 1)
})
