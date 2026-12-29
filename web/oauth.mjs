import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { bounded } from '../src/bounded.mjs'
import { identityLookup } from '../src/identities.mjs'
import {
  keepingScope,
  loginTarget,
  profileTarget,
  targetSpace,
  verifyGrant,
} from '../src/profile.mjs'
import { isAgreementRole } from './agreement.mjs'
import { isIP } from 'node:net'
import { isValidHandle, isValidDid } from '@atproto/syntax'
import { createSafeFetch, createUnicastLookup } from '@atproto-labs/fetch-node'

export function publicOrigin(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return false
  const { origin, protocol, hostname, port } = new URL(value)
  return (
    origin === value &&
    protocol === 'https:' &&
    !port &&
    !isIP(hostname) &&
    isValidHandle(hostname) &&
    !/\.(local|localhost|internal|alt|invalid|test|example|onion|home|lan|arpa)$/.test(
      hostname,
    )
  )
}

export function identityService(identity, expected) {
  const { did, didDoc, handle } = identity
  if (
    !isValidDid(did) ||
    (didDoc.id !== undefined && didDoc.id !== did) ||
    (expected.startsWith('did:')
      ? did !== expected
      : handle !== expected || handle === 'handle.invalid')
  )
    throw Error('Identity mismatch')
  const entries = didDoc.service.filter(
    (x) => x.id === '#atproto_pds' || x.id === did + '#atproto_pds',
  )
  const [entry] = entries
  if (
    entries.length !== 1 ||
    entry.type !== 'AtprotoPersonalDataServer' ||
    typeof entry.serviceEndpoint !== 'string'
  )
    throw Error('Invalid PDS')
  const service = entry.serviceEndpoint.replace(/\/$/, '')
  if (!publicOrigin(service)) throw Error('Invalid PDS origin')
  return service
}

// Browser redirects bypass the server's protected dispatcher. Require the
// authorization endpoint to share the issuer's origin and check DNS again.
async function verifyPublic(service) {
  if (!publicOrigin(service)) throw Error('Invalid public server')
  await new Promise((resolve, reject) =>
    createUnicastLookup()(new URL(service).hostname, { all: true, family: 0 }, (error) =>
      error ? reject(error) : resolve(),
    ),
  )
}

export function checkEndpoints(metadata, issuer) {
  if (!publicOrigin(issuer) || metadata.issuer !== issuer) throw Error('Invalid issuer')
  for (const [key, value] of Object.entries(metadata)) {
    if (!key.endsWith('_endpoint') || value == null) continue
    const url = new URL(value)
    if (
      url.origin !== issuer ||
      url.username ||
      url.password ||
      url.hash ||
      !value.startsWith(issuer + '/')
    )
      throw Error('Invalid OAuth endpoint')
  }
}

const prefix = '/oauth/client/'
const lifetime = 180000

// What a person does with the console beside their agreement, which asks for its own
// permission and nothing else.
// Only request reading reserved records. The PDS may return the entire
// repository in a single pull, including conversations. Run on a trusted host.
function browsing(target, role) {
  const [base, query] = loginTarget(target, role).scope.split('?')
  const params = new URLSearchParams(query)
  params.delete('collection')
  params.delete('action')
  params.append('action', 'read')
  params.append('collection', 'com.atproto.space.policy')
  params.append('collection', 'com.atproto.memberspace.member')
  return base + '?' + params
}
// Servers keep what an address answered for a while, and refuse a permission that isn't in it.
// So the owner's second permission came with a new address. The old one answers as before.
const second = 2
function clientMetadata(origin, target, role, version) {
  if (typeof target !== 'string' || target.length > 1024) throw Error('Invalid project')
  const directory = role === 'directory' && target === 'self'
  const keeping = role === 'owner' && version === second ? keepingScope(target) : ''
  const parts = [target, role, ...(keeping ? [second] : [])]
  const id = Buffer.from(JSON.stringify(parts)).toString('base64url')
  return {
    client_id: origin + prefix + id + '.json',
    client_name: 'Droidspace',
    client_uri: origin + '/',
    redirect_uris: [origin + '/oauth/callback'],
    application_type: 'web',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    dpop_bound_access_tokens: true,
    scope: directory
      ? 'atproto'
      : isAgreementRole(role)
        ? profileTarget(target, role).scope
        : browsing(target, role) + keeping,
  }
}

function memory(map) {
  return {
    async set(k, v) {
      map.set(k, v)
    },
    async get(k) {
      return map.get(k)
    },
    async del(k) {
      map.delete(k)
    },
  }
}

