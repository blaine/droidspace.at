// What a search of the web console finds, and in which order. It knows nothing of a page, so a
// server can use the same one. It writes nothing down and keeps no question.
import {
  besideLimit,
  cutCitation,
  firstOfEach,
  fold,
  isOld,
  namesWriter,
  searchFor,
  titleOnly,
  wordHits,
  wordIndex,
  wordRows,
} from './recall.mjs'

// What is searched beside a name: the whole of a message, and what people call a Git link.
const wordsOf = (item) =>
  item.source === 'droidspace'
    ? [item.passages[0].text, item.kind === 'gitLink' ? 'Git commit' : '']
    : []

/**
 * Searches the records of one read. Make a new one if more records have come, because it reads
 * their words only once.
 * @param {any[]} items
 * @param {(did: string) => string} accountName
 */
export function finderFor(items, accountName = () => '') {
  let index
  /**
   * What a citation names. `hit` is its passage, and `fitting` are those that one which was cut
   * short can mean. `cut` says how many characters that has, and `isId` that it has the ID of a
   * record. With only `token`, it isn't here. Undefined if the text is no citation.
   */
  function citation(token) {
    const [, rest] = /^dsc1_([0-9a-z]*)/i.exec(token) ?? []
    const hits = token
      ? items.flatMap((item) =>
          item.passages
            .filter((passage) => passage.citation === token)
            .map((passage) => ({ item, passages: [passage], exact: true })),
        )
      : []
    if (hits.length > 1) return { ambiguous: true }
    if (hits.length) return { hit: hits[0] }
    if (rest === undefined) return
    if (/^dsc1_[0-9a-f]{64}$/.test(token)) {
      const item = items.findLast(({ id }) => id === token.slice(5))
      if (!item) return { token }
      const passages = item.passages.length === 1 ? item.passages : []
      return { isId: true, fitting: [{ item, passages }] }
    }
    const fits = cutCitation(token)
    const fitting = items.flatMap((item) => {
      const passages = fits ? item.passages.filter((p) => fits(p.citation)) : []
      // Nobody named an older version yet, so what it said shows only once the reader opens it.
      return passages.length ? [{ item, passages, unread: isOld(item) }] : []
    })
    fitting.sort((a, b) => a.unread - b.unread)
    return { cut: rest.length, fitting }
  }
  /**
   * `results` has the `full` matches first and then the `partial` ones. Without any, `weak` has
   * records that share a few words, but not while more are `loading`. `terms` are the question
   * and then its words. `quote` says what a citation names, if the question is one.
   */
  function search({ query, kind = '', field = '', loading = false }) {
    const asked = query.trim()
    const rule = asked ? searchFor(asked) : null
    const terms = rule ? [rule.phrase, ...rule.terms] : []
    const matches = (...parts) => !rule || rule.matches(fold(parts.join(' ')))
    // Somebody may have taken words out on purpose, so an older version has to be named.
    const named = ({ id, ref }) => [id, ref.cid, ref.rkey].some((v) => fold(v) === terms[0])
    const shown = items.filter(
      (item) => (!kind || item.kind === kind) && (!isOld(item) || named(item)),
    )
    const eligible = (p) => (field ? p.field === field : !namesWriter(p))
    let results = []
    for (const item of shown) {
      const passages = item.passages.filter(
        (p) => eligible(p) && matches(p.text, p.field, p.anchor, p.authorId),
      )
      const about = [
        item.title,
        item.kind,
        item.speaker,
        item.itemActor,
        item.id,
        ...(item.keys ?? []),
        item.ref.collection,
        item.ref.repo,
        item.ref.rkey,
        item.ref.cid,
      ]
      const known = passages.length || (!field && matches(...about))
      // A name and words may stand together, and a message has words beyond its title.
      const sharer =
        !known && !field && matches(...about, ...wordsOf(item), accountName(item.ref.repo))
      if (known || sharer)
        results.push({
          item,
          passages,
          sharer,
          title:
            !!rule && !field && titleOnly(item.passages.filter(eligible), rule.matches),
        })
    }
    // Somebody may also have cited it in their text.
    const quote = /^dsc1_/i.test(asked) ? citation(asked) : undefined
    if (quote?.hit)
      results = [quote.hit, ...results.filter((r) => r.item !== quote.hit.item)]
    // The reader chooses among them, because nothing here can tell which one was meant.
    if (quote?.fitting?.length) {
      const same = new Set(quote.fitting.map((r) => r.item))
      results = [...quote.fitting, ...results.filter((r) => !same.has(r.item))]
    }
    const full = results.length
    let weak = []
    if (rule) {
      // Only the first search reads all words, not each key press.
      index ??= wordIndex(wordRows(items.filter((item) => !isOld(item))))
      const hits = wordHits(rule, index, {
        full: new Set(results.map(({ item }) => item.id)),
        among: new Set(shown),
        ...(field && { eligible }),
      })
      const asResult = (lead) => ({ item: lead.item, passages: [lead.passage], lead })
      const leads = hits.filter((hit) => hit.near).map(asResult)
      results.push(...(full ? leads.slice(0, besideLimit) : leads))
      // While more can come, they would change under the reader's hand.
      if (!results.length && !loading) weak = firstOfEach(hits, besideLimit).map(asResult)
    }
    return { results, full, partial: results.length - full, weak, terms, quote }
  }
  return { search, citation }
}
