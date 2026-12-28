// Fills a running practice Space with one feature's history, for testing
// whether someone new can find it. Issues and reviews arrive through the
// independent Linear and GitHub apps, run as separate processes against
// synthetic sources. Uses published commands only. All content is invented.
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { batches, issues } from './practice-noise.mjs'

const options = process.argv.slice(2)
const crowded = options.at(-1) === '--crowd' && !!options.pop()
const [dir, linearApp, githubApp] = options.map((p) => resolve(p))
if (options.length !== 3 || !existsSync(join(dir, 'ready'))) {
  console.error(
    'Use node scripts/practice-seed.mjs PRACTICE_DIR LINEAR_APP GITHUB_APP [--crowd]',
  )
  process.exit(1)
}
const { space, people } = JSON.parse(readFileSync(join(dir, 'practice.json'), 'utf8'))
const sources = join(dir, 'sources')
const checkout = join(dir, 'mistline')
const cli = join(dir, 'droidspace')
const repository = 'https://github.com/glasshouse/mistline'
mkdirSync(join(sources, 'bin'), { recursive: true })

const execute = (file, args, { input = '', env, cwd } = {}) =>
  new Promise((done, failed) => {
    const child = execFile(
      file,
      args,
      { cwd, env, maxBuffer: 2 ** 23 },
      (error, out, err) =>
        error
          ? failed(Error([file, ...args].join(' ') + '\n' + err))
          : done(JSON.parse(out)),
    )
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input))
  })
// Approval is automatic here because every word below is ours.
async function approve(send, args, options) {
  const { approval } = await send(args, options)
  return send([...args, '--approve', approval], options)
}
const as = (profile) => (args, options) =>
  execute(cli, ['--profile', profile, ...args], options)
const app = (path, profile, env, flags = []) => {
  const args = [...flags, join(path, 'bin.mjs'), '--profile', profile]
  const all = { ...process.env, DROIDSPACE_CLI: cli, ...env }
  return (rest) => execute(process.execPath, [...args, ...rest], { env: all })
}

// A small real repository, so commit links can be checked.
const elsewhere = 'https://github.com/example-works/upkeep'
const elsewhereAt = join(sources, 'upkeep')
for (const path of [checkout, elsewhereAt]) mkdirSync(path)
function git(cwd, ...args) {
  const who = {
    NAME: 'Alice',
    EMAIL: 'alice@example.invalid',
    DATE: '2026-03-02T09:00:00Z',
  }
  const env = {
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  }
  for (const role of ['AUTHOR', 'COMMITTER'])
    for (const [k, v] of Object.entries(who)) env['GIT_' + role + '_' + k] = v
  return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
}
for (const path of [checkout, elsewhereAt])
  git(path, 'init', '--quiet', '--initial-branch=main')
function commit(code, message) {
  writeFileSync(join(checkout, 'schedule.mjs'), code)
  git(checkout, 'add', 'schedule.mjs')
  return commitTo(checkout, message)
}
function commitTo(cwd, message) {
  git(cwd, 'commit', '--quiet', '--allow-empty', '-m', message)
  return git(cwd, 'rev-parse', 'HEAD')
}
const timed = 'export const seconds = 240\nexport const everyHours = 3\n'
const first = commit(timed, 'Open the valves on a clock')
const guarded = commit(
  timed + 'export const mayRun = (tank) => tank.float === "up"\n',
  'Skip a run while the reservoir is low',
)
git(checkout, 'remote', 'add', 'origin', repository + '.git')

// Synthetic sources. Only these files answer the two apps.
const linearFile = join(sources, 'linear.json')
const stub =
  'data:text/javascript,' +
  encodeURIComponent(
    "import { readFileSync } from 'node:fs'\nglobalThis.fetch = async () => new Response(readFileSync(" +
      JSON.stringify(linearFile) +
      "), { headers: { 'content-type': 'application/json' } })",
  )
