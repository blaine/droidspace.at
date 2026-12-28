// A text can name an issue without citing it. The preview offers the citation, and
// changes nothing about what is written or approved.
import test from 'node:test'
import assert from 'node:assert/strict'
import { decide, handoff } from '../src/handoff.mjs'
import { memory, memoryAndState } from '../src/memory.mjs'
import { namedIn } from '../src/named.mjs'
import { isRefusal } from '../src/refusal.mjs'
import { issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:project.example.org'
const [app, writer] = ['did:web:app.example.org', 'did:web:writer.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`
const github = 'https://github.com/orchard/maps/pull/12'

async function start() {
  const s = limitedSpace(space, owner, [app, writer])
  const [lens] = mapping().lenses
  const passages = [
    ...lens.passages.map((p) => (p.field === 'body' ? { ...p, field: 'description' } : p)),
    { field: 'identifier', anchor: 'id', text: 'id' },
  ]
  const fields = [...new Set(passages.map((p) => p.field))].filter((f) => f !== 'title')
  const all = { id: 'all', label: 'All', description: 'Synthetic.', fields }
  const offer = await s.offer(await s.lens(app, mapping({ passages })), [all])
  await s.install(offer, 'all')
  await s.record(app, issue(), 'one')
  await s.record(app, issue({ id: 'ISSUE-8', url: github, title: 'Map the tap' }), 'two')
  await s.record(app, issue({ id: 'UTF-8', title: 'Umlauts' }), 'utf')
  const { at: thread, id: threadId } = await s.say(writer, 'plans', { title: 'Plans' })
  s.look = () => memoryAndState(s.project, space, [])
  const names = async (text, cites) =>
    ((await namedIn(text, s.look, cites))?.named.items ?? []).map((i) => i.name)
  // The commands of one account. While it is broken, no project memory can be read.
  const memoryOf = { reads: 0, broken: false }
  const project = {
    ...s.project,
    snapshot: async () => (await s.project.snapshotWithCollections([], () => [])).result,
    members: async () => s.members,
    snapshotWithCollections: (...args) => {
      memoryOf.reads++
      if (memoryOf.broken) throw Error('no memory')
      return s.project.snapshotWithCollections(...args)
    },
  }
  const account = { did: writer, open: () => project }
  const session = { role: 'writer', space, identifier: writer }
  const run = (command, args, text) =>
    command(args, account, session, { input: async () => text, lenses: async () => [] })
  return { s, thread, threadId, names, memoryOf, run }
}

test('only a whole key of a shared record counts', async () => {
  const { names } = await start()
  for (const text of [
    'ISSUE-7 asks for it.',
    'Decision for ISSUE-7: wait',
    '(ISSUE-7)',
    '**ISSUE-7**',
    'ISSUE-7/8',
    'After ISSUE-7, ISSUE-7 again.',
  ])
    assert.deepEqual(await names(text), ['ISSUE-7'], text)
  for (const text of [
    'ISSUE-70 and MYISSUE-7',
    'issue-7',
    'See https://tracker.example.org/x/ISSUE-7',
    'In ISSUE-7.md and docs/ISSUE-7',
    'The branch ISSUE-7-breaker or fix-ISSUE-7 or ISSUE-7/breaker',
    'ISSUE-9 is not shared, and #12 or maps#12 can be anything.',
    'Nothing.',
  ])
    assert.deepEqual(await names(text), [], text)
  assert.deepEqual(await names('ISSUE-7 to ISSUE-8'), ['ISSUE-7', 'ISSUE-8'])
  assert.deepEqual(await names(`Merged in orchard/maps#12.`), ['orchard/maps#12'])
  assert.deepEqual(await names(`Merged in ${github}.`), [github])
  assert.deepEqual(await names(`${github}0 and ${github}/files, orchard/maps#120`), [])
})

test('it offers the newest version, both of two sources, and nothing already cited', async () => {
  const { s, thread, names } = await start()
  const updatedAt = '2026-02-01T00:00:00Z'
  await s.record(app, issue({ updatedAt, title: 'Turbine stops at dusk' }), 'newer')
  await s.record(writer, issue({ title: 'Another turbine' }), 'theirs')
  const { named } = await namedIn('ISSUE-7 asks for it.', s.look)
  assert.match(named.about, /names.*without citing/i)
  assert.equal(named.total, 2)
  assert.deepEqual(named.items.map((i) => [i.title, i.sharedBy]).toSorted(), [
    ['Another turbine', writer],
    ['Turbine stops at dusk', app],
  ])
  const { resources } = await memory(s.project, space, [])
  const of = (title) => resources.find((r) => r.title === title)
  // The description says more than the title.
  for (const { title, citation, field, id } of named.items) {
    assert.equal(of(title).id, id)
    const { text } = of(title).passages.find((p) => p.citation === citation)
    assert.deepEqual([field, text], ['description', issue().bodies[0].text])
  }
  // An older version is a citation of it too, in the text or in a message it rests on.
  const old = of('Turbine stops at night').passages.find((p) => p.field === 'description')
  const text = 'ISSUE-7 asks for it: ' + old.citation
  const records = [of('Turbine stops at night').id]
  const { named: rest } = await namedIn(text, s.look, { records })
  assert.deepEqual(
    rest.items.map((i) => i.title),
    ['Another turbine'],
  )
  const note = { thread, kind: 'observation', text }
  const { id } = await s.say(writer, 'note', note)
  assert.deepEqual(await names('ISSUE-7', { messages: [id] }), ['ISSUE-7'])
})

test('it stays short', async () => {
  const { s } = await start()
  const keys = [21, 22, 23, 24, 25, 26, 27].map((n) => 'ISSUE-' + n)
  for (const id of keys) await s.record(app, issue({ id, title: 'T ' + id }), id)
  const { named } = await namedIn(keys.join(', '), s.look)
  assert.deepEqual([named.total, named.items.length], [7, 5])
})

test('without a description it offers the title', async () => {
  const { s } = await start()
  await s.record(app, issue({ id: 'ISSUE-9', title: 'Oil the hinge', bodies: [] }), 'nine')
  const { named } = await namedIn('ISSUE-9', s.look)
  const { resources } = await memory(s.project, space, [])
  const { passages } = resources.find((r) => r.title === 'Oil the hinge')
  assert.equal(named.items[0].field, 'title')
  assert.equal(named.items[0].citation, passages.find((p) => p.field === 'title').citation)
})

test('a refusal without a citation offers those of the issues that the text names', async () => {
  const { s, threadId, memoryOf, run } = await start()
  const refused = async (command, args, text) => {
    let message
    await assert.rejects(run(command, args, text), (error) => {
      message = error.message
      return isRefusal(error)
    })
    return message
  }
  const { named } = await namedIn('ISSUE-7', s.look)
  const [{ citation }] = named.items
  for (const [command, args] of [
    [decide, ['decision', '--new', 'Plans for May']],
    [decide, ['alternative', threadId]],
    [handoff, ['--new', 'Plans for May']],
  ]) {
    memoryOf.reads = 0
    const plain = await refused(command, args, 'Replace the breaker.')
    assert.match(plain, /^Cite at least one passage/)
    assert.equal(memoryOf.reads, 0, 'nothing is named, so nothing is read')
    const message = await refused(command, args, 'ISSUE-7: replace the breaker.')
    assert(message.startsWith(plain), message)
    assert(message.includes(`ISSUE-7, description: ${citation}`), message)
    assert.match(message, /names.*droidspace quote/is)
    assert.equal(memoryOf.reads, 1)
    // What others shared stays out of the message.
    assert.doesNotMatch(message, /Turbine|midnight/)
    assert.equal(await refused(command, args, 'ISSUE-99: replace it.'), plain)
    // The reason is the same if project memory can't be read now.
    memoryOf.broken = true
    assert.equal(await refused(command, args, 'ISSUE-7: replace the breaker.'), plain)
    memoryOf.broken = false
  }
  // What it offers is enough.
  const args = ['decision', '--new', 'Plans for May']
  const preview = await run(decide, args, `ISSUE-7: replace the breaker. ${citation}`)
  assert.equal(preview.evidence[0].status, 'verified')
  assert(!('named' in preview))

  const keys = [21, 22, 23, 24, 25, 26, 27].map((n) => 'ISSUE-' + n)
  for (const id of keys) await s.record(app, issue({ id, title: 'T ' + id }), id)
  const many = await refused(decide, args, keys.join(', '))
  assert.equal(many.match(/dsc1_[0-9a-f]{64}/g).length, 5)
  assert.match(many, /5 of 7/)
})

test('it changes neither the approval nor what is written', async () => {
  const { s, thread, threadId, memoryOf, run } = await start()
  const { id: note } = await s.say(writer, 'n', {
    thread,
    kind: 'observation',
    text: 'It trips.',
  })
  const preview = (text) => run(decide, ['decision', threadId, note], text)
  const { named, ...rest } = await preview('ISSUE-7: wait.')
  assert.equal(named.items[0].name, 'ISSUE-7')
  assert.deepEqual(rest.draft.text, 'ISSUE-7: wait.')
  // Without project memory there is no advice, and the same approval.
  memoryOf.broken = true
  const { named: none, ...same } = await preview('ISSUE-7: wait.')
  assert.equal(none, undefined)
  assert.deepEqual(same, rest)
})

test('a refusal says where the text, its citation and a title belong', async () => {
  const { s, threadId, memoryOf, run } = await start()
  const { named } = await namedIn('ISSUE-7', s.look)
  const [{ citation }] = named.items
  memoryOf.reads = 0
  const refused = async (command, args, text) => {
    let message
    await assert.rejects(run(command, args, text), (error) => {
      message = error.message
      return isRefusal(error)
    })
    assert.equal(memoryOf.reads, 0)
    // A program gets a reason of one line only.
    assert.doesNotMatch(message, /\n/)
    return message
  }
  const text = 'Replace the breaker.'
  for (const [command, op, args] of [
    [decide, 'decision', ['decision']],
    [decide, 'alternative', ['alternative']],
    [handoff, 'handoff', []],
  ]) {
    const stdin = new RegExp(`stdin.*droidspace ${op} --new "TITLE" < FILE`)
    const opening = [...args, '--new', 'Plans for May']
    // No citation: how to find one.
    assert.match(await refused(command, opening, text), /with: droidspace search WORDS/)
    // A citation beside the title or the conversation.
    for (const before of [opening, [...args, threadId], args]) {
      const beside = await refused(command, [...before, citation], text)
      assert.match(beside, /citation belongs in the text/i)
      assert.match(beside, /stdin/)
    }
    // The text, or the rest of a title without quotes.
    for (const before of [opening, args, [...args, threadId]]) {
      const given = await refused(command, [...before, text + ' ' + citation], '')
      assert.match(given, stdin)
      assert.match(given, /^"Replace the breaker\./)
    }
    const loose = await refused(command, [...args, '--new', 'Plans', 'for', 'May'], text)
    assert.match(loose, /^"for" .*title.*quotes/)
    // Nothing at all.
    assert.match(await refused(command, opening, ' \n'), stdin)
  }
  // An ID that was cut short still says so.
  const short = ['decision', threadId.slice(0, 12)]
  await assert.rejects(run(decide, short, `See ${citation}`), /isn't a whole ID/)
})
