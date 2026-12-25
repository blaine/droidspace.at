import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { cidForLex } from '@atproto/lex-cbor'
import { identity, recordId } from '../src/model.mjs'
import { collections } from '../src/wire.mjs'
import { slackCollection } from '../src/namespace.mjs'
import { evidence } from '../src/evidence.mjs'
import { runAction } from '../src/collaboration.mjs'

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
  assert.equal(body.slice(hit.start, hit.start + hit.text.length), hit.text)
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
  await assert.rejects(command('memory', id, '--cid', item.ref.cid), /changed/)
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
    // Two of five terms, then one of two.
    'when does the stop sell hot coffee offline',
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
  rows.push(await issue(50, 'Ferry stop missing offline'))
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
  const { matches } = await command('evidence', old.value.title)
  const hit = matches.find((m) => m.ref.cid === old.ref.cid)
  assert.deepEqual(hit.observation, of(old))
  const quote = await command('quote', hit.citation)
  assert.equal(quote.passage.text, old.value.title)
  assert.deepEqual(quote.resource.observation, of(old))
  const pinned = await command('memory', hit.id, '--cid', old.ref.cid)
  assert.deepEqual(pinned.item.observation, of(old))
  const { items } = await command('memory')
  assert.deepEqual(items.find((i) => i.id === hit.id).observation, of(old))
  const next = await command('memory', newer[0].id, '--cid', newer[0].cid)
  assert.equal(next.item.observation.status, 'latest')
})
test('browsing alone gives an app the last revision of each source item', async () => {
  const rows = [await at('2026-01-01T00:00:00Z'), await at('2026-01-02T00:00:00Z')]
  const project = source(rows)
  const { items } = await memoryCommand(project, space, ['memory'], github)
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
  assert(others[0].clipped && others[0].text.length <= 160)
  assert(long.startsWith(others[0].text))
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
test('a record that repeats the question does not hide its evidence', async () => {
  const rows = [
    await issue(1, 'Handoff: why the ferry stop is missing offline', ['Done.']),
    ...(await Promise.all(
      Array.from({ length: 7 }, (_, n) =>
        issue(n + 2, 'Ferry stop ' + n, ['The cache drops it.', 'It is missing.']),
      ),
    )),
    await issue(20, 'Office chairs', ['One is missing.']),
  ]
  const query = 'why is the ferry stop missing offline'
  const result = await ask(rows, query)
  assert.deepEqual([result.outcome, result.total, result.partialTotal], ['match', 1, 7])
  assert.equal(result.partials.length, 5)
  assert(result.truncated)
  assert(!('note' in result))
  const [hit] = result.matches
  assert(result.partials.every((p) => p.id !== hit.id && p.title.startsWith('Ferry stop')))
  assert.deepEqual(result.partials[0].missing, ['offline'])
  assert.deepEqual(await ask(rows.toReversed(), query), result)
  // Unrelated questions still end in none.
  const none = await ask(rows, 'who ordered the coffee machine')
  assert.deepEqual([none.outcome, none.matches, none.partials], ['none', [], []])
  assert.match(none.note, /Try the words the source would use/)
})
test('a superseded observation follows the current one of equal rank', async () => {
  const other = (n, more) => issue(n, 'Ferry stop missing', [], more)
  const rows = [await other(1, { updatedAt: '2025-01-01T00:00:00Z' })]
  // Enough items that chance cannot put every superseded one last.
  for (let n = 1; n <= 7; n++)
    rows.push(await other(n, { updatedAt: '2026-01-0' + n + 'T00:00:00Z' }))
  for (const n of [2, 3]) rows.push(await other(n, { updatedAt: '2025-01-01T00:00:00Z' }))
  const states = (hits) => hits.map((h) => h.observation.status)
  const { matches } = await ask(rows, 'why is the ferry stop missing')
  assert.equal(matches.length, 10)
  assert(!states(matches).slice(0, 7).includes('superseded'))
  assert.deepEqual(states(matches).slice(7), Array(3).fill('superseded'))
  const { partials } = await ask(rows, 'why is the red ferry stop missing')
  assert.deepEqual(states(partials).slice(7), Array(3).fill('superseded'))
  // A better match still comes first.
  const [first] = (
    await ask(
      [
        ...rows,
        await other(4, {
          title: 'Why is the ferry late',
          updatedAt: '2025-01-01T00:00:00Z',
        }),
      ],
      'why is the ferry',
    )
  ).matches
  assert.equal(first.observation.status, 'superseded')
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

  const [hit] = (await command('evidence', 'retry queue')).matches
  assert.deepEqual(hit.followups, followups)
  const [weak] = (await command('evidence', 'why is the retry queue broken')).partials
  assert.deepEqual([weak.id, weak.followups], [hit.id, followups])
  const linked = await command('evidence', 'offline trips')
  assert.equal(linked.matches[0].source, 'slack')
  assert(!('followups' in linked.matches[0]))
  assert.equal(linked.contexts[0].id, hit.id)
  assert.deepEqual(linked.contexts[0].followups, followups)

  const { items } = await command('memory')
  assert.deepEqual(items.find((i) => i.id === hit.id).followups, followups)
  assert.equal(items.filter((i) => i.followups).length, 1)
  assert.deepEqual((await command('memory', hit.id)).item.followups, followups)
  const quote = await command('quote', hit.citation)
  assert.deepEqual(quote.resource.followups, followups)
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

test('a question that matches nothing gets labelled leads with their replies and decisions', async () => {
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
    make(3, 'A', ['Yes, by ten minutes.'], { thread: 1, replyTo: 2 }),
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
  assert.equal(lead.id, talk[0].id)
  assert.equal(lead.matchedBy, 'words')
  assert.deepEqual(lead.found, ['boat', 'run', 'fog'])
  assert.deepEqual([lead.citation, lead.reply.citation], ['c20', 'c30'])
  assert.equal(lead.reply.text, 'Yes, by ten minutes.')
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
  const cited = async (title) => (await ask(rows, title)).matches[0].citation
  const [past, now, nozzle] = [
    await cited('Run the valves four minutes'),
    await cited('Run the valves ninety seconds'),
    await cited('Nozzle advice'),
  ]
  const lost = 'dsc1_' + '0'.repeat(64)
  const note = (text) => ({ kind: 'observation', createdAt: day(1), text })
  const records = {
    stale: note(`Schedule handed over, see ${past}, ${past}, ${nozzle} and ${lost}.`),
    fresh: note('Schedule confirmed by ' + now),
    asked: { ...note('What is the irrigation interval on Sundays?'), kind: 'question' },
    replied: { ...note('Still open, see ' + past), kind: 'answer', replies: 'asked' },
  }
  const run = async (query) =>
    memoryCommand(await conversation(records, rows), space, ['evidence', query], github)
  const { newer } = (await ask(rows, 'Run the valves four minutes')).matches[0].observation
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
  const issues = await run('Run the valves four minutes')
  assert(!('supersededCitations' in issues.matches[0]), 'only a message cites')
  // A lead's reply is a message too.
  const { leads } = await run(
    'Which irrigation interval suits begonias during frost, gales, drought and hail?',
  )
  assert.deepEqual(leads[0].reply.supersededCitations, expected)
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
  // A message was written by the account that published it.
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
  assert.deepEqual(
    [own.actor, own.itemActor, own.author],
    [undefined, undefined, undefined],
  )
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
    asked: note(long('Zebra mussels? Pump?')),
  }
  records.reply = note(long('Scrape them.'), { kind: 'answer', replies: 'asked' })
  for (let i = 0; i < 30; i++)
    records['n' + i] = note(long('The ferry ramp was stuck ' + i))
  const project = await conversation(records)
  const ask = (query) => memoryCommand(project, space, ['evidence', query], [])

  const match = await ask('ferry ramp stuck')
  assert.equal(match.matches[0].text, records.best.text)
  quotes(match, match.matches[0])
  assert.match(shownFirst(match), /"outcome": "match",\s+"total": 31,/)
  assert.match(
    match.showing,
    /^Shows 10 of 31 results, best first\..*file.*next/,
  )

  const partial = await ask('why is the ferry ramp stuck again tomorrow')
  quotes(partial, partial.partials[0])
  assert.match(shownFirst(partial), /"outcome": "partial"/)

  const none = await ask(
    'Do zebra mussels ever block our pump or the inlet screen in winter storms?',
  )
  assert.equal(none.outcome, 'none')
  quotes(none, none.leads[0])
  assert(shownFirst(none).includes(JSON.stringify(none.leads[0].reply.citation)))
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