writeFileSync(
  join(sources, 'bin', 'gh'),
  '#!/bin/sh\ncat > /dev/null\nexec cat "' + join(sources, 'github.json') + '"\n',
  { mode: 0o700 },
)
const { sample } = await import(pathToFileURL(join(linearApp, 'src/sample.mjs')))
const uuid = (n) => '30000000-0000-4000-8000-' + String(n).padStart(12, '0')
const workspace = uuid(1)
function issue(number, title, description, state, comments, updatedAt, team = 'GLA') {
  const node = {
    ...structuredClone(sample.issue),
    id: uuid(number * 100),
    identifier: team + '-' + number,
    title,
    description,
    updatedAt,
    state: { id: uuid(state.length), ...{ name: state, type: 'started' } },
  }
  node.comments.nodes = comments.map(([id, author, body, at]) => ({
    id: uuid(number * 100 + id),
    user: { id: uuid(author) },
    externalUser: null,
    botActor: null,
    parent: null,
    body,
    updatedAt: at,
  }))
  writeFileSync(
    linearFile,
    JSON.stringify({ data: { organization: { id: workspace }, issue: node } }),
  )
}
const page = (nodes) => ({
  totalCount: nodes.length,
  pageInfo: { hasNextPage: false },
  nodes,
})
function pull() {
  const at = '2026-03-04T10:00:00Z'
  const [tamsin, idris] = ['tamsin', 'idris'].map((login) => ({ id: 'U_' + login, login }))
  const remark = (id, author, body) => ({
    id,
    author,
    body,
    createdAt: at,
    updatedAt: at,
    isMinimized: false,
    minimizedReason: null,
  })
  const review = (id, author, body, state, oid, comments) => ({
    ...remark(id, author, body),
    state,
    submittedAt: at,
    commit: { oid },
    comments: page(comments),
  })
  const thread = {
    __typename: 'PullRequest',
    id: 'PR_glass12',
    number: 12,
    url: repository + '/pull/12',
    title: 'Open the valves on a clock',
    body: 'Replaces the moisture reading for bench four. See GLA-17.',
    createdAt: at,
    lastEditedAt: null,
    updatedAt: at,
    author: tamsin,
    pullState: 'MERGED',
    mergedBy: tamsin,
    mergeCommit: { id: 'C_glass2', oid: guarded },
    comments: page([]),
    reviews: page([
      review('PRR_glass1', idris, 'One blocker.', 'CHANGES_REQUESTED', first, [
        {
          ...remark(
            'PRRC_glass1',
            idris,
            'This opens the valves even when the reservoir is nearly empty. The pump would draw air and burn out its seal. Check the float before every run.',
          ),
          state: 'SUBMITTED',
          path: 'schedule.mjs',
          originalLine: 1,
          originalCommit: { oid: first },
          replyTo: null,
        },
      ]),
      review('PRR_glass2', idris, 'The float check covers it.', 'APPROVED', guarded, []),
    ]),
    commits: page([
      { commit: { id: 'C_glass1', oid: first, author: { user: tamsin } } },
      { commit: { id: 'C_glass2', oid: guarded, author: { user: tamsin } } },
    ]),
  }
  const data = {
    viewer: tamsin,
    repository: {
      id: 'R_glass',
      nameWithOwner: 'glasshouse/mistline',
      visibility: 'PRIVATE',
      thread,
    },
  }
  writeFileSync(join(sources, 'github.json'), JSON.stringify({ data }))
}

const { alice, bob } = people
const [owner, writer, reader] = ['owner', 'writer', 'reader'].map(as)
const login = (name, person, role) => as(name)(['login', person.pds, space, role])
await login('manager', alice, 'manager')
await login('curator', alice, 'curator')
await login('offers', bob, 'provider')
const manager = as('manager')

/** Offers and installs an app, then returns how to run its worker. */
async function connect(name, collection, path, env, flags, offerArgs, preset) {
  await login(name, bob, 'worker:' + collection)
  const provider = app(path, 'offers', env, flags)
  await approve(provider, ['publish'])
  const offer = await approve(provider, ['offer', ...offerArgs])
  await approve(manager, ['apps', 'install', bob.did, offer.ref.rkey, preset])
  const { installations } = await manager(['apps', 'list'])
  const { cid } = installations.find((i) => i.collection === collection)
  const worker = app(path, name, env, flags)
  return (item, message) =>
    approve(worker, [
      'share',
      cid,
      preset,
      item,
      ...(message ? ['--message', message] : []),
    ])
}
const say = async (send, key, turn, title, prompt, reply) =>
  approve(send, ['share', key, turn], { input: { title, prompt, reply } })
const note = async (send, kind, thread, cites, text) =>
  (await approve(send, [kind, thread, ...cites], { input: text })).id
const records = {}
const keep = async (name, id) => {
  const { item } = await reader(['memory', id])
  records[name] = { id, cid: item.ref.cid, writer: item.ref.repo }
  return item
}
// The published resource ID. See docs/interfaces.md, section 1.
const idOf = ({ space, repo, collection, rkey }) =>
  createHash('sha256')
    .update(JSON.stringify(JSON.stringify([space, repo, collection, rkey])))
    .digest('hex')

