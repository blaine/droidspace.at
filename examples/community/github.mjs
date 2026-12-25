// Synthetic GitHub.com GraphQL responses. Node IDs are invented.
export const sample = {
  data: {
    repository: {
      id: 'R_example',
      issue: {
        __typename: 'Issue',
        id: 'I_example',
        number: 31,
        title: 'Offline refresh drops ferry stops',
        author: { id: 'U_example1', login: 'pine' },
        body: 'Keep **winter ferry stops** in the offline index.',
        comments: {
          totalCount: 1,
          pageInfo: { hasNextPage: false, hasPreviousPage: false },
          nodes: [
            {
              id: 'IC_example',
              author: { id: 'U_example2', login: 'reed' },
              body: 'The refresh replaces the index before the new download finishes.',
              isMinimized: false,
            },
          ],
        },
      },
    },
  },
}

export const discussionSample = {
  data: {
    repository: {
      id: 'R_example',
      discussion: {
        __typename: 'Discussion',
        id: 'D_example',
        number: 32,
        title: 'When should the map replace its index?',
        author: { id: 'U_example2', login: 'reed' },
        body: 'Can we keep the previous index until the download finishes?',
        comments: {
          totalCount: 1,
          pageInfo: { hasNextPage: false, hasPreviousPage: false },
          nodes: [
            {
              id: 'DC_example1',
              author: { id: 'U_example1', login: 'pine' },
              body: 'Yes, if there is space for both copies.',
              isMinimized: false,
              replies: {
                totalCount: 1,
                pageInfo: { hasNextPage: false, hasPreviousPage: false },
                nodes: [
                  {
                    id: 'DC_example2',
                    author: { id: 'U_example2', login: 'reed' },
                    body: 'I will add a free space check.',
                    isMinimized: false,
                  },
                ],
              },
            },
          ],
        },
      },
    },
  },
}

function check(ok) {
  if (!ok) throw new TypeError('Invalid or incomplete GitHub thread')
}

function nodeId(id) {
  check(
    typeof id === 'string' &&
      id.length <= 512 &&
      id.isWellFormed() &&
      !/[\s/]/u.test(id) &&
      id.length > 0,
  )
  return id
}

function complete({ nodes, totalCount, pageInfo }) {
  check(Array.isArray(nodes) && nodes.length === totalCount && totalCount <= 100)
  check(pageInfo.hasNextPage === false && pageInfo.hasPreviousPage === false)
  return nodes
}

export function convert(input) {
  check(!Object.hasOwn(input, 'errors'))
  const { repository } = input.data
  const discussion = Object.hasOwn(repository, 'discussion')
  check(discussion !== Object.hasOwn(repository, 'issue'))
  const thread = discussion ? repository.discussion : repository.issue
  check(thread.__typename === (discussion ? 'Discussion' : 'Issue'))
  check(Number.isSafeInteger(thread.number) && thread.number > 0)
  const sourceId = `github.com/${thread.__typename}/${nodeId(thread.id)}`

  let remaining = 64 * 1024
  function take(value, max = remaining) {
    check(typeof value === 'string' && value.isWellFormed() && value.trim())
    const bytes = Buffer.byteLength(value)
    remaining -= bytes
    check(bytes <= max && remaining >= 0)
    return value
  }
  const author = (node) => take(`github.com/${nodeId(node.author.id)}`, 512)
  const authorId = author(thread)
  const seen = new Set([thread.id])
  const comments = []
  function append(comment, withReplies = false) {
    check(Object.hasOwn(comment, 'replies') === withReplies)
    check(comment.isMinimized === false && !seen.has(comment.id) && comments.length < 255)
    seen.add(comment.id)
    comments.push({
      anchor: take(`${sourceId}/comment/${nodeId(comment.id)}`, 512),
      authorId: author(comment),
      body: take(comment.body),
    })
  }
  for (const comment of complete(thread.comments)) {
    append(comment, discussion)
    if (discussion) {
      for (const reply of complete(comment.replies)) append(reply)
    }
  }
  return {
    $type: 'example.github.thread',
    format: 'github-thread/1',
    repositoryId: nodeId(repository.id),
    number: thread.number,
    sourceId: take(sourceId, 512),
    title: take(thread.title, 1024),
    authorId: take(authorId, 512), // Selected as both actor and body author.
    body: take(thread.body),
    comments,
  }
}
