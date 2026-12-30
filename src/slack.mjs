// Select a single Slack message unless the importer explicitly requests its thread.
import { l } from '@atproto/lex-schema'
import { lasting } from './bounded.mjs'
import { slackCollection } from './namespace.mjs'
import { connector, messageTarget } from './sources.mjs'
import { UsageError } from './refusal.mjs'

export const help = `Slack · experimental
  login HTTPS_PDS SPACE slack           Separate connector profile
  slack inspect PERMALINK [--thread]   Read locally without a Space login
  slack reference PERMALINK MESSAGE_ID Link the selected message by ID
  slack capture PERMALINK MESSAGE_ID [--thread]
                                       Preserve selected text and author IDs
  slack list [ID]                      Look up a channel, timestamp, link or message.
                                       Not what an app shared: search finds that
  slack resolve LINK_ID                Re-read Slack with your own SLACK_TOKEN
Review the preview. Repeat with --approve DIGEST to share with all Space readers.`

const id = l.string({ minLength: 2, maxLength: 32 })
const time = l.string({ minLength: 17, maxLength: 17 })
const message = l.object({
  ts: time,
  authorId: id,
  text: l.string({ minLength: 1, maxLength: 65536 }),
  editedAt: l.optional(time),
})
const schema = l.record(
  'any',
  slackCollection,
  l.object({
    teamId: id,
    channelId: id,
    threadTs: time,
    messageTs: time,
    target: messageTarget,
    capture: l.optional(
      l.object({
        wholeThread: l.boolean(),
        messages: l.array(message, { minLength: 1, maxLength: 100 }),
      }),
    ),
  }),
)
const validTime = (ts) => typeof ts === 'string' && /^\d{10}\.\d{6}$/.test(ts)
const team = /^T[A-Z0-9]{1,31}$/
const channel = /^[CGD][A-Z0-9]{1,31}$/
const author = /^[UWB][A-Z0-9]{1,31}$/
function check(ok, reason = 'Incomplete Slack response. No data shared.') {
  if (!ok) throw new UsageError(reason)
}
function parseLink(selector) {
  const url = URL.canParse(selector) && new URL(selector)
  const path =
    url && /^\/archives\/([CGD][A-Z0-9]{1,31})\/p(\d{10})(\d{6})\/?$/.exec(url.pathname)
  check(
    path &&
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      /^[a-z0-9-]+\.slack\.com$/.test(url.hostname),
    'Expected an HTTPS Slack message permalink.',
  )
  const [, channelId, seconds, fraction] = path
  const messageTs = seconds + '.' + fraction
  const threadTs = url.searchParams.get('thread_ts')
  check(
    (threadTs === null || (validTime(threadTs) && threadTs <= messageTs)) &&
      url.searchParams.getAll('thread_ts').length <= 1 &&
      url.searchParams.getAll('cid').every((v) => v === channelId),
    'Inconsistent Slack thread link.',
  )
  return { origin: url.origin, channelId, threadTs, messageTs }
}

