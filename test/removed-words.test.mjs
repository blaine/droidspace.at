// Somebody takes words out of an issue. The older version of its record still has them, and only
// whoever names that version, with its ID or a citation, may get them. Every command that reads
// is asked here, so a new one can't bring them back unnoticed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existingRecords } from '../src/apps.mjs'
import { dispatch, manual } from '../src/dispatch.mjs'
import { mappingParts } from '../src/lenses.mjs'
import { memory } from '../src/memory.mjs'
import { recordId } from '../src/model.mjs'
import { everything, issue, limitedSpace, mapping } from './limited.mjs'
import { unnamed } from '../src/recall.mjs'

const owner = 'did:web:project.example.org'
const [app, writer] = ['did:web:app.example.org', 'did:web:writer.example.org']
const space = `at:space/${owner}/at.droidspace.project/lab`
const repository = 'https://example.org/team/turbine'
const removed = /ostrander|harbourmaster/i
// A mapping with everything that one can have, so that a reader can get each part of a record.
const named = (field, each, more) => ({ field, each, anchor: 'id', text: 'text', ...more })
const written = { authorId: 'authorId', createdAt: 'createdAt', updatedAt: 'updatedAt' }
const full = mapping({
  actor: 'opener',
  passages: [
    { field: 'source', anchor: 'id', text: 'url' },
    named('state', 'states'),
    named('body', 'bodies', { authorId: 'authorId' }),
    named('comment', 'comments', written),
    named('authorLabel', 'labels', { authorId: 'authorId' }),
    named('authorName', 'people'),
  ],
})
const all = {
  ...everything,
  fields: full.lenses[0].passages.map(({ field }) => field),
}

function commitIn(cwd) {
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', input: '' }).trim()
  git('init', '--quiet', '--template=')
  const user = ['-c', 'user.name=Tester', '-c', 'user.email=test@example.invalid']
  const oid = git(...user, 'commit-tree', git('mktree'), '-m', 'Oil the bearing')
  git('update-ref', 'HEAD', oid)
  git('config', '--local', 'droidspace.repository', repository)
  return oid
}

const day = (n) => `2025-12-0${n}T00:00:00Z`

