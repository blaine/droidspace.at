import './loopback.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { identity } from '../src/model.mjs'
import { collections } from '../src/wire.mjs'
import { nobodyShared, start } from './web-browser.mjs'
import { network } from './network.mjs'

const origin = 'https://console.example.org'
const service = 'https://pds.example.org'

test(
  'three PDSes in separate browser sessions, review, join, role changes and removal',
  { timeout: 60000 },
  async (t) => {
    const net = await network()
    t.after(() => net.close())
    let now = 0
    const browser = await start(t, { demo: net, clock: () => now })
    const a = browser(),
      b = browser(),
      other = browser()
    const {
      demoUsers: [alice, bob, carol],
    } = await a.state()
    const owner = { service: alice.did, target: 'garden', role: 'owner' }
    await a.ok('login', owner)
    const {
      account: { space },
      members,
    } = await a.state()
    assert.equal(members, null)
    assert.equal((await a.visit('/api/create', { space: space + 'other' })).status, 409)
    await a.ok('create', { space })
    assert.equal((await a.state()).members.length, 1)
    await other.state()
    await other.ok('login', owner)
    await other.state()
    await b.state()
    await b.ok('login', { service: bob.did, target: space, role: 'writer' })
    assert.equal((await b.state()).members, null)
    const change = (who, member, access) => who.ok('preview', { member, access })
    const accept = (who, { approval }) => who.ok('confirm', { approval })
    const draft = await change(a, bob.did, 'writer')
    assert.equal(draft.change.member, bob.did)
    assert.equal(
      (await other.visit('/api/confirm', { approval: draft.approval })).status,
      409,
    )
    await accept(other, await change(other, carol.did, 'reader'))
    assert.equal((await a.visit('/api/confirm', { approval: draft.approval })).status, 409)
    await accept(a, await change(a, bob.did, 'writer'))
    const access = async () =>
      (await b.state()).members?.find((m) => m.did === bob.did)?.write
    assert.equal(await access(), true)
    assert.equal(
      (await b.visit('/api/preview', { member: alice.did, access: 'none' })).status,
      403,
    )
    const demotion = await change(a, bob.did, 'reader')
    // Bob has shared nothing yet.
    assert.equal(demotion.hides.total, 0)
    await accept(a, demotion)
    assert.equal(await access(), false)
    const removal = await change(a, bob.did, 'none')
    assert.equal(removal.hides, undefined)
    // Somebody who reads all that disappears needs some minutes.
    now += 9 * 60000
    assert.equal((await a.state()).members.length, 3)
    now += 61000
    const late = await a.visit('/api/confirm', { approval: removal.approval })
    assert.equal(late.status, 409)
    assert.equal(
      late.data.error,
      'Nothing was changed. This review was open for too long. Open it again.',
    )
    const again = await change(a, bob.did, 'none')
    now += 9 * 60000
    await accept(a, again)
    assert.equal((await b.state()).members, null)
    await a.ok('logout', {})
    assert.equal((await a.state()).account, null)
    assert.ok((await other.state()).account)
  },
)

test(
  'after a removal the owner reads what they kept, until they hide it',
  { timeout: 60000 },
  async (t) => {
    const { dispatch } = await import('../src/dispatch.mjs')
    const demo = await network()
    t.after(demo.close)
    const { alice, bob, processAll } = demo
    const space = await alice.create('garden')
    await alice.open(space).grant(bob.did, 'writer')
    await processAll()
    await bob.open(space).agree()
    const session = { role: 'writer', space, identifier: bob.did, profile: 'test' }
    const exchange = { title: 'Watering', prompt: 'When?', reply: 'Only in the evening.' }
    const input = async () => JSON.stringify(exchange)
    const share = (...more) =>
      dispatch(['share', 'beds', 'one', ...more], bob, session, { input })
    await share('--approve', (await share()).approval)
    await processAll()

    const a = (await start(t, { demo }))()
    await a.state()
    await a.ok('login', { service: alice.did, target: 'garden', role: 'owner' })
    await a.state()
    const words = async () => {
      const { status, raw } = await a.visit('/api/history', {})
      assert.equal(status, 200, raw)
      return raw.includes(exchange.reply)
    }
    assert(await words())
    assert(!('cannotShare' in (await a.ok('history', {})).memory))
    const review = await a.ok('preview', { member: bob.did, access: 'none' })
    assert(review.stays.total > 0)
    const { about } = await a.ok('confirm', { approval: review.approval })
    assert.match(about, /What it shared stays readable\.$/)
    const { members, former } = await a.state()
    assert.deepEqual(
      [members.map((m) => m.did), former],
      [[alice.did], [{ did: bob.did, records: 'readable' }]],
    )
    assert(await words())
    // Everybody who reads it learns that nobody can ask Bob any more, and nothing else.
    const { memory } = await a.ok('history', {})
    assert.deepEqual([memory.cannotShare, memory.keptWriters], [[bob.did], undefined])
    const later = await a.ok('preview', { member: bob.did, access: 'hide' })
    await a.ok('confirm', { approval: later.approval })
    assert.equal((await a.state()).former[0].records, 'hidden')
    assert(!(await words()))
    const hidden = await a.ok('history', {})
    assert.equal(hidden.memory.cannotShare, undefined)
  },
)

test('host, origin, session rotation, callback binding, expiry and secret filtering', async (t) => {
  let now = 0,
    closed = 0
  const did = 'did:web:alice.example.org',
    space = 'at:space/' + did + '/at.droidspace.project/demo'
  const oauth = {
    metadata: () => ({ client_name: 'Example' }),
    begin: async () => ({
      url: service + '/authorize',
      finish: async (params) => {
        assert.equal(params.get('code'), 'secret')
        return {
          agent: { did },
          identifier: did,
          space,
          role: 'owner',
          close: async () => {
            closed++
          },
        }
      },
    }),
  }
  const open = async () => ({
    did,
    open: () => ({
      members: async () => {
        throw Error('private session data')
      },
    }),
    close: async () => {},
  })
  const browser = await start(t, {
    origin,
    oauth,
    services: [service],
    open,
    clock: () => now,
  })
  const a = browser(),
    b = browser()
  const initial = await a.visit('/api/state')
  assert.match(initial.headers['set-cookie'][0], /^__Host-.*HttpOnly.*SameSite=Lax.*Secure/)
  assert.equal(initial.headers['cache-control'], 'no-store')
  assert.equal(
    (await a.visit('/api/state', undefined, { host: 'evil.example' })).status,
    400,
  )
  assert.equal(
    (await a.visit('/api/state', undefined, { 'sec-fetch-site': 'cross-site' })).status,
    403,
  )
  const details = { service, role: 'owner', target: 'demo' }
  for (const headers of [{ origin: 'https://other.example' }, { 'x-csrf-token': 'bad' }])
    assert.equal((await a.visit('/api/login', details, headers)).status, 403)
  assert.equal(
    (await a.visit('/api/login', { ...details, service: 'https://wrong.example' })).status,
    400,
  )
  await a.ok('login', details)
  await b.state()
  const path = '/oauth/callback?code=secret'
  assert.equal((await b.visit(path)).headers.location, '/?failed=1')
  const callback = await a.visit(path)
  assert.equal(callback.headers.location, '/')
  assert.notEqual(callback.headers['set-cookie'][0], initial.headers['set-cookie'][0])
  const after = await a.visit('/api/state')
  assert.equal(after.data.account.identifier, did)
  assert.ok(!after.raw.includes('private session data'))
  assert.notEqual(after.data.csrf, initial.data.csrf)
  assert.equal((await a.visit(path)).headers.location, '/?failed=1')
  assert.equal((await b.state()).account, null)
  now += 31 * 60000
  assert.equal((await a.state()).account, null)
  assert.equal(closed, 1)
})