// Never request the pasted URL or a URL returned in message text.
function requests({ fetch = globalThis.fetch, env = process.env }) {
  check(env.SLACK_TOKEN, 'Set SLACK_TOKEN for a Slack connection with history access.')
  const signal = AbortSignal.timeout(30000)
  let bytes = 0
  return async (method, params) => {
    const response = await lasting(fetch)(
      'https://slack.com/api/' + method + (params ? '?' + new URLSearchParams(params) : ''),
      {
        method: params ? 'GET' : 'POST',
        headers: { authorization: 'Bearer ' + env.SLACK_TOKEN },
        redirect: 'error',
        signal,
      },
    )
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw new UsageError(
        response.status === 429
          ? 'Slack rate limit reached. Retry later.'
          : 'Slack read failed. Check the token and message access.',
      )
    }
    const chunks = []
    for await (const chunk of response.body) {
      bytes += chunk.length
      check(
        bytes <= 2 * 1024 * 1024,
        'Slack response too large. Select a shorter discussion.',
      )
      chunks.push(chunk)
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    check(
      data?.ok === true,
      'Slack read failed. Check token, workspace and history access.',
    )
    return data
  }
}
function validSelection({ teamId, channelId, threadTs, messageTs, capture }) {
  if (
    !team.test(teamId) ||
    !channel.test(channelId) ||
    !validTime(threadTs) ||
    !validTime(messageTs) ||
    threadTs > messageTs
  )
    return false
  if (!capture) return true
  const { messages, wholeThread } = capture
  if (!messages.length) return false
  if (wholeThread ? messages[0].ts !== threadTs : messages.length !== 1) return false
  return (
    messages.some((m) => m.ts === messageTs) &&
    messages.every(
      (m, i) =>
        validTime(m.ts) &&
        m.ts >= threadTs &&
        (!i || m.ts > messages[i - 1].ts) &&
        author.test(m.authorId) &&
        (m.editedAt === undefined || (validTime(m.editedAt) && m.editedAt >= m.ts)),
    )
  )
}
async function lookup(selection, include, wholeThread, options) {
  const request = requests(options)
  const auth = await request('auth.test')
  const teamId = auth.team_id
  check(
    typeof teamId === 'string' &&
      team.test(teamId) &&
      (selection.teamId
        ? selection.teamId === teamId
        : URL.canParse(auth.url) && new URL(auth.url).origin === selection.origin),
    'Different Slack workspace. Check the link and token.',
  )
  const { channelId, messageTs } = selection
  let threadTs = selection.threadTs
  const cursors = new Set()
  const messages = []
  let cursor,
    count = 0,
    found = false,
    expected
  do {
    check(cursors.size < 10, 'Slack pagination limit reached.')
    const result = await request('conversations.replies', {
      channel: channelId,
      ts: selection.threadTs ?? messageTs,
      limit: '15',
      ...(cursor && { cursor }),
    })
    check(
      Array.isArray(result.messages) &&
        result.messages.length > 0 &&
        (result.has_more === undefined || typeof result.has_more === 'boolean'),
    )
    for (const m of result.messages) {
      check(m && typeof m === 'object')
      // Slack also accepts a reply timestamp. Learn its root from the
      // response but keep looking for the exact message in the link.
      threadTs ??= m.thread_ts ?? m.ts
      const root = m.ts === threadTs
      check(
        m.type === 'message' &&
          validTime(m.ts) &&
          (root
            ? !m.thread_ts || m.thread_ts === threadTs
            : m.thread_ts === threadTs && m.ts > threadTs),
      )
      if (!count) {
        check(
          root || (!wholeThread && m.ts === messageTs),
          'Use a Slack permalink that includes the parent thread timestamp.',
        )
        expected = m.reply_count
      }
      count++
      if (!wholeThread && m.ts !== messageTs) continue
      check(
        !['message_deleted', 'tombstone', 'message_changed'].includes(m.subtype),
        'Slack message is unavailable.',
      )
      if (m.ts === messageTs) found = true
      if (include) {
        const row = {
          ts: m.ts,
          authorId: m.user ?? m.bot_id,
          text: m.text,
          ...(m.edited !== undefined && { editedAt: m.edited?.ts }),
        }
        check(
          message.matches(row) && (m.edited === undefined || validTime(row.editedAt)),
          'Expected Slack text and an author ID. Try a reference for non-text messages.',
        )
        messages.push(row)
        check(messages.length <= 100, 'Thread exceeds 100 messages. Select one message.')
      }
      if (!wholeThread) break
    }
    if (!wholeThread && found) break
    cursor = result.response_metadata?.next_cursor
    if (!cursor) {
      check(result.has_more !== true && (cursor === undefined || cursor === ''))
      break
    }
    check(typeof cursor === 'string' && cursor.length <= 2048 && !cursors.has(cursor))
    cursors.add(cursor)
  } while (true)
  check(found, 'Selected Slack message unavailable.')
  if (wholeThread && expected !== undefined)
    check(
      expected === messages.length - 1,
      'Slack reply count changed or thread incomplete. Retry.',
    )
  const source = { teamId, channelId, threadTs, messageTs }
  if (include) source.capture = { wholeThread, messages }
  check(validSelection(source))
  return source
}
export const slackConnector = connector({
  name: 'slack',
  describe: ({ messageTs, capture }) => ({
    title:
      capture?.messages[0]?.text.slice(0, 140).toWellFormed() ||
      'Slack message ' + messageTs,
    losses: [
      'Slack text only. Files, attachments, reactions and structured blocks omitted.',
    ],
  }),
  origin: ({ teamId, channelId, threadTs, messageTs }) => ({
    teamId,
    channelId,
    threadTs,
    messageTs,
  }),
  *passages({ messageTs, capture }) {
    if (!capture) return yield { anchor: messageTs, field: 'reference', text: messageTs }
    for (const row of capture.messages)
      yield { anchor: row.ts, field: 'message', text: row.text, authorId: row.authorId }
  },
  schema,
  help,
  detailFlag: '--thread',
  read: (link, include, wholeThread, options) =>
    lookup(parseLink(link), include, wholeThread, options),
  resolve: (item, options) =>
    lookup(item, true, item.capture?.wholeThread ?? false, options),
  projectSource({ teamId, channelId, threadTs, messageTs, capture }) {
    const fields = { teamId, channelId, threadTs, messageTs, ...(capture && { capture }) }
    if (!validSelection(fields)) return
    return {
      keys: [channelId, threadTs, messageTs, ...(capture?.messages.map((m) => m.ts) ?? [])],
      fields,
    }
  },
})
export const { command: slack, list: listSlack } = slackConnector
