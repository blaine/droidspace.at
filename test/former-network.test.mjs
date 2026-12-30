// The owner takes away Bob's access and keeps what Bob shared readable, on real servers. The
// list is written by a helper of the tests, so that this checks only what readers do with it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { snapshotCache } from '../src/cache.mjs'
import { agreement, agreementKey, formerList, formerNote } from '../src/former.mjs'
import { recordId } from '../src/model.mjs'
import { collectionsForType, namespace } from '../src/namespace.mjs'
import { version, withApp } from './app-space.mjs'
import { exitCode, explain } from '../src/dispatch.mjs'
import { hiding, listing } from './former-note.mjs'
import { collection } from './limited.mjs'

const [threads, messages, gitLinks] = collectionsForType(namespace)
const all = ['create', 'update', 'delete']
const said = (value) => JSON.stringify(value)

// What Bob shares, and how the owner writes the list. Everything goes through the servers.
// `more` can share something else before the owner writes the list.
async function keeping({ lab, as, capture }, more = async () => {}) {
  const { space, people, settle } = lab
  const { alice, bob, carol } = people
  const writer = await as(bob, 'writer')
  const exchange = {
    ...{ title: 'Marigold order', prompt: 'Who pays for the marigolds?' },
    reply: 'The nursery was never paid.',
  }
  const shared = await writer.approve(['share', 'a', 'b'], exchange)
  const own = async () => {
    const refs = []
    for await (const { ref } of writer.account.open(space).ownPages()) refs.push(ref)
    return refs
  }
  const { rkey, cid } = (await own()).find((ref) => ref.rkey === 'b:r')
  const pinned = { space, repo: bob.did, collection: messages, rkey, cid: String(cid) }
  const issue = await capture(version(1, { links: [{ target: pinned }] }))
  const links = await lab.app(gitLinks, all, bob)
  const at = { space, repo: bob.did, collection: threads }
  const thread = { ...at, rkey: 'a' }
  await links.createRecord(
    {
      ...{ $type: gitLinks, thread, createdAt: '2026-01-02T00:00:00.000Z' },
      ...{ repository: 'https://example.org/garden', oid: 'a'.repeat(40) },
      citations: [pinned],
    },
    'link',
  )
  // Bob agreed when the Space was made.
  const agreeing = await lab.app(agreement, all, bob)
  const { body: agreed } = await agreeing.getRecord(agreement, agreementKey)
  const agree = () => agreeing.createRecord(agreed.value, agreementKey)
  await settle()
  const [notes, parts] = [
    await lab.app(formerNote, all, alice),
    await lab.app(formerList, all, alice),
  ]
  const write = async (rows) => {
    for (const { collection, rkey, record } of rows)
      await (collection === formerNote ? notes : parts).putRecord(record, rkey)
    await settle()
  }
  await more()
  await settle()
  const theirs = await own()
  // How often anybody asks Bob's server for records.
  let asked = 0
  const fetch = (input, init) => {
    const url = String(input?.url ?? input)
    if (url.includes(encodeURIComponent(bob.did)) && /getRepo|listRepoOps/.test(url))
      asked++
    return globalThis.fetch(input, init)
  }
  const reader = await as(carol, 'reader', undefined, { fetch })
  const cache = snapshotCache()
  const view = async () => {
    asked = 0
    const read = await reader.account.open(space, cache).snapshotWithCollections([])
    return { ...read, asked }
  }
  return {
    ...{ bob, writer, shared, issue, thread, links, view, theirs, reader },
    keep: async () => write(await listing(space, bob.did, theirs)),
    hide: async () => write([await hiding(space, bob.did)]),
    ...{ agree, disagree: () => agreeing.deleteRecord(agreement, agreementKey) },
    // The IDs of what a reader finds by Bob, and the whole answer.
    async found() {
      const answer = await reader.run(['memory', '--all'])
      assert(!('kept' in answer) && !said(answer).includes(agreement))
      const items = answer.items.filter(({ ref }) => ref.repo === bob.did)
      return { answer, ids: items.map((item) => item.id).sort() }
    },
  }
}

