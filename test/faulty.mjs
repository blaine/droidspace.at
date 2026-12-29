// Requests that fail, or whose answer gets lost, at exactly the place that a test chooses.
export const lost = () => Error('The answer got lost')
/**
 * What an account asks other servers can fail, and what it writes to its own as well.
 * `ways.asks` gets each address, and `ways.writes` what is written: a collection, or `access`
 * for a change of the members. It can send the write before it fails.
 */
export function faulty(ways) {
  const fetch = async (input, init) => {
    await ways.asks?.(String(input?.url ?? input))
    return globalThis.fetch(input, init)
  }
  const wrap = (agent) => ({
    get did() {
      return agent.did
    },
    fetchHandler(path, init) {
      const send = () => agent.fetchHandler(path, init)
      const { collection } = /putRecord/.test(path) ? JSON.parse(init.body) : {}
      const what = /(put|remove)Members/.test(path) ? 'access' : collection
      return what && ways.writes ? ways.writes(what, send) : send()
    },
  })
  return { fetch, wrap }
}
/** Loses these writes, one after the other: `before` they are sent, or `after`. */
export function losing(ways, ...plan) {
  const seen = []
  ways.writes = async (what, send) => {
    seen.push(what)
    const next = plan[0]?.[0] === what ? plan.shift()[1] : undefined
    if (next === 'before') throw lost()
    const answer = await send()
    if (next === 'after') throw lost()
    return answer
  }
  return seen
}
