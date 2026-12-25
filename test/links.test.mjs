import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cidForLex } from '@atproto/lex-cbor'
import { dispatch, manual } from '../src/dispatch.mjs'
import { compileLenses } from '../src/lenses.mjs'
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

async function lab({ broken = false, oid = 'c'.repeat(40), cwd = undefined } = {}) {
  const createdAt = '2026-01-01T00:00:00.000Z'
  const records = []
  const additional = []
  async function add(collection, rkey, data) {
    const value = { $type: collection, createdAt, ...data }
    records.push({ repo: writer, collection, rkey, value })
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
  const say = (rkey, kind, text, edges = {}, home = thread) =>
    add(messages, rkey, {
      thread: home.location,
      kind,
      text,
      speaker: 'user',
      ...edges,
    })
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
    lenses: async () => {
      if (broken) throw Error('broken')
      return lenses
    },
  }
  const run = (...args) => dispatch(args, account, session, options)
  return { run, oid, thread, finding, decision, link, issue, pull }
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
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', input: '' }).trim()
  git('init', '--quiet', '--template=')
  const user = ['-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid']
  const oid = git(...user, 'commit-tree', git('mktree'), '-m', 'Open the vents')
  git('update-ref', 'HEAD', oid)
  git('config', '--local', 'droidspace.repository', repository)
  const { run, issue, pull, decision } = await lab({ oid, cwd })
  const { history } = await run('why', 'HEAD', '--space')
  assert.equal(history.decisions[0].id, decision.id)
  assert.deepEqual(history.linked.items.map((r) => r.id).sort(), [issue, pull].sort())
})

test('a message says that its speaker is not a name', async () => {
  const { run, finding, decision } = await lab()
  const { item } = await run('read', finding.id)
  assert.match(item.author, /Not recorded.*account in sharedBy/)
  const [hit] = (await run('search', '41 degrees')).matches
  assert.equal(hit.author, item.author)
  // The account that records a decision is the one that makes it.
  assert(!('author' in (await run('read', decision.id)).item))
})

test('help names one command to start with, on its first screen', () => {
  const first = manual.split('\n').slice(0, 24).join('\n')
  assert.match(first, /Start with: +droidspace search/)
  for (const name of ['quote', 'related', 'threads-for', 'brief', 'prior', 'recall'])
    assert.match(first, new RegExp('\\b' + name + '\\b'), name)
})
