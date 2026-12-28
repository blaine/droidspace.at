import { setTimeout as delay } from 'node:timers/promises'
import { createSafeFetch } from '@atproto-labs/fetch-node'
import { bounded } from './bounded.mjs'
import {
  SpaceClient,
  SpaceReader,
  SpaceManager,
  SpaceRef,
  MemberspacePolicyManager,
  memberspace,
  lexicons,
} from '@atproto/lex-space'
import {
  ensureValidDid,
  ensureValidRecordKey,
  normalizeAndEnsureValidHandle,
} from '@atproto/syntax'
import { cidForLex } from '@atproto/lex-cbor'
import {
  collectionsFor,
  installationCollection,
  releaseCollection,
  applicationCollection,
  appRelease,
  appReport,
  appInstallation,
} from './namespace.mjs'
import { cacheKey } from './cache.mjs'
import { fateOf, readLog, stateOf, UnusableLog } from './history.mjs'
import { dependingOn } from './apps.mjs'
import { projectFor, project, readProject } from './wire.mjs'
import { identity } from './model.mjs'
import { afterSending, refusal, retryable, UsageError } from './refusal.mjs'
import { requireUsable } from './left-out.mjs'
import { tooMany } from './limit.mjs'
import {
  answerLimit,
  archivedBytes,
  limits,
  recordBytes,
  OwnerFull,
  requireOwnerRoom,
  rowPath,
  SpaceStopped,
  WriterFull,
} from './room.mjs'

// Preserve the SDK error for callers without modifying or retaining it.
const operations = new WeakMap()
export const publicationOperation = (error) => operations.get(error)

function checkPolicy(policy) {
  if (
    policy?.$type !== 'com.atproto.memberspace.policy' ||
    !memberspace.policy.$matches(policy) ||
    policy.publicRead ||
    policy.publicWrite ||
    !policy.publishMembers ||
    !policy.publishPolicy
  )
    throw Error('Expected a private project with policy and roster shared inside the Space')
}

// Raised only by checks that run before a write is sent, so repeating the
// whole operation can never publish an exchange twice.
const conflicts = new WeakSet()
function conflict(message) {
  const error = Error(message)
  conflicts.add(error)
  return error
}
const attempts = 8
// The authority, or this process, said that the account may not read. Any
// other failure proves nothing about access.
const denials = new WeakSet()
function denied(message) {
  const error = Error(message)
  denials.add(error)
  return refusal(error)
}
const refusals = new Set([
  'SpaceNotFound',
  'SpaceDeleted',
  'AccountNotAuthorized',
  'AppNotAuthorized',
  'NotAuthorized',
])
async function authorize(reader, options) {
  try {
    // It only asks for a credential, so a second request does no harm.
    await twice(() => reader.authorize(options), options.signal)
  } catch (error) {
    if (refusals.has(error?.error)) denials.add(refusal(error))
    throw error
  }
}
// The connection ended before an answer came, such as one that the server had closed
// while it was idle. Any other failure is an answer, or can take long to repeat.
const dropped = new Set(['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE'])
function wasDropped(error) {
  for (let depth = 0; error instanceof Error && depth < 8; depth++, error = error.cause)
    if (dropped.has(error.code)) return true
  return false
}
// Only for requests that change nothing.
async function twice(send, signal) {
  try {
    return await send()
  } catch (error) {
    if (signal?.aborted || !wasDropped(error)) throw error
    return send()
  }
}
const reading = ({ method = 'GET' } = {}) => method.toUpperCase() === 'GET'
const steady = (fetch) => (input, init) => {
  const send = () => fetch(input, init)
  return reading(init ?? input) && reading(input) ? twice(send, init?.signal) : send()
}
// Did a server answer that it refused this? Then nothing was written.
const answered = ({ status }) => status >= 400 && status < 500 && status !== 408
const logOf = (reader, repo, position, signal) =>
  readLog(async (page) => {
    const options = { repo, excludeValues: true, signal, ...page }
    return (await reader.listRepoOps(options)).body
  }, position)
// Create records under keys that can each hold only one. If nobody knows whether that
// was done, look before anything else. If they aren't there, the first request never arrived,
// or somebody has withdrawn them since. Only the log of the account's server can tell, from
// `position`, which was read before. Send it again only if the log shows that they never
// arrived. Should the first one still arrive, one of the two is refused, unless somebody
// withdraws them in between. Nothing here can prevent that.
async function createOnce(writer, { repo, collection, rkey, cid, position }, send) {
  async function made() {
    try {
      const signal = AbortSignal.timeout(15000)
      const { body } = await writer.getRecord(collection, rkey, { repo, signal })
      return body.cid.toString() === cid
    } catch (error) {
      return error?.error === 'RecordNotFound' ? false : undefined
    }
  }
  // As `made`, but false only if they never arrived.
  async function arrived() {
    try {
      const log = await logOf(writer, repo, position, AbortSignal.timeout(15000))
      const fate = fateOf(log, { collection, rkey })
      if (fate.there === undefined) return fate.proven ? false : undefined
      return fate.cid === cid || undefined
    } catch (error) {
      // An account without a repository in this Space has never written here.
      return error?.error === 'RepoNotFound' && !position ? false : undefined
    }
  }
  try {
    return await send()
  } catch (error) {
    if (answered(error)) throw error
    let there = await made()
    if (there === false) there = await arrived()
    if (there) return
    if (there === undefined) throw error
  }
  try {
    return await send()
  } catch (error) {
    // The first one can still arrive, whatever the answer to this one was.
    if (!(await made())) throw afterSending(error)
  }
}
// The Space's server waits longer than this for a console that does not answer.
const registrationTimeout = 5000
// Servers limit how many requests they take. So one write can use the full read that its
// command made this many milliseconds ago. Access is checked again before every write.
const sameRead = 5000
// Repeat a read, or a publication that has not been sent. Every attempt gets a
// new credential, roster and consent check. Verified repositories carry over
// so that a repeat only needs what changed.
async function retrying(run) {
  const until = Date.now() + 60000
  const carry = new Map()
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(carry)
    } catch (error) {
      if (!conflicts.has(error) || attempt >= attempts || Date.now() > until) throw error
      await delay(Math.random() * Math.min(200 * attempt, 1000))
    }
  }
}

