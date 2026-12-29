// The owner took away somebody's write access and kept what they shared readable. Nobody can
// ask that account to correct it any more, so whoever reads something by it has to hear that,
// and also that the record itself is as good as before.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dispatch, exitCode, explain, statusOf } from '../src/dispatch.mjs'
import { keptWriters } from '../src/left-out.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { cidForLex } from '@atproto/lex-cbor'
import { identity, recordId } from '../src/model.mjs'
import { collectionsFor } from '../src/namespace.mjs'
import { collection, everything, issue, limitedSpace, mapping } from './limited.mjs'

const people = ['owner', 'bob', 'dan', 'eve'].map((name) => `did:web:${name}.example`)
const [owner, bob, dan, eve] = people
const space = 'at:space/' + owner + '/at.droidspace.project/lab'
const none = '0'.repeat(64)
const [, messageCollection, linkCollection] = collectionsFor(space)
const repository = 'https://example.org/lab'
const linear = 'at.droidspace.linear.issue'

const one =
  "1 account whose records are shown here can no longer share. It can't correct them any more, but others can."
const two =
  "2 accounts whose records are shown here can no longer share. They can't correct them any more, but others can."
const silent =
  "1 account that shared here no longer can, and what it shared can't be read now. So a later correction may be missing. Another try later can help."

// Bob decided which breaker to buy and shared an issue. Dan asked about a pump. The owner
// decided on a fan. `kept` is what the read says about whoever was removed.
async function lab(
  kept,
  { did = eve, change = {}, lenses, cwd = import.meta.dirname, commits = [] } = {},
) {
  const world = limitedSpace(space, owner, [bob, dan])
  world.members.push({ did: eve, read: true, write: false })
  const lens = await world.lens(owner, mapping())
  await world.install(await world.offer(lens, [everything]), everything.id)
  await world.record(bob, issue())
  const { at: thread, id: plans } = await world.say(owner, 'plan', { title: 'Night plans' })
  const say = async (repo, key, kind, text, more) =>
    (await world.say(repo, key, { thread, kind, text, ...more })).id
  const decision = await say(bob, 'one', 'decision', 'Replace the old breaker in May.')
  const question = await say(dan, 'two', 'question', 'Is the pump loud?')
  const fan = await say(owner, 'three', 'decision', 'Keep the fan.')
  // Git links to what Bob decided.
  const links = []
  for (const oid of commits) {
    const at = { space, repo: bob, collection: messageCollection, rkey: 'one' }
    const value = {
      ...{ $type: linkCollection, createdAt: '2026-01-02T00:00:00.000Z', thread },
      ...{ repository, oid, citations: [at] },
    }
    links.push({ repo: owner, collection: linkCollection, rkey: oid, value })
  }
  const read = async (schemas, discover = () => []) => {
    const found = await world.project.snapshotWithCollections(schemas, discover)
    const { records } = found.result.snapshot
    const extra = { gaps: [], ...(kept && { kept }), ...change }
    const snapshot = { space, records: [...records, ...links] }
    const revisions = new Map(found.result.revisions)
    for (const { value, ...at } of links)
      revisions.set(identity({ space, ...at }), (await cidForLex(value)).toString())
    return { ...found, result: { ...found.result, snapshot, revisions, ...extra } }
  }
  const project = {
    requireRoom() {},
    snapshotWithCollections: read,
    snapshot: async () => (await read([])).result,
    members: async () => world.members,
  }
  const account = { did, open: () => project }
  const role = did === owner ? 'owner' : did === eve ? 'reader' : 'writer'
  const session = { role, space, identifier: did, profile: 'test' }
  const run = (args, text) =>
    dispatch(args, account, session, {
      input: async () => text,
      lenses: async () => (lenses ? compileLenses(lenses) : []),
      stateDir: cwd,
      cwd,
    })
  return {
    run,
    plans,
    decision,
    question,
    fan,
    links: links.map((l) => recordId({ space, ...l })),
  }
}
const readable = (...accounts) => ({ accounts, unread: [] })

