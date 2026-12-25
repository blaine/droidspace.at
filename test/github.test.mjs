import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { github } from '../src/github.mjs'
import { catalogCommand } from '../src/catalog-command.mjs'
import { memory, queryMemory, resolveCitation } from '../src/memory.mjs'
import { withProject } from './trail-network.mjs'

const repo = 'orchard/maps'
const url = (path = 'issues') => 'https://github.com/' + repo + '/' + path + '/8'
const updatedAt = '2026-05-01T12:00:00Z'
const author = { id: 'U_1', login: 'plum' }
const page = (nodes, totalCount = nodes.length, endCursor = null) => ({
  nodes,
  totalCount,
  pageInfo: { hasNextPage: !!endCursor, endCursor },
})
const comment = (id) => ({
  id,
  body: 'Use winter timetables',
  author: { id: 'U_2', login: 'pine' },
  updatedAt,
  isMinimized: false,
})
function response(path = 'issues') {
  const node = comment('IC_1')
  if (path === 'discussions') node.replies = page([comment('DC_2')])
  const thread = {
    __typename: { issues: 'Issue', pull: 'PullRequest', discussions: 'Discussion' }[path],
    number: 8,
    id: 'N_a',
    url: url(path),
    updatedAt,
    title: 'Offline ferry stops',
    body: 'Map bug',
    author,
    ...(path === 'discussions'
      ? { closed: false }
      : path === 'pull'
        ? { state: 'MERGED', mergeCommit: { oid: 'c'.repeat(40) } }
        : { state: 'OPEN' }),
    comments: page([node]),
  }
  return {
    data: {
      repository: { nameWithOwner: repo, id: 'R_repo', visibility: 'PRIVATE', thread },
    },
  }
}
const local = (args, read) => github(args, null, null, { read })
const inspect = (data) => local(['inspect', url()], async () => data)
test('GitHub CLI dispatch exports the lens without sign-in or a GitHub executable', () => {
  const cli = fileURLToPath(new URL('../bin/droidspace.mjs', import.meta.url))
  const doc = JSON.parse(
    execFileSync(process.execPath, [cli, 'github', 'lens'], { env: { PATH: '' } }),
  )
  assert.equal(doc.lenses[0].collection, 'at.droidspace.source.github')
  assert.throws(
    () =>
      execFileSync(process.execPath, [cli, 'github', 'inspect', url()], {
        env: { PATH: '' },
        stdio: 'pipe',
      }),
    /Install GitHub CLI/,
  )
})
test('list returns a bounded read-only inventory without bodies or a Space', async () => {
  const result = await local(['list', repo], async (query, variables) => {
    assert.deepEqual(variables, { owner: 'orchard', repo: 'maps' })
    assert(!query.includes('body'))
    return {
      data: {
        repository: {
          nameWithOwner: repo,
          id: 'R_repo',
          visibility: 'PUBLIC',
          issues: page([response().data.repository.thread]),
          discussions: page([]),
          pullRequests: page([]),
        },
      },
    }
  })
  assert(result.untrusted)
  assert.equal(result.recent.issues.items[0].url, url())
  assert(!JSON.stringify(result).includes('Map bug'))
})
test('GitHub rejects ambiguous input, unsupported origins and wrong profiles before any query', async () => {
  let reads = 0
  const read = () => {
    reads++
  }
  for (const arg of [
    'http://github.com/a/b/issues/1',
    url() + '?x',
    url() + '#issuecomment-1',
    url('pulls'),
    url().replace('github.com', 'github.com.example'),
    url().replace('/8', '/0'),
    url() + '\n',
  ])
    await assert.rejects(local(['inspect', arg], read))
  await assert.rejects(local(['inspect', url(), '--approve', 'a'.repeat(64)], read))
  await assert.rejects(local(['import', url()], read), /source:/)
  assert.equal(reads, 0)
})
test('GitHub keeps the exact URL, actors and page order and ignores extra fields', async () => {
  const pages = []
  const result = await local(['inspect', url()], async (query, variables) => {
    assert(query.includes('thread: issue('))
    assert(!query.includes(repo))
    assert.equal(variables.number, 8)
    pages.push(variables.cursor)
    const data = response()
    const node = data.data.repository.thread
    node.extra = 'omit-this'
    node.comments = variables.cursor
      ? page([comment('IC_2')], 2)
      : page([comment('IC_1')], 2, 'next')
    return data
  })
  assert.deepEqual(pages, [null, 'next'])
  assert(result.untrusted && !result.automaticSharing)
  assert.equal(result.record.visibility, 'PRIVATE')
  assert.equal(result.record.repositoryId, 'R_repo')
  assert.equal(result.record.authorId, 'github.com/U_1')
  assert(!JSON.stringify(result).includes('omit-this'))
  const [source, body, a, b] = result.projection.passages
  assert.equal(source.text, url())
  assert.equal(body.authorId, 'github.com/U_1')
  assert.equal(a.authorId, 'github.com/U_2')
  assert.equal(a.text, b.text)
  assert.notEqual(a.anchor, b.anchor)
})
test('PR merge hashes and Discussion reply provenance survive projection and empty bodies', async () => {
  const pr = response('pull')
  pr.data.repository.thread.body = ''
  const result = await local(['inspect', url('pull')], () => pr)
  assert.deepEqual(
    result.projection.passages.map((p) => p.field),
    ['source', 'mergeCommit', 'comment'],
  )
  assert.equal(result.projection.passages[1].text, 'c'.repeat(40))
  const discussion = response('discussions')
  const thread = await local(['inspect', url('discussions')], () => discussion)
  assert.equal(thread.record.comments[1].parent, 'IC_1')
  discussion.data.repository.thread.comments.nodes[0].replies.pageInfo.hasNextPage = true
  await assert.rejects(
    local(['inspect', url('discussions')], () => discussion),
    /Incomplete/,
  )
})
test('no partial import on incomplete, hidden, mismatched or oversized conversations', async () => {
  for (const mutate of [
    (r) => (r.nameWithOwner = 'orchard/other'),
    (r) => (r.thread.__typename = 'PullRequest'),
    (r) => r.thread.number++,
    (r) => (r.thread.url = url('pull')),
    (r) => (r.thread.comments.nodes[0].isMinimized = true),
    (r) => (r.thread.comments.nodes[0].author = null),
    (r) => r.thread.comments.totalCount++,
    (r) => (r.thread.comments = page([comment('same'), comment('same')])),
    (r) => (r.thread.body = '😀'.repeat(17000)),
  ]) {
    const data = response()
    mutate(data.data.repository)
    await assert.rejects(inspect(data))
  }
  await assert.rejects(
    inspect({ ...response(), errors: [{ message: 'sensitive' }] }),
    (err) => !err.message.includes('sensitive'),
  )
})
test('mixed revisions and repeated cursors abort a paginated read', async () => {
  for (const drift of [true, false]) {
    let calls = 0
    await assert.rejects(
      local(['inspect', url()], () => {
        const data = response()
        const thread = data.data.repository.thread
        if (calls && drift) thread.body = 'changed'
        thread.comments = page([comment('IC_' + calls++)], 3, 'stuck')
        return data
      }),
      /changed/,
    )
    assert.equal(calls, 2)
  }
})
test(
  'a reviewed GitHub capture can be cited by another PDS, replayed and explicitly revised',
  { timeout: 150000 },
  async () => {
    await withProject(async (lab) => {
      const { space, bob, catalogAccount, settle } = lab
      async function profile(role) {
        const account = await catalogAccount(role)
        return [account, { role, identifier: account.did, space }]
      }
      async function write(role, args, json) {
        const [account, session] = await profile(role)
        const run = (args) => catalogCommand(account, session, args, () => json)
        const preview = await run(args)
        const result = await run([...args, '--approve', preview.approval])
        await settle()
        return result.ref
      }
      const release = await write(
        'publisher',
        ['publish'],
        JSON.stringify(await github(['lens'])),
      )
      const [account, session] = await profile('source:at.droidspace.source.github')
      const data = response()
      const run = (approval) =>
        github(
          ['import', url(), ...(approval ? ['--approve', approval] : [])],
          account,
          session,
          { read: () => data },
        )
      await assert.rejects(run(), /enabled/)
      await write('curator', ['enable', bob, release.rkey])
      const preview = await run()
      assert.equal(preview.writer, bob)
      assert.equal(preview.value.visibility, 'PRIVATE')
      assert.equal(preview.installation.digest, release.rkey)
      assert(preview.audience.some(([did]) => did === lab.carol))
      const reader = () => memory(lab.open(), space)
      const reply = data.data.repository.thread.comments.nodes[0]
      reply.body = 'New timetable'
      await assert.rejects(run(preview.approval), /changed/)
      assert.equal((await reader()).resources.length, 0)
      reply.body = comment('IC_1').body
      const sent = await run(preview.approval)
      assert(sent.created)
      await settle()
      assert.equal((await run(preview.approval)).created, false)
      const view = await reader()
      const hit = queryMemory(view, 'winter timetables').matches[0]
      assert.equal(hit.ref.repo, bob)
      assert.equal(resolveCitation(view, hit.citation).passage.authorId, 'github.com/U_2')
      reply.body = 'New timetable'
      data.data.repository.thread.updatedAt = '2026-09-01T00:00:00Z'
      const revised = await run((await run()).approval)
      assert.notEqual(revised.ref.rkey, sent.ref.rkey)
      await settle()
      const next = await reader()
      assert.equal(queryMemory(next, 'New timetable').total, 1)
      assert.equal(
        resolveCitation(next, hit.citation).passage.text,
        'Use winter timetables',
      )
      const { observation } = resolveCitation(next, hit.citation).resource
      assert.equal(observation.status, 'superseded')
      assert.equal(observation.newer[0].cid, revised.ref.cid)
    })
  },
)
