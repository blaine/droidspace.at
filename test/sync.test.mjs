import test from 'node:test'
import assert from 'node:assert/strict'
import { SpaceClient } from '@atproto/lex-space'
import { network } from './network.mjs'
import { bindProject } from '../src/client.mjs'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { snapshotCache } from '../src/cache.mjs'
import { historyVault } from '../src/vault.mjs'
import { collections } from '../src/wire.mjs'
import { publicationOperation } from '../src/transport.mjs'

const draft = (key) => ({
  threadKey: 'thread-' + key,
  turnKey: key,
  title: 'Thread ' + key,
  prompt: 'Question ' + key,
  reply: 'Answer ' + key,
})
const yes = () => true

// One network for every case. Each case uses its own Space.
test('several people sharing at once', { timeout: 60000 }, async (t) => {
  const net = await network()
  t.after(net.close)
  const { alice, bob, carol, processAll } = net
  async function project(key, cache) {
    const space = await alice.create(key)
    await processAll()
    const owner = bindProject(alice, space)
    await owner.grant(bob.did, 'writer')
    await owner.grant(carol.did, 'reader')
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

  await t.test('an owner write during approval does not disturb a teammate’s exchange', async () => {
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
  })

  await t.test('membership changed during the retry window is checked again', async () => {
    const { owner, writer, reader } = await project('consent')
    let asked = 0
    await assert.rejects(
      writer.append(draft('bob'), async (members) => {
        if (!asked++) await owner.remove(carol.did)
        return members.some((m) => m.did === carol.did)
      }),
      /not approved/,
    )
    assert.equal(asked, 2)
    await processAll()
    assert.deepEqual((await owner.history()).records, [])
    await assert.rejects(reader.history(), { error: 'SpaceNotFound' })
  })

  await t.test('a write whose response was lost is never repeated', async (t) => {
    const { writer, reader } = await project('ambiguous')
    const send = SpaceClient.prototype.applyWrites
    let sent = 0
    const mock = t.mock.method(SpaceClient.prototype, 'applyWrites', async function (...args) {
      sent++
      await send.apply(this, args)
      throw Error('Project changed during sync. Refresh and retry.')
    })
    await assert.rejects(writer.append(draft('bob'), yes), (error) => {
      assert.equal(publicationOperation(error), 'applyWrites')
      return true
    })
    mock.mock.restore()
    assert.equal(sent, 1)
    await processAll()
    assert.equal(texts(await reader.history()).length, 2)
  })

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

  await t.test('one writer’s invalid record does not hide everyone’s history', async () => {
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
    await assert.rejects(owner.append(draft('strict'), yes))
  })

  await t.test('a kept history follows edits and deletions and ends with membership', async (t) => {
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
    const title = same.records.find((r) => r.repo === bob.did && r.collection === threads).value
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
    const lying = t.mock.method(SpaceClient.prototype, 'listRepoOps', async function (options) {
      const response = await list.call(this, options)
      return { ...response, body: { ...response.body, ops: response.body.ops.slice(1) } }
    })
    const [checked, full] = await downloads(() => reader.history())
    assert.equal(full, 1)
    assert.equal(texts(checked).length, 7)
    lying.mock.restore()
    // The writer loses write access: their kept records must disappear.
    await owner.grant(bob.did, 'reader')
    await processAll()
    assert.equal((await reader.history()).records.filter((r) => r.repo === bob.did).length, 0)
    await owner.remove(carol.did)
    await assert.rejects(reader.history(), { error: 'SpaceNotFound' })
    await assert.rejects(reader.members(), { error: 'SpaceNotFound' })
    assert.equal(cache.get(JSON.stringify([carol.did, space])), undefined)
  })

  await t.test('after a restart, encrypted history needs access and only downloads changes', async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'droidspace-restart-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const open = () => historyVault({ directory: () => join(root, 'data'), keys: () => join(root, 'keys') })
    const { space, owner, writer } = await project('restart')
    await owner.append(draft('alice'), yes)
    await writer.append(draft('bob'), yes)
    await processAll()
    const first = open()
    const before = await bindProject(carol, space, snapshotCache({ vault: first })).history()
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
    assert.deepEqual(readdirSync(join(root, 'keys'), { recursive: true }).filter((f) => f.endsWith('.key')), [])
  })
})