test('the notice has these words, and is not there without a reason', () => {
  const result = { kept: readable(bob, dan) }
  const by = (...repos) => ({ items: repos.map((repo) => ({ ref: { repo } })) })
  assert.deepEqual(keptWriters(result, by(bob, owner, bob)), {
    keptWriters: { total: 1, about: one, unread: 0, accounts: [bob] },
  })
  assert.deepEqual(keptWriters(result, by(dan, bob)).keptWriters, {
    ...{ total: 2, about: two, unread: 0, accounts: [bob, dan] },
  })
  assert.deepEqual(keptWriters(result, by(owner)), {})
  assert.deepEqual(keptWriters({}, by(bob)), {})
  assert.deepEqual(keptWriters(undefined, by(bob)), {})
  // Only their number, because nobody can tell what they shared.
  const gone = { kept: { accounts: [bob], unread: [dan] } }
  assert.deepEqual(keptWriters(gone, by(owner)), {
    keptWriters: { total: 0, about: silent, unread: 1 },
  })
  assert.deepEqual(keptWriters(gone, by(bob)).keptWriters, {
    ...{ total: 1, about: one + ' ' + silent, unread: 1, accounts: [bob] },
  })
  const more = keptWriters({ kept: { accounts: [], unread: [bob, dan] } }).keptWriters
  assert.equal(
    more.about,
    "2 accounts that shared here no longer can, and what they shared can't be read now. So a later correction may be missing. Another try later can help.",
  )
  // A long list can't crowd out the answer.
  const many = Array.from({ length: 30 }, (_, n) => 'did:web:w' + n)
  const cut = keptWriters({ kept: readable(...many) }, by(...many)).keptWriters
  assert.deepEqual([cut.total, cut.accounts.length], [30, 5])
})

test('whoever can share again is not counted', () => {
  const by = { items: [{ sharedBy: bob }, { sharedBy: dan }] }
  const kept = { accounts: [bob, dan], unread: [], writing: [bob] }
  assert.deepEqual(keptWriters({ kept }, by).keptWriters.accounts, [dan])
  assert.deepEqual(keptWriters({ kept: { ...kept, writing: [bob, dan] } }, by), {})
})

// Each command, and whose records its answer has.
async function commands({ run, decision, question, fan }) {
  const citing = async (words) => (await run(['search', words])).matches[0].citation
  const [breaker, keep] = [await citing('breaker May'), await citing('fan')]
  const [turbine] = (await run(['search', 'shortly', 'midnight'])).matches
  return {
    bob: [
      ['search', 'breaker', 'May'],
      ['evidence', 'breaker', 'May'],
      ['search', '--messages', 'breaker'],
      ['recall', 'breaker'],
      ['prior', 'breaker'],
      ['memory', decision],
      ['memory', decision, none],
      ['memory', turbine.id],
      ['memory', '--kind', 'issue'],
      ['open', decision],
      ['quote', breaker],
      ['quote', breaker, 'dsc1_' + none],
      ['read', decision],
    ],
    several: [
      ['memory'],
      ['memory', '--kind', 'decision'],
      ['conversation', decision],
      ['brief'],
      ['catchup'],
    ],
    others: [
      ['search', 'fan'],
      ['search', 'zeppelin'],
      ['memory', fan],
      ['quote', keep],
      ['read', question],
      // The conversation, not the message itself.
      ['related', decision],
      ['threads'],
      ['doctor'],
      ['slack', 'list'],
      ['memory', '--kind', 'question'],
    ],
  }
}
const first = ['matches', 'items', 'item', 'leads', 'conversations', 'decisions']
const places = (answer) => {
  const keys = Object.keys(answer)
  const at = keys.indexOf('keptWriters')
  return first.filter((name) => keys.includes(name) && keys.indexOf(name) < at)
}
test('every command names whoever can no longer share, only with something by them', async () => {
  const kept = await lab(readable(bob))
  const whole = await lab()
  const { bob: his, several, others } = await commands(kept)
  for (const args of [...his, ...several]) {
    const name = args.join(' ')
    const answer = await kept.run(args)
    const { keptWriters: told, ...rest } = answer
    assert.deepEqual(told, { total: 1, about: one, unread: 0, accounts: [bob] }, name)
    assert.equal(JSON.stringify(answer).match(/can no longer share/g).length, 1, name)
    assert.deepEqual(places(answer), [], name)
    // Nothing else in the answer changes.
    assert.equal(JSON.stringify(rest), JSON.stringify(await whole.run(args)), name)
  }
  for (const args of others) {
    const [with_, without] = [await kept.run(args), await whole.run(args)]
    assert.equal(JSON.stringify(with_), JSON.stringify(without), args.join(' '))
  }
})

