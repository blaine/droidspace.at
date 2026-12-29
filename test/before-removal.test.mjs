// Nobody sees any more what an account shared, once the owner removes it or lets it only
// read. The owner has to learn that before they do it, and nothing here may stop them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { beforeRemoval } from '../src/before-removal.mjs'
import { command } from '../src/commands.mjs'
import { memory } from '../src/memory.mjs'
import { collection, limitedSpace, everything, issue, mapping } from './limited.mjs'

const owner = 'did:web:owner.example'
const [bob, dan, eve, fay] = ['bob', 'dan', 'eve', 'fay'].map(
  (name) => 'did:web:' + name + '.example',
)
const space = 'at:space/' + owner + '/at.droidspace.project/lab'
const day = (n) => `2026-02-${String(n).padStart(2, '0')}T09:00:00.000Z`

async function lab() {
  const world = limitedSpace(space, owner, [bob, dan])
  world.members.push({ did: eve, read: true, write: false })
  const calls = []
  const project = {
    ...world.project,
    members: async () => world.members,
    membersAnd: async () => ({ members: world.members }),
    snapshot: async () => (await project.snapshotWithCollections([], () => [])).result,
    grant: async (...args) => calls.push(['grant', ...args.slice(0, 2)]),
    remove: async (...args) => calls.push(['remove', ...args]),
  }
  const account = { did: owner, open: () => project }
  const session = { role: 'owner', space, identifier: owner, profile: 'test' }
  const run = (...args) => command(args, account, session, {})
  // Without a thread, it is a new conversation.
  const say = (repo, key, thread, n, kind, text, ...cites) =>
    world.say(repo, key, {
      ...(thread ? { thread, kind, text } : { title: 'Title of ' + key }),
      createdAt: day(n),
      ...(cites.length && { citations: cites.map((c) => c.at) }),
    })
  return { ...world, project, calls, run, say }
}
// The owner has a rule, and Bob corrected it. Dan only read about it.
async function story() {
  const s = await lab()
  const { at: plan } = await s.say(owner, 'plan', null, 1)
  const { at: heat } = await s.say(bob, 'heat', null, 2)
  const rule = await s.say(owner, 'rule', plan, 3, 'decision', 'Water by the clock.')
  const other = await s.say(bob, 'other', heat, 4, 'decision', 'Weigh the trays.')
  const fix = await s.say(bob, 'fix', heat, 5, 'observation', 'Not in hot weather.', rule)
  const own = await s.say(bob, 'own', heat, 6, 'observation', 'Done twice.', other)
  await s.say(dan, 'note', plan, 7, 'observation', 'Read it.', rule)
  return { ...s, plan, heat, rule, other, fix, own }
}

// One account's records don't arrive.
function without(s, repo) {
  const read = s.read ?? s.project.snapshotWithCollections
  s.read = read
  return async (...args) => {
    const found = await read(...args)
    const { snapshot, ...result } = found.result
    const records = snapshot.records.filter((r) => r.repo !== repo)
    const excluded = [{ repo, reason: 'unavailable' }]
    return {
      ...found,
      additional: found.additional.filter((row) => row.ref.repo !== repo),
      result: { ...result, excluded, snapshot: { ...snapshot, records } },
    }
  }
}

