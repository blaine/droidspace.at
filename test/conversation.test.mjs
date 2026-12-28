import assert from 'node:assert/strict'
import test from 'node:test'
import { cidForLex } from '@atproto/lex-cbor'
import { dispatch, manual } from '../src/dispatch.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { recordId, ref } from '../src/model.mjs'
import { collections, readProject } from '../src/wire.mjs'

const [threads, messages] = collections
const space = 'at:space/did:web:choir.example.org/at.droidspace.project/lab'
const [ana, ben] = ['did:web:ana.example.org', 'did:web:ben.example.org']
const collection = 'org.example.choir.note'
const lenses = compileLenses({
  version: 1,
  lenses: [
    {
      collection,
      version: 1,
      when: { path: 'format', equals: 1 },
      kind: 'note',
      title: 'title',
      losses: ['Synthetic.'],
      passages: [{ field: 'body', anchor: 'id', text: 'text' }],
    },
  ],
})
const at = (minute) => new Date(Date.UTC(2026, 0, 1, 9, minute)).toISOString()

function lab() {
  const records = []
  const notes = []
  function add(repo, collection, rkey, value) {
    const row = { repo, collection, rkey, value: { $type: collection, ...value } }
    records.push(row)
    return ref(space, row)
  }
  const thread = (rkey, title) => add(ana, threads, rkey, { title, createdAt: at(0) })
  const say = (repo, home, rkey, minute, text, more = {}) =>
    add(repo, messages, rkey, {
      thread: home,
      createdAt: at(minute),
      kind: 'exchange',
      speaker: 'user',
      text,
      ...more,
    })
  async function note(rkey, title, text) {
    const value = { $type: collection, format: 1, id: rkey, title, text }
    const cid = (await cidForLex(value)).toString()
    notes.push({ ref: { space, repo: ben, collection, rkey, cid }, value })
  }
  const state = () =>
    readProject({
      uri: space,
      authorize: async () => {},
      async *allRecords() {
        // Repositories come in any order.
        for (const { value, ...row } of records.toReversed())
          yield { ...row, record: value, valid: true, cid: await cidForLex(value) }
      },
    })
  const account = {
    did: ana,
    open: () => ({
      snapshot: state,
      snapshotWithCollections: async (schemas, discover) => ({
        result: await state(),
        members: [ana, ben].map((did) => ({ did, read: true, write: true })),
        additional: discover(() => []) && notes,
        invalid: 0,
      }),
    }),
  }
  const session = { space, role: 'reader', identifier: ana }
  const run = (...args) => dispatch(args, account, session, { lenses: async () => lenses })
  return { run, thread, say, note, records }
}

test('a message found by search or opened by its citation names who shared it', async () => {
  const { run, thread, say } = lab()
  say(ben, thread('one', 'Rehearsal'), 'm1', 1, 'The altos came in early.')
  const [hit] = (await run('search', 'altos')).matches
  const { passage } = await run('quote', hit.citation)
  const { item } = await run('read', hit.id)
  for (const found of [hit, passage, item]) {
    assert.equal(found.sharedBy, ben)
    // It is not offered as the person who said it.
    assert.match(found.author, /^Not recorded\..*sharedBy/)
  }
})

