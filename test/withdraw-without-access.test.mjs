// Somebody takes back what they shared in a Space that they can't read or write any more. Their
// own server still has it, and only a clear answer by the Space's server leads there.
import test from 'node:test'
import assert from 'node:assert/strict'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { recordId } from '../src/model.mjs'
import { collectionsForType, namespace } from '../src/namespace.mjs'
import { collection } from './limited.mjs'
import { version, withApp } from './app-space.mjs'

const [threads, messages] = collectionsForType(namespace)
const rejected = (code, text) => (error) => {
  assert.equal(exitCode(error), code, explain(error))
  assert.match(explain(error), text)
  return true
}
const said = (value) => JSON.stringify(value)
const fields = 'title,body,comment'
const body = (text) => [{ id: 'b1', text, authorId: 'U_ada' }]
const isAccess = (input) => String(input?.url ?? input).includes('space.authorizeSpaceSync')
const answer = (status, error) =>
  Response.json(error ? { error, message: 'Synthetic.' } : {}, { status })
// What somebody without access must never read: that records stay readable, or that they
// will.
const promise = /(stay|remain|still|will be)s? readable|can still read/i
// Every way to look at a withdrawal, of which none may change anything.
const ways = (id) => [
  ['withdraw', 'list'],
  ['withdraw', 'list', '--edited', fields],
  ['withdraw', id],
  ['withdraw', id, '--edited', fields],
]

// A conversation by bob with a reply by the owner, and an issue with three versions.
async function shared({ lab, as, capture }) {
  const { alice, bob } = lab.people
  const writer = await as(bob, 'writer')
  const owner = await as(alice, 'writer')
  const exchange = {
    title: 'Marigold order',
    prompt: 'Who pays for the marigolds?',
    reply: 'The nursery was never paid.',
  }
  const { threadId, answerId } = await writer.approve(['share', 'a', 'b'], exchange)
  const { id: reply } = await owner.approve(
    ['decision', threadId, answerId],
    'Ask Zephyrine to pay.',
  )
  const make = (n, text) => capture(version(n, { title: 'Crane', bodies: body(text) }))
  const first = await make(1, 'Call Orlo on 555 0142. The winch is loose.')
  const second = await make(2, 'The winch is loose.')
  const third = await make(3, 'The winch is loose, still.')
  const other = await capture(version(4, { id: 'ISSUE-8', title: 'Heron' }))
  const question = recordId({
    ...{ space: lab.space, repo: bob.did, collection: messages, rkey: 'b:q' },
  })
  const issue = [first, second, third].map(recordId)
  return { threadId, answerId, question, reply, issue, other: recordId(other) }
}
// What bob's own server has, whoever may read the Space.
async function kept({ account }, space) {
  const ids = []
  for await (const { ref } of account.open(space).ownPages([collection, ...allNative]))
    ids.push(recordId(ref))
  return ids.sort()
}
const allNative = collectionsForType(namespace)

