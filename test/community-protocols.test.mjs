import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as chat from '../examples/community/chat.mjs'
import * as tangled from '../examples/community/tangled.mjs'
import { loadLenses, previewLens } from '../src/lenses.mjs'

async function reader(name) {
  const path = fileURLToPath(new URL(`../examples/community/${name}.json`, import.meta.url))
  const lenses = await loadLenses(path)
  assert.equal(lenses.length, 1)
  assert.equal(lenses[0].version, 1)
  assert.match(lenses[0].collection, /^example\./)
  return (record) => previewLens(lenses, JSON.stringify(record))
}

for (const [name, { convert, sample }] of Object.entries({ tangled, chat })) {
  test(`${name} publishes one deterministic record with a guarded, offline preview`, async () => {
    const preview = await reader(name)
    const input = JSON.parse(JSON.stringify(sample))
    const record = convert(input)
    assert.deepEqual(input, sample)
    assert.deepEqual(record, convert(sample))
    const result = preview(record)
    assert(result.untrusted && result.projection.losses.length)
    assert.deepEqual(result.projection.relations, [])
    assert.equal(preview({ ...record, format: 'unknown' }), null)
    assert.equal(preview({ ...record, $type: 'example.other.record' }), null)
  })
}

test('Tangled keeps the opener and comment editor distinct from the repository', async () => {
  const preview = await reader('tangled')
  const input = structuredClone(tangled.sample)
  const { issue } = input
  const [comment] = input.comments.items
  issue.author.handle = 'renamed.example'
  issue.repo.slug = 'renamed'
  comment.body.text = issue.body.text
  issue.cid = 'bafyreihm7fsbttlkqm75vrzjbsbuwjeousatgkq6fr65o7qj6o6sjcsa4e'
  const record = tangled.convert(input)
  const { projection } = preview(record)
  assert.equal(record.sourceId, issue.uri)
  assert.equal(record.comments[0].subjectCid, comment.subject.cid)
  assert.equal(record.comments[0].cid, comment.cid)
  assert.equal(projection.revision, issue.cid)
  assert.equal(projection.actor, issue.author.did)
  assert.equal(projection.title, issue.title.text)
  assert.deepEqual(projection.passages, [
    { field: 'body', anchor: issue.uri, authorId: issue.author.did, text: issue.body.text },
    {
      field: 'comment',
      anchor: comment.uri,
      authorId: comment.editor,
      text: comment.body.text,
    },
  ])
  delete issue.body
  assert.deepEqual(
    preview(tangled.convert(input)).projection.passages,
    projection.passages.slice(1),
  )
  input.comments = { items: [] }
  assert.throws(() => tangled.convert(input), TypeError)
})

test('Colibri keeps equal text and keys distinct across writers and channels', async () => {
  const preview = await reader('chat')
  const input = structuredClone(chat.sample)
  const [first, second] = input.messages
  second.uri = first.uri.replace('pine.example', 'reed.example')
  second.value.text = first.value.text
  first.value.facets = [{ ignored: 'private metadata' }]
  input.messages.reverse()
  const record = chat.convert(input)
  assert.equal(record.sourceId, input.channel)
  assert.equal(record.messages[0].updatedAt, second.value.updatedAt)
  assert(!JSON.stringify(record).includes('private metadata'))
  const { projection } = preview(record)
  assert.equal(projection.actor, undefined)
  assert.deepEqual(projection.passages, [
    {
      field: 'message',
      anchor: second.uri,
      authorId: 'did:web:reed.example',
      text: first.value.text,
    },
    {
      field: 'message',
      anchor: first.uri,
      authorId: 'did:web:pine.example',
      text: first.value.text,
    },
  ])
  input.channel = input.channel.replace('atlas.example', 'other.example')
  for (const message of input.messages) {
    message.uri = message.uri.replace(record.sourceId, input.channel)
  }
  const moved = chat.convert(input)
  assert.notEqual(moved.sourceId, record.sourceId)
  assert.notEqual(moved.messages[0].anchor, record.messages[0].anchor)
})

function rejects({ convert, sample }, mutations) {
  for (const mutate of mutations) {
    const input = structuredClone(sample)
    mutate(input)
    assert.throws(() => convert(input), TypeError, String(mutate))
  }
}

test('Tangled rejects pull requests, partial pages and ambiguous attribution', () => {
  rejects(tangled, [
    ({ issue }) => (issue.targetBranch = 'main'),
    ({ issue }) => (issue.repo.did = 'did:web:wrong.example'),
    ({ issue }) => (issue.author.did = 'pine.example'),
    ({ issue }) => (issue.body.$type = 'example.other.markup'),
    ({ issue }) => (issue.body.text = 'é'.repeat(32768)),
    ({ comments }) => (comments.cursor = 'more'),
    ({ comments }) => comments.total++,
    ({ comments }) => delete comments.items[0].editor,
    ({ comments }) => (comments.items[0].subject.uri = comments.items[0].uri),
    ({ comments }) => (comments.items[0].subject.cid = 'bad'),
    ({ comments }) => {
      comments.items.push(comments.items[0])
      comments.total++
    },
  ])
})

test('Colibri rejects mixed channels, repeated records and unsupported messages', () => {
  rejects(chat, [
    (input) => (input.channel = input.messages[0].uri),
    (input) => (input.title = 'é'.repeat(513)),
    ({ messages }) => (messages[0].uri = messages[0].uri.replace('atlas', 'other')),
    ({ messages }) => (messages[0].uri = messages[0].uri.replace('did:web:pine', 'pine')),
    ({ messages }) => messages.push(messages[0]),
    ({ messages }) => (messages[0].value.$type = 'example.other.message'),
    ({ messages }) => (messages[0].value.bridged = {}),
    ({ messages }) => (messages[0].value.forward = {}),
    ({ messages }) => (messages[0].value.text = '  '),
    ({ messages }) => (messages[0].value.text = 'é'.repeat(1025)),
    ({ messages }) => (messages.length = 0),
  ])
})

test('Colibri enforces the aggregate projection budget even for individually valid messages', async () => {
  const preview = await reader('chat')
  const input = structuredClone(chat.sample)
  const [first] = input.messages
  input.messages = Array.from({ length: 32 }, (_, i) => ({
    uri: first.uri.replace('pine.example', `writer${i}.example`),
    value: { ...first.value, text: 'é'.repeat(1024) },
  }))
  assert.throws(() => chat.convert(input), TypeError)
  input.messages.length = 28
  assert.equal(preview(chat.convert(input)).projection.passages.length, 28)
})
