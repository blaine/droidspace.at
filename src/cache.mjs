export const cacheKey = (did, space) => JSON.stringify([did, space])

// Verified repositories kept between reads, in memory and optionally in an
// encrypted vault. The transport asks for one only after the authority has
// approved a fresh credential, and forgets them once access is denied.
/** @param {{ ttl?: number, maxBytes?: number, vault?: ReturnType<typeof import('./vault.mjs').historyVault> }} [options] */
export function snapshotCache({
  ttl = 10 * 60000,
  maxBytes = 64 * 1024 * 1024,
  vault = undefined,
} = {}) {
  const entries = new Map()
  let generation = 0
  let timer
  const size = ({ repos }) =>
    [...repos.values()].reduce((total, { bytes }) => total + bytes, 0)
  function sweep() {
    clearTimeout(timer)
    for (const [key, entry] of entries) if (entry.until <= Date.now()) entries.delete(key)
    if (!entries.size) return
    const next = Math.min(...[...entries.values()].map((entry) => entry.until))
    timer = setTimeout(sweep, Math.max(1, next - Date.now()))
    timer.unref()
  }
  function get(key) {
    const entry = entries.get(key)
    return entry && entry.until > Date.now() ? entry : undefined
  }
  function clear() {
    generation++
    entries.clear()
    sweep()
  }
  return {
    // A read that began before clear() must not put its result back.
    generation: () => generation,
    get,
    recall: async (key, repo) => get(key)?.repos.get(repo) ?? (await vault?.load(key, repo)),
    set(key, entry, permitted, started) {
      if (started !== generation) return
      entries.delete(key)
      entries.set(key, { ...entry, until: Date.now() + ttl })
      let total = [...entries.values()].reduce((sum, item) => sum + size(item), 0)
      // Least recently used first. One project can use the whole allowance.
      for (const [other, item] of entries) {
        if (total <= maxBytes) break
        entries.delete(other)
        total -= size(item)
      }
      sweep()
      void vault?.save(key, entry.repos, permitted)
    },
    // Access was denied. Nothing kept for this account and Space remains.
    forget(key) {
      entries.delete(key)
      sweep()
      return vault?.forget(key)
    },
    clear,
    // The connections changed. Keep encrypted history only for these.
    retain(keys) {
      clear()
      return vault?.retain(keys)
    },
    get size() {
      return entries.size
    },
  }
}
