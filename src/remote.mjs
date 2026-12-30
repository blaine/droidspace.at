import { randomBytes } from 'node:crypto'
import { fromAgent } from './transport.mjs'
import { isValidDid } from '@atproto/syntax'
import { SpaceManager } from '@atproto/lex-space'
import { namespace } from './namespace.mjs'
import { SpaceStopped } from './room.mjs'
import {
  ProfileError,
  stagePair,
  remoteFetch,
  verifyGrant,
  loginTarget,
} from './profile.mjs'

function checkOrigin(value, local = false) {
  if (typeof value === 'string' && URL.canParse(value)) {
    const url = new URL(value)
    if (
      url.origin === value &&
      (local
        ? url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
        : url.protocol === 'https:' && !url.port)
    )
      return
  }
  throw new ProfileError('Expected a trusted HTTPS origin without a path or custom port.')
}

// Only synthetic tests inject a loopback PDS and an in-process pairing broker.
export async function beginRemote(
  {
    origin,
    space,
    role,
    service,
    identifier,
    profile,
    browser = false,
    create = false,
    invited = false,
    secret = randomBytes(32).toString('hex'),
  },
  testing = {},
) {
  const local = testing.allowHttp === true
  checkOrigin(origin)
  checkOrigin(service, local)
  if (
    !(create
      ? role === 'owner' && space?.startsWith(`at:space/${identifier}/${namespace}/`)
      : ['reader', 'writer'].includes(role)) ||
    (invited && (create || identifier === space?.split('/')[1])) ||
    typeof identifier !== 'string' ||
    !isValidDid(identifier)
  )
    throw new ProfileError('Invalid pairing role or account DID.')
  if (typeof secret !== 'string' || !/^[0-9a-f]{64}$/.test(secret))
    throw new ProfileError('Invalid pairing secret.')
  const { scope } = loginTarget(space, role)
  const config = { pairOrigin: origin, target: space, role, scope }
  const stage = stagePair(profile, config, testing)
  let roster,
    creating = false
  const expires = Date.now() + 180000
  let state,
    session,
    busy = false,
    closed = false,
    committed = false
  function active() {
    if (closed || Date.now() >= expires)
      throw new ProfileError('Pairing expired or cancelled. Start again.')
  }
  function account() {
    const options = local ? { didResolver: testing.didResolver } : { fetch: remoteFetch }
    return fromAgent(session, options)
  }
  function failure(reason, message) {
    return Object.assign(new ProfileError(message), { reason })
  }
  async function readRoster() {
    active()
    const list = await account().open(space).members()
    const self = list.find((member) => member.did === identifier)
    if (
      !self?.read ||
      (role === 'writer' && !self.write) ||
      (invited && self.write !== (role === 'writer'))
    )
      throw failure('membership', 'Membership does not grant the requested role.')
    return list.sort((a, b) => a.did.localeCompare(b.did))
  }
  function members() {
    active()
    if (!roster || busy)
      throw new ProfileError('Complete browser sign-in before checking members.')
    return structuredClone(roster)
  }
  async function post(action) {
    active()
    const request = local ? testing.pairFetch : remoteFetch
    const response = await request(origin + '/pair/' + action, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        state,
        secret,
        ...(browser && action === 'register' && url.searchParams.has('request_uri')
          ? { requestUri: url.searchParams.get('request_uri') }
          : {}),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) await response.body?.cancel()
    if (!response.ok && response.status < 500 && response.status !== 429)
      throw failure('expired', 'Pairing request failed. Start again.')
    if (!response.ok) throw failure('retry', 'Try checking again.')
    active()
    return action === 'poll' ? response.json() : response.body?.cancel()
  }
  let url
  try {
    url = await stage.client.authorize(service, {
      scope,
      signal: AbortSignal.timeout(20000),
    })
    if (local ? url.origin !== service : url.protocol !== 'https:') throw Error()
    state = stage.pendingState()
    if (!state) throw Error()
    await post('register')
  } catch (error) {
    // The console lists what bb may ask for. Only for a writer, an older one lists less, and
    // servers keep that list for a while.
    if (role === 'writer' && error?.error === 'invalid_scope')
      throw failure(
        'console',
        'This console does not know the permission that bb asks for. The console has to be updated first. If it was just updated, try again later.',
      )
    throw new ProfileError('Could not start pairing. Check the PDS and console origins.')
  }
  const timer = setTimeout(cancel, Math.max(0, expires - Date.now()))
  timer.unref()
  async function discard() {
    const staged = session
    session = undefined
    if (staged && !committed) await staged.signOut().catch(() => {})
  }
  async function cancel() {
    closed = true
    clearTimeout(timer)
    if (!busy) await discard()
  }
  async function authorize() {
    let result
    try {
      result = await post('poll')
    } catch (error) {
      active()
      throw error instanceof ProfileError ? error : failure('retry', 'Try checking again.')
    }
    active()
    if (result.status === 'pending') return false
    if (
      result.status !== 'ready' ||
      typeof result.params !== 'string' ||
      result.params.length > 8192
    )
      throw Error()
    const params = new URLSearchParams(result.params)
    if (params.get('state') === state && params.has('error'))
      throw failure('declined', 'Authorization declined.')
    if (
      params.get('state') !== state ||
      ['code', 'iss', 'state'].some((k) => params.getAll(k).length !== 1)
    )
      throw Error()
    session = (await stage.client.callback(params)).session
    if (session.did !== identifier)
      throw failure('mismatch', 'The signed-in account does not match the pairing request.')
    await verifyGrant(session, config)
    active()
    return true
  }
  async function poll() {
    active()
    if (busy) throw new ProfileError('Pairing operation in progress.')
    if (roster || creating) return true
    busy = true
    try {
      if (!session && !(await authorize())) return false
      // Only an explicit missing Space on our own authority can lead to
      // creation. Outages, access failures and an existing Space cannot.
      try {
        if (create) {
          try {
            await new SpaceManager(session, space).getSpace({
              signal: AbortSignal.timeout(15000),
            })
          } catch (error) {
            if (error?.error !== 'SpaceNotFound') throw error
            creating = true
          }
        }
        if (!creating) roster = await readRoster()
      } catch (error) {
        active()
        if (error instanceof ProfileError) throw error
        // Another try gets the same answer, and the membership is not the reason.
        if (error instanceof SpaceStopped) throw failure('stopped', error.message)
        if (invited && ['SpaceNotFound', 'Forbidden', 'NotMember'].includes(error?.error))
          throw failure(
            'membership',
            'Membership unavailable. Check the account and invitation.',
          )
        throw failure('retry', 'Could not check Space access. Try again.')
      }
      active()
      return true
    } catch (error) {
      if (error?.reason === 'retry' && !closed) throw error
      await cancel()
      throw error instanceof ProfileError
        ? error
        : new ProfileError('Pairing failed. Start again.')
    } finally {
      busy = false
      if (closed) await discard()
    }
  }
  async function approve(confirmCreate = false) {
    active()
    if (busy || !session || (!roster && !creating))
      throw new ProfileError('Complete browser sign-in before approving.')
    busy = true
    let recheck = false
    try {
      if (creating !== confirmCreate) throw new ProfileError('Check the requested action.')
      try {
        if (creating) {
          const created = await account().create(space.split('/').at(-1))
          if (created !== space) throw new ProfileError('Unexpected Space.')
          const members = await readRoster()
          if (members.length !== 1 || members[0].did !== identifier || !members[0].write)
            throw failure('recheck', 'Unexpected initial membership.')
        } else if (JSON.stringify(roster) !== JSON.stringify(await readRoster()))
          throw failure('recheck', 'Membership changed. Review again.')
      } catch (error) {
        active()
        if (error instanceof ProfileError && error.reason !== 'recheck') throw error
        // Keep the in-memory grant, never the previous approval. Re-read even
        // after an ambiguous create response. Only an explicit new confirmation
        // can write, and the original expiry and cancellation still apply.
        roster = undefined
        creating = false
        recheck = true
        throw error instanceof ProfileError
          ? error
          : failure('recheck', 'Check Space access again.')
      }
      active()
      const result = await stage.persist(identifier, active)
      committed = true
      return result
    } catch (error) {
      throw error instanceof ProfileError
        ? error
        : new ProfileError('Could not approve pairing. Check access and retry.')
    } finally {
      busy = false
      if (!recheck || closed) await cancel()
    }
  }
  return { url: url.href, poll, members, needsCreation: () => creating, approve, cancel }
}
