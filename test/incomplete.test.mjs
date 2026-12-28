// A read can lack everything by a writer whose server doesn't answer. Then nothing that
// it doesn't find is known to be missing, and every answer has to say so, and why.
import test from 'node:test'
import assert from 'node:assert/strict'
import { command } from '../src/commands.mjs'
import { dispatch, exitCode, explain, statusOf } from '../src/dispatch.mjs'
import { failed } from '../src/agent-text.mjs'
import { incomplete } from '../src/left-out.mjs'
import { filesFirst } from '../src/recall.mjs'
import { collections } from '../src/wire.mjs'
import { memory } from '../src/memory.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { notionCollection } from '../src/namespace.mjs'
import { cidForLex } from '@atproto/lex-cbor'
import { createHash } from 'node:crypto'
import {
  collection,
  conversation,
  everything,
  issue,
  limitedSpace,
  mapping,
} from './limited.mjs'

const owner = 'did:web:owner.example'
const bob = 'did:web:bob.example'
const carol = 'did:web:carol.example'
const space = 'at:space/' + owner + '/at.droidspace.project/lab'
const busy = { repo: carol, reason: 'too-many-requests', retryAfter: 200 }
const down = { repo: carol, reason: 'unavailable' }
const huge = { repo: carol, reason: 'too-large' }
const bad = { repo: bob, collection: collections[1], rkey: 'bad', reason: 'invalid' }
const none = '0'.repeat(64)
const about = (...excluded) => incomplete({ excluded }).incomplete.about

// A Space with an issue by Bob and a conversation by the owner. `excluded` is what the
// read left out.
async function lab(excluded = []) {
  const world = limitedSpace(space, owner, [bob, carol])
  const lens = await world.lens(bob, mapping())
  await world.install(await world.offer(lens, [everything]), everything.id)
  await world.record(bob, issue())
  const { at: thread } = await world.say(owner, 'plan', { title: 'Night plans' })
  const said = { thread, kind: 'decision', text: 'Replace the old breaker.' }
  const { id } = await world.say(owner, 'one', said)
  const { snapshotWithCollections } = world.project
  const left = excluded.length && { omitted: excluded.length, excluded }
  const lost = excluded.filter((row) => !row.collection).length
  const read = async (schemas, discover = () => []) => {
    const found = await snapshotWithCollections(schemas, discover)
    const extra = { gaps: [], ...left, ...(lost && { unavailable: lost }) }
    return { ...found, result: { ...found.result, ...extra } }
  }
  const project = {
    requireRoom() {},
    snapshotWithCollections: read,
    snapshot: async () => (await read([])).result,
    members: async () => world.members,
  }
  const account = { did: owner, open: () => project }
  const session = { role: 'owner', space, identifier: owner, profile: 'test' }
  const run = (args, text) =>
    dispatch(args, account, session, {
      input: async () => text,
      lenses: async () => [],
      cwd: import.meta.dirname,
    })
  return { run, id, account, session, world, lens }
}
const outcome = (promise) =>
  promise.then(
    () => assert.fail('expected a failure'),
    (e) => [exitCode(e), explain(e), e],
  )

test('the reason is the limit, the time is the longest that a server gave', () => {
  assert.match(about(busy), /1 writer .*too many requests.*about 4 minutes/)
  const longer = { ...busy, repo: bob, retryAfter: 4000 }
  assert.match(about(busy, longer), /2 writers.*about 60 minutes/)
  // One writer's server must not send everyone away for a day.
  const day = { ...busy, retryAfter: 86400 }
  const { incomplete: told } = incomplete({ excluded: [day] })
  assert.match(told.about, /about 60 minutes/)
  assert.equal(told.writers[0].retryAfter, 86400)
  // The reader's own records are worth the whole wait, but nobody else's are.
  const own = { ...busy, repo: owner, retryAfter: 30 }
  const wait = (...excluded) => incomplete({ excluded, ownLimit: owner }).incomplete.about
  assert.match(wait(own, day), /about 60 minutes/)
  assert.match(wait({ ...own, retryAfter: 86400 }, busy), /about 24 hours/)
  assert.match(about({ ...busy, retryAfter: undefined }), /In a few minutes/)
  assert.match(about(down), /1 writer .*cannot be read now.*later/)
  assert.doesNotMatch(about(down), /too many requests/)
  // Waiting doesn't make it smaller.
  assert.match(about(huge), /size limit/)
  assert.doesNotMatch(about(huge), /later|Wait/)
  const both = about(down, { ...busy, repo: bob })
  assert.match(both, /too many requests.*cannot be read now/)
})