const overLimit = new WeakSet()
function limitExceeded() {
  const error = Error('Project read limit exceeded')
  overLimit.add(error)
  return error
}
// Our own fetch stopped the answer there, so asking again later doesn't help.
function overAnswerLimit(error) {
  for (let depth = 0; error instanceof Error && depth < 8; depth++, error = error.cause)
    if (error.statusCode === 502 && error.message === 'Response too large') return true
  return false
}
// All repositories in a read share one budget, including any still arriving.
// Given the repositories that must stay, the largest of the others is dropped.
function readBudget(required) {
  const used = new Map()
  // Each with what it had used by then. Infinity if it can't fit alone.
  const dropped = new Map()
  let last
  const total = { records: 0, bytes: 0 }
  const share = (use) => Math.max(use.records / limits.records, use.bytes / limits.bytes)
  const none = { records: 0, bytes: 0 }
  function release(repo) {
    const use = used.get(repo)
    if (!use) return
    total.records -= use.records
    total.bytes -= use.bytes
    used.delete(repo)
  }
  function drop(repo, use = { records: Infinity, bytes: Infinity }) {
    dropped.set(repo, use)
    release(repo)
  }
  // One can be dropped only for a larger one that is still arriving, and that one can fail
  // or be dropped after it. Then there is room again. It must not cost anyone else theirs,
  // so if it doesn't fit now, it is dropped itself.
  function* again() {
    const waiting = [...dropped].sort((a, b) => share(a[1]) - share(b[1]))
    for (const [repo, { records, bytes }] of waiting) {
      const all = { records: total.records + records, bytes: total.bytes + bytes }
      if (share(all) > 1) continue
      dropped.delete(repo)
      last = repo
      yield repo
    }
  }
  // What the other repositories leave for this one.
  function room(repo) {
    const { records, bytes } = used.get(repo) ?? none
    return {
      records: limits.records - total.records + records,
      bytes: limits.bytes - total.bytes + bytes,
    }
  }
  // Whether another reader can lose this one, with this use, in place of one that is lost
  // here. Records arrive in any order, and whoever has the most by then is dropped. So
  // count no more for the others than this one has. Of a dropped one, only what had arrived
  // is known, unless it can't fit alone. Then it is in nobody's way.
  function swappable(repo, use) {
    const most = share(use)
    const lost = [...dropped].filter(([id, use]) => id !== repo && share(use) <= 1).length
    if (!lost || required.has(repo)) return false
    return Object.keys(limits).some((kind) => {
      let sum = use[kind] / limits[kind] + lost * most
      for (const [id, other] of used) {
        const part = other[kind] / limits[kind]
        if (id !== repo) sum += required.has(id) ? part : Math.min(part, most)
      }
      return sum > 1
    })
  }
  function add(repo, records, bytes) {
    if (dropped.has(repo)) throw limitExceeded()
    const use = used.get(repo) ?? { ...none }
    used.set(repo, use)
    use.records += records
    use.bytes += bytes
    total.records += records
    total.bytes += bytes
    while (share(total) > 1) {
      const [largest] = [...used]
        .filter(([id]) => (last ? id === last : !required?.has(id)))
        .sort((a, b) => share(b[1]) - share(a[1]))
      if (!required || !largest) throw limitExceeded()
      drop(...largest)
    }
    if (dropped.has(repo)) throw limitExceeded()
  }
  return { add, release, drop, again, room, swappable, dropped }
}

// A listing by the account's own server that can't be used. It proves nothing about the
// records, so another try can work.
const impossible = () =>
  retryable(
    new UsageError(
      "This account's server gave an answer that can't be right, such as the same record twice. Nothing was changed. Try again later.",
    ),
  )
const unfinished = () =>
  retryable(
    new UsageError(
      "This account's server didn't finish the list of what the account shared. Nothing was changed. Try again later.",
    ),
  )
// Load one complete repository, verified by the SDK against its host's
// current commit. A known earlier state only avoids sending unchanged records:
// the SDK checks that state plus the changes against the same commit.
function repoLoader(known = undefined, budget = readBudget()) {
  // The state that changes apply to. It costs as much as verifying the
  // archive did, so compute it only for a repository that is read again.
  async function headOf({ commit, rows }, repo, signal) {
    const held = { getRepo: async () => ({ commit, records: rows.values() }) }
    const { getRepoSnapshot } = SpaceReader.prototype
    return (await getRepoSnapshot.call(held, { repo, signal })).head
  }
  async function changed(reader, repo, prior, signal) {
    let operations = 0,
      bytes = 0
    // Stop a long or endless log. A full archive is cheaper by then.
    const limited = {
      listRepoOps: async (options) => {
        const response = await reader.listRepoOps(options)
        for (const { value } of response.body.ops) {
          if (value) bytes += recordBytes(value)
          if (++operations > 2000 || bytes > 8 * 1024 * 1024) throw limitExceeded()
        }
        return response
      },
      getRecord: (...args) => reader.getRecord(...args),
    }
    const { commit, head, changes } = await reader.syncRepo.call(limited, {
      repo,
      head: (prior.head ??= await headOf(prior, repo, signal)),
      lookup: (collection, rkey) => prior.rows.get(rowPath({ collection, rkey }))?.cid,
      signal,
    })
    if (!changes.length) return { ...prior, commit, head }
    const rows = new Map(prior.rows)
    for (const { collection, rkey, cid, record } of changes) {
      const path = rowPath({ collection, rkey })
      if (cid) rows.set(path, { collection, rkey, cid, record, bytes: recordBytes(record) })
      else rows.delete(path)
    }
    let total = 0
    for (const row of rows.values()) total += row.bytes
    return { commit, head, rows, bytes: total }
  }
  async function complete(reader, repo, signal) {
    const { commit, records } = await reader.getRepo({ repo, signal })
    const rows = new Map()
    let total = 0
    for await (const row of records) {
      signal.throwIfAborted()
      const bytes = recordBytes(row.record)
      budget.add(repo, 1, bytes)
      total += bytes
      rows.set(rowPath(row), { ...row, bytes })
    }
    return { commit, rows, bytes: total }
  }
  return async (reader, repo, signal) => {
    const prior = await known?.(repo)
    if (prior) {
      let state
      try {
        state = await changed(reader, repo, prior, signal)
      } catch {
        // A gap, a mismatch or an excessive log. The full archive decides.
        signal.throwIfAborted()
      }
      if (state) {
        budget.add(repo, state.rows.size, state.bytes)
        return state
      }
    }
    return complete(reader, repo, signal)
  }
}

