import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { pairMetadata } from '../src/pair-metadata.mjs'
import { createPairing } from '../web/pair.mjs'
import { loginTarget } from '../src/profile.mjs'

const origin = 'https://console.example.org'
const space = 'at:space/did:web:owner.example.org/at.droidspace.project/garden'
const iss = 'https://pds.example.org'
const credentials = () => ({
  state: randomBytes(16).toString('base64url'),
  secret: randomBytes(32).toString('hex'),
})
const success = (state) => new URLSearchParams({ state, iss, code: 'cod-1234' })

test('pairing metadata limits management to explicit owner grants for canonical current Spaces', () => {
  const broker = createPairing({ origin })
  for (const role of ['reader', 'writer']) {
    const info = pairMetadata(origin, space, role)
    // For a writer, test/stored-scopes.test.mjs has the exact text.
    const asked = loginTarget(space, role).scope
    if (role === 'reader') assert.equal(info.scope, asked)
    for (const scope of asked.split(' ')) assert(info.scope.split(' ').includes(scope))
    assert.equal(info.client_name, 'Droidspace for bb')
    assert(!info.scope.includes('manage='))
    assert.deepEqual(info.redirect_uris, [origin + '/pair/callback'])
    assert.deepEqual(broker.metadata(new URL(info.client_id)), info)
    for (const url of [
      info.client_id + '?state=x',
      info.client_id.replace('console.', 'other.'),
      info.client_id.replace('/pair/', '/oauth/'),
      info.client_id.replace('.json', '=.json'),
    ]) {
      assert.equal(broker.metadata(new URL(url)), null)
    }
  }
  assert.throws(() => pairMetadata(origin, 'garden', 'owner'))
  const owner = pairMetadata(origin, space, 'owner')
  assert.match(owner.scope, /manage=create/)
  assert.deepEqual(broker.metadata(new URL(owner.client_id)), owner)
  assert.throws(() =>
    pairMetadata(origin, space.replace('at.droidspace', 'app.getbb'), 'owner'),
  )
  assert.throws(() => pairMetadata(origin, 'garden', 'writer'))
  assert.throws(() => pairMetadata('http://console.example.org', space, 'reader'))
  const id = Buffer.from(JSON.stringify(['garden', 'owner'])).toString('base64url')
  assert.equal(broker.metadata(new URL(origin + '/pair/client/' + id + '.json')), null)
})

test('callback and retrieval are one-shot and bound to separate pairing credentials', () => {
  const b = createPairing({ origin })
  const a = credentials(),
    other = credentials()
  assert.equal(b.callback(success(a.state)), false)
  b.register(a)
  b.register(other)
  assert.deepEqual(b.poll(a), { status: 'pending' })
  const forged = { state: a.state, secret: other.secret }
  assert.throws(() => b.register(forged))
  assert.throws(() => b.poll(forged))
  assert.equal(b.callback(success(a.state)), true)
  assert.equal(b.callback(success(a.state)), false)
  assert.throws(() => b.poll(forged))
  assert.deepEqual(b.poll(other), { status: 'pending' })
  assert.deepEqual(b.poll(a), { status: 'ready', params: success(a.state).toString() })
  assert.throws(() => b.poll(a))
  assert.throws(() => b.register(forged))
  assert.equal(b.callback(success(a.state)), false)
})

test('reject malformed callbacks and credentials, relay errors without ancillary text', () => {
  const b = createPairing({ origin })
  const a = credentials()
  for (const bad of [
    null,
    {},
    { ...a, secret: 'short' },
    { ...a, state: 'short' },
    { ...a, access_token: 'abc' },
  ]) {
    assert.throws(() => b.register(bad))
    assert.throws(() => b.poll(bad))
  }
  b.register(a)
  const params = success(a.state)
  for (const key of [
    'code',
    'state',
    'iss',
    'error',
    'access_token',
    'refresh_token',
    'error_uri',
  ]) {
    const copy = new URLSearchParams(params)
    copy.append(key, 'unwanted')
    assert.equal(b.callback(copy), false)
  }
  for (const invalid of [
    'http://localhost',
    'http://pds.example.org',
    'https://user@example.org',
    'https://pds.example.org/',
    'invalid',
  ]) {
    const copy = new URLSearchParams(params)
    copy.set('iss', invalid)
    assert.equal(b.callback(copy), false)
  }
  assert.equal(b.callback(new URLSearchParams({ state: a.state, iss })), false)
  const denial = { state: a.state, iss, error: 'access_denied' }
  assert.equal(
    b.callback(new URLSearchParams({ ...denial, error_description: 'untrusted text' })),
    true,
  )
  assert.deepEqual(Object.fromEntries(new URLSearchParams(b.poll(a).params)), denial)
})

test('expiry covers unclaimed results and pending flows and frees bounded capacity', () => {
  let now = 0
  const b = createPairing({ origin, clock: () => now })
  const a = credentials(),
    other = credentials()
  b.register(a)
  b.register(other)
  for (let i = 2; i < 128; i++) b.register(credentials())
  assert.throws(() => b.register(credentials()))
  now = 179999
  assert(b.callback(success(a.state)))
  now++
  assert.throws(() => b.poll(a))
  assert.equal(b.callback(success(other.state)), false)
  b.register(credentials())
})
