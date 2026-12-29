// A list of all current records of one kind: what each is, its state, and what is missing.
import assert from 'node:assert/strict'
import test from 'node:test'
import { cidForLex } from '@atproto/lex-cbor'
import { evidence, memoryCommand } from '../src/evidence.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { identity } from '../src/model.mjs'
import { isRefusal } from '../src/refusal.mjs'
import { collections } from '../src/wire.mjs'

const repo = 'did:web:writer.example.org'
const space = 'at:space/did:web:project.example.org/at.droidspace.project/lab'
const tickets = 'org.example.tracker.ticket'
const pages = 'org.example.wiki.page'
const lens = (collection, kind, passages) => ({
  ...{ collection, version: 1, kind, title: 'title', revision: 'at', losses: ['Rest.'] },
  when: { path: 'format', equals: 1 },
  passages: [{ field: 'source', anchor: 'id', text: 'id' }, ...passages],
})
const lenses = compileLenses({
  version: 1,
  lenses: [
    lens(tickets, 'trackerIssue', [
      { field: 'state', each: 'states', anchor: 'id', text: 'name' },
      { field: 'comment', each: 'comments', anchor: 'id', text: 'text' },
    ]),
    lens(pages, 'wikiPage', []),
  ],
})
const day = (n) => `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`
async function record(collection, id, title, change = {}) {
  const value = {
    ...{ $type: collection, format: 1, id, title, at: day(1) },
    ...{ states: [], comments: [], ...change },
  }
  const cid = (await cidForLex(value)).toString()
  return {
    ref: { space, repo, collection, rkey: `${id}-${value.at.slice(8, 10)}`, cid },
    value,
  }
}
const ticket = (n, state, change) =>
  record(tickets, 'T' + n, `T-${n} · Ticket ${n}`, {
    states: state ? [{ id: 's', name: state }] : [],
    ...change,
  })
async function project(additional, texts = [], excluded = []) {
  const records = [
    { collection: collections[0], rkey: 'one', value: { title: 'Talk' } },
    ...texts.map((text, n) => ({
      collection: collections[1],
      rkey: 'm' + n,
      value: {
        ...{ kind: 'decision', text, speaker: 'user', createdAt: day(n + 1) },
        thread: { space, repo, collection: collections[0], rkey: 'one' },
      },
    })),
  ].map((row) => ({ repo, ...row }))
  const revisions = new Map()
  for (const row of records)
    revisions.set(identity({ space, ...row }), (await cidForLex(row.value)).toString())
  return {
    snapshotWithCollections: async () => ({
      ...{ additional, invalid: 0, members: [] },
      result: { snapshot: { space, records }, revisions, excluded },
    }),
  }
}
const run = async (from, ...args) => memoryCommand(await from, space, args, lenses)