test(
  'hosted HTTP setup through sign-in, creation, invitation and verified guest access',
  { timeout: 60000 },
  async (t) => {
    const { createOAuth } = await import('../web/oauth.mjs')
    const { TestNetworkNoAppView } = await import('@atproto/dev-env')
    const { fromAgent } = await import('../src/transport.mjs')
    const { createDidResolver } = await import('@atproto-labs/did-resolver')
    const { randomUUID } = await import('node:crypto')
    const { consent } = await import('./consent.mjs')
    const net = await TestNetworkNoAppView.create()
    t.after(() => net.close())
    const opts = { allowHttp: true, plcDirectoryUrl: net.plc.url }
    const real = createOAuth(origin, opts)
    t.after(() => real.close())
    // Public discovery is replaced by a request to this exact server on loopback.
    // The web routes themselves accept only the configured HTTPS service.
    const browser = await start(t, {
      origin,
      services: [service],
      oauth: {
        ...real,
        // These .test handles are only routable inside the synthetic PDS.
        resolve: async (did) => ({
          did: did === 'guestgarden.test' ? bob : did,
          handle:
            did === alice
              ? 'ownergarden.test'
              : did === bob || did === 'guestgarden.test'
                ? 'guestgarden.test'
                : 'handle.invalid',
        }),
        begin: (fields) => real.begin({ ...fields, service: net.pds.url }),
      },
      open: async ({ agent }) => ({
        ...fromAgent(agent, { didResolver: createDidResolver(opts) }),
        close: async () => {},
      }),
    })
    let info
    const manager = net.pds.ctx.oauthProvider.clientManager
    t.mock.method(manager.metadataGetter, 'get', async (uri) => {
      const r = await browser().visit(new URL(uri).pathname)
      assert.equal(r.status, 200)
      info = r.data
      return manager.validateClientMetadata(uri, info)
    })
    const password = randomUUID()
    async function register(handle) {
      return (
        await net.pds.getAgent().com.atproto.server.createAccount({
          handle,
          password,
          email: handle + '@example.invalid',
        })
      ).data.did
    }
    async function login(client, handle, role, target) {
      await client.state()
      const { url } = await client.ok('login', { service, target, role })
      const consented = await consent(new URL(url), handle, password, info.scope)
      const params = new URLSearchParams()
      for (const key of ['code', 'state', 'iss'])
        params.set(key, consented.searchParams.get(key))
      const response = await client.visit('/oauth/callback?' + params)
      assert.equal(response.headers.location, '/')
      return client.state()
    }
    const a = browser(),
      b = browser()
    const alice = await register('ownergarden.test'),
      bob = await register('guestgarden.test')
    const { account } = await login(a, 'ownergarden.test', 'owner', 'garden')
    assert.equal(account.identifier, alice)
    const { space } = account
    await a.ok('create', { space })
    await net.processAll()
    assert.equal(
      (await a.visit('/pair/connect')).headers['cross-origin-opener-policy'],
      'unsafe-none',
    )
    assert.equal((await a.visit('/')).headers['cross-origin-opener-policy'], 'same-origin')
    assert.equal((await a.visit('/pair/connect?return=untrusted')).status, 404)
    const { handoff: plan, setupLink } = await a.state()
    const code = new URL(setupLink).hash.slice(4)
    const post = (action, body) =>
      browser().visit('/pair/' + action, body, { origin: '', 'x-csrf-token': '' })
    assert.equal((await a.visit('/pair/claim', { code })).status, 403)
    const claim = await post('claim', { code })
    assert.equal(claim.status, 200)
    assert.equal(claim.data.identifier, alice)
    assert.equal((await post('claim', { code })).status, 400)
    const pair = { secret: claim.data.secret, state: 'x'.repeat(22) }
    assert.equal((await post('register', pair)).status, 200)
    assert.equal((await post('poll', pair)).data.status, 'pending')
    const response = await browser().visit(
      '/pair/callback?state=' + pair.state + '&iss=https://pds.example.org&code=synthetic',
    )
    assert.equal(response.headers.location, '/pair/done')
    assert.equal((await post('poll', pair)).data.status, 'ready')
    assert.equal((await post('poll', pair)).status, 400)
    const { createHash } = await import('node:crypto')
    const host = 'team.getbb.app'
    const proof = host + ':' + 'a'.repeat(64)
    const challenge = createHash('sha256').update(proof).digest('hex')
    const oneTime = new URL((await a.state()).setupLink).hash.slice(4)
    const transfer = { host, challenge, code: oneTime }
    assert.deepEqual((await post('collect', { proof })).data, { waiting: true })
    assert.equal(
      (await a.visit('/api/transfer', transfer, { 'x-csrf-token': 'bad' })).status,
      403,
    )
    assert.equal(
      (await a.visit('/api/transfer', { ...transfer, host: 'untrusted.invalid' })).status,
      409,
    )
    await a.ok('transfer', transfer)
    assert.equal((await a.visit('/api/transfer', transfer)).status, 409)
    assert.equal((await post('claim', { code: oneTime })).status, 400)
    assert.deepEqual((await post('collect', { proof: host + ':' + 'b'.repeat(64) })).data, {
      waiting: true,
    })
    assert.equal((await post('collect', { proof })).data.identifier, alice)
    assert.deepEqual((await post('collect', { proof })).data, { waiting: true })
    const { pairMetadata } = await import('../src/pair-metadata.mjs')
    const infoURL = pairMetadata(origin, space, 'writer').client_id
    assert.equal((await browser().visit(new URL(infoURL).pathname)).data.client_id, infoURL)
    assert.equal(plan.access, 'writer')
    assert.equal(plan.connection.identifier, alice)
    assert.equal(plan.connection.space, space)
    assert.equal(
      plan.login,
      'node bin/droidspace.mjs login ' +
        service +
        ' ' +
        space +
        ' writer --profile ' +
        plan.connection.profile,
    )
    const { approval, change, handle } = await a.ok('preview', {
      member: 'guestgarden.test',
      access: 'writer',
    })
    assert.equal(handle, '@guestgarden.test')
    assert.equal(change.member, bob)
    await a.ok('confirm', { approval })
    await net.processAll()
    const guest = await login(b, 'guestgarden.test', 'writer', space)
    assert.equal(guest.account.identifier, bob)
    assert.equal(guest.handoff.connection.identifier, bob)
    assert.equal(guest.members.find((m) => m.did === bob).write, true)
    await a.ok('logout', {})
    await b.ok('logout', {})
  },
)

