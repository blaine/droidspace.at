// Someone shared so much that every view leaves their records out. They can still find out
// what takes the room, and take it back.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSafeFetch } from '@atproto-labs/fetch-node'
import { cidForLex, encode } from '@atproto/lex-cbor'
import { SpaceClient, lexicons } from '@atproto/lex-space'
import { writeRepoStar } from '@atproto/space'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { incomplete } from '../src/left-out.mjs'
import { recordId } from '../src/model.mjs'
import { appReport, collectionsForType, namespace } from '../src/namespace.mjs'
import { fromAgent } from '../src/transport.mjs'
import { version, withApp } from './app-space.mjs'
import { collection, everything, issue, limitedSpace, mapping } from './limited.mjs'

const [threads, messages] = collectionsForType(namespace)
const MiB = 1024 * 1024
const rejected = (code, text) => (error) => {
  assert.equal(exitCode(error), code, explain(error))
  assert.match(explain(error), text)
  return true
}

// The real limits, on disposable servers. Bob published the mapping too, so without his
// records nobody can tell which of them are versions of one item.
test('a writer over the limit finds what to withdraw', { timeout: 1200000 }, async (t) => {
  await withApp(async ({ lab, as, worker, taker, capture }) => {
    const { space, people, settle } = lab
    const { bob, carol } = people
    const exchange = { title: 'Costs', prompt: 'How much?', reply: 'See the draft.' }
    const writer = await as(bob, 'writer')
    const { threadId, answerId } = await writer.approve(['share', 'a', 'b'], exchange)
    const kept = await capture(version(1))

    // An app that shared a long issue again after every change.
    const raw = await lab.app(collection)
    const { create } = lexicons.com.atproto.space.applyWrites
    const day = (n) => new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString()
    const long = (id, title, count) =>
      Array.from({ length: count }, (_, n) =>
        create.$build({
          collection,
          rkey: id + '-' + n,
          value: issue({
            ...{ id, title: title + ' ' + n, updatedAt: day(n), comments: [], reviews: [] },
            bodies: [{ id: 'b1', text: 'x'.repeat(60000), authorId: 'U_ada' }],
          }),
        }),
      )
    // These come first in a listing, so the pages grow before the long ones begin.
    const short = Array.from({ length: 150 }, (_, n) =>
      create.$build({
        collection,
        rkey: 'ZEBRA-' + n,
        value: version(1, { id: 'ZEBRA', title: 'Zebra ' + n, updatedAt: day(n) }),
      }),
    )
    const rows = [...long('HERON', 'Heron', 800), ...long('PLOVER', 'Plover', 350)]
    const batches = [short]
    while (rows.length) batches.push(rows.splice(0, 15))
    const send = async () => {
      for (let b = batches.pop(); b; b = batches.pop()) await raw.applyWrites(() => b)
    }
    await Promise.all([send(), send(), send()])
    await settle()

    // Like the production sign-in, take at most 32 MiB from another account's server.
    const guarded = createSafeFetch({ ssrfProtection: false, responseMaxSize: 32 * MiB })
    const far = (url, init) => guarded(url, { ...init, redirect: 'error' })
    t.after(() => guarded[Symbol.asyncDispose]())
    const reader = await as(carol, 'reader', undefined, { fetch: far })
    const theirs = ({ items }) => items.filter(({ ref }) => ref.repo === bob.did)
    const before = await reader.run(['memory'])
    assert.deepEqual(theirs(before), [])
    assert.deepEqual(before.incomplete.writers, [{ repo: bob.did, reason: 'too-large' }])
    assert.match(before.incomplete.about, /size limit\..*droidspace withdraw list/)
    assert.doesNotMatch(before.incomplete.about, /later/)

    // Any sign-in of that account can list. The versions of an item count together.
    const newest = { space, repo: bob.did, collection, rkey: 'HERON-799' }
    const listed = await worker.run(['withdraw', 'list'])
    const [heron, plover, ...rest] = listed.items
    assert.deepEqual(
      [heron.id, heron.collection, heron.title, heron.versions, heron.revision],
      [recordId(newest), collection, 'Heron 799', 800, day(799)],
    )
    assert.deepEqual([plover.title, plover.versions], ['Plover 349', 350])
    assert(heron.bytes > 800 * 60000 && heron.bytes < 800 * 61000)
    assert.deepEqual(
      new Set(rest.map((i) => i.id)).isSupersetOf(
        new Set([threadId, answerId, recordId(kept)]),
      ),
      true,
    )
    assert.equal(listed.writer, bob.did)
    const { bytes, about } = listed.tooMuch
    // What others get is an archive, which differs from the listed size by some bytes for
    // each record.
    const over = listed.total.bytes - 32 * MiB
    assert(Math.abs(bytes - over) < listed.total.records * 90, bytes + ' ' + over)
    assert.match(about, /Other readers get nothing by this account now.*At least/)
    assert.equal(listed.incomplete, undefined)

    // A sign-in that bb paired takes no more than 32 MiB from its own server either.
    const paired = await as(bob, 'reader', undefined, { fetch: far, own: far })
    assert.deepEqual((await paired.run(['withdraw', 'list'])).items, listed.items)

    // What they shared in a conversation can go too.
    const talker = await as(bob, 'withdraw:' + messages)
    const words = await talker.run(['withdraw', answerId])
    assert.deepEqual([words.title, words.versions], ['See the draft.', 1])
    const titles = await as(bob, 'withdraw:' + threads)
    const full = titles.run(['withdraw', threadId])
    await assert.rejects(full, rejected(2, /your own messages/))

    const args = ['withdraw', heron.id]
    const preview = await taker.run(args)
    assert.deepEqual([preview.title, preview.versions], ['Heron 799', 800])
    assert.equal((await taker.approve(args)).status, 'withdrawn')
    assert.equal((await taker.run(args)).status, 'nothing-left')

    const after = await reader.run(['memory'])
    assert.equal(after.incomplete, undefined)
    assert.deepEqual(
      theirs(after)
        .map((i) => i.title)
        .filter((title) => /Plover|Marigold|Heron/.test(title))
        .sort(),
      ['Marigold plan 1', 'Plover 349'],
    )
    const now = await worker.run(['withdraw', 'list'])
    assert.deepEqual([now.items[0].id, now.tooMuch], [plover.id, undefined])
  })
})