test('the owner sees how many records disappear, the decisions and the corrections', async () => {
  const s = await story()
  for (const args of [
    ['remove', bob],
    ['grant', bob, 'reader'],
  ]) {
    const { hides, notice, apps, preview } = await s.run(...args)
    assert.equal(preview, true)
    // A conversation, a decision and two notes.
    assert.equal(hides.total, 4)
    assert.match(
      hides.about,
      /^4 records disappear for everybody, you too\. They aren't deleted/,
    )
    assert.equal(hides.decisions.total, 1)
    assert.equal(hides.decisions.heading, '1 decision disappears')
    const [decision] = hides.decisions.items
    assert.deepEqual(
      [decision.id, decision.text, decision.createdAt, decision.conversation],
      [s.other.id, 'Weigh the trays.', day(4), 'Title of heat'],
    )
    // What stays comes first, and right below it what goes. Not the note about a decision
    // of its own, and not what Dan said.
    assert.equal(hides.stay, 'Decisions that other accounts shared stay.')
    assert.deepEqual(hides.pairs, {
      total: 1,
      heading: 'Decisions that stay, but lose messages about them',
      about:
        'Read this pair. If the second text changes the first, people will only see the first.',
      items: [
        {
          stays: {
            ...{ id: s.rule.id, kind: 'decision', conversation: 'Title of plan' },
            ...{ createdAt: day(3), text: 'Water by the clock.', sharedBy: owner },
          },
          disappears: [
            {
              ...{ id: s.fix.id, kind: 'observation', conversation: 'Title of heat' },
              ...{ createdAt: day(5), text: 'Not in hot weather.', sharedBy: bob },
            },
          ],
          after: '1 later message about it stays.',
        },
      ],
    })
    assert.match(
      hides.again,
      /write access again .*only after it shares or changes something here/,
    )
    assert.deepEqual(
      Object.keys(hides),
      'total about stay pairs decisions again'.split(' '),
    )
    assert.equal(hides.mapping, undefined)
    // It gives a number, so the notice needn't guess.
    assert.doesNotMatch(notice, /may disappear|can hide/)
    assert.match(
      notice,
      args[0] === 'grant'
        ? /^This account can still read everything else here\./
        : /^Copies that people made remain\. For a short time/,
    )
    // Nobody has installed an app here.
    assert.equal(apps, undefined)
    assert.doesNotMatch(notice, /\bapps?\b/)
  }
})

test('taking back a correction counts, although it names no decision itself', async () => {
  const s = await story()
  // Dan corrects the rule, and Bob takes that back.
  const wrong = await s.say(dan, 'wrong', s.plan, 8, 'observation', 'Too dry.', s.rule)
  const back = await s.say(bob, 'back', s.heat, 9, 'observation', 'Misread it.', wrong)
  const { pairs } = (await s.run('remove', bob)).hides
  assert.equal(pairs.total, 2)
  assert.match(pairs.about, /^Read each pair\. If the second text changes the first, /)
  // Both are about the rule, so both stand below it, the newest first.
  const [{ stays, disappears }, ...others] = pairs.items
  assert.deepEqual([stays.id, others], [s.rule.id, []])
  assert.deepEqual(
    disappears.map((m) => [m.id, m.through]),
    [
      [back.id, 'about it through another message'],
      [s.fix.id, undefined],
    ],
  )
  // A question corrects nothing, and messages that cite each other end.
  await s.say(bob, 'asks', s.heat, 10, 'question', 'Is it?', s.rule)
  assert.equal((await s.run('remove', bob)).hides.pairs.total, 2)
})

test('the line below a pair counts only what stays, however it is reached', async () => {
  const s = await lab()
  const { at: plan } = await s.say(owner, 'plan', null, 1)
  const { at: heat } = await s.say(bob, 'heat', null, 2)
  const rule = await s.say(owner, 'rule', plan, 3, 'decision', 'Water by the clock.')
  const after = async () => (await s.run('remove', bob)).hides.pairs.items[0].after
  const fix = await s.say(bob, 'fix', heat, 4, 'observation', 'Not in hot weather.', rule)
  // Dan answers only Bob's message. Nothing leads there from the rule any more.
  await s.say(dan, 'thanks', plan, 5, 'observation', 'Good to know.', fix)
  // A question isn't shown as a later message either.
  await s.say(dan, 'asks', plan, 5, 'question', 'Since when?', rule)
  assert.equal(
    await after(),
    "Once this account's records are hidden, no later message is shown with this decision.",
  )
  // Dan's is older than the five latest, which are all Bob's.
  const old = await s.say(dan, 'old', plan, 5, 'observation', 'Read it.', rule)
  for (let n = 6; n < 12; n++)
    await s.say(bob, 'b' + n, heat, n, 'observation', 'Again ' + n, rule)
  assert.equal(await after(), '1 later message about it stays.')
  // One that is about the message that stays is counted too, also by the owner.
  await s.say(owner, 'reply', plan, 12, 'observation', 'Thanks.', old)
  assert.equal(await after(), '2 later messages about it stay.')
  s.project.snapshotWithCollections = without(s, eve)
  assert.equal(
    await after(),
    "At least 2 later messages about it stay. We can't tell whether there are more.",
  )
  s.project.snapshotWithCollections = without(s, dan)
  assert.equal(await after(), "We can't tell whether a later message about it stays.")
  s.project.snapshotWithCollections = s.read
  for (let n = 0; n < 60; n++)
    await s.say(dan, 'd' + n, plan, 13, 'observation', 'Note ' + n, rule)
  assert.equal(await after(), 'At least 50 later messages about it stay.')
})

