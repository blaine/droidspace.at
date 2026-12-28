// A decision or a handoff can cite what an app shares, in its text. These links are
// shown from both ends, and never show words that the owner holds back.
import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryCommand } from '../src/evidence.mjs'
import { followLinks } from '../src/links.mjs'
import { memory, memoryAndState } from '../src/memory.mjs'
import { conversation, everything, issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:project.example.org'
const [app, writer] = ['did:web:app.example.org', 'did:web:writer.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`

async function start(choice = 'everything') {
  const s = limitedSpace(space, owner, [app, writer])
  const offers = [conversation, everything]
  const offer = await s.offer(await s.lens(app, mapping()), offers)
  await s.install(offer, choice)
  await s.record(app, issue(), 'one')
  await s.record(app, issue({ id: 'ISSUE-8', title: 'A dripping tap' }), 'other')
  const { at: thread } = await s.say(writer, 'plans', { title: 'Turbine plans' })
  let n = 0
  const say = (kind, text, change = {}) =>
    s.say(writer, 'm' + ++n, {
      ...{ kind, text, thread, createdAt: `2026-02-0${n}T00:00:00.000Z` },
      ...change,
    })
  const read = (...args) => memoryCommand(s.project, space, args, [])
  const related = (id) =>
    followLinks(['related', id], { did: writer, open: () => s.project }, space, [])
  const find = async (title, version) => {
    const { resources } = await memory(s.project, space, [])
    return resources.find((r) => r.title === title && (!version || r.revision === version))
  }
  const cite = async (field, title = 'Turbine stops at night') =>
    (await find(title)).passages.find((p) => p.field === field).citation
  return { s, offer, thread, say, read, related, find, cite }
}
const ids = (list) => list.items.map((i) => i.id)
const clean = (value) =>
  assert.doesNotMatch(JSON.stringify(value), /quagmire|falsified|invoice/i)

test('an issue lists the decisions and handoffs that cite it', async () => {
  const { say, read, related, find, cite } = await start()
  const { id } = await find('Turbine stops at night')
  assert(!('citedBy' in (await related(id))), 'nothing cites it')
  const body = await cite('body')
  const handoff = await say('observation', `Handoff: the turbine. ${body} says when.`)
  const decision = await say(
    'decision',
    `Replace the breaker, see ${await cite('comment')}.`,
  )
  const other = await say('alternative', `Replace the turbine (${body}).`)
  // Naming it is no link, and neither is a report in a conversation.
  await say('decision', 'ISSUE-7, Turbine stops at night: wait.')
  await say('exchange', `The issue is ${body}.`)
  for (const answer of [await related(id), await read('memory', id)]) {
    assert.equal(answer.citedBy.total, 3)
    assert.deepEqual(ids(answer.citedBy), [decision.id, other.id, handoff.id])
    const [first] = answer.citedBy.items
    assert.match(first.text, /^Replace the breaker/)
    assert.deepEqual(
      [first.kind, first.createdAt, first.sharedBy, first.cites],
      [
        'decision',
        '2026-02-02T00:00:00.000Z',
        writer,
        { citation: await cite('comment'), id },
      ],
    )
    assert.equal((await read('quote', first.citation)).resource.id, decision.id)
  }
  const { id: tap } = await find('A dripping tap')
  assert(!('citedBy' in (await related(tap))))

  // And back.
  for (const answer of [await related(decision.id), await read('memory', decision.id)]) {
    assert.deepEqual(ids(answer.linked), [id])
    assert.deepEqual(answer.linked.items[0].through, {
      citation: await cite('comment'),
      in: decision.id,
    })
  }
  assert.deepEqual(ids((await related(handoff.id)).linked), [id])
})

test('only a few are shown, the newest first, and the rest are counted', async () => {
  const { say, related, find, cite } = await start()
  const { id } = await find('Turbine stops at night')
  const body = await cite('body')
  const made = []
  for (let i = 0; i < 7; i++) made.push((await say('decision', `Plan ${i}: ${body}`)).id)
  const { citedBy } = await related(id)
  assert.deepEqual(ids(citedBy), made.toReversed().slice(0, 5))
  assert.equal(citedBy.total, 7)
  assert.match(citedBy.note, /5 of 7/)
})

test('a citation of an older version still leads to the issue', async () => {
  const { s, say, related, find, cite } = await start()
  const old = await find('Turbine stops at night')
  const comment = await cite('comment')
  const decision = await say('decision', `Replace the breaker, see ${comment}.`)
  const updatedAt = '2026-03-01T00:00:00Z'
  await s.record(app, issue({ updatedAt }), 'two')
  const now = await find('Turbine stops at night', updatedAt)
  assert.notEqual(now.id, old.id)
  for (const id of [now.id, old.id]) {
    const { citedBy } = await related(id)
    assert.deepEqual(ids(citedBy), [decision.id])
    assert.equal(citedBy.items[0].cites.id, old.id)
    assert.equal(citedBy.items[0].cites.observation.newer[0].id, now.id)
  }
  const { linked } = await related(decision.id)
  assert.deepEqual(ids(linked), [old.id])
  assert.equal(linked.items[0].observation.newer[0].id, now.id)

  // A newer mapping gives every passage another citation.
  const [lens] = mapping().lenses
  const passages = lens.passages.toSpliced(1, 0, {
    field: 'scope',
    anchor: 'id',
    text: 'url',
  })
  const next = await s.lens(app, mapping({ version: 2, passages }))
  await s.install(await s.offer(next, [everything], { version: 2 }), 'everything')
  const again = await find('Turbine stops at night', old.revision)
  assert.equal(again.id, old.id)
  assert.notEqual(again.passages.find((p) => p.field === 'comment').citation, comment)
  assert.deepEqual(ids((await related(now.id)).citedBy), [decision.id])
  assert.deepEqual(ids((await related(decision.id)).linked), [old.id])
})

test('a decision counts too if a message that it cites cites the issue', async () => {
  const { say, related, find, cite } = await start()
  const { id } = await find('Turbine stops at night')
  const note = await say('observation', `The breaker trips: ${await cite('comment')}`)
  const decision = await say('decision', 'Replace the breaker.', { citations: [note.at] })
  // A handoff only passes on what it cites itself.
  await say('observation', 'Done.', { citations: [note.at] })
  const { citedBy } = await related(id)
  assert.deepEqual(ids(citedBy), [decision.id, note.id])
  assert.equal(citedBy.items[0].through, note.id)
  assert(!('through' in citedBy.items[1]))
  const { linked } = await related(decision.id)
  assert.deepEqual(ids(linked), [id])
  assert.equal(linked.items[0].through.in, note.id)
})

test('the link stays if the owner holds the words back, and shows none of them', async () => {
  const { s, offer, say, read, related, find, cite } = await start()
  const { id } = await find('Turbine stops at night')
  const review = await cite('review')
  const decision = await say('decision', `Check the bills, see ${review}.`)
  await s.install(offer, 'conversation')
  const heldBack = { fields: ['review'], choice: 'conversation' }
  for (const answer of [await related(id), await read('memory', id)]) {
    clean(answer)
    assert.deepEqual(answer.citedBy.items[0].cites, { citation: review, id, heldBack })
  }
  for (const answer of [await related(decision.id), await read('memory', decision.id)]) {
    clean(answer)
    assert.deepEqual(answer.linked.items[0].through.heldBack, heldBack)
  }
  const { cited, view } = await memoryAndState(s.project, space, [])
  clean([cited(), view])
})

test('a withdrawn issue leaves the decision readable, without a link', async () => {
  const { s, say, read, related, find, cite } = await start()
  const { ref } = await find('Turbine stops at night')
  const comment = await cite('comment')
  const decision = await say('decision', `Replace the breaker, see ${comment}.`)
  s.remove({ ref })
  const answer = await related(decision.id)
  assert.equal(answer.linked.total, 0)
  const { item } = await read('memory', decision.id)
  assert.match(item.passages[0].text, /Replace the breaker/)
  await assert.rejects(read('quote', comment), /Citation unavailable/)
})
