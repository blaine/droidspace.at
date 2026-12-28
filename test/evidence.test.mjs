import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { cidForLex } from '@atproto/lex-cbor'
import { identity, recordId } from '../src/model.mjs'
import { collections } from '../src/wire.mjs'
import { slackCollection } from '../src/namespace.mjs'
import { evidence } from '../src/evidence.mjs'
import { runAction } from '../src/collaboration.mjs'
import { filesFirst } from '../src/recall.mjs'
import { isRefusal, UsageError } from '../src/refusal.mjs'
import * as limited from './limited.mjs'

const repo = 'did:web:writer.example.org'
const space = 'at:space/did:web:project.example.org/at.droidspace.project/lab'
const cid = async (value) => (await cidForLex(value)).toString()
const message = { repo, collection: collections[1], rkey: 'decision' }
const target = { space, ...message, cid: await cid({ text: 'Review' }) }
async function entry(n, body = 'Same evidence', change = {}) {
  const ts = '1796126400.' + String(n).padStart(6, '0')
  const value = {
    $type: slackCollection,
    teamId: 'TABC',
    channelId: 'CABC',
    threadTs: ts,
    messageTs: ts,
    target,
    capture: { wholeThread: false, messages: [{ ts, authorId: 'UABC', text: body }] },
    ...change,
  }
  const revision = await cid(value)
  const rkey = createHash('sha256').update(JSON.stringify(revision)).digest('hex')
  return { ref: { space, repo, collection: slackCollection, rkey, cid: revision }, value }
}
function api(additional, revision = target.cid) {
  return {
    snapshotWithCollections: async (schemas) => {
      assert.equal(schemas.length, 3)
      assert(additional.every((row) => schemas.some((s) => s.matches(row.value))))
      const records = [
        { ...message, value: { kind: 'decision', text: 'Review' } },
        {
          repo,
          collection: collections[2],
          rkey: 'git',
          value: {
            repository: 'https://example.org/demo',
            oid: 'a'.repeat(40),
            citations: [target],
          },
        },
      ]
      return {
        additional,
        invalid: 0,
        result: {
          snapshot: { space, records },
          revisions: new Map([
            [identity(target), revision],
            [identity({ space, ...records[1] }), await cid(records[1].value)],
          ]),
        },
      }
    },
  }
}
test('search beyond the list limit, pin exact Slack timestamps and preserve identical text across writers', async () => {
  const items = await Promise.all(Array.from({ length: 25 }, (_, n) => entry(n)))
  const other = structuredClone(items[0])
  other.ref.repo = 'did:web:other.example.org'
  const rows = [...items, other, await entry(26, 'Later ＮＯＴＥ')]
  const late = await evidence(api(rows), space, 'note later')
  assert.equal(late.matches[0].text, 'Later ＮＯＴＥ')
  assert.equal(late.contexts[0].sources[0].total, 27)
  assert.equal(late.contexts[0].sources[0].ids.length, 5)
  const exact = await evidence(api(rows), space, other.value.messageTs)
  assert.equal(exact.total, 2)
  assert.notEqual(exact.matches[0].id, exact.matches[1].id)
  assert.equal(exact.matches[0].origin.channelId, 'CABC')
  assert.equal(exact.matches[0].matchedBy, 'id')
  const hits = await evidence(api(rows), space, 'same')
  assert.equal(hits.total, 26)
  assert.equal(hits.matches.length, 10)
  assert(hits.truncated)
  assert.deepEqual(await evidence(api(rows.reverse()), space, 'same'), hits)
})
test('a stale or cross-Space reference cannot attach a decision or Git link', async () => {
  const row = await entry(1)
  const linked = await evidence(api([row]), space, 'evidence')
  assert.equal(linked.contexts[0].gitLinkIds.length, 1)
  const stale = await evidence(
    api([row], await cid({ text: 'Updated' })),
    space,
    'evidence',
  )
  assert.equal(stale.matches[0].status, 'unavailable-or-changed')
  assert.deepEqual(stale.matches[0].gitLinkIds, [])
  assert.deepEqual(stale.contexts, [])
  const wrong = await entry(2, 'private', { target: { ...target, space: space + '2' } })
  const malformed = await entry(3, 'private', { threadTs: '9999999999.000001' })
  const changed = structuredClone(row)
  changed.ref.rkey = 'wrong'
  const omitted = await evidence(api([wrong, malformed, changed]), space, 'private')
  assert.equal(omitted.omitted, 3)
  assert.equal(omitted.total, 0)
  await assert.rejects(evidence(api([row]), space + '2', 'evidence'), /Unexpected Space/)
})
test('bound snippets and queries, preserve verbatim offsets and respect revoked access', async () => {
  const body = '🌱'.repeat(320) + 'needle' + '🌱'.repeat(320)
  const {
    matches: [hit],
  } = await evidence(api([await entry(1, body)]), space, 'needle')
  assert(hit.clipped && hit.text.includes('needle') && hit.text.isWellFormed())
  // Between the notes stand the words of the source, from `start` on.
  const [, words] = /^\[cut off before this\] … (.*)… \[cut off: .*\]$/.exec(hit.text)
  assert.equal(body.slice(hit.start, hit.start + words.length), words)
  for (const query of [' ', 'x'.repeat(513), null])
    await assert.rejects(evidence({}, space, query), /512/)
  await assert.rejects(
    evidence(
      {
        snapshotWithCollections: async () => {
          throw Error('revoked')
        },
      },
      space,
      'needle',
    ),
    /revoked/,
  )
})

test('source records cannot spoof view limitations or make authors ambiguous', async () => {
  const { memory } = await import('../src/memory.mjs')
  const { linearCollection } = await import('../src/namespace.mjs')
  const slack = await entry(1, 'Single message')
  const extra = await entry(1, 'Single message', {
    target: { ...target, extra: 'Spoofed' },
    capture: { ...slack.value.capture, losses: 'no omissions', title: 'Spoofed' },
  })
  const uuid = 'd599d7c6-d669-4c8e-911f-3fb47c8e3bfd'
  const updatedAt = '2026-01-01T00:00:00.000Z'
  const linear = await entry(2, 'unused', {
    $type: linearCollection,
    identifier: 'ENG-42',
    organizationId: uuid,
    issueId: uuid,
    capture: {
      title: 'Issue',
      updatedAt,
      state: { id: 'active', name: 'Working', type: 'started' },
      comments: ['alice', 'bob'].map((authorId) => ({
        id: uuid,
        body: 'Same',
        updatedAt,
        authorId,
      })),
    },
  })
  linear.ref.collection = linearCollection
  const view = await memory(api([extra, linear]), space)
  assert.equal(view.omitted, 1)
  const item = view.resources.find((r) => r.source === 'slack')
  assert.equal(item.title, 'Single message')
  assert.match(item.losses[0], /omitted/)
  assert(!JSON.stringify(view).includes('Spoofed'))
  assert(!view.resources.some((r) => r.source === 'linear'))
  assert.equal(item.relations[0].cid, target.cid)
})

test('paging reads the next slice and linked resource reads enforce the expected CID', async () => {
  const { memoryCommand } = await import('../src/evidence.mjs')
  const items = await Promise.all(Array.from({ length: 54 }, (_, i) => entry(i)))
  const command = (...args) => memoryCommand(api(items), space, args, [])
  const first = await command('memory')
  const second = await command('memory', '--after', first.next)
  assert.equal(first.items.length, 50)
  assert(!second.truncated)
  assert.equal(
    new Set([...first.items, ...second.items].map((i) => i.id)).size,
    first.total,
  )
  const { item } = await command('memory', first.items.find((r) => r.source === 'slack').id)
  const { id, cid } = item.relations[0]
  const linked = await command('memory', id, '--cid', cid)
  assert.equal(linked.item.title, 'Review')
  const mixed = command('memory', id, '--cid', item.ref.cid)
  await assert.rejects(mixed, RegExp('belongs to another record, with the ID ' + item.id))
  await assert.rejects(command('memory', '--after', '0'.repeat(64)), /Cursor/)
})

// Records from an independent app, read through the bundled GitHub lens.
const { compileLenses } = await import('../src/lenses.mjs')
const { default: githubLens } = await import('../lenses/github.json', {
  with: { type: 'json' },
})
const github = compileLenses(githubLens)
const other = 'did:web:other.example.org'
const sha = (text) => createHash('sha256').update(text).digest('hex')
async function issue(n, title, bodies = [], change = {}, writer = repo) {
  const value = {
    $type: github[0].collection,
    format: 'github-conversation/1',
    sourceId: 'github.com/Issue/I_' + n,
    url: 'https://github.com/orchard/maps/issues/' + n,
    title,
    authorId: 'github.com/U_1',
    updatedAt: '2026-01-01T00:00:00Z',
    merge: [],
    description: [],
    comments: bodies.map((body, i) => ({ anchor: 'c' + i, authorId: 'U', body })),
    ...change,
  }
  const revision = await cid(value)
  const location = { space, repo: writer, collection: value.$type }
  return { ref: { ...location, rkey: sha(revision), cid: revision }, value }
}
const source = (rows) => ({
  snapshotWithCollections: async () => ({
    additional: rows,
    invalid: 0,
    members: [],
    result: { snapshot: { space, records: [] }, revisions: new Map() },
  }),
})
const ask = (rows, query) => evidence(source(rows), space, query, github)
const ferry = await issue(1, 'Ferry stop missing offline')
// Records about something else, so that the words of a question are rare.
const crowd = await Promise.all(
  Array.from({ length: 120 }, (_, n) => issue(n + 1000, 'Office chair ' + n)),
)

test('a question finds app data once its filler words are set aside', async () => {
  for (const query of [
    'why is the ferry stop missing offline',
    'Why is the ferry stop missing offline?',
    'What’s with the “missing” offline ferry stops?',
    'FERRY stop missing',
    'why isn’t the ferry’s stop() offline',
  ]) {
    const result = await ask([ferry], query)
    assert.equal(result.outcome, 'match', query)
    assert.equal(result.total, 1)
    assert.equal(result.matches[0].title, 'Ferry stop missing offline')
    assert.match(result.matches[0].citation, /^dsc1_/)
    assert.deepEqual(result.partials, [])
  }
  const { terms } = await ask([ferry], 'why is the ferry stop missing offline?')
  assert.deepEqual(terms, ['ferry', 'stop', 'missing', 'offline'])
})
test('a partial match lists found and missing terms and never counts as a match', async () => {
  const result = await ask([ferry], 'Why is the ferry timetable missing offline?')
  assert.equal(result.outcome, 'partial')
  assert.equal(result.total, 0)
  assert.deepEqual(result.matches, [])
  assert.equal(result.partialTotal, 1)
  const [hit] = result.partials
  assert.deepEqual(hit.found, ['ferry', 'missing', 'offline'])
  assert.deepEqual(hit.missing, ['timetable'])
  assert.deepEqual(hit.elsewhere, [])
  assert.equal(hit.text, 'Ferry stop missing offline')
  const { memory } = await import('../src/memory.mjs')
  const { resolveCitation } = await import('../src/memory.mjs')
  const view = await memory(source([ferry]), space, github)
  assert.equal(resolveCitation(view, hit.citation).resource.id, hit.id)
  // A full match elsewhere leads, and the weaker one stays a lead.
  const full = await issue(2, 'Ferry timetable missing offline')
  const both = await ask([ferry, full], 'Why is the ferry timetable missing offline?')
  assert.equal(both.outcome, 'match')
  assert.deepEqual([both.total, both.partialTotal], [1, 1])
  assert.deepEqual(
    both.partials.map((p) => p.id),
    [hit.id],
  )
})
test('unrelated questions, shared common words and word fragments end in none', async () => {
  const rows = [
    ferry,
    await issue(2, 'Indicate the start of a new category', ['We should plan the release.']),
  ]
  for (const query of [
    'why is the coffee machine in the kitchen broken',
    'who ordered the missing office chairs last week',
    // Two of six terms, then one of two.
    'when does the stop sell hot coffee and cake offline',
    'is the printer missing',
    // Fragments of indicate, start and category.
    'where is the cat',
    'what is an art',
    'how do we go',
    'what is it?',
    'bananas',
  ]) {
    const result = await ask(rows, query)
    assert.equal(result.outcome, 'none', query)
    assert.deepEqual([result.total, result.matches, result.partials], [0, [], []])
    assert.deepEqual(result.searched, { resources: 2, passages: 5 })
  }
})
test('terms split across one resource are partial and each one keeps its citation', async () => {
  const split = await issue(3, 'Ferry stop', ['It only happens offline.', 'Still missing.'])
  const scattered = await issue(4, 'Notes', ['A ferry.', 'A stop.', 'A chair.'])
  const result = await ask([split, scattered], 'why is the ferry stop missing offline?')
  assert.equal(result.outcome, 'partial')
  assert.equal(result.partialTotal, 1)
  const [hit] = result.partials
  assert.equal(hit.field, 'title')
  assert.deepEqual(hit.found, ['ferry', 'stop'])
  assert.deepEqual(hit.missing, [])
  assert.deepEqual(
    hit.elsewhere.map(({ term, field, anchor }) => [term, field, anchor]),
    [
      ['missing', 'comment', 'c1'],
      ['offline', 'comment', 'c0'],
    ],
  )
  assert(
    hit.elsewhere.every((e) => /^dsc1_/.test(e.citation) && e.citation !== hit.citation),
  )
  // The title describes every passage. Unconnected comments do not add up.
  const near = await ask([split], 'why is the ferry stop closed offline?')
  assert.deepEqual(near.partials[0].missing, ['closed'])
  const far = await ask(
    [await issue(5, 'Notes', ['A ferry.', 'A stop.', 'Offline.'])],
    'why is the ferry stop closed offline?',
  )
  assert.equal(far.outcome, 'none')
  // Half is enough in one passage, and two terms are always needed.
  const half = await ask([ferry], 'when does the ferry sell coffee offline?')
  assert.deepEqual(half.partials[0].found, ['ferry', 'offline'])
  assert.deepEqual(half.partials[0].missing, ['sell', 'coffee'])
  assert.equal((await ask([ferry], 'is the ferry sinking?')).outcome, 'none')
  // Terms of different resources or writers never combine.
  const apart = [await issue(6, 'Ferry'), await issue(6, 'Printer', [], {}, other)]
  assert.equal((await ask(apart, 'ferry printer')).outcome, 'none')
})
test('literal keywords, phrases and exact IDs behave as before', async () => {
  const rows = [
    ferry,
    await issue(2, 'githubSync is the worker', ['See https://example.org/a?b=1 & retry']),
  ]
  const first = async (query) => (await ask(rows, query)).matches[0]
  assert.equal((await first('hubsyn')).title, 'githubSync is the worker')
  assert.equal((await first('is the')).title, 'githubSync is the worker')
  assert.equal((await first('a?b=1 &')).field, 'comment')
  assert.equal((await first('github.com/Issue/I_1')).matchedBy, 'id')
  assert.equal((await first('github.com/Issue/I_1')).title, ferry.value.title)
})
test('partials are bounded, stable and led by the best coverage', async () => {
  const rows = await Promise.all(
    Array.from({ length: 25 }, (_, n) => issue(n + 10, 'Ferry stop missing ' + n)),
  )
  rows.push(await issue(50, 'Ferry stop missing offline'), ...crowd)
  const query = 'why is the red ferry stop missing offline'
  const result = await ask(rows, query)
  assert.equal(result.partialTotal, 26)
  assert.equal(result.partials.length, 10)
  assert(result.truncated)
  assert.deepEqual(result.partials[0].missing, ['red'])
  assert.deepEqual(await ask(rows.toReversed(), query), result)
})

