import { execFile } from 'node:child_process'
import { catalogCommand } from './catalog-command.mjs'
import { UsageError } from './commands.mjs'
import { unproven } from './refusal.mjs'
import { compileLenses } from './lenses.mjs'
import document from '../lenses/github.json' with { type: 'json' }

export const help = `GitHub conversations (experimental)
  github list OWNER/REPO                Recent issues, pull requests and Discussions
  github inspect URL                    Read one conversation without a Space login
  github lens                           Print the portable GitHub lens
  github import URL [--approve HASH]    Preview, then re-read and share one conversation
  github connect OWNER/REPO [--include-existing] [--approve HASH]
                                        Review standing consent for future sync
  github sync [--dry-run|--refresh|--watch]   Import changed conversations
  github status | github disconnect     Local connection details or stop sharing
Use a github.com thread URL and an authenticated gh CLI. For imports, enable the
lens and use a source:at.droidspace.source.github profile. All readers can keep
this copy. PR reviews and inline code comments are excluded.`

export const [lens] = compileLenses(document)
const paths = { issues: 'Issue', pull: 'PullRequest', discussions: 'Discussion' }
const invalid =
  'Unexpected or incomplete GitHub response. Check the repository, thread type, access and comment visibility.'
const changed = 'GitHub conversation changed during capture. Inspect the thread again.'
function check(ok, message = invalid) {
  if (!ok) throw new UsageError(message)
}

// Only a constant query and typed GraphQL variables reach gh. Authentication
// stays with the CLI. Never echo subprocess errors, headers or response bodies.
export function request(query, variables) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'gh',
      ['api', '--hostname', 'github.com', 'graphql', '--input', '-'],
      {
        timeout: 20000,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_PAGER: 'cat', GH_DEBUG: '' },
      },
      (error, stdout) => {
        if (error)
          return reject(
            new UsageError(
              error.code === 'ENOENT'
                ? 'Install GitHub CLI and sign in to github.com with gh auth login.'
                : 'GitHub read failed. Check gh auth status, repository permissions, rate limits and response size.',
            ),
          )
        try {
          resolve(JSON.parse(stdout))
        } catch {
          reject(new UsageError(invalid))
        }
      },
    )
    child.stdin.on('error', () =>
      reject(new UsageError('Cannot send query to GitHub CLI.')),
    )
    child.stdin.end(JSON.stringify({ query, variables }))
  })
}

const summary = 'totalCount nodes { title number url updatedAt }'
const listQuery = `query Recent($owner: String!, $repo: String!) {
  repository(owner:$owner, name:$repo) {
    id nameWithOwner visibility
    issues(first:10, orderBy:{field:UPDATED_AT, direction:DESC}) { ${summary} }
    pullRequests(first:10, orderBy:{field:UPDATED_AT, direction:DESC}) { ${summary} }
    discussions(first:10, orderBy:{field:UPDATED_AT, direction:DESC}) { ${summary} }
  }
}`
const author = 'author { login ... on Node { id } }'
const comment = `id body updatedAt isMinimized ${author}`
const paging = 'totalCount pageInfo { hasNextPage endCursor }'
function threadQuery(path) {
  const field = path === 'pull' ? 'pullRequest' : path === 'issues' ? 'issue' : 'discussion'
  const discussion = path === 'discussions'
  return `query Conversation($owner:String!, $repo:String!, $number:Int!, $cursor:String) {
    viewer { id login }
    repository(owner:$owner,name:$repo) {
      id nameWithOwner visibility
      thread: ${field}(number:$number) {
        __typename id number url title body updatedAt ${author}
        ${discussion ? 'closed' : 'state'}
        ${path === 'pull' ? 'mergeCommit { oid }' : ''}
        comments(first:50, after:$cursor) {
          ${paging}
          nodes { ${comment}
            ${discussion ? 'replies(first:100) { ' + paging + ' nodes { ' + comment + ' } }' : ''}
          }
        }
      }
    }
  }`
}

function text(value) {
  check(typeof value === 'string' && value.isWellFormed() && value.trim())
  return value
}
export function id(value) {
  check(/^[A-Za-z0-9_+=-]{1,256}$/.test(text(value)))
  return value
}
export function date(value) {
  check(Number.isFinite(Date.parse(text(value))))
  return value
}
export function target(value, list) {
  const match = (
    list
      ? /^([\w-]+)\/([\w.-]+)$/
      : /^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/(issues|pull|discussions)\/([1-9]\d*)\/?$/
  ).exec(value)
  check(match && match[0] === value && !['.', '..'].includes(match[2]), help)
  const [, owner, repo, path, n] = match
  if (list) return { owner, repo }
  check(Number(n) <= 2147483647, help)
  return { owner, repo, path, number: Number(n) }
}
async function repository(read, query, variables) {
  const result = await read(query, variables)
  const repo = result?.data?.repository
  check(repo && !result.errors)
  id(repo.id)
  check(
    text(repo.nameWithOwner).toLowerCase() ===
      (variables.owner + '/' + variables.repo).toLowerCase(),
    'Repository name changed. Verify the current GitHub URL and try again.',
  )
  check(['PUBLIC', 'PRIVATE', 'INTERNAL'].includes(repo.visibility))
  return repo
}
function link(repo, path, node) {
  const number = node?.number
  check(Number.isSafeInteger(number) && number > 0)
  const url = 'https://github.com/' + repo.nameWithOwner + '/' + path + '/' + number
  check(node.url === url)
  return { url, title: text(node.title), updatedAt: date(node.updatedAt) }
}
async function list(read, variables) {
  const repo = await repository(read, listQuery, variables)
  const recent = {}
  for (const [key, path] of [
    ['issues', 'issues'],
    ['pullRequests', 'pull'],
    ['discussions', 'discussions'],
  ]) {
    const page = repo[key]
    check(
      Number.isSafeInteger(page?.totalCount) &&
        page.totalCount >= 0 &&
        Array.isArray(page.nodes) &&
        page.nodes.length === Math.min(10, page.totalCount),
    )
    recent[key] = {
      total: page.totalCount,
      items: page.nodes.map((node) => link(repo, path, node)),
    }
  }
  return {
    untrusted: true,
    repository: repo.nameWithOwner,
    visibility: repo.visibility,
    recent,
  }
}

