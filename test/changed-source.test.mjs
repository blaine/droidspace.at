// A message that others cite can be withdrawn and shared again under the same key. What
// cited it stays readable, but never as if it had cited the words that are there now.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cidForLex } from '@atproto/lex'
import { archive } from '../src/archive.mjs'
import { bindProject } from '../src/client.mjs'
import { dispatch, exitCode, explain } from '../src/dispatch.mjs'
import { identity, recordId, reconstruct } from '../src/model.mjs'
import { cameLater } from '../src/recall.mjs'
import { collections, readProject } from '../src/wire.mjs'
import { withProject } from './trail-network.mjs'

const [threads, messages, gitLinks] = collections
const repo = 'did:web:alice.example.org'
const other = 'did:web:bob.example.org'
const space = 'at:space/' + repo + '/at.droidspace.project/demo'
const at = (rkey, collection = messages) => ({ space, repo, collection, rkey })
const id = (...place) => recordId(at(...place))
const day = (n) => `2026-01-0${n}T00:00:00.000Z`
const thread = at('t', threads)
const cidOf = async (value) => (await cidForLex(value)).toString()
const says = (n, kind, text, more = {}) => ({
  ...{ $type: messages, thread, createdAt: day(n), kind, text },
  speaker: kind === 'question' ? 'user' : 'assistant',
  ...more,
})
const title = { $type: threads, title: 'Garden', createdAt: day(1) }
const before = says(1, 'question', 'Which hose?')
const now = says(5, 'question', 'Which pump?')
const pin = async (rkey, value) => ({ ...at(rkey), cid: await cidOf(value) })

// Records as the reader gets them, each with the hash of its own content.
const stored = (rows) =>
  Promise.all(
    Object.entries(rows).map(async ([rkey, value]) => ({
      ...{ repo, collection: value.$type, rkey, valid: true, record: value },
      cid: await cidForLex(value),
    })),
  )
const read = async (rows) => {
  const items = await stored(rows)
  return readProject({ authorize: async () => {}, uri: space, allRecords: () => items })
}
async function open(rows) {
  const members = [repo, other].map((did) => ({ did, read: true, write: true }))
  const project = {
    snapshot: () => read(rows),
    members: async () => members,
    snapshotWithCollections: async () => ({
      ...{ result: await read(rows), additional: [], invalid: 0, members },
    }),
  }
  const account = { did: repo, open: () => project }
  const session = { role: 'reader', space, identifier: repo, profile: 'test' }
  const run = (...args) => dispatch(args, account, session, { lenses: async () => [] })
  return { account, run }
}
async function garden(more = {}) {
  const cited = await pin('q', before)
  return {
    ...{ t: title, q: now },
    a: says(2, 'answer', 'The green one.', { replyTo: cited }),
    d: says(3, 'decision', 'We take the green hose.', { citations: [cited] }),
    g: {
      ...{ $type: gitLinks, thread, createdAt: day(4), citations: [cited] },
      ...{ repository: 'https://example.org/garden', oid: 'a'.repeat(40) },
    },
    ...more,
  }
}
const edges = ({ relations }) => relations.filter((e) => e.kind !== 'thread')