test('bb handoff never upgrades an invitation and only uses terminal-safe values', async () => {
  const { handoff } = await import('../web/handoff.mjs')
  const identifier = 'did:web:alice.example.org'
  const space = 'at:space/' + identifier + '/at.droidspace.project/garden'
  const profile = 'bb-0123456789ab'
  const reader = { identifier, space, role: 'reader' }
  const members = [{ did: identifier, read: true, write: true }]
  const make = (info, roster = members) => handoff(info, roster, service, profile)
  assert.equal(make(reader).access, 'reader')
  assert.equal(make(reader, []), null)
  assert.equal(
    make({ ...reader, role: 'writer' }, [{ ...members[0], write: false }]).access,
    'reader',
  )
  assert.equal(make({ ...reader, space: space + ';exit' }), null)
  assert.equal(handoff(reader, members, service, profile + '\nexit'), null)
})

test('dashboard isolates saved Spaces by verified DID and ignores proxy headers', async (t) => {
  const { directory } = await import('../web/directory.mjs')
  const recent = directory(':memory:')
  t.after(() => recent.close())
  const row = {
    space: 'at:space/did:web:example.org/at.droidspace.project/garden',
    role: 'owner',
  }
  const did = 'did:web:example.org'
  recent.remember(did, row, service)
  recent.remember('did:web:other.example.org', { ...row, role: 'reader' }, service)
  const oauth = {
    discover: async () => ({ issuer: service, authorizeEndpoint: service + '/authorize' }),
    begin: async () => ({
      url: service,
      finish: async () => ({ identifier: did, role: 'directory', close: async () => {} }),
    }),
  }
  const browser = await start(t, { origin, services: [service], oauth, recent })
  const a = browser()
  const headers = { 'x-dashboard-user': did }
  assert.deepEqual((await a.visit('/api/state', undefined, headers)).data.spaces, [])
  await a.ok('login', { role: 'directory', target: 'self', service })
  await a.visit('/oauth/callback?code=test')
  assert.deepEqual((await a.state()).spaces, [{ ...row, service }])
  assert.deepEqual((await browser().state()).spaces, [])
  const { createHash } = await import('node:crypto')
  const host = 'demo.getbb.app',
    proof = host + ':' + 'a'.repeat(64)
  const challenge = createHash('sha256').update(proof).digest('hex')
  const selection = { ...row, service, identifier: did, host, challenge }
  for (const change of [
    { role: 'reader' },
    { space: row.space + 'other' },
    { identifier: 'did:web:other.example.org' },
    { service: 'https://other.example.org' },
  ])
    assert.equal((await a.visit('/api/select', { ...selection, ...change })).status, 403)
  assert.equal(
    (await a.visit('/api/select', selection, { 'x-csrf-token': 'bad' })).status,
    403,
  )
  assert.equal((await a.visit('/api/join', selection)).status, 403)
  assert.equal(
    (
      await a.visit('/api/join', {
        ...selection,
        role: 'writer',
        identifier: 'did:web:other.example.org',
      })
    ).status,
    403,
  )
  await a.ok('select', selection)
  const post = (action, body) =>
    browser().visit('/pair/' + action, body, { origin: '', 'x-csrf-token': '' })
  const plan = (await post('collect', { proof })).data
  assert.equal(plan.identifier, did)
  assert.equal(plan.role, 'writer')
  assert.equal(plan.space, row.space)
  const requestUri = 'urn:ietf:params:oauth:request_uri:example'
  assert.equal(
    (await post('register', { secret: plan.secret, state: 'a'.repeat(32), requestUri }))
      .status,
    200,
  )
  const { url } = await a.ok('continue', { challenge })
  assert.equal(new URL(url).searchParams.get('request_uri'), requestUri)
  const guestProof = host + ':' + 'd'.repeat(64)
  assert.equal((await a.visit('/api/join', { ...selection, role: 'reader' })).status, 403)
  const guestSpace = 'at:space/did:web:someone.example.org/at.droidspace.project/guest'
  await a.ok('join', {
    ...selection,
    space: guestSpace,
    role: 'reader',
    challenge: createHash('sha256').update(guestProof).digest('hex'),
  })
  const guestPlan = (await post('collect', { proof: guestProof })).data
  assert.equal(guestPlan.space, guestSpace)
  assert.equal(guestPlan.role, 'reader')
  assert.equal(guestPlan.invited, true)
  assert.equal(guestPlan.identifier, did)
  assert.equal((await a.state()).account, null)
  assert.equal((await a.visit('/api/history', {})).status, 403)
  await a.ok('logout', {})
  assert.deepEqual((await a.state()).spaces, [])
})

test('remembered identity survives console restart, rotates and signs out without saving a Space grant', async (t) => {
  const { directory } = await import('../web/directory.mjs')
  const recent = directory(':memory:')
  t.after(() => recent.close())
  let now = Date.now()
  const did = 'did:web:alice.example.org'
  const oauth = {
    resolve: async () => ({
      handle: 'alice.example.org',
      did,
      didDoc: {
        service: [
          {
            id: '#atproto_pds',
            type: 'AtprotoPersonalDataServer',
            serviceEndpoint: service,
          },
        ],
      },
    }),
    begin: async ({ service: chosen }) => {
      assert.equal(chosen, service)
      return {
        url: service,
        finish: async () => ({ identifier: did, role: 'directory', close: async () => {} }),
      }
    },
  }
  const config = { origin, oauth, services: [service], recent, clock: () => now }
  const browser = await start(t, config)
  async function login() {
    const a = browser()
    await a.state()
    await a.ok('login', {
      role: 'directory',
      target: 'self',
      service: '@alice.example.org',
    })
    const r = await a.visit('/oauth/callback?code=test')
    const cookie = r.headers['set-cookie'][0]
    assert.match(cookie, /Max-Age=2592000/)
    return cookie.split(';')[0]
  }
  const cookie = await login()
  const old = await login()
  now += 86400000
  const next = await start(t, config)
  const b = next()
  const restored = await b.visit('/api/state', undefined, { cookie })
  assert.equal(restored.data.identity, did)
  assert.equal(restored.data.handles[did], '@alice.example.org')
  assert.equal(restored.data.account, null)
  assert.equal(
    (await next().visit('/api/state', undefined, { cookie })).data.identity,
    null,
  )
  assert.equal(restored.data.pairService, service)
  const rotated = restored.headers['set-cookie'][0].split(';')[0]
  await b.ok('logout', {})
  assert.equal(
    (await next().visit('/api/state', undefined, { cookie: rotated })).data.identity,
    null,
  )
  now += 30 * 86400000
  assert.equal(
    (await next().visit('/api/state', undefined, { cookie: old })).data.identity,
    null,
  )
})