async function lab(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'droidspace-removed-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const oid = commitIn(cwd)
  const s = limitedSpace(space, owner, [app, writer])
  await s.install(await s.offer(await s.lens(app, full), [all]), 'everything')
  const body = (text) => [{ id: 'b1', text, authorId: 'U_ada' }]
  const said = (text) => [
    { ...{ id: 'c1', text, authorId: 'U_bo' }, createdAt: day(1), updatedAt: day(1) },
  ]
  const about = (state, name, label, opener) => ({
    states: [{ id: 's1', text: state }],
    people: [{ id: 'U_bo', text: name }],
    labels: [{ id: 'c1', text: label, authorId: 'U_bo' }],
    opener,
  })
  const share = async (rkey, change) => {
    const now = about('Open', 'Bo', 'Desk', 'U_ada')
    const value = { reviews: [], comments: [], ...now, ...change }
    const { ref } = await s.record(app, issue(value), rkey)
    return { ref, id: recordId(ref), url: change.url }
  }
  const old = await share('one', {
    title: 'Turbine bill from Ostrander',
    bodies: body(`Ostrander sent the bill to the harbourmaster. Fixed in ${oid}.`),
    comments: said('The breaker trips first.'),
    ...about(
      'Blocked by Ostrander',
      'Bo Harbourmaster',
      'Harbour of Ostrander',
      'U_ostrander',
    ),
  })
  // The newest one still says what the comment said.
  const now = await share('two', {
    title: 'Turbine bill',
    updatedAt: '2026-01-02T00:00:00Z',
    bodies: body('The bill is paid.'),
    comments: said('The breaker trips first.'),
  })
  // The app lost sight of this one, and nobody can tell why.
  const lost = { id: 'ISSUE-9', url: 'https://tracker.example.org/9' }
  const gone = await share('gone', {
    ...lost,
    title: 'Ostrander again',
    bodies: body('The harbourmaster paid Ostrander.'),
    ...about('Lost by Ostrander', 'Harbourmaster', 'Ostrander', 'U_ostrander'),
  })
  const notice = await share('notice', {
    ...lost,
    title: 'ISSUE-9 · could not be refreshed',
    updatedAt: '2026-01-02T00:00:00Z',
    bodies: [],
    comments: [],
  })
  const beside = await share('beside', {
    ...{ id: 'ISSUE-8', url: 'https://tracker.example.org/8', title: 'A dripping tap' },
    links: [{ target: old.ref }, { target: gone.ref }],
  })
  const { resources } = await memory(s.project, space)
  const cite = ({ id }, field) =>
    resources.find((r) => r.id === id).passages.find((p) => p.field === field).citation
  const { at: thread, id: threadId } = await s.say(writer, 'plans', { title: 'Bill plans' })
  const say = (rkey, kind, text) => s.say(writer, rkey, { thread, kind, text })
  const [title, text] = [cite(old, 'title'), cite(old, 'body')]
  const comment = cite(old, 'comment')
  const question = await say('question', 'question', 'Who pays the turbine bill?')
  const decision = await say('decision', 'decision', `Pay the turbine bill, see ${text}.`)
  const handoff = await say(
    ...['handoff', 'observation'],
    `Result: the bill is paid.\nEvidence: ${title} ${text} ${comment} ${cite(gone, 'body')}`,
  )
  await s.report(app, { failing: ['gone', 'one'] })

  const account = {
    did: writer,
    open: () => ({
      ...s.project,
      snapshot: async () => (await s.project.snapshotWithCollections([], () => [])).result,
    }),
  }
  const run = (args, role = 'reader') =>
    dispatch(
      args,
      account,
      { space, role, identifier: writer, profile: 'test' },
      { cwd, stateDir: cwd, input: async () => '', lenses: async () => [] },
    )
  const ids = { old, now, gone, notice, beside, question, decision, handoff }
  return { s, run, oid, threadId, comment, text, title, ...ids }
}

// What each command is asked. Nothing here is an ID or a citation of an older version, or a
// word that was taken out.
const reading = ({ oid, threadId, now, notice, beside, question, decision, handoff }) => {
  const queries = [
    'turbine',
    'bill',
    'ISSUE-9',
    'Who sent the turbine bill?',
    'breaker',
    oid,
  ]
  const records = [now, notice, beside, question, decision, handoff].map((r) => r.id)
  const each = (list) => list.map((one) => [one])
  return {
    search: [...each(queries), ['--messages', 'bill']],
    evidence: each(queries),
    recall: each(['bill', 'turbine']),
    prior: each(['bill', 'turbine']),
    memory: [
      ...[[], ['--all'], ['--kind', 'issue'], ['--kind', 'issue', '--all']],
      ...[...each([...records, threadId]), records],
    ],
    conversation: each([threadId, decision.id]),
    related: each([...records, threadId]),
    commits: each([threadId]),
    'threads-for': [[repository, oid]],
    handoff: [['check', handoff.id]],
    brief: [[]],
    catchup: [[]],
    inbox: [[]],
    threads: [[]],
    read: each([threadId, question.id, decision.id, handoff.id]),
    documents: [[]],
    apps: [['list']],
    catalog: [['list']],
    why: [['HEAD'], ['HEAD', '--space']],
    archaeology: [['evidence', 'HEAD']],
  }
}
// Why nothing is asked of the others.
const apart = {
  quote: 'takes only citations',
  open: 'is another name for quote and memory',
  'check-draft': 'takes a text, which names what it cites',
  archive: 'writes every record of the Space to a file',
  withdraw:
    'names the items of the account itself, and test/withdraw.test.mjs checks its words',
  agree: 'counts the items of the account itself and shows nothing of them',
  linear: 'is a connector with a source of its own',
  github: 'is a connector with a source of its own',
  notion: 'is a connector with a source of its own',
  slack: 'is a connector with a source of its own',
  'show-again': 'shows no record, only who can read them',
  decision: 'shows the writer what their own text cites',
  alternative: 'shows the writer what their own text cites',
  ...Object.fromEntries(
    ['login', 'logout', 'whoami', 'doctor', 'members', 'join', 'lenses'].map((op) => [
      op,
      'is about accounts and settings',
    ]),
  ),
  ...Object.fromEntries(
    ['create', 'grant', 'remove', 'share', 'include', 'ask', 'reply', 'link'].map((op) => [
      op,
      'writes what the person gives it',
    ]),
  ),
  observation: 'writes what the person gives it',
  hide: 'shows what the review of a removal shows, for an account that is gone already',
}

