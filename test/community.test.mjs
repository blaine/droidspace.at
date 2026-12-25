import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import * as discourse from '../examples/community/discourse.mjs'
import * as github from '../examples/community/github.mjs'
import { loadLenses, previewLens } from '../src/lenses.mjs'

async function reader(name) {
  const path = fileURLToPath(new URL(`../examples/community/${name}.json`, import.meta.url))
  const lenses = await loadLenses(path)
  assert.equal(lenses.length, 1)
  assert.equal(lenses[0].version, 1)
  assert(lenses[0].collection.startsWith('example.'))
  return (record) => previewLens(lenses, JSON.stringify(record))?.projection
}

for (const [name, publisher] of Object.entries({ discourse, github })) {
  test(`${name} publishes a deterministic record readable by its lens alone`, async () => {
    const preview = await reader(name)
    const input = structuredClone(publisher.sample)
    const record = publisher.convert(input)
    assert.deepEqual(input, publisher.sample)
    assert.deepEqual(record, publisher.convert(JSON.parse(JSON.stringify(input))))
    const view = preview(record)
    assert(view.losses.length)
    assert.equal(view.actor, view.passages[0].authorId)
    assert.equal(preview({ ...record, format: 'unknown' }), undefined)
    assert.equal(preview({ ...record, $type: 'example.unrelated.thread' }), undefined)
  })
}

test('Discourse uses stream order, site-scoped IDs and raw post text', async () => {
  const preview = await reader('discourse')
  const input = structuredClone(discourse.sample)
  const { topic, origin } = input
  const [first, second] = topic.post_stream.posts
  second.raw = first.raw
  first.username = 'changed'
  first.cooked = '<p>omit this</p>'
  topic.post_stream.posts.reverse()
  const record = discourse.convert(input)
  const view = preview(record)
  assert.equal(view.title, topic.title)
  assert.equal(record.sourceId, `${origin}/t/${topic.id}`)
  assert(!JSON.stringify(record).includes('omit this'))
  assert.deepEqual(
    view.passages,
    [first, second].map((post) => ({
      field: 'post',
      anchor: `${record.sourceId}/post/${post.id}`,
      authorId: `${origin}/user/${post.user_id}`,
      text: first.raw,
    })),
  )
  input.origin = 'https://another.example'
  const other = preview(discourse.convert(input))
  assert.notEqual(view.actor, other.actor)
  assert.notEqual(view.passages[0].anchor, other.passages[0].anchor)
})

test('GitHub keeps the issue body and comment as distinct, attributed passages', async () => {
  const preview = await reader('github')
  const input = structuredClone(github.sample)
  const { repository } = input.data
  const { issue } = repository
  const [comment] = issue.comments.nodes
  comment.body = issue.body
  comment.author.login = 'renamed'
  const record = github.convert(input)
  assert.equal(record.repositoryId, repository.id)
  assert.equal(record.number, issue.number)
  assert.equal(record.sourceId, `github.com/Issue/${issue.id}`)
  const view = preview(record)
  assert.equal(view.title, issue.title)
  assert.deepEqual(view.passages, [
    {
      field: 'body',
      anchor: record.sourceId,
      authorId: `github.com/${issue.author.id}`,
      text: issue.body,
    },
    {
      field: 'comment',
      anchor: `${record.sourceId}/comment/${comment.id}`,
      authorId: `github.com/${comment.author.id}`,
      text: issue.body,
    },
  ])
  issue.comments.nodes = []
  issue.comments.totalCount = 0
  assert.equal(preview(github.convert(input)).passages.length, 1)
})

test('GitHub Discussions use the same lens and retain reply attribution', async () => {
  const preview = await reader('github')
  const input = structuredClone(github.discussionSample)
  const { discussion } = input.data.repository
  const [comment] = discussion.comments.nodes
  const [reply] = comment.replies.nodes
  const record = github.convert(input)
  assert.equal(record.sourceId, `github.com/Discussion/${discussion.id}`)
  const view = preview(record)
  assert.equal(view.passages.length, 3)
  assert.deepEqual(view.passages[2], {
    field: 'comment',
    anchor: `${record.sourceId}/comment/${reply.id}`,
    authorId: `github.com/${reply.author.id}`,
    text: reply.body,
  })
})

function rejects(convert, sample, mutations) {
  for (const mutate of mutations) {
    const input = structuredClone(sample)
    mutate(input)
    assert.throws(() => convert(input), TypeError, String(mutate))
  }
}

test('Discourse rejects incomplete streams, mismatched posts and unsupported content', () => {
  rejects(discourse.convert, discourse.sample, [
    (i) => (i.origin = 'https://user@forum.example'),
    (i) => (i.topic.archetype = 'private_message'),
    (i) => (i.topic.deleted_at = '2026-01-01T00:00:00Z'),
    (i) => i.topic.post_stream.posts.pop(),
    (i) => i.topic.posts_count++,
    (i) => (i.topic.post_stream.stream[1] = i.topic.post_stream.stream[0]),
    (i) => (i.topic.post_stream.posts[1].id = i.topic.post_stream.posts[0].id),
    (i) => i.topic.post_stream.posts[0].topic_id++,
    (i) => (i.topic.post_stream.posts[0].user_id = 2 ** 53),
    (i) => (i.topic.post_stream.posts[0].post_number = 3),
    (i) => (i.topic.post_stream.posts[1].hidden = true),
    (i) => delete i.topic.post_stream.posts[1].raw,
    (i) => (i.topic.post_stream.posts[0].raw = 'x'.repeat(65536)),
    (i) => (i.topic.title = 'é'.repeat(513)),
  ])
})

test('GitHub rejects ambiguous, partial, malformed and oversized responses', () => {
  rejects(github.convert, github.sample, [
    (i) => (i.errors = [{ message: 'partial' }]),
    (i) => (i.data.repository.discussion = null),
    (i) => (i.data.repository.issue.__typename = 'PullRequest'),
    (i) => (i.data.repository.issue.comments.nodes[0].isMinimized = true),
    (i) => (i.data.repository.issue.comments.pageInfo.hasNextPage = true),
    (i) => i.data.repository.issue.comments.totalCount++,
    (i) => (i.data.repository.issue.comments.nodes[0].author = null),
    (i) => (i.data.repository.issue.comments.nodes[0].id = i.data.repository.issue.id),
    (i) => (i.data.repository.issue.author.id = ''),
    (i) => (i.data.repository.issue.body = '  '),
    (i) => (i.data.repository.issue.title = '\ud800'),
    (i) => (i.data.repository.issue.body = 'é'.repeat(32768)),
  ])
  rejects(github.convert, github.discussionSample, [
    (i) => delete i.data.repository.discussion.comments.nodes[0].replies,
    (i) =>
      (i.data.repository.discussion.comments.nodes[0].replies.nodes[0].replies = {
        totalCount: 1,
      }),
    (i) =>
      (i.data.repository.discussion.comments.nodes[0].replies.pageInfo.hasPreviousPage = true),
    (i) => i.data.repository.discussion.comments.nodes[0].replies.nodes.pop(),
    (i) => {
      const [comment] = i.data.repository.discussion.comments.nodes
      comment.replies.nodes[0].id = comment.id
    },
  ])
})