const linearEnv = {
  LINEAR_ORGANIZATION_ID: workspace,
  LINEAR_ORGANIZATION_NAME: 'Practice workspace',
  LINEAR_API_KEY: 'synthetic',
  LINEAR_ACCESS_TOKEN: '',
  DROIDSPACE_LINEAR_HOME: join(dir, 'state', 'linear-app'),
}
const shareIssue = await connect(
  'linear',
  'at.droidspace.linear.issue',
  linearApp,
  linearEnv,
  ['--import', stub],
  [],
  'comments',
)
const githubHome = join(dir, 'state', 'github-app')
mkdirSync(githubHome, { recursive: true, mode: 0o700 })
const shareItem = await connect(
  'github',
  'at.droidspace.github.conversation',
  githubApp,
  {
    PATH: join(sources, 'bin') + delimiter + process.env.PATH,
    HOME: githubHome, // The app keeps its state under the home folder.
  },
  [],
  ['glasshouse/mistline'],
  'reviews',
)

// Unrelated work, so an overview can't show the story by itself. The second
// half goes in after it.
async function crowd(half) {
  if (!crowded) return
  const middle = batches.length / 2
  for (const batch of half ? batches.slice(middle) : batches.slice(0, middle)) {
    const [send, other] = batches.indexOf(batch) % 2 ? [owner, writer] : [writer, owner]
    const said = []
    for (const [i, { title, prompt, reply }] of batch.exchanges.entries())
      said.push(
        await say(send, batch.key + '-' + i, batch.key + '-' + i, title, prompt, reply),
      )
    const [{ threadId, answerId }] = said
    if (batch.decision) {
      const second = await note(
        other,
        'alternative',
        threadId,
        [answerId],
        batch.alternative,
      )
      await note(send, 'decision', threadId, [answerId, second], batch.decision)
      await approve(
        send,
        ['link', threadId, elsewhere, commitTo(elsewhereAt, batch.commit), answerId],
        { cwd: elsewhereAt },
      )
    }
    // Said in other conversations, so these show up as overlapping work too.
    for (const [i, text] of batch.notes.entries())
      await note(other, 'observation', said[i + 1].threadId, [answerId], text)
    if (batch.handoff) {
      const { citation } = (await reader(['memory', answerId])).item.passages[0]
      const input = batch.handoff
        .map((line) => (typeof line === 'function' ? line(citation) : line))
        .join('\n')
      await approve(other, ['handoff', threadId, answerId], { input })
    }
  }
  const rows = half ? issues.slice(3) : issues.slice(0, 3)
  for (const [number, title, description, comment] of rows) {
    const at = (half ? '2026-11-' : '2026-01-') + number + 'T09:00:00.000Z'
    issue(number, title, description, 'Backlog', [[1, 5, comment, at]], at, 'OPS')
    await shareIssue('OPS-' + number)
  }
}
await crowd(0)

// One fact in a conversation of its own. Nothing else cites or mentions it.
const stuck = await say(
  writer,
  'stuck-valve',
  'sunday',
  'Water still running on Sunday',
  'The controller was off and bench four still had water running. How do I stop it?',
  'The valve had jammed open. Close the red tap behind the potting shed, which shuts off that whole line, then free the valve by hand.',
)
await keep('fact outside the handoff', stuck.answerId)

const probe = await say(
  owner,
  'bench-four',
  'probe',
  'Seedlings wilting on bench four',
  'The moisture reading says bench four is wet, but the seedlings are wilting. Why?',
  'The probe cable runs beside the pump feed. Each time the pump starts, the reading jumps to wet and stays there for an hour, so the controller skips the next watering.',
)
const average = await note(
  writer,
  'alternative',
  probe.threadId,
  [probe.answerId],
  'Fit two probes per bench and average them. Ruled out for now: both cables would follow the same duct and pick up the same interference.',
)
const decision = await note(
  owner,
  'decision',
  probe.threadId,
  [probe.answerId, average],
  'Water bench four by the clock and ignore the moisture probe. A fixed schedule is enough in every season.',
)
await keep('finding', probe.answerId)
await keep('rejected alternative', average)
await keep('decision', decision)

const reported = [1, 5, 'Trays were bone dry by mid-afternoon.', '2026-03-01T09:00:00.000Z']
issue(
  17,
  'Bench four dries out between waterings',
  'Each run lasts four minutes, every three hours.',
  'In Progress',
  [reported],
  '2026-03-03T09:00:00.000Z',
)
const early = await shareIssue('GLA-17', decision)
const earlyItem = await keep('issue, first observation', idOf(early.ref))
pull()
const reviewed = await shareItem('glasshouse/mistline#12', decision)
const reviewItem = await keep('pull request and review', idOf(reviewed.ref))
const link = await approve(owner, ['link', probe.threadId, repository, guarded, decision], {
  cwd: checkout,
})
await keep('commit link', link.id)

