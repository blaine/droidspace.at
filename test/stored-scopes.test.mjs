// A sign-in keeps the scope that it was granted. The scope is part of the client's ID, and a
// server renews a sign-in only for the same client. If that fails, the sign-in is gone.
import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { SpaceClient } from '@atproto/lex-space'
import { buildAtprotoLoopbackClientMetadata } from '@atproto/oauth-client-node'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { agreement, agreementKey, formerList, formerNote } from '../src/former.mjs'
import { pairMetadata } from '../src/pair-metadata.mjs'
import {
  login,
  loginTarget,
  logout,
  oauthClient,
  profileFile,
  profileTarget,
  restore,
} from '../src/profile.mjs'
import { beginRemote } from '../src/remote.mjs'
import { fromAgent } from '../src/transport.mjs'
import { project } from '../src/wire.mjs'
import { createOAuth } from '../web/oauth.mjs'
import { createPairing } from '../web/pair.mjs'
import { consent } from './consent.mjs'
import { consent as agreeing, hiding } from './former-note.mjs'

const now = 'at:space/did:web:owner.example/at.droidspace.project/lab'
const old = 'at:space/did:web:owner.example/app.getbb.project/lab'
const origin = 'https://console.example.org'
const redirect = 'http://127.0.0.1:4000/callback'
// What each role was granted before profiles stored it. Never change these: they are parts of
// the client IDs of sign-ins that people have.
const [ours, earlier, self, earlierSelf] = [
  'atproto space:at.droidspace.project?authority=did%3Aweb%3Aowner.example&skey=lab&',
  'atproto space:app.getbb.project?authority=did%3Aweb%3Aowner.example&skey=lab&',
  'atproto space:at.droidspace.project?authority=self&skey=lab&',
  'atproto space:app.getbb.project?authority=self&skey=lab&',
]
const native =
  'collection=at.droidspace.project.thread&collection=at.droidspace.project.message&collection=at.droidspace.project.gitLink&'
const preview =
  'collection=app.getbb.project.thread&collection=app.getbb.project.message&collection=app.getbb.project.gitLink&'
const owning = 'action=read&action=create&manage=create&manage=update'
const before = [
  ['owner', 'lab', self + native + owning],
  ['owner', now, self + native + owning],
  ['owner', old, earlierSelf + preview + owning],
  ['reader', now, ours + native + 'action=read'],
  ['reader', old, earlier + preview + 'action=read'],
  ['writer', now, ours + native + 'action=read&action=create'],
  ['writer', old, earlier + preview + 'action=read&action=create'],
  ...Object.entries({
    handoff: 'collection=at.droidspace.project.message&action=read&action=create',
    linear: 'collection=at.droidspace.source.linear&action=read&action=create',
    notion: 'collection=at.droidspace.source.notion&action=read&action=create',
    slack: 'collection=at.droidspace.source.slack&action=read&action=create',
    publisher: 'collection=at.droidspace.lens.release&action=read&action=create',
    provider:
      'collection=at.droidspace.lens.release&action=read&collection=at.droidspace.app.release&action=create',
    curator:
      'collection=at.droidspace.lens.installation&action=read&action=create&action=update',
    manager:
      'collection=at.droidspace.lens.installation&action=read&collection=at.droidspace.app.installation&action=create&action=update',
    'source:org.example.tracker.issue':
      'collection=org.example.tracker.issue&action=read&action=create',
    'worker:org.example.tracker.issue':
      'collection=org.example.tracker.issue&action=read&collection=at.droidspace.app.report&action=create',
    'withdraw:org.example.tracker.issue':
      'collection=org.example.tracker.issue&action=read&action=delete',
    'withdraw:at.droidspace.project.message':
      'collection=at.droidspace.project.message&action=read&action=delete',
    'withdraw:reports': 'collection=at.droidspace.app.report&action=read&action=delete',
  }).map(([role, rest]) => [role, now, ours + rest]),
]
const agreed = 'collection=at.droidspace.project.agreement&'
const writing = ours + native + agreed + 'action=read&action=create'
// The owner's second permission. In one with the first, updating would hold for messages too.
const keeping =
  ' space:at.droidspace.project?authority=self&skey=lab&collection=at.droidspace.project.former&collection=at.droidspace.project.formerList&action=create&action=update'