test('no command that reads gives words that were taken out, unless somebody names them', async (t) => {
  const s = await lab(t)
  const asked = reading(s)
  // The manual has some words of text at the same indent.
  const text = ['repeat', 'former', 'is']
  const commands = new Set(manual.match(/^ {2}[a-z][a-z-]*/gm).map((op) => op.trim()))
  assert.deepEqual(
    [...commands].filter(
      (op) => ![...text, ...Object.keys({ ...asked, ...apart })].includes(op),
    ),
    [],
    'Say here what a new command shows of older versions.',
  )
  let answers = 0
  const slipped = []
  for (const [op, calls] of Object.entries(asked))
    for (const args of calls) {
      const answer = JSON.stringify(await s.run([op, ...args]))
      const [words] = removed.exec(answer) ?? []
      if (words) slipped.push([op, ...args].join(' ') + ' says ' + words)
      answers++
    }
  assert.deepEqual(slipped, [])
  assert(answers > 40)

  // Whoever names it gets it, and sees that it is an older one.
  for (const args of [
    ['quote', s.text],
    ['memory', s.old.id],
    ['evidence', s.old.id],
    ['memory', s.gone.id],
  ]) {
    const answer = JSON.stringify(await s.run(args))
    assert.match(answer, removed, args[0])
    assert.match(answer, /"status":"superseded"/)
  }
})

test('the mapping of these tests has every part that a mapping can have', () => {
  const [lens] = full.lenses
  const keys = (rows) => [...new Set(rows.flatMap((row) => Object.keys(row)))].sort()
  const { lens: whole, passage, relation } = mappingParts
  assert.deepEqual(keys([lens]), [...whole].sort())
  assert.deepEqual(keys(lens.passages), [...passage].sort())
  assert.deepEqual(keys(lens.relations), [...relation].sort())
})

// A part that a mapping gets later is not in this list, and so it can't come through.
test('only what identifies an older version comes from it', () => {
  const parts = ['id', 'ref', 'revision', 'lens', 'title', 'itemActor', 'losses', 'later']
  const make = (word) => ({
    ...Object.fromEntries(parts.map((part) => [part, word])),
    passages: [
      {
        ...{ field: 'body', anchor: 'b', text: 'same', citation: word },
        ...{ authorId: 'U_ada', authorName: word },
      },
      { field: 'state', anchor: 's', text: word, citation: word },
    ],
  })
  const old = { ...make('old'), heldBack: { fields: ['x'] } }
  old.observation = { status: 'superseded', newer: [{ id: 'new' }] }
  const seen = unnamed(old, (id) => (id === 'new' ? make('new') : undefined))
  const from = (word) => parts.filter((part) => seen[part] === word)
  assert.deepEqual(from('old'), ['id', 'ref', 'revision', 'lens'])
  assert.deepEqual(from('new'), ['title', 'losses', 'later'])
  // They name two people, so it is unknown here.
  assert.equal(seen.itemActor, undefined)
  assert.deepEqual(seen.passages, [
    {
      ...{ field: 'body', anchor: 'b', text: 'same', citation: 'old' },
      ...{ authorId: 'U_ada', authorName: 'new' },
    },
  ])
  assert.deepEqual([seen.heldBack, seen.observation], [old.heldBack, old.observation])
  // Nothing says what the item is now, so nothing is said of it.
  const alone = unnamed(old, () => undefined)
  assert.deepEqual([alone.id, alone.title, alone.itemActor], ['old', undefined, undefined])
  assert.deepEqual(alone.passages, [])
})