// A source that can be named but no longer read: its mapping is switched off.
const forum = { from: 'examples/community/', collection: 'example.discourse.topic' }
const root = join(import.meta.dirname, '..')
const { sample: topic, convert } = await import(
  pathToFileURL(join(root, forum.from, 'discourse.mjs'))
)
const thread = structuredClone(topic)
thread.topic.title = 'Which nozzle size suits propagation trays?'
thread.topic.post_stream.posts[0].raw = 'Coarse droplets flatten my seedlings.'
thread.topic.post_stream.posts[1].raw =
  'Use the 0.6 mm nozzle. Anything larger bruises them.'
const mapping = JSON.parse(readFileSync(join(root, forum.from, 'discourse.json'), 'utf8'))
await login('forum', bob, 'worker:' + forum.collection)
const lens = await approve(as('offers'), ['catalog', 'publish'], { input: mapping })
const { offer: described } = await import(
  pathToFileURL(join(root, forum.from, 'discourse-app.mjs'))
)
const forumOffer = await approve(as('offers'), ['apps', 'offer', lens.ref.rkey], {
  input: described,
})
await approve(manager, ['apps', 'install', bob.did, forumOffer.ref.rkey, 'topic'])
const installed = (await manager(['apps', 'list'])).installations
const forumCid = installed.find((i) => i.collection === forum.collection).cid
const posted = await approve(as('forum'), ['apps', 'capture', forumCid], {
  input: convert(thread),
})
const forumItem = await keep('forum topic, later unreadable', idOf(posted.ref))
const cite = (item, words) => item.passages.find((p) => p.text.includes(words)).citation

const handoff = await approve(writer, ['handoff', probe.threadId], {
  input: [
    'Handoff: watering bench four',
    'Result: the controller now waters bench four by the clock and no longer reads the probe.',
    'Evidence: ' +
      cite(earlyItem, 'four minutes') +
      ' gives the length and spacing of a run.',
    cite(reviewItem, 'burn out its seal') +
      ' is why a run is skipped when the reservoir is low.',
    cite(forumItem, '0.6 mm') + ' is the nozzle advice we followed.',
    'Open question: is the schedule still right once the weather warms up?',
    'Next action: weigh the trays before and after a run in hot weather.',
  ].join('\n'),
})
await keep('handoff', handoff.id)
await approve(as('curator'), ['catalog', 'disable', forum.collection])

// What happened after the handoff.
issue(
  17,
  'Bench four dries out between waterings',
  'Each run lasts ninety seconds, every hour.',
  'Done',
  [
    reported,
    [
      2,
      6,
      'The compost never drained and the roots began to rot, so we shortened it.',
      '2026-05-20T09:00:00.000Z',
    ],
  ],
  '2026-05-20T09:00:00.000Z',
)
const late = await shareIssue('GLA-17', decision)
await keep('issue, current observation', idOf(late.ref))
const heat = await say(
  writer,
  'heatwave',
  'weights',
  'Tray weights during the heatwave',
  'Did the fixed schedule cope with last week?',
  'No. On the two hottest days the trays lost twice the water a run puts back. With its cable moved to a shielded duct, the probe now agrees with the tray weights to within three percent.',
)
const contradiction = await note(
  writer,
  'observation',
  heat.threadId,
  [heat.answerId, decision],
  'The clock alone is not enough in hot weather, and the reason for ignoring the probe is gone now that its cable is shielded.',
)
await keep('contradicting evidence', contradiction)

// Shares words with the story and answers none of it.
issue(
  9,
  'Clock on the packing bench runs four minutes fast',
  'The wall clock by the reservoir door gains about four minutes a week.',
  'Backlog',
  [[1, 5, 'Replaced the battery. Still fast.', '2026-04-02T09:00:00.000Z']],
  '2026-04-02T09:00:00.000Z',
)
const decoy = await shareIssue('GLA-9')
await keep('near match', idOf(decoy.ref))
await crowd(1)

writeFileSync(
  join(dir, 'seed.json'),
  JSON.stringify({ space, checkout, records }, null, 2) + '\n',
)
console.log(
  'Seeded ' + Object.keys(records).length + ' records. See ' + join(dir, 'seed.json'),
)
