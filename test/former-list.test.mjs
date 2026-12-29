// What an owner's list of a former writer's records says, and what counts as such a list.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  lexiconDocumentSchema,
  LexiconIterableIndexer,
  LexiconSchemaBuilder,
} from '@atproto/lex-document'
import {
  agreement,
  agreementKey,
  agreedIn,
  formerList,
  formerNote,
  hashOf,
  hidingRow,
  keyOf,
  listOf,
  listRows,
  notesOf,
  shownRows,
} from '../src/former.mjs'
import { answerLimit, leavesRoom, limits, recordBytes, rowPath } from '../src/room.mjs'

const bob = 'did:web:bob.example'
const space = 'at:space/did:web:owner.example/at.droidspace.project/lab'
const message = 'at.droidspace.project.message'
const at = '2026-12-28T12:00:00.000Z'
const salt = '000102030405060708090a0b0c0d0e0f'
const sha = (text) => createHash('sha256').update(text).digest('hex')
const [agreed, said] = [
  'bafyreigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
  'bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku',
]
const terms = { $type: agreement, space, terms: 1, createdAt: at }
const table = (rows) => new Map(rows.map((row) => [rowPath(row), row]))
const consent = (record = terms, cid = agreed) => ({
  ...{ collection: agreement, rkey: agreementKey, cid, record },
})
const talk = (rkey = 'one:q', cid = said) => ({
  ...{ collection: message, rkey, cid, record: { $type: message, text: rkey } },
})
const part = (hashes, change = {}) => {
  const text = Buffer.concat(hashes).toString('base64url')
  const record = { $type: formerList, space, hashes: text, ...change }
  return { collection: formerList, rkey: sha(record.hashes), cid: 'p', record }
}
const note = (parts, total, change = {}) => ({
  collection: formerNote,
  rkey: keyOf(bob),
  cid: 'n',
  record: {
    ...{ $type: formerNote, space, person: bob, shown: true, at, salt, total },
    ...{ parts: parts.map((row) => row.rkey), ...change },
  },
})
const without = (row, ...names) => {
  const record = { ...row.record }
  for (const name of names) delete record[name]
  return { ...row, record }
}
// The rows of bob's that readers get, or null if everything is hidden.
async function shown(owners, theirs) {
  const rows = table(owners)
  const found = notesOf(space, rows).get(bob)
  const list = found && (await listOf(space, found, rows))
  const visible = list && (await shownRows(space, list, table(theirs)))
  return visible ? [...visible.keys()].sort() : null
}
const hashes = [consent(), talk()]
  .map((row) => hashOf(salt, rowPath(row), row.cid))
  .sort(Buffer.compare)
const both = [consent(), talk()].map(rowPath).sort()

test('hashes and keys are those of the published example', () => {
  assert.deepEqual(
    hashes.map((h) => h.toString('hex')),
    ['2fc0e0d6eed61e0c61472581ec80930f', '7acccbb0eec52a19339a242c997c5e87'],
  )
  const { rkey, record } = part(hashes)
  assert.equal(record.hashes, 'L8Dg1u7WHgxhRyWB7ICTD3rMy7DuxSoZM5okLJl8Xoc')
  assert.equal(rkey, '169a4a9dab0184274e0255c9db30b753666a490488efa6dc8993e409151702a1')
  assert.equal(
    keyOf(bob),
    '4c5a8671ecdae2267928c76c08e90c65e52c1d0de77b0aba98ddc1bbee784de6',
  )
  // Whoever writes another reader checks it with the example in the documentation.
  const page = readFileSync(new URL('../docs/records.md', import.meta.url), 'utf8')
  const hex = hashes.map((h) => h.toString('hex'))
  for (const value of [salt, agreed, said, ...hex, record.hashes, rkey, bob, keyOf(bob)])
    assert.ok(page.includes('`' + value + '`'), value)
})

