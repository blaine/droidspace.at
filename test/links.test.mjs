import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cidForLex } from '@atproto/lex-cbor'
import { dispatch, exitCode, explain, manual } from '../src/dispatch.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { glimpse } from '../src/links.mjs'
import { recordId, ref } from '../src/model.mjs'
import { collections, readProject } from '../src/wire.mjs'

const [threads, messages, gitLinks] = collections
const space = 'at:space/did:web:garden.example.org/at.droidspace.project/lab'
const writer = 'did:web:writer.example.org'
const app = 'did:web:app.example.org'
const repository = 'https://example.org/team/greenhouse'
const why = 'The seedlings scorched when the vents stayed shut at noon.'
const lens = (collection, kind) => ({
  collection,
  version: 1,
  when: { path: 'format', equals: 1 },
  kind,
  title: 'title',
  losses: ['Synthetic.'],
  passages: [
    { field: 'source', anchor: 'id', text: 'id' },
    { field: 'state', anchor: 'id', text: 'state' },
    ...['description', 'review', 'verdict', 'commit'].map((field) => ({
      field,
      each: field + 's',
      anchor: 'id',
      text: 'text',
      authorId: 'by',
    })),
  ],
  relations: [{ kind: 'context', each: 'links', target: 'target' }],
})
const [issues, pulls] = ['org.example.tracker.issue', 'org.example.review.pull']
const lenses = compileLenses({
  version: 1,
  lenses: [lens(issues, 'issue'), lens(pulls, 'pull')],
})

function commitIn(cwd) {
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', input: '' }).trim()
  git('init', '--quiet', '--template=')
  const user = ['-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid']
  const oid = git(...user, 'commit-tree', git('mktree'), '-m', 'Open the vents')
  git('update-ref', 'HEAD', oid)
  git('config', '--local', 'droidspace.repository', repository)
  return oid
}

async function lab({ broken = false, oid = 'c'.repeat(40), cwd = undefined } = {}) {
  const createdAt = '2026-01-01T00:00:00.000Z'
  const records = []
  const additional = []
  async function add(collection, rkey, data, repo = writer) {
    const value = { $type: collection, createdAt, ...data }
    records.push({ repo, collection, rkey, value })
    const cid = (await cidForLex(value)).toString()
    const location = ref(space, records.at(-1))
    return { location, pin: { ...location, cid }, id: recordId(location) }
  }
  async function share(collection, rkey, data) {
    const none = { descriptions: [], reviews: [], verdicts: [], commits: [], links: [] }
    const base = { state: 'open', ...none }
    const value = { $type: collection, format: 1, id: rkey, ...base, ...data }
    const cid = (await cidForLex(value)).toString()
    const location = { space, repo: app, collection, rkey, cid }
    additional.push({ ref: location, value })
    return recordId(location)
  }
  const thread = await add(threads, 'vents', { title: 'Greenhouse vents' })
  const other = await add(threads, 'other', { title: 'Watering' })
  const say = (rkey, kind, text, edges = {}, home = thread, repo = writer) => {
    const value = { thread: home.location, kind, text, speaker: 'user', ...edges }
    return add(messages, rkey, value, repo)
  }
  const finding = await say('finding', 'exchange', 'Noon peaks at 41 degrees.')
  const unrelated = await say('water', 'exchange', 'Water at dawn.', {}, other)
  const decision = await say('decision', 'decision', 'Open the vents at eleven.', {
    citations: [finding.pin],
  })
  const link = await add(gitLinks, 'link', {
    thread: thread.location,
    repository,
    oid,
    citations: [decision.pin],
  })
  const written = (id, text, by) => ({ id, text, by })
  const issue = await share(issues, 'ISSUE_1', {
    title: 'Scorched seedlings',
    descriptions: [written('d1', 'Half of a tray is lost.', 'U_rosa')],
    links: [{ target: decision.pin }],
  })
  const pull = await share(pulls, 'PULL_1', {
    title: 'Move the vent schedule',
    descriptions: [written('d2', 'Opens the vents earlier.', 'U_rosa')],
    reviews: [written('r1', why, 'U_teo')],
    verdicts: [written('r1', 'APPROVED at ' + oid, 'U_teo')],
    commits: [written(oid, oid, 'U_rosa')],
  })
  await share(issues, 'ISSUE_2', {
    title: 'A dripping tap',
    links: [{ target: unrelated.pin }],
  })
  const state = () =>
    readProject({
      uri: space,
      authorize: async () => {},
      async *allRecords() {
        for (const { value, ...row } of records)
          yield { ...row, record: value, valid: true, cid: await cidForLex(value) }
      },
    })
  const account = {
    did: writer,
    open: () => ({
      snapshot: state,
      snapshotWithCollections: async (schemas, discover) => {
        const chosen = [...schemas, ...discover(() => [])]
        return {
          result: await state(),
          members: [{ did: writer, read: true, write: true }],
          additional: additional.filter((r) => chosen.some((s) => s.matches(r.value))),
          invalid: 0,
        }
      },
    }),
  }
  const session = { space, role: 'reader', identifier: writer }
  const options = {
    cwd,
    stateDir: cwd,
    lenses: async () => {
      if (broken) throw Error('broken')
      return lenses
    },
  }
  const run = (...args) => dispatch(args, account, session, options)
  return { run, say, share, oid, thread, finding, decision, link, issue, pull }
}