const memory = () => {
  const sessions = new Map()
  return {
    get: async (did) => sessions.get(did),
    set: async (did, session) => void sessions.set(did, session),
    del: async (did) => void sessions.delete(did),
  }
}
const alone = async (_, run) => run()
const clientOf = (config) => oauthClient(config, memory(), alone).clientMetadata
const known = (scope) =>
  buildAtprotoLoopbackClientMetadata({ scope, redirect_uris: [redirect] })

test('a sign-in from before keeps its scope and its client ID, letter by letter', () => {
  for (const [role, target, scope] of before) {
    const found = clientOf({ role, target, redirect })
    assert.equal(found.scope, scope, role)
    assert.equal(found.client_id, known(scope).client_id, role)
  }
  // Older owner profiles have a bare name with the URI of a preview Space.
  const did = 'did:web:owner.example'
  const { scope } = clientOf({ role: 'owner', target: 'lab', did, space: old, redirect })
  assert.equal(scope, earlierSelf + preview + owning)
})

test('in a Space of today, writers can also agree, and owners can keep what stays readable', () => {
  for (const [role, target, scope] of before) {
    const today = target !== old
    assert.equal(
      profileTarget(target, role).scope,
      role === 'writer' && today
        ? writing
        : role === 'owner' && today
          ? scope + keeping
          : scope,
      role,
    )
    // bb and the console take this one. bb removes nobody, so an owner's stays as it is.
    if (role === 'owner') assert.equal(loginTarget(target, role).scope, scope)
  }
  // Two roles only agree, and only take that back.
  const only = (action) => ours + agreed + 'action=read&action=' + action
  assert.equal(profileTarget(now, 'agreement').scope, only('create'))
  assert.equal(profileTarget(now, 'withdraw:agreement').scope, only('delete'))
  for (const role of ['agreement', 'withdraw:agreement'])
    assert.throws(() => profileTarget(old, role), /Droidspace Space/)
  // No program can get it under another name.
  for (const purpose of ['source', 'worker', 'withdraw'])
    assert.throws(() => profileTarget(now, purpose + ':' + agreement), /Invalid source/)
  // A sign-in uses what it stored.
  const stored = clientOf({ role: 'writer', target: now, redirect, scope: writing })
  assert.equal(stored.client_id, known(writing).client_id)
})

test('the console names both scopes of a writer, and asks for no more itself', () => {
  const scopes = (role, space) => pairMetadata(origin, space, role).scope
  // A server compares each part of what bb asks for with these.
  const both = [...before[5][2].split(' '), writing.split(' ')[1]]
  assert.deepEqual(scopes('writer', now).split(' '), both)
  for (const at of [3, 4, 6, 1]) {
    const [role, target, scope] = before[at]
    assert.equal(scopes(role, target), scope)
  }
  const { metadata } = createOAuth(origin)
  const own = (role, target, ...more) => {
    const id = Buffer.from(JSON.stringify([target, role, ...more])).toString('base64url')
    return metadata(new URL(origin + '/oauth/client/' + id + '.json'))?.scope
  }
  const reserved =
    'action=read&collection=com.atproto.space.policy&collection=com.atproto.memberspace.member'
  for (const [role, target, scope] of [
    ['reader', now, ours + reserved],
    ['writer', now, ours + reserved],
    ['writer', old, earlier + reserved],
    ['owner', now, self + 'manage=create&manage=update&' + reserved],
    ['owner', old, earlierSelf + 'manage=create&manage=update&' + reserved],
  ])
    assert.equal(own(role, target), scope, role)
  // Servers keep what an address answered. So an owner's new permission has a new one, and
  // the old one goes on answering as before.
  assert.equal(
    own('owner', now, 2),
    self + 'manage=create&manage=update&' + reserved + keeping,
  )
  for (const [role, target, ...more] of [
    ['owner', old, 2],
    ['owner', now, 1],
    ['owner', now, '2'],
    ['owner', now, 2, 2],
    ['reader', now, 2],
    ['writer', now, 2],
    ['agreement', now, 2],
    ['directory', 'self', 2],
  ])
    assert.equal(own(role, target, ...more), undefined, JSON.stringify([role, ...more]))
})

