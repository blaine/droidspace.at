import test from 'node:test'
import assert from 'node:assert/strict'
import { cidForLex } from '@atproto/lex-cbor'
import { conversationActions } from './actions.ts'
import { collections, readProject } from '../src/wire.mjs'
import { ref } from '../src/model.mjs'

test('review a cited question, publish once and reply as the other writer', async () => {
  const space = 'at:space/did:web:team.invalid/at.droidspace.project/demo'
  const alice = 'did:web:alice.invalid',
    bob = 'did:web:bob.invalid'
  const roster = [alice, bob].map((did) => ({ did, read: true, write: true }))
  const [thread, message] = collections
  const createdAt = '2026-01-01T00:00:00.000Z'
  const rows = [
    {
      repo: alice,
      collection: thread,
      rkey: 'a',
      value: { $type: thread, createdAt, title: 'Reconnect' },
    },
  ]
  rows.push({
    repo: alice,
    collection: message,
    rkey: 'b',
    value: {
      $type: message,
      createdAt,
      kind: 'observation',
      speaker: 'user',
      text: 'Dropped notification',
      thread: ref(space, rows[0]),
    },
  })
  const state = () =>
    readProject({
      uri: space,
      authorize: async () => {},
      async *allRecords() {
        for (const { value, ...row } of rows)
          yield { ...row, record: value, valid: true, cid: await cidForLex(value) }
      },
    })
  const perform = conversationActions()
  const client =
    (did) =>
    (r, writer = true, connection = did) =>
      perform(
        r,
        {
          space,
          did,
          state,
          members: async () => roster,
          requireRoom() {},
          publish: async (records, allowed) => {
            assert.ok(await allowed(roster, await state()))
            assert.equal(records[0].repo, did)
            rows.push(...records)
          },
        },
        writer,
        connection,
        async () => true,
      )
  const ask = {
    action: 'ask',
    me: bob,
    to: alice,
    target: ref(space, rows[1]),
    text: 'How did this happen?',
  }
  const send = client(bob)
  await assert.rejects(send(ask, false))
  await assert.rejects(send({ ...ask, me: alice }))
  await assert.rejects(send({ ...ask, text: 'token=test' }))
  await assert.rejects(send({ ...ask, target: { ...ask.target, space: space + 'x' } }))
  const preview = await send(ask)
  assert.equal(preview.sources.length, 2)
  assert.equal(rows.length, 2)
  const approved = { ...ask, approval: preview.approval }
  await assert.rejects(send(approved, true, 'other'))
  await assert.rejects(send({ ...approved, text: 'changed' }))
  await assert.rejects(send(approved))
  await send(ask)
  roster.push({ did: 'did:web:carol.invalid', read: true, write: false })
  await assert.rejects(send(approved))
  const question = await send({ ...ask, approval: (await send(ask)).approval })
  await assert.rejects(send(approved))
  assert.equal(rows.length, 3)
  const reply = { action: 'reply', me: alice, target: question.ref, text: 'Timeout.' }
  const answer = client(alice)
  const result = await answer({ ...reply, approval: (await answer(reply)).approval })
  const { item } = await send({ me: bob, action: 'read', target: result.ref })
  assert.equal(item.text, 'Timeout.')
  assert.deepEqual(item.to, [bob])
})
