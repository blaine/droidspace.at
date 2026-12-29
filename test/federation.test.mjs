import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { createConsole } from '../web/server.mjs'
import { directory } from '../web/directory.mjs'
import { checkEndpoints, publicOrigin, identityService } from '../web/oauth.mjs'
import { createPairing } from '../web/pair.mjs'
import { nobodyShared } from './web-browser.mjs'

const origin = 'https://console.example.org'
const service = 'https://pds.example.org'
const issuer = 'https://auth.example.org'
const handle = 'alice.example.org'
const did = 'did:web:' + handle
const space = 'at:space/' + did + '/at.droidspace.project/garden'
const login = { service: '@Alice.example.org', role: 'owner', target: 'garden' }
function identity(endpoint = service) {
  return {
    did,
    handle,
    didDoc: {
      id: did,
      service: [
        {
          id: did + '#atproto_pds',
          type: 'AtprotoPersonalDataServer',
          serviceEndpoint: endpoint,
        },
      ],
    },
  }
}

test('discovery rejects ambiguous or unsafe PDS and OAuth endpoints', () => {
  assert.equal(identityService(identity(service + '/'), handle), service)
  const duplicate = identity()
  duplicate.didDoc.service.push({ ...duplicate.didDoc.service[0], id: '#atproto_pds' })
  assert.throws(() => identityService(duplicate, handle))
  assert.throws(() => identityService(identity(), 'other.example.org'))
  assert.throws(() => identityService(identity(), 'did:web:other.example.org'))
  checkEndpoints({ issuer, authorization_endpoint: issuer + '/authorize' }, issuer)
  for (const bad of [
    'http://pds.example.org',
    'https://localhost',
    'https://a.local',
    'https://[::1]',
    'https://127.1',
    'https://10.0.0.1',
    'https://8.8.8.8',
    'https://user@pds.example.org',
    service + ':8080',
    service + '/path',
    service + '?x',
    service + '#x',
  ]) {
    assert.equal(publicOrigin(bad), false, bad)
    assert.throws(() => identityService(identity(bad), handle))
    assert.throws(() => checkEndpoints({ issuer, token_endpoint: bad }, issuer))
  }
  assert.throws(() =>
    checkEndpoints({ issuer, authorization_endpoint: service + '/authorize' }, issuer),
  )
})

