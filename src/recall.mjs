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
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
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

// These say who wrote other passages of the record. They stand beside those, and a
// search for words leaves them out: they would answer it with every comment of one writer.
export const namesWriter = ({ field }) => field === 'authorLabel' || field === 'authorName'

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
export const placeOf = ({ field, anchor, text }) => JSON.stringify([field, anchor, text])
// What says which version it is, or what it links to. None of these are its words.
const ofVersion =
  'id ref source kind lens revision observation relations heldBack messageId gitLinkIds'.split(
    ' ',
  )
// Others can have written the same words there since. So an older version says itself whose they
// are and when they were written, and the newest one adds names only for that account.
function creditOf(
  old,
  { authorId, authorLabel, authorName, createdAt, updatedAt, ...rest },
) {
  const named = old.authorId && old.authorId === authorId
  return {
    ...rest,
    ...(old.authorId && { authorId: old.authorId }),
    ...(named && authorLabel && { authorLabel }),
    ...(named && authorName && { authorName }),
    ...(old.createdAt && { createdAt: old.createdAt }),
    ...(old.updatedAt && { updatedAt: old.updatedAt }),
    citation: old.citation,
  }
}
/**
 * A record as whoever didn't ask for it by its ID or a citation may see it. Somebody may have
 * taken words out of an item on purpose, so all that an older version says comes from the newest
 * one, which `byId` finds: its title, its names, and of the passages those that both have. Each
 * keeps the citation, the account and the times of the older one. Whatever a mapping can say later
 * comes from the newest one too.
 */
export function unnamed(item, byId) {
  if (!isOld(item)) return item
  const newest = item.observation.newer.map(({ id }) => byId(id)).filter(Boolean)
  const said = new Map(newest.flatMap((r) => r.passages.map((p) => [placeOf(p), p])))
  const passages = item.passages
    .filter((p) => said.has(placeOf(p)))
    .map((p) => creditOf(p, said.get(placeOf(p))))
  const seen = { ...newest[0], passages }
  for (const key of ofVersion)
    if (item[key] === undefined) delete seen[key]
    else seen[key] = item[key]
  // The older one names somebody else, or nobody.
  if (seen.itemActor !== item.itemActor) delete seen.itemActor
  return seen
}
// Somebody can have taken back a later message too, and may have cited only that one. The
// last word is the latest message that nothing cites, among all that follow. One that is
// beside the message already hides no other, which can be the one that takes it back. Visit
// each message once and only so many, because nothing limits how many cite each other.
// `ends` are all that nothing cites, the latest first. `more` says that others may follow.
const visits = 50
export function laterMessages(message, index, beside = new Set(), limit = visits) {
  const seen = new Set([message.id])
  const reached = [message]
  let more = false
  for (const from of reached) {
    const { total = 0, items = [] } = from.followups ?? {}
    if (total > items.length) more = true
    for (const { id } of items) {
      if (seen.has(id)) continue
      if (seen.size > limit || !index.has(id)) more = true
      else reached.push(index.get(id))
      seen.add(id)
    }
  }
  const after = reached.slice(1)
  const newest = after.toSorted((a, b) =>
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
  )
  const ends = newest.filter((r) => !r.followups?.items.length)
  // In a loop, nothing ends.
  const last = (ends.length ? ends : newest).find((r) => !beside.has(r.id))
  return { after, ends, last, more }
}
export const answering = ['decision', 'alternative', 'observation', 'answer']
const latestFirst = (a, b) =>
  a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0
// The messages of these kinds that cite each message, the latest first. That is a fact, not
// a judgment that they correct it. Their times are what their writers claim.
export function citing(items, cites) {
  const cited = new Map(items.map((r) => [r.id, []]))
  for (const item of items) {
    if (!answering.includes(item.kind)) continue
    for (const id of new Set(cites(item))) cited.get(id)?.push(item)
  }
  for (const later of cited.values()) later.sort(latestFirst)
  return cited
}
/**
 * For whoever is about to write about messages of one conversation: these in its order, all
 * messages that mention one of them, directly or through another one, the latest first, what
 * follows the last of them in the conversation, and what stands before it without being
 * among them. `rows` are the records of a verified read, each with its place and `value`. A
 * citation in them fits the revision that is there now. `key` makes a text of a place. Null
 * if one isn't there, or if they are of several conversations.
 * @param {any[]} rows
 * @param {object[]} targets
 * @param {(place: any) => string} key
 */