const owner = 'did:web:owner.example'
const bob = 'did:web:bob.example'
const carol = 'did:web:carol.example'
const space = 'at:space/' + owner + '/at.droidspace.project/lab'

// Bob's account on a server that answers as `pages` says. A test that fails must end too.
const cids = new Map()
async function cidOf(value) {
  const key = JSON.stringify(value)
  if (!cids.has(key)) cids.set(key, (await cidForLex(value)).toString())
  return cids.get(key)
}
function server(t, pages) {
  const asked = []
  t.mock.method(SpaceClient, 'openSpace', () => ({
    listRecords: async ({ repo, collection, limit, cursor, signal }) => {
      asked.push({ repo, collection, limit, cursor })
      if (asked.length > 3000) throw Error('asked for too many pages')
      const { records, ...rest } = await pages({ collection, limit, cursor, signal })
      for (const r of records) r.cid ??= await cidOf(r.value)
      return { body: { records, ...rest } }
    },
  }))
  const project = fromAgent({ did: bob }, {}).open(space)
  const read = async (names = undefined) => {
    const rows = []
    for await (const row of project.ownPages(names)) rows.push(row)
    return rows
  }
  return { asked, read }
}
const row = (n, text = 'x', name = messages) => ({
  ...{ collection: name, rkey: 'r' + n },
  value: { text },
})

