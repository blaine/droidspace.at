// A found passage of an app's record says what of that record is later and not in the answer,
// but only if it is known to be later.
import assert from 'node:assert/strict'
import test from 'node:test'
import { memoryCommand } from '../src/evidence.mjs'
import { issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:project.example.org'
const bob = 'did:web:bob.example.org'
const space = `at:space/${owner}/at.droidspace.project/lab`
const day = (n) => `2026-01-0${n}T08:00:00.000Z`
const said = (id, text, times) => ({ id, text, authorId: 'U_bo', ...times })
const written = (n, changed = n) => ({ createdAt: day(n), updatedAt: day(changed) })

// `gives` lists the times that the app gives for each field.
async function lab(gives = { comment: ['createdAt', 'updatedAt'] }, fields) {
  const document = mapping()
  for (const [field, names] of Object.entries(gives))
    for (const name of names)
      document.lenses[0].passages.find((p) => p.field === field)[name] = name
  const s = limitedSpace(space, owner, [bob])
  const all = { id: 'all', label: 'All', description: 'Synthetic.' }
  const choice = { ...all, fields: fields ?? ['source', 'body', 'comment', 'review'] }
  await s.install(await s.offer(await s.lens(bob, document), [choice]), 'all')
  const share = (change) =>
    s.record(bob, issue({ reviews: [], ...change }), change.updatedAt)
  const run = (...args) => memoryCommand(s.project, space, args, [])
  const find = async (words) => {
    const { matches, partials } = await run('evidence', words)
    return [...matches, ...partials]
  }
  return { share, run, find }
}
const comments = [
  said('c1', 'The breaker trips first.', written(2)),
  said('c2', 'We ordered a new part.', written(3)),
  said('c3', 'It runs again.', written(5)),
]

test('a result says how many later comments of its record are not in the answer', async () => {
  const { share, run, find } = await lab()
  await share({ updatedAt: day(5), comments })
  const [hit] = await find('breaker trips')
  const { total, about, last } = hit.goesOn
  assert.equal(total, 2)
  assert.match(
    about,
    /^2 later comments of this record are not in this answer\. They can be about something else\. /,
  )
  assert.equal((await run('quote', last.citation)).passage.text, 'It runs again.')
  const [, command] = /with: droidspace (.+)$/.exec(about)
  const { item } = await run(...command.split(' '))
  assert.equal(item.passages.filter((p) => p.field === 'comment').length, 3)
  // Nothing of it is missing there.
  assert(!('goesOn' in item))
  // Not after the last one, and one that is a result too is not missing.
  const [end] = await find('runs again')
  assert(!('goesOn' in end))
  const both = await find('trips first ordered new part')
  assert.equal(both.filter((h) => h.goesOn).length, 1)
  assert.equal(both.find((h) => h.goesOn).goesOn.total, 1)
})

test('a single one is opened by its citation, which is shorter than the record', async () => {
  const { share, run, find } = await lab()
  await share({ updatedAt: day(5), comments })
  const [hit] = await find('ordered part')
  assert.match(
    hit.goesOn.about,
    /^1 later comment of this record is not in this answer\. It can be about something else\. /,
  )
  const [, command] = /with: droidspace (.+)$/.exec(hit.goesOn.about)
  assert.equal(command, 'quote ' + hit.goesOn.last.citation)
  // A quotation says it too, one or several.
  assert.equal((await run('quote', hit.citation)).resource.goesOn.total, 1)
  const [first] = await find('breaker trips')
  const { items } = await run('quote', first.citation, hit.citation)
  assert.deepEqual(
    items.map(({ resource }) => resource.goesOn?.total),
    [1, undefined],
  )
})

test('if only the last change is known, it says so', async () => {
  const { share, find } = await lab({ comment: ['updatedAt'] })
  await share({ updatedAt: day(5), comments })
  const [hit] = await find('breaker trips')
  assert.match(
    hit.goesOn.about,
    /^2 comments of this record were written or edited later and are not in this answer\. /,
  )
  const [one] = await find('ordered part')
  assert.match(
    one.goesOn.about,
    /^1 comment of this record was written or edited later and is not in this answer\. /,
  )
})

test('what may be older than the words found is not counted', async () => {
  const { share, find } = await lab()
  await share({
    updatedAt: day(6),
    comments: [
      // These words can be from the fourth day.
      said('c1', 'The breaker trips first.', written(2, 4)),
      said('c2', 'We ordered a new part.', written(3)),
      // Written before, and edited since.
      said('c3', 'It hums.', written(1, 6)),
      said('c4', 'It runs again.', written(5)),
      // The same moment is no order.
      said('c5', 'Checked.', written(4)),
    ],
  })
  const [hit] = await find('breaker trips')
  assert.equal(hit.goesOn.total, 1)
})

test('without a time of its own, a passage counts as old as the first copy that has it', async () => {
  const { share, run, find } = await lab()
  await share({ updatedAt: day(3), comments: comments.slice(0, 2) })
  // One copy gives no order: the description can have been edited just now.
  const [alone] = await find('shortly midnight')
  assert.match(alone.goesOn.about, /^2 comments of this record are not in this answer\. It/)
  await share({ updatedAt: day(5), comments })
  // The third day had these words already, and the last comment is from the fifth.
  const [hit] = await find('shortly midnight')
  assert.equal(hit.observation.status, 'latest')
  assert.equal(hit.goesOn.total, 1)
  // Edited words are only as old as the copy that has them.
  const bodies = [{ id: 'b1', text: 'It stops at noon.', authorId: 'U_ada' }]
  await share({ updatedAt: day(6), comments, bodies })
  const [edited] = await find('stops noon')
  assert.match(
    edited.goesOn.about,
    /^3 comments of this record are not in this answer\. It/,
  )
  // The words from before are in an older copy, which leads to the newest one already.
  assert.deepEqual(await find('shortly midnight'), [])
  const { item } = await run('memory', edited.id)
  const [old] = await find(item.observation.older[0].id)
  assert.equal(old.observation.status, 'superseded')
  assert(!('goesOn' in old))
})

test('if the order is unknown, it counts the comments and does not call them later', async () => {
  const { share, run, find } = await lab()
  await share({ updatedAt: day(5), comments })
  const [hit] = await find('shortly midnight')
  const { total, about, last } = hit.goesOn
  assert.equal(total, 3)
  assert.match(
    about,
    /^3 comments of this record are not in this answer\. It isn't known if they are later than these words, and they can be about something else\. Open the record to read them, with: droidspace memory /,
  )
  // Among the comments the order is known.
  assert.equal((await run('quote', last.citation)).passage.text, 'It runs again.')
  assert.equal((await run('quote', hit.citation)).resource.goesOn.total, 3)
  // What the answer shows is not counted, and of a comment the time is known.
  const rows = await find('shortly after midnight breaker trips ordered new part')
  assert(rows.filter((h) => h.goesOn).length <= 1)
  assert(!('goesOn' in (await find('runs again'))[0]))
  const one = await lab()
  await one.share({ updatedAt: day(5), comments: comments.slice(0, 1) })
  assert.match(
    (await one.find('shortly midnight'))[0].goesOn.about,
    /^1 comment of this record is not in this answer\. It isn't known if it is later than these words, and it can be about something else\. Read it with: droidspace quote /,
  )
  // Other parts than comments are on nearly every record, so they are no news.
  const parts = await lab({ body: ['createdAt'] })
  const bodies = [said('b1', 'It stops shortly after midnight.', written(1))]
  await parts.share({ updatedAt: day(5), bodies, comments: [] })
  assert(!('goesOn' in (await parts.find('turbine night'))[0]))
})

test('without any time, or with parts held back, nothing is claimed', async () => {
  const none = await lab({})
  await none.share({ updatedAt: day(3), comments: comments.slice(0, 2) })
  await none.share({ updatedAt: day(5), comments })
  assert(!('goesOn' in (await none.find('breaker trips'))[0]))
  const timed = { comment: ['createdAt'], review: ['createdAt'] }
  const reviews = [said('r1', 'Looks fine to me.', written(6))]
  const change = { updatedAt: day(6), comments: comments.slice(0, 1), reviews }
  const held = await lab(timed, ['source', 'body', 'comment'])
  await held.share(change)
  assert(!('goesOn' in (await held.find('breaker trips'))[0]))
  // Other fields have names that only the app knows.
  const open = await lab(timed)
  await open.share(change)
  assert.match((await open.find('breaker trips'))[0].goesOn.about, /^1 later passage of /)
})