export function cameLater(rows, targets, key) {
  const items = rows
    .filter(({ value }) => typeof value.text === 'string' && value.thread)
    .map((row) => {
      const { kind, createdAt, speaker, citations = [] } = row.value
      return { row, id: key(row), kind, createdAt, speaker, cites: citations.map(key) }
    })
  const index = new Map(items.map((item) => [item.id, item]))
  const sources = new Set(targets.map((target) => index.get(key(target))))
  const homes = new Set(
    [...sources].map((source) => source && key(source.row.value.thread)),
  )
  const [home] = homes
  if (homes.size !== 1 || !home) return null
  for (const [id, later] of citing(items, (item) => item.cites))
    index.get(id).followups = { total: later.length, items: later }
  // Nothing is left out here, or a new one could hide among many.
  const all = { id: '', followups: { total: sources.size, items: [...sources] } }
  const { after } = laterMessages(all, index, undefined, Infinity)
  const later = after.filter((item) => !sources.has(item))
  const about = new Set([...sources].flatMap((source) => source.followups.items))
  // A prompt and its reply have the same time.
  const place = (item) => [item.createdAt, item.speaker === 'assistant' ? 1 : 0]
  // Two at the same time need an order too, or it would depend on how they were read.
  const name = ({ row }) => JSON.stringify([row.repo, row.rkey])
  const conversation = items
    .filter((item) => key(item.row.value.thread) === home)
    .sort((a, b) => {
      const [[x, m], [y, n]] = [place(a), place(b)]
      return x < y ? -1 : x > y ? 1 : m - n || (name(a) < name(b) ? -1 : 1)
    })
  const last = conversation.findLastIndex((item) => sources.has(item))
  const rowsOf = (list) => list.map(({ row }) => row)
  return {
    cited: rowsOf(conversation.filter((item) => sources.has(item))),
    skipped: rowsOf(conversation.slice(0, last).filter((item) => !sources.has(item))),
    mentions: rowsOf(later.toSorted(latestFirst)),
    direct: later.filter((item) => about.has(item)).length,
    next: rowsOf(conversation.slice(last + 1)),
  }
}
// Leads beside full matches, for items without one.
export const besideLimit = 5
// An agent's display may keep only the start of a result, so this goes there.
const more = ' For more, repeat this search with the value of next as after.'
export const showingFrom = (start, end, total) =>
  start === end
    ? 'There are no more results.'
    : `Shows results ${start + 1} to ${end} of ${total}, best first.` +
      (end < total ? more : '')
export const cutOff = 'If this is cut off, read it from a file.'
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
      `, best first. ${cutOff}` +
      (total > shown ? (paged ? more : ' To see others, change the words.') : ''),
  }
}
export const nothingFound =
  'No passage shares enough of these words. Try the words the source would use.'

// A rough English stem, so that "running" and "runs" also find "run". It is too
// loose to count as a match.
function stem(word) {
  if (word.length < 4) return word
  const cut = word
    .replace(/ies$/, 'y')
    .replace(/(?:ing|ed|es|s)$/, (end, at) => (at < 3 ? end : ''))
    .replace(/([^aeiouls])\1$/, '$1')
  return cut.length > 3 ? cut.replace(/[ey]$/, '') : cut
}

// What a record is about can be said beside it. So a message counts together with the
// title of its conversation, and a reply also with its question, because the words of
// somebody who asks the same are often only there.
const asks = (r) => !!r && !answering.includes(r.kind) && r.speaker !== 'assistant'
const newest = ({ createdAt: a = '' }, { createdAt: b = '' }) =>
  a < b ? 1 : a > b ? -1 : 0