test('pages hold as much as fits, however many or large the records are', async (t) => {
  const all = Array.from({ length: 5000 }, (_, n) =>
    row(n, 'x'.repeat(n < 3000 ? 10 : 90000)),
  )
  const { asked, read } = server(t, ({ limit, cursor = '0' }) => {
    const end = Number(cursor) + limit
    const records = all.slice(Number(cursor), end)
    return { records, ...(end < all.length && { cursor: String(end) }) }
  })
  const rows = await read()
  assert.equal(rows.length, 5000)
  const value = { text: 'x'.repeat(10) }
  const { ref, bytes, value: got } = rows[0]
  const cid = await cidOf(value)
  assert.deepEqual(ref, { space, repo: bob, collection: messages, rkey: 'r0', cid })
  assert.deepEqual([got, bytes], [value, 21])
  assert(asked.every((a) => a.repo === bob && a.limit >= 1 && a.limit <= 1000))
  // Few requests for small records, and small pages for large ones.
  const from = (a) => Number(a.cursor ?? 0)
  assert(asked.filter((a) => from(a) < 3000).length <= 6)
  assert(asked.at(-1).limit * 90000 <= 9 * MiB)
  assert(asked.length < 40)
})

test('only the named collections are read, and an endless answer ends', async (t) => {
  const { asked, read } = server(t, ({ collection }) => ({
    records: [row(1, 'x', collection)],
  }))
  assert.equal((await read([threads, messages])).length, 2)
  assert.deepEqual(
    asked.map((a) => a.collection),
    [threads, messages],
  )
  for (const next of ['same', '']) {
    const loop = server(t, () => ({ records: [row(1)], cursor: next }))
    await assert.rejects(loop.read(), odd)
  }
  let n = 0
  const batch = () => Array.from({ length: 1000 }, () => row(n++))
  const endless = server(t, () => ({ records: batch(), cursor: 'c' + n }))
  await assert.rejects(endless.read(), rejected(2, /more than this command can list/))
})