// The PDS keeps the roster and policy as reserved records in the authority's
// repository. Compare those of two verified copies.
const governing = new Set([
  'com.atproto.space.policy',
  'com.atproto.memberspace.member',
  installationCollection,
  appInstallation,
])
function sameAccess(before, after) {
  const state = ({ rows }) =>
    [...rows.values()]
      .filter(({ collection }) => governing.has(collection))
      .map((row) => rowPath(row) + ' ' + row.cid)
      .sort()
      .join('\n')
  return state(before) === state(after)
}

const sameCommit = (a, b) =>
  a.rev === b.rev && Buffer.from(a.data).equals(Buffer.from(b.data))

async function writers(reader, signal, removed = new Set()) {
  const active = new Set()
  const cursors = new Set()
  const { repoWrite, repoRemoved } = lexicons.com.atproto.space.defs
  let cursor,
    count = 0
  do {
    signal.throwIfAborted()
    const { body } = await reader.listWriters({ cursor, limit: 100, signal })
    for (const entry of body.repos) {
      if (++count > 2000) throw Error('Writer limit exceeded')
      ensureValidDid(entry.repo)
      if (repoWrite.isTypeOf(entry)) {
        active.add(entry.repo)
        removed.delete(entry.repo)
      } else if (repoRemoved.isTypeOf(entry)) {
        active.delete(entry.repo)
        removed.add(entry.repo)
      } else throw Error('Invalid writer entry')
    }
    cursor = body.cursor
    if (cursor !== undefined) {
      if (!cursor || cursors.has(cursor) || cursors.size >= 32)
        throw Error('Invalid writer pagination')
      cursors.add(cursor)
    }
  } while (cursor)
  return [...active]
}

// Space and DID discovery requests use the SDK's guarded dispatcher.
export async function connect({ agent, clientAttestationProvider }) {
  if (!agent) throw Error('An authenticated agent is required')
  const guarded = createSafeFetch({ responseMaxSize: answerLimit })
  const fetch = bounded((url, options) => guarded(url, { ...options, redirect: 'error' }))
  try {
    const api = fromAgent(agent, { fetch, clientAttestationProvider })
    return { ...api, close: () => guarded[Symbol.asyncDispose]() }
  } catch (error) {
    await guarded[Symbol.asyncDispose]()
    throw error
  }
}