test('switching Spaces reuses only the browser’s live grant after checking membership', async (t) => {
  const { directory } = await import('../web/directory.mjs')
  const recent = directory(':memory:')
  t.after(() => recent.close())
  const did = 'did:web:alice.example.org'
  let starts = 0,
    reads = 0,
    closed = 0,
    allowed = true
  const oauth = {
    begin: async ({ target, role }) => {
      starts++
      return {
        url: service,
        finish: async () => ({
          identifier: did,
          role,
          space: 'at:space/' + did + '/at.droidspace.project/' + target,
          close: async () => {
            closed++
          },
        }),
      }
    },
  }
  const open = async () => ({
    did,
    open: () =>
      nobodyShared({
        members: async () => {
          reads++
          return allowed ? [{ did, read: true, write: true }] : []
        },
      }),
    close: async () => {},
  })
  const b = (await start(t, { origin, services: [service], oauth, open, recent }))()
  const details = { service, role: 'owner', target: 'one' }
  await b.state()
  await b.ok('login', details)
  await b.visit('/oauth/callback?code=one')
  await b.state()
  await b.ok('switch', {})
  await b.state()
  assert.equal(closed, 0)
  const before = reads
  assert.equal((await b.ok('login', details)).url, '/')
  assert.equal(reads, before + 1)
  assert.equal(starts, 1)
  await b.state()
  await b.ok('switch', {})
  await b.state()
  allowed = false
  assert.equal((await b.ok('login', details)).url, service)
  assert.equal(closed, 1)
  assert.equal(starts, 2)
})

test('browser continuation is issuer-bound, session-bound and consumed once', async () => {
  const { links } = await import('../web/link.mjs')
  const { createHash } = await import('node:crypto')
  const { pairMetadata } = await import('../src/pair-metadata.mjs')
  const host = 'test.getbb.app',
    proof = host + ':' + 'c'.repeat(64)
  const challenge = createHash('sha256').update(proof).digest('hex')
  const space = 'at:space/did:web:example.org/at.droidspace.project/garden'
  const plan = {
    access: 'reader',
    connection: { identifier: 'did:web:example.org', space, profile: 'bb-0123456789ab' },
  }
  const session = {
    principal: plan.connection.identifier,
    issuer: 'https://account.example.org',
    authorizeEndpoint: 'https://account.example.org/oauth/authorize',
    until: 500000,
  }
  for (const valid of [true, false]) {
    const pair = links(
      origin,
      () => 0,
      async () => {},
    )
    const code = new URL(pair.issue(session, plan)).hash.slice(4)
    pair.transfer(session, code, challenge, host)
    const { secret } = await pair.collect(proof)
    assert.deepEqual(pair.continueLogin(session, challenge), { waiting: true })
    const uri = 'urn:ietf:params:oauth:request_uri:synthetic'
    pair.register({ secret, state: 'x'.repeat(22) }, valid ? uri : 'https://other.invalid/')
    assert.deepEqual(pair.continueLogin({}, challenge), { expired: true })
    assert.deepEqual(pair.continueLogin(session, 'bad'), { expired: true })
    if (!valid) {
      assert.deepEqual(pair.continueLogin(session, challenge), { waiting: true })
      continue
    }
    const next = new URL(pair.continueLogin(session, challenge).url)
    assert.equal(next.origin + next.pathname, session.authorizeEndpoint)
    assert.equal(
      next.searchParams.get('client_id'),
      pairMetadata(origin, space, 'reader').client_id,
    )
    assert.equal(next.searchParams.get('request_uri'), uri)
    assert.deepEqual(pair.continueLogin(session, challenge), { expired: true })
  }
})

test('direct bb discovery needs no web login, binds one registration and reports cancellation', async (t) => {
  const handle = 'mira.example.org',
    did = 'did:web:mira.example.org'
  const identity = {
    did,
    handle,
    didDoc: {
      id: did,
      service: [
        { id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: service },
      ],
    },
  }
  const browser = await start(t, {
    origin,
    services: [service],
    oauth: {
      resolve: async () => identity,
      discover: async () => ({ issuer: service }),
    },
  })
  const post = (action, body) => browser().visit('/pair/' + action, body, { origin: '' })
  assert.equal((await browser().visit('/pair/start', { handle })).status, 403)
  assert.equal((await post('start', { handle, role: 'owner' })).status, 400)
  assert.equal((await post('start', { handle: 'other.example.org' })).status, 400)
  const { data, headers } = await post('start', { handle: '@' + handle })
  assert.equal(headers['set-cookie'], undefined)
  assert.equal(data.identifier, did)
  assert.equal(data.issuer, service)
  assert.match(data.secret, /^[0-9a-f]{64}$/)
  const credentials = { secret: data.secret, state: 'g'.repeat(24) }
  assert.equal((await post('register', credentials)).status, 200)
  assert.equal((await post('register', credentials)).status, 400)
  const callback = (iss) =>
    browser().visit(
      '/pair/callback?' +
        new URLSearchParams({ state: credentials.state, iss, error: 'access_denied' }),
    )
  assert.equal(
    (await callback('https://other.example.org')).headers.location,
    '/pair/failed',
  )
  assert.equal((await post('poll', credentials)).data.status, 'pending')
  assert.equal((await callback(service)).headers.location, '/pair/failed')
  assert.match((await post('poll', credentials)).data.params, /error=access_denied/)
  assert.match((await browser().visit('/landscape.js')).raw, /export function landscape/)
})

