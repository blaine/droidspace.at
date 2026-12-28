// If somebody who shared here loses write access, their records are gone for everyone.
// An older record of somebody else then looks undisputed, so every answer has to say so.
import test from 'node:test'
import assert from 'node:assert/strict'
import { dispatch, exitCode, explain, statusOf } from '../src/dispatch.mjs'
import { formerWriters } from '../src/left-out.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { dependingOn } from '../src/apps.mjs'
import { memoryAndState } from '../src/memory.mjs'
import { collection, everything, issue, limitedSpace, mapping } from './limited.mjs'

const owner = 'did:web:owner.example'
const bob = 'did:web:bob.example'
const dan = 'did:web:dan.example'
const space = 'at:space/' + owner + '/at.droidspace.project/lab'
const none = '0'.repeat(64)

// An issue by Bob and a decision by the owner, read by Bob or by the owner.
async function lab(former, { did = bob, change = {}, lenses, broken } = {}) {
  const world = limitedSpace(space, owner, [bob])
  const lens = await world.lens(bob, mapping())
  await world.install(await world.offer(lens, [everything]), everything.id)
  await world.record(bob, issue())
  const { at: thread } = await world.say(owner, 'plan', { title: 'Night plans' })
  const said = { thread, kind: 'decision', text: 'Replace the old breaker.' }
  const { id } = await world.say(owner, 'one', said)
  const read = async (schemas, discover = () => []) => {
    const found = await world.project.snapshotWithCollections(schemas, discover)
    const extra = { gaps: [], ...(former && { former }), ...change }
    return { ...found, result: { ...found.result, ...extra } }
  }
  const project = {
    requireRoom() {},
    snapshotWithCollections: read,
    snapshot: async () => (await read([])).result,
    members: async () => world.members,
  }
  const account = { did, open: () => project }
  const role = did === owner ? 'owner' : 'writer'
  const session = { role, space, identifier: did, profile: 'test' }
  const run = (args, text) =>
    dispatch(args, account, session, {
      input: async () => text,
      lenses: async () => {
        if (broken) throw Error('Unreadable file')
        return lenses ? compileLenses(lenses) : []
      },
      cwd: import.meta.dirname,
    })
  return { run, id, thread }
}

test('it is one short notice, and says nothing if nobody is missing', () => {
  assert.deepEqual(formerWriters({ former: { total: 1 } }), {
    formerWriters: {
      total: 1,
      about:
        '1 account that shared here lost write access. Nothing it shared is shown, so a later correction may be missing.',
    },
  })
  const accounts = [bob, dan]
  const several = formerWriters({ former: { total: 2, accounts } }).formerWriters
  assert.match(
    several.about,
    /^2 accounts that shared here lost write access\. Nothing they shared/,
  )
  assert.deepEqual(several.accounts, accounts)
  for (const result of [{}, undefined]) assert.deepEqual(formerWriters(result), {})
  // A long list can't crowd out the answer.
  const many = Array.from({ length: 30 }, (_, n) => 'did:web:w' + n)
  const cut = formerWriters({ former: { total: 30, accounts: many } }).formerWriters
  assert.deepEqual([cut.total, cut.accounts.length], [30, 5])
})

test('it names the records that nobody can read without a mapping by them', async () => {
  const told = (total, ...unmapped) =>
    formerWriters({ former: { total, unmapped } }).formerWriters.about.split('missing. ')[1]
  const [linear, github] = [
    'at.droidspace.linear.issue',
    'at.droidspace.github.conversation',
  ]
  const by =
    ', whoever shared them, because the rules for reading them came from that account.'
  assert.equal(told(1, linear), 'No issues from Linear can be read here either' + by)
  assert.equal(
    told(1, github, linear),
    'No pull requests or issues from GitHub and no issues from Linear can be read here either' +
      by,
  )
  assert.equal(told(1, 'a.b.c'), "Records of the kind a.b.c can't be read here either" + by)
  assert.equal(
    told(1, 'a.b.c', linear),
    "Records of 2 kinds, a.b.c and issues from Linear, can't be read here either" + by,
  )
  const many = Array.from({ length: 9 }, (_, n) => 'a.b.k' + n)
  assert.match(
    told(1, ...many),
    /^Records of 9 kinds, such as a\.b\.k0, a\.b\.k1 and a\.b\.k2, can't be read here either, whoever/,
  )
  // Nobody can tell from this how many of them published one.
  assert.match(
    told(2, linear),
    /because the rules for reading them came from one of these accounts\.$/,
  )
  assert.match(told(2, linear, github), / came from one or more of these accounts\.$/)
  assert.equal(told(1), undefined)
  // Bob's issue is gone from a search, although Bob can still write.
  const { run } = await lab({ total: 1, unmapped: [collection] })
  const { formerWriters: gone } = await run(['search', 'zeppelin'])
  assert.match(gone.about, /tracker\.issue/)
  assert.deepEqual(gone.unmapped, [collection])
  // A local mapping reads them.
  const local = await lab({ total: 1, unmapped: [collection] }, { lenses: mapping() })
  const answer = await local.run(['search', 'zeppelin'])
  assert.doesNotMatch(JSON.stringify(answer.formerWriters), /rules|unmapped/)
})

