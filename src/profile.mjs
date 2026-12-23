// Native OAuth client. A profile binds one account and one project; no client secret.
import { createServer } from 'node:http'
import { once, addAbortListener } from 'node:events'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  lstatSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { createSafeFetch } from '@atproto-labs/fetch-node'
import { bounded } from './bounded.mjs'
import { pairMetadata } from './pair-metadata.mjs'
import lockfile from 'proper-lockfile'
import {
  NodeOAuthClient,
  buildAtprotoLoopbackClientMetadata,
} from '@atproto/oauth-client-node'
import { SpaceRef, isValidRecordKey } from '@atproto/syntax'
import { collectionsForType, namespace, legacyNamespace, supported } from './namespace.mjs'

// Only fixed, non-sensitive messages from this module may reach CLI output.
export class ProfileError extends Error {}

const existing = 'Profile already exists. Select a new name or log out first.'

export function loginTarget(target, role) {
  if (!['owner', 'reader', 'writer'].includes(role)) throw new ProfileError('Invalid role')
  const owner = role === 'owner'
  let ref
  if (!owner || (typeof target === 'string' && target.startsWith('at:space/'))) {
    try {
      ref = SpaceRef.parse(target)
    } catch {
      throw new ProfileError('Invalid project Space reference.')
    }
  }
  if (
    ref ? !supported(ref.spaceType) || ref.toString() !== target : !isValidRecordKey(target)
  )
    throw new ProfileError('Invalid project name or Space reference')
  const type = ref?.spaceType ?? namespace
  const params = new URLSearchParams({
    authority: owner ? 'self' : ref.spaceDid,
    skey: ref?.skey ?? target,
  })
  for (const collection of collectionsForType(type)) params.append('collection', collection)
  params.append('action', 'read')
  if (role !== 'reader') params.append('action', 'create')
  if (owner) for (const op of ['create', 'update']) params.append('manage', op)
  return { target, role, scope: 'atproto space:' + type + '?' + params }
}

export function profileFile(profile) {
  if (typeof process.getuid !== 'function')
    throw new ProfileError('OAuth profiles require a POSIX host.')
  if (typeof profile !== 'string' || !/^[a-zA-Z0-9_-]{1,48}$/.test(profile))
    throw new ProfileError('Invalid profile name')
  const dir = join(homedir(), '.droidspace', 'profiles')
  for (const path of [join(homedir(), '.droidspace'), dir]) {
    mkdirSync(path, { mode: 0o700, recursive: true })
    const s = lstatSync(path)
    if (!s.isDirectory() || s.mode & 0o077 || s.uid !== process.getuid())
      throw new ProfileError('Use an owner-only profile directory with mode 0700.')
  }
  return join(dir, profile + '.json')
}

function read(file) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.mode & 0o077 || stat.uid !== process.getuid())
    throw new ProfileError('Use a private, owner-only profile file with mode 0600.')
  return JSON.parse(readFileSync(file, 'utf8'))
}
function save(file, data) {
  const tmp = file + '.' + randomUUID()
  writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
  try {
    renameSync(tmp, file)
  } catch (error) {
    unlinkSync(tmp)
    throw error
  }
}

// Old owner profiles stored a bare key alongside the canonical Space URI.
// Preserve that grant only when the saved URI matches the owner and key.
function loginSelector(config) {
  if (
    config.role === 'owner' &&
    config.did &&
    config.space &&
    isValidRecordKey(config.target) &&
    config.space === new SpaceRef(config.did, legacyNamespace, config.target).toString()
  )
    return config.space
  return config.target
}
export function targetSpace(config, did) {
  if (config.role !== 'owner') return config.target
  const target = loginSelector(config)
  if (isValidRecordKey(target)) return new SpaceRef(did, namespace, target).toString()
  const ref = SpaceRef.parse(target)
  if (!supported(ref.spaceType) || ref.spaceDid !== did || ref.toString() !== target)
    throw new ProfileError('Unexpected Space owner or project type.')
  return target
}