test('the draft Lexicons describe the records that readers accept', async () => {
  const drafts = [formerNote, formerList, agreement].map((id) => {
    const file = `../lexicons/${id.replaceAll('.', '/')}.json`
    const draft = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
    return lexiconDocumentSchema.parse(draft)
  })
  const schemas = await LexiconSchemaBuilder.buildAll(new LexiconIterableIndexer(drafts))
  const fits = (record) => schemas.get(record.$type + '#main').safeParse(record).success
  const one = part(hashes)
  const good = note([one], 2)
  const hidden = without(note([], 0, { shown: false }), 'salt', 'total', 'parts')
  // `asked` is in the same collection and says only that this account agreed once.
  const asked = without(consent(), 'terms')
  assert.deepEqual(await shown([one, good], [consent(), talk()]), both)
  assert.equal(notesOf(space, table([hidden])).get(bob).shown, false)
  for (const { record } of [one, good, hidden, consent(), asked])
    assert.ok(fits(record), JSON.stringify(record))
  const most = part(Array.from({ length: 30000 }, () => hashes[0]))
  assert.ok(fits(most.record))
  for (const { record } of [
    part([...Array.from({ length: 30000 }, () => hashes[0]), hashes[1]]),
    part([]),
    without(one, 'space'),
    note([], 2),
    note(Array(17).fill(one), 2),
    note([{ rkey: 'short' }], 2),
    note([one], 0),
    note([one], 2, { salt: salt.slice(2) }),
    note([one], 2, { person: 'bob' }),
    note([one], 2, { at: 'yesterday' }),
    note([one], 2, { shown: 'true' }),
    without(good, 'shown'),
    without(good, 'person'),
    without(good, 'at'),
    consent({ ...terms, terms: 0 }),
    consent({ ...terms, createdAt: 'yesterday' }),
    without(consent(), 'createdAt'),
    without(consent(), 'space'),
  ])
    assert.ok(!fits(record), JSON.stringify(record).slice(0, 300))
})

test('only what is on the list is shown, in one part or two', async () => {
  const one = part(hashes)
  const theirs = [
    consent(),
    talk(),
    // Changed, added with an old date, and the same content under another key.
    talk('one:r', said),
    talk('two:q', agreed),
  ]
  assert.deepEqual(await shown([one, note([one], 2)], theirs), both)
  const two = hashes.map((hash) => part([hash]))
  assert.deepEqual(await shown([...two, note(two, 2)], theirs), both)
  // The order of the hashes says nothing.
  const turned = part(hashes.toReversed())
  assert.deepEqual(await shown([turned, note([turned], 2)], theirs), both)
  // Edited: the same key with another content.
  assert.deepEqual(await shown([one, note([one], 2)], [consent(), talk('one:q', agreed)]), [
    rowPath(consent()),
  ])
  assert.deepEqual(await shown([one, note([one], 2)], [consent()]), [rowPath(consent())])
})

test('without a list that is right in every part, everything is hidden', async () => {
  const one = part(hashes)
  const [first, second] = hashes.map((hash) => part([hash]))
  const theirs = [consent(), talk()]
  const good = note([one], 2)
  const never = { ...one, rkey: 'a'.repeat(64) }
  const other = space.replace('lab', 'other')
  // Longer than whole hashes, and the last letter has bits that say nothing.
  const [odd, loose] = [
    { hashes: hashes[0].subarray(1).toString('base64url') },
    {
      hashes: hashes[0].toString('base64url').replace(/.$/, 'x'),
    },
  ]
  // Right in everything else, also with the salt or the number of parts that it names.
  const salted = (salt) => {
    const all = part(theirs.map((row) => hashOf(salt, rowPath(row), row.cid)))
    return [all, note([all], 2, { salt })]
  }
  const fill = (count) =>
    Array.from({ length: count }, (_, n) => hashOf(salt, 'k' + n, said))
  const spread = (count) => {
    const parts = [...hashes, ...fill(count - 2)].map((hash) => part([hash]))
    return [...parts, note(parts, count)]
  }
  const cases = {
    'no note': [one],
    'no part': [good],
    'one of two parts': [first, note([first, second], 2)],
    'a total of only the parts that are there': [second, note([first, second], 1)],
    'an unknown field of the note': [one, note([one], 2, { until: at })],
    'a note under another key': [one, { ...good, rkey: keyOf(bob + 'x') }],
    'a note for another Space': [one, note([one], 2, { space: other })],
    'a note of another type': [one, note([one], 2, { $type: formerList })],
    'another total': [one, note([one], 3)],
    'a smaller total': [one, note([one], 1)],
    'no whole total': [one, note([one], 2.5)],
    'a total as text': [one, note([one], '2')],
    'a salt that is too short': salted(salt.slice(2)),
    'a salt in capitals': salted(salt.toUpperCase()),
    'no person': [one, note([one], 2, { person: 'bob' })],
    'shown as text': [one, note([one], 2, { shown: 'true' })],
    'a time that is none': [one, note([one], 2, { at: 'yesterday' })],
    'the year 10000': [one, note([one], 2, { at: '+010000-01-01T00:00:00.000Z' })],
    'no parts': [one, note([], 2)],
    'the same part twice': [one, note([one, one], 4)],
    'parts that are no list': [one, note([one], 2, { parts: one.rkey })],
    '17 parts': spread(17),
    'a part with another content': [{ ...one, record: first.record }, note([one], 1)],
    'a part under another key': [never, note([never], 2)],
    'an unknown field of a part': [{ ...one, record: { ...one.record, more: 1 } }, good],
    'a part for another Space': [{ ...one, record: { ...one.record, space: other } }, good],
    'a part of another type': [
      { ...one, record: { ...one.record, $type: formerNote } },
      good,
    ],
    'no whole hashes': [part([], odd), note([part([], odd)], 1)],
    'an empty part': [part([]), note([part([])], 1)],
    'letters of the other alphabet': [
      part([], { hashes: one.record.hashes + '==' }),
      note([part([], { hashes: one.record.hashes + '==' })], 2),
    ],
    'loose bits': [part([], loose), note([part([], loose)], 1)],
    'nothing is shown': [
      without(note([one], 2, { shown: false }), 'salt', 'total', 'parts'),
    ],
    'nothing is shown, with parts': [one, note([one], 2, { shown: false })],
  }
  for (const owners of [[one, good], salted(salt), spread(16)])
    assert.deepEqual(await shown(owners, theirs), both)
  for (const [name, owners] of Object.entries(cases))
    assert.equal(await shown(owners, theirs), null, name)
  for (const name of Object.keys(good.record))
    assert.equal(await shown([one, without(good, name)], theirs), null, 'no ' + name)
  for (const name of Object.keys(one.record))
    assert.equal(await shown([without(one, name), good], theirs), null, 'part: ' + name)
})