test('it names up to five writers, and no single records', () => {
  assert.deepEqual(incomplete({ excluded: [busy, bad] }).incomplete.writers, [busy])
  for (const view of [{ excluded: [bad] }, { excluded: [] }, {}, undefined])
    assert.deepEqual(incomplete(view), {})
  const many = Array.from({ length: 23 }, (_, n) => ({ ...busy, repo: 'did:web:w' + n }))
  const { writers, total } = incomplete({ excluded: many }).incomplete
  assert.deepEqual([writers.length, total], [5, 23])
})

test('a search without a match says that the read was incomplete', async () => {
  const { run } = await lab([busy])
  for (const [words, result] of [
    ['zeppelin', 'none'],
    ['zeppelin breaker trips quietly', 'partial'],
  ]) {
    const found = await run(['search', words])
    assert.deepEqual([found.outcome, found.total], [result, 0])
    assert.match(found.note, /^This read was incomplete/, words)
    assert.equal(found.note.includes(filesFirst), result === 'partial')
    assert.match(found.incomplete.about, /too many requests.*about 4 minutes/)
    // Before the lists, because a display can cut the rest.
    const names = Object.keys(found)
    assert(names.indexOf('incomplete') < names.indexOf('matches'))
    assert(names.indexOf('incomplete') <= 1)
  }
  // With a match there may be more, so the reason stays, and the note doesn't repeat it.
  const found = await run(['search', 'breaker'])
  assert.equal(found.outcome, 'match')
  assert.deepEqual(found.incomplete.writers, [busy])
  assert.equal(found.note, filesFirst)
  for (const args of [
    ['recall', 'zeppelin'],
    ['search', '--messages', 'zeppelin'],
    ['prior', 'zeppelin'],
  ]) {
    const found = await run(args)
    assert.match(found.note, /^This read was incomplete/, args[0])
    assert.match(found.incomplete.about, /too many requests/)
  }
})

test('the best result still fits in what a display shows of a long answer', async () => {
  const many = Array.from({ length: 30 }, (_, n) => ({
    ...{ ...busy, repo: 'did:plc:' + String(n).padStart(24, 'a') },
  }))
  const { run } = await lab(many)
  const found = await run(['search', 'breaker'])
  const start = JSON.stringify(found).slice(0, 2000)
  assert(start.includes(found.matches[0].citation) && start.includes(found.showing))
})

test('a complete read says nothing of the kind, and nor does a bad record', async () => {
  for (const excluded of [[], [bad]]) {
    const { run } = await lab(excluded)
    const found = await run(['search', 'zeppelin'])
    assert.equal(found.outcome, 'none')
    assert.equal(found.omitted, excluded.length)
    assert.doesNotMatch(JSON.stringify(found), /incomplete/)
  }
})

test('every other answer names the reason too', async () => {
  const { run, id } = await lab([busy])
  const { matches } = await run(['search', 'breaker'])
  const [{ citation }] = matches
  const commands = [
    ['memory'],
    ['memory', id],
    ['memory', id, none],
    ['quote', citation],
    ['conversation', id],
    ['related', id],
    ['brief'],
    ['catchup'],
    ['read', id],
    ['threads'],
    ['doctor'],
    ['slack', 'list'],
    ['catalog', 'list'],
    ['apps', 'list'],
  ]
  for (const args of commands) {
    const { incomplete } = await run(args)
    assert.deepEqual(incomplete?.writers, [busy], args.join(' '))
  }
  const whole = await lab()
  for (const args of commands)
    assert.equal((await whole.run(args)).incomplete, undefined, args.join(' '))
})

// A model took “Wait 4 minutes, then repeat this” as an order. It set a timer, and its
// answer said only that.
test('an answer that lacks a writer says to go on first, and then when there is more', async () => {
  const { run } = await lab([busy])
  const { incomplete: told } = await run(['search', 'Night plans'])
  assert.equal(
    told.about,
    'Everything by 1 writer is missing here, because a server got too many requests and answers no more for now. Answer now with what is here, and say what may be missing. In about 4 minutes, the same request can show more.',
  )
  // Nothing is here, or what is here may not be enough to share it.
  for (const args of [
    ['quote', 'dsc1_' + none],
    ['handoff', '--new', 'Next'],
  ]) {
    const [, said, error] = await outcome(run(args, 'See dsc1_' + none))
    assert.match(said, /In about 4 minutes, the same request can show more\./, args[0])
    assert.doesNotMatch(said, /Answer now|Wait/, args[0])
    if (args[0] === 'quote')
      assert.match(failed('quote', error), /Answer now with what you have, and say what/)
  }
  // Waiting doesn't help here.
  const { incomplete: large } = incomplete({ excluded: [huge] })
  assert.doesNotMatch(large.about, /Answer now|minutes/)
})

