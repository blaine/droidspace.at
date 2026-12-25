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
  appInstallation,
} from './namespace.mjs'
import { cacheKey } from './cache.mjs'
import { projectFor, project, readProject } from './wire.mjs'
import { identity } from './model.mjs'
import { refusal } from './refusal.mjs'
import { requireUsable } from './left-out.mjs'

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
    await reader.authorize(options)
  } catch (error) {
    if (refusals.has(error?.error)) denials.add(refusal(error))
    throw error
  }
}
// The Space's server waits longer than this for a console that does not answer.
const registrationTimeout = 5000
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

const limits = { records: 50000, bytes: 64 * 1024 * 1024 }
const limitExceeded = () => Error('Project read limit exceeded')
// All repositories in a read share one budget, including any still arriving.
// Given the repositories that must stay, the largest of the others is dropped.
function readBudget(required) {
  const used = new Map()
  const dropped = new Set()
  const total = { records: 0, bytes: 0 }
  const share = (use) => Math.max(use.records / limits.records, use.bytes / limits.bytes)
  function release(repo) {
    const use = used.get(repo)
    if (!use) return
    total.records -= use.records
    total.bytes -= use.bytes
    used.delete(repo)
  }
  function add(repo, records, bytes) {
    if (dropped.has(repo)) throw limitExceeded()
    const use = used.get(repo) ?? { records: 0, bytes: 0 }
    used.set(repo, use)
    use.records += records
    use.bytes += bytes
    total.records += records
    total.bytes += bytes
    while (share(total) > 1) {
      const [largest] = [...used]
        .filter(([id]) => !required?.has(id))
        .sort((a, b) => share(b[1]) - share(a[1]))
      if (!required || !largest) throw limitExceeded()
      dropped.add(largest[0])
      release(largest[0])
    }
    if (dropped.has(repo)) throw limitExceeded()
  }
  return { add, release, dropped }
}

