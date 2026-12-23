// One temporary OAuth grant for a single authority and RPC. No profile changes.
import { randomInt } from 'node:crypto'
import {
  NodeOAuthClient,
  buildAtprotoLoopbackClientMetadata,
} from '@atproto/oauth-client-node'
import { createIdentityResolver } from '@atproto-labs/identity-resolver'
import { createHandleResolverNode } from '@atproto-labs/handle-resolver-node'
import { extractPdsUrl } from '@atproto/did'
import { remoteFetch } from './profile.mjs'

const lxm = 'com.atproto.space.notifyRepoUpdate'

function memory() {
  const map = new Map()
  return {
    async get(k) {
      return map.get(k)
    },
    async set(k, v) {
      map.set(k, v)
    },
    async del(k) {
      map.delete(k)
    },
  }
}

async function authorityUrl(owner, signal) {
  const resolver = createIdentityResolver({
    fetch: remoteFetch,
    handleResolver: createHandleResolverNode({ fetch: remoteFetch }),
  })
  const info = await resolver.resolve(owner, { signal, noCache: true })
  if (info.did !== owner) throw Error()
  const url = new URL(extractPdsUrl(info.didDoc))
  if (url.protocol !== 'https:' || url.username || url.password) throw Error()
  return url.origin
}

// testing is supplied only by the in-process disposable PDS test.
export async function beginRepair(preview, signal, testing = undefined) {
  if (preview.state !== 'missing') throw Error()
  const { owner, repo, space, repoRev, data } = preview
  const aud = owner + '#atproto_pds'
  const scope = 'atproto rpc:' + lxm + '?aud=' + aud.replace('#', '%23')
  const redirect = 'http://127.0.0.1:' + randomInt(49152, 65536) + '/droidspace-repair'
  const client = new NodeOAuthClient({
    ...(testing?.oauth ?? { fetch: remoteFetch }),
    clientMetadata: buildAtprotoLoopbackClientMetadata({
      scope,
      redirect_uris: [redirect],
    }),
    sessionStore: memory(),
    stateStore: memory(),
    requestLock: (_, fn) => fn(),
  })
  const url = await client.authorize(repo, { scope, signal })
  if (!testing && url.protocol !== 'https:') throw Error()
  let used = false
  return {
    url: url.href,
    async finish(callback, registration, active, signal) {
      if (used) throw Error()
      used = true
      const returned = new URL(callback)
      if (
        returned.origin + returned.pathname !== redirect ||
        returned.username ||
        returned.password ||
        returned.hash
      )
        throw Error()
      const params = returned.searchParams
      for (const key of ['code', 'state', 'iss'])
        if (!params.get(key) || params.getAll(key).length !== 1) throw Error()
      const { session } = await client.callback(params)
      try {
        if (session.did !== repo) return 'wrong-account'
        const origin = await (testing?.resolve ?? authorityUrl)(owner, signal)
        const r = await session.fetchHandler(
          '/xrpc/com.atproto.server.getServiceAuth?' + new URLSearchParams({ aud, lxm }),
          { method: 'GET', redirect: 'error', signal },
        )
        if (!r.ok) return 'denied'
        const { token } = await r.json()
        if (typeof token !== 'string' || !token) throw Error()
        const now = await registration(signal)
        if (now.state !== 'missing') return now.state
        if (JSON.stringify(now) !== JSON.stringify(preview) || !active()) return 'changed'
        signal.throwIfAborted()
        // A lost response is ambiguous. Always check the list before any further action.
        let accepted = false
        try {
          const response = await (testing?.send ?? remoteFetch)(
            new URL('/xrpc/' + lxm, origin),
            {
              method: 'POST',
              redirect: 'error',
              signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
              headers: {
                authorization: 'Bearer ' + token,
                'content-type': 'application/json',
              },
              body: JSON.stringify({ space, repo, repoRev, data }),
            },
          )
          accepted = response.ok
          await response.body?.cancel()
        } catch {}
        try {
          if ((await registration(signal)).state === 'listed') return 'verified'
        } catch {}
        return accepted ? 'pending' : 'unconfirmed'
      } finally {
        await session.signOut().catch(() => {})
      }
    },
  }
}
