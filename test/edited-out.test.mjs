import assert from 'node:assert/strict'
import test from 'node:test'
import { checkFields, compare, editedFields, wordsOf } from '../src/edited-out.mjs'
import { recordId } from '../src/model.mjs'
import { withdraw } from '../src/withdraw.mjs'
import { collection, everything, issue, limitedSpace, mapping } from './limited.mjs'

const fields = ['title', 'description', 'comment']
const item = (title, description, comments = {}, state = 'Todo') => ({
  title,
  passages: [
    { field: 'state', anchor: 's', text: state },
    { field: 'description', anchor: 'i', text: description },
    ...Object.entries(comments).map(([anchor, text]) => ({
      field: 'comment',
      anchor,
      text,
    })),
  ],
})
const gone = (before, now, of = fields) => {
  const side = (item) => ({ places: wordsOf(item, of), names: [...fields, 'state'] })
  return compare(side(before), side(now), of).gone
}

test('words that were changed or taken out are gone, and added ones are not', () => {
  const before = item('Crane', 'Call Orlo on 0555 0142.', { a: 'Paint is ordered.' })
  const cases = [
    [item('Crane', 'Call Orlo on 0555 0142.', { a: 'Paint is ordered.' }, 'Done'), []],
    // Added in front, between and behind, with other punctuation and case.
    [
      item('The crane', 'Please call Orlo, now, on 0555-0142 – today!', {
        a: 'paint is ordered',
        b: 'New.',
      }),
      [],
    ],
    [item('Crane', 'Call the office.', { a: 'Paint is ordered.' }), ['description']],
    [item('Crane', 'Call Orlo on 0555 0143.', { a: 'Paint is ordered.' }), ['description']],
    [item('Crane', 'Call Orlo on 0555 0142.'), ['comment']],
    // The same words in another place say something else.
    [item('Crane', 'Call Orlo on 0555 0142. Paint is ordered.'), ['comment']],
    [item('Winch', '', {}), ['title', 'description', 'comment']],
  ]
  for (const [now, expected] of cases) assert.deepEqual(gone(before, now), expected)
  // A single word can be a name.
  assert.deepEqual(gone(item('Crane', 'Orlo'), item('Crane', 'O.')), ['description'])
  // Only in the fields that were named.
  assert.deepEqual(gone(before, item('Winch', 'x', {}, 'Done'), ['state']), ['state'])
})
test('a field that no mapping has is refused, and so is a list that is none', () => {
  assert.deepEqual(editedFields('title,comment,title'), ['title', 'comment'])
  for (const bad of [undefined, '', 'a,', 'a b', 'x'.repeat(65)])
    assert.throws(() => editedFields(bad), /after --edited/)
  const lenses = [{ fields: ['source', 'comment'] }, { fields: ['description'] }]
  assert.doesNotThrow(() => checkFields(fields, lenses, 'x'))
  assert.throws(() => checkFields(['coment'], lenses, 'x'), /coment.*comment, description/)
})

const owner = 'did:web:project.example.org'
const app = 'did:web:app.example.org'
const space = `at:space/${owner}/at.droidspace.project/lab`
const body = (text) => [{ id: 'b1', text, authorId: 'U_ada' }]
// The app's own records in a Space where the owner selected these mappings, one after another.
async function lab(...changes) {
  const s = limitedSpace(space, owner, [app])
  for (const change of changes) {
    const document = mapping(change)
    const lens = await s.lens(app, document)
    const fields = document.lenses[0].passages.map((p) => p.field)
    await s.install(await s.offer(lens, [{ ...everything, fields }]), 'everything')
  }
  const own = () => s.rows.filter(({ ref }) => ref.repo === app)
  const project = {
    ...s.project,
    ownRecords: async (name) => own().filter(({ ref }) => ref.collection === name),
    async *ownPages() {
      for (const row of own()) yield { ...row, bytes: 1, archived: 1 }
    },
  }
  const account = { did: app, open: () => project }
  const session = { identifier: app, space, role: 'withdraw:' + collection }
  const run = (...args) => withdraw(args, account, session)
  const share = async (rkey, change) => {
    const { ref } = await s.record(
      app,
      issue({ comments: [], reviews: [], ...change }),
      rkey,
    )
    return recordId(ref)
  }
  return { run, share }
}
const day = (n) => `2026-01-0${n}T00:00:00Z`