export async function verifyGrant(
  agent,
  config,
  requestedScope = loginTarget(loginSelector(config), config.role).scope,
) {
  const { scope } = await agent.getTokenInfo(false)
  // The PDS expands "self" and can reorder or re-encode query parameters.
  const prefix = requestedScope.match(/(?:^| )(space:[^ ?]+\?)/)?.[1]
  function normalized(permission) {
    if (!prefix || !permission.startsWith(prefix)) return permission
    const params = new URLSearchParams(permission.slice(prefix.length))
    const pairs = [...params].map(([key, value]) => [
      key,
      key === 'authority' && value === 'self' ? agent.did : value,
    ])
    return JSON.stringify(pairs.sort())
  }
  const granted = new Set(scope?.split(' ').map(normalized))
  const required = new Set(requestedScope.split(' ').map(normalized))
  if (
    granted.size !== required.size ||
    ![...required].every((permission) => granted.has(permission))
  )
    throw new ProfileError(
      'Missing OAuth permission for this project and role. Sign in with a new profile and approve the requested project permissions.',
    )
}

async function withLock(file, fn) {
  const release = await lockfile.lock(file, {
    realpath: false,
    retries: { retries: 12, minTimeout: 80, maxTimeout: 600 },
  })
  try {
    return await fn()
  } finally {
    await release()
  }
}

// Reuse the guarded dispatcher across OAuth refreshes and pairing requests.
let guarded
export function remoteFetch(url, init) {
  guarded ??= bounded(createSafeFetch({ responseMaxSize: 32 * 1024 * 1024 }))
  return guarded(url, { ...init, redirect: 'error' })
}

export function oauthClient(
  config,
  sessionStore,
  requestLock,
  testing = {},
  state = new Map(),
) {
  const { scope } = loginTarget(loginSelector(config), config.role)
  return new NodeOAuthClient({
    ...testing,
    requestLock,
    sessionStore,
    // Local sign-in may use a private PDS, so only the document limits apply.
    fetch:
      config.pairOrigin && !testing.allowHttp
        ? remoteFetch
        : bounded(testing.fetch ?? globalThis.fetch),
    clientMetadata: config.pairOrigin
      ? pairMetadata(config.pairOrigin, config.target, config.role)
      : buildAtprotoLoopbackClientMetadata({
          scope,
          redirect_uris: [config.redirect],
        }),
    stateStore: {
      async set(k, v) {
        state.set(k, v)
      },
      async get(k) {
        return state.get(k)
      },
      async del(k) {
        state.delete(k)
      },
    },
  })
}

function clientFor(file, config, initial = false, testing, alreadyLocked = false) {
  const state = new Map()
  const { id } = config
  let pending
  const current = () => {
    const data = read(file)
    if (id !== data.id) throw new ProfileError('Profile replaced')
    return data
  }
  const client = oauthClient(
    config,
    {
      async get(did) {
        if (initial) return pending?.did === did ? pending.session : undefined
        const data = current()
        return data.did === did ? data.session : undefined
      },
      async set(did, session) {
        if (initial) pending = { did, session }
        else {
          const data = current()
          if (data.did !== did) throw new ProfileError('Account changed')
          save(file, { ...data, session })
        }
      },
      async del(did) {
        if (initial) pending = undefined
        else if (current().did === did) unlinkSync(file)
      },
    },
    (_, fn) => (alreadyLocked ? fn() : withLock(file, fn)),
    testing,
    state,
  )
  return {
    client,
    pendingState: () => state.keys().next().value,
    hasState: (key) => state.has(key),
    // Called under the same lock as refresh and logout.
    commit(did) {
      if (!initial || pending?.did !== did) throw new ProfileError('Invalid sign-in.')
      if (existsSync(file)) throw new ProfileError(existing)
      const space = targetSpace(config, did)
      const data = { ...config, space, ...pending }
      save(file, data)
      initial = false
      pending = undefined
      return { identifier: did, space }
    },
  }
}

// Remote pairing stages the OAuth session in memory. Only local approval
// invokes commit, with the expiry and cancellation check inside the file lock.
export function stagePair(profile, config, testing) {
  const file = profileFile(profile)
  if (existsSync(file)) throw new ProfileError(existing)
  const { client, commit, pendingState } = clientFor(
    file,
    { ...config, id: randomUUID() },
    true,
    testing,
  )
  return {
    client,
    pendingState,
    persist(did, checkActive) {
      return withLock(file, () => {
        checkActive()
        return { profile, ...commit(did) }
      })
    },
  }
}

