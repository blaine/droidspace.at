// The owner's choice limits what Droidspace shows, whoever wrote a record and with
// whichever client. These records hold words that the choice excludes.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as apps from '../src/apps.mjs'
import { applications, appNames, existingRecords, offerKey } from '../src/apps.mjs'
import { appCommand } from '../src/app-command.mjs'
import { catalogCommand } from '../src/catalog-command.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { memory } from '../src/memory.mjs'
import {
  collection,
  conversation,
  everything,
  issue,
  limitedSpace,
  mapping,
  promised,
  secret,
} from './limited.mjs'

const owner = 'did:web:project.example.org'
const [bob, carol] = ['did:web:bob.example.org', 'did:web:carol.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`
const start = () => limitedSpace(space, owner, [bob, carol])
const read = (s, ...args) => memoryCommand(s.project, space, args, [])
const clean = (value) =>
  assert.doesNotMatch(JSON.stringify(value), /quagmire|falsified|invoice/i)
const fields = (item) => item.passages.map((p) => p.field)
const only = async (s, lenses = []) => {
  const { resources } = await memory(s.project, space, lenses)
  assert.equal(resources.length, 1)
  return resources[0]
}
// What a reader could cite while the choice still allowed it.
async function citationOf(s, field) {
  const item = await only(s)
  return item.passages.find((p) => p.field === field).citation
}

test('an offer may list the passages that a choice allows, and keeps its key without', () => {
  const pin = 'bafyreigq4zsipbk5w3uqkbmh2w2633c7tcgwpwz5vcqxzfwqygw2jxa7ey'
  const offer = (choice) => ({
    $type: 'at.droidspace.app.release',
    space,
    app: 'org.example.tracker.app',
    version: 1,
    name: 'Tracker',
    summary: 'Issues.',
    collection: 'org.example.tracker.issue',
    digest: '0'.repeat(64),
    releaseCid: pin,
    choices: [choice],
  })
  const names = Array.from({ length: 33 }, (_, n) => 'f' + n)
  assert.equal(
    offerKey(offer(promised)),
    '3a3692d6dbd22c274a07f82af5a7ee4a0fe9be66bde6c8e1eb712c9c83078010',
  )
  const keys = [promised, conversation, everything].map((c) => offerKey(offer(c)))
  assert.equal(new Set(keys).size, 3)
  assert(offerKey(offer({ ...promised, fields: names.slice(1) })))
  for (const bad of [[], names, ['body', 'body'], ['Body'], [1], 'body', null])
    assert.equal(offerKey(offer({ ...promised, fields: bad })), null)
})

test('an offer is invalid if a choice names a passage that its mapping lacks', async () => {
  const s = start()
  const lens = await s.lens(bob, mapping())
  await s.offer(lens, [conversation])
  const state = () => applications(space, s.members, s.select(appNames))
  assert.equal(state().releases.size, 1)
  for (const name of ['reviews', 'title'])
    await s.offer(lens, [{ ...conversation, fields: ['body', name] }])
  assert.equal(state().releases.size, 1)
  assert.equal(state().view.invalid, 2)
})

test('a choice holds back passages in every record of its collection', async () => {
  const s = start()
  const offer = await s.offer(await s.lens(bob, mapping()), [conversation, everything])
  await s.record(bob, issue())
  await s.install(offer, 'everything')
  const whole = await only(s)
  assert.deepEqual(fields(whole), ['title', 'source', 'body', 'comment', 'review'])
  assert(!('heldBack' in whole))
  const cited = await citationOf(s, 'review')
  // Narrowing holds back what is already there, and records by any other writer.
  await s.install(offer, 'conversation')
  await s.record(carol, issue({ id: 'ISSUE-8' }))
  const { resources } = await memory(s.project, space)
  assert.equal(resources.length, 2)
  for (const item of resources) {
    assert.deepEqual(fields(item), ['title', 'source', 'body', 'comment'])
    assert.deepEqual(item.heldBack, { fields: ['review'], choice: 'conversation' })
  }
  clean(resources)
  // Neither matches, leads, counts nor a title that shares a word show it.
  for (const query of [
    'quagmire',
    'why was the turbine invoice falsified',
    'turbine forecast',
    'U_cy',
    'r1',
  ]) {
    const { terms, ...found } = await read(s, 'search', query)
    clean(found)
    assert.doesNotMatch(JSON.stringify(found), /U_cy|"r1"/)
    assert.equal(found.searched.passages, 8)
    assert.equal(found.total, 0)
  }
  const [hit] = (await read(s, 'evidence', 'turbine stops at night')).matches
  assert.deepEqual(hit.heldBack, { fields: ['review'], choice: 'conversation' })
  assert.equal(hit.titleOnly.total, 3)
  const rows = await read(s, 'memory')
  clean(rows)
  for (const row of rows.items) assert.deepEqual(row.heldBack, hit.heldBack)
  for (const { id } of resources) clean(await read(s, 'memory', id))
  // A citation of the held-back words says why, without them.
  const quoted = await read(s, 'quote', cited)
  clean(quoted)
  assert.equal(quoted.status, 'held-back')
  assert.deepEqual(quoted.heldBack, { fields: ['review'], choice: 'conversation' })
  assert.match(quoted.about, /owner's choice/)
  assert.equal(quoted.passage, undefined)
  assert.equal(quoted.resource.ref.repo, bob)
  // It still holds after a disconnect. A wider choice opens it again.
  await s.disconnect()
  clean((await memory(s.project, space)).resources)
  assert.equal((await read(s, 'quote', cited)).status, 'held-back')
  await s.install(offer, 'everything')
  assert.equal((await read(s, 'quote', cited)).passage.text, secret)
})

test('a choice without a list sets no limit', async () => {
  const s = start()
  await s.install(await s.offer(await s.lens(bob, mapping()), [promised]), 'promised')
  await s.record(bob, issue())
  const item = await only(s)
  assert.equal(fields(item).at(-1), 'review')
  assert(!('heldBack' in item))
})

test('another mapping of the same records shows no more than the choice does', async () => {
  const s = start()
  const offer = await s.offer(await s.lens(bob, mapping()), [conversation])
  await s.install(offer, 'conversation')
  await s.record(bob, issue())
  // It calls a review a comment, and names the reviewer's words as the author.
  const [lens] = mapping().lenses
  const [source, body, comment, review] = lens.passages
  const renamed = mapping({
    version: 2,
    passages: [
      source,
      body,
      { ...comment, field: 'reply' },
      { ...review, field: 'comment' },
      { ...body, field: 'other', authorId: 'text' },
    ],
  })
  await s.enable(await s.lens(carol, renamed))
  const item = await only(s)
  clean(item)
  assert.deepEqual(fields(item), ['title', 'source', 'body', 'reply', 'other'])
  assert.deepEqual(item.heldBack, { fields: ['comment'], choice: 'conversation' })
  assert.equal(item.passages.at(-1).authorId, undefined)
  // A local mapping can't get around it either.
  const local = compileLenses(renamed)
  clean((await memory(s.project, space, local)).resources)
  // Nor can one that takes other parts of the item from the review.
  const nested = issue({ review: { title: secret }, id: 'ISSUE-9' })
  const sly = start()
  const first = await sly.offer(await sly.lens(bob, mapping()), [conversation])
  await sly.install(first, 'conversation')
  await sly.record(bob, nested)
  for (const change of [
    { title: 'review.title' },
    { actor: 'review.title' },
    { revision: 'review.title' },
  ]) {
    await sly.enable(await sly.lens(carol, mapping({ version: 3, ...change })))
    clean(await only(sly))
  }
})

test('without the mapping behind the choice, every passage is held back', async () => {
  const s = start()
  const offer = await s.offer(await s.lens(bob, mapping()), [conversation])
  await s.install(offer, 'conversation')
  await s.record(carol, issue())
  const cited = await citationOf(s, 'comment')
  s.remove(offer)
  const item = await only(s)
  assert.deepEqual(item.passages, [])
  assert.match(item.title, /holds .* back/)
  assert.deepEqual(item.heldBack, {
    fields: ['body', 'comment', 'review', 'source', 'title'],
    choice: 'conversation',
  })
  const quoted = await read(s, 'quote', cited)
  assert.equal(quoted.status, 'held-back')
  // The owner may have allowed it, so don't blame the choice alone.
  assert.match(quoted.about, /mapping.*can't read/)
  assert.equal((await read(s, 'search', 'breaker turbine')).outcome, 'none')
  assert.equal((await read(s, 'memory')).items[0].passages, 0)
  assert.equal((await read(s, 'memory', item.id)).item.id, item.id)
})

test('a replaced publisher keeps the last choice made for it as well', async () => {
  const s = start()
  const lens = await s.lens(bob, mapping())
  await s.install(await s.offer(lens, [conversation]), 'conversation')
  await s.record(bob, issue())
  await s.record(carol, issue({ id: 'ISSUE-8' }))
  const cited = await citationOfWriter(s, bob, 'comment')
  const theirs = await s.lens(carol, mapping())
  const [narrow, wide] = [
    { ...conversation, id: 'narrow', fields: ['source', 'body', 'review'] },
    { ...promised, id: 'wide' },
  ]
  const offer = await s.offer(theirs, [narrow, wide])
  // The new choice covers both writers. Both choices cover the replaced one.
  await s.install(offer, 'narrow')
  const shown = async () => {
    const { resources } = await memory(s.project, space)
    const of = (did) => fields(resources.find((r) => r.ref.repo === did)).slice(1)
    return [of(bob), of(carol)]
  }
  assert.deepEqual(await shown(), [
    ['source', 'body'],
    ['source', 'body', 'review'],
  ])
  assert.equal((await read(s, 'quote', cited)).heldBack.choice, 'narrow')
  await s.install(offer, 'wide')
  assert.deepEqual(await shown(), [
    ['source', 'body', 'comment'],
    ['source', 'body', 'comment', 'review'],
  ])
})
async function citationOfWriter(s, did, field) {
  const { resources } = await memory(s.project, space)
  const { passages } = resources.find((r) => r.ref.repo === did)
  return passages.find((p) => p.field === field).citation
}

test('a citation made with an earlier mapping keeps to the choice', async () => {
  const s = start()
  const before = await s.offer(await s.lens(bob, mapping()), [everything])
  await s.install(before, 'everything')
  await s.record(bob, issue())
  const [review, comment] = [await citationOf(s, 'review'), await citationOf(s, 'comment')]
  const [lens] = mapping().lenses
  const [, , , last] = lens.passages
  const passages = [...lens.passages.slice(0, 3), { ...last, field: 'verdict' }]
  const now = await s.offer(await s.lens(bob, mapping({ version: 2, passages })), [
    conversation,
  ])
  await s.install(now, 'conversation')
  const held = await read(s, 'quote', review)
  clean(held)
  assert.deepEqual(held.heldBack, { fields: ['review'], choice: 'conversation' })
  assert.equal(held.status, 'held-back')
  assert.equal(held.earlierMapping.current.version, 2)
  assert.equal((await read(s, 'quote', comment)).passage.text, 'The breaker trips first.')
})

test('a title that a held-back passage repeats is held back too', async () => {
  const titles = [
    secret,
    'QUAGMIRE  forecast says…',
    'Review: ' + secret + '!',
    'Quagmire forecast says the turbine...',
  ]
  for (const title of titles) {
    const s = start()
    const offer = await s.offer(await s.lens(bob, mapping()), [conversation])
    await s.install(offer, 'conversation')
    await s.record(bob, issue({ title }))
    const item = await only(s)
    clean(item)
    assert.match(item.title, /owner's choice holds .* back/)
    assert.deepEqual(item.heldBack.fields, ['review', 'title'])
    assert.deepEqual(fields(item), ['source', 'body', 'comment'])
    // The neutral title is ours, so it is no lead to the record.
    const found = await read(s, 'search', 'which choice did the owner title midnight')
    assert.equal(found.leads, undefined)
  }
})

test('an install review says how many records it opens, without held-back words', async () => {
  const s = start()
  const lens = await s.lens(bob, mapping())
  const offer = await s.offer(lens, [conversation, everything, promised])
  await s.record(bob, issue({ title: secret }))
  await s.record(carol, issue({ id: 'ISSUE-8', reviews: [] }))
  const review = (choice) => {
    const state = applications(space, s.members, s.select(appNames))
    const { publisher, key } = state.view.releases[0]
    const next = { publisher, offer: { key, cid: offer.ref.cid }, choice }
    return existingRecords(lens, s.select([lens.collection]), {
      current: state.lenses.active[0],
      now: apps.limits(state),
      next: apps.limits(state, { ...next, collection: lens.collection }),
    })
  }
  const first = review('conversation')
  assert.equal(first.total, 2)
  assert.equal(first.opens.total, 2)
  assert.equal(first.alreadyReadable, false)
  clean(first)
  assert.match(first.sample.map((r) => r.title).join(), /holds .* back/)
  await s.install(offer, 'conversation')
  const narrow = review('conversation')
  assert.deepEqual([narrow.opens.total, narrow.alreadyReadable], [0, true])
  // The mapping stays the same, but one record has a review.
  for (const wider of ['everything', 'promised']) {
    const { total, opens, alreadyReadable } = review(wider)
    assert.deepEqual([total, opens.total, alreadyReadable], [2, 1, false])
    assert.deepEqual(opens.covered, { writers: [bob], atMost: 10 })
  }
  await s.install(offer, 'promised')
  const back = review('conversation')
  assert.deepEqual([back.opens.total, back.alreadyReadable], [0, true])
})

// Any mapping may call its relation replyTo. Its record is still no reply in a conversation.
test('a search works when a record that calls itself a reply is held back whole', async () => {
  const s = start()
  const { at: thread } = await s.say(owner, 'valves', { title: 'Valves' })
  const { at, id } = await s.say(owner, 'asked', { thread, text: 'Which gate sticks?' })
  const relations = [{ kind: 'replyTo', each: 'links', target: 'target' }]
  const only = { ...conversation, id: 'reviews', fields: ['review'] }
  const offer = await s.offer(await s.lens(bob, mapping({ relations })), [everything, only])
  const [{ ref }] = (await memory(s.project, space)).resources.filter((r) => r.id === id)
  const target = { ...at, cid: ref.cid }
  const text = 'The north one sticks'
  const bodies = [{ id: 'b1', text, authorId: 'U_ada' }]
  await s.record(bob, issue({ title: text, bodies, reviews: [], links: [{ target }] }))
  for (const choice of ['reviews', 'everything']) {
    await s.install(offer, choice)
    const { resources } = await memory(s.project, space)
    const item = resources.find((r) => r.kind === 'issue')
    assert.equal(item.relations[0].status, 'linked')
    assert.equal(item.passages.length === 0, choice === 'reviews')
    const { matches } = await read(s, 'evidence', 'which gate sticks')
    assert.equal(matches.find((hit) => hit.id === id).replies, undefined)
  }
})

test('what a former writer’s app shared keeps its words and its limits', async () => {
  const s = start()
  const offer = await s.offer(await s.lens(bob, mapping()), [conversation, everything])
  await s.install(offer, 'everything')
  await s.record(bob, issue())
  await s.record(carol, issue({ id: 'ISSUE-8' }))
  await s.report(bob)
  const cited = await citationOfWriter(s, bob, 'review')
  await s.install(offer, 'conversation')
  const [before, { apps: named }] = [
    applications(space, s.members, s.select(appNames)),
    await memory(s.project, space),
  ]
  s.leave(bob)
  const { resources, apps: health } = await memory(s.project, space)
  assert.equal(resources.length, 2)
  for (const item of resources) {
    assert.deepEqual(fields(item), ['title', 'source', 'body', 'comment'])
    assert.deepEqual(item.heldBack, { fields: ['review'], choice: 'conversation' })
  }
  clean(resources)
  assert.equal((await read(s, 'quote', cited)).status, 'held-back')
  // It still has its name, and can do nothing.
  assert.deepEqual([health[0].name, health[0].status], ['Tracker', 'unavailable'])
  assert.deepEqual([named[0].name, named[0].status], ['Tracker', 'installed'])
  const kept = applications(space, s.members, s.select(appNames), [bob])
  assert.deepEqual(kept.heads.get(collection).limit, before.heads.get(collection).limit)
  assert.equal(kept.releases.size, 1)
  assert.deepEqual(kept.view.releases, [])
  // Without the list, there would be neither its name nor any words.
  const gone = applications(space, s.members, s.select(appNames))
  assert.deepEqual(gone.heads.get(collection).limit.fields, [])
})

test('a former writer’s app stays off after access again, until a new write', async () => {
  const s = start()
  const offer = await s.offer(await s.lens(bob, mapping()), [everything])
  await s.install(offer, 'everything')
  await s.report(bob)
  const now = (kept) =>
    applications(space, s.members, s.select(appNames), kept).heads.get(collection)
  assert.deepEqual([now().status, now().report.processed], ['installed', 3])
  assert.deepEqual([now([bob]).status, now([bob]).report], ['unavailable', undefined])
  // Who may read and write decides what the owner approved, and nothing else.
  assert.equal(now([bob]).audience, now().audience)
  assert.equal(now([carol]).status, 'installed')
})

test('nobody can choose a former writer’s app or mapping, but everybody can stop it', async () => {
  const s = start()
  const theirs = await s.lens(bob, mapping())
  const offer = await s.offer(theirs, [everything])
  const hers = await s.lens(carol, mapping({ version: 2 }))
  await s.offer(hers, [everything])
  await s.install(offer, 'everything')
  const account = { did: owner, open: () => s.project }
  const session = (role) => ({ role, space, identifier: owner })
  const catalog = (...args) => catalogCommand(account, session('curator'), args)
  const apps = (...args) => appCommand(account, session('manager'), args)
  const publishers = async (list) => (await list('list')).releases.map((r) => r.publisher)
  assert.equal((await publishers(catalog)).length, 2)
  assert.equal((await publishers(apps)).length, 2)
  s.leave(bob)
  assert.deepEqual(await publishers(catalog), [carol])
  assert.deepEqual(await publishers(apps), [carol])
  const install = apps('install', bob, offer.ref.rkey, 'everything')
  await assert.rejects(install, /This app can't be installed now.*stays readable/)
  const enable = catalog('enable', bob, theirs.digest)
  await assert.rejects(enable, /This mapping can't be chosen now.*stays readable/)
  // Another try doesn't help either if that account's server can't be read.
  const { snapshotWithCollections } = s.project
  const unread = async (...args) => {
    const read = await snapshotWithCollections(...args)
    const excluded = [{ repo: bob, reason: 'unavailable' }]
    return {
      ...read,
      result: { ...read.result, excluded, kept: { accounts: [], unread: [bob] } },
    }
  }
  s.project.snapshotWithCollections = unread
  for (const [refused, words] of [
    [
      apps('install', bob, offer.ref.rkey, 'everything'),
      /^This app can't be installed now/,
    ],
    [catalog('enable', bob, theirs.digest), /^This mapping can't be chosen now/],
  ])
    await assert.rejects(refused, ({ message }) => {
      assert.match(message, words)
      assert.doesNotMatch(message, /stays readable|[Tt]ry again/)
      return true
    })
  s.project.snapshotWithCollections = snapshotWithCollections
  assert.equal((await apps('disconnect', collection)).value.enabled, false)
  assert.equal((await catalog('disable', collection)).value.enabled, false)
  assert.equal((await catalog('enable', carol, hers.digest)).value.publisher, carol)
  assert.equal((await catalog('export', bob, theirs.digest)).version, 1)
  // Another writer still can't share what the choice holds back, and is told so.
  const worker = { ...session('source:' + collection), identifier: carol }
  const body = JSON.stringify(issue({ id: 'ISSUE-9' }))
  const hold = await s.offer(theirs, [conversation], { version: 2 })
  await s.install(hold, 'conversation')
  const capture = catalogCommand(
    { did: carol, open: () => s.project },
    worker,
    ['capture'],
    async () => body,
  )
  await assert.rejects(capture, /choice "conversation" doesn't allow.*review/)
})

test('a citation made with a former writer’s earlier mapping still opens', async () => {
  const s = start()
  const before = await s.offer(await s.lens(bob, mapping()), [everything])
  await s.install(before, 'everything')
  await s.record(carol, issue())
  const cited = await citationOf(s, 'comment')
  const next = await s.offer(await s.lens(bob, mapping({ version: 2 })), [everything])
  await s.install(next, 'everything')
  const opened = await read(s, 'quote', cited)
  s.leave(bob)
  const { passage, earlierMapping } = await read(s, 'quote', cited)
  assert.equal(passage.text, 'The breaker trips first.')
  assert.deepEqual(earlierMapping, opened.earlierMapping)
})