test('a removed person takes back what they shared', { timeout: 960000 }, async () => {
  await withApp(async (app) => {
    const { lab, as, worker, reader, taker } = app
    const { space, admin, settle, people } = lab
    const { bob, carol } = people
    const { threadId, answerId, question, reply, issue, other } = await shared(app)
    const notes = await as(bob, 'withdraw:' + messages)
    const titles = await as(bob, 'withdraw:' + threads)
    const before = await notes.run(['withdraw', answerId])
    assert.deepEqual([before.access, before.linked], [undefined, 1])
    await admin.remove(bob.did)
    await settle()
    await assert.rejects(worker.run(['memory', answerId]), { error: 'SpaceNotFound' })

    // Nothing by others, and nobody else's name. Their own records only.
    const unseen = (result) => {
      const text = said(result).replaceAll(said(space).slice(1, -1), 'SPACE')
      for (const word of [lab.alice, carol.did, reply, 'Zephyrine'])
        assert(!text.includes(word), word)
      assert.doesNotMatch(text, promise)
      return result
    }
    const list = unseen(await notes.run(['withdraw', 'list']))
    assert.deepEqual([list.access, list.writer], ['none', bob.did])
    assert.match(list.about, /no access to this Space/)
    assert.deepEqual(
      list.items.map(({ id, versions }) => [id, versions]).sort(),
      [
        [issue[2], 3],
        [other, 1],
        [answerId, 1],
        [question, 1],
        [threadId, 1],
      ].sort(),
    )
    for (const name of ['tooMuch', 'together', 'noNewShares', 'incomplete', 'reports'])
      assert.equal(list[name], undefined, name)

    // One message. What can't be seen is named, and nothing is claimed about it.
    const args = ['withdraw', answerId]
    const preview = unseen(await notes.run(args))
    assert.deepEqual(
      [preview.access, preview.linked, preview.linkedRecords, preview.audience],
      ['none', 'unknown', undefined, 'unknown'],
    )
    assert.deepEqual([preview.title, preview.versions], ['The nursery was never paid.', 1])
    assert.match(preview.notice, /no access to this Space/)
    assert.match(preview.notice, /can't be seen.*who can read.*whether records by others/)
    assert.match(preview.notice, /Copies .* may remain/)
    assert.match(preview.notice, /You can't undo this/)
    // A review that somebody made while they had access is out of date.
    await assert.rejects(
      notes.run([...args, '--approve', before.approval]),
      rejected(2, /[Rr]eview/),
    )
    await assert.rejects(
      notes.run([...args, '--approve', 'f'.repeat(64)]),
      rejected(2, /[Rr]eview/),
    )
    await assert.rejects(worker.run(args), rejected(2, /withdraw:COLLECTION/))
    await assert.rejects(
      titles.run(args),
      rejected(2, new RegExp('withdraw:' + messages.replaceAll('.', '\\.'))),
    )
    const receipt = unseen(await notes.approve(args))
    assert.deepEqual(
      [receipt.status, receipt.versions, receipt.access],
      ['withdrawn', 1, 'none'],
    )
    assert.equal((await notes.run(args)).status, 'nothing-left')
    // Somebody else's record looks like none at all.
    const foreign = unseen({ ...(await notes.run(['withdraw', reply])), id: '' })
    const none = await notes.run(['withdraw', 'a'.repeat(64)])
    assert.deepEqual(foreign, { ...none, id: '' })
    assert.equal(none.status, 'nothing-left')

    // Only the older version with words that were edited out.
    const edited = unseen(await worker.run(['withdraw', 'list', '--edited', fields]))
    assert.deepEqual(
      [edited.access, edited.total, edited.items.map((i) => [i.id, i.versions])],
      ['none', 1, [[issue[2], 1]]],
    )
    const older = ['withdraw', issue[2], '--edited', fields]
    const review = unseen(await taker.run(older))
    assert.deepEqual(
      review.goes.map(({ id, wordsGoneFrom }) => [id, wordsGoneFrom]),
      [[issue[0], ['body']]],
    )
    assert.deepEqual(review.stays, { id: issue[2], others: 1 })
    // They can't open it, so nobody tells them to.
    assert.doesNotMatch(review.notice, /memory ID/)
    assert.match(review.notice, /mapping that you published/)
    assert.doesNotMatch(said(review), /orlo|555 0142/i)
    assert.equal((await taker.approve(older)).versions, 1)
    assert.equal((await taker.run(older)).status, 'nothing-left')

    // The rest of the item, under any of its IDs.
    const whole = ['withdraw', issue[1]]
    const all = unseen(await taker.run(whole))
    assert.deepEqual([all.versions, all.goes.length], [2, 2])
    assert.doesNotMatch(all.notice, /share it again/)
    assert.equal((await taker.approve(whole)).status, 'withdrawn')

    // A conversation's title goes after their own messages. Whether others wrote is unknown.
    const title = ['withdraw', threadId]
    await assert.rejects(titles.run(title), rejected(2, /your own messages/))
    await notes.approve(['withdraw', question])
    const last = unseen(await titles.run(title))
    assert.match(last.notice, /can't be seen whether others wrote in/)
    assert.equal((await titles.approve(title)).status, 'withdrawn')
    assert.deepEqual(await kept(taker, space), [other])

    // With access again, what is gone stays gone, and the rest is there.
    await admin.grant(bob.did, 'writer')
    await settle()
    const again = await notes.run(['withdraw', 'list'])
    assert.deepEqual([again.access, again.items.map((i) => i.id)], [undefined, [other]])
    assert.match(said(await reader.run(['memory', reply])), /Ask Zephyrine/)
  })
})

test('somebody who may only read now takes back too', { timeout: 960000 }, async () => {
  await withApp(async (app) => {
    const { lab, as, reader, taker, worker } = app
    const { bob, carol } = lab.people
    const { threadId, answerId, question, reply, issue, other } = await shared(app)
    const notes = await as(bob, 'withdraw:' + messages)
    const titles = await as(bob, 'withdraw:' + threads)
    await lab.admin.grant(bob.did, 'reader')
    await lab.settle()

    const list = await notes.run(['withdraw', 'list'])
    assert.equal(list.access, 'read')
    assert.equal(list.items.find((i) => i.id === issue[2]).versions, 3)
    const args = ['withdraw', answerId]
    const preview = await notes.run(args)
    // They can read the others, so the preview still says who refers to it.
    assert.deepEqual([preview.access, preview.linked], ['read', 1])
    assert.deepEqual(
      preview.linkedRecords.items.map((i) => i.id),
      [reply],
    )
    assert(preview.audience.some((m) => said(m).includes(carol.did)))
    assert.match(preview.notice, /You can only read here now/)
    assert.doesNotMatch(said(preview), promise)
    // So long after the first read that the approval needs another one.
    const slow = {
      ...notes.account,
      open: (...at) => {
        const project = notes.account.open(...at)
        const withdraw = async (...given) => {
          const { now } = Date
          Date.now = () => now() + 6000
          try {
            return await project.withdraw(...given)
          } finally {
            Date.now = now
          }
        }
        return { ...project, withdraw }
      },
    }
    assert.equal((await notes.approve(args, undefined, slow)).status, 'withdrawn')
    await assert.rejects(notes.run(['withdraw', reply]), rejected(2, /another writer/))

    const found = await worker.run(['withdraw', 'list', '--edited', fields])
    assert.deepEqual([found.access, found.total], ['read', 1])
    const older = ['withdraw', issue[2], '--edited', fields]
    assert.deepEqual(
      (await taker.run(older)).goes.map((v) => v.id),
      [issue[0]],
    )
    assert.equal((await taker.approve(older)).versions, 1)
    assert.equal((await taker.approve(['withdraw', issue[2]])).versions, 2)

    // The owner wrote in the conversation, and this account can see that.
    const title = ['withdraw', threadId]
    await assert.rejects(titles.run(title), rejected(2, /other people/))
    await notes.approve(['withdraw', question])
    await assert.rejects(titles.run(title), rejected(2, /other people/))
    assert.deepEqual(await kept(taker, lab.space), [other, threadId].sort())
    assert.match(said(await reader.run(['memory', reply])), /Ask Zephyrine/)

    // Removed after the review: nothing goes before a new one.
    const rest = ['withdraw', other]
    const { approval } = await taker.run(rest)
    await lab.admin.remove(bob.did)
    await assert.rejects(
      taker.run([...rest, '--approve', approval]),
      rejected(2, /[Rr]eview/),
    )
    assert.equal((await kept(taker, lab.space)).length, 2)
  })
})

test('whoever never was a member learns nothing', { timeout: 960000 }, async () => {
  await withApp(async ({ lab, as }) => {
    const { alice, carol } = lab.people
    // One Space that is there, one that isn't, and one that is gone for this account.
    const there = lab.space.replace(/[^/]+$/, 'orchard')
    const missing = lab.space.replace(/[^/]+$/, 'nowhere')
    const owner = await lab.signIn(alice, 'owner', undefined, { target: there })
    assert.equal(await owner.create('orchard'), there)
    const at = async (target) => {
      const role = 'withdraw:' + messages
      const account = await lab.signIn(carol, role, undefined, { target })
      const session = { role, space: target, identifier: carol.did, profile: 'test' }
      return (args) => dispatch(args, account, session, { lenses: async () => [] })
    }
    const [real, none] = [await at(there), await at(missing)]
    const id = 'b'.repeat(64)
    for (const args of [
      ['withdraw', 'list'],
      ['withdraw', id],
    ]) {
      const [one, two] = [await real(args), await none(args)]
      const plain = (result, target) => said(result).replaceAll(target, 'SPACE')
      assert.equal(plain(one, there), plain(two, missing))
      assert.match(said(one), /or there is no such Space/)
      assert.doesNotMatch(said(one), promise)
    }
    const list = await real(['withdraw', 'list'])
    assert.deepEqual([list.total.records, list.items, list.collections], [0, [], []])
    assert.equal((await real(['withdraw', id])).status, 'nothing-left')
    // Somebody removed who never shared anything gets the same.
    await lab.admin.remove(carol.did)
    const removed = await as(carol, 'withdraw:' + messages)
    const same = await removed.run(['withdraw', 'list'])
    assert.equal(
      said(same).replaceAll(lab.space, 'SPACE'),
      said(list).replaceAll(there, 'SPACE'),
    )
  })
})

test('only a clear answer leads to this way', { timeout: 960000 }, async () => {
  await withApp(async (app) => {
    const { lab, as } = app
    const { bob } = lab.people
    const { issue } = await shared(app)
    const role = 'withdraw:' + collection
    let fault, own
    const asked = []
    const fetches = {
      fetch: async (input, init) => {
        if (!isAccess(input) || !fault) return fetch(input, init)
        asked.push('access')
        return fault(input, init)
      },
    }
    const taker = await as(
      bob,
      role,
      (agent) => ({
        did: agent.did,
        fetchHandler: (path, init) => (own && own(path)) || agent.fetchHandler(path, init),
      }),
      fetches,
    )
    const before = await kept(taker, lab.space)
    const args = ['withdraw', issue[2]]
    const faults = {
      silent: () => Promise.reject(new TypeError('fetch failed')),
      'an error of the server': () => answer(500, 'InternalServerError'),
      'a proxy in front of it': () => new Response('<p>Not found</p>', { status: 404 }),
      'too many requests': () => answer(429, 'RateLimitExceeded'),
      'a refusal of this app': () => answer(403, 'AppNotAuthorized'),
      'an account that is paused': () => answer(400, 'RepoDeactivated'),
      'a bad token': () => answer(400, 'InvalidDelegationToken'),
      // It says no, and then it doesn't answer when it is asked once more.
      'a no that is not repeated': (() => {
        let count = 0
        return () => (count++ % 2 ? answer(502) : answer(400, 'SpaceNotFound'))
      })(),
    }
    const all = async (approval) => {
      for (const [name, make] of Object.entries(faults)) {
        fault = make
        for (const look of [...ways(issue[2]), [...args, '--approve', approval]])
          await assert.rejects(taker.run(look), (error) => {
            const code =
              name === 'a refusal of this app' ? 2 : /too many/.test(name) ? 5 : 1
            assert.equal(exitCode(error), code, name + ': ' + explain(error))
            return true
          })
      }
      fault = undefined
      assert.deepEqual(await kept(taker, lab.space), before)
    }
    // With access, and just as much without.
    await all((await taker.run(args)).approval)
    await lab.admin.remove(bob.did)
    await lab.settle()
    const { approval, access } = await taker.run(args)
    assert.equal(access, 'none')
    await all(approval)
    assert(asked.length)

    // Records that are too large for one answer come page by page, with the same result.
    const tooLarge = Object.assign(Error('Response too large'), { statusCode: 502 })
    own = (path) => path.includes('space.getRepo') && Promise.reject(tooLarge)
    assert.equal((await taker.run(args)).approval, approval)
    own = undefined

    // Their own server can fail as well. Nothing then passes for an empty list.
    const failing = (part) => (path) => path.includes(part) && answer(502)
    for (const [part, look] of [
      ['getDelegationToken', ['withdraw', 'list']],
      ['space.listRecords', ['withdraw', 'list']],
      ['space.getRepo', args],
      ['space.getRepo', [...args, '--approve', approval]],
      ['space.applyWrites', [...args, '--approve', approval]],
    ]) {
      own = failing(part)
      await assert.rejects(taker.run(look), rejected(1, /./), part)
    }
    own = undefined
    assert.deepEqual(await kept(taker, lab.space), before)

    // Given access again between the review and the approval: review again, the usual way.
    await lab.admin.grant(bob.did, 'writer')
    await lab.settle()
    await assert.rejects(
      taker.run([...args, '--approve', approval]),
      rejected(2, /[Rr]eview/),
    )
    assert.deepEqual(await kept(taker, lab.space), before)
    const usual = await taker.run(args)
    // The Space's server says no as often as `no` tells, and then it lets the account in.
    const refusing = (no, error = 'SpaceNotFound') => {
      let left = no
      fault = (...request) => (left-- > 0 ? answer(400, error) : fetch(...request))
    }
    for (const error of ['SpaceNotFound', 'SpaceDeleted', 'AccountNotAuthorized']) {
      refusing(Infinity, error)
      assert.equal((await taker.run(args)).approval, approval, error)
    }
    refusing(1)
    await assert.rejects(taker.run(args), rejected(1, /changed just now.*Run the command/))
    // Removed after the first look of the approval. That one still found access.
    let looks = 0
    fault = (...request) => (looks++ < 2 ? fetch(...request) : answer(400, 'SpaceNotFound'))
    await assert.rejects(
      taker.run([...args, '--approve', usual.approval]),
      rejected(2, /[Rr]eview/),
    )
    assert.equal(looks, 3)
    // The last look is just before the deletion.
    refusing(2)
    await assert.rejects(
      taker.run([...args, '--approve', approval]),
      rejected(1, /changed just now.*Run the command/),
    )
    fault = undefined
    assert.deepEqual(await kept(taker, lab.space), before)
    assert.deepEqual([usual.access, usual.linked], [undefined, 0])
    assert.equal((await taker.approve(args)).versions, 3)
    assert.equal((await kept(taker, lab.space)).length, before.length - 3)
  })
})

test('without the mapping, records go one by one', { timeout: 960000 }, async () => {
  await withApp(async ({ lab, as, capture }) => {
    const { alice, bob, carol } = lab.people
    const reader = await as(alice, 'reader')
    await capture(version(1))
    await lab.admin.grant(carol.did, 'writer')
    await lab.settle()
    await (await as(carol, 'agreement')).approve(['agree'])
    // The mapping is bob's.
    const source = await as(carol, 'source:' + collection)
    const share = async (n) =>
      recordId((await source.approve(['catalog', 'capture'], version(n))).ref)
    const ids = [await share(2), await share(3)]
    await lab.admin.remove(carol.did)
    await lab.settle()
    const hers = await as(carol, 'withdraw:' + collection)
    const list = await hers.run(['withdraw', 'list'])
    assert.deepEqual(
      list.items.map((i) => [i.id, i.versions, i.otherVersions]).sort(),
      ids.map((id) => [id, 1, 'unknown']).sort(),
    )
    for (const args of [
      ['withdraw', 'list', '--edited', fields],
      ['withdraw', ids[0], '--edited', fields],
    ])
      await assert.rejects(hers.run(args), rejected(2, /mapping that you published/))
    const args = ['withdraw', ids[0]]
    const preview = await hers.run(args)
    assert.deepEqual(
      [preview.versions, preview.otherVersions, preview.unidentified],
      [1, 'unknown', { total: 1, ids: [ids[1]] }],
    )
    assert.match(preview.notice, /mapping .* can't be read without access/)
    assert.doesNotMatch(said(preview), new RegExp(bob.did))
    const receipt = await hers.approve(args)
    assert.equal(receipt.status, 'withdrawn')
    assert.match(receipt.notice, /This record is gone\. The mapping/)
    assert.doesNotMatch(receipt.notice, /Every version/)
    assert.deepEqual(await kept(hers, lab.space), [ids[1]])
    assert.equal((await reader.run(['memory', '--all'])).items.length, 1)
  })
})
