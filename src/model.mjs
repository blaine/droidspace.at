import { collectionsFor, legacyNamespace, collectionsForType } from './namespace.mjs'
import { createHash } from 'node:crypto'
import { atOnce, inTurns } from './turns.mjs'
import { isDeepStrictEqual } from 'node:util'

import threadSchema from './thread.json' with { type: 'json' }
import messageSchema from './message.json' with { type: 'json' }
import gitLinkSchema from './gitLink.json' with { type: 'json' }
import defsSchema from './defs.json' with { type: 'json' }
import spaceSchema from './space.json' with { type: 'json' }

const definitions = (name) =>
  ({
    thread: threadSchema,
    message: messageSchema,
    gitLink: gitLinkSchema,
    defs: defsSchema,
    space: spaceSchema,
  })[name].defs
const schemas = new Map(
  [...definitions('space').main.collections, ...collectionsForType(legacyNamespace)].map(
    (id) => [id, definitions(id.split('.').at(-1)).main.record],
  ),
)
const reference = definitions('defs').recordRef
const segmenter = new Intl.Segmenter('en')
// As people count them. Counting takes long.
export const charactersIn = (text) => [...segmenter.segment(text)].length
const { maxGraphemes: characters, maxLength: bytes } =
  definitions('message').main.record.properties.text
export const messageLimits = { characters, bytes }

function check(ok, reason = 'Invalid project record') {
  if (!ok) throw new TypeError(reason)
}
function exact(value, keys, required = keys) {
  check(value && typeof value === 'object' && !Array.isArray(value))
  check(
    Object.keys(value).every((k) => keys.includes(k)) &&
      required.every((k) => Object.hasOwn(value, k)),
  )
}
function did(s) {
  check(
    typeof s === 'string' &&
      s.length <= 2048 &&
      /^did:[a-z]+:(?:[a-zA-Z0-9._:-]|%[0-9A-Fa-f]{2})+$/.test(s) &&
      !s.endsWith(':'),
  )
}
function key(s) {
  check(
    typeof s === 'string' && /^[a-zA-Z0-9._~:-]{1,512}$/.test(s) && s !== '.' && s !== '..',
  )
}

