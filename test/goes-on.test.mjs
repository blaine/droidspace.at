// A found message says how many later ones of its conversation are not in the answer. An
// ordinary next message cites nothing, so nothing else would lead to it.
import assert from 'node:assert/strict'
import test from 'node:test'
import { cidForLex } from '@atproto/lex-cbor'
import { dispatch } from '../src/dispatch.mjs'
import { builtinLens, cite, recordId, ref } from '../src/model.mjs'
import { collections, readProject } from '../src/wire.mjs'

const [threads, messages] = collections
const space = 'at:space/did:web:ferry.example.org/at.droidspace.project/lab'
const [ana, ben] = ['did:web:ana.example.org', 'did:web:ben.example.org']
const at = (minute) => new Date(Date.UTC(2026, 0, 1, 9, minute)).toISOString()

function lab() {
  const records = []
  const state = {}
  async function add(repo, collection, rkey, value) {
    const row = { repo, collection, rkey, value: { $type: collection, ...value } }
    records.push(row)
    const place = { ...ref(space, row), cid: (await cidForLex(row.value)).toString() }
    const passage = { field: value.kind, anchor: recordId(place), text: value.text }
    return {
      place,
      id: recordId(place),
      ...(value.text && { citation: cite(place, builtinLens('droidspace'), passage) }),
    }
  }
  // A message names its conversation without a revision, and any other record with one.
  const thread = async (rkey) => {
    const { place } = await add(ana, threads, rkey, { title: rkey, createdAt: at(0) })
    const { cid, ...home } = place
    return home
  }
  const say = (home, minute, text, { repo = ana, ...more } = {}) =>
    add(repo, messages, 'm' + home.rkey + minute, {
      ...{ thread: home, createdAt: at(minute), kind: 'exchange', speaker: 'user', text },
      ...more,
    })
  const read = async () => ({
    ...(await readProject({
      uri: space,
      authorize: async () => {},
      async *allRecords() {
        for (const { value, ...row } of records.toReversed())
          if (row.repo !== state.silent)
            yield { ...row, record: value, valid: true, cid: await cidForLex(value) }
      },
    })),
    ...(state.silent && {
      excluded: [{ repo: state.silent, reason: 'unavailable' }],
      unavailable: 1,
    }),
  })
  const members = [ana, ben].map((did) => ({ did, read: true, write: true }))
  const account = {
    did: ana,
    open: () => ({
      snapshot: read,
      members: async () => members,
      snapshotWithCollections: async (_, discover) => ({
        result: await read(),
        members,
        additional: discover(() => []) && [],
        invalid: 0,
      }),
    }),
  }
  const session = { space, role: 'reader', identifier: ana }
  const run = (...args) => dispatch(args, account, session, { lenses: async () => [] })
  return { run, thread, say, state, add, records }
}
// Three exchanges, as bb and `share` write them: a reply names its question, and nothing else.
async function repaired(l, rkey = 'one') {
  const home = await l.thread(rkey)
  const said = []
  for (const [i, [prompt, reply]] of [
    ['The ramp squeaks. What now?', 'Proposal: grease the hinge and swap one bolt.'],
    ['Go ahead. What is missing?', 'Size twelve, from the yard.'],
    ['And?', 'Done this morning. It moves without a sound.'],
  ].entries()) {
    const asked = await l.say(home, 10 * i + 1, prompt)
    const { place } = asked
    const answer = { speaker: 'assistant', replyTo: place }
    said.push(asked, await l.say(home, 10 * i + 2, reply, answer))
  }
  return { home, said }
}
const hitsOf = ({ matches, partials, leads = [] }) => [...matches, ...partials, ...leads]
// Nobody knows if a later message is about the same, so nothing may sound as if it were.
const judges = /outdated|out of date|chang|newer|supersed|latest|no later|last message/i

test('a result says how much of its conversation is not in the answer, and cites the last', async () => {
  const l = lab()
  const { said } = await repaired(l)
  const found = await l.run('search', 'grease', 'hinge')
  const [hit] = found.matches
  assert.equal(hit.id, said[1].id)
  const { total, about, last } = hit.goesOn
  assert.equal(total, 4)
  assert.equal(last.citation, said[5].citation)
  assert.match(
    about,
    /^4 later messages of this conversation are not in this answer\. They can be about something else\./,
  )
  assert.doesNotMatch(about, judges)
  // The citation opens the words, and the command reads all that follows.
  assert.match((await l.run('quote', last.citation)).passage.text, /^Done this morning/)
  const [, command] = /with: droidspace (.+)$/.exec(about)
  const rest = await l.run(...command.split(' '))
  assert.deepEqual(
    rest.items.map((item) => item.id),
    said.slice(2).map((m) => m.id),
  )
  // Before the long tail of a result, which a display can cut.
  const keys = Object.keys(hit)
  assert(keys.indexOf('goesOn') < keys.indexOf('source'), keys.join())
})

test('one missing message is called one', async () => {
  const l = lab()
  const home = await l.thread('one')
  await l.say(home, 1, 'Proposal: grease the hinge.')
  const { citation } = await l.say(home, 2, 'Done this morning.')
  const { goesOn } = (await l.run('search', 'hinge')).matches[0]
  assert.equal(goesOn.total, 1)
  assert.equal(goesOn.last.citation, citation)
  assert.match(
    goesOn.about,
    /^1 later message of this conversation is not in this answer\. It can be about something else\./,
  )
})

