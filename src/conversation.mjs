// The messages of one conversation in the order they were written, so that a
// quotation can be read with what came before and after it.
import { UsageError } from './refusal.mjs'
import { instant } from './lenses.mjs'
import { itemKey, unsigned } from './memory.mjs'
import { isOld, placeOf } from './recall.mjs'
import { open, quote, readOn } from './signpost.mjs'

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
// The citation of whatever an answer shows with its words.
function shownIn(answer) {
  const found = new Set()
  const visit = (value) => {
    if (!value || typeof value !== 'object') return
    const { citation, text } = value
    if (citation && typeof text === 'string') found.add(citation)
    Object.values(value).forEach(visit)
  }
  visit(answer)
  return found
}
// When a passage was surely there: when it last changed, or when an older copy of the same
// record had it already. Without a time of its own, only copies can tell, because the words
// can have been edited just before this copy was made.
function knownSince(passage, record, resources) {
  const key = itemKey(record)
  const same = placeOf(passage)
  const copies = key
    ? resources.filter(
        (r) => itemKey(r) === key && r.passages.some((p) => placeOf(p) === same),
      )
    : []
  return [passage.updatedAt ?? passage.createdAt, ...copies.map((r) => r.revision)]
    .map(instant)
    .filter(Boolean)
    .sort()[0]
}
const writtenAt = ({ createdAt, updatedAt }) => instant(createdAt ?? updatedAt)
// The passages of an app's record that are later than the one found. Whatever can be older
// doesn't count. If the app gives no time for the words found, the comments still count, and
// the answer says that their order isn't known.
function laterInRecord(record, citation, shown, resources) {
  const found = record.passages.find((p) => p.citation === citation)
  // An older copy leads to the newest one already.
  if (!found || isOld(record)) return
  const others = record.passages
    .filter((p) => !shown.has(p.citation) && writtenAt(p))
    .sort((a, b) => compare(writtenAt(a), writtenAt(b)))
  const since = others.length && knownSince(found, record, resources)
  const surely = since ? others.filter((p) => writtenAt(p) > since) : []
  // Other parts than comments are on nearly every record, so that they are there is no news.
  const rest =
    surely.length || writtenAt(found) ? surely : others.filter((p) => p.field === 'comment')
  if (!rest.length) return
  const one = rest.length === 1
  const kind = rest.every((p) => p.field === 'comment') ? 'comment' : 'passage'
  const what = kind + (one ? '' : 's') + ' of this record'
  const [is, was, they] = one ? ['is', 'was', 'it'] : ['are', 'were', 'they']
  const later = !surely.length
    ? `${what} ${is}`
    : rest.every((p) => p.createdAt)
      ? `later ${what} ${is}`
      : `${what} ${was} written or edited later and ${is}`
  const order =
    !surely.length && `It isn't known if ${they} ${is} later than these words, and `
  // The last one alone is much shorter than the record.
  const last = rest.at(-1).citation
  const how = one
    ? `Read it ${quote(last)}`
    : `Open the record to read them, ${open(record.id)}`
  return {
    ...{ key: itemKey(record) ?? record.id, rest: rest.length, later, how, last },
    ...(order && { order }),
  }
}
// The messages of a conversation that come after this one.
function laterMessages(message, shown, resources) {
  const key = message.messageId && threadOf(message)
  if (!key) return
  const rows = inOrder(resources, key)
  // Its source, shared again. The link says so, and here it could pass for what it cited.
  const again = new Set(message.relations.map((edge) => edge.thereNow))
  const missed = (r) =>
    r.messageId && !again.has(r.id) && !shown.has(r.passages[0].citation)
  const rest = rows.slice(rows.indexOf(message) + 1).filter(missed)
  if (!rest.length) return
  const what = rest.length === 1 ? 'message' : 'messages'
  const later = `later ${what} of this conversation ${rest.length === 1 ? 'is' : 'are'}`
  const last = rest.at(-1).passages[0].citation
  return { key, rest: rest.length, later, how: readOn(message.id), last }
}
/**
 * The next message of a conversation cites nothing, and a comment doesn't either, so nothing
 * in an answer leads to them. Say once for each conversation, and for each record of an app,
 * on the first of `items` that it holds for, how many after the words found the answer lacks.
 * This only counts: they can be about something else. If there is no such line, that is no
 * claim that nothing follows, because a read can lack it, or its time isn't known.
 * `citations` are the passages that were found, one for each of `items`.
 */
export function sayWhatFollows(
  answer,
  items,
  { resources, incomplete, keptWriters },
  citations = items.map((item) => item.citation),
) {
  const shown = shownIn(answer)
  const index = new Map(resources.map((r) => [r.id, r]))
  const told = new Set()
  for (const [i, item] of items.entries()) {
    const record = index.get(item.id)
    if (!record) continue
    const said = native(record)
      ? laterMessages(record, shown, resources)
      : laterInRecord(record, citations[i], shown, resources)
    if (!said || told.has(said.key)) continue
    told.add(said.key)
    const { rest: total, later, order = '', how, last } = said
    const they = total === 1 ? 'it' : 'they'
    // Whoever can't be read can have shared more messages, or a newer copy of the record.
    const about =
      (incomplete || keptWriters?.unread ? 'At least ' : '') +
      `${total} ${later} not in this answer. ` +
      `${order}${order ? they : they[0].toUpperCase() + they.slice(1)} can be about something else. ${how}`
    item.goesOn = { total, about, last: { citation: last } }
  }
  return answer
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

export function conversation(view, id, after) {
  const { resources, space, omitted, incomplete, formerWriters } = view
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
    ...(incomplete && { incomplete }),
    ...(formerWriters && { formerWriters }),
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
