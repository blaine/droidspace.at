import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { once } from 'node:events'
import { network } from './network.mjs'
import { createConsole } from '../web/server.mjs'

const origin = 'https://console.example.org'
const service = 'https://pds.example.org'
async function start(t, config) {
  const app = createConsole(config)
  t.after(() => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const port = app.server.address().port
  const root = config.origin ?? 'http://127.0.0.1:' + port
  return function browser() {
    let cookie, csrf
    async function visit(path, body, headers = {}) {
      return new Promise((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port,
            path,
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              host: new URL(root).host,
              ...(cookie ? { cookie } : {}),
              ...(body === undefined
                ? {}
                : {
                    origin: root,
                    'content-type': 'application/json',
                    'x-csrf-token': csrf ?? '',
                  }),
              ...headers,
            },
          },
          (res) => {
            if (res.headers['set-cookie'])
              cookie = res.headers['set-cookie'][0].split(';')[0]
            let raw = ''
            res
              .setEncoding('utf8')
              .on('data', (d) => (raw += d))
              .on('end', () => {
                const data = res.headers['content-type']?.startsWith('application/json')
                  ? JSON.parse(raw)
                  : raw
                if (data.csrf) csrf = data.csrf
                resolve({ data, status: res.statusCode, headers: res.headers, raw })
              })
          },
        )
        req.on('error', reject)
        req.end(body === undefined ? undefined : JSON.stringify(body))
      })
    }
    async function ok(path, body) {
      const r = await visit('/api/' + path, body)
      assert.equal(r.status, 200, r.raw)
      return r.data
    }
    return { visit, ok, state: () => ok('state') }
  }
}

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
    await accept(a, await change(a, bob.did, 'reader'))
    assert.equal(await access(), false)
    const removal = await change(a, bob.did, 'none')
    now += 121000
    assert.equal(
      (await a.visit('/api/confirm', { approval: removal.approval })).status,
      409,
    )
    await accept(a, await change(a, bob.did, 'none'))
    assert.equal((await b.state()).members, null)
    await a.ok('logout', {})
    assert.equal((await a.state()).account, null)
    assert.ok((await other.state()).account)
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
    open: () => ({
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
    reads = 0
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
      open: () => ({
        members: async () => roster,
        snapshotWithMembers: async () => {
          reads++
          return { members: duringRead ?? roster, result: { snapshot: { space, records: [] }, revisions: new Map() } }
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
  assert.equal((await a.visit('/api/history', {})).status, 403)
  roster.push({ did: 'did:web:sam.example.org', read: true, write: false })
  assert.equal((await a.visit('/api/accept', { approval: info.approval })).status, 409)
  assert.equal(reads, 0)
  const next = await a.state()
  await a.ok('accept', { approval: next.approval })
  assert.equal((await a.state()).invitation, undefined)
  await a.ok('history', {})
  assert.equal(reads, 1)
  duringRead = [...roster, { did: 'did:web:late.example.org', read: true, write: false }]
  assert.equal((await a.visit('/api/history', {})).status, 403)
  assert.equal((await a.state()).invitation, 'review')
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
      open: () => ({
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