export function createOAuth(origin, testing = {}) {
  const base = new URL(origin)
  if (base.origin !== origin || base.protocol !== 'https:')
    throw Error('Expected a canonical HTTPS console origin')
  // Only tests inject a loopback PLC directory. Never derive testing from a request.
  const local = testing.allowHttp === true
  if (
    local &&
    !['localhost', '127.0.0.1'].includes(new URL(testing.plcDirectoryUrl).hostname)
  )
    throw Error('Expected local test directory')
  const safe = createSafeFetch({ ssrfProtection: !local, responseMaxSize: 2 * 1024 * 1024 })
  const guard = (fetch) => async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (!local && (!publicOrigin(url.origin) || url.username || url.password || url.hash))
      throw Error('Invalid discovery URL')
    const response = await fetch(input, { ...init, redirect: 'error' })
    if (!local && response.ok && url.pathname === '/.well-known/oauth-authorization-server')
      checkEndpoints(await response.clone().json(), url.origin)
    return response
  }
  const guarded = guard(bounded(safe))
  const resolve = identityLookup({ limit: 3500, wrap: guard, local })
  function metadata(url) {
    if (url.origin !== origin || !url.pathname.startsWith(prefix) || url.href.length > 6000)
      return null
    try {
      const id = url.pathname.slice(prefix.length, -5)
      const [target, role, version] = JSON.parse(Buffer.from(id, 'base64url').toString())
      const result = clientMetadata(origin, target, role, version)
      return url.href === result.client_id ? result : null
    } catch {
      return null
    }
  }

  async function begin({ service, target, role, did }, discoverOnly = false) {
    const pds = new URL(service)
    const loopback =
      testing.allowHttp === true &&
      pds.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(pds.hostname)
    if (
      (local && !loopback) ||
      pds.origin !== service ||
      (!loopback && !publicOrigin(service))
    )
      throw Error('Expected a trusted HTTPS PDS origin')
    const info = clientMetadata(origin, target, role, second)
    const state = new Map()
    const sessions = new Map()
    let lock = Promise.resolve()
    let subject = did
    let issuer
    const sessionStore = memory(sessions)
    // Enforce the same resource and subject on refresh as at callback.
    sessionStore.set = async (key, value) => {
      const { sub, aud, iss } = value.tokenSet
      if (
        key !== sub ||
        (subject && subject !== sub) ||
        iss !== issuer ||
        (aud !== service && aud !== service + '/')
      )
        throw Error('Unexpected OAuth grant')
      subject = sub
      sessions.set(key, value)
    }
    const client = new NodeOAuthClient({
      ...testing,
      fetch: guarded,
      requestLock(_, fn) {
        const result = lock.then(fn)
        lock = result.then(
          () => {},
          () => {},
        )
        return result
      },
      clientMetadata: info,
      stateStore: memory(state),
      sessionStore,
    })
    if (discoverOnly) {
      const { metadata } = await client.oauthResolver.resolve(service, {
        signal: AbortSignal.timeout(10000),
      })
      checkEndpoints(metadata, metadata.issuer)
      await verifyPublic(metadata.issuer)
      return { issuer: metadata.issuer, authorizeEndpoint: metadata.authorization_endpoint }
    }
    const url = await client.authorize(service, {
      scope: info.scope,
      signal: AbortSignal.timeout(20000),
    })
    issuer = state.values().next().value?.iss
    if (
      url.origin !== issuer ||
      url.username ||
      url.password ||
      url.hash ||
      (local ? issuer !== service : !publicOrigin(issuer))
    )
      throw Error('Invalid OAuth authorization endpoint')
    if (!local) await verifyPublic(issuer)
    const deadline = Date.now() + lifetime
    let used = false
    async function finish(params) {
      if (
        used ||
        Date.now() >= deadline ||
        ['code', 'iss', 'error'].some((k) => params.getAll(k).length > 1) ||
        params.getAll('state').length !== 1 ||
        params.get('iss') !== issuer ||
        !state.has(params.get('state'))
      )
        throw Error('Invalid or expired authorization')
      used = true
      let agent
      async function close() {
        if (!sessions.size) return
        try {
          await agent?.signOut()
        } finally {
          sessions.clear()
        }
      }
      try {
        agent = (await client.callback(params)).session
        await verifyGrant(agent, { target, role }, info.scope)
        if (Date.now() >= deadline) throw Error('Expired authorization')
        return {
          agent,
          issuer: local ? undefined : issuer,
          authorizeEndpoint: local ? undefined : url.origin + url.pathname,
          role,
          space: role === 'directory' ? null : targetSpace({ target, role }, agent.did),
          identifier: agent.did,
          scope: info.scope,
          close,
        }
      } catch (error) {
        await close().catch(() => {})
        throw error
      } finally {
        state.clear()
      }
    }
    return { url: url.href, finish }
  }
  return {
    metadata,
    begin,
    discover: (service) => begin({ service, role: 'directory', target: 'self' }, true),
    resolve,
    verifyPublic: local ? undefined : verifyPublic,
    close: async () => safe[Symbol.asyncDispose](),
  }
}