// Whatever a reader's own mapping reads is not named, in any answer.
test('no answer names a kind that a local mapping reads', async () => {
  const busy = [{ repo: dan, reason: 'unavailable' }]
  const lacks = { excluded: busy, omitted: 1, unavailable: 1, unmapped: [collection] }
  const former = { total: 1, unmapped: [collection] }
  const without = await lab(former, { change: lacks })
  const local = await lab(former, { change: lacks, lenses: mapping() })
  // An app that somebody else has to install again keeps the words back all the same.
  const app = { limited: [collection] }
  const held = await lab(
    { ...former, ...app },
    { change: { ...lacks, ...app }, lenses: mapping() },
  )
  for (const args of await commands(without)) {
    const name = args.join(' ')
    for (const { run, named } of [
      { ...without, named: [collection] },
      { ...local, named: undefined },
      { ...held, named: [collection] },
    ]) {
      const { incomplete, formerWriters: gone } = await run(args)
      assert.deepEqual([incomplete.unmapped, gone.unmapped], [named, named], name)
      assert.equal(/tracker\.issue/.test(gone.about), !!named, name)
      assert.equal(/rules for reading/.test(incomplete.about), !!named, name)
    }
  }
})

test('what needs no mapping works with a file that cannot be read', async () => {
  const { run } = await lab({ total: 1, unmapped: [collection] }, { broken: true })
  assert.deepEqual((await run(['brief'])).formerWriters.unmapped, [collection])
  await assert.rejects(run(['memory']), /Unreadable file/)
})

test('it names a kind exactly while its words are held back', async () => {
  const carol = 'did:web:carol.example'
  for (const installed of [false, true])
    for (const again of ['nothing', 'mapping', 'app', 'off'])
      for (const disconnected of installed ? [false, true] : [false])
        for (const lenses of [[], compileLenses(mapping())]) {
          // Bob provides the mapping and perhaps the app. Then he loses write access.
          const world = limitedSpace(space, owner, [bob, carol])
          const [by, next] = [
            await world.lens(bob, mapping()),
            await world.lens(carol, mapping()),
          ]
          if (installed)
            await world.install(await world.offer(by, [everything]), everything.id)
          else await world.enable(by)
          if (again === 'mapping') await world.enable(next)
          if (again === 'app')
            await world.install(await world.offer(next, [everything]), everything.id)
          // The owner turned the mapping off, so without it nobody misses anything.
          if (again === 'off') await world.enable(by, false)
          if (disconnected) await world.disconnect()
          await world.record(carol, issue())
          const left = world.members.splice(1, 1)[0].did
          assert.equal(left, bob)
          const rows = world.rows.filter(({ ref }) => ref.repo !== bob)
          const kinds = dependingOn(space, rows, [bob])
          const read = async (schemas, discover) => {
            const found = await world.project.snapshotWithCollections(schemas, discover)
            return { ...found, result: { ...found.result, former: { total: 1, ...kinds } } }
          }
          for (const row of world.rows.filter(({ ref }) => ref.repo === bob))
            world.remove(row)
          const project = { snapshotWithCollections: read }
          const { view, state } = await memoryAndState(project, space, lenses)
          // The history in the console reads the state.
          assert.deepEqual(formerWriters(state).formerWriters, view.formerWriters)
          const shown = view.resources.some(
            (r) => r.ref.collection === collection && r.passages.length,
          )
          const named = view.formerWriters.unmapped ?? []
          assert.deepEqual(
            named,
            shown || (again === 'off' && !lenses.length) ? [] : [collection],
            JSON.stringify({ installed, again, disconnected, local: lenses.length }),
          )
        }
})