test('what is not found says why it may be there, and stays open to a repeat', async () => {
  const gone = 'dsc1_' + none
  const { run, id } = await lab([busy])
  for (const args of [
    ['memory', none],
    ['memory', none, 'f'.repeat(64)],
    ['memory', '--after', none],
    ['quote', gone],
    ['conversation', none],
    ['read', none],
    ['related', none],
  ]) {
    const [code, said] = await outcome(run(args))
    // Not 5. An app ends its run then, and would wait for a server it doesn't need.
    assert.equal(code, 1, args.join(' '))
    assert.match(said, /too many requests.*about 4 minutes/, args.join(' '))
  }
  // An agent hears it once, and not in two ways.
  const [, , error] = await outcome(run(['quote', gone]))
  const told = failed('quote', error)
  assert.match(told, /too many requests.*about 4 minutes/)
  assert.doesNotMatch(told, /Part of the Space is left out/)
  const some = await run(['memory', id, none])
  assert.match(some.missing.about, /later/)

  const draft = await run(['check-draft'], 'As decided [' + gone + '].')
  assert.deepEqual(draft.incomplete.writers, [busy])
  assert.equal(statusOf(draft), 1)
  const [code, said] = await outcome(run(['handoff', '--new', 'Next'], 'See ' + gone))
  assert.equal(code, 1)
  assert.match(said, /too many requests.*about 4 minutes/)
})

test('a page of a search that is gone for now is no mistake in the request', async () => {
  const { run } = await lab([busy])
  const args = ['search', 'breaker', '--after', 'dsc1_' + none]
  const [code, said, error] = await outcome(run(args))
  assert.equal(code, 1)
  assert.match(said, /too many requests/)
  const told = failed('search', error, true)
  assert.match(
    told,
    /^Everything by 1 writer.*about 4 minutes.*Otherwise: That result is not in this/,
  )
  const whole = await lab()
  const [final, , mistake] = await outcome(whole.run(args))
  assert.equal(final, 2)
  assert.match(failed('search', mistake, true), /^Fix the request\. That result/)
})

test('records that need a missing mapping are named, unless a local one reads them', async () => {
  const { account } = await lab([busy])
  const project = account.open()
  const { snapshotWithCollections } = project
  project.snapshotWithCollections = async (...args) => {
    const read = await snapshotWithCollections(...args)
    return { ...read, result: { ...read.result, unmapped: [collection] } }
  }
  const { incomplete: lacking } = await memory(project, space, [])
  assert.deepEqual(lacking.unmapped, [collection])
  assert.match(lacking.about, /rules for reading/)
  const local = await memory(project, space, compileLenses(mapping()))
  assert.equal(local.incomplete.unmapped, undefined)
  assert.doesNotMatch(local.incomplete.about, /rules for reading/)
})

