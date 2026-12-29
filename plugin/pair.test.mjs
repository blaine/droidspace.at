import { words } from '../src/before-removal.mjs'
import { everything, limitedSpace, mapping } from '../test/limited.mjs'
import { ownerWords } from '../src/coming-back.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { pairing } from './pair.ts'

const link = 'https://console.example.org/#bb=' + 'a'.repeat(64)
const plan = {
  space: 'at:space/did:web:owner.example.org/at.droidspace.project/garden',
  role: 'writer',
  identifier: 'did:web:reader.example.org',
  service: 'https://pds.example.org',
  profile: 'bb-0123456789ab',
  secret: 'b'.repeat(64),
}
function harness() {
  let stored,
    approved = 0,
    cancelled = 0
  const remote = {
    url: 'https://pds.example.org/signin',
    async poll() {
      return true
    },
    members: () => [{ did: plan.identifier, read: true }],
    async approve() {
      approved++
      return { profile: plan.profile, identifier: plan.identifier, space: plan.space }
    },
    async cancel() {
      cancelled++
    },
  }
  const { run, reset } = pairing(
    async () => !stored,
    async (v) => {
      stored = v
    },
    async (opts) => {
      assert.equal(opts.secret, plan.secret)
      return remote
    },
    async () => plan,
  )
  return { run, reset, read: () => ({ stored, approved, cancelled }) }
}
test('only the reviewing panel can approve, after polling, without storing a pairing secret', async () => {
  const { run, read } = harness()
  const review = await run({ action: 'claim', link })
  assert.equal(review.stage, 'review')
  assert.ok(!JSON.stringify(review).includes(plan.secret))
  const id = review.id
  assert.equal((await run({ action: 'approve', id: 'other' })).stage, 'error')
  assert.equal((await run({ action: 'begin', id })).stage, 'login')
  assert.equal((await run({ action: 'poll', id })).stage, 'approve')
  assert.equal(read().approved, 0)
  assert.equal((await run({ action: 'approve', id })).stage, 'connected')
  assert.equal(read().approved, 1)
  assert.equal(JSON.parse(read().stored).profile, plan.profile)
  assert.ok(!read().stored.includes(plan.secret))
  assert.equal((await run({ action: 'claim', link })).stage, 'error')
})
test('settings change or early approval cancels staged credentials', async () => {
  for (const interrupt of [true, false]) {
    const { run, reset, read } = harness()
    const { id } = await run({ action: 'claim', link })
    await run({ action: 'begin', id })
    if (interrupt) await reset()
    assert.equal((await run({ action: 'approve', id })).stage, 'error')
    assert.deepEqual(read(), { approved: 0, cancelled: 1, stored: undefined })
  }
})
test('a returning panel can recover only its own live setup without approving', async () => {
  const { run, read } = harness()
  const review = await run({ action: 'claim', link })
  const id = review.id
  const resume = () => run({ action: 'resume', id })
  assert.deepEqual(await resume(), review)
  await run({ action: 'begin', id })
  assert.equal((await run({ action: 'resume', id: 'other' })).stage, 'expired')
  const result = await resume()
  assert.deepEqual(result, { ...review, stage: 'approve', readers: [plan.identifier] })
  assert.equal(read().approved, 0)
  assert.equal(read().stored, undefined)
  await run({ action: 'cancel', id })
  assert.equal((await resume()).stage, 'expired')
})

test('a suspended bb app can return directly to reader review, only with its proof', async (t) => {
  const proof = 'team.getbb.app:' + 'a'.repeat(64)
  const other = proof.replace('team', 'other')
  let begun = 0,
    polls = 0,
    writes = 0
  const p = pairing(
    async () => true,
    async () => {
      writes++
    },
    async (options) => {
      assert.equal(options.browser, true)
      begun++
      return {
        url: 'https://issuer.example.org/authorize',
        poll: async () => {
          polls++
          return true
        },
        members: () => [{ did: plan.identifier, read: true, write: true }],
        approve: async () => ({ profile: plan.profile }),
        cancel: async () => {},
      }
    },
    async () => plan,
  )
  t.after(p.reset)
  assert.equal((await p.run({ action: 'watch', proof })).stage, 'waiting')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(begun, 1)
  assert.equal(polls, 0)
  assert.equal((await p.run({ action: 'collect', proof: other })).stage, 'error')
  await p.run({ action: 'stopWatch', proof: other })
  const result = await p.run({ action: 'collect', proof })
  assert.equal(result.stage, 'approve')
  assert.deepEqual(result.readers, [plan.identifier])
  assert.equal(writes, 0)
  assert.equal((await p.run({ action: 'approve', id: result.id })).stage, 'connected')
  assert.equal(writes, 1)
})
test('cancel during background collection prevents sign-in', async () => {
  const proof = 'team.getbb.app:' + 'c'.repeat(64)
  let calls = 0
  const gate = Promise.withResolvers()
  const p = pairing(
    async () => true,
    async () => {},
    async () => {
      calls++
      throw Error()
    },
    async () => gate.promise,
  )
  await p.run({ action: 'watch', proof })
  await p.run({ action: 'stopWatch', proof })
  gate.resolve(plan)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 0)
  await p.reset()
})

