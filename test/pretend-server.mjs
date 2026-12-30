// An account server in this process, for tests that need many Spaces and people but no real
// server. All accounts live on it. What it answers is what the SDK checks on a real one:
// archives with their set hashes, commits and records with a MAC for each request, and
// credentials for exactly one person and Space.
import { randomBytes } from 'node:crypto'
import { P256Keypair } from '@atproto/crypto'
import { jsonToLex, lexToJson } from '@atproto/lex-json'
import * as space from '@atproto/space'
import { fromAgent } from '../src/transport.mjs'

const policyType = 'com.atproto.space.policy'
const memberType = 'com.atproto.memberspace.member'
const digits = '234567abcdefghijklmnopqrstuvwxyz'
// A revision, as servers number them. It only has to grow.
const start = 1767225600000000n
function revision(n) {
  let left = (start + BigInt(n)) << 10n
  let text = ''
  for (let i = 0; i < 13; i++, left >>= 5n) text = digits[Number(left & 31n)] + text
  return text
}
const path = (collection, rkey) => collection + '/' + rkey
const order = (a, b) => (path(a.collection, a.rkey) < path(b.collection, b.rkey) ? -1 : 1)

class Refused extends Error {
  constructor(error, status = 400) {
    super(error)
    Object.assign(this, { error, status })
  }
}
const need = (ok, error, status) => {
  if (!ok) throw new Refused(error, status)
}