test('what the answer shows already is not missing', async () => {
  const l = lab()
  const home = await l.thread('one')
  const { place } = await l.say(home, 1, 'Shall we grease the hinge?')
  // The reply stands beside its question, and the decision beside what it cites.
  await l.say(home, 2, 'Yes, on Monday.', { speaker: 'assistant', replyTo: place })
  await l.say(home, 3, 'We do it on Monday.', { kind: 'decision', citations: [place] })
  const [hit] = (await l.run('search', 'grease')).matches
  assert.equal(hit.replies.total + hit.followups.total, 2)
  assert.equal(hit.goesOn, undefined)
  // The next one stands nowhere.
  const { citation } = await l.say(home, 4, 'Rain, so not today.')
  const [again] = (await l.run('search', 'grease')).matches
  assert.deepEqual([again.goesOn.total, again.goesOn.last.citation], [1, citation])
})

test('of several results of one conversation, only the first says it', async () => {
  const l = lab()
  const home = await l.thread('one')
  for (const minute of [1, 3, 5]) await l.say(home, minute, 'Hinge, look ' + minute)
  await l.say(home, 2, 'Rain.')
  const { citation } = await l.say(home, 7, 'Done this morning.')
  const other = await l.thread('two')
  await l.say(other, 1, 'Hinge of the gate')
  const elsewhere = await l.say(other, 2, 'Painted.')
  const hits = hitsOf(await l.run('search', 'hinge'))
  assert.equal(hits.length, 4)
  const told = hits.filter((hit) => hit.goesOn)
  assert.equal(told.length, 2)
  assert.deepEqual(
    new Set(told.map((hit) => hit.goesOn.last.citation)),
    new Set([citation, elsewhere.citation]),
  )
  for (const hit of told)
    assert.equal(
      hit,
      hits.find(({ threadId }) => threadId === hit.threadId),
    )
})

test('the end of a conversation, a lead and a commit', async () => {
  const l = lab()
  const { home, said } = await repaired(l)
  // Nothing follows, and no answer claims that.
  const end = await l.run('search', 'moves', 'sound')
  assert.equal(end.matches[0].id, said[5].id)
  assert.doesNotMatch(JSON.stringify(end), /goesOn|no later|last message/)
  // A commit has no words, so it is no message that somebody missed.
  await l.add(ana, collections[2], 'g', {
    ...{ thread: home, createdAt: at(50), citations: [said[5].place] },
    ...{ repository: 'https://git.example.org/ramp.git', oid: 'a'.repeat(40) },
  })
  assert.equal((await l.run('search', 'moves', 'sound')).matches[0].goesOn, undefined)
  const { leads } = await l.run(
    ...['search', 'grease', 'hinge', 'lamp', 'cable', 'winter', 'invoice', 'harbour'],
    ...['ticket', 'window', 'paint'],
  )
  assert.equal(leads[0].goesOn.total, 4)
})

test('an opened message and a quotation say it too, and a handoff check stays short', async () => {
  const l = lab()
  const { said } = await repaired(l)
  const [, proposal, , , , done] = said
  const { item } = await l.run('memory', proposal.id)
  const { resource } = await l.run('quote', proposal.citation)
  for (const { goesOn } of [item, resource]) {
    assert.deepEqual([goesOn.total, goesOn.last.citation], [4, done.citation])
    assert.doesNotMatch(goesOn.about, judges)
  }
  assert.equal((await l.run('memory', done.id)).item.goesOn, undefined)
  // Those that are opened together are all in the answer, and so is the question to one.
  const both = await l.run('memory', proposal.id, done.id)
  assert.deepEqual(
    both.items.map(({ item: { goesOn } }) => goesOn?.total),
    [2, undefined],
  )
  const quotes = await l.run('quote', proposal.citation, done.citation)
  assert.deepEqual(
    quotes.items.map(({ resource: { goesOn } }) => goesOn?.total),
    [3, undefined],
  )
  const other = await l.thread('two')
  const text = 'Rests on ' + proposal.citation
  const { id } = await l.say(other, 1, text, { kind: 'observation' })
  assert.doesNotMatch(JSON.stringify(await l.run('handoff', 'check', id)), /goesOn/)
})

test('a source that was shared again does not count as what followed', async () => {
  const l = lab()
  const home = await l.thread('one')
  const { place } = await l.say(home, 1, 'Which hose?')
  const source = l.records.pop()
  const { id } = await l.say(home, 3, 'We take the green hose.', {
    kind: 'decision',
    citations: [place],
  })
  // The same record has other words now, and a later time. The link says so already, and
  // beside the decision they would pass for what it cited.
  source.value = { ...source.value, text: 'Which pump?', createdAt: at(5) }
  l.records.push(source)
  const [hit] = (await l.run('search', 'green hose')).matches
  const { item } = await l.run('memory', id)
  assert.equal(item.relations.find((edge) => edge.kind === 'cites').changed, true)
  assert.deepEqual([hit.goesOn, item.goesOn], [undefined, undefined])
  const { citation } = await l.say(home, 7, 'Bought.')
  const [again] = (await l.run('search', 'green hose')).matches
  assert.deepEqual([again.goesOn.total, again.goesOn.last.citation], [1, citation])
})

test('if a writer could not be read, the number is the least that there is', async () => {
  const l = lab()
  const { home, said } = await repaired(l)
  await l.say(home, 40, 'It squeaks again.', { repo: ben })
  l.state.silent = ben
  const found = await l.run('search', 'grease', 'hinge')
  assert(found.incomplete)
  const { total, about, last } = found.matches[0].goesOn
  assert.equal(total, 4)
  assert.match(about, /^At least 4 later messages of this conversation are not in this/)
  assert.equal(last.citation, said[5].citation)
  // Nothing is known to follow, so nothing is said.
  const end = await l.run('search', 'moves', 'sound')
  assert.equal(end.matches[0].goesOn, undefined)
  assert.doesNotMatch(JSON.stringify(end), /no later|last message/)
})