test('local bb keeps its one-use collection proof on the plugin server', async () => {
  const { createHash } = await import('node:crypto')
  const { links } = await import('../web/link.mjs')
  const server = links('https://droidspace.at', Date.now, async () => {})
  let observed
  const { run, reset } = pairing(
    async () => true,
    async () => {},
    undefined,
    async (_, proof) => {
      observed = proof
      return server.collect(proof)
    },
  )
  const {
    local: { token, challenge },
  } = await run({ action: 'local' })
  const session = {
    service: plan.service,
    principal: plan.identifier,
    issuer: plan.service,
    authorizeEndpoint: plan.service + '/oauth/authorize',
    until: Date.now() + 90000,
  }
  const code = new URL(
    server.issue(session, { access: 'writer', connection: plan }),
  ).hash.slice(4)
  server.transfer(session, code, challenge, 'local-bb')
  assert.deepEqual(await server.collect(token), { waiting: true })
  assert.equal((await run({ action: 'collect', proof: token })).stage, 'review')
  assert.notEqual(observed, token)
  assert.equal(createHash('sha256').update(observed).digest('hex'), challenge)
  assert.deepEqual(await server.collect(observed), { waiting: true })
  await reset()
})

test('setup in a Space that has stopped ends with that reason, not with another try', async () => {
  const p = pairing(
    async () => true,
    async () => assert.fail('nothing to connect'),
    async () => ({
      url: plan.service + '/authorize',
      async poll() {
        throw Object.assign(Error(), { reason: 'stopped' })
      },
      async cancel() {},
    }),
    async () => plan,
  )
  const { id } = await p.run({ action: 'claim', link })
  await p.run({ action: 'begin', id })
  assert.deepEqual(await p.run({ action: 'poll', id }), { stage: 'stopped' })
})
test('direct setup derives the authority locally, preserves retry and requires exact approval', async () => {
  const { service, secret, identifier, space } = plan
  for (const owner of [true, false]) {
    const input = owner
      ? { action: 'create', key: 'garden', handle: 'me.example.org' }
      : { action: 'join', handle: 'me.example.org', space, role: 'reader' }
    const expected = owner
      ? space.replace('owner.example.org', 'reader.example.org')
      : space
    let saved,
      attempts = 0,
      visits = 0
    const p = pairing(
      async () => true,
      async (value) => {
        saved = JSON.parse(value)
      },
      async (opts) => {
        visits++
        assert.equal(opts.space, expected)
        assert.equal(opts.create, owner)
        assert.equal(opts.invited, !owner)
        return {
          url: service + '/authorize',
          async poll() {
            if (!attempts++) throw Object.assign(Error(), { reason: 'retry' })
            return true
          },
          members: () => [{ did: identifier, read: true, write: false }],
          needsCreation: () => owner,
          async approve(create) {
            assert.equal(create, owner)
            return { identifier, space: expected, profile: opts.profile }
          },
          async cancel() {},
        }
      },
      async () => ({ ...plan, role: 'owner' }),
      async () => ({ service, secret, identifier, issuer: service }),
    )
    assert.equal((await p.run({ action: 'claim', link })).stage, 'error')
    const result = await p.run(input)
    const { id } = result
    assert.equal(result.stage, 'login')
    assert.equal(result.details.role, owner ? 'owner' : 'reader')
    assert.ok(!JSON.stringify(result).includes(secret))
    assert.equal((await p.run({ action: 'poll', id })).stage, 'retry')
    assert.equal(
      (await p.run({ action: 'resume', id })).stage,
      owner ? 'create' : 'approve',
    )
    assert.equal(saved, undefined)
    assert.equal(
      (await p.run({ action: owner ? 'createAndConnect' : 'approve', id })).stage,
      'connected',
    )
    assert.equal(visits, 1)
    assert.equal(saved.space, expected)
    assert.equal(!!saved.manage, owner)
  }
})
test('the authority cannot use an invitation as a guest', async () => {
  const p = pairing(
    async () => true,
    async () => assert.fail(),
    async () => assert.fail(),
    undefined,
    async () => ({ ...plan, identifier: plan.space.split('/')[1], issuer: plan.service }),
  )
  assert.equal(
    (
      await p.run({
        action: 'join',
        handle: 'owner.example.org',
        space: plan.space,
        role: 'writer',
      })
    ).stage,
    'mismatch',
  )
})
test('an invitation binds the connection, reader list and verified handle, then checks the grant', async () => {
  const { invitations } = await import('./invite.ts')
  const { space, identifier: did } = plan
  const owner = space.split('/')[1]
  const self = { did: owner, read: true, write: true }
  const input = { handle: '@reader.example.org', role: 'writer' }
  for (const change of ['identity', 'race', 'stale', 'failed', 'ok']) {
    let roster = [self],
      calls = 0,
      writes = 0
    const invite = invitations(async () => {
      if (calls++) {
        if (change === 'race') roster.push({ did, read: true, write: false })
        if (change === 'identity') return owner
      }
      return did
    })
    const api = {
      did: owner,
      space,
      members: async () => roster,
      membersAnd: async () => ({ past: undefined }),
      grant: async (id, role, allowed) => {
        assert.equal(id, did)
        assert.equal(role, 'writer')
        assert.equal(await allowed(roster), true)
        writes++
        if (change !== 'failed') roster.push({ did, read: true, write: true })
      },
    }
    const run = (q) =>
      invite(
        q,
        api,
        [...roster],
        'one',
        async () => change !== 'stale' || !calls || calls === 1,
      )
    const preview = await run(input)
    assert.equal(preview.stage, 'review')
    assert.equal(writes, 0)
    const confirm = { token: preview.token }
    assert.equal(
      (await run(confirm)).stage,
      change === 'ok' ? 'granted' : change === 'failed' ? 'unconfirmed' : 'changed',
    )
    assert.equal((await run(confirm)).stage, 'changed')
    assert.equal(writes, ['ok', 'failed'].includes(change) ? 1 : 0)
  }
})

