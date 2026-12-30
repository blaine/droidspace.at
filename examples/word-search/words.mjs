// What the service has in memory: the documents of one Space, by their words. It knows nothing
// of the network, and imports nothing from Droidspace.
const day = 24 * 60 * 60_000

export const wordsOf = (text) =>
  new Set(
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [],
  )
const placeOf = ({ repo, collection, rkey }) => JSON.stringify([repo, collection, rkey])

export function wordIndex({ now = Date.now, keep = day } = {}) {
  // Each document with its words, and when a list last had it.
  let rows = new Map()
  // When the last list was made. Undefined if there is none that may be used.
  let listed
  const fresh = (time) => time !== undefined && now() - time <= keep
  // Nothing is answered from a copy that is older than that, and nothing of it stays.
  function expire() {
    if (!fresh(listed)) listed = undefined
    for (const [place, { seen }] of rows)
      if (listed === undefined || !fresh(seen)) rows.delete(place)
  }
  return {
    /**
     * Takes a list of `droidspace documents` that was asked for at `at`. What isn't on it is
     * gone, unless the read couldn't see its writer or its kind.
     */
    take({ documents, incomplete: { writers = [], kinds = [] } = {} }, at = now()) {
      const silent = new Set(writers.map(({ repo }) => repo))
      const unread = new Set(kinds.map((kind) => kind.toLowerCase()))
      const next = new Map()
      for (const doc of documents) {
        // Always from the text of this list. The owner can change what of a record is shown,
        // and then its CID stays the same.
        const { repo, collection, rkey, cid, title = '', text } = doc
        const words = wordsOf(title + ' ' + text)
        next.set(placeOf(doc), { hit: { repo, collection, rkey, cid }, words, seen: at })
      }
      for (const [place, row] of rows) {
        const { repo, collection } = row.hit
        if (next.has(place)) continue
        if (silent.has(repo) || unread.has(collection.toLowerCase())) next.set(place, row)
      }
      rows = next
      listed = at
      expire()
    },
    /** The account can't read the Space any more, or the Space is gone. */
    forget() {
      rows = new Map()
      listed = undefined
    },
    /** Undefined without a list that is fresh enough. */
    find(query, limit) {
      expire()
      if (listed === undefined) return
      const asked = [...wordsOf(query)]
      const all = [...rows.values()]
      // A word that few records have says more than one that is everywhere.
      const weights = asked.map((word) => {
        const count = all.filter(({ words }) => words.has(word)).length
        return count ? Math.log(1 + all.length / count) : 0
      })
      const hits = all
        .map(({ hit, words }) => ({
          hit,
          score: asked.reduce((sum, w, i) => sum + (words.has(w) ? weights[i] : 0), 0),
        }))
        .filter(({ score }) => score)
        .sort((a, b) => b.score - a.score || (placeOf(a.hit) < placeOf(b.hit) ? -1 : 1))
      return {
        hits: hits.slice(0, limit).map(({ hit }) => hit),
        upTo: new Date(listed).toISOString(),
      }
    },
    get size() {
      return rows.size
    },
  }
}