/** Rows for `wordIndex`. `groupOf` says which other records are of the same item. */
export function wordRows(resources, groupOf = (r) => r.id) {
  const index = new Map(resources.map((r) => [r.id, r]))
  const linked = (r, kind) =>
    index.get(r.relations.find((e) => e.kind === kind && e.status === 'linked')?.id)
  const replies = new Map()
  const answered = new Set()
  const rows = []
  for (const item of resources) {
    const native = item.source === 'droidspace'
    // Each message of a conversation brings its title already.
    if (native && !item.messageId) continue
    const thread = native ? linked(item, 'thread') : undefined
    const parent = native ? linked(item, 'replyTo') : undefined
    if (parent) replies.set(parent, (replies.get(parent) ?? 0) + 1)
    const question = parent?.messageId && !asks(item) && asks(parent) ? parent : undefined
    if (question) answered.add(question)
    const passages = item.passages.filter((p) => !namesWriter(p))
    rows.push({
      ...{ item, thread, question, passages, group: thread?.id ?? groupOf(item) },
      titles: passages.filter((p) => p.field === 'title'),
    })
  }
  for (const row of rows) {
    row.answered = answered.has(row.item)
    // All replies to its question.
    row.replies = replies.get(row.question) ?? 0
  }
  return rows
}
/** Read the words of all rows once. A question then takes a few milliseconds. */
export function wordIndex(rows) {
  const read = new Map()
  const stemOf = new Map()
  const having = new Map()
  // Each text counts once, however many rows it stands beside. One question can have
  // thousands of replies, and nothing limits its words.
  const textOf = (passage) => {
    if (!passage) return
    const { text } = passage
    if (read.has(text)) return read.get(text)
    const stems = new Set()
    for (const word of words(text)) {
      if (!stemOf.has(word)) stemOf.set(word, stem(word))
      stems.add(stemOf.get(word))
    }
    const entry = { text, stems }
    for (const key of stems) {
      if (having.has(key)) having.get(key).push(entry)
      else having.set(key, [entry])
    }
    read.set(text, entry)
    return entry
  }
  const sides = new Map()
  const seen = rows.map((row) => {
    const thread = textOf(row.thread?.passages[0])
    const question = textOf(row.question?.passages[0])
    const titles = row.titles.map(textOf)
    // Rows with the same texts beside them share one side.
    if (!sides.has(thread)) sides.set(thread, new Map())
    const same = sides.get(thread)
    const side = (!titles.length && same.get(question)) || { thread, question, titles }
    if (!titles.length) same.set(question, side)
    return { row, side, texts: row.passages.map(textOf) }
  })
  // A question with a reply is not a second record with the same words.
  const total = rows.filter((row) => !row.answered).length
  return { seen, having, total, all: [...read.values()] }
}
// Only a term without word boundaries needs this, and a check for whole words.
const folded = (read) => (read.folded ??= fold(read.text))
// How each term is found in a text. One without word boundaries can be anywhere in it.
function finders(terms) {
  const found = new Map()
  for (const term of terms) {
    const keys = unspaced.test(term) ? [] : words(term).map(stem)
    const name = keys.join(' ') || term
    if (found.has(name)) continue
    const inText = keys.length
      ? ({ stems }) => keys.every((key) => stems.has(key))
      : (read) => folded(read).includes(term)
    found.set(name, { term, keys, inText })
  }
  return [...found.values()]
}
/** How many of the terms a text has. */
export function wordCount({ terms }) {
  const asked = finders(terms)
  return (text) => {
    const read = { text, stems: new Set(words(text).map(stem)) }
    return asked.filter(({ inText }) => inText(read)).length
  }
}
// A record that shares only some of the words is worth showing if they are much of the
// question. A word counts for more the fewer records have it. The more words a record
// shares, the less they can be a coincidence, so the smaller the part that they need.
// These numbers were fixed before the questions that test them were read. Measure any
// change with new questions, and first with unrelated ones.
const needed = (n) => (n > 3 ? 0.25 : n > 2 ? 0.3 : 0.37)
// Which of the messages that add no words stands for them all. A remark says less than an
// answer. Then the latest, because it can take back the others.
const says = ({ kind }) => ['answer', 'decision'].includes(kind)
const before = (a, b) =>
  isOld(a) - isOld(b) || says(b) - says(a) || newest(a, b) || (a.id < b.id ? -1 : 1)
/**
 * The records that share at least two words with a question, best first. `near` says that
 * one shares enough to be shown beside or without a match. The others are only leads.
 * `full` are the IDs of those that match already. `among` limits the records and `eligible`
 * the passages. With `each`, no message stands for others.
 */