test('a decision that nothing is left to say about comes first', async () => {
  const s = await lab()
  const { at: plan } = await s.say(owner, 'plan', null, 1)
  const { at: heat } = await s.say(bob, 'heat', null, 2)
  const decide = (n) => s.say(owner, 'rule' + n, plan, 3, 'decision', 'Rule ' + n)
  const rules = await Promise.all([0, 1, 2, 3, 4, 5].map(decide))
  const [a, b, c] = rules
  await s.say(bob, 'x', heat, 5, 'observation', 'About a.', a)
  await s.say(bob, 'y', heat, 6, 'observation', 'About b and c.', b, c)
  await s.say(bob, 'z', heat, 7, 'observation', 'About c.', c)
  await s.say(dan, 'n', plan, 8, 'observation', 'Read it.', c)
  const read = async () => (await s.run('remove', bob)).hides.pairs
  const list = ({ items }) =>
    items.map((p) => [p.stays.text, ...p.disappears.map((m) => m.text)])
  assert.deepEqual(list(await read()), [
    ['Rule 1', 'About b and c.'],
    ['Rule 0', 'About a.'],
    ['Rule 2', 'About c.', 'About b and c.'],
  ])
  assert.equal((await read()).total, 3)
  // It stands below three, and says how many more there are. Rule 2 isn't alone.
  await s.say(bob, 'all', heat, 9, 'observation', 'All wrong.', c, ...rules.slice(3), b)
  const pairs = await read()
  assert.deepEqual(list(pairs), [
    ['Rule 3', 'All wrong.'],
    ['Rule 4', 'All wrong.'],
    ['Rule 5', 'All wrong.'],
    ['Rule 1', 'About b and c.'],
    ['Rule 0', 'About a.'],
    ['Rule 2', 'About c.', 'About b and c.'],
  ])
  const [{ disappears }] = pairs.items
  assert.equal(disappears[0].others, 'It is about 2 more decisions that stay.')
  assert.equal(pairs.items[3].disappears[0].others, undefined)
})

test('an old message is listed if nothing else is left to say about its decision', async () => {
  const s = await lab()
  const { at: plan } = await s.say(owner, 'plan', null, 1)
  const { at: heat } = await s.say(bob, 'heat', null, 2)
  const [quiet, busy, calm] = await Promise.all(
    ['Quiet', 'Busy', 'Calm'].map((text) => s.say(owner, text, plan, 3, 'decision', text)),
  )
  for (const rule of [busy, calm])
    await s.say(dan, 'n' + rule.id, plan, 4, 'observation', 'Read it.', rule)
  // The eleventh, counted from the newest, is the only one about a quiet decision.
  await s.say(bob, 'old', heat, 5, 'observation', 'Old.', quiet, calm)
  for (let n = 6; n < 16; n++)
    await s.say(bob, 'm' + n, heat, n, 'observation', 'Day ' + n, n > 13 ? calm : busy)
  const { pairs } = (await s.run('remove', bob)).hides
  assert.deepEqual(
    pairs.items.map((p) => [p.stays.text, ...p.disappears.map((m) => m.text)]),
    [
      ['Quiet', 'Old.'],
      ['Calm', 'Day 15', 'Day 14', 'Old.'],
      ['Busy', ...[13, 12, 11, 10, 9, 8, 7].map((n) => 'Day ' + n)],
    ],
  )
  assert.equal(pairs.total, 11)
  assert.equal(pairs.more, 'and 1 more message about decisions that stay')
})