test('web invitation requires an exact guest role and fresh audience consent before history', async (t) => {
  const owner = 'did:web:mira.example.org',
    guest = 'did:web:jo.example.org'
  const space = 'at:space/' + owner + '/at.droidspace.project/Firefly'
  let roster = [
      { did: owner, read: true, write: true },
      { did: guest, read: true, write: true },
    ],
    actor = guest,
    duringRead,
    limited,
    broken = false,
    reads = 0
  const thread = {
    ...{ repo: owner, collection: collections[0], rkey: 'home' },
    value: {
      ...{ $type: collections[0], title: 'Lanterns' },
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  }
  const revisions = new Map([[identity({ space, ...thread }), 'cid-home']])
  const read = () => {
    reads++
    return {
      members: duringRead ?? roster,
      result: { snapshot: { space, records: [thread] }, revisions },
    }
  }
  const browser = await start(t, {
    origin,
    services: [service],
    oauth: {
      begin: async ({ role }) => ({
        url: service,
        finish: async () => ({
          agent: { did: actor },
          identifier: actor,
          space,
          role,
          close: async () => {},
        }),
      }),
    },
    open: async ({ agent }) => ({
      did: agent.did,
      close: async () => {},
      open: () =>
        nobodyShared({
          members: async () => roster,
          snapshotWithMembers: async () => read(),
          snapshotWithCollections: async () => {
            if (limited) throw limited
            if (broken) throw Error('Project memory exceeds read limits')
            return { ...read(), additional: [], invalid: 0 }
          },
        }),
    }),
  })
  async function enter(did, role) {
    actor = did
    const a = browser()
    await a.state()
    await a.ok('login', { role, target: space, service, intent: 'invitation' })
    assert.equal((await a.visit('/oauth/callback?code=test')).headers.location, '/')
    return a
  }
  for (const [did, role] of [
    [owner, 'writer'],
    [guest, 'reader'],
  ]) {
    const a = await enter(did, role)
    const info = await a.state()
    assert.equal(info.invitation, 'mismatch')
    assert.equal(info.setupLink, undefined)
    assert.equal((await a.visit('/api/history', {})).status, 403)
  }
  const a = await enter(guest, 'writer')
  const info = await a.state()
  assert.equal(info.invitation, 'review')
  assert.equal((await a.visit('/api/history', {})).status, 409)
  roster.push({ did: 'did:web:sam.example.org', read: true, write: false })
  assert.equal((await a.visit('/api/accept', { approval: info.approval })).status, 409)
  assert.equal(reads, 0)
  // Messages stay readable without the apps' records, and each way of reading
  // checks the audience that it finds.
  for (const failing of [false, true]) {
    broken = failing
    reads = 0
    const next = await a.state()
    await a.ok('accept', { approval: next.approval })
    assert.equal((await a.state()).invitation, undefined)
    const opened = await a.ok('history', {})
    assert.deepEqual(opened.shared, failing ? null : [])
    // The search has them, too, from the same read.
    assert.deepEqual(
      opened.memory.resources.map((r) => [r.id, r.title]),
      [[opened.items[0].id, 'Lanterns']],
    )
    assert.equal(reads, 1)
    duringRead = [...roster, { did: 'did:web:late.example.org', read: true, write: false }]
    assert.equal((await a.visit('/api/history', {})).status, 403)
    assert.equal((await a.state()).invitation, 'review')
    duringRead = null
  }
  // A limit ends the review too, so the answers say how to go on.
  await a.ok('accept', { approval: (await a.state()).approval })
  const headers = new Headers({ 'retry-after': '200' })
  limited = Object.assign(Error('Too many requests'), { status: 429, headers })
  const busy = await a.visit('/api/history', {})
  assert.equal(busy.status, 503)
  assert.match(busy.data.error, /about 4 minutes.*refresh the page and review/)
  limited = null
  const unseen = await a.visit('/api/history', {})
  assert.equal(unseen.status, 409)
  assert.match(unseen.data.error, /^Refresh the page and review the audience/)
  roster[1].write = false
  assert.equal((await a.visit('/api/history', {})).status, 403)
  assert.equal((await a.state()).invitation, 'mismatch')
  assert.equal(reads, 2)
})
test('owner web creation requires confirmed absence twice', async (t) => {
  const did = 'did:web:owner.example.org',
    space = 'at:space/' + did + '/at.droidspace.project/Garden'
  let status = 'offline',
    writes = 0
  const browser = await start(t, {
    origin,
    services: [service],
    oauth: {
      begin: async () => ({
        url: service,
        finish: async () => ({
          agent: { did },
          identifier: did,
          space,
          role: 'owner',
          close: async () => {},
        }),
      }),
    },
    open: async () => ({
      did,
      close: async () => {},
      create: async () => {
        writes++
        return space
      },
      open: () =>
        nobodyShared({
          members: async () => {
            if (status === 'existing') return [{ did, read: true, write: true }]
            throw Object.assign(Error(), { error: status })
          },
        }),
    }),
  })
  const a = browser()
  await a.state()
  await a.ok('login', { role: 'owner', target: 'Garden', service })
  await a.visit('/oauth/callback?code=test')
  assert.equal((await a.state()).missing, false)
  assert.equal((await a.visit('/api/create', { space })).status, 409)
  for (const next of ['offline', 'existing']) {
    status = 'SpaceNotFound'
    assert.equal((await a.state()).missing, true)
    status = next
    assert.equal((await a.visit('/api/create', { space })).status, 409)
  }
  assert.equal(writes, 0)
})

test('expired or cancelled sign-in preserves only the suggested key or invitation', async (t) => {
  let now = 0,
    finishes = 0
  const space = 'at:space/did:web:mira.example.org/at.droidspace.project/Firefly'
  const browser = await start(t, {
    origin,
    clock: () => now,
    services: [service],
    oauth: {
      begin: async () => ({
        url: service,
        finish: async () => {
          finishes++
          throw Error('cancelled')
        },
      }),
    },
  })
  for (const expired of [false, true]) {
    for (const owner of [false, true]) {
      const a = browser()
      await a.state()
      const login = owner
        ? { role: 'owner', target: 'Firefly' }
        : { role: 'reader', target: space, intent: 'invitation' }
      await a.ok('login', { ...login, service })
      if (expired) now += 181000
      const callback = await a.visit('/oauth/callback?error=access_denied&state=private')
      assert.equal(
        callback.headers.location,
        '/?failed=1#' +
          new URLSearchParams(owner ? { create: 'Firefly' } : { space, role: 'reader' }),
      )
      assert.equal(
        (await a.visit('/oauth/callback?code=replay')).headers.location,
        '/?failed=1',
      )
      assert.equal((await a.state()).account, null)
    }
  }
  assert.equal(finishes, 2)
})

test(
  'owner reviews four sources, syncs GitHub and disconnects without leaking profiles',
  { timeout: 90000 },
  async (t) => {
    const { sampleSources } = await import('../scripts/demo-integrations.mjs')
    const demo = await network()
    t.after(demo.close)
    let now = Date.now()
    const clock = () => now
    const hub = await sampleSources(demo, clock)
    const browser = await start(t, { demo, integrations: hub, clock })
    const a = browser(),
      other = browser()
    async function login(b, role) {
      await b.state()
      await b.ok('login', {
        service: demo.alice.did,
        target: role === 'owner' ? 'sources' : space,
        role,
      })
      return (await b.state()).account.space
    }
    const space = await login(a, 'owner')
    await login(other, 'reader')
    const route = (action) => (action === 'list' ? 'sources' : 'integrations')
    const post = (action, more = {}) => a.ok(route(action), { action, space, ...more })
    const call = (action, more = {}) =>
      a.visit('/api/' + route(action), { action, space, ...more })
    const list = () => post('list')
    assert.equal((await other.visit('/api/sources', { action: 'list', space })).status, 403)
    assert.equal((await call('list', { space: space + 'x' })).status, 403)
    assert.equal(
      (
        await a.visit(
          '/api/sources',
          { action: 'list', space },
          { 'x-csrf-token': 'wrong' },
        )
      ).status,
      403,
    )
    const { sources, apps, canManage } = await list()
    assert.equal(canManage, true)
    const [release] = apps.releases
    assert.equal(release.name, 'Forum notebook')
    const choice = { publisher: release.publisher, key: release.key, choice: 'topic' }
    assert.equal((await call('install', { ...choice, choice: 'other' })).status, 409)
    const forumVisible = async () =>
      (await a.ok('history', {})).memory.resources.some((x) => x.kind === 'discourseTopic')
    assert.equal(await forumVisible(), false)
    const review = await post('install', choice)
    assert.equal(review.value.choice, 'topic')
    assert.equal(review.existing.total, 1)
    assert.equal(review.existing.sample[0].kind, 'discourseTopic')
    assert(!review.approval)
    assert.equal((await list()).apps.installations.length, 0)
    assert.equal(
      (
        await other.visit('/api/integrations', {
          action: 'confirm',
          space,
          key: review.key,
        })
      ).status,
      403,
    )
    const others = async (b) => (await b.ok('history', {})).shared
    assert.deepEqual(await others(a), [], 'nothing is readable before the owner agrees')
    await post('confirm', { key: review.key })
    assert.equal((await call('confirm', { key: review.key })).status, 409)
    const [installed] = (await list()).apps.installations
    assert.equal(installed.status, 'installed')
    // It never reported a run, so the owner learns what the Space itself shows.
    assert.deepEqual([installed.report, installed.records], [undefined, 1])
    const topic = {
      ...{ name: 'Forum notebook', repo: release.publisher, total: 1 },
      ...{ collection: release.collection, kind: 'discourseTopic' },
    }
    for (const b of [a, other]) assert.deepEqual(await others(b), [topic])
    assert.equal(await forumVisible(), true)
    // A reader cannot manage sources, but sees the state of installed apps.
    const { apps: health } = (await other.ok('history', {})).memory
    assert.deepEqual(health, [
      {
        collection: release.collection,
        publisher: release.publisher,
        name: 'Forum notebook',
        version: release.version,
        status: 'installed',
        report: null,
      },
    ])
    const stop = await post('stopApp', { collection: release.collection })
    await post('confirm', { key: stop.key })
    const [ended] = (await list()).apps.installations
    assert.deepEqual([ended.status, ended.records], ['disconnected', 1])
    assert.equal(await forumVisible(), true)
    assert.deepEqual(await others(a), [topic], 'a disconnect leaves what is there')
    assert.equal(sources.length, 4)
    assert(!JSON.stringify(sources).includes('profile'))
    const message = (await a.ok('history', {})).items.find((m) => m.threadId).id
    await other.ok('logout', {})
    await login(other, 'owner')
    for (const {
      kind,
      items: [item],
    } of sources) {
      const choice = {
        kind,
        item,
        mode: kind === 'github' ? 'all' : kind === 'notion' ? 'capture' : 'expanded',
        message: kind === 'github' ? 'none' : message,
      }
      assert.equal((await call('preview', { ...choice, item: 'other' })).status, 409)
      if (kind === 'linear') {
        const expired = await post('preview', choice)
        now += 121000
        assert.equal((await call('confirm', { key: expired.key })).status, 409)
      }
      const review = await post('preview', choice)
      assert(review.key && review.readers.includes(demo.alice.did))
      assert(!review.approval)
      const { key } = review
      assert.equal(
        (await other.visit('/api/integrations', { action: 'confirm', space, key })).status,
        409,
      )
      const receipt = await post('confirm', { key })
      assert(receipt.connected || receipt.created)
      assert.equal((await call('confirm', { key })).status, 409)
    }
    const sync = async () => (await list()).sources.find((s) => s.kind === 'github').sync
    async function settled() {
      for (let n = 0; n < 80; n++) {
        const value = await sync()
        if (value.health !== 'running') return value
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      assert.fail('GitHub sync still running')
    }
    const status = await settled()
    assert.equal(status.health, 'current')
    assert.equal(status.imported, 1)
    const view = (await a.ok('history', {})).memory
    assert(view.resources.some((x) => x.kind === 'githubThread'))
    for (const kind of ['linear', 'slack', 'notion'])
      assert(view.resources.some((x) => x.source === kind))
    const { bindProject } = await import('../src/client.mjs')
    const owner = bindProject(demo.alice, space)
    await owner.grant(demo.bob.did, 'reader')
    await demo.processAll()
    now += 350000
    hub.tick()
    assert.equal((await settled()).health, 'paused')
    await owner.remove(demo.bob.did)
    await demo.processAll()
    await post('sync', { connection: status.connection })
    assert.equal((await settled()).health, 'current')
    assert.equal((await call('disconnect', { connection: 'old' })).status, 409)
    await post('disconnect', { connection: status.connection })
    assert.equal(await sync(), undefined)
    assert(
      (await a.ok('history', {})).memory.resources.some((x) => x.kind === 'githubThread'),
    )
  },
)

test('a Space that its owner filled up says so, without ending the session', async (t) => {
  const { OwnerFull, SpaceStopped } = await import('../src/room.mjs')
  const { integrations } = await import('../web/integrations.mjs')
  const owner = 'did:web:mira.example.org',
    member = 'did:web:jo.example.org'
  const space = 'at:space/' + owner + '/at.droidspace.project/Firefly'
  const members = [owner, member].map((did) => ({ did, read: true, write: true }))
  let actor, late, refused
  const fail = async () => {
    throw refused
  }
  const opened = nobodyShared({
    members: async () => (late ? members : fail()),
    ownerCatalog: fail,
    snapshotWithMembers: fail,
    snapshotWithCollections: fail,
  })
  const manager = { space, role: 'manager', identifier: owner }
  const hub = integrations([{ kind: 'manager', profile: 'manager', space }], {
    login: async () => ({
      account: { did: owner, open: () => opened },
      session: manager,
    }),
  })
  const browser = await start(t, {
    origin,
    services: [service],
    integrations: hub,
    oauth: {
      begin: async ({ role }) => ({
        url: service,
        finish: async () => ({
          ...{ agent: { did: actor }, identifier: actor, space, role },
          close: async () => {},
        }),
      }),
    },
    open: async ({ agent }) => ({
      ...{ did: agent.did, close: async () => {}, open: () => opened },
      resolve: async (did) => did,
    }),
  })
  async function enter(did, role) {
    actor = did
    const a = browser()
    await a.state()
    await a.ok('login', { role, target: space, service })
    await a.visit('/oauth/callback?code=test')
    return a
  }
  const said = (text, own) => {
    assert.match(text, /nobody can read this Space now/)
    assert.match(text, own ? /You own it/ : /Only its owner can.*did:web:mira/)
    assert.doesNotMatch(text, /[Rr]efresh|membership|sign-in/)
  }
  for (const [did, role] of [
    [member, 'reader'],
    [owner, 'owner'],
  ]) {
    const own = did === owner
    late = false
    refused = new SpaceStopped(owner, own)
    const a = await enter(did, role)
    const info = await a.state()
    said(info.problem, own)
    assert.equal(info.missing, false)
    // It can also stop between the check of the members and the read.
    for (late of [false, true])
      for (const path of ['access', 'history']) {
        const { status, data } = await a.visit('/api/' + path, {})
        if (path === 'access' && late) assert.equal(status, 200)
        else {
          assert.equal(status, 503, path)
          said(data.error, own)
        }
      }
    if (!own) continue
    late = false
    const listing = await a.visit('/api/sources', { action: 'list', space })
    said(listing.data.error, own)
    const grant = await a.visit('/api/preview', { member, access: 'reader' })
    said(grant.data.error, own)
    late = true
    const stop = { action: 'stopApp', space, collection: 'org.example.issue' }
    const stopping = await a.visit('/api/integrations', stop)
    assert.equal(stopping.status, 409)
    said(stopping.data.error, own)
    refused = new OwnerFull()
    const full = await a.visit('/api/integrations', stop)
    assert.equal(full.status, 409)
    assert.match(full.data.error, /Nothing was shared.*droidspace withdraw list/)
  }
})

test('console source inventory isolates projects and rejects mismatched writer profiles before fetching', async () => {
  const { integrations } = await import('../web/integrations.mjs')
  const space = 'at:space/did:web:team.example/at.droidspace.project/maps'
  const row = { space, kind: 'linear', profile: 'team-linear', items: ['MAP-42'] }
  let reads = 0,
    closed = 0
  const hub = integrations([row], {
    login: async () => ({
      session: {
        space: space + '-other',
        role: 'linear',
        identifier: 'did:web:writer.example',
      },
      account: { did: 'did:web:writer.example', close: () => closed++ },
    }),
    options: { linear: { fetch: () => reads++ } },
  })
  assert.deepEqual(await hub.list(space + '-other'), { sources: [] })
  assert.throws(() => integrations([row, { ...row, space: space + '-other' }]))
  assert.throws(() => integrations([{ ...row, kind: 'constructor' }]))
  assert.throws(() => integrations([{ ...row, profile: '../team-linear' }]))
  await assert.rejects(
    hub.change(
      space,
      { kind: 'linear', item: 'MAP-42', mode: 'capture', message: '1'.repeat(64) },
      null,
      () => {},
    ),
    /settings/,
  )
  assert.equal(reads, 0)
  assert.equal(closed, 1)
  await hub.close()
})

test(
  'the console never sends words that the owner’s choice holds back',
  { timeout: 90000 },
  async (t) => {
    const { dispatch } = await import('../src/dispatch.mjs')
    const { integrations } = await import('../web/integrations.mjs')
    const story = await import('./limited.mjs')
    const { collection, conversation, everything, issue, mapping, promised, secret } = story
    const demo = await network()
    t.after(demo.close)
    const { alice, bob, processAll } = demo
    const space = await alice.create('turbine')
    await processAll()
    const as = (account, role) => {
      const session = { role, space, identifier: account.did, profile: 'test' }
      return async (args, value) => {
        const run = (more) =>
          dispatch([...args, ...more], account, session, {
            input: async () => JSON.stringify(value),
            lenses: async () => [],
          })
        const result = await run(['--approve', (await run([])).approval])
        await processAll()
        return result
      }
    }
    await as(alice, 'owner')(['grant', bob.did, 'writer'])
    await bob.open(space).agree()
    const provider = as(bob, 'provider')
    const lens = (await provider(['catalog', 'publish'], mapping())).ref
    const { ref } = await provider(['apps', 'offer', lens.rkey], {
      ...{ app: 'org.example.tracker.app', name: 'Tracker', summary: 'Issues.' },
      ...{ version: 1, choices: [conversation, everything, promised, story.reference] },
    })
    const manager = { space, role: 'manager', identifier: alice.did, profileId: 'test' }
    const hub = integrations([{ kind: 'manager', profile: 'manager', space }], {
      login: async () => ({ account: alice, session: manager }),
    })
    const a = (await start(t, { demo, integrations: hub }))()
    await a.state()
    await a.ok('login', { service: alice.did, target: 'turbine', role: 'owner' })
    await a.state()
    const post = async (body) => {
      const path = body.action === 'list' ? '/api/sources' : '/api/integrations'
      const answer = await a.visit(path, { space, ...body })
      assert.equal(answer.status, 200, answer.raw)
      return answer
    }
    const review = (choice) =>
      post({ action: 'install', publisher: bob.did, key: ref.rkey, choice })
    const install = async (choice) => {
      await post({ action: 'confirm', key: (await review(choice)).data.key })
      await processAll()
    }

    await install('everything')
    const listed = async () => (await post({ action: 'list' })).data.apps.installations[0]
    const { cid } = await listed()
    const capture = ['apps', 'capture', cid]
    const worker = as(bob, 'worker:' + collection)
    const kept = (await worker(capture, issue())).ref
    const titled = (await worker(capture, issue({ id: 'ISSUE-8', title: secret }))).ref
    const words = /quagmire|falsified|invoice/i
    const open = await a.visit('/api/history', {})
    assert.match(open.raw, words, 'the words are there to hold back')
    // Both issues have the same review, so name the record.
    const { id: issueId, passages } = open.data.memory.resources.find(
      (r) => r.ref.rkey === kept.rkey,
    )
    const { citation } = passages.find((p) => p.field === 'review')
    assert.equal((await a.ok('quote', { citation })).found, null, 'the tab has it')
    // A decision cites the words while everyone may read them.
    const plan = ['decision', '--new', 'Plans']
    const { id: decided } = await as(bob, 'writer')(plan, 'Check the bills: ' + citation)

    await install('conversation')
    const linked = await a.visit('/api/history', {})
    assert.deepEqual(linked.data.memory.cited, [{ message: decided, resource: issueId }])
    assert.doesNotMatch(linked.raw, words)
    // A run names what failed by its records. The third was never shared.
    await worker(['apps', 'report', (await listed()).cid], {
      ...{ at: '2026-05-01T12:00:00.000Z', processed: 0, failed: 3, remaining: 0 },
      failing: [kept.rkey, titled.rkey].sort(),
    })
    const wider = await review('everything')
    assert.equal(wider.data.existing.opens.total, 2)
    assert.equal((await review('promised')).data.limit, null)
    const quoted = await a.visit('/api/quote', { citation })
    assert.deepEqual(quoted.data.found.heldBack, {
      fields: ['review'],
      choice: 'conversation',
    })
    const answers = [wider, quoted, await post({ action: 'list' })]
    answers.push(await a.visit('/api/history', {}))
    for (const { status, raw } of answers) {
      assert.equal(status, 200)
      assert.doesNotMatch(raw, words)
    }
    const { memory: view } = answers.at(-1).data
    const { id } = quoted.data.found
    assert(view.resources.some((r) => r.id === id && r.heldBack))
    assert.equal(answers.at(-1).data.shared[0].total, 2)
    assert.deepEqual((await listed()).limit, { fields: conversation.fields })
    for (const { report } of [await listed(), view.apps[0]]) {
      assert.equal(report.failed, 3)
      const titles = report.failing.map((row) => row.title).sort()
      assert.deepEqual(titles, ["The owner's choice holds this title back", issue().title])
      for (const row of report.failing)
        assert(view.resources.some((r) => r.id === row.id && r.title === row.title))
    }

    // An old title goes with a choice that names a part to show instead.
    await install('everything')
    const { old, revised } = story.retitled()
    const { ref: told } = await worker(['apps', 'capture', (await listed()).cid], old)
    const before = (await a.visit('/api/history', {})).data.memory.resources
    const [named] = before.find((r) => r.ref.rkey === told.rkey).passages
    assert.equal(named.text, old.title)
    await install('reference')
    const { cid: narrow } = await listed()
    await worker(['apps', 'capture', narrow], revised)
    // From a later version of the app, with parts that no reader here may show.
    const at = new Date().toISOString()
    const until = new Date(Date.now() + 3600000).toISOString()
    const run = {
      ...{ $type: 'at.droidspace.app.report', space, installation: narrow, at },
      ...{ processed: 0, failed: 1, remaining: 0, failing: [told.rkey] },
      standing: { until, source: 'Zephyrine team' },
      future: old.title,
    }
    const { reportKey, reportSchema } = await import('../src/apps.mjs')
    await bob.open(space).createAdditional(reportSchema, reportKey(run), run, () => true)
    await processAll()
    const held = await a.visit('/api/quote', { citation: named.citation })
    assert.deepEqual(held.data.found.heldBack.fields, ['title'])
    for (const answer of [
      held,
      await review('everything'),
      await post({ action: 'list' }),
      await a.visit('/api/history', {}),
    ]) {
      assert.equal(answer.status, 200)
      assert.doesNotMatch(answer.raw, story.gossip)
    }
    const { report, note } = await listed()
    assert.equal(report.failing[0].title, revised.title)
    assert.deepEqual(report.standing, { until, state: 'current', heldBack: ['source'] })
    assert.match(note, /can't show/)

    // Its writer withdraws it. A tab that asks again gets no version of it.
    const { recordId } = await import('../src/model.mjs')
    const take = as(bob, 'withdraw:' + collection)
    assert.equal((await take(['withdraw', recordId(told)])).versions, 2)
    const again = await a.visit('/api/quote', { citation: named.citation })
    const never = await a.visit('/api/quote', { citation: 'dsc1_' + '0'.repeat(64) })
    assert.deepEqual([again.status, again.raw], [never.status, never.raw])
    for (const answer of [
      await post({ action: 'list' }),
      await a.visit('/api/history', {}),
    ])
      assert.doesNotMatch(answer.raw, /zephyrine|tracker\.example\.org\/10/i)
    assert(!('failing' in (await listed()).report))

    // Only one whole citation, and only for someone who may read the Space.
    for (const body of [{}, { citation: 'dsc1_x' }, { citation, more: 'x' }])
      assert.equal((await a.visit('/api/quote', body)).status, 400)
    const stranger = (await start(t, { demo }))()
    await stranger.state()
    assert.equal((await stranger.visit('/api/quote', { citation })).status, 403)

    // The page lists apps by itself while someone looks. That blocks nobody: a failed
    // access check would end the session, and a click would be refused.
    const { list } = hub
    const waiting = []
    hub.list = async (...args) => {
      await new Promise((go) => waiting.push(go))
      return await list(...args)
    }
    const ask = () => a.visit('/api/sources', { space, action: 'list' })
    const slowly = async (n) => {
      const answers = Array.from({ length: n }, ask)
      while (waiting.length < n) await new Promise((go) => setTimeout(go, 5))
      return { answers, go: () => waiting.splice(0).forEach((each) => each()) }
    }
    for (const [path, action] of [
      ['integrations', 'list'],
      ['sources', 'sync'],
    ])
      assert.equal((await a.visit('/api/' + path, { space, action })).status, 400)
    const slow = await slowly(3)
    assert.equal((await ask()).status, 409, 'but not without end')
    assert.equal((await a.visit('/api/access', {})).status, 200)
    assert.equal((await a.visit('/api/history', {})).status, 200)
    const { key } = (await review('everything')).data
    await post({ action: 'confirm', key })
    slow.go()
    for (const { status, data } of await Promise.all(slow.answers)) {
      assert.equal(status, 200)
      assert.equal(data.apps.installations[0].choice, 'everything')
    }
    const last = await slowly(1)
    await a.ok('logout', {})
    last.go()
    const [late] = await Promise.all(last.answers)
    assert.equal(late.status, 401, 'nobody is signed in any more')
    assert.doesNotMatch(late.raw, /Tracker/)
  },
)
