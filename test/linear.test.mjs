import test from 'node:test'
import assert from 'node:assert/strict'
import { linear, query } from '../src/linear.mjs'
import { loginTarget, profileTarget } from '../src/profile.mjs'
import { recordId, runAction } from '../src/collaboration.mjs'
import { linearCollection } from '../src/namespace.mjs'
import { walkthrough } from '../scripts/demo-trail.mjs'

import { data, uuid } from '../scripts/demo-linear.mjs'
const env = { LINEAR_ACCESS_TOKEN: 'synthetic' }
const space = 'at:space/did:web:example.org/at.droidspace.project/demo'
test('local importer grants do not expand bb or console writer permissions', () => {
  assert.throws(() => loginTarget(space, 'linear'))
  assert.throws(() => profileTarget(space.replace('at.droidspace', 'app.getbb'), 'linear'))
  const scope = profileTarget(space, 'linear').scope
  assert.equal(
    scope,
    'atproto space:at.droidspace.project?authority=did%3Aweb%3Aexample.org&skey=demo&collection=' +
      linearCollection +
      '&action=read&action=create',
  )
  for (const role of ['reader', 'writer', 'owner'])
    assert(!loginTarget(space, role).scope.includes(linearCollection))
})

test(
  'Linear issue to shared decision, conversation and Git, via separate OAuth grant',
  { timeout: 360000 },
  async (t) => {
    await walkthrough(async ({ lab, trace }) => {
      const { space, bob, carol, admin, settle } = lab
      const writer = await lab.linearWriter()
      const config = { space, identifier: bob, role: 'linear' }
      const reader = { did: carol, open: () => lab.open() }
      const read = (...args) =>
        linear(
          ['list', ...args],
          reader,
          { space, identifier: carol, role: 'reader' },
          { env: {} },
        )
      const target = recordId(trace.decision.ref)
      let result = { data: structuredClone(data) }
      let variables
      const fetch = async (url, init) => {
        assert.equal(url, 'https://api.linear.app/graphql')
        assert.equal(init.redirect, 'error')
        assert.equal(init.method, 'POST')
        assert.equal(init.headers.authorization, 'Bearer synthetic')
        const body = JSON.parse(init.body)
        assert.equal(body.query, query)
        variables = body.variables
        return Response.json(result)
      }
      const send = (...args) => linear(args, writer, config, { env, fetch })
      const reference = ['reference', 'DEMO-42', target]
      const capture = ['capture', 'DEMO-42', target, '--comments']
      const publish = async (args, preview) => {
        const receipt = await send(...args, '--approve', preview.approval)
        await settle()
        return receipt
      }
      let link
      await t.test(
        'preview selects only identifiers, actual write is verified and replay-safe',
        async () => {
          const preview = await send(...reference)
          assert.deepEqual(variables, { id: 'DEMO-42', capture: false, comments: false })
          assert.deepEqual(Object.keys(preview.value).sort(), [
            '$type',
            'identifier',
            'issueId',
            'organizationId',
            'target',
          ])
          assert.equal(preview.value.target.cid, trace.decision.ref.cid)
          assert.equal((await read()).total, 0)
          link = await publish(reference, preview)
          assert.equal(link.created, true)
          assert.equal((await publish(reference, preview)).created, false)
          const list = await read('DEMO-42')
          assert.equal(list.total, 1)
          assert(!('note' in list))
          // Without a selector it looks like everything that is shared.
          const { total, note } = await read()
          assert.equal(total, 1)
          assert.match(note, /only what the built-in linear connector shared/)
          const [item] = list.items
          assert.equal(item.ref.repo, bob)
          assert.equal(item.ref.cid, link.ref.cid)
          assert.equal(item.mode, 'reference')
          assert(!item.capture)
          assert.equal(item.status, 'linked')
          assert.equal(item.messageId, target)
          assert.deepEqual(item.gitLinkIds, [recordId(trace.changes[0].ref)])
          const history = { did: carol, space, state: () => lab.open().snapshot() }
          const { item: decision } = await runAction(['read', item.messageId], history)
          assert.equal(decision.text, trace.decision.text)
          assert.equal(decision.citationIds.length, 2)
          assert.equal(
            (await runAction(['read', item.gitLinkIds[0]], history)).item.oid,
            trace.changes[0].oid,
          )
        },
      )
      await t.test('an issue with a key is refused before the review', async () => {
        const key = 'gh' + 'p_' + 'aB3dE5gH7jK9mN1pQ2sT4vW6yZ8bC0fL1234'
        result.data.issue.description = 'It fails with ' + key
        await assert.rejects(send(...capture), ({ message }) => {
          assert.match(message, /^Nothing was shared.* line 1 of \S+ has a key/)
          return !message.includes(key)
        })
        // Only the text has it, so the issue can still be named.
        assert.equal((await send(...reference)).preview, true)
        result.data = structuredClone(data)
      })
      await t.test(
        'live lookup follows a rename by UUID and refuses the wrong workspace',
        async () => {
          result.data.issue.identifier = 'OTHER-7'
          const live = await send('resolve', link.id)
          assert.equal(variables.id, data.issue.id)
          assert.equal(live.live.identifier, 'OTHER-7')
          assert.equal(live.live.url, data.issue.url)
          result.data.organization.id = uuid(7)
          await assert.rejects(send('resolve', link.id), /workspace/)
          result.data = structuredClone(data)
        },
      )
      await t.test(
        'stale approval, changed readers and incomplete source results fail closed',
        async () => {
          const preview = await send(...capture)
          assert.deepEqual(variables, { id: 'DEMO-42', capture: true, comments: true })
          result.data.issue.comments.nodes[0].body = 'changed'
          await assert.rejects(publish(capture, preview), /Review/)
          result.data = structuredClone(data)
          result.errors = [{ message: 'private details' }]
          await assert.rejects(send(...capture), /Incomplete Linear/)
          delete result.errors
          result.data.issue.comments.pageInfo.hasNextPage = true
          await assert.rejects(send(...capture), /Incomplete comment/)
          result.data = structuredClone(data)
          await admin.grant(carol, 'writer')
          await settle()
          await assert.rejects(publish(capture, preview), /Review/)
          await admin.grant(carol, 'reader')
          await settle()
          assert.equal((await read()).total, 1)
        },
      )
      await t.test(
        'captures preserve independent observations after reopening',
        async () => {
          const plain = await send('capture', 'DEMO-42', target)
          assert(!plain.value.capture.comments)
          await publish(capture, await send(...capture))
          result.data.issue.state = { id: uuid(9), name: 'Reopened', type: 'started' }
          await publish(capture, await send(...capture))
          const list = await read(target)
          assert.equal(list.total, 3)
          const copies = list.items.filter((i) => i.capture)
          assert.deepEqual(copies.map((i) => i.capture.state.type).sort(), [
            'completed',
            'started',
          ])
          assert.equal(
            copies[0].capture.comments[0].body,
            data.issue.comments.nodes[0].body,
          )
          assert(list.untrusted && !list.automaticSharing)
          assert.equal((await read(uuid(2))).total, 3)
          assert.equal((await read(link.id)).total, 1)
          assert.equal((await admin.snapshot()).snapshot.records.length, 5)
          await admin.remove(carol)
          await settle()
          await assert.rejects(read(), { error: 'SpaceNotFound' })
        },
      )
    })
  },
)