test('before write access, the owner reads that hidden records can come back', async () => {
  const { invitations, result } = await import('./invite.ts')
  const { space, identifier: did } = plan
  const owner = space.split('/')[1]
  const roster = [{ did: owner, read: true, write: true }]
  const asked = []
  const says = async (past, role = 'writer') => {
    const api = {
      ...{ did: owner, space, members: async () => roster },
      membersAnd: async (id) => {
        asked.push(id)
        if (past instanceof Error) throw past
        return { members: roster, past }
      },
    }
    const review = await invitations(async () => did)(
      { handle: 'reader.example.org', role },
      ...[api, roster, 'one', async () => true],
    )
    assert.equal(review.stage, 'review')
    return result.parse(review).comesBack?.about
  }
  assert.equal(await says('hidden'), ownerWords.hidden)
  assert.equal(await says('unknown'), ownerWords.unknown)
  // Never a reason to refuse.
  assert.equal(await says(Error('Connection lost')), ownerWords.unknown)
  assert.equal(await says('kept'), undefined)
  assert.equal(await says(undefined), undefined)
  assert.deepEqual([...new Set(asked)], [did])
  asked.length = 0
  assert.equal(await says('hidden', 'reader'), undefined)
  assert.deepEqual(asked, [])
})

test('a console that doesn’t know what bb asks for is named as the reason', async () => {
  for (const [reason, stage] of [
    ['console', 'console'],
    [undefined, 'error'],
  ]) {
    const p = pairing(
      async () => true,
      async () => assert.fail(),
      async () => {
        throw Object.assign(Error('Could not start'), { reason })
      },
      async () => ({ ...plan, role: 'writer' }),
    )
    const { id } = await p.run({ action: 'claim', link })
    assert.deepEqual(await p.run({ action: 'begin', id }), { stage })
    await p.reset()
  }
})
test('a guest using the existing picker keeps strict invitation checks', async () => {
  let checked
  const p = pairing(
    async () => true,
    async () => assert.fail(),
    async (opts) => {
      checked = opts.invited
      return { url: plan.service + '/authorize', cancel: async () => {} }
    },
    async () => ({ ...plan, role: 'reader', invited: true }),
  )
  const { id } = await p.run({
    action: 'collect',
    proof: 'team.getbb.app:' + 'c'.repeat(64),
  })
  assert.equal((await p.run({ action: 'begin', id })).stage, 'login')
  assert.equal(checked, true)
  await p.reset()
})

test('before an invitation, the owner reads what happens to the apps of the Space', async () => {
  const { invitations, result } = await import('./invite.ts')
  const { identifier: did } = plan
  const [owner, bob] = ['did:web:project.example.org', 'did:web:bob.example.org']
  const space = `at:space/${owner}/at.droidspace.project/lab`
  const world = limitedSpace(space, owner, [bob])
  const about = async (role = 'reader') => {
    const { members } = world
    const api = {
      ...{ did: owner, space, members: async () => members },
      ownerCatalog: world.project.ownerCatalog,
      membersAnd: async () => ({ past: undefined }),
    }
    const review = await invitations(async () => did)(
      { handle: 'reader.example.org', role },
      ...[api, [...members], 'one', async () => true],
    )
    assert.equal(review.stage, 'review')
    return result.parse(review).apps?.about
  }
  assert.equal(await about(), undefined)
  const offered = await world.offer(await world.lens(bob, mapping()), [everything])
  await world.install(offered, everything.id)
  for (const role of ['reader', 'writer'])
    assert.equal(await about(role), words.apps.again(1, false, 'bb'))
  // The same access as when the owner approved the app stops nothing.
  world.members.push({ did, read: true, write: false })
  await world.install(offered, everything.id)
  world.members.pop()
  assert.equal(await about('reader'), undefined)
  assert.equal(await about('writer'), words.apps.again(1, false, 'bb'))
  // Nor does one that the owner disconnected.
  await world.disconnect()
  assert.equal(await about('writer'), undefined)
  // Never a reason to refuse.
  world.project.ownerCatalog = async () => {
    throw Error('Connection lost')
  }
  assert.equal(await about(), words.apps.unknown('bb'))
})