test('nothing goes alone while the order of any version is unknown', async () => {
  const { run, share } = await lab({})
  const first = await share('one', { updatedAt: day(1), bodies: body('Call Orlo.') })
  await share('two', { updatedAt: day(2), bodies: body('Call the office.') })
  const before = await run(first, '--edited', 'body')
  assert.deepEqual(
    before.goes.map(({ id }) => id),
    [first],
  )
  // It is the newest one, but its time isn't in UTC.
  const third = await share('three', {
    updatedAt: '2026-01-03T02:00:00+02:00',
    bodies: body('Call nobody.'),
  })
  for (const id of [first, third])
    await assert.rejects(run(id, '--edited', 'body'), (error) => {
      assert.match(error.message, /order .*unknown.*none can go alone/)
      assert(error.message.includes('droidspace withdraw ' + id))
      return true
    })
  // The list doesn't pass over it as if nothing were there.
  const { total, items, unordered, notice } = await run('list', '--edited', 'body')
  assert.deepEqual([total, items, unordered.total], [0, [], 1])
  assert.equal(unordered.items[0].sourceAnchor, 'ISSUE-7')
  assert.doesNotMatch(notice, /^No older version of your items/)
  assert.match(notice, /order/)
})

const part = (field, each) => ({ field, each, anchor: 'id', text: 'text' })
const source = { field: 'source', anchor: 'id', text: 'url' }
const written = (id, text) => ({ id, text, authorId: 'U_ada' })
// A later mapping, for the records that say so.
const later = (...passages) => ({
  version: 2,
  when: { path: 'format', equals: 2 },
  passages: [source, ...passages],
})
// Two versions of an item, each under a mapping of its own.
async function twice(first, second, before, now) {
  const s = await lab(first, second)
  const none = { bodies: [] }
  const old = await s.share('one', { updatedAt: day(1), ...none, ...before })
  const format = second.when ? 2 : 1
  const id = await s.share('two', { format, updatedAt: day(2), ...none, ...now })
  return { ...s, old, id }
}
const says = (answer, words) => {
  assert.doesNotMatch(JSON.stringify(answer), words)
  assert.doesNotMatch(answer.notice, / {2}|No older version of (this|your) item/)
}

