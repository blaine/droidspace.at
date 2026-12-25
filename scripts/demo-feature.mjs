// One command for the whole proof. The separate Linear and GitHub apps fill a
// practice Space with an invented feature, then someone with only the reader
// folder traces it. Every step is asserted. Synthetic data, no account.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { practice } from './practice.mjs'

const apps = process.argv.slice(2).map((path) => resolve(path))
if (apps.length !== 2 || !apps.every((path) => existsSync(join(path, 'bin.mjs')))) {
  console.error('Use npm run demo:feature -- LINEAR_APP_CHECKOUT GITHUB_APP_CHECKOUT')
  process.exit(1)
}
const execute = promisify(execFile)
const base = mkdtempSync(join(tmpdir(), 'droidspace-feature-'))
const dir = join(base, 'space')
const stop = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop.abort())
let serving
async function read(...args) {
  const file = join(dir, 'reader', 'droidspace')
  return JSON.parse((await execute(file, args, { maxBuffer: 2 ** 25 })).stdout)
}
let count = 0
const step = (title, ...lines) =>
  console.log(['\n' + ++count + '. ' + title, ...lines].join('\n   '))
const observation = ({ status, newer }) => status + (newer ? ', see ' + newer[0].id : '')
try {
  console.log('Starting three local servers, then sharing through both apps…')
  await new Promise((ready, failed) => {
    serving = practice(dir, stop.signal, ready)
    serving.catch(failed)
  })
  const seed = join(import.meta.dirname, 'practice-seed.mjs')
  await execute(process.execPath, [seed, dir, ...apps])
  // The key is only for checking the answers. No question or lookup uses it.
  const key = JSON.parse(readFileSync(join(dir, 'seed.json'), 'utf8'))
  const known = (name) => key.records[name].id

  const asked = 'why did the roots begin to rot'
  const { outcome, matches, partials, contexts } = await read('evidence', asked)
  const [hit] = [...matches, ...partials]
  assert.equal(hit.id, known('issue, current observation'))
  assert.equal(hit.field, 'comment')
  const { resource, passage } = await read('quote', hit.citation)
  assert(passage.authorId && passage.anchor)
  assert.match(passage.text, /roots began to rot/)
  step(
    'A question finds one comment on a Linear issue',
    'Asked     ' + asked + ' (' + outcome + ')',
    'Found     ' + resource.title,
    'Comment   ' + passage.text,
    'Author    ' + passage.authorId,
    'Citation  ' + hit.citation,
  )

  const decision = (await read('read', resource.messageId)).item
  assert.equal(decision.id, known('decision'))
  assert.equal(decision.kind, 'decision')
  const { oid, repository } = (await read('read', resource.gitLinkIds[0])).item
  const git = ['-C', key.checkout, 'log', '-1', '--format=%H %s', oid]
  const found = execFileSync('git', git, { encoding: 'utf8' }).trim()
  assert(found.startsWith(oid))
  step(
    'The issue leads to its decision and commit',
    'Decision  ' + decision.text,
    'Commit    ' + found,
    'From      ' + repository,
  )

  // The pull request's author is not the one who reviewed it.
  const review = (await read('evidence', 'opens the valves even when')).matches[0]
  assert.equal(review.id, known('pull request and review'))
  assert.equal(review.field, 'reviewComment')
  assert(review.authorId && review.itemActor && review.authorId !== review.itemActor)
  const opened = await read('quote', review.citation)
  assert.equal(opened.passage.authorId, review.authorId)
  step(
    'A review names the reviewer, apart from who opened the pull request',
    'Review    ' + review.text,
    'Reviewer  ' + review.authorId,
    'Opened by ' + review.itemActor,
  )

  const [context] = contexts.filter(({ id }) => id === decision.id)
  const later = await Promise.all(
    context.followups.items.map(async ({ id }) => (await read('read', id)).item),
  )
  const contradiction = later.find(({ id }) => id === known('contradicting evidence'))
  assert(contradiction)
  step(
    'Later evidence about that decision is flagged beside it',
    'Later     ' + contradiction.text,
  )

  const handoff = (await read('evidence', 'handoff watering bench')).matches.find(
    ({ text }) => text.startsWith('Handoff: '),
  )
  assert.equal(handoff.id, known('handoff'))
  // The search already says that it cites something old, and where to look.
  const { total, items: old } = handoff.supersededCitations
  assert.equal(total, 1)
  assert.deepEqual(
    old[0].newer.map(({ id }) => id),
    [known('issue, current observation')],
  )
  const { evidence } = await read('handoff', 'check', handoff.id)
  const states = evidence.map((e) => [e.status, e.observation?.status])
  assert.deepEqual(states, [
    ['verified', 'superseded'],
    ['verified', 'only'],
    ['unavailable-or-changed', undefined],
  ])
  step(
    'An earlier handoff is found and each citation is checked again',
    'Search says ' + total + ' of its citations has been replaced by a newer record',
    ...evidence.map((e) =>
      e.text
        ? e.status + ' (' + observation(e.observation) + ')\n     ' + e.text
        : e.status + '\n     ' + e.citation,
    ),
  )

  const unrelated = 'who pays for the insurance'
  const nothing = await read('evidence', unrelated)
  assert.equal(nothing.outcome, 'none')
  assert.equal(nothing.matches.length + nothing.partials.length, 0)
  step(
    'An unrelated question finds nothing',
    'Asked     ' + unrelated,
    'Searched  ' + nothing.searched.passages + ' passages (none)',
  )
  console.log('\nEvery step was checked. The accounts, Space and repository are gone.')
} finally {
  stop.abort()
  await serving?.catch(() => {})
  rmSync(base, { recursive: true, force: true })
}
