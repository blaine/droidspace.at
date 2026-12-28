// Names for people who review a list of DIDs, as the console shows them. The caller
// supplies the lookup, which must check a handle from both sides. A name that can't
// be verified now is left out. An approval never depends on one.
const most = 64

export async function names(resolve, dids) {
  if (!resolve) return {}
  const found = await Promise.all(
    [...new Set(dids)].slice(0, most).map(async (did) => {
      try {
        const identity = await resolve(did)
        if (identity.did === did && identity.handle !== 'handle.invalid')
          return [did, '@' + identity.handle]
      } catch {}
    }),
  )
  return Object.fromEntries(found.filter(Boolean))
}
// The accounts that shared something in an answer, each once.
export function sharers(answer) {
  const found = new Set()
  const visit = (value) => {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value))
      if (key === 'sharedBy' && typeof child === 'string') found.add(child)
      else visit(child)
  }
  visit(answer)
  return [...found]
}
// For a preview, beside its DIDs and outside its approval.
export async function named(resolve, dids) {
  const found = await names(resolve, dids)
  return Object.keys(found).length ? { names: found } : {}
}