test('a link to an older version stays, with what the newest one still says', async (t) => {
  const { run, old, now, gone, notice, beside, decision, handoff, text, comment } =
    await lab(t)
  const linked = async (id) => (await run(['memory', id])).linked.items
  const [row, ...others] = await linked(decision.id)
  assert.deepEqual([row.id, others], [old.id, []])
  assert.equal(row.title, 'Turbine bill')
  assert.equal(row.through.citation, text)
  assert.deepEqual(
    [row.observation.status, row.observation.newer.map((n) => n.id)],
    ['superseded', [now.id]],
  )
  // The comment is the same in both.
  assert.deepEqual(
    row.passages.map((p) => [p.field, p.text, p.citation]),
    [['comment', 'The breaker trips first.', comment]],
  )
  assert.equal(row.morePassages, 2)
  const rows = await linked(handoff.id)
  const at = rows.find((r) => r.id === gone.id)
  assert.deepEqual([at.title, at.passages], ['ISSUE-9 · could not be refreshed', []])
  assert.equal(at.observation.newer[0].id, notice.id)

  const { relations } = (await run(['memory', beside.id])).item
  assert.deepEqual(
    relations.map(({ id, status, record }) => [id, status, record.title, record.text]),
    [
      [old.id, 'linked', 'Turbine bill', 'The breaker trips first.'],
      // Its address is the same in both.
      [gone.id, 'linked', 'ISSUE-9 · could not be refreshed', gone.url],
    ],
  )
  // related names them too, although they are no messages.
  assert.deepEqual(
    (await run(['related', beside.id])).items.map((r) => [r.id, r.title]),
    relations.map(({ id, record }) => [id, record.title]),
  )
  // With --all, an older one stands under the title that the item has now.
  const { items, states, withoutState } = await run(['memory', '--kind', 'issue', '--all'])
  assert.deepEqual(
    items
      .filter((i) => [old.id, now.id].includes(i.id))
      .map((i) => [i.title, i.state, i.observation?.status]),
    [
      ['Turbine bill', 'Open', undefined],
      ['Turbine bill', undefined, 'superseded'],
    ],
  )
  // So the counts are of the current ones, and nothing says that a state is missing.
  assert.deepEqual([states, withoutState], [{ Open: 3 }, undefined])
})

