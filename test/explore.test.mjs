// What a search of the web console finds and in which order, without a page.
import assert from 'node:assert/strict'
import test from 'node:test'
import { finderFor } from '../src/explore.mjs'

const hash = (n) => n.toString(16).padStart(64, 'a')
const record = (id, title, texts = {}, more = {}) => ({
  id,
  kind: 'issue',
  title,
  ref: {
    space: 'at:space/did:web:lab.example.org/at.droidspace.project/trial',
    repo: 'did:web:tester.example.org',
    collection: 'org.example.seeds.item',
    rkey: 'key-' + id,
    cid: 'revision-' + id,
  },
  passages: Object.entries({ title, ...texts }).map(([field, text]) => ({
    ...{ anchor: field, field, text },
    citation: `${id}-${field}`,
  })),
  relations: [],
  ...more,
})
const message = (id, kind, text, relations = {}, more = {}) => ({
  ...record(id, text.slice(0, 20)),
  ...{ source: 'droidspace', kind, messageId: id },
  passages: [{ anchor: id, field: kind, text, citation: `${id}-text` }],
  relations: Object.entries(relations).map(([kind, id]) => ({
    ...{ kind, id },
    status: 'linked',
  })),
  ...more,
})
// Words say more about a record if not every record has them.
const chairs = Array.from({ length: 20 }, (_, n) => record('chair' + n, 'Chair ' + n))
const ids = (results) => results.map(({ item }) => item.id)
const search = (items, query, more) => finderFor(items).search({ query, ...more })

test('full matches keep the order of the records, and five leads follow them', () => {
  const stops = [3, 4, 5, 6, 7, 8].map((n) => record('stop' + n, 'Ferry stop ' + n))
  const items = [
    ...stops,
    record('b', 'Boat', { comment: 'The ferry stop is missing.' }),
    record('a', 'Ferry stop missing', { comment: 'It dropped the cache.' }),
    ...chairs,
  ]
  const found = search(items, 'why is the ferry stop missing')
  assert.deepEqual([found.full, found.partial], [2, 5])
  assert.deepEqual(ids(found.results).slice(0, 2), ['b', 'a'])
  const leads = found.results.slice(2)
  assert(leads.every(({ item, lead }) => stops.includes(item) && lead.near))
  // Without a full match, all of them.
  const none = search([...stops, ...chairs], 'why is the ferry stop missing')
  assert.deepEqual([none.full, none.partial, none.weak], [0, 6, []])
  // If only the title matches, what else the record says comes first.
  const [, title] = found.results
  assert.deepEqual(
    title.title.map(({ field }) => field),
    ['comment'],
  )
  assert(!found.results[0].title)
  assert.deepEqual(found.terms, [
    'why is the ferry stop missing',
    'ferry',
    'stop',
    'missing',
  ])
})

test('a kind and a field limit what is found, also among the leads', () => {
  const items = [
    record('a', 'Ferry stop missing', { comment: 'Fine.' }),
    record('b', 'Pump', { comment: 'The ferry stop is missing.' }, { kind: 'note' }),
    record('c', 'Pump', { comment: 'The ferry has a stop.' }, { kind: 'note' }),
    ...chairs,
  ]
  const query = 'why is the ferry stop missing'
  const all = (more) => ids(search(items, query, more).results)
  assert.deepEqual(all(), ['a', 'b', 'c'])
  assert.deepEqual(all({ kind: 'issue' }), ['a'])
  assert.deepEqual(all({ field: 'comment' }), ['b', 'c'])
  assert.deepEqual(all({ kind: 'note', field: 'title' }), [])
  // Without words, a filter gives everything of its kind.
  assert.deepEqual(all({ query: ' ', kind: 'note' }), ['b', 'c'])
  assert.equal(all({ query: '' }).length, items.length)
})

test('an older version has to be named, and only its current one is a lead', () => {
  const old = record(
    'old',
    'Ferry stop',
    {},
    {
      observation: { status: 'superseded', newer: [{ id: 'now' }] },
    },
  )
  const now = record('now', 'Ferry stop', {}, { observation: { status: 'latest' } })
  const items = [old, now, ...chairs]
  assert.deepEqual(ids(search(items, 'ferry').results), ['now'])
  assert.deepEqual(ids(search(items, 'why does the ferry stop sink?').results), ['now'])
  for (const name of ['old', 'KEY-OLD', 'revision-old'])
    assert.deepEqual(ids(search(items, name).results), ['old'])
})

