import { publicOrigin } from './oauth.mjs'
import { createHash, timingSafeEqual } from 'node:crypto'
import { pairMetadata } from '../src/pair-metadata.mjs'

const prefix = '/pair/client/'
const ttl = 180000
const limit = 128

function credentials(data) {
  if (
    !data ||
    Object.keys(data).length !== 2 ||
    typeof data.state !== 'string' ||
    !/^[a-zA-Z0-9_-]{22,128}$/.test(data.state) ||
    typeof data.secret !== 'string' ||
    !/^[0-9a-f]{64}$/.test(data.secret)
  )
    throw Error('Invalid pairing credentials')
  return createHash('sha256').update(data.secret).digest()
}

// Single-process rendezvous. OAuth state correlates a callback. Only possession
// of the separate pairing secret permits retrieval. The remote client
// validates the issuer and exchanges the code with its own PKCE and DPoP keys.
export function createPairing({ origin, clock = Date.now, allowHttp = false }) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://'))
    throw Error('Expected a canonical HTTPS console origin')
  const slots = new Map()
  function metadata(url) {
    if (url.origin !== origin || !url.pathname.startsWith(prefix) || url.href.length > 6000)
      return null
    try {
      const id = url.pathname.slice(prefix.length, -5)
      const [space, role] = JSON.parse(Buffer.from(id, 'base64url').toString())
      const result = pairMetadata(origin, space, role)
      return result.client_id === url.href ? result : null
    } catch {
      return null
    }
  }
  function sweep() {
    const now = clock()
    for (const [state, entry] of slots) {
      if (entry.until <= now) {
        clearTimeout(entry.timer)
        slots.delete(state)
      }
    }
    return now
  }
  function register(data, issuer) {
    const verifier = credentials(data)
    const now = sweep()
    const { state } = data
    if (slots.has(state) || slots.size >= limit) throw Error('Pairing unavailable')
    const timer = setTimeout(() => slots.delete(state), ttl).unref()
    slots.set(state, { verifier, issuer, until: now + ttl, timer })
  }
  function poll(data) {
    const verifier = credentials(data)
    sweep()
    const entry = slots.get(data.state)
    if (!entry?.verifier || !timingSafeEqual(verifier, entry.verifier))
      throw Error('Pairing unavailable')
    if (!entry.params) return { status: 'pending' }
    const params = entry.params
    // Keep a tombstone until expiry to prevent replay by re-registering.
    delete entry.verifier
    delete entry.params
    return { status: 'ready', params }
  }
  function callback(params) {
    sweep()
    if (!(params instanceof URLSearchParams)) return false
    const state = params.get('state')
    const entry = slots.get(state)
    if (!entry?.verifier || entry.params) return false
    const fields = ['state', 'iss', 'code', 'error', 'error_description', 'error_uri']
    for (const [key, value] of params) {
      if (
        !fields.includes(key) ||
        params.getAll(key).length !== 1 ||
        !value ||
        value.length > 2048
      )
        return false
    }
    const iss = params.get('iss')
    if (!URL.canParse(iss)) return false
    const url = new URL(iss)
    if (
      url.origin !== iss ||
      (entry.issuer && entry.issuer !== iss) ||
      (!publicOrigin(iss) &&
        !(
          allowHttp === true &&
          url.protocol === 'http:' &&
          ['127.0.0.1', 'localhost'].includes(url.hostname)
        ))
    )
      return false
    const result = new URLSearchParams({ state, iss })
    if (params.has('error')) {
      if (params.has('code') || !/^[a-z_]{1,80}$/.test(params.get('error'))) return false
      result.set('error', params.get('error'))
    } else {
      const code = params.get('code')
      if (!code || !/^[!-~]+$/.test(code) || params.size !== 3) return false
      result.set('code', code)
    }
    entry.params = result.toString()
    return true
  }
  return { metadata, register, poll, callback }
}