test('one command lists every current record of a kind with its title, state and citation', async () => {
  const rows = await Promise.all([
    ...Array.from({ length: 8 }, (_, n) => ticket(n + 3, n % 2 ? 'Done' : 'In Progress')),
    ticket(3, 'Todo', { at: '2025-12-31T00:00:00Z' }),
    record(pages, 'P1', 'Ferry stops'),
  ])
  const from = project(rows, ['Keep the queue.'])
  const answer = await run(from, 'memory', '--kind', 'trackerIssue')
  assert.equal(answer.total, 8)
  assert.match(answer.showing, /^Shows all 8 current records of the kind trackerIssue/)
  // Only what somebody shared, which can be less than the tracker has.
  assert.match(answer.showing, /not shared/)
  assert.deepEqual(answer.superseded.total, 1)
  assert.equal(answer.truncated, false)
  // In the order that a person counts in.
  assert.deepEqual(
    answer.items.map((i) => [i.title.split(' ')[0], i.state]),
    [3, 4, 5, 6, 7, 8, 9, 10].map((n) => ['T-' + n, n % 2 ? 'In Progress' : 'Done']),
  )
  // The count of each state stands above a list that a reader may cut off.
  assert.deepEqual(answer.states, { Done: 4, 'In Progress': 4 })
  assert(
    JSON.stringify(answer).indexOf('"states"') < JSON.stringify(answer).indexOf('"items"'),
  )
  const [first] = answer.items
  const shown = await run(from, 'quote', first.citation)
  assert.equal(shown.passage.text, first.title)
  assert.equal((await run(from, 'memory', first.id)).item.title, first.title)
  assert(JSON.stringify(first).length < 400, JSON.stringify(first))
  // What matters stands before the mappings of the Space, which this leaves out.
  assert(!('catalog' in answer))
  assert(JSON.stringify(answer).indexOf('T-3 ') < 700)
  // A reader who doesn't know the exact name still finds them.
  for (const name of ['trackerissue', 'Issue', 'issues', 'Tracker issues'])
    assert.deepEqual((await run(from, 'memory', '--kind', name)).items, answer.items, name)
})
test('a kind that ends in s is found by its last word', async () => {
  const lenses = compileLenses({
    version: 1,
    lenses: [lens(tickets, 'githubStatus', []), lens(pages, 'companyAddress', [])],
  })
  const from = await project([
    await record(tickets, 'T1', 'Build'),
    await record(pages, 'P1', 'Head office'),
  ])
  const total = async (kind) =>
    (await memoryCommand(from, space, ['memory', '--kind', kind], lenses)).total
  for (const name of ['status', 'statuses', 'github statuses', 'address', 'addresses'])
    assert.equal(await total(name), 1, name)
  // The advice below a search names a kind that this finds.
  const { note } = await evidence(from, space, 'company address', lenses)
  assert.match(note, /--kind companyAddress$/)
})
test('news is no plural, so it finds nothing new', async () => {
  const lenses = compileLenses({
    version: 1,
    lenses: [lens(tickets, 'newHire', []), lens(pages, 'companyNews', [])],
  })
  const from = await project([
    await record(tickets, 'T1', 'Ada starts'),
    await record(pages, 'P1', 'We moved'),
  ])
  for (const name of ['news', 'company news', 'News']) {
    const args = ['memory', '--kind', name]
    const { items } = await memoryCommand(from, space, args, lenses)
    assert.deepEqual(
      items.map((i) => i.title),
      ['We moved'],
      name,
    )
  }
})
test('a list with many states says how many it does not count', async () => {
  const states = async (many) => {
    const rows = Array.from({ length: many }, (_, n) => ticket(n, 'State ' + n))
    const from = project([...(await Promise.all(rows)), await ticket(many, 'State 0')])
    return run(from, 'memory', '--kind', 'issue')
  }
  const { states: named, otherStates } = await states(23)
  assert.deepEqual([Object.keys(named).length, named['State 0'], otherStates], [20, 2, 3])
  assert(!('otherStates' in (await states(20))))
})
test('a state is only what the mapping calls one', async () => {
  const rows = await Promise.all([
    ...[ticket(1, 'Open'), ticket(2)],
    ticket(3, undefined, { comments: [{ id: 'c', text: 'State: closed' }] }),
    record(pages, 'P1', 'Closed pages'),
  ])
  const from = project(rows, ['The issue is done.'])
  const listed = await run(from, 'memory', '--kind', 'issue')
  assert.deepEqual(
    listed.items.map((i) => i.state),
    ['Open', null, null],
  )
  assert.deepEqual(listed.states, { Open: 1 })
  assert.match(listed.withoutState, /^2 of these records .*don't say/)
  const wiki = await run(from, 'memory', '--kind', 'page')
  assert.deepEqual([wiki.total, 'state' in wiki.items[0]], [1, false])
  assert.match(wiki.withoutState, /mapping for wikiPage names no state/)
  const decisions = await run(from, 'memory', '--kind', 'decisions')
  assert.deepEqual([decisions.total, 'state' in decisions.items[0]], [1, false])
  assert.match(decisions.withoutState, /messages .* no state/i)
  assert.equal(decisions.items[0].title, 'The issue is done.')
})
test('a long title or state does not crowd out the other records', async () => {
  const long = 'word '.repeat(200)
  const from = project([
    await record(tickets, 'T1', 'T-1 ' + long, { states: [{ id: 's', name: long }] }),
    await ticket(2, 'Open'),
  ])
  const [first, second] = (await run(from, 'memory', '--kind', 'issue')).items
  assert(JSON.stringify(first).length < 700, JSON.stringify(first))
  assert.equal(first.clipped, true)
  assert.match(first.title, /^T-1 word .*…$/)
  assert(!('clipped' in second))
})
test('a list of decisions says where their words are cut', async () => {
  const long = 'We keep the rule for all four shows. '.repeat(20) + 'But it has ended.'
  const from = project([], ['Doors open at seven.', long])
  const items = (await run(from, 'memory', '--kind', 'decision')).items
  const titles = items.map((i) => i.title).toSorted()
  assert.equal(titles[0], 'Doors open at seven.')
  assert.match(titles[1], /\w… \[cut off: open it before you rely on this\]$/)
  assert(titles[1].length < 210)
})
test('two apps can call their records the same', async () => {
  const both = compileLenses({
    version: 1,
    lenses: [
      lens(pages, 'issue', []),
      lens(tickets, 'issue', [
        { field: 'state', each: 'states', anchor: 'id', text: 'name' },
      ]),
    ],
  })
  const from = await project([
    await record(pages, 'P1', 'A page'),
    await ticket(1, 'Open'),
    await ticket(2),
  ])
  const answer = await memoryCommand(from, space, ['memory', '--kind', 'issue'], both)
  assert.deepEqual(
    answer.items.map((i) => i.state),
    [null, 'Open', null],
  )
  assert.match(answer.withoutState, /^2 of these records/)
})
test('the list says what it lacks', async () => {
  const lost = [{ repo: 'did:web:silent.example.org', reason: 'unavailable' }]
  const from = project([await ticket(1, 'Open')], [], lost)
  const { incomplete, showing } = await run(from, 'memory', '--kind', 'issue')
  assert.equal(incomplete.total ?? incomplete.writers.length, 1)
  assert.match(showing, /Some can be missing/)
  // A hundred at a time, with every one of them once.
  const many = project(
    await Promise.all(Array.from({ length: 111 }, (_, n) => ticket(n + 1, 'Open'))),
  )
  const first = await run(many, 'memory', '--kind', 'issue')
  assert.deepEqual([first.total, first.items.length, first.truncated], [111, 100, true])
  assert.match(first.showing, /^Shows 100 of 111 .*next as after/)
  const rest = await run(many, 'memory', '--kind', 'issue', '--after', first.next)
  assert.deepEqual([rest.items.length, rest.truncated, 'next' in rest], [11, false, false])
  assert.equal(new Set([...first.items, ...rest.items].map((i) => i.id)).size, 111)
})
test('the list says that records of a removed writer are not in it', async () => {
  const removed = async (former, rows = [], excluded) => {
    const { snapshotWithCollections: read } = await project(rows, [], excluded)
    const change = (found) => ({ ...found, result: { ...found.result, former } })
    return { snapshotWithCollections: async () => change(await read()) }
  }
  const one = [await ticket(1, 'Open')]
  const list = (from) => run(from, 'memory', '--kind', 'trackerIssue')
  const answer = await list(removed({ total: 1 }, one))
  const { formerWriters, ...rest } = answer
  assert.match(formerWriters.about, /^1 account that shared here lost write access/)
  assert.match(
    answer.showing,
    /Some can be hidden because an account lost write access, and formerWriters says more\. Repeating this won't bring those back\./,
  )
  // A long list can't push it out of sight.
  const keys = Object.keys(answer)
  assert(keys.indexOf('formerWriters') < keys.indexOf('items'))
  const { showing, ...whole } = await list(project(one))
  assert.doesNotMatch(showing, /hidden/)
  assert.deepEqual({ ...rest, showing }, { ...whole, showing })
  // It stands beside what another try can bring back.
  const lost = [{ repo: 'did:web:silent.example.org', reason: 'unavailable' }]
  const both = await list(removed({ total: 1 }, one, lost))
  assert.match(
    both.showing,
    /incomplete says why\. .*formerWriters says more\. Repeating this won't bring those back\./,
  )
  assert(both.incomplete && both.formerWriters)
  // Without the mapping there is no such kind, and only this says why.
  const unmapped = ['at.droidspace.linear.issue']
  await assert.rejects(
    run(removed({ total: 1, unmapped }), 'memory', '--kind', 'linearIssue'),
    /^UnknownKind: Nothing was listed, .*No issues from Linear can be read here either/,
  )
})
test('a kind that does not exist is an error, never an empty list', async () => {
  const from = project([await ticket(1, 'Open')], ['Yes.', 'No.'])
  await assert.rejects(run(from, 'memory', '--kind', 'invoice'), (error) => {
    assert(isRefusal(error))
    assert.equal(
      error.message,
      'Nothing was listed, because there is no kind called "invoice" here. That says nothing about what is shared. These kinds exist, with the number of current records: decision (2), thread (1), trackerIssue (1), wikiPage (0). Repeat this with one of them.',
    )
    return true
  })
  // A kind that exists can be empty. So can each of our own, which no mapping names.
  for (const name of ['wiki page', 'question', 'alternatives', 'gitLink']) {
    const { total, items, showing } = await run(from, 'memory', '--kind', name)
    assert.deepEqual([total, items], [0, []], name)
    assert.match(showing, /^There is no current record of the kind /, name)
  }
  await assert.rejects(
    memoryCommand(await project([]), space, ['memory', '--kind', 'invoice'], []),
    /These kinds exist, .*: thread \(1\)\. Repeat/,
  )
  const nothing = { snapshotWithCollections: empty }
  await assert.rejects(
    memoryCommand(nothing, space, ['memory', '--kind', 'invoice'], []),
    /no kind called "invoice" here\. This read found no records of any kind\.$/,
  )
})
const empty = async () => ({
  ...{ additional: [], invalid: 0, members: [] },
  result: { snapshot: { space, records: [] }, revisions: new Map(), excluded: [] },
})
test('a kind that is not here can be in what this read lacks', async () => {
  const lost = [{ repo: 'did:web:silent.example.org', reason: 'unavailable' }]
  const from = await project([await ticket(1, 'Open')], [], lost)
  const all = await from.snapshotWithCollections()
  all.result.omitted = 1
  const silent = { snapshotWithCollections: async () => all }
  await assert.rejects(run(silent, 'memory', '--kind', 'invoice'), (error) => {
    assert(!isRefusal(error))
    assert.match(
      error.message,
      /can include what you asked for\. Otherwise: Nothing was listed/,
    )
    return true
  })
  const { snapshotWithCollections: read } = await project([await ticket(1, 'Open')])
  const one = { snapshotWithCollections: async () => ({ ...(await read()), invalid: 1 }) }
  await assert.rejects(run(one, 'memory', '--kind', 'invoice'), (error) => {
    assert(!isRefusal(error))
    assert.match(
      error.message,
      /This read leaves out 1 record, which can be of this kind\./,
    )
    return true
  })
})
test('memory --kind needs one kind', async () => {
  const from = project([await ticket(1, 'Open')])
  for (const args of [
    ['--kind'],
    ['--kind', '--all'],
    ['--kind', ''],
    ['--kind', 'x', 'y'],
  ])
    await assert.rejects(run(from, 'memory', ...args), isRefusal)
})
test('a search for a kind says how to list it', async () => {
  const from = project([await ticket(1, 'Open'), await ticket(2, 'Open')])
  for (const words of ['issue', 'tracker issues']) {
    const { outcome, note } = await run(from, 'search', words)
    assert.equal(outcome, 'none')
    assert.match(
      note,
      /2 records of the kind trackerIssue.*droidspace memory --kind trackerIssue$/,
    )
  }
  assert.doesNotMatch((await run(from, 'search', 'broken issue')).note ?? '', /--kind/)
  // Also if some words match, because results are not the whole list.
  const named = project([await record(tickets, 'T1', 'An issue with the pump')], ['Yes.'])
  const { outcome, note } = await run(named, 'search', 'issue')
  assert.equal(outcome, 'match')
  assert.match(note, /1 record of the kind trackerIssue/)
  assert.doesNotMatch((await run(named, 'search', 'pump')).note ?? '', /--kind/)
  // A part of a word names nothing.
  await assert.rejects(run(named, 'memory', '--kind', 'cision'), /no kind called "cision"/)
})
test('conversations are of the kind thread, unless an app calls its records so', async () => {
  const names = ['conversation', 'conversations', 'Conversations']
  const from = project([await ticket(1, 'Open')], ['Yes.'])
  const threads = await run(from, 'memory', '--kind', 'thread')
  assert.deepEqual([threads.total, threads.items[0].title], [1, 'Talk'])
  for (const name of names)
    assert.deepEqual(await run(from, 'memory', '--kind', name), threads, name)
  // A Space without any has none, which is no error.
  const nothing = { snapshotWithCollections: empty }
  const { total } = await memoryCommand(
    ...[nothing, space, ['memory', '--kind', 'conversations'], []],
  )
  assert.equal(total, 0)

  const calling = (kind) => {
    const lenses = compileLenses({ version: 1, lenses: [lens(pages, kind, [])] })
    return async (name) => {
      const from = await project([await record(pages, 'P1', 'Ferry chat')])
      const { items } = await memoryCommand(
        ...[from, space, ['memory', '--kind', name], lenses],
      )
      return items.map((i) => i.title)
    }
  }
  // The app's own kind comes first, and ours keeps its own name.
  for (const kind of ['conversation', 'conversations']) {
    const list = calling(kind)
    for (const name of names) assert.deepEqual(await list(name), ['Ferry chat'], name)
    assert.deepEqual(await list('thread'), ['Talk'])
  }
  // A kind that only has the word in it hides none of ours.
  const list = calling('supportConversation')
  assert.deepEqual(await list('conversations'), ['Ferry chat', 'Talk'])
  assert.deepEqual(await list('supportConversation'), ['Ferry chat'])
})
