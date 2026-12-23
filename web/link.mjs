import { createHash, randomBytes } from 'node:crypto'
import { pairMetadata } from '../src/pair-metadata.mjs'
import { createPairing } from './pair.mjs'

const fresh = () => randomBytes(32).toString('hex')
export function links(origin, clock, verifyService) {
  const broker = createPairing({ origin, clock })
  const claims = new Map()
  const pending = new Map()
  const transfers = new Map()
  const hostPattern = /^(?:local-bb|[a-z0-9-]{1,63}\.getbb\.app)$/
  const hex = /^[0-9a-f]{64}$/
  function take(map, key) {
    const item = map.get(key)
    map.delete(key)
    if (
      !item ||
      item.until <= clock() ||
      item.session.until <= clock() ||
      item.session.closed
    )
      throw Error()
    return item
  }
  function sweep() {
    for (const map of [claims, pending, transfers])
      for (const [key, r] of map)
        if (r.until <= clock() || r.session.closed) map.delete(key)
  }
  async function finish({ session, config, until, code, host, challenge, endpoints }) {
    await verifyService(config.identifier, config.service)
    if (
      session.closed ||
      (!host && session.link !== code) ||
      session.until <= clock() ||
      until <= clock() ||
      pending.size >= 128
    )
      throw Error()
    const secret = fresh()
    pending.set(secret, { session, config, challenge, endpoints, until: clock() + 180000 })
    return { ...config, secret }
  }
  return {
    metadata: broker.metadata,
    callback: broker.callback,
    sweep,
    // A direct bb login has no console session or transferable Space grant.
    // Reserve one callback registration, pinned to the discovered issuer.
    start(issuer) {
      sweep()
      if (!issuer || pending.size >= 128) throw Error()
      const secret = fresh()
      const until = clock() + 180000
      pending.set(secret, { session: { until }, endpoints: { issuer }, until })
      return secret
    },
    issue(session, plan, service = session.service, endpoints = session) {
      sweep()
      if (session.link) claims.delete(session.link)
      if (!plan || plan.connection.identifier !== session.principal) return
      const code = (session.link = fresh())
      const { space, identifier, profile } = plan.connection
      claims.set(code, {
        session,
        until: clock() + 180000,
        endpoints: {
          issuer: endpoints.issuer,
          authorizeEndpoint: endpoints.authorizeEndpoint,
        },
        config: {
          service,
          role: plan.access,
          space,
          identifier,
          profile,
          ...((plan.invited || session.invited) && { invited: true }),
        },
      })
      return origin + '/#bb=' + code
    },
    // Move the single-use claim to a key the originating tab can redeem later.
    // Never accept the setup link from a different dashboard session.
    transfer(session, code, challenge, host) {
      sweep()
      const claim = claims.get(code)
      if (
        !claim ||
        claim.session !== session ||
        session.link !== code ||
        !hex.test(challenge) ||
        !hostPattern.test(host) ||
        transfers.has(challenge) ||
        transfers.size >= 128
      )
        throw Error()
      claims.delete(code)
      session.launch = { challenge, until: claim.until }
      transfers.set(challenge, { ...claim, host, code, challenge })
    },
    async collect(proof) {
      const [host, nonce, ...extra] = proof.split(':')
      if (extra.length || !hex.test(nonce) || !hostPattern.test(host)) throw Error()
      const key = createHash('sha256').update(proof).digest('hex')
      sweep()
      if (!transfers.has(key)) return { waiting: true }
      const item = take(transfers, key)
      if (item.host !== host) throw Error()
      // A dashboard refresh may issue a new private link. It cannot change
      // the selected identity or destination of a confirmed transfer.
      return finish(item)
    },
    async claim(code) {
      sweep()
      if (pending.size >= 128) throw Error()
      return finish({ ...take(claims, code), code })
    },

    // The browser can only resume its own confirmed request. Construct
    // the destination from the dashboard's verified issuer and endpoint.
    continueLogin(session, challenge) {
      const launch = session.launch
      if (
        !launch ||
        launch.challenge !== challenge ||
        session.closed ||
        Math.min(launch.until, session.until) <= clock()
      )
        return { expired: true }
      if (!launch.url) return { waiting: true }
      delete session.launch
      return { url: launch.url }
    },
    register(data, requestUri) {
      const { session, config, challenge, endpoints } = take(pending, data.secret)
      broker.register(data, endpoints.issuer)
      if (
        challenge &&
        session.launch?.challenge === challenge &&
        endpoints.authorizeEndpoint &&
        typeof requestUri === 'string' &&
        /^urn:ietf:params:oauth:request_uri:[!-~]{1,1024}$/.test(requestUri)
      ) {
        const url = new URL(endpoints.authorizeEndpoint)
        if (
          url.origin !== endpoints.issuer ||
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          url.search ||
          url.hash
        )
          return {}
        url.searchParams.set(
          'client_id',
          pairMetadata(origin, config.space, config.role).client_id,
        )
        url.searchParams.set('request_uri', requestUri)
        session.launch.url = url.href
      }
      return {}
    },
    poll: broker.poll,
  }
}
