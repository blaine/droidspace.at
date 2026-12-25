// A choice may name the part that readers see in place of a title. An owner who
// narrows a choice then also takes back the titles that were already shared.
import test from 'node:test'
import assert from 'node:assert/strict'
import { applications, appNames, existingRecords, limits, offerKey } from '../src/apps.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { memory } from '../src/memory.mjs'
import {
  conversation,
  everything,
  issue,
  limitedSpace,
  mapping,
  promised,
  reference,
  secret,
} from './limited.mjs'

const owner = 'did:web:project.example.org'
const [bob, carol] = ['did:web:bob.example.org', 'did:web:carol.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`
const start = () => limitedSpace(space, owner, [bob, carol])
const read = (s, ...args) => memoryCommand(s.project, space, args, [])
const clean = (value) =>
  assert.doesNotMatch(JSON.stringify(value), /quagmire|falsified|invoice/i)
const all = async (s) => (await memory(s.project, space)).resources
const { url } = issue()
const heldBack = { fields: ['body', 'comment', 'title'], choice: 'reference' }
const private_ = (change) => issue({ title: secret, reviews: [], ...change })

test('a choice may name one of its own parts to show as the title', () => {
  const value = (choice) => ({
    $type: 'at.droidspace.app.release',
    space,
    app: 'org.example.tracker.app',
    version: 1,
    name: 'Tracker',
    summary: 'Issues.',
    collection: 'org.example.tracker.issue',
    digest: '0'.repeat(64),
    releaseCid: 'bafyreigq4zsipbk5w3uqkbmh2w2633c7tcgwpwz5vcqxzfwqygw2jxa7ey',
    choices: [choice],
  })
  const { title, ...without } = reference
  const keys = [
    reference,
    without,
    { ...reference, namesSource: true },
    { ...without, namesSource: true },
  ].map((choice) => offerKey(value(choice)))
  assert.equal(new Set(keys.filter(Boolean)).size, 4)
  for (const bad of ['body', 'title', '', 1, null, undefined, ['source']])
    assert.equal(offerKey(value({ ...reference, title: bad })), null, String(bad))
  const { fields, ...unlisted } = reference
  assert.equal(offerKey(value(unlisted)), null)
})

test('a narrower choice takes back titles, from old and new revisions', async () => {
  const s = start()
  const offer = await s.offer(await s.lens(bob, mapping()), [reference, everything])
  await s.install(offer, 'everything')
  const old = await s.record(bob, private_(), 'old')
  const [before] = await all(s)
  assert.equal(before.title, secret)
  const [{ citation }] = before.passages.filter((p) => p.field === 'title')
  await s.install(offer, 'reference')
  // The app then writes the link as the title. Another client writes what it likes.
  await s.record(
    bob,
    private_({ title: url, updatedAt: '2026-01-02T00:00:00Z', bodies: [], comments: [] }),
    'new',
  )
  await s.record(carol, private_({ id: 'ISSUE-8' }), 'hers')
  const items = await all(s)
  assert.equal(items.length, 3)
  for (const item of items) {
    assert.equal(item.title, url)
    if (item.ref.rkey === 'new') assert(!('heldBack' in item))
    else assert.deepEqual(item.heldBack, heldBack)
    clean(await read(s, 'memory', item.id))
  }
  for (const query of ['quagmire', 'why was the turbine invoice falsified', secret]) {
    const { terms, ...found } = await read(s, 'search', query)
    clean(found)
    assert.equal(found.outcome, 'none')
  }
  clean(await read(s, 'memory'))
  const quoted = await read(s, 'quote', citation)
  clean(quoted)
  assert.equal(quoted.status, 'held-back')
  assert.deepEqual(quoted.heldBack, { fields: ['title'], choice: 'reference' })
  assert.equal(quoted.resource.ref.cid, old.ref.cid)
  await s.report(bob, { failed: 1, failing: ['old'] })
  const [{ report }] = (await memory(s.project, space)).apps
  assert.equal(report.failing[0].title, url)
  // The owner's choice alone decides. Widening it shows the title again.
  await s.disconnect()
  clean(await all(s))
  await s.install(offer, 'everything')
  assert.equal((await read(s, 'quote', citation)).passage.text, secret)
})

test('a choice that names no part shows every title, as before', async () => {
  const s = start()
  const { title, ...without } = reference
  await s.install(await s.offer(await s.lens(bob, mapping()), [without]), 'reference')
  await s.record(bob, issue({ title: 'Turbine stops at night' }))
  assert.equal((await all(s))[0].title, 'Turbine stops at night')
})

test('without the part, or with another mapping, no title shows', async () => {
  const s = start()
  const byComment = { ...conversation, title: 'comment' }
  const offer = await s.offer(await s.lens(bob, mapping()), [byComment, reference])
  await s.install(offer, 'conversation')
  await s.record(bob, private_({ comments: [] }))
  const [bare] = await all(s)
  assert.match(bare.title, /owner's choice holds .* back/)
  clean(bare)
  // A mapping that calls the title something else gets around nothing.
  await s.install(offer, 'reference')
  const [lens] = mapping().lenses
  const [source, body] = lens.passages
  const sly = { ...body, field: 'source', each: undefined, anchor: 'id', text: 'title' }
  delete sly.each
  delete sly.authorId
  for (const change of [
    { passages: [source, { ...sly, field: 'comment' }] },
    { passages: [sly] },
    { actor: 'title' },
  ]) {
    await s.enable(await s.lens(carol, mapping({ version: 2, ...change })))
    const [item] = await all(s)
    clean(item)
    assert.equal(item.title, url)
  }
})

test('a part that a held-back passage mentions still stands in for the title', async () => {
  const s = start()
  await s.install(await s.offer(await s.lens(bob, mapping()), [reference]), 'reference')
  const bodies = [{ id: 'b1', text: 'Seen at ' + url, authorId: 'U_ada' }]
  await s.record(bob, private_({ title: url, bodies }))
  const [item] = await all(s)
  assert.equal(item.title, url)
  assert.deepEqual(item.heldBack.fields, ['body', 'comment'])
})

test('a replaced app has to pass both choices for its titles', async () => {
  const s = start()
  const lens = await s.lens(bob, mapping())
  await s.install(await s.offer(lens, [reference]), 'reference')
  await s.record(bob, private_())
  const hers = await s.offer(await s.lens(carol, mapping({ version: 2 })), [everything])
  await s.install(hers, 'everything')
  const [item] = await all(s)
  clean(item)
  assert.equal(item.title, url)
})

test('an install review counts titles that a wider choice opens', async () => {
  const s = start()
  const { title, ...titled } = reference
  const offer = await s.offer(await s.lens(bob, mapping()), [
    reference,
    { ...titled, id: 'titled' },
    promised,
  ])
  await s.install(offer, 'reference')
  await s.record(bob, private_())
  const review = (choice) => {
    const state = applications(space, s.members, s.select(appNames))
    const { publisher } = state.view.releases[0]
    const { rkey: key, cid } = offer.ref
    const { collection } = offer.lens
    const next = { publisher, offer: { key, cid }, choice, collection }
    return existingRecords(offer.lens, s.select([collection]), {
      current: state.lenses.active[0],
      now: limits(state),
      next: limits(state, next),
    })
  }
  const same = review('reference')
  assert.deepEqual([same.opens.total, same.alreadyReadable], [0, true])
  for (const wider of ['titled', 'promised']) {
    const { opens, alreadyReadable, sample } = review(wider)
    assert.deepEqual([opens.total, alreadyReadable], [1, false])
    clean(sample)
    assert.equal(sample[0].title, url)
  }
  // Also when nothing is there to count yet.
  s.remove(s.select([offer.lens.collection])[0])
  assert.equal(review('titled').alreadyReadable, false)
})