test('a part that is too long hides everything', async () => {
  const long = (count) =>
    Array.from({ length: count }, (_, n) => hashOf(salt, 'k' + n, said))
  const full = [...hashes, ...long(29998)]
  const most = part(full)
  assert.deepEqual(await shown([most, note([most], 30000)], [consent(), talk()]), both)
  const more = part([...full, ...long(1)])
  assert.equal(await shown([more, note([more], 30001)], [consent(), talk()]), null)
})

test('a note says whom it is about, also if nothing is shown', () => {
  const hidden = without(note([], 1, { shown: false }), 'salt', 'total', 'parts')
  const [one] = hashes.map((hash) => part([hash]))
  const people = (row) => [...notesOf(space, table([row]))].map(([p, n]) => [p, n.shown])
  assert.deepEqual(people(hidden), [[bob, false]])
  // Its parts are missing, but it is a note.
  assert.deepEqual(people(note([one], 1)), [[bob, true]])
  assert.deepEqual(people(note([one], 1, { shown: 1 })), [])
  const nobody = { ...note([one], 1, { person: 'bob' }), rkey: keyOf('bob') }
  assert.deepEqual(people(nobody), [])
})

test('without the agreement, nothing is shown', async () => {
  const list = (...rows) => {
    const one = part(rows.map((row) => hashOf(salt, rowPath(row), row.cid)))
    return [one, note([one], rows.length)]
  }
  const say = (change) => consent({ ...terms, ...change })
  assert.deepEqual(await shown(list(consent(), talk()), [consent(), talk()]), both)
  const later = say({ terms: 2 })
  assert.deepEqual(await shown(list(later, talk()), [later, talk()]), both)
  const cases = {
    'taken back': [list(consent(), talk()), [talk()]],
    edited: [list(consent(), talk()), [consent(terms, said), talk()]],
    'given after the list': [list(talk()), [consent(), talk()]],
  }
  for (const [name, change] of Object.entries({
    'unknown field': { until: at },
    'no terms': { terms: undefined },
    'terms 0': { terms: 0 },
    'terms 1.5': { terms: 1.5 },
    'another Space': { space: space + '2' },
    'another type': { $type: message },
    'no time': { createdAt: 'yesterday' },
    'a time without milliseconds': { createdAt: '2026-12-28T12:00:00Z' },
    'a time with an offset': { createdAt: '2026-12-28T12:00:00.000+01:00' },
    'the year 10000': { createdAt: '+010000-01-01T00:00:00.000Z' },
  }))
    cases[name] = [list(say(change), talk()), [say(change), talk()]]
  for (const name of Object.keys(terms)) {
    const row = without(consent(), name)
    cases['no ' + name] = [list(row, talk()), [row, talk()]]
  }
  const elsewhere = { ...consent(), rkey: 'asked' }
  cases['under another key'] = [list(elsewhere, talk()), [elsewhere, talk()]]
  for (const [name, [owners, theirs]] of Object.entries(cases))
    assert.equal(await shown(owners, theirs), null, name)
})