test('search reads what apps share, as evidence does', async () => {
  const { run, pull, decision } = await lab()
  const found = await run('search', 'scorched', 'noon')
  assert.equal(found.outcome, 'match')
  const [hit] = found.matches
  assert.deepEqual([hit.id, hit.text, hit.authorId], [pull, why, 'U_teo'])
  assert.deepEqual(found, await run('evidence', 'scorched', 'noon'))
  // A single word that only the review has.
  const only = await run('search', 'shut')
  assert.deepEqual([only.total, only.matches[0].text], [1, why])
  assert.equal((await run('search', '--messages', 'shut')).total, 0)
  // A word that a message and an app record both have.
  const both = await run('search', 'vents')
  const ids = both.matches.map((m) => m.id)
  assert(ids.includes(decision.id) && ids.includes(pull))
  await assert.rejects(run('search'), /512 characters/)
})

test('search --messages still finds messages by their kind and writer', async () => {
  const { run, decision } = await lab({ broken: true })
  const { items, total } = await run('search', '--messages', 'decision', writer)
  assert.deepEqual([total, items[0].id], [1, decision.id])
  const none = await run('search', '--messages', 'scorched')
  assert.equal(none.total, 0)
  assert.match(none.note, /without --messages/)
  await assert.rejects(run('search', '--messages'), /Invalid arguments/)
})

test('links from a decision or a commit reach the issue, pull request and review', async () => {
  const { run, oid, thread, decision, link, issue, pull, finding } = await lab()
  for (const args of [
    ['related', decision.id],
    ['related', link.id],
    ['related', thread.id],
    ['commits', thread.id],
    ['threads-for', repository, oid],
    ['memory', decision.id],
  ]) {
    const { linked, ...rest } = await run(...args)
    assert.deepEqual(linked.items.map((r) => r.id).sort(), [issue, pull].sort(), args[0])
    assert.equal(linked.total, 2)
    const at = (id) => linked.items.find((r) => r.id === id)
    assert.equal(at(issue).title, 'Scorched seedlings')
    assert.equal(at(issue).through.cites, decision.id)
    assert.equal(at(pull).through.commit, oid)
    const [issueText, review] = [
      at(issue).passages.find((p) => p.field === 'description'),
      at(pull).passages.find((p) => p.field === 'review'),
    ]
    assert.equal(issueText.authorId, 'U_rosa')
    assert.deepEqual([review.text, review.authorId], [why, 'U_teo'])
    // A bare word says little, and through has the commit.
    const fields = at(pull).passages.map((p) => p.field)
    // A line that is mostly a commit ID comes after what its writer said.
    assert.deepEqual(fields, ['review', 'description', 'verdict'])
    // Each passage gives its own words, then who wrote them, then its citation.
    assert.deepEqual(Object.keys(review).slice(0, 3), ['text', 'authorId', 'citation'])
    for (const { citation } of [at(issue), at(pull), issueText, review])
      assert.equal((await run('quote', citation)).passage.citation, citation)
    // An agent may print only the start of an answer to check its citation.
    const start = JSON.stringify(await run('quote', review.citation), null, 2).slice(0, 300)
    for (const part of [why, 'U_teo', review.citation]) assert(start.includes(part), start)
    assert.match(start, /"untrusted": true/)
    const [{ citation: spoken }] = (await run('memory', decision.id)).item.passages
    const said = JSON.stringify(await run('quote', spoken), null, 2)
    assert.match(said.slice(0, 300), /Open the vents at eleven.*"speaker": "user".*dsc1_/s)
    assert(rest.items || rest.item)
  }
  // The messages themselves are listed as before.
  const { items } = await run('related', decision.id)
  assert(items.some((i) => i.id === finding.id) && items.some((i) => i.id === link.id))
  const alone = await run('related', finding.id)
  assert.equal(alone.linked.total, 0)
  assert(!('linked' in (await run('memory', finding.id))))
})