function writer(node) {
  check(node?.author, 'Missing GitHub author. Cannot attribute this conversation.')
  return { authorId: 'github.com/' + id(node.author.id), login: text(node.author.login) }
}
function root(repo, path, number) {
  const node = repo.thread
  check(node && node.__typename === paths[path] && node.number === number)
  const { url, title, updatedAt } = link(repo, path, node)
  const sourceId = 'github.com/' + node.__typename + '/' + id(node.id)
  check(typeof node.body === 'string' && node.body.isWellFormed())
  if (path === 'discussions') check(typeof node.closed === 'boolean')
  else
    check(['OPEN', 'CLOSED', ...(path === 'pull' ? ['MERGED'] : [])].includes(node.state))
  const state = path === 'discussions' ? (node.closed ? 'CLOSED' : 'OPEN') : node.state
  const merge = path === 'pull' && state === 'MERGED' && node.mergeCommit
  if (merge) check(/^[0-9a-f]{40}$/.test(text(merge.oid)))
  const author = writer(node)
  return {
    $type: lens.collection,
    format: 'github-conversation/1',
    repository: repo.nameWithOwner,
    repositoryId: repo.id,
    visibility: repo.visibility,
    type: node.__typename,
    sourceId,
    number,
    url,
    state,
    updatedAt,
    ...author,
    title: repo.nameWithOwner + '#' + number + ' · ' + title,
    merge: merge ? [{ anchor: sourceId, oid: merge.oid }] : [],
    description: node.body.trim()
      ? [{ anchor: sourceId, authorId: author.authorId, body: node.body }]
      : [],
  }
}

const large =
  'Conversation exceeds the import limit of 255 text passages or 64 KiB. No partial copy was made.'
export async function capture(read, { path, ...variables }) {
  const query = threadQuery(path)
  let cursor = null,
    record,
    total,
    count = 0
  const comments = [],
    seen = new Set(),
    cursors = new Set()
  function append(node, parent) {
    check(
      node?.isMinimized === false,
      'A comment is hidden or incomplete. No partial copy was made.',
    )
    const key = id(node.id)
    check(!seen.has(key))
    seen.add(key)
    check(comments.length + record.description.length + record.merge.length < 255, large)
    comments.push({
      anchor: record.sourceId + '/comment/' + key,
      ...writer(node),
      updatedAt: date(node.updatedAt),
      body: text(node.body),
      ...(parent ? { parent: parent.id } : {}),
    })
  }
  do {
    const repo = await repository(read, query, { ...variables, cursor })
    const next = root(repo, path, variables.number)
    const page = repo.thread.comments
    check(
      Array.isArray(page?.nodes) &&
        page.nodes.length <= 50 &&
        Number.isSafeInteger(page.totalCount) &&
        page.totalCount >= 0 &&
        typeof page.pageInfo?.hasNextPage === 'boolean',
    )
    check(page.totalCount <= 255, large)
    if (!record) {
      record = next
      seen.add(repo.thread.id)
      total = page.totalCount
    }
    check(
      JSON.stringify(record) === JSON.stringify(next) && page.totalCount === total,
      changed,
    )
    for (const node of page.nodes) {
      append(node)
      if (path === 'discussions') {
        const replies = node.replies
        check(
          replies?.pageInfo?.hasNextPage === false &&
            Array.isArray(replies.nodes) &&
            replies.nodes.length <= 100 &&
            replies.nodes.length === replies.totalCount,
          'Incomplete Discussion replies. At most 100 replies per comment are supported.',
        )
        for (const reply of replies.nodes) append(reply, node)
      }
    }
    count += page.nodes.length
    check(count <= total && page.pageInfo.hasNextPage === count < total, changed)
    if (count === total) break
    cursor = text(page.pageInfo.endCursor)
    check(page.nodes.length > 0 && !cursors.has(cursor) && cursors.size < 5, changed)
    cursors.add(cursor)
  } while (true)
  record.comments = comments
  check(Buffer.byteLength(JSON.stringify(record)) <= 65536 && lens.project(record), large)
  return record
}

export async function github(args, account, session, { read = request } = {}) {
  const [op, value, flag, approval] = args
  if (op === 'lens' && args.length === 1) return document
  const importing = op === 'import'
  check(
    ['inspect', 'list', 'import'].includes(op) &&
      (args.length === 2 ||
        (importing &&
          args.length === 4 &&
          flag === '--approve' &&
          /^[0-9a-f]{64}$/.test(approval))),
    help,
  )
  const selected = target(value, op === 'list')
  if (op === 'list') return unproven(() => list(read, selected))
  if (importing)
    check(
      session?.role === 'source:' + lens.collection && account?.did === session.identifier,
      'Use the source:at.droidspace.source.github profile for GitHub imports.',
    )
  const record = await unproven(() => capture(read, selected))
  if (!importing)
    return {
      untrusted: true,
      automaticSharing: false,
      record,
      projection: lens.project(record),
    }
  return catalogCommand(account, session, ['capture', ...args.slice(2)], () =>
    JSON.stringify(record),
  )
}
