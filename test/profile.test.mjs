import './loopback.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  rmSync,
  statSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { createDidResolver } from '@atproto-labs/did-resolver'
import {
  login,
  restore,
  logout,
  profileFile,
  loginTarget,
  verifyGrant,
  targetSpace,
  ProfileError,
  pairedConsole,
} from '../src/profile.mjs'
import { fromAgent } from '../src/transport.mjs'
import { exitCode, explain } from '../src/dispatch.mjs'
import { consent } from './consent.mjs'

test(
  'browser OAuth grants access to only one project, including after restore',
  { timeout: 45000 },
  async (t) => {
    const home = mkdtempSync(join(tmpdir(), 'droidspace-auth-'))
    const old = process.env.HOME
    process.env.HOME = home
    t.after(() => {
      process.env.HOME = old
      rmSync(home, { recursive: true, force: true })
    })
    const net = await TestNetworkNoAppView.create({ extraPdses: 1 })
    t.after(() => net.close())
    const opts = { plcDirectoryUrl: net.plc.url, allowHttp: true }
    const didResolver = createDidResolver(opts)
    async function account(pds, handle) {
      const password = randomUUID()
      const { data } = await pds.getAgent().com.atproto.server.createAccount({
        handle,
        password,
        email: handle + '@example.invalid',
      })
      return { did: data.did, handle, password, service: pds.url }
    }
    async function callback({ handle, password }, href, host, scope) {
      const interstitial = await consent(new URL(href), handle, password, scope)
      assert.equal(interstitial.origin, new URL(href).origin)
      const redirect = new URL(interstitial.searchParams.get('redirect_uri'))
      assert.equal(redirect.host, host)
      for (const name of ['code', 'iss', 'state'])
        redirect.searchParams.set(name, interstitial.searchParams.get(name))
      return (await fetch(redirect)).status
    }
    async function enroll(pds, profile, role, target, handle, existing) {
      const data = existing ?? (await account(pds, handle))
      let response
      const config = await login(
        { profile, target, role, service: pds.url },
        async (href, host, scope) => {
          const unrelated = await fetch('http://' + host + '/callback?state=wrong')
          assert.equal(unrelated.status, 400)
          return (response = callback(data, href, host, scope))
        },
        opts,
      )
      assert.equal(await response, 200)
      assert.equal(config.identifier, data.did)
      assert.equal(config.role, role)
      assert.equal(statSync(profileFile(profile)).mode & 0o777, 0o600)
      const { agent } = await restore(profile, opts)
      return fromAgent(agent, { didResolver })
    }
    const operator = await account(net.pds, 'dsowner.test')
    const owner = await enroll(
      net.pds,
      'garden',
      'owner',
      'garden',
      operator.handle,
      operator,
    )
    const space = await owner.create('garden')
    await assert.rejects(owner.create('different'))
    const guest = await enroll(net.extraPdses[0], 'guest', 'writer', space, 'dsguest.test2')
    await owner.open(space).grant(guest.did, 'writer')
    await net.processAll()
    assert.equal((await guest.open(space).members()).length, 2)

    await t.test(
      'an owner can connect bb as a writer without management privileges',
      async () => {
        const bb = await enroll(
          net.pds,
          'bb-demo',
          'writer',
          space,
          operator.handle,
          operator,
        )
        const project = bb.open(space)
        assert.equal((await project.members()).length, 2)
        await assert.rejects(project.remove(guest.did))
        const { bindProject } = await import('../src/client.mjs')
        await bindProject(bb, space).append(
          {
            title: 'Setup test',
            threadKey: 'setup',
            turnKey: 'first',
            prompt: 'Synthetic?',
            reply: 'Yes.',
          },
          () => true,
        )
        await net.processAll()
        assert.equal((await guest.open(space).snapshot()).snapshot.records.length, 3)
        await logout('bb-demo', opts)
      },
    )

    await t.test('a restored Linear profile reads the Space but cannot create native threads', async () => {
      const importer = await enroll(net.pds, 'linear-demo', 'linear', space, operator.handle, operator)
      const project = importer.open(space)
      assert.equal((await project.snapshot()).snapshot.records.length, 3)
      const collection = 'at.droidspace.project.thread'
      await assert.rejects(project.publish([{
        repo: importer.did, collection, rkey: 'denied',
        value: { $type: collection, title: 'Denied', createdAt: new Date().toISOString() },
      }]), { status: 403, error: 'ScopeMissingError' })
      await logout('linear-demo', opts)
    })

    const alice = await account(net.pds, 'alice.test')
    const config = {
      profile: 'scratch',
      service: alice.service,
      target: space,
      role: 'reader',
    }
    const file = profileFile(config.profile)
    await t.test('declining the project permission leaves no saved profile', async () => {
      let response
      await assert.rejects(
        login(
          config,
          (href, host) => (response = callback(alice, href, host, 'atproto')),
          opts,
        ),
        (error) =>
          error instanceof ProfileError && /Missing OAuth permission/.test(error.message),
      )
      assert.equal(await response, 400)
      assert.equal(existsSync(file), false)
    })
    await t.test(
      'a timeout during token exchange cannot persist the late session',
      async () => {
        const deadline = new AbortController()
        let response
        await assert.rejects(
          login(config, (...args) => (response = callback(alice, ...args)), {
            ...opts,
            deadline: deadline.signal,
            async fetch(...args) {
              const result = await fetch(...args)
              if (result.ok && new URL(result.url).pathname === '/oauth/token')
                deadline.abort()
              return result
            },
          }),
          /timed out/,
        )
        assert.equal(await response, 400)
        assert.equal(existsSync(file), false)
      },
    )
    await t.test('simultaneous sign-ins cannot replace one another', async () => {
      const ready = Promise.withResolvers()
      let count = 0
      const attempts = await Promise.allSettled(
        [alice, await account(net.pds, 'bea.test')].map((person) =>
          login(
            config,
            async (...args) => {
              if (++count === 2) ready.resolve()
              await ready.promise
              return callback(person, ...args)
            },
            opts,
          ),
        ),
      )
      const successes = attempts.filter((x) => x.status === 'fulfilled')
      assert.equal(successes.length, 1)
      const failure = attempts.find((x) => x.status === 'rejected')
      assert(failure.reason instanceof ProfileError)
      assert.match(failure.reason.message, /already exists/)
      const session = await restore(config.profile, opts)
      assert.equal(session.identifier, successes[0].value.identifier)
      assert.equal(session.role, 'reader')
    })
    await t.test('a limit at any step of the sign-in says so and keeps it', async () => {
      const text = readFileSync(file, 'utf8')
      const renewing = () => {
        const saved = JSON.parse(readFileSync(file, 'utf8'))
        saved.session.tokenSet.expires_at = new Date(0).toISOString()
        return JSON.stringify(saved)
      }
      const headers = { 'retry-after': '120' }
      const refusals = [
        () => Response.json({ error: 'RateLimitExceeded' }, { status: 429, headers }),
        // A proxy in front of the server answers like this.
        () => new Response('Too many requests', { status: 429, headers }),
        () => new Response(null, { status: 429, headers }),
      ]
      // The requests of one sign-in, and what becomes of it if one is refused.
      async function attempt(profile, refused, answer) {
        writeFileSync(file, profile, { mode: 0o600 })
        const paths = []
        const fetching = async (input, init) => {
          const { pathname } = new URL(input.url ?? input)
          paths.push(pathname)
          return paths.length - 1 === refused ? answer() : fetch(input, init)
        }
        const error = await restore(config.profile, { ...opts, fetch: fetching }).then(
          () => undefined,
          (e) => e,
        )
        return { paths, error }
      }
      // With a token that is still good, and with one that has to be renewed.
      for (const start of [() => text, renewing]) {
        const steps = {}
        for (let step = 0, more = true; more; step++)
          for (const answer of refusals) {
            // Renewing uses up the saved token, so start again from what is there now.
            const profile = start()
            const { paths, error } = await attempt(profile, step, answer)
            more = paths.length > step
            if (!more) break
            const at = paths[step].replace(/^\/did.*/, 'directory')
            steps[at] = error ? 'said' : 'not needed'
            if (!error) continue
            assert.match(explain(error), /too many requests.*Nothing was written.*2 min/s, at)
            assert.equal(exitCode(error), 5, at)
            assert.equal(readFileSync(file, 'utf8'), profile, at)
          }
        const metadata = '/.well-known/oauth-authorization-server'
        const renewal = {
          directory: 'said',
          // It only confirms the account's name, which this doesn't use.
          '/.well-known/atproto-did': 'not needed',
          '/.well-known/oauth-protected-resource': 'said',
          '/oauth/token': 'said',
        }
        assert.deepEqual(steps, { [metadata]: 'said', ...(start === renewing && renewal) })
      }
      assert.equal((await restore(config.profile, opts)).role, 'reader')
    })
    await t.test(
      'restore checks granted permissions and logout removes the profile',
      async () => {
        const saved = JSON.parse(readFileSync(file, 'utf8'))
        writeFileSync(file, JSON.stringify({ ...saved, space: saved.space + '-other' }))
        await assert.rejects(restore(config.profile, opts), /does not match OAuth target/)
        writeFileSync(file, JSON.stringify({ ...saved, role: 'writer' }))
        await assert.rejects(restore(config.profile, opts), /doesn't know the permission/)
        // What a revoked or expired login meets when it next needs a token.
        const past = new Date(0).toISOString()
        const tokenSet = { ...saved.session.tokenSet, expires_at: past }
        const ended = { ...tokenSet, refresh_token: 'ref-' + 'f'.repeat(64) }
        writeFileSync(
          file,
          JSON.stringify({ ...saved, session: { ...saved.session, tokenSet: ended } }),
        )
        await assert.rejects(
          restore(config.profile, opts),
          (error) => error instanceof ProfileError && /^Sign-in expired/.test(error.message),
        )
        assert.equal(existsSync(file), false)
        saved.session.tokenSet.scope = 'atproto'
        writeFileSync(file, JSON.stringify(saved), { mode: 0o600 })
        await assert.rejects(restore(config.profile, opts), /Missing OAuth permission/)
        await logout(config.profile, opts)
        assert.equal(existsSync(file), false)
      },
    )
  },
)
test('profiles cannot traverse directories and role scopes are narrow', () => {
  assert.throws(() => profileFile('../example'))
  assert.throws(() => loginTarget('*', 'owner'))
  const { scope } = loginTarget(
    'at:space/did:web:team.invalid/at.droidspace.project/example',
    'reader',
  )
  assert.doesNotMatch(scope, /manage=|action=create|\*/)
})

test('grant verification pins the exact project namespace, including saved preview owners', async () => {
  const did = 'did:web:owner.invalid'
  const current = 'at:space/' + did + '/at.droidspace.project/demo'
  const legacy = 'at:space/' + did + '/app.getbb.project/demo'
  const saved = { target: 'demo', role: 'owner', did, space: legacy }
  assert.equal(targetSpace({ target: 'demo', role: 'owner' }, did), current)
  assert.equal(targetSpace(saved, did), legacy)
  assert.throws(() =>
    targetSpace({ target: legacy, role: 'owner' }, 'did:web:other.invalid'),
  )
  for (const role of ['owner', 'reader', 'writer']) {
    const { scope } = loginTarget(legacy, role)
    assert.ok(scope.includes('space:app.getbb.project?'))
    assert.ok(!scope.includes('at.droidspace'))
    const agent = { did, getTokenInfo: async () => ({ scope }) }
    await verifyGrant(agent, { target: legacy, role })
    const extra = loginTarget(current, 'owner').scope.split(' ')[1]
    await assert.rejects(
      verifyGrant(
        { ...agent, getTokenInfo: async () => ({ scope: scope + ' ' + extra }) },
        { target: legacy, role },
      ),
      /Missing OAuth/,
    )
    if (role === 'owner') await verifyGrant(agent, saved)
    await assert.rejects(verifyGrant(agent, { target: current, role }), /Missing OAuth/)
    await assert.rejects(
      verifyGrant(
        { did, getTokenInfo: async () => loginTarget(current, role) },
        { target: legacy, role },
      ),
      /Missing OAuth/,
    )
  }
})

test('only a profile paired through a console names one', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'droidspace-paired-'))
  const old = process.env.HOME
  process.env.HOME = home
  t.after(() => {
    process.env.HOME = old
    rmSync(home, { recursive: true, force: true })
  })
  const save = (profile, data) =>
    writeFileSync(profileFile(profile), JSON.stringify(data), { mode: 0o600 })
  const origin = 'https://console.example.org'
  save('paired', { id: '1', pairOrigin: origin })
  save('loopback', { id: '2', redirect: 'http://127.0.0.1:4000/callback' })
  save('odd', { id: '3', pairOrigin: 'http://console.example.org' })
  writeFileSync(profileFile('broken'), 'not JSON', { mode: 0o600 })
  assert.equal(pairedConsole('paired'), origin)
  for (const profile of ['loopback', 'odd', 'broken', 'missing', '../paired'])
    assert.equal(pairedConsole(profile), undefined, profile)
})
