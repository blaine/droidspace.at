// Project-scoped lens distribution. Only the verified authority repo can
// select a release. A publisher's collection, title or declared actor never
// establishes authority. No executable code or network locations are read.
import { createHash } from 'node:crypto'
import { SpaceRef, isValidDid } from '@atproto/syntax'
import { l } from '@atproto/lex-schema'
import { parseDocument } from './lenses.mjs'
import {
  applicationCollection,
  releaseCollection,
  installationCollection,
  namespace,
} from './namespace.mjs'

export const releaseSchema = l.record(
  'any',
  releaseCollection,
  l.object({
    space: l.string({ format: 'space-ref' }),
    document: l.string(),
  }),
)
const cid = l.string({ format: 'cid' })
const hex = /^[a-f0-9]{64}$/
export const installationSchema = l.record(
  'any',
  installationCollection,
  l.object({
    space: l.string({ format: 'space-ref' }),
    collection: l.string({ format: 'nsid' }),
    sequence: l.integer(),
    previous: l.string(),
    enabled: l.boolean(),
    publisher: l.string({ format: 'did' }),
    digest: l.string(),
    version: l.integer(),
    releaseCid: cid,
  }),
)
export const catalogNames = [releaseCollection, installationCollection]
export const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const installationKey = (name, sequence) => hash(name.toLowerCase()) + '-' + sequence
const key = (publisher, digest) => publisher + '/' + digest
const pin = ({ collection, publisher, digest, version, releaseCid }) => ({
  collection,
  publisher,
  digest,
  version,
  releaseCid,
})
export function release(space, json) {
  const { document, lenses } = parseDocument(json)
  if (lenses.length !== 1) throw Error('One release per lens')
  const [lens] = lenses
  return {
    value: { $type: releaseCollection, space, document: JSON.stringify(document) },
    lens,
    document,
  }
}
export function nextInstallation(space, selected, head, enabled) {
  return {
    $type: installationCollection,
    space,
    ...pin(selected),
    sequence: (head?.sequence ?? 0) + 1,
    previous: head?.cid ?? '',
    enabled,
  }
}

// Rebuild from verified rows on every read, independent of traversal order.
// A sequential create key prevents two reviews from overwriting each other.
// A broken chain must not re-enable an earlier revision by accident.
export function catalog(space, rows, local = []) {
  const ref = SpaceRef.parse(space)
  const releases = new Map(),
    groups = new Map(),
    heads = new Map(),
    selected = new Map()
  const blocked = new Set()
  const checkpoints = new Map()
  const entries = [],
    active = []
  let invalid = 0
  for (const { ref: location, value } of rows) {
    if (ref.spaceType !== namespace || location.space !== space) continue
    if (location.collection === releaseCollection) {
      try {
        if (
          !releaseSchema.matches(value) ||
          value.space !== space ||
          !isValidDid(location.repo) ||
          !cid.matches(location.cid) ||
          Object.keys(value).length !== 3
        )
          throw Error()
        const { lens, document } = release(space, value.document)
        if (location.rkey !== lens.digest) throw Error()
        const { collection, version, digest } = lens
        const publisher = location.repo
        releases.set(key(publisher, digest), {
          collection,
          version,
          digest,
          publisher,
          releaseCid: location.cid,
          lens,
          document,
        })
      } catch {
        invalid++
      }
    } else if (
      location.collection === installationCollection &&
      location.repo === ref.spaceDid
    ) {
      const prefix = location.rkey.slice(0, 64)
      // The current checkpoint is an exact copy of the last event. Its
      // own verified CID must match, even if an event was removed.
      if (location.rkey === prefix && hex.test(prefix)) {
        checkpoints.set(prefix, location.cid)
        continue
      }
      if (
        !installationSchema.matches(value) ||
        value.space !== space ||
        Object.keys(value).length !== 10 ||
        !applicationCollection(value.collection) ||
        !Number.isSafeInteger(value.sequence) ||
        value.sequence < 1 ||
        value.version < 1 ||
        !Number.isSafeInteger(value.version) ||
        !hex.test(value.digest) ||
        !cid.matches(location.cid) ||
        installationKey(value.collection, value.sequence) !== location.rkey
      ) {
        blocked.add(prefix)
        invalid++
        continue
      }
      if (!groups.has(prefix)) groups.set(prefix, [])
      groups.get(prefix).push({ ...value, cid: location.cid })
    }
  }
  for (const [prefix, events] of groups) {
    let last
    for (const event of events.sort((a, b) => a.sequence - b.sequence)) {
      if (
        event.sequence !== (last?.sequence ?? 0) + 1 ||
        event.previous !== (last?.cid ?? '') ||
        (last && event.collection !== last.collection) ||
        (!event.enabled && (!last?.enabled || hash(pin(event)) !== hash(pin(last))))
      ) {
        blocked.add(prefix)
        invalid++
        break
      }
      last = event
    }
    if (!blocked.has(prefix) && checkpoints.get(prefix) !== last.cid) {
      blocked.add(prefix)
      invalid++
    }
    if (blocked.has(prefix)) continue
    const name = last.collection.toLowerCase()
    heads.set(name, last)
    // Every release that the owner's unbroken history ever enabled and that is
    // still published unchanged, the most recent choice first.
    const chosen = events
      .filter((event) => event.enabled)
      .reverse()
      .map((event) => {
        const candidate = releases.get(key(event.publisher, event.digest))
        return candidate && hash(pin(candidate)) === hash(pin(event)) ? candidate : null
      })
    selected.set(name, [...new Set(chosen.filter(Boolean))])
  }
  for (const prefix of checkpoints.keys()) {
    if (!groups.has(prefix)) {
      blocked.add(prefix)
      invalid++
    }
  }
  const localNames = new Set(local.map((l) => l.collection.toLowerCase()))
  const enabled = [...heads.values()].filter((h) => h.enabled)
  // Never let map iteration order choose a subset on overflow.
  const overflow = enabled.length > 32
  if (overflow) invalid++
  for (const head of heads.values()) {
    const candidate = releases.get(key(head.publisher, head.digest))
    const match = candidate && hash(pin(candidate)) === hash(pin(head))
    const shadowed = localNames.has(head.collection.toLowerCase())
    const status = !head.enabled
      ? 'disabled'
      : shadowed
        ? 'overridden'
        : !match || overflow
          ? 'unavailable'
          : 'enabled'
    entries.push({
      ...pin(head),
      status,
      ...(match && { losses: candidate.document.lenses[0].losses }),
    })
    if (status === 'enabled')
      active.push({ ...candidate.lens, publisher: head.publisher, origin: 'project' })
  }
  for (const { collection, version, digest } of local)
    entries.push({ collection, version, digest, status: 'local' })
  entries.sort((a, b) => a.collection.localeCompare(b.collection))
  return { releases, heads, selected, blocked, active, view: { entries, invalid } }
}