test('it says so if a decision with nothing left to say about it is not listed', async () => {
  const s = await lab()
  const { at: plan } = await s.say(owner, 'plan', null, 1)
  const { at: heat } = await s.say(bob, 'heat', null, 2)
  const quiet = (n) => s.say(owner, 'rule' + n, plan, 3, 'decision', 'Rule ' + n)
  const fix = async (n) =>
    s.say(bob, 'fix' + n, heat, n + 5, 'observation', 'Not so.', await quiet(n))
  for (let n = 0; n < 10; n++) await fix(n)
  const busy = await s.say(owner, 'busy', plan, 3, 'decision', 'Busy')
  await s.say(dan, 'note', plan, 4, 'observation', 'Read it.', busy)
  await s.say(bob, 'late', heat, 20, 'observation', 'Late.', busy)
  const more = async () => (await s.run('remove', bob)).hides.pairs.more
  // All ten are listed, and something is left to say about the other.
  assert.equal(await more(), 'and 1 more message about decisions that stay')
  await fix(10)
  assert.equal(
    await more(),
    "and 2 more messages about decisions that stay. With at least one of these decisions, no later message is shown once this account's records are hidden.",
  )
  s.project.snapshotWithCollections = without(s, dan)
  assert.equal(
    await more(),
    "and 2 more messages about decisions that stay. With at least one of these decisions, we can't tell whether a later message stays.",
  )
})

test('it only says so if somebody loses write access', async () => {
  const s = await story()
  for (const args of [
    ['grant', bob, 'writer'],
    ['grant', eve, 'writer'],
    ['grant', 'did:web:new.example', 'reader'],
    ['remove', eve],
  ])
    assert.equal((await s.run(...args)).hides, undefined, args.join(' '))
  // Dan shares, and nobody's decision is a decision of Dan's.
  const { hides } = await s.run('remove', dan)
  assert.deepEqual([hides.total, hides.decisions, hides.pairs.total], [1, undefined, 1])
  // Somebody was invited and never shared anything.
  const { hides: none } = await (await lab()).run('remove', bob)
  assert.equal(none.total, 0)
  assert.match(none.about, /no records disappear/)
  assert.equal(none.again, undefined)
  // Nobody else decided anything, so there is nothing to say about it.
  const quiet = await lab()
  const { at } = await quiet.say(bob, 'talk', null, 1)
  await quiet.say(bob, 'rule', at, 2, 'decision', 'Weigh the trays.')
  const alone = (await quiet.run('remove', bob)).hides
  assert.deepEqual([alone.stay, alone.pairs], [undefined, undefined])
})

test('what disappears is not part of the approval, and an approval reads nothing more', async () => {
  const s = await story()
  const { approval } = await s.run('remove', bob)
  await s.say(bob, 'late', s.heat, 8, 'decision', 'Shade the roof.')
  const later = await s.run('remove', bob)
  assert.equal(later.hides.total, 5)
  assert.equal(later.approval, approval)
  let reads = 0
  const read = s.project.snapshotWithCollections
  s.project.snapshotWithCollections = (...args) => (reads++, read(...args))
  await s.run('remove', bob, '--approve', approval)
  assert.deepEqual([reads, s.calls], [0, [['remove', bob]]])
})

