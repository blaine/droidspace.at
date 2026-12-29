import './loopback.mjs'
import { PasswordSession } from '@atproto/lex-password-session'
import { bindProject } from '../src/client.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { fromAgent } from '../src/transport.mjs'
import { createOAuth } from '../web/oauth.mjs'
import { consent } from './consent.mjs'

const origin = 'https://console.example.org'

test('hosted OAuth on a disposable PDS', { timeout: 30000 }, async (t) => {
  const net = await TestNetworkNoAppView.create()
  t.after(() => net.close())
  const opts = { allowHttp: true, plcDirectoryUrl: net.plc.url }
  const oauth = createOAuth(origin, opts)
  t.after(() => oauth.close())
  // Replace only discovery of the console metadata at its fictional public
  // HTTPS origin. The PDS still validates it and drives the actual OAuth flow.
  const manager = net.pds.ctx.oauthProvider.clientManager
  let info
  t.mock.method(manager.metadataGetter, 'get', async (uri) => {
    info = oauth.metadata(new URL(uri))
    assert(info)
    return manager.validateClientMetadata(uri, info)
  })
  const password = randomUUID()
  const handle = 'webalice.test'
  const { data } = await net.pds.getAgent().com.atproto.server.createAccount({
    handle,
    password,
    email: handle + '@example.invalid',
  })
  const directory = await oauth.begin({
    service: net.pds.url,
    target: 'self',
    role: 'directory',
  })
  assert.equal(info.scope, 'atproto')
  const directoryApproval = await consent(
    new URL(directory.url),
    handle,
    password,
    info.scope,
  )
  const identity = await directory.finish(directoryApproval.searchParams)
  assert.equal(identity.identifier, data.did)
  assert.equal(identity.space, null)
  await identity.close()
  const pending = await oauth.begin({
    service: net.pds.url,
    target: 'garden',
    role: 'owner',
  })
  assert.equal(info.token_endpoint_auth_method, 'none')
  // An owner asks for the new permission, at an address that no server has seen before.
  assert.match(info.scope, / space:\S+formerList&action=create&action=update$/)
  const [, id] = /client\/(.*)\.json$/.exec(info.client_id)
  assert.equal(Buffer.from(id, 'base64url').toString(), '["garden","owner",2]')
  assert.equal(oauth.metadata(new URL(info.client_id + '?other')), null)
  assert.equal(oauth.metadata(new URL(info.client_id.replace('console.', 'other.'))), null)
  const next = await consent(new URL(pending.url), handle, password, info.scope)
  assert.equal(next.searchParams.get('redirect_uri'), origin + '/oauth/callback')
  const params = new URLSearchParams()
  for (const k of ['code', 'iss', 'state']) params.set(k, next.searchParams.get(k))
  const wrong = new URLSearchParams(params)
  wrong.set('state', 'unknown')
  await assert.rejects(pending.finish(wrong))
  const session = await pending.finish(params)
  assert.equal(session.identifier, data.did)
  await assert.rejects(pending.finish(params))
  const account = fromAgent(session.agent, { didResolver: createDidResolver(opts) })
  assert.equal(await account.create('garden'), session.space)
  const project = account.open(session.space)
  assert.equal((await project.members()).length, 1)
  const other = 'webbob.test'
  const member = (
    await net.pds.getAgent().com.atproto.server.createAccount({
      handle: other,
      password,
      email: other + '@example.invalid',
    })
  ).data.did
  await account.open(session.space).grant(member, 'reader')
  await net.processAll()
  assert.equal((await project.members()).length, 2)
  await assert.rejects(account.create('another'))
  const draft = {
    threadKey: 'demo',
    turnKey: 'one',
    title: 'Example',
    prompt: 'Test',
    reply: 'Synthetic',
  }
  await assert.rejects(bindProject(account, session.space).append(draft, () => true))
  const full = await PasswordSession.login({
    service: net.pds.url,
    identifier: handle,
    password,
  })
  await bindProject(
    fromAgent(full, { didResolver: createDidResolver(opts) }),
    session.space,
  ).append(draft, () => true)
  await net.processAll()
  // This PDS still returns the entire repository when accessing membership.
  // Re-evaluate the privacy notice when the underlying behavior changes.
  assert.equal((await project.snapshot()).snapshot.records.length, 3)
  await full.logout()
  const guest = await oauth.begin({
    service: net.pds.url,
    target: session.space,
    role: 'reader',
  })
  assert(!info.scope.includes('manage='))
  const approve = await consent(new URL(guest.url), other, password, info.scope)
  const guestParams = new URLSearchParams()
  for (const k of ['code', 'iss', 'state']) guestParams.set(k, approve.searchParams.get(k))
  const visitor = await guest.finish(guestParams)
  assert.equal(visitor.space, session.space)
  assert.equal(visitor.identifier, member)
  const remote = fromAgent(visitor.agent, { didResolver: createDidResolver(opts) }).open(
    visitor.space,
  )
  assert.equal((await remote.members()).length, 2)
  await visitor.close()
  await project.remove(member)
  await session.close()
  await assert.rejects(session.agent.getTokenInfo(false))
})

test('production web adapter rejects unsafe services and noncanonical metadata', async (t) => {
  assert.throws(() => createOAuth('http://console.example.org'))
  const oauth = createOAuth(origin)
  t.after(() => oauth.close())
  for (const service of [
    'http://127.0.0.1',
    'https://127.0.0.1',
    'https://example.org/path',
    'https://name@example.org',
    'https://example.org:3030',
  ]) {
    await assert.rejects(oauth.begin({ service, role: 'owner', target: 'demo' }))
  }
  for (const url of ['/oauth/client/not-json.json', '/oauth/client/', '/unknown']) {
    assert.equal(oauth.metadata(new URL(url, origin)), null)
  }
})
