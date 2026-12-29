import test from 'node:test'
import assert from 'node:assert/strict'
import { SpaceClient } from '@atproto/lex-space'
import { network } from './network.mjs'
import { beforeRemoval } from '../src/before-removal.mjs'
import { HiddenReturns } from '../src/coming-back.mjs'
import { bindProject } from '../src/client.mjs'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { snapshotCache } from '../src/cache.mjs'
import { historyVault } from '../src/vault.mjs'
import { collections } from '../src/wire.mjs'
import { publicationOperation } from '../src/transport.mjs'
import { mayHaveWritten, NotApproved } from '../src/refusal.mjs'

const draft = (key) => ({
  threadKey: 'thread-' + key,
  turnKey: key,
  title: 'Thread ' + key,
  prompt: 'Question ' + key,
  reply: 'Answer ' + key,
})
const yes = () => true
// Stands in for the console: a loopback address that a Space's server calls.
async function endpoint(t, answer = (body) => ({ challenge: body.challenge })) {
  const calls = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    calls.push({ route: req.url.split('.').at(-1), body, raw })
    const result = req.url.endsWith('confirmRegistration') ? answer(body, res) : undefined
    if (result === null) return
    res.writeHead(typeof result === 'number' ? result : 200, {
      ...(result && { 'content-type': 'application/json' }),
    })
    res.end(result ? JSON.stringify(result) : undefined)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const close = () => (server.closeAllConnections(), server.close())
  t.after(close)
  // A Space's server does not call an IP address.
  const url = 'http://localhost:' + server.address().port
  let current = { endpoint: url, token: 'token-1' }
  const events = []
  return {
    calls,
    count: (route) => calls.filter((c) => c.route === route).length,
    close,
    events,
    renew: () => (current = { endpoint: url, token: 'token-2' }),
    registration: {
      current: () => current,
      confirmed: () => events.push('confirmed'),
      refused() {
        events.push('refused')
        current = undefined
      },
    },
  }
}
async function until(ready) {
  const deadline = Date.now() + 5000
  while (!ready()) {
    assert.ok(Date.now() < deadline, 'timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

// One network for every case. Each case uses its own Space.
test('several people sharing at once', { timeout: 180000 }, async (t) => {
  const net = await network()
  t.after(net.close)
  const { alice, bob, carol, processAll } = net
  // Bob is new in each, so they agree before they share.
  async function project(key, cache, { agrees = true } = {}) {
    const space = await alice.create(key)
    await processAll()
    const owner = bindProject(alice, space)
    await owner.grant(bob.did, 'writer')
    await owner.grant(carol.did, 'reader')
    await processAll()
    if (agrees) await bob.open(space).agree()
    await processAll()
    return {
      space,
      owner,
      writer: bindProject(bob, space, cache),
      reader: bindProject(carol, space, cache),
    }
  }
  const texts = (history) =>
    history.records.flatMap((r) => (r.value.text ? [r.value.text] : [])).sort()

  await t.test(
    'an owner write during approval does not disturb a teammate’s exchange',
    async () => {
      const { owner, writer, reader } = await project('approval')
      let asked = 0
      await writer.append(draft('bob'), async (members) => {
        assert.equal(members.length, 3)
        if (!asked++) await owner.append(draft('alice'), yes)
        return true
      })
      assert.equal(asked, 1)
      await processAll()
      assert.equal(texts(await reader.history()).length, 4)
    },
  )

  await t.test('membership changed during the retry window is checked again', async () => {
    const { owner, writer, reader } = await project('consent')
    let asked = 0
    await assert.rejects(
      writer.append(draft('bob'), async (members) => {
        if (!asked++) await owner.remove(carol.did)
        return members.some((m) => m.did === carol.did)
      }),
      // bb calls it "skipped" for these two reasons, and "unconfirmed" otherwise.
      (error) => {
        assert.match(error.message, /not approved/)
        assert(error instanceof NotApproved)
        assert.equal(mayHaveWritten(error), false)
        return true
      },
    )
    assert.equal(asked, 2)
    await processAll()
    assert.deepEqual((await owner.history()).records, [])
    await assert.rejects(reader.history(), { error: 'SpaceNotFound' })
  })

  await t.test(
    'a write whose response was lost is found, and never repeated',
    async (t) => {
      const { writer, reader } = await project('ambiguous')
      const other = await project('unknown')
      const send = SpaceClient.prototype.applyWrites
      let sent = 0
      const mock = t.mock.method(
        SpaceClient.prototype,
        'applyWrites',
        async function (...args) {
          sent++
          await send.apply(this, args)
          throw Error('Project changed during sync. Refresh and retry.')
        },
      )
      assert.equal((await writer.append(draft('bob'), yes)).created, true)
      assert.equal(sent, 1)
      // Without a look at what is there, the outcome stays open.
      const look = t.mock.method(SpaceClient.prototype, 'getRecord', async () => {
        throw Error('Offline')
      })
      await assert.rejects(other.writer.append(draft('bob'), yes), (error) => {
        assert.equal(publicationOperation(error), 'applyWrites')
        return true
      })
      assert.equal(sent, 2)
      look.mock.restore()
      mock.mock.restore()
      await processAll()
      assert.equal(texts(await reader.history()).length, 2)
    },
  )

  await t.test('three simultaneous exchanges from two writers all arrive', async () => {
    const { owner, writer, reader } = await project('together')
    const second = bindProject(bob, writer.space)
    await Promise.all([
      owner.append(draft('a'), yes),
      writer.append(draft('b'), yes),
      second.append(draft('c'), yes),
    ])
    await processAll()
    assert.equal(texts(await reader.history()).length, 6)
  })

  await t.test(
    'one writer’s invalid record neither hides history nor stops an exchange',
    async () => {
      const { space, owner, writer, reader } = await project('contain')
      await owner.append(draft('alice'), yes)
      await writer.append(draft('bob'), yes)
      // Any app the member authorized can write a malformed record.
      const [threads] = collections
      const { projectFor } = await import('../src/wire.mjs')
      await SpaceClient.openSpace(projectFor('at.droidspace.project'), space, {
        agent: bob.agent,
      }).createRecord({ $type: threads, title: 5 }, 'broken', { validate: false })
      await processAll()
      const history = await reader.history()
      assert.equal(texts(history).length, 4)
      assert.equal(history.omitted, 1)
      await owner.append(draft('beside'), yes)
      await processAll()
      assert.equal(texts(await reader.history()).length, 6)
    },
  )

  await t.test(
    'a kept history follows edits and deletions and ends with membership',
    async (t) => {
      const cache = snapshotCache()
      const { space, owner, writer, reader } = await project('kept', cache)
      const archives = t.mock.method(SpaceClient.prototype, 'getRepo')
      const downloads = async (run) => {
        const before = archives.mock.callCount()
        const result = await run()
        return [result, archives.mock.callCount() - before]
      }
      await owner.append(draft('alice'), yes)
      await writer.append(draft('bob'), yes)
      await processAll()
      assert.equal((await downloads(() => reader.history()))[1], 2)
      const [same, none] = await downloads(async () => {
        await reader.members()
        return reader.history()
      })
      assert.equal(none, 0)
      assert.equal(texts(same).length, 4)
      // Any app the member authorized can edit or delete their records.
      const { projectFor } = await import('../src/wire.mjs')
      const direct = SpaceClient.openSpace(projectFor('at.droidspace.project'), space, {
        agent: bob.agent,
      })
      const [threads, messages] = collections
      const title = same.records.find(
        (r) => r.repo === bob.did && r.collection === threads,
      ).value
      await direct.putRecord({ ...title, title: 'Renamed' }, 'thread-bob')
      await direct.deleteRecord(messages, 'bob:r')
      await owner.append(draft('later'), yes)
      await processAll()
      const [next, some] = await downloads(() => reader.history())
      assert.equal(some, 0)
      assert.deepEqual(next, await bindProject(carol, space).history())
      assert.equal(texts(next).length, 5)
      assert.ok(next.records.some((r) => r.value.title === 'Renamed'))
      // A change log that does not lead to the host's own commit is discarded.
      await writer.append(draft('last'), yes)
      await processAll()
      const list = SpaceClient.prototype.listRepoOps
      const lying = t.mock.method(
        SpaceClient.prototype,
        'listRepoOps',
        async function (options) {
          const response = await list.call(this, options)
          return {
            ...response,
            body: { ...response.body, ops: response.body.ops.slice(1) },
          }
        },
      )
      const [checked, full] = await downloads(() => reader.history())
      assert.equal(full, 1)
      assert.equal(texts(checked).length, 7)
      lying.mock.restore()
      // The writer loses write access: their kept records must disappear.
      await owner.grant(bob.did, 'reader')
      await processAll()
      assert.equal(
        (await reader.history()).records.filter((r) => r.repo === bob.did).length,
        0,
      )
      await owner.remove(carol.did)
      await assert.rejects(reader.history(), { error: 'SpaceNotFound' })
      await assert.rejects(reader.members(), { error: 'SpaceNotFound' })
      assert.equal(cache.get(JSON.stringify([carol.did, space])), undefined)
    },
  )

  await t.test(
    'after a restart, encrypted history needs access and only downloads changes',
    async (t) => {
      const root = mkdtempSync(join(tmpdir(), 'droidspace-restart-'))
      t.after(() => rmSync(root, { recursive: true, force: true }))
      const open = () =>
        historyVault({
          directory: () => join(root, 'data'),
          keys: () => join(root, 'keys'),
        })
      const { space, owner, writer } = await project('restart')
      await owner.append(draft('alice'), yes)
      await writer.append(draft('bob'), yes)
      await processAll()
      const first = open()
      const before = await bindProject(
        carol,
        space,
        snapshotCache({ vault: first }),
      ).history()
      await first.settled()
      await writer.append(draft('later'), yes)
      await processAll()
      // New memory and a new vault, as after a restart.
      const archives = t.mock.method(SpaceClient.prototype, 'getRepo')
      const second = open()
      const reader = bindProject(carol, space, snapshotCache({ vault: second }))
      const after = await reader.history()
      assert.equal(archives.mock.callCount(), 0)
      assert.equal(texts(before).length, 4)
      assert.deepEqual(after, await bindProject(carol, space).history())
      await second.settled()
      await owner.remove(carol.did)
      // Restarted again after removal: denied before anything is decrypted.
      const third = open()
      const load = t.mock.method(third, 'load')
      await assert.rejects(
        bindProject(carol, space, snapshotCache({ vault: third })).history(),
        { error: 'SpaceNotFound' },
      )
      assert.equal(load.mock.callCount(), 0)
      await third.settled()
      const { readdirSync } = await import('node:fs')
      assert.deepEqual(readdirSync(join(root, 'data', 'history')), [])
      assert.ok(existsSync(join(root, 'keys')))
      assert.deepEqual(
        readdirSync(join(root, 'keys'), { recursive: true }).filter((f) =>
          f.endsWith('.key'),
        ),
        [],
      )
    },
  )

  await t.test(
    'a read registers for notifications, and a teammate’s write is announced',
    async (t) => {
      const { space, writer } = await project('announce')
      const relay = await endpoint(t)
      const reader = bindProject(carol, space, snapshotCache(), relay.registration)
      await reader.history()
      await reader.history()
      assert.equal(relay.count('confirmRegistration'), 1)
      assert.equal(relay.calls[0].body.space, space)
      assert.ok(relay.events.length && relay.events.every((e) => e === 'confirmed'))
      await writer.append(draft('bob'), yes)
      await until(() => relay.count('notifySpaceUpdate'))
      await processAll()
      assert.equal(relay.count('notifySpaceUpdate'), 1)
      const { body, raw } = relay.calls.at(-1)
      assert.equal(body.token, 'token-1')
      assert.equal(body.update.repo, bob.did)
      assert.ok(!raw.includes('Question') && !raw.includes('Answer'))
    },
  )

  await t.test(
    'an endpoint that does not confirm never blocks reading or publishing',
    async (t) => {
      const { space, owner } = await project('refused')
      await owner.append(draft('alice'), yes)
      await processAll()
      const timeout = AbortSignal.timeout
      const silent = await endpoint(t, () => null)
      const closed = await endpoint(t)
      closed.close()
      for (const [i, relay] of [
        await endpoint(t, () => 503),
        await endpoint(t, () => ({ challenge: 'something else' })),
        closed,
        silent,
      ].entries()) {
        // The Space's server waits 10 seconds for an answer. bb must not.
        const short = t.mock.method(AbortSignal, 'timeout', (ms) =>
          timeout.call(AbortSignal, ms === 5000 && relay === silent ? 300 : ms),
        )
        const cache = snapshotCache()
        const project = bindProject(bob, space, cache, relay.registration)
        assert.equal(texts(await project.history()).length, 2 + 2 * i)
        assert.deepEqual(relay.events, ['refused'])
        assert.equal(relay.count('confirmRegistration'), relay === closed ? 0 : 1)
        assert.ok(cache.get(JSON.stringify([bob.did, space])), 'keeps the stored history')
        relay.renew()
        await project.append(draft('bob-' + i), yes)
        assert.deepEqual(relay.events, ['refused', 'refused'])
        short.mock.restore()
        await processAll()
      }
    },
  )

  await t.test('any problem with the registration leaves access working', async (t) => {
    const { space, owner } = await project('unusable')
    await owner.append(draft('alice'), yes)
    await processAll()
    // The Space's server refuses these requests before it asks the console.
    for (const [i, token] of ['é'.repeat(512), '\ud800', 'x'.repeat(513)].entries()) {
      const relay = await endpoint(t)
      const given = { ...relay.renew(), token }
      const registration = { ...relay.registration }
      registration.current = () => relay.registration.current() && given
      const project = bindProject(bob, space, undefined, registration)
      assert.equal(texts(await project.history()).length, 2 + 2 * i)
      assert.deepEqual(relay.events, ['refused'])
      relay.renew()
      await project.append(draft('bob-' + i), yes)
      assert.deepEqual(relay.events, ['refused', 'refused'])
      assert.deepEqual(relay.calls, [])
      await processAll()
    }
  })

  await t.test('readers learn that somebody who shared here was removed', async () => {
    const { owner, writer, reader, space } = await project('former', undefined, {
      agrees: false,
    })
    const former = async (who = reader) => (await who.state()).former
    // Being invited, or only reading, is not sharing.
    assert.equal(await former(), undefined)
    await owner.append(draft('alice'), yes)
    await owner.remove(bob.did)
    await processAll()
    assert.equal(await former(), undefined)
    await owner.grant(bob.did, 'writer')
    await bob.open(space).agree()
    await writer.append(draft('bob'), yes)
    await processAll()
    assert.equal(await former(), undefined)
    assert.equal(texts(await reader.history()).length, 4)
    // The owner's review counts what then really disappears.
    const shown = async () => (await reader.history()).records.length
    const before = await shown()
    const { total, again } = await beforeRemoval(owner.lookup.open(space), space, bob.did)
    assert.equal(total, 3)
    assert.match(again, /come back only after it shares or changes something here/)
    // Made a reader, removed, and added again before anything new.
    for (const change of [
      () => owner.grant(bob.did, 'reader'),
      () => owner.remove(bob.did),
      () => owner.grant(bob.did, 'writer'),
    ]) {
      await change()
      await processAll()
      assert.equal(texts(await reader.history()).length, 2)
      assert.equal(await shown(), before - total)
      assert.deepEqual(await former(), { total: 1 })
      assert.deepEqual(await former(owner), { total: 1, accounts: [bob.did] })
    }
    // Something new brings all of it back, once its person has confirmed that.
    await assert.rejects(writer.append(draft('bob-2'), yes), HiddenReturns)
    const { id } = await bob.open(space).returning()
    await writer.append(draft('bob-2'), yes, { returns: id })
    await processAll()
    assert.equal(await former(), undefined)
    assert.equal(texts(await reader.history()).length, 6)
  })

  await t.test(
    'a member without access stays denied, with or without a registration',
    async (t) => {
      const { space, owner } = await project('removed')
      const relay = await endpoint(t)
      const cache = snapshotCache()
      const reader = bindProject(carol, space, cache, relay.registration)
      await reader.history()
      const before = relay.events.length
      await owner.remove(carol.did)
      const original = globalThis.fetch
      let asked = 0
      const counted = t.mock.method(globalThis, 'fetch', (...args) => {
        const url = String(args[0]?.url ?? args[0])
        if (url.includes('com.atproto.space.authorizeSpaceSync')) asked++
        return original(...args)
      })
      await assert.rejects(reader.history(), { error: 'SpaceNotFound' })
      counted.mock.restore()
      assert.equal(asked, 1, 'a denial is never retried')
      assert.equal(relay.events.length, before)
      assert.equal(cache.get(JSON.stringify([carol.did, space])), undefined)
    },
  )

  await t.test('without a registration nothing changes', async (t) => {
    const { space, writer } = await project('unregistered')
    const relay = await endpoint(t)
    relay.registration.refused()
    relay.events.length = 0
    await bindProject(carol, space, undefined, relay.registration).history()
    await bindProject(carol, space).history()
    await writer.append(draft('bob'), yes)
    await processAll()
    assert.deepEqual([relay.calls, relay.events], [[], []])
  })
})