test('others see exactly what the owner’s list has', { timeout: 960000 }, async () => {
  await withApp(async (app) => {
    const { lab } = app
    const { space, admin, settle } = lab
    const k = await keeping(app)
    const { bob, found, view } = k
    const before = await found()
    // A conversation, two messages, a link and an issue.
    assert.equal(before.ids.length, 5)
    // With what Bob agreed to and that Bob was asked, the mapping and the offer.
    assert.equal(k.theirs.length, 9)
    await admin.remove(bob.did)
    await settle()
    const none = await found()
    assert.deepEqual([none.ids, none.answer.formerWriters.total], [[], 1])
    assert.equal((await view()).asked, 0)

    await k.keep()
    const after = await found()
    assert.deepEqual([after.ids, after.answer.formerWriters], [before.ids, undefined])
    // Carol only reads, and learns whose records these are.
    const { accounts, unread } = after.answer.keptWriters
    assert.deepEqual([accounts, unread], [[bob.did], 0])
    assert.equal(before.answer.keptWriters, undefined)
    const { result, members } = await view()
    assert.deepEqual(result.kept, { accounts: [bob.did], unread: [] })
    assert(!members.some((m) => m.did === bob.did))
    // The app has its name, and nobody can install it.
    const list = await k.reader.run(['apps', 'list'])
    assert.deepEqual(list.releases, [])
    assert.deepEqual(
      [list.installations[0].status, list.installations[0].recent[0].name],
      ['unavailable', 'Tracker'],
    )
    // The copy is used again: only what is new is asked for.
    const first = await view()
    assert.deepEqual([first.asked, first.result.kept.accounts], [1, [bob.did]])

    // Bob edits one, adds one with an old date and takes one back, on Bob's own server.
    const words = await lab.app(messages, all, bob)
    const [question, answer] = ['b:q', 'b:r']
    const now = (await words.getRecord(messages, answer)).body.value
    await words.putRecord({ ...now, text: 'The nursery was paid twice.' }, answer)
    await words.createRecord({ ...now, text: 'I said so before.' }, 'old')
    await k.links.deleteRecord(gitLinks, 'link')
    const rest = [threads, messages, collection]
      .map((name) => k.theirs.find((ref) => ref.collection === name && ref.rkey !== answer))
      .map((ref) => recordId({ ...ref, space, repo: bob.did }))
      .sort()
    const left = await found()
    assert.deepEqual(left.ids, rest)
    assert(
      left.ids.includes(recordId({ ...k.thread, collection: messages, rkey: question })),
    )
    assert.doesNotMatch(said(left.answer), /paid twice|said so before/)
    assert.deepEqual(
      (await view()).result.snapshot.records
        .filter((row) => row.repo === bob.did)
        .map((row) => row.rkey)
        .sort(),
      ['a', question],
    )

    // Without the agreement there is nothing. The same one again brings it back.
    await k.disagree()
    const without = await found()
    assert.deepEqual([without.ids, without.answer.formerWriters.total], [[], 1])
    assert.equal((await view()).result.kept, undefined)
    await k.agree()
    assert.deepEqual((await found()).ids, rest)

    // Access again changes nothing, until Bob shares something.
    await admin.grant(bob.did, 'writer')
    await settle()
    assert.deepEqual((await found()).ids, rest)
    assert.equal((await found()).answer.keptWriters, undefined)
    const { threadId } = k.shared
    const input = { prompt: 'Did it bloom?', reply: 'It did.' }
    await k.writer.approve(['share', 'a', 'c'], { title: 'Marigold order', ...input })
    const again = await found()
    assert(again.ids.includes(threadId))
    assert.equal(again.ids.length, 3 + 2 + 2)
    assert.match(said(again.answer), /paid twice/)

    // Removed once more, the old list still holds. Then the owner hides everything.
    await admin.remove(bob.did)
    await settle()
    assert.deepEqual((await found()).ids, rest)
    await k.hide()
    const hidden = await found()
    assert.deepEqual([hidden.ids, hidden.answer.formerWriters.total], [[], 1])
    const last = await view()
    assert.deepEqual([last.asked, last.result.kept], [0, undefined])
  })
})

test(
  'who may only read now takes back what is still shown',
  { timeout: 960000 },
  async () => {
    await withApp(async (app) => {
      const { lab, as, taker, capture } = app
      await capture(version(2))
      const k = await keeping(app)
      await k.keep()
      await lab.admin.grant(k.bob.did, 'reader')
      await lab.settle()
      const issues = async () =>
        (await k.found()).answer.items.filter((i) => i.ref.collection === collection).length
      assert.equal(await issues(), 2)
      const id = recordId(k.issue)
      const notes = await as(k.bob, 'withdraw:' + messages)
      const { linkedRecords } = await notes.run(['withdraw', k.shared.answerId])
      const linked = linkedRecords.items.map((item) => item.id)
      assert(linked.includes(id))
      assert.equal(new Set(linked).size, linked.length)
      const list = await taker.run(['withdraw', 'list'])
      // Each once, although the read has them too.
      assert.equal(
        list.items.find((i) => i.ref?.collection === collection || i.versions === 2)
          .versions,
        2,
      )
      assert.match(list.about, /only read here now\. .*can still be readable for others/)
      assert.doesNotMatch(list.about, /shows readers nothing/)
      const preview = await taker.run(['withdraw', id])
      assert.deepEqual([preview.access, preview.versions], ['read', 2])
      assert.doesNotMatch(preview.notice, /shows readers nothing/)
      assert.equal((await taker.approve(['withdraw', id])).versions, 2)
      assert.equal(await issues(), 0)
      assert.equal((await notes.approve(['withdraw', k.shared.answerId])).versions, 1)
      assert.doesNotMatch(said((await k.found()).answer), /never paid/)
    })
  },
)

const rejected = (code, text) => (error) => {
  assert.equal(exitCode(error), code, explain(error))
  assert.match(explain(error), text)
  return true
}

