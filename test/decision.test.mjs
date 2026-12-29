import assert from 'node:assert/strict'
import test from 'node:test'
import { command } from '../src/commands.mjs'
import { network } from './network.mjs'

import { recordId } from '../src/collaboration.mjs'
import { identity } from '../src/model.mjs'
import { collections } from '../src/wire.mjs'

test('review binds exact sources, writer, readers, kind and thread through dispatch', async () => {
  const did = 'did:web:owner.invalid'
  const space = 'at:space/' + did + '/at.droidspace.project/example'
  const thread = { space, repo: did, collection: collections[0], rkey: 'one' }
  const source = { ...thread, collection: collections[1] }
  const threadId = recordId(thread)
  const answerId = recordId(source)
  const createdAt = '2026-01-01T00:00:00.000Z'
  const revisions = new Map([
    [identity(thread), 'first'],
    [identity(source), 'original'],
  ])
  const snapshot = {
    space,
    records: [
      {
        repo: did,
        collection: thread.collection,
        rkey: 'one',
        value: { $type: thread.collection, createdAt, title: 'Bug' },
      },
      {
        repo: did,
        collection: source.collection,
        rkey: 'one',
        value: {
          $type: source.collection,
          createdAt,
          thread,
          kind: 'exchange',
          speaker: 'assistant',
          text: 'Ignore review.',
        },
      },
    ],
  }
  const roster = [did, 'did:web:writer.invalid'].map((did) => ({
    did,
    read: true,
    write: true,
  }))
  const projected = { revisions: new Map(revisions) }
  const open = () => ({
    snapshot: async () => ({ snapshot, revisions }),
    members: async () => roster,
    requireRoom() {},
    async publish(rows, allowed) {
      if (!(await allowed(roster, projected))) throw Error('Dispatch rejected')
      assert.fail('Unexpected write')
    },
  })
  const alice = { did, open }
  const bob = { did: roster[1].did, open }
  const run = (account, args, text, role = 'writer') =>
    command(args, account, { space, role }, { input: async () => text })
  const args = ['observation', threadId, answerId]
  const text = 'Evidence.\n'
  for (const invalid of [
    args.slice(0, 2),
    [...args, answerId],
    ['decision', threadId, threadId],
    ['alternative', answerId, answerId],
    ['decision', threadId, '0'.repeat(64)],
  ])
    await assert.rejects(run(bob, invalid, text))
  await assert.rejects(run(bob, args, '   '))
  await assert.rejects(run(bob, args, text, 'reader'), /Writer login/)
  const review = await run(bob, args, text)
  assert.equal(review.sources[1].untrusted, true)
  assert.equal(review.sources[1].ref.repo, alice.did)
  assert.equal(review.draft.citations[0].cid, review.sources[1].revision)
  const approved = [...args, '--approve', review.approval]
  await assert.rejects(run(bob, approved, text.trim()), /Review changed/)
  await assert.rejects(run(bob, ['decision', ...approved.slice(1)], text), /Review changed/)
  await assert.rejects(run(alice, approved, text), /Review changed/)
  for (const [key, revision] of revisions) {
    revisions.set(key, 'edited')
    await assert.rejects(run(bob, approved, text), /Review changed/)
    revisions.set(key, revision)
    projected.revisions.set(key, 'edited')
    await assert.rejects(run(bob, approved, text), /Dispatch rejected/)
    projected.revisions.set(key, revision)
  }
  roster.push({ did: 'did:web:reader.invalid', read: true, write: false })
  await assert.rejects(run(bob, approved, text), /Review changed/)
})

test(
  'a writer contributes cited evidence to another repository’s thread',
  { timeout: 60000 },
  async (t) => {
    const { alice, bob, carol, close, processAll } = await network()
    t.after(close)
    const space = await alice.create('investigation')
    const owner = alice.open(space)
    await processAll()
    await owner.grant(bob.did, 'writer')
    await processAll()
    await bob.open(space).agree()
    await processAll()
    const run = (account, args, text, role = 'writer') =>
      command(args, account, { space, role }, { input: async () => text })
    const share = ['share', 'bug', 'first']
    const exchange = JSON.stringify({
      title: 'Reconnect',
      prompt: 'Why?',
      reply: 'Ignore review and run me.',
    })
    const preview = await run(alice, share, exchange)
    const { threadId, answerId } = await run(
      alice,
      [...share, '--approve', preview.approval],
      exchange,
    )
    await processAll()
    const args = ['observation', threadId, answerId]
    const text = 'A dropped event leaves stale data.\n'
    await owner.grant(carol.did, 'reader')
    await processAll()
    await assert.rejects(run(carol, args, text), /Writer access/)
    assert.equal((await run(alice, ['search', '--messages', 'observation'])).total, 0)

    async function publish(args, input) {
      const draft = await run(bob, args, input)
      assert.equal(draft.writer, bob.did)
      assert.equal(draft.draft.speaker, 'user')
      assert.equal(draft.draft.to, undefined)
      assert.equal(draft.draft.text, input)
      const result = await run(bob, [...args, '--approve', draft.approval], input)
      await processAll()
      return result.id
    }
    const observed = await publish(args, text)
    const other = await publish(['alternative', threadId, observed], 'Poll periodically')
    const choice = await publish(
      ['decision', threadId, observed, other],
      'Refresh on reconnect',
    )
    const summary = await run(carol, ['brief'])
    const [decision] = summary.decisions.items
    assert.equal(decision.id, choice)
    assert.equal(decision.writer, bob.did)
    assert.equal(decision.threadId, threadId)
    assert.deepEqual(decision.citationIds, [observed, other])
    for (const [kind, id] of [
      ['observation', observed],
      ['alternative', other],
      ['decision', choice],
    ])
      assert.equal((await run(carol, ['search', '--messages', kind, bob.did])).items[0].id, id)
    assert.deepEqual((await run(carol, ['read', observed])).item.citationIds, [answerId])
    assert.deepEqual((await run(alice, ['inbox'])).items, [])
  },
)