test('whoever lost write access is told that it is about them', () => {
  const told = (former) => formerWriters({ former }).formerWriters.about
  assert.match(
    told({ total: 1, own: true }),
    /lost write access\. It is the account you're reading with\. Nothing it/,
  )
  assert.match(
    told({ total: 3, own: true }),
    /The account you're reading with is one of them\. Nothing they/,
  )
})

const about = /^1 account that shared here lost write access/
async function commands({ run, id }) {
  const [{ citation }] = (await run(['search', 'breaker'])).matches
  return [
    ['search', 'breaker'],
    ['search', 'zeppelin'],
    ['search', '--messages', 'breaker'],
    ['recall', 'breaker'],
    ['prior', 'breaker'],
    ['memory'],
    ['memory', id],
    ['memory', id, none],
    ['quote', citation],
    ['quote', citation, 'dsc1_' + none],
    ['conversation', id],
    ['related', id],
    ['brief'],
    ['catchup'],
    ['read', id],
    ['threads'],
    ['doctor'],
    ['slack', 'list'],
  ]
}
test('every answer about what was shared says so once, near its start', async () => {
  const removed = await lab({ total: 1 })
  const whole = await lab()
  for (const args of await commands(removed)) {
    const name = args.join(' ')
    const answer = await removed.run(args)
    const { formerWriters: told, ...rest } = answer
    assert.match(told?.about ?? '', about, name)
    assert.equal(told.accounts, undefined)
    assert.equal(JSON.stringify(answer).match(/lost write access/g).length, 1, name)
    // Nothing else in the answer changes. It is as complete as it can be.
    assert.deepEqual(rest, await whole.run(args), name)
    const keys = Object.keys(answer)
    for (const list of ['matches', 'items', 'item', 'leads', 'conversations'])
      if (keys.includes(list))
        assert(keys.indexOf('formerWriters') < keys.indexOf(list), name + ' ' + list)
  }
})

test('what is not found may be theirs, and trying again does not help', async () => {
  const removed = await lab({ total: 1 })
  const whole = await lab()
  for (const args of [
    ['memory', none],
    ['quote', 'dsc1_' + none],
    ['conversation', none],
    ['read', none],
    ['related', none],
  ]) {
    const why = async ({ run }) => {
      const error = await run(args).then(assert.fail, (e) => e)
      return [exitCode(error), explain(error)]
    }
    const [[code, said], [before, plain]] = [await why(removed), await why(whole)]
    assert.equal(code, before, args[0])
    const { about: told } = formerWriters({ former: { total: 1 } }).formerWriters
    assert(said.includes(' ' + told), args[0])
    assert.equal(said.replace(' ' + told, ''), plain)
  }
})

test('the owner also learns which accounts', async () => {
  const { run } = await lab({ total: 1, accounts: [dan] }, { did: owner })
  const found = await run(['search', 'breaker'])
  assert.deepEqual(found.formerWriters.accounts, [dan])
})

test('it stands beside a reason to try again, and never inside it', async () => {
  const excluded = [{ repo: dan, reason: 'unavailable' }]
  const change = { excluded, omitted: 1, unavailable: 1 }
  const { run } = await lab({ total: 1 }, { change })
  const { incomplete, formerWriters: told } = await run(['search', 'zeppelin'])
  assert.match(incomplete.about, /Try again later/)
  assert.doesNotMatch(incomplete.about, /lost write access/)
  assert.match(told.about, about)
})

test('a check of a draft or a handoff says so, and judges as before', async () => {
  const { run } = await lab({ total: 1 })
  const [{ citation }] = (await run(['search', 'breaker'])).matches
  const draft = await run(['check-draft'], 'As decided [' + citation + '].')
  assert.match(draft.formerWriters.about, about)
  const same = await (await lab()).run(['check-draft'], 'As decided [' + citation + '].')
  assert.equal(statusOf(draft), statusOf(same))
  const { run: check, id } = await lab({ total: 1 })
  assert.match((await check(['handoff', 'check', id])).formerWriters.about, about)
})

test('a preview, and a list of apps, leave it out', async () => {
  const { run } = await lab({ total: 1 }, { did: owner })
  const [{ citation }] = (await run(['search', 'breaker'])).matches
  const text = 'The breaker is replaced ' + citation
  const preview = await run(['handoff', '--new', 'Next'], text)
  assert.equal(preview.preview, true)
  for (const answer of [
    preview,
    await run(['apps', 'list']),
    await run(['catalog', 'list']),
  ])
    assert.doesNotMatch(JSON.stringify(answer), /formerWriters/)
})