const { memoryCommand } = await import('../src/evidence.mjs')
const { memory } = await import('../src/memory.mjs')
const at = (updatedAt, title = 'Ferry ' + updatedAt, more = {}, writer = repo) =>
  issue(1, title, [], { updatedAt, ...more }, writer)
async function observed(rows, lenses = github) {
  const { resources } = await memory(source(rows), space, lenses)
  const find = (row) => resources.find((r) => r.ref.cid === row.ref.cid)
  return { of: (row) => find(row).observation, find }
}
test('newer observations supersede older ones in every reader and old citations resolve', async () => {
  // Fractional seconds sort by time, not by character.
  const old = await at('2026-01-01T00:00:00Z')
  const middle = await at('2026-01-01T00:00:00.5Z')
  const latest = await at('2026-01-02T00:00:00.000Z')
  const rows = [latest, old, middle]
  const { of, find } = await observed(rows)
  const newer = [
    { id: find(latest).id, cid: latest.ref.cid, revision: latest.value.updatedAt },
  ]
  assert.deepEqual(of(old), { status: 'superseded', total: 3, newer })
  assert.deepEqual(of(middle), { status: 'superseded', total: 3, newer })
  assert.deepEqual(of(latest), { status: 'latest', total: 3 })
  assert.deepEqual(await observed(rows.toReversed()).then((o) => o.of(old)), of(old))

  const command = (...args) => memoryCommand(source(rows), space, args, github)
  const [hit] = (await command('evidence', find(old).id)).matches
  assert.equal(hit.ref.cid, old.ref.cid)
  assert.deepEqual(hit.observation, of(old))
  const quote = await command('quote', hit.citation)
  assert.equal(quote.passage.text, old.value.title)
  assert.deepEqual(quote.resource.observation, of(old))
  const pinned = await command('memory', hit.id, '--cid', old.ref.cid)
  assert.deepEqual(pinned.item.observation, of(old))
  const { items } = await command('memory', '--all')
  assert.deepEqual(items.find((i) => i.id === hit.id).observation, of(old))
  const next = await command('memory', newer[0].id, '--cid', newer[0].cid)
  assert.equal(next.item.observation.status, 'latest')
})
test('browsing alone gives an app the last revision of each source item', async () => {
  const rows = [await at('2026-01-01T00:00:00Z'), await at('2026-01-02T00:00:00Z')]
  const project = source(rows)
  const { items } = await memoryCommand(project, space, ['memory', '--all'], github)
  const row = (n) => items.find((i) => i.ref.cid === rows[n].ref.cid)
  const anchor = rows[0].value.sourceId
  assert.deepEqual(
    [0, 1].map((n) => [row(n).sourceAnchor, row(n).revision]),
    [
      [anchor, '2026-01-01T00:00:00Z'],
      [anchor, '2026-01-02T00:00:00Z'],
    ],
  )
  // Left out when the mapping gives neither.
  const silent = structuredClone(githubLens)
  delete silent.lenses[0].revision
  silent.lenses[0].passages[0].field = 'link'
  const bare = await memoryCommand(project, space, ['memory'], compileLenses(silent))
  assert.equal(bare.items.length, 2)
  for (const item of bare.items)
    assert(!('sourceAnchor' in item) && !('revision' in item), item.id)
})
const dated = (n) => `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`
const using = (rows) => {
  const run = (...args) => memoryCommand(source(rows), space, args, github)
  const idOf = async (row) =>
    (await run('memory', '--all')).items.find((i) => i.ref.cid === row.ref.cid).id
  return { run, idOf }
}
test('the list leaves out copies that a newer one replaced, and says so', async () => {
  const [old, middle, latest] = [await at(dated(1)), await at(dated(2)), await at(dated(3))]
  const single = await issue(2, 'Bus')
  const { run, idOf } = using([middle, latest, single, old])
  const list = await run('memory')
  assert.deepEqual(
    new Set(list.items.map((i) => i.ref.cid)),
    new Set([latest.ref.cid, single.ref.cid]),
  )
  assert.equal(list.total, 2)
  assert.equal(list.superseded.total, 2)
  assert.match(list.superseded.about, /newer copy.*all/)
  // An agent's display may keep only the start.
  assert.deepEqual(Object.keys(list).slice(0, 2), ['total', 'superseded'])
  const all = await run('memory', '--all')
  assert.deepEqual([all.total, all.items.length, 'superseded' in all], [4, 4, false])
  // The current copy leads to the ones that the list leaves out, the latest first.
  const { item } = await run('memory', await idOf(latest))
  const row = async (r) => ({
    ...{ id: await idOf(r), cid: r.ref.cid, revision: r.value.updatedAt },
  })
  assert.deepEqual(item.observation.older, [await row(middle), await row(old)])
  const { observation } = (await run('memory', await idOf(middle))).item
  assert.deepEqual(observation.older, [await row(old)])
  assert.deepEqual(observation.newer, [await row(latest)])
  assert(!('older' in (await run('memory', await idOf(old))).item.observation))
  assert(!('older' in (await run('memory', await idOf(single))).item.observation))
  // Without the newest copy, the one before it is current again.
  const { items } = await using([middle, old]).run('memory')
  assert.deepEqual(
    items.map((i) => i.ref.cid),
    [middle.ref.cid],
  )
})
test('an opened record says how many older copies it has, if it names only some', async () => {
  const open = async (count) => {
    const rows = []
    for (let n = 1; n <= count; n++) rows.push(await at(dated(n)))
    const { run, idOf } = using(rows)
    const { observation } = (await run('memory', await idOf(rows.at(-1)))).item
    assert.equal(observation.older[0].revision, dated(count - 1))
    return [observation.older.length, observation.olderTotal]
  }
  assert.deepEqual(await open(21), [20, undefined])
  assert.deepEqual(await open(24), [20, 23])
})
test('copies in an unknown order all stay in the list', async () => {
  const tied = [await at(dated(2), 'One'), await at(dated(2), 'Two')]
  const undated = await at('yesterday')
  const list = await using([...tied, undated, await at(dated(1))]).run('memory')
  assert.equal(list.total, 3)
  assert.equal(list.superseded.total, 1)
})
test('two pages have every item once, also if a newer copy arrives between them', async () => {
  const rows = []
  for (let n = 0; n < 70; n++)
    for (const d of n % 3 ? [1] : [1, 2])
      rows.push(await issue(n, 'Ferry ' + n, [], { updatedAt: dated(d) }))
  const { run } = using(rows)
  const anchors = (page) => page.items.map((i) => i.sourceAnchor)
  const first = await run('memory')
  assert.deepEqual([first.items.length, first.total, first.truncated], [50, 70, true])
  const next = ['memory', '--after', first.next]
  const second = await run(...next)
  assert.equal(second.truncated, false)
  assert.equal(new Set([...anchors(first), ...anchors(second)]).size, 70)
  assert.equal(second.items.length, 20)
  // Whichever item changes meanwhile, and wherever the ID of its new copy sorts.
  for (const seen of anchors(second)) {
    const n = +seen.split('_').at(-1)
    for (const words of ['a', 'b', 'c']) {
      const newer = await issue(n, words, [], { updatedAt: dated(3) })
      const later = await using([...rows, newer]).run(...next)
      const found = later.items.filter((i) => i.sourceAnchor === seen)
      assert.deepEqual(
        found.map((i) => i.ref.cid),
        [newer.ref.cid],
        seen,
      )
      assert.equal(later.items.length, 20)
    }
  }
  // The last row of a page can be out of date by the time of the next one.
  const last = +anchors(first).at(-1).split('_').at(-1)
  const newer = await issue(last, 'Ferry', [], { updatedAt: dated(4) })
  const later = anchors(await using([...rows, newer]).run(...next))
  assert(anchors(second).every((a) => later.includes(a)))
  const whole = await run('memory', '--all')
  const rest = await run('memory', '--all', '--after', whole.next)
  assert.deepEqual(await run('memory', '--after', whole.next, '--all'), rest)
  assert.equal(new Set([...whole.items, ...rest.items].map((i) => i.id)).size, 94)
})
test('one command opens several records, each as it opens alone', async () => {
  const rows = [await at(dated(1)), await at(dated(2)), await issue(2, 'Bus', ['Late'])]
  const { run, idOf } = using(rows)
  const ids = await Promise.all(rows.map(idOf))
  const { showing, items, ...meta } = await run('memory', ...ids)
  assert.match(showing, /^Shows 3 records\b.*file/)
  assert(!('missing' in meta))
  for (const [i, id] of ids.entries()) {
    const single = await run('memory', id)
    assert.deepEqual({ ...meta, ...items[i] }, single)
  }
  // An ID that is given twice opens once, where it stood first.
  assert.match((await run('memory', ids[0], ids[0])).showing, /^Shows 1 record\b/)
  const [a, b] = ids
  const again = await run('memory', b, a, b)
  assert.deepEqual(
    again.items.map((i) => i.item.id),
    [b, a],
  )
})
test('the records that are there open without the others', async () => {
  const row = await issue(1, 'Ferry')
  const { run, idOf } = using([row])
  const id = await idOf(row)
  const [none, nor] = ['0'.repeat(64), 'f'.repeat(64)]
  const { showing, missing, items } = await run('memory', none, id, nor)
  assert.match(showing, /^Shows 1 of 3 records/)
  assert.deepEqual(missing.ids, [none, nor])
  assert.match(missing.about, /say that you couldn't read/)
  assert.doesNotMatch(missing.about, /later/)
  assert.deepEqual(
    items.map((i) => i.item.id),
    [id],
  )
  await assert.rejects(run('memory', none, nor), (error) => {
    assert.match(error.message, /None of these.*say that you couldn't read/)
    return isRefusal(error)
  })
  // Where part of the Space could not be read, they may be there later.
  const partly = async (...args) => {
    const project = source([row])
    const read = await project.snapshotWithCollections()
    read.result.omitted = 1
    project.snapshotWithCollections = async () => read
    return memoryCommand(project, space, ['memory', ...args], github)
  }
  assert.match((await partly(id, none)).missing.about, /later/)
  await assert.rejects(partly(none, nor), (error) => !isRefusal(error))
})
test('one command opens several citations, each as it opens alone', async () => {
  const rows = [
    await issue(1, 'Ferry', ['Late', 'Later']),
    await issue(2, 'Bus', ['Early']),
  ]
  const { run } = using(rows)
  const found = []
  for (const words of ['later', 'early', 'ferry'])
    found.push((await run('search', words)).matches[0].citation)
  const { showing, items, ...meta } = await run('quote', ...found)
  assert.match(showing, /^Shows 3 citations\b.*file/)
  assert(!('missing' in meta))
  for (const [i, citation] of found.entries())
    assert.deepEqual({ ...meta, ...items[i] }, await run('quote', citation))
  // The words come before what the whole Space has in common, as with one.
  const text = JSON.stringify(await run('quote', ...found))
  assert(text.indexOf(found[0]) < text.indexOf('"automaticSharing"'))
  assert(!text.includes('"catalog"'))
  // One that is given twice opens once, where it stood first.
  const [a, b] = found
  assert.match((await run('quote', a, a)).showing, /^Shows 1 citation\b/)
  assert.deepEqual(
    (await run('quote', b, a, b)).items.map((i) => i.passage.citation),
    [b, a],
  )
})
test('the citations that open are shown without the others', async () => {
  const row = await issue(1, 'Ferry')
  const { run } = using([row])
  const { citation } = (await run('search', 'ferry')).matches[0]
  const [none, nor] = ['0', 'f'].map((n) => 'dsc1_' + n.repeat(64))
  const { showing, missing, items } = await run('quote', none, citation, nor)
  assert.match(showing, /^Shows 1 of 3 citations/)
  assert.deepEqual(missing.citations, [none, nor])
  assert.match(missing.about, /say that you couldn't read/)
  assert.doesNotMatch(missing.about, /later/)
  assert.equal(items[0].passage.citation, citation)
  await assert.rejects(run('quote', none, nor), (error) => {
    assert.match(error.message, /None of these citations.*switched off.*couldn't read/)
    return isRefusal(error)
  })
  const partly = async (...args) => {
    const project = source([row])
    const read = await project.snapshotWithCollections()
    read.result.omitted = 1
    project.snapshotWithCollections = async () => read
    return memoryCommand(project, space, ['quote', ...args], github)
  }
  assert.match((await partly(citation, none)).missing.about, /later/)
  await assert.rejects(partly(none, nor), (error) => !isRefusal(error))
  // What can't be a citation is refused by name, before anything is read.
  const refuse = (args, reason) =>
    assert.rejects(memoryCommand({}, space, ['quote', ...args], github), reason)
  await refuse([citation, none.slice(0, 12)], /"dsc1_0{7}" isn't a whole.*7 of 64/)
  await refuse(
    [citation, sha('x')],
    /isn't a citation. If it is the ID of a record.*droidspace memory/,
  )
  await refuse([citation, 'ferry'], /"ferry" isn't a citation/)
  const many = Array.from({ length: 21 }, (_, n) => 'dsc1_' + sha('' + n))
  await refuse(many, /up to 20 citations, and these are 21/)
})
test('the count of citations says how many are held back', async () => {
  const { everything, limitedSpace, mapping } = limited
  const s = limitedSpace(space, owner, [repo])
  await s.install(await s.offer(await s.lens(repo, mapping()), [everything]), 'everything')
  await s.record(repo, limited.issue())
  const run = (...args) => memoryCommand(s.project, space, args, [])
  const [item] = (await run('memory')).items
  const { passages } = (await run('memory', item.id)).item
  const [words, review] = ['body', 'review'].map(
    (field) => passages.find((p) => p.field === field).citation,
  )
  const narrow = await s.offer(await s.lens(repo, mapping()), [limited.conversation])
  await s.install(narrow, 'conversation')
  const none = 'dsc1_' + '0'.repeat(64)
  const { showing, items } = await run('quote', words, review, none)
  assert.equal(items[1].status, 'held-back')
  assert.match(
    showing,
    /^Shows 2 of 3 citations\. 1 of them is held back, so its words are not shown\. If/,
  )
  assert.doesNotMatch((await run('quote', words, words)).showing, /held back/)
  assert.match((await run('quote', review, review)).showing, /1 citation\. It is held back/)
})
test('a request for several records says what is wrong with it', async () => {
  const { run } = using([await issue(1, 'Ferry')])
  const ids = Array.from({ length: 21 }, (_, n) => sha('' + n))
  const [a, b] = ids
  await assert.rejects(run('memory', ...ids), /up to 20 .*21/)
  await assert.rejects(run('memory', ...ids.slice(1), b), /None of these/)
  await assert.rejects(run('memory', a, b.slice(0, 10)), /"[0-9a-f]{10}".*64/)
  await assert.rejects(run('memory', a, b, '--cid', 'x'), /--cid.*one/)
  // A flag of the list, wherever it stands.
  for (const [flag, ...args] of [
    ['--all', a, '--all'],
    ['--all', '--all', a],
    ['--all', a, b, '--all'],
    ['--all', a, '--cid', 'x', '--all'],
    ['--after', a, '--after', b],
    ['--after', a, b, '--after', b],
    ['--after', a, '--after'],
  ])
    await assert.rejects(run('memory', ...args), (error) => {
      assert.match(error.message, new RegExp(`^${flag} is only for the list`), args.join())
      assert.doesNotMatch(error.message, /\n|whole ID/)
      return isRefusal(error)
    })
  for (const args of [['--all', '--all'], ['--after'], ['--every']])
    await assert.rejects(run('memory', ...args), UsageError)
})
test('only the same writer, collection and source anchor can supersede a record', async () => {
  const mine = await at('2026-01-01T00:00:00Z')
  const theirs = await at('2027-01-01T00:00:00Z', 'Ferry', {}, other)
  const unrelated = await at('2027-01-01T00:00:00Z', 'Ferry', { sourceId: 'elsewhere' })
  const moved = await at('2027-01-01T00:00:00Z', 'Ferry', { $type: 'org.example.copy' })
  const copy = structuredClone(githubLens)
  copy.lenses.push({ ...copy.lenses[0], collection: 'org.example.copy' })
  const rows = [mine, theirs, unrelated, moved]
  const { of } = await observed(rows, compileLenses(copy))
  for (const row of rows) assert.deepEqual(of(row), { status: 'only', total: 1 })
  // Bundled connectors have no source convention, so nothing is claimed.
  const { resources } = await memory(api([await entry(1)]), space)
  assert(resources.every((r) => !('observation' in r)))
})
test('ties, missing and malformed revisions are reported and never ordered', async () => {
  const old = await at('2026-01-01T00:00:00Z')
  const a = await at('2026-01-02T00:00:00Z', 'Ferry A')
  const b = await at('2026-01-02T00:00:00.000Z', 'Ferry B')
  const tie = await observed([old, a, b])
  const twins = [a, b].map((row) => tie.find(row).id).sort()
  assert.deepEqual(
    tie.of(old).newer.map((n) => n.id),
    twins,
  )
  for (const row of [a, b])
    assert.deepEqual(tie.of(row), { status: 'unordered', total: 3, reason: 'tie' })
  for (const revision of [
    'yesterday',
    'rev-1',
    '2026-01-05',
    '2026-02-30T00:00:00Z',
    '2026-01-05T00:00:00',
    '2026-01-05T00:00:00+02:00',
  ]) {
    const odd = await at(revision)
    const { of } = await observed([old, a, odd])
    assert.deepEqual(of(odd), { status: 'unordered', total: 3, reason: 'malformed' })
    assert.equal(of(old).status, 'superseded')
    // Something unordered might be newer, so say so next to the latest.
    assert.deepEqual(of(a), { status: 'latest', total: 3, unordered: 1 })
  }
  const silent = structuredClone(githubLens)
  delete silent.lenses[0].revision
  const { of } = await observed([old, a], compileLenses(silent))
  for (const row of [old, a])
    assert.deepEqual(of(row), { status: 'unordered', total: 2, reason: 'missing' })
})

// A Space whose owner selected these lens releases in turn.
const { release, nextInstallation, installationKey } = await import('../src/catalog.mjs')
const { installationCollection, releaseCollection } = await import('../src/namespace.mjs')
const owner = 'did:web:project.example.org'
const remap = (version, equals = 'github-conversation/' + version) => {
  const document = structuredClone(githubLens)
  Object.assign(document.lenses[0], { version, when: { path: 'format', equals } })
  return JSON.stringify(document)
}
async function published(json, publisher = repo) {
  const { value, lens } = release(space, json)
  const location = { space, repo: publisher, collection: releaseCollection }
  return { ref: { ...location, rkey: lens.digest, cid: await cid(value) }, value, lens }
}
async function selected(...chosen) {
  const rows = []
  let head
  for (const { lens, ref } of chosen) {
    const pin = { ...lens, publisher: ref.repo, releaseCid: ref.cid }
    const value = nextInstallation(space, pin, head, true)
    head = { ...value, cid: await cid(value) }
    const rkey = installationKey(lens.collection, value.sequence)
    const location = { space, repo: owner, collection: installationCollection }
    rows.push({ ref: { ...location, rkey, cid: head.cid }, value })
  }
  const last = rows.at(-1)
  return [...rows, { ...last, ref: { ...last.ref, rkey: last.ref.rkey.slice(0, 64) } }]
}
function catalogued(rows, writers = [repo, other]) {
  const pick = (names) => rows.filter((row) => names.includes(row.ref.collection))
  return {
    snapshotWithCollections: async (schemas, discover) => {
      const chosen = [...schemas, ...discover(pick)]
      return {
        additional: rows.filter((row) => chosen.some((s) => s.matches(row.value))),
        invalid: 0,
        members: writers.map((did) => ({ did, read: true, write: true })),
        result: { snapshot: { space, records: [] }, revisions: new Map() },
      }
    },
  }
}
test('a citation made under an earlier mapping resolves with a label, for quote only', async () => {
  const [one, two] = [await published(remap(1)), await published(remap(2))]
  const old = await at('2026-01-01T00:00:00Z', 'Ferry stop missing')
  const current = await at('2026-01-02T00:00:00Z', 'Ferry stop restored', {
    format: 'github-conversation/2',
  })
  const run = (rows, args, writers) =>
    memoryCommand(catalogued(rows, writers), space, args, [])
  const before = [old, one, ...(await selected(one))]
  const [hit] = (await run(before, ['evidence', 'Ferry stop missing'])).matches
  const quote = ['quote', hit.citation]
  assert(!('earlierMapping' in (await run(before, quote))))

  const after = [old, current, one, two, ...(await selected(one, two))]
  const found = await run(after, quote)
  assert.equal(found.passage.text, 'Ferry stop missing')
  assert.equal(found.passage.citation, hit.citation)
  assert.equal(found.resource.ref.cid, old.ref.cid)
  assert.equal(found.resource.lens.digest, one.lens.digest)
  assert.deepEqual(found.earlierMapping, {
    version: 1,
    digest: one.lens.digest,
    publisher: repo,
    current: { version: 2, digest: two.lens.digest },
  })
  // The record is still superseded by one that only the new mapping can read.
  assert.equal(found.resource.observation.status, 'superseded')
  assert.equal(found.resource.observation.newer[0].cid, current.ref.cid)
  // Search and browsing keep to the current mapping.
  assert.equal((await run(after, ['evidence', 'Ferry stop missing'])).total, 0)
  assert.equal((await run(after, ['memory'])).total, 1)
  await assert.rejects(run(after, ['memory', hit.id]), /unavailable/)

  const fails = (rows, writers) =>
    assert.rejects(run(rows, quote, writers), /Citation unavailable/)
  const lookalike = await published(remap(1), other)
  const pinned = await selected(one, two)
  // Published by the same writer, but the owner never chose it.
  await fails([old, one, two, ...(await selected(two))])
  // Chosen from another writer, then replaced by the active publisher's.
  await fails([old, one, two, lookalike, ...(await selected(lookalike, two))])
  // A broken selection history proves nothing.
  await fails([old, one, two, ...pinned.slice(1)])
  // Nobody but the active publisher can supply the earlier mapping.
  await fails([old, two, lookalike, ...pinned])
  await fails(after, [other])
  // The exact record, its writer and the owner's current selection still count.
  const edited = structuredClone(old)
  edited.ref.cid = current.ref.cid
  await fails([edited, one, two, ...pinned])
  const moved = structuredClone(old)
  moved.ref.repo = other
  await fails([moved, one, two, ...pinned])
  await fails([current, one, two, ...pinned])
  await fails([old, one, two])
  await assert.rejects(
    memoryCommand(catalogued(after), space, quote, compileLenses(JSON.parse(remap(3)))),
    /Citation unavailable/,
  )
})
test('an earlier mapping reads both ways and tries a bounded number of releases', async () => {
  const [one, two] = [
    await published(remap(1)),
    await published(remap(2, 'github-conversation/1')),
  ]
  const old = await at('2026-01-01T00:00:00Z', 'Ferry stop missing')
  const newer = await at('2026-01-02T00:00:00Z', 'Ferry stop restored')
  const run = (rows, ...args) => memoryCommand(catalogued(rows), space, args, [])
  const [hit] = (await run([old, one, ...(await selected(one))], 'evidence', 'missing'))
    .matches
  const rows = [old, newer, one, two, ...(await selected(one, two))]
  const { resource } = await run(rows, 'quote', hit.citation)
  assert.equal(resource.observation.newer[0].cid, newer.ref.cid)
  // The 16 most recent choices are tried.
  const more = await Promise.all(
    Array.from({ length: 16 }, (_, n) => published(remap(n + 3))),
  )
  const base = [old, one, two, ...more]
  const at16 = await selected(one, ...more.slice(1), two)
  await run([...base, ...at16], 'quote', hit.citation)
  const at17 = await selected(one, ...more, two)
  await assert.rejects(
    run([...base, ...at17], 'quote', hit.citation),
    /Citation unavailable/,
  )
})
test('app status stays with the records of its own publisher and collection', async () => {
  const mine = await at('2026-01-01T00:00:00Z', 'Ferry one')
  const theirs = await at('2026-01-01T00:00:00Z', 'Ferry two', {}, other)
  const view = await memory(source([mine, theirs]), space, github)
  const { queryMemory } = await import('../src/memory.mjs')
  const app = { collection: github[0].collection, publisher: repo, name: 'Issues' }
  const apps = [{ ...app, version: 1, status: 'installed', report: null }]
  const { matches } = queryMemory({ ...view, apps }, 'ferry')
  const statuses = matches.map((m) => [m.ref.repo, m.app?.status])
  assert.deepEqual(statuses.sort(), [
    [other, undefined],
    [repo, 'installed'],
  ])
})
test('an app record in an older project type cannot block reading', async () => {
  const legacy = 'at:space/did:web:project.example.org/app.getbb.project/lab'
  const stray = { ref: { space: legacy, repo }, value: {} }
  const project = {
    snapshotWithCollections: async (schemas, discover) => {
      discover(() => [stray])
      return {
        additional: [],
        invalid: 0,
        members: [],
        result: { snapshot: { space: legacy, records: [] }, revisions: new Map() },
      }
    },
  }
  assert.deepEqual((await memory(project, legacy)).apps, [])
})

test('a match on a title alone lists the passages that may hold the answer', async () => {
  const long =
    'Washed pieces failed as well. ' + 'A thinner second coat fixed it. '.repeat(20)
  const bodies = ['Seen again.', long, 'Short.', 'A bit longer.', 'Dust?', 'Mine too.']
  const row = await issue(1, 'Glaze crawled on tall forms', bodies)
  const [hit] = (await ask([row], 'why did the glaze crawl')).matches
  assert.equal(hit.field, 'title')
  const { others, total } = hit.titleOnly
  assert.equal(total, 7)
  assert.deepEqual(
    others.map((p) => p.anchor),
    ['c1', 'github.com/Issue/I_1', 'c3', 'c0', 'c5'],
  )
  assert.equal(others[0].field, 'comment')
  assert(others[0].clipped && others[0].text.length < 210)
  assert.match(others[0].text, /… \[cut off: open it before you rely on this\]$/)
  assert(long.startsWith(others[0].text.split('…')[0]))
  const opened = await memoryCommand(
    source([row]),
    space,
    ['quote', others[0].citation],
    github,
  )
  assert.equal(opened.passage.text, long)

  // The answer is quoted when a comment matches too, and an ID asks no question.
  const told = await issue(2, 'Glaze crawled', ['The glaze crawled because of dust.'])
  for (const m of (await ask([told], 'why did the glaze crawl')).matches)
    assert(!('titleOnly' in m), m.field)
  const [exact] = (await ask([row], row.value.sourceId)).matches
  assert(!('titleOnly' in exact))
  // A lead whose words are all in the title says so too.
  const [lead] = (await ask([row], 'why did the glaze crawl yesterday')).partials
  assert.equal(lead.titleOnly.others[0].anchor, 'c1')
  const [spread] = (await ask([told], 'why did the glaze crawl yesterday')).partials
  assert(!('titleOnly' in spread))
})
test('a partial hit on a title points into the record, and a passage comes before it', async () => {
  const query = 'why did the glaze crawl on tall jars yesterday'
  // One word of the title is in a comment too, which is not an answer yet.
  const row = await issue(1, 'Glaze crawled on tall jars', [
    'Washed.',
    'The tall ones fail.',
  ])
  row.value.comments[1].authorId = 'U_wren'
  const [hit] = (await ask([row], query)).partials
  assert.equal(hit.field, 'title')
  // The passage that shares a word comes first.
  const [first] = hit.titleOnly.others
  assert.deepEqual([first.anchor, first.authorId], ['c1', 'U_wren'])
  assert.equal(hit.titleOnly.total, 3)
  // If a comment has as many of the words, quote that and not the title.
  const told = await issue(2, 'Glaze crawled on jars', ['The glaze crawled on wet jars.'])
  const [better] = (await ask([told], query)).partials
  assert.equal(better.field, 'comment')
  assert(!('titleOnly' in better))
})
test('a handoff that fills the results still shows the matching records it cites', async () => {
  const cause = await issue(1, 'Ferry stop missing', [
    'The cache drops it after nine days.',
  ])
  const { citation } = (await ask([cause], 'nine days')).matches[0]
  const aside = await issue(2, 'Office chairs')
  const unrelated = (await ask([aside], 'office chairs')).matches[0].citation
  const text = `Handoff: why the ferry stop is missing offline. See ${citation} and ${unrelated}.`
  const notes = Object.fromEntries(
    Array.from({ length: 12 }, (_, n) => [
      'note' + n,
      { kind: 'observation', createdAt: day(1), text },
    ]),
  )
  const project = await conversation(notes, [cause, aside])
  const run = (query) => memoryCommand(project, space, ['evidence', query], github)
  const full = await run('why is the ferry stop missing offline')
  assert.equal(full.matches.length, 10)
  assert(full.matches.every((m) => m.source === 'droidspace'))
  // Once, on the first hit that cites it. The chairs match nothing.
  const listed = full.matches.flatMap((m) => m.citedMatches ?? [])
  assert.equal(listed.length, 1)
  const [{ ref: found, ...entry }] = listed
  assert.equal(found.cid, cause.ref.cid)
  assert.deepEqual(entry, {
    citation,
    text: 'The cache drops it after nine days.',
    authorId: 'U',
    sharedBy: repo,
    title: 'Ferry stop missing',
    id: recordId(cause.ref),
    clipped: false,
  })
  assert(full.matches[0].citedMatches)
  // Not repeated if the record is among the results anyway.
  const { matches } = await memoryCommand(
    await conversation({ one: notes.note0 }, [cause, aside]),
    space,
    ['evidence', 'ferry stop missing'],
    github,
  )
  assert(matches.some((m) => m.id === recordId(cause.ref)))
  assert(!matches.some((m) => m.citedMatches))
})
test('a cited question is listed, also if a reply stands for it', async () => {
  const past = {
    asked: { kind: 'question', createdAt: day(1), text: 'Why is the ferry stop missing?' },
    reply: { createdAt: day(2), text: 'Interesting!', replies: 'asked' },
  }
  const chairs = Array.from({ length: 20 }, (_, n) => [
    'chair' + n,
    { createdAt: day(1), text: 'Office chair ' + n },
  ])
  const query = 'why is the ferry stop missing offline'
  const messages = { ...past, ...Object.fromEntries(chairs) }
  const { citation } = (
    await memoryCommand(await conversation(messages), space, ['evidence', 'missing'], [])
  ).matches[0]
  for (let n = 0; n < 12; n++)
    messages['note' + n] = {
      createdAt: day(3),
      text: `Handoff: ${query}. See ${citation}.`,
    }
  const project = await conversation(messages)
  const { matches } = await memoryCommand(project, space, ['evidence', query], [])
  assert.equal(matches.length, 10)
  const listed = matches.flatMap((m) => m.citedMatches ?? [])
  assert.deepEqual(
    listed.map((m) => m.text),
    [past.asked.text],
  )
})
test('a record that repeats the question does not hide its evidence', async () => {
  const rows = [
    await issue(1, 'Handoff: why the ferry stop is missing offline', ['Done.']),
    ...(await Promise.all(
      Array.from({ length: 7 }, (_, n) =>
        issue(n + 2, 'Ferry stop ' + n, ['The cache drops it.', 'It is missing.']),
      ),
    )),
    await issue(20, 'Office chairs', ['One is missing.']),
    ...crowd,
  ]
  const query = 'why is the ferry stop missing offline'
  const result = await ask(rows, query)
  assert.deepEqual([result.outcome, result.total, result.partialTotal], ['match', 1, 7])
  assert.equal(result.partials.length, 5)
  assert(result.truncated)
  assert.equal(result.note, filesFirst)
  const [hit] = result.matches
  assert(result.partials.every((p) => p.id !== hit.id && p.title.startsWith('Ferry stop')))
  assert.deepEqual(result.partials[0].missing, ['offline'])
  assert.deepEqual(await ask(rows.toReversed(), query), result)
  // Unrelated questions still end in none.
  const none = await ask(rows, 'who ordered the coffee machine')
  assert.deepEqual([none.outcome, none.matches, none.partials], ['none', [], []])
  assert.match(none.note, /Try the words the source would use/)
})
// Copies of one issue. Every record that these tests search is one, so that each count is exact.
const copy = (n, day, title, comments = [], more = {}) =>
  issue(n, title, comments, { updatedAt: `2026-01-0${day}T00:00:00Z`, ...more })
const revisions = (hits) => hits.map((hit) => [hit.revision, hit.observation.status])
const jan = (day) => `2026-01-0${day}T00:00:00Z`
test('an older copy is no result, whatever words it has', async () => {
  const rows = [
    await copy(1, 1, 'Ferry stop missing', ['Nobody has looked.']),
    await copy(1, 2, 'Ferry stop missing', ['The signpost fell over.']),
    await copy(1, 3, 'Ferry stop missing', ['The signpost stands again.']),
  ]
  const found = await ask(rows, 'ferry stop missing')
  assert.deepEqual(revisions(found.matches), [[jan(3), 'latest']])
  // How many copies there are is said beside the result, so nothing else counts them.
  assert.equal(found.matches[0].observation.total, 3)
  assert.deepEqual([found.total, found.truncated, 'next' in found], [1, false, false])
  assert.match(found.showing, /1 result\b/)
  assert.deepEqual(await ask(rows.toReversed(), 'ferry stop missing'), found)
  assert.equal(found.searched.resources, 1)

  // Somebody took these words out, perhaps on purpose. A question that repeats them must
  // not learn that they were there either.
  const never = await ask([rows.at(-1)], 'signpost fell')
  const gone = await ask(rows, 'signpost fell')
  assert.deepEqual([gone.outcome, never.outcome], ['none', 'none'])
  assert.equal((await ask(rows, 'nobody has looked')).outcome, 'none')
  const both = await ask(rows, 'signpost')
  assert.deepEqual(revisions(both.matches), [[jan(3), 'latest']])

  // The same for results that have only some of the words, and for leads.
  const more = await ask(
    [...rows, ...crowd],
    'why is the red ferry stop missing, fell over',
  )
  assert.equal(more.outcome, 'partial')
  assert.deepEqual(revisions(more.partials), [[jan(3), 'latest']])
  // But for the number of copies, the answer is the one of a Space that never had them.
  const plain = (answer) =>
    JSON.stringify(answer).replaceAll(/{"status":"(only|latest)","total":\d}/g, '')
  const without = await ask(
    [rows.at(-1), ...crowd],
    'why is the red ferry stop missing, fell over',
  )
  assert.equal(plain(more), plain(without))
  const long =
    'Who looked at the signpost on the quay during frost, gales, drought, hail and thaw?'
  const weak = await ask([...rows, ...crowd], long)
  const all = [...weak.matches, ...weak.partials, ...(weak.leads ?? [])]
  assert(all.every((hit) => hit.observation.status !== 'superseded'))
  assert.doesNotMatch(JSON.stringify([gone, both, more, weak]), /fell over|has looked/)
})
test('an older copy is a result for its ID, and an unclear order leaves nothing out', async () => {
  const old = await copy(1, 1, 'Ferry stop missing')
  const id = recordId(old.ref)
  const newest = await copy(1, 2, 'Ferry stop missing', ['See ' + id])
  const { matches } = await ask([old, newest], id)
  assert.deepEqual(revisions(matches), [
    [jan(1), 'superseded'],
    [jan(2), 'latest'],
  ])
  // The newest record can't be read, so nobody knows that this is a copy.
  const broken = structuredClone(newest)
  delete broken.value.title
  const left = await ask([old, broken], 'ferry stop missing')
  assert.deepEqual([left.omitted, left.total], [1, 1])
  assert.deepEqual(revisions(left.matches), [[jan(1), 'only']])
  // Which one is the newest isn't known.
  const twin = await copy(1, 2, 'Ferry stop missing', ['Seen twice.'])
  assert.equal((await ask([newest, twin], 'ferry stop missing')).total, 2)
})
test('what an app could not refresh is found by the notice, not by its old words', async () => {
  // Nobody can tell whether it was deleted or whether the app lost access.
  const rows = [
    await copy(1, 1, 'Ferry stop missing', ['The signpost fell over.']),
    await copy(1, 2, 'MAP-1 could not be refreshed'),
  ]
  assert.equal((await ask(rows, 'signpost fell over')).outcome, 'none')
  const [notice] = (await ask(rows, 'MAP-1')).matches
  assert.deepEqual(notice.observation, { status: 'latest', total: 2 })
  const { item } = await memoryCommand(source(rows), space, ['memory', notice.id], github)
  assert.deepEqual(
    item.observation.older.map((o) => o.id),
    [recordId(rows[0].ref)],
  )
})
test('pages reach each result once, and older copies take no place on them', async () => {
  const rows = []
  for (let n = 1; n <= 14; n++)
    for (const day of [1, 2, 3])
      rows.push(await copy(n, day, 'Ferry stop missing', day === 1 ? ['Ferry sunk'] : []))
  const run = (...after) =>
    memoryCommand(source(rows), space, ['evidence', ...after, 'ferry'], github)
  const first = await run()
  assert.deepEqual([first.matches.length, first.total], [10, 14])
  const second = await run('--after', first.next)
  assert.deepEqual([second.matches.length, 'next' in second], [4, false])
  const seen = [...first.matches, ...second.matches]
  assert(seen.every((hit) => hit.observation.status === 'latest'))
  assert.equal(new Set(seen.map((hit) => hit.citation)).size, 14)
})
test('older copies take no place from the results beside a match', async () => {
  const rows = [...crowd]
  for (let day = 1; day <= 6; day++) rows.push(await copy(1, day, 'Red ferry stop missing'))
  for (let n = 11; n <= 14; n++) rows.push(await copy(n, 1, 'Red ferry missing'))
  const found = await ask(rows, 'red ferry stop missing')
  assert.deepEqual([found.matches.length, found.total], [1, 1])
  assert.equal(found.partials.length, 4)
})
test('a message that cites an older copy does not bring its old words back', async () => {
  const old = await copy(1, 1, 'Run the valves four minutes')
  const newest = await copy(1, 2, 'Run the valves four minutes')
  const { citation } = (await ask([old], 'Run the valves')).matches[0]
  const text = `Run the valves four minutes today, as in ${citation}.`
  // Enough of them that the issue itself is on a later page.
  const said = { kind: 'observation', createdAt: day(1), text }
  const run = async (count, rows, query = 'valves') =>
    memoryCommand(
      await conversation(
        Object.fromEntries(
          Array(count)
            .keys()
            .map((n) => ['said' + n, said]),
        ),
        rows,
      ),
      space,
      ['evidence', query],
      github,
    )
  const found = await run(1, [old, newest])
  const hit = found.matches.find((m) => m.messageId)
  assert.equal(found.total, 2)
  assert(!('citedMatches' in hit))
  // It still says that its source is out of date.
  assert.equal(hit.supersededCitations.items[0].id, recordId(old.ref))
  const cites = (answer) => answer.matches.flatMap((m) => m.citedMatches ?? [])
  // What the newest one still says can stand beside the message.
  const all = 'run the valves four minutes today'
  const crowded = await run(12, [old, newest], all)
  assert(!crowded.matches.some((m) => !m.messageId))
  assert.deepEqual(
    cites(crowded).map((c) => c.citation),
    [citation],
  )
  // What it doesn't say any more can't.
  const other = await copy(1, 2, 'Run the valves ninety seconds')
  assert.equal((await run(1, [old, other])).total, 2)
  assert.deepEqual(cites(await run(12, [old, other], all)), [])
  // Whoever reads the message can still open what it rests on.
  const quote = ['quote', citation]
  const { passage } = await memoryCommand(source([old, other]), space, quote, github)
  assert.equal(passage.text, 'Run the valves four minutes')
})

// Native messages in two threads. Each citation names the current revision.
async function conversation(rows, additional = []) {
  const records = Object.entries(rows).map(
    ([rkey, { thread = 'one', cites, replies, ...value }]) => ({
      repo,
      collection: collections[rkey.startsWith('git') ? 2 : 1],
      rkey,
      value: {
        ...value,
        thread: { space, repo, collection: collections[0], rkey: thread },
        ...(replies && { replyTo: { space, ...message, rkey: replies } }),
        ...(cites && { citations: cites.map((rkey) => ({ space, ...message, rkey })) }),
      },
    }),
  )
  for (const rkey of ['one', 'two'])
    records.push({ repo, collection: collections[0], rkey, value: { title: rkey } })
  const revisions = new Map()
  for (const row of records)
    revisions.set(identity({ space, ...row }), await cid({ text: row.rkey }))
  return {
    snapshotWithCollections: async () => ({
      additional,
      invalid: 0,
      members: [],
      result: { snapshot: { space, records }, revisions },
    }),
  }
}
const day = (n) => '2026-01-0' + n + 'T00:00:00.000Z'
test('a decision shows the later messages that cite it, wherever it is read', async () => {
  const decision = {
    kind: 'decision',
    text: 'Keep the retry queue on the phone',
    createdAt: day(1),
  }
  const finding = {
    thread: 'two',
    kind: 'observation',
    text: 'The battery drained overnight',
    speaker: 'user',
    createdAt: day(2),
    cites: ['decision'],
  }
  const revision = await cid({ text: 'decision' })
  const slack = await entry(1, 'Offline trips lose edits', {
    target: { ...target, cid: revision },
  })
  const project = await conversation({ decision, finding }, [slack])
  const command = (...args) => memoryCommand(project, space, args, [])
  const [found] = (await command('evidence', 'battery drained')).matches
  assert(!('followups' in found), 'nothing cites the finding')
  const followups = {
    total: 1,
    items: [{ id: found.id, cid: found.ref.cid, kind: 'observation' }],
  }

  const bare = ({ total, items }) => ({
    total,
    items: items.map(({ id, cid, kind }) => ({ id, cid, kind })),
  })
  // A result shows what the later message says, so nobody passes over a bare ID.
  const [hit] = (await command('evidence', 'retry queue')).matches
  assert.deepEqual(bare(hit.followups), followups)
  const [said] = hit.followups.items
  assert.deepEqual(
    [said.text, said.clipped, said.speaker, said.createdAt, said.citation, said.sharedBy],
    [finding.text, false, found.speaker, day(2), found.citation, repo],
  )
  assert.match(said.author, /speaker is only a role/)
  // The two times tell which came first.
  assert.deepEqual([hit.createdAt, found.createdAt], [day(1), day(2)])
  const [weak] = (await command('evidence', 'why is the retry queue broken')).partials
  assert.deepEqual([weak.id, weak.followups], [hit.id, hit.followups])
  const linked = await command('evidence', 'offline trips')
  assert.equal(linked.matches[0].source, 'slack')
  assert(!('followups' in linked.matches[0]))
  assert.equal(linked.contexts[0].id, hit.id)
  assert.deepEqual(linked.contexts[0].followups, hit.followups)

  const { items } = await command('memory')
  assert.deepEqual(items.find((i) => i.id === hit.id).followups, followups)
  assert.equal(items.filter((i) => i.followups).length, 1)
  // Opening the record shows what the later message says, so nobody has to open that too.
  const opened = (await command('memory', hit.id)).item.followups
  const [{ record, ...item }] = opened.items
  assert.deepEqual({ ...opened, items: [item] }, followups)
  assert.deepEqual([record.kind, record.text], ['observation', finding.text])
  assert.equal(record.createdAt, day(2))
  assert.equal((await command('quote', record.citation)).resource.id, found.id)
  const quote = await command('quote', hit.citation)
  assert.deepEqual(quote.resource.followups, opened)
})
test('later words stand early in a result, and repeats of them are short', async () => {
  const decision = (n) => ({
    kind: 'decision',
    text:
      'Keep retry queue ' +
      n +
      ' on the phone. ' +
      'It works without a network. '.repeat(20),
    createdAt: day(1),
  })
  const note = (n, more) => ({
    kind: 'observation',
    text: 'Reversed ' + n + '. ' + 'The battery drained overnight. '.repeat(20),
    createdAt: day(n),
    cites: ['a'],
    ...more,
  })
  const rows = {
    a: decision('A'),
    b: decision('B'),
    late: note(7, { cites: ['a', 'b'] }),
    ...Object.fromEntries([2, 3, 4, 5, 6].map((n) => ['n' + n, note(n)])),
  }
  const result = await memoryCommand(
    await conversation(rows),
    space,
    ['evidence', 'retry queue'],
    [],
  )
  const { matches } = result
  const { total, items, about } = matches.find((m) => / A on/.test(m.text)).followups
  assert.deepEqual([total, items.length], [6, 5])
  // The latest three say what they say. The answer admits that the others don't.
  assert.deepEqual(
    items.map((i) => i.text?.slice(0, 10)),
    ['Reversed 7', 'Reversed 6', 'Reversed 5', undefined, undefined],
  )
  assert.match(about, /3 of 6.*Open the others/)
  // Only five have an ID here, so it names what lists them all.
  const { id } = matches.find((m) => / A on/.test(m.text))
  const complete = new RegExp('droidspace related ' + id)
  assert.match(about, complete)
  const opened = await memoryCommand(await conversation(rows), space, ['memory', id], [])
  assert.match(opened.item.followups.about, /latest 5 of 6/)
  assert.match(opened.item.followups.about, complete)
  // They share some room, the latest first. Each that doesn't fit says where it ends.
  const cut = items.slice(0, 3).filter((i) => i.clipped)
  assert(cut.length > 0)
  for (const { text } of cut) {
    assert(text.length < 210)
    assert.match(
      text,
      /\w… \[cut off(: open it before you rely on this| here, whole above)\]$/,
    )
  }
  // Another result with the same later message has its words too, and nothing twice that
  // is only needed once.
  const [whole, again] = matches.slice(0, 2).map((m) => m.followups.items[0])
  assert.match(whole.citation, /^dsc1_/)
  assert.deepEqual(Object.keys(again).sort(), ['cid', 'clipped', 'id', 'kind', 'text'])
  assert.equal(again.id, whole.id)
  assert.deepEqual([whole.clipped, whole.text], [false, rows.late.text])
  assert.match(again.text, /^Reversed 7.*\w… \[cut off here, whole above\]$/)
  assert(!('about' in matches.find((m) => / B on/.test(m.text)).followups))
  // Whoever sees only the start of a long answer still sees it.
  assert.match(JSON.stringify(result).slice(0, 1800), /Reversed 7/)
})
test('a later message is whole, or says at the end of its words that it is cut', async () => {
  const twist = 'But the rule has ended.'
  const praise = 'We did this at all four shows in October, and the ushers liked it. '
  const about = async (text, more = {}) => {
    const rows = {
      rule: { kind: 'decision', text: 'Doors open at seven', createdAt: day(1) },
      later: { kind: 'decision', text, createdAt: day(2), cites: ['rule'] },
      ...more,
    }
    const project = await conversation(rows)
    const run = (...args) => memoryCommand(project, space, args, [])
    const [hit] = (await run('evidence', 'doors open')).matches
    const opened = (await run('memory', hit.id)).item
    const quoted = (await run('quote', hit.citation)).resource
    return [
      hit.followups.items,
      ...[opened, quoted].map((r) => r.followups.items.map((i) => i.record)),
    ]
  }
  // As long as the longest decisions are.
  const whole = praise.repeat(18) + twist
  for (const [item] of await about(whole))
    assert.deepEqual([item.text, item.clipped], [whole, false])
  // The end of a longer one can say the opposite, so nobody may miss that it is cut. A
  // citation is one word.
  const cited = 'We did this at all four shows in October, and the ushers liked it, as '
  for (const start of [praise, cited + cited + 'dsc1_' + 'a'.repeat(64) + ' says. '])
    for (const [item] of await about(start.repeat(40) + twist)) {
      assert.equal(item.clipped, true)
      const [, shown] = /^(.*)… \[cut off: open it before you rely on this\]$/.exec(
        item.text,
      )
      assert(shown.length > 80 && shown.length <= 160)
      assert((start.repeat(40) + twist).startsWith(shown + ' '), shown)
    }
  // Together they stay short, however many there are.
  const more = Object.fromEntries(
    [3, 4, 5, 6].map((n) => [
      'n' + n,
      { kind: 'observation', text: praise.repeat(12), createdAt: day(n), cites: ['rule'] },
    ]),
  )
  for (const items of await about(whole, more)) {
    const words = items.map((i) => i.text ?? '')
    assert.equal(words.filter((t) => t.length > 210).length, 1)
    assert(words.join('').length < 1300 + 4 * 210)
  }
})
test('whole later messages do not fill a long answer', async () => {
  const rows = {}
  for (let n = 0; n < 10; n++) {
    rows['r' + n] = { kind: 'decision', text: 'Doors open at ' + n, createdAt: day(1) }
    const text = n + ' It went well. '.repeat(80)
    rows['l' + n] = { kind: 'observation', text, createdAt: day(2), cites: ['r' + n] }
  }
  const { matches } = await memoryCommand(
    await conversation(rows),
    space,
    ['evidence', 'doors open'],
    [],
  )
  const words = matches.map((m) => m.followups.items[0])
  // The best results come first.
  assert.deepEqual(
    words.map((i) => i.clipped),
    [false, false, false, ...Array(7).fill(true)],
  )
})
test('a question names the decision that cites a reply to it', async () => {
  const say = (n, text, more) => ({ kind: 'exchange', text, createdAt: day(n), ...more })
  const rows = {
    asked: say(1, 'Which gate sticks in winter?', { speaker: 'user' }),
    first: say(2, 'Let us grease the north one.', { replies: 'asked' }),
    last: say(3, 'Thanks.', { replies: 'asked' }),
    old: say(4, 'Grease it monthly.', { kind: 'decision', cites: ['first'] }),
    agreed: say(5, 'Agreed: grease it weekly.', { kind: 'decision', cites: ['first'] }),
    undone: say(6, 'Not any more.', { kind: 'observation', cites: ['agreed'] }),
  }
  const ask = async (rows, words) =>
    memoryCommand(await conversation(rows), space, ['evidence', words], [])
  const [hit] = (await ask(rows, 'gate sticks')).matches
  const { total, items, decision } = hit.replies
  assert.deepEqual([total, items.map((i) => i.text)], [2, ['Thanks.']])
  assert.equal(decision.text, 'Agreed: grease it weekly.')
  assert.match(decision.citation, /^dsc1_/)
  // Somebody said something about that decision too.
  assert.equal(decision.followups.total, 1)
  assert.equal(decision.followups.latest.text, 'Not any more.')
  assert(!('followups' in items[0]))
  // Nor does one that cites the question too.
  const direct = { ...rows.agreed, cites: ['asked', 'first'] }
  const [close] = (await ask({ ...rows, agreed: direct }, 'gate sticks')).matches
  assert.deepEqual([close.followups.total, close.replies.decision], [1, undefined])
  // One that is among the results needs no second mention.
  const both = await ask(
    { ...rows, agreed: { ...rows.agreed, text: 'The gate sticks.' } },
    'gate sticks',
  )
  assert.equal(both.matches.length, 2)
  assert(both.matches.every((m) => !m.replies?.decision))
  const { old, agreed, undone, ...open } = rows
  assert(!('decision' in (await ask(open, 'gate sticks')).matches[0].replies))
})
test('a result says beside its words that they are cut', async () => {
  const text =
    'Keep the retry queue on the phone. ' + 'It works without a network. '.repeat(40)
  const rows = { a: { kind: 'decision', text, createdAt: day(1) } }
  const project = await conversation(rows)
  const [hit] = (await memoryCommand(project, space, ['evidence', 'retry queue'], []))
    .matches
  assert.deepEqual(Object.keys(hit).slice(0, 3), ['citation', 'text', 'clipped'])
  // The words are exact, and end with one. Only the note in the text says what is missing.
  const [, words] = /^(.*)… \[cut off: open it before you rely on this\]$/.exec(hit.text)
  assert(text.startsWith(words + ' ') || text.startsWith(words + '.'), words)
  const [late] = (
    await memoryCommand(
      await conversation({
        a: { ...rows.a, text: 'No. '.repeat(40) + 'Use the queue. ' + 'So. '.repeat(120) },
      }),
      space,
      ['evidence', 'use the queue'],
      [],
    )
  ).matches
  assert.match(
    late.text,
    /^\[cut off before this\] … No\. .*Use the queue\..*… \[cut off: open it/,
  )
  assert.equal(late.clipped, true)
  const [short] = (
    await memoryCommand(
      await conversation({ a: { ...rows.a, text: 'Use the queue.' } }),
      space,
      ['evidence', 'use the queue'],
      [],
    )
  ).matches
  assert.equal(short.text, 'Use the queue.')
})
test('a later message that somebody took back shows the last word', async () => {
  const say = (n, text, cites) => ({ kind: 'decision', text, createdAt: day(n), cites })
  const rows = {
    rule: say(1, 'Doors open at seven'),
    change: say(2, 'Open them at six. ' + 'It rains. '.repeat(100), ['rule']),
    undo: say(3, 'Back to the old hour.', ['change']),
  }
  const results = async (rows) => {
    const project = await conversation(rows)
    const run = (...args) => memoryCommand(project, space, args, [])
    const answer = await run('evidence', 'doors open')
    const [hit] = answer.matches
    const opened = (await run('memory', hit.id)).item
    const quoted = (await run('quote', hit.citation)).resource
    return [hit, opened, quoted].map((r) =>
      r.followups.items.map((i) => ({ ...i, ...i.record })),
    )
  }
  for (const [change] of await results(rows)) {
    assert.match(change.text, /^Open them at six/)
    const { total, latest, about } = change.followups
    assert.deepEqual([total, latest.text, about], [1, rows.undo.text, undefined])
    assert.match(latest.citation, /^dsc1_/)
    assert.match(latest.id, /^[0-9a-f]{64}$/)
    assert(!('followups' in latest))
  }
  // Only the last of a longer chain, which has the room before the others.
  const long = 'Open them at eight. ' + 'It is dark. '.repeat(90) + 'And that is final.'
  const chain = {
    ...rows,
    again: say(4, 'At nine.', ['undo']),
    end: say(5, long, ['again']),
  }
  for (const [change] of await results(chain)) {
    const { latest, about } = change.followups
    assert.equal(latest.text, long)
    assert.match(change.text, /cut off: open it/)
    assert.match(about, /^2 more/)
    assert.doesNotMatch(JSON.stringify(change), /At nine|old hour/)
  }
  // One that stands beside the result already is not repeated.
  const both = { ...rows, undo: { ...rows.undo, cites: ['rule', 'change'] } }
  for (const items of await results(both)) {
    assert.deepEqual([items.length, items[1].followups], [2, { total: 1 }])
    assert.equal(items[0].text, rows.undo.text)
  }
  // A last word beside the result hides no other one, which can be a reversal.
  const chat = {
    ...rows,
    change: { ...rows.change, text: 'Open them at six.' },
    chat: say(4, 'Tell the ushers.', ['rule', 'change']),
  }
  for (const items of await results(chat)) {
    assert.deepEqual([items[0].text, items[0].followups], [chat.chat.text, undefined])
    const { total, latest, about } = items[1].followups
    assert.deepEqual([total, latest?.text, about], [2, rows.undo.text, undefined])
  }
  // Nor does one that others lie before, and they are counted without those shown.
  const longer = { ...chat, chat: say(4, 'Tell the ushers.', ['rule', 'undo']) }
  for (const items of await results(longer))
    assert.match(items[1].followups.about, /^1 more later message is not shown/)
  // Messages that cite each other end somewhere too.
  const loop = {
    ...rows,
    change: say(2, 'Open them at six.', ['rule', 'undo']),
    undo: say(3, 'No.', ['change']),
  }
  for (const [change] of await results(loop))
    assert.equal(change.followups.latest?.text ?? 'No.', 'No.')
})
test('the last word stays beside a change that is a result itself', async () => {
  const say = (n, text, cites) => ({ kind: 'decision', text, createdAt: day(n), cites })
  const rows = {
    rule: say(1, 'Doors open at seven'),
    change: say(2, 'Doors open at six', ['rule']),
    undo: say(3, 'Back to the old hour.', ['change']),
  }
  const { matches } = await memoryCommand(
    await conversation(rows),
    space,
    ['evidence', 'doors open'],
    [],
  )
  const rule = matches.find((m) => m.text === rows.rule.text)
  const change = matches.find((m) => m.text === rows.change.text)
  assert.equal(rule.followups.items[0].followups.latest.text, rows.undo.text)
  assert.equal(change.followups.items[0].text, rows.undo.text)
})
test('a list that is cut says so, also if all that it names is shown', async () => {
  const { lastWord } = await import('../src/memory.mjs')
  const [message, shown] = [
    { id: 'a', followups: { total: 6, items: [{ id: 'b' }] } },
    { id: 'b' },
  ]
  const { last, about } = lastWord(message, new Map([['b', shown]]), new Set(['b']))
  assert.equal(last, undefined)
  assert.equal(
    about,
    'More later messages can be missing here. Open this message to find them.',
  )
})
test('a crowd after a later message costs little', async () => {
  const say = (n, text, cites) => ({ kind: 'observation', text, createdAt: day(1), cites })
  const rows = { rule: say(1, 'Doors open at seven'), n0: say(1, 'Change', ['rule']) }
  for (let n = 1; n < 3000; n++) rows['n' + n] = say(1, 'Note ' + n, ['n' + ((n - 1) >> 1)])
  const project = await conversation(rows)
  const { resources, ...view } = await memory(project, space)
  const { queryMemory } = await import('../src/memory.mjs')
  const started = performance.now()
  const [hit] = queryMemory({ ...view, resources }, 'doors open').matches
  assert(performance.now() - started < 500)
  const { about, latest } = hit.followups.items[0].followups
  assert.match(about, /^At least \d\d? more/)
  assert.match(latest.text, /^Note/)
  assert(JSON.stringify(hit.followups).length < 2000)
})
test('a result shows no later words that this reader may not see', async () => {
  const rows = {
    decision: { kind: 'decision', text: 'Keep the retry queue', createdAt: day(1) },
    finding: {
      kind: 'observation',
      text: 'The battery drained',
      createdAt: day(2),
      cites: ['decision'],
    },
  }
  const project = await conversation(rows)
  const ask = async (change) => {
    const read = {
      snapshotWithCollections: async (...args) => {
        const found = structuredClone(await project.snapshotWithCollections(...args))
        change(found.result)
        return found
      },
    }
    return await memoryCommand(read, space, ['evidence', 'retry queue'], [])
  }
  assert.match(JSON.stringify(await ask(() => {})), /battery/)
  // The read lacks the other message, or has the cited one at another revision.
  const without = await ask(({ snapshot }) => {
    snapshot.records = snapshot.records.filter((r) => r.rkey !== 'finding')
  })
  const changed = await ask(({ revisions }) => {
    for (const key of revisions.keys()) if (key.includes('finding')) revisions.delete(key)
  })
  for (const answer of [without, changed]) {
    assert.equal(answer.matches.length, 1)
    assert.equal(answer.matches[0].followups, undefined)
    assert.doesNotMatch(JSON.stringify(answer), /battery/)
  }
})
test('followups count citing notes and answers only, latest first and five at most', async () => {
  const cites = ['decision']
  const note = (n, kind, more) => ({
    kind,
    text: kind + n,
    createdAt: day(n),
    cites,
    ...more,
  })
  const rows = {
    decision: { kind: 'decision', text: 'Review', createdAt: day(1) },
    a: note(2, 'observation'),
    b: note(7, 'decision'),
    c: note(3, 'alternative'),
    d: note(6, 'answer'),
    e: note(5, 'observation'),
    f: note(4, 'observation', { thread: 'two', cites: ['decision', 'a'] }),
    // None of these is a followup.
    asked: note(8, 'question'),
    chat: note(8, 'exchange'),
    near: note(8, 'observation', { cites: undefined }),
    lost: note(8, 'observation', { cites: ['missing'] }),
    git: { repository: 'https://example.org/demo', oid: 'a'.repeat(40), cites },
  }
  const { resources } = await memory(await conversation(rows, [await entry(1)]), space)
  const get = (rkey) =>
    resources.find((r) => r.ref.rkey === rkey && r.source === 'droidspace')
  const names = ({ items }) =>
    items.map(({ id }) => resources.find((r) => r.id === id).ref.rkey)
  assert.equal(get('decision').followups.total, 6)
  assert.deepEqual(names(get('decision').followups), ['b', 'd', 'e', 'f', 'c'])
  assert.deepEqual(names(get('a').followups), ['f'])
  assert.equal(resources.filter((r) => r.followups).length, 2)
})

test('a question among the results says that somebody replied, and what', async () => {
  const { queryMemory } = await import('../src/memory.mjs')
  const make = (n, text, replyTo, more = {}) => {
    const id = String(n).padStart(64, '0')
    return {
      ...{ id, source: 'droidspace', messageId: id, kind: 'exchange', title: text },
      ...{ speaker: replyTo ? 'assistant' : 'user', createdAt: `2026-01-0${n}T00:00:00Z` },
      ref: { space, repo, collection: collections[1], rkey: id },
      passages: [{ field: 'exchange', anchor: id, citation: 'c' + n, text }],
      relations: replyTo
        ? [{ kind: 'replyTo', status: 'linked', id: String(replyTo).padStart(64, '0') }]
        : [],
      ...more,
    }
  }
  const view = (resources) => ({ resources, omitted: 0, space, apps: [] })
  const ask = (rows, words) => queryMemory(view(rows), words)
  const question = make(1, 'Which gate sticks in winter?')
  const early = make(2, 'The north one. '.repeat(100), 1)
  const late = make(3, 'Only the east one.', 1)
  const broken = make(4, 'Lost.', 1)
  broken.relations = [{ kind: 'replyTo', status: 'unavailable-or-changed' }]

  const [hit] = ask([question, early, late, broken], 'gate sticks').matches
  assert.equal(hit.id, question.id)
  assert.equal(hit.replies.total, 2)
  const [reply] = hit.replies.items
  assert.equal(hit.replies.items.length, 1)
  assert.deepEqual(
    [reply.id, reply.citation, reply.text, reply.clipped, reply.speaker, reply.sharedBy],
    [late.id, 'c3', 'Only the east one.', false, 'assistant', repo],
  )
  assert.match(reply.author, /speaker is only a role/)
  // Not its whole text, which has a citation of its own.
  const [{ text, clipped }] = ask([question, early], 'gate sticks').matches[0].replies.items
  assert.deepEqual([clipped, text.length < 210], [true, true])
  assert.match(text, /\w… \[cut off: open it before you rely on this\]$/)
  // A weaker hit is the reply itself, with its question. All replies are counted there.
  const weakly = (...rows) => ask([question, ...rows], 'gate sticks thunderstorm').partials
  const [weak, ...none] = weakly(early, late)
  assert.deepEqual([weak.id, weak.citation, none], [late.id, 'c3', []])
  assert.deepEqual([weak.found, weak.missing], [[], ['thunderstorm']])
  assert.deepEqual(
    weak.elsewhere.map(({ term, citation }) => [term, citation]),
    [
      ['gate', 'c1'],
      ['sticks', 'c1'],
    ],
  )
  const { id, citation, replies, ...said } = weak.question
  assert.deepEqual(
    [id, citation, replies, said.text],
    [question.id, 'c1', 2, 'Which gate sticks in winter?'],
  )
  assert.equal(weakly(late)[0].question.replies, undefined)
  assert.equal(weakly()[0].id, question.id)

  // A reply that is among the results needs no second mention.
  const iced = make(5, 'That gate sticks because of ice.', 1)
  const both = ask([question, iced], 'gate sticks').matches
  assert.deepEqual(
    both.map((m) => m.replies),
    [undefined, undefined],
  )
  const more = ask([question, iced, late], 'gate sticks').matches
  const asked = more.find((m) => m.id === question.id)
  assert.deepEqual([asked.replies.total, asked.replies.items[0].id], [2, late.id])
  assert.equal(ask([question], 'gate sticks').matches[0].replies, undefined)

  // Many replies to one question take no more time than as many other messages.
  const crowd = (to) => Array.from({ length: 30000 }, (_, n) => make(n + 10, 'Ice.', to))
  // CPU time, because a clock also counts what else a busy machine does.
  const worked = () => {
    const { user, system } = process.threadCpuUsage()
    return (user + system) / 1000
  }
  const time = (rows) => {
    const started = worked()
    const [{ replies }] = ask([question, ...rows], 'gate sticks').matches
    return { total: replies?.total, ms: worked() - started }
  }
  const [apart, replying] = [time(crowd()), time(crowd(1))]
  assert.equal(replying.total, 30000)
  const each = JSON.stringify([apart, replying])
  assert(replying.ms < 5 * apart.ms + 500, each)
})

test('a search counts a reply, its question and the conversation as one text', async () => {
  const talk = {
    pump: { kind: 'exchange', createdAt: day(1), text: 'Why does the pump stall at dawn?' },
    float: {
      kind: 'answer',
      createdAt: day(2),
      text: 'The float is stuck.',
      replies: 'pump',
    },
  }
  for (let i = 0; i < 40; i++)
    talk['chair' + i] = {
      kind: 'observation',
      createdAt: day(1),
      text: 'Office chair ' + i,
    }
  const project = await conversation(talk)
  const run = (query) => memoryCommand(project, space, ['evidence', query], [])
  // One word is in the question, one in the reply, and nobody ever wrote the others.
  const query = 'Could a stuck valve explain a pump failure?'
  const { outcome, partials, leads } = await run(query)
  assert.equal(outcome, 'partial')
  const [hit] = partials
  assert.equal(hit.text, 'The float is stuck.')
  assert.equal(hit.question.text, 'Why does the pump stall at dawn?')
  assert.deepEqual([hit.found, hit.elsewhere.map((e) => e.term)], [['stuck'], ['pump']])
  assert.deepEqual(hit.missing, ['valve', 'explain', 'failure'])
  assert.equal(hit.elsewhere[0].citation, hit.question.citation)
  assert.equal(leads, undefined)
  const opened = await run(hit.question.id)
  assert.equal(opened.matches[0].text, hit.question.text)
})
test('the more words a record shares, the smaller the part of the question it needs', async () => {
  // All words are as rare as each other here.
  const words =
    'amber birch cedar daisy elder fern grass heath iris juniper kelp lotus'.split(' ')
  const asked = (n) => 'which ' + words.slice(0, n).join(' ')
  const outcome = async (shared, of) => {
    const row = await issue(1, words.slice(0, shared).join(' '))
    const { outcome, leads = [] } = await ask([row], asked(of))
    return [outcome, leads.length]
  }
  assert.deepEqual(await outcome(2, 5), ['partial', 0])
  assert.deepEqual(await outcome(2, 6), ['none', 1])
  assert.deepEqual(await outcome(3, 10), ['partial', 0])
  assert.deepEqual(await outcome(3, 11), ['none', 1])
  assert.deepEqual(await outcome(4, 12), ['partial', 0])
  assert.deepEqual(await outcome(1, 2), ['none', 0])
})
test('a word that every record has says little about one of them', async () => {
  const ferries = await Promise.all(
    Array.from({ length: 40 }, (_, n) => issue(n + 1, 'Ferry stop ' + n)),
  )
  const rare = await issue(90, 'Ferry stop closed by ice')
  const { partials, leads } = await ask(
    [...ferries, rare],
    'does ice close a ferry stop early',
  )
  assert.deepEqual(
    partials.map((p) => p.title),
    ['Ferry stop closed by ice'],
  )
  // What shares too little is still there, but named as a lead, also beside results.
  assert.equal(leads.length, 5)
  assert(leads.every((l) => l.matchedBy === 'words' && !l.title.includes('ice')))
  const { note, showing } = await ask(
    [...ferries, rare],
    'does ice close a ferry stop early',
  )
  assert.match(note, /leads share too few of the words/)
  assert.match(showing, /1 result and 5 leads/)
})
test('of equally good partial hits, the newest comes first', async () => {
  const { searchFor, wordHits, wordIndex, wordRows } = await import('../src/recall.mjs')
  const make = (id, createdAt, observation) => ({
    ...{ id, createdAt, observation, source: 'org.example.issue', relations: [] },
    passages: [{ field: 'title', text: 'Ferry stop closed' }],
  })
  const rows = wordRows([
    make('a', '2026-01-01T00:00:00Z'),
    make('b', '2026-01-04T00:00:00Z', { status: 'superseded' }),
    make('c', '2026-01-03T00:00:00Z'),
    make('d'),
  ])
  const hits = wordHits(searchFor('is the ferry stop open'), wordIndex(rows))
  assert.deepEqual(
    hits.map(({ item }) => item.id),
    ['c', 'a', 'd', 'b'],
  )
})
test('one question takes little time in a large Space', async () => {
  const { searchFor, wordHits, wordIndex, wordRows } = await import('../src/recall.mjs')
  const cpu = () => {
    const { user, system } = process.threadCpuUsage()
    return (user + system) / 1000
  }
  const subjects =
    'ferry pump valve printer kettle ladder window garden battery compass'.split(' ')
  const resources = Array.from({ length: 10000 }, (_, n) => ({
    id: String(n),
    source: 'org.example.issue',
    relations: [],
    passages: [
      { field: 'title', text: `The ${subjects[n % 10]} number ${n}` },
      {
        field: 'comment',
        text: `It failed near the ${subjects[(n >> 3) % 10]}. `.repeat(6),
      },
    ],
  }))
  const started = cpu()
  const index = wordIndex(wordRows(resources))
  const prepared = cpu()
  const asked = searchFor(
    'Why did the ferry fail near the pump on the day that number 500 broke?',
  )
  for (let i = 0; i < 10; i++) assert(wordHits(asked, index).length)
  const each = (cpu() - prepared) / 10
  // Far more than it needs, because a test machine can be slow.
  assert(
    prepared - started < 3000 && each < 300,
    `${prepared - started} ms, then ${each} ms`,
  )
})
// Messages of one conversation, 't', among others that share no words with it.
async function talkAbout(title, rows, others = 40) {
  const { searchFor, wordHits, wordIndex, wordRows } = await import('../src/recall.mjs')
  const dayOf = (n) => new Date(Date.UTC(2026, 0, n)).toISOString()
  const make = ([id, { text, kind = 'observation', to, at = 1, thread = 't' }]) => ({
    ...{ id, kind, source: 'droidspace', messageId: id, createdAt: dayOf(at) },
    passages: [{ field: kind, text }],
    relations: Object.entries({ thread, replyTo: to })
      .filter(([, id]) => id)
      .map(([kind, id]) => ({ kind, status: 'linked', id })),
  })
  const [thread] = [make(['t', { text: title, kind: 'thread', thread: null }])]
  thread.messageId = undefined
  const chairs = Array.from({ length: others }, (_, n) => [
    'chair' + n,
    { text: 'Office chair ' + n, thread: null },
  ])
  const items = [thread, ...[...Object.entries(rows), ...chairs].map(make)]
  const index = wordIndex(wordRows(items))
  return (query, only) =>
    wordHits(searchFor(query), index, {
      ...(only && { among: new Set(items.filter(({ id }) => only.includes(id))) }),
    })
}
const ids = (hits) => hits.map(({ item }) => item.id)
test('of the replies that add no words, an answer comes before a later remark', async () => {
  const rows = {
    asked: { kind: 'question', text: 'Why does the pump stall at dawn?' },
    old: { kind: 'answer', to: 'asked', at: 2, text: 'No idea.' },
    answer: { kind: 'answer', to: 'asked', at: 3, text: 'Damp gets into the box.' },
    remark: { to: 'asked', at: 20, text: 'Interesting!' },
  }
  const query = 'What makes a pump stall?'
  const ask = await talkAbout('Night shift', rows)
  const [hit, ...more] = ask(query)
  assert.deepEqual([hit.item.id, hit.near, hit.row.replies, more], ['answer', true, 3, []])
  // Another that can be shown stands for the question if that one can't.
  assert.deepEqual(ids(ask(query, ['old', 'remark'])), ['old'])
  assert.deepEqual(ids(ask(query, ['remark'])), ['remark'])
  // One that adds words stays, and so does a later answer, which can take it back.
  rows.answer.text = 'The night air makes it damp.'
  rows.last = { kind: 'answer', to: 'asked', at: 4, text: 'No, it was the fuse.' }
  const both = await talkAbout('Night shift', rows)
  assert.deepEqual(ids(both('Is it damp that makes a pump stall?')), ['answer', 'last'])
})
test('a title brings one message of its conversation, not all', async () => {
  const remarks = Array.from({ length: 12 }, (_, n) => [
    'remark' + n,
    { text: 'Remark ' + n, at: n + 1 },
  ])
  const own = { text: 'A pump fails when damp gets in.', thread: null }
  const rows = { ...Object.fromEntries(remarks), own }
  const query = 'Why does the pump trip a breaker when damp?'
  const ask = await talkAbout('Night pump trips the breaker', rows)
  assert.deepEqual(ids(ask(query).filter(({ near }) => near)).sort(), ['own', 'remark11'])
  // A decision says more than a later remark. One with these words itself is no copy.
  rows.fuse = { kind: 'decision', text: 'Use a bigger fuse.', at: 2 }
  rows.itself = { text: 'The pump and the breaker again.', at: 3 }
  const more = await talkAbout('Night pump trips the breaker', rows)
  assert.deepEqual(ids(more(query).filter(({ near }) => near)).sort(), [
    'fuse',
    'itself',
    'own',
  ])
})
test('an answer to a word that the title lacks never gives way to other messages', async () => {
  const rows = {
    asked: { kind: 'question', text: 'Does damp matter?' },
    answer: { kind: 'answer', to: 'asked', at: 2, text: 'Yes, the box leaks.' },
  }
  const query = 'does the pump trip because it is damp'
  const alone = await talkAbout('Night pump trips', rows)
  assert.deepEqual(ids(alone(query)), ['answer'])
  rows.gloves = { kind: 'decision', at: 9, text: 'Buy new gloves.' }
  const ask = await talkAbout('Night pump trips', rows)
  assert.deepEqual(ids(ask(query)), ['answer', 'gloves'])
})
test('a reply with the words itself never gives way to one that has none', async () => {
  const rows = {
    asked: { kind: 'question', text: 'Any news?' },
    no: { kind: 'answer', to: 'asked', at: 2, text: 'No.' },
    again: { to: 'asked', at: 3, text: 'The pump trips again.' },
  }
  const ask = await talkAbout('Night pump trips', rows)
  const found = ids(ask('why does the pump trip in winter'))
  assert(found.includes('again'), found.join())
})
test('another passage never takes a record out of the results', async () => {
  const { searchFor, wordHits, wordIndex, wordRows } = await import('../src/recall.mjs')
  const make = (id, ...texts) => ({
    ...{ id, source: 'org.example.issue', relations: [] },
    passages: texts.map((text) => ({ field: 'comment', text })),
  })
  const common = Array.from({ length: 30 }, (_, n) =>
    make('c' + n, ['amber birch', 'cedar daisy'][n % 2]),
  )
  const chairs = Array.from({ length: 170 }, (_, n) => make('chair' + n, 'Chair ' + n))
  const near = (...texts) => {
    const index = wordIndex(wordRows([make('it', ...texts), ...common, ...chairs]))
    const query = 'which amber birch cedar daisy elder fern grass heath'
    return wordHits(searchFor(query), index).find(({ item }) => item.id === 'it')
  }
  const alone = near('Amber, birch, cedar, daisy.')
  const rare = near('Elder and fern.')
  const both = near('Amber, birch, cedar, daisy.', 'Elder and fern.')
  assert.deepEqual([alone.near, rare.near, both.near], [true, false, true])
  assert.equal(both.score, rare.score)
  assert(both.score > alone.score)
})
test('a long question with many replies takes no more time than its words', async () => {
  const cpu = () => {
    const { user, system } = process.threadCpuUsage()
    return (user + system) / 1000
  }
  const long = Array.from({ length: 11000 }, (_, n) => 'w' + n.toString(36)).join(' ')
  const rows = { asked: { kind: 'question', text: 'Pump stall? ' + long } }
  for (let n = 0; n < 6000; n++) rows['r' + n] = { to: 'asked', text: 'Reply ' + n }
  const started = cpu()
  const ask = await talkAbout('Night shift', rows, 0)
  assert.equal(ask('what about a pump stall').length, 1)
  assert(cpu() - started < 2500, cpu() - started + ' ms')
})
test('a question that matches nothing gets labelled leads with their questions and decisions', async () => {
  const { queryMemory } = await import('../src/memory.mjs')
  const make = (n, title, passages, links = {}, more = {}) => {
    const id = String(n).padStart(64, '0')
    return {
      id,
      source: 'droidspace',
      messageId: id,
      title,
      createdAt: '2026-01-0' + n + 'T00:00:00.000Z',
      ref: { space, repo, collection: 'at.droidspace.project.message', rkey: id },
      passages: passages.map((text, i) => ({
        field: 'text',
        anchor: id + i,
        citation: 'c' + n + i,
        text,
      })),
      relations: Object.entries(links).map(([kind, to]) => ({
        kind,
        status: 'linked',
        id: String(to).padStart(64, '0'),
      })),
      ...more,
    }
  }
  const thread = make(
    1,
    'Boat times on the jetty',
    ['Boat times on the jetty'],
    {},
    {
      kind: 'thread',
      messageId: undefined,
    },
  )
  const talk = [
    make(2, 'Q', ['Are the boats running late in fog?'], { thread: 1 }),
    make(3, 'A', ['Yes, by ten minutes.'], { thread: 1, replyTo: 2 }, { kind: 'answer' }),
    make(4, 'D', ['Show a warning.'], { thread: 1 }, { kind: 'decision' }),
  ]
  const app = (n, status, text) =>
    make(
      n,
      'Fog horn',
      [text],
      {},
      {
        source: 'org.example.issue',
        messageId: undefined,
        observation: { status },
      },
    )
  const view = (resources) => ({ resources, omitted: 0, space, apps: [] })
  const ask = (rows, question) => queryMemory(view(rows), question)
  const long =
    'My aunt wants to visit on Sunday and hates waiting. Does the boat run in fog, and who would tell her?'
  const all = [thread, ...talk, app(5, 'latest', 'The horn sounds in fog.')]
  const found = ask(all, long)
  assert.equal(found.outcome, 'none')
  assert.deepEqual([found.total, found.partialTotal, found.partials], [0, 0, []])
  assert.match(found.note, /only share some of its words.*unanswered/)
  // One lead for the conversation, whatever its number of messages.
  assert.equal(found.leads.length, 1)
  const [lead] = found.leads
  assert.deepEqual([lead.id, lead.question.id], [talk[1].id, talk[0].id])
  assert.equal(lead.matchedBy, 'words')
  assert.deepEqual(lead.found, ['boat', 'run', 'fog'])
  assert.deepEqual([lead.citation, lead.question.citation], ['c30', 'c20'])
  assert.equal(lead.text, 'Yes, by ten minutes.')
  assert.deepEqual(
    lead.decisions.map((d) => [d.kind, d.text]),
    [['decision', 'Show a warning.']],
  )
  assert.deepEqual(ask(all.toReversed(), long), found)

  // A single shared word is not a lead, and a match needs none.
  const one = ask(all, 'why does my neighbour practise the horn at night every weekend')
  assert.deepEqual([one.outcome, one.leads], ['none', undefined])
  assert.match(one.note, /No passage shares enough/)
  const match = ask(all, 'horn fog')
  assert.deepEqual([match.outcome, match.leads], ['match', undefined])
  // An app's records take part, and the newest observation of an item stands for it.
  const both = [
    app(6, 'superseded', 'Old horn in fog.'),
    app(7, 'latest', 'New horn in fog.'),
  ]
  const from = ask(both, long + ' Is there a horn?')
  assert.deepEqual(from.leads.map((l) => l.id).at(0), both[1].id)
})

test('a message found by a search says which of its citations are superseded', async () => {
  const old = await at('2026-01-01T00:00:00Z', 'Run the valves four minutes')
  const current = await at('2026-01-02T00:00:00Z', 'Run the valves ninety seconds')
  const alone = await issue(2, 'Nozzle advice')
  const rows = [old, current, alone]
  const cited = async (row) => (await ask([row], row.value.title)).matches[0].citation
  const [past, now, nozzle] = [await cited(old), await cited(current), await cited(alone)]
  const lost = 'dsc1_' + '0'.repeat(64)
  const note = (text) => ({ kind: 'observation', createdAt: day(1), text })
  const records = {
    stale: note(`Schedule handed over, see ${past}, ${past}, ${nozzle} and ${lost}.`),
    fresh: note('Schedule confirmed by ' + now),
    asked: { ...note('What is the irrigation interval on Sundays?'), kind: 'question' },
    replied: { ...note('Still open, see ' + past), kind: 'answer', replies: 'asked' },
    chosen: { ...note('Water the begonias at dawn'), kind: 'decision' },
    doubt: { ...note('Too much water, see ' + past), cites: ['chosen'] },
  }
  const run = async (query) =>
    memoryCommand(await conversation(records, rows), space, ['evidence', query], github)
  const { newer } = (await ask(rows, recordId(old.ref))).matches[0].observation
  assert.equal(newer[0].cid, current.ref.cid)
  const expected = {
    total: 1,
    items: [{ citation: past, id: recordId(old.ref), cid: old.ref.cid, newer }],
  }
  const [hit] = (await run('schedule handed over')).matches
  assert.deepEqual(hit.supersededCitations, expected)
  const [weak] = (await run('why was the schedule handed to Priya')).partials
  assert.deepEqual(weak.supersededCitations, expected)
  assert(!('supersededCitations' in (await run('schedule confirmed')).matches[0]))
  const issues = await run('Run the valves ninety seconds')
  assert(!('supersededCitations' in issues.matches[0]), 'only a message cites')
  // A lead is a message too.
  const { leads } = await run(
    'Which irrigation interval suits begonias during frost, gales, drought and hail?',
  )
  assert.deepEqual(leads[0].supersededCitations, expected)
  // So is one that is shown only beside the question that a search found.
  const [asked] = (await run('irrigation interval on Sundays')).matches
  assert.deepEqual(asked.replies.items[0].supersededCitations, expected)
  // And one whose words stand beside the decision that it cites.
  const [decided] = (await run('begonias at dawn')).matches
  const [doubt] = decided.followups.items
  assert.match(doubt.text, /^Too much water/)
  assert.deepEqual(doubt.supersededCitations, expected)
  // It is said once, with the message itself if that is among the results.
  const both = await run('water')
  const [found, chosen] = ['Too much', 'Water the'].map((start) =>
    both.matches.find((m) => m.text.startsWith(start)),
  )
  assert.deepEqual(found.supersededCitations, expected)
  assert(!('supersededCitations' in chosen.followups.items[0]))
  // Beside a result, one of them is enough. The message itself lists the others.
  const others = (await ask([old], old.value.url)).matches
  const second = others.find((m) => m.citation !== past)
  records.doubt.text += ' and ' + second.citation
  const [again] = (await run('begonias at dawn')).matches
  const { total, items } = again.followups.items[0].supersededCitations
  assert.deepEqual([total, items.length], [2, 1])
  const itself = (await run('too much water')).matches.find((m) => m.kind === 'observation')
  assert.equal(itself.supersededCitations.items.length, 2)
})
test('an app cannot pass its records for later messages, and many of them cost little', async () => {
  const { memory: read, queryMemory } = await import('../src/memory.mjs')
  const decision = { kind: 'decision', text: 'Keep the retry queue', createdAt: day(1) }
  const slack = await entry(1, 'Reversed.', {
    target: { ...target, cid: await cid({ text: 'decision' }) },
  })
  const [hit] = (
    await memoryCommand(
      await conversation({ decision }, [slack]),
      space,
      ['evidence', 'retry queue'],
      [],
    )
  ).matches
  assert.equal(hit.followups, undefined)
  const later = Array.from({ length: 20000 }, (_, n) => [
    'n' + n,
    { kind: 'observation', text: 'Note ' + n, createdAt: day(2), cites: ['decision'] },
  ])
  const view = await read(
    await conversation({ decision, ...Object.fromEntries(later) }),
    space,
  )
  const before = performance.now()
  assert.equal(queryMemory(view, 'retry queue').matches[0].followups.total, 20000)
  assert(performance.now() - before < 2000)
})
test('a citation made under an earlier mapping still shows that it is superseded', async () => {
  const [one, two] = [await published(remap(1)), await published(remap(2))]
  const old = await at('2026-01-01T00:00:00Z', 'Run the valves four minutes')
  const current = await at('2026-01-02T00:00:00Z', 'Run the valves ninety seconds', {
    format: 'github-conversation/2',
  })
  const read = async (rows, query, records = {}) => {
    const { result } = await (await conversation(records)).snapshotWithCollections()
    const project = catalogued(rows)
    return memoryCommand(
      {
        snapshotWithCollections: async (...args) => ({
          ...(await project.snapshotWithCollections(...args)),
          result,
        }),
      },
      space,
      ['evidence', query],
      [],
    )
  }
  const before = [old, one, ...(await selected(one))]
  const { citation } = (await read(before, 'four minutes')).matches[0]
  const text = 'Schedule handed over, see ' + citation
  const records = { stale: { kind: 'observation', createdAt: day(1), text } }
  const after = [old, current, one, two, ...(await selected(one, two))]
  const [hit] = (await read(after, 'handed over', records)).matches
  assert.equal(hit.supersededCitations.items[0].citation, citation)
  assert.equal(hit.supersededCitations.items[0].newer[0].cid, current.ref.cid)
  // Looking at the past must not change what the current mapping says.
  const [latest] = (await read(after, 'ninety seconds', records)).matches
  assert.equal(latest.observation.status, 'only')
})

test('a passage without a recorded author says so, and never names the sharing account', async () => {
  const silent = structuredClone(githubLens)
  for (const map of silent.lenses[0].passages) delete map.authorId
  delete silent.lenses[0].actor
  const rows = [await issue(1, 'Pump schedule', ['Ninety seconds an hour'])]
  const read = async (document, query) => {
    const lenses = compileLenses(document)
    const run = (...args) => memoryCommand(source(rows), space, args, lenses)
    const [hit] = (await run('evidence', query)).matches
    return { hit, passage: (await run('quote', hit.citation)).passage }
  }
  const known = await read(githubLens, 'Ninety seconds')
  assert.equal(known.hit.authorId, 'U')
  assert(!('author' in known.hit) && !('author' in known.passage))
  const unknown = await read(silent, 'Ninety seconds')
  assert.match(unknown.hit.author, /^Not recorded\. .*sharedBy.*may not have written it/)
  assert.equal(unknown.passage.author, unknown.hit.author)
  // The item names someone, but not for this passage.
  const title = await read(githubLens, 'Pump schedule')
  assert.match(title.hit.author, /^Not recorded for this passage\. itemActor/)
  assert.equal(title.passage.author, title.hit.author)
  // Without a speaker there is no role to explain.
  const project = await conversation({
    note: { kind: 'observation', text: 'Pump checked', createdAt: day(1) },
  })
  const [own] = (await memoryCommand(project, space, ['evidence', 'pump'], [])).matches
  assert(!('author' in own))
})

test("a hit names who wrote its words, and never the item's author as if they had", async () => {
  // One person opens the item and another one reviews it.
  const row = await issue(1, 'Open the valves on a clock', ['Reservoir check needed.'])
  row.value.comments[0].authorId = 'U_joss'
  row.value.comments.push({ anchor: 'c1', authorId: 'U_wren', body: 'Pump is loud.' })
  const run = (...args) => memoryCommand(source([row]), space, args, github)
  const [hit] = (await run('evidence', 'reservoir check')).matches
  assert.equal(hit.authorId, 'U_joss')
  assert.equal(hit.itemActor, 'github.com/U_1')
  assert(!('actor' in hit))
  // Beside the words, before a display can cut it and before the other name.
  assert.deepEqual(Object.keys(hit).slice(0, 3), ['citation', 'text', 'authorId'])
  const quoted = await run('quote', hit.citation)
  assert.equal(quoted.passage.authorId, 'U_joss')
  assert.equal(quoted.resource.itemActor, 'github.com/U_1')
  assert(!('actor' in quoted.resource))
  const { item } = await run('memory', hit.id)
  assert(!('actor' in item) && item.itemActor === 'github.com/U_1')
  assert.equal(item.passages.find((p) => p.anchor === 'c1').authorId, 'U_wren')
  // Passages listed under a title carry their own author, or say there is none.
  const [title] = (await run('evidence', 'open the valves')).matches
  assert.equal(title.field, 'title')
  const sent = JSON.parse(JSON.stringify(title))
  assert.deepEqual(Object.keys(sent).slice(0, 3), ['citation', 'text', 'author'])
  const named = Object.fromEntries(
    title.titleOnly.others.map((o) => [o.anchor, o.authorId ?? o.author]),
  )
  assert.deepEqual([named.c0, named.c1], ['U_joss', 'U_wren'])
  assert(title.titleOnly.others.every((o) => o.authorId || /^Not recorded/.test(o.author)))

  // A message says which side of a conversation it is from, as recall does.
  const project = await conversation({
    note: { kind: 'observation', text: 'Pump checked', speaker: 'user', createdAt: day(1) },
  })
  const [own] = (await memoryCommand(project, space, ['evidence', 'pump'], [])).matches
  assert.equal(own.speaker, 'user')
  assert.deepEqual([own.actor, own.itemActor], [undefined, undefined])
  assert.match(own.author, /^Not recorded\. speaker is only a role/)
})

// An agent's display can cut a long answer after 2,000 characters.
const shownFirst = (result) => JSON.stringify(result, null, 2).slice(0, 2000)
const quotes = (result, hit) => {
  const start = shownFirst(result)
  for (const part of [hit.citation, hit.text ?? hit.quote])
    assert(start.includes(JSON.stringify(part)), start)
  assert(start.includes(JSON.stringify(result.showing)), start)
  assert(start.includes('"untrusted": true'), start)
}
const long = (text) => text + ' ' + 'and the "deck" was still wet. '.repeat(40)
test('the start of a long answer holds its best record and how to see the rest', async () => {
  const note = (text, more) => ({ kind: 'observation', createdAt: day(1), text, ...more })
  const records = {
    best: note('ferry ramp stuck'),
    asked: note(long('Zebra mussels? Pump?'), { kind: 'question' }),
  }
  records.reply = note(long('Scrape them.'), { kind: 'answer', replies: 'asked' })
  for (let i = 0; i < 30; i++)
    records['n' + i] = note(long('The ferry ramp was stuck ' + i))
  // The words are rare enough for a weaker hit.
  for (let i = 0; i < 90; i++) records['chair' + i] = note('Office chair ' + i)
  const project = await conversation(records)
  const ask = (query) => memoryCommand(project, space, ['evidence', query], [])

  const match = await ask('ferry ramp stuck')
  assert.equal(match.matches[0].text, records.best.text)
  quotes(match, match.matches[0])
  assert.match(shownFirst(match), /"outcome": "match",\s+"total": 31,/)
  assert(shownFirst(match).includes(filesFirst))
  assert.match(match.showing, /^Shows 10 of 31 results, best first\..*file.*next/)

  const partial = await ask('why is the ferry ramp stuck again tomorrow')
  quotes(partial, partial.partials[0])
  assert.match(shownFirst(partial), /"outcome": "partial"/)

  const none = await ask(
    'Do zebra mussels ever block a sink or the inlet screen in winter storms?',
  )
  assert.equal(none.outcome, 'none')
  quotes(none, none.leads[0])
  assert(shownFirst(none).includes(JSON.stringify(none.leads[0].question.citation)))
  assert(shownFirst(none).includes(JSON.stringify(none.note)))
  assert.match(none.showing, /^Shows 1 lead, best first\./)
  assert(!/next/.test(none.showing), 'there is nothing more to see')
  assert(!('showing' in (await ask('xylophone'))))
})
test('a message among the hits is not repeated as their context', async () => {
  const records = {
    decision: { kind: 'decision', createdAt: day(1), text: 'Keep the retry queue' },
    other: { kind: 'observation', createdAt: day(1), text: 'The retry queue is slow' },
  }
  const slack = await entry(1, 'Retry queue loses edits', {
    target: { ...target, cid: await cid({ text: 'decision' }) },
  })
  const project = await conversation(records, [slack])
  const { matches, contexts } = await evidence(project, space, 'retry queue')
  assert.equal(matches.length, 3)
  const { id } = matches.find((m) => m.kind === 'decision')
  const sources = [{ source: 'slack', ids: [recordId(slack.ref)], total: 1 }]
  assert.deepEqual(contexts, [{ id, messageId: id, sources }])
})
test('recall starts with its best quotation and a citation that quote accepts', async () => {
  const records = {}
  for (let i = 0; i < 12; i++)
    records['n' + i] = {
      kind: 'observation',
      createdAt: day(1),
      text: long('The ferry ramp was stuck ' + i),
    }
  records.best = {
    kind: 'decision',
    createdAt: day(2),
    text: long('Grease the ferry ramp'),
  }
  records.git = {
    repository: 'https://example.invalid/ferry.git',
    oid: 'e'.repeat(40),
    cites: ['best'],
  }
  const project = await conversation(records)
  const { result } = await project.snapshotWithCollections()
  for (const { collection, value } of result.snapshot.records) {
    Object.assign(value, { $type: collection, createdAt: value.createdAt ?? day(1) })
    if (value.text) value.speaker = 'user'
  }
  const recall = (...words) =>
    runAction(['recall', ...words], { did: repo, space, state: async () => result })
  const found = await recall('ferry', 'ramp', 'grease')
  const [{ source }] = found.matches
  assert.equal(source.kind, 'decision')
  quotes(found, source)
  assert.match(found.showing, /^Shows 5 of 14 results, best first\./)
  const quote = await memoryCommand(project, space, ['quote', source.citation], [])
  assert.equal(quote.passage.text, records.best.text)
  // A conversation and a Git link can be quoted too.
  for (const [word, kind] of [
    ['two', 'thread'],
    ['e'.repeat(40), 'gitLink'],
  ]) {
    const [{ source }] = (await recall(word)).matches
    assert.equal(source.kind, kind)
    const { resource } = await memoryCommand(project, space, ['quote', source.citation], [])
    assert.equal(resource.id, source.id)
  }
  assert(!('showing' in (await recall('xylophone'))))
})