const odd = rejected(1, /server gave an answer that can't be right.*Nothing was changed/)
test('a page that is too large for one answer is asked for again, smaller', async (t) => {
  const tooLarge = () => {
    const cause = Object.assign(Error('Response too large'), { statusCode: 502 })
    throw Error('fetch failed', { cause })
  }
  const sizes = Array.from({ length: 850 }, (_, n) => (n < 150 ? 10 : 60000))
  const pages = ({ limit, cursor = '0' }) => {
    const from = Number(cursor)
    const part = sizes.slice(from, from + limit)
    if (part.reduce((a, b) => a + b, 0) > 32 * MiB) tooLarge()
    const records = part.map((size, i) => row(from + i, 'x'.repeat(size)))
    const end = from + limit
    return { records, ...(end < sizes.length && { cursor: String(end) }) }
  }
  const { asked, read } = server(t, pages)
  assert.equal((await read()).length, 850)
  assert.deepEqual(
    asked.slice(0, 4).map((a) => [a.cursor, a.limit]),
    [
      [undefined, 10],
      ['10', 100],
      ['110', 1000],
      ['110', 250],
    ],
  )
  // A single record that is too large ends it. So does any other failure, at once.
  const hopeless = server(t, tooLarge)
  await assert.rejects(hopeless.read())
  assert.deepEqual(
    hopeless.asked.map((a) => a.limit),
    [10, 2, 1],
  )
  const down = server(t, () => {
    throw Error('down')
  })
  await assert.rejects(down.read(), /down/)
  assert.equal(down.asked.length, 1)
})

test('a server can neither keep the listing running nor stretch it', async (t) => {
  let n = 0
  const empty = server(t, () => ({ records: [], cursor: 'c' + n++ }))
  await assert.rejects(empty.read(), odd)
  assert(empty.asked.length < 5)
  // One empty page can be the last, or stand between others.
  const once = server(t, ({ cursor }) =>
    cursor ? { records: [row(1)] } : { records: [], cursor: 'c' },
  )
  assert.equal((await once.read()).length, 1)
  const long = rejected(1, /server didn't finish the list.*Nothing was changed/)
  const drip = server(t, () => ({ records: [row(n++)], cursor: 'c' + n }))
  await assert.rejects(drip.read(), long)
  assert(drip.asked.length <= 2000)
  t.mock.timers.enable({ apis: ['Date'] })
  const slow = server(t, () => {
    t.mock.timers.tick(50000)
    return { records: [row(n++)], cursor: 'c' + n }
  })
  await assert.rejects(slow.read(), long)
  assert(slow.asked.length <= 7)
  // The time also ends a request that gets no answer.
  const silent = server(t, ({ cursor, signal }) => {
    t.mock.timers.tick(299990)
    return cursor
      ? new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        )
      : { records: [row(1)], cursor: 'c' }
  })
  await assert.rejects(silent.read(), long)
})

test('what the list shows is what the record has', async (t) => {
  // The CID is what a deletion is approved for, so other words must not pass for it.
  const other = { ...row(1, 'Harmless.'), cid: await cidOf({ text: 'Keep this.' }) }
  await assert.rejects(server(t, () => ({ records: [other] })).read(), odd)
  // Nor may one record pass for two versions, or for a record of another kind.
  const twice = server(t, () => ({ records: [row(1), row(1)] }))
  await assert.rejects(twice.read(), odd)
  const again = server(t, ({ cursor }) =>
    cursor ? { records: [row(1)] } : { records: [row(1)], cursor: 'c' },
  )
  await assert.rejects(again.read(), odd)
  const stray = server(t, () => ({ records: [row(1, 'x', threads)] }))
  await assert.rejects(stray.read([messages]), odd)
  assert.equal((await stray.read()).length, 1)
})

test('the size in an archive is counted as others get it', async (t) => {
  const value = (n) => ({ text: 'x'.repeat(n * 40), n, links: [{ to: 'é' }] })
  const all = Array.from({ length: 700 }, (_, n) => ({
    ...{ collection: messages, rkey: String(n).padStart(n % 2 ? 4 : 200, '0') },
    value: value(n),
  })).sort((a, b) => (a.rkey < b.rkey ? -1 : 1))
  const rows = await server(t, () => ({ records: all.map((r) => ({ ...r })) })).read()
  const length = async (records) => {
    let sum = 0
    const commit = { rev: '3', data: new Uint8Array(32) }
    for await (const part of writeRepoStar(commit, records)) sum += part.length
    return sum
  }
  const entries = all.map((r) => ({ ...r, bytes: encode(r.value) }))
  const sum = rows.reduce((total, r) => total + r.archived, 0)
  assert.equal(sum, (await length(entries)) - (await length([])))
})

// `room` is what the others leave, and `missing` whom the view lacks.
const plenty = { records: 50000, bytes: 64 * MiB }
async function listing({ missing = [], room = plenty, publisher = bob } = {}) {
  const world = limitedSpace(space, owner, [bob, carol])
  const lens = await world.lens(publisher, mapping())
  await world.install(await world.offer(lens, [everything]), everything.id)
  await world.report(bob)
  const sizes = new Map()
  const share = async (record, bytes, archived = bytes) => {
    const made = await world.record(bob, record)
    sizes.set(made, { bytes, archived })
    return recordId(made.ref)
  }
  const { snapshotWithCollections } = world.project
  const lost = missing.map((e) => e.repo)
  const project = {
    async snapshotWithCollections(schemas, discover) {
      const there = ({ ref }) => !lost.includes(ref.repo)
      const found = await snapshotWithCollections(schemas, (select) =>
        discover((names) => select(names).filter(there)),
      )
      const left = { excluded: missing, omitted: missing.length }
      return {
        ...found,
        room,
        swappable: () => false,
        result: { ...found.result, ...(lost.length && left) },
      }
    },
    async *ownPages(names) {
      for (const made of world.rows)
        if (made.ref.repo === bob && (!names || names.includes(made.ref.collection)))
          yield { ...made, ...(sizes.get(made) ?? { bytes: 100, archived: 100 }) }
    },
  }
  const session = { role: 'reader', space, identifier: bob, profile: 'test' }
  const run = (...args) =>
    dispatch(['withdraw', ...args], { did: bob, open: () => project }, session, {})
  return { run, share }
}

test('the list says what to withdraw, and how much has to go', async () => {
  const large = [{ repo: bob, reason: 'too-large' }]
  const room = { records: 40000, bytes: 20 * MiB }
  const { run, share } = await listing({ missing: large, room })
  const old = version(1, { id: 'A' })
  await share(old, 9 * MiB)
  const current = await share(version(2, { id: 'A' }), 9 * MiB)
  const single = await share(version(3, { id: 'B', title: 'Heron' }), 10 * MiB)
  const broken = await share({ $type: collection, format: 9 }, 5)
  const { items, collections, total, tooMuch, incomplete, ...rest } = await run('list')
  assert.deepEqual(
    items.map((i) => [i.id, i.title, i.versions, i.bytes, i.otherVersions]),
    [
      [current, 'Marigold plan 2', 2, 18 * MiB, undefined],
      [single, 'Heron', 1, 10 * MiB, undefined],
      [broken, undefined, 1, 5, 'unknown'],
    ],
  )
  assert.equal(tooMuch.bytes, total.bytes - room.bytes)
  assert.equal(tooMuch.records, undefined)
  // This account's own records are here, so it is not among those that are missing.
  assert.equal(incomplete, undefined)
  assert.deepEqual([rest.untrusted, rest.next], [true, undefined])
  // Some kinds take room too, but can't be withdrawn.
  assert.deepEqual(
    collections.map((c) => [c.collection, c.records, c.withdrawable]).slice(0, 1),
    [[collection, 4, true]],
  )
  assert.equal(collections.find((c) => c.collection === appReport).withdrawable, false)
  assert.equal(
    collections.reduce((sum, c) => sum + c.bytes, 0),
    total.bytes,
  )
})

test('the limit on the number of records counts too, and enough room is no problem', async () => {
  const { run } = await listing({ room: { records: 1, bytes: 64 * MiB } })
  const { total, tooMuch } = await run('list')
  assert.deepEqual([tooMuch.records, tooMuch.bytes], [total.records - 1, undefined])
  const fine = await listing()
  assert.equal((await fine.run('list')).tooMuch, undefined)
  // This view has everything, but no other account can fetch so much in one answer.
  await fine.share(version(1), 40 * MiB)
  const far = await fine.run('list')
  const most = 32 * MiB
  assert(Math.abs(far.tooMuch.bytes - (far.total.bytes - most)) < 1024)
  // What counts for them is the archive, which has more than the records.
  const close = await listing()
  await close.share(version(1), most - 5000, most + 3000)
  const told = await close.run('list')
  assert(told.total.bytes < most)
  assert(told.tooMuch.bytes >= 3000 && told.tooMuch.bytes < 5000)
})

test('a long list goes on after the last item', async () => {
  const { run, share } = await listing()
  for (let n = 0; n < 25; n++) await share(version(1, { id: 'I' + n }), 1000 - n)
  const first = await run('list')
  assert.deepEqual([first.items.length, first.next], [20, first.items.at(-1).id])
  assert.match(first.showing, /20 of 25 items, the largest first/)
  const second = await run('list', '--after', first.next)
  assert.deepEqual([second.items.length, second.next], [5, undefined])
  assert.equal(new Set([...first.items, ...second.items].map((i) => i.id)).size, 25)
  await assert.rejects(
    run('list', '--after', '0'.repeat(64)),
    rejected(2, /from the start/),
  )
  for (const args of [
    ['list', 'x'],
    ['list', '--after'],
    ['list', '--after', 'x'],
  ])
    await assert.rejects(run(...args), rejected(2, /withdraw list/))
})

test('without the writer of the mapping, the list says that versions may be apart', async () => {
  const gone = [{ repo: carol, reason: 'unavailable' }]
  const { run, share } = await listing({ missing: gone, publisher: carol })
  await share(version(1), 10)
  await share(version(2), 10)
  const { items, incomplete } = await run('list')
  assert.deepEqual(
    items.map((i) => [i.versions, i.otherVersions]),
    [
      [1, 'unknown'],
      [1, 'unknown'],
    ],
  )
  assert.deepEqual(incomplete.writers, gone)
})

test('every answer that lacks a large writer says what they can do', () => {
  const huge = (repo) => ({ repo, reason: 'too-large' })
  const about = (...excluded) => incomplete({ excluded }).incomplete.about
  assert.match(about(huge(bob)), /1 writer .*size limit\. .*droidspace withdraw list/)
  assert.match(about(huge(bob), huge(owner)), /2 writers .*droidspace withdraw list/)
})
