// An opened record of an app holds what is about it. What is the same for every record of
// the app has a place of its own, and a tool gets no address that it can't use.
import assert from 'node:assert/strict'
import test from 'node:test'
import { warned } from '../src/agent-text.mjs'
import { dispatch } from '../src/dispatch.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { isRefusal } from '../src/refusal.mjs'
import { inTools } from '../src/signpost.mjs'
import { issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:project.example.org'
const bob = 'did:web:bob.example.org'
const space = `at:space/${owner}/at.droidspace.project/lab`
const names = { search: 'find', memory: 'open', quote: 'open' }
const losses = ['Attachments omitted.', 'Labels omitted.']
const all = {
  ...{ id: 'all', label: 'All', description: 'Synthetic.' },
  fields: ['source', 'body', 'comment', 'review'],
}

async function lab() {
  const s = limitedSpace(space, owner, [bob])
  const install = async (document, more = []) => {
    const choice = { ...all, fields: [...all.fields, ...more] }
    await s.install(await s.offer(await s.lens(bob, document), [choice]), 'all')
  }
  await install(mapping({ losses }))
  await s.record(bob, issue())
  const run = (...args) => memoryCommand(s.project, space, args, [])
  const [hit] = (await run('memory')).items
  return { s, run, install, hit }
}

test('an opened record says that something is left out, and its mapping says what', async () => {
  const { s, run, hit } = await lab()
  const { catalog, ...listed } = await run('memory')
  assert.deepEqual(catalog.entries[0].losses, losses)
  const opened = await run('memory', hit.id)
  const { citation } = opened.item.passages[0]
  const several = await run('memory', hit.id, 'f'.repeat(64))
  const quoted = await run('quote', citation)
  const quotes = await run('quote', citation, 'dsc1_' + 'f'.repeat(64))
  for (const [answer, record] of [
    [opened, opened.item],
    [several, several.items[0].item],
    [quoted, quoted.resource],
    [quotes, quotes.items[0].resource],
  ]) {
    assert(!('catalog' in answer) && !('losses' in record))
    assert.match(record.leavesOut, /leaves data out.* lens\.digest /)
    // Apps check these before they rely on a record.
    assert.deepEqual(record.ref, hit.ref)
    assert.deepEqual(record.lens.publisher, bob)
    const { mapping: found, item } = await run('memory', record.lens.digest)
    assert.deepEqual(found.losses, losses)
    assert.deepEqual([found.digest, found.kind], [record.lens.digest, 'issue'])
    assert.equal(item, undefined)
  }
  await assert.rejects(run('memory', 'f'.repeat(64)), /unavailable or changed/)
  // A message has no mapping, so nothing changes there.
  const thread = await s.say(bob, 't', { title: 'Pump' })
  const { item } = await run('memory', thread.id)
  assert(!('leavesOut' in item))
})

test('words that an earlier mapping read still say what that one leaves out', async () => {
  const { run, install, hit } = await lab()
  const { citation } = (await run('memory', hit.id)).item.passages[0]
  await install(mapping({ version: 2, losses: ['Labels omitted.'] }))
  const { earlierMapping, resource } = await run('quote', citation)
  assert.equal(earlierMapping.version, 1)
  // Its digest leads nowhere, because no record in this view is read with it.
  assert.deepEqual(resource.losses, losses)
})

test('a tool still shows which passages of a record belong together', async () => {
  const { s, install } = await lab()
  const named = { field: 'authorName', each: 'people', anchor: 'id', text: 'name' }
  const document = mapping({ version: 2, losses })
  document.lenses[0].passages.push(named)
  await install(document, ['authorName'])
  const people = [{ id: 'U_bo', name: 'Bo' }]
  // A verdict and its words have the same name in some apps.
  const comments = [
    { id: 'r1', text: 'Fine with me.', authorId: 'U_cy' },
    { id: 'c1', text: 'The breaker trips first.', authorId: 'U_bo' },
  ]
  // What has the name of the whole item belongs to the record, as all of it does.
  const bodies = [{ id: 'ISSUE-8', text: 'It stops at noon.', authorId: 'U_ada' }]
  await s.record(bob, issue({ id: 'ISSUE-8', people, comments, bodies }))
  const { items } = await memoryCommand(s.project, space, ['memory'], [])
  const { item } = inTools(
    await memoryCommand(s.project, space, ['memory', items.at(-1).id], []),
    names,
  )
  const anchors = item.passages.filter((p) => p.anchor).map((p) => [p.field, p.anchor])
  assert.deepEqual(anchors, [
    ['comment', 'r1'],
    ['review', 'r1'],
    ['authorName', 'U_bo'],
  ])
})

test('a tool shows each word, citation, author and time, and no address without a use', async () => {
  const { run, hit } = await lab()
  const command = await run('memory', hit.id)
  const [first] = command.item.passages
  const before = structuredClone(command)
  const { item } = inTools(command, names)
  assert.deepEqual(command, before)
  // One tool can ask for this revision only.
  assert.deepEqual(item.ref, { cid: hit.ref.cid })
  assert.equal(item.sharedBy, bob)
  const { publisher, ...lens } = command.item.lens
  assert.deepEqual(item.lens, lens)
  assert.deepEqual(
    item.passages,
    command.item.passages.map(({ anchor, ...rest }) => rest),
  )
  const changed = new Set(['ref', 'lens', 'passages'])
  for (const [key, value] of Object.entries(command.item))
    if (!changed.has(key)) assert.deepEqual(item[key], value, key)
  // Its citation still opens the name that the app gives a passage.
  const quoted = inTools(await run('quote', first.citation), names)
  assert.equal(quoted.passage.anchor, first.anchor)
  assert.deepEqual(quoted.resource.ref, { cid: hit.ref.cid })
  const several = inTools(await run('memory', hit.id, 'f'.repeat(64)), names)
  assert.deepEqual(several.items[0].item, item)
  // Results and lists keep theirs.
  const found = await run('search', 'pump')
  assert.deepEqual(inTools(found, names).matches, found.matches)
})

test('open does what quote does with citations, and what memory does with IDs', async () => {
  const { s, hit } = await lab()
  const account = { did: bob, open: () => s.project }
  const run = (...args) =>
    dispatch(
      args,
      account,
      { identifier: bob, space, role: 'reader' },
      { lenses: async () => [], resolve: async () => ({ handle: 'bob.example.org' }) },
    )
  const { item } = await run('memory', hit.id)
  const [first, second] = item.passages.map((p) => p.citation)
  for (const [command, ...given] of [
    ['quote', first],
    ['quote', first, second],
    ['quote', first, '--names'],
    ['memory', hit.id],
    ['memory', hit.id, '--names'],
    ['memory', hit.id, '--cid', hit.ref.cid],
    // Records have the words too, so nothing is missing if somebody gives both.
    ['memory', first, hit.id],
    ['quote', first.slice(0, 20)],
  ])
    assert.deepEqual(await run('open', ...given), await run(command, ...given))
  for (const [given, message] of [
    [[], /^Give open a citation or an ID from a result\./],
    [['--all'], /^Give open a citation/],
    [['--names'], /^Give open a citation/],
    [['some', 'words'], /isn't an ID\. To look for words, search with: droidspace search/],
    [[first.slice(0, 12)], /isn't a whole citation/],
    [['dsc1_00000000'], /is cut short, and no citation here fits/],
    [['dsc1_' + 'f'.repeat(64)], /Citation unavailable/],
  ])
    await assert.rejects(
      run('open', ...given),
      (error) => isRefusal(error) && message.test(error.message),
      given.join(' '),
    )
})

// An agent reads what it opens, and each character costs it room and money. In a trial with
// agents, one opened issue had ten times as many characters as somebody had written, and
// they read more than half as much again as before. So a new field here needs a reason, and
// if the size grows for a good one, raise the limit in the same commit and say why.
test('an opened issue stays short for the words that it has', async () => {
  const s = limitedSpace(space, owner, [bob])
  const document = mapping({
    losses: Array.from({ length: 5 }, (_, i) =>
      `Part ${i} of the issue is left out. `.repeat(3),
    ),
  })
  const [lens] = document.lenses
  const single = ['identifier', 'workspace', 'scope', 'state', 'updated']
  lens.passages.push(...single.map((field) => ({ field, anchor: 'id', text: field })))
  lens.passages.find((p) => p.field === 'comment').updatedAt = 'updatedAt'
  const choice = { ...all, fields: [...all.fields, ...single] }
  await s.install(await s.offer(await s.lens(bob, document), [choice]), 'all')
  await s.report(bob, { failed: 0 })
  const id = '7d0f2c1e-5a4b-4c3d-9e8f-1a2b3c4d5e6f'
  const people = [
    '1b2c3d4e-0000-4000-8000-000000000001',
    '1b2c3d4e-0000-4000-8000-000000000002',
  ]
  const comment = (n, text) => ({
    ...{ id: id.slice(0, -1) + n, text, authorId: people[n % 2] },
    updatedAt: `2026-01-0${n}T08:00:00.000Z`,
  })
  await s.record(
    bob,
    issue({
      ...{
        id,
        identifier: 'PUMP-7',
        workspace: id.replace('7', '8'),
        scope: 'Water works',
      },
      ...{ state: 'In progress', updated: '2026-01-05T08:00:00.000Z' },
      updatedAt: '2026-01-05T08:00:00.000Z',
      bodies: [
        {
          id,
          text: 'The turbine stops shortly after midnight. '.repeat(14).trim(),
          authorId: people[0],
        },
      ],
      comments: [
        comment(2, 'The breaker trips first, and only when both pumps run.'),
        comment(
          4,
          'We ordered a new part. It should be here on Friday, and Ada will fit it.',
        ),
      ],
      reviews: [],
    }),
  )
  const run = (...args) => memoryCommand(s.project, space, args, [])
  const [{ id: found }] = (await run('memory')).items
  const answer = await run('memory', found)
  const quoted = await run('quote', answer.item.passages.at(-1).citation)
  const written = answer.item.passages.reduce((sum, p) => sum + p.text.length, 0)
  assert.equal(written, 852)
  for (const [name, value, most] of [
    ['command', answer, 4000],
    ['tool', warned(inTools(answer, names)), 3400],
    ['quote', quoted, 2000],
    ['quote in a tool', warned(inTools(quoted, names)), 1800],
  ]) {
    const { length } = JSON.stringify(value)
    assert(length <= most, `${name}: ${length} characters, and the limit is ${most}`)
  }
})
