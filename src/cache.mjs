export const cacheKey = (did, space) => JSON.stringify([did, space])

/**
 * Several answers share what is kept, so none of them may change it.
 * @template T
 * @param {T} value Data, as deep as somebody else made it.
 * @returns {T}
 */
export function frozen(value) {
  const left = /** @type {unknown[]} */ ([value])
  while (left.length) {
    const next = left.pop()
    if (!next || typeof next !== 'object' || Object.isFrozen(next)) continue
    // Bytes can't be frozen.
    if (ArrayBuffer.isView(next)) continue
    Object.freeze(next)
    for (const child of Object.values(next)) left.push(child)
  }
  return value
}

// Verified repositories kept between reads, in memory and optionally in an
// encrypted vault. The transport asks for one only after the authority has
// approved a fresh credential, and forgets them once access is denied.
// Beside them, in memory only, what somebody made of a read, such as the form that searches
// use. That is asked for after the same checks, and only counts for the very same state.
/**
 * @param {{ ttl?: number, maxBytes?: number, idle?: number, maxForms?: number,
 *   vault?: ReturnType<typeof import('./vault.mjs').historyVault> }} [options]
 *   `idle` and `maxForms` are for what was made of reads: how long it stays without use, and
 *   how many bytes of text all of it may have.
 */
export function snapshotCache({
  ttl = 10 * 60000,
  maxBytes = 64 * 1024 * 1024,
  idle = 5 * 60000,
  maxForms = 64 * 1024 * 1024,
  vault = undefined,
} = {}) {
  const entries = new Map()
  const forms = new Map()
  let generation = 0
  let timer
  const size = ({ repos }) =>
    [...repos.values()].reduce((total, { bytes }) => total + bytes, 0)
  function drop(key) {
    entries.delete(key)
    forms.delete(key)
  }
  function sweep() {
    clearTimeout(timer)
    for (const [key, entry] of entries) if (entry.until <= Date.now()) drop(key)
    for (const [key, form] of forms) if (form.until <= Date.now()) forms.delete(key)
    if (!entries.size) return
    const all = [...entries.values(), ...forms.values()]
    const next = Math.min(...all.map(({ until }) => until))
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
    forms.clear()
    sweep()
  }
  return {
    // A read that began before clear() must not put its result back.
    generation: () => generation,
    get,
    // How large it was when it was last read, or 0 if nobody knows.
    weight: async (key) => {
      const entry = get(key)
      return entry ? size(entry) : ((await vault?.size(key)) ?? 0)
    },
    recall: async (key, repo) =>
      get(key)?.repos.get(repo) ?? (await vault?.load(key, repo)),
    set(key, entry, permitted, started) {
      if (started !== generation) return
      if (forms.get(key)?.projection !== entry.projection) forms.delete(key)
      entries.delete(key)
      entries.set(key, { ...entry, until: Date.now() + ttl })
      let total = [...entries.values()].reduce((sum, item) => sum + size(item), 0)
      // Least recently used first. One project can use the whole allowance.
      for (const [other, item] of entries) {
        if (total <= maxBytes) break
        drop(other)
        total -= size(item)
      }
      sweep()
      void vault?.save(key, entry.repos, permitted)
    },
    // What was made of the last read, if that had the state which `name` stands for.
    made(key, name) {
      const kept = forms.get(key)
      if (kept?.name !== name || kept.until <= Date.now()) return
      forms.delete(key)
      forms.set(key, { ...kept, until: Date.now() + idle })
      sweep()
      return kept.form
    },
    // Only beside the read that it was made of. Meanwhile there can be another, or none.
    keep(key, projection, { name, form, bytes }) {
      if (!projection || get(key)?.projection !== projection) return
      forms.delete(key)
      if (bytes > maxForms) return
      forms.set(key, { projection, name, form, bytes, until: Date.now() + idle })
      let total = [...forms.values()].reduce((sum, item) => sum + item.bytes, 0)
      for (const [other, item] of forms) {
        if (total <= maxForms) break
        forms.delete(other)
        total -= item.bytes
      }
      sweep()
    },
    // Access was denied. Nothing kept for this account and Space remains.
    forget(key) {
      drop(key)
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
    get forms() {
      return forms.size
    },
  }
}