test('the rules for reading an app go with the account that published them', async () => {
  const s = await story()
  await s.install(await s.offer(await s.lens(bob, mapping()), [everything]), everything.id)
  await s.record(dan, issue())
  await s.record(bob, issue({ id: 'ISSUE-8' }))
  const { hides } = await s.run('remove', bob)
  // Bob's own issue is among Bob's records, and Dan's is not.
  assert.equal(hides.total, 5)
  assert.deepEqual(hides.mapping.kinds, ['org.example.tracker.issue'])
  assert.equal(hides.mapping.others, 1)
  assert.match(
    hides.mapping.about,
    /^Records of the kind org\.example\.tracker\.issue won't be readable here any more, whoever shared them, because the rules for reading them come from this account\. /,
  )
  assert.match(hides.mapping.about, /That includes 1 record from another account\. /)
  assert.match(
    hides.mapping.about,
    /To keep it readable, first let .* offer the app, and install/,
  )
  assert.equal((await s.run('remove', dan)).hides.mapping, undefined)
  // Following the advice works. Dan's issue can be read without Bob, words and all.
  await s.install(await s.offer(await s.lens(dan, mapping()), [everything]), everything.id)
  assert.equal((await s.run('remove', bob)).hides.mapping, undefined)
  assert.deepEqual((await s.run('remove', dan)).hides.mapping.others, 1)
  s.members.splice(
    s.members.findIndex((m) => m.did === bob),
    1,
  )
  const { resources } = await memory(s.project, space)
  const [kept, ...others] = resources.filter(
    (r) => r.kind === 'issue' && r.ref.repo === dan,
  )
  assert.equal(others.length, 0)
  assert.equal(kept.heldBack, undefined)
  assert(kept.passages.some((p) => p.text === 'The breaker trips first.'))
})

// A read once this account can't write any more, as everybody then gets it.
function gone(s, did) {
  const members = s.members.map((m) => (m.did === did ? { ...m, write: false } : m))
  return {
    async snapshotWithCollections(schemas, discover) {
      const rows = s.rows.filter((row) => row.ref.repo !== did)
      const select = (names) => rows.filter((row) => names.includes(row.ref.collection))
      const wanted = new Set(
        [...schemas, ...discover(select)].map((schema) => schema.$type),
      )
      const { result } = await s.project.snapshotWithCollections([], () => [])
      const records = result.snapshot.records.filter((r) => r.repo !== did)
      return {
        additional: select([...wanted]),
        invalid: 0,
        members,
        result: { ...result, snapshot: { ...result.snapshot, records } },
      }
    },
  }
}
const issuesOf = async (project) => {
  const { resources } = await memory(project, space)
  return new Map(
    resources
      .filter((r) => r.ref.collection === collection)
      .map((r) => [r.id, { repo: r.ref.repo, words: r.passages.map((p) => p.text) }]),
  )
}

