// A reviewed local configuration can select data. Neither the configuration
// nor a writer's record supplies executable code, URLs to fetch or file names.
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { l } from '@atproto/lex-schema'
import { applicationCollection } from './namespace.mjs'

const maxBytes = 64 * 1024
const nsid = l.string({ format: 'nsid' })
const pin = l.object({
  space: l.string({ format: 'space-ref' }),
  repo: l.string({ format: 'did' }),
  collection: nsid,
  rkey: l.string({ format: 'record-key' }),
  cid: l.string({ format: 'cid' }),
})
const pinKeys = ['space', 'repo', 'collection', 'rkey', 'cid']

function check(ok, reason = 'Invalid data') {
  if (!ok) throw new TypeError(reason)
}
function plain(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}
function data(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key)
  check(
    descriptor?.enumerable && Object.hasOwn(descriptor, 'value'),
    'Expected own data property',
  )
  return descriptor.value
}
function exact(object, required, optional = []) {
  check(
    plain(object) &&
      required.every((k) => Object.hasOwn(object, k)) &&
      Reflect.ownKeys(object).every((k) => required.includes(k) || optional.includes(k)),
    'Missing or unexpected lens property',
  )
}
function array(value, min, max) {
  check(
    Array.isArray(value) && value.length >= min && value.length <= max,
    'Expected bounded array',
  )
  return value
}
function text(value, limit) {
  check(
    typeof value === 'string' &&
      value.length <= limit &&
      Buffer.byteLength(value) <= limit &&
      value.isWellFormed() &&
      value.trim().length,
    'Expected nonempty bounded string',
  )
  return value
}

// Copy bounded JSON once, sorting object keys. Keep this private copy so
// mutation after review cannot change the behavior behind a digest.
function configuration(input) {
  let remaining = maxBytes
  function copy(value, depth) {
    check(depth <= 8 && --remaining >= 0, 'Oversized lens document')
    if (typeof value === 'string') {
      remaining -= Buffer.byteLength(text(value, 512))
      return value
    }
    if (Number.isSafeInteger(value)) return value
    if (Array.isArray(value)) {
      array(value, 0, 32)
      check(Reflect.ownKeys(value).length === value.length + 1, 'Expected dense JSON array')
      return Array.from({ length: value.length }, (_, i) => copy(data(value, i), depth + 1))
    }
    check(plain(value), 'Expected lens object')
    const keys = Reflect.ownKeys(value)
    check(
      keys.length <= 16 &&
        keys.every((k) => typeof k === 'string' && /^[a-zA-Z]{1,24}$/.test(k)),
      'Invalid lens key',
    )
    return Object.fromEntries(keys.sort().map((k) => [k, copy(data(value, k), depth + 1)]))
  }
  const document = copy(input, 0)
  check(Buffer.byteLength(JSON.stringify(document)) <= maxBytes, 'Oversized lens document')
  return document
}

function selector(path) {
  const keys = text(path, 512).split('.')
  check(
    keys.length <= 8 &&
      keys.every(
        (k) =>
          /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(k) &&
          k !== 'prototype' &&
          !Object.hasOwn(Object.prototype, k),
      ),
    'Expected a safe lens path',
  )
  return (value) => {
    for (const key of keys) {
      check(plain(value))
      value = data(value, key)
    }
    return value
  }
}
function label(value) {
  check(/^[a-z][a-zA-Z0-9_-]{0,47}$/.test(text(value, 48)), 'Expected a short lens label')
  return value
}
function rows(path) {
  return path === undefined ? (value) => [value] : selector(path)
}
function passage(map) {
  exact(map, ['field', 'anchor', 'text'], ['each', 'authorId'])
  check(map.field !== 'title', 'Reserved field')
  return {
    rows: rows(map.each),
    field: label(map.field),
    anchor: selector(map.anchor),
    text: selector(map.text),
    authorId: map.authorId === undefined ? undefined : selector(map.authorId),
  }
}
function relation(map) {
  exact(map, ['kind', 'target'], ['each'])
  return { rows: rows(map.each), kind: label(map.kind), target: selector(map.target) }
}

