// A mapping can say when each passage was written and last changed. Readers see that
// beside the words, and the rows of one kind in that order.
import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryCommand } from '../src/evidence.mjs'
import { glimpse } from '../src/links.mjs'
import { compileLenses, faultOf } from '../src/lenses.mjs'
import { issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:project.example.org'
const bob = 'did:web:bob.example.org'
const space = `at:space/${owner}/at.droidspace.project/lab`
const timed = (...names) => {
  const document = mapping()
  const comment = document.lenses[0].passages.find((p) => p.field === 'comment')
  for (const name of names) comment[name] = name
  return document
}
const day = (n) => `2026-01-0${n}T08:00:00.000Z`
const comment = (id, text, createdAt, updatedAt = createdAt) => {
  return { id, text, authorId: 'U_bo', createdAt, updatedAt }
}
const value = (change = {}) =>
  issue({
    comments: [
      comment('c1', 'So we replace the breaker.', day(4)),
      comment('c2', 'The breaker trips first.', day(2), day(5)),
      comment('c3', 'Then the fuse goes.', day(3)),
    ],
    ...change,
  })
async function start(document, change) {
  const s = limitedSpace(space, owner, [bob])
  const fields = ['source', 'body', 'comment']
  const all = { id: 'all', label: 'All', description: 'Synthetic.', fields }
  await s.install(await s.offer(await s.lens(bob, document), [all]), 'all')
  await s.record(bob, value(change))
  return (...args) => memoryCommand(s.project, space, args, [])
}
const both = ['createdAt', 'updatedAt']
const times = (p) => [p.createdAt, p.updatedAt]

test('a quotation says when it was written and last changed', async () => {
  const read = await start(timed(...both))
  const [hit] = (await read('evidence', 'breaker trips')).matches
  assert.deepEqual(times(hit), [day(2), day(5)])
  const { passage } = await read('quote', hit.citation)
  assert.deepEqual(times(passage), [day(2), day(5)])
  // Nobody gave a time for the description.
  const [body] = (await read('evidence', 'shortly midnight')).matches
  assert.deepEqual(times(body), [undefined, undefined])
  assert(!('updatedAt' in body))
})

test('what the owner holds back takes its times with it', async () => {
  const s = limitedSpace(space, owner, [bob])
  const choice = (id, ...fields) => ({ id, label: id, description: 'Synthetic.', fields })
  const both = [
    choice('all', 'source', 'body', 'comment'),
    choice('some', 'source', 'body'),
  ]
  const offer = await s.offer(await s.lens(bob, timed('createdAt', 'updatedAt')), both)
  await s.install(offer, 'all')
  await s.record(bob, value())
  const read = (...args) => memoryCommand(s.project, space, args, [])
  const [{ citation }] = (await read('evidence', 'breaker trips')).matches
  await s.install(offer, 'some')
  const quote = await read('quote', citation)
  assert.equal(quote.status, 'held-back')
  assert(!JSON.stringify([quote, await read('memory')]).includes(day(5)))
})

test('a linked record shows when its words were written', async () => {
  const item = { kind: 'issue', source: 'x', title: 'T', ref: { repo: bob }, relations: [] }
  const passage = { field: 'comment', anchor: 'c', text: 'It trips.', citation: 'one' }
  const written = { createdAt: day(1), updatedAt: day(2) }
  assert.deepEqual(times(glimpse({ ...item, passages: [{ ...passage, ...written }] })), [
    day(1),
    day(2),
  ])
})

test('comments stand in the order in which they were written', async () => {
  const order = async (document) => {
    const read = await start(document)
    const [{ id }] = (await read('evidence', 'breaker trips')).matches
    const { passages } = (await read('memory', id)).item
    return passages.filter((p) => p.field === 'comment').map((p) => p.anchor)
  }
  assert.deepEqual(await order(timed(...both)), ['c2', 'c3', 'c1'])
  // Without that time, the last change has to do. Without any, the app's order stays.
  assert.deepEqual(await order(timed('updatedAt')), ['c3', 'c1', 'c2'])
  assert.deepEqual(await order(timed()), ['c1', 'c2', 'c3'])
})

test('a search for words does not find a time', async () => {
  const read = await start(timed(...both))
  assert.equal((await read('evidence', day(5))).total, 0)
})

test('a record with a time that is none is refused with its place', () => {
  const [lens] = compileLenses(timed(...both))
  const fault = (createdAt) =>
    faultOf(
      lens,
      JSON.stringify(
        value({ comments: [{ ...comment('c1', 'Words.', day(1)), createdAt }] }),
      ),
    )
  assert.equal(fault(day(1)), null)
  assert.equal(fault('2026-01-01T08:00:00Z'), null)
  for (const bad of [
    'yesterday',
    '2026-02-31T08:00:00Z',
    '2026-01-01',
    '2026-01-01T08:00:00',
  ])
    assert.equal(fault(bad), 'comments[0].createdAt is not a UTC date and time', bad)
  assert.equal(fault(undefined), 'comments[0].createdAt is missing')
  assert.equal(fault(''), 'comments[0].createdAt is empty')
})