test('an app that the account provided holds the words back, with any mapping', async () => {
  const s = await lab()
  await s.install(await s.offer(await s.lens(bob, mapping()), [everything]), everything.id)
  // The owner has since chosen a mapping by Dan, but not an app.
  const dans = await s.lens(dan, mapping())
  await s.enable(dans)
  await s.record(dan, issue())
  const { hides } = await s.run('remove', bob)
  assert.deepEqual(hides.mapping, {
    kinds: [collection],
    others: 1,
    about:
      "Records of the kind org.example.tracker.issue won't be readable here any more, whoever shared them, because the rules for reading them come from this account. That includes 1 record from another account. To keep it readable, first let somebody who will still have write access offer the app, and install it again from that offer.",
  })
  assert.equal(hides.about, 'Nothing that this account shared is shown here now.')
  // It is so. The record stays in the list, without a word.
  const [left] = (await issuesOf(gone(s, bob))).values()
  assert.deepEqual(left, { repo: dan, words: [] })
  // Bob can't be read, so nobody sees the offer now. The same goes all the same.
  const read = s.project.snapshotWithCollections
  const unread = (did) => {
    const absent = gone({ ...s, project: { snapshotWithCollections: read } }, did)
    return async (...args) => {
      const found = await absent.snapshotWithCollections(...args)
      const excluded = [{ repo: did, reason: 'unavailable' }]
      return { ...found, members: s.members, result: { ...found.result, excluded } }
    }
  }
  s.project.snapshotWithCollections = unread(bob)
  const blind = (await s.run('remove', bob)).hides
  assert.match(blind.about, /can't tell now/)
  assert.deepEqual([blind.mapping.kinds, blind.mapping.others], [[collection], undefined])
  // Dan can't be read, so now the kind is gone for want of the mapping. Once Dan is back,
  // it would have no words without Bob.
  s.project.snapshotWithCollections = unread(dan)
  const later = (await s.run('remove', bob)).hides
  assert.doesNotMatch(later.about, /no records disappear/)
  assert.deepEqual([later.mapping?.kinds, later.mapping?.others], [[collection], undefined])
  assert.match(later.incomplete, /More can disappear/)
  s.project.snapshotWithCollections = read
  // Following the advice works.
  await s.install(await s.offer(dans, [everything]), everything.id)
  assert.equal((await s.run('remove', bob)).hides.mapping, undefined)
  const [kept] = (await issuesOf(gone(s, bob))).values()
  assert(kept.words.includes('The breaker trips first.'))
})

// Small and repeatable, so that a failure names the Space that it is about.
function dice(seed) {
  let n = seed
  const next = (size) => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0
    return Math.floor((n / 2 ** 32) * size)
  }
  return { next, one: (list) => list[next(list.length)] }
}
test('in random Spaces with apps, the preview says what a removal really leaves', async () => {
  const seen = { gone: 0, wordless: 0, unused: 0, nothing: 0 }
  const some = { id: 'some', label: 'Some', description: 'Titles.', fields: ['source'] }
  for (let seed = 1; seed <= 300; seed++) {
    const { next, one } = dice(seed)
    const s = await lab()
    const writers = [owner, bob, dan]
    s.members.push({ did: fay, read: true, write: true })
    const who = one([bob, dan])
    const kinds = [
      ...['install', 'install', 'install', 'enable', 'enable', 'enable'],
      ...['off', 'disconnect', 'withdraw'],
    ]
    const steps = Array.from({ length: 1 + next(5) }, () => [one(kinds), one(writers)])
    // Left to chance, somebody else's mapping rarely follows an app by this account.
    if (!next(4)) steps.push(['install', who], ['enable', one(writers)])
    let installed = false,
      chosen,
      offer
    for (const [step, by] of steps) {
      const losses = one([['Synthetic.'], ['Another version.']])
      const lens = await s.lens(by, mapping({ losses }))
      if (step === 'install') {
        const choice = one([everything, some])
        offer = await s.offer(lens, [choice])
        await s.install(offer, choice.id)
        installed = true
      } else if (step === 'enable') await s.enable(lens)
      else if (step === 'off' && chosen) await s.enable(chosen, false)
      else if (step === 'disconnect' && installed) {
        await s.disconnect()
        installed = false
      } else if (step === 'withdraw' && offer) {
        // Its words are held back already, so no removal can take them.
        s.remove(offer)
        offer = undefined
      }
      if (step === 'off') chosen = undefined
      else if (['install', 'enable'].includes(step)) chosen = lens
    }
    for (let n = next(4); n; n--) await s.record(one(writers), issue({ id: 'ISSUE-' + n }))
    const name = JSON.stringify({ seed, who, steps })
    // One more record tells whether the kind can be read, also if nobody shared any.
    const change = async () => {
      const [before, after] = [await issuesOf(s.project), await issuesOf(gone(s, who))]
      const others = [...before].filter(([, r]) => r.repo !== who)
      const lost = others.filter(([id]) => !after.has(id))
      const silent = others.filter(([id, r]) => {
        const left = after.get(id)
        return left && r.words.some((text) => !left.words.includes(text))
      })
      return { own: before.size - others.length, lost, silent }
    }
    const { own, lost, silent } = await change()
    const hides = await beforeRemoval(s.project, space, who)
    const count = lost.length + silent.length
    assert.equal(hides.total, own, name)
    assert.equal(hides.mapping?.others ?? 0, count, name)
    // It is by somebody without an app, because an earlier app limits its own account.
    await s.record(fay, issue({ id: 'PROBE' }))
    const probe = await change()
    assert.equal(!!hides.mapping, probe.lost.length + probe.silent.length > 0, name)
    if (/no records disappear/.test(hides.about)) assert.equal(own + count, 0, name)
    if (lost.length) seen.gone++
    if (silent.length) seen.wordless++
    if (hides.mapping && !count) seen.unused++
    if (!hides.mapping) seen.nothing++
  }
  // It has met each case often enough.
  for (const [what, times] of Object.entries(seen)) assert(times >= 15, what + ' ' + times)
})