export async function pretendServer({ origin = 'https://pds.example.org' } = {}) {
  const keys = new Map()
  const spaces = new Map()
  // Who a token was made for. A delegation token works once.
  const delegations = new Map()
  const credentials = new Map()
  const asked = []
  let last = 0

  const ownerOf = (uri) => uri.split('/')[1]
  function found(uri) {
    const it = spaces.get(uri)
    need(it, 'SpaceNotFound')
    need(!it.deleted, 'SpaceDeleted')
    return it
  }
  function members(uri) {
    const list = new Map([[ownerOf(uri), { read: true, write: true }]])
    for (const { collection, rkey, record } of repoOf(uri, ownerOf(uri)).rows.values())
      if (collection === memberType)
        list.set(rkey, { read: record.read, write: record.write })
    return list
  }
  function repoOf(uri, did) {
    const repo = found(uri).repos.get(did)
    need(repo, 'RepoNotFound')
    return repo
  }

  /** One commit with these changes: `[collection, rkey, record]`, without a record to delete. */
  async function write(uri, did, changes) {
    const it = found(uri)
    const now = it.repos.get(did) ?? { rows: new Map(), log: [] }
    const rows = new Map(now.rows)
    const set = space.RepoCommit.fromState(now.state)
    const rev = revision(++last)
    const ops = []
    for (const [collection, rkey, value] of changes) {
      const at = path(collection, rkey)
      const prior = rows.get(at)
      const record = value && { $type: collection, ...value }
      const row = record && {
        ...(await space.serializeRecord(collection, rkey, record)),
        record,
      }
      if (row && prior?.cid.equals(row.cid)) continue
      need(row || prior, 'RecordNotFound')
      if (prior) set.remove(collection, rkey, prior.cid)
      if (row) set.add(collection, rkey, row.cid)
      row ? rows.set(at, row) : rows.delete(at)
      ops.push({ rev, collection, rkey, cid: row?.cid ?? null, prev: prior?.cid ?? null })
    }
    if (!ops.length && it.repos.has(did)) return now.commit
    const commit = set.toCommit({ repo: did, space: uri, rev })
    // A Map keeps the order in which something was added, and listWriters goes by that.
    it.repos.delete(did)
    it.repos.set(did, {
      rows,
      commit,
      state: set.setHash.state(),
      log: [...now.log, ...ops],
    })
    return commit
  }
  async function archive(repo) {
    if (repo.archive) return repo.archive
    const parts = []
    const rows = [...repo.rows.values()].sort(order)
    for await (const part of space.writeRepoStar(repo.commit, rows)) parts.push(part)
    return (repo.archive = Buffer.concat(parts))
  }
  const page = (list, query, normal) => {
    const from = Number(query.get('cursor') ?? 0)
    const to = from + Number(query.get('limit') ?? normal)
    return { part: list.slice(from, to), ...(to < list.length && { cursor: String(to) }) }
  }
  const shown = (query, record) =>
    record && query.get('excludeValues') !== 'true' && { value: record }

  const reads = {
    listWriters(query) {
      const uri = query.get('space')
      const all = []
      for (const [repo, { commit }] of found(uri).repos)
        all.push({
          $type: 'com.atproto.space.defs#repoWrite',
          ...{ repo, repoRev: commit.rev, data: commit.data, spaceRev: commit.rev },
        })
      for (const [repo, spaceRev] of found(uri).removed)
        all.push({ $type: 'com.atproto.space.defs#repoRemoved', repo, spaceRev })
      const { part, cursor } = page(all, query, 100)
      return { repos: part, ...(cursor && { cursor }) }
    },
    getLatestCommit: (_, repo) => ({ commit: repo.commit }),
    listRecords(query, { rows }) {
      const only = query.get('collection')
      const all = [...rows.values()].filter((r) => !only || r.collection === only)
      const { part, cursor } = page(all.sort(order), query, 50)
      const records = part.map(({ collection, rkey, cid, record }) => ({
        ...{ collection, rkey, cid: cid.toString() },
        ...shown(query, record),
      }))
      return { records, ...(cursor && { cursor }) }
    },
    listRepoOps(query, { rows, log, commit }) {
      const since = query.get('since') ?? ''
      const { part, cursor } = page(
        log.filter((op) => op.rev > since),
        query,
        100,
      )
      const ops = part.map(({ cid, prev, ...op }) => {
        const row = rows.get(path(op.collection, op.rkey))
        const current = cid && row?.cid.equals(cid) && row.record
        return {
          ...{ ...op, cid: cid?.toString() ?? null, prev: prev?.toString() ?? null },
          ...shown(query, current),
        }
      })
      return { ops, commit, ...(cursor && { cursor }) }
    },
    getRecord(query, { rows }) {
      const [collection, rkey] = [query.get('collection'), query.get('rkey')]
      const row = rows.get(path(collection, rkey))
      need(row, 'RecordNotFound')
      const uri = [query.get('space'), query.get('repo'), collection, rkey].join('/')
      return { uri, cid: row.cid.toString(), value: row.record }
    },
  }
  // What only the account itself can ask of its own server.
  const own = {
    getDelegationToken(did, query) {
      const token = randomBytes(16).toString('hex')
      delegations.set(token, { did, space: query.get('space') })
      return { token }
    },
    getSpace: (did, query) => {
      const uri = query.get('space')
      need(ownerOf(uri) === did, 'NotAuthorized')
      const { record } = repoOf(uri, did).rows.get(path(policyType, 'self'))
      return { space: uri, policy: record.policy }
    },
    async createSpace(did, _, { spaceType, skey, policy }) {
      const uri = ['at:space', did, spaceType, skey].join('/')
      need(!spaces.has(uri), 'SpaceAlreadyExists')
      await create(uri, policy)
      return { space: uri }
    },
    async putMembers(did, _, { space: uri, members }) {
      need(ownerOf(uri) === did, 'NotAuthorized')
      await admit(uri, members)
      return {}
    },
    async removeMembers(did, _, { space: uri, dids }) {
      need(ownerOf(uri) === did, 'NotAuthorized')
      await dismiss(uri, dids)
      return {}
    },
    async putRecord(did, _, { space: uri, collection, rkey, record }) {
      mayWrite(uri, did)
      const { $type, ...value } = record
      await write(uri, did, [[collection, rkey, value]])
      const { cid } = repoOf(uri, did).rows.get(path(collection, rkey))
      return { uri: [uri, did, collection, rkey].join('/'), cid: cid.toString() }
    },
    async deleteRecord(did, _, { space: uri, collection, rkey }) {
      await write(uri, did, [[collection, rkey]])
      return {}
    },
    async applyWrites(did, _, { space: uri, writes }) {
      mayWrite(uri, did)
      const changes = writes.map(({ collection, rkey, value }) => {
        const { $type, ...rest } = value ?? {}
        return [collection, rkey, value && rest]
      })
      await write(uri, did, changes)
      return {}
    },
  }
  own.createRecord = own.putRecord
  function mayWrite(uri, did) {
    need(members(uri).get(did)?.write, 'NotAuthorized')
  }

  async function authorize({ space: uri, credentialKey, delegationToken }) {
    const token = delegations.get(delegationToken)
    delegations.delete(delegationToken)
    need(token && token.space === uri, 'InvalidDelegationToken', 401)
    const it = spaces.get(uri)
    // Whoever may not know about a Space hears the same as if there were none.
    need(it && (it.deleted || members(uri).get(token.did)?.read), 'SpaceNotFound')
    need(!it.deleted, 'SpaceDeleted')
    const iss = ownerOf(uri)
    const credential = await space.createSpaceCredential({
      ...{ iss, sub: uri, keyId: credentialKey, keypair: keys.get(iss) },
    })
    credentials.set(credential, { did: token.did, space: uri })
    return { credential }
  }

  // Every request ends here, as `did` or with a credential.
  async function answer(did, target, init = {}) {
    const request = new Request(new URL(target, origin), init)
    const url = new URL(request.url)
    need(url.origin === origin, 'Unknown server', 502)
    const method = url.pathname.split('.').at(-1)
    const query = url.searchParams
    asked.push({ method, did, space: query.get('space'), repo: query.get('repo') })
    const text = await request.text()
    const input = text ? jsonToLex(JSON.parse(text)) : undefined
    if (method === 'authorizeSpaceSync') return Response.json(await authorize(input))
    if (did && own[method]) {
      need(!input?.repo || input.repo === did, 'NotAuthorized')
      return Response.json(lexToJson(await own[method](did, query, input)))
    }
    const uri = query.get('space')
    const header = /^Atproto-Space-Credential (.+)$/.exec(
      request.headers.get('authorization') ?? '',
    )
    const credential = credentials.get(header?.[1])
    need(
      did ? query.get('repo') === did : credential?.space === uri,
      'AuthenticationRequired',
      401,
    )
    const repo = query.has('repo') ? repoOf(uri, query.get('repo')) : undefined
    if (method === 'getRepo')
      return new Response(await archive(repo), {
        headers: {
          'content-type': 'application/vnd.dasl.star',
          ...mac(request, query, repo),
        },
      })
    need(reads[method], 'MethodNotImplemented', 501)
    const body = await reads[method](query, repo)
    return Response.json(lexToJson(body), { headers: mac(request, query, repo, body) })
  }
  function mac(request, query, repo, body) {
    const given = request.headers.get('accept-signature') ?? undefined
    for (const [profile, sign] of [
      [
        space.COMMIT_MAC_PROFILE,
        (params) => space.createCommitMacHeaders(repo.commit, params),
      ],
      [
        space.RECORD_MAC_PROFILE,
        (params) => space.createRecordMacHeaders(body.uri, body.cid, params),
      ],
    ]) {
      const wanted = repo && space.parseMacRequest(given, profile)
      if (!wanted) continue
      const sharedSecret = space.decapsulate(keys.get(query.get('repo')), wanted.keyShare)
      return sign({ ...wanted, sharedSecret }).headers
    }
    return {}
  }
  const refusing = async (did, target, init) => {
    init?.signal?.throwIfAborted()
    try {
      return await answer(did, target, init)
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      const { status } = error
      return Response.json({ error: error.error, message: error.message }, { status })
    }
  }

  const document = (did) => ({
    '@context': ['https://www.w3.org/ns/did/v1'],
    id: did,
    verificationMethod: [
      {
        ...{ id: did + '#atproto_kem', type: 'Multikey', controller: did },
        publicKeyMultibase: keys.get(did).did().slice('did:key:'.length),
      },
    ],
    service: [
      {
        ...{ id: did + '#atproto_pds', type: 'AtprotoPersonalDataServer' },
        serviceEndpoint: origin,
      },
    ],
  })
  const didResolver = {
    resolve: async (did) => {
      if (!keys.has(did)) throw Error('Unknown account')
      return document(did)
    },
  }

  async function create(uri, policy) {
    spaces.set(uri, { repos: new Map(), removed: new Map() })
    await write(uri, ownerOf(uri), [
      [
        policyType,
        'self',
        {
          policy: policy ?? {
            $type: 'com.atproto.memberspace.policy',
            ...{ publicRead: false, publicWrite: false },
            ...{ publishMembers: true, publishPolicy: true },
          },
        },
      ],
    ])
  }
  async function admit(uri, members) {
    for (const { did, write } of members) if (write) found(uri).removed.delete(did)
    await write(
      uri,
      ownerOf(uri),
      members.map(({ did, read = true, write = false }) => [
        ...[memberType, did, { read, write }],
      ]),
    )
  }
  async function dismiss(uri, dids) {
    const listed = members(uri)
    const there = dids.filter((did) => listed.has(did))
    await write(
      uri,
      ownerOf(uri),
      there.map((did) => [memberType, did]),
    )
    // Their records stay where they are, but the Space no longer names them as a writer.
    for (const did of there)
      if (found(uri).repos.has(did)) found(uri).removed.set(did, revision(++last))
  }

  return {
    origin,
    // Every request, with the person if it came through their sign-in.
    asked,
    async person(did) {
      if (!keys.has(did)) keys.set(did, await P256Keypair.create())
      return did
    },
    document,
    /** What src/transport.mjs makes of a signed-in account. */
    account(did) {
      const fetchHandler = (target, init) => refusing(did, target, init)
      const fetch = (target, init) => refusing(null, target, init)
      return fromAgent({ did, fetchHandler }, { fetch, didResolver })
    },
    ...{ create, admit, dismiss, write },
    cid: (uri, did, collection, rkey) =>
      repoOf(uri, did).rows.get(path(collection, rkey)).cid.toString(),
    remove(uri) {
      spaces.get(uri).deleted = true
    },
  }
}
