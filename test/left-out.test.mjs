// One bad record, or one writer who cannot be read, must not stop the others.
// Bad records are written with the raw account client. Ours refuses them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SpaceClient, lexicons } from '@atproto/lex-space'
import { network } from './network.mjs'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { recordId } from '../src/collaboration.mjs'
import { collections, projectFor } from '../src/wire.mjs'
import { namespace } from '../src/namespace.mjs'
import mapping from '../examples/community/discourse.json' with { type: 'json' }
import { sample, convert } from '../examples/community/discourse.mjs'
import { offer } from '../examples/community/discourse-app.mjs'

const [threads, messages] = collections
const createdAt = '2026-01-01T00:00:00.000Z'
const name = mapping.lenses[0].collection
const secret = 'remote words that no report may repeat'

test('bad records and silent writers stop nobody else', { timeout: 240000 }, async (t) => {
  const net = await network()
  t.after(net.close)
  const stateDir = mkdtempSync(join(tmpdir(), 'left-out-'))
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  const { alice, bob, carol, processAll } = net
  const space = await alice.create('garden')
  await processAll()
  const as = (account, role) => async (args, text) => {
    const session = { role, space, identifier: account.did, profile: 'test' }
    return dispatch(args, account, session, {
      input: async () => (typeof text === 'string' ? text : JSON.stringify(text)),
      lenses: async () => [],
      stateDir,
    })
  }
  const write = async (call, args, text) => {
    const preview = await call(args, text)
    assert(preview.preview)
    const result = await call([...args, '--approve', preview.approval], text)
    await processAll()
    return { preview, ...result }
  }
  const owner = as(alice, 'owner'),
    writer = as(bob, 'writer')
  for (const { did } of [bob, carol]) await write(owner, ['grant', did, 'writer'])
  for (const account of [bob, carol]) await account.open(space).agree()
  await processAll()
  const said = (prompt) => ({ title: 'Watering', prompt, reply: 'Evidence.' })
  const { threadId } = await write(writer, ['share', 'plan', 'one'], said('When?'))
  const [good] = (await writer(['related', threadId])).items
  const raw = SpaceClient.openSpace(projectFor(namespace), space, { agent: carol.agent })
  const at = (repo, collection, rkey) => ({ space, repo, collection, rkey })
  const bad = async (rkey, value) => {
    const { body } = await raw.createRecord({ createdAt, ...value }, rkey, {
      validate: false,
    })
    return { ...at(carol.did, value.$type, rkey), cid: body.cid.toString() }
  }
  const message = (value) => ({
    $type: messages,
    kind: 'observation',
    speaker: 'user',
    text: secret,
    ...value,
  })
  const refused = async (promise, pattern, code = 2) => {
    const error = await promise.then(
      () => assert.fail('expected a refusal'),
      (e) => e,
    )
    assert.match(explain(error), pattern)
    assert.equal(exitCode(error), code)
  }
  const plan = at(bob.did, threads, 'plan')

  const id = (ref) => recordId(ref)
  const by = (ref, account = carol) => new RegExp(id(ref) + ' by ' + account.did)
  const rows = (account, value, rkey = 'new-' + Math.random().toString(36).slice(2)) => [
    { repo: account.did, collection: value.$type, rkey, value: { createdAt, ...value } },
  ]
  const publish = (account, value, rkey) =>
    account.open(space).publish(rows(account, value, rkey), () => true)
  const brief = () => owner(['brief'])
  const pinned = { ...good.ref, cid: good.revision }

  await t.test(
    'a message with no conversation stops neither owner nor writer',
    async () => {
      await bad('lost', message({}))
      await processAll()
      await write(owner, ['share', 'mine', 'one'], said('Who?'))
      await write(writer, ['observation', threadId, good.id], 'Still working.')
    },
  )

  let hole, inside, crossed
  await t.test('each kind is left out alone and listed without its words', async () => {
    const side = await bad('side', { $type: threads, title: 'Side' })
    const { cid: _, ...thread } = side
    await bad('typed', message({ thread: plan, text: 5 }))
    await bad('extra', message({ thread: plan, note: secret, link: raw.uri }))
    // Its source is there, but not at that revision. So it stays, without the link.
    await bad(
      'pinned',
      message({ thread: plan, text: 'Fine', citations: [{ ...pinned, cid: side.cid }] }),
    )
    crossed = await bad('crossed', message({ thread, replyTo: pinned }))
    hole = await bad('hole', { $type: threads, title: 7 })
    const { cid: __, ...holeRef } = hole
    inside = await bad(
      'inside',
      message({ thread: holeRef, kind: 'question', to: [bob.did], text: 'Which hose?' }),
    )
    await processAll()
    const { omitted, leftOut } = await brief()
    assert.equal(omitted, 5)
    assert.deepEqual(leftOut.map((r) => [r.rkey, r.reason]).sort(), [
      ['crossed', 'cross-thread'],
      ['extra', 'invalid'],
      ['hole', 'invalid'],
      ['lost', 'invalid'],
      ['typed', 'invalid'],
    ])
    for (const row of leftOut) {
      assert.deepEqual(Object.keys(row), ['repo', 'collection', 'rkey', 'id', 'reason'])
      assert.equal(row.repo, carol.did)
      assert.equal(row.id, id({ space, ...row }))
    }
    assert(!JSON.stringify(leftOut).includes(secret))
    const { item } = await owner([
      'read',
      id({ space, repo: carol.did, collection: messages, rkey: 'pinned' }),
    ])
    assert.deepEqual(item.changedSources, [
      { kind: 'cites', changed: true, thereNow: good.id },
    ])
    // What the bad ones point at stays, and so does a good message in a bad thread.
    assert.equal((await owner(['read', good.id])).item.text, good.text)
    assert.equal((await owner(['read', id(inside)])).item.incomplete, true)
  })

  await t.test(
    'a new record is refused by name if anything it needs is unusable',
    async () => {
      const { cid: _, ...thread } = hole
      const note = (value) => publish(bob, message({ thread: plan, ...value }))
      await refused(publish(bob, message({ thread })), by(hole))
      await refused(note({ citations: [crossed] }), by(crossed))
      await refused(note({ replyTo: crossed }), by(crossed))
      await refused(note({ citations: [{ ...pinned, cid: hole.cid }] }), by(pinned, bob))
      const missing = at(alice.did, messages, 'missing')
      await refused(
        note({ citations: [{ ...missing, cid: hole.cid }] }),
        by(missing, alice),
        1,
      )
      const other = at(alice.did, threads, 'mine')
      await refused(note({ thread: other, replyTo: pinned }), /cross-thread/)
      await refused(note({ text: ' ' }), /invalid/)
      await refused(publish(bob, message({})), /invalid/)
      await refused(writer(['observation', id(hole), good.id], 'Into it'), by(hole))
      await refused(
        writer(['observation', threadId, id(crossed)], 'Citing it'),
        by(crossed),
      )
      await refused(writer(['reply', id(inside)], 'Answer'), by(hole))
      await refused(writer(['read', id(hole)]), by(hole))
      await write(
        writer,
        ['observation', threadId, id(inside)],
        'Citing the good one works.',
      )
    },
  )

  await t.test('a writer’s own bad record stops only what would use it', async () => {
    const self = as(carol, 'writer')
    await write(self, ['share', 'fresh', 'one'], said('Mine?'))
    await refused(self(['share', 'hole', 'one'], said('In?')), by(hole))
    await refused(self(['share', 'fresh', 'x'], { ...said('?'), title: 'Other' }), /title/)
    await assert.rejects(publish(carol, { $type: threads, title: 'Again' }, 'hole'))
  })

  const worker = as(bob, 'worker:' + name),
    provider = as(bob, 'provider'),
    manager = as(alice, 'manager')
  let install, offerKey
  await t.test('the owner, an app and a handoff all work beside bad records', async () => {
    const guest = 'did:web:guest.example'
    await write(owner, ['grant', guest, 'reader'])
    await write(owner, ['remove', guest])
    const lens = await write(provider, ['catalog', 'publish'], mapping)
    offerKey = (await write(provider, ['apps', 'offer', lens.ref.rkey], offer)).ref.rkey
    install = ['apps', 'install', bob.did, offerKey, 'topic']
    const { ref } = await write(manager, install)
    const { preview } = await write(worker, ['apps', 'capture', ref.cid], convert(sample))
    assert.equal(preview.omitted, 5)
    assert.match(preview.omittedNotice, /droidspace brief/)
    const counts = { at: createdAt, processed: 1, failed: 0, remaining: 0 }
    await write(worker, ['apps', 'report', ref.cid], counts)
    const [hit] = (await writer(['evidence', 'winter timetable'])).matches
    const note = await write(writer, ['handoff', '--new', 'Next'], 'See ' + hit.citation)
    assert.equal(note.preview.omitted, 5)
    await write(manager, ['apps', 'disconnect', name])
  })

  await t.test(
    'a flood changes no approval, stops nobody and hides no other writer',
    async () => {
      const own = SpaceClient.openSpace(projectFor(namespace), space, { agent: bob.agent })
      await own.createRecord({ $type: threads, title: 1 }, 'slip', { validate: false })
      const topic = { ...convert(sample), title: 'Later' }
      const pending = [
        [owner, ['share', 'mine', 'two'], said('Then?')],
        [writer, ['observation', threadId, good.id], 'Before the flood.'],
        [manager, install, undefined],
      ]
      for (const step of pending) step.push((await step[0](step[1], step[2])).approval)
      for (let batch = 0; batch < 2; batch++)
        await raw.applyWrites(
          () =>
            Array.from({ length: 200 }, (_, n) =>
              lexicons.com.atproto.space.applyWrites.create.$build({
                collection: messages,
                rkey: 'flood-' + batch + '-' + n,
                value: { $type: messages, createdAt },
              }),
            ),
          { validate: false },
        )
      await processAll()
      for (const [call, args, text, approval] of pending) {
        await call([...args, '--approve', approval], text)
        await processAll()
      }
      const { omitted, leftOut } = await brief()
      assert.equal(omitted, 406)
      assert.equal(leftOut.length, 20)
      assert(leftOut.some((r) => r.repo === bob.did))
      const { installations } = await manager(['apps', 'list'])
      await write(worker, ['apps', 'capture', installations[0].cid], topic)
    },
  )

  await t.test('a silent writer stops only what needs that writer', async (t) => {
    let silent = carol.did
    const { getRepo } = SpaceClient.prototype
    t.mock.method(SpaceClient.prototype, 'getRepo', async function (options) {
      if (options.repo === silent) throw Error('no answer')
      return getRepo.call(this, options)
    })
    const { leftOut } = await brief()
    assert.deepEqual(leftOut[0], { repo: carol.did, reason: 'unavailable' })
    const { preview } = await write(owner, ['share', 'mine', 'three'], said('Alone?'))
    assert.equal(preview.omitted, 2)
    const { installations, partial, unreadable } = await manager(['apps', 'list'])
    // An app can go on, and say whose records it could not see.
    assert.deepEqual([partial, unreadable], [true, [leftOut[0]]])
    const topic = { ...convert(sample), title: 'Quiet' }
    await write(worker, ['apps', 'capture', installations[0].cid], topic)
    const lens = { ...mapping, lenses: [{ ...mapping.lenses[0], version: 2 }] }
    const again = await write(provider, ['catalog', 'publish'], lens)
    const next = await write(provider, ['apps', 'offer', again.ref.rkey], {
      ...offer,
      version: 2,
    })
    const review = await manager(['apps', 'install', bob.did, next.ref.rkey, 'topic'])
    assert.deepEqual(review.existing.unchecked, [carol.did])
    const who = new RegExp(carol.did)
    await refused(publish(bob, message({ thread: plan, citations: [inside] })), who, 1)
    await refused(manager(['apps', 'install', carol.did, offerKey, 'topic']), who, 1)
    await refused(as(alice, 'curator')(['catalog', 'enable', carol.did, 'x']), who, 1)
    await assert.rejects(publish(carol, { $type: threads, title: 'Mine' }), /no answer/)
    // The selected lens belongs to Bob, so nobody else can check a record without it.
    silent = bob.did
    const source = as(carol, 'source:' + name)
    await refused(source(['catalog', 'capture'], topic), new RegExp(bob.did), 1)
    await write(manager, ['apps', 'disconnect', name])
  })

  await t.test(
    'access, audience, approval and stale revisions are checked as before',
    async () => {
      const args = ['observation', threadId, good.id]
      const { approval } = await writer(args, 'Reviewed')
      await refused(writer([...args, '--approve', approval], 'Changed'), /./)
      await write(owner, ['grant', carol.did, 'reader'])
      await write(owner, ['grant', 'did:web:newcomer.example', 'reader'])
      assert((await brief()).omitted > 0)
      await refused(writer([...args, '--approve', approval], 'Reviewed'), /./)
      await refused(as(carol, 'writer')(['share', 'x', 'y'], said('?')), /Writer access/)
      await assert.rejects(publish(carol, { $type: threads, title: 'No' }), /Writer access/)
      await assert.rejects(
        bob.open(space).publish(rows(bob, { $type: threads, title: 'No' }), () => false),
        /not approved/,
      )
      const fresh = await writer(args, 'Reviewed')
      const own = SpaceClient.openSpace(projectFor(namespace), space, { agent: bob.agent })
      const renamed = { $type: threads, title: 'Renamed', createdAt }
      await own.putRecord(renamed, 'plan')
      await refused(writer([...args, '--approve', fresh.approval], 'Reviewed'), /./)
      await write(owner, ['remove', carol.did])
      await assert.rejects(as(carol, 'writer')(['brief']), { error: 'SpaceNotFound' })
    },
  )
})
