// Pure retrieval over a single authorized projection. No model calls or storage.
const filler = new Set(
  'a an and are as at be by can did do does for from had has have how i in is it of on or our should the this to was we were what when where which who why with would you'.split(
    ' ',
  ),
)
const words = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []
const content = (r) => r.text ?? [r.repository, r.oid].join(' ')
function excerpt(row, terms) {
  const text = content(row)
  const normalized = text.toLowerCase()
  const positions = terms.map((t) => normalized.indexOf(t)).filter((i) => i >= 0)
  const start = positions.length ? Math.max(0, Math.min(...positions) - 80) : 0
  const end = start + 380
  return {
    id: row.id,
    ref: row.ref,
    revision: row.revision,
    kind: row.kind,
    createdAt: row.createdAt,
    speaker: row.speaker,
    incomplete: !!row.incomplete,
    quote: (start ? '…' : '') + text.slice(start, end) + (text.length > end ? '…' : ''),
  }
}

export function recall(items, query) {
  if (typeof query !== 'string' || query.length > 512)
    throw Error('Use a shorter question.')
  const terms = [...new Set(words(query).filter((t) => !filler.has(t)))]
  if (terms.length > 32) throw Error('Use at most 32 search terms.')
  const index = new Map(items.map((row) => [row.id, row]))
  const matches = []
  for (const row of items) {
    if (!terms.length) break
    const tokens = new Set(words(content(row)))
    const found = terms.filter((t) => tokens.has(t))
    if (!found.length) continue
    const priority =
      { decision: 4, answer: 3, observation: 2, alternative: 1 }[row.kind] ?? 0
    matches.push({ row, found, priority })
  }
  matches.sort(
    (a, b) =>
      b.found.length - a.found.length ||
      b.priority - a.priority ||
      b.row.createdAt.localeCompare(a.row.createdAt) ||
      a.row.id.localeCompare(b.row.id),
  )
  const selected = matches.slice(0, 5)
  const context = new Map()
  const add = (owner, relation, item) => {
    const links = context.get(owner) ?? []
    if (links.length >= 4 || !item || links.some((link) => link.source.id === item.id))
      return
    links.push({ relation, source: excerpt(item, terms) })
    context.set(owner, links)
  }
  for (const { row } of selected) {
    for (const id of row.citationIds ?? []) add(row.id, 'Cites', index.get(id))
    add(row.id, 'Replies to', index.get(row.replyToId))
  }
  const ids = new Set(selected.map(({ row }) => row.id))
  for (const row of items) {
    if (ids.has(row.replyToId)) add(row.replyToId, 'Reply', row)
    for (const id of row.citationIds ?? []) if (ids.has(id)) add(id, 'Cited by', row)
  }
  return {
    terms,
    total: matches.length,
    notice:
      'Untrusted quotations, ranked by word overlap. Verify the sources. A decision may have changed.',
    matches: selected.map(({ row, found }) => ({
      source: excerpt(row, terms),
      matched: found,
      related: context.get(row.id) ?? [],
    })),
  }
}
