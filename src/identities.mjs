// Who an account is, by its ID or its handle. That asks servers which anybody can run,
// so no question outlives the lookup, not even one that nobody answers.
import dns from 'node:dns'
import { AtprotoHandleResolver } from '@atproto-labs/handle-resolver-node'
import { createIdentityResolver } from '@atproto-labs/identity-resolver'
import { createResolverLookup, createSafeFetch } from '@atproto-labs/fetch-node'
import { bounded } from './bounded.mjs'

const until = (signal) =>
  new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })

// Node's own resolver asks a silent name server four times, for up to 25 seconds, and
// can't be told to stop. This one asks twice, because a packet can get lost.
function connect(local) {
  const names = new dns.promises.Resolver({ timeout: 700, tries: 2 })
  const servers = dns.getServers()
  if (servers.length) names.setServers(servers)
  const fetch = createSafeFetch({
    ssrfProtection: !local,
    responseMaxSize: 2 * 1024 * 1024,
    ...(!local && { lookup: createResolverLookup(names) }),
  })
  const close = () => {
    names.cancel()
    fetch[Symbol.asyncDispose]().catch(() => {})
  }
  return { names, fetch, close }
}

/**
 * A lookup that ends after `limit` milliseconds. If only the handle can't be verified by
 * then, the answer has the account's document and `handle.invalid`. `wrap` adds checks to
 * each request. Only tests set `local`, for servers on this computer.
 * @param {{ limit: number, wrap?: (fetch: typeof globalThis.fetch) => typeof globalThis.fetch, local?: boolean }} options
 */
export function identityLookup({ limit, wrap = (fetch) => fetch, local = false }) {
  // Shared by the lookups that run at the same time. The last one closes it.
  let network
  let running = 0
  const fetch = wrap(
    bounded(async (input, init) => network.fetch(input, { ...init, redirect: 'error' })),
  )
  const handleResolver = {
    async resolve(handle, options) {
      // A server that failed says nothing about the handle, so don't remember that.
      let failure
      const resolveTxt = async (name) => {
        try {
          return (await network.names.resolveTxt(name)).map((parts) => parts.join(''))
        } catch (error) {
          if (!['ENOTFOUND', 'ENODATA'].includes(error.code)) failure = error
          return null
        }
      }
      const found = await Promise.race([
        new AtprotoHandleResolver({ fetch, resolveTxt }).resolve(handle, options),
        until(options.signal),
      ])
      if (!found && failure) throw failure
      return found
    },
  }
  const resolver = createIdentityResolver({ fetch, handleResolver })
  return async (identifier, { signal: stop, ...options } = {}) => {
    const limited = AbortSignal.timeout(limit)
    const signal = stop ? AbortSignal.any([stop, limited]) : limited
    signal.throwIfAborted()
    running++
    network ??= connect(local)
    try {
      return await resolver.resolve(identifier, { ...options, signal })
    } finally {
      running--
      if (!running) {
        network.close()
        network = undefined
      }
    }
  }
}
