// One observation of one item, and its place after the earlier ones.
import { check, hash, InputError } from './check.mjs'
import { document, review } from './manager.mjs'
import { convert, presets } from './record.mjs'

// The id says which source this is, whatever happens to its name or its place.
export async function open(source, selector) {
  const opened = await source.open(selector)
  const durable = typeof opened?.id === 'string' && opened.id
  check(durable, 'open() in src/source.mjs must return the durable id of the source.')
  return opened
}

// The manager drops a whole record if one path of the lens has no text, and
// doesn't say which. This finds the usual causes before it is asked.
export function readable(record, lens = document.lenses[0]) {
  const at = (row, path) => path.split('.').reduce((value, key) => value?.[key], row)
  const text = (row, path, where) => {
    const value = at(row, path)
    const present = typeof value === 'string' && value.trim()
    const effect = ' lens.json needs it, and without it readers get nothing of this item.'
    check(present, where + ' has no text at ' + path + '.' + effect)
    return value
  }
  for (const path of [lens.title, lens.revision, lens.actor])
    if (path) text(record, path, 'The record')
  const seen = new Set()
  for (const { field, each, anchor, ...paths } of lens.passages) {
    const rows = each ? at(record, each) : [record]
    check(Array.isArray(rows), 'The record has no list at ' + each + '.')
    rows.forEach((row, i) => {
      const where = each ? each + '[' + i + ']' : 'The record'
      const name = field + ' ' + text(row, anchor, where)
      check(!seen.has(name), name + ' is there twice. Each needs an ID of its own.')
      seen.add(name)
      for (const path of [paths.text, paths.authorId]) if (path) text(row, path, name)
    })
  }
  const most = 'This item has ' + seen.size + ' passages. A record can have up to 256.'
  check(seen.size <= 256, most)
}

// Any failure here is this item's problem and must not stop the others.
export async function observe(source, opened, id, preset, links = []) {
  const offered = presets.some((p) => p.id === preset)
  check(offered, 'Unknown preset. Use one from src/record.mjs.')
  try {
    const item = await source.read(opened, id)
    const record = convert(item, { preset, source: opened, links })
    const time = new Date(record.revision).toISOString()
    check(record.revision === time, 'revision must be a UTC time with milliseconds.')
    readable(record)
    return record
  } catch (e) {
    if (e instanceof InputError) throw e
    throw new InputError('This item could not be read or converted. ' + e.message)
  }
}

// After lost state only the revision and key of the last observation are known.
// The manager names the key of any record, so ask if this content is that one.
export async function published(call, pins, id, record, known) {
  for (const revisionBasis of ['source', 'observed']) {
    const value = { ...record, revision: known.revision, revisionBasis }
    const { rkey } = await review(call, 'capture', pins, value, id)
    if (rkey === known.rkey) return value
  }
}

export const fingerprint = ({ revision, revisionBasis, ...content }) => hash(content)
// Readers order observations by revision, so it must advance with the content
// even if the source's own time did not.
export function advance(record, known, now) {
  const last = Date.parse(known?.revision)
  if (!(Date.parse(record.revision) <= last)) return record
  const revision = new Date(Math.max(Date.parse(now), last + 1)).toISOString()
  return { ...record, revision, revisionBasis: 'observed' }
}