function compile(spec) {
  exact(
    spec,
    ['collection', 'version', 'when', 'kind', 'title', 'losses', 'passages'],
    ['actor', 'revision', 'relations'],
  )
  const { collection, version, when } = spec
  check(applicationCollection(collection), 'Invalid or reserved collection')
  check(Number.isSafeInteger(version) && version > 0, 'Invalid lens version')
  exact(when, ['path', 'equals'])
  check(
    Number.isSafeInteger(when.equals) || typeof when.equals === 'string',
    'Expected string or integer format guard',
  )
  const guard = selector(when.path)
  const kind = label(spec.kind)
  const title = selector(spec.title)
  const actor = spec.actor === undefined ? undefined : selector(spec.actor)
  const revision = spec.revision === undefined ? undefined : selector(spec.revision)
  const losses = array(spec.losses, 1, 8).map((value) => text(value, 256))
  const sections = array(spec.passages, 1, 16).map(passage)
  const links = array(spec.relations ?? [], 0, 8).map(relation)
  const digest = createHash('sha256')
    .update(JSON.stringify({ version: 1, lens: spec }))
    .digest('hex')
  // This is an envelope check for snapshotWithCollections. The mapped
  // subset and the source version are validated independently below.
  const schema = l.record('any', collection, l.object({}))

  function project(value) {
    try {
      if (
        !plain(value) ||
        data(value, '$type') !== collection ||
        guard(value) !== when.equals
      )
        return null
      let budget = maxBytes
      const take = (value, max = 512) => {
        const string = text(value, max)
        budget -= Buffer.byteLength(string)
        check(budget >= 0)
        return string
      }
      const passages = []
      const relations = []
      const result = {
        kind,
        title: take(title(value), 1024),
        losses: [...losses],
        passages,
        relations,
      }
      if (actor) result.actor = take(actor(value))
      if (revision) result.revision = take(revision(value))
      const seen = new Set()
      for (const section of sections) {
        const selected = array(section.rows(value), 0, 256 - passages.length)
        for (let i = 0; i < selected.length; i++) {
          const row = data(selected, i)
          const anchor = take(section.anchor(row))
          const key = section.field + ':' + anchor
          check(!seen.has(key))
          seen.add(key)
          const item = {
            anchor,
            field: section.field,
            text: take(section.text(row), maxBytes),
          }
          if (section.authorId) item.authorId = take(section.authorId(row))
          passages.push(item)
        }
      }
      check(passages.length > 0)
      for (const link of links) {
        const selected = array(link.rows(value), 0, 64 - relations.length)
        for (let i = 0; i < selected.length; i++) {
          const raw = link.target(data(selected, i))
          exact(raw, pinKeys)
          const target = Object.fromEntries(
            pinKeys.map((k) => [k, take(data(raw, k), 4096)]),
          )
          check(pin.matches(target))
          relations.push({ kind: link.kind, target })
        }
      }
      return result
    } catch {
      // A malformed record cannot supply a partial view or fail its siblings.
      return null
    }
  }
  return Object.freeze({ collection, version, schema, digest, project })
}

export function compileLenses(document) {
  const config = configuration(document)
  exact(config, ['version', 'lenses'])
  check(config.version === 1, 'Unsupported lens document version')
  const descriptors = array(config.lenses, 0, 32).map(compile)
  check(
    new Set(descriptors.map((d) => d.collection.toLowerCase())).size === descriptors.length,
    'Duplicate lens collection',
  )
  return descriptors
}

// JSON.parse silently keeps the last value for repeated names. Each object
// member in valid JSON contributes exactly one colon outside a quoted string.
// A round trip loses a colon for every shadowed key, even with Unicode escapes.
function members(json) {
  let count = 0
  let quoted = false
  for (let i = 0; i < json.length; i++) {
    if (json[i] === '\\') i++
    else if (json[i] === '"') quoted = !quoted
    else if (!quoted && json[i] === ':') count++
  }
  return count
}

export function uniqueJson(json) {
  const value = JSON.parse(json)
  check(members(json) === members(JSON.stringify(value)), 'Duplicate JSON property')
  return value
}

// A local sample has no verified repository or CID. Show only the projected
// fields and claimed links. Never issue a citation or resolve a target here.
export function previewLens(lenses, json) {
  const value = JSON.parse(json)
  const lens = lenses.find((item) => item.collection === value?.$type)
  if (
    !lens ||
    members(json) !== members(JSON.stringify(value)) ||
    !lens.schema.matches(value)
  )
    return null
  const projection = lens.project(value)
  if (!projection) return null
  const { collection, version, digest } = lens
  return { preview: true, untrusted: true, collection, version, digest, projection }
}

export function parseDocument(json) {
  check(
    typeof json === 'string' && Buffer.byteLength(json) <= maxBytes,
    'Oversized document',
  )
  const parsed = JSON.parse(json)
  const lenses = compileLenses(parsed)
  check(members(json) === members(JSON.stringify(parsed)), 'Duplicate lens property')
  return { document: configuration(parsed), lenses }
}

export async function loadLenses(path = process.env.DROIDSPACE_LENSES) {
  if (path === undefined) return []
  check(typeof path === 'string' && path.length > 0, 'Expected lens file path')
  // Bound reads even if the file grows between stat and read.
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const stat = await file.stat()
    check(stat.isFile() && stat.size <= maxBytes, 'Expected regular lens file up to 64 KiB')
    const buffer = Buffer.alloc(maxBytes + 1)
    let size = 0
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size)
      if (!bytesRead) break
      size += bytesRead
    }
    check(size === stat.size, 'Lens file changed while loading')
    const json = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))
    return parseDocument(json).lenses
  } finally {
    await file.close()
  }
}
