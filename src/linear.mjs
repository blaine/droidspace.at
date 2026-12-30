// Opt-in Linear connector. No credential or source response is persisted locally.
import { l } from '@atproto/lex-schema'
import { lasting } from './bounded.mjs'
import { linearCollection } from './namespace.mjs'
import { connector, messageTarget } from './sources.mjs'
import { UsageError } from './refusal.mjs'

export const help = `Linear · experimental
  login HTTPS_PDS SPACE linear          Separate connector profile
  linear inspect ISSUE [--comments]      Test the source without a Space login
  linear reference ISSUE MESSAGE_ID     Share an issue key and stable IDs
  linear capture ISSUE MESSAGE_ID [--comments]
                                        Preserve issue content and optionally comments
  linear list [KEY_OR_ID]               Read shared links and captures without Linear.
                                        Not what an app shared: search finds that
  linear resolve LINK_ID                Read current issue using your Linear credential
Use LINEAR_API_KEY or LINEAR_ACCESS_TOKEN for source reads. Review the exact preview,
then repeat with --approve DIGEST. Every Space reader can retain the shared record.`

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const key = /^[A-Z][A-Z0-9_]{0,47}-[1-9][0-9]{0,14}$/
const text = l.string({ minLength: 1, maxLength: 2048 })
const time = l.string({ format: 'datetime' })
const body = l.string({ maxLength: 65536 })
const comment = l.object({
  id: text,
  body,
  updatedAt: time,
  authorId: l.optional(text),
  parentId: l.optional(text),
})
const details = l.object({
  title: text,
  description: l.optional(body),
  updatedAt: time,
  state: l.object({ id: text, name: text, type: text }),
  comments: l.optional(l.array(comment, { maxLength: 25 })),
})
const schema = l.record(
  'any',
  linearCollection,
  l.object({
    organizationId: text,
    issueId: text,
    identifier: text,
    target: messageTarget,
    capture: l.optional(details),
  }),
)
function requireValue(ok, message = 'Unexpected Linear response. No data shared.') {
  if (!ok) throw new UsageError(message)
}

export const query = `query DroidspaceIssue($id: String!, $capture: Boolean!, $comments: Boolean!) {
  organization { id }
  issue(id: $id) {
    id identifier
    url @include(if: $capture)
    title @include(if: $capture)
    description @include(if: $capture)
    updatedAt @include(if: $capture)
    state @include(if: $capture) { id name type }
    comments(first: 25) @include(if: $comments) {
      pageInfo { hasNextPage }
      nodes { id body updatedAt user { id } parent { id } }
    }
  }
}`

async function request(variables, { env = process.env, fetch = globalThis.fetch }) {
  const { LINEAR_API_KEY: apiKey, LINEAR_ACCESS_TOKEN: token } = env
  requireValue(
    Boolean(apiKey) !== Boolean(token),
    'Set exactly one of LINEAR_API_KEY or LINEAR_ACCESS_TOKEN.',
  )
  const response = await lasting(fetch)('https://api.linear.app/graphql', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      'content-type': 'application/json',
      authorization: apiKey || 'Bearer ' + token,
    },
    body: JSON.stringify({ query, variables }),
  })
  if (!response.ok) await response.body?.cancel()
  requireValue(
    response.ok && response.body,
    'Linear request failed. Check access and rate limits.',
  )
  const chunks = []
  let total = 0
  for await (const part of response.body) {
    total += part.length
    requireValue(total <= 512 * 1024, 'Linear response too large. Try reference mode.')
    chunks.push(part)
  }
  const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  requireValue(
    !result.errors && result.data?.issue && result.data.organization,
    'Incomplete Linear result. Check the issue and source access.',
  )
  return result.data
}

// Explicit selection also removes unrequested fields from test doubles and future APIs.
async function readSource(selector, capture, comments, options, resolve = false) {
  requireValue(key.test(selector) || uuid.test(selector), 'Expected a Linear key or UUID.')
  const { organization, issue } = await request(
    { id: selector, capture, comments },
    options,
  )
  const { id: issueId, identifier } = issue
  requireValue(
    uuid.test(organization.id) &&
      uuid.test(issueId) &&
      key.test(identifier) &&
      (selector === issueId || selector === identifier),
  )
  const source = { organizationId: organization.id, issueId, identifier }
  if (!capture) return source
  const { title, description, updatedAt, state } = issue
  requireValue(
    (description === null || typeof description === 'string') && uuid.test(state?.id),
  )
  const value = {
    title,
    ...(description !== null && { description }),
    updatedAt,
    state: { id: state.id, name: state.name, type: state.type },
  }
  if (comments) {
    const page = issue.comments
    requireValue(
      page?.pageInfo?.hasNextPage === false &&
        Array.isArray(page.nodes) &&
        page.nodes.length <= 25,
      'Incomplete comment history. Retry without --comments.',
    )
    const seen = new Set()
    value.comments = page.nodes
      .map(({ id, body, updatedAt, user, parent }) => {
        requireValue(
          uuid.test(id) &&
            !seen.has(id) &&
            (user === null || uuid.test(user?.id)) &&
            (parent === null || uuid.test(parent?.id)),
        )
        seen.add(id)
        return {
          id,
          body,
          updatedAt,
          ...(user && { authorId: user.id }),
          ...(parent && { parentId: parent.id }),
        }
      })
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  requireValue(details.matches(value))
  if (resolve) {
    const url = URL.canParse(issue.url) && new URL(issue.url)
    requireValue(
      url && url.origin === 'https://linear.app' && !url.username && !url.password,
    )
    return { ...source, url: url.href, capture: value }
  }
  return { ...source, capture: value }
}

export const linearConnector = connector({
  name: 'linear',
  describe: ({ identifier, capture }) => ({
    title: capture?.title ? identifier + ' · ' + capture.title : identifier,
    revision: capture?.updatedAt,
    losses: [
      'Selected issue fields only. Files and attachments omitted.',
      ...(capture?.comments ? [] : ['Comments omitted.']),
    ],
  }),
  origin: ({ organizationId, issueId, identifier }) => ({
    organizationId,
    issueId,
    identifier,
  }),
  *passages({ issueId, identifier, capture }) {
    yield { anchor: issueId, field: 'issue', text: identifier }
    if (!capture) return
    for (const [field, text] of [
      ['title', capture.title],
      ['state', capture.state.name],
      ['description', capture.description],
    ]) {
      if (text) yield { anchor: issueId, field, text }
    }
    for (const comment of capture.comments ?? [])
      yield {
        anchor: comment.id,
        field: 'comment',
        text: comment.body,
        authorId: comment.authorId,
      }
  },
  schema,
  help,
  read: readSource,
  detailFlag: '--comments',
  async resolve(item, options) {
    const live = await readSource(item.issueId, true, false, options, true)
    requireValue(live.organizationId === item.organizationId, 'Different Linear workspace.')
    return live
  },
  projectSource({ organizationId, issueId, identifier, capture }) {
    if (!uuid.test(organizationId) || !uuid.test(issueId) || !key.test(identifier)) return
    const comments = capture?.comments ?? []
    if (new Set(comments.map((c) => c.id)).size !== comments.length) return
    return {
      keys: [identifier, issueId],
      fields: { organizationId, issueId, identifier, ...(capture && { capture }) },
    }
  },
})
export const { list: listLinear, command: linear } = linearConnector