// Low-level seam for an already authenticated agent and its trusted resolver.
// The local dev network injects its own loopback PLC directory here.
export function fromAgent(session, { fetch, ...rest }) {
  // A request that is sent again needs a new proof, so repeat it above the session.
  const agent = {
    get did() {
      return session.did
    },
    fetchHandler: steady((path, init) => session.fetchHandler(path, init)),
  }
  const options = {
    ...rest,
    fetch: steady((input, init) => (fetch ?? globalThis.fetch)(input, init)),
  }
  const did = agent.did
  ensureValidDid(did)
  async function resolve(identifier) {
    if (identifier.startsWith('did:')) {
      ensureValidDid(identifier)
      return identifier
    }
    const handle = normalizeAndEnsureValidHandle(identifier.replace(/^@/, ''))
    const response = await agent.fetchHandler(
      '/xrpc/com.atproto.identity.resolveHandle?' + new URLSearchParams({ handle }),
      { method: 'GET' },
    )
    if (!response.ok) throw Error('Could not resolve member handle. Supply a verified DID.')
    const { did: target } = await response.json()
    ensureValidDid(target)
    return target
  }
  async function create(key) {
    if (!key) throw Error('Specify a project key')
    const policy = memberspace.policy.$build({
      publicRead: false,
      publicWrite: false,
      publishMembers: true,
      publishPolicy: true,
    })
    return (
      await SpaceClient.createSpace(agent, project, { skey: key, policy }, options)
    ).uri.toString()
  }
  /**
   * @param {ReturnType<typeof import('./cache.mjs').snapshotCache>} [cache]
   * @param {import('./client.mjs').Registration} [registration]
   */
  function open(space, cache = undefined, registration = undefined) {
    const ref = SpaceRef.parse(space)
    const project = projectFor(ref.spaceType)
    const collections = collectionsFor(space)
    if (ref.toString() !== space)
      throw Error('Expected a canonical Droidspace project reference')
    const owner = ref.spaceDid
    const cached = cacheKey(did, space)
    // Register for change notifications only through register() below. A renewal
    // that the SDK starts by itself must not depend on the console.
    const requests = new WeakMap()
    function client() {
      const reader = SpaceClient.openSpace(project, ref, {
        agent,
        ...options,
        ...(registration && {
          notifyRegistrationProvider: async () => {
            const request = requests.get(reader)
            if (request) request.sent = true
            return request?.notify
          },
        }),
      })
      return reader
    }
    // Register while obtaining a credential. A problem with the registration
    // never blocks access, so ask again without one. A denial of access is final.
    async function register(reader, options) {
      const notify = registration?.current()
      if (!notify) return authorize(reader, options)
      const request = { notify, sent: false }
      const waiting = AbortSignal.timeout(registrationTimeout)
      const signal = AbortSignal.any([options.signal, waiting])
      requests.set(reader, request)
      try {
        await authorize(reader, { ...options, signal })
        // A credential that is still valid needs no request.
        if (request.sent) registration.confirmed()
        return
      } catch (error) {
        options.signal.throwIfAborted()
        if (denials.has(error) || !(request.sent || waiting.aborted)) throw error
      } finally {
        requests.delete(reader)
      }
      await authorize(reader, options)
      registration.refused()
    }
    async function manager() {
      if (did !== owner) throw Error('Only the Space authority can manage membership')
      const manager = await SpaceManager.open(agent, space)
      if (!(manager instanceof MemberspacePolicyManager))
        throw Error('Expected a memberspace')
      checkPolicy(manager.policy)
      return manager
    }
    async function target(identifier) {
      const member = await resolve(identifier)
      if (member === owner) throw Error('Authority access is intrinsic')
      return member
    }
    /** @param {((members:{did:string,read:boolean,write:boolean}[])=>boolean|Promise<boolean>)} [allowed] */
    async function grant(identifier, role, allowed) {
      if (!['reader', 'writer'].includes(role)) throw Error('Choose reader or writer')
      const admin = await manager()
      const member = {
        did: await target(identifier),
        read: true,
        write: role === 'writer',
      }
      if (
        allowed &&
        !(await allowed((await access(true, AbortSignal.timeout(15000))).members))
      )
        throw Error('Membership changed since preview')
      await admin.putMembers([member])
      return member
    }
    async function remove(identifier) {
      const admin = await manager()
      const member = await target(identifier)
      await admin.removeMembers([member])
      return member
    }
    // Only use the authority's authenticated repo, never a claimed author
    // from conversation content. The PDS maintains these reserved records.
    async function access(readOnly, signal, load = repoLoader()) {
      if (agent.did !== did) throw denied('Account changed')
      const reader = client()
      await register(reader, { signal })
      const authority = await authorityOf(load, reader, signal)
      const members = membersIn(authority)
      const self = members.find((m) => m.did === did)
      if (!self?.read || (!readOnly && !self.write))
        throw self?.read
          ? Error('Writer access required')
          : denied(readOnly ? 'Project access denied' : 'Writer access required')
      signal.throwIfAborted()
      if (agent.did !== did) throw denied('Account changed')
      if (owner === did) held = authority.rows
      return { reader, members, authority }
    }
    // The members and the policy are in there, so without it nobody can read anything.
    async function authorityOf(load, reader, signal) {
      try {
        return await load(reader, owner, signal)
      } catch (error) {
        if (!overLimit.has(error) && !overAnswerLimit(error)) throw error
        throw new SpaceStopped(owner, owner === did)
      }
    }
    function membersIn(authority) {
      const members = [{ did: owner, read: true, write: true }]
      const seen = new Set([owner])
      let policy
      for (const { collection, rkey, record } of authority.rows.values()) {
        if (collection === 'com.atproto.space.policy') {
          if (policy || rkey !== 'self' || record?.$type !== collection)
            throw Error('Invalid policy')
          checkPolicy(record.policy)
          policy = record.policy
        }
        if (collection !== 'com.atproto.memberspace.member') continue
        ensureValidRecordKey(rkey)
        const id = rkey.replace(/^(did:web:[^:]+):(\d+)$/, '$1%3A$2')
        ensureValidDid(id)
        if (
          seen.has(id) ||
          record?.$type !== collection ||
          typeof record.read !== 'boolean' ||
          typeof record.write !== 'boolean'
        )
          throw Error('Invalid member')
        seen.add(id)
        members.push({ did: id, read: record.read, write: record.write })
      }
      checkPolicy(policy)
      return members
    }
    // The owner's own records, as the last read here had them.
    let held
    // Before a share. It needs no read of its own.
    function requireRoom(rows) {
      if (held) requireOwnerRoom(held, rows)
    }
    // Reauthorize independently after a potentially long multi-PDS read.
    const confirming = (authority, reread) => async (signal) => {
      const fresh = client()
      await register(fresh, { signal, renew: true })
      const {
        body: { commit },
      } = await fresh.getLatestCommit({ repo: owner, signal })
      if (agent.did !== did) throw denied('Account changed')
      // The owner's messages share a repository with the roster. A changed
      // roster, policy or lens selection invalidates the previous read.
      if (!sameCommit(commit, authority.commit)) {
        const latest = await reread(fresh, signal)
        if (!sameAccess(authority, latest))
          throw conflict('Project changed during sync. Refresh and retry.')
      }
      signal.throwIfAborted()
      return fresh
    }
    // A Space that stopped, because the owner's records are too large to read. Only the owner
    // gets this view, and only to delete, so nothing else may rest on it. Members, policy and
    // choices come from the owner's own server, which nothing checks against a commit.
    async function ownerAlone(carry) {
      const signal = AbortSignal.timeout(60000)
      const reader = client()
      await register(reader, { signal })
      const authority = await governingRecords(reader, signal)
      const members = membersIn(authority)
      const confirm = confirming(authority, governingRecords)
      const publishers = writable(members)
      publishers.delete(owner)
      const { states, missing } = await chosenReleases(
        reader,
        authority,
        publishers,
        signal,
      )
      carry.clear()
      for (const [repo, state] of states) carry.set(repo, state)
      const excluded = [{ repo: owner, reason: 'too-large' }, ...missing]
      const result = {
        ...{
          alone: true,
          snapshot: { space, records: [] },
          revisions: new Map(),
          gaps: [],
        },
        ...{ excluded, omitted: excluded.length, unavailable: excluded.length },
      }
      const writer = await confirm(signal)
      return { result, writer, members, confirm, room: limits, swappable: () => false }
    }
    async function governingRecords(reader, signal) {
      const latest = async () =>
        (await reader.getLatestCommit({ repo: owner, signal })).body.commit
      const commit = await latest()
      const rows = new Map()
      for await (const { ref: at, value } of api.ownPages([...governing])) {
        signal.throwIfAborted()
        const { collection, rkey, cid } = at
        rows.set(rowPath(at), { collection, rkey, cid, record: value })
      }
      // Pages of different commits could make a list of members that never was.
      if (!sameCommit(commit, await latest()))
        throw conflict('Project changed during sync. Refresh and retry.')
      return { commit, rows }
    }
    // The mappings by other writers that the owner ever selected. Without them, nobody can
    // tell which records are versions of one item. The owner's choice names each by its CID.
    async function chosenReleases(reader, authority, publishers, signal) {
      const states = new Map()
      const failed = new Map()
      const pins = new Map()
      for (const { collection, record } of authority.rows.values())
        if (collection === installationCollection && publishers.has(record.publisher))
          pins.set(record.publisher + '/' + record.digest + '/' + record.releaseCid, record)
      async function take({ publisher: repo, digest, releaseCid }) {
        try {
          const limited = AbortSignal.any([signal, AbortSignal.timeout(15000)])
          const options = { repo, signal: limited }
          const { body } = await reader.getRecord(releaseCollection, digest, options)
          const { value } = body
          // A release that changed counts as gone, as in any other view.
          if ((await cidForLex(value)).toString() !== releaseCid) return
          const row = { collection: releaseCollection, rkey: digest, cid: releaseCid }
          if (!states.has(repo)) states.set(repo, { rows: new Map() })
          states.get(repo).rows.set(rowPath(row), { ...row, record: value })
        } catch (error) {
          signal.throwIfAborted()
          if (error?.error === 'RecordNotFound') return
          const limit = tooMany(error)
          const reason = limit ? 'too-many-requests' : 'unavailable'
          failed.set(repo, { repo, reason, ...limit })
        }
      }
      const waiting = [...pins.values()]
      while (waiting.length) await Promise.all(waiting.splice(0, 4).map(take))
      return { states, missing: [...failed.values()] }
    }
    const writable = (members) => new Set(members.filter((m) => m.write).map((m) => m.did))
    const recall = cache && ((repo) => cache.recall(cached, repo))
    // The roster read uses the same verified state as a full read.
    async function roster() {
      const started = cache?.generation()
      try {
        const signal = AbortSignal.timeout(60000)
        const { members, authority } = await access(true, signal, repoLoader(recall))
        if (cache) {
          const writers = writable(members)
          const entry = cache.get(cached)
          const repos = new Map(
            [...(entry?.repos ?? [])].filter(([repo]) => writers.has(repo)),
          )
          const projection = repos.size === entry?.repos.size ? entry.projection : undefined
          repos.set(owner, authority)
          cache.set(cached, { projection, repos }, writers, started)
        }
        return members
      } catch (error) {
        if (denials.has(error)) cache?.forget(cached)
        throw error
      }
    }
    // Hold verified repositories for a later read only once this one succeeded.
    async function scan(carry, options = {}) {
      const started = cache?.generation()
      const entry = cache?.get(cached)
      try {
        const known = async (repo) => carry.get(repo) ?? (await recall?.(repo))
        const { projection, ...rest } = await read(known, carry, entry, options)
        cache?.set(
          cached,
          { repos: new Map(carry), projection },
          writable(rest.members),
          started,
        )
        return rest
      } catch (error) {
        if (denials.has(error)) cache?.forget(cached)
        if (options.alone && owner === did && error instanceof SpaceStopped)
          return ownerAlone(carry)
        throw error
      }
    }
    // Reading and publishing share one view, in which a bad record or a writer
    // who cannot be read is left out. The owner's repository never is, and
    // neither is the account's own when it is about to write. When it is about to
    // delete, its own may be too large for a view, and that is why it deletes.
    async function read(known, carry, entry, options) {
      const { writing = false, extra = [], probe, partial = false, own = false } = options
      const { deleting = false } = options
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])
      // Leave time to finish when some writers' servers do not answer.
      const waiting = AbortSignal.timeout(45000)
      try {
        const required = new Set(writing && !deleting ? [owner, did] : [owner])
        const budget = readBudget(required)
        const load = repoLoader(known, budget)
        const { reader, members, authority } = await access(!writing, signal, load)
        // Only now, because the Space has stopped only if the owner's records alone are too
        // large, without what is about to be shared.
        for (const { value } of extra) budget.add(did, 1, recordBytes(value))
        const permitted = writable(members)
        const removed = new Set()
        const repos = await writers(reader, signal, removed)
        if (!repos.includes(owner) || repos.some((repo) => !permitted.has(repo)))
          throw conflict('Writer roster changed')
        const states = new Map([[owner, authority]])
        const limits = new Map()
        // The Space's server lists an account when it hears of a write by it, and again
        // only at the next one if the account couldn't write in between. Until then its
        // records look withdrawn to it. Someone who never wrote has none to miss.
        let unlisted
        const patience = () =>
          AbortSignal.any([signal, waiting, AbortSignal.timeout(20000)])
        if (permitted.has(did) && !repos.includes(did)) {
          try {
            const one = { repo: did, limit: 1, excludeValues: true }
            const { body } = await reader.listRecords({ ...one, signal: patience() })
            // What this read is for gets the account listed again, so take it as listed.
            // The write may continue what is there, and must not send it a second time.
            if (body.records.length && own) repos.push(did)
            else if (body.records.length) unlisted = 'unlisted'
          } catch (error) {
            signal.throwIfAborted()
            unlisted = 'unavailable'
            const limit = tooMany(error)
            if (limit && !partial) throw error
            if (limit) limits.set(did, limit)
          }
        }
        // This account's own goes first, before silent writers use up the time.
        const others = repos
          .filter((repo) => repo !== owner)
          .sort((a, b) => (b === did) - (a === did))
        async function include(repo) {
          const limited = required.has(repo) ? signal : patience()
          try {
            const state = await load(reader, repo, limited)
            if (!budget.dropped.has(repo)) states.set(repo, state)
          } catch (error) {
            signal.throwIfAborted()
            // One writer's server cannot withhold everyone else's history.
            if (required.has(repo)) throw error
            const limit = tooMany(error)
            // Without its own records, an app could take them for withdrawn. A limit
            // can hit one read and not the next, which would seem to confirm that.
            // Only a caller that just shows the answer to a person asks for the rest.
            if (limit && repo === did && !partial) throw error
            if (limit) limits.set(repo, limit)
            if (overAnswerLimit(error)) budget.drop(repo)
            else budget.release(repo)
          }
          for (const id of budget.dropped.keys()) states.delete(id)
        }
        for (let i = 0; i < others.length; i += 4)
          await Promise.all(others.slice(i, i + 4).map(include))
        for (const repo of budget.again()) await include(repo)
        carry.clear()
        for (const [repo, state] of states) carry.set(repo, state)
        // The account itself comes first, because an app has to know if that is missing.
        const missing = [...new Set([did, ...repos])]
          .filter((repo) => (repos.includes(repo) ? !states.has(repo) : unlisted))
          .map((repo) => ({
            repo,
            ...(budget.dropped.has(repo)
              ? { reason: 'too-large' }
              : limits.has(repo)
                ? { reason: 'too-many-requests', ...limits.get(repo) }
                : { reason: repo === did ? (unlisted ?? 'unavailable') : 'unavailable' }),
          }))
        // Diagnostics never add unlisted records to the shared history.
        let ownRows = [...(states.get(did)?.rows.values() ?? [])]
        async function* allRecords() {
          for (const repo of repos)
            for (const row of states.get(repo)?.rows.values() ?? []) {
              if (!collections.includes(row.collection)) continue
              row.valid ??= reader.collectionSchema(row.collection).matches(row.record)
              yield { ...row, repo }
            }
          for (const row of extra)
            yield {
              ...row,
              valid: true,
              record: row.value,
              cid: await cidForLex(row.value),
            }
        }
        const version = JSON.stringify(
          repos.map((repo) => {
            const commit = states.get(repo)?.commit
            return [repo, commit && [commit.rev, Buffer.from(commit.data).toString('hex')]]
          }),
        )
        let projection = extra.length ? undefined : entry?.projection
        if (projection?.version !== version)
          projection = {
            version,
            result: await readProject(
              { uri: space, authorize: () => register(reader, { signal }), allRecords },
              { signal },
            ),
          }
        // Callers own their result. The kept copy must not change under them.
        const result = cache ? structuredClone(projection.result) : projection.result
        // Records that anybody shared are read with a mapping, and with the offer of the
        // app that shared them. Those are records too. Without their writer, words by
        // everybody are missing.
        const depending = (writers) => {
          const chosen = [...authority.rows.values()]
            .filter(({ collection }) =>
              [installationCollection, appInstallation].includes(collection),
            )
            .map(({ collection, rkey, cid, record: value }) => ({
              ref: { space, repo: owner, collection, rkey, cid: cid.toString() },
              value,
            }))
          return dependingOn(space, chosen, writers)
        }
        if (missing.length) {
          result.unavailable = missing.length
          result.omitted = (result.omitted ?? 0) + missing.length
          result.excluded = [...missing, ...(result.excluded ?? [])]
          if (limits.has(did)) result.ownLimit = did
          Object.assign(result, depending(missing.map(({ repo }) => repo)))
        }
        // Whoever shared something and lost write access, until a new write by them. That
        // lasts, so it isn't part of what is missing for now. The server tells everyone who
        // reads which accounts these are, but only the owner decided it.
        if (permitted.has(did)) removed.delete(did)
        if (removed.size)
          result.former = {
            total: removed.size,
            ...(removed.has(did) && { own: true }),
            ...depending([...removed]),
            ...(owner === did && { accounts: [...removed].sort() }),
          }
        if (extra.length) projection = entry?.projection
        const confirm = confirming(authority, (fresh, signal) =>
          authorityOf(
            repoLoader(async () => authority),
            fresh,
            signal,
          ),
        )
        if (probe) {
          const listed = repos.includes(did)
          let readable = states.has(did)
          if (!listed && permitted.has(did)) {
            try {
              ownRows = [...(await load(reader, did, signal)).rows.values()]
              readable = true
            } catch {
              signal.throwIfAborted()
            }
          }
          const keys = new Set(
            ownRows.filter((r) => r.collection === collections[1]).map((r) => r.rkey),
          )
          result.discovery = {
            listed,
            readable,
            threadFound:
              readable &&
              ownRows.some(
                (r) => r.collection === collections[0] && r.rkey === probe.threadKey,
              ),
            pairs: probe.turnKeys.map((k) => keys.has(k + ':q') && keys.has(k + ':r')),
          }
        }
        const writer = await confirm(signal)
        const room = budget.room(did)
        const swappable = (use) => budget.swappable(did, use)
        // Where the log of this account's repository stood at this read.
        const position = states.get(did)?.commit.rev
        const more = { projection, room, swappable, position }
        return { result, writer, members, confirm, ...more }
      } catch (error) {
        // Before a write, only the owner and this account can't be left out.
        if (!writing || deleting || !overLimit.has(error)) throw error
        throw owner === did ? new OwnerFull() : new WriterFull()
      } finally {
        controller.abort()
      }
    }
    // Collection discovery and record validation use exactly the same verified
    // commit per writer. Only local code can request rows. Do not expose cache
    // references to callbacks or let them choose a network destination.
    function selection(carry) {
      return (names) => {
        const selected = new Set(names)
        const rows = []
        for (const [repo, state] of carry) {
          for (const { collection, rkey, record, cid } of state.rows.values()) {
            if (selected.has(collection))
              rows.push({
                ref: { space, repo, collection, rkey, cid: cid.toString() },
                value: structuredClone(record),
              })
          }
        }
        return rows
      }
    }
    async function currentRelease(reader, pin) {
      if (pin.app) {
        const { body } = await reader.getRecord(appRelease, pin.app.key, {
          repo: pin.publisher,
          signal: AbortSignal.timeout(15000),
        })
        if (agent.did !== did || body.cid.toString() !== pin.app.cid)
          throw Error('App release changed during review')
      }
      const { body } = await reader.getRecord(releaseCollection, pin.digest, {
        repo: pin.publisher,
        signal: AbortSignal.timeout(15000),
      })
      if (agent.did !== did || body.cid.toString() !== pin.releaseCid)
        throw Error('Lens release changed during review')
    }
    // Disabling a lens requires only the authority. No other writer needs
    // to be online to view, approve or commit that change.
    async function authoritySelection() {
      if (owner !== did) throw Error('Owner required')
      const { reader, members, authority } = await access(false, AbortSignal.timeout(60000))
      const select = selection(new Map([[owner, authority]]))
      return { reader, members, select }
    }
    // With `own`, before a message of this account, see `read`.
    async function snapshot(probe = undefined, { own } = {}) {
      return (await retrying((carry) => scan(carry, { probe, own }))).result
    }
    async function publish(input, allowed) {
      const rows = structuredClone(input)
      if (!Array.isArray(rows) || !rows.length || rows.length > 200)
        throw Error('Expected 1–200 new records')
      const keys = new Set()
      for (const row of rows) {
        if (
          row.repo !== did ||
          !collections.includes(row.collection) ||
          row.value?.$type !== row.collection
        )
          throw Error('Publish only project records in your own repository')
        const id = identity({ ...row, space })
        if (keys.has(id)) throw Error('Duplicate record in batch')
        keys.add(id)
      }
      let operation
      try {
        await retrying(async (carry) => {
          operation = undefined
          const view = await scan(carry, { writing: true, own: true, extra: rows })
          const { result: projected, members, writer, confirm, position } = view
          requireRoom(rows)
          requireUsable(projected, rows)
          // Use a newly authorized client after potentially long validation.
          // The caller can bind consent to this exact set of recipients.
          if (allowed !== undefined && (await allowed(members, projected)) !== true)
            throw Error('Publication was not approved')
          operation = 'confirm'
          const approved =
            allowed === undefined ? writer : await confirm(AbortSignal.timeout(60000))
          // A failed response does not prove a failed write.
          operation = 'applyWrites'
          const { value, ...last } = rows.at(-1)
          const cid = (await cidForLex(value)).toString()
          // All of them are written, or none.
          await createOnce(approved, { ...last, repo: did, cid, position }, () =>
            approved.applyWrites((op) =>
              rows.map(({ value, rkey }) => op.create(value, { rkey })),
            ),
          )
        })
      } catch (error) {
        const stage = operation ?? (conflicts.has(error) ? 'confirm' : undefined)
        if (stage && error instanceof Error) operations.set(error, stage)
        throw error
      }
    }
    // The full read that this command has just made, for one write. It has to hold this
    // account's own records, which only a read for a write insists on. A review of a
    // deletion reads those itself if they are too large.
    let latest
    function justRead(deleting) {
      const view = latest
      latest = undefined
      if (!view || Date.now() - view.started > sameRead) return
      if (view.result.alone && !deleting) return
      // No other read has the records of an unlisted account either.
      const fine = deleting ? ['unlisted', 'too-large'] : ['unlisted']
      const own = (row) => row.repo === did && !row.collection && !fine.includes(row.reason)
      return view.result.excluded?.some(own) ? undefined : view
    }
    // Check a review of one's own write against that read or a new one, just before it.
    async function approved(allowed, { deleting = false, adding = [] } = {}) {
      const { result, members, confirm, select, position } =
        justRead(deleting) ??
        (await retrying(async (carry) => ({
          ...(await scan(carry, { writing: true, deleting, alone: deleting })),
          select: selection(carry),
        })))
      if (adding.length) requireRoom(adding)
      if (
        !members.some((member) => member.did === did && member.write) ||
        (await allowed(members, result, select)) !== true
      )
        throw Error('Publication was not approved')
      return { writer: await confirm(AbortSignal.timeout(60000)), position }
    }
    // An app and its reviewed lens advance together or neither advances.
    // Disconnect only the app, leaving historical citations readable.
    async function installSelection(lens, app, allowed) {
      const changes = structuredClone([lens, app])
      const writes = []
      const revisions = []
      const { create, update } = lexicons.com.atproto.space.applyWrites
      let ref
      for (const [index, change] of changes.entries()) {
        if (!change) continue
        const { key, value } = change
        const collection = index ? appInstallation : installationCollection
        if (
          owner !== did ||
          value.$type !== collection ||
          value.space !== space ||
          !/^[0-9a-f]{64}-[1-9][0-9]*$/.test(key) ||
          key.slice(65) !== String(value.sequence)
        )
          throw Error('Expected an owner selection')
        const cid = (await cidForLex(value)).toString()
        const head = value.sequence === 1 ? create : update
        writes.push(
          create.$build({ collection, rkey: key, value }),
          head.$build({ collection, rkey: key.slice(0, 64), value }),
        )
        revisions.push(cid, cid)
        ref = { space, repo: did, collection, rkey: key, cid }
      }
      const [mapping, application] = changes
      const { reader, members, select } = await authoritySelection()
      if (
        !ref ||
        (await allowed(members, select)) !== true ||
        (application && application.value.enabled !== !!mapping) ||
        (mapping?.value.enabled &&
          !members.some((m) => m.did === mapping.value.publisher && m.write))
      )
        throw Error('Selection changed during review')
      if (mapping?.value.enabled)
        await currentRelease(reader, {
          ...mapping.value,
          app: application?.value.offer,
        })
      const { body } = await reader.applyWrites(() => writes)
      if (
        body.results?.length !== writes.length ||
        !body.results.every((result, i) => result.cid?.toString() === revisions[i])
      )
        throw Error('Verify the installation before retrying')
      return ref
    }
    const api = {
      snapshot,
      async snapshotWithMembers(options = {}) {
        const { partial } = options
        const { result, members } = await retrying((carry) => scan(carry, { partial }))
        return { result, members }
      },
      async ownerCatalog() {
        const { members, select } = await authoritySelection()
        return { members, select }
      },
      // The event create fails on a competing review of this sequence.
      // The fixed key prevents falling back to an old event on truncation.
      installLens: (key, input, allowed) =>
        installSelection({ key, value: input }, null, allowed),
      installSelection,
      // For an explicitly authorized connector. Recheck the reviewed target
      // and roster against a fresh scan. The view
      // can lack other writers, so "allowed" must check whatever the record needs. The owner's
      // room is kept free for mappings, offers and, with `last`, an app's last report.
      async createAdditional(schema, key, input, allowed, releasePin, { last } = {}) {
        const value = structuredClone(input)
        const name = schema.$type
        if (
          schema.type !== 'record' ||
          collections.includes(name) ||
          name.startsWith('com.atproto.') ||
          !schema.keySchema.matches(key) ||
          !schema.matches(value) ||
          typeof allowed !== 'function'
        )
          throw Error('Invalid additional record')
        const cid = (await cidForLex(value)).toString()
        const kept = last || [releaseCollection, appRelease].includes(name)
        const adding = kept ? [] : [{ collection: name, rkey: key, value }]
        const { writer, position } = await approved(allowed, { adding })
        if (releasePin) await currentRelease(writer, releasePin)
        const made = await createOnce(
          writer,
          { repo: did, collection: name, rkey: key, cid, position },
          () => writer.createRecord(value, key),
        )
        if (made && made.body.cid.toString() !== cid)
          throw Error('Unexpected record revision')
        return { space, repo: did, collection: name, rkey: key, cid }
      },
      // This account's records of one kind, complete and from its own server, or an
      // error. A view of the Space can lack a repository that the Space's server
      // doesn't list, which is no proof that a record is gone.
      async ownRecords(name) {
        const signal = AbortSignal.timeout(60000)
        const reader = client()
        await register(reader, { signal })
        const state = await repoLoader()(reader, did, signal)
        if (agent.did !== did) throw denied('Account changed')
        return selection(new Map([[did, state]]))([name])
      },
      // What became of these keys of this account since a position of its repository. The
      // records are looked up first. So a record that arrives after that is in the log.
      async history(name, keys, position) {
        const signal = AbortSignal.timeout(60000)
        const reader = client()
        await register(reader, { signal })
        const exists = new Map()
        for (const rkey of keys) {
          try {
            await reader.getRecord(name, rkey, { repo: did, signal })
            exists.set(rkey, true)
          } catch (error) {
            if (error?.error !== 'RecordNotFound') throw error
          }
        }
        let log = { ops: [], whole: false }
        try {
          log = await logOf(reader, did, position, signal)
        } catch (error) {
          // The server has no such log, or none that can be used. Anything else can pass.
          const without = [400, 404, 501].includes(error?.status)
          if (!without && !(error instanceof UnusableLog)) throw error
        }
        if (agent.did !== did) throw denied('Account changed')
        return keys.map((rkey) => {
          const fate = fateOf(log, { collection: name, rkey })
          return { rkey, ...stateOf(fate, exists.has(rkey)) }
        })
      },
      // This account's records of these kinds, or of every kind, however many there are.
      // They come page by page from its own server, each with the size that the limits count
      // and the size that it has in an archive. Each is what its CID says, but nothing checks
      // against a commit that all are there. So use this only where ownRecords can't work,
      // and to tell the account itself what it has.
      async *ownPages(names = [undefined]) {
        const reader = client()
        const pageBytes = 8 * 1024 * 1024
        const until = Date.now() + 300000
        const total = { records: 0, bytes: 0 }
        const seen = new Set()
        let pages = 0
        for (const collection of names) {
          const cursors = new Set()
          let cursor,
            limit = 10,
            empty = false
          while (true) {
            const left = until - Date.now()
            if (left <= 0 || ++pages > 2000) throw unfinished()
            const signal = AbortSignal.timeout(Math.min(left, 60000))
            const options = { repo: did, collection, limit, cursor, signal }
            let body
            try {
              body = (await reader.listRecords(options)).body
            } catch (error) {
              if (signal.aborted) throw unfinished()
              if (limit === 1 || !overAnswerLimit(error)) throw error
              limit = Math.max(1, Math.floor(limit / 4))
              continue
            }
            if (agent.did !== did) throw denied('Account changed')
            let size = 0
            for (const { collection: name, rkey, cid, value } of body.records) {
              const path = rowPath({ collection: name, rkey })
              if (
                (collection && name !== collection) ||
                seen.has(path) ||
                (await cidForLex(value)).toString() !== cid.toString()
              )
                throw impossible()
              seen.add(path)
              const bytes = recordBytes(value)
              size += bytes
              const ref = { space, repo: did, collection: name, rkey, cid: cid.toString() }
              yield { ref, value, bytes, archived: archivedBytes(path, value) }
            }
            total.records += body.records.length
            total.bytes += size
            // Droidspace stops writing for an account long before this.
            if (total.records > 4 * limits.records || total.bytes > 4 * limits.bytes)
              throw new UsageError(
                'This account has more than this command can list. Nothing was changed.',
              )
            const next = body.cursor
            const nothing = !body.records.length
            if (next !== undefined && (!next || cursors.has(next) || (empty && nothing)))
              throw impossible()
            if (next === undefined) break
            cursors.add(next)
            cursor = next
            empty = nothing
            // Servers limit requests, so ask for as many as should fit in one answer.
            const more = Math.floor(limit * Math.min(10, pageBytes / Math.max(size, 1)))
            limit = Math.max(1, Math.min(1000, more))
          }
        }
      },
      // The server allows 200 deletes in one write, and makes all of them or none.
      // The last write is a full one, so the caller puts first what can go first.
      // Never repeated. Only a new read shows what is left.
      // After each write, `more` gets the server's headers and can end it early. The
      // result is how many of the keys were sent.
      async withdraw(name, keys, allowed, more = () => true) {
        const own = collections.includes(name) || applicationCollection(name)
        if (!(own || name === appReport) || !keys.length) throw Error('Invalid withdrawal')
        const left = [...keys]
        const { writer } = await approved(allowed, { deleting: true })
        const { delete: remove } = lexicons.com.atproto.space.applyWrites
        try {
          while (left.length) {
            const batch = left.splice(0, left.length % 200 || 200)
            const { headers } = await writer.applyWrites(() =>
              batch.map((rkey) => remove.$build({ collection: name, rkey })),
            )
            if (!more(headers)) break
          }
          return keys.length - left.length
        } catch (error) {
          if (error instanceof Error) operations.set(error, 'applyWrites')
          throw error
        }
      },
      // Opt-in, local schemas only. Keep foreign data out of the native
      // projection and never perform a second, differently authorized scan.
      // With `partial`, a limit on this account's own records leaves them out too. With
      // `alone`, before a deletion, the owner gets a view even if the Space has stopped.
      async snapshotWithCollections(schemas, discover, { partial, alone } = {}) {
        const initial = new Map()
        function add(selected, schema) {
          const name = schema.$type
          if (
            schema.type !== 'record' ||
            typeof name !== 'string' ||
            collections.includes(name) ||
            name.startsWith('com.atproto.') ||
            selected.has(name)
          )
            throw Error('Expected distinct additional record schemas')
          selected.set(name, schema)
        }
        for (const schema of schemas) add(initial, schema)
        return retrying(async (carry) => {
          const started = Date.now()
          const found = await scan(carry, { partial, alone })
          const { result, members, confirm, room, swappable, position } = found
          const select = selection(new Map(carry))
          latest = { started, result, members, confirm, position, select }
          const selected = new Map(initial)
          if (discover) {
            for (const schema of discover(selection(carry))) add(selected, schema)
          }
          const additional = []
          let invalid = 0
          // scan replaces carry with only the listed, verified repositories
          // of this attempt and confirms membership again before returning.
          for (const [repo, { rows }] of carry) {
            for (const { collection, rkey, record, cid } of rows.values()) {
              const schema = selected.get(collection)
              if (!schema) continue
              if (!schema.keySchema.matches(rkey) || !schema.matches(record)) {
                invalid++
                continue
              }
              additional.push({
                ref: { space, repo, collection, rkey, cid: cid.toString() },
                value: structuredClone(record),
              })
            }
          }
          return { result, members, additional, invalid, room, swappable, position }
        })
      },
      async registration(signal) {
        if (owner === did) throw Error('Authority cannot repair itself')
        const { reader, members, authority } = await access(false, signal)
        const removed = new Set()
        const repos = await writers(reader, signal, removed)
        if (!repos.includes(owner) || agent.did !== did) throw Error('Invalid authority')
        if (repos.includes(did)) return { state: 'listed' }
        if (removed.has(did)) return { state: 'removed' }
        const {
          body: { commit },
        } = await reader.getLatestCommit({ repo: did, signal })
        if (agent.did !== did) throw denied('Account changed')
        return {
          state: 'missing',
          space,
          repo: did,
          owner,
          repoRev: commit.rev,
          data: { $bytes: Buffer.from(commit.data).toString('base64') },
          authorityRev: authority.commit.rev,
          readers: members
            .filter((m) => m.read)
            .map((m) => m.did)
            .sort(),
        }
      },
      publish,
      grant,
      remove,
      members: roster,
      requireRoom,
    }
    return api
  }
  return { did, resolve, create, open }
}
