import {
  namespace,
  legacyNamespace,
  collectionsForType,
  collectionsFor,
} from './namespace.mjs'
import { l } from '@atproto/lex-schema'
import { due, turn } from './turns.mjs'
import { cut, edges, identity, isCut, reconstruct, reconstructInTurns } from './model.mjs'

const string = l.string()
const reference = {
  space: l.string({ format: 'space-ref' }),
  repo: l.string({ format: 'did' }),
  collection: l.string({ format: 'nsid' }),
  rkey: l.string({ format: 'record-key' }),
}
const cidString = l.string({ format: 'cid' })
const pinned = l.object({ ...reference, cid: cidString })
const citations = l.array(pinned, { minLength: 1, maxLength: 64 })
const createdAt = l.string({ format: 'datetime' })
const thread = l.object(reference)
export { namespace }
export const collections = collectionsForType(namespace)
export const project = schemaFor(namespace)
const legacyProject = schemaFor(legacyNamespace)
export function projectFor(type) {
  if (type === legacyNamespace) return legacyProject
  if (type === namespace) return project
  throw Error('Expected a canonical Droidspace project reference')
}
function schemaFor(type) {
  const collections = collectionsForType(type)
  return l.space('any', type, [
    l.record('any', collections[0], l.object({ createdAt, title: string })),
    l.record(
      'any',
      collections[1],
      l.object({
        createdAt,
        thread,
        speaker: string,
        text: string,
        kind: string,
        replyTo: l.optional(pinned),
        citations: l.optional(citations),
        to: l.optional(l.array(l.string({ format: 'did' }))),
      }),
    ),
    l.record(
      'any',
      collections[2],
      l.object({ createdAt, thread, repository: string, oid: string, citations }),
    ),
  ])
}

// Pin against the revisions reviewed by the writer. Never look up a newer
// revision to silently repair a stale reference at send time.
export function pin(value, revisions) {
  const result = structuredClone(value)
  for (const { target } of edges(result)) {
    const cid = revisions.get(identity(target))
    if (!cid || target.cid) throw Error('Expected reviewed revision')
    target.cid = cid
  }
  return result
}

// Find the records that cannot be shown beside the rest. A record is judged by
// its own content, or by a claim it makes about another record. It can never
// cause an unrelated record, or the target of its claim, to be left out.
async function unusable(space, records) {
  const bad = new Map()
  const index = new Map()
  for (const row of records) {
    if (due()) await turn()
    const id = identity({ space, ...row })
    try {
      reconstruct({ space, records: [row] })
      index.set(id, row)
    } catch {
      bad.set(id, 'invalid')
    }
  }
  for (const [id, { value }] of index) {
    const parent = value.replyTo && index.get(identity(value.replyTo))
    if (parent && identity(parent.value.thread) !== identity(value.thread))
      bad.set(id, 'cross-thread')
  }
  return bad
}

// The local tools expect logical references. Project to that format only
// after checking every historical edge against this authorized snapshot. An edge
// to a revision that isn't there any more is cut, and its record stays.
// Records that fail are left out and listed. A publication reads the same view
// with its new records in it, and requires those and their targets to be there.
export async function readProject(client, { signal } = {}) {
  await client.authorize({ signal })
  const omitted = new Map()
  let count = 0
  const space = client.uri.toString()
  const collections = collectionsFor(space)
  let records = []
  const revisions = new Map()
  for await (const item of client.allRecords({ signal })) {
    signal?.throwIfAborted()
    if (++count > 50000) throw Error('Project record limit exceeded')
    if (!collections.includes(item.collection)) continue
    const { repo, collection, rkey, cid, record } = item
    const id = identity({ space, repo, collection, rkey })
    const revision = cid.toString()
    // These come from the verified archive, not from what a writer wrote.
    if (!cidString.matches(revision) || revisions.has(id))
      throw Error('Invalid or duplicate revision')
    revisions.set(id, revision)
    if (item.valid === true)
      records.push({ repo, collection, rkey, value: structuredClone(record) })
    else omitted.set(id, 'invalid')
  }
  for (const row of records) {
    if (due()) await turn()
    for (const { target } of edges(row.value)) {
      const actual = revisions.get(identity(target))
      // Only this reader cuts, never whoever wrote the record.
      if (!cidString.matches(target.cid) || isCut(target))
        omitted.set(identity({ space, ...row }), 'invalid')
      else if (actual && actual !== target.cid) Object.assign(target, cut(target))
      delete target.cid
    }
  }
  const drop = () => {
    for (const id of omitted.keys()) revisions.delete(id)
    records = records.filter((row) => revisions.has(identity({ space, ...row })))
  }
  if (omitted.size) drop()
  signal?.throwIfAborted()
  let projected
  try {
    projected = await reconstructInTurns({ space, records })
  } catch {
    signal?.throwIfAborted()
    for (const [id, reason] of await unusable(space, records)) omitted.set(id, reason)
    drop()
    projected = await reconstructInTurns({ space, records })
  }
  const { records: sorted, gaps } = projected
  const result = { snapshot: { space, records: sorted }, revisions, gaps }
  if (omitted.size) {
    result.omitted = omitted.size
    result.excluded = [...omitted].map(([id, reason]) => {
      const [, repo, collection, rkey] = JSON.parse(id)
      return { repo, collection, rkey, reason }
    })
  }
  return result
}
