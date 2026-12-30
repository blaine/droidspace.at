// The PDS stores selected Notion structure. Render passages only on read.
import { setTimeout as delay } from 'node:timers/promises'
import { l } from '@atproto/lex-schema'
import { lasting } from './bounded.mjs'
import { notionCollection } from './namespace.mjs'
import { connector, messageTarget } from './sources.mjs'
import { UsageError } from './refusal.mjs'
import { outOfReach, tellingKept } from './left-out.mjs'

export const help = `Notion · experimental
  login HTTPS_PDS SPACE notion        Separate connector profile
  notion inspect PAGE                 Read locally without a Space login
  notion reference PAGE MESSAGE_ID    Link the page or selected block
  notion capture PAGE MESSAGE_ID      Retain a text capture with block IDs
  notion list [ID]                    Find shared observations. Not what an app
                                      shared: search finds that
  notion quote LINK_ID BLOCK_ID       Cite an exact shared passage
  notion resolve LINK_ID              Read current content using NOTION_TOKEN
PAGE is a page UUID or Notion URL. A #block UUID selects just that block.
Review the preview. Repeat with --approve DIGEST to share with the Space.`

const version = '2026-12-01'
const uuid = l.string({ minLength: 36, maxLength: 36 })
const time = l.string({ format: 'datetime' })
const text = l.string({ maxLength: 65536 })
const block = l.object({
  id: uuid,
  parentId: uuid,
  type: l.string({ minLength: 1, maxLength: 64 }),
  editedAt: time,
  spans: l.array(text, { maxLength: 256 }),
  checked: l.optional(l.boolean()),
})
const capture = l.object({
  version: l.literal(version),
  editedAt: time,
  title: text,
  blocks: l.array(block, { maxLength: 512 }),
})
export const notionSchema = l.record(
  'any',
  notionCollection,
  l.object({
    pageId: uuid,
    blockId: l.optional(uuid),
    target: messageTarget,
    capture: l.optional(capture),
  }),
)
const supported = new Set([
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bulleted_list_item',
  'numbered_list_item',
  'to_do',
  'toggle',
  'code',
  'quote',
  'callout',
])
const containers = new Set(['column_list', 'column'])
const losses = [
  'Text only. Formatting, link destinations, media, comments and other page properties omitted.',
]
function check(ok, message = 'Incomplete Notion response. No data shared.') {
  if (!ok) throw new UsageError(message)
}
function normalize(value) {
  if (
    typeof value !== 'string' ||
    !/^([\da-f]{32}|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.test(value)
  )
    return
  return value
    .replaceAll('-', '')
    .toLowerCase()
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
function location(selector) {
  const direct = normalize(selector)
  if (direct) return { pageId: direct }
  const url = URL.canParse(selector) && new URL(selector)
  check(
    url &&
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      /(^|\.)notion\.(so|site)$/.test(url.hostname),
    'Expected a Notion page UUID or HTTPS Notion page URL.',
  )
  const last = url.pathname.split('/').filter(Boolean).at(-1)
  const pageId = normalize(last) ?? normalize(last?.match(/-([a-f0-9]{32})$/i)?.[1])
  // A database view can show a different page in a side peek. Never
  // silently import the enclosing page in place of that selection.
  check(
    url.searchParams.getAll('p').every((value) => normalize(value) === pageId),
    'Ambiguous Notion link. Open the page directly or use its page UUID.',
  )
  const blockId = normalize(url.hash.slice(1))
  check(
    pageId && (!url.hash || blockId),
    'Expected a page link with an optional block UUID.',
  )
  return { pageId, ...(blockId && { blockId }) }
}
function spans(rich) {
  check(Array.isArray(rich) && rich.every((s) => typeof s?.plain_text === 'string'))
  return rich.map((s) => s.plain_text)
}

// Only UUIDs and encoded cursors enter fixed API paths. Follow neither a
// subpage nor a synced block, embed, relation or user-provided URL.
function requests({ fetch = globalThis.fetch, env = process.env, wait = delay }) {
  check(env.NOTION_TOKEN, 'Set NOTION_TOKEN for a read-only Notion connection.')
  const signal = AbortSignal.timeout(45000)
  let count = 0,
    bytes = 0
  return async (path) => {
    check(++count <= 40, 'Page requires more than 40 API reads. Try reference mode.')
    if (count > 1) await wait(350, undefined, { signal })
    const response = await lasting(fetch)('https://api.notion.com/v1/' + path, {
      method: 'GET',
      redirect: 'error',
      signal,
      headers: { authorization: 'Bearer ' + env.NOTION_TOKEN, 'Notion-Version': version },
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw new UsageError(
        response.status === 429
          ? 'Notion rate limit reached. Retry later.'
          : 'Notion read failed. Check token and page access.',
      )
    }
    const chunks = []
    for await (const chunk of response.body) {
      bytes += chunk.length
      check(bytes <= 4 * 1024 * 1024, 'Notion page too large. Try reference mode.')
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }
}
async function read(selector, include, _comments, options) {
  const source = location(selector)
  const { pageId, blockId } = source
  const get = requests(options)
  async function metadata() {
    const page = await get('pages/' + pageId)
    check(
      page.object === 'page' &&
        normalize(page.id) === pageId &&
        page.in_trash === false &&
        time.matches(page.last_edited_time),
      'Page removed or unavailable.',
    )
    return page
  }
  const page = await metadata()
  if (!include && !blockId) return source
  const seen = new Set([pageId]),
    blocks = []
  async function walk(parent, depth) {
    check(depth <= 10, 'Notion nesting limit exceeded.')
    const cursors = new Set()
    let cursor
    do {
      const params = new URLSearchParams({ page_size: '100' })
      if (cursor) params.set('start_cursor', cursor)
      const list = await get('blocks/' + parent + '/children?' + params)
      check(
        list.object === 'list' &&
          Array.isArray(list.results) &&
          typeof list.has_more === 'boolean',
      )
      for (const b of list.results) {
        const id = normalize(b.id)
        const kind = parent === pageId ? 'page_id' : 'block_id'
        check(
          b.object === 'block' &&
            id &&
            !seen.has(id) &&
            seen.size <= 512 &&
            b.parent?.type === kind &&
            normalize(b.parent[kind]) === parent &&
            b.in_trash === false &&
            typeof b.has_children === 'boolean' &&
            time.matches(b.last_edited_time),
        )
        seen.add(id)
        const { type } = b
        check(typeof type === 'string' && /^[a-z0-9_]{1,64}$/.test(type))
        const selected = !blockId || blockId === id
        if (selected) {
          const item = {
            id,
            parentId: parent,
            type,
            editedAt: b.last_edited_time,
            spans: supported.has(type) ? spans(b[type]?.rich_text) : [],
          }
          if (type === 'to_do') item.checked = b[type]?.checked
          check(
            block.matches(item) && (type !== 'to_do' || typeof item.checked === 'boolean'),
          )
          blocks.push(item)
        }
        if (b.has_children && (supported.has(type) || containers.has(type)))
          await walk(id, depth + 1)
      }
      if (!list.has_more) break
      cursor = list.next_cursor
      check(
        typeof cursor === 'string' &&
          cursor.length > 0 &&
          cursor.length <= 2048 &&
          !cursors.has(cursor),
      )
      cursors.add(cursor)
    } while (true)
  }
  await walk(pageId, 1)
  check(!blockId || blocks.length === 1, 'Selected block unavailable in this page.')
  const after = await metadata()
  check(
    after.last_edited_time === page.last_edited_time,
    'Notion page changed during capture. Retry.',
  )
  if (!include) return source
  const title = Object.values(page.properties ?? {}).find((p) => p?.type === 'title')
  check(title && title.has_more !== true)
  const value = {
    version,
    editedAt: page.last_edited_time,
    title: spans(title.title).join(''),
    blocks,
  }
  check(capture.matches(value))
  return { ...source, capture: value }
}

function projectSource({ pageId, blockId, capture }) {
  if (
    normalize(pageId) !== pageId ||
    (blockId !== undefined && normalize(blockId) !== blockId)
  )
    return
  const fields = { pageId, ...(blockId && { blockId }) }
  const keys = [pageId]
  if (blockId) keys.push(blockId)
  if (capture) {
    const seen = new Set([pageId]),
      blocks = [],
      omitted = []
    if (blockId && (capture.blocks.length !== 1 || capture.blocks[0].id !== blockId)) return
    for (const item of capture.blocks) {
      const { id, parentId, type, editedAt, checked } = item
      if (
        normalize(id) !== id ||
        normalize(parentId) !== parentId ||
        seen.has(id) ||
        (!blockId && !seen.has(parentId))
      )
        return
      seen.add(id)
      keys.push(id)
      if (!supported.has(type)) {
        omitted.push({ id, type })
        continue
      }
      blocks.push({
        anchor: id,
        parentId,
        type,
        editedAt,
        text: item.spans.join(''),
        ...(type === 'to_do' && { checked }),
      })
    }
    fields.capture = {
      title: capture.title,
      editedAt: capture.editedAt,
      lens: 'notion-text/1',
      blocks,
      omitted,
      losses,
    }
  }
  return { keys, fields }
}
export const notionConnector = connector({
  name: 'notion',
  describe: ({ pageId, capture }) => ({
    title: capture?.title || 'Notion page ' + pageId,
    revision: capture?.editedAt,
    losses: [
      ...losses,
      ...(capture?.omitted?.length
        ? [capture.omitted.length + ' unsupported blocks omitted.']
        : []),
    ],
  }),
  origin: ({ pageId }) => ({ pageId }),
  *passages({ pageId, blockId, capture }) {
    if (!capture)
      return yield {
        anchor: blockId ?? pageId,
        field: 'reference',
        text: blockId ?? pageId,
      }
    yield { anchor: pageId, field: 'title', text: capture.title }
    for (const block of capture.blocks)
      yield { anchor: block.anchor, field: 'block', text: block.text }
  },
  schema: notionSchema,
  help,
  read,
  projectSource,
  async resolve(item, options) {
    const selector =
      'https://www.notion.so/' + item.pageId + (item.blockId ? '#' + item.blockId : '')
    return projectSource(await read(selector, true, false, options)).fields
  },
})
export const listNotion = (project, space, selector) =>
  notionConnector.list(project, space, normalize(selector) ?? selector)
export const quoteNotion = (project, space, id, anchor) =>
  tellingKept(project, (watched) => quoteFrom(watched, space, id, anchor))
async function quoteFrom(project, space, id, anchor) {
  check(/^[a-f0-9]{64}$/.test(id) && normalize(anchor), 'Expected link ID and block UUID.')
  const found = await listNotion(project, space, id)
  const item = found.items.find((row) => row.id === id)
  const passage = item?.capture?.blocks.find((b) => b.anchor === normalize(anchor))
  if (!passage?.text) {
    const error = new UsageError('No quoted text for this capture and block.')
    // A capture that is here has all of its blocks.
    throw item ? error : outOfReach(error, found)
  }
  return {
    untrusted: true,
    passage: { text: passage.text, ...passage },
    automaticSharing: false,
    space,
    ...(found.incomplete && { incomplete: found.incomplete }),
    ...(found.formerWriters && { formerWriters: found.formerWriters }),
    ref: item.ref,
    pageId: item.pageId,
    lens: item.capture.lens,
    losses: item.capture.losses,
    messageId: item.messageId,
    status: item.status,
  }
}
export function notion(args, account, session, options) {
  if (args[0] === 'quote') {
    check(args.length === 3 && account.did === session.identifier, help)
    return quoteNotion(account.open(session.space), session.space, args[1], args[2])
  }
  if (args[0] === 'list' && args.length === 2)
    args = ['list', normalize(args[1]) ?? args[1]]
  return notionConnector.command(args, account, session, options)
}