async function fixture(t, options = {}) {
  const current = { identity: identity(), subject: did, starts: 0, closed: 0 }
  const recent = directory(':memory:')
  const oauth = {
    resolve: async () => current.identity,
    async begin(fields) {
      current.starts++
      current.fields = fields
      if (current.error) throw Error('remote secret')
      return {
        url: issuer + '/authorize',
        finish: async () => ({
          identifier: current.subject,
          issuer,
          role: fields.role,
          space,
          close: async () => {
            current.closed++
          },
        }),
      }
    },
  }
  const open = async () => ({
    did,
    close: async () => {},
    open: () => nobodyShared({ members: async () => [{ did, read: true, write: true }] }),
  })
  const app = createConsole({ origin, recent, oauth, open, federated: true, ...options })
  t.after(async () => {
    await app.shutdown()
    recent.close()
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  let cookie, csrf
  async function visit(path, body) {
    const headers = { host: new URL(origin).host }
    if (cookie && !path.startsWith('/pair/')) headers.cookie = cookie
    if (body)
      Object.assign(headers, {
        origin,
        'x-csrf-token': csrf,
        'content-type': 'application/json',
      })
    if (path.startsWith('/pair/')) {
      delete headers.origin
      delete headers['x-csrf-token']
    }
    const req = request({
      host: '127.0.0.1',
      port: app.server.address().port,
      path,
      headers,
      method: body ? 'POST' : 'GET',
    })
    req.end(body && JSON.stringify(body))
    const [res] = await once(req, 'response')
    if (res.headers['set-cookie']) cookie = res.headers['set-cookie'][0].split(';')[0]
    let raw = ''
    for await (const part of res) raw += part
    const data = raw && JSON.parse(raw)
    if (data.csrf) csrf = data.csrf
    return { status: res.statusCode, location: res.headers.location, data }
  }
  const state = async () => (await visit('/api/state')).data
  await state()
  return Object.assign(current, {
    visit,
    state,
    login: (fields = login) => visit('/api/login', fields),
    finish: () => visit('/oauth/callback?code=fake'),
  })
}

test('restricted by default, federated discovery never accepts a new raw origin', async (t) => {
  assert.throws(() => createConsole({ origin, oauth: {} }))
  const restricted = await fixture(t, { federated: false, services: [issuer] })
  assert.match((await restricted.login()).data.error, /restricts/)
  assert.equal(restricted.starts, 0)
  const b = await fixture(t)
  for (const input of [
    service,
    'did:web:alice.example.org',
    'http://localhost',
    'alice.example.org/path',
  ]) {
    assert.equal((await b.login({ ...login, service: input })).status, 400)
  }
  assert.equal(b.starts, 0)
  b.error = true
  const failure = await b.login()
  assert.match(failure.data.error, /OAuth/)
  assert.doesNotMatch(failure.data.error, /secret/)
})

test('callback rejects changed subject, handle or PDS even for directory access', async (t) => {
  const b = await fixture(t)
  for (const change of [
    { subject: 'did:web:bob.example.org' },
    { identity: identity(issuer) },
    { identity: { ...identity(), handle: 'bob.example.org' } },
  ]) {
    b.subject = did
    b.identity = identity()
    assert.equal(
      (await b.login({ ...login, role: 'directory', target: 'self' })).status,
      200,
    )
    assert.equal(b.fields.did, did)
    Object.assign(b, change)
    assert.equal((await b.finish()).location, '/?failed=1')
    assert.equal((await b.state()).identity, null)
  }
  assert.equal(b.closed, 3)
})

test('saved Space selects only an exact live binding, including parked grants', async (t) => {
  const b = await fixture(t)
  assert.equal((await b.login()).status, 200)
  assert.equal(b.fields.service, service)
  assert.equal((await b.finish()).location, '/')
  const active = await b.state()
  assert.match(active.setupLink, /#bb=/)
  assert.equal((await b.visit('/api/switch', {})).status, 200)
  assert.deepEqual((await b.state()).spaces, [{ space, role: 'owner', service }])
  const saved = { ...login, service }
  assert.equal((await b.login({ ...saved, target: 'other' })).status, 400)
  b.identity = identity(issuer)
  assert.deepEqual((await b.state()).spaces, [])
  assert.equal((await b.login(saved)).status, 400)
  b.identity = identity()
  assert.equal((await b.login(saved)).data.url, '/')
  assert.equal(b.starts, 1)
})

test('pairing accepts only the verified issuer, which may differ from the PDS', () => {
  const broker = createPairing({ origin })
  const credentials = { secret: 'a'.repeat(64), state: 'b'.repeat(32) }
  broker.register(credentials, issuer)
  const callback = (iss) =>
    broker.callback(new URLSearchParams({ iss, state: credentials.state, code: 'fake' }))
  assert.equal(callback(service), false)
  assert.equal(callback('https://127.0.0.1'), false)
  assert.equal(callback(issuer), true)
  assert.equal(broker.poll(credentials).status, 'ready')
})

test('a setup link cannot be claimed after the verified account moves', async (t) => {
  const b = await fixture(t)
  await b.login()
  await b.finish()
  const code = new URL((await b.state()).setupLink).hash.slice(4)
  b.identity = identity(issuer)
  assert.equal((await b.visit('/pair/claim', { code })).status, 400)
  b.identity = identity()
  assert.equal((await b.visit('/pair/claim', { code })).status, 400)
  const fresh = new URL((await b.state()).setupLink).hash.slice(4)
  const claim = await b.visit('/pair/claim', { code: fresh })
  assert.equal(claim.status, 200)
  assert.equal(claim.data.identifier, did)
  assert.equal(claim.data.service, service)
})

test(
  'OAuth rejects a real disposable grant for a different DID',
  { timeout: 30000 },
  async (t) => {
    const { TestNetworkNoAppView } = await import('@atproto/dev-env')
    const { randomUUID } = await import('node:crypto')
    const { createOAuth } = await import('../web/oauth.mjs')
    const { consent } = await import('./consent.mjs')
    const net = await TestNetworkNoAppView.create()
    t.after(() => net.close())
    const oauth = createOAuth(origin, { allowHttp: true, plcDirectoryUrl: net.plc.url })
    t.after(() => oauth.close())
    const manager = net.pds.ctx.oauthProvider.clientManager
    t.mock.method(manager.metadataGetter, 'get', async (uri) =>
      manager.validateClientMetadata(uri, oauth.metadata(new URL(uri))),
    )
    const password = randomUUID()
    const account = 'federation.test'
    await net.pds.getAgent().com.atproto.server.createAccount({
      handle: account,
      password,
      email: account + '@example.invalid',
    })
    const pending = await oauth.begin({
      service: net.pds.url,
      did,
      target: 'self',
      role: 'directory',
    })
    const approval = await consent(new URL(pending.url), account, password, 'atproto')
    await assert.rejects(pending.finish(approval.searchParams), (error) =>
      error.cause?.errors?.some((e) => e.message === 'Unexpected OAuth grant'),
    )
  },
)