// Closed subset used by these proposals. Space syntax belongs to the transport.
function validate(schema, v) {
  switch (schema.type) {
    case 'ref':
      // wire.mjs has already verified and separated CIDs from logical edges.
      // Only an edge that names a revision can be cut.
      check(
        [
          'at.droidspace.project.defs#recordRef',
          'at.droidspace.project.defs#pinnedRef',
        ].includes(schema.ref),
      )
      return validate(
        reference,
        schema.ref.endsWith('#pinnedRef') && isCut(v) ? whole(v) : v,
      )
    case 'object':
      exact(v, Object.keys(schema.properties), schema.required)
      for (const [k, field] of Object.entries(v)) validate(schema.properties[k], field)
      return
    case 'array':
      check(
        Array.isArray(v) && v.length >= schema.minLength && v.length <= schema.maxLength,
      )
      for (const item of v) validate(schema.items, item)
      return
    case 'string':
      check(typeof v === 'string' && v.isWellFormed() && v.trim().length > 0)
      if (schema.maxLength) check(Buffer.byteLength(v) <= schema.maxLength)
      if (schema.minLength) check(Buffer.byteLength(v) >= schema.minLength)
      if (schema.maxGraphemes)
        // There are never more of them than units of the text.
        check(v.length <= schema.maxGraphemes || charactersIn(v) <= schema.maxGraphemes)
      if (schema.enum) check(schema.enum.includes(v))
      switch (schema.format) {
        case 'did':
          return did(v)
        case 'record-key':
          return key(v)
        case 'nsid':
          return check(schemas.has(v))
        case 'datetime':
          return check(
            /^\d{4}-/.test(v) &&
              Number.isFinite(Date.parse(v)) &&
              new Date(v).toISOString() === v,
          )
        case 'uri': {
          check(URL.canParse(v))
          const u = new URL(v)
          return check(
            u.protocol === 'https:' &&
              u.href === v &&
              u.pathname !== '/' &&
              !u.username &&
              !u.password &&
              !/[?#]/.test(v),
          )
        }
        case 'space-ref':
        case undefined:
          return
      }
  }
  throw new Error('Unsupported schema')
}

export function ref(space, { repo, collection, rkey }) {
  return { space, repo, collection, rkey }
}
export function identity({ space, repo, collection, rkey }) {
  return JSON.stringify([space, repo, collection, rkey])
}
// A link to a message that is there at another revision than the link names. No record key
// can have this mark, so the link fits no record, whoever follows it. A reader that knows
// nothing of this sees a source that is gone, and never the words that are there now.
const mark = '#changed'
export const isCut = (target) =>
  typeof target?.rkey === 'string' && target.rkey.endsWith(mark)
export const cut = (target) => ({ ...target, rkey: target.rkey + mark })
/** The place that a cut link named. What is there now isn't what the link is about. */
export const whole = (target) => ({ ...target, rkey: target.rkey.slice(0, -mark.length) })
/** The links of a record that name a revision. */
export const edges = ({ replyTo, citations = [] }) => [
  ...(replyTo ? [{ kind: 'replyTo', target: replyTo }] : []),
  ...citations.map((target) => ({ kind: 'cites', target })),
]
export const hasCut = (value) => edges(value).some(({ target }) => isCut(target))

export const recordId = (target) =>
  createHash('sha256')
    .update(JSON.stringify(identity(target)))
    .digest('hex')
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const builtinLens = (name) => ({
  version: 1,
  digest: hash(['droidspace-memory', name, 1]),
})
// This is an exact locator, not a capability. Resolve only by recomputing
// against an independently authorized view with the same reader semantics.
export function cite(location, lens, { anchor, field, text }) {
  return (
    'dsc1_' +
    hash([
      'droidspace-passage/1',
      identity(location),
      location.cid,
      lens.digest,
      field,
      anchor,
      text,
    ])
  )
}
// How project memory cites a conversation, a message or a Git link. `location` has its CID.
export const citeNative = (location, { title, text, kind, repository, oid }) =>
  cite(location, builtinLens('droidspace'), {
    anchor: recordId(location),
    field: kind ?? location.collection.split('.').at(-1),
    text: String(title ?? text ?? [repository, oid].join(' ')),
  })
function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/** A verified history in order, and the links in it that lead nowhere. */
export const reconstruct = (snapshot) => atOnce(reconstructing(snapshot))
/** The same, and everybody else gets a turn in between. */
export const reconstructInTurns = (snapshot) => inTurns(reconstructing(snapshot))
function* reconstructing(snapshot) {
  exact(snapshot, ['space', 'records'])
  const { space, records } = snapshot
  validate(reference.properties.space, space)
  const collections = collectionsFor(space)
  const [thread, message] = collections
  check(Array.isArray(records))
  const index = new Map()
  for (const row of records) {
    yield
    exact(row, ['repo', 'collection', 'rkey', 'value'])
    const location = ref(space, row)
    validate(reference, location)
    check(collections.includes(row.collection) && row.value?.$type === row.collection)
    const { $type, ...body } = row.value
    validate(schemas.get($type), body)
    if (body.oid) check(/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(body.oid))
    const id = identity(location)
    if (index.has(id))
      check(isDeepStrictEqual(index.get(id), row), 'Conflicting record versions')
    else index.set(id, structuredClone(row))
  }
  const sorted = [...index.values()].sort(
    (a, b) =>
      compare(a.value.createdAt, b.value.createdAt) ||
      compare(identity(ref(space, a)), identity(ref(space, b))),
  )
  const gaps = []
  const parents = new Map()
  for (const row of sorted) {
    yield
    const from = ref(space, row)
    const v = row.value
    function resolve(field, target, collection) {
      check(
        target.space === space && target.collection === collection,
        'Invalid reference scope or type',
      )
      const found = index.get(identity(target))
      if (!found) gaps.push({ from, field, target })
      return found
    }
    if (v.thread) resolve('thread', v.thread, thread)
    for (const target of v.citations ?? []) resolve('citations', target, message)
    if (v.replyTo) {
      const parent = resolve('replyTo', v.replyTo, message)
      if (parent) {
        check(identity(parent.value.thread) === identity(v.thread), 'Cross-thread reply')
        parents.set(identity(from), identity(v.replyTo))
      }
    }
  }
  // Walk each reply chain once, independently of writer clocks.
  const done = new Set()
  for (let id of parents.keys()) {
    const path = new Set()
    while (parents.has(id) && !done.has(id)) {
      check(!path.has(id), 'Reply cycle')
      path.add(id)
      id = parents.get(id)
    }
    for (const member of path) done.add(member)
  }
  return { records: sorted, gaps }
}