test('memory shows what each linked record is and its first words', async () => {
  const { run, thread, finding, decision, issue, say, share } = await lab()
  const relations = async (id) => (await run('memory', id)).item.relations
  const [home, cites] = await relations(decision.id)
  assert.deepEqual(
    [home.kind, home.id, home.record.kind, home.record.text],
    ['thread', thread.id, 'thread', 'Greenhouse vents'],
  )
  assert.deepEqual([cites.kind, cites.status, cites.id], ['cites', 'linked', finding.id])
  const { record } = cites
  assert.deepEqual(
    [record.kind, record.text, record.speaker, record.clipped],
    ['exchange', 'Noon peaks at 41 degrees.', 'user', false],
  )
  assert.equal(record.sharedBy, writer)
  assert.equal((await run('quote', record.citation)).resource.id, finding.id)
  // From an app's record, and to a Git link.
  const [context] = await relations(issue)
  assert.equal(context.record.text, 'Open the vents at eleven.')
  // An app's record has a title of its own beside the words that somebody wrote.
  const { ref: target } = (await run('memory', issue)).item
  const survey = await share(issues, 'ISSUE_3', { title: 'A survey', links: [{ target }] })
  const [about] = await relations(survey)
  assert.deepEqual(
    [about.record.kind, about.record.title, about.record.text, about.record.authorId],
    ['issue', 'Scorched seedlings', 'Half of a tray is lost.', 'U_rosa'],
  )
  const long = await say('long', 'answer', 'x'.repeat(500))
  const later = await say('later', 'observation', 'See above.', { citations: [long.pin] })
  const [, clipped] = await relations(later.id)
  assert.equal(clipped.record.clipped, true)
  assert.match(
    clipped.record.text,
    /^x{160}… \[cut off: open it before you rely on this\]$/,
  )
  // What readers can't see stays a bare link, and an old observation says so.
  const lost = { ...target, cid: decision.pin.cid }
  const stale = await share(issues, 'ISSUE_4', {
    title: 'Stale',
    links: [{ target: lost }],
  })
  const gone = { kind: 'context', status: 'unavailable-or-changed' }
  assert.deepEqual(await relations(stale), [{ ...gone, changed: true, thereNow: issue }])
  const old = { status: 'superseded', total: 2 }
  const bare = {
    source: 'app',
    kind: 'issue',
    title: 'T',
    passages: [],
    ref: { repo: app },
  }
  assert.deepEqual(glimpse({ ...bare, observation: old }), {
    kind: 'issue',
    title: 'T',
    observation: old,
  })
})

test('an app record leads back to the messages and to other records', async () => {
  const { run, decision, link, issue, pull } = await lab()
  const from = await run('related', issue)
  assert.deepEqual(
    from.items.map((i) => i.id),
    [decision.id],
  )
  assert.deepEqual(
    from.linked.items.map((r) => r.id),
    [pull],
  )
  const commit = await run('related', pull)
  assert(commit.items.some((i) => i.id === link.id))
  assert.deepEqual(
    commit.linked.items.map((r) => r.id),
    [issue],
  )
  await assert.rejects(run('related', '0'.repeat(64)), /Record missing/)
})

test('why HEAD --space lists what apps share about the commit', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'droidspace-links-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const oid = commitIn(cwd)
  const { run, issue, pull, decision } = await lab({ oid, cwd })
  const { history } = await run('why', 'HEAD', '--space')
  assert.equal(history.decisions[0].id, decision.id)
  assert.deepEqual(history.linked.items.map((r) => r.id).sort(), [issue, pull].sort())
})