test('every command says that somebody can’t be read, whatever it shows', async () => {
  const change = { excluded: [{ repo: dan, reason: 'unavailable' }], omitted: 0 }
  const kept = await lab({ accounts: [bob], unread: [dan] }, { change })
  const whole = await lab()
  const { bob: his, several, others } = await commands(kept)
  for (const args of [...his, ...several, ...others]) {
    const name = args.join(' ')
    const answer = await kept.run(args)
    const { keptWriters: told, ...rest } = answer
    const about = others.includes(args) ? silent : one + ' ' + silent
    assert.deepEqual([told?.about, told?.unread], [about, 1], name)
    assert.deepEqual(places(answer), [], name)
    // Nobody hears that everything by a writer is missing, or who it is. Only what was
    // certain is not any more.
    const less = JSON.stringify(rest)
      .replaceAll('"At least ', '"')
      .replace(' Part of the Space is left out of this read, so try them again later.', '')
      .replace(' Some can be missing, and keptWriters says why.', '')
      .replace('This read was incomplete, so what you look for may still be there. ', '')
    assert.equal(less, JSON.stringify(await whole.run(args)), name)
  }
})

test('a check of a draft and of a handoff', async () => {
  const kept = await lab(readable(bob))
  const [{ citation }] = (await kept.run(['search', 'breaker May'])).matches
  const draft = 'As decided [' + citation + '].'
  // It shows no record, only whether the words are right.
  assert.equal((await kept.run(['check-draft'], draft)).keptWriters, undefined)
  const gone = await lab({ accounts: [bob], unread: [dan] })
  const checked = await gone.run(['check-draft'], draft)
  assert.equal(checked.keptWriters.about, silent)
  assert.equal(statusOf(checked), statusOf(await kept.run(['check-draft'], draft)))
  const handoff = await kept.run(['handoff', 'check', kept.decision])
  assert.deepEqual(handoff.keptWriters.accounts, [bob])
  assert.equal((await kept.run(['handoff', 'check', kept.fan])).keptWriters, undefined)
  assert.equal((await gone.run(['handoff', 'check', gone.fan])).keptWriters.about, silent)
})

test('what is not found may be theirs, and another try can help', async () => {
  const gone = await lab({ accounts: [], unread: [dan] })
  const whole = await lab()
  for (const args of [
    ['memory', none],
    ['quote', 'dsc1_' + none],
    ['conversation', none],
    ['read', none],
    ['related', none],
  ]) {
    const why = async ({ run }) => run(args).then(assert.fail, (error) => error)
    const [error, plain] = [await why(gone), await why(whole)]
    assert.equal(explain(error).split(silent).length, 2, args[0])
    // It can't say "wrong type" for sure.
    const said = explain(error).replace(' ' + silent, '')
    assert.equal(said, explain(plain).replace(' or wrong type', ''), args[0])
    // An app must not take a record for withdrawn because of it.
    assert.deepEqual([exitCode(error), exitCode(plain)], [1, 2], args[0])
  }
})

test('kinds that only their mapping can read are named', async () => {
  const kept = { accounts: [], unread: [dan], unmapped: [linear, collection] }
  const why =
    " Records of 2 kinds, issues from Linear and org.example.tracker.issue, can't be read here either, whoever shared them, because the rules for reading them came from that account."
  const { run } = await lab(kept)
  for (const args of [['search', 'zeppelin'], ['memory'], ['brief'], ['doctor']]) {
    const { keptWriters: told } = await run(args)
    assert.deepEqual([told.about, told.unmapped], [silent + why, [linear, collection]])
  }
  // A local mapping reads them.
  const local = await lab({ ...kept, unmapped: [collection] }, { lenses: mapping() })
  for (const args of [['search', 'zeppelin'], ['brief']])
    assert.deepEqual((await local.run(args)).keptWriters, {
      ...{ total: 0, about: silent, unread: 1 },
    })
})

test('a preview says only what can’t be read, and lists for owners say no more', async () => {
  const { run } = await lab(readable(bob), { did: owner })
  const [{ citation }] = (await run(['search', 'breaker May'])).matches
  const text = 'Buy it in April ' + citation
  const preview = await run(['handoff', '--new', 'Next'], text)
  assert.equal(preview.preview, true)
  for (const answer of [
    preview,
    await run(['apps', 'list']),
    await run(['catalog', 'list']),
  ])
    assert.doesNotMatch(JSON.stringify(answer), /keptWriters/)
  const gone = await lab({ accounts: [bob], unread: [dan] }, { did: owner })
  const without = await gone.run(['handoff', '--new', 'Next'], text)
  assert.equal(without.keptWriters.about, silent)
  assert.equal(without.approval, preview.approval)
})

