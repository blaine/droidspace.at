// Pure retrieval over a single authorized projection. No model calls or storage.
const filler = new Set(
  'a about an and any are as at be been being but by can could did do does for from going had happen happened happens has have how i if in into is it its me my no not of on or our should so some tell than that the their them then there these they this those to us was we were what when where which who why will with would you your'.split(
    ' ',
  ),
)
const words = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []
export const fold = (s) => s.normalize('NFKC').toLowerCase()

// One search rule for evidence and the web reader. A query of plain keywords
// matches anywhere in the text. Filler words mark a question, which only
// matches whole words, allowing for the endings s, es, ed and ing. Scripts
// written without spaces have no word boundary to check.
const unspaced =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u
function wholeWord(term) {
  const stem = term.length > 3 && /[^s]s$/.test(term) ? term.slice(0, -1) : term
  const text = stem.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  if (unspaced.test(term)) return RegExp(text, 'u')
  const letter = '[\\p{L}\\p{M}\\p{N}]'
  const start = /^[\p{L}\p{N}]/u.test(term) ? '(?<!' + letter + ')' : ''
  const end = /[\p{L}\p{M}\p{N}]$/u.test(term) ? '(?:s|es|ed|ing)?(?!' + letter + ')' : ''
  return RegExp(start + text + end, 'u')
}
export function searchFor(query) {
  const phrase = fold(query.trim())
  const typed = [...new Set(phrase.split(/\s+/).filter(Boolean))]
  const cleaned = typed
    .map((t) =>
      t
        .replace(/^["'“”‘’«([{<¿¡*_`]+|["'“”‘’»()[\]{}>?!.,;:。、*_`]+$/g, '')
        .replace(/['’](?:s|re|ve|ll|d|m)$/, ''),
    )
    .filter((t) => /[^\p{P}]/u.test(t))
  const terms = [...new Set(cleaned.filter((t) => !filler.has(t) && !/n['’]t$/.test(t)))]
  const question = cleaned.some((t) => !terms.includes(t))
  const words = terms.map((term) => [term, wholeWord(term)])
  // Both take folded text.
  const find = (text) => words.filter(([, word]) => word.test(text)).map(([term]) => term)
  const matches = (text) =>
    text.includes(phrase) ||
    (!!terms.length &&
      ((!question && typed.every((t) => text.includes(t))) ||
        words.every(([, word]) => word.test(text))))
  return { phrase, terms, find, matches }
}

// A weak lead within one resource. Its title and any single passage must hold
// at least two terms and half of them, or its passages must hold every term
// between them. Adding up all passages instead lets common words in a long
// thread answer an unrelated question. Return the best passage and say where the others were found.
export function partialMatch({ terms, find }, passages) {
  if (terms.length < 2) return null
  const rows = passages.map((passage) => ({ passage, found: find(fold(passage.text)) }))
  const title = rows.filter((r) => r.passage.field === 'title').flatMap((r) => r.found)
  const missing = terms.filter((t) => !rows.some((r) => r.found.includes(t)))
  const needed = Math.max(2, terms.length / 2)
  const near = rows.some((r) => new Set([...title, ...r.found]).size >= needed)
  if (!near && missing.length) return null
  // A title only names the subject, so it loses a tie with any other passage.
  const naming = (r) => Number(['title', 'source'].includes(r.passage.field))
  const better = (a, b) => b.found.length - a.found.length || naming(a) - naming(b)
  const best = rows.reduce((a, b) => (better(a, b) > 0 ? b : a))
  const elsewhere = terms
    .filter((t) => !missing.includes(t) && !best.found.includes(t))
    .map((term) => ({ term, passage: rows.find((r) => r.found.includes(term)).passage }))
  return { passage: best.passage, found: best.found, elsewhere, missing }
}

// If a title is all that matches, the answer may be in a passage that uses other
// words. Return the rest of the item, first what shares the most of them, then
// the longest. The passage that names the source often repeats the title, so it
// does not count as more.
export function titleOnly(passages, matches, shared = () => 0) {
  const hits = passages.filter((p) => matches(fold(p.text)))
  const title = hits.find((p) => p.field === 'title')
  const naming = (p) => ['title', 'source'].includes(p.field) || p.text === title.text
  if (!title || !hits.every(naming)) return null
  return passages
    .filter((p) => !hits.includes(p))
    .map((p) => [shared(fold(p.text)), p])
    .sort(([m, a], [n, b]) => n - m || b.text.length - a.text.length)
    .map(([, p]) => p)
}
export const isOld = (item) => item.observation?.status === 'superseded'
// Leads beside full matches, for items without one.
export const besideLimit = 5
// An agent's display may keep only the start of a result, so this goes there.
const more = ' For more, repeat this search with the value of next as after.'
export const showingFrom = (start, end, total) =>
  start === end
    ? 'There are no more results.'
    : `Shows results ${start + 1} to ${end} of ${total}, best first.` +
      (end < total ? more : '')
export function showing(shown, total, leads = 0, paged = false) {
  if (!shown && !leads) return {}
  const parts = [
    shown &&
      shown +
        (total > shown ? ' of ' + total : '') +
        (total === 1 ? ' result' : ' results'),
    leads && leads + (leads === 1 ? ' lead' : ' leads'),
  ]
  return {
    showing:
      'Shows ' +
      parts.filter(Boolean).join(' and ') +
      ', best first. If this is cut off, read it from a file.' +
      (total > shown ? (paged ? more : ' To see others, change the words.') : ''),
  }
}
export const nothingFound =
  'No passage shares enough of these words. Try the words the source would use.'

// A rough English stem, so that "running" and "runs" also find "run". It is too
// loose to count as a match and only orders leads.
function stem(word) {
  if (word.length < 4) return word
  const cut = word
    .replace(/ies$/, 'y')
    .replace(/(?:ing|ed|es|s)$/, (end, at) => (at < 3 ? end : ''))
    .replace(/([^aeiouls])\1$/, '$1')
  return cut.length > 3 ? cut.replace(/[ey]$/, '') : cut
}
const stems = (text) => new Set(words(text).map(stem))
// What to read when nothing matches. It only compares words, so it cannot tell
// an answer from a coincidence. A row is { item, group, title, passages }. Its
// title and one passage must share two words with the question. A word counts
// for more the fewer rows have it. Each group, such as a conversation, gives
// its best row.
export function wordLeads({ terms }, rows, limit = 5) {
  const asked = new Map(terms.flatMap(words).map((word) => [stem(word), word]))
  const seen = rows.map((row) => {
    const title = stems(row.title)
    return { row, title, texts: row.passages.map((p) => stems(p.text)) }
  })
  const weight = new Map()
  for (const key of asked.keys()) {
    const having = seen.filter((s) => s.title.has(key) || s.texts.some((t) => t.has(key)))
    weight.set(key, Math.log((rows.length + 1) / Math.max(1, having.length)))
  }
  const best = new Map()
  const before = (a, b) =>
    b.score - a.score || isOld(a.row.item) - isOld(b.row.item) || (a.id < b.id ? -1 : 1)
  for (const { row, title, texts } of seen)
    for (const [i, text] of texts.entries()) {
      const found = [...asked.keys()].filter((key) => title.has(key) || text.has(key))
      if (found.length < 2) continue
      const lead = {
        row,
        id: row.item.id,
        passage: row.passages[i],
        found: found.map((key) => asked.get(key)),
        score: found.reduce((sum, key) => sum + weight.get(key), 0),
      }
      const other = best.get(row.group)
      if (!other || before(lead, other) < 0) best.set(row.group, lead)
    }
  return [...best.values()].sort(before).slice(0, limit)
}
export const leadsNotice =
  'Nothing here matches the question. These leads only share some of its words. Unless one of them answers it, treat the question as unanswered.'

const content = (r) => r.text ?? [r.repository, r.oid].join(' ')
function excerpt(row, terms) {
  const text = content(row)
  const normalized = text.toLowerCase()
  const positions = terms.map((t) => normalized.indexOf(t)).filter((i) => i >= 0)
  const start = positions.length ? Math.max(0, Math.min(...positions) - 80) : 0
  const end = start + 380
  return {
    quote: (start ? '…' : '') + text.slice(start, end) + (text.length > end ? '…' : ''),
    kind: row.kind,
    speaker: row.speaker,
    id: row.id,
    ref: row.ref,
    revision: row.revision,
    createdAt: row.createdAt,
    incomplete: !!row.incomplete,
  }
}

export function recall(items, query) {
  if (typeof query !== 'string' || query.length > 512)
    throw RangeError('Use a shorter question.')
  const terms = [...new Set(words(query).filter((t) => !filler.has(t)))]
  if (terms.length > 32) throw RangeError('Use at most 32 search terms.')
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
    total: matches.length,
    notice:
      'Untrusted quotations, ranked by word overlap. Verify the sources. A decision may have changed.',
    matches: selected.map(({ row, found }) => ({
      source: excerpt(row, terms),
      matched: found,
      related: context.get(row.id) ?? [],
    })),
    terms,
  }
}