test('rules that nobody used yet are gone too', async () => {
  const s = await lab()
  await s.install(await s.offer(await s.lens(bob, mapping()), [everything]), everything.id)
  const { hides } = await s.run('remove', bob)
  assert.deepEqual([hides.total, hides.mapping.others], [0, 0])
  assert.doesNotMatch(hides.about, /no records disappear/)
  // There is nothing by others to keep, and Bob's own can't be kept.
  assert.doesNotMatch(hides.mapping.about, /includes|keep/)
  assert.match(hides.mapping.about, /For new ones, install the app from an offer by/)
  assert.match(hides.again, /shares or changes something here/)
})

test('records of others that go with the rules are never called none', async () => {
  const s = await lab()
  await s.install(await s.offer(await s.lens(bob, mapping()), [everything]), everything.id)
  await s.record(dan, issue())
  await s.record(dan, issue({ id: 'ISSUE-8' }))
  const { hides } = await s.run('remove', bob)
  assert.deepEqual([hides.total, hides.mapping.others], [0, 2])
  assert.equal(hides.about, 'Nothing that this account shared is shown here now.')
  // Dan can't be read. Then nobody knows what Dan shared.
  s.project.snapshotWithCollections = without(s, dan)
  const blind = (await s.run('remove', bob)).hides
  assert.equal(blind.about, hides.about)
  assert.equal(blind.mapping.others, undefined)
  assert.doesNotMatch(blind.mapping.about, /No other account/)
  assert.match(blind.mapping.about, /To keep those from other accounts readable, first let/)
  // The owner's own is still there, so there is at least one.
  await s.record(owner, issue({ id: 'ISSUE-9' }))
  const some = (await s.run('remove', bob)).hides
  assert.equal(some.mapping.others, 1)
  assert.match(
    some.mapping.about,
    /That includes at least 1 record from another account\. To keep it readable/,
  )
})

test('many citations cannot hide a correction', async () => {
  const s = await story()
  const notes = []
  for (let n = 0; n < 60; n++)
    notes.push(await s.say(bob, 'n' + n, s.heat, 6, 'observation', 'Note ' + n))
  const fix = await s.say(bob, 'big', s.heat, 9, 'observation', 'No.', ...notes, s.rule)
  const { pairs, unfollowed } = (await s.run('remove', bob)).hides
  assert.deepEqual([pairs.total, pairs.items[0].disappears[0].id], [2, fix.id])
  assert.equal(unfollowed, undefined)
  // Behind other messages there is a limit, and the owner learns that it was reached.
  await s.say(bob, 'far', s.heat, 10, 'observation', 'Never mind.', ...notes.slice(0, 5))
  assert.equal((await s.run('remove', bob)).hides.unfollowed, undefined)
  const more = []
  for (let n = 0; n < 60; n++)
    more.push(await s.say(bob, 'm' + n, s.heat, 6, 'observation', 'More ' + n))
  const wide = await s.say(bob, 'wide', s.heat, 11, 'observation', 'Sum.', ...more)
  await s.say(bob, 'top', s.heat, 12, 'observation', 'Not so.', wide)
  const after = (await s.run('remove', bob)).hides
  assert.equal(after.pairs.total, 2)
  assert.match(
    after.unfollowed,
    /^1 message of this account cites too many others to follow/,
  )
})

test('the owner learns that conversations of others lose their beginning', async () => {
  const s = await story()
  // Only Bob wrote in Bob's conversation.
  assert.equal((await s.run('remove', bob)).hides.conversations, undefined)
  const reply = await s.say(dan, 'reply', s.heat, 8, 'decision', 'We shade the roof.')
  await s.say(owner, 'second', s.heat, 9, 'answer', 'Fine.')
  const { conversations } = (await s.run('remove', bob)).hides
  assert.equal(conversations.total, 1)
  assert.equal(
    conversations.about,
    "1 conversation that this account started has messages from other accounts. Search still finds those messages, but the conversation can't be opened any more.",
  )
  // What the sentence says is so.
  s.project.snapshotWithCollections = without(s, bob)
  const view = await memory(s.project, space)
  const kept = view.resources.find((r) => r.id === reply.id)
  assert.equal(kept.passages[0].text, 'We shade the roof.')
  const [edge] = kept.relations.filter((e) => e.kind === 'thread')
  assert.notEqual(edge.status, 'linked')
  assert(!view.resources.some((r) => r.title === 'Title of heat'))
})