test('it stands beside a writer who is missing for now, and apart from them', async () => {
  const [fay, gus] = ['did:web:fay.example', 'did:web:gus.example']
  const excluded = [fay, gus].map((repo) => ({ repo, reason: 'unavailable' }))
  const change = { excluded, omitted: 1, unavailable: 2 }
  const { run } = await lab({ accounts: [bob], unread: [fay] }, { change })
  for (const args of [['search', 'breaker', 'May'], ['brief'], ['threads']]) {
    const answer = await run(args)
    assert.match(answer.incomplete.about, /^Everything by 1 writer is missing here/)
    assert(!JSON.stringify(answer).includes(fay), args[0])
    const keys = Object.keys(answer)
    assert.equal(keys.indexOf('keptWriters'), keys.indexOf('incomplete') + 1, args[0])
  }
})

test('why and archaeology say it once, for all commits', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'kept-'))
  t.after(() => rmSync(cwd, { recursive: true }))
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.org', ...args], {
      ...{ cwd, encoding: 'utf8' },
    }).trim()
  git('init', '-q')
  git('config', '--local', 'droidspace.repository', repository)
  const commits = ['one', 'two'].map((name) => {
    git('commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', name)
    return git('rev-parse', 'HEAD')
  })
  const world = await lab(readable(bob), { cwd, commits })
  const { history } = await world.run(['why', commits[1], '--space'])
  assert.deepEqual(history.keptWriters?.accounts, [bob])
  const whole = await lab(undefined, { cwd, commits })
  const plain = await whole.run(['why', commits[1], '--space'])
  const { keptWriters: told, ...rest } = history
  assert.deepEqual(rest, plain.history)
  const range = ['archaeology', 'range', commits.join('..')]
  const [all, before] = [await world.run(range), await whole.run(range)]
  const { keptWriters: once, ...others } = all
  assert.deepEqual([once?.accounts, once?.about], [[bob], one])
  assert.equal(JSON.stringify(others), JSON.stringify(before))
  // Whatever follows such a link.
  for (const [args, by] of [
    [['related', world.links[0]], [bob]],
    // Only the conversation and the links, which are by the owner.
    [['threads-for', repository, commits[0]]],
    [['commits', world.plans]],
  ]) {
    const { keptWriters: told, ...rest } = await world.run(args)
    assert.equal(JSON.stringify(rest), JSON.stringify(await whole.run(args)))
    assert.deepEqual(told?.accounts, by, args[0])
  }
})

test('a list of one kind says why it can lack some', async () => {
  const list = async (kept, change) => {
    const { run } = await lab(kept, { change })
    return (await run(['memory', '--kind', 'decision'])).showing
  }
  const unread = { accounts: [bob], unread: [dan] }
  const excluded = [{ repo: owner, reason: 'unavailable' }]
  assert.doesNotMatch(await list(readable(bob)), /missing/)
  assert.match(await list(unread), / Some can be missing, and keptWriters says why\. /)
  assert.match(
    await list(unread, { excluded, omitted: 1 }),
    / Some can be missing, and incomplete and keptWriters say why\. /,
  )
  const { run } = await lab(unread)
  const error = await run(['memory', '--kind', 'zeppelin']).then(assert.fail, (e) => e)
  assert.equal(explain(error).split(silent).length, 2)
  assert.equal(exitCode(error), 1)
})

test('an archive counts whoever is missing from it', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'kept-'))
  t.after(() => rmSync(cwd, { recursive: true }))
  chmodSync(cwd, 0o700)
  const save = async (kept, change) =>
    (await lab(kept, { cwd, change })).run(['archive', 'export', 'copy.json'])
  const whole = await save(readable(bob))
  assert.deepEqual([whole.omitted, whole.keptWriters], [0, undefined])
  const part = await save({ accounts: [bob], unread: [dan] })
  assert.deepEqual([part.omitted, part.keptWriters.about], [1, silent])
})

test('nothing inside a record counts as one of our own fields', () => {
  const kept = readable(bob)
  const inside = { sharedBy: bob, writer: bob, ref: { repo: bob }, repo: bob }
  const item = { ref: { repo: owner }, fields: inside, text: JSON.stringify(inside) }
  assert.deepEqual(keptWriters({ kept }, { items: [item], audience: [inside] }), {})
  assert.equal(keptWriters({ kept }, { items: [{ item: inside }] }).keptWriters.total, 1)
})