// Two people can write the same words in the same place. An older version says who wrote them
// there, and a name may only come from the newest one if it names that account.
test('an older citation never gets the account, the names or the times of the newest version', async (t) => {
  const { s, run } = await lab(t)
  const comment = (authorId, n) => [
    { id: 'c1', text: 'Approved.', authorId, createdAt: day(n), updatedAt: day(n) },
  ]
  const share = async (id, rkey, authorId, n, label, name) => {
    const url = 'https://tracker.example.org/' + id
    const value = {
      ...{ id, url, title: 'Order ' + id, updatedAt: day(n), opener: authorId },
      ...{ bodies: [], reviews: [], comments: comment(authorId, n), states: [] },
      labels: label ? [{ id: 'c1', text: label, authorId }] : [],
      people: [{ id: authorId, text: name }],
    }
    return recordId((await s.record(app, issue(value), rkey)).ref)
  }
  const olds = [
    await share('A', 'a1', 'U_bo', 1, 'Desk', 'Bo Harbourmaster'),
    await share('B', 'b1', 'U_bo', 1, 'Desk', 'Bo Harbourmaster'),
  ]
  // Another account in one of them, and only another name in the other.
  await share('A', 'a2', 'U_cy', 2, 'Office', 'Cy')
  await share('B', 'b2', 'U_bo', 2, 'Office', 'Bo')
  const { resources } = await memory(s.project, space)
  const citations = olds.map(
    (id) =>
      resources.find((r) => r.id === id).passages.find((p) => p.field === 'comment')
        .citation,
  )
  const { at: thread } = await s.say(writer, 'orders', { title: 'Orders' })
  const text = `Result: approved.\nEvidence: ${citations.join(' ')}`
  const kind = 'observation'
  const note = await s.say(writer, 'approved', { thread, kind, text })

  const who = (p) => [p.authorId, p.authorLabel, p.authorName, p.createdAt, p.updatedAt]
  const expected = [
    ['U_bo', undefined, undefined, day(1), day(1)],
    ['U_bo', 'Office', 'Bo', day(1), day(1)],
  ]
  const { evidence } = await run(['handoff', 'check', note.id])
  assert.deepEqual(
    citations.map((c) => who(evidence.find((e) => e.citation === c))),
    expected,
  )
  const { linked } = await run(['memory', note.id])
  const rows = olds.map((id) => linked.items.find((r) => r.id === id))
  const said = (row) => row.passages.find((p) => p.text === 'Approved.')
  assert.deepEqual(rows.map(said).map(who), expected)
  // Who opened the item is said only if both versions say the same.
  assert.deepEqual(
    rows.map((row) => row.itemActor),
    [undefined, 'U_bo'],
  )
  const answers = [await run(['related', note.id]), { evidence, linked }]
  assert.doesNotMatch(JSON.stringify(answers), /U_cy|"Cy"/)
  // Whoever names it reads the same account and times.
  const { passage } = await run(['quote', citations[0]])
  assert.deepEqual([passage.authorId, passage.createdAt], ['U_bo', day(1)])
})

test('a check of a handoff resolves each citation and gives no words that were taken out', async (t) => {
  const { run, old, now, handoff, title, text, comment } = await lab(t)
  const { evidence } = await run(['handoff', 'check', handoff.id])
  const at = (citation) => evidence.find((e) => e.citation === citation)
  for (const citation of [title, text]) {
    const row = at(citation)
    assert.deepEqual([row.status, row.id, row.title], ['verified', old.id, 'Turbine bill'])
    assert.equal(row.observation.newer[0].id, now.id)
    assert.equal(row.text, undefined)
    assert.match(row.about, /no longer has the cited words/)
  }
  // The newest one still says this.
  assert.equal(at(comment).text, 'The breaker trips first.')
  assert.equal(at(comment).about, undefined)
})

test('an owner who looks at an app sees no title of an older version', async (t) => {
  const { s, run, gone, old } = await lab(t)
  const { installations } = await run(['apps', 'list'])
  assert.deepEqual(installations[0].report.failing, [
    { id: gone.id, title: 'ISSUE-9 · could not be refreshed' },
    { id: old.id, title: 'Turbine bill' },
  ])
  const { lens } = await s.lens(app, mapping()).then((l) => ({ lens: l }))
  const rows = s.rows.filter(({ ref }) => ref.collection === old.ref.collection)
  const { total, sample } = existingRecords(lens, rows)
  assert.equal(total, 5)
  assert.deepEqual(sample.map((r) => r.title).sort(), [
    'A dripping tap',
    'ISSUE-9 · could not be refreshed',
    'Turbine bill',
  ])
})

test('the ID of one version with the CID of another says which ID to use', async (t) => {
  const { run, old, now, beside } = await lab(t)
  const mixed = (a, b) => run(['memory', a.id, '--cid', b.ref.cid])
  await assert.rejects(mixed(now, old), (error) => {
    assert.match(error.message, /another version of this record/)
    assert(error.message.includes(old.id))
    assert.doesNotMatch(error.message, removed)
    return true
  })
  await assert.rejects(mixed(beside, old), /belongs to another record, with the ID/)
  await assert.rejects(
    run(['memory', now.id, '--cid', 'bafyother']),
    /unavailable or changed/,
  )
  assert.equal((await run(['memory', old.id, '--cid', old.ref.cid])).item.id, old.id)
})