const rowPath = ({ collection, rkey }) => collection + '/' + rkey
const recordBytes = (record) => Buffer.byteLength(JSON.stringify(record))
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
  const guarded = createSafeFetch({ responseMaxSize: 32 * 1024 * 1024 })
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
export function fromAgent(agent, options) {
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
      const authority = await load(reader, owner, signal)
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
      const self = members.find((m) => m.did === did)
      if (!self?.read || (!readOnly && !self.write))
        throw self?.read
          ? Error('Writer access required')
          : denied(readOnly ? 'Project access denied' : 'Writer access required')
      signal.throwIfAborted()
      if (agent.did !== did) throw denied('Account changed')
      return { reader, members, authority }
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
        throw error
      }
    }
    // Reading and publishing share one view, in which a bad record or a writer
    // who cannot be read is left out. The owner's repository never is, and
    // neither is the account's own when it is about to write.
    async function read(known, carry, entry, { writing = false, extra = [], probe }) {
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])
      // Leave time to finish when some writers' servers do not answer.
      const waiting = AbortSignal.timeout(45000)
      try {
        const required = new Set(writing ? [owner, did] : [owner])
        const budget = readBudget(required)
        for (const { value } of extra) budget.add(did, 1, recordBytes(value))
        const load = repoLoader(known, budget)
        const { reader, members, authority } = await access(!writing, signal, load)
        const permitted = writable(members)
        const repos = await writers(reader, signal)
        if (!repos.includes(owner) || repos.some((repo) => !permitted.has(repo)))
          throw conflict('Writer roster changed')
        const states = new Map([[owner, authority]])
        // This account's own goes first, before silent writers use up the time.
        const others = repos
          .filter((repo) => repo !== owner)
          .sort((a, b) => (b === did) - (a === did))
        for (let i = 0; i < others.length; i += 4)
          await Promise.all(
            others.slice(i, i + 4).map(async (repo) => {
              const limited = required.has(repo)
                ? signal
                : AbortSignal.any([signal, waiting, AbortSignal.timeout(20000)])
              try {
                const state = await load(reader, repo, limited)
                if (!budget.dropped.has(repo)) states.set(repo, state)
              } catch (error) {
                signal.throwIfAborted()
                // One writer's server cannot withhold everyone else's history.
                if (required.has(repo)) throw error
                budget.release(repo)
              }
              for (const id of budget.dropped) states.delete(id)
            }),
          )
        carry.clear()
        for (const [repo, state] of states) carry.set(repo, state)
        const missing = repos
          .filter((repo) => !states.has(repo))
          .map((repo) => ({
            repo,
            reason: budget.dropped.has(repo) ? 'too-large' : 'unavailable',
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
        if (missing.length) {
          result.unavailable = missing.length
          result.omitted = (result.omitted ?? 0) + missing.length
          result.excluded = [...missing, ...(result.excluded ?? [])]
        }
        if (extra.length) projection = entry?.projection
        // Reauthorize independently after a potentially long multi-PDS read.
        async function confirm(signal) {
          const fresh = client()
          await register(fresh, { signal, renew: true })
          const {
            body: { commit },
          } = await fresh.getLatestCommit({ repo: owner, signal })
          if (agent.did !== did) throw denied('Account changed')
          // The owner's messages share a repository with the roster. A changed
          // roster, policy or lens selection invalidates the previous read.
          if (
            commit.rev !== authority.commit.rev ||
            !Buffer.from(commit.data).equals(authority.commit.data)
          ) {
            const latest = await repoLoader(async () => authority)(fresh, owner, signal)
            if (!sameAccess(authority, latest))
              throw conflict('Project changed during sync. Refresh and retry.')
          }
          signal.throwIfAborted()
          return fresh
        }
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
        return { result, writer, members, confirm, projection }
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
    async function snapshot(probe = undefined) {
      return (await retrying((carry) => scan(carry, { probe }))).result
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
          const view = await scan(carry, { writing: true, extra: rows })
          const { result: projected, members, writer, confirm } = view
          requireUsable(projected, rows)
          // Use a newly authorized client after potentially long validation.
          // The caller can bind consent to this exact set of recipients.
          if (allowed !== undefined && (await allowed(members, projected)) !== true)
            throw Error('Publication was not approved')
          operation = 'confirm'
          const approved =
            allowed === undefined ? writer : await confirm(AbortSignal.timeout(60000))
          // Never repeated. A failed response does not prove a failed write.
          operation = 'applyWrites'
          await approved.applyWrites((op) =>
            rows.map(({ value, rkey }) => op.create(value, { rkey })),
          )
        })
      } catch (error) {
        const stage = operation ?? (conflicts.has(error) ? 'confirm' : undefined)
        if (stage && error instanceof Error) operations.set(error, stage)
        throw error
      }
    }
    // Check a review of one's own write against a fresh scan, just before it.
    async function approved(allowed) {
      const { result, members, confirm, select } = await retrying(async (carry) => ({
        ...(await scan(carry, { writing: true })),
        select: selection(carry),
      }))
      if (
        !members.some((member) => member.did === did && member.write) ||
        (await allowed(members, result, select)) !== true
      )
        throw Error('Publication was not approved')
      return confirm(AbortSignal.timeout(60000))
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
    return {
      snapshot,
      async snapshotWithMembers() {
        const { result, members } = await retrying((carry) => scan(carry))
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
      // and roster against a fresh scan. Never retry a network write. The view
      // can lack other writers, so "allowed" must check whatever the record needs.
      async createAdditional(schema, key, input, allowed, releasePin) {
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
        const writer = await approved(allowed)
        if (releasePin) await currentRelease(writer, releasePin)
        const { body } = await writer.createRecord(value, key)
        if (body.cid.toString() !== cid) throw Error('Unexpected record revision')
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
      // The server allows 200 deletes in one write, and makes all of them or none.
      // The last write is a full one, so the caller puts first what can go first.
      // Never repeated. Only a new read shows what is left.
      async withdraw(name, keys, allowed) {
        if (!(collections.includes(name) || applicationCollection(name)) || !keys.length)
          throw Error('Invalid withdrawal')
        const left = [...keys]
        const writer = await approved(allowed)
        const { delete: remove } = lexicons.com.atproto.space.applyWrites
        try {
          while (left.length) {
            const batch = left.splice(0, left.length % 200 || 200)
            await writer.applyWrites(() =>
              batch.map((rkey) => remove.$build({ collection: name, rkey })),
            )
          }
        } catch (error) {
          if (error instanceof Error) operations.set(error, 'applyWrites')
          throw error
        }
      },
      // Opt-in, local schemas only. Keep foreign data out of the native
      // projection and never perform a second, differently authorized scan.
      async snapshotWithCollections(schemas, discover) {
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
          const { result, members } = await scan(carry)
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
          return { result, members, additional, invalid }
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
    }
  }
  return { did, resolve, create, open }
}