// What this version writes, as the rows of the owner's repository.
const stored = (rows) => rows.map((row) => ({ ...row, cid: 'w' }))
test('what is written is what the published example has, and is read back', async () => {
  const theirs = [talk(), consent()]
  const [one, about, ...more] = await listRows(space, bob, table(theirs), { salt, at })
  assert.deepEqual(more, [])
  assert.equal(one.record.hashes, 'L8Dg1u7WHgxhRyWB7ICTD3rMy7DuxSoZM5okLJl8Xoc')
  assert.deepEqual([one, about], [part(hashes), note([part(hashes)], 2)].map(plain))
  assert.deepEqual(await shown(stored([one, about]), theirs), both)
  // What isn't on the list stays hidden, also if it is of a kind that nobody knows yet.
  const other = { ...talk('x'), collection: 'org.example.new' }
  assert.deepEqual(await shown(stored([one, about]), [...theirs, other]), both)
  const all = await listRows(space, bob, table([...theirs, other]))
  assert.equal((await shown(stored(all), [...theirs, other])).length, 3)
  // Each list has a salt of its own, so nobody can prepare for one.
  const [again, twice] = [all, await listRows(space, bob, table([...theirs, other]))].map(
    (rows) => rows.at(-1).record.salt,
  )
  assert.notEqual(again, twice)
  assert.match(again, /^[0-9a-f]{32}$/)
  const hides = hidingRow(space, bob, at)
  assert.deepEqual(hides.record, {
    ...{ $type: formerNote, space, person: bob, shown: false, at },
  })
  assert.equal(await shown(stored([one, hides]), theirs), null)
  assert.equal(notesOf(space, table(stored([hidingRow(space, bob)]))).get(bob).shown, false)
})
const plain = ({ collection, rkey, record }) => ({ collection, rkey, record })

test('a list has as many parts as it needs', async () => {
  for (const [count, sizes] of [
    [30000, [30000]],
    [30001, [30000, 1]],
    [50000, [30000, 20000]],
  ]) {
    const theirs = [consent()]
    while (theirs.length < count) theirs.push(talk('m' + theirs.length))
    const rows = await listRows(space, bob, table(theirs))
    const parts = rows.slice(0, -1)
    assert.deepEqual(
      parts.map(({ record }) => Buffer.from(record.hashes, 'base64url').length / 16),
      sizes,
    )
    // Each goes into a write of its own, and a server takes a million bytes in one.
    for (const { record } of rows) assert(recordBytes(record) < 700000)
    const whole = Buffer.concat(parts.map((p) => Buffer.from(p.record.hashes, 'base64url')))
    for (let i = 16; i < whole.length; i += 16)
      assert(whole.compare(whole, i, i + 16, i - 16, i) < 0)
    assert.equal((await shown(stored(rows), theirs)).length, count)
  }
})

test('only a valid agreement for this Space counts', () => {
  assert(agreedIn(space, table([consent()])))
  for (const rows of [
    [],
    [talk()],
    [consent({ ...terms, space: space + '2' })],
    [consent({ ...terms, terms: 0 })],
    [consent({ ...terms, more: true })],
    [{ ...consent(), rkey: 'asked' }],
  ])
    assert(!agreedIn(space, table(rows)))
})

test('a list leaves an eighth of what readers can load free', () => {
  const added = [{ collection: formerList, rkey: 'k', record: { text: 'x' } }]
  const held = (rows) => table(rows)
  const empty = (n) =>
    Array.from({ length: n }, (_, i) => ({ ...talk('m' + i), record: {}, bytes: 2 }))
  const most = (limits.records * 7) / 8
  assert(leavesRoom(held(empty(most - 1)), added))
  assert(!leavesRoom(held(empty(most)), added))
  // One that is replaced counts once.
  assert(leavesRoom(held([...empty(most - 1), { ...added[0], bytes: 9 }]), added))
  // All of it as JSON, and as the archive that one answer has to hold.
  const large = (bytes) => ({ ...talk('l'), record: { text: 'x'.repeat(bytes) } })
  const eighth = (answerLimit * 7) / 8
  assert(leavesRoom(held([large(eighth - 2000)]), added))
  assert(!leavesRoom(held([large(eighth)]), added))
  const wide = { ...talk('w'), record: { text: 'x' }, bytes: (limits.bytes * 7) / 8 }
  assert(!leavesRoom(held([wide]), added))
})