test('how often older versions said a word changes nothing', () => {
  const now = record('now', 'Ferry stop', {}, { observation: { status: 'latest' } })
  const old = Array.from({ length: 40 }, (_, n) =>
    record(
      'old' + n,
      'Ferry stop',
      {},
      {
        observation: { status: 'superseded', newer: [{ id: 'now' }] },
      },
    ),
  )
  const query = 'why does the ferry stop sink near?'
  for (const items of [
    [now, ...chairs],
    [now, ...old, ...chairs],
  ])
    assert.deepEqual(ids(search(items, query).results), ['now'])
})

test('a name and words may stand together, and the name alone is no passage', () => {
  const sent = message('m', 'observation', 'x'.repeat(30) + ' The float is stuck.')
  const commit = message('g', 'gitLink', 'abc123')
  const signed = record('s', 'Pump')
  signed.passages.push({ field: 'authorName', text: 'Robin', citation: 'n' })
  const finder = finderFor([sent, commit, signed], () => 'dana.example.org')
  const one = (query) => finder.search({ query }).results
  assert.deepEqual(ids(one('dana.example.org stuck')), ['m'])
  assert.deepEqual(
    [one('dana.example.org stuck')[0].sharer, one('stuck')[0].sharer],
    [true, false],
  )
  assert.deepEqual(ids(one('dana.example.org git commit')), ['g'])
  assert.deepEqual(one('Robin'), [])
  assert.equal(finder.search({ query: 'Robin', field: 'authorName' }).full, 1)
  // Without a name for the account, nothing is made up.
  assert.deepEqual(search([sent], 'undefined stuck').results, [])
})

test('a reply stands for its question, and a filter by kind finds either', () => {
  const items = [
    message('q', 'question', 'Why does the pump stall at dawn?'),
    message('a', 'answer', 'The float is stuck.', { replyTo: 'q' }),
    ...chairs,
  ]
  const query = 'What makes a pump stall?'
  assert.deepEqual(ids(search(items, query).results), ['a'])
  assert.deepEqual(ids(search(items, query, { kind: 'question' }).results), ['q'])
})

test('records that share a few words stand apart, and only once everything is here', () => {
  const fuses = [1, 2, 3, 4, 5, 6].map((n) =>
    record('fuse' + n, 'Shed ' + n, { comment: `Lantern fuse of day ${n}.` }),
  )
  const items = [...fuses, ...chairs]
  const query = 'Which lantern fuse did amber birch cedar daisy elder fern grass?'
  const found = search(items, query)
  assert.deepEqual([found.results, found.full, found.partial], [[], 0, 0])
  assert.equal(found.weak.length, 5)
  assert(found.weak.every(({ item, lead }) => fuses.includes(item) && !lead.near))
  assert.deepEqual(search(items, query, { loading: true }).weak, [])
})

test('a citation comes first, and one that was cut gives all that fit', () => {
  const [one, two] = [hash(1), hash(2)].map((end) => 'dsc1_' + end)
  const cited = (id, citation, more) => {
    const item = record(id, 'Pump ' + id, { comment: `See ${one} and ${two}.` }, more)
    item.passages[0].citation = citation
    return item
  }
  const old = { observation: { status: 'superseded', newer: [{ id: 'b' }] } }
  const items = [cited('c', 'x'), cited('a', one, old), cited('b', two)]
  const finder = finderFor(items)
  const whole = finder.search({ query: one })
  assert.deepEqual(ids(whole.results), ['a', 'c', 'b'])
  assert.deepEqual(whole.results[0], whole.quote.hit)
  assert.deepEqual(whole.results[0].passages, [items[1].passages[0]])
  // A record that cites itself is there once.
  assert.deepEqual(ids(finder.search({ query: two }).results), ['b', 'c'])
  // The current one comes first, and only the older one is marked unread.
  const cut = finder.search({ query: 'dsc1_' + 'a'.repeat(20) })
  assert.equal(cut.quote.cut, 20)
  assert.deepEqual(
    cut.quote.fitting.map(({ item, unread }) => [item.id, unread]),
    [
      ['b', false],
      ['a', true],
    ],
  )
  assert.deepEqual(ids(cut.results), ['b', 'a', 'c'])
  // What fits nothing, and what is no citation.
  assert.deepEqual(finder.citation('dsc1_12345678'), { cut: 8, fitting: [] })
  assert.equal(finder.citation('pump'), undefined)
  assert.equal(finder.citation(''), undefined)
  assert.deepEqual(finder.citation('dsc1_' + hash(3)), { token: 'dsc1_' + hash(3) })
  // An ID after dsc1_ leads to its record. Two passages with one citation lead to none.
  const named = record(hash(4), 'Named')
  assert.deepEqual(finderFor([named]).citation('dsc1_' + hash(4)), {
    isId: true,
    fitting: [{ item: named, passages: named.passages }],
  })
  const twice = finderFor([cited('d', one), cited('e', one)]).citation(one)
  assert.deepEqual(twice, { ambiguous: true })
})
