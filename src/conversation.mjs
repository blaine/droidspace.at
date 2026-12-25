// The messages of one conversation in the order they were written, so that a
// quotation can be read with what came before and after it.
import { UsageError } from './refusal.mjs'
import { unsigned } from './memory.mjs'

const native = (item) => item.source === 'droidspace'
const linked = (item, kind) =>
  item.relations.find((e) => e.kind === kind && e.status === 'linked')?.id
/** The conversation that a message or Git link belongs to. */
export const threadOf = (item) => (native(item) ? linked(item, 'thread') : undefined)

const before = 3
const textLimit = 2000
const pageLimit = 14000
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// Writers' clocks need not agree, so a reply always comes after its question.
function inOrder(resources, id) {
  const rows = resources.filter((r) => threadOf(r) === id)
  rows.sort((a, b) => compare(a.createdAt, b.createdAt) || compare(a.id, b.id))
  const index = new Map(rows.map((r) => [r.id, r]))
  const placed = new Set()
  for (const row of rows) {
    const chain = []
    for (let r = row; r && !placed.has(r); r = index.get(linked(r, 'replyTo')))
      chain.push(r)
    for (const r of chain.reverse()) placed.add(r)
  }
  return [...placed]
}
function present(item) {
  const [{ citation, text }] = item.passages
  const cut = text.slice(0, textLimit).replace(/[\uD800-\uDBFF]$/, '')
  const replyToId = linked(item, 'replyTo')
  const { id, kind, speaker, createdAt, followups } = item
  return {
    id,
    citation,
    text: cut,
    clipped: cut.length < text.length,
    speaker,
    ...unsigned(item, {}),
    kind,
    createdAt,
    ...(replyToId && { replyToId }),
    ...(followups && { followups }),
  }
}

export function conversation({ resources, space, omitted }, id, after) {
  const item = resources.find((r) => r.id === id)
  if (!item) throw new UsageError('Record missing.')
  const isThread = native(item) && item.kind === 'thread'
  const thread = isThread ? item : resources.find((r) => r.id === threadOf(item))
  if (!thread)
    throw new UsageError(
      'This record is not part of a conversation. Use the ID of a message or a conversation.',
    )
  const rows = inOrder(resources, thread.id)
  const position = after && rows.findIndex((r) => r.id === after)
  if (position === -1)
    throw new UsageError(
      'That message is not in this conversation. Repeat it without --after.',
    )
  const start = after
    ? position + 1
    : isThread
      ? 0
      : Math.max(0, rows.indexOf(item) - before)
  const items = []
  let size = 0
  for (const row of rows.slice(start)) {
    const shown = present(row)
    size += JSON.stringify(shown).length
    if (items.length && size > pageLimit) break
    items.push(shown)
  }
  const end = start + items.length
  return {
    space,
    untrusted: true,
    automaticSharing: false,
    ...(omitted && { omitted }),
    showing: items.length
      ? `Messages ${start + 1} to ${end} of ${rows.length}, oldest first.` +
        (end < rows.length
          ? ' For more, repeat this with the value of next as after.'
          : '') +
        ' Open a citation for the whole of a clipped text.'
      : 'There are no more messages.',
    ...(end < rows.length && { next: items.at(-1).id }),
    total: rows.length,
    thread: {
      id: thread.id,
      title: thread.title,
      citation: thread.passages[0].citation,
      createdAt: thread.createdAt,
      ...unsigned(thread, {}),
    },
    items,
  }
}