test('a decision stays, and its changed source is never shown as cited', async () => {
  const { run } = await open(await garden())
  const gone = { status: 'unavailable-or-changed', changed: true, thereNow: id('q') }
  for (const [rkey, kind] of [
    ['d', 'cites'],
    ['a', 'replyTo'],
  ]) {
    const opened = await run('memory', id(rkey))
    assert.deepEqual(edges(opened.item), [{ kind, ...gone }])
    assert.doesNotMatch(JSON.stringify(opened), /Which pump/)
  }
  assert.deepEqual(edges((await run('memory', id('g', gitLinks))).item), [
    { kind: 'cites', ...gone },
  ])
  const { item } = await run('read', id('d'))
  assert.deepEqual([item.citationIds, item.incomplete], [[null], true])
  assert.deepEqual(item.changedSources, [
    { kind: 'cites', changed: true, thereNow: id('q') },
  ])
  assert.equal((await run('read', id('a'))).item.replyToId, null)
  assert(!('changedSources' in (await run('read', id('q'))).item))
  // Nothing is left out, and nothing says that the decision itself changed.
  const { omitted, incompleteRecords } = await run('brief')
  assert.deepEqual([omitted, incompleteRecords], [undefined, 3])
})
test('a list says that a source changed, but not what is there now', async () => {
  const { run } = await open(await garden())
  const { matches } = await run('search', 'green hose')
  assert.equal(matches[0].id, id('d'))
  assert.deepEqual(edges(matches[0]), [
    { kind: 'cites', status: 'unavailable-or-changed', changed: true },
  ])
  assert.doesNotMatch(JSON.stringify(matches), /thereNow|Which pump/)
})
test('a message that is there now has nothing from what cited the earlier one', async () => {
  const rows = await garden()
  const { run } = await open(rows)
  const { item } = await run('memory', id('q'))
  assert.deepEqual([item.gitLinkIds, item.followups], [[], undefined])
  // An answer to the earlier question doesn't close this one.
  const { unresolvedQuestions, citations } = await run('brief')
  assert.deepEqual(
    unresolvedQuestions.items.map((q) => q.id),
    [id('q')],
  )
  assert.equal(citations.total, 0)
  assert.equal((await run('catchup')).unansweredQuestions.total, 1)
  assert.deepEqual(
    (await run('related', id('q'))).items.map((r) => r.kind),
    ['thread'],
  )
  const { snapshot } = await read(rows)
  const { mentions } = cameLater(snapshot.records, [at('q')], (place) =>
    identity({ space, ...place }),
  )
  assert.deepEqual(mentions, [])
  // The answer stands at its own time, not under the question.
  const { items } = await run('conversation', id('t', threads))
  assert.deepEqual(
    items.map((m) => [m.id, m.replyToId]),
    [
      [id('a'), undefined],
      [id('d'), undefined],
      [id('g', gitLinks), undefined],
      [id('q'), undefined],
    ],
  )
})
test('an unchanged source beside a changed one stays linked', async () => {
  const good = says(1, 'observation', 'The tap leaks.')
  const both = [await pin('q', before), await pin('o', good)]
  const d = says(3, 'decision', 'Fix the tap.', { citations: both })
  const { run } = await open(await garden({ o: good, d }))
  assert.deepEqual(
    edges((await run('memory', id('d'))).item).map((e) => [e.status, e.id]),
    [
      ['unavailable-or-changed', undefined],
      ['linked', id('o')],
    ],
  )
  assert.deepEqual((await run('read', id('d'))).item.citationIds, [null, id('o')])
})
test('a changed source that is itself left out has nothing to open', async () => {
  const items = await garden({ q: { ...now, thread: undefined } })
  delete items.q.thread
  const { run } = await open(items)
  assert.deepEqual(edges((await run('memory', id('d'))).item), [
    { kind: 'cites', status: 'unavailable-or-changed', changed: true },
  ])
  assert.deepEqual((await run('read', id('d'))).item.changedSources, [
    { kind: 'cites', changed: true },
  ])
})
test('a withdrawn source is not called changed', async () => {
  const { q, ...rest } = await garden()
  const { run } = await open(rest)
  const status = 'unavailable-or-changed'
  assert.deepEqual(edges((await run('memory', id('d'))).item), [{ kind: 'cites', status }])
  assert(!('changedSources' in (await run('read', id('d'))).item))
})
test('only the exact words are quoted, and a handoff check refuses', async () => {
  const { run } = await open(await garden())
  const { item } = await run('memory', id('d'))
  const [{ citation }] = item.passages
  assert.equal((await run('quote', citation)).passage.text, 'We take the green hose.')
  const { run: earlier } = await open({ t: title, q: before })
  const old = (await earlier('memory', id('q'))).item.passages[0].citation
  await assert.rejects(run('quote', old), /Citation unavailable/)
  for (const rkey of ['d', 'a']) {
    const error = await run('handoff', 'check', id(rkey)).catch((e) => e)
    assert.equal(exitCode(error), 2)
    assert.match(explain(error), /names a version of a message that isn't here/)
  }
  // What cites the decision is unharmed, because the decision is the same.
  const h = says(6, 'observation', 'See ' + citation)
  const { run: later } = await open(await garden({ h }))
  const { evidence } = await later('handoff', 'check', id('h'))
  assert.deepEqual(
    evidence.map((e) => e.status),
    ['verified'],
  )
})
test('an archive leaves these records out and counts them', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'changed-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  chmodSync(cwd, 0o700)
  const { account } = await open(await garden())
  const run = (...args) => archive(args, account, { space, identifier: repo }, { cwd })
  const { approval, records, omitted } = await run('export', 'a.json')
  assert.deepEqual([records, omitted], [2, 3])
  await run('export', 'a.json', '--approve', approval)
  const verified = await run('verify', 'a.json')
  assert.deepEqual([verified.records, verified.omitted, verified.gaps], [2, 3, 0])
  const { snapshot } = await run('reconstruct', 'a.json')
  assert.doesNotMatch(JSON.stringify(snapshot), /green/)
})
test('two messages that answer each other after a change stop nobody', async () => {
  const first = says(1, 'question', 'First')
  const reply = says(2, 'answer', 'Reply', { replyTo: await pin('c1', first) })
  const again = says(3, 'question', 'Again', { replyTo: await pin('c2', reply) })
  const { run } = await open(await garden({ c1: again, c2: reply }))
  const { items } = await run('conversation', id('t', threads))
  assert.equal(items.length, 6)
  assert.deepEqual(
    edges((await run('memory', id('c1'))).item).map((e) => [e.status, e.id]),
    [['linked', id('c2')]],
  )
  assert.equal(edges((await run('memory', id('c2'))).item)[0].changed, true)
})
// A reply names the hash of what it answers. Two real hashes can't name each other, so
// whoever writes to their own repository can only claim it.
test('nobody can stop a read with replies in a circle', async () => {
  const claim = async (rkey, to, value) =>
    says(2, 'answer', rkey, { replyTo: { ...at(to), cid: await cidOf(value) } })
  const bare = (text) => says(2, 'answer', text)
  const one = await claim('x', 'y', bare('y'))
  const circles = [
    { x: await claim('x', 'x', bare('x')) },
    { x: one, y: await claim('y', 'x', one) },
    { x: one, y: await claim('y', 'x', bare('x')) },
    {
      x: one,
      y: await claim('y', 'z', bare('z')),
      z: await claim('z', 'x', one),
    },
  ]
  for (const circle of circles) {
    const rows = { t: title, q: now, ...circle }
    const { snapshot, excluded } = await read(rows)
    assert.equal(snapshot.records.length, Object.keys(rows).length)
    assert.equal(excluded, undefined)
    // Every later step reads the view again.
    assert.equal(reconstruct(snapshot).records.length, snapshot.records.length)
  }
})
test('no record can take the place of a cut link', async () => {
  const rows = await garden()
  const { snapshot } = await read(rows)
  const [{ rkey }] = snapshot.records.find((r) => r.rkey === 'd').value.citations
  assert.notEqual(rkey, 'q')
  const { snapshot: tried, excluded } = await read({ ...rows, [rkey]: now })
  assert(!tried.records.some((r) => r.rkey === rkey))
  assert.deepEqual(
    excluded.map((r) => [r.rkey, r.reason]),
    [[rkey, 'invalid']],
  )
  // Nor can a writer name such a place.
  const { citations, ...rest } = rows.d
  const named = { ...rest, citations: [{ ...citations[0], rkey }] }
  const result = await read({ ...rows, d: named })
  assert.deepEqual(
    result.excluded?.map((r) => r.rkey),
    ['d'],
  )
})
test('an exchange whose prompt was shared again is not taken for complete', async () => {
  const prompt = says(1, 'exchange', 'Which hose?', { speaker: 'user' })
  const replyTo = await pin('t:1:q', prompt)
  const reply = says(1, 'exchange', 'The green one.', { replyTo })
  const rows = { t: title, 't:1:q': { ...prompt, createdAt: day(5) }, 't:1:r': reply }
  const project = { snapshot: () => read(rows), publish: () => assert.fail('no write') }
  const bound = bindProject({ did: repo, open: () => project }, space)
  const draft = { threadKey: 't', turnKey: 't:1', title: 'Garden' }
  const same = { ...draft, prompt: prompt.text, reply: reply.text }
  await assert.rejects(
    bound.append(same, () => true),
    /Nothing was shared/,
  )
})