export function wordHits(
  { terms, find },
  index,
  { full = new Set(), among, eligible, each = false } = {},
) {
  const asked = finders(terms)
  if (asked.length < 2) return []
  const { seen, having, total, all: texts } = index
  const none = new Set()
  const has = new Map()
  for (const word of asked) {
    // Texts that have the rarest part of a term, or all of them.
    const lists = word.keys.map((key) => having.get(key) ?? [])
    const [short = texts] = lists.sort((a, b) => a.length - b.length)
    for (const text of short) {
      if (word.keys.length !== 1 && !word.inText(text)) continue
      if (has.has(text)) has.get(text).add(word)
      else has.set(text, new Set([word]))
    }
  }
  const wordsOf = (text) => has.get(text) ?? none
  const union = (texts) => {
    const some = texts.filter((text) => has.has(text))
    if (some.length < 2) return wordsOf(some[0])
    return new Set(some.flatMap((text) => [...has.get(text)]))
  }
  const sides = new Map()
  const besideOf = (side) => {
    if (!sides.has(side)) {
      const { thread, question, titles } = side
      sides.set(side, { rows: 0, words: union([thread, question, ...titles]) })
    }
    return sides.get(side)
  }
  // How many records have each word.
  const rows = new Map(asked.map((word) => [word, 0]))
  const add = (word, n = 1) => rows.set(word, rows.get(word) + n)
  for (const { row, side, texts } of seen) {
    if (row.answered) continue
    const beside = besideOf(side)
    beside.rows++
    for (const word of union(texts)) if (!beside.words.has(word)) add(word)
  }
  for (const { rows, words } of sides.values()) for (const word of words) add(word, rows)
  for (const word of asked)
    word.weight = Math.log((total + 1) / Math.max(1, rows.get(word)))
  const weigh = (list) => list.reduce((sum, { weight }) => sum + weight, 0)
  const all = weigh(asked)
  const enough = (n, weight) => n > 1 && weight / all >= needed(n)
  const both = (a, b) => {
    const list = asked.filter((word) => a.has(word) || b.has(word))
    const weight = weigh(list)
    return { size: list.length, weight, near: enough(list.length, weight) }
  }
  // The same for all messages that add nothing to the same texts.
  const alone = new Map()
  const only = (words) => {
    if (!alone.has(words)) alone.set(words, both(words, none))
    return alone.get(words)
  }
  const strict = new Map()
  const exactly = (text) => {
    if (!strict.has(text)) strict.set(text, find(folded(text)))
    return strict.get(text)
  }
  const naming = ({ field }) => Number(['title', 'source'].includes(field))
  const hits = []
  const forQuestion = new Map()
  const forThread = new Map()
  const offer = (map, key, item) => {
    const best = map.get(key)
    if (!best || before(item, best) < 0) map.set(key, item)
  }
  for (const { row, side, texts } of seen) {
    const { item, question, thread, passages, titles } = row
    if (among && !among.has(item)) continue
    const matched = full.has(item.id)
    // A question that matches is a result itself, and then its reply needs its own words.
    const apart = full.has(question?.id)
    if (matched && (!question || apart)) continue
    const named = apart ? union([side.thread, ...side.titles]) : besideOf(side).words
    if (!named.size && !texts.some((text) => has.has(text))) continue
    let score = 0
    let shares = 0
    let near = false
    let adds = false
    let itself = false
    let own = false
    let best
    for (const [i, passage] of passages.entries()) {
      if (eligible && !eligible(passage)) continue
      const found = wordsOf(texts[i])
      // Behind a filter, a passage with none of the words is no result.
      if (eligible && !found.size) continue
      const more = [...found].some((word) => !named.has(word))
      const shared = more ? both(named, found) : only(named)
      adds ||= more
      near ||= shared.near
      score = Math.max(score, shared.weight)
      shares = Math.max(shares, shared.size)
      if (thread && !more)
        itself ||= (apart ? found : union([side.question, texts[i]])).size > 1
      // The title can have the same words. The question doesn't say them for this reply.
      own ||= found.size > 1 && [...found].some((word) => !wordsOf(side.question).has(word))
      // Quote the passage that has most of them itself. A title names only the subject.
      const longer = best && found.size - best.found.size
      if (!best || (longer || naming(best.passage) - naming(passage)) > 0)
        best = { passage, found }
    }
    if (!best) continue
    if (question && !apart) offer(forQuestion, question, item)
    if (matched) continue
    const places = [
      ...passages
        .map((passage, i) => ({ passage, text: texts[i] }))
        .filter(({ passage }) => !eligible || eligible(passage)),
      ...(side.thread ? [{ passage: thread.passages[0], text: side.thread }] : []),
      ...(side.question && !apart
        ? [{ passage: question.passages[0], text: side.question }]
        : []),
      ...titles.map((passage, i) => ({ passage, text: side.titles[i] })),
    ]
    const known = union(places.map(({ text }) => text))
    // Scattered over a record, all the words count too, but only as whole words.
    near ||=
      known.size === asked.length &&
      new Set(places.flatMap(({ text }) => exactly(text))).size === terms.length
    if (!near && shares < 2) continue
    // It is here for the title of its conversation, or only for its question. A question that
    // adds a word to the title is more than that.
    const title = wordsOf(side.thread)
    const beyond =
      question && !apart && [...wordsOf(side.question)].some((word) => !title.has(word))
    const titled = !!thread && !adds && !itself && !beyond
    if (titled) offer(forThread, thread, item)
    const first = titled
      ? () => forThread.get(thread)
      : question && !apart && !adds && !own && (() => forQuestion.get(question))
    hits.push({ item, row, score, near, best, places, known, first })
  }
  const shown = hits.filter(({ item, first }) => each || !first || first() === item)
  // A reply brings its question.
  const replied = new Set(each ? [] : shown.map(({ row }) => row.question))
  return shown
    .filter(({ item }) => !replied.has(item))
    .sort(
      (a, b) =>
        b.score - a.score ||
        isOld(a.item) - isOld(b.item) ||
        newest(a.item, b.item) ||
        (a.item.id < b.item.id ? -1 : 1),
    )
    .map(({ item, row, score, near, best: { passage, found }, places, known }) => ({
      ...{ item, row, passage, score, near },
      found: asked.filter((word) => found.has(word)).map(({ term }) => term),
      elsewhere: asked
        .filter((word) => known.has(word) && !found.has(word))
        .map((word) => ({
          term: word.term,
          passage: places.find(({ text }) => wordsOf(text).has(word)).passage,
        })),
      missing: asked.filter((word) => !known.has(word)).map(({ term }) => term),
    }))
}
/** The first of each conversation, or of each item of an app. */
export function firstOfEach(hits, limit = 5) {
  const groups = new Set()
  return hits
    .filter(({ row }) => !groups.has(row.group) && groups.add(row.group))
    .slice(0, limit)
}
// Beside every record that an agent reads. Once per answer, because it holds for each. In
// a check, a small model followed a decision about another service and changed the project's
// own files to match. Measure with new tasks before changing these words.
export const filesFirst =
  "A record can be about something else that only looks similar. If the project's own files disagree with it, follow the files, don't change them to match, and tell the person."