test('nobody guesses that words went to a field with another name', async () => {
  // The app called it comment first, and later remark. Then somebody deleted the second one,
  // and each of its words is still in the first one.
  const c1 =
    'We do not know when the parts arrive. So we pay the first invoice now, and Orlo calls us next week.'
  const { run, id, old } = await twice(
    { passages: [source, part('comment', 'comments')] },
    later(part('remark', 'comments')),
    { comments: [written('c1', c1), written('c2', 'Do not pay Orlo.')] },
    { comments: [written('c1', c1)] },
  )
  for (const fields of ['comment', 'remark', 'comment,remark']) {
    const lacks = { versions: 1, fields: fields.split(','), both: ['source', 'title'] }
    const answer = await run(id, '--edited', fields)
    assert.deepEqual([answer.status, answer.notCompared], ['not-compared', lacks], fields)
    // What remains is to take the whole item.
    assert.match(answer.notice, /all versions.*droidspace withdraw ID.*share it again/)
    says(answer, /orlo/i)
    const list = await run('list', '--edited', fields)
    const items = [{ id, collection, sourceAnchor: 'ISSUE-7', versions: 1 }]
    assert.deepEqual([list.total, list.notCompared], [0, { ...lacks, total: 1, items }])
    says(list, /orlo/i)
  }
  assert.notEqual(old, id)
})
test('nothing-left is never said of a field that one of the mappings lacks', async () => {
  const pay = 'Do not pay Orlo.'
  const cases = {
    // The later mapping has the same format and no body.
    dropped: [
      { passages: [source, part('body', 'bodies'), part('comment', 'comments')] },
      { version: 2, passages: [source, part('comment', 'comments')] },
      { comments: [], bodies: [written('b1', pay)] },
      { comments: [], bodies: [written('b1', 'Wait.')] },
    ],
    // The earlier one put the main text among the comments.
    split: [
      { passages: [source, part('comment', 'bodies')] },
      later(part('body', 'bodies'), part('comment', 'comments')),
      { comments: [], bodies: [written('b1', pay)] },
      { comments: [], bodies: [written('b1', 'Wait.')] },
    ],
  }
  for (const [name, versions] of Object.entries(cases)) {
    const { run, id, old } = await twice(...versions)
    const both = ['comment', 'source', 'title']
    const answer = await run(id, '--edited', 'body')
    assert.equal(answer.status, 'not-compared', name)
    assert.deepEqual(answer.notCompared, { versions: 1, fields: ['body'], both }, name)
    // It says which fields could be compared instead.
    assert.match(answer.notice, /comment, source, title/)
    says(answer, /orlo/i)
    const list = await run('list', '--edited', 'body')
    assert.deepEqual([list.total, list.notCompared.total], [0, 1], name)
    says(list, /orlo/i)
    if (name === 'split') {
      const { goes } = await run(id, '--edited', 'comment')
      assert.deepEqual(goes[0].id, old)
    }
  }
})
// Linear's app always names these fields, and its first four mappings have no authors. If a field
// that only one mapping has kept the whole version out, a deleted comment would go unnoticed.
test('a field that came later keeps no deleted comment out of the list', async () => {
  const fields = 'title,description,comment,authorLabel,authorName'
  const first = [part('description', 'bodies'), part('comment', 'comments')]
  const { run, id, old } = await twice(
    { passages: [source, ...first] },
    later(...first, part('authorLabel', 'labels'), part('authorName', 'people')),
    { comments: [written('c1', 'Thanks.'), written('c2', 'Call Orlo.')] },
    { comments: [written('c1', 'Thanks.')], labels: [], people: [] },
  )
  const { items, notCompared } = await run('list', '--edited', fields)
  assert.deepEqual(items, [{ id, collection, sourceAnchor: 'ISSUE-7', versions: 1 }])
  assert.deepEqual(notCompared.fields, ['authorLabel', 'authorName'])
  const preview = await run(id, '--edited', fields)
  assert.deepEqual(
    preview.goes.map((v) => [v.id, v.wordsGoneFrom]),
    [[old, ['comment']]],
  )
  assert.match(preview.notice, /lacks in the same place/)
  assert.match(preview.notice, /nothing was compared in authorLabel, authorName/)
  // Without the fields that came later, nothing is open.
  assert(!('notCompared' in (await run(id, '--edited', 'title,description,comment'))))
})
test('a version that no mapping can read is named, and nothing is said of it', async () => {
  const { run, share } = await lab({})
  const lost = await share('one', { format: 9, bodies: body('Call Orlo.') })
  const now = await share('two', { updatedAt: day(2), bodies: body('Call the office.') })
  const unidentified = { total: 1, ids: [lost] }
  const answer = await run(now, '--edited', 'body')
  assert.deepEqual([answer.status, answer.unidentified], ['not-compared', unidentified])
  assert.match(answer.notice, /may be versions of this one/)
  const list = await run('list', '--edited', 'body')
  assert.deepEqual([list.total, list.unidentified], [0, unidentified])
  assert.doesNotMatch(list.notice, /^No older version of your items/)
})
test('a record that opens is not called unreadable', async () => {
  // With two links to the source, nothing says which item it is.
  const { run, share } = await lab({
    passages: [
      source,
      { ...part('source', 'links'), anchor: 'text' },
      part('body', 'bodies'),
    ],
  })
  const links = [{ text: 'https://tracker.example.org/8' }]
  const id = await share('one', { bodies: body('Call Orlo.'), links })
  const { unidentified, notice } = await run('list', '--edited', 'body')
  assert.deepEqual(unidentified, { total: 1, ids: [id] })
  assert.doesNotMatch(notice, /can read/)
  assert.match(notice, /no mapping can assign to an item/)
})