test('a search with more results than fit can be followed to its end', async () => {
  const { run, thread, say, note } = lab()
  const home = thread('one', 'Rehearsal')
  for (let i = 0; i < 18; i++) say(ana, home, 'm' + i, i + 1, 'Tenor line, take ' + i)
  for (let i = 0; i < 9; i++)
    await note('n' + i, 'Tenor list ' + i, 'Two of them sing line.')
  for (const words of [['tenor', 'line'], ['tenor']]) {
    const seen = []
    let page = await run('search', ...words)
    const all = page.total + page.partialTotal
    assert.equal(all, 27)
    assert.match(page.showing, /^Shows \d+ of 27 results, best first\..*next/)
    for (let pages = 1; ; pages++) {
      assert(pages <= 4)
      seen.push(...page.matches, ...page.partials)
      assert.equal(page.truncated, 'next' in page)
      if (!page.next) break
      page = await run('search', ...words, '--after', page.next)
      const [first, last] = [
        seen.length + 1,
        seen.length + page.matches.length + page.partials.length,
      ]
      assert(
        page.showing.startsWith(`Shows results ${first} to ${last} of 27`),
        page.showing,
      )
    }
    assert.equal(seen.length, 27)
    assert.equal(new Set(seen.map((h) => h.id)).size, 27)
  }
  const { next } = await run('search', 'tenor')
  assert.deepEqual(
    await run('search', '--after', next, 'tenor'),
    await run('evidence', 'tenor', '--after', next),
  )
  // This one is found by “rehearsal” only, so no order makes it a result of “tenor”.
  const { matches } = await run('search', 'rehearsal')
  assert.equal(matches.length, 1)
  const [{ citation }] = matches
  await assert.rejects(run('search', 'tenor', '--after', citation), /without --after/)
  await assert.rejects(run('search', '--after', next), /512 characters/)
})

test('a conversation reads in order from any of its messages', async () => {
  const { run, thread, say, note, records } = lab()
  const home = thread('one', 'Rehearsal')
  const aside = thread('two', 'Tickets')
  say(ben, aside, 'x', 5, 'Sold forty.')
  const ids = []
  for (let i = 0; i < 40; i++) {
    // The same time for both, and a key that sorts the reply first.
    const asked = say(ana, home, 'z' + i, i + 1, 'Question ' + i)
    const cid = (await cidForLex(records.at(-1).value)).toString()
    const reply = { speaker: 'assistant', replyTo: { ...asked, cid } }
    const text = 'Answer ' + i + ' ' + 'la '.repeat(i === 3 ? 1000 : 100)
    ids.push(recordId(asked), recordId(say(ana, home, 'a' + i, i + 1, text, reply)))
  }
  const [hit] = (await run('search', 'Question 20')).matches
  assert.equal(hit.id, ids[40])
  assert.equal(hit.threadId, recordId(home))

  const read = []
  let page = await run('conversation', hit.threadId)
  assert.deepEqual([page.thread.title, page.total], ['Rehearsal', 80])
  while (true) {
    const first = read.length + 1
    read.push(...page.items)
    assert(
      page.showing.startsWith(`Messages ${first} to ${read.length} of 80`),
      page.showing,
    )
    assert(JSON.stringify(page).length < 20000)
    if (!page.next) break
    page = await run('conversation', hit.threadId, '--after', page.next)
  }
  assert.deepEqual(
    read.map((m) => m.id),
    ids,
  )
  const [asked, answer] = read
  assert.deepEqual([asked.speaker, answer.speaker], ['user', 'assistant'])
  assert.equal(answer.replyToId, asked.id)
  assert.equal(asked.sharedBy, ana)
  const long = read[7]
  assert.equal(long.clipped, true)
  assert.equal((await run('quote', long.citation)).passage.text.length, 3009)

  // From a message, with what led up to it.
  const near = await run('conversation', hit.id)
  assert.equal(near.items[0].id, ids[37])
  assert(near.items.some((m) => m.id === hit.id))
  assert.match(near.showing, /^Messages 38 to /)

  await note('n1', 'Notes', 'Nothing')
  const [app] = (await run('search', 'Nothing')).matches
  await assert.rejects(run('conversation', app.id), /not part of a conversation/)
  await assert.rejects(run('conversation', '0'.repeat(64)), /Record missing/)
  const other = recordId(aside)
  await assert.rejects(
    run('conversation', other, '--after', ids[0]),
    /not in this conversation/,
  )
  assert.match(manual.split('\n').slice(0, 24).join('\n'), /\bconversation ID\b/)
})