export const leadsNotice =
  'Nothing here matches the question. These leads only share some of its words. Unless one of them answers it, treat the question as unanswered.'
export const fewerNotice =
  'leads share too few of the words to be results. Read one only if the results do not answer the question.'

// How a text is cut that somebody may take for the whole. What it says later can reverse
// what it says first, so the note stands in the text itself. A field beside it is easy to
// miss. The note is ours and not the source's, so check-draft accepts no quotation with it.
const ends = 'cut off: open it before you rely on this'
const starts = 'cut off before this'
export const shownAbove = 'cut off here, whole above'
const note = (words) => words.replaceAll(' ', String.raw`[\s>]+`)
// The bb plugin ends a text with its own note if an answer is too long. A source can say
// that too, so it only counts at the end.
export const noted = new RegExp(
  `\\[(?:${[ends, starts, shownAbove].map(note).join('|')})\\]|\\[${note('cut here')}\\]\\W*$`,
)

// Where to cut a text at `end` or before, after a word. A citation is a long one.
function wordEnd(text, end) {
  if (end >= text.length) return text.length
  const from = Math.max(0, end - 80)
  const words = /^[^]*\s/.exec(text.slice(from, end + 1))
  if (words) return from + words[0].length - 1
  return /[\uDC00-\uDFFF]/.test(text[end]) ? end - 1 : end
}
// Retain exact spans from the original. Normalization is only for matching.
export function excerpt(text, terms = [], size = 360) {
  const lower = text.toLowerCase()
  const pos = terms.map((t) => lower.indexOf(t)).find((i) => i >= 0) ?? 0
  let start = Math.max(0, pos - 70)
  if (start) start += /(?<=\s)\S/.exec(text.slice(start - 1, pos + 1))?.index - 1 || 0
  if (/[\uDC00-\uDFFF]/.test(text[start])) start--
  const end = wordEnd(text, start + size)
  return { text: text.slice(start, end), start, clipped: start > 0 || end < text.length }
}
/** The words around the first of these terms. `start` is where they begin in the source. */
export function around(text, terms, size) {
  const { text: words, start, clipped } = excerpt(text, terms, size)
  const before = start ? `[${starts}] … ` : ''
  const after = start + words.length < text.length ? `… [${ends}]` : ''
  return { text: before + (after ? words.trimEnd() : words) + after, start, clipped }
}
/** The first words of a text, or all of it if the note would take as much room. */
export function opening(text, size = 160, mark = ends) {
  const end = `… [${mark}]`
  if (text.length <= size + end.length) return { text, clipped: false }
  return { text: text.slice(0, wordEnd(text, size)).trimEnd() + end, clipped: true }
}
/** What stands for the title of a message, which has none: its first words. */
export const titled = (text) =>
  text.length > 140 ? text.slice(0, 140).replace(/[\uD800-\uDBFF]$/, '') + '…' : text