test('a Notion passage that an incomplete read lacks may still be there', async () => {
  const [page, block, other] = ['1', '2', '3'].map((n) =>
    '00000000-0000-4000-8000-00000000000n'.replace('n', n),
  )
  const args = ['notion', 'quote', none, block]
  const partly = await lab([busy])
  const [code, said, error] = await outcome(partly.run(args))
  assert.equal(code, 1)
  assert.match(said, /too many requests.*about 4 minutes.*Otherwise: No quoted text/)
  const told = failed('notion_quote', error)
  assert.match(told, /too many requests.*about 4 minutes/)
  assert.doesNotMatch(told, /Part of the Space is left out/)
  assert.equal((await outcome((await lab()).run(args)))[0], 2)

  // One that is there says what else the read lacks. Its blocks are all known.
  const { snapshot, revisions } = await partly.account.open().snapshot()
  const { value, ...row } = snapshot.records.find((r) => r.rkey === 'one')
  const target = { space, ...row, cid: [...revisions.values()][1] }
  const editedAt = '2026-01-01T00:00:00.000Z'
  const text = { id: block, parentId: page, type: 'paragraph', editedAt }
  const blocks = [{ ...text, spans: ['Relay three is loose.'] }]
  const capture = { version: '2026-12-01', editedAt, title: 'Relays', blocks }
  const record = { $type: notionCollection, pageId: page, target, capture }
  const cid = (await cidForLex(record)).toString()
  const rkey = createHash('sha256').update(JSON.stringify(cid)).digest('hex')
  const ref = { space, repo: bob, collection: notionCollection, rkey, cid }
  partly.world.rows.push({ ref, value: record })
  const { items } = await partly.run(['notion', 'list'])
  const quoted = await partly.run(['notion', 'quote', items[0].id, block])
  assert.equal(quoted.formerWriters, undefined)
  const { open } = partly.account
  partly.account.open = () => ({
    ...open(),
    snapshotWithCollections: async (...args) => {
      const read = await open().snapshotWithCollections(...args)
      return { ...read, result: { ...read.result, former: { total: 1 } } }
    },
  })
  const later = await partly.run(['notion', 'quote', items[0].id, block])
  assert.equal(later.formerWriters.total, 1)
  assert.equal(quoted.passage.text, 'Relay three is loose.')
  assert.deepEqual(quoted.incomplete.writers, [busy])
  assert.equal((await outcome(partly.run(['notion', 'quote', items[0].id, other])))[0], 2)
})

test('an install that a limit keeps from being compared was not changed', async () => {
  const whole = await lab()
  const { world, lens, account } = whole
  await world.record(carol, issue({ id: 'ISSUE-8', url: 'https://tracker.example.org/8' }))
  const { ref } = await world.offer(lens, [conversation])
  const args = ['apps', 'install', bob, ref.rkey, conversation.id]
  const manager = { ...whole.session, role: 'manager' }
  const run = (more = []) => dispatch([...args, ...more], account, manager, {})
  const { approval, existing } = await run()
  assert.deepEqual(existing.covered.writers.map((w) => w.did ?? w).sort(), [bob, carol])

  const project = account.open()
  const { snapshotWithCollections } = project
  const without = (repo) => (rows) => rows.filter((row) => row.ref.repo !== repo)
  const limited = (excluded) => async (schemas, discover) => {
    const select = (names) => without(excluded.repo)(world.select(names))
    const read = await snapshotWithCollections(schemas, () => discover(select))
    const extra = { omitted: 1, excluded: [excluded] }
    return { ...read, result: { ...read.result, ...extra } }
  }
  project.snapshotWithCollections = limited(busy)
  const [code, said] = await outcome(run(['--approve', approval]))
  assert.equal(code, 1)
  assert.match(said, /incomplete.*too many requests.*about 4 minutes/)
  assert.doesNotMatch(said, /changed/)
  // A writer can stay away for good.
  assert.match(said, /without --approve.*new preview/)
  // A bad record is no reason to wait, and nor is anything after a complete read.
  project.snapshotWithCollections = limited(bad)
  const [stale, changed] = await outcome(run(['--approve', none]))
  assert.equal(stale, 2)
  assert.match(changed, /changed/)
})

test('a review names the reason, and its approval does not depend on it', async () => {
  const text = 'Look at the relay.'
  const share = async (excluded) => {
    const { run, id } = await lab(excluded)
    const { matches } = await run(['search', 'Night plans'])
    return run(['decision', matches[0].id, id], text)
  }
  const [partly, whole] = [await share([busy]), await share([])]
  assert.deepEqual(partly.incomplete.writers, [busy])
  assert.equal(whole.incomplete, undefined)
  assert.equal(partly.approval, whole.approval)
})

test('a write that needs a hidden writer says when to repeat it', async () => {
  const { account, session } = await lab([busy])
  const enable = ['enable', carol, none]
  const role = 'curator'
  const run = dispatch(['catalog', ...enable], account, { ...session, role }, {})
  const [code, said] = await outcome(run)
  assert.equal(code, 1)
  assert.match(said, /needs a record by did:web:carol.*too many requests.*about 4 minutes/)
  // Nothing but this writer's records will do, so this is the time that counts.
  const long = await lab([{ ...busy, retryAfter: 86400 }])
  const again = dispatch(['catalog', ...enable], long.account, { ...session, role }, {})
  assert.match((await outcome(again))[1], /about 24 hours/)
})