export async function restore(profile, testing) {
  const file = profileFile(profile)
  const data = read(file)
  if (data.space !== targetSpace(data, data.did))
    throw new ProfileError(
      'Profile Space does not match OAuth target. Sign in again with a new profile.',
    )
  const { client } = clientFor(file, data, false, testing)
  const agent = await client.restore(data.did)
  if (agent.did !== data.did) throw new ProfileError('Unexpected account')
  await verifyGrant(agent, data)
  return { agent, role: data.role, space: data.space, identifier: data.did, profile }
}

// The console a profile was paired through. Undefined for a sign-in without one.
export function pairedConsole(profile) {
  try {
    const { pairOrigin } = read(profileFile(profile))
    const url = new URL(pairOrigin)
    return url.protocol === 'https:' && url.origin === pairOrigin ? pairOrigin : undefined
  } catch {}
}

export async function logout(profile, testing) {
  const file = profileFile(profile)
  const data = read(file)
  await withLock(file, async () => {
    if (read(file).id !== data.id) throw new ProfileError('Profile replaced')
    const { client } = clientFor(file, data, false, testing, true)
    try {
      await client.revoke(data.did)
    } finally {
      if (existsSync(file) && read(file).id === data.id) unlinkSync(file)
    }
  })
}

// testing is supplied only by the in-process loopback harness. It cannot
// be selected by profile content, environment variables or CLI arguments.
export async function login({ profile, target, role, service }, show, testing) {
  if (!URL.canParse(service)) throw new ProfileError('Use the HTTPS origin of your PDS')
  const url = new URL(service)
  if (
    url.origin !== service ||
    (url.protocol !== 'https:' &&
      !(testing?.allowHttp && ['127.0.0.1', 'localhost'].includes(url.hostname)))
  )
    throw new ProfileError('Use the HTTPS origin of your PDS')
  const file = profileFile(profile)
  if (existsSync(file)) throw new ProfileError(existing)
  const { scope } = loginTarget(target, role)
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = '127.0.0.1:' + server.address().port
  const redirect = 'http://' + host + '/callback'
  let deadlineListener
  let active = true
  try {
    const config = { target, role, redirect, id: randomUUID() }
    const { client, commit, hasState } = clientFor(file, config, true, testing)
    const auth = await client.authorize(service, {
      scope,
      signal: AbortSignal.timeout(20000),
    })
    if (auth.protocol !== 'https:' && (!testing?.allowHttp || auth.origin !== url.origin))
      throw new ProfileError('Unexpected authorization server')
    return await new Promise((resolve, reject) => {
      const deadline = testing?.deadline ?? AbortSignal.timeout(180000)
      deadlineListener = addAbortListener(deadline, () => {
        active = false
        reject(new ProfileError('Sign-in timed out. Run login again.'))
      })
      let busy = false
      server.on('request', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.setHeader('Referrer-Policy', 'no-referrer')
        if (
          !active ||
          busy ||
          req.method !== 'GET' ||
          req.headers.host !== host ||
          !req.url.startsWith('/callback?')
        )
          return res.writeHead(404).end()
        const params = new URL(req.url, redirect).searchParams
        if (!hasState(params.get('state'))) return res.writeHead(400).end()
        busy = true
        let session
        try {
          session = (await client.callback(params)).session
          await verifyGrant(session, config)
          await withLock(file, () => {
            // The browser deadline can expire during exchange or lock acquisition.
            if (!active || deadline.aborted) throw new ProfileError('Sign-in expired.')
            const result = commit(session.did)
            resolve({ profile, ...result })
            res.end('Signed in to Droidspace. Return to your terminal.')
          })
        } catch (error) {
          if (res.writableEnded) return
          if (session) await session.signOut().catch(() => {})
          res.writeHead(400).end('Sign-in failed. Retry from your terminal.')
          reject(
            error instanceof ProfileError
              ? error
              : new ProfileError('Sign-in failed. Run login again.'),
          )
        }
      })
      Promise.resolve(show(auth.href, host, scope)).catch(reject)
    })
  } finally {
    active = false
    deadlineListener?.[Symbol.dispose]()
    server.close()
    server.closeIdleConnections()
  }
}
