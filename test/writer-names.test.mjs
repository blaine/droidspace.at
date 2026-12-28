// A record can name the writers of its passages, if the owner's choice allows it. The
// name stands beside the words, and a search for words never finds it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryCommand } from '../src/evidence.mjs'
import { glimpse } from '../src/links.mjs'
import { memory } from '../src/memory.mjs'
import { issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:project.example.org'
const bob = 'did:web:bob.example.org'
const space = `at:space/${owner}/at.droidspace.project/lab`
const named = mapping()
named.lenses[0].passages.push(
  { field: 'authorLabel', each: 'labels', anchor: 'on', text: 'label', authorId: 'by' },
  { field: 'authorName', each: 'people', anchor: 'id', text: 'name' },
)
const fields = ['source', 'body', 'comment']
const choice = (id, ...more) => ({
  id,
  label: id,
  description: 'Synthetic.',
  fields: [...fields, ...more],
})
const plain = choice('plain')
const labels = choice('labels', 'authorLabel')
const names = choice('names', 'authorLabel', 'authorName')
const value = (change = {}) =>
  issue({
    comments: [
      { id: 'c1', text: 'The breaker trips first.', authorId: 'app:Relay' },
      { id: 'c2', text: 'The fuse is older than the breaker.', authorId: 'U_bo' },
      { id: 'c3', text: 'Sent from a phone.', authorId: 'app:Mailbox' },
    ],
    reviews: [],
    labels: [{ on: 'c1', by: 'app:Relay', label: 'Site warden' }],
    people: [
      { id: 'U_ada', name: 'Ada Quill' },
      { id: 'U_bo', name: 'Bo Tern' },
      { id: 'c3', name: 'Cyr Vane' },
    ],
    ...change,
  })
async function start(allowed = names, change) {
  const s = limitedSpace(space, owner, [bob])
  const offer = await s.offer(await s.lens(bob, named), [plain, labels, names])
  await s.install(offer, allowed.id)
  await s.record(bob, value(change))
  const read = (...args) => memoryCommand(s.project, space, args, [])
  return { s, offer, read }
}
const credit = ({ authorId, authorLabel, authorName }) => [
  authorId,
  authorLabel,
  authorName,
]

test('a quotation has the label or name of its writer beside it', async () => {
  const { read } = await start()
  const expected = [
    ['breaker trips', ['app:Relay', 'Site warden', undefined]],
    ['fuse older', ['U_bo', undefined, 'Bo Tern']],
    ['stops midnight', ['U_ada', undefined, 'Ada Quill']],
    // A name for this one comment, from an app that passes on what a person wrote.
    ['sent phone', ['app:Mailbox', undefined, 'Cyr Vane']],
  ]
  for (const [words, by] of expected) {
    const [hit] = (await read('evidence', words)).matches
    assert.deepEqual(credit(hit), by, words)
    const { passage } = await read('quote', hit.citation)
    assert.deepEqual(credit(passage), by, words)
  }
  const [{ id }] = (await read('evidence', 'breaker trips')).matches
  const { item } = await read('memory', id)
  const shown = new Map(item.passages.map((p) => [p.field + ' ' + p.anchor, credit(p)]))
  assert.deepEqual(shown.get('comment c1'), ['app:Relay', 'Site warden', undefined])
  assert.deepEqual(shown.get('body b1'), ['U_ada', undefined, 'Ada Quill'])
  // Nobody is named as the writer of what the source says itself.
  for (const field of ['source ISSUE-7', 'title title'])
    assert.deepEqual(shown.get(field), [undefined, undefined, undefined])
})

test('a search for words does not find labels or names', async () => {
  const { read } = await start()
  for (const words of [
    'warden',
    'site warden',
    'Bo Tern',
    'quill',
    'U_ada',
    'warden breaker',
  ])
    for (const list of ['matches', 'partials', 'leads'])
      for (const hit of (await read('evidence', words))[list] ?? [])
        assert(!/^author/.test(hit.field), words)
  assert.equal((await read('evidence', 'warden')).outcome, 'none')
  const { searched } = await read('evidence', 'breaker')
  assert.equal(searched.passages, 6)
  // They are parts of the record all the same, and each has a citation.
  const [{ id }] = (await read('memory')).items
  const { item } = await read('memory', id)
  const label = item.passages.find((p) => p.field === 'authorLabel')
  assert.equal((await read('quote', label.citation)).passage.text, 'Site warden')
})

test('a title that matches alone does not lead to a name', async () => {
  const { read } = await start()
  const [hit] = (await read('evidence', 'turbine stops night')).matches
  assert.equal(hit.field, 'title')
  assert.deepEqual(hit.titleOnly.others.map((o) => o.field).sort(), [
    'body',
    'comment',
    'comment',
    'comment',
    'source',
  ])
  assert.deepEqual(
    hit.titleOnly.others.flatMap((o) => o.authorName ?? o.authorLabel ?? []).sort(),
    ['Ada Quill', 'Bo Tern', 'Cyr Vane', 'Site warden'],
  )
})

test('a narrower choice takes the names back from the words beside them', async () => {
  const { s, offer, read } = await start()
  const [{ citation }] = (await read('evidence', 'fuse older')).matches
  await s.install(offer, 'labels')
  const both = JSON.stringify([
    await read('quote', citation),
    await memory(s.project, space),
  ])
  assert(!/Ada Quill|Bo Tern|Cyr Vane/.test(both))
  assert.match(both, /Site warden/)
  await s.install(offer, 'plain')
  const neither = [
    await read('quote', citation),
    await read('evidence', 'breaker'),
    await memory(s.project, space),
  ]
  assert(!/Ada Quill|Bo Tern|Cyr Vane|Site warden/.test(JSON.stringify(neither)))
})

test('a label counts only for the writer that it is for, and stays short beside the words', async () => {
  const label = 'Warden 🛠️ '.repeat(100)
  const { read } = await start(names, {
    labels: [
      { on: 'c1', by: 'app:Relay', label },
      { on: 'c2', by: 'app:Relay', label: 'Not Bo' },
    ],
  })
  const [hit] = (await read('evidence', 'breaker trips')).matches
  assert(hit.authorLabel.length <= 101 && hit.authorLabel.endsWith('…'))
  assert(label.startsWith(hit.authorLabel.slice(0, -1)) && hit.authorLabel.isWellFormed())
  const [other] = (await read('evidence', 'fuse older')).matches
  assert.deepEqual(credit(other), ['U_bo', undefined, 'Bo Tern'])
})

test('a linked record is shown by its words, with their writer, and never by a name', async () => {
  const { s } = await start()
  const [resource] = (await memory(s.project, space)).resources
  assert.deepEqual(credit(glimpse(resource)), ['U_bo', undefined, 'Bo Tern'])
  const only = resource.passages.filter((p) => ['source', 'authorName'].includes(p.field))
  assert.match(glimpse({ ...resource, passages: only }).text, /^https:/)
})
