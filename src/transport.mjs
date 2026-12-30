import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import dns from 'node:dns'
import { createResolverLookup } from '@atproto-labs/fetch-node'
import { bounded, safeFetch } from './bounded.mjs'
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
import { AgreementNeeded, agreeing, agreementState, askedKey } from './agreement.mjs'
import {
  agreement,
  collectionsFor,
  installationCollection,
  namespace,
  releaseCollection,
  applicationCollection,
  appRelease,
  appReport,
  appInstallation,
} from './namespace.mjs'
import { cacheKey, frozen } from './cache.mjs'
import { fateOf, readLog, stateOf, UnusableLog } from './history.mjs'
import { dependingOn } from './apps.mjs'
import {
  agreedIn,
  agreementKey,
  formerNote,
  listOf,
  listRows,
  noteAbout,
  notesOf,
  shownRows,
} from './former.mjs'
import { projectFor, project, readProject } from './wire.mjs'
import { identity } from './model.mjs'
import { idOf, justWritten, past, requireConfirmed } from './coming-back.mjs'
import {
  afterSending,
  mayHaveWritten,
  NotApproved,
  refusal,
  retryable,
  UsageError,
} from './refusal.mjs'
import { requireUsable, silentWriters } from './left-out.mjs'
import { tooMany } from './limit.mjs'
import { allow, due, pace, turn } from './turns.mjs'
import {
  answerLimit,
  archivedBytes,
  leavesRoom,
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
// Of these, the ones that say of the account itself that it may not read, or that the Space is
// gone. A server says the same if there never was such a Space. An app that isn't permitted
// says nothing about the account. Only the Space's server knows, and only this request asks it.
// The one before goes to the account's own server.
const refusedAccount = new Set(['SpaceNotFound', 'SpaceDeleted', 'AccountNotAuthorized'])
const byItsServer = ({ error, method }) =>
  refusedAccount.has(error) && method?.nsid === 'com.atproto.space.authorizeSpaceSync'
const withoutAccess = new WeakSet()
export const hasNoAccess = (error) => withoutAccess.has(error)
async function authorize(reader, options) {
  try {
    // It only asks for a credential, so a second request does no harm.
    await twice(() => reader.authorize(options), options.signal)
  } catch (error) {
    if (refusals.has(error?.error)) denials.add(refusal(error))
    if (error && byItsServer(error)) withoutAccess.add(error)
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
  const limit = allow(60000)
  const carry = new Map()
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(carry)
    } catch (error) {
      if (!conflicts.has(error) || attempt >= attempts || limit.aborted) throw error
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
function readBudget(mandatory) {
  let required = mandatory
  const used = new Map()
  // Each with what it had used by then. Infinity if it can't fit alone.
  const dropped = new Map()
  let last
  // Whoever was left out before the former writers came.
  let settled = new Set()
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
    const waiting = [...dropped]
      .filter(([repo]) => !settled.has(repo))
      .sort((a, b) => share(a[1]) - share(b[1]))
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
  function swappable(repo) {
    const [inside, outside, required] = [[...used], [...dropped], mandatory]
    return (use) => {
      const most = share(use)
      const lost = outside.filter(([id, use]) => id !== repo && share(use) <= 1).length
      if (!lost || required.has(repo)) return false
      return Object.keys(limits).some((kind) => {
        let sum = use[kind] / limits[kind] + lost * most
        for (const [id, other] of inside) {
          const part = other[kind] / limits[kind]
          if (id !== repo) sum += required.has(id) ? part : Math.min(part, most)
        }
        return sum > 1
      })
    }
  }
  // From here on, only those who come later can be left out. They take what room there is.
  function settle() {
    required = new Set([...required, ...used.keys()])
    settled = new Set(dropped.keys())
    last = undefined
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
  return { add, release, drop, again, room, swappable, settle, dropped }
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
// `verified` has what this process checked itself just now. Unlike a kept copy, it needs no
// check of its contents, so a verified look at the commit is enough.
function repoLoader(known = undefined, budget = readBudget(), verified = new Map()) {
  const pausing = pace()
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
      const giving = pausing()
      if (giving) await giving
      const bytes = recordBytes(row.record)
      budget.add(repo, 1, bytes)
      total += bytes
      rows.set(rowPath(row), { ...row, bytes })
    }
    return { commit, rows, bytes: total }
  }
  return async (reader, repo, signal) => {
    const same = verified.get(repo)
    if (same) {
      const { body } = await reader.getLatestCommit({ repo, signal })
      if (sameCommit(body.commit, same.commit)) {
        budget.add(repo, same.rows.size, same.bytes)
        return same
      }
    }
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
  formerNote,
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

// `removed` gets who has lost write access, each with the revision of that.
async function writers(reader, signal, removed = new Map()) {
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
        removed.set(entry.repo, entry.spaceRev)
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

const ended = (signal) =>
  new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', resolve, { once: true })
  })
// A former writer's server may be gone for good, and nobody should wait long to find out. So
// each one gets a small question while the active writers load. Nothing of the answers is
// used, and no records arrive that could take somebody's place.
// Three seconds are enough for a server with 150 ms each way, a lookup and one lost packet.
// If the reader's own connection is slow, the active writers take longer too, and the
// questions get that time and a little more.
/**
 * Starts to ask. The function that it returns ends that, and says who has answered, and who
 * refused because of too many requests.
 */
function whoAnswers(reader, repos, signal) {
  const answered = new Set()
  const refused = new Map()
  if (!repos.length) return async () => ({ answered, refused })
  const waiting = [...repos]
  const over = new AbortController()
  const asking = AbortSignal.any([signal, over.signal])
  async function ask() {
    while (waiting.length && !asking.aborted) {
      const repo = waiting.shift()
      try {
        await reader.getLatestCommit({ repo, signal: asking })
        if (!asking.aborted) answered.add(repo)
      } catch (error) {
        const limit = !asking.aborted && tooMany(error)
        if (limit) refused.set(repo, limit)
      }
    }
  }
  const asked = Promise.all(Array.from({ length: 8 }, ask))
  const usual = ended(allow(3000))
  return async () => {
    const late = Promise.all([usual, ended(allow(250))])
    await Promise.race([asked, late, ended(signal)])
    over.abort()
    signal.throwIfAborted()
    return { answered, refused }
  }
}

// Space and DID discovery requests use the SDK's guarded dispatcher.
export async function connect({ agent, clientAttestationProvider }) {
  if (!agent) throw Error('An authenticated agent is required')
  // As in the library, but it can be told to stop. Otherwise a command that is done would wait
  // about six seconds for a name server that doesn't answer.
  const names = new dns.promises.Resolver({ timeout: 2000, tries: 2 })
  const lookup = createResolverLookup(names)
  const guarded = safeFetch({ responseMaxSize: answerLimit, lookup })
  const close = () => {
    names.cancel()
    return guarded[Symbol.asyncDispose]()
  }
  const fetch = bounded((url, options) => guarded(url, { ...options, redirect: 'error' }))
  try {
    const api = fromAgent(agent, { fetch, clientAttestationProvider })
    return { ...api, close }
  } catch (error) {
    await close()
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
    function asOwner() {
      if (did !== owner) throw Error("Only the Space's owner can do this")
      if (agent.did !== did) throw denied('Account changed')
    }
    // Before somebody gets write access: the members, and what becomes readable by that, see
    // `past`. The list of who has shared loads beside the owner's records, so this takes about
    // as long as members(). After that, everything here has three seconds together. A list that
    // takes longer is as good as none.
    async function membersAnd(person) {
      asOwner()
      const signal = AbortSignal.timeout(60000)
      const load = repoLoader()
      const removed = new Map()
      let listing
      const { reader, members, authority } = await access(
        true,
        signal,
        (reader, ...rest) => {
          listing ??= writers(reader, signal, removed).catch(() => undefined)
          return load(reader, ...rest)
        },
      )
      const { rows } = authority
      const limit = delay(3000, undefined, { ref: false })
      const inTime = (work) => Promise.race([work, limit]).catch(() => undefined)
      const listed = await inTime(listing)
      const active = listed?.includes(owner) ? listed : undefined
      let found = past(space, { rows, active, removed }, person)
      // Only the person's own server knows what they have taken back since.
      const asking = new AbortController()
      const options = { repo: person, signal: AbortSignal.any([signal, asking.signal]) }
      if (found === 'kept') {
        // That is hidden too if the person has taken back the agreement.
        const asked = reader.getRecord(agreement, agreementKey, options).then(
          () => 'kept',
          (error) => (error?.error === 'RecordNotFound' ? 'hidden' : 'unknown'),
        )
        found = (await inTime(asked)) ?? 'unknown'
      }
      if (found === 'hidden') {
        // Without an answer, something may be left.
        const left = reader.listRecords({ ...few, ...options }).then(
          ({ body: { records } }) => records.length >= few.limit || records.some(isShare),
          (error) => error?.error !== 'RepoNotFound',
        )
        if ((await inTime(left)) === false) found = undefined
      }
      asking.abort()
      asOwner()
      // As in roster().
      verified = new Map([[owner, authority]])
      return { members, past: found }
    }
    // Who can share here now, who has shared, who no longer can, and the owner's own records
    // with the notes. It asks only the owner's server. Without a usable list of who shared,
    // `active` is undefined.
    async function standing() {
      asOwner()
      const signal = AbortSignal.timeout(60000)
      const { reader, members, authority } = await access(false, signal)
      const removed = new Map()
      let active
      try {
        active = new Set(await writers(reader, signal, removed))
        if (!active.has(owner)) throw Error('Invalid authority')
      } catch {
        // Nobody may stay a member because of this, so whoever asks has to do without it.
        active = undefined
      }
      asOwner()
      // As in roster(), for a preview that reads the Space right after this.
      verified = new Map([[owner, authority]])
      return { members, active, removed, rows: authority.rows }
    }
    /**
     * What to store so that everything by this person that is there now stays readable, or the
     * reason why that can't be. `held` are the owner's own records. This writes nothing.
     */
    async function keepable(person, held) {
      asOwner()
      const reader = client()
      await register(reader, { signal: AbortSignal.timeout(15000) })
      let state
      try {
        // From here on, only the person's own server can be the reason.
        state = await repoLoader()(reader, person, allow(20000))
      } catch (error) {
        asOwner()
        if (error?.error === 'RepoNotFound') return { reason: 'no-agreement' }
        const large = overLimit.has(error) || overAnswerLimit(error)
        return { reason: large ? 'too-large' : 'unreadable' }
      }
      if (!agreedIn(space, state.rows)) return { reason: 'no-agreement' }
      const rows = await listRows(space, person, state.rows)
      return leavesRoom(held, rows) ? { rows } : { reason: 'too-large' }
    }
    // One after the other, since the last one, the note, gives the others their meaning. Each
    // is a write of its own, because two parts can be too large for one. After an error it
    // isn't known whether that one is there. While the person can share, none has an effect.
    async function store(rows) {
      for (const { rkey, record } of rows) {
        asOwner()
        const cid = (await cidForLex(record)).toString()
        const signal = AbortSignal.timeout(60000)
        const { body } = await client().putRecord(record, rkey, { signal })
        if (body.cid?.toString() !== cid) throw Error('The server stored another record')
      }
    }
    // Only use the authority's authenticated repo, never a claimed author
    // from conversation content. The PDS maintains these reserved records.
    // With `last`, the commit and the members of an earlier look, there is no `authority` in
    // the result if that is still the commit. Everything else is the same.
    async function access(readOnly, signal, load = repoLoader(), last = undefined) {
      if (agent.did !== did) throw denied('Account changed')
      const reader = client()
      await register(reader, { signal })
      const now =
        last && (await reader.getLatestCommit({ repo: owner, signal })).body.commit
      const same = last && sameCommit(now, last.commit)
      const authority = same ? undefined : await authorityOf(load, reader, signal)
      const members = same ? structuredClone(last.members) : membersIn(authority)
      const self = members.find((m) => m.did === did)
      if (!self?.read || (!readOnly && !self.write)) {
        if (self?.read) throw Error('Writer access required')
        const error = denied(readOnly ? 'Project access denied' : 'Writer access required')
        withoutAccess.add(error)
        throw error
      }
      signal.throwIfAborted()
      if (agent.did !== did) throw denied('Account changed')
      if (authority && owner === did) held = authority.rows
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
    // For whoever still has long work to do with a read. It fails if the account may no
    // longer read, or if the members or the choices aren't those of the read.
    const rechecking = (confirm) => async () => {
      await confirm(allow(15000))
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
      const visible = states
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
      const more = { visible, room: limits, swappable: () => false }
      return { result, writer, members, confirm, ...more }
    }
    // Without the notes about former writers, because this view shows nothing by them.
    async function governingRecords(reader, signal) {
      const names = [...governing].filter((name) => name !== formerNote)
      const latest = async () =>
        (await reader.getLatestCommit({ repo: owner, signal })).body.commit
      const commit = await latest()
      const rows = new Map()
      for await (const { ref: at, value } of api.ownPages(names)) {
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
    // The owner's notes about former writers, which only this type of Space has.
    const notesIn = (authority) =>
      ref.spaceType === namespace ? notesOf(space, authority.rows) : new Map()
    // Of whom a verified copy may be kept: whoever can write, and whoever could once, as long
    // as the owner lets readers see what they shared then.
    function storable(members, authority) {
      const repos = writable(members)
      for (const [person, { shown }] of notesIn(authority)) if (shown) repos.add(person)
      return repos
    }
    // Changes with every note. An open page asks for it, since the members stay the same.
    function notesOfRead(authority) {
      const rows = [...authority.rows.values()].filter((r) => r.collection === formerNote)
      if (!rows.length || ref.spaceType !== namespace) return
      const names = rows.map((row) => rowPath(row) + ' ' + row.cid).sort()
      return createHash('sha256').update(names.join('\n')).digest('hex')
    }
    const recall = cache && ((repo) => cache.recall(cached, repo))
    // The owner's archive as members() has just verified it, for the next read alone. That
    // read still gets its own credential, and loads the archive if its commit has changed.
    let verified
    /**
     * The roster read uses the same verified state as a full read. Whoever asks again and
     * again can `keep` the commit and the members, and give them back as the `last` ones.
     * @param {{ last?: Look, keep?: (last: Look) => void }} [options]
     * `notes` changes with what the owner notes about former writers, if there is any.
     * @typedef {{ commit: { rev: string, data: Uint8Array }, notes?: string,
     *   members: { did: string, read: boolean, write: boolean }[] }} Look
     */
    async function roster({ last, keep } = {}) {
      const started = cache?.generation()
      try {
        const signal = allow(60000)
        const load = repoLoader(recall)
        const { members, authority } = await access(true, signal, load, last)
        if (!authority) {
          keep?.(last)
          return members
        }
        const { rev, data } = authority.commit
        const notes = notesOfRead(authority)
        keep?.({
          ...{ commit: { rev, data }, members: structuredClone(members) },
          ...(notes && { notes }),
        })
        if (cache) {
          const writers = storable(members, authority)
          const entry = cache.get(cached)
          const repos = new Map(
            [...(entry?.repos ?? [])].filter(([repo]) => writers.has(repo)),
          )
          const projection = repos.size === entry?.repos.size ? entry.projection : undefined
          repos.set(owner, authority)
          cache.set(cached, { projection, repos }, writers, started)
        }
        verified = new Map([[owner, authority]])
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
        const { projection, stored, state, ...rest } = await read(
          known,
          carry,
          entry,
          options,
        )
        cache?.set(cached, { repos: new Map(carry), projection }, stored, started)
        if (!cache || options.making === undefined) return rest
        const name = JSON.stringify([options.making, state])
        const keep = (form, bytes) => cache.keep(cached, projection, { name, form, bytes })
        return { ...rest, made: cache.made(cached, name), keep }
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
      // What goes along with `extra` and is no part of the project's records.
      const { deleting = false, beside = [] } = options
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, allow(60000)])
      // Leave time to finish when some writers' servers do not answer.
      const waiting = allow(45000)
      try {
        const required = new Set(writing && !deleting ? [owner, did] : [owner])
        const budget = readBudget(required)
        const load = repoLoader(known, budget, verified)
        verified = undefined
        // Whoever may only read now can still delete what they shared before.
        const readOnly = !writing || deleting
        const { reader, members, authority } = await access(readOnly, signal, load)
        // Only now, because the Space has stopped only if the owner's records alone are too
        // large, without what is about to be shared.
        for (const { value } of [...extra, ...beside])
          budget.add(did, 1, recordBytes(value))
        const permitted = writable(members)
        const removed = new Map()
        const repos = await writers(reader, signal, removed)
        if (!repos.includes(owner) || repos.some((repo) => !permitted.has(repo)))
          throw conflict('Writer roster changed')
        const states = new Map([[owner, authority]])
        const limits = new Map()
        // Former writers: those that the server names, and those that the owner noted, because
        // a server may forget a removal. Without a list, nobody asks their server.
        const notes = notesIn(authority)
        const former = new Set([...removed.keys(), ...notes.keys()])
        for (const repo of [...repos, ...(permitted.has(did) ? [did] : [])])
          former.delete(repo)
        const lists = new Map()
        for (const repo of former) {
          const list =
            notes.has(repo) && (await listOf(space, notes.get(repo), authority.rows))
          if (list) lists.set(repo, list)
        }
        // This account's own goes first, and then whoever has the least.
        const listed = (repo) => notes.get(repo).total
        const first = (a, b) =>
          (b === did) - (a === did) || listed(a) - listed(b) || (a < b ? -1 : 1)
        const queue = [...lists.keys()].sort(first)
        // It had at least this many, so it can't fit. Most likely it still has them.
        const fits = (repo) => listed(repo) <= budget.room(repo).records
        // Whose server answers at all shows while the active writers load.
        const answering = whoAnswers(reader, queue.filter(fits), signal)
        // The Space's server lists an account when it hears of a write by it, and again
        // only at the next one if the account couldn't write in between. Until then its
        // records look withdrawn to it. Someone who never wrote has none to miss.
        let unlisted
        // Whether its own server has anything that it shared. Undefined without an answer.
        let shared = false
        const patience = () => AbortSignal.any([signal, waiting, allow(20000)])
        if (permitted.has(did) && !repos.includes(did)) {
          try {
            const { body } = await reader.listRecords({ ...few, signal: patience() })
            shared = body.records.some(isShare)
            // What this read is for gets the account listed again, so take it as listed.
            // The write may continue what is there, and must not send it a second time.
            const known = { rows: authority.rows, removed, members }
            const next = own || (counting && confirmed === idOf(space, known, did))
            if (body.records.length && next) repos.push(did)
            else if (body.records.length) unlisted = 'unlisted'
          } catch (error) {
            signal.throwIfAborted()
            unlisted = 'unavailable'
            shared = error?.error === 'RepoNotFound' ? false : undefined
            const limit = tooMany(error)
            if (limit && !partial) throw error
            if (limit) limits.set(did, limit)
          }
        }
        // This account's own goes first, before silent writers use up the time.
        const others = repos
          .filter((repo) => repo !== owner)
          .sort((a, b) => (b === did) - (a === did))
        // A former writer has a time limit of their own, and never fails the read.
        async function include(repo, former = undefined) {
          const limited = former ?? (required.has(repo) ? signal : patience())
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
            if (limit && repo === did && !partial && !former) throw error
            if (limit) limits.set(repo, limit)
            if (overAnswerLimit(error)) budget.drop(repo)
            else budget.release(repo)
          }
          for (const id of budget.dropped.keys()) states.delete(id)
        }
        for (let i = 0; i < others.length; i += 4)
          await Promise.all(others.slice(i, i + 4).map((repo) => include(repo)))
        for (const repo of budget.again()) await include(repo)
        // What the active writers leave, before anybody who can't write any more takes some.
        const [room, swappable] = [budget.room(did), budget.swappable(did)]
        if (lists.size) {
          budget.settle()
          const { answered, refused } = await answering()
          for (const [repo, limit] of refused) limits.set(repo, limit)
          const all = AbortSignal.any([signal, waiting, allow(15000)])
          const includeFormer = async (repo) => {
            if (all.aborted) return
            if (!fits(repo)) budget.drop(repo, { records: listed(repo), bytes: 0 })
            else if (answered.has(repo))
              await include(repo, AbortSignal.any([all, allow(10000)]))
          }
          for (let i = 0; i < queue.length; i += 4)
            await Promise.all(queue.slice(i, i + 4).map(includeFormer))
          for (const repo of budget.again()) await includeFormer(repo)
        }
        // What readers see of each writer. Only these rows go any further. The whole
        // repositories stay behind for the next check against their commits.
        const visible = new Map()
        const unread = []
        for (const [repo, state] of states) if (!former.has(repo)) visible.set(repo, state)
        for (const [repo, list] of lists) {
          const state = states.get(repo)
          const rows = state && (await shownRows(space, list, state.rows))
          if (rows) visible.set(repo, { rows })
          if (!state) unread.push(repo)
        }
        const kept = [...lists.keys()].filter((repo) => visible.has(repo)).sort()
        // Some of them may write again, and haven't since.
        const again = [...kept, ...unread].filter((repo) => permitted.has(repo)).sort()
        const of = {
          accounts: kept,
          unread: unread.sort(),
          ...(again.length && { writing: again }),
          ...(unread.includes(did) && { own: did }),
        }
        const silent = silentWriters({ kept: of })
        const hidden = [...former]
          .filter((repo) => !visible.has(repo) && !unread.includes(repo))
          .sort()
        carry.clear()
        for (const [repo, state] of states) carry.set(repo, state)
        // The account itself comes first, because an app has to know if that is missing.
        const expected = [...repos, ...unread]
        const missing = [...new Set([did, ...expected])]
          .filter((repo) => (expected.includes(repo) ? !states.has(repo) : unlisted))
          .map((repo) => ({
            repo,
            ...(budget.dropped.has(repo)
              ? { reason: 'too-large' }
              : limits.has(repo)
                ? { reason: 'too-many-requests', ...limits.get(repo) }
                : { reason: repo === did ? (unlisted ?? 'unavailable') : 'unavailable' }),
          }))
        // Diagnostics never add unlisted records to the shared history.
        let ownRows = [...(visible.get(did)?.rows.values() ?? [])]
        async function* allRecords() {
          for (const repo of [...repos, ...kept])
            for (const row of visible.get(repo)?.rows.values() ?? []) {
              if (!collections.includes(row.collection)) continue
              if (due()) await turn()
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
        const commits = (repos) =>
          repos.map((repo) => {
            const commit = states.get(repo)?.commit
            return [repo, commit && [commit.rev, Buffer.from(commit.data).toString('hex')]]
          })
        // The same commit shows less of somebody who can't write any more.
        const version = JSON.stringify([commits(repos), commits(kept)])
        let projection = extra.length ? undefined : entry?.projection
        if (projection?.version !== version)
          projection = {
            version,
            result: await readProject(
              { uri: space, authorize: () => register(reader, { signal }), allRecords },
              { signal },
            ),
          }
        // Callers own their result. The kept copy must not change under them. Whoever makes
        // something to keep shares its records, and can't change them either.
        const { snapshot, revisions, gaps, ...left } = projection.result
        const sharing = cache && options.making !== undefined
        if (sharing)
          for (const row of snapshot.records) {
            if (due()) await turn()
            frozen(row)
          }
        const records = sharing
          ? { ...frozen({ snapshot, gaps }), revisions: new Map(revisions) }
          : { snapshot, revisions, gaps }
        const result = {
          ...(cache && !sharing ? structuredClone(records) : records),
          ...(cache ? structuredClone(left) : left),
        }
        // Whoever can write and isn't listed has no records, unless that look said otherwise.
        if (asksToAgree)
          result.agreement = states.has(did)
            ? agreementState(states.get(did).rows)
            : permitted.has(did) && !repos.includes(did) && !unlisted
              ? 'needed'
              : 'unknown'
        // Only for this account: whether its next write brings back what is hidden now.
        const about = { reader, members, authority, removed }
        const returning = await comingBack(about, shared, signal, known)
        if (returning) result.returning = returning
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
          const now = missing
            .map(({ repo }) => repo)
            .filter((repo) => !silent.includes(repo))
          if (now.length) result.omitted = (result.omitted ?? 0) + now.length
          result.excluded = [...missing, ...(result.excluded ?? [])]
          if (limits.has(did)) result.ownLimit = did
          if (now.length) Object.assign(result, depending(now))
        }
        // Whoever shared something and lost write access, until a new write by them, if nothing
        // of it is shown. That lasts, so it isn't part of what is missing for now. The server
        // tells everyone who reads which accounts these are, but only the owner decided it.
        if (hidden.length)
          result.former = {
            total: hidden.length,
            ...(hidden.includes(did) && { own: true }),
            ...depending(hidden),
            ...(owner === did && { accounts: hidden }),
          }
        // Those of whom something is shown, and those who can't be read now.
        if (kept.length || unread.length)
          result.kept = { ...of, ...(silent.length && depending(silent)) }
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
          let readable = visible.has(did)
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
        // All that a caller gets to know, short enough to compare. The commits stand for the
        // records. A changed commit also ends the form in `cache.set`, but the name has to be
        // enough by itself.
        const { snapshot: _, revisions: __, gaps: ___, ...facts } = result
        const state =
          sharing &&
          createHash('sha256')
            .update(JSON.stringify([version, members, facts]))
            .digest('hex')
        const writer = await confirm(signal)
        // Where the log of this account's repository stood at this read.
        const position = states.get(did)?.commit.rev
        const [stored, noted] = [storable(members, authority), notesOfRead(authority)]
        // Shows a service that this account may read the Space, without naming the account. The
        // credential is as new as this read. Whoever holds records here would take the same
        // proof as a request to their own server, so it is never made out to one of them.
        const people = new Set([owner, did, ...former, ...members.map((m) => m.did)])
        async function present(audience) {
          ensureValidDid(audience)
          if (people.has(audience))
            throw new UsageError(
              'the DID in its entry belongs to an account that is or was in this Space. A search service needs a DID of its own.',
            )
          return (await writer.authorize({ signal: allow(15000) })).headers(audience)
        }
        const more = {
          present,
          projection,
          stored,
          state,
          visible,
          notes: noted,
          room,
          swappable,
          position,
        }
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
    function selection(visible) {
      return (names) => {
        const selected = new Set(names)
        const rows = []
        for (const [repo, state] of visible) {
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
    // With `agrees`, the person has just agreed to the text in agreement.mjs, and the records
    // for that go along if they aren't there. Without it, an account that has to agree is refused.
    // `returns` is the ID of a return whose text the person has read, see `comingBack`.
    async function publish(input, allowed, { agrees = false, returns } = {}) {
      const rows = structuredClone(input)
      const most = agrees ? 198 : 200
      if (!Array.isArray(rows) || !rows.length || rows.length > most)
        throw Error(`Expected 1–${most} new records`)
      const createdAt = new Date().toISOString()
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
          // Too many by a record or two if the agreement is there already.
          const beside = agrees ? agreeing(space, {}, createdAt) : []
          const options = { writing: true, own: true, extra: rows, beside }
          const view = await scan(carry, options)
          const { result: projected, members, writer, confirm, position } = view
          requireConfirmed(projected.returning, returns)
          requireRoom(rows)
          requireUsable(projected, rows)
          const consent = await consentFor(projected, agrees, createdAt)
          // Use a newly authorized client after potentially long validation.
          // The caller can bind consent to this exact set of recipients.
          if (allowed !== undefined && (await allowed(members, projected)) !== true)
            throw new NotApproved()
          operation = 'confirm'
          const approved =
            allowed === undefined ? writer : await confirm(AbortSignal.timeout(60000))
          // A failed response does not prove a failed write.
          operation = 'applyWrites'
          const { value, ...last } = rows.at(-1)
          const cid = (await cidForLex(value)).toString()
          // All of them are written, or none.
          try {
            await createOnce(approved, { ...last, repo: did, cid, position }, () =>
              approved.applyWrites((op) => [
                ...creating(consent),
                ...rows.map(({ value, rkey }) => op.create(value, { rkey })),
              ]),
            )
          } catch (error) {
            // Another device agreed in between, and the server refused everything.
            if (!answered(error) || mayHaveWritten(error) || !(await isThere(consent)))
              throw error
            throw conflict('Agreed on another device meanwhile. Retry.')
          }
        })
      } catch (error) {
        const stage = operation ?? (conflicts.has(error) ? 'confirm' : undefined)
        if (stage && error instanceof Error) operations.set(error, stage)
        throw error
      }
    }
    const asksToAgree = owner !== did && ref.spaceType === namespace
    // Enough to see whether there is anything but the two records about the agreement.
    const few = { repo: did, limit: 3, excludeValues: true }
    const isShare = ({ collection }) => collection !== agreement
    // The return whose text the person has read. Nothing is said of it any more. With
    // `counting`, for a program that needs its own mapping or offer to write at all, the
    // account's records count as listed from then on, as they are after that write.
    let confirmed
    let counting = false
    // What this account's next write brings back, for an account that can write and that the
    // server doesn't list as a writer. Whoever shared something is hidden then, also if no
    // removal is known, because a server can forget it.
    async function comingBack(about, shared, signal, known = undefined) {
      if (shared === false) return
      const { reader, members, authority, removed } = about
      const unknown = { state: 'unknown' }
      if (shared === undefined) return unknown
      const id = idOf(space, { rows: authority.rows, removed, members }, did)
      const back = id === confirmed ? undefined : { state: 'hidden', id }
      const found = noteAbout(space, authority.rows, did)
      const note = found?.shown
      if (!back || (found && !note) || (!found && removed.has(did))) return back
      try {
        if (!note) {
          const { body } = await reader.getLatestCommit({ repo: did, signal })
          return justWritten(body.commit.rev) ? undefined : back
        }
        // Nothing comes back if readers see all of it now. A note can be older than something.
        const { rows } = await repoLoader(known)(reader, did, signal)
        const list = await listOf(space, note, authority.rows)
        const shown = list && (await shownRows(space, list, rows))
        const seen = ([path, row]) => !isShare(row) || shown?.has(path)
        return [...rows].every(seen) ? undefined : back
      } catch (error) {
        signal.throwIfAborted()
        return overLimit.has(error) || overAnswerLimit(error) ? back : unknown
      }
    }
    // The same without reading the records of anybody else.
    async function returning(signal = AbortSignal.timeout(30000)) {
      if (did === owner) return
      const { reader, members, authority } = await access(true, signal, repoLoader(recall))
      const removed = new Map()
      const listed = await writers(reader, signal, removed)
      if (!writable(members).has(did) || listed.includes(did)) return
      const shared = await reader.listRecords({ ...few, signal }).then(
        ({ body }) => body.records.some(isShare),
        (error) => (error?.error === 'RepoNotFound' ? false : undefined),
      )
      return comingBack({ reader, members, authority, removed }, shared, signal)
    }
    // One of this account's own records about its agreement, from its own server.
    async function ownConsent(reader, rkey, signal) {
      try {
        const { body } = await reader.getRecord(agreement, rkey, { repo: did, signal })
        return body.value
      } catch (error) {
        if (!['RecordNotFound', 'RepoNotFound'].includes(error?.error)) throw error
      }
    }
    // Whether this account agreed, by its own server alone. A read of the Space says the same,
    // if it has this account's records.
    async function ownAgreement(signal = AbortSignal.timeout(15000)) {
      if (!asksToAgree) return { state: 'not-asked' }
      const reader = client()
      const [value, asked] = await Promise.all(
        [agreementKey, askedKey].map((rkey) => ownConsent(reader, rkey, signal)),
      )
      let state = value ? 'agreed' : 'needed'
      if (!value && !asked) {
        const one = { repo: did, limit: 1, excludeValues: true, signal }
        const some = await reader.listRecords(one).catch((error) => {
          if (error?.error !== 'RepoNotFound') throw error
        })
        if (some?.body.records.length) state = 'before'
      }
      if (agent.did !== did) throw denied('Account changed')
      return { state, value, asked: !!asked }
    }
    // What to write with a share, so that this account has agreed. The one place that keeps
    // it from sharing without that, whichever command, app or program asks.
    async function consentFor({ agreement: found }, agrees, createdAt) {
      const known = found === 'unknown' || agrees ? await ownAgreement() : { state: found }
      if (!agrees && known.state === 'needed') throw new AgreementNeeded(space)
      const missing = agrees && ['needed', 'before'].includes(known.state)
      return missing ? agreeing(space, known, createdAt) : []
    }
    // The library's own way takes only what every Space of this type has.
    const creating = (rows) => {
      const { create } = lexicons.com.atproto.space.applyWrites
      return rows.map((row) => create.$build(row))
    }
    async function isThere(consent) {
      const signal = AbortSignal.timeout(15000)
      for (const { rkey } of consent)
        if (await ownConsent(client(), rkey, signal)) return true
      return false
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
    async function approved(allowed, { deleting = false, adding = [], shares } = {}) {
      const { result, members, confirm, select, position } =
        justRead(deleting) ??
        (await retrying(async (carry) => {
          const found = await scan(carry, { writing: true, deleting, alone: deleting })
          return { ...found, select: selection(found.visible) }
        }))
      requireConfirmed(result.returning)
      if (shares) await consentFor(result, false)
      if (adding.length) requireRoom(adding)
      if (
        !members.some((m) => m.did === did && (m.write || (deleting && m.read))) ||
        (await allowed(members, result, select)) !== true
      )
        throw Error('Publication was not approved')
      return { writer: await confirm(AbortSignal.timeout(60000)), position }
    }
    // For an account that was told that it has no access. Ask once more, and look up anew
    // where the Space's server is, because an old address can say no as well. Any other
    // answer than a clear no proves nothing. The client can then reach only the account's
    // own server, which needs no credential for the account's own records.
    async function stillWithoutAccess() {
      const reader = client()
      try {
        await authorize(reader, { signal: AbortSignal.timeout(15000), renew: true })
      } catch (error) {
        if (agent.did === did && hasNoAccess(error)) return reader
        throw error
      }
      throw retryable(
        new UsageError(
          'Access to this Space changed just now. Nothing was changed. Run the command again.',
        ),
      )
    }
    async function approvedAlone(allowed) {
      const writer = await stillWithoutAccess()
      if ((await allowed([], structuredClone(ownAlone), () => [])) !== true)
        throw Error('Publication was not approved')
      return { writer }
    }
    const ownAlone = {
      withoutAccess: true,
      snapshot: { space, records: [] },
      revisions: new Map(),
      gaps: [],
      excluded: [],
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
        const { result, members, confirm, notes } = await retrying((carry) =>
          scan(carry, { partial }),
        )
        return { result, members, notes, recheck: rechecking(confirm) }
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
        // Readers never see a report by somebody who can't write any more, and an app has to be
        // able to say that it stopped.
        const shares = name !== appReport
        const { writer, position } = await approved(allowed, { adding, shares })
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
      ownAgreement,
      // Only the agreement, for whoever shares with other sign-ins. The caller has shown the
      // person the text. False if there is one already.
      async agree({ returns } = {}) {
        const signal = AbortSignal.timeout(60000)
        const { reader } = await access(false, signal)
        const position = await reader
          .getLatestCommit({ repo: did, signal })
          .then(({ body }) => body.commit.rev)
          .catch((error) => {
            if (error?.error !== 'RepoNotFound') throw error
          })
        const found = await ownAgreement(signal)
        if (found.state === 'not-asked') throw Error('Nobody has to agree here')
        if (found.state === 'agreed') return false
        requireConfirmed(await returning(signal), returns)
        const writes = agreeing(space, found, new Date().toISOString())
        const { value, ...last } = writes.at(-1)
        const cid = (await cidForLex(value)).toString()
        try {
          await createOnce(reader, { ...last, repo: did, cid, position }, () =>
            reader.applyWrites(() => creating(writes)),
          )
          return true
        } catch (error) {
          // If this fails too, it must not hide the first error, which can say that it may be there.
          const standing = answered(error) && (await ownAgreement().catch(() => undefined))
          if (standing?.state === 'agreed') return false
          if (error instanceof Error) operations.set(error, 'applyWrites')
          // Without a clear answer, it can be there.
          throw answered(error) ? error : afterSending(error)
        }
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
      // The same for several kinds, without asking the Space's server for access. So whoever
      // calls this has to know what that server says. If the repository is too large to
      // check against its commit, its records come page by page.
      async ownRows(names) {
        const signal = AbortSignal.timeout(60000)
        try {
          const state = await repoLoader()(client(), did, signal)
          if (agent.did !== did) throw denied('Account changed')
          return selection(new Map([[did, state]]))(names)
        } catch (error) {
          // An account that never shared anything here has no repository for this Space.
          if (error?.error === 'RepoNotFound') return []
          if (!overLimit.has(error) && !overAnswerLimit(error)) throw error
        }
        const rows = []
        for await (const { ref, value } of api.ownPages(names)) rows.push({ ref, value })
        return rows
      },
      // What an account without access can still have: a view without anything by others. It
      // fails if the Space's server doesn't refuse access once more.
      async withoutAccess() {
        await stillWithoutAccess()
        return { result: structuredClone(ownAlone), members: [], select: () => [] }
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
      // result is how many of the keys were sent. An account that has no access deletes only if
      // that is so just before, too, and `allowed` gets a view without anything by others.
      async withdraw(name, keys, allowed, more = () => true, { refused = false } = {}) {
        const own = collections.includes(name) || applicationCollection(name)
        const agreed = name === agreement && String(keys) === agreementKey
        if (!(own || agreed || name === appReport) || !keys.length)
          throw Error('Invalid withdrawal')
        const left = [...keys]
        const { writer } = refused
          ? await approvedAlone(allowed)
          : await approved(allowed, { deleting: true })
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
      // `making` names what the caller makes of this read. If the cache has it from a read with
      // the very same state, `made` is that, and the records of apps are left out. Otherwise
      // `keep(form, bytes)` keeps it for the next read.
      async snapshotWithCollections(schemas, discover, { partial, alone, making } = {}) {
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
          const found = await scan(carry, { partial, alone, making })
          const { result, members, confirm, room, swappable, position } = found
          const { visible, notes, made, keep, present } = found
          const select = selection(found.visible)
          latest = { started, result, members, confirm, position, select }
          const recheck = rechecking(confirm)
          const more = { room, swappable, position, recheck, notes, present }
          if (made) return { result, members, made, ...more }
          const selected = new Map(initial)
          if (discover) {
            for (const schema of discover(select)) add(selected, schema)
          }
          const additional = []
          let invalid = 0
          // Only the listed, verified repositories of this attempt, and of a former writer
          // only what is shown. Membership was confirmed again after they were read.
          for (const [repo, { rows }] of visible) {
            for (const { collection, rkey, record, cid } of rows.values()) {
              const schema = selected.get(collection)
              if (!schema) continue
              if (due()) await turn()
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
          return { result, members, additional, invalid, ...more, ...(keep && { keep }) }
        })
      },
      async registration(signal) {
        if (owner === did) throw Error('Authority cannot repair itself')
        const { reader, members, authority } = await access(false, signal)
        const removed = new Map()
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
      returning: () => returning(),
      // For every write from here on, by whoever calls none of them with `returns`.
      confirmReturn(id, forProgram = false) {
        confirmed = id
        counting = forProgram && !!id
      },
      standing,
      membersAnd,
      keepable,
      store,
    }
    return api
  }
  return { did, resolve, create, open }
}