test('nothing that cannot be read stops the owner', async () => {
  const s = await story()
  const missing = (repo) => without(s, repo)
  // Another account is out of reach.
  s.project.snapshotWithCollections = missing(dan)
  const some = (await s.run('remove', bob)).hides
  assert.equal(some.total, 4)
  assert.match(some.incomplete, /More can disappear/)
  assert.match(some.about, /^At least 4 records disappear/)
  assert.equal(Object.keys(some)[0], 'incomplete')
  // So is a former writer, of whom only keptWriters speaks elsewhere.
  s.project.snapshotWithCollections = async (...args) => {
    const found = await missing(dan)(...args)
    Object.assign(found.result, { kept: { accounts: [], unread: [dan] } })
    return found
  }
  assert.deepEqual((await s.run('remove', bob)).hides, some)
  // That says nothing about an account that shared nothing and published no rules.
  const quiet = await lab()
  await quiet.say(dan, 'talk', null, 1)
  quiet.project.snapshotWithCollections = without(quiet, dan)
  assert.deepEqual((await quiet.run('remove', bob)).hides, {
    total: 0,
    about: 'Nothing that this account shared is shown here now, so no records disappear.',
  })
  // The very account that has to go. Its zero would be wrong.
  s.project.snapshotWithCollections = missing(bob)
  const { hides, approval } = await s.run('remove', bob)
  assert.equal(hides.total, undefined)
  assert.match(hides.about, /can't tell now what would disappear/i)
  assert.match(hides.again, /shares or changes something here/)
  // The same if it could no longer share before.
  s.project.snapshotWithCollections = async (...args) => {
    const found = await missing(bob)(...args)
    Object.assign(found.result, { kept: { accounts: [], unread: [bob] } })
    return found
  }
  assert.deepEqual((await s.run('remove', bob)).hides, hides)
  s.project.snapshotWithCollections = missing(bob)
  await s.run('remove', bob, '--approve', approval)
  // Nothing can be read at all.
  s.project.snapshotWithCollections = async () => {
    throw Error('Project memory exceeds read limits')
  }
  const blind = await s.run('grant', bob, 'reader')
  assert.deepEqual(Object.keys(blind.hides), ['about', 'again'])
  assert.doesNotMatch(JSON.stringify(blind), /exceeds read limits/)
  await s.run('grant', bob, 'reader', '--approve', blind.approval)
  assert.deepEqual(s.calls, [
    ['remove', bob],
    ['grant', bob, 'reader'],
  ])
})

test('a long history is counted whole and listed in part, the newest first', async () => {
  const s = await story()
  for (let n = 0; n < 14; n++)
    await s.say(
      bob,
      'd' + n,
      s.heat,
      n + 8,
      'decision',
      n + ' ' + 'long '.repeat(90),
      s.rule,
    )
  const { hides } = await s.run('remove', bob)
  assert.deepEqual([hides.total, hides.decisions.total], [18, 15])
  assert.equal(hides.decisions.heading, '15 decisions disappear')
  assert.equal(hides.decisions.items.length, 10)
  const [pair, ...others] = hides.pairs.items
  assert.deepEqual([hides.pairs.total, pair.disappears.length, others], [15, 10, []])
  assert.equal(pair.disappears[0].createdAt, day(21))
  assert.equal(hides.pairs.more, 'and 5 more messages about decisions that stay')
  assert.equal(hides.decisions.items[0].createdAt, day(21))
  assert(hides.decisions.items.every((d) => d.text.length < 260))
  assert.match(hides.decisions.items[0].text, /cut off/)
  // The console lets the owner read them there.
  const session = { role: 'owner', space, identifier: owner }
  const account = { did: owner, open: () => s.project }
  const open = await command(['remove', bob], account, session, { whole: true })
  assert.match(open.hides.decisions.items[0].text, /^13 (long ){90}$/)
})