test('withdrawn and shared again, on a server', { timeout: 480000 }, async () => {
  await withProject(async ({ space, people, signIn, settle }) => {
    const as = async (role) => {
      const account = await signIn(people.bob, role)
      const session = { role, space, identifier: account.did, profile: 'test' }
      return (args, text) =>
        dispatch(args, account, session, {
          input: async () => (typeof text === 'object' ? JSON.stringify(text) : text),
          lenses: async () => [],
        })
    }
    const run = await as('writer')
    const remove = await as('withdraw:' + messages)
    const approve = async (args, text, call = run) => {
      const { approval } = await call(args, text)
      const done = await call([...args, '--approve', approval], text)
      await settle()
      return done
    }
    const said = (prompt) => ({ title: 'Garden', prompt, reply: 'The green one.' })
    await approve(['share', 'plan', 'one'], said('Which hose?'))
    const [reply] = (await run(['search', 'The green one.'])).matches
    const [{ id: cited, citation }] = (await run(['search', 'Which hose?'])).matches
    const { id: decision } = await approve(
      ['decision', '--new', 'Hoses'],
      'We take the green hose. ' + citation,
    )
    assert.deepEqual((await run(['read', decision])).item.citationIds, [cited])
    for (const id of [reply.id, cited]) await approve(['withdraw', id], undefined, remove)
    await approve(['share', 'plan', 'one'], said('Which hose?'))
    const { item } = await run(['memory', decision])
    assert.deepEqual(edges(item), [
      {
        ...{ kind: 'cites', status: 'unavailable-or-changed' },
        ...{ changed: true, thereNow: cited },
      },
    ])
    assert.equal((await run(['brief'])).omitted, undefined)
    await assert.rejects(run(['quote', citation]), /Citation unavailable/)
    await assert.rejects(run(['handoff', 'check', decision]), /can't be checked/)
  })
})