// Everything in an answer that quotes a message and gives only its speaker's role.
const unnamed = (value) => {
  if (!value || typeof value !== 'object') return []
  const inside = Object.values(value).flatMap(unnamed)
  const quoted = 'text' in value || 'quote' in value || 'passages' in value
  if (!value.speaker || !quoted) return inside
  const said = /^Not recorded\. speaker is only a role\b/.test(value.author)
  return said ? inside : [value.kind + ' ' + value.speaker, ...inside]
}
const speakers = (value) =>
  !value || typeof value !== 'object'
    ? []
    : [
        ...(value.speaker && value.kind ? [value.kind] : []),
        ...Object.values(value).flatMap(speakers),
      ]

test('every answer says of each kind of message that its speaker is not a name', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'droidspace-links-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const oid = commitIn(cwd)
  const { run, say, thread, finding, decision, link } = await lab({ oid, cwd })
  const cites = { citations: [finding.pin] }
  const kinds = { exchange: finding, decision }
  for (const kind of ['alternative', 'observation'])
    kinds[kind] = await say(kind, kind, `Vents by hand, as ${kind}.`, cites)
  const to = [writer]
  kinds.question = await say(
    'ask',
    'question',
    'Which vents stick?',
    { to, ...cites },
    thread,
    app,
  )
  const replyTo = kinds.question.pin
  kinds.answer = await say('reply', 'answer', 'The north vents.', { to: [app], replyTo })
  const found = {}
  for (const [kind, { id }] of Object.entries(kinds)) {
    const { item } = await run('read', id)
    assert.match(
      item.author,
      /only a role.*account in sharedBy.*may not be who said it/,
      kind,
    )
    const { passages } = (await run('memory', id)).item
    const { passage } = await run('quote', passages[0].citation)
    assert.equal(passage.author, item.author, kind)
    found['read ' + kind] = item
    found['quote ' + kind] = passage
    found['memory ' + kind] = await run('memory', id)
    found['conversation ' + kind] = await run('conversation', id)
    found['related ' + kind] = await run('related', id)
  }
  for (const args of [
    ['search', 'vents'],
    ['search', 'vents', 'eleven', 'orchard'],
    ['search', 'why', 'did', 'we', 'open', 'them', 'at', 'eleven', 'then'],
    ['search', '--messages', 'vents'],
    ['conversation', thread.id],
    ['memory'],
    ['brief'],
    ['catchup'],
    ['inbox'],
    ['recall', 'vents eleven'],
    ['prior', 'vents'],
    ['related', link.id],
    ['commits', thread.id],
    ['threads-for', repository, oid],
    ['why', 'HEAD', '--space'],
  ])
    found[args.join(' ')] = await run(...args)
  for (const [name, answer] of Object.entries(found))
    assert.deepEqual(unnamed(answer), [], name)
  for (const name of ['conversation ' + thread.id, 'brief', 'catchup', 'prior vents'])
    assert(speakers(found[name]).length > 2, name)
  assert(speakers(found['inbox']).includes('question'))
  assert(speakers(found['why HEAD --space']).includes('decision'))
  // An app's record and a Git link have no speaker, so nothing is said about one.
  assert(!('author' in (await run('read', link.id)).item))
})

test('whatever is not there for a reader asks them to say so', async () => {
  const { run, decision, issue } = await lab()
  const none = '0'.repeat(64)
  const say = /\. If your text depends on it, say that you couldn't read it\.$/
  for (const args of [
    ['quote', 'dsc1_' + none],
    ['memory', none],
    ['memory', decision.id, '--cid', 'other'],
    ['related', none],
    ['conversation', none],
  ])
    await assert.rejects(run(...args), (error) => {
      assert.match(explain(error), say, args[0])
      assert.equal(exitCode(error), 2)
      return true
    })
  // A slip in the request is no gap in the sources.
  for (const args of [
    ['quote', 'dsc1_12'],
    ['memory', '--after', none],
    ['conversation', decision.id, '--after', none],
    // Another command opens this one.
    ['read', issue],
    ['conversation', issue],
  ])
    await assert.rejects(run(...args), (error) => !say.test(explain(error)))
})

test('help names one command to start with, on its first screen', () => {
  const first = manual.split('\n').slice(0, 24).join('\n')
  assert.match(first, /Start with: +droidspace search/)
  for (const name of ['quote', 'related', 'threads-for', 'brief', 'prior', 'recall'])
    assert.match(first, new RegExp('\\b' + name + '\\b'), name)
})