test('a sign-in for the agreement does nothing else', async () => {
  const session = { role: 'agreement', space: now, identifier: 'did:web:ann.example' }
  const account = {
    did: session.identifier,
    open: () => assert.fail('nothing is read'),
  }
  const options = { lenses: async () => [], input: async () => '' }
  const commands =
    'share threads memory search quote open brief handoff decision why archive'
  for (const args of [
    ...commands.split(' ').map((op) => [op]),
    ...[
      ['apps', 'list'],
      ['catalog', 'list'],
      ['withdraw', 'list'],
      ['linear', 'list'],
      ['members', 'extra'],
      ['conversation', 'a', '--names'],
    ],
  ])
    await assert.rejects(dispatch(args, account, session, options), (error) => {
      assert.equal(exitCode(error), 2)
      assert.match(explain(error), /only for your agreement/, args[0])
      return true
    })
  assert.equal((await dispatch(['whoami'], account, session, options)).space, now)
})

test('sign-ins from before and after survive a renewal', { timeout: 90000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'droidspace-scopes-'))
  const { HOME } = process.env
  process.env.HOME = home
  t.after(() => {
    process.env.HOME = HOME
    rmSync(home, { recursive: true, force: true })
  })
  const net = await TestNetworkNoAppView.create({ extraPdses: 1 })
  t.after(() => net.close())
  const opts = { plcDirectoryUrl: net.plc.url, allowHttp: true }
  const didResolver = createDidResolver(opts)
  const [pds] = net.extraPdses
  const person = async (server, handle) => {
    const password = randomUUID()
    const email = handle + '@example.invalid'
    const { data } = await server
      .getAgent()
      .com.atproto.server.createAccount({ handle, password, email })
    return { did: data.did, handle, password, service: server.url }
  }
  const [alice, bob] = [
    await person(net.pds, 'scalice.test'),
    await person(pds, 'scbob.test2'),
  ]
  const answer = async ({ handle, password }, href, scope) => {
    const reply = await consent(new URL(href), handle, password, scope)
    const params = new URLSearchParams()
    for (const name of ['code', 'iss', 'state'])
      params.set(name, reply.searchParams.get(name))
    return params
  }
  const enroll = (by, profile, target, role) =>
    login(
      { profile, target, role, service: by.service },
      async (href, host, scope) =>
        fetch(`http://${host}/callback?${await answer(by, href, scope)}`),
      opts,
    )
  await enroll(alice, 'owner', 'lab', 'owner')
  const owner = fromAgent((await restore('owner', opts)).agent, { didResolver })
  const space = await owner.create('lab')
  await owner.open(space).grant(bob.did, 'writer')
  await net.processAll()

  const load = (profile) => JSON.parse(readFileSync(profileFile(profile), 'utf8'))
  const save = (profile, data) =>
    writeFileSync(profileFile(profile), JSON.stringify(data), { mode: 0o600 })
  // Its next use needs a new token.
  const expire = (profile) => {
    const data = load(profile)
    data.session.tokenSet.expires_at = new Date(0).toISOString()
    save(profile, data)
  }
  const at = '2026-01-01T00:00:00.000Z'
  const threads = 'at.droidspace.project.thread'
  let count = 0
  // What a restored sign-in may still do.
  async function may(profile) {
    const { agent, scope: granted } = await restore(profile, opts)
    // What it can do is known without asking the server.
    const { scope: all } = await agent.getTokenInfo(false)
    assert.equal(granted.includes(agreement), all.includes(agreement))
    const raw = SpaceClient.openSpace(project, space, { agent, didResolver })
    const can = async (work) =>
      await work().then(
        () => true,
        (error) => {
          assert.equal(error.error, 'ScopeMissingError', error.message)
          return false
        },
      )
    const thread = { $type: threads, title: 'Marigolds', createdAt: at }
    const { record } = await agreeing(space)
    const share = await can(() => raw.createRecord(thread, 't' + count++))
    const agree = await can(() => raw.createRecord(record, 'try-' + count++))
    const take = await can(() => raw.deleteRecord(agreement, 'try-' + (count - 1)))
    return { share, agree, take }
  }
  const writes = { share: true, agree: false, take: false }

  // Exactly as the version before wrote it.
  async function signedInBefore(profile, role, by = bob) {
    const config = { target: space, role, redirect, id: randomUUID() }
    const store = memory()
    const client = oauthClient(config, store, alone, opts)
    const { scope } = client.clientMetadata
    const url = await client.authorize(by.service, { scope })
    await client.callback(await answer(by, url.href, scope))
    const session = await store.get(by.did)
    save(profile, { ...config, space, did: by.did, session })
    return scope
  }
  const scope = await signedInBefore('before', 'writer')
  assert(!scope.includes(agreement))
  assert.deepEqual(await may('before'), writes)
  for (const round of [1, 2]) {
    const { access_token: token } = load('before').session.tokenSet
    expire('before')
    assert.deepEqual(await may('before'), writes, String(round))
    assert.notEqual(load('before').session.tokenSet.access_token, token)
    assert.equal(load('before').scope, undefined)
  }
  await signedInBefore('worker', 'worker:org.example.tracker.issue')
  expire('worker')
  assert.deepEqual(await may('worker'), { share: false, agree: false, take: false })

  // A new one can also agree, and the roles for that can do nothing else.
  for (const [role, can] of Object.entries({
    writer: { ...writes, agree: true },
    agreement: { share: false, agree: true, take: false },
    'withdraw:agreement': { share: false, agree: false, take: true },
    reader: { share: false, agree: false, take: false },
  })) {
    const profile = 'new-' + role.replace(':', '-')
    await enroll(bob, profile, space, role)
    assert.equal(load(profile).scope, profileTarget(space, role).scope)
    expire(profile)
    assert.deepEqual(await may(profile), can, role)
  }

  // What an owner's sign-in may do. Its second permission is for nothing but the two records
  // that say what stays readable.
  async function mayOwn(profile) {
    const { agent } = await restore(profile, opts)
    const raw = SpaceClient.openSpace(project, space, { agent, didResolver })
    const can = async (work) =>
      await work().then(
        () => true,
        (error) => {
          assert.equal(error.error, 'ScopeMissingError', error.message)
          return false
        },
      )
    const thread = { $type: threads, title: 'Marigolds', createdAt: at }
    const [note] = [await hiding(space, bob.did)]
    const list = { $type: formerList, space, hashes: 'AAAAAAAAAAAAAAAAAAAAAA' }
    const key = 'o' + count++
    const found = {
      share: await can(() => raw.createRecord(thread, key)),
      change: await can(() => raw.putRecord({ ...thread, title: 'Tulips' }, key)),
      note: await can(() => raw.createRecord(note.record, key)),
      renote: await can(() => raw.putRecord(note.record, key)),
      list: await can(() => raw.createRecord(list, key)),
      take: await can(() => raw.deleteRecord(formerNote, key)),
      agree: await can(async () => raw.createRecord((await agreeing(space)).record, key)),
    }
    const members = fromAgent(agent, { didResolver }).open(space)
    await members.grant(bob.did, 'writer')
    return found
  }
  const owns = { share: true, change: false, take: false, agree: false }
  const keeps = { ...owns, note: true, renote: true, list: true }
  const never = { ...owns, note: false, renote: false, list: false }
  assert.equal(load('owner').scope, profileTarget('lab', 'owner').scope)
  assert(!(await signedInBefore('owner-before', 'owner', alice)).includes(formerNote))
  for (const [profile, can] of Object.entries({ owner: keeps, 'owner-before': never })) {
    expire(profile)
    assert.deepEqual(await mayOwn(profile), can, profile)
  }

  // A scope that this version doesn't know may come from a later one. It stays as it is.
  const later = load('new-writer')
  save('new-writer', { ...later, scope: later.scope + '&action=update' })
  expire('new-writer')
  const text = readFileSync(profileFile('new-writer'), 'utf8')
  await assert.rejects(restore('new-writer', opts), /newer version/)
  assert.equal(readFileSync(profileFile('new-writer'), 'utf8'), text)
  // Nor does a role that was changed by hand give more.
  save('new-reader', { ...load('new-reader'), role: 'writer' })
  await assert.rejects(restore('new-reader', opts), /doesn't know the permission/)
  assert(existsSync(profileFile('new-reader')))

  // Through a console: an older bb, a new one, and a new one with an older console.
  const broker = createPairing({ origin, allowHttp: true })
  let older = false
  for (const { ctx } of [pds, net.pds]) {
    const { clientManager: manager } = ctx.oauthProvider
    t.mock.method(manager.metadataGetter, 'get', async (uri) => {
      const metadata = { ...broker.metadata(new URL(uri)) }
      if (older) metadata.scope = scope
      return manager.validateClientMetadata(uri, metadata)
    })
  }
  const testing = {
    ...opts,
    didResolver,
    async pairFetch(url, init) {
      const data = JSON.parse(init.body)
      if (url.endsWith('/poll')) return Response.json(broker.poll(data))
      broker.register(data)
      return new Response(null, { status: 204 })
    },
  }
  const pair = { origin, space, role: 'writer', service: bob.service, identifier: bob.did }
  const attempt = await beginRemote({ ...pair, profile: 'paired' }, testing)
  t.after(() => attempt.cancel())
  assert(
    broker.callback(
      await answer(
        bob,
        attempt.url,
        writing.replace(/did%3A[^&]+/, encodeURIComponent(alice.did)),
      ),
    ),
  )
  assert.equal(await attempt.poll(), true)
  await attempt.approve()
  assert.equal(load('paired').scope, profileTarget(space, 'writer').scope)
  expire('paired')
  assert.deepEqual(await may('paired'), { ...writes, agree: true })

  // An owner who connects bb gets no more than before, and stays connected.
  const garden = `at:space/${alice.did}/at.droidspace.project/garden`
  const connecting = await beginRemote(
    {
      ...{ origin, space: garden, role: 'owner', create: true, profile: 'paired-owner' },
      ...{ service: alice.service, identifier: alice.did },
    },
    testing,
  )
  t.after(() => connecting.cancel())
  const asked = loginTarget(garden, 'owner').scope
  assert(broker.callback(await answer(alice, connecting.url, asked)))
  assert.equal(await connecting.poll(), true)
  await connecting.approve(true)
  assert.equal(load('paired-owner').scope, asked)
  for (const round of [1, 2]) {
    expire('paired-owner')
    const { agent } = await restore('paired-owner', opts)
    const members = await fromAgent(agent, { didResolver }).open(garden).members()
    assert.equal(members.length, 1, String(round))
  }

  const config = { pairOrigin: origin, target: space, role: 'writer', id: randomUUID() }
  const [store, state] = [memory(), new Map()]
  const client = oauthClient(config, store, alone, opts, state)
  const url = await client.authorize(bob.service, { scope })
  const secret = randomBytes(32).toString('hex')
  broker.register({ state: [...state.keys()][0], secret })
  assert.equal(
    (await client.callback(await answer(bob, url.href, scope))).session.did,
    bob.did,
  )
  save('paired-before', {
    ...config,
    space,
    did: bob.did,
    session: await store.get(bob.did),
  })
  expire('paired-before')
  assert.deepEqual(await may('paired-before'), writes)

  older = true
  await assert.rejects(beginRemote({ ...pair, profile: 'too-new' }, testing), {
    // What bb goes by.
    reason: 'console',
    message: /console has to be updated first\. If it was just updated, try again later/,
  })
  // Whoever signed in before goes on, whatever the console lists.
  for (const profile of ['paired', 'paired-before']) {
    expire(profile)
    assert.equal((await may(profile)).share, true, profile)
    await logout(profile, opts)
    assert(!existsSync(profileFile(profile)))
  }
})