test(
  'a former writer whose server is silent stops nobody from taking back',
  { timeout: 960000 },
  async () => {
    await withApp(async (app) => {
      const { lab, as } = app
      const { space, admin, settle, people } = lab
      const { bob, carol } = people
      // The only thing that ever fails here is Bob's server, for Carol's requests.
      let silent = false
      const fetch = async (input, init) => {
        if (silent && String(input?.url ?? input).startsWith(bob.service))
          throw new TypeError('fetch failed')
        return globalThis.fetch(input, init)
      }
      const createdAt = '2026-01-02T00:00:00.000Z'
      const thread = (rkey) => ({ space, repo: carol.did, collection: threads, rkey })
      let issues
      const k = await keeping(app, async () => {
        await admin.grant(carol.did, 'writer')
        await settle()
        const titles = await lab.app(threads, all, carol)
        for (const name of ['answered', 'quiet'])
          await titles.createRecord(
            { $type: threads, title: 'On ' + name, createdAt },
            name,
          )
        const words = await lab.app(messages, all, bob)
        const about = { thread: thread('answered'), speaker: 'user', kind: 'exchange' }
        await words.createRecord(
          { $type: messages, ...about, text: 'By Bob.', createdAt },
          'inside',
        )
        const source = await as(carol, 'source:' + collection)
        const capture = async (n, change) =>
          recordId((await source.approve(['catalog', 'capture'], version(n, change))).ref)
        const hers = { id: 'ISSUE-9', title: 'Heron' }
        issues = [await capture(1, hers), await capture(2, hers)]
      })
      const titles = await as(carol, 'withdraw:' + threads, undefined, { fetch })
      const taker = await as(carol, 'withdraw:' + collection, undefined, { fetch })
      const [answered, quiet] = ['answered', 'quiet'].map((name) => [
        'withdraw',
        recordId(thread(name)),
      ])
      const item = ['withdraw', issues[1]]
      const approving = (args, { approval }) => [...args, '--approve', approval]

      // As long as Bob can write, it is worth waiting for the server.
      silent = true
      await assert.rejects(titles.run(quiet), rejected(1, /[Tt]ry again/))
      await assert.rejects(taker.run(item), rejected(1, /[Tt]ry again/))
      silent = false
      await k.keep()
      await admin.remove(bob.did)
      await settle()
      await assert.rejects(titles.run(answered), rejected(2, /messages by other people/))
      const usual = await titles.run(quiet)
      assert.doesNotMatch(usual.notice, /can't be seen now/)
      const both = await taker.run(item)
      assert.deepEqual([both.versions, both.otherVersions], [2, undefined])
      assert.doesNotMatch(both.notice, /mapping/)

      // Now nobody can tell whether Bob wrote there, or which versions belong together.
      silent = true
      const unsure = [await titles.run(answered), await titles.run(quiet)]
      for (const { notice, versions, incomplete, keptWriters } of unsure) {
        assert.match(
          notice,
          /lost write access wrote in it can't be seen now.*their messages stay/,
        )
        assert.equal(versions, 1)
        // Only their number, because Carol need not wait for this account.
        assert.deepEqual([keptWriters.unread, incomplete], [1, undefined])
      }
      const single = await taker.run(item)
      assert.deepEqual([single.versions, single.otherVersions], [1, 'unknown'])
      assert.deepEqual(single.unidentified, { total: 1, ids: [issues[0]] })
      assert.match(single.notice, /mapping.*lost write access.*can't be read now/)
      assert.match(single.notice, /: 1\. They may be versions/)
      assert.doesNotMatch(single.notice, /doesn't say which item it belongs to, so/)
      await assert.rejects(
        taker.run([...item, '--edited', 'body']),
        rejected(2, /mapping.*can't be read now.*withdraw ID/),
      )

      // It answers again before the approval, so what was reviewed isn't true any more.
      silent = false
      await assert.rejects(
        titles.run(approving(answered, unsure[0])),
        rejected(2, /messages by other people/),
      )
      await assert.rejects(titles.run(approving(quiet, unsure[1])), rejected(2, /Review/))
      await assert.rejects(taker.run(approving(item, single)), rejected(2, /Review/))
      assert.equal((await taker.run(item)).versions, 2)
      // It can also stop answering in between.
      silent = true
      await assert.rejects(titles.run(approving(quiet, usual)), rejected(2, /Review/))
      await assert.rejects(taker.run(approving(item, both)), rejected(2, /Review/))

      // Or never answer. Then everything can go, each on its own.
      for (const args of [answered, quiet])
        assert.equal((await titles.approve(args)).status, 'withdrawn')
      const receipt = await taker.approve(item)
      assert.deepEqual([receipt.status, receipt.otherVersions], ['withdrawn', 'unknown'])
      assert.match(receipt.notice, /mapping.*can't be read now/)
      assert.equal((await taker.approve(['withdraw', issues[0]])).status, 'withdrawn')
      silent = false
      for (const args of [answered, quiet, item])
        assert.equal(
          (await (args === item ? taker : titles).run(args)).status,
          'nothing-left',
        )
    })
  },
)
