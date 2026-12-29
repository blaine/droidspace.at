import './loopback.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { PasswordSession } from '@atproto/lex-password-session'
import { SpaceClient } from '@atproto/lex-space'
import { createDidResolver } from '@atproto-labs/did-resolver'
import { fromAgent } from '../src/transport.mjs'
import { loginTarget, logout, profileFile, restore } from '../src/profile.mjs'
import { beginRemote } from '../src/remote.mjs'
import { createPairing } from '../web/pair.mjs'
import { consent } from './consent.mjs'

const origin = 'https://console.example.org'
test('remote pairing rejects untrusted origins, owner roles and malformed credentials before dispatch', async () => {
  const config = {
    origin,
    service: 'https://pds.example.org',
    role: 'writer',
    identifier: 'did:web:user.example.org',
  }
  for (const extra of [
    { origin: 'http://127.0.0.1' },
    { service: 'https://pds.example.org/login' },
    { role: 'owner' },
    { identifier: 'handle.test' },
    { secret: 'bad' },
  ])
    await assert.rejects(beginRemote({ ...config, ...extra }), /origin|role|secret/)
})

test(
  'remote pairing stages a bound OAuth grant until local approval',
  { timeout: 45000 },
  async (t) => {
    const oldHome = process.env.HOME
    const home = mkdtempSync(join(tmpdir(), 'droidspace-pair-'))
    process.env.HOME = home
    t.after(() => {
      if (oldHome === undefined) delete process.env.HOME
      else process.env.HOME = oldHome
      rmSync(home, { recursive: true, force: true })
    })
    const net = await TestNetworkNoAppView.create({ extraPdses: 1 })
    t.after(() => net.close())
    const broker = createPairing({ origin, allowHttp: true })
    const opts = { allowHttp: true, plcDirectoryUrl: net.plc.url }
    const didResolver = createDidResolver(opts)
    // The broker is in-process. Grant issuance, code exchange, token checks,
    // private membership and revocation all use real loopback services.
    let registered, pushed
    const testing = {
      ...opts,
      didResolver,
      async pairFetch(url, init) {
        assert.equal(init.method, 'POST')
        assert.equal(init.redirect, 'error')
        const data = JSON.parse(init.body)
        if (url === origin + '/pair/register') {
          pushed = data.requestUri
          delete data.requestUri
          registered = data.secret
          broker.register(data)
          return new Response(null, { status: 204 })
        }
        assert.equal(url, origin + '/pair/poll')
        return Response.json(broker.poll(data))
      },
    }
    const pds = net.extraPdses[0]
    const manager = pds.ctx.oauthProvider.clientManager
    let metadata
    t.mock.method(manager.metadataGetter, 'get', async (uri) => {
      metadata = broker.metadata(new URL(uri))
      return manager.validateClientMetadata(uri, metadata)
    })
    const password = randomUUID()
    async function create(server, handle) {
      const { data } = await server.getAgent().com.atproto.server.createAccount({
        handle,
        email: handle + '@example.invalid',
        password,
      })
      return data.did
    }
    const ownerId = await create(net.pds, 'dsadmin.test')
    const admin = await PasswordSession.login({
      service: net.pds.url,
      identifier: 'dsadmin.test',
      password,
    })
    const owner = fromAgent(admin, { didResolver })
    const space = await owner.create('garden')
    const project = owner.open(space)
    const handle = 'dsremote.test2'
    const identifier = await create(pds, handle)
    const config = {
      origin,
      profile: 'garden',
      space,
      identifier,
      role: 'writer',
      service: pds.url,
    }
    const file = profileFile(config.profile)
    async function pair(extra = {}, options = testing, user = handle) {
      const attempt = await beginRemote({ ...config, ...extra }, options)
      t.after(() => attempt.cancel())
      assert.equal(await attempt.poll(), false)
      await assert.rejects(attempt.approve(), /sign-in/)
      const login = new URL(attempt.url)
      if (extra.browser) {
        assert.match(pushed, /^urn:ietf:params:oauth:request_uri:/)
        const reconstructed = new URL(login.pathname, login.origin)
        reconstructed.searchParams.set('client_id', metadata.client_id)
        reconstructed.searchParams.set('request_uri', pushed)
        assert.equal(reconstructed.href, login.href)
      } else assert.equal(pushed, undefined)
      // The metadata lists more for a writer: the scope of an older bb too.
      const asked = { ...config, ...extra }
      const { scope } = loginTarget(asked.space, asked.role)
      const next = await consent(login, user, password, scope)
      assert.equal(next.searchParams.get('redirect_uri'), origin + '/pair/callback')
      const params = new URLSearchParams()
      for (const key of ['code', 'iss', 'state'])
        params.set(key, next.searchParams.get(key))
      assert(broker.callback(params))
      return attempt
    }

    const ownerManager = net.pds.ctx.oauthProvider.clientManager
    t.mock.method(ownerManager.metadataGetter, 'get', async (uri) => {
      metadata = broker.metadata(new URL(uri))
      return ownerManager.validateClientMetadata(uri, metadata)
    })
    const newSpace = space.replace(/garden$/, 'firefly')
    const setup = {
      role: 'owner',
      create: true,
      identifier: ownerId,
      service: net.pds.url,
      space: newSpace,
      profile: 'firefly',
    }
    await assert.rejects(beginRemote({ ...config, ...setup, identifier }, testing), /role/)
    const createOwner = () => pair(setup, testing, 'dsadmin.test')
    const unconfirmed = await createOwner()
    assert(await unconfirmed.poll())
    assert(unconfirmed.needsCreation())
    await assert.rejects(unconfirmed.approve(), /action/)
    assert(!existsSync(profileFile('firefly')))
    const creating = await createOwner()
    assert(await creating.poll())
    assert(creating.needsCreation())
    assert.equal((await creating.approve(true)).space, newSpace)
    const restored = await restore('firefly', opts)
    assert.equal(restored.role, 'owner')
    const managed = fromAgent(restored.agent, { didResolver }).open(newSpace)
    await managed.grant(identifier, 'reader')
    assert.equal((await managed.members()).length, 2)
    await logout('firefly', opts)
    const existing = await createOwner()
    assert(await existing.poll())
    assert(!existing.needsCreation())
    assert.equal(existing.members().length, 2)
    await assert.rejects(existing.approve(true), /action/)

    await assert.rejects(
      (await pair({ invited: true })).poll(),
      (e) => e.reason === 'membership',
    )
    await project.grant(identifier, 'reader')
    await net.processAll()
    await assert.rejects((await pair()).poll(), /Membership/)
    await assert.rejects((await pair({ identifier: owner.did })).poll(), /account/)
    // The owner's records are larger than one answer can be. Nobody gains from another try.
    const tooLarge = Object.assign(Error('Response too large'), { statusCode: 502 })
    const stopped = t.mock.method(SpaceClient.prototype, 'getRepo', async () => {
      throw Error('fetch failed', { cause: tooLarge })
    })
    await assert.rejects(
      (await pair({ role: 'reader', invited: true })).poll(),
      (e) => e.reason === 'stopped' && /Only its owner can change that/.test(e.message),
    )
    stopped.mock.restore()
    assert(!existsSync(file))
    const reader = await pair({ role: 'reader', browser: true })
    assert(await reader.poll())
    assert.equal(reader.members().length, 2)
    await reader.cancel()
    await assert.rejects(reader.approve(), /cancelled/)
    assert(!existsSync(file))
    await project.grant(identifier, 'writer')
    await net.processAll()
    await assert.rejects(
      (await pair({ role: 'reader', invited: true })).poll(),
      /Membership/,
    )
    await assert.rejects(
      beginRemote({ ...config, identifier: ownerId, invited: true }, testing),
      /role/,
    )
    let offline = false
    const resume = await pair(
      { invited: true },
      {
        ...testing,
        fetch: (...args) => (offline ? Promise.reject(Error('offline')) : fetch(...args)),
        pairFetch: (url, init) =>
          offline ? Promise.reject(Error('offline')) : testing.pairFetch(url, init),
      },
    )
    offline = true
    await assert.rejects(resume.poll(), (e) => e.reason === 'retry')
    await assert.rejects(resume.approve(), /sign-in/)
    offline = false
    assert.equal(await resume.poll(), true)
    offline = true
    await assert.rejects(resume.approve(), (e) => e.reason === 'recheck')
    await assert.rejects(resume.approve(), /sign-in/)
    offline = false
    assert.equal(await resume.poll(), true)
    await resume.cancel()
    const late = await pair(
      {},
      {
        ...testing,
        async fetch(...args) {
          const response = await fetch(...args)
          if (response.ok && new URL(response.url).pathname === '/oauth/token')
            await late.cancel()
          return response
        },
      },
    )
    await assert.rejects(late.poll(), /cancelled/)
    await assert.rejects(late.approve(), /cancelled/)
    assert(!existsSync(file))
    const interrupted = await pair()
    assert(await interrupted.poll())
    const saving = interrupted.approve()
    await interrupted.cancel()
    await assert.rejects(saving, /cancelled/)
    assert(!existsSync(file))

    const pending = await pair()
    assert(await pending.poll())
    const other = await create(net.pds, 'dsanother.test')
    await project.grant(other, 'reader')
    await net.processAll()
    await assert.rejects(pending.approve(), /Membership changed/)
    await assert.rejects(pending.approve(), /sign-in/)
    assert.equal(await pending.poll(), true)
    assert.equal(pending.members().length, 3)
    await pending.cancel()
    assert(!existsSync(file))

    const secret = randomBytes(32).toString('hex')
    const accepted = await pair({ secret })
    assert.equal(registered, secret)
    assert(await accepted.poll())
    assert(!existsSync(file))
    assert.deepEqual(await accepted.approve(), {
      profile: config.profile,
      identifier,
      space,
    })
    assert(!readFileSync(file, 'utf8').includes(secret))
    await assert.rejects(accepted.approve(), /cancelled/)
    await assert.rejects(beginRemote(config, testing), /exists/)
    const session = await restore(config.profile, opts)
    assert.equal(session.identifier, identifier)
    assert.equal(session.role, 'writer')
    assert.equal((await session.agent.getTokenInfo(true)).sub, identifier)
    assert.equal(
      (await fromAgent(session.agent, { didResolver }).open(space).members()).length,
      3,
    )
    await logout(config.profile, opts)
    assert(!existsSync(file))
    await admin.logout()
  },
)