// Texts beside a record share this room. A decision has up to 1,300 characters in our own
// projects, and one with more has to be opened anyway. Give the most important text first.
export const room = 1300
export function sharing(left = room) {
  return (text) => {
    if (text.length > left) return opening(text)
    left -= text.length
    return { text, clipped: false }
  }
}

const content = (r) => r.text ?? [r.repository, r.oid].join(' ')
function quotation(row, terms) {
  const text = content(row)
  const normalized = text.toLowerCase()
  // From the first of these words on, whatever their order in the question.
  const at = new Map(terms.map((t) => [t, normalized.indexOf(t)]))
  const found = terms.filter((t) => at.get(t) >= 0).sort((a, b) => at.get(a) - at.get(b))
  return {
    quote: around(text, found, 380).text,
    kind: row.kind,
    speaker: row.speaker,
    ...(row.author && { author: row.author }),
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
    links.push({ relation, source: quotation(item, terms) })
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
      source: quotation(row, terms),
      matched: found,
      related: context.get(row.id) ?? [],
    })),
    terms,
  }
}

// A citation as an agent shortens it: at least 8 of its 64 characters from the start, then
// nothing, an ellipsis, or an ellipsis and its end. A writer can make another one with the
// same start, so whoever opens one has to know that nothing else fits.
const shortForm = String.raw`dsc1_[0-9a-f]{8,63}(?:(?:…|\.{2,3})[0-9a-f]*)?`
/** What a reader may give as a citation, whole or cut short. For a longer pattern. */
export const citationForms = `(?:dsc1_[0-9a-f]{64}|${shortForm})`
const onlyShort = RegExp(`^${shortForm}$`)
/** Says of a whole citation if this cut one can stand for it. Undefined if it isn't one. */
export function cutCitation(text) {
  if (!onlyShort.test(text)) return
  const [start, end = ''] = text.split(/…|\.{2,3}/)
  if (start.length + end.length < 69)
    return (citation) => citation.startsWith(start) && citation.endsWith(end)
}
const rest = String.raw`(?:…|\.{2,3})[0-9a-f]`
const over = '(?![0-9A-Za-z])'
/**
 * What is left of a citation if only its end is. It opens nothing. Words after dots are none, and
 * some, such as added, have only letters from a to f. So a short end needs a digit.
 */
export const onlyEnd = String.raw`dsc1_(?=\W+(?:[a-f]*[0-9]|[a-f]{8}))${rest}{4,}${over}`
const inText = RegExp(
  `(?<![A-Za-z0-9_])(?:dsc1_(?![0-9a-f]{64}${over})[0-9a-f]+${over}(?:${rest}+${over})?|${onlyEnd})`,
  'g',
)
/** What stands in a text for a citation and isn't a whole one, each once. */
export const cutCitations = (text) => [...new Set(text.match(inText) ?? [])]
